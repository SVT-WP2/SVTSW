"""A normal (not editable) install of the tool works: its stand-in is in it, every program of the stand-in can still be
executed, `its3tool describe` lists the family and the two test types, and `its3tool --mock run` of the two script files
of the examples ends with SUCCESS: the FPGA and the DAQ steps, RunSequence and RunTest; and an abnormal end runs the
safe state of the stand-in. The scope package is in the install, and the script file of the scope captures (a dry run).

An editable install proves nothing about the files of an install: it reads them from the source folder. A data file
keeps its mode in an install, and a `.py` module of a package may not (the ticket's warning); the stand-in is package
data, never a Python package (`namespaces = false`), so that its programs keep their mode `x`.

The test builds a wheel of the package (pip wheel --no-deps --no-build-isolation, with the setuptools of the extra dev:
no network) from a copy of its sources, installs it with pip into a folder of its own (pip install --target
--no-index --no-deps: pip sets the mode of a file as the wheel has it, which unpacking the zip would not), and runs the
tool from there in a child Python with that folder first on its path. The kit comes from the installed packages of
this Python.

Run (from TestTools/ITS3):  python -m pytest tests/test_installed.py -q
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from conftest import TIMEOUT_S, TOOL_ROOT, example_text

from its3tool.local import STANDIN

PROGRAMS = [
    "its3tool/standin/mosaix_test/build/RunSequence",
    "its3tool/standin/mosaix_test/build/RunTest",
    "its3tool/standin/fx3_tools/program_mts.py",
    "its3tool/standin/mosaix_test/utility_scripts/set_daq.py",
    "its3tool/standin/mosaix_test/utility_scripts/standin_safe_state.py",
]


@pytest.fixture(scope="module")
def installed(tmp_path_factory) -> Path:
    """The folder of the install."""
    assert importlib.util.find_spec("setuptools") is not None, "setuptools is missing: install the extra dev"
    sources = tmp_path_factory.mktemp("sources")
    for name in ["pyproject.toml", "README.md"]:
        shutil.copy2(TOOL_ROOT / name, sources / name)
    for folder in ["its3tool", "tests"]:
        shutil.copytree(TOOL_ROOT / folder, sources / folder, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache", "*.log"))
    wheels = tmp_path_factory.mktemp("wheel")
    build = subprocess.run([sys.executable, "-m", "pip", "wheel", ".", "--no-deps", "--no-build-isolation", "-w", str(wheels)],
                           cwd=sources, capture_output=True, text=True, timeout=600)
    assert build.returncode == 0, f"pip wheel failed:\n{build.stdout}\n{build.stderr}"
    [wheel] = wheels.glob("svt_its3_test_tool-*.whl")
    names = set(zipfile.ZipFile(wheel).namelist())
    assert not [name for name in names if name.startswith("tests/")], "the tests must not be in the wheel"
    target = tmp_path_factory.mktemp("installed")
    install = subprocess.run([sys.executable, "-m", "pip", "install", "--no-index", "--no-deps", "--target", str(target), str(wheel)],
                             capture_output=True, text=True, timeout=600)
    assert install.returncode == 0, f"pip install failed:\n{install.stdout}\n{install.stderr}"
    return target


def run_installed(installed: Path, args: list[str], cwd: Path) -> subprocess.CompletedProcess:
    """The installed tool in a child Python, with the folder of the install first on its path."""
    env = {**os.environ, "PYTHONPATH": str(installed)}
    for key in ("ITS3_STANDIN_CALLS", "ITS3_STANDIN_RESULTS_DIR"):
        env.pop(key, None)
    return subprocess.run([sys.executable, "-m", "its3tool", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                          env=env, timeout=TIMEOUT_S)


def test_the_stand_in_is_in_the_install_with_every_file(installed):
    source = sorted(str(path.relative_to(STANDIN)) for path in STANDIN.rglob("*") if path.is_file() and "__pycache__" not in path.parts)
    copy = installed / "its3tool" / "standin"
    # pip compiles every .py file of a wheel at its install (the .py programs of the stand-in too): __pycache__ is pip's.
    assert sorted(str(path.relative_to(copy)) for path in copy.rglob("*") if path.is_file() and "__pycache__" not in path.parts) == source


@pytest.mark.parametrize("program", PROGRAMS)
def test_every_program_of_the_stand_in_can_be_executed(installed, program):
    path = installed / program
    assert path.is_file()
    assert os.access(path, os.X_OK)
    assert path.stat().st_mode & 0o111 == 0o111


def test_describe_lists_the_family_and_the_test_types(installed, tmp_path):
    result = run_installed(installed, ["describe"], tmp_path)
    assert result.returncode == 0, result.stderr
    described = json.loads(result.stdout)
    assert (described["tool"], described["family"]) == ("its3-tool", "ITS3")
    assert [test_type["name"] for test_type in described["testTypes"]] == ["Sequence", "SingleTest"]


def test_the_tool_and_its_stand_in_come_from_the_install(installed, tmp_path):
    code = "import its3tool, its3tool.local as l; print(its3tool.__file__); print(l.STANDIN)"
    result = subprocess.run([sys.executable, "-c", code], cwd=tmp_path, capture_output=True, text=True, timeout=TIMEOUT_S,
                            env={**os.environ, "PYTHONPATH": str(installed)})
    assert result.returncode == 0, result.stderr
    package, standin = result.stdout.splitlines()
    assert Path(package).resolve().is_relative_to(installed.resolve())
    assert Path(standin).resolve().is_relative_to(installed.resolve())


@pytest.mark.parametrize("name, message, log", [
    ("run-sequence.yaml", "OK Sequence SUCCESS: wafer_primary_seq on CHIP-0001", "RunSequence.log"),
    ("run-single-test.yaml", "OK SingleTest SUCCESS: float on CHIP-0001 (RunTest gave no result line: exit code 0)", "RunTest.log"),
])
def test_mock_run_of_the_examples_ends_with_success(installed, tmp_path, name, message, log):
    (tmp_path / "examples").mkdir()
    (tmp_path / "examples" / name).write_text(example_text(name), encoding="utf-8")
    result = run_installed(installed, ["--mock", "run", f"examples/{name}", "--no-log-file"], tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert message in result.stdout.splitlines()
    out = tmp_path / "out" / name.removeprefix("run-").removesuffix(".yaml")
    # The FPGA and the DAQ steps ran: program_mts.py and set_daq.py of the install could be executed.
    assert sorted(path.name for path in out.iterdir()) == sorted([log, "environment.log", "program_mts.log", "result.json", "set_daq.log"])
    result = json.loads((out / "result.json").read_text(encoding="utf-8"))
    assert result["resultStatus"] == "SUCCESS"
    assert result["summary"]["fpga"]["loaded"] == ["mosaix_test_system-v2.15.0.bit"]


def test_mock_run_of_the_scope_example_captures(installed, tmp_path):
    # The scope package of the install (its copied code and its drivers), and the scope mode of the stand-in of the
    # install.
    for file in ("capture.py", "models.py", "acquire.py", "scope_mode_watcher.py", "scope_mode_sim.py", "scopes/instrument.py",
                 "scopes/labmaster_mcm_utils.py", "scopes/dsa91204a_utils.py"):
        assert (installed / "its3tool" / "scope" / file).is_file(), file
    (tmp_path / "examples").mkdir()
    (tmp_path / "examples" / "run-scope-test.yaml").write_text(example_text("run-scope-test.yaml"), encoding="utf-8")
    result = run_installed(installed, ["--mock", "run", "examples/run-scope-test.yaml", "--no-log-file"], tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "OK Sequence SUCCESS: wafer_prbs_txvdd_sweep_scope on CHIP-0001" in result.stdout.splitlines()
    out = tmp_path / "out" / "scope-test"
    summary = json.loads((out / "result.json").read_text(encoding="utf-8"))["summary"]
    assert summary["scope"] == {"captures": 2, "sawDriving": True, "ended": "caller_stopped", "dryRun": True, "error": None}
    assert len([path for path in (out / "scope").iterdir() if path.name.endswith(".DRYRUN.txt")]) == 2


def test_mock_runs_the_safe_state_of_the_install(installed, tmp_path):
    # An abnormal end: the safe state of the stand-in of the install ran (relative to the tree of the install).
    params = json.dumps({"sequence": "Configs/SequenceConfigs/standin_no_result_line.json5", "timeoutMinutes": 30})
    setup = json.dumps({"testSystem": "Configs/SetupConfigs/Probe/ts_mit_vertical.json5", "output": "staging", "power": {"profile": None},
                        "daq": {"prepare": False, "removeStatusFile": False}})
    result = run_installed(installed, ["--mock", "call", "--no-log-file", "RunTest", "testType=Sequence", f"testConfig={params}",
                                       f"setupConfig={setup}", 'dut={"name": "CHIP-0001"}', "outputDir=out/abnormal"], tmp_path)
    reply = json.loads(result.stdout.splitlines()[-1])
    assert reply["data"]["resultStatus"] == "ERROR"
    assert reply["data"]["summary"]["safeState"] == "done"
    assert (tmp_path / "out" / "abnormal" / "safe_state.log").read_text(encoding="utf-8").splitlines()[-1] == "standin_safe_state.py: done"


def test_the_console_script_of_the_install(installed, tmp_path):
    script = installed / "bin" / "its3tool"
    assert script.is_file() and os.access(script, os.X_OK)
    result = subprocess.run([str(script), "--version"], cwd=tmp_path, capture_output=True, text=True, timeout=TIMEOUT_S,
                            env={**os.environ, "PYTHONPATH": str(installed)})
    assert (result.returncode, result.stdout.strip()) == (0, "its3-tool 0.1.0 (tool contract 0.2)")
