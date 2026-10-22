#!/usr/bin/env bash
# 讲解基线音频合成（edge-tts）。可重跑；edge-tts 偶发 wss 超时 → 5 次重试。
set -u
PY="C:/Users/zeeme/.workbuddy/binaries/python/envs/media-tools/Scripts/python.exe"
ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="$ROOT/out/audio-src"
OUT="$ROOT/out/audio"
mkdir -p "$OUT"

# 讲解用「晓晓」；family 版换「晓伊」以区分受众音色
say () {  # say <in.txt> <out.mp3> <voice>
  local txt="$1" mp3="$2" voice="$3"
  for i in 1 2 3 4 5; do
    "$PY" -m edge_tts --voice "$voice" "--rate=-3%" --file "$txt" --write-media "$mp3" >/dev/null 2>&1 \
      && [ -s "$mp3" ] && return 0
    echo "  重试 $i/5: $(basename "$mp3")"
    sleep 2
  done
  return 1
}

say "$SRC/n1-houmuwu.txt"              "$OUT/n1-houmuwu-general.mp3"        zh-CN-XiaoxiaoNeural
say "$SRC/n2-storyteller.txt"          "$OUT/n2-storyteller-general.mp3"    zh-CN-XiaoxiaoNeural
say "$SRC/n3-ruware.txt"               "$OUT/n3-ruware-general.mp3"         zh-CN-XiaoxiaoNeural
say "$SRC/n4-storyteller-family.txt"   "$OUT/n4-storyteller-family.mp3"     zh-CN-XiaoyiNeural

echo "=== 产物 ==="
for f in "$OUT"/*.mp3; do
  d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")
  printf "%s  %ss\n" "$(basename "$f")" "$d"
done
