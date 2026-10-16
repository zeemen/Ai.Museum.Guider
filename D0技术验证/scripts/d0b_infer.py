#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0-B 端到端口型推理 —— Apple Silicon · MuseTalk-1.5 MLX

对应 D0 计划：
  · §1.3「两档各自跑通官方示例」—— 给定参考图 + 音频 → 输出口型视频
  · §2.1「T4 计时」—— 首帧可下发延迟（逐帧模式）
  · §3.1「D0-B 档位达标判定」—— 稳态帧率 / 峰值内存

用法：
    python3 d0b_infer.py --mode batch      # 出片 + fps + 内存峰值
    python3 d0b_infer.py --mode latency    # 逐帧打点 T4（≥100 样本）

产出（默认 ../outputs/）：
    d0b_lipsync.mp4        口型成片
    d0b_report.json        性能记录（fps / 内存峰值 / 冷热启动）
    d0b_t4.csv             T4 逐轮明细（latency 模式）
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


# ──────────────────────── 1. 导入 shim（关键） ────────────────────────
def register_shim() -> None:
    """把 fusion_mlx / fusion_mlx.video 注册为「空包」，绕过它们的 __init__.py。

    为什么需要：
      fusion_mlx/__init__.py        → 链式 import mlx_lm（LLM serving 栈）
      fusion_mlx/video/__init__.py  → import latentsync / pulid / t5

    这两条链路与 MuseTalk 口型推理**无关**。实测 fusion_mlx.video.musetalk_mlx
    子包自包含，只依赖 mlx + numpy（+ cv2 / librosa / psutil 三个运行时可选件）。
    注册空包（只设 __path__，不执行 __init__）后即可干净加载。
    """
    import types
    import sysconfig

    site = Path(sysconfig.get_paths()["purelib"])
    fm = site / "fusion_mlx"
    if not fm.exists():
        raise SystemExit(f"未找到 fusion_mlx：{fm}（请在 D0技术验证/.venv 中运行）")

    for name, path in (("fusion_mlx", fm), ("fusion_mlx.video", fm / "video")):
        if name not in sys.modules:
            m = types.ModuleType(name)
            m.__path__ = [str(path)]
            m.__package__ = name
            sys.modules[name] = m


# ──────────────────────── 2. 人脸定位与裁剪 ────────────────────────
def imread_unicode(path: Path):
    """cv2.imread 在 macOS 上读不了非 ASCII 路径，改用 imdecode。"""
    import cv2
    import numpy as np

    buf = np.fromfile(str(path), dtype=np.uint8)
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)


def imwrite_unicode(path: Path, img) -> bool:
    import cv2

    ext = path.suffix or ".png"
    ok, buf = cv2.imencode(ext, img)
    if ok:
        buf.tofile(str(path))
    return bool(ok)


def detect_face_box(img, manual=None):
    """返回裁剪方框 (x, y, size)，已 clamp 到图像内。

    ⚠️ OpenCV 5.0 已移除 CascadeClassifier（Haar 级联连同 xml 数据一起不再分发），
    而 FaceDetectorYN 需要额外 onnx。对 D0-B 的「跑通官方示例」目标，先用
    **标定框**：默认参考图（导览员_半身.png 1024²）的人脸在 (514, 251) 附近、
    头高约 300px。换 AIGC 定妆照后用 --face-box x,y,size 重新标定。
    """
    h, w = img.shape[:2]
    if manual:
        x, y, s = manual
    else:
        # 标定值以 1024² 为基准，按比例缩放
        k = min(w, h) / 1024.0
        cx, cy, s = int(514 * k), int(251 * k), int(425 * k)
        x, y = cx - s // 2, cy - s // 2
    s = min(s, min(w, h))
    x = max(0, min(int(x), w - s))
    y = max(0, min(int(y), h - s))
    print(f"  [人脸框] x={x} y={y} size={s}（{'手工指定' if manual else '标定默认'}）")
    return x, y, s


def crop_square(img, box, out_size: int = 256):
    import cv2

    x, y, s = box
    crop = img[y:y + s, x:x + s]
    return cv2.resize(crop, (out_size, out_size), interpolation=cv2.INTER_LANCZOS4)


def paste_back(base, face, box, feather: float = 0.18):
    """把生成的 256² 脸羽化贴回原图，返回新图。"""
    import cv2
    import numpy as np

    out = base.copy()
    x, y, s = box
    face = cv2.resize(face, (s, s), interpolation=cv2.INTER_LANCZOS4)
    roi = out[y:y + s, x:x + s]

    mask = np.zeros((s, s), dtype=np.float32)
    pad = int(s * feather)
    cv2.ellipse(mask, (s // 2, s // 2), (s // 2 - pad, s // 2 - pad), 0, 0, 360, 1.0, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), s * 0.035)
    m3 = mask[..., None]

    blended = roi.astype(np.float32) * (1 - m3) + face.astype(np.float32) * m3
    out[y:y + s, x:x + s] = np.clip(blended, 0, 255).astype(np.uint8)
    return out


# ──────────────────────── 3. 主流程 ────────────────────────
def load_pipeline(models_dir: Path):
    import mlx.core as mx

    from fusion_mlx.video.musetalk_mlx import MuseTalkPipeline

    print(f"→ 加载权重：{models_dir}")
    t0 = time.perf_counter()
    pipe = MuseTalkPipeline.from_pretrained_mlx(str(models_dir))
    # 模型卡：fp16 推理（>25fps 视频率、~7GB 峰值）
    pipe.astype(mx.float16)
    dt = time.perf_counter() - t0
    print(f"  加载完成 {dt:.1f}s   dtype={pipe.dtype}   TIMESTEP={pipe.TIMESTEP}")
    return pipe


def build_latents(pipe, ref_path: Path, report: dict, manual_box=None):
    """参考图 → 人脸裁剪 → 8ch latent。"""
    import mlx.core as mx

    img = imread_unicode(ref_path)
    if img is None:
        raise SystemExit(f"读不到参考图：{ref_path}")
    print(f"→ 参考图 {ref_path.name}  {img.shape[1]}x{img.shape[0]}")
    box = detect_face_box(img, manual=manual_box)
    crop = crop_square(img, box, 256)
    latents = pipe.get_latents_for_unet(crop)
    mx.eval(latents)
    report["face_box"] = {"x": int(box[0]), "y": int(box[1]), "size": int(box[2])}
    report["latents_shape"] = list(latents.shape)
    return img, box, latents


def load_audio_16k(path: Path):
    """读音频 → 16kHz 单声道 float32。

    刻意不用 librosa：它的依赖链（numba/llvmlite/soundfile…）在慢网下代价过高，
    而这里只需要「解码 + 重采样到 16k」这一件事。wav 直接用标准库 wave；
    其余格式（mp3/m4a）交给 ffmpeg 转 raw s16le。
    """
    import subprocess
    import wave

    import numpy as np

    if path.suffix.lower() == ".wav":
        with wave.open(str(path), "rb") as w:
            sr, ch, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
            raw = w.readframes(w.getnframes())
        if width == 2:
            data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        elif width == 4:
            data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
        else:
            data = np.frombuffer(raw, dtype=np.uint8).astype(np.float32) / 128.0 - 1.0
        if ch > 1:
            data = data.reshape(-1, ch).mean(axis=1)
        if sr == 16000:
            return data

    out = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", "16000", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(out, dtype=np.int16).astype(np.float32) / 32768.0


def encode_audio_chunks(pipe, audio_path: Path, fps: int):
    """wav → (N,50,384) 音频 cross-attn chunks。

    与 pipe.encode_audio_from_wav 等价，只把 librosa.load 换成 load_audio_16k。
    """
    import mlx.core as mx

    from fusion_mlx.video.musetalk_mlx.whisper.audio2feature import get_whisper_chunk
    from fusion_mlx.video.musetalk_mlx.whisper.log_mel import N_SAMPLES, log_mel_spectrogram

    wav = load_audio_16k(audio_path)
    segs = [wav[i:i + N_SAMPLES] for i in range(0, max(len(wav), 1), N_SAMPLES)]
    feats = [pipe.whisper_encoder(log_mel_spectrogram(mx.array(s))) for s in segs]
    stacked = mx.concatenate(feats, axis=1)
    return get_whisper_chunk(stacked, len(wav), fps=fps, prefix=None)


def run_batch(pipe, img, box, latents, audio_path: Path, out_dir: Path, fps: int, report: dict):
    import cv2
    import mlx.core as mx
    import numpy as np

    print(f"→ 音频前端：{audio_path.name}")
    t0 = time.perf_counter()
    chunks = encode_audio_chunks(pipe, audio_path, fps=fps)
    mx.eval(chunks)
    t_audio = time.perf_counter() - t0
    n_frames = int(chunks.shape[0])
    print(f"  audio chunks: {chunks.shape}  ({n_frames} 帧 @ {fps}fps, 前端 {t_audio:.1f}s)")

    lat_batch = mx.broadcast_to(latents, (n_frames, 8, 32, 32))

    # 记录实际分块（render 会按剩余统一内存自动切批；大 cache_limit 会挤压 free → 批更碎）
    safe = pipe.safe_batch_size(n_frames)
    print(f"  safe_batch_size={safe}  → {n_frames} 帧切 { (n_frames + safe - 1)//safe } 批")
    report["safe_batch_size"] = safe
    report["auto_chunks"] = (n_frames + safe - 1) // safe

    # 冷启动：首帧单独跑一遍（不计入稳态）
    # ⚠️ 用 render() 而非 generate_faces()：
    #    generate_faces 是 back-compat 路径，**不做 astype**，会把 fp32 输入喂进 fp16
    #    网络 → MLX 自动升格 fp32 → 算力腰斩（实测 4.4fps vs 修后 ~xx fps）。
    #    render() 内部 lat/aud = x.astype(pipe.dtype) 后再进 UNet，两法返回类型相同
    #    （numpy uint8 BGR (B,256,256,3)）。
    print("→ 冷启动（首帧）…")
    t_cold0 = time.perf_counter()
    warm = pipe.render(lat_batch[:1], chunks[:1])
    t_cold = time.perf_counter() - t_cold0
    print(f"  冷启动首帧 {t_cold*1000:.0f} ms")

    pipe.reset_memory_peak()
    print(f"→ 稳态推理 {n_frames} 帧 …")
    t1 = time.perf_counter()
    faces = pipe.render(lat_batch, chunks)          # 走 astype(fp16) 正确路径
    t_infer = time.perf_counter() - t1
    fps_steady = int(n_frames) / t_infer if t_infer > 0 else float("inf")
    stats = pipe.memory_stats()
    print(f"  稳态 {n_frames} 帧 / {t_infer:.1f}s = {fps_steady:.1f} fps")
    print(f"  内存 active={stats['active_mb']}MB peak={stats['peak_mb']}MB cache={stats['cache_mb']}MB")

    report.update({
        "frames": n_frames,
        "fps": fps,
        "audio_frontend_s": round(t_audio, 2),
        "cold_first_frame_ms": round(t_cold * 1000, 1),
        "steady_infer_s": round(t_infer, 2),
        "steady_fps": round(fps_steady, 2),
        "peak_mb": stats["peak_mb"],
        "active_mb": stats["active_mb"],
        "cache_mb": stats["cache_mb"],
    })

    # 贴回 + 写视频
    print("→ 贴回并编码 …")
    out_dir.mkdir(parents=True, exist_ok=True)
    silent = out_dir / "d0b_lipsync_silent.mp4"
    h, w = img.shape[:2]
    vw = cv2.VideoWriter(str(silent), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
    for i in range(n_frames):
        frame = paste_back(img, faces[i], box)
        vw.write(frame)
    vw.release()
    print(f"  已写 {silent}")
    return silent


def run_latency(pipe, latents, audio_path: Path, out_dir: Path, fps: int, report: dict,
                warmup: int = 5):
    """逐帧调用，按 D0 §2.1 打点 T4（音频切片 → 首帧可下发）。"""
    import mlx.core as mx
    import numpy as np

    sys.path.insert(0, str(HERE.parent / "tools"))   # t4_timer.py 在 D0技术验证/tools/
    from t4_timer import T4Timer

    chunks = encode_audio_chunks(pipe, audio_path, fps=fps)
    mx.eval(chunks)
    n = int(chunks.shape[0])
    timer = T4Timer(warmup_runs=warmup, label="D0-B MuseTalk-1.5-MLX")

    print(f"→ 逐帧 T4 打点（{n} 帧，前 {warmup} 帧记冷启动）…")
    for i in range(n):
        c = chunks[i:i + 1]
        lat = latents
        timer.mark_audio_in()                      # T3'
        pred = pipe.render(lat, c)                 # 首帧推理（fp16 正确路径，返回 numpy）
        timer.mark_first_frame()                   # T4a
        _ = pred[0].tobytes()                      # 编码为可下发字节（已是 uint8）
        timer.mark_encoded()                       # T4b
        timer.end_turn()

    out_dir.mkdir(parents=True, exist_ok=True)
    timer.report(out_path=str(out_dir / "d0b_t4_report.txt"))
    timer.dump_csv(str(out_dir / "d0b_t4.csv"))
    steady = [s.t4_ms for s in timer.samples if s.phase == "steady"]
    if steady:
        report["t4_p50_ms"] = round(statistics.median(steady), 1)
        report["t4_p95_ms"] = round(sorted(steady)[max(0, int(len(steady) * 0.95) - 1)], 1)
        report["t4_n_samples"] = len(steady)


def main() -> int:
    ap = argparse.ArgumentParser(description="D0-B 端到端口型推理（MuseTalk-1.5 MLX）")
    ap.add_argument("--models", default=str(HERE.parent / "models" / "MuseTalk-1.5-fp16"))
    ap.add_argument("--ref", default=str(HERE.parent.parent / "MuseumGuideUE" / "ue" / "previews" / "导览员_半身.png"))
    ap.add_argument("--audio", default=str(HERE.parent.parent / "Ai-Guider-GitHub" / "opentalking-2D-Ai"
                                          / "opentalking" / "assets" / "voices" / "system"
                                          / "indextts-xiaoxiao-cn" / "prompt.wav"))
    ap.add_argument("--out", default=str(HERE.parent / "outputs"))
    ap.add_argument("--fps", type=int, default=25)
    ap.add_argument("--mode", choices=["batch", "latency", "both"], default="batch")
    ap.add_argument("--face-box", default=None,
                    help="手工人脸框 x,y,size（图像像素坐标）；缺省用标定默认框")
    args = ap.parse_args()

    manual_box = None
    if args.face_box:
        parts = [int(v) for v in args.face_box.split(",")]
        if len(parts) != 3:
            raise SystemExit("--face-box 需要 x,y,size 三个整数")
        manual_box = tuple(parts)

    register_shim()
    out_dir = Path(args.out)
    models_dir = Path(args.models)
    if not (models_dir / "unet.safetensors").exists():
        raise SystemExit(f"权重不全：{models_dir}/unet.safetensors 缺失（先跑 scripts/fetch_weights.py）")

    report = {
        "engine": "MuseTalk-1.5-fp16 (mlx-community) via fusion-mlx MuseTalkPipeline",
        "machine": "Apple M1 Max / 32GB",
        "mode": args.mode,
        "ref": Path(args.ref).name,
        "audio": Path(args.audio).name,
        # 调优参数（结论可复现的前提）—— 实测见 D0-B环境搭建记录
        "tuning": {
            "FUSION_MUSETALK_GRAPH_PATTERNS": os.environ.get(
                "FUSION_MUSETALK_GRAPH_PATTERNS", "(未设 → 上游默认 1)"),
            "FUSION_MUSETALK_MLX_CACHE_LIMIT": os.environ.get(
                "FUSION_MUSETALK_MLX_CACHE_LIMIT", "(未设 → 上游默认 1GiB)"),
            "FUSION_MUSETALK_SMART_CONV": os.environ.get(
                "FUSION_MUSETALK_SMART_CONV", "(未设 → 上游默认 1)"),
        },
    }

    pipe = load_pipeline(models_dir)
    img, box, latents = build_latents(pipe, Path(args.ref), report, manual_box=manual_box)

    t_all0 = time.perf_counter()
    if args.mode in ("batch", "both"):
        silent = run_batch(pipe, img, box, latents, Path(args.audio), out_dir, args.fps, report)
        # 合音频
        import subprocess
        final = out_dir / "d0b_lipsync.mp4"
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(silent), "-i", str(args.audio),
               "-c:v", "copy", "-c:a", "aac", "-shortest", str(final)]
        subprocess.run(cmd, check=False)
        if final.exists():
            print(f"  ✅ 成片 {final}")
            report["output_video"] = str(final)
    if args.mode in ("latency", "both"):
        run_latency(pipe, latents, Path(args.audio), out_dir, args.fps, report)

    report["total_s"] = round(time.perf_counter() - t_all0, 1)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "d0b_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n" + "=" * 60)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print("=" * 60)
    return 0


if __name__ == "__main__":
    sys.exit(main())
