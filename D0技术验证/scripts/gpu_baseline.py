#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M1 Max GPU 算力基线 —— 给 D0-B 的性能结论提供硬上限参照。

回答：实测 6.5 fps 是「M1 Max 硬件就这个水平」还是「MLX 算子利用率低」？
做法：跑不同规模的 fp16 matmul / conv2d，算出实测 TFLOPS，与 M1 Max 理论峰值对比。

M1 Max 规格（Apple 官方）：32 核 GPU，约 10.4 TFLOPS fp16。
用法：python3 gpu_baseline.py
"""

from __future__ import annotations

import time

import mlx.core as mx
import numpy as np

PEAK_FP16_TFLOPS_M1MAX = 10.4


def bench(fn, warmup=3, repeats=10):
    for _ in range(warmup):
        mx.eval(fn())
    ts = []
    for _ in range(repeats):
        t = time.perf_counter()
        mx.eval(fn())
        ts.append(time.perf_counter() - t)
    return float(np.median(ts))


def main() -> int:
    print("=" * 68)
    print("M1 Max GPU 算力基线（MLX fp16）")
    print("=" * 68)
    print(f"理论峰值 fp16：{PEAK_FP16_TFLOPS_M1MAX} TFLOPS (32 核 GPU)")
    print(f"MLX 版本：{mx.__version__}   默认设备：{mx.default_device()}\n")

    print("[A] fp16 matmul（衡量 GEMM 路径）")
    print(f"    {'N':>6} {'ms':>9} {'TFLOPS':>9} {'利用率':>8}")
    for n in (1024, 2048, 4096):
        a = mx.random.normal((n, n)).astype(mx.float16)
        b = mx.random.normal((n, n)).astype(mx.float16)
        mx.eval(a, b)
        t = bench(lambda: a @ b)
        flops = 2 * n**3
        tflops = flops / t / 1e12
        print(f"    {n:>6} {t*1000:>9.2f} {tflops:>9.2f} {tflops/PEAK_FP16_TFLOPS_M1MAX*100:>7.1f}%")

    print("\n[B] conv2d（MuseTalk 的主要算子形态）")
    print(f"    {'shape':>28} {'ms':>9} {'TFLOPS':>9} {'利用率':>8}")
    cases = [
        ("256² 128c 3x3", (8, 256, 256, 128), 128),
        ("128² 256c 3x3", (8, 128, 128, 256), 256),
        ("64²  512c 3x3", (8, 64, 64, 512), 512),
    ]
    for label, x_shape, c in cases:
        x = mx.random.normal(x_shape).astype(mx.float16)
        w = mx.random.normal((c, 3, 3, c)).astype(mx.float16)
        mx.eval(x, w)
        t = bench(lambda: mx.conv2d(x, w, padding=1))
        B, H, W, _ = x_shape
        flops = 2 * B * H * W * c * c * 9
        tflops = flops / t / 1e12
        print(f"    {label:>28} {t*1000:>9.2f} {tflops:>9.2f} {tflops/PEAK_FP16_TFLOPS_M1MAX*100:>7.1f}%")

    print("\n[C] 结论参照")
    print("    若 [A] 利用率 >60% 而 [B] 利用率 <30% → 瓶颈在 conv 算子实现，")
    print("       可通过算子替换/融合优化（但非本机可控，属 fusion-mlx 上游课题）。")
    print("    若 [A] 也 <40% → M1 Max 在 MLX 下整体算力受限（架构代差）。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
