"""The console script dummytool (dummytool.exe on Windows), as a person runs it at the bench."""

from __future__ import annotations

import shutil
import subprocess
import sysconfig

from conftest import FAST, TIMEOUT_S, csv_steps, example_text


def dummytool() -> str:
    """The path of the console script: in the scripts folder of this Python (a venv, or the Python of CI), else on
    PATH."""
    found = shutil.which("dummytool", path=sysconfig.get_path("scripts")) or shutil.which("dummytool")
    assert found, "the console script dummytool is not installed: python -m pip install -r requirements.txt"
    return found


def test_run_the_example_in_a_working_directory_of_its_own(tmp_path):
    # The example file with a short wait, at the same relative path as in TestTools/Dummy.
    (tmp_path / "examples").mkdir()
    text = example_text("run-voltage-sweep.yaml").replace("settleSeconds: 0.2", f"settleSeconds: {FAST}")
    (tmp_path / "examples" / "run-voltage-sweep.yaml").write_text(text, encoding="utf-8")
    result = subprocess.run([dummytool(), "run", "examples/run-voltage-sweep.yaml"], cwd=tmp_path, capture_output=True,
                            text=True, encoding="utf-8", timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    assert "OK VoltageSweep SUCCESS: 19 of 19 points" in result.stdout.splitlines()
    # outputDir is relative to the working directory.
    assert len(csv_steps(tmp_path / "out" / "voltage-sweep")) == 19
    # Without --no-log-file the log is also written to dummytool.log in the working directory.
    assert (tmp_path / "dummytool.log").is_file()
