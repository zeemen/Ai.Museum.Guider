#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""VAE decode 单点基准 —— 用于对照 fusion-mlx 的两个优化开关。

上游 fusion-mlx 提供两个可用环境变量切换的优化：
  FUSION_MUSETALK_SMART_CONV=0/1     SmartConv2d（im2col + per-shape GEMM 自调优）
  FUSION_MUSETALK_GRAPH_PATTERNS=0/1  整模块图融合（GN→SiLU→Conv 融合）

本机 (M1 Max) 实测孤立 conv2d 能到 11.9–21.8 TFLOPS，但 VAE 图内只有 2.0 TFLOPS。
本脚本分别开关这两个特性，看哪个组合在 M1 Max 上更快。

用法：
    python3 d0b_decode_bench.py --batch 8
    FUSION_MUSETALK_SMART_CONV=0 python3 d0b_decode_bench.py --batch 8
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import d0b_infer as D  # noqa: E402

D.register_shim()

import mlx.core as mx  # noqa: E402
import numpy as np  # noqa: E402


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
    print(f"env: SMART_CONV={os.environ.get('FUSION_MUSETALK_SMART_CONV','1(默认)')}  "
          f"GRAPH_PATTERNS={os.environ.get('FUSION_MUSETALK_GRAPH_PATTERNS','1(默认)')}")

    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)

    img = D.imread_unicode(Path(args.ref))
    crop = D.crop_square(img, D.detect_face_box(img), 256)
    latents = pipe.get_latents_for_unet(crop).astype(mx.float16)
    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=25).astype(mx.float16)
    mx.eval(latents, chunks)

    lb = mx.broadcast_to(latents, (B, 8, 32, 32))
    aud = mx.broadcast_to(apply_pe(chunks[:1]), (B,) + apply_pe(chunks[:1]).shape[1:])
    pred = pipe._run_unet(lb, aud, None)
    mx.eval(pred)

    # 报一下 conv 是否被 SmartConv 包装
    from fusion_mlx.graph_opt import SmartConv2d
    n_smart = sum(1 for m in pipe.vae.decoder.modules() if isinstance(m, SmartConv2d))
    print(f"  decoder 内 SmartConv2d 数量: {n_smart}")

    def bench(fn, warmup=3, repeats=10):
        for _ in range(warmup):
            mx.eval(fn())
        ts = []
        for _ in range(repeats):
            t = time.perf_counter()
            mx.eval(fn())
            ts.append(time.perf_counter() - t)
        return float(np.median(ts))

    t_dec = bench(lambda: pipe.decode_to_array(pred))
    t_comp = bench(lambda: mx.compile(lambda p: pipe.decode_to_array(p))(pred))
    print(f"  VAE.decode  eager    {t_dec*1000:8.1f} ms   {B/t_dec:5.1f} face/s")
    print(f"  VAE.decode  compiled {t_comp*1000:8.1f} ms   {B/t_comp:5.1f} face/s")

    # 峰值利用率（按 21.2 TFLOPS fp16 理论峰值折算）
    flops = 2 * B * (3 * 512 * 512 * 32 * 32 * 9
                     + 4 * 3 * (512 * 512 * 32 * 32 * 9) * 2
                     + 3 * 2 * (512 * 512 * 64 * 64 + 256 * 256 * 128 * 128 + 128 * 128 * 256 * 256) * 9)
    print(f"  粗略 FLOPs≈{flops/1e9:.0f} GFLOP → 有效 {flops/t_dec/1e12:.2f} TFLOPS "
          f"(M1 Max fp16 峰值约 21.2 → {flops/t_dec/1e12/21.2*100:.0f}%)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
