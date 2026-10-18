#!/usr/bin/env bash
# =============================================================================
# D0-A 环境准备脚本（WSL2 · Ubuntu 22.04 / 24.04 · x86_64 + NVIDIA）
# -----------------------------------------------------------------------------
# 依据：D0技术验证/D0-作业指导书（Windows+WSL2·工程师版）V1.0.md §2 §3.1
# 目的：把「D-1 准备日」的 10 个步骤固化成一个可重入脚本，失败可断点续跑。
#
# 用法（★ 必须在 WSL 的 Linux 文件系统内执行，不要在 /mnt/c 或 /mnt/d 下）：
#   bash d0a_bootstrap.sh                 # 全流程（含 FlashAttention 源码编译，慢）
#   bash d0a_bootstrap.sh --no-flash-attn # 跳过 FlashAttention（先跑通再说）
#   bash d0a_bootstrap.sh --from 5        # 从第 5 阶段续跑
#   bash d0a_bootstrap.sh --check         # 只跑自检点 A/B，不改动任何环境
#   bash d0a_bootstrap.sh --help
#
# 阶段划分（--from 的编号）：
#   1 前置检查  2 镜像    3 Miniconda   4 Python 环境 + PyTorch
#   5 CUDA Toolkit        6 引擎代码    7 FlashAttention
#   8 FFmpeg              9 模型权重   10 对照素材（含 sha256 校验）
#   11 自检点 B
# =============================================================================
set -euo pipefail

# ---------------------------------------------------------------- 可调参数
D0_ROOT="${D0_ROOT:-$HOME/d0}"
REPO_DIR="$D0_ROOT/SoulX-FlashHead"
ENV_NAME="${ENV_NAME:-flashhead}"
PY_VER="${PY_VER:-3.10}"
TORCH_VER="${TORCH_VER:-2.7.1}"
TV_VER="${TV_VER:-0.22.1}"
CUDA_TAG="${CUDA_TAG:-cu128}"
FA_VER="${FA_VER:-2.8.3.post2}"
PIP_INDEX="${PIP_INDEX:-https://pypi.tuna.tsinghua.edu.cn/simple}"
TORCH_WHEEL_BASE="${TORCH_WHEEL_BASE:-https://mirrors.aliyun.com/pytorch-wheels}"
CKPT="${CKPT:-Soul-AILab/SoulX-FlashHead-1_3B}"
ASSETS_SRC="${ASSETS_SRC:-/mnt/d/Ai.Museum.Guider/D0技术验证/assets}"
MIN_FREE_GB="${MIN_FREE_GB:-60}"

FROM=1
CHECK_ONLY=0
WITH_FA=1
FA_PREBUILT=1
STAGE=0
LOG=""

# ---------------------------------------------------------------- 输出helper
c_g=$'\033[32m'; c_r=$'\033[31m'; c_y=$'\033[33m'; c_b=$'\033[36m'; c_0=$'\033[0m'
say()  { printf '%s\n' "$*"; }
head2() { printf '\n%s==== 第 %s 阶段 · %s ====%s\n' "$c_b" "$1" "$2" "$c_0"; }
ok()   { printf '%s  OK  %s%s\n' "$c_g" "$*" "$c_0"; }
warn() { printf '%s WARN %s%s\n' "$c_y" "$*" "$c_0"; }
die()  { printf '%s  ERR %s%s\n' "$c_r" "$*" "$c_0"; exit 1; }

usage() { awk 'NR>1 && /^#/ { sub(/^# ?/, ""); print } NR>1 && !/^#/ { exit }' "$0"; exit 0; }

# ---------------------------------------------------------------- 参数解析
while [ $# -gt 0 ]; do
  case "$1" in
    --from)            FROM="${2:-1}"; shift 2 ;;
    --from=*)          FROM="${1#*=}"; shift ;;
    --check)           CHECK_ONLY=1; shift ;;
    --no-flash-attn)   WITH_FA=0; shift ;;
    --flash-attn-src)  FA_PREBUILT=0; shift ;;
    -h|--help)         usage ;;
    *) die "未知参数：$1（用 --help 看用法）" ;;
  esac
done

# ---------------------------------------------------------------- 日志与失败兜底
mkdir -p "$D0_ROOT/logs"
LOG="$D0_ROOT/logs/d0a_bootstrap_$(date +%Y%m%d_%H%M%S).log"
exec > >(tee -a "$LOG") 2>&1

trap 'rc=$?; if [ $rc -ne 0 ]; then
  printf "\n%s❌ 第 %s 阶段失败（退出码 %s）%s\n" "$c_r" "$STAGE" "$rc" "$c_0"
  printf "   日志：%s\n" "$LOG"
  printf "   修完后从该阶段续跑：bash %s --from %s\n" "$0" "$STAGE"
fi' EXIT

run_stage() {
  local n="$1" name="$2"
  STAGE="$n"
  if [ "$n" -lt "$FROM" ]; then
    printf '%s跳过%s 第 %s 阶段 · %s（--from %s）\n' "$c_y" "$c_0" "$n" "$name" "$FROM"
    return 1
  fi
  head2 "$n" "$name"
  return 0
}

crun() { conda run --no-capture-output -n "$ENV_NAME" "$@"; }

has_conda() { [ -x "$D0_ROOT/miniconda3/bin/conda" ]; }

conda_sh() {
  has_conda || die "找不到 $D0_ROOT/miniconda3（先跑第 3 阶段）"
  # shellcheck disable=SC1091
  source "$D0_ROOT/miniconda3/etc/profile.d/conda.sh"
}

# =============================================================================
# 1 前置检查
# =============================================================================
s1() {
  run_stage 1 "前置检查" || return 0
  local pwd_real; pwd_real="$(pwd -P)"
  case "$pwd_real" in
    /mnt/*) die "当前在 $pwd_real —— 绝不能在 /mnt 下工作（drvfs I/O 慢 5–10 倍，延迟数据作废）。先 cd ~ 再跑。" ;;
  esac
  case "$D0_ROOT" in
    /mnt/*) die "D0_ROOT=$D0_ROOT 指向 /mnt，必须放在 Linux 文件系统内（如 \$HOME/d0）" ;;
  esac
  ok "工作目录在 Linux 文件系统内：$D0_ROOT"

  command -v nvidia-smi >/dev/null || die "nvidia-smi 不存在（作业指导书 F-1：先装/更新 Windows 侧 NVIDIA 驱动，再 wsl --shutdown）"
  local gpu; gpu="$(nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader | head -1)"
  ok "GPU：$gpu"

  mkdir -p "$D0_ROOT"/{assets,tools,logs,out}
  local free_gb
  free_gb="$(df -BG --output=avail "$D0_ROOT" | tail -1 | tr -dc '0-9')"
  say "   可用空间：${free_gb}GB（门槛 ${MIN_FREE_GB}GB）"
  [ "${free_gb:-0}" -ge "$MIN_FREE_GB" ] || die "磁盘不足 ${MIN_FREE_GB}GB（作业指导书 §1.3）；先清理或扩 vhdx"
  ok "磁盘空间足够"
  say "   内核：$(uname -sr)　发行版：$(. /etc/os-release && echo "$PRETTY_NAME")"
}

# =============================================================================
# 2 HF 镜像
# =============================================================================
s2() {
  run_stage 2 "HF 镜像" || return 0
  export HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}"
  if ! grep -q 'HF_ENDPOINT' "$HOME/.bashrc" 2>/dev/null; then
    printf '\n# D0-A：HuggingFace 镜像（国内不设会卡死）\nexport HF_ENDPOINT=%s\n' "$HF_ENDPOINT" >> "$HOME/.bashrc"
    ok "已写入 ~/.bashrc"
  else
    ok "~/.bashrc 已有 HF_ENDPOINT"
  fi
  say "   本次生效值：$HF_ENDPOINT"
}

# =============================================================================
# 3 Miniconda
# =============================================================================
s3() {
  run_stage 3 "Miniconda" || return 0
  if has_conda; then ok "已存在：$("$D0_ROOT/miniconda3/bin/conda" --version)"; return 0; fi
  local url="https://repo.anaconda.com/miniconda/Miniconda3-latest-Linux-x86_64.sh"
  local sh="$D0_ROOT/miniconda.sh"
  say "   下载 $url"
  if command -v wget >/dev/null; then wget -q -O "$sh" "$url"; else curl -fsSL -o "$sh" "$url"; fi
  bash "$sh" -b -p "$D0_ROOT/miniconda3"
  rm -f "$sh"
  ok "$("$D0_ROOT/miniconda3/bin/conda" --version)"
}

# =============================================================================
# 4 Python 环境 + PyTorch
# =============================================================================
s4() {
  run_stage 4 "Python 环境 + PyTorch" || return 0
  conda_sh
  # conda 25+ 必须先显式接受默认通道 ToS，否则 create/install 直接抛 CondaToSNonInteractiveError
  "$D0_ROOT/miniconda3/bin/conda" tos accept --override-channels --channel https://repo.anaconda.com/pkgs/main >/dev/null 2>&1 || true
  "$D0_ROOT/miniconda3/bin/conda" tos accept --override-channels --channel https://repo.anaconda.com/pkgs/r >/dev/null 2>&1 || true
  if ! conda env list | grep -qE "^${ENV_NAME}\s"; then
    say "   创建环境 ${ENV_NAME}（python ${PY_VER}）"
    conda create -y -n "$ENV_NAME" "python=${PY_VER}" >/dev/null
  else
    ok "环境已存在：${ENV_NAME}"
  fi
  local cp_tag="cp${PY_VER//./}"
  local whl="torch-${TORCH_VER}%2B${CUDA_TAG}-${cp_tag}-${cp_tag}-manylinux_2_28_x86_64.whl"
  local vwhl="torchvision-${TV_VER}%2B${CUDA_TAG}-${cp_tag}-${cp_tag}-manylinux_2_28_x86_64.whl"
  say "   安装 torch ${TORCH_VER}+${CUDA_TAG}（阿里云镜像，约 2.5GB；官方源实测仅 94KB/s）"
  say "   ${TORCH_WHEEL_BASE}/${CUDA_TAG}/${whl}"
  crun pip install --no-cache-dir -i "$PIP_INDEX" \
      "${TORCH_WHEEL_BASE}/${CUDA_TAG}/${whl}" \
      "${TORCH_WHEEL_BASE}/${CUDA_TAG}/${vwhl}"
  local probe
  probe="$(crun python -c "import torch;print('OK' if torch.cuda.is_available() else 'CPU-ONLY', torch.__version__, torch.cuda.get_device_name(0) if torch.cuda.is_available() else '-')")"
  say "   $probe"
  case "$probe" in
    OK*) ok "CUDA 可用" ;;
    *) die "torch.cuda.is_available()=False（作业指导书 F-3：装成 CPU 版了，重装 cu128 wheel）" ;;
  esac
}

# =============================================================================
# 5 CUDA Toolkit（flash-attn 编译必需）
# =============================================================================
s5() {
  run_stage 5 "CUDA Toolkit" || return 0
  if [ "$WITH_FA" -eq 0 ] || [ "$FA_PREBUILT" -eq 1 ]; then
    ok "走预编译 flash-attn wheel → 不需要 nvcc，跳过 cuda-toolkit（省 3GB）"
    return 0
  fi
  conda_sh
  if crun sh -c 'command -v nvcc' >/dev/null 2>&1; then
    ok "nvcc 已就绪：$(crun sh -c 'nvcc --version | tail -1')"
    return 0
  fi
  say "   安装 cuda-toolkit=12.8（conda nvidia 通道，约 3GB，10–25 分钟）"
  crun conda install -y -c nvidia cuda-toolkit=12.8
  crun sh -c 'command -v nvcc' >/dev/null || die "nvcc 仍不可用（作业指导书 F-7）；可改用 apt：cuda-keyring + cuda-toolkit-12-8"
  ok "$(crun sh -c 'nvcc --version | tail -1')"
}

# =============================================================================
# 6 引擎代码
# =============================================================================
s6() {
  run_stage 6 "引擎代码" || return 0
  if [ -d "$REPO_DIR/.git" ]; then
    ok "已存在：$REPO_DIR"
  else
    say "   clone Soul-AILab/SoulX-FlashHead（★ 不要拉 seven-ocean 的 fork）"
    git clone --depth 1 https://github.com/Soul-AILab/SoulX-FlashHead "$REPO_DIR"
  fi
  say "   安装 requirements.txt + ninja"
  # requirements 里若含 flash-attn，pip 会走源码编译（1–2 小时）。这里剔除，交给第 7 阶段用预编译 wheel。
  grep -viE '^[[:space:]]*flash[-_]?attn' "$REPO_DIR/requirements.txt" > "$D0_ROOT/logs/req.no-fa.txt" || true
  say "   （已剔除 requirements 中的 flash-attn 行：$(grep -ciE '^[[:space:]]*flash[-_]?attn' "$REPO_DIR/requirements.txt" || echo 0) 行）"
  crun pip install --no-cache-dir -i "$PIP_INDEX" -r "$D0_ROOT/logs/req.no-fa.txt"
  crun pip install --no-cache-dir -i "$PIP_INDEX" ninja
  ok "依赖安装完成"
}

# =============================================================================
# 7 FlashAttention
# =============================================================================
s7() {
  run_stage 7 "FlashAttention" || return 0
  if [ "$WITH_FA" -eq 0 ]; then
    warn "按 --no-flash-attn 跳过。注意：引擎多半 import flash_attn，跳过后 Day 1 可能起不来。"
    return 0
  fi
  if crun python -c "import flash_attn" >/dev/null 2>&1; then
    ok "已安装：$(crun python -c 'import flash_attn;print(flash_attn.__version__)')"
    return 0
  fi
  if [ "$FA_PREBUILT" -eq 1 ]; then
    local cp_tag="cp${PY_VER//./}"
    local tmj="torch${TORCH_VER%.*}"
    local abi_flag
    abi_flag="$(crun python -c 'import torch;print("TRUE" if torch._C._GLIBCXX_USE_CXX11_ABI else "FALSE")' 2>/dev/null | tail -1 || echo FALSE)"
    [ -n "$abi_flag" ] || abi_flag=FALSE
    local whl="flash_attn-${FA_VER}%2Bcu12${tmj}cxx11abi${abi_flag}-${cp_tag}-${cp_tag}-linux_x86_64.whl"
    local url="https://github.com/Dao-AILab/flash-attention/releases/download/v${FA_VER}/${whl}"
    say "   预编译 wheel（torch ABI=${abi_flag}）："
    say "   $url"
    if crun pip install --no-cache-dir -i "$PIP_INDEX" "$url"; then
      if crun python -c "import flash_attn" >/dev/null 2>&1; then
        ok "flash_attn $(crun python -c 'import flash_attn;print(flash_attn.__version__)')（预编译，零编译）"
        return 0
      fi
      warn "wheel 装上了但 import 失败（大概率 ABI 不匹配），回退源码编译"
    else
      warn "预编译 wheel 下载/安装失败，回退源码编译"
    fi
  fi
  warn "源码编译 flash_attn ${FA_VER}：内存峰值可 >16GB、耗时 1–2 小时。"
  warn "源码编译需要 nvcc —— 若第 5 阶段被跳过，先 bash $0 --from 5 --flash-attn-src"
  local cuda_home="$D0_ROOT/miniconda3/envs/$ENV_NAME"
  CUDA_HOME="$cuda_home" MAX_JOBS="${MAX_JOBS:-4}" \
    crun pip install --no-cache-dir "flash_attn==${FA_VER}" --no-build-isolation
  crun python -c "import flash_attn" >/dev/null || die "flash_attn 导入失败"
  ok "flash_attn $(crun python -c 'import flash_attn;print(flash_attn.__version__)')"
}

# =============================================================================
# 8 FFmpeg
# =============================================================================
s8() {
  run_stage 8 "FFmpeg" || return 0
  conda_sh
  if crun sh -c 'command -v ffmpeg' >/dev/null 2>&1; then
    ok "$(crun sh -c 'ffmpeg -version | head -1')"
    return 0
  fi
  say "   环境内没有 ffmpeg，用 conda-forge 装（免 sudo）"
  crun conda install -y -c conda-forge ffmpeg=7
  ok "$(crun sh -c 'ffmpeg -version | head -1')"
}

# =============================================================================
# 9 模型权重
# =============================================================================
s9() {
  run_stage 9 "模型权重" || return 0
  export HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}"
  crun pip install --no-cache-dir -i "$PIP_INDEX" "huggingface_hub[cli]"
  local hfcli
  if crun sh -c 'command -v hf' >/dev/null 2>&1; then hfcli="hf download"; else hfcli="huggingface-cli download"; fi
  say "   下载器：$hfcli"
  mkdir -p "$REPO_DIR/models"
  if [ -d "$REPO_DIR/models/SoulX-FlashHead-1_3B" ] && [ -n "$(ls -A "$REPO_DIR/models/SoulX-FlashHead-1_3B" 2>/dev/null)" ]; then
    ok "权重目录已存在"
  else
    say "   下载 $CKPT（HF_ENDPOINT=$HF_ENDPOINT）"
    ( cd "$REPO_DIR" && crun $hfcli "$CKPT" --local-dir "./models/SoulX-FlashHead-1_3B" )
  fi
  if [ -d "$REPO_DIR/models/wav2vec2-base-960h" ]; then
    ok "wav2vec2 已存在"
  else
    ( cd "$REPO_DIR" && crun $hfcli facebook/wav2vec2-base-960h --local-dir "./models/wav2vec2-base-960h" )
  fi
  say "   权重体积："
  du -sh "$REPO_DIR/models"/* 2>/dev/null | sed 's/^/     /'
  say "   目录内容："
  ls "$REPO_DIR/models/SoulX-FlashHead-1_3B" | sed 's/^/     /'
  ok "权重就绪"
}

# =============================================================================
# 10 对照素材（★ 跨机同一性靠 sha256 保证）
# =============================================================================
s10() {
  run_stage 10 "对照素材" || return 0
  [ -d "$ASSETS_SRC" ] || die "素材源不存在：$ASSETS_SRC（跨机对照必须用仓库里的那一份，不要另找）"
  cp -f "$ASSETS_SRC/ref_guide01_front_640x822.png" "$ASSETS_SRC/test_audio_xiaoxiao_10p6s.wav" "$D0_ROOT/assets/"
  if [ -f "$ASSETS_SRC/SHA256SUMS" ]; then
    cp -f "$ASSETS_SRC/SHA256SUMS" "$D0_ROOT/assets/"
    ( cd "$D0_ROOT/assets" && sha256sum -c SHA256SUMS ) || die "素材 sha256 与仓库不一致 —— 两机对照不成立，先查文件是否被改动"
    ok "sha256 校验通过（与仓库逐字节一致）"
  else
    warn "仓库缺 SHA256SUMS，无法校验同一性；请手工对比："
    sha256sum "$D0_ROOT/assets"/*.png "$D0_ROOT/assets"/*.wav | sed 's/^/     /'
  fi
  say "   已就位："
  ls -lh "$D0_ROOT/assets" | sed 's/^/     /'
}

# =============================================================================
# 11 自检点 B
# =============================================================================
s11() {
  run_stage 11 "自检点 B" || return 0
  conda_sh
  local fail=0
  say "   [B1] torch / flash_attn"
  if crun python -c "import torch;print('     torch', torch.__version__, 'cuda', torch.cuda.is_available())" ; then
    :
  else
    say "     torch 导入失败"; fail=1
  fi
  if crun python -c "import flash_attn;print('     flash_attn', flash_attn.__version__)"; then :; else
    say "     flash_attn 缺失（--no-flash-attn 时属预期）"
  fi
  say "   [B2] 权重目录"
  if [ -d "$REPO_DIR/models/SoulX-FlashHead-1_3B" ]; then
    ls "$REPO_DIR/models/SoulX-FlashHead-1_3B" | sed 's/^/     /'
  else
    say "     缺失"; fail=1
  fi
  say "   [B3] 磁盘"
  df -h "$D0_ROOT" | tail -1 | sed 's/^/     /'
  say "   [B4] 素材"
  ls "$D0_ROOT/assets" | sed 's/^/     /'
  say ""
  if [ "$fail" -eq 0 ]; then
    ok "自检点 B 通过 —— D-1 完成"
    say ""
    say "下一步（作业指导书 §3.1，官方示例只验环境）："
    say "  ${c_y}cd $REPO_DIR && conda activate $ENV_NAME${c_0}"
    say "  ${c_y}bash inference_script_single_gpu_lite.sh${c_0}"
    say "  记录：是否出片 / 单次耗时 / ★ 冷启动耗时（必须与稳态分开记）"
  else
    warn "自检点 B 未全通过，见上面的缺失项"
    return 1
  fi
}

# =============================================================================
# main
# =============================================================================
if [ "$CHECK_ONLY" -eq 1 ]; then
  FROM=11
fi

say "${c_b}D0-A 环境准备${c_0}　root=$D0_ROOT　env=$ENV_NAME　python=$PY_VER　from=$FROM　flash-attn=$([ "$WITH_FA" -eq 1 ] && echo 装 || echo 跳过)"
say "日志：$LOG"

s1; s2; s3; s4; s5; s6
if [ "$CHECK_ONLY" -eq 1 ]; then
  s11 || exit 2
else
  s7; s8; s9; s10; s11
fi

STAGE=0
say ""
ok "全部完成。日志留在 $LOG"
