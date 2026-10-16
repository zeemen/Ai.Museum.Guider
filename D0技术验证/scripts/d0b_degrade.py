#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0 §2.3 三种降级策略定量实测（+ AIGC 参考图复测）

D0 计划 §2.3 原文把三种降级策略挂在「T4 超标」之下；本机实测 T4 已通过
（P95 117.9ms ≤ 300ms），瓶颈在**稳态帧率**（12.9fps < 20fps 底线），
故按同一清单对**吞吐**做定量实测：

  策略一  提高预生成覆盖率   离线烘焙成片、命中即播（≤0.3s） → 实时系数 RTP
  策略二  降低实时分辨率     720p→540p 推理、终端放大        → 适用性判定
  策略三  抽帧 + 插值        半帧率推理、中间帧画面插值       → 能否达到 25fps

同时完成 D0-B 记录 §10.6「换 AIGC 定妆照复测」：默认参考图用
avatar/guide01/identity_ref 的三视图正面格（即梦 AIGC 产出，非 MetaHuman），
并顺带实测该图带耳麦细杆的「口型区干扰项」风险（D0 §2.2）。

用法（必须带调优变量，理由见 D0-B 记录 §7；不带则慢 ~2x）：
  FUSION_MUSETALK_GRAPH_PATTERNS=0 \
  FUSION_MUSETALK_MLX_CACHE_LIMIT=17179869184 \
      .venv/bin/python scripts/d0b_degrade.py [--stride 2] [--batch 8]

产出（outputs/）：
  d0b_degrade_report.json      三策略全部实测数字
  d0b_aigc_full.mp4            全帧率（12.9fps 逐帧）成片 —— 质量基准
  d0b_aigc_interp.mp4          抽帧+插值成片 —— 观感评审对象
  d0b_interp_sample_*.png      插值帧采样（评审用）
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import d0b_infer as D  # noqa: E402

D.register_shim()

import mlx.core as mx  # noqa: E402
import numpy as np  # noqa: E402


# ──────────────────────── 渲染核心（最优路径） ────────────────────────
def build_compiled_render(pipe, warm_shapes):
    """unet + vae.decode 的 mx.compile 联合图（D0-B 记录 §6 台阶④ 的最优路径）。

    输入必须是 fp16（compile 内部不做 astype，fp32 输入会把整图升格 fp32）。
    返回 fn(lat_batch_fp16, chunks_fp16) -> mx array (B,256,256,3) RGB float[0,1]。
    """
    def full_fn(lat, aud):
        p = pipe._run_unet(lat, aud, None)
        return pipe.decode_to_array(p)

    fn = mx.compile(full_fn)
    for b in warm_shapes:            # 每种 batch 形状各触发一次编译，避免计入计时
        lb = mx.zeros((int(b), 8, 32, 32), dtype=mx.float16)
        cb = mx.zeros((int(b), 50, 384), dtype=mx.float16)
        mx.eval(fn(lb, cb))
    return fn


def render_all(fn, latents, chunks, batch: int):
    """显式 batch 循环渲染（生产建议：不要依赖 render() 的自动分块，见记录 §7.2）。

    返回 (faces_uint8_bgr (N,256,256,3), gpu_seconds)。
    """
    n = int(chunks.shape[0])
    outs = []
    t0 = time.perf_counter()
    for i in range(0, n, batch):
        b = min(batch, n - i)
        lb = mx.broadcast_to(latents, (b, 8, 32, 32))
        cb = chunks[i:i + b]
        outs.append(np.array(fn(lb, cb)))          # 回读 (B,256,256,3) RGB float
    gpu_s = time.perf_counter() - t0
    faces = np.concatenate(outs, axis=0)
    faces = (faces * 255.0).round().astype(np.uint8)[..., ::-1]   # → BGR uint8
    return faces, gpu_s


def interpolate_faces(faces: np.ndarray, n_out: int, stride: int) -> np.ndarray:
    """分段线性插值补帧：真实帧落在 0, stride, 2*stride, …，其间线性过渡。

    stride=2 时退化为 out[2i]=faces[i]、out[2i+1]=(faces[i]+faces[i+1])/2。
    """
    n = faces.shape[0]
    out = np.empty((n_out, *faces.shape[1:]), dtype=np.uint8)
    f32 = faces.astype(np.float32)
    for k in range(n - 1):
        i0 = k * stride
        i1 = min(i0 + stride, n_out)
        seg = np.linspace(0.0, 1.0, i1 - i0, endpoint=False)[:, None, None, None]
        out[i0:i1] = (f32[k] * (1.0 - seg) + f32[k + 1] * seg).round().astype(np.uint8)
    tail = (n - 1) * stride
    if tail < n_out:
        out[tail:] = faces[-1]
    return out


def composite_and_encode(img, faces, box, fps, out_path: Path):
    """贴回 + VideoWriter 编码；返回 (耗时秒, 帧数)。纯 CPU 部分。"""
    import cv2

    h, w = img.shape[:2]
    t0 = time.perf_counter()
    vw = cv2.VideoWriter(str(out_path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
    for f in faces:
        vw.write(D.paste_back(img, f, box))
    vw.release()
    return time.perf_counter() - t0, faces.shape[0]


# ──────────────────────── 主流程 ────────────────────────
def main() -> int:
    ap = argparse.ArgumentParser(description="D0 §2.3 降级策略定量实测")
    ap.add_argument("--models", default=str(HERE.parent / "models" / "MuseTalk-1.5-fp16"))
    ap.add_argument("--ref", default=str(HERE.parent / "outputs" / "guide01_v1_front_aigc.jpg"))
    ap.add_argument("--face-box", default="115,55,460",
                    help="AIGC 三视图正面格的人脸框 x,y,size（左上角坐标 + 边长）")
    ap.add_argument("--audio", default=str(HERE.parent.parent / "Ai-Guider-GitHub" / "opentalking-2D-Ai"
                                          / "opentalking" / "assets" / "voices" / "system"
                                          / "indextts-xiaoxiao-cn" / "prompt.wav"))
    ap.add_argument("--out", default=str(HERE.parent / "outputs"))
    ap.add_argument("--fps", type=int, default=25)
    ap.add_argument("--strides", default="2,3,4",
                    help="抽帧步长列表（2=半帧率 12.5fps；依次测完整权衡曲线）")
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--baseline-ref", default=None,
                    help="可选：另跑一张参考图的全帧基线（对照用）")
    args = ap.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    report = {
        "engine": "MuseTalk-1.5-fp16 via fusion-mlx 0.10.13 / MLX 0.32.4",
        "machine": "Apple M1 Max / 32GB",
        "tuning": {
            "FUSION_MUSETALK_GRAPH_PATTERNS": os.environ.get("FUSION_MUSETALK_GRAPH_PATTERNS", "(未设)"),
            "FUSION_MUSETALK_MLX_CACHE_LIMIT": os.environ.get("FUSION_MUSETALK_MLX_CACHE_LIMIT", "(未设)"),
        },
        "ref": Path(args.ref).name,
        "face_box": args.face_box,
        "batch": args.batch,
        "strides": args.strides,
    }

    from fusion_mlx.video.musetalk_mlx import MuseTalkPipeline

    print(f"→ 加载权重 …")
    pipe = MuseTalkPipeline.from_pretrained_mlx(args.models)
    pipe.astype(mx.float16)

    manual = tuple(int(v) for v in args.face_box.split(","))
    img = D.imread_unicode(Path(args.ref))
    if img is None:
        raise SystemExit(f"读不到参考图：{args.ref}")
    print(f"→ 参考图 {Path(args.ref).name} {img.shape[1]}x{img.shape[0]}")
    box = D.detect_face_box(img, manual=manual)
    crop = D.crop_square(img, box, 256)
    D.imwrite_unicode(out_dir / "d0b_aigc_face_crop.png", crop)
    latents = pipe.get_latents_for_unet(crop).astype(mx.float16)
    mx.eval(latents)

    print("→ 音频前端 …")
    chunks = D.encode_audio_chunks(pipe, Path(args.audio), fps=args.fps).astype(mx.float16)
    mx.eval(chunks)
    n_frames = int(chunks.shape[0])
    audio_dur = n_frames / args.fps
    print(f"  {n_frames} 帧 @ {args.fps}fps = {audio_dur:.2f}s")
    report["audio_duration_s"] = round(audio_dur, 2)
    report["frames_full"] = n_frames

    strides = [int(s) for s in args.strides.split(",")]
    warm = {args.batch, max(1, n_frames % args.batch),
            max(1, ((n_frames + min(strides) - 1) // min(strides)) % args.batch)}
    fn = build_compiled_render(pipe, warm)

    # ════ 基线：全帧渲染（策略一的 RTP 分母；也是策略三的对照） ════
    print(f"\n[A] 全帧渲染基线 {n_frames} 帧（batch {args.batch}，compiled）")
    faces_full, t_gpu_full = render_all(fn, latents, chunks, args.batch)
    fps_full = n_frames / t_gpu_full
    print(f"  GPU {t_gpu_full:.1f}s → {fps_full:.1f} fps")
    report["baseline"] = {
        "frames": n_frames, "gpu_s": round(t_gpu_full, 2),
        "gpu_fps": round(fps_full, 2),
    }

    # ════ 策略三：抽帧 + 插值（多档 stride 权衡曲线） ════
    s3 = {}
    for stride in strides:
        n_half = (n_frames + stride - 1) // stride
        print(f"\n[B] 策略三 抽帧+插值：stride={stride} → 渲染 {n_half} 帧 → 插值回 {n_frames} 帧")
        chunks_half = chunks[::stride]
        faces_half, t_gpu_half = render_all(fn, latents, chunks_half, args.batch)
        ms_per_batch = t_gpu_half / max(1, (n_half + args.batch - 1) // args.batch) * 1000
        print(f"  GPU {t_gpu_half:.1f}s → {n_half/t_gpu_half:.1f} fps"
              f"（{ms_per_batch:.0f} ms/批{args.batch}）")

        t0 = time.perf_counter()
        faces_interp = interpolate_faces(faces_half, n_frames, stride)
        t_interp = time.perf_counter() - t0

        silent = out_dir / f"d0b_aigc_interp_s{stride}_silent.mp4"
        t_post, _ = composite_and_encode(img, faces_interp, box, args.fps, silent)
        total_wall = t_gpu_half + t_interp + t_post
        eff_fps = n_frames / total_wall
        print(f"  插值 {t_interp*1000:.0f} ms + 贴回编码 {t_post:.1f}s（CPU）"
              f" → wall {total_wall:.1f}s，有效输出 {eff_fps:.1f} fps"
              f"（播放 {audio_dur:.2f}s，余量 {audio_dur/total_wall:.2f}x）")

        # 评审样本：一个真实帧与其相邻插值帧并排
        mid = (n_frames // 2 // stride) * stride
        pair = np.concatenate([faces_interp[max(0, mid - 1)], faces_interp[mid]], axis=1)
        D.imwrite_unicode(out_dir / f"d0b_interp_sample_s{stride}.png", pair)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(silent),
                        "-i", args.audio, "-c:v", "copy", "-c:a", "aac",
                        "-shortest", str(out_dir / f"d0b_aigc_interp_s{stride}.mp4")],
                       check=False)

        s3[str(stride)] = {
            "render_frames": n_half,
            "gpu_s": round(t_gpu_half, 2),
            "ms_per_batch": round(ms_per_batch, 1),
            "interp_ms": round(t_interp * 1000, 1),
            "composite_encode_s": round(t_post, 2),
            "total_wall_s": round(total_wall, 2),
            "effective_output_fps": round(eff_fps, 2),
            "realtime_margin_x": round(audio_dur / total_wall, 3),
            "verdict": ("可实时（≥25fps 输出）" if eff_fps >= args.fps else
                        f"不足（有效 {eff_fps:.1f} < {args.fps} fps）"),
        }
    report["strategy3_frame_skip_interp"] = s3

    # 全帧对照成片（同参考图、逐帧渲染）—— 质量基准
    silent_full = out_dir / "d0b_aigc_full_silent.mp4"
    t_post_full, _ = composite_and_encode(img, faces_full, box, args.fps, silent_full)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(silent_full),
                    "-i", args.audio, "-c:v", "copy", "-c:a", "aac",
                    "-shortest", str(out_dir / "d0b_aigc_full.mp4")], check=False)

    # ════ 策略一：预生成 RTP ════
    gen_wall_full = t_gpu_full + t_post_full
    rtp = gen_wall_full / audio_dur
    print(f"\n[C] 策略一 预生成：全帧端到端 {gen_wall_full:.1f}s / 音频 {audio_dur:.2f}s → RTP {rtp:.2f}x")
    cov = {L: round(L * rtp, 1) for L in (3, 10, 30, 60, 180, 600)}
    report["strategy1_pregen"] = {
        "gen_wall_s": round(gen_wall_full, 2),
        "gpu_s": round(t_gpu_full, 2),
        "composite_encode_s": round(t_post_full, 2),
        "rtp_x": round(rtp, 3),
        "gen_time_by_audio_len_s": cov,
        "verdict": ("PASS（生成慢于播放，仅适合离线烘焙）" if rtp > 1.0
                    else "PASS（可实时）"),
    }

    # ════ 策略二：降分辨率适用性 ════
    post_share = t_post_full / gen_wall_full
    report["strategy2_lower_res"] = {
        "gpu_share": round(1 - post_share, 3),
        "post_share": round(post_share, 3),
        "engine_res_fixed": "VAE decoder 32²→64²→128²→256² 架构固定，输出恒为 256² 人脸裁剪",
        "verdict": "不适用（引擎算力与合成分辨率无关；降分辨率只省 CPU 贴回/编码部分）",
    }
    print(f"\n[D] 策略二 降分辨率：CPU 贴回+编码占端到端 {post_share*100:.0f}%，"
          f"GPU 引擎固定 256² → 降合成分辨率不削减引擎算力 → 不适用")

    (out_dir / "d0b_degrade_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n" + "=" * 62)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print("=" * 62)
    return 0


if __name__ == "__main__":
    sys.exit(main())
