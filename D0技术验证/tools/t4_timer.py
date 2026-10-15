#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0 技术验证 · T4 延迟打点器

零依赖，Python >= 3.8（标准库 only）。

===== 它测什么 =====
数字人口型引擎的 T4 —— 「首帧可下发延迟」。这是 D0-1 的核心指标。

打点定义（与《D0-验证执行计划》§2.1 逐字一致）：

    T3'  音频切片送入引擎的时刻
    T4a  首帧推理完成时刻
    T4b  首帧编码完成、可下发的时刻
    T4  = T4b - T3'          <- 本项验证的核心指标

通过标准：T4 <= 300ms（目标） / <= 500ms（不可逾越）

===== 怎么用 =====
把下面这段照抄进推理脚本的对应位置（不要改顺序）：

    from t4_timer import T4Timer

    timer = T4Timer(warmup_runs=5)     # 前 5 轮记为冷启动，不计入稳态统计

    # ---- 每轮推理 ----
    timer.mark_audio_in()              # 音频切片送入引擎
    first_frame = engine.infer(chunk)  # 你的推理调用
    timer.mark_first_frame()           # 首帧推理完成
    payload = encoder.encode(first_frame)
    timer.mark_encoded()               # 首帧编码完成、可下发
    timer.end_turn()                   # 收口，落一条样本

    # ---- 收尾 ----
    timer.report()                     # 打印统计（同时写入报告文件）
    timer.dump_csv("t4_samples.csv")   # 导出逐轮明细

===== 自检 =====
    python t4_timer.py --selftest
"""

from __future__ import annotations

import argparse
import csv
import os
import statistics
import sys
import time
from typing import List, NamedTuple, Optional

# 判定阈值（D0 计划 §2.1）
TARGET_MS = 300.0   # 目标
LIMIT_MS = 500.0    # 不可逾越


class Sample(NamedTuple):
    turn: int
    phase: str          # "cold" 冷启动 / "steady" 稳态
    infer_ms: float     # T4a - T3'
    encode_ms: float    # T4b - T4a
    t4_ms: float        # T4b - T3'


def _ms(seconds: float) -> float:
    return seconds * 1000.0


def _pct(values: List[float], p: float) -> float:
    """线性插值分位数。p 取 0.5 / 0.95。"""
    if not values:
        return float("nan")
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    pos = (len(ordered) - 1) * p
    low = int(pos)
    high = min(low + 1, len(ordered) - 1)
    frac = pos - low
    return ordered[low] * (1.0 - frac) + ordered[high] * frac


class T4Timer:
    """T4 打点器。线程内使用即可；不保证跨线程安全。"""

    def __init__(self, warmup_runs: int = 5, label: str = "T4") -> None:
        self.warmup_runs = int(warmup_runs)
        self.label = label
        self._t_audio_in: Optional[float] = None
        self._t_first_frame: Optional[float] = None
        self._t_encoded: Optional[float] = None
        self._turn = 0
        self.samples: List[Sample] = []

    # ---------- 打点 ----------
    def mark_audio_in(self) -> None:
        """T3'：音频切片送入引擎。每轮以此开始。"""
        self._t_audio_in = time.perf_counter()
        self._t_first_frame = None
        self._t_encoded = None

    def mark_first_frame(self) -> None:
        """T4a：首帧推理完成。"""
        if self._t_audio_in is None:
            raise RuntimeError("mark_first_frame() 之前必须先调用 mark_audio_in()")
        self._t_first_frame = time.perf_counter()

    def mark_encoded(self) -> None:
        """T4b：首帧编码完成、可下发。"""
        if self._t_first_frame is None:
            raise RuntimeError("mark_encoded() 之前必须先调用 mark_first_frame()")
        self._t_encoded = time.perf_counter()

    def end_turn(self) -> Sample:
        """收口本轮并落一条样本。"""
        if self._t_audio_in is None or self._t_encoded is None:
            raise RuntimeError("一轮未走完：需要 audio_in -> first_frame -> encoded 三个打点")
        self._turn += 1
        infer = _ms(self._t_first_frame - self._t_audio_in)
        encode = _ms(self._t_encoded - self._t_first_frame)
        t4 = _ms(self._t_encoded - self._t_audio_in)
        phase = "cold" if self._turn <= self.warmup_runs else "steady"
        s = Sample(self._turn, phase, infer, encode, t4)
        self.samples.append(s)
        self._t_audio_in = None
        self._t_first_frame = None
        self._t_encoded = None
        return s

    # ---------- 统计 ----------
    def _values(self, phase: str) -> List[float]:
        return [s.t4_ms for s in self.samples if s.phase == phase]

    def report(self, out_path: Optional[str] = None) -> str:
        cold = self._values("cold")
        steady = self._values("steady")
        lines: List[str] = []
        lines.append("=" * 62)
        lines.append(f"{self.label} 延迟报告  （总样本 {len(self.samples)} 轮）")
        lines.append("=" * 62)

        if cold:
            lines.append("")
            lines.append(f"[冷启动] {len(cold)} 轮  均值 {statistics.fmean(cold):.1f} ms")
            lines.append("         （冷启动单独记录，不计入稳态统计 —— 与稳态差异通常极大）")

        if not steady:
            lines.append("")
            lines.append("!! 稳态样本为 0 —— 请确认 warmup_runs 设置与推理轮数（D0 要求 >=100 次样本）")
        else:
            p50 = _pct(steady, 0.50)
            p95 = _pct(steady, 0.95)
            avg = statistics.fmean(steady)
            lo, hi = min(steady), max(steady)
            lines.append("")
            lines.append(f"[稳态] {len(steady)} 轮")
            lines.append(f"        P50 = {p50:.1f} ms")
            lines.append(f"        P95 = {p95:.1f} ms      <- 判定以此为准")
            lines.append(f"        均值 = {avg:.1f} ms   最小 {lo:.1f} / 最大 {hi:.1f}")

            lines.append("")
            if p95 <= TARGET_MS:
                verdict = f"PASS  (P95 {p95:.1f} ms <= 目标 {TARGET_MS:.0f} ms)"
            elif p95 <= LIMIT_MS:
                verdict = (f"CONDITIONAL  (P95 {p95:.1f} ms 超目标 {TARGET_MS:.0f} ms，"
                           f"但未越过 {LIMIT_MS:.0f} ms) -> 须实测降级策略")
            else:
                verdict = (f"FAIL  (P95 {p95:.1f} ms 已越过不可逾越线 {LIMIT_MS:.0f} ms) "
                           f"-> 换引擎 / 提高预生成覆盖率")
            lines.append(f"判定：{verdict}")

            if len(steady) < 100:
                lines.append("")
                lines.append(f"!! 样本量 {len(steady)} < 100 —— D0 计划要求 >=100 次样本，当前结论仅供参考")

        lines.append("=" * 62)
        text = "\n".join(lines)
        print(text)

        if out_path:
            with open(out_path, "w", encoding="utf-8") as fh:
                fh.write(text + "\n")
            print(f"\n[已写入] {out_path}")
        return text

    def dump_csv(self, path: str) -> None:
        with open(path, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["turn", "phase", "infer_ms", "encode_ms", "t4_ms"])
            for s in self.samples:
                w.writerow([s.turn, s.phase,
                            f"{s.infer_ms:.2f}", f"{s.encode_ms:.2f}", f"{s.t4_ms:.2f}"])
        print(f"[已写入] {path}  （逐轮明细，可直接贴进 D0 判定汇总表）")


# ---------------- 自检 ----------------
def _selftest() -> int:
    print("T4Timer 自检 —— 用人工 sleep 模拟一次 120ms 的推理\n")
    t = T4Timer(warmup_runs=2, label="SELFTEST")
    for i in range(1, 5):
        t.mark_audio_in()
        time.sleep(0.100)          # 模拟推理
        t.mark_first_frame()
        time.sleep(0.020)          # 模拟编码
        t.mark_encoded()
        s = t.end_turn()
        print(f"  turn {i} [{s.phase}] T4 = {s.t4_ms:.1f} ms")
    print()
    t.report()
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_selftest_t4.csv")
    t.dump_csv(out)
    try:
        os.remove(out)
        print("[自检清理] 已删除临时 CSV")
    except OSError:
        pass
    ok = all(100 <= s.t4_ms <= 200 for s in t.samples)
    print("\n自检结果：" + ("通过（打点与统计正常）" if ok else "异常，请检查打点顺序"))
    return 0 if ok else 1


def main() -> int:
    ap = argparse.ArgumentParser(description="D0 T4 延迟打点器")
    ap.add_argument("--selftest", action="store_true", help="跑一次自检，验证打点链路")
    args = ap.parse_args()
    if args.selftest:
        return _selftest()
    ap.print_help()
    print("\n提示：本工具设计为被推理脚本 import 使用，详见文件头部注释。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
