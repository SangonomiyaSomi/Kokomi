#!/usr/bin/env python3
r"""心海常驻语音服务（零样本 GPT-SoVITS，v5turbo）。

这是把已经听评通过的零样本配置做成**本机常驻 HTTP 服务**的最小实现：
- 模型只在启动时加载一次，之后每个请求直接合成，不必再花 3–5 秒重载；
- 默认配置（2026-12-26 听评后固定）：参考 A（974e96f48b5147dd）、v5turbo、
  temperature=0.85、top_k=15、top_p=1.0、repetition_penalty=1.35、
  speed_factor=1.0、text_split_method=cut5、fragment_interval=0.3、seed=42；
- 默认开启叠词「X一X」轻声修正（与 zero_shot_tts.py 使用同一白名单，
  只在本次进程的 jieba_fast 内存词典中加词，不改原文、不改整合包）；
- 只监听本机回环地址，单 GPU 串行合成；响应带「合成语音」标记。
- 设备选择（第六轮，2026-12-26）：默认仍为 NVIDIA CUDA 独显 + float16；可用 `--device` 或环境变量
  `KOKOMI_TTS_DEVICE` 指定 `cuda`（默认）、`cpu`（float32，导入 torch 前隐藏 CUDA）、`auto`（有 CUDA 用 CUDA，
  否则 CPU）；`directml`（核显）与 `npu` 为实验性探测：运行时缺少相应执行后端时记录明确原因并退出，不静默落回其它后端。

运行（主程序自带精简推理框架：<framework> 为内置框架目录，<models-dir> 为用户模型目录）：

    <framework>/runtime/python.exe -I <framework>/tts_server.py \
        --framework <framework> --models-dir %USERPROFILE%\.kokomi\tts --port 9881

模型文件（四组权重 + 参考音色）由用户放入 <models-dir>，相对结构如下：
    GPT_SoVITS/pretrained_models/s1v3.ckpt
    GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth
    GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large/  (目录)
    GPT_SoVITS/pretrained_models/chinese-hubert-base/           (目录)
    resources/voices/974e96f48b5147dd.wav / .json
推理框架（运行时、GPT-SoVITS 推理代码、文本前端与 vocoder 等基础资源）随主程序内置。

接口（详见 docs/history/2026-12-28-TTS本地语音服务-v12.md）：
    GET  /health
    POST /v1/tts              JSON: {"text": "...", "seed": 42}  -> audio/wav
    GET  /v1/requests/<id>    单个请求的元数据
    GET  /v1/audio/<id>.wav   重新取回该请求的 WAV

合规：参考原声与合成音频仅用于本地、个人、非商业的同人研究；服务只应在本机
使用，不得公开发布克隆声线或合成音频，不得用来冒充真人或声优。接入的界面必须
明确标注这是合成语音。
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import threading
import time
import traceback
import uuid
from collections import OrderedDict
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
# 叠词「X一X」轻声修正的字符白名单（与 tools/voice/zero_shot_tts.py 保持一致）。
STACK_YI_CHARS = "干放换洗晒歇看听想试说读写走坐等找问笑动摸尝算查改理收整擦揉煮熬晾养修静缓停留转倒"


def iso_now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def write_config(path: Path, model_cfg: dict) -> None:
    """只写 custom 节；TTS_Config 会用它覆盖默认的 v2ProPlus / cpu 配置。"""
    lines = ["custom:"]
    keys = [
        "bert_base_path",
        "cnhuhbert_base_path",
        "device",
        "is_half",
        "t2s_weights_path",
        "vits_weights_path",
        "version",
    ]
    for key in keys:
        value = model_cfg[key]
        if isinstance(value, bool):
            lines.append(f"  {key}: {'true' if value else 'false'}")
        else:
            lines.append(f"  {key}: {json.dumps(str(value), ensure_ascii=False)}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")

SERVICE_NAME = "kokomi-voice"
SERVICE_VERSION = "1.0"
DEVICE_CHOICES = ("cuda", "cpu", "auto", "directml", "npu")
MODEL_VERSION = "v5turbo"
REF_STEM = "974e96f48b5147dd"
REF_LABEL = "A 沉稳"
T2S_PATH = "GPT_SoVITS/pretrained_models/s1v3.ckpt"
VITS_PATH = "GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth"
BERT_PATH = "GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large"
HUH_PATH = "GPT_SoVITS/pretrained_models/chinese-hubert-base"
# 用户模型目录下的相对结构（四组权重；参考音色见 REF_STEM）。
MODEL_LAYOUT = (
    ("t2s_weights_path", T2S_PATH, "file", "T2S 主模型 s1v3.ckpt"),
    ("vits_weights_path", VITS_PATH, "file", "SoVITS v5turbo 模型 s2Gv5turbo.pth"),
    ("bert_base_path", BERT_PATH, "dir", "中文 BERT 模型目录 chinese-roberta-wwm-ext-large"),
    ("cnhuhbert_base_path", HUH_PATH, "dir", "中文 HuBERT 模型目录 chinese-hubert-base"),
)


def model_candidates(models_dir: Path, rel: str) -> list[Path]:
    """返回一个模型条目的候选路径（按优先级，去重保序）。

    支持两种放法（可混用）：
    1. 规范嵌套：<models>/GPT_SoVITS/pretrained_models/... 与 <models>/resources/voices/...；
    2. 平铺：四组权重与参考音色直接放在 <models> 根下（s1v3.ckpt、gsv-v5-pretrained/s2Gv5turbo.pth、
       chinese-roberta-wwm-ext-large、chinese-hubert-base、974e96f48b5147dd.wav/.json），
       也兼容少一层 GPT_SoVITS 或 pretrained_models 的放法。
    """
    parts = rel.split("/")
    cands: list[Path] = [models_dir / Path(rel)]
    if parts[:2] == ["GPT_SoVITS", "pretrained_models"]:
        rest = "/".join(parts[2:])
        cands.append(models_dir / "pretrained_models" / Path(rest))
        cands.append(models_dir / Path(rest))
        if len(parts) > 3:  # 权重文件直接放在 tts 根目录（如 s2Gv5turbo.pth）
            cands.append(models_dir / parts[-1])
    elif parts[:2] == ["resources", "voices"]:
        name = parts[-1]
        cands.append(models_dir / "voices" / name)
        cands.append(models_dir / name)
    out: list[Path] = []
    seen: set[str] = set()
    for c in cands:
        key = str(c).lower()
        if key not in seen:
            seen.add(key)
            out.append(c)
    return out
# 与 zero_shot_daily_r1_plan.json 的 defaults 完全一致（听评通过的一档）。
DEFAULT_SAMPLING = {
    "top_k": 15,
    "top_p": 1.0,
    "temperature": 0.85,
    "repetition_penalty": 1.35,
    "speed_factor": 1.0,
    "text_split_method": "cut5",
    "fragment_interval": 0.3,
    "seed": 42,
}
DEFAULT_MAX_CHARS = 600
DEFAULT_MAX_BODY_BYTES = 65536
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

# 2026-12-26 句间停顿（用户听评反馈：两句话之间没有停顿）。
# 已验收的音色/采样参数（DEFAULT_SAMPLING）保持不变：每个句子内部仍用同一套
# cut5 + fragment_interval。我们在句子/段落边界拆成独立单元合成，再显式插入
# 一段纯静音，使句号、问号、感叹号与省略号之后有清晰、可听的停顿。
PAUSE_PROFILE = "sentence-breath-v1"
PAUSE_SENTENCE_S = 0.62      # 。！？!? 之后（含其后紧跟的右引号）
PAUSE_ELLIPSIS_S = 0.52      # …… 作为句内语气停顿
PAUSE_PARAGRAPH_S = 0.78     # 同一气泡内的换行/分段
SENTENCE_ENDS = "。！？!?…"
CLOSERS = "”’」』）】》\"'"

# 运行时全局状态（由 main() 在加载模型后填写；HTTP 线程只读取/更新数值）。
LOG_PATH: Path | None = None
LOG_LOCK = threading.Lock()
STATE_LOCK = threading.Lock()
SYNTH_LOCK = threading.Lock()
STATE: dict = {}
RECORDS_LOCK = threading.Lock()
RECORDS: "OrderedDict[str, dict]" = OrderedDict()
RECORDS_MAX_IN_MEMORY = 256

PIPELINE = None
NP = None
SF = None
JIEBA_FAST = None
TORCH_VERSION = None
REF: dict = {}
PROMPT_TEXT = ""
AUDIO_DIR: Path | None = None
REQUESTS_JSONL: Path | None = None
STACK_FIX_ENABLED = True
MAX_CHARS = DEFAULT_MAX_CHARS
MAX_BODY_BYTES = DEFAULT_MAX_BODY_BYTES
OUT_DIR: Path | None = None
REPO_DIR: Path | None = None


def _probe_xpu_backends() -> list[str]:
    """仅用于 directml / npu 实验路径的只读诊断：列出可用的推理 provider 与加速包是否可导入。"""
    out: list[str] = []
    try:
        import onnxruntime as ort  # type: ignore
        out.append("onnxruntime=" + str(getattr(ort, "__version__", "?")) + " providers=" + ",".join(ort.get_available_providers()))
    except Exception as exc:
        out.append("onnxruntime 不可用（" + type(exc).__name__ + ": " + str(exc) + "）")
    for name in ("torch_directml", "torch_npu", "openvino"):
        try:
            __import__(name)
            out.append(name + "=installed")
        except Exception:
            out.append(name + "=missing")
    return out


def _limit_onnxruntime_to_cpu() -> None:
    """CPU 模式（显式 cpu 或 CUDA 不可用时的回退）：让文本前端的 onnxruntime 只报告 CPU。

    GPT-SoVITS 的中文 G2PW 前端（GPT_SoVITS/text/g2pw/onnx_api.py）用
    onnxruntime.get_available_providers() 判断是否把 CUDAExecutionProvider 加入 providers。
    本整合包装的是 onnxruntime-gpu，静态列表总包含 CUDA；在无独显机器、或 CUDA 已在 torch 导入阶段
    被隐藏/初始化的回退路径上，创建该会话会报 "CUDA failure 100: no CUDA-capable device is detected"，
    导致首次合成 HTTP 500（第七轮无独显模拟实机复现）。这里只在 resolved_device == "cpu" 时调用，
    把可用 providers 报告为仅 CPU，让 G2PW 走它原有的 CPU 分支；CUDA 模式不受影响。
    """
    try:
        import onnxruntime as ort  # type: ignore
        ort.get_available_providers = lambda: ["CPUExecutionProvider"]
        log("CPU 模式：已限制 onnxruntime 文本前端仅使用 CPUExecutionProvider")
    except Exception as exc:
        log("WARN 未能限制 onnxruntime providers：" + type(exc).__name__ + ": " + str(exc))


def log(message: str) -> None:
    """同时写到 stdout 与 out/run.log（run.log 已被 .gitignore 忽略）。"""
    for raw_line in str(message).splitlines() or [""]:
        line = f"[{iso_now()}] {raw_line}"
        print(line, flush=True)
        if LOG_PATH is not None:
            try:
                with LOG_LOCK:
                    with LOG_PATH.open("a", encoding="utf-8") as fh:
                        fh.write(line + "\n")
            except OSError:
                pass


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def clean_and_validate_text(raw: object) -> tuple[str, int]:
    """校验文本；返回（用于合成的文本，字符数）。只规范空白，不改措辞和标点。"""
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_text", "text must be a string")
    # 允许换行/制表符，把它们变为空格；拒绝 NUL 与其他控制字符，避免前端出现不可预期行为。
    replaced = raw.replace("\r\n", " ").replace("\r", " ").replace("\n", " ").replace("\t", " ")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in replaced):
        raise ApiError(400, "invalid_text", "text contains unsupported control characters")
    text = re.sub(r"[ \u3000]{2,}", " ", replaced).strip()
    if not text:
        raise ApiError(400, "empty_text", "text must not be empty")
    n = len(text)
    if n > MAX_CHARS:
        raise ApiError(413, "text_too_long", f"text has {n} characters; limit is {MAX_CHARS} characters per request")
    return text, n


def validate_seed(raw: object) -> int:
    if raw is None:
        return int(DEFAULT_SAMPLING["seed"])
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ApiError(400, "invalid_seed", "seed must be an integer between 0 and 2147483647")
    if raw < 0 or raw > 2147483647:
        raise ApiError(400, "invalid_seed", "seed must be an integer between 0 and 2147483647")
    return raw


def stack_words_for(text: str) -> list[str]:
    """与 zero_shot_tts.py 相同的白名单：只命中文本里出现的常见 X一X 重叠动词。"""
    if not STACK_FIX_ENABLED:
        return []
    return sorted({f"{c}一{c}" for c in STACK_YI_CHARS if f"{c}一{c}" in text})


def _append_record(record: dict) -> None:
    assert REQUESTS_JSONL is not None
    line = json.dumps(record, ensure_ascii=False) + "\n"
    with RECORDS_LOCK:
        with REQUESTS_JSONL.open("a", encoding="utf-8") as fh:
            fh.write(line)
            fh.flush()
        RECORDS[record["request_id"]] = record
        while len(RECORDS) > RECORDS_MAX_IN_MEMORY:
            RECORDS.popitem(last=False)


def speech_units(text: str) -> list[tuple[str, float]]:
    """把一条气泡按句末/段落拆成合成单元，返回 (文本, 之后的停顿秒数)。

    逗号、顿号、分号留在单元内部，由原来的 cut5 给出短停顿；
    只有句号、问号、感叹号、省略号与换行才额外拉开呼吸间隔。
    """
    units: list[tuple[str, float]] = []
    buf: list[str] = []
    n = len(text)
    i = 0

    def flush(pause: float) -> None:
        unit = "".join(buf).strip()
        buf.clear()
        if not unit:
            return
        # 只有标点的片段不需要合成；有文字/字母/数字/表情的保留。
        if not any(ch.isalnum() or ord(ch) > 0x2E7F for ch in unit):
            return
        units.append((unit, pause))

    while i < n:
        ch = text[i]
        buf.append(ch)
        i += 1
        if ch in "\r\n":
            while i < n and text[i] in "\r\n":
                i += 1
            flush(PAUSE_PARAGRAPH_S)
        elif ch in SENTENCE_ENDS:
            # 吞掉连续的句末标点（…… / ？！ / !!!）以及紧随其后的右引号。
            while i < n and text[i] in SENTENCE_ENDS:
                buf.append(text[i])
                i += 1
            while i < n and text[i] in CLOSERS:
                buf.append(text[i])
                i += 1
            tail = "".join(buf)[-4:]
            only_ellipsis = ("…" in tail) and not any(p in tail for p in "。！？!?")
            flush(PAUSE_ELLIPSIS_S if only_ellipsis else PAUSE_SENTENCE_S)
    flush(0.0)
    return units


def synthesize(text: str, seed: int, request_id: str) -> dict:
    """在已经持有 SYNTH_LOCK 的情况下调用：逐句合成并留出句间停顿，再写 WAV 与返回元数据。"""
    global PIPELINE, NP, SF, JIEBA_FAST, AUDIO_DIR
    assert PIPELINE is not None and AUDIO_DIR is not None
    words = stack_words_for(text)
    if STACK_FIX_ENABLED and words:
        # 必须在每次合成前确保词在内存词典里；add_word 幂等，不改任何磁盘文件。
        for word in words:
            JIEBA_FAST.add_word(word, freq=2000000, tag="v")
    units = speech_units(text) or [(text, 0.0)]
    inputs = {
        "text": "",
        "text_lang": "zh",
        "ref_audio_path": str(REF["audio_path"]),
        "aux_ref_audio_paths": [],
        "prompt_text": PROMPT_TEXT,
        "prompt_lang": "zh",
        "batch_size": 1,
        "batch_threshold": 0.75,
        "split_bucket": True,
        "parallel_infer": True,
        "return_fragment": False,
        "streaming_mode": False,
    }
    for key, value in DEFAULT_SAMPLING.items():
        if key != "seed":
            inputs[key] = value
    inputs["seed"] = seed

    started_at = iso_now()
    t0 = time.perf_counter()
    pieces: list = []
    pause_plan: list[dict] = []
    sr = None
    for unit_index, (unit_text, pause_after) in enumerate(units):
        inputs["text"] = unit_text
        chunks = []
        for sr_i, audio_i in PIPELINE.run(inputs):
            sr = int(sr_i)
            chunks.append(audio_i)
        if not chunks:
            raise RuntimeError("TTS pipeline returned no audio chunks")
        unit_audio = chunks[0] if len(chunks) == 1 else NP.concatenate(chunks, axis=0)
        if unit_audio.ndim > 1:
            unit_audio = unit_audio.reshape(-1)
        pieces.append(unit_audio)
        if unit_index < len(units) - 1 and pause_after > 0:
            # 与模型输出同 dtype 的纯零静音；由下一句的起音隔开。
            pieces.append(NP.zeros(int(sr * pause_after), dtype=unit_audio.dtype))
            pause_plan.append({"after": unit_text[-16:], "pause_s": pause_after})
    if not pieces:
        raise RuntimeError("TTS pipeline returned no audio chunks")
    audio = pieces[0] if len(pieces) == 1 else NP.concatenate(pieces, axis=0)
    out_wav = AUDIO_DIR / f"{request_id}.wav"
    SF.write(str(out_wav), audio, sr, subtype="PCM_16")
    gen_s = round(time.perf_counter() - t0, 3)
    sample_n = int(audio.shape[0])
    a32 = NP.abs(audio.astype("float32"))
    peak = float(a32.max()) if sample_n else 0.0
    rms = float(NP.sqrt(NP.mean(a32 * a32))) if sample_n else 0.0
    import hashlib

    sha = hashlib.sha256(out_wav.read_bytes()).hexdigest()
    return {
        "request_id": request_id,
        "status": "done",
        "created_at": started_at,
        "finished_at": iso_now(),
        "text": text,
        "text_chars": len(text),
        "seed": seed,
        "synthetic": True,
        "engine": "GPT-SoVITS",
        "model": MODEL_VERSION,
        "device": STATE.get("device", "cuda"),
        "reference": {"stem": REF_STEM, "label": REF_LABEL},
        "sampling": {k: v for k, v in DEFAULT_SAMPLING.items() if k != "seed"},
        "stack_fix_enabled": STACK_FIX_ENABLED,
        "stack_words": words,
        "speech_units": len(units),
        "pause_profile": PAUSE_PROFILE,
        "pause_plan": pause_plan,
        "audio_file": f"audio/{out_wav.name}",
        "sample_rate": sr,
        "channels": 1,
        "sample_format": "PCM_16",
        "duration_s": round(sample_n / sr, 3),
        "peak_dbfs": round(20 * math.log10(max(peak, 1e-9) / 32768.0), 2),
        "rms_dbfs": round(20 * math.log10(max(rms, 1e-9) / 32768.0), 2),
        "bytes": out_wav.stat().st_size,
        "sha256": sha,
        "gen_seconds": gen_s,
    }


def health_snapshot() -> dict:
    with STATE_LOCK:
        st = dict(STATE)
    return {
        "ok": True,
        "service": SERVICE_NAME,
        "service_version": SERVICE_VERSION,
        "status": "ready",
        "engine": "GPT-SoVITS",
        "model": MODEL_VERSION,
        "device": st.get("device"),
        "device_requested": st.get("device_requested"),
        "gpu": st.get("gpu"),
        "torch": TORCH_VERSION,
        "python": sys.version.split()[0],
        "synthetic": True,
        "synthetic_notice": "所有输出均为合成语音（非原声记录）；请在界面标注「合成语音」。",
        "reference": {k: REF[k] for k in ("stem", "label", "inGameFilename", "audio_duration_s") if k in REF},
        "defaults": dict(DEFAULT_SAMPLING),
        "stack_fix": {
            "enabled": STACK_FIX_ENABLED,
            "id": "stack-yi-neutral",
            "whitelist_chars": len(STACK_YI_CHARS),
        },
        "pause_profile": {
            "id": PAUSE_PROFILE,
            "sentence_end_s": PAUSE_SENTENCE_S,
            "ellipsis_s": PAUSE_ELLIPSIS_S,
            "paragraph_s": PAUSE_PARAGRAPH_S,
            "note": "句子之间显式插入纯静音；逗号等句内标点沿用默认切分停顿。",
        },
        "limits": {
            "max_chars": MAX_CHARS,
            "max_body_bytes": MAX_BODY_BYTES,
            "max_in_flight": 1,
            "loopback_only": True,
            "supported_fields": ["text", "seed"],
        },
        "stats": {
            "uptime_s": round(time.time() - st.get("started_ts", time.time()), 1),
            "model_load_seconds": st.get("model_load_seconds"),
            "requests_done": st.get("done", 0),
            "requests_failed": st.get("failed", 0),
            "busy": bool(st.get("active", False)),
            "last_request": st.get("last"),
        },
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "KokomiVoice/1.0"

    def log_message(self, fmt: str, *args) -> None:  # noqa: A002
        try:
            log("http " + (fmt % args))
        except Exception:
            pass

    def _send_bytes(self, status: int, body: bytes, content_type: str, headers: dict | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Kokomi-Service", SERVICE_NAME)
        if headers:
            for key, value in headers.items():
                self.send_header(key, value)
        self.end_headers()
        try:
            if self.command != "HEAD":
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

    def _json(self, status: int, obj: dict, headers: dict | None = None) -> None:
        body = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        self._send_bytes(status, body, "application/json; charset=utf-8", headers)

    def _error(self, status: int, code: str, message: str, headers: dict | None = None) -> None:
        self._json(status, {"ok": False, "error": {"code": code, "message": message}}, headers)

    def do_GET(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        try:
            if path == "/health":
                self._json(200, health_snapshot())
                return
            if path == "/":
                self._json(200, {
                    "ok": True,
                    "service": SERVICE_NAME,
                    "service_version": SERVICE_VERSION,
                    "synthetic": True,
                    "endpoints": {
                        "GET /health": "服务与默认配置",
                        "POST /v1/tts": "JSON {\"text\": \"...\", \"seed\": 42} -> audio/wav",
                        "GET /v1/requests/<request_id>": "单条请求的文本、叠词命中、时长、哈希等",
                        "GET /v1/audio/<request_id>.wav": "重新取回该请求的音频",
                    },
                })
                return
            if path == "/v1/tts":
                self._error(405, "method_not_allowed", "use POST /v1/tts with a JSON body", {"Allow": "POST"})
                return
            if path.startswith("/v1/requests/"):
                rid = path[len("/v1/requests/"):]
                with RECORDS_LOCK:
                    record = RECORDS.get(rid)
                if record is None:
                    self._error(404, "request_not_found", "unknown request_id (in-memory records keep the latest requests)")
                else:
                    self._json(200, {"ok": True, "request": record})
                return
            if path.startswith("/v1/audio/") and path.endswith(".wav"):
                rid = path[len("/v1/audio/"):-len(".wav")]
                with RECORDS_LOCK:
                    record = RECORDS.get(rid)
                assert AUDIO_DIR is not None
                wav_path = AUDIO_DIR / f"{rid}.wav"
                if record is None or not wav_path.exists():
                    self._error(404, "audio_not_found", "unknown request_id")
                    return
                headers = {
                    "X-Kokomi-Synthetic": "true",
                    "X-Kokomi-Request-Id": rid,
                    "X-Kokomi-Model": MODEL_VERSION,
                    "X-Kokomi-Voice": f"ref-{REF_STEM}",
                    "X-Kokomi-Sample-Rate": str(record["sample_rate"]),
                    "X-Kokomi-Duration-S": f"{record['duration_s']:.3f}",
                }
                self._send_bytes(200, wav_path.read_bytes(), "audio/wav", headers)
                return
            self._error(404, "not_found", "unknown route")
        except Exception:
            log("ERROR while handling GET " + path + "\n" + traceback.format_exc())
            try:
                self._error(500, "internal_error", "unexpected server error")
            except Exception:
                self.close_connection = True

    def do_POST(self) -> None:  # noqa: N802
        global AUDIO_DIR
        path = urlsplit(self.path).path
        if path != "/v1/tts":
            self._error(404, "not_found", "unknown route (POST /v1/tts only)")
            return
        if self.headers.get("Transfer-Encoding"):
            self._error(411, "length_required", "send a Content-Length with the JSON body (chunked bodies are not supported)")
            self.close_connection = True
            return
        length_header = self.headers.get("Content-Length")
        if length_header is None:
            self._error(411, "length_required", "Content-Length is required")
            self.close_connection = True
            return
        try:
            length = int(length_header)
        except ValueError:
            self._error(400, "invalid_content_length", "Content-Length must be an integer")
            self.close_connection = True
            return
        if length < 0:
            self._error(400, "invalid_content_length", "Content-Length must be non-negative")
            self.close_connection = True
            return
        if length > MAX_BODY_BYTES:
            self._error(413, "body_too_large", f"request body exceeds {MAX_BODY_BYTES} bytes")
            self.close_connection = True
            return
        raw = self.rfile.read(length)
        try:
            body = raw.decode("utf-8")
        except UnicodeDecodeError:
            self._error(400, "invalid_encoding", "request body must be UTF-8 JSON")
            return
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            self._error(400, "invalid_json", "request body must be valid JSON")
            return
        if not isinstance(payload, dict):
            self._error(400, "invalid_payload", "JSON body must be an object like {\"text\": \"...\"}")
            return
        unknown = sorted(set(payload) - {"text", "seed"})
        if unknown:
            self._error(400, "unsupported_fields", "supported fields are text and seed; got: " + ", ".join(unknown))
            return
        try:
            text, _ = clean_and_validate_text(payload.get("text"))
            seed = validate_seed(payload.get("seed"))
        except ApiError as exc:
            self._error(exc.status, exc.code, exc.message)
            return

        rid = datetime.now().strftime("req-%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:8]
        wait_start = time.perf_counter()
        with SYNTH_LOCK:
            queue_wait_s = round(time.perf_counter() - wait_start, 3)
            with STATE_LOCK:
                STATE["active"] = True
            try:
                record = synthesize(text, seed, rid)
                record["queue_wait_s"] = queue_wait_s
                record["wall_s"] = round(time.perf_counter() - wait_start, 3)
                _append_record(record)
                with STATE_LOCK:
                    STATE["done"] = int(STATE.get("done", 0)) + 1
                    STATE["last"] = {
                        "request_id": rid,
                        "at": record["finished_at"],
                        "duration_s": record["duration_s"],
                        "gen_seconds": record["gen_seconds"],
                        "wall_s": record["wall_s"],
                    }
            except Exception:
                log("ERROR synthesis failed for " + rid + "\n" + traceback.format_exc())
                with STATE_LOCK:
                    STATE["failed"] = int(STATE.get("failed", 0)) + 1
                self._error(500, "synthesis_failed", "the TTS engine failed for this request; see the local run.log")
                return
            finally:
                with STATE_LOCK:
                    STATE["active"] = False

        assert AUDIO_DIR is not None
        wav_path = AUDIO_DIR / f"{rid}.wav"
        headers = {
            "X-Kokomi-Synthetic": "true",
            "X-Kokomi-Request-Id": rid,
            "X-Kokomi-Model": MODEL_VERSION,
            "X-Kokomi-Voice": f"ref-{REF_STEM}",
            "X-Kokomi-Sample-Rate": str(record["sample_rate"]),
            "X-Kokomi-Duration-S": f"{record['duration_s']:.3f}",
            "X-Kokomi-Gen-Ms": str(int(round(record["gen_seconds"] * 1000))),
            "X-Kokomi-Wall-Ms": str(int(round(record["wall_s"] * 1000))),
            "X-Kokomi-Stack-Words": str(len(record["stack_words"])),
            "X-Kokomi-Text-Chars": str(record["text_chars"]),
        }
        self._send_bytes(200, wav_path.read_bytes(), "audio/wav", headers)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> int:
    global LOG_PATH, STATE, PIPELINE, NP, SF, JIEBA_FAST, TORCH_VERSION, REF, PROMPT_TEXT
    global AUDIO_DIR, REQUESTS_JSONL, STACK_FIX_ENABLED, MAX_CHARS, MAX_BODY_BYTES, OUT_DIR, REPO_DIR

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    here = Path(__file__).resolve()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=str(here.parents[2]), help="仓库根目录（默认由脚本位置推断；仅用于开发时回退查找）")
    parser.add_argument("--framework", "--bundle", dest="framework", default=None, help="内置精简推理框架目录（默认：脚本所在目录含 GPT_SoVITS 与 runtime 时用脚本目录，否则仓库 third_party/GPT-SoVITS-v5-20261006）")
    parser.add_argument("--models-dir", default=None, help="用户模型目录（默认：KOKOMI_TTS_MODELS 或 %USERPROFILE%\\.kokomi\\tts）")
    parser.add_argument("--out", default=None, help="输出目录（默认：模型目录下的 output）")
    parser.add_argument("--host", default="127.0.0.1", help="只允许回环地址：127.0.0.1 / localhost / ::1")
    parser.add_argument("--port", type=int, default=9881, help="监听端口（默认 9881）")
    parser.add_argument("--max-chars", type=int, default=DEFAULT_MAX_CHARS, help="单次请求最大字符数（默认 600）")
    parser.add_argument("--max-body-bytes", type=int, default=DEFAULT_MAX_BODY_BYTES, help="请求体最大字节数（默认 65536）")
    parser.add_argument("--no-stack-fix", action="store_true", help="关闭叠词「X一X」轻声修正（仅作对照；默认开启）")
    parser.add_argument("--device", default=None, choices=DEVICE_CHOICES, help="TTS 推理设备：cuda（默认）/cpu/auto；directml、npu 为实验性探测")
    args = parser.parse_args()
    device_req = (args.device if args.device is not None else os.environ.get("KOKOMI_TTS_DEVICE", "")).strip().lower() or "cuda"
    if device_req not in DEVICE_CHOICES:
        parser.error("--device / KOKOMI_TTS_DEVICE 只支持：" + " / ".join(DEVICE_CHOICES))
    if device_req == "cpu":
        # 在导入 torch 之前把 CUDA 设备对本进程隐藏，保证 CPU 路径不会借用独显。
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
    if args.host not in LOOPBACK_HOSTS:
        parser.error("--host 只允许本机回环地址（127.0.0.1 / localhost / ::1）；本服务不面向公网或局域网。")
    if not (1 <= args.port <= 65535):
        parser.error("--port 必须在 1–65535 之间")
    if args.max_chars < 4 or args.max_chars > 4000:
        parser.error("--max-chars 必须在 4–4000 之间（建议保持默认 600）")
    if args.max_body_bytes < 1024 or args.max_body_bytes > 1048576:
        parser.error("--max-body-bytes 必须在 1024–1048576 之间")
    MAX_CHARS = args.max_chars
    MAX_BODY_BYTES = args.max_body_bytes
    STACK_FIX_ENABLED = not args.no_stack_fix

    REPO_DIR = Path(args.repo).resolve()
    if args.framework:
        framework = Path(args.framework).resolve()
    elif (here.parent / "GPT_SoVITS" / "TTS_infer_pack" / "TTS.py").is_file():
        framework = here.parent
    else:
        framework = (REPO_DIR / "third_party" / "GPT-SoVITS-v5-20261006").resolve()
    env_models = os.environ.get("KOKOMI_TTS_MODELS", "").strip()
    if args.models_dir:
        models_dir = Path(args.models_dir).expanduser().resolve()
    elif env_models:
        models_dir = Path(env_models).expanduser().resolve()
    else:
        models_dir = (Path.home() / ".kokomi" / "tts").resolve()
    OUT_DIR = Path(args.out).expanduser().resolve() if args.out else (models_dir / "output").resolve()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR = OUT_DIR / "audio"
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    runtime_dir = OUT_DIR / "_runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)
    REQUESTS_JSONL = OUT_DIR / "requests.jsonl"
    LOG_PATH = OUT_DIR / "run.log"

    # 模型文件（用户放入数据目录）与框架资源（随主程序内置）分开定位。
    missing_fw = [str(p) for p in (
        framework / "GPT_SoVITS" / "TTS_infer_pack" / "TTS.py",
        framework / "GPT_SoVITS" / "text" / "G2PWModel",
        framework / "GPT_SoVITS" / "pretrained_models" / "gsv-v5-pretrained" / "vocoder.pth",
        framework / "tools" / "portable_runtime.py",
        framework / "runtime" / "python.exe",
    ) if not p.exists()]
    missing: list[str] = []
    model_cfg = {"device": "cuda", "is_half": True, "version": MODEL_VERSION}
    for key, rel, kind, label in MODEL_LAYOUT:
        cands = model_candidates(models_dir, rel)
        p = next((c for c in cands if (c.is_file() if kind == "file" else c.is_dir())), None)
        ok = p is not None
        model_cfg[key] = str(p if p is not None else cands[0])
        if not ok:
            missing.append(f"{label}  ->  {cands[0]}（或平铺在 {models_dir} 下：{' / '.join(str(c.relative_to(models_dir)) for c in cands[1:])}）")
    voices_dir = next((d for d in (
        models_dir / "resources" / "voices",
        models_dir / "voices",
        models_dir,
        framework / "resources" / "voices",
        REPO_DIR / "resources" / "voices",
    ) if (d / f"{REF_STEM}.wav").is_file() and (d / f"{REF_STEM}.json").is_file()), None)
    if voices_dir is None:
        missing.append(f"参考音色 {REF_STEM}.wav/.json  ->  {models_dir / 'resources' / 'voices'}（或直接放在 {models_dir} 下）")
    if missing_fw or missing:
        log(f"FATAL TTS 无法启动：framework={framework} models_dir={models_dir}")
        for item in missing_fw:
            log("  缺少内置框架文件：" + item)
        for item in missing:
            log("  缺少模型文件：" + item)
        if missing:
            log(f"请把语音模型文件放入：{models_dir}（可直接平铺放在该目录下，或按 GPT_SoVITS/pretrained_models 与 resources/voices 的层级）")
        return 5

    ref_wav = (voices_dir / f"{REF_STEM}.wav").resolve()
    ref_json = (voices_dir / f"{REF_STEM}.json").resolve()
    meta = json.loads(ref_json.read_text(encoding="utf-8"))
    PROMPT_TEXT = (meta.get("transcription") or "").strip()
    if not PROMPT_TEXT:
        log("FATAL 参考 A 的 JSON 没有转写文本（prompt_text）")
        return 5
    if any(tok in PROMPT_TEXT for tok in ("{", "}", "<", ">", "#")):
        log("FATAL 参考 A 的转写含占位宏/富文本标签，拒绝加载")
        return 5
    with __import__("wave").open(str(ref_wav), "rb") as wf:
        ref_duration = round(wf.getnframes() / float(wf.getframerate()), 3)
    REF = {
        "stem": REF_STEM,
        "label": REF_LABEL,
        "audio_path": ref_wav,
        "audio_duration_s": ref_duration,
        "inGameFilename": meta.get("inGameFilename", ""),
        "gameTrigger": meta.get("gameTrigger", ""),
        "transcription": PROMPT_TEXT,
    }

    cfg_path = runtime_dir / "service-v5turbo-tts_infer.yaml"
    log(f"starting {SERVICE_NAME}/{SERVICE_VERSION}: model={MODEL_VERSION}, ref={REF_STEM}, out={OUT_DIR}, host={args.host}, port={args.port}")
    log("repository=" + str(REPO_DIR) + " | framework=" + str(framework) + " | models_dir=" + str(models_dir))

    # chinese2.py 的 G2PW 文本前端用 bert_path 环境变量定位中文 BERT 的 tokenizer；必须指向用户的模型目录。
    os.environ["bert_path"] = model_cfg["bert_base_path"]
    # 让框架自带 tools.portable_runtime 生效（DLL 目录 / 数据路径 / 工作目录）。
    # 注意：activate(change_cwd=True) 会把进程 cwd 切到框架根；上面的路径都已 resolve 成绝对路径。
    sys.path.insert(0, str(framework))
    sys.path.insert(0, str(framework / "GPT_SoVITS"))
    from tools.portable_runtime import activate  # type: ignore

    activate(change_cwd=True)

    import numpy as np  # noqa: E402
    import soundfile as sf  # noqa: E402
    import torch  # noqa: E402
    from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config  # noqa: E402

    NP = np
    SF = sf
    TORCH_VERSION = torch.__version__
    # ---------- 设备选择（第六轮）：默认仍是 CUDA 独显 + float16；CPU 为 float32；directml / npu 仅作实验性探测 ----------
    hardware_diag: list[str] = []
    if device_req in ("directml", "npu"):
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
        hardware_diag = _probe_xpu_backends()
        log("TTS 后端探测 " + device_req + "：" + " | ".join(hardware_diag))
        if device_req == "directml":
            try:
                import torch_directml  # type: ignore
            except Exception as exc:
                log("FATAL TTS 后端 directml（AMD/Intel 核显）不可用：运行时没有 torch_directml（" + type(exc).__name__ + ": " + str(exc) + "）；未进入模型加载。探测：" + " | ".join(hardware_diag))
                return 4
            try:
                adapter_count = int(torch_directml.device_count())
                adapters = [str(torch_directml.device_name(i)) for i in range(adapter_count)]
            except Exception as exc:
                log("FATAL TTS 后端 directml 探测失败：" + type(exc).__name__ + ": " + str(exc))
                return 4
            log("torch_directml 适配器：" + repr(adapters))
            if adapter_count <= 0:
                log("FATAL TTS 后端 directml 不可用：torch_directml 未列出任何适配器")
                return 4
            resolved_device = "privateuseone:0"
            is_half = False
            state_gpu = next((n for n in adapters if "AMD" in n or "Radeon" in n), adapters[0])
        else:
            log("FATAL TTS 后端 npu 不可用：当前 GPT-SoVITS 运行时没有可调用的 NPU 执行后端（torch 2.7.1+cu118 仅有 CUDA/CPU；AMD XDNA 需要 Ryzen AI / Vitis AI 的 ONNX 运行时，且本模型并非 ONNX）。未进入模型加载。探测：" + " | ".join(hardware_diag))
            return 4
    elif device_req == "cpu":
        resolved_device = "cpu"
        is_half = False
        state_gpu = None
    else:  # cuda / auto
        if torch.cuda.is_available():
            resolved_device = "cuda"
            is_half = True
            state_gpu = torch.cuda.get_device_name(0)
        else:
            log("CUDA 不可用：回退 CPU（float32）")
            resolved_device = "cpu"
            is_half = False
            state_gpu = None
            # 与显式 CPU 路径一致：把 CUDA 对子库彻底隐藏为空串。否则 onnxruntime-gpu（G2PW 拼音前端）
            # 仍会尝试 CUDAExecutionProvider，在 CUDA_VISIBLE_DEVICES=-1 或无独显机器上报
            # "CUDA failure 100: no CUDA-capable device is detected"，导致首次合成 HTTP 500（第七轮实机发现并修复）。
            os.environ["CUDA_VISIBLE_DEVICES"] = ""
    model_cfg["device"] = resolved_device
    model_cfg["is_half"] = is_half
    write_config(cfg_path, model_cfg)
    log("TTS 设备选择：requested=" + device_req + " resolved=" + resolved_device + " dtype=" + ("float16" if is_half else "float32") + " | torch=" + str(TORCH_VERSION) + " | cuda_available=" + str(torch.cuda.is_available()))
    if resolved_device == "cpu":
        _limit_onnxruntime_to_cpu()
    if STACK_FIX_ENABLED:
        import jieba_fast  # type: ignore
        JIEBA_FAST = jieba_fast

    STATE = {
        "device": resolved_device,
        "device_requested": device_req,
        "gpu": state_gpu,
        "started_ts": time.time(),
        "model_load_seconds": None,
        "done": 0,
        "failed": 0,
        "active": False,
        "last": None,
    }
    log("loading TTS pipeline (model=" + MODEL_VERSION + ") ...")
    t0 = time.perf_counter()
    try:
        config = TTS_Config(str(cfg_path))
        pipeline = TTS(config)
    except Exception:
        log("FATAL model load failed\n" + traceback.format_exc())
        return 2
    load_s = round(time.perf_counter() - t0, 2)
    PIPELINE = pipeline
    STATE["model_load_seconds"] = load_s
    with STATE_LOCK:
        STATE["model_load_seconds"] = load_s
    log(f"model loaded in {load_s} s; version={getattr(pipeline.configs, 'version', '?')}; cuda_available={torch.cuda.is_available()}; stack_fix_enabled={STACK_FIX_ENABLED}")
    if STACK_FIX_ENABLED:
        log("stack-yi whitelist chars=" + str(len(STACK_YI_CHARS)) + " (applied per request from the text; runtime jieba_fast in-memory only)")

    try:
        server = Server((args.host, args.port), Handler)
    except OSError as exc:
        log(f"FATAL cannot bind {args.host}:{args.port}: {type(exc).__name__}: {exc}")
        return 3
    log(f"READY listening on http://{args.host}:{args.port}  (synthetic voice only; loopback only; Ctrl+C to stop)")
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        log("KeyboardInterrupt: shutting down")
    finally:
        try:
            server.server_close()
        except Exception:
            pass
        log("stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
