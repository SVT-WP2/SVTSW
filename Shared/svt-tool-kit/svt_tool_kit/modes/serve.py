"""serve: the JSON mode of the tool contract. One JSON line in, one JSON line out.

1. At start: the reader thread, then the `ready` event, then a `status` event (none when the snapshot hook of the tool
   fails: it is logged, and serve goes on).
2. The reader thread puts each line of the standard input in a `LineBox`; the main thread waits for it with a
   timeout of 0.5 s. On Windows a signal or Ctrl+C reaches Python only while the main thread runs Python code, not
   while it blocks on a pipe (`svt_tool_kit.signals` installs the handlers of SIGTERM, SIGHUP and SIGBREAK). The wait
   takes no lock in Python code, so that Ctrl+C or a signal at any moment after `ready` ends serve with its exit code
   (see `LineBox`).
3. Each line is one request: run through the engine, the reply line, then the `status` event if the state changed.
   A blank line is skipped without a reply; a UTF-8 BOM at the start of the input is dropped.
   A control line (`{"control": "abort", "id": "7"}`, contract rule 8) is not a request: the reader thread gives it
   to the `AbortGate` of the engine at once, also while a request runs, and it gets no reply.
4. Shutdown: its reply, then exit code 0. The end of the input: the Shutdown path without a reply, exit code 0.
   The end of the input does not abort: the running command, interruptible or not, runs to its end and replies
   first, and the requests that wait behind it run in their order.
   Ctrl+C: the Shutdown path without a reply, exit code 130. A signal: the same, exit code 128 + its number. No
   `status` event after the reply of Shutdown. A line that cannot be written (the host died during a command, the
   pipe is broken): the Shutdown path, one log line, exit code 1.
5. With `--abort-at-end-of-input` (a host starts its tools with it, so that a tool whose host died stops its test),
   the end of the input aborts: the running command is asked to stop, as by a control line without an id, when it is
   `interruptible` (a test stops at its next abort point, its clean-up runs, `result.json` and the reply say
   `CANCELLED`); a command that is not interruptible runs to its end. Its one reply is written, and the requests that
   still wait in the box are not run: one log line each, no reply (nobody reads it). Then the end as in 4: exit code
   0, or 1 when the reply cannot be written because the host died. Ctrl+C and the signals do not change. See
   `serve()` for how this holds against every order of the two threads.

The standard output carries only these lines (contract rule 4): the caller points `sys.stdout` to the error output.
"""

from __future__ import annotations

import collections
import json
import threading
from typing import TYPE_CHECKING, BinaryIO, Callable

from svt_tool_kit.abort import AbortGate
from svt_tool_kit.config import ToolConfig
from svt_tool_kit.data import DuplicateKeyError, loads_json
from svt_tool_kit.engine import Engine, Request
from svt_tool_kit.events import JsonLineSink
from svt_tool_kit.modes import CTRL_C_TEXT, OutputClosed, ProtocolWriter, log, to_null
from svt_tool_kit.replies import BAD_REQUEST, Reply

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

REQUEST_FIELDS = ("id", "command", "params", "context")
CONTROL_FIELDS = ("control", "id")
CONTROLS = ("abort",)
# The reader thread parses a line only when it has these bytes, so that a request is not parsed twice.
CONTROL_KEY = b'"control"'
_SHOWN = 200
WAIT_S = 0.5
BOM = b"\xef\xbb\xbf"
_EOF = object()
_NOTHING = object()


class LineBox:
    """The lines from the reader thread to the main thread, and the end marker.

    Not a `queue.Queue`: its wait runs Python code of `threading.Condition` between the release and the take-back of
    its lock, and a KeyboardInterrupt (Ctrl+C) or a signal handler's exception raised there leaves the lock released,
    so that the `with` around it fails with "RuntimeError: release unlocked lock", and the tool ended with exit code 1
    instead of 130 (rarely, under load). Here the lines are in a deque (thread-safe, in C), and the main thread waits
    in one C call, `Lock.acquire(timeout)`, which a signal interrupts cleanly: no lock state of Python code to break.
    """

    def __init__(self):
        self._lines: collections.deque = collections.deque()
        # Released when a line came: "look into the deque". Held otherwise.
        self._news = threading.Lock()
        self._news.acquire()

    def put(self, line) -> None:
        """The reader thread: one line (bytes), or the end marker."""
        self._lines.append(line)
        try:
            self._news.release()
        except RuntimeError:
            pass  # already released: the main thread has not looked yet

    def get(self, timeout: float):
        """The main thread: the next line, or `_NOTHING` after `timeout` seconds without one."""
        if not self._lines:
            self._news.acquire(timeout=timeout)
        return self._lines.popleft() if self._lines else _NOTHING

    def __len__(self) -> int:
        return len(self._lines)


class ServeWriter(ProtocolWriter):
    """The protocol writer of serve: after a failed write (a broken pipe) every reply and event is `OutputClosed`,
    except a `progress` event, which is dropped: the command runs to its end, as after the end of the input."""

    def __init__(self, stream: BinaryIO):
        super().__init__(stream)
        self.broken: str | None = None

    def write(self, obj: dict) -> None:
        if self.broken is None:
            try:
                super().write(obj)
                return
            except OSError as e:
                self.broken = str(e) or type(e).__name__
        if obj.get("event") == "progress":
            return
        raise OutputClosed(self.broken)


def serve(
    tool: Tool, config: ToolConfig, stdin: BinaryIO, stdout: BinaryIO, *, abort_at_end_of_input: bool = False
) -> int:
    """Serve requests from the binary stream `stdin`, write the protocol lines on `stdout`. Returns the exit code.

    `abort_at_end_of_input` (`--abort-at-end-of-input`): the end of the input aborts the running request, and the
    requests that wait are not run. The reader thread tells the gate (`gate.abort_all()`) after the last line, and
    puts the end marker into the box after that. Then two parts make it hold against every order of the two threads,
    and each is needed:

    - The main thread runs no request that it takes from the box once the gate was told (`gate.all_aborted`). Without
      this check, the gate alone would start every request that waits: a test would make its folder, start, stop at
      its first abort point and write `result.json`, and a command that is not interruptible would run to its end.
    - The gate asks every interruptible request that starts after `abort_all()` to stop at its start. Without this,
      the check alone leaves a gap: the main thread takes a line and checks before the gate is told, the reader thread
      tells the gate while nothing runs (so nothing is asked to stop), and then the request starts and runs to its
      end, a test that nobody watches. The lock of the gate orders `abort_all()` and `start()`: whichever comes first,
      an interruptible request is asked to stop. A command that is not interruptible runs to its end either way, as
      the one that runs when the input ends.
    """
    writer = ServeWriter(stdout)
    gate = AbortGate()
    engine = Engine(tool, settings=config.settings, mock=config.mock, events=JsonLineSink(writer.write), gate=gate)
    lines = LineBox()
    reader = threading.Thread(
        target=read_lines,
        args=(chunk_reader(stdin), lines, gate),
        kwargs={"abort_at_end": abort_at_end_of_input},
        name=f"{tool.command_name}-stdin",
        daemon=True,
    )
    try:
        # The reader first: Thread.start() waits on a threading.Event, which has the same weakness as a queue (see
        # LineBox). Before ready, the host has no reason to send Ctrl+C.
        reader.start()
        engine.events.ready(tool.name, tool.version, tool.profiles)
        # Through the engine: a snapshot hook that fails is logged, and serve goes on without this status event (as
        # after a request), instead of ending with exit code 1 right after ready.
        state = engine.snapshot()
        if state is not None:
            engine.events.status(state)
        while True:
            raw = lines.get(WAIT_S)
            if raw is _NOTHING:
                continue
            if raw is _EOF:
                log.info("The end of the input: the tool ends")
                return 0
            if not raw.strip():
                # A blank line is not a request, and gets no reply: a host that pairs the replies by their order
                # would take a reply to it for the reply of its next request.
                continue
            request, error = parse_request(raw)
            if abort_at_end_of_input and gate.all_aborted:
                # The input has ended, and this line waited in the box: it is not run, and gets no reply (nobody
                # reads it). See the docstring: the gate covers a line that was taken just before this check.
                _not_run(request, error)
                continue
            if request is None:
                # Contract rule 5: a line that the tool cannot read gets an Error 400 reply without an id.
                writer.write_reply(Reply.failure(None, BAD_REQUEST, error))
                continue
            engine.execute(request, on_reply=writer.write_reply)
            if engine.stopped:
                return 0
    except KeyboardInterrupt:
        log.warning(CTRL_C_TEXT)
        return 130
    except OutputClosed as e:
        # As the end of the input (the host has gone), but the tool could not write a line: exit code 1.
        log.warning("The output of the tool cannot be written (%s): the host has gone; the tool ends", e)
        to_null(stdout)
        return 1
    finally:
        # The Shutdown path, also after Ctrl+C or a signal at the start of shutdown() (see Engine.shutdown). Not in a
        # helper function: its start would be a check point outside the try. The first interrupt is raised after it.
        first = None
        while not engine.stopped:
            try:
                engine.shutdown()
            except BaseException as e:
                first = first or e
        if first is not None:
            raise first


def _not_run(request: Request | None, error: str | None) -> None:
    """The one log line of a line that waited in the box when the input ended (`--abort-at-end-of-input`)."""
    if request is None:
        log.warning("The end of the input: a line that waited is dropped without its reply (%s)", error)
        return
    what = "a request without an id" if request.id is None else f"request {request.id}"
    log.warning("The end of the input: %s (%s) waited; it is not run, and gets no reply", what, request.command)


def chunk_reader(stream: BinaryIO) -> Callable[[], bytes]:
    """A function that reads the next bytes that are there (b"" at the end).

    It reads the raw stream when there is one, not the buffered one: a daemon thread that blocks inside the buffered
    stdin holds its lock, and Python can then fail at exit ("could not acquire lock ... at interpreter shutdown").
    """
    raw = getattr(stream, "raw", None)
    if raw is not None:
        return lambda: raw.read(65536) or b""
    return lambda: stream.read1(65536)


def read_lines(
    read_chunk: Callable[[], bytes], lines: LineBox, gate: AbortGate | None = None, *, abort_at_end: bool = False
) -> None:
    """The reader thread: each line (without its `\\n`) in the box, then the end marker.

    A UTF-8 BOM at the start of the input is dropped (a host on Windows may write one). With a `gate`, a control line
    goes to the gate at once and not into the box (`control_line`): the main thread may be running a command. With
    `abort_at_end` (`--abort-at-end-of-input`), the end of the input goes to the gate (`abort_all`) after the last
    line, and before the end marker (see `serve`).
    """
    pending = b""
    start = True
    try:
        while True:
            chunk = read_chunk()
            if not chunk:
                break
            pending += chunk
            if start:
                if len(pending) < len(BOM) and BOM.startswith(pending):
                    continue  # wait for the rest of a BOM
                if pending.startswith(BOM):
                    pending = pending[len(BOM):]
                start = False
            while True:
                end = pending.find(b"\n")
                if end < 0:
                    break
                _deliver(pending[:end], lines, gate)
                pending = pending[end + 1:]
    except Exception:
        log.exception("Cannot read the standard input: it counts as its end")
    finally:
        # Each step in its own try, so that a fault of one does not skip the next: the last line, then the gate, then
        # the end marker. First the gate, then the end marker: a line that the main thread takes from the box after
        # the marker is there must find the gate told (see serve).
        try:
            if pending:
                _deliver(pending, lines, gate)
        finally:
            try:
                if abort_at_end and gate is not None:
                    gate.abort_all()
            finally:
                lines.put(_EOF)


def _deliver(raw: bytes, lines: LineBox, gate: AbortGate | None) -> None:
    if gate is not None and CONTROL_KEY in raw:
        try:
            if control_line(raw, gate):
                return
        except Exception:
            # Never lose a line, and never end the reader thread, for a fault here: the main thread reads it.
            log.exception("Cannot check whether a line is a control line")
    lines.put(raw)


def control_line(raw: bytes, gate: AbortGate) -> bool:
    """True when `raw` is a control line (a JSON object with the key `control`): it was handled, and it gets no reply.

    A good one goes to `gate.request_abort(id)`. A wrong one (another value of `control`, another field, an id that is
    not a text, or not strict JSON) is dropped with a WARNING log line: a reply without an id in the middle of a
    request would be taken for the reply of that request. False for any other line: it is a request, or a line that
    the main thread answers with 400.
    """
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return False
    try:
        obj = loads_json(text)
    except ValueError:
        # A key given twice, NaN: not strict JSON. Still a control line if a plain reading finds the key.
        try:
            loose = json.loads(text)
        except ValueError:
            return False
        if isinstance(loose, dict) and "control" in loose:
            log.warning("A control line that is not strict JSON is dropped: %s", _shown(text))
            return True
        return False
    if not isinstance(obj, dict) or "control" not in obj:
        return False
    problem = control_problem(obj)
    if problem is not None:
        log.warning("A control line is dropped: %s: %s", problem, _shown(text))
        return True
    gate.request_abort(obj.get("id"))
    return True


def control_problem(obj: dict) -> str | None:
    """Why a control line cannot be used, or None."""
    for key in obj:
        if key not in CONTROL_FIELDS:
            return f"unknown field '{key}' (the fields are control and id)"
    if obj["control"] not in CONTROLS:
        return f"unknown control {json.dumps(obj['control'], ensure_ascii=False)} (the control is abort)"
    if "id" in obj and not isinstance(obj["id"], str):
        return "the id of a control line must be a text"
    return None


def _shown(text: str) -> str:
    text = text.strip()
    return text if len(text) <= _SHOWN else text[:_SHOWN] + "..."


def parse_request(raw: bytes) -> tuple[Request | None, str | None]:
    """The request of one line, or None and the reason why it cannot be read."""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return None, "The line is not UTF-8"
    try:
        obj = loads_json(text)
    except DuplicateKeyError as e:
        # As a key given twice in a line of the shell, of run or of call.
        return None, e.sentence
    except ValueError as e:
        return None, f"The line is not JSON: {e}"
    if not isinstance(obj, dict):
        return None, "A request is one JSON object"
    for key in obj:
        if key not in REQUEST_FIELDS:
            return None, f"Unknown field '{key}' in the request (the fields are id, command, params and context)"
    command = obj.get("command")
    if not isinstance(command, str) or not command:
        return None, "The request has no command (a text)"
    request_id = obj.get("id")
    if request_id is not None and not isinstance(request_id, str):
        return None, "The id of a request must be a text"
    params = obj.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        return None, "The params of a request must be a JSON object"
    context = obj.get("context")
    if context is not None and not isinstance(context, dict):
        return None, "The context of a request must be a JSON object"
    return Request(id=request_id, command=command, params=params, context=context), None
