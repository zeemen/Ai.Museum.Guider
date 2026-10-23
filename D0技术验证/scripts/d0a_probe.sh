#!/usr/bin/env bash
# D0-A 环境探针：只读，不改任何东西
set -u
export PATH="$HOME/d0/miniconda3/envs/flashhead/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'

echo "=== python ==="
python -V 2>&1
which python

echo "=== 编译器 ==="
for c in gcc g++ cc x86_64-conda-linux-gnu-gcc x86_64-conda-linux-gnu-g++ nvcc; do
  p=$(which $c 2>/dev/null) && echo "OK  $c -> $p" || echo "--  $c 缺失"
done
gcc --version 2>/dev/null | head -1

echo "=== 关键包 ==="
pip list 2>/dev/null | grep -iE "^(torch|torchvision|torchaudio|flash|ninja|triton|nvidia|transformers|diffusers|accelerate|opencv|librosa)" 

echo "=== nvcc 真身（pip 包）==="
ls "$HOME/d0/miniconda3/envs/flashhead/lib/python3.10/site-packages/nvidia/cuda_nvcc/bin/" 2>/dev/null | head

echo "=== GPU ==="
nvidia-smi --query-gpu=name,memory.total,memory.used,driver_version --format=csv,noheader 2>&1

echo "=== 引擎 ==="
du -sh "$HOME/d0/SoulX-FlashHead" 2>/dev/null
ls "$HOME/d0/SoulX-FlashHead" 2>/dev/null

echo "=== 权重 ==="
find "$HOME/d0" -maxdepth 4 -name "*.safetensors" -o -maxdepth 4 -name "*.pth" 2>/dev/null | head -5
du -sh "$HOME"/d0/*model* "$HOME/.cache/huggingface" 2>/dev/null

echo "=== 出片产物 ==="
ls -la "$HOME/d0/out" 2>/dev/null

echo "=== 上次运行日志尾部 ==="
ls -t "$HOME/d0/logs"/*.log 2>/dev/null | head -3
