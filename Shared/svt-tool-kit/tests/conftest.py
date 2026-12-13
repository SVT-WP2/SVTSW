"""Fixtures of the tests of the kit. No network, no hardware.

Most tests use the example tool (`tests/example_tool.py`): in this process (`example_tool.tool`), or as a child process
(`python tests/example_tool.py <mode>`). The tests of the test profile use the example test tool
(`tests/example_test_tool.py`) the same way. A test that needs a tool of its own makes one with `new_tool()`: the registry
is a part of each tool, so two tools live side by side in one process. Every log goes to a temporary folder.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

import example_test_tool
import example_tool
from svt_tool_kit import Tool
from svt_tool_kit.config import ToolConfig, settings_of
from svt_tool_kit.engine import Engine
from svt_tool_kit.events import MemorySink
from svt_tool_kit.harness import ServeSession

EXAMPLE = Path(__file__).with_name("example_tool.py")
EXAMPLE_TEST = Path(__file__).with_name("example_test_tool.py")
TIMEOUT_S = 30
WINDOWS = sys.platform == "win32"
TOOL = example_tool.tool
READY = {"event": "ready", "tool": "example-tool", "version": "0.1.0", "contract": "0.2"}
STATUS_OFF = {"event": "status", "data": {"lamp": "off"}}
STATUS_ON = {"event": "status", "data": {"lamp": "on"}}
# The line of the shutdown hook of the example tool, on its error output.
LAMP_OFF = "Shutdown hook: the lamp is off"
TEST_TOOL = example_test_tool.tool
READY_TEST = {"event": "ready", "tool": "example-test-tool", "version": "0.1.0", "contract": "0.2", "profiles": ["test/0.1"]}
STATUS_EMPTY = {"event": "status", "data": {}}


def tool_env(extra: dict | None = None) -> dict:
    env = dict(os.environ)
    env.update(extra or {})
    # Standard streams that are not UTF-8, on every system and every Python (3.15 is in UTF-8 mode by default; on
    # Windows a pipe has the code page): the tool must set UTF-8 itself (svt_tool_kit/logs.py).
    env["PYTHONIOENCODING"] = "ascii"
    env["PYTHONUTF8"] = "0"
    return env


def tool_argv(*args: str) -> list[str]:
    """The command line of the example tool in its own process."""
    return [sys.executable, str(EXAMPLE), *args]


def testtool_argv(*args: str) -> list[str]:
    """The command line of the example test tool in its own process."""
    return [sys.executable, str(EXAMPLE_TEST), *args]


def run_tool(args: list[str], cwd: Path, stdin: bytes | None = None, env: dict | None = None) -> subprocess.CompletedProcess:
    """`python tests/example_tool.py <args>` in its own process; stdout and stderr as bytes. `env`: more variables."""
    return subprocess.run(tool_argv(*args), cwd=cwd, input=stdin, capture_output=True, env=tool_env(env), timeout=TIMEOUT_S)


def run_testtool(args: list[str], cwd: Path, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    """`python tests/example_test_tool.py <args>` in its own process; stdout and stderr as bytes."""
    return subprocess.run(testtool_argv(*args), cwd=cwd, input=stdin, capture_output=True, env=tool_env(), timeout=TIMEOUT_S)


def new_tool(**kwargs) -> Tool:
    """A tool of its own for one test, with no command but ShowStatus and Shutdown."""
    options = {"name": "test-tool", "version": "1.2.3", "command": "testtool", "description": "A tool of one test."}
    options.update(kwargs)
    return Tool(**options)


def config_of(log_file: Path | str, tool: Tool = TOOL, mock: bool = False) -> ToolConfig:
    """The config of a mode without a config file, with its log in `log_file`."""
    return ToolConfig(log=str(log_file), settings=settings_of(tool, {}), mock=mock)


def write_config(path: Path, log_file: Path, **keys) -> Path:
    """A config file (JSON) with the log and the given keys."""
    path.write_text(json.dumps({"log": str(log_file), **keys}), encoding="utf-8")
    return path


def log_lines(log_file: Path, part: str = "") -> list[str]:
    """The lines of a log file that contain `part`, without their date and time."""
    if not log_file.exists():
        return []
    lines = log_file.read_text(encoding="utf-8", errors="replace").splitlines()
    return [line.split(" ", 2)[2] for line in lines if part in line and line.count(" ") >= 2]


def pid_alive(pid: int) -> bool:
    """True while the process `pid` runs. Never sends anything to it (on Windows os.kill would end it)."""
    if WINDOWS:
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        kernel32.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
        kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
        handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        try:
            code = wintypes.DWORD()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == 259  # STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        with open(f"/proc/{pid}/stat", encoding="ascii") as f:
            # A zombie has ended: nobody has collected its exit code yet (a container whose first process reaps none).
            return f.read().rsplit(")", 1)[1].split()[0] != "Z"
    except (FileNotFoundError, ProcessLookupError):
        # ProcessLookupError (ESRCH): the process ended between the open and the read of its file.
        return False


def wait_gone(pid: int, timeout: float = TIMEOUT_S) -> bool:
    """True once the process `pid` has ended, False after `timeout` seconds."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not pid_alive(pid):
            return True
        time.sleep(0.05)
    return False


def wait_for(predicate, timeout: float = TIMEOUT_S, what: str = "the condition") -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.02)
    raise AssertionError(f"{what} did not come in {timeout} s")


@pytest.fixture(autouse=True)
def lamp_is_off():
    """The hardware of the example tool starts in the same state in every test, and the record of the example test
    tool is empty."""
    example_tool.LAMP["on"] = False
    example_test_tool.CALLS.clear()
    yield
    example_tool.LAMP["on"] = False


@pytest.fixture
def log_file(tmp_path: Path) -> Path:
    """The log of a test: in its own folder, not in the working directory of the tool processes (tmp_path)."""
    folder = tmp_path / "log"
    folder.mkdir()
    return folder / "exampletool.log"


@pytest.fixture
def config(log_file: Path) -> ToolConfig:
    return config_of(log_file)


@pytest.fixture
def config_file(tmp_path: Path, log_file: Path) -> Path:
    """A config file with only the log, in the temporary folder."""
    path = tmp_path / "config.yaml"
    path.write_text(f"log: {json.dumps(str(log_file))}\n", encoding="utf-8")
    return path


@pytest.fixture
def sink() -> MemorySink:
    return MemorySink()


@pytest.fixture
def engine(config: ToolConfig, sink: MemorySink) -> Engine:
    """An engine of the example tool in this process, with the settings of an empty config."""
    return Engine(TOOL, settings=config.settings, events=sink)


@pytest.fixture
def call_tool(tmp_path: Path, config_file: Path):
    """`python tests/example_tool.py call --config <tmp config> <words...>` in its own process."""

    def call(*words: str) -> subprocess.CompletedProcess:
        return run_tool(["call", "--config", str(config_file), *words], cwd=tmp_path)

    return call


@pytest.fixture
def serve_session(tmp_path: Path, config_file: Path):
    """Start the example tool in `serve` mode through the harness; every session is closed at the end of the test.

    `start(*args, ready=True, env=None)`: more options of the command line; with `ready`, the `ready` and the first
    `status` event are read and checked.
    """
    started: list[ServeSession] = []

    def start(*args: str, ready: bool = True, env: dict | None = None) -> ServeSession:
        session = ServeSession(tool_argv("serve", "--config", str(config_file), *args), cwd=tmp_path, env=tool_env(env))
        started.append(session)
        if ready:
            assert session.wait_ready(timeout=TIMEOUT_S) == READY
            assert session.read(timeout=TIMEOUT_S) == STATUS_OFF
        return session

    yield start
    for session in started:
        session.close()


@pytest.fixture
def testtool_session(tmp_path: Path):
    """Start the example test tool in `serve` mode, with its log on the error output (`--no-log-file`); every session
    is closed at the end of the test. `start(ready=True)`: with `ready`, the `ready` and the first `status` event are
    read and checked."""
    started: list[ServeSession] = []

    def start(*args: str, ready: bool = True) -> ServeSession:
        session = ServeSession(testtool_argv("serve", "--no-log-file", *args), cwd=tmp_path, env=tool_env())
        started.append(session)
        if ready:
            assert session.wait_ready(timeout=TIMEOUT_S) == READY_TEST
            assert session.read(timeout=TIMEOUT_S) == STATUS_EMPTY
        return session

    yield start
    for session in started:
        session.close()


def read_until_reply(session: ServeSession, request_id: str, timeout: float = TIMEOUT_S) -> tuple[dict, list[dict]]:
    """The reply of the request `request_id`, and the lines before it (events, and nothing else)."""
    deadline = time.monotonic() + timeout
    before = []
    while True:
        line = session.read(timeout=max(0.0, deadline - time.monotonic()))
        if "event" not in line:
            assert line.get("id") == request_id, f"a reply of another request: {line}; before it: {before}"
            return line, before
        before.append(line)


def result_json(folder: Path) -> dict:
    """The result.json of an output folder."""
    raw = (folder / "result.json").read_bytes()
    assert raw.endswith(b"\n") and not raw.endswith(b"\r\n")
    return json.loads(raw.decode("utf-8"))
