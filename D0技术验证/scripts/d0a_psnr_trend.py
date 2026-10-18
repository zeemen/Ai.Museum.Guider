"""解析 ffmpeg psnr stats，按 chunk(24 帧) 汇总，判断误差是否逐段累积。"""
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/ps.txt"
vals = []
for line in open(path):
    m = re.search(r"n:(\d+).*psnr_avg:([\d.]+)", line)
    if m:
        vals.append((int(m.group(1)), float(m.group(2))))

print(f"总帧数 {len(vals)}")
chunk = 24
for i in range(0, len(vals), chunk):
    seg = [v for _, v in vals[i:i + chunk]]
    if seg:
        print(f"chunk {i // chunk:2d}  帧 {i + 1:3d}-{i + len(seg):3d}  平均 PSNR {sum(seg) / len(seg):5.2f} dB  最低 {min(seg):5.2f}")
