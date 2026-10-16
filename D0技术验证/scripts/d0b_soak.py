#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0 §2.1 判据第 3 条 —— 连续 30 分钟无显存泄漏验证。

D0-B 通过 = 稳态 ≥25fps（不可逾越 20）且 T4 ≤300ms（不可逾越 500）
且 **连续 30 分钟无显存泄漏（占用平稳，无 OOM）** —— 三项「与」关系。
前两项已实测（见 D0-B 记录 §6），本脚本补齐第三项。

背景：fusion-mlx memory_stats 文档（#954）明确记载「长跑 compiled 循环存在
线性 active 增长（MLX graph/allocator 滞留）」——这正是本测试要复现/排除的对象。
因此**必须用生产路径**（compiled 联合图 + 显式 batch 8），不能用简化路径。

判定口径：
  · 用最小二乘拟合 active_mb 对时间的斜率（MB/min）；
    |斜率| < 5 MB/min → 平稳；5–20 → 观察；> 20 → 判定泄漏。
  · 全程无 MetalAllocationError / OOM。
  · peak（每采样区间重置）不单调抬升。

用法（生产最优配置）：
  FUSION_MUSETALK_GRAPH_PATTERNS=0 FUSION_MUSETALK_MLX_CACHE_LIMIT=17179869184 \
      .venv/bin/python scripts/d0b_soak.py --minutes 30

产出：outputs/d0b_soak.csv（逐采样）、outputs/d0b_soak_report.json（判定）
"""

from __future__ import annotations

import argparse
import csv
import json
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


def rss_mb() -> float:
    try:
        import psutil
        return psutil.Process().memory_info().rss / 1048576
    except Exception:
        return -1.0


def main() -> int:
    ap = argparse.ArgumentParser(description="D0-B 30 分钟无泄漏验证")
    ap.add_argument("--models", default=str(HERE.parent / "models" / "MuseTalk-1.5-fp16"))
    ap.add_argument("--ref", default=str(HERE.parent / "outputs" / "guide01_v1_front_aigc.jpg"))
    ap.add_argument("--face-box", default="345,285,460")
    ap.add_argument("--audio", default=str(HERE.parent.parent / "Ai-Guider-GitHub" / "opentalking-2D-Ai"
                                          / "opentalking" / "assets" / "voices" / "system"
                                          / "indextts-xiaoxiao-cn" / "prompt.wav"))
    ap.add_argument("--minutes", type=float, default=30.0)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--interval", type=float, default=10.0, help="采样间隔（秒）")
    ap.add_argument("--out", default=str(HERE.parent / "outputs"))
    args = ap.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / "d0b_soak.csv"
    json_path = out_dir / "d0b_soak_report.json"

    from fusion_mlx.video.musetalk_mlx import MuseTalkPipeline

    print("→ 加载权重 …")
    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)

    manual = tuple(int(v) for v in args.face_box.split(","))
    img = D.imread_unicode(Path(args.ref))
    box = D.detect_face_box(img, manual=manual)
    crop = D.crop_square(img, box, 256)
    latents = pipe.get_latents_for_unet(crop).astype(mx.float16)
    mx.eval(latents)
    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=25).astype(mx.float16)
    mx.eval(chunks)
    n_frames = int(chunks.shape[0])
    print(f"→ 载荷：{n_frames} 帧/循环 × {args.batch} 帧批，目标 {args.minutes:.0f} 分钟")

    # compiled 联合图（生产最优路径；预热 batch 与尾数形状）
    def full_fn(lat, aud):
        p = pipe._run_unet(lat, aud, None)
        return pipe.decode_to_array(p)

    fn = mx.compile(full_fn)
    for b in {args.batch, max(1, n_frames % args.batch)}:
        mx.eval(fn(mx.zeros((int(b), 8, 32, 32), dtype=mx.float16),
                   mx.zeros((int(b), 50, 384), dtype=mx.float16)))

    lat_bc = mx.broadcast_to(latents, (n_frames, 8, 32, 32))

    deadline = time.perf_counter() + args.minutes * 60.0
    rows = []
    iter_id, frames_total, oom_count = 0, 0, 0
    last_t, last_frames = time.perf_counter(), 0
    t_start = last_t
    next_sample = t_start + args.interval
    peak_interval = 0.0
    error = None

    print(f"→ 开始 {args.minutes:.0f} 分钟连续推理 …")
    with open(csv_path, "w", newline="") as fh:
        wr = csv.writer(fh)
        wr.writerow(["t_s", "iter", "frames_total", "fps_interval",
                     "active_mb", "cache_mb", "peak_interval_mb", "rss_mb"])
        try:
            while time.perf_counter() < deadline:
                iter_id += 1
                for i in range(0, n_frames, args.batch):
                    b = min(args.batch, n_frames - i)
                    out = fn(lat_bc[i:i + b], chunks[i:i + b])
                    mx.eval(out)
                    frames_total += b
                    if time.perf_counter() >= deadline:
                        break

                now = time.perf_counter()
                st = pipe.memory_stats()
                peak_interval = max(peak_interval, st["peak_mb"])

                if now >= next_sample:
                    dt = now - last_t
                    fps_i = (frames_total - last_frames) / dt if dt > 0 else 0.0
                    row = [round(now - t_start, 1), iter_id, frames_total,
                           round(fps_i, 2), st["active_mb"], st["cache_mb"],
                           round(peak_interval, 1), round(rss_mb(), 1)]
                    wr.writerow(row)
                    fh.flush()
                    rows.append(row)
                    print(f"  [{row[0]:7.1f}s] iter={iter_id:4d} frames={frames_total} "
                          f"fps={row[3]:6.2f} active={row[4]:7.1f}M cache={row[5]:7.1f}M "
                          f"peak_i={row[6]:7.1f}M rss={row[7]:7.1f}M")
                    pipe.reset_memory_peak()
                    peak_interval = 0.0
                    last_t, last_frames = now, frames_total
                    next_sample = now + args.interval
        except MemoryError as e:
            error, oom_count = f"MemoryError: {e}", oom_count + 1
            print(f"  ❌ OOM: {e}")
        except Exception as e:  # noqa: BLE001
            error = f"{type(e).__name__}: {e}"
            print(f"  ❌ 中断: {error}")

    elapsed = time.perf_counter() - t_start
    # ── 判定 ──
    summary = {
        "minutes_target": args.minutes,
        "elapsed_s": round(elapsed, 1),
        "iterations": iter_id,
        "frames_total": frames_total,
        "avg_fps": round(frames_total / elapsed, 2) if elapsed > 0 else None,
        "oom_count": oom_count,
        "error": error,
    }
    if len(rows) >= 4:
        t = np.array([r[0] for r in rows], dtype=np.float64)
        act = np.array([r[4] for r in rows], dtype=np.float64)
        cache = np.array([r[5] for r in rows], dtype=np.float64)
        peak = np.array([r[6] for r in rows], dtype=np.float64)
        slope = float(np.polyfit(t / 60.0, act, 1)[0])          # MB/min
        k = max(1, len(rows) // 5)
        summary.update({
            "active_slope_mb_per_min": round(slope, 2),
            "active_first20pct_mean_mb": round(float(act[:k].mean()), 1),
            "active_last20pct_mean_mb": round(float(act[-k:].mean()), 1),
            "active_max_mb": round(float(act.max()), 1),
            "cache_max_mb": round(float(cache.max()), 1),
            "peak_interval_max_mb": round(float(peak.max()), 1),
            "leak_verdict": ("平稳（无泄漏）" if abs(slope) < 5 else
                             ("观察（缓慢增长）" if slope < 20 else "疑似泄漏（>20 MB/min）")),
        })
    json_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n" + "=" * 60)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print("=" * 60)
    print(f"明细: {csv_path}\n判定: {json_path}")
    return 0 if error is None else 1


if __name__ == "__main__":
    sys.exit(main())
