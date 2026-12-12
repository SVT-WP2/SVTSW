"""The abort of a running command: the control line of `serve` (tool contract, rule 8).

A host writes `{"control": "abort", "id": "7"}` while request 7 runs. The reader thread of `serve` sees the line at
once and calls `AbortGate.request_abort("7")`; the main thread, which runs the command, finds the request on the
`AbortFlag` of the request, `ctx.abort`. Only a command registered with `interruptible=True` gets a flag that can be
set. It stops at its next abort point (`ctx.abort.check()`, `ctx.abort.sleep()`, or a `wait()` that returns True) and
replies once, as for any request.

The engine is not thread-safe, and stays so, except for this one door: the `AbortGate`. The reader thread calls only
`request_abort` and `abort_all` (the end of the input, with `serve --abort-at-end-of-input`); the main thread calls
`start` and `finish`.
"""

from __future__ import annotations

import collections
import logging
import threading
import time
from dataclasses import dataclass

log = logging.getLogger("svt_tool_kit.abort")

# The longest single wait of a flag. On Windows a signal (Ctrl+C, SIGBREAK) reaches Python only when the main thread
# comes back to Python code, so one long wait in C would hold Ctrl+C and the signals back until it ends.
SLICE_S = 0.25

# How many ids of aborts that came before their request the gate keeps.
KEPT_IDS = 100

# A lock that is never released: the wait of a flag whose abort is not looked at (the clean-up of a test).
_NEVER = threading.Lock()
_NEVER.acquire()


class Aborted(Exception):
    """The command stops because its abort was asked. Raised by `AbortFlag.check()` and `AbortFlag.sleep()`.

    An interruptible command that lets it out gets the reply `Error` 409, `<Name> was aborted`. A test of a test tool
    that lets it out ends with the result `CANCELLED` (`svt_tool_kit.testtool`)."""

    def __init__(self, message: str = ""):
        super().__init__(message)
        self.message = message


class AbortFlag:
    """The abort of one request: set once by the reader thread, read by the command in the main thread.

    How it waits: not with a `threading.Event`, and not with one `time.sleep` for the whole time. On Windows a signal
    reaches Python only when the main thread comes back to Python code, so a long wait of either kind holds Ctrl+C
    and the signals back until it ends. And an interrupt raised inside the Python code of `threading.Event` or
    `threading.Condition` can leave their inner lock broken, and come out as `RuntimeError` (see
    `svt_tool_kit.modes.serve.LineBox`). So the flag waits as `LineBox.get` does: with one C call,
    `Lock.acquire(timeout=...)`, on a lock that the abort releases, in slices of at most `SLICE_S` (0.25 s), and
    Ctrl+C or a signal ends the wait within a slice on every system.
    """

    def __init__(self):
        self._requested = False
        # Held until the abort is asked; `request()` releases it, and a waiter wakes at once.
        self._released = threading.Lock()
        self._released.acquire()
        self._muted = False

    @property
    def requested(self) -> bool:
        """True once the abort of the request was asked."""
        return self._requested

    def request(self) -> bool:
        """Ask the command to stop. Returns False when it was asked before: a second abort changes nothing.

        Called by the `AbortGate`, under its lock: never twice at the same time."""
        if self._requested:
            return False
        self._requested = True
        self._released.release()
        return True

    def mute(self) -> None:
        """From now on the abort is not looked at: `check()` returns, `wait()` and `sleep()` wait their whole time.
        `requested` still tells whether the abort was asked. For the clean-up of a test, which must run to its end."""
        self._muted = True

    def check(self) -> None:
        """An abort point: raises `Aborted` when the abort was asked."""
        if self._requested and not self._muted:
            raise Aborted()

    def wait(self, seconds: float) -> bool:
        """Wait `seconds`. Returns True at once when the abort is asked (before or during the wait), else False after
        the time."""
        seconds = _seconds(seconds)
        deadline = time.monotonic() + seconds
        while True:
            if self._requested and not self._muted:
                return True
            left = deadline - time.monotonic()
            if left <= 0:
                return False
            # One C call per slice: Ctrl+C and the signals reach Python between two slices at the latest.
            lock = _NEVER if self._muted else self._released
            if lock.acquire(timeout=min(left, SLICE_S)):
                # The abort released the lock. It stays taken: `_requested` is True from now on, and every later
                # wait returns at its first line.
                return True

    def sleep(self, seconds: float) -> None:
        """Wait `seconds`, and raise `Aborted` when the abort is asked (before or during the wait)."""
        if self.wait(seconds):
            raise Aborted()


def _seconds(value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
        raise TypeError(f"a time in seconds is a number, not {value!r}")
    return max(0.0, float(value))


@dataclass(frozen=True)
class _Running:
    """The record of the running request: one object, replaced as a whole, so that the reader thread sees one
    request or the next one, never a mix."""

    request_id: str | None
    command: str
    interruptible: bool
    flag: AbortFlag


class AbortGate:
    """The one door of the engine between the reader thread of `serve` and the main thread.

    - The main thread calls `start(request_id, command, interruptible)` when a request starts, and gets its new
      `AbortFlag`; then `finish()` when the request ends (in a `finally`).
    - The reader thread calls only `request_abort(request_id)`, and `abort_all()` once at the end of the input when
      the tool runs `serve --abort-at-end-of-input`.

    One `threading.Lock` around the record of the running request, the kept ids and the mark of `abort_all`. The kept
    ids are the ids of aborts that came before their request: a host may write a request and its abort one after the
    other, and the reader thread sees both before the main thread starts the request. The gate keeps the last
    `KEPT_IDS` (100); an id of a request that already ended matches nothing and does no harm.
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._running: _Running | None = None
        self._kept: collections.OrderedDict[str, None] = collections.OrderedDict()
        self._all_aborted = False

    @property
    def all_aborted(self) -> bool:
        """True once `abort_all()` was called: from then on every interruptible request is asked to stop at its start
        (one that is not interruptible runs to its end)."""
        return self._all_aborted

    def start(self, request_id: str | None, command: str, interruptible: bool) -> AbortFlag:
        """The main thread: a request starts. Returns its flag, already set when its abort came before it, or when
        `abort_all()` was called; in both cases only for an interruptible command."""
        flag = AbortFlag()
        with self._lock:
            kept = request_id is not None and request_id in self._kept
            if kept:
                del self._kept[request_id]
            if self._all_aborted:
                # The input has ended (abort_all). The main thread runs no request that it takes from its box after
                # that; this is a request that it took just before, and that starts just after (see
                # svt_tool_kit.modes.serve). Nobody reads its reply: it must not run a test that nobody watches.
                if interruptible:
                    flag.request()
                    log.info("The end of the input: %s starts after it; it stops at its first abort point", command)
                else:
                    log.info("The end of the input: %s starts after it, and is not interruptible; it runs to its end", command)
            elif kept:
                if interruptible:
                    flag.request()
                    log.info("Abort of request %s: it came before the request; %s stops at its first abort point", request_id, command)
                else:
                    log.info("Abort of request %s: %s is not interruptible; the abort is dropped", request_id, command)
            self._running = _Running(request_id, command, interruptible, flag)
        return flag

    def finish(self) -> None:
        """The main thread: the request has ended.

        Without the lock: one assignment of a reference is atomic, and an abort that the reader thread gives to the
        record of the request that just ended sets a flag that nobody reads any more. So Ctrl+C that lands in the
        middle of `start` and leaves the lock taken cannot block the `finally` of the request."""
        self._running = None

    def request_abort(self, request_id: str | None) -> None:
        """The reader thread: a control line `abort`, with the id of a request or without one."""
        with self._lock:
            running = self._running
            if request_id is None:
                if running is None:
                    log.info("Abort without an id: no request runs; the line is dropped")
                    return
                self._ask(running, "Abort without an id")
                return
            if running is not None and running.request_id == request_id:
                self._ask(running, f"Abort of request {request_id}")
                return
            self._kept.pop(request_id, None)
            self._kept[request_id] = None
            while len(self._kept) > KEPT_IDS:
                self._kept.popitem(last=False)
            log.info("Abort of request %s: no request with this id runs; the id is kept for a request that starts later", request_id)

    def abort_all(self) -> None:
        """The reader thread: the input has ended, and the tool runs `serve --abort-at-end-of-input`.

        The running request is asked to stop, as by a control line without an id; and from now on every request is
        asked to stop at its start (`start`). Both only when the command is interruptible: one that is not runs to its
        end, as for a control line. Once: a second call changes nothing. With nothing running there is no log line
        above DEBUG: the end of the input of a tool that waits for a request is the normal end.
        """
        with self._lock:
            if self._all_aborted:
                log.debug("The end of the input: told already")
                return
            self._all_aborted = True
            running = self._running
            if running is None:
                log.debug("The end of the input: no request runs")
            elif not running.interruptible:
                log.info("The end of the input: %s is not interruptible; it runs to its end", running.command)
            elif running.flag.request():
                log.info("The end of the input: %s is asked to stop", running.command)
            else:
                log.info("The end of the input: %s was asked to stop already", running.command)

    @staticmethod
    def _ask(running: _Running, what: str) -> None:
        if not running.interruptible:
            log.info("%s: %s is not interruptible; the line is dropped", what, running.command)
        elif running.flag.request():
            log.info("%s: %s is asked to stop", what, running.command)
        else:
            log.info("%s: %s was asked to stop already", what, running.command)
