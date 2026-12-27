#!/usr/bin/env python3
"""用本地 GPT-SoVITS 整合包为心海做零样本语音试听（不训练、不改第三方源码）。

运行必须使用整合包自带的便携运行时（自带的 Python / PyTorch / CUDA）：

    <repo>/third_party/GPT-SoVITS-v5-20261006/runtime/python.exe -I \
        tools/voice/zero_shot_tts.py --plan tools/voice/zero_shot_r1_plan.json \
        --out artifacts/voice/zero-shot-r1

脚本做的事：
- 读取计划 JSON（defaults 为公共参数，jobs[].overrides 可逐条覆盖 temperature、seed 等采样参数，不能改文本/参考输入）；从 resources/voices/<stem>.json 取参考音频的转写与元数据；
- 按计划里的模型版本（如 v5turbo）生成一份临时 TTS 配置（不修改整合包自带的 tts_infer.yaml）；
- 参考音频直接使用 resources/voices/<stem>.wav（不复制原声到仓库可跟踪位置）；
- 每个任务保存一个 16 bit WAV，并逐项写 manifest.json（输入、参数、耗时、音频统计、哈希）。

参考音频与合成输出均仅供这个本地、个人、非商业的同人研究使用；
不要把克隆声线或合成输出公开发布，也不要用来冒充真人或声优。
"""
from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import math
import os
import sys
import time
import traceback
import wave
from pathlib import Path


# 叠词「X一X」轻声修正的字符白名单（本文件与 tts_server.py 共用，二者必须保持一致）。
STACK_YI_CHARS = "干放换洗晒歇看听想试说读写走坐等找问笑动摸尝算查改理收整擦揉煮熬晾养修静缓停留转倒"


def iso_now() -> str:
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / float(w.getframerate())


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


def main() -> int:
    here = Path(__file__).resolve()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=str(here.parents[2]), help="仓库根目录（默认由脚本位置推断）")
    parser.add_argument("--bundle", default=None, help="GPT-SoVITS 整合包目录（默认 third_party/GPT-SoVITS-v5-20261006）")
    parser.add_argument("--plan", required=True, help="试音计划 JSON")
    parser.add_argument("--out", required=True, help="输出目录（可在仓库内，如 artifacts/voice/zero-shot-r1）")
    parser.add_argument("--only", default="", help="只跑这些任务 id，逗号分隔；默认全部")
    parser.add_argument("--dry-run", action="store_true", help="只校验计划与参考文件，不加载模型")
    parser.add_argument("--no-stack-fix", action="store_true", help="关闭叠词「X一X」轻声修正（仅用于生成对照基线；默认开启）")
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    bundle = Path(args.bundle).resolve() if args.bundle else (repo / "third_party" / "GPT-SoVITS-v5-20261006").resolve()
    plan_path = Path(args.plan).resolve()
    out_dir = Path(args.out).resolve()
    voices_dir = repo / "resources" / "voices"

    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    defaults = dict(plan.get("defaults", {}))
    jobs = list(plan["jobs"])
    only = {x.strip() for x in args.only.split(",") if x.strip()}
    if only:
        jobs = [j for j in jobs if j["id"] in only]
    if not jobs:
        raise SystemExit("计划中没有可执行的任务（检查 --only）")

    # 叠词「X一X」轻声修正：把计划文本里出现的常见重叠动词整词加入本进程的 jieba 内存词典，
    # 让 GPT-SoVITS 的 _yi_sandhi 把它当三字叠词、将中间的「一」读成轻声 yi5。
    # 只使用白名单（不针对任意 X一X 匹配），避免误伤「数一数二」「一年一年」等非动词重叠。
    stack_fix_enabled = not args.no_stack_fix
    stack_words = (
        sorted({w for c in STACK_YI_CHARS for w in [f"{c}一{c}"] if any(w in j["text"] for j in jobs)})
        if stack_fix_enabled
        else []
    )

    model_cfg = {
        "device": plan.get("device", "cuda"),
        "is_half": bool(plan.get("is_half", True)),
        "version": plan["version"],
        "t2s_weights_path": plan.get("t2s_weights_path", "GPT_SoVITS/pretrained_models/s1v3.ckpt"),
        "vits_weights_path": plan["vits_weights_path"],
        "bert_base_path": plan.get("bert_base_path", "GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large"),
        "cnhuhbert_base_path": plan.get("cnhuhbert_base_path", "GPT_SoVITS/pretrained_models/chinese-hubert-base"),
    }

    # ---- 参考音频：只从 resources/voices 读取，不改原件 ----
    refs: dict[str, dict] = {}
    for job in jobs:
        stem = job["ref"]
        jf = voices_dir / f"{stem}.json"
        wf = voices_dir / f"{stem}.wav"
        if not jf.exists() or not wf.exists():
            raise SystemExit(f"参考音频或元数据不存在：{stem}")
        meta = json.loads(jf.read_text(encoding="utf-8"))
        prompt_text = (meta.get("transcription") or "").strip()
        if not prompt_text:
            raise SystemExit(f"参考音频没有转写文本：{stem}")
        if any(tok in prompt_text for tok in ("{", "}", "<", ">", "#")):
            raise SystemExit(f"参考转写里有占位宏/富文本标签，请先在计划里换一条干净参考：{stem} :: {prompt_text}")
        if stem not in refs:
            refs[stem] = {
                "stem": stem,
                "label": job.get("label", ""),
                "ref_audio": f"resources/voices/{stem}.wav",
                "ref_audio_duration_s": round(wav_duration(wf), 3),
                "ref_audio_sha256": sha256_file(wf),
                "transcription_as_prompt_text": prompt_text,
                "inGameFilename": meta.get("inGameFilename", ""),
                "gameTrigger": meta.get("gameTrigger", ""),
                "speaker": meta.get("speaker", ""),
                "language": meta.get("language", ""),
            }

    if args.dry_run:
        print(json.dumps({"plan": str(plan_path), "bundle": str(bundle), "model": model_cfg,
                          "jobs": [{"id": j["id"], "ref": j["ref"], "text": j["text"]} for j in jobs],
                          "pronunciation_fix": {"requested": stack_fix_enabled, "words_in_plan": stack_words,
                                                "method": "runtime jieba lexicon; 不改文本/整合包；_yi_sandhi → yi5"},
                          "refs": refs}, ensure_ascii=False, indent=2))
        return 0

    if not (bundle / "runtime" / "python.exe").exists():
        raise SystemExit(f"找不到整合包便携运行时：{bundle}")
    for key in ("t2s_weights_path", "vits_weights_path", "bert_base_path", "cnhuhbert_base_path"):
        if not (bundle / model_cfg[key]).exists():
            raise SystemExit(f"模型路径不存在（相对整合包根）：{model_cfg[key]}")

    out_dir.mkdir(parents=True, exist_ok=True)
    audio_dir = out_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    runtime_dir = out_dir / "_runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)
    cfg_path = runtime_dir / f"{model_cfg['version']}-tts_infer.yaml"
    write_config(cfg_path, model_cfg)

    manifest: dict = {
        "run_id": plan.get("run_id", out_dir.name),
        "status": "loading_model",
        "started_at": iso_now(),
        "model": model_cfg,
        "bundle": str(bundle),
        "plan": str(plan_path),
        "params": defaults,
        "references": refs,
        "pronunciation_fix": {
            "requested": stack_fix_enabled,
            "applied": False,
            "id": "stack-yi-neutral",
            "method": "运行时把计划文本中命中的常见 X一X 重叠动词加入 jieba_fast 内存词典（不改文本、不改整合包文件）；GPT-SoVITS _yi_sandhi 将中间的「一」读作轻声 yi5。",
            "whitelist_chars": STACK_YI_CHARS,
            "words_in_plan": stack_words,
            "words_added": [],
        },
        "items": [],
        "error": None,
    }

    def save_manifest() -> None:
        tmp = out_dir / "manifest.json.tmp"
        tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, out_dir / "manifest.json")

    save_manifest()

    # 让整合包自带的 tools.portable_runtime 生效（DLL 目录 / 数据路径 / cwd）。
    # 注意：操作系统层面的 cwd 会切到整合包根，因为整合包里的权重路径是相对它自己写的。
    sys.path.insert(0, str(bundle))
    sys.path.insert(0, str(bundle / "GPT_SoVITS"))
    print(f"[{iso_now()}] activating portable runtime from {bundle}", flush=True)
    from tools.portable_runtime import activate  # type: ignore

    activate(change_cwd=True)

    import numpy as np  # noqa: E402
    import soundfile as sf  # noqa: E402
    import torch  # noqa: E402
    from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config  # noqa: E402

    if stack_words:
        import jieba_fast  # type: ignore

        for word in stack_words:
            jieba_fast.add_word(word, freq=2000000, tag="v")
        manifest["pronunciation_fix"]["applied"] = True
        manifest["pronunciation_fix"]["words_added"] = stack_words
        print(f"[{iso_now()}] pronunciation fix: runtime lexicon +{len(stack_words)}: {', '.join(stack_words)}", flush=True)
    else:
        print(f"[{iso_now()}] pronunciation fix: {'no whitelisted stack word in this plan' if stack_fix_enabled else 'disabled (--no-stack-fix)'}", flush=True)
    save_manifest()

    manifest["runtime"] = {
        "python": sys.version.split()[0],
        "torch": torch.__version__,
        "cuda_available": bool(torch.cuda.is_available()),
        "cuda_device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        "cuda_total_vram_bytes": int(torch.cuda.get_device_properties(0).total_memory) if torch.cuda.is_available() else None,
        "config_file": str(cfg_path),
    }
    if torch.cuda.is_available():
        manifest["runtime"]["vram_allocated_at_load_start"] = int(torch.cuda.memory_allocated())

    print(f"[{iso_now()}] loading model {model_cfg['version']} ...", flush=True)
    t0 = time.perf_counter()
    try:
        config = TTS_Config(str(cfg_path))
        pipeline = TTS(config)
    except Exception as exc:
        manifest["status"] = "failed"
        manifest["error"] = f"model load failed: {type(exc).__name__}: {exc}"
        manifest["finished_at"] = iso_now()
        save_manifest()
        traceback.print_exc()
        return 2
    manifest["model_load_seconds"] = round(time.perf_counter() - t0, 2)
    if torch.cuda.is_available():
        manifest["runtime"]["vram_allocated_after_load"] = int(torch.cuda.memory_allocated())
        manifest["runtime"]["vram_reserved_after_load"] = int(torch.cuda.memory_reserved())
    manifest["status"] = "running"
    save_manifest()
    print(f"[{iso_now()}] model loaded in {manifest['model_load_seconds']} s; version={pipeline.configs.version}", flush=True)

    for job in jobs:
        stem = job["ref"]
        item_id = job["id"]
        text = job["text"]
        ref = refs[stem]
        inputs = {
            "text": text,
            "text_lang": "zh",
            "ref_audio_path": str(voices_dir / f"{stem}.wav"),
            "aux_ref_audio_paths": [],
            "prompt_text": ref["transcription_as_prompt_text"],
            "prompt_lang": "zh",
            "batch_size": 1,
            "batch_threshold": 0.75,
            "split_bucket": True,
            "parallel_infer": True,
            "return_fragment": False,
            "streaming_mode": False,
        }
        for key, value in defaults.items():
            inputs[key] = value
        job_overrides = job.get("overrides") or {}
        locked_keys = {"text", "text_lang", "ref_audio_path", "aux_ref_audio_paths", "prompt_text", "prompt_lang"}
        bad_keys = sorted(locked_keys & set(job_overrides))
        if bad_keys:
            raise SystemExit(f"任务 {item_id} 的 overrides 不能改受限输入：{', '.join(bad_keys)}")
        for key, value in job_overrides.items():
            inputs[key] = value
        item = {
            "id": item_id,
            "ref": stem,
            "ref_label": job.get("label", ""),
            "text": text,
            "pronunciation_fix_words": [w for w in stack_words if w in text],
            "seed": inputs.get("seed"),
            "overrides": job_overrides,
            "note": job.get("note", ""),
            "input_text_lang": "zh",
            "input_prompt_lang": "zh",
            "status": "started",
            "started_at": iso_now(),
        }
        print(f"[{iso_now()}] {item_id}: ref={stem} ({job.get('label','')}) | text={text}", flush=True)
        t1 = time.perf_counter()
        try:
            chunks = []
            sr = None
            for sr_i, audio_i in pipeline.run(inputs):
                sr = int(sr_i)
                chunks.append(audio_i)
            if not chunks:
                raise RuntimeError("TTS.run 没有产出任何音频块")
            audio = chunks[0] if len(chunks) == 1 else np.concatenate(chunks, axis=0)
            if audio.ndim > 1:
                audio = audio.reshape(-1)
            out_wav = audio_dir / f"{item_id}_{stem}.wav"
            sf.write(str(out_wav), audio, sr, subtype="PCM_16")
            sample_n = int(audio.shape[0])
            a32 = np.abs(audio.astype("float32"))
            peak = float(a32.max()) if sample_n else 0.0
            rms = float(np.sqrt(np.mean(a32 * a32))) if sample_n else 0.0
            full = 32768.0
            item.update({
                "status": "done",
                "output": f"audio/{out_wav.name}",
                "output_sr": sr,
                "output_duration_s": round(sample_n / sr, 3),
                "output_peak_dbfs": round(20 * math.log10(max(peak, 1e-9) / full), 2),
                "output_rms_dbfs": round(20 * math.log10(max(rms, 1e-9) / full), 2),
                "output_sha256": sha256_file(out_wav),
                "elapsed_s": round(time.perf_counter() - t1, 2),
                "finished_at": iso_now(),
            })
            print(f"[{iso_now()}] {item_id}: saved {out_wav.name} sr={sr} dur={item['output_duration_s']}s peak={item['output_peak_dbfs']} dBFS in {item['elapsed_s']}s", flush=True)
        except Exception as exc:
            item.update({"status": "failed", "error": f"{type(exc).__name__}: {exc}",
                         "elapsed_s": round(time.perf_counter() - t1, 2), "finished_at": iso_now()})
            print(f"[{iso_now()}] {item_id}: FAILED {type(exc).__name__}: {exc}", flush=True)
            traceback.print_exc()
        manifest["items"].append(item)
        save_manifest()

    failed = [x["id"] for x in manifest["items"] if x.get("status") != "done"]
    manifest["status"] = "done" if not failed else ("partial" if len(failed) < len(manifest["items"]) else "failed")
    manifest["finished_at"] = iso_now()
    manifest["total_elapsed_s"] = round(time.perf_counter() - t0, 2)
    if failed:
        manifest["failed_ids"] = failed
    save_manifest()
    print(f"[{iso_now()}] finished: {len(manifest['items']) - len(failed)}/{len(manifest['items'])} ok; status={manifest['status']}; manifest={out_dir / 'manifest.json'}", flush=True)
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
