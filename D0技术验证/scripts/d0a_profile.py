"""D0-A 帧率归因：逐段计时（audio 编码 / 4 步去噪 / VAE 解码 / 总计）。

不修改引擎源码，只在外面计时。用法：
  cd ~/d0/SoulX-FlashHead && python /path/d0a_profile.py --chunks 4 --tag eager
输出：~/d0/out/profile_<tag>.json
"""
import argparse, json, os, sys, time
import numpy as np
import torch

sys.path.insert(0, os.getcwd())
from flash_head.inference import get_pipeline, get_base_data, get_infer_params, get_audio_embedding, run_pipeline

p = argparse.ArgumentParser()
p.add_argument("--chunks", type=int, default=4)
p.add_argument("--tag", type=str, default="run")
p.add_argument("--image", type=str, default="examples/girl.png")
p.add_argument("--audio", type=str, default="examples/podcast_sichuan_16k.wav")
p.add_argument("--model_type", type=str, default="lite")
a = p.parse_args()

torch.cuda.empty_cache()
pipeline = get_pipeline(world_size=1, ckpt_dir="models/SoulX-FlashHead-1_3B",
                        wav2vec_dir="models/wav2vec2-base-960h", model_type=a.model_type)
get_base_data(pipeline, cond_image_path_or_dir=a.image, base_seed=42, use_face_crop=False)
ip = get_infer_params()

sr, fps = ip["sample_rate"], ip["tgt_fps"]
frame_num, motion = ip["frame_num"], ip["motion_frames_num"]
slice_len = frame_num - motion
slice_samples = slice_len * sr // fps
cache_len = sr * ip["cached_audio_duration"]
a_start = ip["cached_audio_duration"] * fps - frame_num
a_end = ip["cached_audio_duration"] * fps

wav, _ = __import__("librosa").load(a.audio, sr=sr, mono=True)
wav = np.concatenate([wav, np.zeros(max(0, slice_samples * (a.chunks + 2) - len(wav)), dtype=wav.dtype)])

# 预热一次（含 CUDA context / 首次 kernel 加载；compile 模式下含编译）
warm_chunks = int(os.environ.get("WARM_CHUNKS", "1"))
dq = __import__("collections").deque([0.0] * cache_len, maxlen=cache_len)
rows = []
for i in range(a.chunks + warm_chunks):
    seg = wav[i * slice_samples:(i + 1) * slice_samples]
    torch.cuda.synchronize(); t0 = time.time()
    dq.extend(seg.tolist())
    emb = get_audio_embedding(pipeline, np.array(dq), a_start, a_end)
    torch.cuda.synchronize(); t1 = time.time()
    video = run_pipeline(pipeline, emb)
    torch.cuda.synchronize(); t2 = time.time()
    n = video.shape[0]
    rows.append(dict(i=i, warm=i < warm_chunks, audio_ms=round((t1 - t0) * 1000, 1),
                     gen_ms=round((t2 - t1) * 1000, 1), total_ms=round((t2 - t0) * 1000, 1),
                     frames=int(n), fps_equiv=round(n / (t2 - t0), 2)))

steady = [r for r in rows if not r["warm"]]
gen = [r["gen_ms"] for r in steady]
fps_list = [r["fps_equiv"] for r in steady]
mean_gen = sum(gen) / len(gen) / 1000
summary = dict(tag=a.tag, chunks=len(steady), frame_num=frame_num, motion=motion, slice_len=slice_len,
               steps=ip["sample_steps"], size=f'{ip["width"]}x{ip["height"]}',
               mean_gen_s=round(mean_gen, 3), mean_total_s=round(sum(r["total_ms"] for r in steady) / len(steady) / 1000, 3),
               mean_audio_ms=round(sum(r["audio_ms"] for r in steady) / len(steady), 1),
               fps_equiv=round(sum(fps_list) / len(fps_list), 2),
               realtime_x=round(sum(fps_list) / len(fps_list) / fps, 3),
               vram_peak_gb=round(torch.cuda.max_memory_allocated() / 1e9, 2), rows=rows)
os.makedirs(os.path.expanduser("~/d0/out"), exist_ok=True)
out = os.path.expanduser(f"~/d0/out/profile_{a.tag}.json")
json.dump(summary, open(out, "w"), indent=2, ensure_ascii=False)
print("PROFILE_JSON " + out)
print(json.dumps({k: v for k, v in summary.items() if k != "rows"}, ensure_ascii=False))
