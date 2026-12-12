"""Fixtures and helpers of the tests of the Dummy tool. No network and no hardware: the tool is a simulation.

Most tests run one RunTest in this process, with `run_test` of the kit's harness. The tests of a child process (the
JSON lines of `serve`, the hang, the crash, the console script) start the tool as a host does:
`python -m dummytool serve --no-log-file`.

The example files keep `settleSeconds: 0.2`, for a person at the bench. A test that runs one sets it to `FAST` first,
so that no test waits longer than a few seconds.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import json5
import pytest

from svt_tool_kit.harness import run_test

from dummytool import voltage_sweep
from dummytool.tool import tool

TESTS = Path(__file__).resolve().parent
EXAMPLES = TESTS.parent / "examples"
WINDOWS = sys.platform == "win32"
DUT = {"name": "CHIP-0001"}
# The settle time of a test that runs an example file.
FAST = 0.01
# The bound of a child process that should end by itself: generous for a slow Windows runner.
TIMEOUT_S = 60
# The two lines of the clean-up in instruments.log: the output went to 0 V and off.
OUTPUT_OFF = ["powerSupply 192.0.2.21 SET 0.000 V", "powerSupply 192.0.2.21 OUTPUT OFF"]


def example_text(name: str) -> str:
    return (EXAMPLES / name).read_text(encoding="utf-8")


def example_document(name: str) -> dict:
    """An example file as an object: JSON, or JSON5 for a .json5 file."""
    text = example_text(name)
    return json5.loads(text) if name.endswith(".json5") else json.loads(text)


def fast(test_config: dict) -> dict:
    """A copy of a test configuration of VoltageSweep with a short wait at each point."""
    return {**test_config, "settleSeconds": FAST}


@pytest.fixture(autouse=True)
def no_hang_or_crash_in_this_process(monkeypatch):
    """In this process a hang would hold pytest for an hour, and a crash would end it: here they fail the test instead.
    The tests of a child process (test_serve.py) run the real ones."""

    def refuse(*args):
        raise AssertionError(f"hangAtStep or crashAtStep acted in the process of pytest: {args[1:]}")

    monkeypatch.setattr(voltage_sweep, "hang", refuse)
    monkeypatch.setattr(voltage_sweep, "crash", refuse)


@pytest.fixture
def setup_config() -> dict:
    """The example setup configuration, as an object."""
    return example_document("setup-config.json5")


@pytest.fixture
def sweep_config() -> dict:
    """The sweep of the plan (10 V to 100 V in steps of 5 V, 19 points), without the wait at each point."""
    return {**example_document("test-config-voltage-sweep.json"), "settleSeconds": 0}


@pytest.fixture
def out(tmp_path: Path) -> Path:
    """The output folder of one run: it does not exist yet."""
    return tmp_path / "out"


def sweep(test_config: dict | str, setup_config: dict | str, output_dir: Path, *, dut: dict | None = None):
    """One VoltageSweep in this process. Returns the reply and the events."""
    return run_test(tool, "VoltageSweep", test_config=test_config, setup_config=setup_config,
                    dut=dut or DUT, output_dir=output_dir)


def self_check(test_config: dict | str, setup_config: dict | str, output_dir: Path):
    """One SelfCheck in this process. Returns the reply and the events."""
    return run_test(tool, "SelfCheck", test_config=test_config, setup_config=setup_config, dut=DUT, output_dir=output_dir)


def csv_lines(output_dir: Path) -> list[str]:
    """The lines of sweep.csv, the header first."""
    return (output_dir / "sweep.csv").read_text(encoding="utf-8").splitlines()


def csv_steps(output_dir: Path) -> list[int]:
    """The step numbers of the rows of sweep.csv."""
    return [int(line.split(",")[0]) for line in csv_lines(output_dir)[1:]]


def log_actions(output_dir: Path) -> list[str]:
    """The lines of instruments.log without their time: `<instrument> <address> <action>`."""
    lines = (output_dir / "instruments.log").read_text(encoding="utf-8").splitlines()
    return [line.split(" ", 1)[1] for line in lines]


def result_json(output_dir: Path) -> dict:
    return json.loads((output_dir / "result.json").read_text(encoding="utf-8"))


def serve_argv() -> list[str]:
    """The command line of the tool in serve mode, as a host starts it."""
    return [sys.executable, "-m", "dummytool", "serve", "--no-log-file"]


def run_dummytool(args: list[str], cwd: Path) -> subprocess.CompletedProcess:
    """`python -m dummytool <args>` in its own process; the output as text."""
    return subprocess.run([sys.executable, "-m", "dummytool", *args], cwd=cwd, capture_output=True, text=True,
                          encoding="utf-8", timeout=TIMEOUT_S)
