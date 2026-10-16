#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0-B VAE decoder 逐层计时 —— 定位「83.7M 参数的解码器比 849.9M 的 UNet 慢 4 倍」的根因。

做法：给 decoder 的每个子模块打 monkeypatch 计时钩子，分别测
  conv_in / mid_block / up_block[0..3] / conv_out
在 batch=1 与 batch=8 下各跑一遍，看哪一层是热点、是否随 batch 有并行收益。

用法：
    python3 d0b_vae_profile.py
    python3 d0b_vae_profile.py --batches 1,8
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
import mlx.nn as nn  # noqa: E402
import numpy as np  # noqa: E402


def timed(method, sink):
    """包一层计时，把 (label, seconds) 追加到 sink。"""
    def wrapper(x):
        t = time.perf_counter()
        out = method(x)
        mx.eval(out)
        sink.append((getattr(method, "_label", method.__qualname__), time.perf_counter() - t))
        return out
    return wrapper


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default=str(HERE.parent / "models" / "MuseTalk-1.5-fp16"))
    ap.add_argument("--ref", default=str(HERE.parent.parent / "MuseumGuideUE" / "ue" / "previews" / "导览员_半身.png"))
    ap.add_argument("--audio", default=str(HERE.parent.parent / "Ai-Guider-GitHub" / "opentalking-2D-Ai"
                                          / "opentalking" / "assets" / "voices" / "system"
                                          / "indextts-xiaoxiao-cn" / "prompt.wav"))
    ap.add_argument("--batches", default="1,8")
    args = ap.parse_args()

    from fusion_mlx.video.musetalk_mlx.pipeline_mlx import MuseTalkPipeline
    from fusion_mlx.video.musetalk_mlx.whisper.audio2feature import apply_pe

    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)
    dec = pipe.vae.decoder

    img = D.imread_unicode(Path(args.ref))
    crop = D.crop_square(img, D.detect_face_box(img), 256)
    latents = pipe.get_latents_for_unet(crop).astype(mx.float16)
    mx.eval(latents)

    # decode 的输入是 UNet 输出的 4ch latent（不是 get_latents_for_unet 的 8ch 拼接）
    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=25).astype(mx.float16)
    mx.eval(chunks)
    audio_all = apply_pe(chunks)

    print("=" * 74)
    print("VAE decoder 逐层计时（fp16）")
    print("=" * 74)
    print(f"decoder 结构: conv_in → mid_block(resnet+attn+resnet) → "
          f"up_blocks×{len(dec.up_blocks)}(各 {len(dec.up_blocks[0].resnets)} resnet) → conv_out")

    for B in [int(x) for x in args.batches.split(",")]:
        lb = mx.broadcast_to(latents, (B, 8, 32, 32))
        aud = mx.broadcast_to(audio_all[0:1], (B,) + audio_all.shape[1:]) if audio_all.shape[0] < B else audio_all[:B]
        pred = pipe._run_unet(lb.astype(mx.float16), aud.astype(mx.float16), None)  # (B,4,32,32)
        mx.eval(pred)
        # 复刻 decode_to_array 的前半段：缩放 → NHWC → post_quant_conv
        z = (pred / pipe.scaling_factor).transpose(0, 2, 3, 1)
        z = pipe.vae.post_quant_conv(z)
        mx.eval(z)

        # ⚠️ MLX 的 Module 调用走 type(obj).__call__，patch 实例属性无效；
        #    改为手动分步调用 + 每步 mx.eval（测真实单层耗时，含同步）。
        def run_layers():
            steps = []
            t = time.perf_counter(); x = dec.conv_in(z); mx.eval(x)
            steps.append(("conv_in", time.perf_counter() - t))
            t = time.perf_counter(); x = dec.mid_block(x); mx.eval(x)
            steps.append(("mid_block", time.perf_counter() - t))
            for i, ub in enumerate(dec.up_blocks):
                t = time.perf_counter(); x = ub(x); mx.eval(x)
                steps.append((f"up_block[{i}]", time.perf_counter() - t))
            t = time.perf_counter(); x = dec.conv_out(nn.silu(dec.conv_norm_out(x))); mx.eval(x)
            steps.append(("conv_out", time.perf_counter() - t))
            return steps

        for _ in range(2):          # 热身
            run_layers()
        sink = run_layers()
        total = sum(dt for _, dt in sink)

        print(f"\n── batch={B} ──   decoder 总耗时 {total*1000:.1f} ms  "
              f"({B/total:.1f} face/s)")
        print(f"    {'层':<14}{'ms':>10}{'占比':>9}{'ms/face':>10}   输出 shape")
        acc = 0.0
        shape_note = {
            "conv_in": "(B,32,32,512)",
            "mid_block": "(B,32,32,512)",
            "up_block[0]": "(B,64,64,512)",
            "up_block[1]": "(B,128,128,256)",
            "up_block[2]": "(B,256,256,128)",
            "up_block[3]": "(B,256,256,128)",
            "conv_out": "(B,256,256,3)",
        }
        for label, dt in sink:
            acc += dt
            print(f"    {label:<14}{dt*1000:>10.1f}{dt/total*100:>8.1f}%{dt/B*1000:>10.2f}   {shape_note.get(label,'')}")
        print(f"    {'小计':<14}{acc*1000:>10.1f}{acc/total*100:>8.1f}%")
        print(f"    {'残差(转置/IO)':<14}{(total-acc)*1000:>10.1f}{(total-acc)/total*100:>8.1f}%")

    print("\n判读：若 up_block[2]/[3]（128×256 空间）占比压倒性且 ms/face 不随 batch 降，")
    print("      说明是 256² 高分辨率卷积的算力/带宽墙；若 conv 之外有明显残差，")
    print("      则是 NHWC↔NCHW 转置或 broadcast+reshape 的物化开销。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
