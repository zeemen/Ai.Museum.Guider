#!/usr/bin/env bash
# 阶段 0：GPU 稳态压测（60s 满载），确认时钟/功耗/温度是否被限
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
cd "$HOME/d0/SoulX-FlashHead"
CSV="$HOME/d0/logs/burn_$(date +%Y%m%d_%H%M%S).csv"
echo "CSV=$CSV"
nvidia-smi --query-gpu=timestamp,utilization.gpu,clocks.sm,power.draw,temperature.gpu,clocks_throttle_reasons.active \
  --format=csv,noheader >> "$CSV"   # 基线前

python - <<'PY' &
import torch, time
a = torch.randn(4096, 4096, device="cuda", dtype=torch.bfloat16)
b = torch.randn(4096, 4096, device="cuda", dtype=torch.bfloat16)
t0 = time.time(); n = 0
while time.time() - t0 < 60:
    for _ in range(20):
        a @ b
    torch.cuda.synchronize(); n += 20
print(f"BURN {n} matmuls in 60s -> {(n*2*4096**3)/(time.time()-t0)/1e12:.1f} TFLOPS")
PY
BURN=$!
for i in $(seq 1 60); do
  nvidia-smi --query-gpu=timestamp,utilization.gpu,clocks.sm,power.draw,temperature.gpu,clocks_throttle_reasons.active \
    --format=csv,noheader >> "$CSV"
  sleep 1
done
wait $BURN
python - "$CSV" <<'PY'
import sys, statistics
rows = [l.strip().split(",") for l in open(sys.argv[1]) if l.strip()]
rows = [r for r in rows if len(r) >= 6]
tail = rows[5:] if len(rows) > 20 else rows
u = [float(r[1]) for r in tail]; c = [float(r[2]) for r in tail]
p = [float(r[3]) for r in tail]; t = [float(r[4]) for r in tail]
print(f"稳态样本 {len(tail)}")
print(f"利用率 均值 {statistics.mean(u):.0f}%")
print(f"SM 时钟 均值 {statistics.mean(c):.0f}MHz  峰值 {max(c):.0f}MHz")
print(f"功耗 均值 {statistics.mean(p):.1f}W  峰值 {max(p):.0f}W")
print(f"温度 峰值 {max(t):.0f}C")
reasons = set(r[5].strip() for r in tail)
print("降频原因集合:", reasons)
PY
