#!/usr/bin/env bash
# 阶段 4：Turbo 态正式测量
#   前置校验 → eager 对照 → compile(default) → cudagraph 三档
#   任一前置失败直接退出，不产出无效数据
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
export CC=gcc CXX=g++
export WARM_CHUNKS=2
cd "$HOME/d0/SoulX-FlashHead"
PROFILE="/mnt/d/Ai.Museum.Guider/D0技术验证/scripts/d0a_profile.py"
STAMP=$(date +%Y%m%d_%H%M%S)

echo "=========== 前置校验 ==========="
CLK=$(nvidia-smi --query-gpu=clocks.sm --format=csv,noheader,nounits | tr -d ' ')
echo "空载 SM 时钟: ${CLK}MHz"

# 30s 短压测，确认能 boost
python - > /tmp/burn.txt 2>&1 <<'PY' &
import torch, time
a = torch.randn(4096,4096,device="cuda",dtype=torch.bfloat16); b = torch.randn(4096,4096,device="cuda",dtype=torch.bfloat16)
t0=time.time(); n=0
while time.time()-t0 < 25:
    for _ in range(20): a @ b
    torch.cuda.synchronize(); n+=20
print(f"{(n*2*4096**3)/(time.time()-t0)/1e12:.1f}")
PY
BURN=$!
PEAK=0
for i in $(seq 1 25); do
  C=$(nvidia-smi --query-gpu=clocks.sm --format=csv,noheader,nounits | tr -d ' ')
  [ "$C" -gt "$PEAK" ] 2>/dev/null && PEAK=$C
  sleep 1
done
wait $BURN
TF=$(cat /tmp/burn.txt | tail -1)
echo "压测峰值 SM 时钟: ${PEAK}MHz   实测 bf16: ${TF} TFLOPS"

if [ "${PEAK:-0}" -lt 1200 ]; then
  echo "!! 前置校验失败：GPU 仍未 boost（峰值 ${PEAK}MHz < 1200MHz）"
  echo "!! 请确认 Armoury Crate 已切「狂暴/Turbo」且插电。本轮不产出数据。"
  exit 3
fi
echo "前置校验通过"

run_one () {
  local mode="$1" tag="$2" disable="$3"
  echo "=========== $tag (mode=$mode) ==========="
  ( unset TORCHDYNAMO_DISABLE
    [ "$disable" = "1" ] && export TORCHDYNAMO_DISABLE=1
    export D0A_COMPILE_MODE="$mode"
    python "$PROFILE" --chunks 4 --tag "$tag" 2>&1 | tee "$HOME/d0/logs/profile_${tag}_$STAMP.log" \
      | grep -E "PROFILE_JSON|^\{" )
  grep -hE "per step|decode video|color correction|encode motion" "$HOME/d0/logs/profile_${tag}_$STAMP.log" \
    | tail -8
}

run_one default  turbo_eager      1
run_one default  turbo_compile    0
run_one reduce-overhead turbo_cudagraph 0

echo "=========== 汇总 ==========="
python - "$HOME/d0/out" <<'PY'
import json, glob, os, statistics
for tag in ["turbo_eager", "turbo_compile", "turbo_cudagraph"]:
    p = os.path.expanduser(f"~/d0/out/profile_{tag}.json")
    if not os.path.exists(p): continue
    d = json.load(open(p))
    rows = [r for r in d["rows"] if not r["warm"]]
    med = statistics.median(r["total_ms"] for r in rows) / 1000
    fps = 24 / med
    print(f"{tag:16s} 中位 {med:.3f}s/chunk  {fps:5.1f} fps  {fps/25:.2f}x 实时  显存 {d['vram_peak_gb']}GB")
PY
