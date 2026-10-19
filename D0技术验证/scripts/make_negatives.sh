#!/usr/bin/env bash
# 自然度评分反例素材构造脚本（`25` §6.2 的「可立即构造」部分）
#
# 用途：生成评分员校准用的**反例**（negative samples）。
# 纪律：产物只进 `D0技术验证/assets/negative/`，**不得**进产品素材库 / 知识库 / 对外演示。
#
# 依赖：
#   - ffmpeg / ffprobe（PATH 内）
#   - edge-tts（仅用于合成本脚本的语音；装在独立 venv，不污染项目 venv）
#     C:/Users/zeeme/.workbuddy/binaries/python/envs/media-tools/Scripts/python.exe -m edge_tts
#
# 文本说明：所有语音内容都是**校准用中性文案**，不构成任何展品事实。
#
# 用法：bash "D0技术验证/scripts/make_negatives.sh"
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"          # D0技术验证/
OUT="$ROOT/assets/negative"
BASE_VIDEO="$ROOT/outputs/own_ref_audio_lite_stream.mp4"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PY="C:/Users/zeeme/.workbuddy/binaries/python/envs/media-tools/Scripts/python.exe"
VOICE_A="zh-CN-XiaoxiaoNeural"   # 女声
VOICE_B="zh-CN-YunxiNeural"      # 男声（用于制造音色跳变）
RATE_NORMAL="-5%"

say() {  # say <voice> <rate> <text> <out.mp3>
  # edge-tts 走 wss，偶发连接超时 —— 重试 5 次（每次间隔 2s），失败才中止。
  local attempt
  for attempt in 1 2 3 4 5; do
    if "$PY" -m edge_tts --voice "$1" "--rate=$2" --text "$3" --write-media "$4" >/dev/null 2>&1 && [ -s "$4" ]; then
      return 0
    fi
    sleep 2
  done
  echo "TTS 合成失败（已重试 5 次）：$3" >&2
  return 1
}

to_wav() {  # to_wav <in> <out>  —— 统一 48kHz / 单声道 / 16bit，便于硬拼接
  ffmpeg -y -v error -i "$1" -ar 48000 -ac 1 -c:a pcm_s16le "$2"
}

mkdir -p "$OUT"

# ---------------------------------------------------------------- N-A1-01 念稿腔
# 构造：逐句独立合成（每句都从同一语调重新起），再以固定 120ms 间隔硬拼。
# 结果：句间无语气连贯、句句同一升降调 —— 即「平铺念稿」，对应 a1.monotone。
i=0
for line in \
  "这件器物出土于上世纪七十年代。" \
  "器身装饰着细密的云雷纹。" \
  "请留意它的把手部分。" \
  "这种造型在同一时期并不多见。" \
  "您可以靠近一些观察。"
do
  i=$((i + 1))
  say "$VOICE_A" "$RATE_NORMAL" "$line" "$TMP/a1_$i.mp3"
  to_wav "$TMP/a1_$i.mp3" "$TMP/a1_$i.wav"
done
ffmpeg -y -v error -f lavfi -t 0.12 -i anullsrc=r=48000:cl=mono -c:a pcm_s16le "$TMP/gap120.wav"
: > "$TMP/a1_list.txt"
for n in 1 2 3 4 5; do
  echo "file '$TMP/a1_$n.wav'" >> "$TMP/a1_list.txt"
  [ "$n" -lt 5 ] && echo "file '$TMP/gap120.wav'" >> "$TMP/a1_list.txt"
done
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/a1_list.txt" -c:a pcm_s16le "$OUT/N-A1-01_monotone.wav"

# ---------------------------------------------------------------- N-A2-01 20s 无换气
# 构造：单句无标点长文本一次合成（不给模型插入语义停顿的机会），再删除 >80ms 的静音段。
say "$VOICE_A" "$RATE_NORMAL" \
  "这件青铜器的器身装饰着细密的云雷纹并且在口沿和圈足位置各有一周凸起的弦纹器腹两侧的兽首把手与器身一次铸造成形这种工艺在同一时期的同类器物中并不多见您可以靠近一些观察纹饰的深浅变化在光线下还能看到铸造留下的痕迹" \
  "$TMP/a2.mp3"
to_wav "$TMP/a2.mp3" "$TMP/a2.wav"
ffmpeg -y -v error -i "$TMP/a2.wav" \
  -af "silenceremove=start_periods=0:stop_periods=-1:stop_duration=0.08:stop_threshold=-40dB" \
  -c:a pcm_s16le "$OUT/N-A2-01_no_breath_20s.wav"

# ---------------------------------------------------------------- N-A3-02 重复同一话术
# 构造：同一句话、同一音色、同一参数合成 3 次（内容与语调完全一致），400ms 间隔拼接。
# 对应 a3.repeat_script（多轮同一话术）：评的是「没有变化」，不是「说得不好」。
say "$VOICE_A" "$RATE_NORMAL" "这件器物的把手是分铸后再接上去的。" "$TMP/a3.mp3"
to_wav "$TMP/a3.mp3" "$TMP/a3.wav"
ffmpeg -y -v error -f lavfi -t 0.4 -i anullsrc=r=48000:cl=mono -c:a pcm_s16le "$TMP/gap400.wav"
cat > "$TMP/a3_list.txt" <<EOF
file '$TMP/a3.wav'
file '$TMP/gap400.wav'
file '$TMP/a3.wav'
file '$TMP/gap400.wav'
file '$TMP/a3.wav'
EOF
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/a3_list.txt" -c:a pcm_s16le "$OUT/N-A3-02_repeat_script.wav"

# ---------------------------------------------------------------- N-A4-01 拼接断点
# 构造：半句女声 + 半句男声，**零交叉淡化硬拼**（concat 不解码为同一时间轴外的任何淡入淡出）。
say "$VOICE_A" "$RATE_NORMAL" "我们现在看到的这件青铜器，" "$TMP/a4a.mp3"
say "$VOICE_B" "$RATE_NORMAL" "它的纹饰层次比同期的同类器物更丰富。" "$TMP/a4b.mp3"
to_wav "$TMP/a4a.mp3" "$TMP/a4a.wav"
to_wav "$TMP/a4b.mp3" "$TMP/a4b.wav"
cat > "$TMP/a4_list.txt" <<EOF
file '$TMP/a4a.wav'
file '$TMP/a4b.wav'
EOF
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/a4_list.txt" -c:a pcm_s16le "$OUT/N-A4-01_splice_click.wav"

# ---------------------------------------------------------------- N-A4-02 电流声 / 金属音
# 构造：正常语音 + 50Hz 工频嗡声 + 白噪 + 8kHz 往返重采样（制造金属感）。
# 三样叠加是为了让评分员必须点 a4.buzz，而不是含糊地说「有点怪」。
ffmpeg -y -v error \
  -i "$OUT/N-A1-01_monotone.wav" \
  -f lavfi -t 16 -i "sine=frequency=50:sample_rate=48000" \
  -f lavfi -t 16 -i "anoisesrc=color=white:amplitude=0.02:sample_rate=48000" \
  -filter_complex "[0:a]aresample=8000,aresample=48000[voice];[voice][1:a]amix=inputs=2:duration=first:weights=1 0.35[m1];[m1][2:a]amix=inputs=2:duration=first:weights=1 0.6[out]" \
  -map "[out]" -c:a pcm_s16le "$OUT/N-A4-02_buzz.wav"

# ---------------------------------------------------------------- 视频类：需要一段「正例」作底
if [ ! -f "$BASE_VIDEO" ]; then
  echo "⚠ 缺基础视频，跳过 N-V2-02 / N-V2-03：$BASE_VIDEO" >&2
  exit 0
fi

# ---------------------------------------------------------------- N-V2-02 声停嘴不停
# 构造：音轨在 7.5s 处截断，画面保留全长 → 声音停了、嘴还在动。
# 对应 v2.voice_picture_split 与 t.stop_not_synced（同一现象的两条判据）。
ffmpeg -y -v error -i "$BASE_VIDEO" \
  -filter_complex "[0:a]atrim=0:7.5,asetpts=N/SR/TB[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 128k \
  "$OUT/N-V2-02_voice_picture_split.mp4"

# ---------------------------------------------------------------- N-V2-03 相位超前 300ms
# 构造：音轨整体延后 300ms（画面保留原位）→ 唇先动、声后到。
# 对应 t.lip_phase（>80ms 即不合格；这里取 300ms 让校准会一眼看出）。
ffmpeg -y -v error -i "$BASE_VIDEO" \
  -filter_complex "[0:a]adelay=300|300[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 128k \
  "$OUT/N-V2-03_phase_300ms.mp4"

echo "完成。产物目录：$OUT"
ls -la "$OUT"
