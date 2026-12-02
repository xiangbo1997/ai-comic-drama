"""使用已核对的中国大陆普通话男声生成旁白，保留逐请求原始收据。"""
import asyncio
import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import edge_tts

import sys
ROOT = Path(sys.argv[1]).resolve()
PRIVATE = ROOT


async def main():
    script = json.loads((ROOT / "script.json").read_text())
    voice = {"ShortName": "zh-CN-YunjianNeural", "Locale": "zh-CN", "Gender": "Male"}
    if script["voice"]["voiceId"] != voice["ShortName"]:
        raise RuntimeError("只允许已选普通话男声，不自动换音色")
    assert voice["Locale"] == "zh-CN" and voice["Gender"] == "Male"
    ledger_file = PRIVATE / "tts-ledger.json"
    ledger = json.loads(ledger_file.read_text()) if ledger_file.exists() else {"voiceMetadata": voice, "entries": []}
    def save():
        ledger_file.write_text(json.dumps(ledger, ensure_ascii=False, indent=2) + "\n")
    for scene in script["scenes"]:
        params = {"text": scene["narration"], "voice": voice["ShortName"], "rate": "-3%", "pitch": "+0Hz", "boundary": "WordBoundary"}
        fingerprint = hashlib.sha256(json.dumps(params, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        old = next((e for e in ledger["entries"] if e["key"] == scene["key"]), None)
        if old:
            if old["status"] != "COMPLETED" or old["fingerprint"] != fingerprint:
                raise RuntimeError("原请求需核对，不自动重放")
            continue
        entry = {"key": scene["key"], "status": "SUBMITTING", "fingerprint": fingerprint,
                 "startedAt": datetime.now(timezone.utc).isoformat()}
        ledger["entries"].append(entry)
        save()
        audio = ROOT / "assets" / (scene["key"] + ".mp3")
        boundaries = []
        async with asyncio.timeout(50):
            communicate = edge_tts.Communicate(**params)
            with audio.open("wb") as out:
                async for chunk in communicate.stream():
                    if chunk["type"] == "audio":
                        out.write(chunk["data"])
                    elif chunk["type"] in ("WordBoundary", "SentenceBoundary"):
                        boundaries.append(chunk)
        duration = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(audio)], text=True))
        if duration < .5 or duration > 20:
            raise RuntimeError("音长异常，保留原素材与请求")
        (ROOT / "assets" / (scene["key"] + "-boundaries.json")).write_text(json.dumps(boundaries, ensure_ascii=False, indent=2) + "\n")
        entry.update(status="COMPLETED", durationSec=duration, bytes=audio.stat().st_size,
                     sha256=hashlib.sha256(audio.read_bytes()).hexdigest(), boundaryCount=len(boundaries),
                     completedAt=datetime.now(timezone.utc).isoformat())
        save()
        print(json.dumps({"key": scene["key"], "voice": voice["ShortName"], "locale": voice["Locale"], "gender": voice["Gender"], "durationSec": duration, "boundaries": len(boundaries)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
