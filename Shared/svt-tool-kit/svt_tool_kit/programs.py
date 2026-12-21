"""Programs in a test: `run_program` starts a program, reads its output, ends it and what it started on an abort or a
time limit, and gives back how it ended (D17 of #472). README.md, "A test that runs a program", has the rules for a
tool author; this docstring says how the code keeps them.

```python
from svt_tool_kit import run_program

def sequence(ctx: TestContext) -> TestResult:
    result = run_program(ctx, ["build/RunSequence", "wafer_tile_seq.json5", "-c", ctx.dut["name"]],
                         cwd=ctx.settings.root, output_file="RunSequence.log", timeout_seconds=3 * 3600,
                         on_line=lambda line: ctx.progress(message=line))
    if result.ended_by == "timeout":
        return TestResult.error("RunSequence did not end within 3 h")
    ...
```

- **Two threads.** A reader thread reads the one pipe of the program (its standard output and its error output),
  cuts it into lines (`_Splitter`) and hands them over in a `_Box`. The box is bounded (`BOX_LINES`, `BOX_CHARS`): when
  it is full the reader waits, the pipe fills, and the program waits in its write; memory stays bounded and the kit
  never lags far behind the program. The thread of the test takes them, writes them
  (`output_file`, `ctx.log` at DEBUG, `on_line`), and between them looks at the abort (`ctx.abort.wait(0)`, never
  `requested`: the clean-up mutes it), at the time limit, at the steps of the stop plan and at the program, at least
  every `SLICE_S` (0.25 s). Every wait is bounded.
- **The end of the program is its own exit**, not the end of the pipe: a child of it may hold the pipe. Linux:
  `os.waitid(..., WNOWAIT)` sees the exit without reaping the program; then `SIGKILL` goes to its process group (the
  group id is the process id of the program, still its own while it is not reaped), and only then the program is
  reaped. A group is never signalled after its leader was reaped. Then the reader gets `READ_END_WAIT_S` (2 s) to reach
  the end of the pipe (the box takes `AFTER_END_CHARS` more for the rest of the pipe and what the reader holds); a process that left the group
  and holds the pipe is left to the reader thread, which drops what it reads. The lines in the box are then handled;
  after Ctrl+C or a signal only until the same 2 s are over, and the rest is dropped with one WARNING. Windows:
  `Popen.poll()`, and the 2 s are all there is.
- **The stop plan** (`_Program.plan`): Linux `SIGINT`, `SIGTERM`, `SIGKILL` to the group, with `interrupt_seconds` and
  `terminate_seconds` between them; Windows `CTRL_BREAK_EVENT`, then `taskkill /T /F` and `Popen.kill()`. **The short
  way** (`_Program.short`, a signal to the tool, a second Ctrl+C): Linux `SIGTERM`, `SHORT_TERMINATE_S` (2 s),
  `SIGKILL`; Windows `taskkill`. A third interrupt: the kill. A stronger way that comes during a weaker one never goes
  back a step. After the kill the kit waits `KILL_WAIT_S` (5 s),
  then gives up (a process in the uninterruptible sleep of a driver): it logs an ERROR and leaves the process.
- **Every way out.** `_supervise` runs the steps in a `while True: try:` loop whose `except` block has no call: Ctrl+C
  or a signal anywhere (also in `on_line`, also during the plan) is kept, and the next round goes on, in a stronger
  way when the stop has begun. Ctrl+C runs the whole plan, the interrupt first; `SystemExit` (a signal to the tool) the
  short way; a second interrupt during the plan the short way, a third the kill. The first interrupt is raised after the
  program has ended. What is left, as in `engine.run_steps`: an interrupt at the jump back of that loop comes out of it.
  Then `_last_resort`, in a `finally`, sends `SIGKILL` to the group without waiting for the end (Windows: `taskkill`,
  which itself may take up to `TASKKILL_WAIT_S`); and on Linux the parent-death signal ends the program when the tool
  ends.
- **The start and the reap hold Ctrl+C and the signals** (`_held_signals`, in the main thread): an interrupt inside
  `Popen` would come out of it with the program started and no `Popen` object, and one between the reap and its record
  could make the kit signal a group that is no longer the program's. The handlers of Python are replaced for those
  few lines by one that keeps the signal, and the signal is handed to the old handler after them.
- **Linux: the launcher** (`svt_tool_kit/launch.py`) sets the signals of the program back to their defaults and its
  parent-death signal, then replaces itself with the program. The kit finds the program itself (`_find`) and gives the
  launcher its full path; on Windows the kit starts the program by its full path, without a launcher.
"""

from __future__ import annotations

import collections
import contextlib
import logging
import math
import os
import re
import secrets
import shlex
import signal
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Mapping, Sequence

from svt_tool_kit.abort import Aborted
from svt_tool_kit.engine import interruption
from svt_tool_kit.launch import CANNOT_START, NO_LC_CTYPE

log = logging.getLogger("svt_tool_kit.programs")

WINDOWS = sys.platform == "win32"
LAUNCHER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "launch.py")
# The flag of subprocess on Windows (0x200); the constant exists only there.
CREATE_NEW_PROCESS_GROUP = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)

# The longest time between two looks at the abort, the time limit and the program (and the slice of a wait, so that
# Ctrl+C and the signals reach Python on Windows too).
SLICE_S = 0.25
# While the stop plan runs: how often the kit looks whether the program has ended.
STOP_LOOK_S = 0.05
# After the end of the program: how long the reader may take to reach the end of the pipe.
READ_END_WAIT_S = 2.0
# The short way: SIGTERM, this time, then SIGKILL.
SHORT_TERMINATE_S = 2.0
# After the kill: how long the kit waits for the end before it gives up.
KILL_WAIT_S = 5.0
# The longest run of taskkill (Windows).
TASKKILL_WAIT_S = 10.0
# The longest line, in bytes as the program wrote them; the rest of a longer line is dropped, and the mark is added.
LINE_LIMIT = 64 * 1024
CUT_MARK = " [the line was cut: it is longer than 64 KiB]"
# How much the reader thread reads at once.
CHUNK = 64 * 1024
# The bound of the lines that the reader has read and the thread of the test has not handled yet: so many lines, or
# so many characters (a line counts its length and 1). When the box is full the reader waits: the pipe fills, and the
# program waits in its write.
BOX_LINES = 10_000
BOX_CHARS = 4 * 1024 * 1024
# After the end of the program, the box takes this many characters more, while the thread of the test handles the
# lines before them: what the kernel still holds in the pipe (64 KiB on Linux by default, 1 MiB at most for a user that
# is not root), the chunk that the reader has read and not put yet, and a line that it has begun.
AFTER_END_CHARS = 1024 * 1024 + CHUNK + LINE_LIMIT
# How many exceptions `_supervise` takes before it gives up (Ctrl+C held down; a fault of the kit that comes again).
MAX_ROUNDS = 100

# How a program ended (`ProgramResult.ended_by`), and the steps of a stop (`ProgramResult.stopped_with`).
ITSELF, TIMEOUT, ABORT = "itself", "timeout", "abort"
INTERRUPT, TERMINATE, KILL = "interrupt", "terminate", "kill"
_STRENGTH = {INTERRUPT: 0, TERMINATE: 1, KILL: 2}

# The ANSI escape sequences: CSI (colours, cursor moves, erase), OSC (a title, a link) and the strings DCS, SOS, PM,
# APC up to their end, any other escape with its intermediate bytes, and an ESC that is left alone.
_ANSI = re.compile(
    r"\x1b\[[0-?]*[ -/]*[@-~]"
    r"|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?"
    r"|\x1b[PX^_][^\x1b]*(?:\x1b\\)?"
    r"|\x1b[ -/]*[0-~]"
    r"|\x1b"
)
_LINE_ENDS = re.compile(rb"\r\n|\r|\n")

# The marks of the box: nothing came in the time; the reader has reached the end of the pipe.
_NOTHING = object()
_END = object()


class ProgramError(Exception):
    """The program could not be started. The message says which program and why."""


@dataclass(frozen=True)
class ProgramResult:
    """How a program of `run_program` ended."""

    exit_code: int | None  # None when a signal ended the program (or the kit could not learn how it ended)
    signal: int | None  # the number of that signal, else None
    seconds: float  # how long it ran
    lines: int  # how many lines it printed
    ended_by: str  # "itself", "timeout" or "abort"
    stopped_with: str | None  # the step of the stop plan that ended it: "interrupt", "terminate", "kill"; else None
    stop_seconds: float | None  # how long the stop took, else None


def run_program(
    ctx: Any,
    words: Sequence[str | os.PathLike],
    *,
    cwd: str | os.PathLike | None = None,
    env: Mapping[str, str] | None = None,
    output_file: str | os.PathLike | None = None,
    on_line: Callable[[str], Any] | None = None,
    timeout_seconds: float | None = None,
    interrupt_seconds: float = 10.0,
    terminate_seconds: float = 10.0,
    name: str | None = None,
) -> ProgramResult:
    """Run one program as a part of a test, and return how it ended. Only from the thread of the test.

    - `ctx`: the `TestContext` of the test: its abort flag, its log, its output folder.
    - `words`: the program and its arguments, a list. Never a shell. The kit finds the program: a bare name on the
      `PATH` of `env`, a relative path against `cwd`, an absolute path as it is. It must be a file, and on Linux one
      that can be executed.
    - `cwd`: the working folder of the program; default the output folder of the test; a relative one is relative to it.
    - `env`: its environment; default the environment of the tool. On Windows it needs `SYSTEMROOT`.
    - `output_file`: every line goes there too (appended, UTF-8, `\\n`); a relative path is relative to the output folder.
    - `on_line(line)`: called for every line, in the thread of the test (it may call `ctx.progress`). An exception of it
      ends the program (the stop plan) and goes on to the caller.
    - `timeout_seconds`: the longest run (None: no limit); then the stop plan, and `ended_by` is `"timeout"`.
    - `interrupt_seconds`, `terminate_seconds`: what the program gets after the interrupt and after the terminate of
      the stop plan.
    - `name`: for the log and the messages; default the file name of the program.

    Raises `ProgramError` when the program cannot be started (nothing was started); `Aborted` with the text
    `<name> was ended` after an abort, when the stop plan has ended the program (`.result`: the `ProgramResult`), or
    `<name> was not started` when the abort came before it (`.result` is None); the exception of `on_line`; Ctrl+C or
    a signal, after the program has ended. `TypeError`, `ValueError` for a wrong argument, `RuntimeError` from another
    thread.
    """
    return _Program(ctx, words, cwd=cwd, env=env, output_file=output_file, on_line=on_line,
                    timeout_seconds=timeout_seconds, interrupt_seconds=interrupt_seconds,
                    terminate_seconds=terminate_seconds, name=name).run()


class _Program:
    """One call of `run_program`: the checks, the start, the watch, the stop, the end, the outcome."""

    def __init__(self, ctx, words, *, cwd, env, output_file, on_line, timeout_seconds, interrupt_seconds,
                 terminate_seconds, name):
        self.words = _words(words)
        self.name = _name(name, self.words[0])
        _check_thread(ctx, self.name)
        self.ctx = ctx
        self.env = _environment(env)
        self.timeout = _seconds("timeout_seconds", timeout_seconds, none=True, zero=False)
        self.interrupt_seconds = _seconds("interrupt_seconds", interrupt_seconds)
        self.terminate_seconds = _seconds("terminate_seconds", terminate_seconds)
        if on_line is not None and not callable(on_line):
            raise TypeError(f"run_program: on_line is a function, not {type(on_line).__name__}")
        self.on_line = on_line
        base = os.fspath(ctx.output_dir)
        self.cwd = os.path.join(base, os.fspath(cwd)) if cwd is not None else base
        self.output_path = os.path.join(base, os.fspath(output_file)) if output_file is not None else None
        self.log: logging.Logger = ctx.log
        self.token = secrets.token_hex(16)
        # The steps of the stop: the plan, and the short way.
        if WINDOWS:
            self.plan = ((INTERRUPT, self.interrupt_seconds), (KILL, KILL_WAIT_S))
            self.short = ((KILL, KILL_WAIT_S),)
        else:
            self.plan = ((INTERRUPT, self.interrupt_seconds), (TERMINATE, self.terminate_seconds), (KILL, KILL_WAIT_S))
            self.short = ((TERMINATE, SHORT_TERMINATE_S), (KILL, KILL_WAIT_S))
        self.kill_only = ((KILL, KILL_WAIT_S),)
        # The state. The program: started, its exit seen, reaped. Set by one thread, the thread of the test.
        self.out = None
        self.path: str | None = None
        self.proc: subprocess.Popen | None = None
        self.start_tried = False
        self.not_started: ProgramError | None = None
        self.box = _Box()
        self.reader: threading.Thread | None = None
        self.started = 0.0
        self.deadline: float | None = None
        self.exit: tuple[int | None, int | None] | None = None
        self.exit_seen: float | None = None
        self.reaped = False
        self.given_up = False
        self.done = False
        self.eof = False
        self.eof_look = 0.0
        self.drain_until: float | None = None
        # The lines.
        self.lines = 0
        self.launcher_line: str | None = None
        self.feed_on_line = True
        # The stop: the way (a tuple of steps), the step sent last and when.
        self.ended_by = ITSELF
        self.way: tuple | None = None
        self.sent: tuple[str, float] | None = None
        self.first_sent: float | None = None
        self.stopped_with: str | None = None
        # What ends the call with an exception, the first of each kind; the exceptions taken by `_take`.
        self.interrupt: BaseException | None = None
        self.fault: BaseException | None = None
        self.taken: list[BaseException] = []

    # The call.

    def run(self) -> ProgramResult:
        if not WINDOWS and signal.getsignal(signal.SIGCHLD) == signal.SIG_IGN:
            # The kernel would reap the program at its end: the kit could not see how it ended, and could signal a
            # process group whose id is no longer the program's.
            raise ProgramError(f"{self.name}: this tool ignores SIGCHLD (its parent set it so): the kit cannot watch a program")
        self.path = _find(self.words[0], self.cwd, self.env, self.name)
        if self.output_path is not None:
            try:
                self.out = open(self.output_path, "a", encoding="utf-8", newline="")
            except OSError as e:
                raise ProgramError(f"{self.name}: cannot open its output file {self.output_path}: {_os_text(e)}") from None
        try:
            if self.ctx.abort.wait(0):
                aborted = Aborted(f"{self.name} was not started")
                aborted.result = None
                raise aborted
            self._supervise()
        finally:
            try:
                self._last_resort()
            finally:
                if self.out is not None:
                    self.out.close()
        return self._outcome()

    def _supervise(self) -> None:
        """The start, the watch and the end of the program, on every way out: an exception that comes out of a step is
        kept, and the next round goes on (see the module docstring). Returns when the program has ended and the end of
        its output was read (or the kit gave up); raises only after `MAX_ROUNDS` exceptions."""
        pending: tuple = ()
        rounds = 0
        while True:
            try:
                if pending:
                    self._take(pending)
                    pending = ()
                if not self.start_tried and self.interrupt is None and self.fault is None:
                    self._start()
                self._watch()
                self._finish()
                self.done = True
                return
            except BaseException as e:
                # No call here: a call is a check point of CPython, and an interrupt there would leave the loop.
                pending += (e,)
                rounds += 1
                if rounds > MAX_ROUNDS:
                    raise

    def _take(self, errors: tuple) -> None:
        """The exceptions that came out of a round: Ctrl+C and the signals choose the way of the stop, another
        exception is a fault (of `on_line`, of the output file, of the kit) and starts the plan."""
        for error in errors:
            if any(error is seen for seen in self.taken):
                continue  # a round was cut off before it could forget it
            self.taken.append(error)
            cause = interruption(error)
            # From now on the lines go to the output file and the log only: the test is being ended.
            self.feed_on_line = False
            if cause is None:
                if self.fault is None:
                    self.fault = error
                    self.log.error("%s: %s; the program is ended", self.name, _text(error), exc_info=error)
                else:
                    self.log.debug("%s: again: %s", self.name, _text(error))
                self._stop(self.plan, "an error")
            elif self.interrupt is None:
                self.interrupt = cause
                if isinstance(cause, KeyboardInterrupt):
                    self._stop(self.plan, "Ctrl+C")
                else:
                    self._stop(self.short, "the tool is stopped")
            else:
                # A second Ctrl+C or signal during the stop: the short way; a third: the kill.
                stronger = self.short if self.way is self.plan or self.way is None else self.kill_only
                self._stop(stronger, f"{type(cause).__name__} again")

    def _outcome(self) -> ProgramResult:
        if self.interrupt is not None:
            raise self.interrupt
        if self.fault is not None:
            raise self.fault
        if self.not_started is not None:
            raise self.not_started
        exit_code, sig = self.exit if self.exit is not None else (None, None)
        if self.launcher_line is not None and exit_code == CANNOT_START:
            raise ProgramError(f"{self.name}: {self.launcher_line}")
        ended = self.exit_seen if self.exit_seen is not None else time.monotonic()
        result = ProgramResult(
            exit_code=exit_code,
            signal=sig,
            seconds=round(ended - self.started, 3),
            lines=self.lines,
            ended_by=self.ended_by,
            stopped_with=self.stopped_with,
            stop_seconds=round(ended - self.first_sent, 3) if self.first_sent is not None else None,
        )
        how = _how(exit_code, sig)
        if self.ended_by == ITSELF:
            self.log.info("%s ended by itself: %s, %d lines, %.1f s", self.name, how, self.lines, result.seconds)
        else:
            self.log.info("%s was ended (%s) with the %s: %s, %d lines, %.1f s, the stop %.1f s", self.name,
                          self.ended_by, self.stopped_with or "stop", how, self.lines, result.seconds, result.stop_seconds or 0)
        if self.ended_by == ABORT:
            aborted = Aborted(f"{self.name} was ended")
            aborted.result = result
            raise aborted
        return result

    # The start.

    def _start(self) -> None:
        """Start the program in a session of its own (Windows: a new process group), with the null device as its input
        and one pipe for its two outputs, and the reader thread. Ctrl+C and the signals are held meanwhile."""
        self.start_tried = True
        if WINDOWS:
            argv = list(self.words)
            options: dict = {"executable": self.path, "creationflags": CREATE_NEW_PROCESS_GROUP}
        else:
            if not sys.executable:
                self.not_started = ProgramError(f"{self.name}: cannot be started: the kit does not know its Python (sys.executable)")
                return
            lc_ctype = (self.env if self.env is not None else os.environ).get("LC_CTYPE")
            argv = [sys.executable, "-I", LAUNCHER, str(os.getpid()), self.token,
                    NO_LC_CTYPE if lc_ctype is None else "=" + lc_ctype, self.path, *self.words]
            options = {"start_new_session": True}
        self.log.info("%s: start %s in %s", self.name, shlex.join(self.words), self.cwd)
        with _held_signals():
            self.started = time.monotonic()
            try:
                proc = subprocess.Popen(argv, cwd=self.cwd, env=self.env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, bufsize=0, **options)
            except (OSError, ValueError) as e:
                self.not_started = ProgramError(f"{self.name}: cannot be started: {_text(e)}")
                return
            self.proc = proc
            if self.timeout is not None:
                self.deadline = self.started + self.timeout
            self.reader = threading.Thread(target=_read, args=(proc.stdout, self.box), name=f"run_program {self.name}", daemon=True)
            self.reader.start()
        self.log.debug("%s: process %d", self.name, proc.pid)

    # The watch.

    def _watch(self) -> None:
        """Until the program has exited (or the kit gave up after the kill): the lines, the abort, the time limit and the
        steps of the stop."""
        if self.proc is None:
            return
        while self.exit is None and not self.given_up:
            self._take_lines(self._slice())
            if self._exited():
                return
            now = time.monotonic()
            if self.way is None:
                if self.ctx.abort.wait(0):
                    self.ended_by = ABORT
                    self._stop(self.plan, "the abort")
                elif self.deadline is not None and now >= self.deadline:
                    self.ended_by = TIMEOUT
                    self._stop(self.plan, f"its time limit of {self.timeout:g} s")
            else:
                self._next_step(now)

    def _slice(self) -> float:
        """How long the next wait for lines may take."""
        now = time.monotonic()
        wait = STOP_LOOK_S if self.way is not None else SLICE_S
        if self.eof:
            # The pipe has ended; the exit comes right after, as a rule (or the program closed its outputs and goes
            # on): look more often at first.
            self.eof_look = min(SLICE_S, max(0.002, self.eof_look * 2))
            wait = min(wait, self.eof_look)
        if self.way is None and self.deadline is not None:
            wait = min(wait, self.deadline - now)
        return max(0.0, wait)

    def _take_lines(self, wait: float) -> bool:
        """Wait at most `wait` seconds for a line, and handle the lines as they come, for at most `wait` seconds or one
        slice, whichever is longer, so that the kit looks at the program again. Returns True when the box is empty
        (or at the end of the pipe), False when the time was up first."""
        start = time.monotonic()
        until = start + wait
        budget = start + max(wait, SLICE_S)
        while True:
            item = self.box.get(max(0.0, until - time.monotonic()))
            if item is _NOTHING:
                return True
            if item is _END:
                self.eof = True
                return True
            self._handle(item)
            if time.monotonic() >= budget:
                return False

    def _handle(self, line: str) -> None:
        """One line: the output file (flushed), the log at DEBUG, `on_line`. The line of a launcher that could not start
        the program has the token (only the kit and the launcher know it): it is not a line of the program."""
        if self.launcher_line is None and line.startswith(self.token + " "):
            self.launcher_line = line[len(self.token) + 1:]
            return
        self.lines += 1
        if self.out is not None:
            try:
                self.out.write(line + "\n")
                self.out.flush()
            except BaseException as e:
                if interruption(e) is not None:
                    raise
                out, self.out = self.out, None
                with contextlib.suppress(OSError):
                    out.close()
                self._fault(e, f"its output file {self.output_path}")
        self.log.debug("%s: %s", self.name, line)
        if self.on_line is not None and self.feed_on_line:
            try:
                self.on_line(line)
            except Aborted:
                # An abort point in on_line (ctx.check_abort()). It would raise again at every line: on_line is not
                # called any more, as after an interrupt. Before any stop it is the abort, as if the kit had seen it.
                self.feed_on_line = False
                if self.way is None and self.exit is None:
                    self.log.info("%s: on_line stopped at the abort: it is not called any more", self.name)
                    self.ended_by = ABORT
                    self._stop(self.plan, "the abort")
                else:
                    state = "has ended" if self.exit is not None else "is being stopped"
                    self.log.info("%s: on_line stopped at the abort while the program %s: it is not called any more",
                                  self.name, state)
            except BaseException as e:
                if interruption(e) is not None:
                    raise
                self.feed_on_line = False
                self._fault(e, "on_line")

    def _fault(self, error: BaseException, where: str) -> None:
        """An exception of `on_line` or of the output file: it ends the program (the stop plan, or the stop that runs),
        and goes on to the caller after the end."""
        if self.fault is None:
            self.fault = error
        self.log.error("%s: %s failed: %s; the program is ended", self.name, where, _text(error), exc_info=error)
        self._stop(self.plan, f"the error of {where}")

    def _exited(self) -> bool:
        """True once the program itself has exited; `exit` is then its exit code and signal. Linux: not reaped."""
        if self.exit is not None:
            return True
        if WINDOWS:
            code = self.proc.poll()
            if code is None:
                return False
            self.exit = (code, None)
        else:
            try:
                info = os.waitid(os.P_PID, self.proc.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT)
            except ChildProcessError:
                # Another part of the tool waited for it (or SIGCHLD is ignored): its exit is gone.
                self.reaped = True
                self.exit = (None, None)
                self.log.warning("%s: its exit was taken by another part of the tool: how it ended is not known", self.name)
            else:
                if info is None:
                    return False
                self.exit = (info.si_status, None) if info.si_code == os.CLD_EXITED else (None, info.si_status)
        self.exit_seen = time.monotonic()
        self.stopped_with = self.sent[0] if self.sent is not None else None
        return True

    # The stop.

    def _stop(self, way: tuple, reason: str) -> None:
        """Begin the stop in `way`, or go on in it when a weaker one runs: never back to a weaker step. Nothing when the
        program has ended."""
        if self.proc is None or self.exit is not None or self.given_up:
            return
        if self.way is not None and _strength(way) <= _strength(self.way):
            return
        self.way = way
        first = way[0][0]
        if self.sent is None or _STRENGTH[self.sent[0]] < _STRENGTH[first]:
            self._send(first, reason)
        # Else the step that was sent stays, with its time in the new way.

    def _next_step(self, now: float) -> None:
        """The next step of the way when the time of the step sent last is up; after the last one the kit gives up."""
        if self.sent is None:
            self._send(self.way[0][0], "the stop")  # an interrupt came between the choice of the way and its first step
            return
        step, sent_at = self.sent
        wait = dict(self.way).get(step, 0.0)
        if now < sent_at + wait:
            return
        later = [entry for entry in self.way if _STRENGTH[entry[0]] > _STRENGTH[step]]
        if later:
            self._send(later[0][0], f"it still runs {wait:g} s after the {step}")
            return
        self.given_up = True
        self.log.error("%s (process %d) does not end %g s after the kill: the kit leaves it (the uninterruptible sleep "
                       "of a driver?)", self.name, self.proc.pid, wait)

    def _send(self, step: str, reason: str) -> None:
        """One step of the stop, to the process group of the program (Windows: to its group, or its tree)."""
        now = time.monotonic()
        self.sent = (step, now)
        if self.first_sent is None:
            self.first_sent = now
        if WINDOWS:
            if step == INTERRUPT:
                self.log.info("%s: %s: CTRL_BREAK_EVENT to its process group", self.name, reason)
                try:
                    self.proc.send_signal(signal.CTRL_BREAK_EVENT)
                except OSError as e:
                    self.log.warning("%s: CTRL_BREAK_EVENT failed: %s", self.name, _os_text(e))
            else:
                self.log.info("%s: %s: taskkill /T /F on its tree", self.name, reason)
                _taskkill(self.proc)
            return
        sig = {INTERRUPT: signal.SIGINT, TERMINATE: signal.SIGTERM, KILL: signal.SIGKILL}[step]
        self.log.info("%s: %s: %s to its process group", self.name, reason, sig.name)
        self._signal_group(sig)

    def _signal_group(self, sig: int) -> None:
        """Linux: a signal to the process group of the program, only while the program is not reaped: its process id,
        the id of the group, is its own until then."""
        if self.reaped:
            return
        try:
            os.killpg(self.proc.pid, sig)
        except ProcessLookupError:
            pass  # no process of the group is left
        except OSError as e:
            self.log.warning("%s: %s to its process group failed: %s", self.name, signal.Signals(sig).name, _os_text(e))

    # The end.

    def _finish(self) -> None:
        """After the exit: Linux, `SIGKILL` to the group (so that nothing of the program is left), then the reap. Then
        the reader gets `READ_END_WAIT_S` to reach the end of the pipe, and the lines that came are handled."""
        if self.proc is None:
            return
        if not WINDOWS and not self.reaped and not self.given_up:
            with _held_signals():
                self._signal_group(signal.SIGKILL)
                self.proc.wait()
                self.reaped = True
        if self.given_up:
            # It still runs and holds the pipe: nothing more will come in time.
            self.box.abandon()
            return
        if self.drain_until is None:
            self.drain_until = time.monotonic() + READ_END_WAIT_S
            self.box.after_end()
        # The reader: at most READ_END_WAIT_S to reach the end of the pipe; the lines are handled meanwhile.
        while not self.eof and not self.box.ended and self.reader is not None:
            left = self.drain_until - time.monotonic()
            if left <= 0:
                self.box.abandon()
                self.log.warning("%s: its output is still open %g s after its end: a process that it started holds it "
                                 "(Linux: one that left its process group); run_program does not wait for it", self.name,
                                 READ_END_WAIT_S)
                break
            self._take_lines(min(left, SLICE_S))
        # Every line that came before the end of the pipe (or before the kit stopped to wait for it). After Ctrl+C or a
        # signal the tool must end soon: only until the same READ_END_WAIT_S are over.
        while not self.eof:
            if self.interrupt is not None and time.monotonic() >= self.drain_until:
                dropped = self.box.drop()
                if dropped:
                    self.log.warning("%s: %d lines of it that were not handled yet are dropped: the tool is stopped",
                                     self.name, dropped)
                break
            if self._take_lines(0):
                break

    def _last_resort(self) -> None:
        """When `_supervise` did not end its work (an interrupt came out of its loop): the reader stops waiting (the box is
        abandoned), and the kill of the program and its group, without waiting for its end (on Windows `taskkill` itself
        may take up to `TASKKILL_WAIT_S`). Never a signal after the reap."""
        if self.done:
            return
        # First: the reader may wait in put on a full box; it must not wait for ever, holding the pipe.
        self.box.abandon()
        if self.proc is None or self.reaped or self.given_up:
            return
        self.log.warning("%s: the kit stops at once: the kill of the program, without waiting for its end", self.name)
        if WINDOWS:
            _taskkill(self.proc)
        else:
            self._signal_group(signal.SIGKILL)


class _Box:
    """The lines from the reader thread to the thread of the test, and the end mark. As `modes.serve.LineBox`: a deque
    (thread-safe, in C) and one C call to wait, `Lock.acquire(timeout)`, which Ctrl+C and a signal interrupt cleanly. A
    `queue.Queue` waits in Python code of `threading.Condition`, which an interrupt can leave broken.

    Bounded: the reader waits in `put` while the box holds `max_lines` lines or `max_chars` characters (a line counts
    its length and 1), in slices of `SLICE_S`, until the thread of the test has taken one, or the call has ended
    (`abandon`). Each counter of characters is written by one thread only."""

    def __init__(self, max_lines: float = BOX_LINES, max_chars: int = BOX_CHARS):
        self._items: collections.deque = collections.deque()
        self._news = threading.Lock()
        self._news.acquire()
        # Released when a line was taken: "there may be room". Held otherwise.
        self._room = threading.Lock()
        self._room.acquire()
        self.max_lines = max_lines
        self.max_chars = max_chars
        self._put_chars = 0  # the reader thread only
        self._taken_chars = 0  # the thread of the test only
        self.abandoned = False
        # True once the reader has put `_END`: the end of the pipe is in the box.
        self.ended = False

    def put(self, item) -> None:
        """The reader thread: a line, or `_END` (never held back). Waits while the box is full; dropped once the call
        has ended (`abandon`)."""
        if item is not _END:
            while not self.abandoned and self.full():
                self._room.acquire(timeout=SLICE_S)
        if self.abandoned:
            return
        self._items.append(item)
        if item is _END:
            self.ended = True
        else:
            self._put_chars += len(item) + 1
        _release(self._news)

    def get(self, timeout: float):
        """The thread of the test: the next item, or `_NOTHING` after `timeout` seconds without one."""
        if not self._items:
            if timeout > 0:
                self._news.acquire(timeout=timeout)
            else:
                self._news.acquire(blocking=False)
        if not self._items:
            return _NOTHING
        item = self._items.popleft()
        if item is not _END:
            self._taken_chars += len(item) + 1
        _release(self._room)
        return item

    def full(self) -> bool:
        return len(self._items) >= self.max_lines or self._put_chars - self._taken_chars >= self.max_chars

    def after_end(self) -> None:
        """The program has ended: the rest of the pipe may come in, `AFTER_END_CHARS` more and any number of lines."""
        self.max_lines = math.inf
        self.max_chars = self.max_chars + AFTER_END_CHARS
        _release(self._room)

    def abandon(self) -> None:
        """The call ends without the end of the pipe: what the reader thread reads from now on is dropped."""
        self.abandoned = True
        _release(self._room)

    def drop(self) -> int:
        """Abandon, and drop the lines that wait: their number."""
        self.abandon()
        dropped = 0
        while self._items:
            if self._items.popleft() is not _END:
                dropped += 1
        return dropped


def _release(lock: threading.Lock) -> None:
    """Release a lock that is used as a signal: released already is fine."""
    try:
        lock.release()
    except RuntimeError:
        pass


class _Splitter:
    """The output of a program as lines. A line ends at `\\n`; `\\r\\n` is one line end, also when a read ends between
    the two; a `\\r` alone ends a line too (a progress bar). An empty piece between two `\\r`, or between a `\\r` and
    a `\\n`, is no line; an empty line between two `\\n` (or `\\r\\n`) is a line. UTF-8, a wrong byte replaced; the
    ANSI escape sequences removed (empty means: empty without them); a line longer than `LINE_LIMIT` bytes is cut, with
    `CUT_MARK` at its end."""

    def __init__(self):
        self._piece = bytearray()
        self._size = 0
        # The end of the line before: "cr" (a \r alone), "lf" (\n or \r\n), None at the start.
        self._last: str | None = None
        # The data of the last read ended with \r: the next read says whether it is \r\n.
        self._cr = False

    def feed(self, data: bytes) -> list[str]:
        lines: list[str] = []
        start = 0
        if self._cr and data:
            self._cr = False
            if data[:1] == b"\n":
                self._close("lf", lines)
                start = 1
            else:
                self._close("cr", lines)
        for match in _LINE_ENDS.finditer(data, start):
            self._add(data[start:match.start()])
            start = match.end()
            if match.group() == b"\r" and start == len(data):
                self._cr = True
                return lines
            self._close("cr" if match.group() == b"\r" else "lf", lines)
        self._add(data[start:])
        return lines

    def end(self) -> list[str]:
        """At the end of the output: the last piece, also without its line end, when it is not empty."""
        lines: list[str] = []
        if self._cr:
            self._cr = False
            self._close("cr", lines)
        text = self._text()
        self._piece.clear()
        self._size = 0
        if text:
            lines.append(text)
        return lines

    def _add(self, part: bytes) -> None:
        room = LINE_LIMIT - len(self._piece)
        if room > 0:
            self._piece += part[:room]
        self._size += len(part)

    def _close(self, kind: str, lines: list[str]) -> None:
        text = self._text()
        if text or (kind == "lf" and self._last != "cr"):
            lines.append(text)
        self._last = kind
        self._piece.clear()
        self._size = 0

    def _text(self) -> str:
        raw = bytes(self._piece)
        cut = self._size > LINE_LIMIT
        if cut:
            raw = _whole_characters(raw)
        text = _ANSI.sub("", raw.decode("utf-8", "replace"))
        return text + CUT_MARK if cut else text


def _read(stream, box: _Box) -> None:
    """The reader thread: the pipe of the program, as lines, into the box; then `_END`. It owns the pipe and closes it
    at its end: never closed while it reads (another thread could get the same file descriptor)."""
    splitter = _Splitter()
    try:
        while True:
            chunk = stream.read(CHUNK)
            if not chunk:
                break
            for line in splitter.feed(chunk):
                box.put(line)
        for line in splitter.end():
            box.put(line)
    except (OSError, ValueError) as e:
        log.warning("The output of a program cannot be read: %s", _text(e))
    finally:
        box.put(_END)
        with contextlib.suppress(OSError):
            stream.close()


def _whole_characters(raw: bytes) -> bytes:
    """`raw` without a UTF-8 character that the cut broke at its end."""
    end = len(raw)
    lead = end - 1
    while lead >= 0 and end - lead < 4 and raw[lead] & 0xC0 == 0x80:
        lead -= 1
    if lead >= 0 and raw[lead] >= 0xC0:
        size = 2 if raw[lead] < 0xE0 else 3 if raw[lead] < 0xF0 else 4
        if end - lead < size:
            return raw[:lead]
    return raw


@contextlib.contextmanager
def _held_signals() -> Iterator[None]:
    """Ctrl+C and the signals that the tool handles in Python wait while the block runs; then the first one goes to its
    handler (a signal to the tool before Ctrl+C). Only in the main thread (Python runs its handlers there); elsewhere
    nothing changes. A handler that is left in place by an interrupt between two restores passes the signal on."""
    if threading.current_thread() is not threading.main_thread():
        yield
        return
    hold = _Hold()
    try:
        for sig_name in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"):
            number = getattr(signal, sig_name, None)
            if number is not None and callable(signal.getsignal(number)):
                hold.old[number] = signal.signal(number, hold)
        yield
    finally:
        hold.active = False
        for number, handler in hold.old.items():
            signal.signal(number, handler)
        if hold.came:
            number = next((n for n in hold.came if n != signal.SIGINT), hold.came[0])
            hold.old[number](number, None)


class _Hold:
    """The handler of `_held_signals`: keeps the signals while active, else passes them to the old handler."""

    def __init__(self):
        self.active = True
        self.came: list[int] = []
        self.old: dict[int, Callable] = {}

    def __call__(self, number: int, frame) -> None:
        if self.active:
            self.came.append(number)
            return
        self.old[number](number, frame)


def _taskkill(proc: subprocess.Popen) -> None:
    """Windows: `taskkill /T /F` on the tree of the program while it runs (a process whose parent has ended is not in
    the tree any more), then `Popen.kill()`."""
    if proc.poll() is None:
        try:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=TASKKILL_WAIT_S)
        except (OSError, subprocess.SubprocessError):
            pass
    with contextlib.suppress(OSError):
        proc.kill()


# The checks of the arguments.


def _check_thread(ctx: Any, name: str) -> None:
    thread = getattr(ctx, "_thread", None)
    if thread is None:
        raise TypeError(f"run_program: ctx is the TestContext of the test, not {type(ctx).__name__}")
    if threading.current_thread() is not thread:
        raise RuntimeError(f"run_program ({name}) runs only in the thread of the test, not in {threading.current_thread().name}")


def _words(words: Any) -> list[str]:
    if isinstance(words, (str, bytes)) or not isinstance(words, (list, tuple)):
        raise TypeError(f"run_program: words is a list of words, never a text for a shell, not {type(words).__name__}")
    if not words:
        raise ValueError("run_program: words is empty: the first word is the program")
    result = []
    for word in words:
        if not isinstance(word, (str, os.PathLike)):
            raise TypeError(f"run_program: a word is a text, not {type(word).__name__}: {word!r}")
        text = os.fspath(word)
        if not isinstance(text, str):
            raise TypeError(f"run_program: a word is a text, not {type(text).__name__}: {word!r}")
        if "\0" in text:
            raise ValueError(f"run_program: a word has a NUL character: {text!r}")
        result.append(text)
    if not result[0]:
        raise ValueError("run_program: the program (the first word) is empty")
    return result


def _name(name: Any, program: str) -> str:
    if name is None:
        return os.path.basename(program.rstrip("/\\")) or program
    if not isinstance(name, str) or not name.strip():
        raise TypeError(f"run_program: name is a text that is not empty, not {name!r}")
    return name


def _environment(env: Any) -> dict[str, str] | None:
    if env is None:
        return None
    if not isinstance(env, Mapping):
        raise TypeError(f"run_program: env is a dict of texts, not {type(env).__name__}")
    result = {}
    for key, value in env.items():
        if not isinstance(key, str) or not isinstance(value, str):
            raise TypeError(f"run_program: env is a dict of texts: {key!r}: {value!r}")
        if not key or "=" in (key[1:] if WINDOWS else key) or "\0" in key or "\0" in value:
            raise ValueError(f"run_program: env has a wrong name or value: {key!r}")
        result[key] = value
    return result


def _seconds(what: str, value: Any, *, none: bool = False, zero: bool = True) -> float | None:
    if value is None and none:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0 or (value == 0 and not zero):
        above = "above 0" if not zero else "of 0 or more"
        raise ValueError(f"run_program: {what} is a number {above}{' or None' if none else ''}, not {value!r}")
    return float(value)


# The program.


def _find(program: str, cwd: str, env: dict | None, name: str) -> str:
    """The full path of the program, as the kit starts it. Raises `ProgramError`.

    A word with a folder in it (`build/RunSequence`, `./run.sh`, an absolute path) is a path: a relative one is relative
    to `cwd`. A bare name is looked for on the `PATH` of `env` (the environment of the tool when `env` is None), in its
    order; an empty entry, or a relative one, is relative to `cwd`, as for `execvp` in the working folder of the
    program. Linux: a file that can be executed. Windows: a file, also with an extension of `PATHEXT`; a batch file is
    refused (it runs through `cmd.exe`, a shell)."""
    if not os.path.isdir(cwd):
        raise ProgramError(f"{name}: its working folder {cwd} is not a folder")
    if os.path.dirname(program):
        path = os.path.join(cwd, program)
        _check_file(path, program, name)
        return os.path.abspath(path) if WINDOWS else _absolute(path)
    environment = env if env is not None else os.environ
    search = _get(environment, "PATH")
    if search is None:
        search = os.defpath
    for folder in search.split(os.pathsep):
        for candidate in _candidates(os.path.join(cwd, folder or "."), program, environment):
            if os.path.isfile(candidate) and (WINDOWS or os.access(candidate, os.X_OK)):
                _check_file(candidate, program, name)
                return os.path.abspath(candidate) if WINDOWS else _absolute(candidate)
    raise ProgramError(f"{name}: {program} is not a program on the PATH of its environment")


def _check_file(path: str, program: str, name: str) -> None:
    if os.path.isdir(path):
        raise ProgramError(f"{name}: {program} is a folder, not a program")
    if not os.path.exists(path):
        raise ProgramError(f"{name}: {program} is missing")
    if not os.path.isfile(path):
        raise ProgramError(f"{name}: {program} is not a file")
    if WINDOWS:
        if os.path.splitext(path)[1].lower() in (".bat", ".cmd"):
            raise ProgramError(f"{name}: {program} is a batch file: it runs through cmd.exe, a shell, and run_program "
                               "starts no shell")
    elif not os.access(path, os.X_OK):
        raise ProgramError(f"{name}: {program} cannot be executed (its mode has no x for this user)")


def _candidates(folder: str, program: str, environment: Mapping[str, str]) -> list[str]:
    if not WINDOWS:
        return [os.path.join(folder, program)]
    extensions = [e for e in (_get(environment, "PATHEXT") or ".COM;.EXE").split(";") if e and e.lower() not in (".bat", ".cmd")]
    if os.path.splitext(program)[1].lower() in [e.lower() for e in extensions]:
        return [os.path.join(folder, program)]
    return [os.path.join(folder, program + extension) for extension in extensions]


def _absolute(path: str) -> str:
    """An absolute path without a change of `..` (a link before `..` leads elsewhere than its text)."""
    return path if os.path.isabs(path) else os.path.join(os.getcwd(), path)


def _get(environment: Mapping[str, str], key: str) -> str | None:
    """A variable of an environment; on Windows its name in any case."""
    if not WINDOWS:
        return environment.get(key)
    for name, value in environment.items():
        if name.upper() == key:
            return value
    return None


def _strength(way: tuple) -> int:
    """A way is as strong as its first step: the plan, then the short way, then the kill."""
    return _STRENGTH[way[0][0]]


def _how(exit_code: int | None, sig: int | None) -> str:
    if sig is not None:
        try:
            return f"signal {signal.Signals(sig).name}"
        except ValueError:
            return f"signal {sig}"
    if exit_code is None:
        return "how it ended is not known"
    return f"exit code {exit_code}"


def _text(error: BaseException) -> str:
    return str(error) or type(error).__name__


def _os_text(error: OSError) -> str:
    return error.strerror or str(error)


__all__ = ["ProgramError", "ProgramResult", "run_program"]
