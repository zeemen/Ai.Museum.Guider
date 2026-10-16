#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0-B 最优配置搜索 —— 在 (cache_limit, batch) 网格上找 M1 Max 的最快端到端吞吐。

前置结论（本机实测，见 d0b_decode_bench.py / d0b_opt_experiment.py）：
  · fusion-mlx 默认的 GRAPH_PATTERNS=1 在 M1 Max 上是负优化（decode 986→557ms）
  · MLX allocator cache_limit 默认 1GiB 偏小，8GiB 明显更快（decode 553→393ms）
本脚本固定 GRAPH_PATTERNS=0（调用方需自行设置该 env），扫描 cache_limit × batch。

用法：
    FUSION_MUSETALK_GRAPH_PATTERNS=0 python3 d0b_best_config.py
    FUSION_MUSETALK_GRAPH_PATTERNS=0 python3 d0b_best_config.py --caches 8,12 --batches 8,16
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
    ap.add_argument("--caches", default="1,8,12,16", help="cache_limit GiB 列表")
    ap.add_argument("--batches", default="8,16,32", help="batch 列表")
    args = ap.parse_args()

    from fusion_mlx.video.musetalk_mlx.pipeline_mlx import MuseTalkPipeline
    from fusion_mlx.video.musetalk_mlx.whisper.audio2feature import apply_pe

    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)

    img = D.imread_unicode(Path(args.ref))
    crop = D.crop_square(img, D.detect_face_box(img), 256)
    latents = pipe.get_latents_for_unet(crop).astype(mx.float16)
    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=25).astype(mx.float16)
    mx.eval(latents, chunks)
    audio_all = apply_pe(chunks)

    # 编译 + 融合图（实证 1.03–1.06x，代价为零，保留）
    def full(lat, aud):
        return pipe.decode_to_array(pipe._run_unet(lat, aud, None))

    full_c = mx.compile(full)

    print("=" * 74)
    print("D0-B 最优配置搜索  (M1 Max / 32GB / fp16)")
    print(f"GRAPH_PATTERNS={os.environ.get('FUSION_MUSETALK_GRAPH_PATTERNS','1(默认)')}   "
          f"SMART_CONV={os.environ.get('FUSION_MUSETALK_SMART_CONV','1(默认)')}")
    print("=" * 74)
    print(f"{'cache':>7} {'batch':>6} {'ms':>10} {'fps':>8} {'ms/帧':>9} {'peakMB':>8} {'达标?':>7}")

    best = (0.0, None, None)
    for cl in [float(x) for x in args.caches.split(",")]:
        mx.set_cache_limit(int(cl * 1024**3)) if cl > 0 else mx.set_cache_limit(0)
        for B in [int(x) for x in args.batches.split(",")]:
            lb = mx.broadcast_to(latents, (B, 8, 32, 32))
            rep = (B + chunks.shape[0] - 1) // chunks.shape[0]
            aud = mx.concatenate([audio_all] * rep, axis=0)[:B] if rep > 1 else audio_all[:B]
            mx.eval(lb, aud)
            try:
                for _ in range(2):
                    mx.eval(full_c(lb, aud))
                pipe.reset_memory_peak()
                ts = []
                for _ in range(5):
                    t = time.perf_counter()
                    mx.eval(full_c(lb, aud))
                    ts.append(time.perf_counter() - t)
                dt = float(np.median(ts))
            except Exception as e:
                print(f"{cl:>6.0f}G {B:>6}   失败: {type(e).__name__}: {e}")
                continue
            peak = pipe.memory_stats()["peak_mb"]
            fps = B / dt
            ok = "✅" if fps >= 20 else "❌"
            print(f"{cl:>6.0f}G {B:>6} {dt*1000:>10.1f} {fps:>8.1f} {dt/B*1000:>9.1f} {peak:>8} {ok:>7}")
            if fps > best[0]:
                best = (fps, cl, B)

    print("=" * 74)
    if best[1] is not None:
        print(f"最优：cache_limit={best[1]:.0f}GiB  batch={best[2]}  → {best[0]:.1f} fps")
    print(f"D0-B 门槛：目标 ≥25fps / 不可逾越 ≥20fps")
    if best[0] >= 25:
        print("判定：达标 ✅")
    elif best[0] >= 20:
        print("判定：越过不可逾越线，但未达目标（勉强可用）⚠️")
    else:
        print(f"判定：不通过 ❌（差 {20/best[0]:.2f}x 才到不可逾越线）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
