import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("verify_final.py")


class ActualMediaChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workspace = tempfile.TemporaryDirectory(prefix="family-final-audit-test-")
        cls.root = Path(cls.workspace.name)
        cls.video = cls.root / "tone.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=navy:s=90x160:r=25:d=1.2",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=1.2", "-c:v", "libx264",
            "-threads", "1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-y", str(cls.video),
        ], capture_output=True, check=True)
        cls.sha = hashlib.sha256(cls.video.read_bytes()).hexdigest()

    @classmethod
    def tearDownClass(cls):
        cls.workspace.cleanup()

    def setUp(self):
        self.case = Path(tempfile.mkdtemp(prefix="case-", dir=self.root))
        self.srt = self.case / "dialogue.srt"
        self.srt.write_text("1\n00:00:00,100 --> 00:00:01,000\n测试台词\n")
        self.ass = self.case / "overlay.ass"
        self.ass.write_text("[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 1,0:00:00.00,0:00:01.20,Default,,0,0,0,,AI生成\nDialogue: 2,0:00:00.00,0:00:01.20,Default,,0,0,0,,时间条\n")
        self.manifest = {
            "version": 1,
            "sources": [{"id": "C01", "file": str(self.video), "sha256": self.sha}],
            "final": {"file": str(self.video), "subtitlesFile": "dialogue.srt", "overlaySubtitlesFile": "overlay.ass"},
            "limits": {"durationMinSeconds": 1.1, "durationMaxSeconds": 1.3, "minimumWidth": 90, "minimumHeight": 160, "integratedLufsMin": -40, "integratedLufsMax": 0, "truePeakMaxDbtp": 0},
        }

    def execute(self):
        manifest = self.case / "selected.json"
        manifest.write_text(json.dumps(self.manifest, ensure_ascii=False))
        result = subprocess.run([sys.executable, str(SCRIPT), str(manifest), "--out", str(self.case / "evidence")], capture_output=True, text=True, timeout=60)
        report = json.loads((self.case / "evidence/report.json").read_text())
        return result, report

    def test_real_decode_audio_srt_ass_and_boundaries_pass_without_claiming_listening(self):
        result, report = self.execute()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(report["technicalStatus"], "PASS")
        self.assertEqual(report["deliveryStatus"], "NOT_EVALUATED")
        self.assertEqual(report["reviewBoundaries"]["humanListening"], "UNKNOWN")
        self.assertEqual(report["final"]["sha256"], self.sha)
        self.assertEqual(len(report["subtitles"]), 2)
        self.assertIn("input_i", report["final"]["audioMeasurements"]["loudnorm"])

    def test_source_hash_mismatch_fails(self):
        self.manifest["sources"][0]["sha256"] = "0" * 64
        result, report = self.execute()
        self.assertEqual(result.returncode, 1)
        self.assertEqual(report["technicalStatus"], "FAIL")

    def test_source_without_expected_hash_stays_unknown(self):
        del self.manifest["sources"][0]["sha256"]
        result, report = self.execute()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(report["technicalStatus"], "UNKNOWN")

    def test_srt_past_video_end_fails(self):
        self.srt.write_text("1\n00:00:00,100 --> 00:00:03,000\n越界\n")
        result, report = self.execute()
        self.assertEqual(result.returncode, 1)
        self.assertEqual(report["subtitles"][0]["technicalStatus"], "FAIL")

    def test_ass_overlay_past_video_end_fails(self):
        self.ass.write_text(self.ass.read_text().replace("0:00:01.20", "0:00:03.20"))
        result, report = self.execute()
        self.assertEqual(result.returncode, 1)
        self.assertEqual(report["subtitles"][1]["technicalStatus"], "FAIL")

    def test_actual_loudness_outside_chosen_limits_fails(self):
        self.manifest["limits"].update(integratedLufsMin=-60, integratedLufsMax=-50)
        result, report = self.execute()
        self.assertEqual(result.returncode, 1)
        self.assertIn("integrated-loudness-range", [item["check"] for item in report["final"]["checks"] if item["status"] == "FAIL"])

    def test_missing_media_fails_without_generating_anything(self):
        self.manifest["sources"][0]["file"] = "missing.mp4"
        result, report = self.execute()
        self.assertEqual(result.returncode, 1)
        self.assertEqual(report["sources"][0]["technicalStatus"], "FAIL")

    def test_existing_output_directory_is_not_modified(self):
        manifest = self.case / "selected.json"
        manifest.write_text(json.dumps(self.manifest))
        output = self.case / "existing"
        output.mkdir()
        sentinel = output / "keep.txt"
        sentinel.write_text("keep")
        result = subprocess.run([sys.executable, str(SCRIPT), str(manifest), "--out", str(output)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(list(output.iterdir()), [sentinel])
        self.assertEqual(sentinel.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
