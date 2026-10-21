"""D0-A T4 首帧延迟打点（口径与 D0-验证执行计划 §2.1 逐字一致）。

T3' 音频切片送入 → T4a 首帧推理完成 → T4b 首帧编码完成可下发。
FlashHead 按 chunk（24 帧 ≈ 0.96s 音频）整块生成，无逐帧 yield ——
因此 T4a = 首 chunk 完成，这是当前引擎形态的口径下界（报告中注明）。

用法：cd ~/d0/SoulX-FlashHead && python d0a_t4.py --chunks 10
"""
import argparse, os, sys, time
import numpy as np
import torch

p = argparse.ArgumentParser()
p.add_argument("--chunks", type=int, default=10, help="稳态样本数")
p.add_argument("--warm", type=int, default=5)
p.add_argument("--tag", type=str, default="t4")
a = p.parse_args()

TOOL = "/mnt/d/Ai.Museum.Guider/D0技术验证/tools"
sys.path.insert(0, TOOL)
from t4_timer import T4Timer

torch.cuda.empty_cache()
sys.path.insert(0, os.getcwd())
from flash_head.inference import get_pipeline, get_base_data, get_infer_params, get_audio_embedding, run_pipeline

timer = T4Timer(warmup_runs=a.warm, label="D0-A T4 (3080Ti 锁频上界)")

pipeline = get_pipeline(world_size=1, ckpt_dir="models/SoulX-FlashHead-1_3B",
                        wav2vec_dir="models/wav2vec2-base-960h", model_type="lite")
get_base_data(pipeline, cond_image_path_or_dir="examples/girl.png", base_seed=42, use_face_crop=False)
ip = get_infer_params()

sr, fps = ip["sample_rate"], ip["tgt_fps"]
frame_num, motion = ip["frame_num"], ip["motion_frames_num"]
slice_len = frame_num - motion
slice_samples = slice_len * sr // fps
cache_len = sr * ip["cached_audio_duration"]
a_start = ip["cached_audio_duration"] * fps - frame_num
a_end = ip["cached_audio_duration"] * fps

import librosa
wav, _ = librosa.load("examples/podcast_sichuan_16k.wav", sr=sr, mono=True)
wav = np.concatenate([wav, np.zeros(max(0, slice_samples * (a.chunks + a.warm + 2) - len(wav)), dtype=wav.dtype)])

import cv2  # flashhead 环境自带；imencode(.jpg) 即「编码完成可下发」的最贴近实现
dq = __import__("collections").deque([0.0] * cache_len, maxlen=cache_len)
for i in range(a.chunks + a.warm):
    seg = wav[i * slice_samples:(i + 1) * slice_samples]
    timer.mark_audio_in()                                  # T3'
    dq.extend(seg.tolist())
    emb = get_audio_embedding(pipeline, np.array(dq), a_start, a_end)
    video = run_pipeline(pipeline, emb)                    # 首 chunk 完成（整块生成）
    timer.mark_first_frame()                               # T4a
    frame0 = video[0]
    if torch.is_tensor(frame0):
        frame0 = frame0.detach().float().cpu().numpy()
    if frame0.max() <= 1.01:
        frame0 = frame0 * 255.0
    if frame0.ndim == 3 and frame0.shape[0] == 3:          # CHW -> HWC
        frame0 = np.transpose(frame0, (1, 2, 0))
    frame0 = np.ascontiguousarray(frame0[..., ::-1])       # RGB -> BGR
    ok, buf = cv2.imencode(".jpg", frame0, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    assert ok
    timer.mark_encoded()                                   # T4b
    timer.end_turn()

report = timer.report()
print(report)
csv_path = os.path.expanduser(f"~/d0/out/t4_{a.tag}.csv")
timer.dump_csv(csv_path)
import json
steady = [s for s in timer.samples if s.phase == "steady"]
t4s = sorted(s.t4_ms for s in steady)
def pct(v, q):
    pos = (len(v) - 1) * q; lo = int(pos); hi = min(lo + 1, len(v) - 1)
    return v[lo] * (1 - (pos - lo)) + v[hi] * (pos - lo)
summary = dict(tag=a.tag, steady_n=len(steady),
               t4_p50_ms=round(pct(t4s, .5), 1), t4_p95_ms=round(pct(t4s, .95), 1),
               infer_p50_ms=round(pct(sorted(s.infer_ms for s in steady), .5), 1),
               encode_p50_ms=round(pct(sorted(s.encode_ms for s in steady), .5), 1),
               vram_peak_gb=round(torch.cuda.max_memory_allocated() / 1e9, 2))
json.dump(summary, open(os.path.expanduser(f"~/d0/out/t4_{a.tag}.json"), "w"), indent=2)
print("T4_SUMMARY", json.dumps(summary, ensure_ascii=False))
