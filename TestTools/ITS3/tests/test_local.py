"""The local file of the computer (`--config`): each key, each check and its message, `stop` and its sum, the status
file of the DAQ, the safe state and the sum of the times of an end, no file, `--mock`, an unknown key, and the refusal
on a system that is not Linux (D19)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from svt_tool_kit import ConfigError

from conftest import TIMEOUT_S, run_its3tool

from its3tool import local
from its3tool.local import END_TOO_LONG, LINUX_ONLY, MISSING_ROOT, STANDIN, SafeState, Settings, read_local_file


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    """A folder with a setup.sh: enough for mosaixRoot."""
    root = tmp_path / "mosaix_test"
    root.mkdir()
    (root / "setup.sh").write_text("# a tree\n", encoding="utf-8")
    return root


def refused(raw: dict, mock: bool = False) -> str:
    with pytest.raises(ConfigError) as caught:
        read_local_file(raw, mock)
    return str(caught.value)


def test_every_key(tree, tmp_path):
    (tmp_path / "fx3").mkdir()
    (tmp_path / "firmware").mkdir()
    settings = read_local_file({
        "mosaixRoot": str(tree),
        "buildDir": "bin/release",
        "python": "python3.12",
        "fpgaProgramDir": str(tmp_path / "fx3"),
        "firmwareDir": str(tmp_path / "firmware"),
        "stateDir": str(tmp_path / "state"),
        "daqStatusFile": "daq_status.json",
        "stop": {"interruptSeconds": 5, "terminateSeconds": 2.5},
        "allowContent": True,
        "safeState": {"command": ["python3", "utility_scripts/power_off.py", "--all"], "timeoutSeconds": 45, "after": "always"},
    }, False)
    assert settings == Settings(
        mosaix_root=tree, build_dir="bin/release", python="python3.12", fpga_program_dir=tmp_path / "fx3",
        firmware_dir=tmp_path / "firmware", state_dir=tmp_path / "state", daq_status_file="daq_status.json", interrupt_seconds=5.0,
        terminate_seconds=2.5, allow_content=True,
        safe_state=SafeState(command=("python3", "utility_scripts/power_off.py", "--all"), timeout_seconds=45.0, after="always"),
        mock=False,
    )
    assert settings.run_sequence == tree / "bin/release" / "RunSequence"
    assert settings.program("RunTest") == tree / "bin/release" / "RunTest"
    # The state folder is made by a test when it is missing: the hook never writes.
    assert not (tmp_path / "state").exists()


def test_the_defaults(tree):
    assert read_local_file({"mosaixRoot": str(tree)}, False) == Settings(mosaix_root=tree)
    settings = read_local_file({"mosaixRoot": str(tree)}, False)
    assert (settings.build_dir, settings.python, settings.allow_content) == ("build", "python3", False)
    assert (settings.interrupt_seconds, settings.terminate_seconds) == (10.0, 10.0)
    assert (settings.fpga_program_dir, settings.firmware_dir, settings.state_dir) == (None, None, None)
    assert (settings.daq_status_file, settings.safe_state) == (".daq_status.json", None)


def test_null_counts_as_not_given(tree):
    raw = {"mosaixRoot": str(tree), "buildDir": None, "python": None, "fpgaProgramDir": None, "firmwareDir": None,
           "stateDir": None, "daqStatusFile": None, "stop": None, "allowContent": None, "safeState": None}
    assert read_local_file(raw, False) == Settings(mosaix_root=tree)


def test_the_settings_cannot_be_changed(tree):
    settings = read_local_file({"mosaixRoot": str(tree)}, False)
    with pytest.raises(AttributeError):
        settings.allow_content = True


def test_without_the_file_and_without_mock():
    assert refused({}) == MISSING_ROOT == "config: mosaixRoot is missing: give the local file of this computer with --config"
    assert refused({"buildDir": "build"}) == MISSING_ROOT


@pytest.mark.parametrize("value, message", [
    ("relative/tree", "config: mosaixRoot: 'relative/tree' is not an absolute path"),
    ("", "config: mosaixRoot must be the path of a folder, a text"),
    (5, "config: mosaixRoot must be the path of a folder, a text"),
    ("/no/such/folder/of/its3", "config: mosaixRoot: '/no/such/folder/of/its3' is not a folder"),
    ("/opt/its3\nx", "config: mosaixRoot: '/opt/its3\\nx' has a line break or another control character"),
])
def test_mosaix_root(value, message):
    assert refused({"mosaixRoot": value}) == message


def test_mosaix_root_needs_setup_sh(tmp_path):
    assert refused({"mosaixRoot": str(tmp_path)}) == f"config: mosaixRoot: {str(tmp_path)!r} has no setup.sh: it is not the tree of the test programs"


@pytest.mark.parametrize("value, message", [
    ("/opt/its3/build", "config: buildDir: '/opt/its3/build' must be a relative path inside mosaixRoot, without .."),
    ("../build", "config: buildDir: '../build' must be a relative path inside mosaixRoot, without .."),
    ("build/../../x", "config: buildDir: 'build/../../x' must be a relative path inside mosaixRoot, without .."),
    ("build\\x", "config: buildDir: 'build\\\\x' must use / between folders, without a control character"),
    ("", "config: buildDir must be a relative path inside mosaixRoot, a text"),
    (["build"], "config: buildDir must be a relative path inside mosaixRoot, a text"),
])
def test_build_dir(tree, value, message):
    assert refused({"mosaixRoot": str(tree), "buildDir": value}) == message


def test_build_dir_is_kept_with_slashes(tree):
    assert read_local_file({"mosaixRoot": str(tree), "buildDir": "out/build/"}, False).build_dir == "out/build"


@pytest.mark.parametrize("value", ["python3", "python3.12", "python", "/usr/bin/python3", "/opt/its3/venv/bin/python"])
def test_python_takes_a_program_name_or_an_absolute_path(tree, value):
    assert read_local_file({"mosaixRoot": str(tree), "python": value}, False).python == value


@pytest.mark.parametrize("value", ["-c", "bin/python3", "python3 -u", "../python3", "/opt/../python3", "", "python3;id"])
def test_python_refuses_anything_else(tree, value):
    assert refused({"mosaixRoot": str(tree), "python": value}).startswith("config: python: ")


def test_python_must_be_a_text(tree):
    assert refused({"mosaixRoot": str(tree), "python": 3}) == "config: python must be a program name (python3) or an absolute path, a text"


@pytest.mark.parametrize("key", ["fpgaProgramDir", "firmwareDir"])
def test_the_folders_of_496(tree, tmp_path, key):
    assert refused({"mosaixRoot": str(tree), key: "fx3"}) == f"config: {key}: 'fx3' is not an absolute path"
    missing = str(tmp_path / "missing")
    assert refused({"mosaixRoot": str(tree), key: missing}) == f"config: {key}: {missing!r} is not a folder"


def test_the_state_folder_must_be_absolute(tree):
    assert refused({"mosaixRoot": str(tree), "stateDir": "state"}) == "config: stateDir: 'state' is not an absolute path"


@pytest.mark.parametrize("stop, message", [
    ({"interruptSeconds": 0}, "config: stop.interruptSeconds must be a number from 1 to 60, not 0"),
    ({"interruptSeconds": 61}, "config: stop.interruptSeconds must be a number from 1 to 60, not 61"),
    ({"interruptSeconds": True}, "config: stop.interruptSeconds must be a number from 1 to 60, not True"),
    ({"interruptSeconds": "10"}, "config: stop.interruptSeconds must be a number from 1 to 60, not '10'"),
    ({"terminateSeconds": 0.5}, "config: stop.terminateSeconds must be a number from 1 to 20, not 0.5"),
    ({"terminateSeconds": 21}, "config: stop.terminateSeconds must be a number from 1 to 20, not 21"),
    ({"killSeconds": 1}, "config: stop: unknown key 'killSeconds' (the keys: interruptSeconds, terminateSeconds)"),
    (10, "config: stop must be an object with interruptSeconds and terminateSeconds"),
    # A number of any size, NaN and the infinities: refused with the message, never a fault of the hook.
    ({"interruptSeconds": 10 ** 400}, f"config: stop.interruptSeconds must be a number from 1 to 60, not {repr(10 ** 400)[:77]}..."),
    ({"terminateSeconds": -10 ** 400}, f"config: stop.terminateSeconds must be a number from 1 to 20, not {repr(-10 ** 400)[:77]}..."),
    ({"interruptSeconds": float("nan")}, "config: stop.interruptSeconds must be a number from 1 to 60, not nan"),
    ({"terminateSeconds": float("inf")}, "config: stop.terminateSeconds must be a number from 1 to 20, not inf"),
])
def test_stop(tree, stop, message):
    assert refused({"mosaixRoot": str(tree), "stop": stop}) == message


def test_stop_at_its_limits(tree):
    settings = read_local_file({"mosaixRoot": str(tree), "stop": {"interruptSeconds": 60, "terminateSeconds": 20}}, False)
    assert (settings.interrupt_seconds, settings.terminate_seconds) == (60.0, 20.0)
    settings = read_local_file({"mosaixRoot": str(tree), "stop": {"interruptSeconds": 1, "terminateSeconds": 1}}, False)
    assert (settings.interrupt_seconds, settings.terminate_seconds) == (1.0, 1.0)
    settings = read_local_file({"mosaixRoot": str(tree), "stop": {"terminateSeconds": 3}}, False)
    assert (settings.interrupt_seconds, settings.terminate_seconds) == (10.0, 3.0)


def test_the_sum_of_stop(tree, monkeypatch):
    # With the limits of the ticket the sum is at most 60 + 20 = 80: the rule holds by itself. It is checked anyway, for
    # the day a limit changes.
    monkeypatch.setattr(local, "TERMINATE_SECONDS", (1, 30, 10))
    assert read_local_file({"mosaixRoot": str(tree), "stop": {"interruptSeconds": 50, "terminateSeconds": 30}}, False)
    assert refused({"mosaixRoot": str(tree), "stop": {"interruptSeconds": 51, "terminateSeconds": 30}}) == (
        "config: stop: interruptSeconds + terminateSeconds is 81: at most 80, so that a test ends within the "
        "abortGraceSeconds of the tool (180)"
    )


# The status file of the DAQ: a plain file name, directly in the tree.


@pytest.mark.parametrize("value", [".daq_status.json", "daq_status.json", "status-1.json", ".x", "a"])
def test_the_status_file_of_the_daq(tree, value):
    assert read_local_file({"mosaixRoot": str(tree), "daqStatusFile": value}, False).daq_status_file == value


@pytest.mark.parametrize("value", ["", ".", "..", "../x.json", "sub/x.json", "/tmp/x.json", "-x", ".-x", "..x", "x y", "x\ny", "x" * 256, 5,
                                   ["x"]])
def test_the_status_file_of_the_daq_refuses(tree, value):
    assert refused({"mosaixRoot": str(tree), "daqStatusFile": value}).startswith(
        "config: daqStatusFile must be a plain file name in mosaixRoot (letters, digits, ., _ and -; it may start with a dot; no /), not "
    )


# The safe state.


def test_the_safe_state_and_its_defaults(tree):
    settings = read_local_file({"mosaixRoot": str(tree), "safeState": {"command": ["utility_scripts/off.py"]}}, False)
    assert settings.safe_state == SafeState(command=("utility_scripts/off.py",), timeout_seconds=30.0, after="abnormal")
    settings = read_local_file({"mosaixRoot": str(tree), "safeState": {"command": ["off"], "timeoutSeconds": None, "after": None}}, False)
    assert settings.safe_state == SafeState(command=("off",))


@pytest.mark.parametrize("safe_state, message", [
    ("python3 off.py", "config: safeState must be an object with command, timeoutSeconds and after"),
    ({"command": ["off"], "when": "always"}, "config: safeState: unknown key 'when' (the keys: command, timeoutSeconds, after)"),
    ({}, "config: safeState.command is missing: the program that brings the setup into its safe state, and its arguments"),
    ({"command": None}, "config: safeState.command is missing: the program that brings the setup into its safe state, and its arguments"),
    ({"command": "python3 off.py"}, "config: safeState.command must be a list of words: a program and its arguments, each a text"),
    ({"command": []}, "config: safeState.command must be a list of words: a program and its arguments, each a text"),
    ({"command": ["python3", 5]}, "config: safeState.command must be a list of words: a program and its arguments, each a text"),
    ({"command": ["python3", "off.py\n--all"]}, "config: safeState.command: 'off.py\\n--all' has a line break or another control character"),
    ({"command": [""]}, "config: safeState.command: the program '' must not be empty or start with -"),
    ({"command": ["-c", "x"]}, "config: safeState.command: the program '-c' must not be empty or start with -"),
    ({"command": ["off"], "timeoutSeconds": 0}, "config: safeState.timeoutSeconds must be a number from 1 to 60, not 0"),
    ({"command": ["off"], "timeoutSeconds": 61}, "config: safeState.timeoutSeconds must be a number from 1 to 60, not 61"),
    ({"command": ["off"], "timeoutSeconds": "30"}, "config: safeState.timeoutSeconds must be a number from 1 to 60, not '30'"),
    ({"command": ["off"], "after": "never"}, "config: safeState.after must be abnormal or always, not 'never'"),
    ({"command": ["off"], "after": True}, "config: safeState.after must be abnormal or always, not True"),
])
def test_the_safe_state_refuses(tree, safe_state, message):
    assert refused({"mosaixRoot": str(tree), "safeState": safe_state}) == message


@pytest.mark.parametrize("interrupt, terminate, safe, passes", [
    (60, 20, 40, True),
    (60, 20, 41, False),
    (60, 20, 60, False),
    (10, 10, 60, True),
    (60, 20, None, True),  # no safe state: 80
    (50.5, 10, 59.5, True),
    (50.5, 10, 59.6, False),
])
def test_stop_and_the_safe_state_together_at_most_120(tree, interrupt, terminate, safe, passes):
    raw = {"mosaixRoot": str(tree), "stop": {"interruptSeconds": interrupt, "terminateSeconds": terminate}}
    if safe is not None:
        raw["safeState"] = {"command": ["off"], "timeoutSeconds": safe}
    if passes:
        read_local_file(raw, False)
    else:
        assert refused(raw) == END_TOO_LONG == "config: stop and safeState: together they take longer than a test may take to end (120 s)"


def test_under_mock_the_sum_holds_too(tree):
    # --mock runs the safe state of the stand-in, with its default of 30 s: at most 80 + 30.
    assert read_local_file({"stop": {"interruptSeconds": 60, "terminateSeconds": 20}}, True).safe_state.timeout_seconds == 30
    # The safeState of a file is not used under --mock: the sum is the one of the stand-in's safe state.
    raw = {"stop": {"interruptSeconds": 60, "terminateSeconds": 20}, "safeState": {"command": ["off"], "timeoutSeconds": 41}}
    assert read_local_file(raw, True).safe_state.timeout_seconds == 30
    assert refused({**raw, "mosaixRoot": str(tree)}) == END_TOO_LONG
    # Not mocked, without the key: no safe state, 80 s.
    assert read_local_file({"mosaixRoot": str(tree), "stop": {"interruptSeconds": 60, "terminateSeconds": 20}}, False).safe_state is None


def test_allow_content(tree):
    assert read_local_file({"mosaixRoot": str(tree), "allowContent": True}, False).allow_content is True
    assert refused({"mosaixRoot": str(tree), "allowContent": "yes"}) == "config: allowContent must be true or false"


def test_an_unknown_key(tree):
    assert refused({"mosaixRoot": str(tree), "statusFile": ".daq_status.json"}) == (
        "config: unknown key 'statusFile' (the keys of its3tool: mosaixRoot, buildDir, python, fpgaProgramDir, "
        "firmwareDir, stateDir, daqStatusFile, stop, allowContent, safeState)"
    )
    # Also under --mock.
    assert refused({"mosaixroot": "/opt/its3/mosaix_test"}, mock=True).startswith("config: unknown key 'mosaixroot'")


def test_mock_takes_the_stand_in_whatever_a_file_says(tmp_path):
    settings = read_local_file({}, True)
    # Without safeState: the safe state of the stand-in, so that a simulated setup shows the step. The two files of the
    # handshake of the scope are files of the output folder (#497).
    assert settings == Settings(mosaix_root=STANDIN / "mosaix_test", fpga_program_dir=STANDIN / "fx3_tools",
                                firmware_dir=STANDIN / "firmware", allow_content=True,
                                safe_state=SafeState(command=("utility_scripts/standin_safe_state.py",)), mock=True,
                                scope_files_in_output=True)
    assert (settings.mosaix_root / "setup.sh").is_file() and settings.run_sequence.is_file() and settings.program("RunTest").is_file()
    assert settings.fpga_program_dir.is_dir() and settings.firmware_dir.is_dir()
    assert (settings.mosaix_root / settings.safe_state.command[0]).is_file()
    settings = read_local_file({"mosaixRoot": "/no/such/tree", "fpgaProgramDir": "relative", "firmwareDir": 5,
                                "allowContent": False, "stop": {"interruptSeconds": 2}, "stateDir": str(tmp_path),
                                "safeState": {"command": ["/opt/its3/bin/power_off"], "after": "always"}}, True)
    assert (settings.mosaix_root, settings.fpga_program_dir, settings.firmware_dir) == (
        STANDIN / "mosaix_test", STANDIN / "fx3_tools", STANDIN / "firmware")
    assert settings.allow_content is True
    # The memory and the safe state of the real setup are not used: a mocked run on the computer of the setup must not
    # rewrite the real fpga.json, or run the real safe state command.
    assert settings.state_dir is None
    assert settings.safe_state == SafeState(command=("utility_scripts/standin_safe_state.py",))
    # The other keys are read as without --mock.
    assert settings.interrupt_seconds == 2.0
    # And the keys that are not used are still checked.
    assert refused({"stop": {"interruptSeconds": 0}}, mock=True).startswith("config: stop.interruptSeconds")
    assert refused({"stateDir": "relative"}, mock=True) == "config: stateDir: 'relative' is not an absolute path"
    assert refused({"safeState": {"command": []}}, mock=True).startswith("config: safeState.command must be a list of words")


def test_on_another_system_the_hook_refuses(tree, monkeypatch):
    monkeypatch.setattr(local.platform, "system", lambda: "Windows")
    assert refused({"mosaixRoot": str(tree)}) == LINUX_ONLY == "config: its3tool runs on Linux only"
    assert refused({}, mock=True) == LINUX_ONLY


# The local file through the command line, in a child process.

ANOTHER_SYSTEM = "import platform, sys; platform.system = lambda: 'Darwin'; from its3tool.tool import main; sys.exit(main(sys.argv[1:]))"


def on_another_system(args: list[str], cwd: Path):
    """The tool in a child process, on a system that says it is not Linux."""
    return subprocess.run([sys.executable, "-c", ANOTHER_SYSTEM, *args], cwd=cwd, capture_output=True, text=True,
                          encoding="utf-8", timeout=TIMEOUT_S, input="")


def test_on_another_system_describe_and_version_work(tmp_path):
    described = on_another_system(["describe"], tmp_path)
    assert described.returncode == 0, described.stderr
    assert json.loads(described.stdout)["family"] == "ITS3"
    assert on_another_system(["--mock", "describe"], tmp_path).returncode == 0
    version = on_another_system(["--version"], tmp_path)
    assert (version.returncode, version.stdout.strip()) == (0, "its3-tool 0.1.0 (tool contract 0.2)")


@pytest.mark.parametrize("args", [
    ["--mock", "serve", "--no-log-file"],
    ["--mock", "shell", "--no-log-file"],
    ["--mock", "call", "--no-log-file", "ShowStatus"],
    ["--mock", "run", "steps.yaml", "--no-log-file"],
])
def test_on_another_system_every_other_mode_ends_at_its_start(tmp_path, args):
    (tmp_path / "steps.yaml").write_text("- ShowStatus\n", encoding="utf-8")
    result = on_another_system(args, tmp_path)
    assert result.returncode == 2
    assert result.stdout == ""
    assert result.stderr.splitlines() == [LINUX_ONLY]


def test_on_another_system_describe_with_the_local_file_is_refused_too(tmp_path):
    # describe --config reads the local file, as every mode does: a host there sees a tool that cannot run tests.
    (tmp_path / "local.yaml").write_text("buildDir: build\n", encoding="utf-8")
    result = on_another_system(["--config", "local.yaml", "--mock", "describe"], tmp_path)
    assert (result.returncode, result.stdout, result.stderr.splitlines()) == (2, "", [LINUX_ONLY])


def test_without_a_local_file_a_mode_ends_at_its_start(tmp_path):
    result = run_its3tool(["serve", "--no-log-file"], tmp_path)
    assert result.returncode == 2
    assert result.stderr.splitlines() == [MISSING_ROOT]


def test_a_huge_number_in_the_local_file_through_the_command_line(tree, tmp_path):
    (tmp_path / "local.json").write_text(f'{{"mosaixRoot": "{tree}", "stop": {{"interruptSeconds": {10 ** 400}}}}}', encoding="utf-8")
    result = run_its3tool(["--config", "local.json", "describe"], tmp_path)
    assert (result.returncode, result.stdout) == (2, "")
    assert result.stderr.splitlines() == [f"config: stop.interruptSeconds must be a number from 1 to 60, not {repr(10 ** 400)[:77]}..."]


def test_describe_with_a_wrong_local_file(tmp_path):
    (tmp_path / "local.yaml").write_text("mosaixRoot: relative/tree\n", encoding="utf-8")
    result = run_its3tool(["--config", "local.yaml", "describe"], tmp_path)
    assert (result.returncode, result.stdout) == (2, "")
    assert result.stderr.splitlines() == ["config: mosaixRoot: 'relative/tree' is not an absolute path"]


def test_describe_with_a_good_local_file_and_the_key_log(tree, tmp_path):
    (tmp_path / "local.yaml").write_text(f"log: its3tool.log\nmosaixRoot: {tree}\n", encoding="utf-8")
    result = run_its3tool(["--config", "local.yaml", "describe"], tmp_path)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["tool"] == "its3-tool"
    assert not (tmp_path / "its3tool.log").exists()  # describe opens no log file
