#!/usr/bin/env bash
# 阶段 3A：eager 基线归因（复现现状 9.6 FPS 的分段构成）
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
export TORCHDYNAMO_DISABLE=1
export WARM_CHUNKS=1
cd "$HOME/d0/SoulX-FlashHead"
mkdir -p "$HOME/d0/logs"
LOG="$HOME/d0/logs/profile_eager_$(date +%Y%m%d_%H%M%S).log"
echo "LOG=$LOG"
python "/mnt/d/Ai.Museum.Guider/D0技术验证/scripts/d0a_profile.py" --chunks 4 --tag eager 2>&1 | tee "$LOG" | grep -E "per step|decode video|PROFILE_JSON|^\{" 
echo "--- 分段明细 ---"
grep -E "per step|decode video" "$LOG" | tail -24
