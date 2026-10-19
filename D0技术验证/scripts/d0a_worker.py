"""D0-A 并发矩阵 worker：单进程跑固定 chunks 并输出 PROFILE_JSON。

与 d0a_profile.py 的差异：
  1. 支持 --mem-gb（set_per_process_memory_fraction 模拟 8G 卡显存上限）
  2. 输出文件名带 --slot（多路并发时区分 0/1/2）
  3. 加载完成后打印 READY 行（编排侧同步加载水位）
"""
import argparse, json, os, sys, time
import numpy as np
import torch

p = argparse.ArgumentParser()
p.add_argument("--chunks", type=int, default=4)
p.add_argument("--tag", type=str, default="run")
p.add_argument("--slot", type=int, default=0)
p.add_argument("--mem-gb", type=float, default=0, help=">0 时设置进程显存上限（GB），模拟 8G 卡")
p.add_argument("--warm", type=int, default=1)
a = p.parse_args()

if a.mem_gb > 0:
    total = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(1.0, a.mem_gb * 1e9 / total))

torch.cuda.empty_cache()
sys.path.insert(0, os.getcwd())
from flash_head.inference import get_pipeline, get_base_data, get_infer_params, get_audio_embedding, run_pipeline

pipeline = get_pipeline(world_size=1, ckpt_dir="models/SoulX-FlashHead-1_3B",
                        wav2vec_dir="models/wav2vec2-base-960h", model_type="lite")
get_base_data(pipeline, cond_image_path_or_dir="examples/girl.png", base_seed=42, use_face_crop=False)
ip = get_infer_params()
print(f"READY slot={a.slot} vram_loaded_gb={torch.cuda.max_memory_allocated()/1e9:.2f}", flush=True)

sr, fps = ip["sample_rate"], ip["tgt_fps"]
frame_num, motion = ip["frame_num"], ip["motion_frames_num"]
slice_len = frame_num - motion
slice_samples = slice_len * sr // fps
cache_len = sr * ip["cached_audio_duration"]
a_start = ip["cached_audio_duration"] * fps - frame_num
a_end = ip["cached_audio_duration"] * fps

import librosa
wav, _ = librosa.load("examples/podcast_sichuan_16k.wav", sr=sr, mono=True)
wav = np.concatenate([wav, np.zeros(max(0, slice_samples * (a.chunks + 2) - len(wav)), dtype=wav.dtype)])

dq = __import__("collections").deque([0.0] * cache_len, maxlen=cache_len)
rows = []
for i in range(a.chunks + a.warm):
    seg = wav[i * slice_samples:(i + 1) * slice_samples]
    torch.cuda.synchronize(); t0 = time.time()
    dq.extend(seg.tolist())
    emb = get_audio_embedding(pipeline, np.array(dq), a_start, a_end)
    torch.cuda.synchronize(); t1 = time.time()
    video = run_pipeline(pipeline, emb)
    torch.cuda.synchronize(); t2 = time.time()
    n = video.shape[0]
    rows.append(dict(i=i, warm=i < a.warm, audio_ms=round((t1-t0)*1000,1),
                     gen_ms=round((t2-t1)*1000,1), total_ms=round((t2-t0)*1000,1),
                     frames=int(n), fps_equiv=round(n/(t2-t0),2)))

steady = [r for r in rows if not r["warm"]]
fps_list = [r["fps_equiv"] for r in steady]
summary = dict(tag=a.tag, slot=a.slot, mem_gb=a.mem_gb, chunks=len(steady),
               frame_num=frame_num, slice_len=slice_len, steps=ip["sample_steps"],
               size=f'{ip["width"]}x{ip["height"]}',
               mean_gen_s=round(sum(r["gen_ms"] for r in steady)/len(steady)/1000, 3),
               mean_total_s=round(sum(r["total_ms"] for r in steady)/len(steady)/1000, 3),
               mean_audio_ms=round(sum(r["audio_ms"] for r in steady)/len(steady), 1),
               fps_equiv=round(sum(fps_list)/len(fps_list), 2),
               realtime_x=round(sum(fps_list)/len(fps_list)/fps, 3),
               vram_peak_gb=round(torch.cuda.max_memory_allocated()/1e9, 2), rows=rows)
os.makedirs(os.path.expanduser("~/d0/out"), exist_ok=True)
out = os.path.expanduser(f"~/d0/out/concurrency_{a.tag}_slot{a.slot}.json")
json.dump(summary, open(out, "w"), indent=2, ensure_ascii=False)
print("PROFILE_JSON " + out)
print(json.dumps({k: v for k, v in summary.items() if k != "rows"}, ensure_ascii=False))
