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
SCRIPTS = SKILL_ROOT / "scripts"
for p in (str(SKILL_ROOT), str(SCRIPTS)):
    if p not in sys.path:
        sys.path.insert(0, p)

from runtime import preflight
from runtime.upstreams import resolve_dependency, verify_skill
from verify_scene_craft import audit_cards

TEST_TMP = SKILL_ROOT / ".test-tmp"
TEST_TMP.mkdir(exist_ok=True)


def make_temp_dir(prefix: str) -> Path:
    path = TEST_TMP / f"{prefix}{uuid.uuid4().hex[:10]}"
    path.mkdir(parents=True, exist_ok=True)
    return path


class PreflightAndGateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = make_temp_dir("video-bot-gate-")
        self.addCleanup(shutil.rmtree, self.root, True)

    def test_parse_for_spec(self) -> None:
        self.assertEqual(preflight.parse_for_spec(None), (["weekly"], []))
        self.assertEqual(
            preflight.parse_for_spec("mode=weekly,publish=douyin,youtube,xiaohongshu"),
            (["publish", "weekly"], ["douyin", "youtube", "xiaohongshu"]),
        )
        self.assertEqual(preflight.parse_for_spec("weekly,publish"), (["weekly", "publish"], []))
        self.assertEqual(preflight.parse_for_spec("github"), (["github"], []))

    def test_upstream_verify_detects_drift_and_alias_resolution(self) -> None:
        skill_dir = self.root / "fake-skill"
        skill_dir.mkdir()
        (skill_dir / "SKILL.md").write_text("name: fake\n", encoding="utf-8")
        (skill_dir / "critical.txt").write_text("v1\n", encoding="utf-8")
        lock = {
            "skills": {
                "fake": {
                    "revision": "rev1",
                    "critical_files": {"SKILL.md": None, "critical.txt": "will-be-ignored"},
                }
            }
        }
        # Build a genuine lock from current hashes.
        from runtime.paths import sha256_file
        lock["skills"]["fake"]["critical_files"] = {
            "SKILL.md": sha256_file(skill_dir / "SKILL.md"),
            "critical.txt": sha256_file(skill_dir / "critical.txt"),
        }
        status = verify_skill("fake", lock, resolved_dir=skill_dir)
        self.assertEqual(status["status"], "verified")
        (skill_dir / "critical.txt").write_text("v2\n", encoding="utf-8")
        status = verify_skill("fake", lock, resolved_dir=skill_dir)
        self.assertEqual(status["status"], "drift")
        self.assertIn("critical.txt", status["mismatches"])

        alias_dir = self.root / "humanizer-alias"
        alias_dir.mkdir()
        (alias_dir / "SKILL.md").write_text("name: humanizer-zh-2\n", encoding="utf-8")
        with mock.patch.dict(os.environ, {"VIDEO_BOT_SKILL_HUMANIZER_ZH": str(alias_dir)}):
            resolved = resolve_dependency("humanizer-zh", {"humanizer-zh": ["humanizer-zh-2"]})
        self.assertEqual(resolved["resolved_name"], "humanizer-zh")
        self.assertEqual(Path(resolved["path"]), alias_dir)

    def test_preflight_is_metadata_only_and_reports_verified_upstreams(self) -> None:
        real_run = subprocess.run
        calls: list[list[str]] = []

        def spy(argv, *args, **kwargs):
            calls.append([str(x) for x in argv] if isinstance(argv, (list, tuple)) else [str(argv)])
            return real_run(argv, *args, **kwargs)

        with mock.patch("runtime.preflight.subprocess.run", side_effect=spy):
            report = preflight.build_report("weekly")
        flattened = " ".join(" ".join(c) for c in calls).lower()
        self.assertNotIn("playwright", flattened)
        self.assertNotIn("chromium", flattened)
        self.assertEqual(report["upstream_status"]["video-talkcraft"]["status"], "verified")
        self.assertEqual(report["upstream_status"]["video-shotcraft"]["status"], "verified")
        self.assertEqual(report["upstream_status"]["anything2explainer"]["status"], "verified")
        self.assertEqual(report["resolved_skills"]["humanizer-zh"]["resolved_name"], "humanizer-zh-2")
        self.assertEqual(report["status"], "ready", report["blocking_errors"])
        self.assertIn("playwright_probe", report["runtimes"])

    def test_card_gate_fidelity_and_usage(self) -> None:
        tc_root = self.root / "talkcraft"
        templates = tc_root / "template" / "cards"
        templates.mkdir(parents=True)
        template_text = "export default function DemoCard() { return <div className=\"demo-card\">hello fidelity</div>; }\n"
        (templates / "demo-card.tsx").write_text(template_text, encoding="utf-8")
        src = self.root / "project" / "src"
        (src / "cards").mkdir(parents=True)
        (src / "scenes").mkdir(parents=True)
        (src / "cards" / "demo-card.tsx").write_text(template_text, encoding="utf-8")
        scene = src / "scenes" / "S01.tsx"
        scene.write_text(
            "import React from 'react';\n"
            "import {PageCam} from '../shotcraft';\n"
            "import DemoCard from '../cards/demo-card';\n"
            "export const S01 = () => <div><PageCam src=\"x\" /><DemoCard /></div>;\n",
            encoding="utf-8",
        )
        result = audit_cards(src, tc_root)
        self.assertEqual(result["fails"], [])
        self.assertEqual(result["checked"][0]["usages"], ["S01.tsx"])
        self.assertAlmostEqual(result["checked"][0]["similarity"], 1.0, places=3)

        # Copied card that is imported but never rendered -> UNUSED_CARD.
        scene.write_text(
            "import React from 'react';\n"
            "import {PageCam} from '../shotcraft';\n"
            "import DemoCard from '../cards/demo-card';\n"
            "export const S01 = () => <div><PageCam src=\"x\" /></div>;\n",
            encoding="utf-8",
        )
        result = audit_cards(src, tc_root)
        self.assertTrue(any(str(f).startswith("UNUSED_CARD") for f in result["fails"]), result)

        # Rewriting the card instead of copying -> fidelity failure (and still unused).
        scene.write_text(
            "import React from 'react';\n"
            "import {PageCam} from '../shotcraft';\n"
            "import DemoCard from '../cards/demo-card';\n"
            "export const S01 = () => <div><PageCam src=\"x\" /><DemoCard /></div>;\n",
            encoding="utf-8",
        )
        (src / "cards" / "demo-card.tsx").write_text(
            "const CompletelyDifferent = () => null;\nexport default CompletelyDifferent;\n", encoding="utf-8"
        )
        result = audit_cards(src, tc_root)
        self.assertTrue(any(str(f).startswith("CARD_FIDELITY_FAIL") for f in result["fails"]), result)

        # Missing template is a hard failure, not a silent skip.
        (src / "cards" / "other.tsx").write_text("export default function Other(){ return null; }\n", encoding="utf-8")
        result = audit_cards(src, tc_root)
        self.assertTrue(any(str(f).startswith("CARD_TEMPLATE_MISSING") for f in result["fails"]), result)

    def test_scene_craft_cli_enforces_project_owned_gate_and_writes_report(self) -> None:
        tc_root = self.root / "talkcraft-e2e"
        templates = tc_root / "template" / "cards"
        templates.mkdir(parents=True)
        template_text = "export default function DemoCard() { return <div>hello fidelity e2e</div>; }\n"
        (templates / "demo-card.tsx").write_text(template_text, encoding="utf-8")
        project = self.root / "project-e2e"
        (project / "src" / "cards").mkdir(parents=True)
        (project / "src" / "scenes").mkdir(parents=True)
        (project / "public").mkdir()
        (project / "src" / "cards" / "demo-card.tsx").write_text(template_text, encoding="utf-8")
        scene = project / "src" / "scenes" / "S01.tsx"
        scene.write_text(
            "import React from 'react';\n"
            "import {PageCam} from '../shotcraft';\n"
            "import DemoCard from '../cards/demo-card';\n"
            "export const S01 = () => <div><PageCam src=\"x\" /><DemoCard /></div>;\n",
            encoding="utf-8",
        )
        (project / "remotion.config.ts").write_text("Config.setChromiumOpenGlRenderer('angle');\n", encoding="utf-8")
        report_path = self.root / "qa" / "gates.json"
        argv = [
            sys.executable, str(SCRIPTS / "verify_scene_craft.py"),
            "--remotion-dir", str(project), "--mode", "weekly",
            "--talkcraft-root", str(tc_root), "--report", str(report_path),
        ]
        proc = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["status"], "pass")
        self.assertEqual(len(report["cards"]["checked"]), 1)

        # Remove the rendered card; project gate must fail even though upstream card_lint is not involved.
        scene.write_text(
            "import React from 'react';\n"
            "import {PageCam} from '../shotcraft';\n"
            "import DemoCard from '../cards/demo-card';\n"
            "export const S01 = () => <div><PageCam src=\"x\" /></div>;\n",
            encoding="utf-8",
        )
        proc = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
        self.assertEqual(proc.returncode, 1)
        self.assertIn("UNUSED_CARD", proc.stdout)
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["status"], "fail")
        self.assertTrue(any("UNUSED_CARD" in f for f in report["fails"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
