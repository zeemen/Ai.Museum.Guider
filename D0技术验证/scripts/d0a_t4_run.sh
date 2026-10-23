#!/usr/bin/env bash
# D0-A T4 打点 wrapper（在 WSL 内执行）
set -u
export PATH="$HOME/d0/miniconda3/envs/flashhead/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
cd "$HOME/d0/SoulX-FlashHead"

echo "=== timer selftest ==="
python "/mnt/d/Ai.Museum.Guider/D0技术验证/tools/t4_timer.py" --selftest 2>&1 | tail -2

echo "=== T4 run ==="
python "/mnt/d/Ai.Museum.Guider/D0技术验证/scripts/d0a_t4.py" --chunks "${1:-10}" 2>&1 \
  | grep -vE "Warning|warn|should be kept|TRAIN|not initialized|W[0-9]+" | tail -32
