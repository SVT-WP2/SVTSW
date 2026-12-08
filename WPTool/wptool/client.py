"""The Python client of the WP tool (#411, D21): it starts `wptool serve` as a program of its own and talks to it with
the JSON lines of the tool contract (`Documentation/Tools/tool-contract.md`).

    from wptool.client import WpToolClient

    with WpToolClient(config="wptool.yaml") as tool:
        tool.call("Initialize")
        reply = tool.call("RunPTPA", timeout=600)
        if reply["status"] != "Success":
            print(reply["error"])

Only the standard library, and nothing else of `wptool`: importing it is cheap and safe in any script. The tool itself
(YAML, the SENTIO library) runs in its own process, with this Python or from another environment (`command`).

What the client does, and what it does not do:

- It adds no check and changes no request: the tool's checks decide. It never sends a request again by itself, and it
  returns an `Error` reply as the tool wrote it.
- One request at a time (contract rule 3). A request is written only when the tool has answered every earlier one,
  also one whose caller gave up (a timeout, Ctrl+C). So a request never waits in the tool behind a command that still
  runs: when its own timeout ends first, it was not sent at all, and the tool never runs it.
- The tool runs in its own process group: Ctrl+C of the script does not reach it, so that the script's cleanup (for
  example `MoveChuckSeparation`) still runs through it.
- The tool ends on `close()`, at the exit of the script (`atexit`), or at the end of its input when the script dies.
  Each time the tool gives the machine back first (D16).
"""

from __future__ import annotations

import atexit
import codecs
import json
import logging
import os
import signal
import subprocess
import sys
import threading
import time
import uuid
import weakref
from typing import Any, Callable, Mapping

log = logging.getLogger("wptool.client")

# After the signal of close(): how long the tool gets to give the machine back before it is killed.
SIGNAL_WAIT_S = 10.0
# The longest wait in one C call: Ctrl+C reaches the main thread between two of them, also on Windows.
STEP_S = 0.1
# After the process of the tool ended: how long the reader gets for the lines that are still in the pipe.
END_WAIT_S = 2.0
# The flag of a new process group on Windows (subprocess has the name on Windows only).
CREATE_NEW_PROCESS_GROUP = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)


class WpToolError(Exception):
    """An error of the client. `exit_code` is the exit code of the tool, or None when it was not known."""

    def __init__(self, message: str, exit_code: int | None = None):
        super().__init__(message)
        self.exit_code = exit_code


class WpToolStartError(WpToolError):
    """The tool did not start: the program cannot run, it ended before `ready`, or `ready` did not come in time."""


class WpToolEnded(WpToolError):
    """The tool has ended (before a call, or while it waited)."""


class WpToolNotSent(TimeoutError):
    """The timeout of a call ended before its request was written: the tool still ran an earlier request. The tool never
    runs this one."""


class _Request:
    """One request in flight. The reader thread gives it its reply, or None when the tool ended first."""

    __slots__ = ("id", "command", "started", "written", "abandoned", "finished", "reply", "_done")

    def __init__(self, request_id: str | None, command: str):
        self.id = request_id
        self.command = command
        self.started = False  # the write of its line has started: bytes of it may be in the pipe
        self.written = False  # its whole line is in the pipe
        self.abandoned = False  # its caller gave up (a timeout, Ctrl+C): its reply is dropped
        self.finished = False
        self.reply: dict | None = None
        # Held until the reply comes. Not a threading.Event: its wait runs Python code of threading.Condition, where
        # Ctrl+C can break its lock (#407). `finished` decides; the lock only wakes the waiter.
        self._done = threading.Lock()
        self._done.acquire()

    def finish(self, reply: dict | None) -> None:
        if self.finished:
            return
        self.reply = reply
        self.finished = True
        try:
            self._done.release()
        except RuntimeError:
            pass

    def wait(self, seconds: float) -> bool:
        """Wait at most `seconds` (one C call); true when the request is finished."""
        if not self.finished and self._done.acquire(timeout=max(0.0, seconds)):
            self._done.release()
        return self.finished


class WpToolClient:
    """Starts `wptool serve` and sends it one request at a time.

    - `config`: the config file of the tool (`--config`); a relative path is relative to `cwd`, when given.
    - `mock`: the simulator instead of a machine (`--mock`).
    - `command`: the program as a list, for example `["/opt/wptool-venv/bin/wptool", "serve"]` (the tool from another
      virtual environment); by default `[sys.executable, "-m", "wptool", "serve"]`. The options are added after it.
    - `cwd`, `env`: the working directory and the environment of the tool (`subprocess.Popen`: `env` replaces the
      environment).
    - `log_level`: the level of the tool's log on its error output (`--log-level`); its log file always gets DEBUG.
    - `stderr`: where the error output of the tool goes: inherited when None (the tool's log lines appear in the
      script's error output); a file object or a file descriptor (`subprocess.DEVNULL` too); or any object with
      `write()`, which gets the text from a thread of the client. The client always reads the pipe, so that a full pipe
      never blocks the tool (it writes a log line per request).
    - `start_timeout`: how long to wait for the `ready` event.
    - `on_event`: a function that gets every event (`ready`, `status`, `progress`) as a dict, in the reader thread of
      the client. It must return quickly and must not call `call()` (the reader thread would wait for itself); an
      exception in it is logged.
    """

    def __init__(
        self,
        config: str | os.PathLike | None = None,
        *,
        mock: bool = False,
        command: list[str] | None = None,
        cwd: str | os.PathLike | None = None,
        env: Mapping[str, str] | None = None,
        log_level: str = "INFO",
        stderr: Any = None,
        start_timeout: float = 30.0,
        on_event: Callable[[dict], None] | None = None,
    ):
        if isinstance(command, (str, bytes)):
            raise TypeError('command is a list of words, for example ["/opt/wptool-venv/bin/wptool", "serve"], not a text')
        args = list(command) if command is not None else [sys.executable, "-m", "wptool", "serve"]
        if config is not None:
            args += ["--config", os.fspath(config)]
        if mock:
            args.append("--mock")
        args += ["--log-level", str(log_level)]
        self.args = args
        self._on_event = on_event
        self._status: dict | None = None
        self._lock = threading.Lock()  # the request in flight and the end of the output
        self._write_lock = threading.Lock()  # the standard input of the tool
        self._close_lock = threading.Lock()
        self._inflight: _Request | None = None
        self._eof = False
        self._closed = False
        self._exit_code: int | None = None
        self._ready = _Request(None, "ready")
        self._reader: threading.Thread | None = None
        self._pump: threading.Thread | None = None
        error_output, copy_to = _error_output(stderr)
        try:
            self._proc = subprocess.Popen(
                args,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=error_output,
                cwd=cwd,
                env=None if env is None else dict(env),
                bufsize=0,  # raw pipes: one system call per read and write, no buffer lock in the reader thread
                **_own_process_group(),
            )
        except OSError as e:
            raise WpToolStartError(f"Cannot start the WP tool ({' '.join(args)}): {e}") from e
        try:
            self._reader = threading.Thread(target=self._read_output, name="wptool-client-output", daemon=True)
            self._reader.start()
            if copy_to is not None:
                self._pump = threading.Thread(
                    target=_copy_error_output, args=(self._proc.stderr, copy_to), name="wptool-client-errors", daemon=True
                )
                self._pump.start()
            self._at_exit = _close_at_exit(self)
            atexit.register(self._at_exit)
            failure = self._wait_ready(start_timeout)
        except BaseException:
            self._end_start()
            raise
        if failure is not None:
            code = self._end_start()
            raise WpToolStartError(f"{failure} (exit code {code})", code)
        ready = self._ready.reply or {}
        log.info("WP tool ready: %s %s (tool contract %s), process %s", ready.get("tool"), ready.get("version"),
                 ready.get("contract"), self._proc.pid)

    # ------------------------------------------------------------------ the public interface

    @property
    def status(self) -> dict | None:
        """The data of the last `status` event that the client has read: the connection only (D10). None before the
        first one."""
        return self._status

    @property
    def alive(self) -> bool:
        """True while the tool runs and the client is not closed."""
        return not self._closed and not self._eof and self._proc.poll() is None

    def call(self, command: str, params: Mapping[str, Any] | None = None, timeout: float | None = None) -> dict:
        """Send one request and return its reply as the tool wrote it: `{id, status, data}` or `{id, status, error}`.

        An `Error` reply is returned, not raised. `timeout=None` waits until the reply comes (the tool itself waits at
        most 900 s for an answer of SENTIO). Otherwise there are two waits, each of at most `timeout` seconds, so a
        call can take up to twice its timeout:

        - while the tool still runs an earlier request (one whose caller gave up), the request is not written. When
          `timeout` seconds pass first: `WpToolNotSent` (a `TimeoutError`), and the tool never runs this request.
        - once written, the reply has `timeout` seconds from the write on. When they pass first: `TimeoutError`, and
          the tool still runs the command. Its reply comes later and is dropped (logged as a warning). The tool runs
          one request at a time, so the client writes the next request only when that late reply has come.

        Ctrl+C while a call waits raises `KeyboardInterrupt` and leaves the request as a timeout does. `WpToolEnded`
        when the tool ended before the call or while it waited. `TypeError` or `ValueError` for a request that is not
        JSON (NaN, a key that is not a text): nothing is sent then.
        """
        if self._reader is not None and threading.current_thread() is self._reader:
            raise RuntimeError("call() from on_event would wait for ever: on_event runs in the thread that reads the replies")
        request_id = uuid.uuid4().hex
        line = _request_line(request_id, command, params)
        request = _Request(request_id, command)
        # Two waits, each at most `timeout`: behind an earlier request, then for the reply from the write on.
        self._send(request, line, None if timeout is None else time.monotonic() + timeout, timeout)
        deadline = None if timeout is None else time.monotonic() + timeout
        try:
            self._wait(request, deadline, timeout)
        except BaseException:
            # A timeout, Ctrl+C or a signal: the tool still runs the request. Its reply is dropped when it comes.
            request.abandoned = True
            raise
        if request.reply is None:
            raise self._ended()
        log.debug("<- %s %s %s", request.id, command, request.reply.get("status"))
        return request.reply

    def close(self, timeout: float = 30.0) -> int | None:
        """End the tool and return its exit code. The tool gives the machine back and closes the connection first.

        `Shutdown`, then the end of its input, within `timeout` seconds; when the tool still runs a request, only the
        end of its input (a Shutdown would be read after it anyway). A tool that still runs then (a long command,
        or one that waits for SENTIO) gets SIGTERM on Linux, or `CTRL_BREAK_EVENT` on Windows, so that it gives the
        machine back itself; only `SIGNAL_WAIT_S` (10 s) later is it killed, and SENTIO may then stay in remote mode.
        On Windows `CTRL_BREAK_EVENT` needs a console that the script and the tool share: from a script without one (a
        service, `pythonw`) a tool still in a command is killed. None when the tool still ran after the kill.
        Calling it twice gives the same exit code, and a tool that has ended already is fine.
        """
        if self._reader is not None and threading.current_thread() is self._reader:
            raise RuntimeError("close() from on_event would wait for ever: on_event runs in the thread that reads the replies")
        with self._close_lock:
            if self._closed:
                return self._exit_code
            code = self._stop(timeout)
            self._exit_code = code
            self._closed = True
            atexit.unregister(self._at_exit)
            return code

    def __enter__(self) -> WpToolClient:
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    # ------------------------------------------------------------------ requests

    def _send(self, request: _Request, line: bytes, deadline: float | None, timeout: float | None) -> None:
        """Write the request once no other is in flight; it is then in flight, until its reply.

        An exception (`WpToolNotSent`, `WpToolEnded`, Ctrl+C):

        - before the write started: nothing is left in flight, so that no later call waits for a reply that never
          comes;
        - once the write started (in it, or just after it): the tool has the line or a part of it, so the request stays
          in flight, abandoned. Every later call is written only after its reply (or after the 400 without `id` of a
          broken line, which `_write` ends), and `WpToolNotSent` covers the time behind it.
        """
        try:
            self._claim(request, deadline, timeout)
            self._write(request, line)
        except BaseException:
            if request.started:
                request.abandoned = True
            else:
                self._clear(request)
            raise
        log.debug("-> %s %s", request.id, request.command)

    def _claim(self, request: _Request, deadline: float | None, timeout: float | None) -> None:
        """Make `request` the one in flight, once no other is. `WpToolNotSent` after the deadline."""
        while True:
            with self._lock:
                ended = self._eof or self._closed
                busy = self._inflight
                if not ended and busy is None:
                    self._inflight = request
                    return
            if ended:
                raise self._ended()
            # The tool still runs an earlier request (one whose caller gave up, or a call of another thread): this one
            # is written after its reply, so that it never waits in the tool behind it.
            try:
                self._wait(busy, deadline, timeout)
            except TimeoutError:
                raise WpToolNotSent(
                    f"{request.command} was not sent: the WP tool still runs {busy.command} (an earlier request, id "
                    f"{busy.id}), and {timeout} s have passed"
                ) from None

    def _write(self, request: _Request, line: bytes) -> None:
        try:
            if self._proc.poll() is not None:
                raise BrokenPipeError("the process of the tool has ended")
            with self._write_lock:
                if self._proc.stdin.closed:
                    raise BrokenPipeError("the input of the tool is closed: close() has run")
                try:
                    _write_all(self._proc.stdin, line, request)
                except BaseException:
                    if request.started:
                        # Cut off in the middle of the line (or just after it): end it, best effort, so that the tool
                        # reads it as one line and the next request's line stays whole. A broken line gets a 400
                        # without id, which goes to this request; after a whole line it is a blank line, skipped.
                        try:
                            self._proc.stdin.write(b"\n")
                        except (OSError, ValueError):
                            pass
                    raise
                request.written = True
        except OSError:
            raise self._ended() from None

    def _clear(self, request: _Request) -> None:
        with self._lock:
            if self._inflight is request:
                self._inflight = None

    def _wait(self, request: _Request, deadline: float | None, timeout: float | None) -> None:
        """Wait until `request` is finished (its reply, or the end of the tool). `TimeoutError` after the deadline."""
        process_ended_at = None
        while True:
            step = STEP_S if deadline is None else min(STEP_S, deadline - time.monotonic())
            if request.wait(step):
                return
            now = time.monotonic()
            if self._proc.poll() is not None:
                # The process ended: the reader still reads what is in the pipe, then its end. When the end does not
                # come (a child of the tool keeps the pipe open), the tool counts as ended.
                if process_ended_at is None:
                    process_ended_at = now
                elif now - process_ended_at > END_WAIT_S:
                    raise self._ended()
            if deadline is not None and now >= deadline:
                if request.finished:
                    return
                raise TimeoutError(
                    f"No reply to {request.command} within {timeout} s: the WP tool still runs it; the next request "
                    "is sent after its reply"
                )

    def _ended(self) -> WpToolEnded:
        code = self._wait_process(time.monotonic() + END_WAIT_S)
        return WpToolEnded(f"The WP tool has ended (exit code {code})", code)

    # ------------------------------------------------------------------ the reader thread

    def _read_output(self) -> None:
        """Read the standard output of the tool line by line, until its end."""
        stream = self._proc.stdout
        pending = b""
        try:
            while True:
                chunk = stream.read(65536)
                if not chunk:
                    break
                pending += chunk
                while True:
                    end = pending.find(b"\n")
                    if end < 0:
                        break
                    line, pending = pending[:end], pending[end + 1:]
                    self._take_line(line)
        except Exception:
            log.exception("Cannot read the output of the WP tool: it counts as its end")
        finally:
            if pending.strip():
                self._take_line(pending)
            with self._lock:
                self._eof = True
                request, self._inflight = self._inflight, None
            if request is not None:
                request.finish(None)
            self._ready.finish(None)

    def _take_line(self, raw: bytes) -> None:
        # A line that cannot be taken is dropped: the reader must go on, or every later reply would be lost.
        try:
            self._read_line(raw)
        except Exception:
            log.exception("Cannot take a line of the WP tool, dropped: %s", _short(raw.decode("utf-8", "replace")))

    def _read_line(self, raw: bytes) -> None:
        text = raw.decode("utf-8", "replace").rstrip("\r")
        if not text.strip():
            return
        try:
            message = json.loads(text)
        except ValueError:
            log.error("A line of the WP tool that is not JSON, dropped: %s", _short(text))
            return
        if not isinstance(message, dict):
            log.error("A line of the WP tool that is not a JSON object, dropped: %s", _short(text))
        elif "event" in message:
            self._take_event(message)
        elif message.get("status") in ("Success", "Error"):
            self._take_reply(message)
        else:
            log.error("A line of the WP tool that is neither an event nor a reply, dropped: %s", _short(text))

    def _take_event(self, event: dict) -> None:
        kind = event.get("event")
        if kind == "ready":
            self._ready.finish(event)
        elif kind == "status":
            data = event.get("data")
            self._status = data if isinstance(data, dict) else None
        if self._on_event is not None:
            try:
                self._on_event(event)
            except Exception:
                log.exception("on_event failed for the %s event", kind)

    def _take_reply(self, reply: dict) -> None:
        request_id = reply.get("id")
        with self._lock:
            request = self._inflight
            # A reply without id is the tool's answer to a line that it could not read (contract rule 5). Only one
            # request is in flight, so it is the answer to that one: the tool does not run it.
            if request is not None and (request_id == request.id or request_id is None):
                self._inflight = None
            else:
                request = None
        if request is None:
            log.error("A reply of the WP tool to no request in flight, dropped: %s", _short(json.dumps(reply)))
            return
        if request_id is None:
            log.error("The WP tool could not read the request %s (%s): %s", request.id, request.command, reply.get("error"))
        if request.abandoned:
            data = reply.get("data")
            what = reply.get("error") or (data.get("message") if isinstance(data, dict) else data)
            log.warning("The late reply to %s (id %s), whose caller gave up, is dropped: %s %s", request.command,
                        request.id, reply.get("status"), _short(str(what)))
        request.finish(reply)

    def _wait_ready(self, start_timeout: float) -> str | None:
        """None once `ready` came, else why the start failed."""
        deadline = time.monotonic() + start_timeout
        while not self._ready.wait(min(STEP_S, deadline - time.monotonic())):
            if self._proc.poll() is not None and self._eof:
                break
            if time.monotonic() >= deadline:
                return f"The WP tool was not ready within {start_timeout} s"
        if self._ready.reply is None:
            return "The WP tool ended before it was ready"
        return None

    def _end_start(self) -> int | None:
        """A start that failed: the tool is not connected yet (it connects only on Initialize), so it is killed."""
        if self._proc.poll() is None:
            self._kill()
        code = self._wait_process(time.monotonic() + SIGNAL_WAIT_S)
        self._close_input()
        self._closed = True
        self._exit_code = code
        at_exit = getattr(self, "_at_exit", None)
        if at_exit is not None:
            atexit.unregister(at_exit)
        return code

    # ------------------------------------------------------------------ the end of the tool

    def _stop(self, timeout: float) -> int | None:
        deadline = time.monotonic() + timeout
        with self._lock:
            busy = self._inflight
        if busy is not None:
            # A Shutdown would be read only after that command: the end of the input says the same (contract rule 7),
            # and the tool ends after the command, with no reply.
            log.info("The WP tool still runs %s: its input is closed, so that it ends after it", busy.command)
        elif self.alive:
            try:
                reply = self.call("Shutdown", timeout=max(0.0, timeout))
                if reply.get("status") != "Success":
                    log.warning("Shutdown of the WP tool: %s", reply.get("error"))
            except TimeoutError as e:
                log.warning("Shutdown of the WP tool: %s", e)
            except WpToolEnded:
                pass
        self._close_input()
        ended, code = self._wait_end(deadline)
        if not ended:
            name = "CTRL_BREAK_EVENT" if _windows() else "SIGTERM"
            log.warning("The WP tool did not end within %s s: %s to it, so that it gives the machine back and ends", timeout, name)
            self._signal()
            ended, code = self._wait_end(time.monotonic() + SIGNAL_WAIT_S)
        if not ended:
            log.warning(
                "The WP tool did not end %s s after the signal: it is killed. SENTIO may be left in remote mode: give it "
                "back on its own screen (local mode)", SIGNAL_WAIT_S
            )
            self._kill()
            ended, code = self._wait_end(time.monotonic() + SIGNAL_WAIT_S)
        for thread in (self._reader, self._pump):
            if thread is not None:
                thread.join(timeout=END_WAIT_S)
        log.info("WP tool ended, exit code %s", code)
        return code

    def _close_input(self) -> None:
        with self._write_lock:
            try:
                self._proc.stdin.close()
            except OSError:
                pass

    def _wait_end(self, deadline: float) -> tuple[bool, int | None]:
        """Wait until the tool has ended, at most until `deadline`: (ended, the exit code of the program).

        On Linux the tool has ended when its whole process group has: a `command` that does not `exec` the tool (a
        shell around it) can end before the tool behind it.
        """
        code = self._wait_process(deadline)
        if code is None:
            return False, None
        while self._group_alive():
            if time.monotonic() >= deadline:
                return False, code
            time.sleep(0.05)
        return True, code

    def _group_alive(self) -> bool:
        """Linux: a process of the tool's process group still runs. Windows: not known (False)."""
        if _windows():
            return False
        try:
            os.killpg(self._proc.pid, 0)
        except OSError:
            return False
        return True

    def _wait_process(self, deadline: float) -> int | None:
        """The exit code, or None when the tool still runs at the deadline."""
        try:
            return self._proc.wait(timeout=max(0.0, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            return None

    def _signal(self) -> None:
        """SIGTERM to the process group of the tool (Linux), or CTRL_BREAK_EVENT to it (Windows): SIGBREAK there."""
        try:
            if _windows():
                os.kill(self._proc.pid, signal.CTRL_BREAK_EVENT)
            else:
                os.killpg(self._proc.pid, signal.SIGTERM)
        except OSError as e:
            log.warning("Cannot send the signal to the WP tool: %s", e)

    def _kill(self) -> None:
        """Kill the tool with every process of its group (Linux: SIGKILL to the group) or its tree (Windows:
        `taskkill /F /T`, then `Popen.kill()`). A `command` that starts the tool as a child and does not end it with
        itself (`sh -c`, `cmd /c`) would otherwise leave the tool running; the `python.exe` of a venv and `wptool.exe`
        end their child with them."""
        if _windows():
            try:
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(self._proc.pid)],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=SIGNAL_WAIT_S,
                )
            except (OSError, subprocess.SubprocessError) as e:
                log.warning("taskkill of the WP tool failed: %s", e)
        else:
            try:
                os.killpg(self._proc.pid, signal.SIGKILL)
            except OSError:
                pass
        try:
            self._proc.kill()
        except OSError:
            pass

    def _close_at_exit(self) -> None:
        if not self._closed:
            log.info("The script ends without close(): the WP tool is closed now")
            self.close()


def _close_at_exit(client: WpToolClient) -> Callable[[], None]:
    """The `atexit` function of one client, with a weak reference to it."""
    ref = weakref.ref(client)

    def close_at_exit() -> None:
        found = ref()
        if found is not None:
            found._close_at_exit()

    return close_at_exit


def _windows() -> bool:
    return sys.platform == "win32"


def _own_process_group() -> dict:
    """The options of Popen that start the tool in its own process group, so that Ctrl+C reaches only the script."""
    if _windows():
        return {"creationflags": CREATE_NEW_PROCESS_GROUP}
    return {"start_new_session": True}


def _request_line(request_id: str, command: str, params: Mapping[str, Any] | None) -> bytes:
    """The line of a request: ASCII JSON and `\\n`. A request that the tool could not read is refused here."""
    if not isinstance(command, str) or not command:
        raise TypeError(f"The command must be a text that is not empty, not {command!r}")
    if params is None:
        params = {}
    elif isinstance(params, Mapping):
        params = dict(params)
    else:
        raise TypeError(f"The params of {command} must be a mapping or None, not {type(params).__name__}")
    for key in params:
        if not isinstance(key, str):
            raise TypeError(f"The params of {command}: the key {key!r} is not a text")
    try:
        text = json.dumps({"id": request_id, "command": command, "params": params}, allow_nan=False)
    except ValueError as e:
        raise ValueError(f"The params of {command} are not JSON: {e}") from None
    return text.encode("ascii") + b"\n"


def _write_all(stream, data: bytes, request: _Request) -> None:
    """Write all of `data`. `request.started` is set right before each write, with no call of Python code between: a
    Ctrl+C (raised between two steps of Python code) before it means that no byte went out, and after it that bytes may
    have gone out."""
    view = memoryview(data)
    while view:
        request.started = True
        written = stream.write(view)
        view = view[written:]


def _error_output(stderr: Any) -> tuple[Any, Any]:
    """(what Popen gets as stderr, the object to copy the error output to, or None)."""
    if stderr is None:
        return None, None
    if isinstance(stderr, int) and not isinstance(stderr, bool):
        if stderr in (subprocess.PIPE, subprocess.STDOUT):
            raise ValueError("stderr: not PIPE or STDOUT (the standard output carries only the protocol lines)")
        return stderr, None
    try:
        stderr.fileno()
        return stderr, None
    except (AttributeError, OSError, ValueError):
        pass
    if callable(getattr(stderr, "write", None)):
        return subprocess.PIPE, stderr
    raise TypeError(f"stderr must be None, a file or an object with write(), not {type(stderr).__name__}")


def _copy_error_output(pipe, target) -> None:
    """The thread that reads the error output of the tool and writes it to `target`, until its end.

    It keeps reading when `target` fails, so that a full pipe never blocks the tool.
    """
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    failed = False
    while True:
        try:
            chunk = pipe.read(65536)
        except (OSError, ValueError):
            return
        if not chunk:
            return
        if failed:
            continue
        try:
            text = decoder.decode(chunk)
            try:
                target.write(text)
            except TypeError:
                target.write(chunk)
            flush = getattr(target, "flush", None)
            if flush is not None:
                flush()
        except Exception:
            failed = True
            log.exception("Cannot write the error output of the WP tool: the rest of it is dropped")


def _short(text: str, limit: int = 300) -> str:
    return text if len(text) <= limit else text[:limit] + "..."
