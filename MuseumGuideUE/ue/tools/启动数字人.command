#!/bin/bash
# ============================================================
#  数字人导览员 · 一键启动
#  双击本文件即可：启动指令网关 → 打开浏览器控制台 → 打开数字人窗口
#  退出：关闭数字人窗口后，按提示回车即可
# ============================================================

ROOT="/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman"
PROJ="$ROOT/MuseumGuideUE/MuseumGuideUE.uproject"
UE_BIN="/Users/zeemenzhou/UnrealEngine/UE_5.8/Engine/Binaries/Mac/UnrealEditor"
GATEWAY="$ROOT/guide-agent/server/ue-gateway.js"
CONSOLE="$ROOT/MuseumGuideUE/ue/tools/guide-console.html"
MAP="/Game/Maps/M_GuideDemo"
PORT=8890
GW_LOG="/tmp/guide_gateway.log"

GW_PID=""

cleanup() {
  if [ -n "$GW_PID" ] && kill -0 "$GW_PID" 2>/dev/null; then
    kill "$GW_PID" 2>/dev/null
    echo "已停止本次启动的指令网关。"
  fi
}
trap cleanup EXIT INT TERM

echo "=============================================="
echo "  数字人导览员 · 启动中，请勿关闭本窗口"
echo "=============================================="

# ---------- 0) 前置检查 ----------
for f in "$PROJ" "$UE_BIN" "$GATEWAY" "$CONSOLE"; do
  if [ ! -e "$f" ]; then
    echo "[X] 找不到文件：$f"
    echo "    请把这一行发给 AI 修复。"
    read -r -p "按回车关闭…" _
    exit 1
  fi
done

# ---------- 1) 找 node ----------
NODE=""
for c in /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.local/bin/node" \
         "$HOME/.workbuddy/binaries/node/versions/22.22.2-6/bin/node"; do
  if [ -x "$c" ]; then NODE="$c"; break; fi
done
if [ -z "$NODE" ]; then
  NODE="$(command -v node 2>/dev/null || true)"
fi

# ---------- 2) 启动指令网关（端口 8890） ----------
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[1/3] 指令网关已在运行（端口 $PORT），直接复用。"
else
  if [ -z "$NODE" ]; then
    echo "[X] 找不到 node，无法启动指令网关。"
    read -r -p "按回车关闭…" _
    exit 1
  fi
  echo "[1/3] 启动指令网关（端口 $PORT）…"
  cd "$ROOT/guide-agent" || exit 1
  "$NODE" server/ue-gateway.js --port "$PORT" > "$GW_LOG" 2>&1 &
  GW_PID=$!
  sleep 2
  if grep -q "$PORT" "$GW_LOG" 2>/dev/null; then
    echo "      [OK] 网关就绪"
  else
    echo "      [!] 网关启动异常，日志：$GW_LOG"
  fi
fi

# ---------- 3) 打开浏览器控制台 ----------
echo "[2/3] 打开浏览器控制台…"
open "$CONSOLE" 2>/dev/null || echo "      [!] 未能自动打开，请手动双击：$CONSOLE"
sleep 1

# ---------- 4) 启动数字人窗口 ----------
if [ "${GUIDE_SKIP_UE:-0}" = "1" ]; then
  echo "[3/3] （测试模式：跳过数字人窗口）"
  read -r -p "按回车退出…" _ || true
  exit 0
fi

echo "[3/3] 启动数字人窗口（首次约 30~60 秒，请稍候）…"
echo "      数字人应在窗口中说「你好，欢迎来到博物馆」的预演可由右侧按钮触发"
echo ""
"$UE_BIN" "$PROJ" "$MAP" -game -windowed -ResX=720 -ResY=1280 -nosplash

echo ""
echo "数字人窗口已关闭。"
read -r -p "按回车关闭本窗口…" _ || true
