#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0-B 优化对照实验 —— 验证 mx.compile 图融合能拿回多少性能。

背景：M1 Max eager 模式下 batch8 端到端 ~1235ms（6.5 fps），远低于 25fps 门槛。
      分解显示 VAE.decode(993ms) 是主项、UNet(242ms) 次之。
      MLX 在 eager 模式下逐算子 dispatch，GPU 利用率低；mx.compile 可将整图
      融合（减少 kernel launch + 中间张量 round-trip），通常有 1.5–2.5x 收益。

本脚本只做**测量**，不修改 fusion-mlx 源码；编译包装在调用侧完成。

用法：
    python3 d0b_opt_experiment.py            # 默认 batch 8
    python3 d0b_opt_experiment.py --batch 4
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import d0b_infer as D  # noqa: E402

D.register_shim()

import mlx.core as mx  # noqa: E402
import numpy as np  # noqa: E402


def bench(fn, *args, warmup=3, repeats=8):
    """跑 warmup 次后取 repeats 次的中位耗时（秒）。"""
    for _ in range(warmup):
        mx.eval(fn(*args))
    ts = []
    for _ in range(repeats):
        t = time.perf_counter()
        mx.eval(fn(*args))
        ts.append(time.perf_counter() - t)
    return float(np.median(ts))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default=str(HERE.parent / "models" / "MuseTalk-1.5-fp16"))
    ap.add_argument("--ref", default=str(HERE.parent.parent / "MuseumGuideUE" / "ue" / "previews" / "导览员_半身.png"))
    ap.add_argument("--audio", default=str(HERE.parent.parent / "Ai-Guider-GitHub" / "opentalking-2D-Ai"
                                          / "opentalking" / "assets" / "voices" / "system"
                                          / "indextts-xiaoxiao-cn" / "prompt.wav"))
    ap.add_argument("--batch", type=int, default=8)
    args = ap.parse_args()

    from fusion_mlx.video.musetalk_mlx.pipeline_mlx import MuseTalkPipeline
    from fusion_mlx.video.musetalk_mlx.whisper.audio2feature import apply_pe

    B = args.batch
    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)

    img = D.imread_unicode(Path(args.ref))
    box = D.detect_face_box(img)
    crop = D.crop_square(img, box, 256)
    latents = pipe.get_latents_for_unet(crop).astype(mx.float16)
    lat_batch = mx.broadcast_to(latents, (B, 8, 32, 32))
    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=25).astype(mx.float16)
    cb = chunks[:B]
    audio = apply_pe(cb)
    mx.eval(lat_batch, audio)

    print("=" * 70)
    print(f"D0-B 优化对照实验   batch={B}   M1 Max / 32GB / fp16")
    print("=" * 70)
    print(f"输入 dtype: latents={lat_batch.dtype}  audio={audio.dtype}")

    # ---------- 1. UNet：eager vs compiled ----------
    def unet_fn(lat, aud):
        return pipe.unet(lat, mx.array([0]), aud)

    t_unet_eager = bench(unet_fn, lat_batch, audio)
    try:
        unet_c = mx.compile(unet_fn)
        t_unet_comp = bench(unet_c, lat_batch, audio)
    except Exception as e:
        t_unet_comp = float("nan")
        print(f"  [warn] unet compile 失败: {type(e).__name__}: {e}")

    # ---------- 2. VAE decode：eager vs compiled ----------
    pred = unet_fn(lat_batch, audio)
    mx.eval(pred)

    def dec_fn(p):
        return pipe.decode_to_array(p)          # 无回读，纯 GPU

    t_dec_eager = bench(dec_fn, pred)
    try:
        dec_c = mx.compile(dec_fn)
        t_dec_comp = bench(dec_c, pred)
    except Exception as e:
        t_dec_comp = float("nan")
        print(f"  [warn] decode compile 失败: {type(e).__name__}: {e}")

    # ---------- 3. 融合整图：unet + decode 一个图 ----------
    def full_fn(lat, aud):
        p = pipe._run_unet(lat, aud, None)
        return pipe.decode_to_array(p)

    try:
        full_c = mx.compile(full_fn)
        t_full_comp = bench(full_c, lat_batch, audio)
    except Exception as e:
        t_full_comp = float("nan")
        print(f"  [warn] full compile 失败: {type(e).__name__}: {e}")

    # ---------- 4. 回读开销 ----------
    def dec_readback(p):
        return mx.array(pipe.decode_to_array(p))   # 含 GPU→统一内存回读

    t_dec_rb = bench(dec_readback, pred)

    print(f"\n{'环节':<34}{'ms':>10}{'face/s':>10}{'相对加速':>10}")
    print("-" * 70)
    base = t_dec_eager + t_unet_eager
    rows = [
        ("UNet  eager", t_unet_eager, t_unet_eager),
        ("UNet  compiled", t_unet_comp, t_unet_eager),
        ("VAE.decode eager (无回读)", t_dec_eager, t_dec_eager),
        ("VAE.decode compiled", t_dec_comp, t_dec_eager),
        ("VAE.decode + 回读", t_dec_rb, t_dec_eager),
        ("端到端 eager (unet+dec)", base, base),
        ("端到端 compiled 融合图", t_full_comp, base),
    ]
    for label, ms, ref in rows:
        if ms != ms:  # NaN
            print(f"{label:<34}{'—':>10}{'—':>10}{'—':>10}")
            continue
        speed = (ref / ms) if ms > 0 else float("nan")
        print(f"{label:<34}{ms*1000:>10.1f}{B/ms:>10.1f}{speed:>9.2f}x")

    print("-" * 70)
    print(f"D0-B 达标线：稳态 ≥25 fps   → 需 ≤{1000/25*B:.0f} ms / {B} 帧 (batch={B})")
    best = min(x for x in (base, t_full_comp) if x == x)
    print(f"当前最优：{B/best:.1f} fps  (需再提速 {25/(B/best):.2f}x)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
