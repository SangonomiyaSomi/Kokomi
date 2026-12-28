#!/usr/bin/env python3
"""心海本机语音服务的最小命令行客户端（只用标准库，可用系统 Python 或整合包 runtime）。

用法（在仓库根目录）：
    python tools/voice/tts_client.py health
    python tools/voice/tts_client.py say --text "你来了。先坐一会儿吧，茶还温着。" --out artifacts/voice/service-r1/hello.wav
    python tools/voice/tts_client.py say --text-file some.txt --out out.wav --seed 7

默认服务地址 http://127.0.0.1:9881；服务需先由 tts_server.py 启动。
输出为合成语音（响应头 X-Kokomi-Synthetic: true）；仅个人、非商业同人研究使用。
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_URL = "http://127.0.0.1:9881"
SHOW_HEADERS = [
    "X-Kokomi-Request-Id",
    "X-Kokomi-Synthetic",
    "X-Kokomi-Model",
    "X-Kokomi-Voice",
    "X-Kokomi-Sample-Rate",
    "X-Kokomi-Duration-S",
    "X-Kokomi-Gen-Ms",
    "X-Kokomi-Wall-Ms",
    "X-Kokomi-Stack-Words",
    "X-Kokomi-Text-Chars",
]


def _url(base: str, path: str) -> str:
    return base.rstrip("/") + path


def cmd_health(args: argparse.Namespace) -> int:
    url = _url(args.url, "/health")
    try:
        with urllib.request.urlopen(url, timeout=args.timeout) as resp:
            body = resp.read().decode("utf-8", "replace")
            status = resp.status
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        print(f"HTTP {exc.code}: {body}", file=sys.stderr)
        return 2
    except urllib.error.URLError as exc:
        print(f"无法连接语音服务 {args.url}：{exc.reason}。是否已启动 tts_server.py？", file=sys.stderr)
        return 3
    except TimeoutError:
        print(f"连接 {args.url} 超时（{args.timeout} 秒）。", file=sys.stderr)
        return 3
    try:
        print(json.dumps(json.loads(body), ensure_ascii=False, indent=2))
    except json.JSONDecodeError:
        print(body)
    return 0 if status == 200 else 2


def cmd_say(args: argparse.Namespace) -> int:
    if args.text is not None and args.text_file is not None:
        print("--text 与 --text-file 只能给一个", file=sys.stderr)
        return 1
    if args.text is not None:
        text = args.text
    elif args.text_file is not None:
        text = Path(args.text_file).read_text(encoding="utf-8")
    else:
        print("需要 --text 或 --text-file", file=sys.stderr)
        return 1
    payload: dict = {"text": text}
    if args.seed is not None:
        payload["seed"] = args.seed
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        _url(args.url, "/v1/tts"),
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8", "Accept": "audio/wav"},
        method="POST",
    )
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=args.timeout) as resp:
            status = resp.status
            wav = resp.read()
            headers = {k: v for k, v in resp.headers.items()}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        print(f"HTTP {exc.code}: {body}", file=sys.stderr)
        return 2
    except urllib.error.URLError as exc:
        print(f"无法连接语音服务 {args.url}：{exc.reason}。是否已启动 tts_server.py？", file=sys.stderr)
        return 3
    except TimeoutError:
        print(f"请求 {args.url} 超时（{args.timeout} 秒）。", file=sys.stderr)
        return 3
    wall = time.perf_counter() - t0
    if status != 200:
        print(f"HTTP {status}: {wav[:400]!r}", file=sys.stderr)
        return 2
    if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        print("响应不是 RIFF/WAVE 音频，未保存。", file=sys.stderr)
        return 4
    out = Path(args.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(wav)
    print(f"saved {out} ({len(wav)} bytes) in {wall:.2f} s wall")
    for key in SHOW_HEADERS:
        if key in headers:
            print(f"  {key}: {headers[key]}")
    if headers.get("X-Kokomi-Synthetic", "").lower() != "true":
        print("提醒：响应缺少 X-Kokomi-Synthetic: true 头；请确认连接的是本机语音服务。", file=sys.stderr)
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default=DEFAULT_URL, help=f"语音服务地址（默认 {DEFAULT_URL}）")
    parser.add_argument("--timeout", type=float, default=180.0, help="HTTP 超时秒数（默认 180；首次合成含预热约 8 秒）")
    sub = parser.add_subparsers(dest="command", required=True)
    p_health = sub.add_parser("health", help="查看服务状态与默认配置")
    p_health.set_defaults(func=cmd_health)
    p_say = sub.add_parser("say", help="合成一句文本并保存 WAV")
    p_say.add_argument("--text", default=None, help="要合成的文本")
    p_say.add_argument("--text-file", default=None, help="从 UTF-8 文本文件读入要合成的文本")
    p_say.add_argument("--out", required=True, help="输出的 WAV 路径")
    p_say.add_argument("--seed", type=int, default=None, help="可选随机种子（默认服务端 42）")
    p_say.set_defaults(func=cmd_say)
    args = parser.parse_args()
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
