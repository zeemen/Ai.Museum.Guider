#!/usr/bin/env bash
# 阶段 3B：torch.compile 加速验证（默认 mode，可用 D0A_COMPILE_MODE 覆盖）
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
unset TORCHDYNAMO_DISABLE || true
export CC=gcc CXX=g++
export WARM_CHUNKS=${WARM_CHUNKS:-2}
export D0A_COMPILE_MODE=${D0A_COMPILE_MODE:-default}
cd "$HOME/d0/SoulX-FlashHead"

F=flash_head/src/pipeline/flash_head_pipeline.py
if ! grep -q 'D0A_COMPILE_MODE' "$F"; then
  cp -n "$F" "$F.orig-d0a"
  python - "$F" <<'PY'
import re, sys
f = sys.argv[1]
s = open(f).read()
s = s.replace("self.model = torch.compile(self.model)",
              'self.model = torch.compile(self.model, mode=os.environ.get("D0A_COMPILE_MODE", "default"))')
s = s.replace("self.vae.model.decode = torch.compile(self.vae.model.decode)",
              'self.vae.model.decode = torch.compile(self.vae.model.decode, mode=os.environ.get("D0A_COMPILE_MODE", "default"))')
s = s.replace("self.vae.decode = torch.compile(self.vae.decode)",
              'self.vae.decode = torch.compile(self.vae.decode, mode=os.environ.get("D0A_COMPILE_MODE", "default"))')
s = s.replace("self.vae.model.encode = torch.compile(self.vae.model.encode)",
              'self.vae.model.encode = torch.compile(self.vae.model.encode, mode=os.environ.get("D0A_COMPILE_MODE", "default"))')
open(f, "w").write(s)
print("patched")
PY
fi
grep -n "D0A_COMPILE_MODE" "$F"

LOG="$HOME/d0/logs/profile_compile_${D0A_COMPILE_MODE}_$(date +%Y%m%d_%H%M%S).log"
echo "LOG=$LOG  MODE=$D0A_COMPILE_MODE"
python "/mnt/d/Ai.Museum.Guider/D0技术验证/scripts/d0a_profile.py" --chunks 4 --tag "compile_${D0A_COMPILE_MODE}" 2>&1 | tee "$LOG" | grep -E "PROFILE_JSON|^\{" 
echo "--- 分段明细 ---"
grep -E "per step|decode video" "$LOG" | tail -24
