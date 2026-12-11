#!/usr/bin/env python3
"""Local media evidence only: decoding/timing/loudness do not replace listening."""

import argparse
import hashlib
import json
import math
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path


DEFAULT_LIMITS = {
    "durationMinSeconds": 87,
    "durationMaxSeconds": 91,
    "assemblyToleranceSeconds": 0.15,
    "audioVideoToleranceSeconds": 0.08,
    "subtitleToleranceSeconds": 0.08,
    "minimumWidth": 720,
    "minimumHeight": 1280,
    "integratedLufsMin": -20,
    "integratedLufsMax": -12,
    "truePeakMaxDbtp": -1,
}
TIME = r"\d{1,3}:\d{2}:\d{2}[.,]\d{1,3}"


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def number(value, label):
    if isinstance(value, bool):
        raise ValueError(f"{label}: expected a finite number")
    result = float(value)
    if not math.isfinite(result):
        raise ValueError(f"{label}: expected a finite number")
    return result


def seconds(value):
    hours, minutes, tail = value.replace(",", ".").split(":")
    if int(minutes) >= 60 or float(tail) >= 60:
        raise ValueError(f"Invalid subtitle timestamp: {value}")
    return int(hours) * 3600 + int(minutes) * 60 + float(tail)


def status(checks):
    states = {check["status"] for check in checks}
    return "FAIL" if "FAIL" in states else "UNKNOWN" if "UNKNOWN" in states else "PASS"


def check(checks, name, passed, detail, unknown=False):
    checks.append({"check": name, "status": "UNKNOWN" if unknown else "PASS" if passed else "FAIL", "detail": detail})


def local_file(base, value):
    if not isinstance(value, str) or not value.strip() or "://" in value:
        raise ValueError("Media/subtitle paths must name local files")
    path = Path(value)
    return (path if path.is_absolute() else base / path).resolve()


def command(args, folder, name, timeout):
    """Keep raw stdout/stderr; use argument arrays and never load credentials."""
    record = {"args": args}
    try:
        process = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
        record.update(returnCode=process.returncode, status="PASS" if process.returncode == 0 else "FAIL")
        (folder / f"{name}.stdout.txt").write_text(process.stdout)
        (folder / f"{name}.stderr.txt").write_text(process.stderr)
        record.update(stdout=process.stdout, stderr=process.stderr)
    except (subprocess.TimeoutExpired, OSError) as error:
        record.update(status="UNKNOWN", error=str(error), stdout="", stderr="")
    return record


def public_command(record):
    return {key: value for key, value in record.items() if key not in ("stdout", "stderr")}


def media(path, expected_hash, folder, timeout):
    result = {"file": str(path), "checks": []}
    checks = result["checks"]
    if not path.is_file():
        check(checks, "file-exists", False, "File does not exist")
        result["technicalStatus"] = status(checks)
        return result
    result.update(bytes=path.stat().st_size, sha256=digest(path))
    if expected_hash is not None:
        check(checks, "sha256", result["sha256"] == expected_hash, {"expected": expected_hash, "actual": result["sha256"]})
    probe = command(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)], folder, "ffprobe", timeout)
    result["ffprobeCommand"] = public_command(probe)
    if probe["status"] != "PASS":
        check(checks, "ffprobe", False, probe.get("error", "ffprobe rejected media; see stderr"), probe["status"] == "UNKNOWN")
        result["technicalStatus"] = status(checks)
        return result
    try:
        metadata = json.loads(probe["stdout"])
    except json.JSONDecodeError:
        check(checks, "ffprobe-json", False, "ffprobe did not return JSON", True)
        result["technicalStatus"] = status(checks)
        return result
    result["probe"] = metadata
    videos = [stream for stream in metadata.get("streams", []) if stream.get("codec_type") == "video"]
    audios = [stream for stream in metadata.get("streams", []) if stream.get("codec_type") == "audio"]
    check(checks, "video-stream", bool(videos), f"video streams: {len(videos)}")
    result["hasAudio"] = bool(audios)
    # 音视频分别测时长；不能只拿容器总长掩盖音轨提前结束。
    for name, streams in (("video", videos), ("audio", audios)):
        if streams:
            raw = streams[0].get("duration")
            try:
                duration = number(raw, f"{name} duration")
                result[f"{name}DurationSeconds"] = duration
                check(checks, f"{name}-duration", duration > 0, duration)
                try:
                    start = number(streams[0].get("start_time"), f"{name} start")
                    result[f"{name}StartSeconds"] = start
                    result[f"{name}EndSeconds"] = start + duration
                except (ValueError, TypeError):
                    check(checks, f"{name}-start", False, "Stream start unavailable", True)
            except (ValueError, TypeError):
                check(checks, f"{name}-duration", False, "Stream duration unavailable; container duration is not substituted", True)
    decoded = command(["ffmpeg", "-v", "error", "-xerror", "-i", str(path), "-map", "0:v", "-map", "0:a?", "-f", "null", "-"], folder, "full-decode", timeout)
    result["decodeCommand"] = public_command(decoded)
    check(checks, "full-decode", decoded["status"] == "PASS", decoded.get("error", "See full-decode stderr"), decoded["status"] == "UNKNOWN")
    result["technicalStatus"] = status(checks)
    return result


def subtitle_cues(path):
    text = path.read_text(encoding="utf-8-sig")
    cues, errors = [], []
    if path.suffix.lower() == ".srt":
        for block_index, block in enumerate(re.split(r"\n\s*\n", text.strip()), 1):
            if not block.strip():
                continue
            match = re.search(rf"(?P<start>{TIME})\s*-->\s*(?P<end>{TIME})[^\n]*\n(?P<text>[\s\S]+)", block)
            if not match:
                errors.append(f"SRT block {block_index}: invalid cue")
                continue
            cues.append({"id": block_index, "start": seconds(match["start"]), "end": seconds(match["end"]), "text": match["text"]})
    elif path.suffix.lower() == ".ass":
        in_events = False
        fields = []
        for line_number, line in enumerate(text.splitlines(), 1):
            if line.startswith("["):
                in_events = line.strip().lower() == "[events]"
            if not in_events:
                continue
            if line.lower().startswith("format:"):
                fields = [item.strip().lower() for item in line.split(":", 1)[1].split(",")]
            elif line.lower().startswith("dialogue:"):
                if not fields or not all(key in fields for key in ("start", "end", "text")) or fields[-1] != "text":
                    errors.append(f"ASS line {line_number}: unsupported Events Format")
                    continue
                parts = line.split(":", 1)[1].lstrip().split(",", len(fields) - 1)
                if len(parts) != len(fields):
                    errors.append(f"ASS line {line_number}: invalid dialogue")
                    continue
                cue = dict(zip(fields, parts))
                cues.append({"id": line_number, "start": seconds(cue["start"]), "end": seconds(cue["end"]), "text": cue["text"], "style": cue.get("style"), "layer": cue.get("layer")})
    else:
        raise ValueError("Subtitles must be SRT or ASS")
    return cues, errors


def audit_subtitles(path, duration, tolerance, overlay=False):
    checks = []
    result = {"file": str(path), "checks": checks, "overlay": overlay, "geometryChecked": False, "burnedPixelsChecked": False, "speechAlignmentChecked": False}
    try:
        result["sha256"] = digest(path)
        cues, errors = subtitle_cues(path)
        result["cues"] = cues
        check(checks, "subtitle-parse", not errors, errors)
        check(checks, "subtitle-cues", bool(cues), f"cues: {len(cues)}")
        for cue in cues:
            check(checks, f"cue-{cue['id']}-bounds", 0 <= cue["start"] < cue["end"] <= duration + tolerance, {"start": cue["start"], "end": cue["end"], "videoEnd": duration})
        if path.suffix.lower() == ".srt" and not overlay:
            ordered = all(cues[index]["start"] >= cues[index - 1]["end"] - tolerance for index in range(1, len(cues)))
            check(checks, "dialogue-srt-order-no-overlap", ordered, "ASS overlays may overlap; dialogue SRT must be ordered")
    except (OSError, ValueError) as error:
        check(checks, "subtitle-read", False, str(error))
    result["technicalStatus"] = status(checks)
    return result


def audio(path, folder, timeout):
    result = {}
    for label, filter_text in (("loudness", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json"), ("silence", "silencedetect=noise=-45dB:d=0.15"), ("volume", "volumedetect")):
        record = command(["ffmpeg", "-v", "info", "-i", str(path), "-map", "0:a:0", "-vn", "-af", filter_text, "-f", "null", "-"], folder, label, timeout)
        result[label + "Command"] = public_command(record)
        if record["status"] != "PASS":
            continue
        if label == "loudness":
            match = re.search(r'\{\s*"input_i"[\s\S]*?\}', record["stderr"])
            if match:
                result["loudnorm"] = json.loads(match[0])
        elif label == "silence":
            result["silenceLog"] = [line for line in record["stderr"].splitlines() if "silence_start:" in line or "silence_end:" in line]
        else:
            result["volumeLog"] = re.findall(r"(?:mean_volume|max_volume):[^\n]+", record["stderr"])
    return result


def verify(manifest_path, output, timeout):
    raw_manifest = manifest_path.read_bytes()
    manifest = json.loads(raw_manifest)
    if not isinstance(manifest, dict) or manifest.get("version") != 1:
        raise ValueError("Manifest version must be 1")
    sources = manifest.get("sources")
    if not isinstance(sources, list) or not sources or len(sources) > 100:
        raise ValueError("Manifest sources must contain 1–100 selected clips")
    if not isinstance(manifest.get("final"), dict):
        raise ValueError("Manifest final object is required")
    if set(manifest.get("limits", {})) - set(DEFAULT_LIMITS):
        raise ValueError("Unknown limits key; use the names in manifest.example.json")
    limits = {**DEFAULT_LIMITS, **manifest.get("limits", {})}
    limits = {key: number(value, key) for key, value in limits.items()}
    if limits["durationMinSeconds"] > limits["durationMaxSeconds"] or limits["minimumWidth"] <= 0 or limits["minimumHeight"] <= 0:
        raise ValueError("Invalid duration range or minimum dimensions")
    base = manifest_path.parent
    report = {"createdAt": datetime.now(timezone.utc).isoformat(), "manifest": str(manifest_path), "manifestSHA256": hashlib.sha256(raw_manifest).hexdigest(), "scriptSHA256": digest(Path(__file__)), "limits": limits, "sources": [], "checks": [], "deliveryStatus": "NOT_EVALUATED", "reviewBoundaries": {"humanListening": "UNKNOWN", "continuousMotion": "UNKNOWN", "lipSync": "UNKNOWN", "subtitleGeometryAndBurnedPixels": "UNKNOWN", "cover": "UNKNOWN", "audienceEffect": "UNKNOWN"}}
    checks, ids, assembled = report["checks"], set(), 0.0
    for index, source in enumerate(sources, 1):
        if not isinstance(source, dict) or not isinstance(source.get("id"), str) or source["id"] in ids:
            raise ValueError("Every selected source needs a unique string id")
        ids.add(source["id"])
        label = f"source-{index:02d}-" + re.sub(r"[^a-zA-Z0-9_-]", "_", source["id"])
        folder = output / label
        folder.mkdir()
        path = local_file(base, source.get("file"))
        item = media(path, source.get("sha256"), folder, timeout)
        item["id"] = source["id"]
        if not source.get("sha256"):
            check(item["checks"], "selected-source-hash-binding", False, "Selected source expected SHA-256 is required", True)
        if source.get("expectedAudio", True):
            check(item["checks"], "source-audio-required", item.get("hasAudio", False), "Audio track presence does not prove audible dialogue")
        duration = item.get("videoDurationSeconds")
        if duration is not None:
            start = number(source.get("trimStartSeconds", 0), "trimStartSeconds")
            end = number(source.get("trimEndSeconds", duration), "trimEndSeconds")
            speed = number(source.get("speed", 1), "speed")
            valid = 0 <= start < end <= duration + limits["audioVideoToleranceSeconds"] and 0.25 <= speed <= 4
            check(item["checks"], "selected-trim-range", valid, {"start": start, "end": end, "sourceDuration": duration, "speed": speed})
            if valid:
                assembled += (end - start) / speed
                item["selectedDurationSeconds"] = (end - start) / speed
        if path.is_file():
            check(item["checks"], "source-unchanged-during-audit", item["sha256"] == digest(path), "SHA-256 before/after decode")
        item["technicalStatus"] = status(item["checks"])
        report["sources"].append(item)
        check(checks, f"selected-source-{source['id']}", item["technicalStatus"] == "PASS", item["technicalStatus"], item["technicalStatus"] == "UNKNOWN")
    final_spec = manifest["final"]
    path = local_file(base, final_spec.get("file"))
    folder = output / "final"
    folder.mkdir()
    final = media(path, final_spec.get("sha256"), folder, timeout)
    final["nominalExpectedDurationSeconds"] = final_spec.get("expectedDurationSeconds", manifest.get("targetDurationSeconds"))
    report["final"] = final
    final_checks = final["checks"]
    duration = final.get("videoDurationSeconds")
    if duration is not None:
        check(final_checks, "final-duration-range", limits["durationMinSeconds"] <= duration <= limits["durationMaxSeconds"], {"actual": duration, "min": limits["durationMinSeconds"], "max": limits["durationMaxSeconds"]})
        transition_overlap = number(manifest.get("transitionOverlapSeconds", 0), "transitionOverlapSeconds")
        check(final_checks, "declared-transition-overlap", 0 <= transition_overlap < assembled, transition_overlap)
        check(final_checks, "selected-clips-duration-accounted", abs(duration - (assembled - transition_overlap)) <= limits["assemblyToleranceSeconds"], {"actual": duration, "selectedTotal": assembled, "declaredTransitionOverlap": transition_overlap})
        video = next((s for s in final.get("probe", {}).get("streams", []) if s.get("codec_type") == "video"), {})
        width, height = video.get("width", 0), video.get("height", 0)
        check(final_checks, "portrait-dimensions", width >= limits["minimumWidth"] and height >= limits["minimumHeight"] and abs(width / height - 9 / 16) < 0.002, {"width": width, "height": height})
        check(final_checks, "video-codec-h264", video.get("codec_name") == "h264", video.get("codec_name"))
        report["subtitles"] = []
        for key, overlay in (("subtitlesFile", False), ("overlaySubtitlesFile", True)):
            if final_spec.get(key):
                subtitle = audit_subtitles(local_file(base, final_spec[key]), duration, limits["subtitleToleranceSeconds"], overlay)
                report["subtitles"].append(subtitle)
                check(final_checks, key + "-timing", subtitle["technicalStatus"] == "PASS", subtitle["technicalStatus"], subtitle["technicalStatus"] == "UNKNOWN")
            elif not overlay:
                check(final_checks, "dialogue-subtitles-available", False, "No dialogue SRT/ASS supplied", True)
    check(final_checks, "final-audio-required", final.get("hasAudio", False), "Native dialogue is required for this film")
    if final.get("hasAudio"):
        audio_stream = next(s for s in final["probe"]["streams"] if s.get("codec_type") == "audio")
        check(final_checks, "audio-codec-aac", audio_stream.get("codec_name") == "aac", audio_stream.get("codec_name"))
        for edge in ("Start", "End"):
            video_edge, audio_edge = final.get(f"video{edge}Seconds"), final.get(f"audio{edge}Seconds")
            if video_edge is None or audio_edge is None:
                check(final_checks, f"final-audio-video-{edge.lower()}", False, "Stream timestamp unavailable", True)
            else:
                check(final_checks, f"final-audio-video-{edge.lower()}", abs(video_edge - audio_edge) <= limits["audioVideoToleranceSeconds"], {"video": video_edge, "audio": audio_edge})
        if final.get("videoStartSeconds") is not None:
            check(final_checks, "final-video-start-near-zero", abs(final["videoStartSeconds"]) <= limits["audioVideoToleranceSeconds"], final["videoStartSeconds"])
        measurements = audio(path, folder, timeout)
        final["audioMeasurements"] = measurements
        try:
            loudness = number(measurements["loudnorm"]["input_i"], "input LUFS")
            peak = number(measurements["loudnorm"]["input_tp"], "input true peak")
            check(final_checks, "integrated-loudness-range", limits["integratedLufsMin"] <= loudness <= limits["integratedLufsMax"], {"inputLufs": loudness, "min": limits["integratedLufsMin"], "max": limits["integratedLufsMax"]})
            check(final_checks, "true-peak-limit", peak <= limits["truePeakMaxDbtp"], {"inputDbtp": peak, "max": limits["truePeakMaxDbtp"]})
        except (KeyError, TypeError, ValueError) as error:
            check(final_checks, "audio-loudness-measured", False, f"No finite loudness/peak measurement: {error}", True)
        for label in ("loudness", "silence", "volume"):
            state = measurements[label + "Command"]["status"]
            check(final_checks, label + "-measurement-command", state == "PASS", state, state == "UNKNOWN")
    if path.is_file():
        check(final_checks, "final-unchanged-during-audit", final["sha256"] == digest(path), "SHA-256 before/after full audit")
    check(checks, "manifest-unchanged-during-audit", report["manifestSHA256"] == digest(manifest_path), "Selection manifest before/after audit")
    final["technicalStatus"] = status(final_checks)
    check(checks, "final-technical-checks", final["technicalStatus"] == "PASS", final["technicalStatus"], final["technicalStatus"] == "UNKNOWN")
    report["selectedDurationSeconds"] = assembled
    report["technicalStatus"] = status(checks)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="New evidence directory; existing directories are refused")
    parser.add_argument("--timeout-seconds", type=float, default=180)
    args = parser.parse_args()
    created_output = False
    try:
        timeout = number(args.timeout_seconds, "timeout-seconds")
        if timeout <= 0:
            raise ValueError("timeout-seconds must be positive")
        args.out.mkdir(parents=True, exist_ok=False)
        created_output = True
        report = verify(args.manifest.resolve(), args.out.resolve(), timeout)
    except (OSError, ValueError, TypeError, KeyError) as error:
        report = {"technicalStatus": "UNKNOWN", "deliveryStatus": "NOT_EVALUATED", "error": str(error), "humanListening": "UNKNOWN"}
        print(json.dumps(report, ensure_ascii=False))
        if created_output:
            (args.out / "invalid-manifest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
        return 2
    (args.out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    summary = f"Technical status: {report['technicalStatus']}\nDelivery: NOT_EVALUATED\nComplete subjective listening: UNKNOWN\nContinuous motion/lip sync/subtitle geometry/cover/audience effect: UNKNOWN\nFinal SHA-256: {report['final'].get('sha256', 'unavailable')}\n"
    (args.out / "summary.txt").write_text(summary)
    print(summary)
    return 0 if report["technicalStatus"] == "PASS" else 1 if report["technicalStatus"] == "FAIL" else 2


if __name__ == "__main__":
    raise SystemExit(main())
