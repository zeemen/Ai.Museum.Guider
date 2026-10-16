#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D0-B 权重抓取器 —— 从 ModelScope 分块多线程下载 MuseTalk-1.5-fp16。

===== 为什么不用 HF =====
本机实测（2026-10-15）：
  huggingface.co        直连超时（不通）
  hf-mirror.com         单流 42–86 KB/s，8 路并行反而更差（约 6 KB/s）
  ModelScope 同款模型   4 路并行 424 KB/s，且 302 到国内 CDN
                        cdn-lfs-cn-1.modelscope.cn（Tengine / 阿里 OSS）
故 D0-B 的权重一律走 ModelScope。仓库内容与 HF 版一致（MIT）。

===== 特性 =====
  · 分块（默认 16MB）+ 多线程（默认 8）
  · 断点续传：每块落 {name}.part{idx}，已下好的块重跑时自动跳过
  · 完成后合并并做 sha256 校验（校验值取自 ModelScope API）

===== 用法 =====
    python3 fetch_weights.py --out ../models/MuseTalk-1.5-fp16
    python3 fetch_weights.py --out ../models/MuseTalk-1.5-fp16 --threads 8 --chunk-mb 16
    python3 fetch_weights.py --list          # 只列文件与校验值，不下载
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

REPO = "mlx-community/MuseTalk-1.5-fp16"
REVISION = "master"
API_FILES = "https://modelscope.cn/api/v1/models/{repo}/repo/files?Revision={rev}"
API_BLOB = "https://modelscope.cn/api/v1/models/{repo}/repo?Revision={rev}&FilePath={path}"

# 只下这些（跳过 .gitattributes；README/configuration 一并带上，便于离线复现）
WANTED = {
    "config.json",
    "unet.safetensors",
    "vae.safetensors",
    "whisper_encoder.safetensors",
}

_lock = threading.Lock()


def _req(url: str, headers: dict | None = None, timeout: int = 60):
    h = {"User-Agent": "Mozilla/5.0 (D0-B fetcher)"}
    if headers:
        h.update(headers)
    return urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout)


def list_files() -> list[dict]:
    with _req(API_FILES.format(repo=REPO, rev=REVISION), timeout=30) as r:
        payload = json.loads(r.read().decode("utf-8"))
    files = (payload.get("Data") or {}).get("Files") or []
    out = []
    for f in files:
        if f.get("Type") != "blob":
            continue
        out.append(
            {
                "path": f.get("Path"),
                "size": int(f.get("Size") or 0),
                "sha256": (f.get("Sha256") or f.get("Hash") or "").lower(),
            }
        )
    return out


def blob_url(path: str) -> str:
    return API_BLOB.format(repo=REPO, rev=REVISION, path=urllib.parse.quote(path))


def _download_chunk(url: str, start: int, end: int, dest: str, retries: int = 4) -> int:
    """下载 [start, end] 闭区间到 dest。返回字节数。"""
    expected = end - start + 1
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            with _req(url, {"Range": f"bytes={start}-{end}"}, timeout=120) as r:
                data = r.read()
            if len(data) != expected:
                raise IOError(f"块长度不符：期望 {expected}，实收 {len(data)}")
            tmp = dest + ".tmp"
            with open(tmp, "wb") as fh:
                fh.write(data)
            os.replace(tmp, dest)
            return len(data)
        except Exception as e:  # noqa: BLE001
            last_err = e
            if attempt < retries:
                time.sleep(1.5 * attempt)
    raise RuntimeError(f"块 {start}-{end} 下载失败：{last_err}")


def fetch_one(entry: dict, out_dir: str, threads: int, chunk_bytes: int) -> str:
    name, size, sha = entry["path"], entry["size"], entry["sha256"]
    final = os.path.join(out_dir, name)

    if os.path.exists(final) and os.path.getsize(final) == size:
        ok = (not sha) or (_sha256(final) == sha)
        if ok:
            print(f"  [跳过] {name} 已存在且完整")
            return final

    url = blob_url(name)
    n_chunks = (size + chunk_bytes - 1) // chunk_bytes
    parts = [os.path.join(out_dir, f"{name}.part{i:04d}") for i in range(n_chunks)]

    todo = []
    for i, p in enumerate(parts):
        s = i * chunk_bytes
        e = min(s + chunk_bytes, size) - 1
        need = e - s + 1
        if os.path.exists(p) and os.path.getsize(p) == need:
            continue
        todo.append((i, s, e, p, need))

    done_bytes = size - sum(n for _, _, _, _, n in todo)
    print(f"  [下载] {name}  {size/1048576:.1f} MB  ({n_chunks} 块 / {len(todo)} 待下)"
          + (f"  续传起点 {done_bytes/1048576:.1f} MB" if done_bytes else ""))
    t0 = time.time()

    if todo:
        counter = {"n": 0}

        def work(item):
            i, s, e, p, need = item
            _download_chunk(url, s, e, p)
            with _lock:
                counter["n"] += 1
                got = sum(os.path.getsize(x) for x in parts if os.path.exists(x))
                el = max(time.time() - t0, 1e-6)
                pct = got / size * 100
                print(f"\r    {name}: {pct:5.1f}%  {got/1048576:.0f}/{size/1048576:.0f} MB"
                      f"  {got/1024/el:.0f} KB/s  [{counter['n']}/{len(todo)} 块]", end="", flush=True)

        with ThreadPoolExecutor(max_workers=threads) as ex:
            futs = [ex.submit(work, it) for it in todo]
            for fu in futs:
                fu.result()
        print()

    # 合并
    tmp_final = final + ".merge"
    with open(tmp_final, "wb") as out:
        for p in parts:
            with open(p, "rb") as fh:
                while True:
                    buf = fh.read(1 << 20)
                    if not buf:
                        break
                    out.write(buf)
    os.replace(tmp_final, final)

    if os.path.getsize(final) != size:
        raise RuntimeError(f"{name} 合并后大小不符")

    if sha:
        got_sha = _sha256(final)
        if got_sha != sha:
            raise RuntimeError(f"{name} sha256 校验失败\n  期望 {sha}\n  实得 {got_sha}")
        print(f"  [校验通过] {name}  sha256={sha[:16]}…")
    else:
        print(f"  [无校验值] {name}")

    for p in parts:
        try:
            os.remove(p)
        except OSError:
            pass
    return final


def _sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            buf = fh.read(1 << 20)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser(description="从 ModelScope 下载 MuseTalk-1.5-fp16 权重")
    ap.add_argument("--out", default="./models/MuseTalk-1.5-fp16", help="输出目录")
    ap.add_argument("--threads", type=int, default=8)
    ap.add_argument("--chunk-mb", type=int, default=16)
    ap.add_argument("--list", action="store_true", help="只列文件，不下载")
    args = ap.parse_args()

    print(f"仓库 {REPO} @ {REVISION}  (ModelScope / MIT)")
    files = list_files()
    targets = [f for f in files if f["path"] in WANTED]
    targets.sort(key=lambda f: f["size"])

    if args.list:
        for f in targets:
            print(f"  {f['path']:30s} {f['size']:>13,} B  sha256={f['sha256'][:32]}…")
        return 0

    if not targets:
        print("!! 未取到文件列表（API 结构可能变化）", file=sys.stderr)
        return 1

    os.makedirs(args.out, exist_ok=True)
    total = sum(f["size"] for f in targets)
    print(f"目标目录 {os.path.abspath(args.out)}   合计 {total/1048576:.1f} MB\n")

    t0 = time.time()
    for f in targets:
        fetch_one(f, args.out, args.threads, args.chunk_mb * 1024 * 1024)

    el = time.time() - t0
    print(f"\n全部完成：{total/1048576:.1f} MB / {el:.0f}s = {total/1024/max(el,1e-6):.0f} KB/s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
