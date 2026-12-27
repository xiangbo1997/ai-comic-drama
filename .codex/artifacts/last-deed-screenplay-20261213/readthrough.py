"""Measure the screenplay's native PCM duration with a local Mandarin voice."""
import hashlib
import json
import re
import sys
import wave
from pathlib import Path

from piper import PiperVoice, SynthesisConfig

ARTIFACTS = Path(__file__).resolve().parent
SCRIPT_DIR = ARTIFACTS.parents[2] / "docs/motion-comic/screenplay-drafts/last-deed"
SCENE = re.compile(r"^(?:\[(\d+-\d+)\]|(\d+-\d+))\s")
DIALOGUE = re.compile(r"^([^：]+)：(.+)$")
VOICE_GLYPH = re.compile(r"[\u3400-\u9fff\d]")

model = Path(sys.argv[1])
output = Path(sys.argv[2])
output.mkdir(exist_ok=True)
voice = PiperVoice.load(model)
config = SynthesisConfig(length_scale=1.0, noise_scale=0, noise_w_scale=0)
sample_rate = voice.config.sample_rate
manifest = {
    "modelSha256": hashlib.sha256(model.read_bytes()).hexdigest(),
    "sampleRate": sample_rate,
    "episodes": [],
}

for episode_number in range(1, 21):
    source = SCRIPT_DIR / f"episode-{episode_number:02}.md"
    raw = source.read_bytes()
    scenes = []
    title = None
    with wave.open(str(output / f"episode-{episode_number:02}.wav"), "wb") as track:
        track.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
        for line_number, line in enumerate(raw.decode("utf-8").splitlines(), 1):
            if line.startswith("# "):
                title = line[2:]
                continue
            if not line.strip():
                continue
            scene = SCENE.match(line)
            if scene:
                scene_number = next(group for group in scene.groups() if group)
                scenes.append({"id": scene_number, "title": line, "beats": []})
                assert scene_number == f"{episode_number}-{len(scenes)}", (source, line)
                continue
            if line.startswith("△"):
                scenes[-1]["beats"].append({"line": line_number, "kind": "action"})
                continue
            spoken = DIALOGUE.match(line)
            if not spoken:
                raise ValueError(f"Unrecognized line {source}:{line_number}: {line}")
            speaker, words = spoken.groups()
            chunks = list(voice.synthesize(words, syn_config=config))
            assert chunks and all(chunk.sample_rate == sample_rate for chunk in chunks), (source, line)
            audio = b"".join(chunk.audio_int16_bytes for chunk in chunks)
            scenes[-1]["beats"].append({
                "line": line_number,
                "kind": "dialogue",
                "speaker": speaker,
                "speechGlyphs": len(VOICE_GLYPH.findall(words)),
                "samples": len(audio) // 2,
            })
            track.writeframes(audio)
    manifest["episodes"].append({
        "episode": episode_number,
        "title": title,
        "sha256": hashlib.sha256(raw).hexdigest(),
        "scenes": scenes,
    })
    beats = [beat for scene in scenes for beat in scene["beats"]]
    length = sum(beat.get("samples", 0) for beat in beats) / sample_rate
    print(f"{episode_number:02}. {len(scenes)} scenes, {length:.2f}s", flush=True)

(output / "voice-timing.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
