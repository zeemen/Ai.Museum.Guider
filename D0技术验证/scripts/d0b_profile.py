#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0-B 瓶颈剖析 —— 逐项拆解 MuseTalk-1.5-MLX 在 M1 Max 上的推理开销。

回答三个问题：
  1. dtype 是否全程 fp16（任何 fp32 混入都会让 GPU 算力腰斩）
  2. UNet 与 VAE.decode 各占多少
  3. batch size 对吞吐的影响（找最优批大小）

用法：
    python3 d0b_profile.py
    python3 d0b_profile.py --batches 1,2,4,8,16,32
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
from mlx.utils import tree_flatten  # noqa: E402


def dtype_of(x) -> str:
    try:
        return str(x.dtype)
    except Exception:
        return type(x).__name__


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default=str(HERE.parent / "models" / "MuseTalk-1.5-fp16"))
    ap.add_argument("--ref", default=str(HERE.parent.parent / "MuseumGuideUE" / "ue" / "previews" / "导览员_半身.png"))
    ap.add_argument("--audio", default=str(HERE.parent.parent / "Ai-Guider-GitHub" / "opentalking-2D-Ai"
                                          / "opentalking" / "assets" / "voices" / "system"
                                          / "indextts-xiaoxiao-cn" / "prompt.wav"))
    ap.add_argument("--batches", default="1,2,4,8,16,32,64")
    args = ap.parse_args()

    from fusion_mlx.video.musetalk_mlx.pipeline_mlx import MuseTalkPipeline

    print("=" * 66)
    print("D0-B 瓶颈剖析  (M1 Max / 32GB / MLX fp16)")
    print("=" * 66)

    t0 = time.perf_counter()
    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)
    print(f"加载 {time.perf_counter()-t0:.2f}s   pipe.dtype={pipe.dtype}")

    # ---- 各网络 dtype ----
    print("\n[1] 网络参数 dtype")
    for name in ("vae", "unet", "whisper_encoder"):
        net = getattr(pipe, name, None)
        if net is None:
            print(f"    {name:16s} None")
            continue
        leaves = tree_flatten(net.parameters())
        dts = {str(v.dtype) for _, v in leaves}
        n = sum(v.size for _, v in leaves)
        print(f"    {name:16s} {n/1e6:8.1f}M 参数量  dtype={sorted(dts)}")

    # ---- 输入张量 dtype ----
    print("\n[2] 输入张量 dtype")
    img = D.imread_unicode(Path(args.ref))
    box = D.detect_face_box(img)
    crop = D.crop_square(img, box, 256)
    latents = pipe.get_latents_for_unet(crop)
    mx.eval(latents)
    print(f"    latents          {latents.shape}  {dtype_of(latents)}")

    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=25)
    mx.eval(chunks)
    print(f"    audio_chunks     {chunks.shape}  {dtype_of(chunks)}")

    audio_pe = None
    try:
        from fusion_mlx.video.musetalk_mlx.whisper.audio2feature import apply_pe
        audio_pe = apply_pe(chunks)
        mx.eval(audio_pe)
        print(f"    apply_pe(chunks) {audio_pe.shape}  {dtype_of(audio_pe)}")
    except Exception as e:
        print(f"    apply_pe 失败: {e}")

    # ---- 内存预算 ----
    print("\n[3] 内存预算（safe_batch_size 自动分块的依据）")
    st = pipe.memory_stats()
    print(f"    free={st['free_mb']}MB  active={st['active_mb']}MB  peak={st['peak_mb']}MB")
    print(f"    per_frame 估计={pipe._per_frame_mb()}MB   → safe_batch_size(512)={pipe.safe_batch_size(512)}")

    # ---- 分项计时 ----
    print("\n[4] UNet 单步 vs VAE.decode（batch=8，热身后取中位）")
    B = 8
    lb = mx.broadcast_to(latents, (B, 8, 32, 32))
    cb = chunks[:B]
    if audio_pe is not None:
        aud = audio_pe[:B]
    else:
        from fusion_mlx.video.musetalk_mlx.whisper.audio2feature import apply_pe
        aud = apply_pe(cb)

    print(f"    {'路径':>22} {'ms':>10} {'face/s':>9}   输入 dtype")
    for label, l_in, a_in in (
        ("fp32 输入（原始）", lb, aud),
        ("fp16 输入（astype）", lb.astype(mx.float16), aud.astype(mx.float16)),
    ):
        for _ in range(3):
            p = pipe.unet(l_in, mx.array([0]), a_in)
            mx.eval(p)
        ts = []
        for _ in range(5):
            t = time.perf_counter()
            p = pipe.unet(l_in, mx.array([0]), a_in)
            mx.eval(p)
            ts.append(time.perf_counter() - t)
        t_u = float(np.median(ts))
        print(f"    {'UNet ' + label:>22} {t_u*1000:>10.1f} {B/t_u:>9.1f}   {dtype_of(l_in)}")

        for _ in range(2):
            d = pipe.decode_latents(p)
        ts = []
        for _ in range(5):
            t = time.perf_counter()
            d = pipe.decode_latents(p)
            ts.append(time.perf_counter() - t)
        t_d = float(np.median(ts))
        print(f"    {'VAEdec ' + label:>22} {t_d*1000:>10.1f} {B/t_d:>9.1f}   {dtype_of(p)}")
        print(f"    {'端到端 ' + label:>22} {(t_u+t_d)*1000:>10.1f} {B/(t_u+t_d):>9.1f}")

    # ---- batch 扫描（走正确的 render 路径） ----
    print("\n[5] batch size 扫描（render() 正确 fp16 路径，含自动分块与回读）")
    print(f"    {'batch':>6} {'ms':>10} {'face/s':>9} {'ms/face':>9} {'peakMB':>8}")
    for B in [int(x) for x in args.batches.split(",")]:
        lb = mx.broadcast_to(latents, (B, 8, 32, 32))
        rep = (B + chunks.shape[0] - 1) // chunks.shape[0]
        cb = mx.concatenate([chunks] * rep, axis=0)[:B] if rep > 1 else chunks[:B]
        try:
            pipe.render(lb[:1], cb[:1])
        except Exception as e:
            print(f"    {B:>6}  首帧失败: {e}")
            continue
        pipe.reset_memory_peak()
        t = time.perf_counter()
        out = pipe.render(lb, cb)
        dt = time.perf_counter() - t
        peak = pipe.memory_stats()["peak_mb"]
        print(f"    {B:>6} {dt*1000:>10.1f} {B/dt:>9.1f} {dt/B*1000:>9.1f} {peak:>8}")

    print("\n提示：若 fp16 行显著快于 fp32 行，说明 dtype 就是主因；")
    print("      若 ms/face 随 batch 增大不降，说明 GPU 算力已打满（硬件上限）。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
