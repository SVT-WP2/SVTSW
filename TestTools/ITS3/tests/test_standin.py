"""The stand-in tree itself: its programs are Python 3.9 of the standard library, executable, with LF line ends; they
take the options of today's command lines and refuse others; RunSequence and RunTest refuse to run without the
environment of setup.sh; setup.sh changes the arguments of the shell that sources it; program_mts.py, set_daq.py and
the safe state of the stand-in do what the tests tell them; RunSequence and RunTest play the side of the test program
in the handshake of the scope (#497); without the variables of the tests a program of the stand-in writes nothing
anywhere; and the sequences and tests of today, the firmware files and the cases of the tests are there."""

from __future__ import annotations

import ast
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

from conftest import TIMEOUT_S, wait_gone

from its3tool.local import STANDIN

ROOT = STANDIN / "mosaix_test"
RUN_SEQUENCE = ROOT / "build" / "RunSequence"
RUN_TEST = ROOT / "build" / "RunTest"
PROGRAM_MTS = STANDIN / "fx3_tools" / "program_mts.py"
SET_DAQ = ROOT / "utility_scripts" / "set_daq.py"
SAFE_STATE = ROOT / "utility_scripts" / "standin_safe_state.py"
# Every program of the stand-in: the files that are run. setup.sh is sourced, not run.
PROGRAMS = [RUN_SEQUENCE, RUN_TEST, PROGRAM_MTS, SET_DAQ, SAFE_STATE]
TESTS_OF_TODAY = ["HsChannel/pattern_prbs31_5gbps_scope_scan", "HsChannel/pattern_prbs31_10gbps_scope_scan", "ImpedanceMeasurement/float",
                  "ImpedanceMeasurement/common"]
FIRMWARE = ["mosaix_link_test-v2.15.0.bit", "mosaix_test_system-v2.15.0.bit"]
TODAY = [
    "wafer_primary_seq", "wafer_tile_seq", "wafer_tile_seq_min", "wafer_tile_seq_hs_ladder", "ADC_seq", "wafer_hsch_seq",
    "wafer_hsch_seq_nj_test", "wafer_prbs_seq", "wafer_prbs_txvdd_sweep_crosstalk", "wafer_prbs_txvdd_sweep_scope",
    "sbb_crosstalk_faultsearch",
]
CASES = [
    "standin_fails", "standin_partial", "standin_error", "standin_hangs", "standin_crashes", "standin_no_result_line",
    "standin_ignores_interrupt", "standin_unknown_result", "standin_exit_code", "standin_leaves_child",
]
# The folder names of the sequences that the helper of today's script knows (extract_run_csv.py).
KNOWN_FOLDERS = {
    "wafer_primary_seq": "WaferPrimaryTestingSequence",
    "wafer_tile_seq": "WaferTileTestingSequence",
    "wafer_tile_seq_min": "WaferTileTestingSequenceMinimal",
    "wafer_hsch_seq": "WaferHschTestingSequence",
    "wafer_prbs_seq": "WaferPRBSTestingSequence",
    "ADC_seq": "AdcSequence",
}
ARGS = ["Configs/SequenceConfigs/standin_fails.json5", "Configs/SetupConfigs/Probe/ts_mit_vertical.json5", "-c", "CHIP-0001",
        "-o", "staging"]


def without_test_variables() -> dict:
    return {key: value for key, value in os.environ.items() if not key.startswith("ITS3_STANDIN_")}


def run_sequence_program(args: list[str], cwd=ROOT, **variables: str) -> subprocess.CompletedProcess:
    return run_standin(RUN_SEQUENCE, args, cwd, **variables)


def run_standin(program, args: list[str], cwd=ROOT, **variables: str) -> subprocess.CompletedProcess:
    """A program of the stand-in, with the environment of this process without the variables of the tests, and
    `variables`."""
    return subprocess.run([str(program), *args], cwd=cwd, capture_output=True, text=True, timeout=TIMEOUT_S,
                          env={**without_test_variables(), **variables})


@pytest.mark.parametrize("program", PROGRAMS, ids=lambda path: path.name)
def test_a_program_is_python_3_9_of_the_standard_library(program):
    source = program.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(program), feature_version=(3, 9))
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module.split(".")[0])
    assert imported and imported <= set(sys.stdlib_module_names), imported - set(sys.stdlib_module_names)


@pytest.mark.parametrize("program", PROGRAMS, ids=lambda path: path.name)
def test_a_program_can_be_executed_and_has_its_line(program):
    data = program.read_bytes()
    assert data.startswith(b"#!/usr/bin/env python3\n")
    assert b"\r" not in data
    assert os.access(program, os.X_OK)
    assert program.stat().st_mode & 0o111 == 0o111


def test_every_file_of_the_stand_in_has_lf_line_ends_and_no_python_package_is_there():
    # No __init__.py: the stand-in is package data. A .py file of it is a data file then, and keeps its mode in an
    # install (tests/test_installed.py); in a package it would lose it.
    files = [path for path in STANDIN.rglob("*") if path.is_file() and "__pycache__" not in path.parts]
    assert files
    for path in files:
        assert b"\r\n" not in path.read_bytes(), path
        assert path.name != "__init__.py", path


def test_the_sequences_of_today_and_the_cases_of_the_tests():
    folder = ROOT / "Configs" / "SequenceConfigs"
    assert sorted(path.stem for path in folder.glob("*.json5")) == sorted(TODAY + CASES)
    for path in folder.glob("*.json5"):
        document = json.loads(path.read_text(encoding="utf-8"))  # strict JSON in a .json5 file
        assert isinstance(document["standin"], dict), path
    for name, folder_name in KNOWN_FOLDERS.items():
        assert json.loads((folder / f"{name}.json5").read_text(encoding="utf-8"))["standin"]["name"] == folder_name
    for name in TODAY:
        block = json.loads((folder / f"{name}.json5").read_text(encoding="utf-8"))["standin"]
        # A few seconds long.
        assert 1 <= block["steps"] * block["stepSeconds"] <= 5, name
    probe = ROOT / "Configs" / "SetupConfigs" / "Probe"
    assert sorted(path.name for path in probe.iterdir()) == ["ts_mit_vertical.json5", "ts_mit_vertical_DME.json5"]


def test_the_tests_of_today_and_the_firmware_files():
    folder = ROOT / "Configs" / "TestConfigs"
    assert sorted(str(path.relative_to(folder)) for path in folder.rglob("*.json5")) == sorted(f"{name}.json5" for name in TESTS_OF_TODAY)
    for name in TESTS_OF_TODAY:
        block = json.loads((folder / f"{name}.json5").read_text(encoding="utf-8"))["standin"]
        assert 1 <= block["steps"] * block["stepSeconds"] <= 5, name
        assert "resultLine" not in block  # RunTest prints no result line by default: the cautious guess
    files = sorted(path.name for path in (STANDIN / "firmware").iterdir())
    assert files == FIRMWARE
    for name in files:
        assert 0 < (STANDIN / "firmware" / name).stat().st_size < 200  # a few bytes, not a bitstream


@pytest.mark.parametrize("args, error", [
    (ARGS + ["--reset-all"], "unknown argument '--reset-all'"),
    (ARGS + ["-x", "1"], "unknown argument '-x'"),
    (ARGS[:4], "-o is missing"),
    (ARGS[:2] + ARGS[4:], "-c is missing"),
    (ARGS + ["-c", "CHIP-0002"], "-c is given twice"),
    (ARGS + ["--reset-hs-status", "--reset-hs-status"], "--reset-hs-status is given twice"),
    (ARGS + ["-p"], "-p needs a value"),
    (["-c", "CHIP-0001"] + ARGS, "the sequence and the test system come first"),
    (ARGS[:1], "the sequence and the test system come first"),
])
def test_another_option_or_a_missing_one_is_a_usage_line(args, error):
    result = run_sequence_program(args, ITS3_STANDIN_LOADED="1")
    assert result.returncode == 2
    assert result.stdout == ""
    assert result.stderr.splitlines() == [f"RunSequence: {error}", "usage: RunSequence <sequence> <test system> -c <chip> "
                                          "[-p <profile>] -o <output> [--reset-tile-status] [--reset-hs-status]"]


@pytest.mark.parametrize("args, error", [
    (ARGS + ["--reset-tile-status"], "unknown argument '--reset-tile-status'"),
    (ARGS[:4], "-o is missing"),
    (ARGS + ["-p", "a", "-p", "b"], "-p is given twice"),
    (["-c", "CHIP-0001"] + ARGS, "the test and the test system come first"),
])
def test_run_test_takes_the_options_of_today(args, error):
    result = run_standin(RUN_TEST, args, ITS3_STANDIN_LOADED="1")
    assert result.returncode == 2
    assert result.stderr.splitlines() == [f"RunTest: {error}", "usage: RunTest <test> <test system> -c <chip> [-p <profile>] -o <output>"]


def test_run_test_with_the_environment(tmp_path):
    args = ["Configs/TestConfigs/ImpedanceMeasurement/float.json5", ARGS[1], "-c", "CHIP-0001", "-o", "staging"]
    result = run_standin(RUN_TEST, args, ITS3_STANDIN_LOADED="1", ITS3_STANDIN_RESULTS_DIR=str(tmp_path))
    assert result.returncode == 0, result.stderr
    lines = result.stdout.replace("\r", "\n").splitlines()
    assert lines[0].endswith(f"[INFO] RunTest: {' '.join(args)}")
    # No result line, and no result folder line: the cautious guess.
    assert not any("SUMMARY" in line for line in lines)
    assert lines[-1].endswith("[INFO] TestRun: step 3 of 3: \x1b[32mdone\x1b[0m")
    [folder] = tmp_path.iterdir()
    assert folder.name.endswith("_CHIP-0001_ImpedanceMeasurementFloat")
    assert run_standin(RUN_TEST, args).returncode == 1  # without the environment


def test_run_sequence_refuses_to_run_without_the_environment():
    result = run_sequence_program(ARGS)
    assert result.returncode == 1
    assert result.stderr.splitlines() == ["RunSequence: the environment of the programs is not loaded: source setup.sh load first"]
    assert result.stdout == ""


def test_run_sequence_with_the_environment(tmp_path):
    result = run_sequence_program(ARGS + ["-p", "smu", "--reset-tile-status", "--reset-hs-status"], ITS3_STANDIN_LOADED="1")
    assert result.returncode == 0, result.stderr
    lines = result.stdout.replace("\r", "\n").splitlines()
    assert lines[0].endswith(f"[INFO] RunSequence: {' '.join(ARGS)} -p smu --reset-tile-status --reset-hs-status")
    assert any(line.lstrip().startswith("LIVE") for line in lines)
    assert "\x1b[" in result.stdout  # some lines have ANSI colours
    assert "[SUMMARY] TestSequence: Overall result: \x1b[31mFAILURE\x1b[0m" in lines[-2]
    assert " [SUMMARY] TestSequence: Output directory (chip 0): " in lines[-1]
    assert lines[-1].endswith("_CHIP-0001_StandinSequence")


def test_without_the_variables_of_the_tests_a_program_writes_nothing(tmp_path):
    tree = tmp_path / "mosaix_test"
    shutil.copytree(ROOT, tree)

    def listing():
        return sorted((str(path.relative_to(tmp_path)), path.stat().st_mtime_ns) for path in tmp_path.rglob("*"))

    for folder in ("fx3_tools", "firmware"):
        shutil.copytree(STANDIN / folder, tmp_path / folder)
    # A test in scope mode (#497), with short drives: without the two variables it publishes nothing.
    (tree / "Configs" / "TestConfigs" / "scoped.json5").write_text(json.dumps({"standin": {
        "steps": 1, "stepSeconds": 0.05, "scope": {"channels": ["A", "B"], "driveSeconds": 0.1}}}), encoding="utf-8")
    before = listing()
    tools = tmp_path / "fx3_tools"
    for words, cwd in (([str(tools / "program_mts.py"), "prober_a", str(tmp_path / "firmware" / FIRMWARE[0])], tools),
                       ([str(tree / "utility_scripts" / "set_daq.py"), ARGS[1], "-s", "smu"], tree),
                       ([str(tree / "utility_scripts" / "standin_safe_state.py")], tree),
                       ([str(tree / "build" / "RunTest"), "Configs/TestConfigs/ImpedanceMeasurement/float.json5", ARGS[1], "-c", "C1",
                         "-o", "x"], tree),
                       ([str(tree / "build" / "RunTest"), "Configs/TestConfigs/scoped.json5", ARGS[1], "-c", "C1", "-o", "x"], tree)):
        result = subprocess.run(words, cwd=cwd, capture_output=True, timeout=TIMEOUT_S, env={**without_test_variables(), "ITS3_STANDIN_LOADED": "1"})
        assert result.returncode == 0, result.stderr
    for name in ["standin_fails", "standin_crashes", "standin_leaves_child"]:
        # In a session of its own, and its group ended after it: the child of standin_leaves_child sleeps an hour.
        process = subprocess.Popen([str(tree / "build" / "RunSequence"), f"Configs/SequenceConfigs/{name}.json5", ARGS[1], "-c",
                                    "C1", "-o", "x"], cwd=tree, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   env={**without_test_variables(), "ITS3_STANDIN_LOADED": "1"}, start_new_session=True)
        try:
            process.wait(timeout=TIMEOUT_S)
        finally:
            end_group(process)
        subprocess.run(["bash", "-c", 'source "$1" load', "x", str(tree / "setup.sh")], cwd=tree, capture_output=True,
                       timeout=TIMEOUT_S, env=without_test_variables())
    assert listing() == before


def end_group(process: subprocess.Popen) -> None:
    """SIGKILL to the process group of a program started in a session of its own, and its reap."""
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    process.wait(timeout=TIMEOUT_S)


def test_the_child_of_the_stand_in_is_ended_with_its_group(tmp_path):
    # Run as the kit runs a program: in a session of its own; the end of the group ends the child that ignores SIGINT
    # and SIGTERM.
    tree = ROOT
    process = subprocess.Popen([str(RUN_SEQUENCE), "Configs/SequenceConfigs/standin_leaves_child.json5", ARGS[1], "-c", "C1",
                                "-o", "x"], cwd=tree, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                               env={**without_test_variables(), "ITS3_STANDIN_LOADED": "1", "ITS3_STANDIN_CALLS": str(tmp_path / "c")},
                               start_new_session=True)
    try:
        pid = None
        for line in process.stdout:
            if "started a helper process" in line:
                pid = int(line.split()[-1])
                break
        assert pid is not None
    finally:
        end_group(process)
        process.stdout.close()
    assert wait_gone(pid)


def test_the_result_folder_of_the_tests(tmp_path):
    result = run_sequence_program(ARGS, ITS3_STANDIN_LOADED="1", ITS3_STANDIN_RESULTS_DIR=str(tmp_path))
    assert result.returncode == 0
    [folder] = tmp_path.iterdir()
    assert folder.name.endswith("_CHIP-0001_StandinSequence")
    assert (folder / "sequence_summary.txt").read_text(encoding="utf-8") == "Sequence Outcome: FAILURE\n"


def test_the_calls_file_of_the_tests(tmp_path):
    calls = tmp_path / "calls.jsonl"
    run_sequence_program(ARGS, ITS3_STANDIN_CALLS=str(calls))
    run_sequence_program(["-x"], ITS3_STANDIN_CALLS=str(calls), ITS3_STANDIN_LOADED="1")
    first, second = (json.loads(line) for line in calls.read_text(encoding="utf-8").splitlines())
    assert {key: first[key] for key in ("program", "args", "cwd", "loaded", "multiline")} == {
        "program": "RunSequence", "args": ARGS, "cwd": str(ROOT), "loaded": False, "multiline": None,
    }
    assert (second["args"], second["loaded"]) == (["-x"], True)
    assert set(first) == {"program", "args", "cwd", "loaded", "pathFirst", "multiline", "daqStatus", "fpga", "scopeFiles", "pid"}
    assert (first["daqStatus"], first["fpga"], first["scopeFiles"]) == (False, None, None)


def test_run_sequence_records_the_status_file_and_the_fpga(tmp_path):
    tree = tmp_path / "mosaix_test"
    shutil.copytree(ROOT, tree)
    (tree / ".daq_status.json").write_text("{}\n", encoding="utf-8")
    fpga = tmp_path / "fpga"
    fpga.write_text("mosaix_link_test-v2.15.0.bit", encoding="utf-8")
    calls = tmp_path / "calls.jsonl"
    for program in ("RunSequence", "RunTest"):
        run_standin(tree / "build" / program, ["-x"], cwd=tree, ITS3_STANDIN_CALLS=str(calls), ITS3_STANDIN_FPGA=str(fpga))
    for call in (json.loads(line) for line in calls.read_text(encoding="utf-8").splitlines()):
        assert (call["daqStatus"], call["fpga"]) == (True, "mosaix_link_test-v2.15.0.bit")


# program_mts.py


def firmware(name: str = "mosaix_test_system-v2.15.0.bit") -> str:
    return str(STANDIN / "firmware" / name)


@pytest.mark.parametrize("args, error", [
    ([], "the setup and the firmware file, then --no-spi or nothing"),
    (["prober_a"], "the setup and the firmware file, then --no-spi or nothing"),
    (["prober_a", "a.bit", "b.bit"], "the setup and the firmware file, then --no-spi or nothing"),
    (["prober_a", "a.bit", "--spi"], "the setup and the firmware file, then --no-spi or nothing"),
    (["prober_a", "a.bit", "--no-spi", "--no-spi"], "--no-spi is given twice"),
])
def test_program_mts_takes_the_options_of_today(args, error):
    result = run_standin(PROGRAM_MTS, args, cwd=PROGRAM_MTS.parent)
    assert result.returncode == 2
    assert result.stderr.splitlines() == [f"program_mts.py: {error}", "usage: program_mts.py <setup> <firmware file> [--no-spi]"]


def test_program_mts_loads_a_firmware(tmp_path):
    fpga, calls = tmp_path / "fpga", tmp_path / "calls.jsonl"
    result = run_standin(PROGRAM_MTS, ["prober_a", firmware(), "--no-spi"], cwd=PROGRAM_MTS.parent, ITS3_STANDIN_FPGA=str(fpga),
                         ITS3_STANDIN_CALLS=str(calls))
    assert (result.returncode, result.stderr) == (0, "")
    assert result.stdout.splitlines() == [
        "program_mts.py: programming the FPGA of the setup prober_a with mosaix_test_system-v2.15.0.bit (no SPI)",
        "program_mts.py: the FPGA is programmed",
    ]
    assert fpga.read_text(encoding="utf-8") == "mosaix_test_system-v2.15.0.bit"
    call = json.loads(calls.read_text(encoding="utf-8"))
    assert {key: call[key] for key in ("program", "args", "cwd", "loaded", "fpga")} == {
        "program": "program_mts.py", "args": ["prober_a", firmware(), "--no-spi"], "cwd": str(PROGRAM_MTS.parent), "loaded": False,
        "fpga": None,
    }
    # With SPI, and a second load: the FPGA had the first one.
    result = run_standin(PROGRAM_MTS, ["prober_a", firmware("mosaix_link_test-v2.15.0.bit")], cwd=PROGRAM_MTS.parent,
                         ITS3_STANDIN_FPGA=str(fpga), ITS3_STANDIN_CALLS=str(calls))
    assert result.stdout.splitlines()[0].endswith("with mosaix_link_test-v2.15.0.bit (SPI)")
    assert json.loads(calls.read_text(encoding="utf-8").splitlines()[1])["fpga"] == "mosaix_test_system-v2.15.0.bit"
    assert fpga.read_text(encoding="utf-8") == "mosaix_link_test-v2.15.0.bit"


def test_program_mts_fails_without_the_file(tmp_path):
    fpga = tmp_path / "fpga"
    fpga.write_text("mosaix_test_system-v2.15.0.bit", encoding="utf-8")
    result = run_standin(PROGRAM_MTS, ["prober_a", firmware("missing.bit")], cwd=PROGRAM_MTS.parent, ITS3_STANDIN_FPGA=str(fpga))
    assert (result.returncode, result.stdout) == (1, "")
    assert result.stderr == f"program_mts.py: {firmware('missing.bit')} is not a file\n"
    # It did not touch the FPGA.
    assert fpga.read_text(encoding="utf-8") == "mosaix_test_system-v2.15.0.bit"


def test_program_mts_fails_as_the_test_says(tmp_path):
    fpga = tmp_path / "fpga"
    fpga.write_text("mosaix_test_system-v2.15.0.bit", encoding="utf-8")
    result = run_standin(PROGRAM_MTS, ["prober_a", firmware()], cwd=PROGRAM_MTS.parent, ITS3_STANDIN_FPGA=str(fpga),
                         ITS3_STANDIN_PROGRAM_MTS=json.dumps({"exitCode": 4, "seconds": 0}))
    assert result.returncode == 4
    assert result.stdout.splitlines()[-1] == "program_mts.py: the FPGA could not be programmed"
    # A load that failed leaves an FPGA without a known firmware.
    assert fpga.read_text(encoding="utf-8") == ""


def test_program_mts_ends_on_the_interrupt():
    process = subprocess.Popen([str(PROGRAM_MTS), "prober_a", firmware()], cwd=PROGRAM_MTS.parent, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True,
                               env={**without_test_variables(), "ITS3_STANDIN_PROGRAM_MTS": json.dumps({"seconds": 60})})
    try:
        assert process.stdout.readline().startswith("program_mts.py: programming the FPGA")
        process.send_signal(signal.SIGINT)
        assert process.wait(timeout=TIMEOUT_S) == 130
        assert process.stdout.read().splitlines()[-1] == "Interrupted"
    finally:
        process.kill()
        process.wait(timeout=TIMEOUT_S)
        process.stdout.close()


# set_daq.py


@pytest.mark.parametrize("args", [[], [ARGS[1]], [ARGS[1], "-s"], [ARGS[1], "-p", "smu"], [ARGS[1], "-s", "smu", "-x"], ["-s", "smu", ARGS[1]]])
def test_set_daq_takes_the_options_of_today(args):
    result = run_standin(SET_DAQ, args)
    assert result.returncode == 2
    assert result.stderr.splitlines() == ["set_daq.py: the test system, then -s and a profile", "usage: set_daq.py <test system> -s <profile>"]


def test_set_daq_sets_the_daq(tmp_path):
    tree = tmp_path / "mosaix_test"
    shutil.copytree(ROOT, tree)
    calls = tmp_path / "calls.jsonl"
    result = run_standin(tree / "utility_scripts" / "set_daq.py", [ARGS[1], "-s", "ps"], cwd=tree, ITS3_STANDIN_CALLS=str(calls))
    assert (result.returncode, result.stderr) == (0, "")
    assert result.stdout.splitlines() == [
        f"set_daq.py: setting the DAQ of {ARGS[1]} for the power profile ps", "set_daq.py: the DAQ is set",
    ]
    assert json.loads(calls.read_text(encoding="utf-8"))["args"] == [ARGS[1], "-s", "ps"]
    # The status file only with the variable of the tests: into the tree, also from another working folder.
    assert not (tree / ".daq_status.json").exists()
    run_standin(tree / "utility_scripts" / "set_daq.py", [str(tree / ARGS[1]), "-s", "ps"], cwd=tmp_path, ITS3_STANDIN_WRITE_DAQ_STATUS="1")
    assert json.loads((tree / ".daq_status.json").read_text(encoding="utf-8")) == {"profile": "ps"}


def test_set_daq_fails_as_the_test_system_says(tmp_path):
    (tmp_path / "ts.json5").write_text(json.dumps({"standin": {"setDaqExitCode": 3, "setDaqSeconds": 0}}), encoding="utf-8")
    result = run_standin(SET_DAQ, [str(tmp_path / "ts.json5"), "-s", "smu"])
    assert result.returncode == 3
    assert result.stdout.splitlines()[-1] == "set_daq.py: the DAQ could not be set"
    missing = run_standin(SET_DAQ, [str(tmp_path / "missing.json5"), "-s", "smu"])
    assert missing.returncode == 1 and "No such file or directory" in missing.stderr


# The safe state of the stand-in.


def test_the_safe_state_of_the_stand_in(tmp_path):
    calls = tmp_path / "calls.jsonl"
    result = run_standin(SAFE_STATE, ["--all"], ITS3_STANDIN_CALLS=str(calls))
    assert (result.returncode, result.stderr) == (0, "")
    assert result.stdout.splitlines() == ["standin_safe_state.py: bringing the setup into its safe state", "standin_safe_state.py: done"]
    call = json.loads(calls.read_text(encoding="utf-8"))
    assert (call["program"], call["args"], call["cwd"]) == ("standin_safe_state.py", ["--all"], str(ROOT))
    failed = run_standin(SAFE_STATE, [], ITS3_STANDIN_SAFE_STATE=json.dumps({"exitCode": 5, "seconds": 0}))
    assert failed.returncode == 5
    assert failed.stdout.splitlines()[-1] == "standin_safe_state.py: failed"


def test_setup_sh_without_load_is_a_usage_line():
    result = subprocess.run(["bash", "-c", 'source "$1" unload; echo "not here"', "x", str(ROOT / "setup.sh")], cwd=ROOT,
                            capture_output=True, text=True, timeout=TIMEOUT_S, env=without_test_variables())
    assert (result.returncode, result.stdout, result.stderr) == (1, "", "usage: source setup.sh load\n")


def test_setup_sh_changes_the_arguments_of_the_shell_that_sources_it():
    # A capture that names its file after the source, as a plain `source setup.sh load && env -0 > "$2"` would, loses it:
    # the tool opens its file before (programs.ENVIRONMENT_SCRIPT).
    result = subprocess.run(["bash", "-c", 'source "$1" load && echo "[$#] [${2:-}]"', "x", str(ROOT / "setup.sh"), "/tmp/file"],
                            cwd=ROOT, capture_output=True, text=True, timeout=TIMEOUT_S, env=without_test_variables())
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ["setup.sh (stand-in): the environment of the test programs is loaded", "[0] []"]


def test_setup_sh_records_its_call(tmp_path):
    calls = tmp_path / 'calls "1".jsonl'
    subprocess.run(["bash", "-c", 'source "$1" load', "x", str(ROOT / "setup.sh")], cwd=tmp_path, capture_output=True,
                   timeout=TIMEOUT_S, env={**without_test_variables(), "ITS3_STANDIN_CALLS": str(calls)})
    assert json.loads(calls.read_text(encoding="utf-8")) == {"program": "setup.sh", "args": ["load"], "cwd": str(tmp_path), "loaded": False}


# The scope mode (#497): RunSequence and RunTest play the side of the test program in the handshake of the scope.


def scope_program(tmp_path, program, **scope) -> tuple[subprocess.Popen, Path, Path]:
    """RunSequence or RunTest in scope mode, with the two files of the handshake in `tmp_path`: the process, the status
    file and the stop file."""
    description = tmp_path / "scoped.json5"
    description.write_text(json.dumps({"standin": {"steps": 1, "stepSeconds": 0.05, "scope": scope}}), encoding="utf-8")
    status, stop = tmp_path / "status.json", tmp_path / "scope.stop"
    process = subprocess.Popen([str(program), str(description), ARGS[1], "-c", "C1", "-o", "x"], cwd=ROOT, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, start_new_session=True,
                               env={**without_test_variables(), "ITS3_STANDIN_LOADED": "1", "ITS3_STANDIN_SCOPE_STATUS_FILE": str(status),
                                    "ITS3_STANDIN_SCOPE_STOP_FILE": str(stop)})
    return process, status, stop


def read_status(status: Path) -> dict | None:
    try:
        return json.loads(status.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None  # not there yet, or rewritten in this moment


def wait_for_state(status: Path, accept, what: str, seconds: float = TIMEOUT_S) -> dict:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        state = read_status(status)
        if state is not None and accept(state):
            return state
        time.sleep(0.05)
    raise TimeoutError(f"{what} did not come in {seconds} s")


def wait_for_drive(status: Path, channels: list[str]) -> dict:
    return wait_for_state(status, lambda state: state["state"] == "driving" and state["channels"] == channels, f"a drive of {channels}")


@pytest.mark.parametrize("program", [RUN_SEQUENCE, RUN_TEST], ids=lambda path: path.name)
def test_one_by_one_a_drive_per_channel_each_ended_by_the_stop_file(tmp_path, program):
    process, status, stop = scope_program(tmp_path, program, mode="one_by_one", channels=["A", "B"], pattern="PRBS7", driveSeconds=30)
    started = time.monotonic()
    try:
        for channel in ("A", "B"):
            state = wait_for_drive(status, [channel])
            assert set(state) == {"state", "test_type", "pattern", "channels", "pid", "start_time_s", "heartbeat_time_s"}
            assert (state["test_type"], state["pattern"], state["pid"]) == ("HsChannelPattern", "PRBS7", process.pid)
            assert abs(state["heartbeat_time_s"] - time.time()) <= 2
            stop.touch()  # what the capture does after its acquisition
        output, _ = process.communicate(timeout=TIMEOUT_S)
    finally:
        end_group(process)
    assert process.returncode == 0, output
    # Each drive ended at the stop, long before its 30 s; the last one says done.
    assert time.monotonic() - started < 20
    lines = [line.split("] ", 1)[1] for line in output.splitlines() if "ScopeMode:" in line]
    assert lines == ["ScopeMode: HsChannelPattern (one_by_one), pattern PRBS7, 2 drive(s), each up to 30.0 s",
                     "ScopeMode: driving A", "ScopeMode: A: the drive ended (a stop)",
                     "ScopeMode: driving B", "ScopeMode: B: the drive ended (a stop)", "ScopeMode: done"]
    assert read_status(status)["state"] == "done"


def test_broadcast_and_a_scan(tmp_path):
    # Broadcast: one drive of all channels, which ends after its time when no stop comes.
    process, status, _ = scope_program(tmp_path, RUN_SEQUENCE, mode="broadcast", channels=["A", "B", "C"], driveSeconds=0.6)
    try:
        assert wait_for_drive(status, ["A", "B", "C"])["test_type"] == "HsChannelPattern"
        output, _ = process.communicate(timeout=TIMEOUT_S)
    finally:
        end_group(process)
    assert "ScopeMode: A B C: the drive ended (its time)" in output
    assert read_status(status)["state"] == "done"
    # A scan: one drive per point on the first channel, each with its scan point.
    process, status, stop = scope_program(tmp_path, RUN_TEST, channels=["A", "B"], driveSeconds=30, scanPoints=3)
    points = []
    try:
        for number in ("1", "2", "3"):
            state = wait_for_state(status, lambda state: state["state"] == "driving" and state["scan_point"]["scan_point"] == number,
                                   f"the scan point {number}")
            assert (state["test_type"], state["channels"]) == ("HsChannelPatternScanTest", ["A"])
            points.append(state["scan_point"])
            stop.touch()
        process.communicate(timeout=TIMEOUT_S)
    finally:
        end_group(process)
    assert points == [{"scan_point": "1", "preEmphasisStrength": "MIN", "dllChargePumpCurrent": "0"},
                      {"scan_point": "2", "preEmphasisStrength": "MED", "dllChargePumpCurrent": "1"},
                      {"scan_point": "3", "preEmphasisStrength": "MAX", "dllChargePumpCurrent": "2"}]
    assert process.returncode == 0


def test_the_scope_tests_of_today_have_their_block():
    for path in (ROOT / "Configs" / "SequenceConfigs" / "wafer_prbs_txvdd_sweep_scope.json5",
                 ROOT / "Configs" / "TestConfigs" / "HsChannel" / "pattern_prbs31_5gbps_scope_scan.json5",
                 ROOT / "Configs" / "TestConfigs" / "HsChannel" / "pattern_prbs31_10gbps_scope_scan.json5"):
        scope = json.loads(path.read_text(encoding="utf-8"))["standin"]["scope"]
        assert scope["channels"] and scope["pattern"] == "PRBS31" and scope["driveSeconds"] == 5, path
