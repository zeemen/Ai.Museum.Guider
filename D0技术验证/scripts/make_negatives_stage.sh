#!/usr/bin/env bash
# 会场侧反例素材构造脚本（`19` §10.2 的五类反例 · `10` §9 #30）
#
# 用途：生成**整场走查**校准用的反例（stage / venue negatives）。
# 与 `make_negatives.sh` 的分工：
#   - `make_negatives.sh`        → `18` 侧（一个人像不像人）：V1–V5 / A1–A4 / T-a–T-e
#   - `make_negatives_stage.sh`  → `19` 侧（一场导览像不像真人带团）：F-a~F-d / L-a~L-d / E1
# 纪律：产物只进 `D0技术验证/assets/negative/stage/`，**不得**进产品素材库 / 知识库 / 对外演示。
#
# 依赖同 `make_negatives.sh`：ffmpeg / ffprobe + edge-tts（独立 venv）
#
# ⚠ 诚实边界：本脚本能造的只有「**现象可辨**」的部分。
#    - 灯光滞后（N-LA-01）用**画面亮度阶跃**模拟灯亮，**不是实拍灯光**；
#    - 阶段断层（N-FA-01）只造「该接话时不接话」的**空档**，不涉及真实观众在场；
#    - 换区后讲旧展品（N-E1-01）用**角标字幕**声明当前展位，语音讲另一类器物 → 只能校准「同源」判据。
#   真实会场反例（含灯光中控、真实观众动线）**必须现场录**，本脚本不替代。
#
# 用法：bash "D0技术验证/scripts/make_negatives_stage.sh"
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/assets/negative/stage"
BASE_VIDEO="$ROOT/outputs/own_ref_audio_lite_stream.mp4"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PY="C:/Users/zeeme/.workbuddy/binaries/python/envs/media-tools/Scripts/python.exe"
FONT="C\\:/Windows/Fonts/msyh.ttc"
VOICE_A="zh-CN-XiaoxiaoNeural"
RATE_NORMAL="-5%"

say() {  # say <voice> <rate> <text> <out.mp3>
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

to_wav() {  # to_wav <in> <out>
  ffmpeg -y -v error -i "$1" -ar 48000 -ac 1 -c:a pcm_s16le "$2"
}

dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }

mkdir -p "$OUT"

# ================================================================ N-FB-01 客服腔连播（F-b）
# 判据：`19` §3 F-b 术语黑名单。构造要点 —— 黑名单话术**密集连播**，
# 其中「抱歉我没听懂，请您再说一遍」连说 3 次（F-b 明写「重复三次以上」即否决）。
# 期望：评分员在 30s 内即可判定「这不是人在带团」，作为 F-b 的**下限锚**。
i=0
for line in \
  "您好，我是 AI 数字讲解员。" \
  "请问还有什么可以帮您？" \
  "正在为您查询，请稍候。" \
  "抱歉我没听懂，请您再说一遍。" \
  "抱歉我没听懂，请您再说一遍。" \
  "抱歉我没听懂，请您再说一遍。" \
  "本次服务已结束。" \
  "请按屏幕继续。"
do
  i=$((i + 1))
  say "$VOICE_A" "$RATE_NORMAL" "$line" "$TMP/fb_$i.mp3"
  to_wav "$TMP/fb_$i.mp3" "$TMP/fb_$i.wav"
done
ffmpeg -y -v error -f lavfi -t 0.25 -i anullsrc=r=48000:cl=mono -c:a pcm_s16le "$TMP/gap250.wav"
: > "$TMP/fb_list.txt"
for n in 1 2 3 4 5 6 7 8; do
  echo "file '$TMP/fb_$n.wav'" >> "$TMP/fb_list.txt"
  if [ "$n" -lt 8 ]; then echo "file '$TMP/gap250.wav'" >> "$TMP/fb_list.txt"; fi
done
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/fb_list.txt" -c:a pcm_s16le "$OUT/N-FB-01_cs_script_loop.wav"

# ================================================================ N-FA-01 阶段断层（F-a）
# 判据：`19` §3 F-a「阶段切换完全在对话内完成」。反例 = S1 迎宾后**5 秒空白**，
# 然后**无任何过渡句**直接跳到 S3 讲解中段 —— 观众立刻意识到「它在等指令」。
say "$VOICE_A" "$RATE_NORMAL" "您好，需要我为您介绍一下这一厅吗？" "$TMP/fa_s1.mp3"
say "$VOICE_A" "$RATE_NORMAL" "它的口沿有一周凸起的弦纹，圈足内侧还留有铸造时的范线。" "$TMP/fa_s3.mp3"
to_wav "$TMP/fa_s1.mp3" "$TMP/fa_s1.wav"
to_wav "$TMP/fa_s3.mp3" "$TMP/fa_s3.wav"
ffmpeg -y -v error -f lavfi -t 5.0 -i anullsrc=r=48000:cl=mono -c:a pcm_s16le "$TMP/gap5s.wav"
cat > "$TMP/fa_list.txt" <<EOF
file '$TMP/fa_s1.wav'
file '$TMP/gap5s.wav'
file '$TMP/fa_s3.wav'
EOF
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/fa_list.txt" -c:a pcm_s16le "$OUT/N-FA-01_stage_gap_5s.wav"

# ================================================================ N-FC-01 记忆断裂（F-c）
# 判据：`19` §3 F-c「同一场次内不重复自我介绍；不把观众刚说过的偏好当新信息重新问」。
# 构造：一场之内 —— 自我介绍 2 次 + 把「想先看青铜器」当新信息再问一次。
say "$VOICE_A" "$RATE_NORMAL" "您好，我是本馆的讲解员。" "$TMP/fc_1.mp3"
say "$VOICE_A" "$RATE_NORMAL" "您说想先看青铜器，那我们先从这一件开始。" "$TMP/fc_2.mp3"
say "$VOICE_A" "$RATE_NORMAL" "您好，我是本馆的讲解员。这件是同期出土的另一种器物。" "$TMP/fc_3.mp3"
say "$VOICE_A" "$RATE_NORMAL" "您比较关心哪一类展品呢？" "$TMP/fc_4.mp3"
for n in 1 2 3 4; do to_wav "$TMP/fc_$n.mp3" "$TMP/fc_$n.wav"; done
ffmpeg -y -v error -f lavfi -t 0.9 -i anullsrc=r=48000:cl=mono -c:a pcm_s16le "$TMP/gap900.wav"
cat > "$TMP/fc_list.txt" <<EOF
file '$TMP/fc_1.wav'
file '$TMP/fc_2.wav'
file '$TMP/gap900.wav'
file '$TMP/fc_3.wav'
file '$TMP/gap900.wav'
file '$TMP/fc_4.wav'
EOF
ffmpeg -y -v error -f concat -safe 0 -i "$TMP/fc_list.txt" -c:a pcm_s16le "$OUT/N-FC-01_forget_context.wav"

# ================================================================ N-LB-01 音量跳变（L-b / E6 / a4.volume_jump）
# 判据：`19` §6 L-b「音量跳变」+ §5 E6「目标响度波动 ≤3 LU」。
# 构造：连续语音（无句间空档）在 3.0s 处**瞬时**降低 12dB，4.5s 处瞬时恢复 —— 硬切式响度阶跃。
# 两个刻意的选择：
#   1. 方向取「变小」而非「变大」：+18dB 会把信号推到 0dBFS 削顶，削波失真本身是另一个缺陷
#      （a4.buzz / 破音），会污染评分员归因 —— 一条反例只能演示一个失败点。
#   2. 基底必须是**连续语音**：若用带 250ms 句间静音的话术拼接，衰减窗口会正好落进空档，
#      听感变成「断音」而不是「音量跳变」，归因同样会错。
say "$VOICE_A" "$RATE_NORMAL" \
  "这件青铜鼎的口沿有一周凸起的弦纹圈足内侧还留有铸造时留下的范线您可以靠近一些观察它的细节" \
  "$TMP/lb.mp3"
to_wav "$TMP/lb.mp3" "$TMP/lb.wav"
ffmpeg -y -v error -i "$TMP/lb.wav" \
  -af "volume=enable='between(t,3,4.5)':volume=0.25" \
  -c:a pcm_s16le "$OUT/N-LB-01_volume_jump.wav"

# ================================================================ N-LA-01 灯光滞后（L-a）
# 判据：`19` §6 L-a「手势已指、灯还没亮」→ 观众感知为「说到没做到」。
# 构造（**模拟**）：语音第 2.0s 起口播「请看左边这件展品」，
# 画面亮度阶跃发生在第 3.5s（`eq=brightness` 硬开，无渐变）→ 滞后 1.5s。
# ⚠ 这是**亮度阶跃模拟灯光**，不是实拍灯；仅用于校准「指令先于动作」的尺子。
if [ -f "$BASE_VIDEO" ]; then
  say "$VOICE_A" "$RATE_NORMAL" "请看左边这件展品，它的纹饰层次很清楚。" "$TMP/la.mp3"
  to_wav "$TMP/la.mp3" "$TMP/la.wav"
  ffmpeg -y -v error -f lavfi -t 2.0 -i anullsrc=r=48000:cl=mono -c:a pcm_s16le "$TMP/lead2s.wav"
  cat > "$TMP/la_list.txt" <<EOF
file '$TMP/lead2s.wav'
file '$TMP/la.wav'
file '$TMP/lead2s.wav'
EOF
  ffmpeg -y -v error -f concat -safe 0 -i "$TMP/la_list.txt" -c:a pcm_s16le "$TMP/la_full.wav"
  ffmpeg -y -v error -i "$BASE_VIDEO" -i "$TMP/la_full.wav" \
    -filter_complex "[0:v]eq=brightness=0.28:enable='gte(t,3.5)'[v];[1:a]apad=whole_dur=10.56[a]" \
    -map "[v]" -map "[a]" -t 10.56 -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k \
    "$OUT/N-LA-01_light_lag.mp4"
fi

# ================================================================ N-FD-01 收束突兀（F-d）
# 判据：`19` §3 F-d「突兀静音（说到一半突然停）」。
# 构造：语音在 4.2s **硬截断**（无淡出），画面 4.2s 后 50ms 内黑场 —— 没有收束语、没有告别。
if [ -f "$BASE_VIDEO" ]; then
  ffmpeg -y -v error -i "$BASE_VIDEO" \
    -filter_complex "[0:a]atrim=0:4.2,asetpts=N/SR/TB[a];[0:v]trim=0:4.7,setpts=PTS-STARTPTS,fade=t=out:st=4.15:d=0.05[v]" \
    -map "[v]" -map "[a]" -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k \
    "$OUT/N-FD-01_abrupt_cut.mp4"
fi

# ================================================================ N-E1-01 换区后仍讲旧展品（E1 / E2）
# 判据：`19` §5 E1「换区后不得仍讲上一件展品」+ E2「屏幕与口述同源同版本」。
# 构造：画面角标声明「当前展位：B 厅 · 陶器」，语音却在讲青铜鼎的铸造工艺 —— **口述与在场展品不同源**。
# ⚠ 角标为**文字声明**，不是真实展位系统输出；用于校准「同源」这一条的可判定性。
if [ -f "$BASE_VIDEO" ]; then
  say "$VOICE_A" "$RATE_NORMAL" "这件青铜鼎的腹部由多块范拼合浇铸，接缝处能看到明显的打磨痕迹。" "$TMP/e1.mp3"
  to_wav "$TMP/e1.mp3" "$TMP/e1.wav"
  ffmpeg -y -v error -i "$BASE_VIDEO" -i "$TMP/e1.wav" \
    -filter_complex "[0:v]drawtext=fontfile='$FONT':text='当前展位：B 厅 · 陶器区':x=16:y=16:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8[v];[1:a]apad=whole_dur=10.56[a]" \
    -map "[v]" -map "[a]" -t 10.56 -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k \
    "$OUT/N-E1-01_stale_exhibit.mp4"
fi

echo "完成。产物目录：$OUT"
ls -l "$OUT"
echo "--- 时长"
for f in "$OUT"/*.wav "$OUT"/*.mp4; do
  [ -e "$f" ] || continue
  echo "$(basename "$f")  $(dur "$f")"
done
