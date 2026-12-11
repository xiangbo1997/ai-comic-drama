"""本地ASR只识别实际音轨，不注入期望台词，避免将原稿提示成识别结果。"""
import hashlib
import json
import sys
import subprocess
import numpy as np
from pathlib import Path
from faster_whisper import WhisperModel

root = Path(__file__).resolve().parent
output = root / "audio-review"
output.mkdir(exist_ok=True)
model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=2,
                     download_root="/tmp/family-drama-asr-models", local_files_only=True)
for item in sys.argv[1:]:
    file = Path(item).resolve()
    if not file.is_file():
        raise ValueError("音视频文件不存在")
    destination = output / (file.stem + ".asr.json")
    digest = hashlib.sha256(file.read_bytes()).hexdigest()
    if destination.exists():
        previous = json.loads(destination.read_text())
        if previous.get("sha256") == digest:
            print(json.dumps({"file": file.name, "cached": True, "text": previous["text"]}, ensure_ascii=False), flush=True)
            continue
    # 当前PyAV与faster-whisper解码接口不兼容；用已验证FFmpeg解码后直接送16kHz样本。
    decoded = subprocess.run(["ffmpeg", "-v", "error", "-i", str(file),
                              "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
                             check=True, capture_output=True, timeout=120)
    samples = np.frombuffer(decoded.stdout, dtype="<f4")
    segments, info = model.transcribe(samples, beam_size=5, language=None,
                                     word_timestamps=True, vad_filter=True,
                                     condition_on_previous_text=False,
                                     temperature=0)
    rows = []
    for segment in segments:
        rows.append({"start": segment.start, "end": segment.end, "text": segment.text,
                     "avgLogProb": segment.avg_logprob, "noSpeechProb": segment.no_speech_prob,
                     "words": [{"word": word.word, "start": word.start, "end": word.end,
                                "probability": word.probability} for word in (segment.words or [])]})
    result = {"file": str(file), "sha256": digest, "engine": "faster-whisper-small-cpu-int8",
              "language": info.language, "languageProbability": info.language_probability,
              "duration": info.duration, "segments": rows, "text": "".join(row["text"] for row in rows),
              "expectedScriptInjected": False, "humanListeningReview": False,
              "scope": "自动语音识别，不等于完整主观听审；差异需要对照实际音画复核"}
    destination.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"file": file.name, "language": info.language, "duration": info.duration,
                      "text": result["text"], "output": str(destination)}, ensure_ascii=False), flush=True)
