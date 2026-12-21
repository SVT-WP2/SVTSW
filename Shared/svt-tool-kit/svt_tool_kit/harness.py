"""Helpers for the tests of a tool made with the kit, and of the kit itself. No pytest needed.

- `run_request(tool, command, params)`: one request through an engine in this process, as `call` runs it: the reply
  and the events.
- `run_test(tool, test_type, test_config=..., setup_config=..., output_dir=...)`: one `RunTest` of a test tool the
  same way, with every `progress` event (the limit of the tool is off by default).
- `ServeSession(argv)`: the tool in `serve` mode as a child process, driven line by line, as a host drives it. It ends
  the tool, and what the tool started, at the end of its `with` block. `abort(id)` writes the control line.

```python
from svt_tool_kit.harness import ServeSession, run_request

reply, events = run_request(tool, "Greet", {"who": "world"})
assert reply.data["message"] == "Hello world."

with ServeSession([sys.executable, "-m", "mytool", "serve", "--no-log-file"]) as session:
    session.wait_ready()
    reply, events = session.request("Greet", {"who": "world"})
    session.request("Shutdown")
    assert session.wait_exit() == 0

with ServeSession([sys.executable, "-m", "dummytool", "serve", "--no-log-file"]) as session:
    session.wait_ready()
    request_id = session.start_request("RunTest", {...})
    assert session.read()["event"] == "progress"      # the test runs
    session.abort(request_id)
    reply = session.read()                             # the progress events that were on the way come first
```
"""

from __future__ import annotations

import itertools
import json
import os
import queue
import signal
import subprocess
import sys
import threading
import time
from typing import TYPE_CHECKING, Any

from svt_tool_kit.config import settings_of
from svt_tool_kit.engine import Engine, Request
from svt_tool_kit.events import MemorySink
from svt_tool_kit.replies import Reply

if TYPE_CHECKING:
    from svt_tool_kit.testtool import TestTool
    from svt_tool_kit.tool import Tool

WINDOWS = sys.platform == "win32"
# The flag of subprocess on Windows (0x200); the constant exists only there.
CREATE_NEW_PROCESS_GROUP = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)
# The bound of the end of a session (`close()`, `kill()`): how long it waits, in all, for the kill, for the tool to end,
# and for the threads that read its output.
END_WAIT_S = 30
_STDERR_TAIL = 3000


def run_request(
    tool: Tool,
    command: str,
    params: dict | None = None,
    *,
    request_id: str | None = None,
    settings: Any = None,
    mock: bool = False,
) -> tuple[Reply, list[dict]]:
    """One request through an engine in this process, then the Shutdown path, as `call` runs it.

    Returns the reply and the events, as the JSON objects of the contract (`progress`, and `status` when the snapshot
    of the tool changed). `settings` is `ctx.settings`; None gives the settings of an empty config (what the tool has
    without `--config`), made with `mock`: a config hook of the form `func(raw, mock)` gets it. `mock` is `ctx.mock`.
    """
    if settings is None:
        settings = settings_of(tool, {}, mock=mock)
    sink = MemorySink()
    engine = Engine(tool, settings=settings, mock=mock, events=sink)
    try:
        reply = engine.execute(Request(id=request_id, command=command, params=dict(params or {})))
    finally:
        engine.shutdown()
    return reply, sink.events


def run_test(
    tool: TestTool,
    test_type: str,
    *,
    test_config: dict | str,
    setup_config: dict | str,
    dut: dict | None = None,
    output_dir: str | os.PathLike,
    meta: dict | None = None,
    mock: bool = False,
    progress_interval_seconds: float = 0,
    settings: Any = None,
    request_id: str | None = None,
) -> tuple[Reply, list[dict]]:
    """One `RunTest` through an engine in this process, then the Shutdown path (`run_request`).

    `dut` defaults to `{"name": "TEST-DUT"}`. `progress_interval_seconds`: the limit of the `progress` events for this
    run, 0 (off) by default, so that a test sees every event; the tool keeps its own limit. `settings`, `mock`: as in
    `run_request`. Returns the reply and the events.
    """
    params: dict = {
        "testType": test_type,
        "testConfig": test_config,
        "setupConfig": setup_config,
        "dut": dut if dut is not None else {"name": "TEST-DUT"},
        "outputDir": os.fspath(output_dir),
    }
    if meta is not None:
        params["meta"] = meta
    kept = tool.progress_interval_seconds
    tool.progress_interval_seconds = progress_interval_seconds
    try:
        return run_request(tool, "RunTest", params, request_id=request_id, settings=settings, mock=mock)
    finally:
        tool.progress_interval_seconds = kept


class ServeSession:
    """A tool in `serve` mode as a child process, with pipes on its three streams. A context manager.

    `argv` is the whole command line, for example `[sys.executable, "-m", "mytool", "serve", "--no-log-file"]`.
    The tool runs in its own process group (Linux: its own session; Windows: a new process group), so that a test can
    send it a signal, and the end of the session can end the tool with everything it started. A thread reads each
    output stream, so that a full pipe never blocks the tool.

    A launcher in front of the tool (a script that starts it) should pass its standard streams on explicitly
    (`stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr`), so that the tool reads and writes the pipes of the
    session on Windows too, where a child started with `close_fds=True` and no stream arguments inherits no handle.
    """

    def __init__(self, argv: list[str], *, cwd: str | os.PathLike | None = None, env: dict | None = None):
        group = {"creationflags": CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
        self._proc = subprocess.Popen(
            list(argv), cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **group
        )
        self._lines: queue.Queue = queue.Queue()
        self._eof = False
        self._stderr = bytearray()
        self._stderr_lock = threading.Lock()
        self._ids = itertools.count(1)
        self._closed = False
        self._threads = [
            threading.Thread(target=self._read_stdout, name="serve-session-stdout", daemon=True),
            threading.Thread(target=self._read_stderr, name="serve-session-stderr", daemon=True),
        ]
        for thread in self._threads:
            thread.start()

    def __enter__(self) -> ServeSession:
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    @property
    def pid(self) -> int:
        """The process id of the child (on Windows the process of a venv's python.exe can be a launcher of the real
        one; the tool then runs in its child)."""
        return self._proc.pid

    # Lines.

    def wait_ready(self, timeout: float = 30) -> dict:
        """The `ready` event, the first line of the tool. Raises `TimeoutError`, `EOFError` when the tool ends first,
        and `ValueError` when the first line is not `ready`."""
        line = self.read(timeout=timeout)
        if line.get("event") != "ready":
            raise ValueError(f"the first line of the tool is not the ready event: {line}")
        return line

    def send(self, obj: dict) -> None:
        """Write one JSON line to the tool (UTF-8, `\\n`)."""
        self.send_raw(_line(obj))

    def send_lines(self, objs: list[dict]) -> None:
        """Write several JSON lines in one write: for example a request and its abort, which the reader thread of the
        tool then sees before the main thread starts the request."""
        self.send_raw(b"".join(_line(obj) for obj in objs))

    def abort(self, request_id: str | None = None) -> None:
        """Write the control line `{"control": "abort", "id": ...}` (without `id` when None). It gets no reply: the
        reply of the aborted request follows as for any request."""
        message: dict = {"control": "abort"}
        if request_id is not None:
            message["id"] = request_id
        self.send(message)

    def send_raw(self, data: bytes) -> None:
        """Write bytes as they are: a line that is not JSON, a blank line, a BOM, a line without its end."""
        self._proc.stdin.write(data)
        self._proc.stdin.flush()

    def read(self, timeout: float = 10) -> dict:
        """The next line of the standard output as an object. Raises `TimeoutError` after `timeout` seconds without a
        line, and `EOFError` at the end of the output."""
        return json.loads(self.read_raw(timeout=timeout).decode("utf-8"))

    def read_raw(self, timeout: float = 10) -> bytes:
        """The next line of the standard output as it came, with its end of line. Raises as `read`."""
        if self._eof:
            raise EOFError(f"the output of the tool has ended{self._stderr_note()}")
        try:
            line = self._lines.get(timeout=timeout)
        except queue.Empty:
            raise TimeoutError(f"no line from the tool in {timeout:g} s{self._stderr_note()}") from None
        if line is None:
            self._eof = True
            # The tool has ended, as a rule: give the reader of its error output a moment, so that the message has
            # the reason.
            self._threads[1].join(timeout=1)
            raise EOFError(f"the output of the tool has ended{self._stderr_note()}")
        return line

    def request(
        self, command: str, params: dict | None = None, *, request_id: str | None = None, timeout: float = 10
    ) -> tuple[dict, list[dict]]:
        """Send a request and read until its reply. Returns the reply and the events before it.

        `request_id`: by default the next number of the session ("1", "2", ...). The events before the reply are the
        `progress` events of this request, and the `status` event of the request before it, if it had one: a `status`
        event follows the reply of its own request. Raises `TimeoutError` when the reply has not come in `timeout`
        seconds, and `ValueError` for a reply of another request.
        """
        request_id = self.start_request(command, params, request_id=request_id)
        deadline = time.monotonic() + timeout
        events = []
        while True:
            line = self.read(timeout=max(0.0, deadline - time.monotonic()))
            if "event" in line:
                events.append(line)
                continue
            if line.get("id") != request_id:
                raise ValueError(f"a reply that is not of the request {request_id}: {line}")
            return line, events

    def start_request(self, command: str, params: dict | None = None, *, request_id: str | None = None) -> str:
        """Send a request and return its id without waiting: `read()` then gives its events and its reply.
        `request_id`: by default the next number of the session ("1", "2", ...)."""
        if request_id is None:
            request_id = str(next(self._ids))
        message: dict = {"id": request_id, "command": command}
        if params is not None:
            message["params"] = params
        self.send(message)
        return request_id

    # The process.

    def close_input(self) -> None:
        """Close the standard input of the tool: the end of the input (contract rule 7)."""
        try:
            self._proc.stdin.close()
        except OSError:
            pass  # the tool has gone: the pipe is broken

    def wait_exit(self, timeout: float = 30) -> int:
        """The exit code of the tool. Raises `TimeoutError` when it still runs after `timeout` seconds."""
        try:
            return self._proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            raise TimeoutError(f"the tool still runs after {timeout:g} s{self._stderr_note()}") from None

    def send_signal(self, sig: int) -> None:
        """Send a signal to the tool. Linux: any signal (`os.kill`), to the direct child. Windows:
        `signal.CTRL_BREAK_EVENT` reaches every process of the new process group of the session, so the tool gets it
        as SIGBREAK also behind a launcher (Ctrl+C cannot be sent to one process there); `signal.SIGTERM` ends only the
        direct child at once (TerminateProcess): behind a launcher (the `python.exe` of a venv) the tool itself goes
        on running."""
        # Popen.send_signal is os.kill on Linux, and on Windows it sends CTRL_BREAK_EVENT and CTRL_C_EVENT with
        # os.kill and turns SIGTERM into terminate(). It sends nothing to a tool that has ended and was waited for.
        self._proc.send_signal(sig)

    def kill(self) -> None:
        """End the tool at once, with everything it started (`_kill_tree`), and wait for it: at most `END_WAIT_S`."""
        _kill_tree(self._proc, time.monotonic() + END_WAIT_S)

    def stderr_text(self) -> str:
        """What the tool wrote to its error output so far (UTF-8; a byte that is not UTF-8 is replaced)."""
        with self._stderr_lock:
            return bytes(self._stderr).decode("utf-8", "replace")

    def close(self) -> None:
        """The end of the session, in at most about `END_WAIT_S` seconds: a tool that still runs is killed, also what
        it started (`_kill_tree`); then the pipes close.

        A process that escaped the kill (it left the process group of the tool on Linux, or its parent ended before
        the kill on Windows) can still hold the output pipes. The thread that reads such a pipe then waits in
        `readline()` with the lock of the stream until that process ends, and closing the stream would wait as long.
        So `close()` closes a stream only when its reader thread has ended, and leaves the others to their daemon
        threads: it never waits longer than its bound.
        """
        if self._closed:
            return
        self._closed = True
        deadline = time.monotonic() + END_WAIT_S
        try:
            _kill_tree(self._proc, deadline)
        finally:
            self.close_input()
            for thread, stream in zip(self._threads, (self._proc.stdout, self._proc.stderr)):
                thread.join(timeout=max(0.0, deadline - time.monotonic()))
                if thread.is_alive():
                    continue
                try:
                    stream.close()
                except OSError:
                    pass

    # The threads.

    def _read_stdout(self) -> None:
        try:
            for line in iter(self._proc.stdout.readline, b""):
                self._lines.put(line)
        except (OSError, ValueError):
            pass  # the pipe was closed by close()
        finally:
            self._lines.put(None)

    def _read_stderr(self) -> None:
        try:
            for chunk in iter(lambda: self._proc.stderr.read1(4096), b""):
                with self._stderr_lock:
                    self._stderr.extend(chunk)
        except (OSError, ValueError):
            pass

    def _stderr_note(self) -> str:
        text = self.stderr_text()
        if not text:
            return ""
        return f"; the error output of the tool ends with:\n{text[-_STDERR_TAIL:]}"


def _line(obj: dict) -> bytes:
    return json.dumps(obj, ensure_ascii=False).encode("utf-8") + b"\n"


def _kill_tree(proc: subprocess.Popen, deadline: float) -> None:
    """End `proc` with every process it started, and wait for it until `deadline` (a time of `time.monotonic()`).

    Linux: SIGKILL to the process group of the tool (its session: `start_new_session`), also when the tool itself has
    ended but was not waited for yet, so that a process that it started and left behind in its group ends too. Not
    after `Popen` waited for it (`wait_exit()`, `poll()`): from then on its process id, which is the id of the group, may
    belong to another process, and the signal could end an unrelated group. A process that made a session of its own is
    not reached. Windows: `taskkill /T /F` on the tree of the direct child, and only while the direct child
    runs: a process whose parent has ended is no longer in the tree, and is not reached. Then `Popen.kill()`. A
    launcher (the `python.exe` of a venv on Windows, `sh -c`) would otherwise leave the tool behind it running.
    """
    if WINDOWS:
        if proc.poll() is None:
            try:
                subprocess.run(
                    ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    timeout=max(0.1, deadline - time.monotonic()),
                )
            except (OSError, subprocess.SubprocessError):
                pass
    elif proc.returncode is None:
        # Not waited for yet (it runs, or it is a zombie): its process id, and so the id of its group, is still its own.
        # Not poll() here: that would wait for it, and free the id before the signal.
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except OSError:
            pass  # no process of the group is left
    try:
        proc.kill()
    except OSError:
        pass
    try:
        proc.wait(timeout=max(0.0, deadline - time.monotonic()))
    except subprocess.TimeoutExpired:
        pass
