#!/usr/bin/env python3
r"""把 GPT-SoVITS 整合包精简成随主程序内置的本地 TTS 推理框架。

用法（仓库根）：
    python tools/voice/build_framework.py
    python tools/voice/build_framework.py --source third_party/GPT-SoVITS-v5-20261006 --dest bin/tts-framework --copy

产物目录结构（bin/tts-framework，打包后位于 resources/tts）：
    runtime/              便携 Python 运行时（精简：去掉训练/界面/无关大包）
    GPT_SoVITS/           推理代码 + 文本前端资源（G2PWModel、fast_langdetect）+ vocoder.pth
    tools/                推理需要的工具模块（portable_runtime、acceleration、i18n、AP_BWE 代码）
    tts_server.py         常驻语音服务（来自 tools/voice/tts_server.py）
    config.py / weight.json / LICENSE

不包含（由用户放入数据目录，默认 %USERPROFILE%\\.kokomi\\tts）：
    GPT_SoVITS/pretrained_models/s1v3.ckpt
    GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth
    GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large/
    GPT_SoVITS/pretrained_models/chinese-hubert-base/
    resources/voices/974e96f48b5147dd.wav / .json

默认使用硬链接（同一磁盘时秒级完成、不额外占空间）；跨盘或 --copy 时真实复制。
源整合包始终只读，不会被修改。
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE = REPO / "third_party" / "GPT-SoVITS-v5-20261006"
DEFAULT_DEST = REPO / "bin" / "tts-framework"

# runtime/Lib/site-packages 中确定不参与推理的大包（模型下载平台、OpenCV、GPU 编译器）。
# 注意：gradio/pandas（tools.my_utils 顶层导入）、pytorch_lightning/torchmetrics/matplotlib
# （AR 模型与 Lightning 导入链）必须保留，实测缺少会在 import 阶段失败。
SITE_EXCLUDE = {
    "modelscope",
    "modelscope_hub",
    "cv2",
    "triton",
}
# runtime/Lib 下不用的标准库/目录。
LIB_EXCLUDE = {"tkinter", "idlelib", "ensurepip", "turtledemo", "test", "pydoc_data"}
# runtime 根目录不用的文件（ffprobe 仅听评/调试用，推理不需要；tkinter 支持文件不需要）。
RUNTIME_ROOT_EXCLUDE = {
    "ffprobe.exe",
    "pythonw.exe",
    "_tkinter.pyd",
    "tcl86t.dll",
    "tk86t.dll",
    "python.cat",
}
# GPT_SoVITS/pretrained_models 中保留在框架内的基础资源（其余权重属于用户模型）。
KEEP_PRETRAINED = (
    "fast_langdetect/",  # 语种检测（langsegmenter.py 的 cache_dir）
    "gsv-v5-pretrained/vocoder.pth",  # v5turbo 的声码器（TTS.py 固定从框架根读取）
)
TOOLS_FILES = (
    "__init__.py",
    "acceleration.py",
    "assets.py",
    "audio_sr.py",
    "my_utils.py",
    "portable_runtime.py",
)
ROOT_FILES = ("config.py", "weight.json", "LICENSE")


def xp(path: Path | str) -> str:
    """Windows 长路径前缀（扩展长度路径）。"""
    s = os.path.abspath(str(path))
    if s.startswith("\\\\?\\"):
        return s
    if s.startswith("\\\\"):
        return "\\\\?\\UNC\\" + s[2:]
    return "\\\\?\\" + s


class Stats:
    def __init__(self) -> None:
        self.linked = 0
        self.copied = 0
        self.skipped = 0
        self.bytes = 0

    def add(self, mode: str, nbytes: int) -> None:
        if mode == "link":
            self.linked += 1
        elif mode == "copy":
            self.copied += 1
        else:
            self.skipped += 1
        self.bytes += nbytes


def place(src: str, dst: str, copy_only: bool, stats: Stats) -> None:
    if os.path.lexists(dst):
        stats.add("skip", 0)
        return
    try:
        nbytes = os.stat(src).st_size
    except OSError:
        nbytes = 0
    if not copy_only:
        try:
            os.link(src, dst)
            stats.add("link", nbytes)
            return
        except OSError:
            pass
    shutil.copy2(src, dst)
    stats.add("copy", nbytes)


def copy_tree(
    src: str,
    dst: str,
    rel: str,
    *,
    stats: Stats,
    copy_only: bool,
    skip_dir=lambda r: False,
    file_ok=lambda r: True,
) -> None:
    os.makedirs(dst, exist_ok=True)
    with os.scandir(src) as it:
        entries = list(it)
    for e in entries:
        r = f"{rel}/{e.name}" if rel else e.name
        sp = os.path.join(src, e.name)
        dp = os.path.join(dst, e.name)
        if e.is_dir(follow_symlinks=False):
            if e.name == "__pycache__":
                continue
            if skip_dir(r):
                continue
            copy_tree(sp, dp, r, stats=stats, copy_only=copy_only, skip_dir=skip_dir, file_ok=file_ok)
        else:
            if file_ok(r):
                place(sp, dp, copy_only, stats)


def build(source: Path, dest: Path, copy_only: bool) -> Stats:
    if not (source / "runtime" / "python.exe").is_file() or not (source / "GPT_SoVITS" / "TTS_infer_pack" / "TTS.py").is_file():
        raise SystemExit(f"不是有效的 GPT-SoVITS 整合包目录：{source}")
    if not (REPO / "tools" / "voice" / "tts_server.py").is_file():
        raise SystemExit("找不到 tools/voice/tts_server.py")
    if dest.exists():
        resolved = str(dest.resolve()).lower()
        if not (resolved.endswith("tts-framework") or "\\temp\\" in resolved):
            raise SystemExit(f"拒绝清空不是 tts-framework 的目录：{dest}")
        print(f"清空旧目录：{dest}")
        shutil.rmtree(xp(dest))

    stats = Stats()
    dest.mkdir(parents=True, exist_ok=True)

    # ---------- runtime ----------
    rt_src = xp(source / "runtime")
    rt_dst = xp(dest / "runtime")
    os.makedirs(rt_dst, exist_ok=True)

    def runtime_skip_dir(rel: str) -> bool:
        if rel in ("Lib", "nltk_data"):
            return False
        if rel.startswith("Lib/"):
            sub = rel[len("Lib/"):]
            if "/" not in sub:
                return sub in LIB_EXCLUDE
            if sub.startswith("site-packages/"):
                rest = sub[len("site-packages/"):]
                pkg = rest.split("/")[0]
                if pkg in SITE_EXCLUDE:
                    return True
                # torch 的头文件与自测包（推理不需要）
                if pkg == "torch" and "/" not in rest:
                    return False
                if rest.startswith("torch/"):
                    inner = rest[len("torch/"):]
                    if "/" not in inner and inner == "include":
                        return True
                return False
            return False
        return True  # include / libs / Scripts / tcl / share 等

    def runtime_file_ok(rel: str) -> bool:
        if "/" not in rel:
            return rel not in RUNTIME_ROOT_EXCLUDE
        return True

    with os.scandir(rt_src) as it:
        entries = list(it)
    for e in entries:
        sp = os.path.join(rt_src, e.name)
        dp = os.path.join(rt_dst, e.name)
        if e.is_dir(follow_symlinks=False):
            r = f"runtime/{e.name}"
            # 顶层目录只保留 Lib 与 nltk_data；Lib 的子规则在 runtime_skip_dir 中判断
            if e.name not in ("Lib", "nltk_data"):
                continue
            if e.name == "Lib":
                copy_tree(sp, dp, "Lib", stats=stats, copy_only=copy_only, skip_dir=runtime_skip_dir, file_ok=runtime_file_ok)
            else:
                copy_tree(sp, dp, "nltk_data", stats=stats, copy_only=copy_only)
        else:
            if e.name in RUNTIME_ROOT_EXCLUDE:
                continue
            place(sp, dp, copy_only, stats)

    # ---------- GPT_SoVITS ----------
    gs_src = xp(source / "GPT_SoVITS")
    gs_dst = xp(dest / "GPT_SoVITS")

    def gs_skip_dir(rel: str) -> bool:
        if rel == "pretrained_models" or rel.startswith("pretrained_models/"):
            sub = rel[len("pretrained_models"):].lstrip("/")
            if sub == "":
                return False
            if sub in ("fast_langdetect", "gsv-v5-pretrained"):
                return False
            return True
        return False

    def gs_file_ok(rel: str) -> bool:
        if rel.startswith("pretrained_models/"):
            rest = rel[len("pretrained_models/"):]
            return any(rest == keep or (keep.endswith("/") and rest.startswith(keep)) for keep in KEEP_PRETRAINED)
        return not rel.endswith((".pyc", ".pyo"))

    copy_tree(gs_src, gs_dst, "", stats=stats, copy_only=copy_only, skip_dir=gs_skip_dir, file_ok=gs_file_ok)

    # ---------- tools ----------
    tl_src = xp(source / "tools")
    tl_dst = xp(dest / "tools")
    os.makedirs(tl_dst, exist_ok=True)
    for name in TOOLS_FILES:
        sp = os.path.join(tl_src, name)
        if os.path.isfile(sp):
            place(sp, os.path.join(tl_dst, name), copy_only, stats)
    copy_tree(os.path.join(tl_src, "i18n"), os.path.join(tl_dst, "i18n"), "i18n", stats=stats, copy_only=copy_only)
    for sub in ("datasets1", "models"):
        sp = os.path.join(tl_src, "AP_BWE_main", sub)
        if os.path.isdir(sp):
            copy_tree(sp, os.path.join(tl_dst, "AP_BWE_main", sub), f"AP_BWE_main/{sub}", stats=stats, copy_only=copy_only)

    # ---------- 根文件 + 服务脚本 ----------
    for name in ROOT_FILES:
        sp = os.path.join(xp(source), name)
        if os.path.isfile(sp):
            place(sp, os.path.join(xp(dest), name), copy_only, stats)
    shutil.copy2(REPO / "tools" / "voice" / "tts_server.py", dest / "tts_server.py")

    return stats


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", default=str(DEFAULT_SOURCE))
    parser.add_argument("--dest", default=str(DEFAULT_DEST))
    parser.add_argument("--copy", action="store_true", help="总是真实复制（默认同盘硬链接）")
    args = parser.parse_args()
    t0 = time.time()
    stats = build(Path(args.source).resolve(), Path(args.dest).resolve(), args.copy)
    mb = stats.bytes / (1024 * 1024)
    print(f"framework built at {args.dest}: linked={stats.linked} copied={stats.copied} skipped={stats.skipped} size={mb:.1f} MB elapsed={time.time()-t0:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
