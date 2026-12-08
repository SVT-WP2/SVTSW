"""serve: the JSON mode of the tool contract. One JSON line in, one JSON line out.

1. At start: the reader thread, then the `ready` event, then a `status` event.
2. The reader thread puts each line of the standard input in a `LineBox`; the main thread waits for it with a
   timeout of 0.5 s. On Windows a signal or Ctrl+C reaches Python only while the main thread runs Python code, not
   while it blocks on a pipe (`wptool.signals` installs the handlers of SIGTERM, SIGHUP and SIGBREAK). The wait takes
   no lock in Python code, so that Ctrl+C or a signal at any moment after `ready` ends serve with its exit code (see
   `LineBox`).
3. Each line is one request: run through the engine, the reply line, then the `status` event if the state changed.
   A blank line is skipped without a reply; a UTF-8 BOM at the start of the input is dropped.
4. Shutdown: its reply, then exit code 0. The end of the input: the Shutdown path without a reply, exit code 0.
   Ctrl+C: the Shutdown path without a reply, exit code 130. A signal: the same, exit code 128 + its number. No
   `status` event after the reply of Shutdown. A line that cannot be written (the host died during a command, the
   pipe is broken): the Shutdown path, one log line, exit code 1 (#411).

The standard output carries only these lines (contract rule 4): the caller points `sys.stdout` to the error output.
"""

from __future__ import annotations

import collections
import os
import threading
from typing import BinaryIO, Callable

from wptool.config import Config
from wptool.data import DuplicateKeyError, loads_json
from wptool.engine import Engine, Request
from wptool.events import JsonLineSink
from wptool.modes import CTRL_C_TEXT, ProtocolWriter, log
from wptool.replies import BAD_REQUEST, Reply

REQUEST_FIELDS = ("id", "command", "params", "context")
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


class OutputClosed(Exception):
    """The standard output cannot be written: the host has gone (it died during a command)."""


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


def serve(config: Config, stdin: BinaryIO, stdout: BinaryIO) -> int:
    """Serve requests from the binary stream `stdin`, write the protocol lines on `stdout`. Returns the exit code."""
    writer = ServeWriter(stdout)
    engine = Engine(config, events=JsonLineSink(writer.write))
    lines = LineBox()
    reader = threading.Thread(target=read_lines, args=(chunk_reader(stdin), lines), name="wptool-stdin", daemon=True)
    try:
        # The reader first: Thread.start() waits on a threading.Event, which has the same weakness as a queue (see
        # LineBox). Before ready, the host has no reason to send Ctrl+C.
        reader.start()
        engine.events.ready()
        engine.events.status(engine.state.snapshot())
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
        _to_null(stdout)
        return 1
    finally:
        engine.shutdown()


def _to_null(stream: BinaryIO) -> None:
    """Point the file of a broken output to the null device, so that the flush of the rest of its buffer at the exit
    of Python does not fail too (Python would end with exit code 120)."""
    try:
        fd = stream.fileno()
        null = os.open(os.devnull, os.O_WRONLY)
        try:
            os.dup2(null, fd)
        finally:
            os.close(null)
    except (OSError, ValueError, AttributeError):
        pass


def chunk_reader(stream: BinaryIO) -> Callable[[], bytes]:
    """A function that reads the next bytes that are there (b"" at the end).

    It reads the raw stream when there is one, not the buffered one: a daemon thread that blocks inside the buffered
    stdin holds its lock, and Python can then fail at exit ("could not acquire lock ... at interpreter shutdown").
    """
    raw = getattr(stream, "raw", None)
    if raw is not None:
        return lambda: raw.read(65536) or b""
    return lambda: stream.read1(65536)


def read_lines(read_chunk: Callable[[], bytes], lines: LineBox) -> None:
    """The reader thread: each line (without its `\\n`) in the box, then the end marker.

    A UTF-8 BOM at the start of the input is dropped (a host on Windows may write one).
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
                lines.put(pending[:end])
                pending = pending[end + 1:]
    except Exception:
        log.exception("Cannot read the standard input: it counts as its end")
    finally:
        if pending:
            lines.put(pending)
        lines.put(_EOF)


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
