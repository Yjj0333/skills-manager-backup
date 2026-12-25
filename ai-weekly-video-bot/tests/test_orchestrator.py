from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import unittest
import uuid
from pathlib import Path
from unittest import mock


SKILL_ROOT = Path(__file__).resolve().parent.parent
if str(SKILL_ROOT) not in sys.path:
    sys.path.insert(0, str(SKILL_ROOT))

from runtime.cli import main
from runtime.manifest import (
    adopt_run,
    collect_artifacts,
    create_run,
    load_run,
    mark_stage_succeeded,
    next_stage,
    refresh_run,
    run_lock,
    save_run,
)

TEST_TMP = SKILL_ROOT / ".test-tmp"
TEST_TMP.mkdir(exist_ok=True)


def make_temp_dir(prefix: str) -> Path:
    path = TEST_TMP / f"{prefix}{uuid.uuid4().hex[:10]}"
    path.mkdir(parents=True, exist_ok=True)
    return path


def run_cli(argv: list[str]) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = main(argv)
    return code, out.getvalue(), err.getvalue()


def write_text(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def write_bytes(path: Path, data: bytes = b"fixture") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def stage(run: dict, stage_id: str) -> dict:
    return next(s for s in run["stages"] if s["id"] == stage_id)


class OrchestratorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = make_temp_dir("video-bot-test-")
        self.addCleanup(shutil.rmtree, self.root, True)
        self.out = self.root / "output"
        self.out.mkdir()
        self.home = self.root / "home"
        patcher = mock.patch.dict(os.environ, {"VIDEO_BOT_HOME": str(self.home)}, clear=False)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_init_complete_auto_checkpoints_and_next(self) -> None:
        run_dir, run = create_run("weekly", output_root=self.out)
        self.assertTrue((run_dir / "run.json").is_file())
        self.assertEqual(run["mode"], "weekly")
        self.assertEqual(next_stage(run)["id"], "intake")

        raw = write_text(run_dir / "raw_pulse.json", '{"items": []}')
        mark_stage_succeeded(run, "intake", artifacts=collect_artifacts(run_dir, [raw]), note="fixture")
        save_run(run_dir, run)

        write_text(run_dir / "sources.md", "# Sources\nhttps://example.com/a\n")
        code, out, err = run_cli(["complete", "--run", str(run_dir), "--stage", "story"])
        self.assertEqual(code, 0, out + err)
        # Missing script artifact must be rejected.
        write_text(run_dir / "script_plain.txt", "")
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "script"])
        self.assertEqual(code, 1)
        self.assertIn("script.md", err)
        write_text(run_dir / "script.md", "# 测试口播\n正文")
        write_text(run_dir / "script_plain.txt", "正文\n")
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "script"])
        self.assertEqual(code, 0, err)

        # Default manual run stops at script_review; voice must not have run.
        code, out, _ = run_cli(["run", "--run", str(run_dir)])
        self.assertEqual(code, 0)
        self.assertIn("script_review", out)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "script_review")["status"], "waiting_human")
        self.assertEqual(stage(data, "voice")["status"], "pending")

        code, out, err = run_cli(["run", "--run", str(run_dir), "--auto", "--until", "script_review"])
        self.assertEqual(code, 0, out + err)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "script_review")["status"], "succeeded")
        self.assertEqual(stage(data, "voice")["status"], "pending")
        self.assertEqual(next_stage(data)["id"], "voice")

        code, out, _ = run_cli(["next", "--run", str(run_dir)])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertEqual(payload["next"]["stage_id"], "voice")
        self.assertEqual(payload["next"]["kind"], "command")
        self.assertIsNone(payload["next"]["instructions_path"])

    def test_rerun_invalidates_downstream_and_inputs_invalidate(self) -> None:
        run_dir, run = create_run("weekly", output_root=self.out)
        raw = write_text(run_dir / "raw_pulse.json", '{"items": []}')
        mark_stage_succeeded(run, "intake", artifacts=collect_artifacts(run_dir, [raw]))
        save_run(run_dir, run)
        write_text(run_dir / "sources.md", "https://example.com/one\n")
        run_cli(["complete", "--run", str(run_dir), "--stage", "story"])
        write_text(run_dir / "script.md", "# title\nold")
        write_text(run_dir / "script_plain.txt", "old")
        run_cli(["complete", "--run", str(run_dir), "--stage", "script"])
        data = load_run(run_dir)
        self.assertEqual(stage(data, "script")["status"], "succeeded")

        code, _, err = run_cli(["rerun", "--run", str(run_dir), "--stage", "story", "--force"])
        self.assertEqual(code, 0, err)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "story")["status"], "pending")
        self.assertEqual(stage(data, "script")["status"], "stale")

        write_text(run_dir / "sources.md", "https://example.com/two\n")
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "story"])
        self.assertEqual(code, 0, err)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "story")["status"], "succeeded")
        self.assertEqual(stage(data, "script")["status"], "stale")

        # Changing core inputs invalidates even a completed command stage.
        data["inputs"]["hours"] = 72
        save_run(run_dir, data)
        code, out, _ = run_cli(["status", "--run", str(run_dir), "--json"])
        data = json.loads(out)["run"]
        self.assertEqual(stage(data, "intake")["status"], "stale")
        self.assertEqual(stage(data, "story")["status"], "stale")

    def test_lock_contention_and_next_json(self) -> None:
        run_dir, _ = create_run("deep", output_root=self.out)
        with run_lock(run_dir):
            with self.assertRaises(RuntimeError):
                with run_lock(run_dir):
                    pass
        code, out, _ = run_cli(["next", "--run", str(run_dir)])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertEqual(payload["next"]["stage_id"], "intake")
        self.assertEqual(payload["run_id"], run_dir.name)

    def test_adopt_legacy_does_not_modify_artifacts(self) -> None:
        legacy = self.root / "legacy-run"
        legacy.mkdir()
        write_text(legacy / "raw_pulse.json", '{"items": []}')
        write_text(legacy / "sources.md", "https://example.com/x\n")
        write_text(legacy / "script.md", "# title\nbody")
        write_text(legacy / "script_plain.txt", "body")
        write_bytes(legacy / "voiceover.wav")
        write_text(legacy / "timestamps.json", "{}")
        write_text(legacy / "timing.json", "{}")
        write_text(legacy / "subtitles.srt", "1\n00:00:00,000 --> 00:00:01,000\nx\n")
        write_bytes(legacy / "pages" / "a.png")
        write_text(legacy / "talkcraft-proj" / "remotion" / "src" / "Main.tsx", "export const Main = null;")
        write_bytes(legacy / "talkcraft-proj" / "remotion" / "out" / "raw_render.mp4")
        write_bytes(legacy / "weekly_ai.mp4")
        write_bytes(legacy / "weekly_ai_nobgm.mp4")
        before = {
            str(p.relative_to(legacy)): p.read_bytes()
            for p in legacy.rglob("*") if p.is_file()
        }
        run_dir, data = adopt_run(legacy, "weekly")
        self.assertEqual(run_dir, legacy.resolve())
        self.assertEqual(stage(data, "gates")["status"], "pending")
        self.assertEqual(stage(data, "package")["status"], "pending")
        self.assertEqual(stage(data, "intake")["status"], "succeeded")
        self.assertEqual(stage(data, "mix")["status"], "succeeded")
        self.assertEqual(stage(data, "script_review")["status"], "succeeded")
        self.assertEqual(next_stage(data)["id"], "gates")
        for rel, content in before.items():
            self.assertEqual((legacy / rel).read_bytes(), content, rel)
        with self.assertRaises(FileExistsError):
            adopt_run(legacy, "weekly")

    def test_deep_package_stage_and_publish_review_never_auto(self) -> None:
        run_dir, run = create_run("deep", output_root=self.out, run_id="pkg-deep", targets=["douyin_main", "youtube_main"])
        master = run_dir / "deep_explainer.mp4"
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                "-t", "1.2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-shortest", str(master),
            ],
            check=True,
        )
        mark_stage_succeeded(run, "intake", artifacts=collect_artifacts(run_dir, [write_text(run_dir / "raw_pulse.json", "{}")]))
        save_run(run_dir, run)
        write_text(run_dir / "deep_topic.md", "# Topic\nhttps://example.com/primary\n")
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "topic"])
        self.assertEqual(code, 0, err)
        proj = run_dir / "explainer-demo"
        proj.mkdir()
        write_text(run_dir / "build_manifest.json", json.dumps({"project_dir": "explainer-demo"}))
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "build"])
        self.assertEqual(code, 0, err)
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "render"])
        self.assertEqual(code, 0, err)
        write_text(run_dir / "qa" / "deep_review.md", "PASS")
        code, _, err = run_cli(["complete", "--run", str(run_dir), "--stage", "qc"])
        self.assertEqual(code, 0, err)
        brief = {
            "title": "深度科普测试",
            "summary": "用于测试发布交接包的摘要。",
            "tags": ["AI", "科普"],
            "commercial_use": False,
            "sources": ["https://example.com/primary"],
        }
        write_text(run_dir / "brief.json", json.dumps(brief, ensure_ascii=False))
        code, out, err = run_cli(["run", "--run", str(run_dir), "--until", "package"])
        self.assertEqual(code, 0, out + err)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "package")["status"], "succeeded")
        self.assertTrue((run_dir / "publish_bundle" / "publish.json").is_file())
        self.assertTrue((run_dir / "publish_copy.template.json").is_file())
        self.assertEqual(stage(data, "publish_copy")["status"], "pending")
        template = json.loads((run_dir / "publish_copy.template.json").read_text(encoding="utf-8"))
        # Fill platform-specific copy.
        copy_payload = {
            "targets": {
                "douyin_main": {"title": "深度科普短视频", "desc": "抖音版简介", "tags": ["AI", "科普"]},
                "youtube_main": {
                    "title": "Deep explainer test",
                    "desc": "YouTube description\n\nSource: https://example.com/primary",
                    "tags": ["AI", "Explainer"],
                    "visibility": "unlisted",
                },
            }
        }
        self.assertEqual(set(template["targets"]), {"douyin_main", "youtube_main"})
        write_text(run_dir / "publish_copy.json", json.dumps(copy_payload, ensure_ascii=False))
        code, _, err = run_cli(["rerun", "--run", str(run_dir), "--stage", "package", "--force"])
        self.assertEqual(code, 0, err)
        code, out, err = run_cli(["run", "--run", str(run_dir), "--until", "package"])
        self.assertEqual(code, 0, out + err)
        code, out, err = run_cli(["complete", "--run", str(run_dir), "--stage", "publish_copy"])
        self.assertEqual(code, 0, out + err)
        data = load_run(run_dir)
        self.assertEqual(next_stage(data)["id"], "publish_review")
        code, out, err = run_cli(["run", "--run", str(run_dir), "--auto", "--until", "publish_review"])
        self.assertEqual(code, 0, out + err)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "publish_review")["status"], "waiting_human")

        # Publisher validation of the generated bundle must pass.
        pub_root = SKILL_ROOT.parent / "social-video-publisher"
        sys.path.insert(0, str(pub_root))
        from publisher.bundle import validate_bundle
        report = validate_bundle(run_dir / "publish_bundle")
        self.assertTrue(report["ok"], report)
        # Any later change invalidates the waiting review stage's upstream by staleness.
        copy_payload["targets"]["douyin_main"]["title"] = "深度科普更新版"
        write_text(run_dir / "publish_copy.json", json.dumps(copy_payload, ensure_ascii=False))
        code, _, _ = run_cli(["rerun", "--run", str(run_dir), "--stage", "publish_copy", "--force"])
        self.assertEqual(code, 0)
        data = load_run(run_dir)
        self.assertEqual(stage(data, "publish_review")["status"], "stale")


if __name__ == "__main__":
    unittest.main(verbosity=2)
