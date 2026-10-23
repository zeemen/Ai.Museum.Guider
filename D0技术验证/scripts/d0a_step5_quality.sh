#!/usr/bin/env bash
# 阶段 5：torch.compile 画质等价性验证
#   用与首日完全相同的素材/参数出片，与 eager 版逐帧比对 PSNR / SSIM
set -u
ENVP=$HOME/d0/miniconda3/envs/flashhead
export PATH="$ENVP/bin:$PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export no_proxy='*' NO_PROXY='*'
export CC=gcc CXX=g++
unset TORCHDYNAMO_DISABLE || true
export D0A_COMPILE_MODE=${D0A_COMPILE_MODE:-default}
cd "$HOME/d0/SoulX-FlashHead"

BASE="$HOME/d0/out/own_ref_audio_lite_stream.mp4"
NEW="$HOME/d0/out/own_ref_compile_${D0A_COMPILE_MODE}.mp4"
REF="$HOME/d0/assets/ref_guide01_front_640x822.png"
WAV="$HOME/d0/assets/test_audio_xiaoxiao_10p6s.wav"
[ -f "$BASE" ] || { echo "基线视频缺失: $BASE"; exit 2; }

echo "[1/2] 出片（compile mode=$D0A_COMPILE_MODE）"
START=$(date +%s)
python generate_video.py \
  --ckpt_dir models/SoulX-FlashHead-1_3B \
  --wav2vec_dir models/wav2vec2-base-960h \
  --model_type lite \
  --cond_image "$REF" \
  --audio_path "$WAV" \
  --audio_encode_mode stream \
  --save_file "$NEW" 2>&1 | grep -E "cost time|Saving|Finished|Error|error" | tail -18
END=$(date +%s)
echo "墙钟耗时: $((END-START))s"

echo "[2/2] 逐帧比对"
ffmpeg -hide_banner -loglevel error -i "$NEW" -i "$BASE" \
  -lavfi "[0:v][1:v]psnr=stats_file=/tmp/psnr.log" -f null - 2>&1 | tail -3
PSNR=$(grep -o 'average:[0-9.]*' /tmp/psnr.log 2>/dev/null | tail -1)
ffmpeg -hide_banner -loglevel info -i "$NEW" -i "$BASE" -lavfi "[0:v][1:v]ssim" -f null - 2>&1 | grep -i "SSIM" | tail -2

echo "--- 帧数/时长 ---"
for f in "$NEW" "$BASE"; do
  echo -n "$(basename $f): "
  ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=nb_read_frames,r_frame_rate,width,height -of csv=p=0 "$f"
done
echo DONE
