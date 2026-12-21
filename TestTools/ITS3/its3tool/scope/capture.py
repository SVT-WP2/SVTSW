"""The scope capture of a test (#497 of #472): today's capture code runs in a thread of its own next to the program of
the test, as today's script runs it (its `_maybe_start_scope_watcher` and `_finish_scope_watcher`).

- **The start**, in step 7, before the program (`steps.py`): the settings of the scope are written into the output
  folder (`scope-settings.json`: the defaults of the model, `scope.settings` of the setup configuration laid over them,
  `visa_address` from `scope.address`, `output_dir` the folder `scope/` of the output folder). Then
  `ScopeModeWatcher.run` starts in a daemon thread, with the label of the chip and the time limit
  `scope.timeoutSeconds`; it reads its settings from that file.
- **While the program runs**, the capture watches the status file of the program, captures at each drive, and makes
  the stop file, so that the drive ends early: as today.
- **The end**, in the one clean-up function of the tool (`safe_state.Cleanup.run`), in this order: `stop()` tells the
  capture to stop, without a wait; then the safe state step, when it is due; then `finish()` waits for the capture:
  `scope.joinTimeoutSeconds` after a normal end, at most `ABNORMAL_WAIT_S` (30 s) after any other end, and not at all
  after Ctrl+C or a signal to the tool (the tool must end; the agent kills it 10 s after its SIGTERM). An abort that
  comes while the tool waits after a normal end cuts the wait to 30 s from the abort; Ctrl+C or a signal during the
  wait ends it at once. A capture that has not ended by then is left: its thread is a daemon, and ends with the tool.
  The summary says so.
- **A failure of the capture never changes the outcome of the test**, as today: it is logged, and it is in the summary
  (`scope.error`: the exception that ended the capture, or else its first ERROR line). A capture that cannot even
  start leaves the program to run without it.

**The handshake files.** The real test programs use two fixed paths in /tmp (`scope_mode_watcher.STATUS_FILE` and
`STOP_FILE`), so one capture runs on a computer at a time; a setup runs one test at a time, so that holds. Under
`--mock` and in the tests (`Settings.scope_files_in_output`) the two files are files of the output folder, and the
program gets their paths in `ITS3_STANDIN_SCOPE_STATUS_FILE` and `ITS3_STANDIN_SCOPE_STOP_FILE` (only the stand-in reads
them): two simulated setups on one computer do not see each other's files.

**The dry run** (`scope.dryRun`, and always under `--mock`): the capture never loads a driver and never opens the
scope; it writes one `<name>.DRYRUN.txt` per drive into `scope/`. A real capture needs `pyvisa` and `pyvisa-py`, the
extra `scope` of the package: the precheck refuses it without them (`has_driver_packages`, which imports nothing), and
the drivers import them only when a real capture starts (`acquire.load_scope_class`).
"""

from __future__ import annotations

import importlib.util
import json
import logging
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from its3tool.scope.models import DEFAULTS
from its3tool.scope.scope_mode_watcher import STATUS_FILE, STOP_FILE, ScopeCaptureConfig, ScopeModeWatcher

# The logger of the capture code (scope_mode_watcher.log): a child of the logger of the tool.
log = logging.getLogger("its3tool.scope")

# The models that the tool takes: those of the drivers (acquire.MODEL_REGISTRY), each with its defaults.
MODELS = tuple(DEFAULTS)
SETTINGS_FILE = "scope-settings.json"
FOLDER = "scope"
# Under --mock and in the tests: the two files of the handshake, in the output folder, with the names of today.
STATUS_FILE_NAME = Path(STATUS_FILE).name
STOP_FILE_NAME = Path(STOP_FILE).name
STATUS_VARIABLE = "ITS3_STANDIN_SCOPE_STATUS_FILE"
STOP_VARIABLE = "ITS3_STANDIN_SCOPE_STOP_FILE"
# The longest wait for the capture after an end that is not normal (an abort, the time limit, a failure), and after an
# abort that comes while the tool waits after a normal end. Counted in the time of an end (steps.ABORT_GRACE_SECONDS).
ABNORMAL_WAIT_S = 30
# The longest single wait for the thread: Ctrl+C and the signals reach Python between two.
SLICE_S = 0.25
THREAD_NAME = "scope-capture"
# The packages of a real capture: the extra "scope" of the package (pyproject.toml).
DRIVER_PACKAGES = ("pyvisa", "pyvisa_py")
NEEDS_EXTRA = 'The scope capture needs the extra "scope" of its3tool: pip install "svt-its3-test-tool[scope]"'
# The longest error text in the summary.
ERROR_MAX = 500
# The captures whose thread still runs, of this test and of earlier tests (a capture that was left): each thread takes
# itself out at its end.
RUNNING: set = set()


@dataclass(frozen=True)
class ScopePlan:
    """`scope` of a checked setup configuration (`documents.scope_plan`), for a test with `scopeCapture: true`."""

    model: str  # labmaster_mcm or dsa91204a
    address: str  # the VISA address, a network address
    settings: dict  # laid over the defaults of the model; never changed
    points: int  # -1: the value of the settings; 0: all points
    pre_capture_delay_seconds: float
    timeout_seconds: float  # the longest run of the capture
    join_timeout_seconds: float  # the wait for the capture after a normal end
    connect_attempts: int
    connect_backoff_seconds: float
    skip_setup: bool
    dry_run: bool


def has_driver_packages() -> bool:
    """Whether `pyvisa` and `pyvisa-py` can be imported, without importing them. A name that is None in `sys.modules`
    cannot be imported (a test patches a package away so)."""
    for name in DRIVER_PACKAGES:
        if name in sys.modules:
            if sys.modules[name] is None:
                return False
            continue
        try:
            if importlib.util.find_spec(name) is None:
                return False
        except (ImportError, ValueError):
            return False
    return True


def scope_settings(plan: ScopePlan, scope_dir: Path) -> dict:
    """The settings of the capture: the defaults of the model, `scope.settings` over them, and the two keys that the
    tool sets."""
    return {**DEFAULTS[plan.model], **plan.settings, "visa_address": plan.address, "output_dir": str(scope_dir)}


def handshake_files(output_dir: Path, in_output: bool) -> tuple[str, str]:
    """The status file and the stop file of the handshake: the fixed paths of the real programs, or (under --mock and
    in the tests) two files of the output folder."""
    if in_output:
        return str(output_dir / STATUS_FILE_NAME), str(output_dir / STOP_FILE_NAME)
    return STATUS_FILE, STOP_FILE


class Capture:
    """The capture of one test: `start` before the program, `stop` and `finish` in the clean-up of the tool. The
    summary of the test gets `scope: {captures, sawDriving, ended, dryRun, error}` at once, and its values at the
    end (null where not known).

    Whether the thread of the capture has ended is its own record (`ended`, set in a `finally` of the thread), never
    `Thread.is_alive()`: in Python 3.12 a Ctrl+C or a signal that interrupts `Thread.join()` marks a thread that still
    runs as stopped (bpo-45274). The tool waits on a lock that the thread releases at its end (`_running`): one call of
    C per slice, which an interrupt leaves whole."""

    def __init__(self, ctx, plan: ScopePlan, label: str, *, dry_run: bool, files_in_output: bool):
        self.ctx = ctx
        self.plan = plan
        self.label = label
        self.dry_run = dry_run
        self.files_in_output = files_in_output
        self.status_file, self.stop_file = handshake_files(Path(ctx.output_dir), files_in_output)
        self.stop_event = threading.Event()
        self.thread: threading.Thread | None = None
        self.watcher: ScopeModeWatcher | None = None
        self.returned: dict | None = None  # what ScopeModeWatcher.run returned
        self.failure: str | None = None  # the exception that ended it
        self.ended = False  # set by the thread of the capture, at its very end
        # Held from the start; the thread of the capture releases it at its end: the tool waits on it.
        self._running = threading.Lock()
        self.errors = ErrorLines()
        self.summary: dict = {"captures": 0, "sawDriving": False, "ended": None, "dryRun": dry_run, "error": None}
        ctx.summary["scope"] = self.summary

    def start(self, environment: dict[str, str]) -> dict[str, str]:
        """Start the capture, and return the environment of the program: under --mock and in the tests with the paths
        of the two files of the handshake (also when the capture cannot start: the program drives anyway, as a real
        one does). A capture that cannot start is an ERROR line and the error of the summary; the test goes on without
        it."""
        if self.files_in_output:
            environment = {**environment, STATUS_VARIABLE: self.status_file, STOP_VARIABLE: self.stop_file}
        try:
            self._start()
        except Exception as e:
            self.thread = None
            self.summary["error"] = _cut(f"The scope capture could not start: {_text(e)}")
            self.ctx.log.error("%s: the program runs without it", self.summary["error"])
        return environment

    def _start(self) -> None:
        if RUNNING:
            # A capture of an earlier test that did not end in its wait (the tool runs on under serve): it ends at its
            # next look, but it may still finish an acquisition, hold the scope, and touch the stop file once.
            self.ctx.log.warning("An earlier scope capture still runs (%d, left after its test): this capture may not "
                                 "reach the scope, and a drive may end early", len(RUNNING))
        output_dir = Path(self.ctx.output_dir)
        scope_dir = output_dir / FOLDER
        settings_file = output_dir / SETTINGS_FILE
        with open(settings_file, "w", encoding="utf-8", newline="") as file:
            file.write(json.dumps(scope_settings(self.plan, scope_dir), ensure_ascii=False, indent=2) + "\n")
        config = ScopeCaptureConfig(
            model=self.plan.model,
            scope_config=str(settings_file),
            points=self.plan.points,
            output_dir=str(scope_dir),
            label=self.label,
            dry_run=self.dry_run,
            pre_capture_delay_s=self.plan.pre_capture_delay_seconds,
            connect_attempts=self.plan.connect_attempts,
            connect_backoff_s=self.plan.connect_backoff_seconds,
            skip_setup=self.plan.skip_setup,
            status_file=self.status_file,
            stop_file=self.stop_file,
        )
        self.watcher = ScopeModeWatcher(config)
        self.thread = threading.Thread(target=self._run, name=THREAD_NAME, daemon=True)
        self.errors.owner = self.thread
        self._running.acquire()
        RUNNING.add(self)
        log.addHandler(self.errors)
        try:
            self.thread.start()
        except BaseException:
            # Not started ("can't start new thread", or Ctrl+C in the middle): as a capture that never started, so that
            # finish() does not wait on a lock that no thread releases.
            log.removeHandler(self.errors)
            RUNNING.discard(self)
            self.thread = None
            self._running.release()
            raise
        self.ctx.log.info("The scope capture started: %s at %s%s, the label %s, at most %s s; its files go into %s/",
                          self.plan.model, self.plan.address, " (a dry run: the scope is not opened)" if self.dry_run else "",
                          self.label, _number(self.plan.timeout_seconds), FOLDER)

    def _run(self) -> None:
        """The thread of the capture. Nothing comes out of it: a failure is kept for the summary. Its end is recorded
        last, whatever happened."""
        try:
            self.returned = self.watcher.run(self.plan.timeout_seconds, stop_event=self.stop_event)
        except Exception as e:
            self.failure = _cut(f"The scope capture failed: {_text(e)}")
            log.exception("%s", self.failure)
        finally:
            self.ended = True
            RUNNING.discard(self)
            self._running.release()

    def stop(self) -> None:
        """Tell the capture to stop, without a wait: it ends at its next look at the status file (0.25 s), or when the
        acquisition that it is in has ended."""
        self.stop_event.set()

    def finish(self, normal: bool, cut: bool) -> None:
        """Wait for the capture (`normal`: the test ended in the normal way; `cut`: Ctrl+C or a signal to the tool), and
        fill the summary. A capture that has not ended by then is left. Ctrl+C or a signal during the wait ends the
        wait: the summary says that the capture was left (when it still runs), and the interrupt goes on."""
        if self.thread is None:
            return  # it never started: the summary has the error
        limit = 0.0 if cut else self.plan.join_timeout_seconds if normal else min(self.plan.join_timeout_seconds, ABNORMAL_WAIT_S)
        waited = [f"{_number(limit)} s of the wait after the test"]
        interrupted = False
        try:
            self._wait(limit, waited)
        except BaseException:
            interrupted = True
            raise
        finally:
            log.removeHandler(self.errors)
            self._record(waited[0], cut or interrupted)

    def _wait(self, limit: float, waited: list[str]) -> None:
        """Wait up to `limit` seconds, in slices; an abort (also one that came during the safe state after a normal
        end) cuts the wait to ABNORMAL_WAIT_S from the moment it is seen. `waited[0]` says how long, for the summary."""
        deadline = time.monotonic() + limit
        abort_seen = False
        while not self.ended:
            now = time.monotonic()
            if not abort_seen and self.ctx.aborted:
                abort_seen = True
                if now + ABNORMAL_WAIT_S < deadline:
                    deadline = now + ABNORMAL_WAIT_S
                    waited[0] = f"{_number(ABNORMAL_WAIT_S)} s of the abort"
            left = deadline - now
            if left <= 0:
                return
            if self._running.acquire(timeout=min(left, SLICE_S)):
                self._running.release()  # the thread has ended; the lock is not used again

    def _record(self, waited: str, cut: bool) -> None:
        summary = self.summary
        if not self.ended:
            summary["captures"] = self.watcher.n_captures
            summary["sawDriving"] = True if summary["captures"] else None
            summary["ended"] = None
            if cut:
                summary["error"] = ("The scope capture was not waited for (Ctrl+C or a signal to the tool): it was left, "
                                    "and ends with the tool")
            else:
                summary["error"] = f"The scope capture did not end within {waited}: it was left, and ends with the tool"
            self.ctx.log.warning("%s (%d capture(s) so far)", summary["error"], summary["captures"])
            return
        if self.returned is not None:
            summary["captures"] = self.returned.get("captures")
            summary["sawDriving"] = self.returned.get("saw_driving")
            summary["ended"] = self.returned.get("ended")
        else:
            summary["captures"] = self.watcher.n_captures
            summary["sawDriving"] = True if summary["captures"] else None
        summary["error"] = self.failure or self.errors.text()
        if summary["error"] is None:
            self.ctx.log.info("The scope capture ended (%s): %s capture(s), driving seen: %s", summary["ended"],
                              summary["captures"], summary["sawDriving"])
        else:
            self.ctx.log.warning("The scope capture ended (%s) with an error: %s. The outcome of the test does not change",
                                 summary["ended"], summary["error"])


class ErrorLines(logging.Handler):
    """The ERROR lines of the thread of one capture, on the logger of the capture code: the first one goes into the
    summary. Records of another thread are not counted."""

    def __init__(self):
        super().__init__(logging.ERROR)
        self.owner: threading.Thread | None = None
        self.first: str | None = None
        self.count = 0

    def emit(self, record: logging.LogRecord) -> None:
        if threading.current_thread() is not self.owner:
            return
        self.count += 1
        if self.first is None:
            self.first = _cut(record.getMessage())

    def text(self) -> str | None:
        if self.first is None:
            return None
        if self.count == 1:
            return self.first
        return f"{self.first} (and {self.count - 1} more ERROR line(s): see the log of the tool)"


def _text(error: BaseException) -> str:
    return str(error) or type(error).__name__


def _cut(text: str) -> str:
    return text if len(text) <= ERROR_MAX else text[:ERROR_MAX - 3] + "..."


def _number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)
