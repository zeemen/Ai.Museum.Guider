#!/usr/bin/env bash
# 阶段 2：把 conda 交叉前缀编译器暴露成 gcc/g++/cc/c++，并冒烟 torch.compile(inductor)
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'

echo "[1/3] 软链"
cd "$ENVP/bin"
for pair in "gcc:x86_64-conda-linux-gnu-gcc" "cc:x86_64-conda-linux-gnu-gcc" "g++:x86_64-conda-linux-gnu-g++" "c++:x86_64-conda-linux-gnu-g++"; do
  dst=${pair%%:*}; src=${pair##*:}
  if [ -x "$src" ]; then ln -sf "$src" "$dst"; else echo "源缺失: $src"; fi
done
ls -l gcc g++ cc c++ 2>/dev/null
gcc --version | head -1

echo "[2/3] 编译冒烟"
printf 'int main(void){return 0;}\n' > /tmp/t.c && gcc /tmp/t.c -o /tmp/t && /tmp/t && echo "gcc 编译+运行 OK"

echo "[3/3] torch / inductor 冒烟"
cd "$HOME/d0/SoulX-FlashHead"
CC=gcc CXX=g++ python - <<'PY'
import torch, time, os
print("torch", torch.__version__, "cuda", torch.cuda.is_available(), torch.cuda.get_device_name(0))
def f(a, b): return (a @ b).relu() * 2.0
a = torch.randn(1024, 1024, device="cuda"); b = torch.randn(1024, 1024, device="cuda")
t0 = time.time(); g = torch.compile(f); g(a, b); torch.cuda.synchronize()
print(f"inductor 首次编译 {time.time()-t0:.1f}s")
t0 = time.time()
for _ in range(10): g(a, b)
torch.cuda.synchronize(); print(f"编译后 10 次 {time.time()-t0:.3f}s")
# 记录 attention 后端
import flash_head.src.modules.flash_head_model as m
print("SAGE", getattr(m, "SAGE_ATTN_AVAILABLE", None), "FA3", getattr(m, "FLASH_ATTN_3_AVAILABLE", None), "FA2", getattr(m, "FLASH_ATTN_2_AVAILABLE", None))
PY
echo DONE
