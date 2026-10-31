"""Runs the JavaScript unit tests with Node's built-in runner, if Node is installed."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is not installed")
def test_review_core_js():
    result = subprocess.run(["node", "--test", "tests/js/review-core.test.mjs"], cwd=ROOT, capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "fail 0" in result.stdout
