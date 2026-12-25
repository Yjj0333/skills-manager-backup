#!/usr/bin/env python3
"""Entry point for the ai-weekly-video-bot orchestrator."""
from __future__ import annotations

import sys
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parent.parent
if str(SKILL_ROOT) not in sys.path:
    sys.path.insert(0, str(SKILL_ROOT))

from runtime.cli import main  # noqa: E402


if __name__ == "__main__":
    raise SystemExit(main())
