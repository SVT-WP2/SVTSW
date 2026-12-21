"""The local file of the computer of the setup (`its3tool --config FILE`, YAML or JSON): where things are on this
computer (D6, D8 of #472). The database says what, the computer says where.

| Key | Type | Meaning and check |
|---|---|---|
| `mosaixRoot` | text, required | The tree of the test programs: an absolute path of a folder that exists and holds `setup.sh` |
| `buildDir` | text, default `build` | The folder of `RunSequence` and `RunTest` inside the tree: a relative path without `..` |
| `python` | text, default `python3` | The Python of the scripts of the tree (`set_daq.py`): a program name (found on the `PATH` of the environment of the programs), or an absolute path |
| `fpgaProgramDir` | text, optional | The folder of `program_mts.py`: an absolute path of a folder that exists |
| `firmwareDir` | text, optional | The folder of the firmware files: an absolute path of a folder that exists |
| `stateDir` | text, optional | What the tool remembers between two tests (the loaded firmware): an absolute path; a test makes it when it is missing. Not used under `--mock` |
| `daqStatusFile` | text, default `.daq_status.json` | The status file of the DAQ, directly in the tree: a plain file name (it may start with a dot) |
| `stop` | object, optional | `interruptSeconds` (1 to 60, default 10) and `terminateSeconds` (1 to 20, default 10), together at most 80 |
| `allowContent` | boolean, default false | Whether a document may give a description as content (D9) |
| `safeState` | object, optional | `command` (a program and its arguments), `timeoutSeconds` (1 to 60, default 30), `after` (`abnormal`, the default, or `always`). Not used under `--mock` |

`stop` and `safeState` together: `interruptSeconds + terminateSeconds + timeoutSeconds` at most 120, so that a test ends
within its `abortGraceSeconds` (180): the rest is for the stop of the safe state command itself, the wait for the scope
capture (at most 30 s after an end that is not normal, #497), and room.

The kit owns the key `log`. A key whose value is null counts as not given, as in the documents. An unknown key, a
wrong type, a path that fails its check: `ConfigError("config: <key>: <what is wrong>")`, and the tool does not start
(exit code 2).

`--mock` (D18): `mosaixRoot`, `fpgaProgramDir` and `firmwareDir` are those of the stand-in tree of this package,
whatever a file says, and `allowContent` is true; no file is needed. The tool has no memory (`stateDir` of a file is
not used: a mocked run must not rewrite the memory of the real FPGA), and the safe state is the script of the stand-in
(`utility_scripts/standin_safe_state.py`), whatever `safeState` a file names: a mocked run must not run the real
safe state command, and a simulated setup shows the step. The keys of a file are still checked; the other keys are
read as without `--mock`. The scope capture is always a dry run, and the two files of its handshake are files of the
output folder (#497).

The hook runs at every start of a mode, and at `describe --config` (the agent runs it at its start and every 10
minutes): it only looks at the disk, never writes, and never runs a program.
"""

from __future__ import annotations

import platform
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from svt_tool_kit import ConfigError

LINUX_ONLY = "config: its3tool runs on Linux only"
MISSING_ROOT = "config: mosaixRoot is missing: give the local file of this computer with --config"

KEYS = ("mosaixRoot", "buildDir", "python", "fpgaProgramDir", "firmwareDir", "stateDir", "daqStatusFile", "stop", "allowContent",
        "safeState")
STOP_KEYS = ("interruptSeconds", "terminateSeconds")
SAFE_STATE_KEYS = ("command", "timeoutSeconds", "after")
# The limits of `stop`: what a program gets after the interrupt, and after the terminate, of the stop plan of the kit.
# The two together: the tool must end within its abortGraceSeconds (180 s).
INTERRUPT_SECONDS = (1, 60, 10)  # minimum, maximum, default
TERMINATE_SECONDS = (1, 20, 10)
STOP_SUM_MAX = 80
# The time limit of the safe state command.
SAFE_STATE_SECONDS = (1, 60, 30)
ABNORMAL, ALWAYS = "abnormal", "always"
# The stop of a program and the safe state together, at most: the abortGraceSeconds of a test type are 180, and the
# rest is for the kit's waits after the two kills (5 s each, and 2 s each for the pipe), the wait of the progress
# interval (0.5 s), the stop of the safe state command itself (5 s, 5 s), the wait for the scope capture (30 s,
# scope/capture.py) and room: about 174.5 s.
END_SECONDS_MAX = 120
END_TOO_LONG = "config: stop and safeState: together they take longer than a test may take to end (120 s)"
DAQ_STATUS_FILE = ".daq_status.json"

# The stand-in tree of this package (D18): package data, never a Python package.
STANDIN = Path(__file__).resolve().parent / "standin"
STANDIN_ROOT = STANDIN / "mosaix_test"
STANDIN_FPGA = STANDIN / "fx3_tools"
STANDIN_FIRMWARE = STANDIN / "firmware"
# The safe state of a mocked tool, whatever safeState a file names: a program of the stand-in tree, by its path in it.
STANDIN_SAFE_STATE = ("utility_scripts/standin_safe_state.py",)

# A program name for `python`: no folder, and it does not start with - (it is the first word of a command).
PROGRAM_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
# daqStatusFile: a plain file name, directly in the tree; it may start with a dot (the name of today is .daq_status.json).
STATUS_FILE_NAME = re.compile(r"\.?[A-Za-z0-9][A-Za-z0-9._-]*")
FILE_NAME_MAX = 255


@dataclass(frozen=True)
class SafeState:
    """`safeState` of the local file: what brings the setup into its safe state after a test (question 1 of #472).

    `command`: a program and its arguments, run in the tree (`mosaixRoot`) as its working folder: a name without a `/`
    is looked for on the `PATH` of the environment of the programs, a relative path in the tree, an absolute path as it
    is. `after`: `abnormal` (after a test that did not end in the normal way) or `always`."""

    command: tuple[str, ...]
    timeout_seconds: float = SAFE_STATE_SECONDS[2]
    after: str = ABNORMAL


@dataclass(frozen=True)
class Settings:
    """The checked local file: `ctx.settings` of a test, the fourth argument of a precheck. Frozen: the kit gives the
    precheck and the test the same object."""

    mosaix_root: Path  # absolute; the working folder of the programs
    build_dir: str = "build"  # relative to mosaix_root, with /
    python: str = "python3"
    fpga_program_dir: Path | None = None
    firmware_dir: Path | None = None
    state_dir: Path | None = None
    daq_status_file: str = DAQ_STATUS_FILE  # a plain file name, in mosaix_root
    interrupt_seconds: float = INTERRUPT_SECONDS[2]
    terminate_seconds: float = TERMINATE_SECONDS[2]
    allow_content: bool = False
    safe_state: SafeState | None = None
    mock: bool = False
    # Never a key of the local file: whether the two files of the handshake of the scope are files of the output folder
    # (under --mock, and in the tests), not the fixed paths in /tmp of the real programs (#497, scope/capture.py).
    scope_files_in_output: bool = False

    @property
    def run_sequence(self) -> Path:
        """Where RunSequence is on this computer."""
        return self.program("RunSequence")

    def program(self, name: str) -> Path:
        """Where a program of the build folder (RunSequence, RunTest) is on this computer."""
        return self.mosaix_root / self.build_dir / name


def on_linux() -> bool:
    """True on Linux (D19). A function, so that a test can pretend another system."""
    return platform.system() == "Linux"


def read_local_file(raw: dict, mock: bool) -> Settings:
    """The config hook of the tool: the keys of the local file (without `log`), checked. Raises `ConfigError`."""
    if not on_linux():
        raise ConfigError(LINUX_ONLY)
    for key in raw:
        if key not in KEYS:
            raise ConfigError(f"config: unknown key '{key}' (the keys of its3tool: {', '.join(KEYS)})")
    if mock:
        root, fpga, firmware, allow_content = STANDIN_ROOT, STANDIN_FPGA, STANDIN_FIRMWARE, True
    else:
        root = _mosaix_root(raw.get("mosaixRoot"))
        fpga = _optional_folder("fpgaProgramDir", raw.get("fpgaProgramDir"))
        firmware = _optional_folder("firmwareDir", raw.get("firmwareDir"))
        allow_content = _boolean("allowContent", raw.get("allowContent"), False)
    interrupt_seconds, terminate_seconds = _stop(raw.get("stop"))
    safe_state = _safe_state(raw.get("safeState"))
    state_dir = _state_dir(raw.get("stateDir"))
    if mock:
        # Not the real memory, not the real safe state: the keys of the file were checked, and are not used.
        safe_state, state_dir = SafeState(command=STANDIN_SAFE_STATE), None
    safe_seconds = safe_state.timeout_seconds if safe_state is not None else 0
    if interrupt_seconds + terminate_seconds + safe_seconds > END_SECONDS_MAX:
        raise ConfigError(END_TOO_LONG)
    return Settings(
        mosaix_root=root,
        build_dir=_build_dir(raw.get("buildDir")),
        python=_python(raw.get("python")),
        fpga_program_dir=fpga,
        firmware_dir=firmware,
        state_dir=state_dir,
        daq_status_file=_daq_status_file(raw.get("daqStatusFile")),
        interrupt_seconds=interrupt_seconds,
        terminate_seconds=terminate_seconds,
        allow_content=allow_content,
        safe_state=safe_state,
        mock=mock,
        scope_files_in_output=mock,
    )


def _mosaix_root(value) -> Path:
    if value is None:
        raise ConfigError(MISSING_ROOT)
    path = _absolute("mosaixRoot", value)
    if not path.is_dir():
        raise ConfigError(f"config: mosaixRoot: {_shown(value)} is not a folder")
    if not (path / "setup.sh").is_file():
        raise ConfigError(f"config: mosaixRoot: {_shown(value)} has no setup.sh: it is not the tree of the test programs")
    return path


def _optional_folder(key: str, value) -> Path | None:
    if value is None:
        return None
    path = _absolute(key, value)
    if not path.is_dir():
        raise ConfigError(f"config: {key}: {_shown(value)} is not a folder")
    return path


def _state_dir(value) -> Path | None:
    # Made by a test when it is missing (memory.py): the hook never writes.
    return None if value is None else _absolute("stateDir", value)


def _daq_status_file(value) -> str:
    if value is None:
        return DAQ_STATUS_FILE
    if not isinstance(value, str) or len(value) > FILE_NAME_MAX or not STATUS_FILE_NAME.fullmatch(value):
        raise ConfigError(
            f"config: daqStatusFile must be a plain file name in mosaixRoot (letters, digits, ., _ and -; it may start "
            f"with a dot; no /), not {_shown(value)}"
        )
    return value


def _safe_state(value) -> SafeState | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ConfigError("config: safeState must be an object with command, timeoutSeconds and after")
    for key in value:
        if key not in SAFE_STATE_KEYS:
            raise ConfigError(f"config: safeState: unknown key '{key}' (the keys: {', '.join(SAFE_STATE_KEYS)})")
    command = value.get("command")
    if command is None:
        raise ConfigError("config: safeState.command is missing: the program that brings the setup into its safe state, and its "
                          "arguments")
    if not isinstance(command, list) or not command or not all(isinstance(word, str) for word in command):
        raise ConfigError("config: safeState.command must be a list of words: a program and its arguments, each a text")
    for word in command:
        if not word.isprintable():
            raise ConfigError(f"config: safeState.command: {_shown(word)} has a line break or another control character")
    if not command[0] or command[0].startswith("-"):
        raise ConfigError(f"config: safeState.command: the program {_shown(command[0])} must not be empty or start with -")
    timeout_seconds = _seconds("safeState.timeoutSeconds", value.get("timeoutSeconds"), SAFE_STATE_SECONDS)
    after = value.get("after")
    if after is None:
        after = ABNORMAL
    elif after not in (ABNORMAL, ALWAYS):
        raise ConfigError(f"config: safeState.after must be {ABNORMAL} or {ALWAYS}, not {_shown(after)}")
    return SafeState(command=tuple(command), timeout_seconds=timeout_seconds, after=after)


def _absolute(key: str, value) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise ConfigError(f"config: {key} must be the path of a folder, a text")
    if not value.isprintable():
        raise ConfigError(f"config: {key}: {_shown(value)} has a line break or another control character")
    path = Path(value)
    if not path.is_absolute():
        raise ConfigError(f"config: {key}: {_shown(value)} is not an absolute path")
    return path


def _build_dir(value) -> str:
    if value is None:
        return "build"
    if not isinstance(value, str) or not value.strip():
        raise ConfigError("config: buildDir must be a relative path inside mosaixRoot, a text")
    if not value.isprintable() or "\\" in value:
        raise ConfigError(f"config: buildDir: {_shown(value)} must use / between folders, without a control character")
    path = PurePosixPath(value)
    if path.is_absolute() or ".." in path.parts:
        raise ConfigError(f"config: buildDir: {_shown(value)} must be a relative path inside mosaixRoot, without ..")
    return str(path)


def _python(value) -> str:
    if value is None:
        return "python3"
    if not isinstance(value, str) or not value.isprintable():
        raise ConfigError("config: python must be a program name (python3) or an absolute path, a text")
    if PROGRAM_NAME.fullmatch(value) or (value.startswith("/") and ".." not in PurePosixPath(value).parts):
        return value
    raise ConfigError(f"config: python: {_shown(value)} must be a program name (python3) or an absolute path")


def _boolean(key: str, value, default: bool) -> bool:
    if value is None:
        return default
    if not isinstance(value, bool):
        raise ConfigError(f"config: {key} must be true or false")
    return value


def _stop(value) -> tuple[float, float]:
    if value is None:
        return float(INTERRUPT_SECONDS[2]), float(TERMINATE_SECONDS[2])
    if not isinstance(value, dict):
        raise ConfigError(f"config: stop must be an object with {' and '.join(STOP_KEYS)}")
    for key in value:
        if key not in STOP_KEYS:
            raise ConfigError(f"config: stop: unknown key '{key}' (the keys: {', '.join(STOP_KEYS)})")
    interrupt_seconds = _seconds("stop.interruptSeconds", value.get("interruptSeconds"), INTERRUPT_SECONDS)
    terminate_seconds = _seconds("stop.terminateSeconds", value.get("terminateSeconds"), TERMINATE_SECONDS)
    total = interrupt_seconds + terminate_seconds
    if total > STOP_SUM_MAX:
        raise ConfigError(
            f"config: stop: interruptSeconds + terminateSeconds is {_number(total)}: at most {STOP_SUM_MAX}, so that a "
            "test ends within the abortGraceSeconds of the tool (180)"
        )
    return interrupt_seconds, terminate_seconds


def _seconds(key: str, value, limits: tuple[int, int, int]) -> float:
    low, high, default = limits
    if value is None:
        return float(default)
    # The bounds first: they also refuse NaN and the infinities, and an int of any size (math.isfinite would raise
    # OverflowError on an int too large for a float).
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise ConfigError(f"config: {key} must be a number from {low} to {high}, not {_shown(value)}")
    return float(value)


def _shown(value) -> str:
    """A value of the local file for a message: its repr, cut to 80 characters."""
    text = repr(value)
    return text if len(text) <= 80 else text[:77] + "..."


def _number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)
