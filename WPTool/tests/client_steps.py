"""Helpers of the tests of the client (#411): the fake tool, the processes, the requests in the log of a tool.

Not a test file: the test files import it, as `machine_steps`.
"""

from __future__ import annotations

import json
import os
import re
import signal
import sys
import time
from pathlib import Path

FAKE_TOOL = Path(__file__).with_name("fake_tool.py")
WINDOWS = sys.platform == "win32"
# The INFO line of the engine for each request: `id=... command=... params=... status=... code=... duration_ms=...`.
REQUEST_LINE = re.compile(r"INFO wptool\.engine: id=(\S+) command=(\S+) params=(.*) status=(\S+) code=(\S+) duration_ms=")


def fake_command(mode: str, record: Path) -> list[str]:
    """The `command` of a client that starts the fake tool in `mode`; it writes each request line to `record`."""
    return [sys.executable, str(FAKE_TOOL), mode, str(record)]


def recorded(record: Path) -> list[bytes]:
    """The request lines that the fake tool read, as read (with their `\\n`)."""
    if not record.exists():
        return []
    return record.read_bytes().splitlines(keepends=True)


def requests_in_log(log_file: Path) -> list[tuple[str, dict, str]]:
    """(command, params, status) of each request of a tool process, in order, from the INFO lines of its log."""
    out = []
    if not log_file.exists():
        return out
    for line in log_file.read_text(encoding="utf-8", errors="replace").splitlines():
        found = REQUEST_LINE.search(line)
        if found:
            out.append((found.group(2), json.loads(found.group(3)), found.group(4)))
    return out


def wait_for_log(log_file: Path, text: str, timeout: float = 30.0) -> None:
    """Wait until `text` is in the log file (for example `_Wait starts`: the command runs)."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if log_file.exists() and text in log_file.read_text(encoding="utf-8", errors="replace"):
            return
        time.sleep(0.02)
    raise AssertionError(f"{text!r} is not in the log {log_file} after {timeout} s")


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
    except FileNotFoundError:
        return False


def wait_gone(pid: int, timeout: float = 30.0) -> bool:
    """True once the process `pid` has ended, False after `timeout` seconds."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not pid_alive(pid):
            return True
        time.sleep(0.05)
    return False


def kill_pid(pid: int) -> None:
    """End the process `pid` at once, as a crash does (on Windows: TerminateProcess, exit code 15)."""
    os.kill(pid, signal.SIGTERM if WINDOWS else signal.SIGKILL)
