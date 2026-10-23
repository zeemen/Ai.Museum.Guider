#!/usr/bin/env bash
# 阶段 1：conda 装编译工具链（免 sudo），只为后续 torch.compile / 可选 flash-attn 编译
set -u
export PATH="$HOME/d0/miniconda3/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'

MIRROR=https://mirrors.tuna.tsinghua.edu.cn/anaconda/cloud/conda-forge

echo "[1/2] 安装 gcc/gxx 13 + binutils（conda-forge via tuna）"
conda install -n flashhead -y --override-channels -c "$MIRROR" \
  gcc_linux-64=13 gxx_linux-64=13 binutils_linux-64=2.40 make 2>&1 | tail -25

echo "[2/2] 校验"
export PATH="$HOME/d0/miniconda3/envs/flashhead/bin:$PATH"
for c in gcc g++ x86_64-conda-linux-gnu-gcc make; do
  p=$(command -v $c 2>/dev/null) && echo "OK  $c -> $p" || echo "--  $c 仍缺"
done
gcc --version 2>/dev/null | head -1
echo "--- 冒烟：编译一个空 C 文件"
printf 'int main(void){return 0;}\n' > /tmp/t.c
gcc /tmp/t.c -o /tmp/t && /tmp/t && echo "编译+运行 OK"
echo DONE
