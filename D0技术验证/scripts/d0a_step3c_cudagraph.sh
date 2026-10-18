#!/usr/bin/env bash
# 阶段 3C：CUDA Graph（reduce-overhead）+ GPU 利用率采样
# 目的：区分「compute-bound」还是「launch-bound」
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
unset TORCHDYNAMO_DISABLE || true
export CC=gcc CXX=g++
export WARM_CHUNKS=2
export D0A_COMPILE_MODE=reduce-overhead
cd "$HOME/d0/SoulX-FlashHead"

STAMP=$(date +%Y%m%d_%H%M%S)
LOG="$HOME/d0/logs/profile_cudagraph_$STAMP.log"
SMI="$HOME/d0/logs/gpu_sample_$STAMP.csv"

echo "LOG=$LOG"
echo "MODE=$D0A_COMPILE_MODE"

# 后台采样：每 0.5s 一行
( for i in $(seq 1 400); do
    nvidia-smi --query-gpu=timestamp,utilization.gpu,utilization.memory,clocks.sm,power.draw,temperature.gpu \
      --format=csv,noheader,nounits >> "$SMI" 2>/dev/null
    sleep 0.5
  done ) &
SMI_PID=$!

python "/mnt/d/Ai.Museum.Guider/D0技术验证/scripts/d0a_profile.py" --chunks 4 --tag cudagraph 2>&1 | tee "$LOG" | grep -E "PROFILE_JSON|^\{"

kill $SMI_PID 2>/dev/null || true
wait $SMI_PID 2>/dev/null || true

echo "--- 分段明细 ---"
grep -E "per step|decode video" "$LOG" | tail -24
echo "--- GPU 采样摘要（剔除空行）---"
python - "$SMI" <<'PY'
import sys, statistics
rows = [l.strip().split(",") for l in open(sys.argv[1]) if l.strip()]
rows = [r for r in rows if len(r) >= 6]
if rows:
    util = [float(r[1]) for r in rows]; clk = [float(r[3]) for r in rows]
    pw = [float(r[4]) for r in rows]; tmp = [float(r[5]) for r in rows]
    print(f"样本 {len(rows)}  利用率均值 {statistics.mean(util):.1f}%  峰值 {max(util):.0f}%")
    print(f"SM 时钟均值 {statistics.mean(clk):.0f}MHz 峰值 {max(clk):.0f}MHz")
    print(f"功耗均值 {statistics.mean(pw):.1f}W 峰值 {max(pw):.0f}W  温度峰值 {max(tmp):.0f}C")
    print("利用率直方：", {b: sum(1 for u in util if b <= u < b+20) for b in range(0, 101, 20)})
PY
