#!/usr/bin/env bash
# D0-A 并发矩阵（开发环境：RTX 3080 Ti Laptop 16G）
#   A 单路基准（无约束）→ B 单路 8G 约束（模拟 4070 8G 档显存维度）
#   → C 2 路并发 → D 3 路并发（OOM 边界，允许失败）
# 口径：SM 585MHz 永久锁频 → 帧率 = 锁频状态上界；显存数据不受锁频影响，
#       可直接用于 8G 档「支持几路」的判断（裁决 39-a：只采信本项目实测）。
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
cd "$HOME/d0/SoulX-FlashHead"
WORKER=/mnt/d/Ai.Museum.Guider/D0技术验证/scripts/d0a_worker.py
STAMP=$(date +%Y%m%d_%H%M%S)
LOG=$HOME/d0/logs/concurrency_$STAMP.log
mkdir -p "$HOME/d0/logs" "$HOME/d0/out"
exec > >(tee "$LOG") 2>&1

echo "=========== 环境快照 ==========="
nvidia-smi --query-gpu=name,memory.total,clocks.sm,power.draw,temperature.gpu --format=csv,noheader
CLK=$(nvidia-smi --query-gpu=clocks.sm --format=csv,noheader,nounits | tr -d ' ')
echo "SM 时钟: ${CLK}MHz（锁频现状，帧率按此上界口径）"
echo

vmem_sample () {  # vmem_sample <标签> <持续时间秒>
  local tag="$1" dur="$2"
  ( for i in $(seq 1 $((dur))); do
      nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits
      sleep 1
    done > "/tmp/vmem_${tag}.txt" ) &
  VMEM_PID=$!
}

vmem_wait () { wait $VMEM_PID 2>/dev/null; PEAK=$(sort -n "/tmp/vmem_$1.txt" | tail -1); echo "GPU 总显存峰值($1): ${PEAK} MiB"; }

run_single () {  # run_single <tag> <mem_gb>
  local tag="$1" mem="$2"
  echo "=========== [$tag] 单路 mem_gb=$mem ==========="
  vmem_sample "$tag" 420
  if [ "$mem" = "0" ]; then
    python "$WORKER" --chunks 6 --tag "$tag" --slot 0
  else
    python "$WORKER" --chunks 6 --tag "$tag" --slot 0 --mem-gb "$mem"
  fi
  RC=$?
  vmem_wait "$tag"
  echo "[$tag] exit=$RC"; echo
  return $RC
}

run_multi () {  # run_multi <tag> <路数> <mem_gb>
  local tag="$1" n="$2" mem="$3"
  echo "=========== [$tag] ${n} 路并发 mem_gb=$mem ==========="
  vmem_sample "$tag" 600
  local pids=()
  for s in $(seq 0 $((n-1))); do
    if [ "$mem" = "0" ]; then
      python "$WORKER" --chunks 6 --tag "$tag" --slot "$s" &
    else
      python "$WORKER" --chunks 6 --tag "$tag" --slot "$s" --mem-gb "$mem" &
    fi
    pids+=($!)
  done
  local fail=0
  for pid in "${pids[@]}"; do wait "$pid" || fail=1; done
  vmem_wait "$tag"
  echo "[$tag] fail=$fail（1=有路退出异常，多为 OOM）"; echo
}

run_single A_base 0
run_single B_8gcap 8
run_multi  C_x2    2 0
run_multi  D_x3    3 0

echo "=========== 汇总 ==========="
python - <<'PY'
import json, glob, os
for f in sorted(glob.glob(os.path.expanduser("~/d0/out/concurrency_*.json"))):
    d = json.load(open(f))
    print(f"{d['tag']:10s} slot{d['slot']}  {d['fps_equiv']:5.2f} fps ({d['realtime_x']:.2f}x)  "
          f"显存峰值 {d['vram_peak_gb']:.2f} GB  mem_cap={d['mem_gb'] or '无'}")
PY
echo "完成：$LOG"
