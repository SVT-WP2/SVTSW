"""The clean-up of a test, and the safe state of the setup (D14 of #472).

**What must happen so that the chip is safe is not known here** (question 1 of #472). The tool gives it a place: the
key `safeState` of the local file (never of a document, D7), which the ITS3 team fills in without a change of the code.

- **When.** After every end of a test that touched the setup and did not end in the normal way: an abort, the time
  limit, a step that failed, a program that ended without what the table of the outcome needs, an exception, Ctrl+C
  or a signal to the tool. A normal end: the program ended by itself, and the table gave its status (`outcome.py`).
  With `after: always`, after every test that touched the setup.
- **How.** The command of the local file, in the tree, with the environment of the programs (when it could be made;
  else the one of the tool), through `run_program` with its time limit (`timeoutSeconds`) and a short stop plan (5 s
  after the interrupt, 5 s after the terminate); its output goes into `safe_state.log`. In a clean-up the kit has
  muted the abort: **an abort does not cut it**, only its time limit does. Ctrl+C and a signal to the tool still do
  (the kit's stop plan, or its short way): the summary then says `failed`.
- **Its log**: the tool writes `safe_state.log` itself (`SafeStateLog`, the `on_line` of the command), not through the
  `output_file` of the kit: a log that cannot be opened or written (a full disk, which may be why the test broke) must
  not stop the command. A failure is one WARNING; the lines then go only to the log of the tool (DEBUG, by the kit).
- **Before it**: the memory of the loaded firmware is deleted (the safe state may switch the test system or the FPGA
  board off), and the tool waits out its progress interval (0.5 s), so that the progress event of the step reaches
  the host at once (the kit has just sent the last event of the test). **Nothing of this may stop the safe state**:
  each is in its own `try`, and a failure is a WARNING (a progress line that a broken pipe cannot print, a memory that
  cannot be deleted, a log that cannot be written).
- **What the summary says**: `safeState` is `not needed` (a normal end with `after: abnormal`, or a test that ended
  before it touched the setup), `done`, `failed` (also: cut), or `not set` (no key, and not `--mock`: one WARNING).
  A failure also goes into `cleanupErrors` of the kit.

**The one clean-up function of the tool** (`Cleanup.run`) is registered before the first step that touches the
setup. The kit runs the clean-up functions in the reverse order of their registration, and the tool must end within
its `abortGraceSeconds`: so it is one function with a fixed order:

1. What must stop at once: the scope capture of the test is told to stop, without a wait (#497, `scope/capture.py`).
2. The safe state, when it is due. It runs also when part 1 failed or was cut by Ctrl+C.
3. What may wait: the wait for the scope capture, `joinTimeoutSeconds` after a normal end, at most 30 s after any other
   end, none after Ctrl+C or a signal to the tool (in the test or in this clean-up). It runs also when the safe state
   failed or was cut.

Each part of the scope goes through `quietly`: a failure of the scope is a WARNING, and can never skip or hold up the
safe state.
"""

from __future__ import annotations

from svt_tool_kit import ProgramError, run_program
from svt_tool_kit.engine import interruption
from svt_tool_kit.testtool import TestContext

from its3tool.local import ALWAYS, Settings
from its3tool.memory import FpgaMemory
from its3tool.outcome import how_it_ended
from its3tool.programs import safe_state_command

LOG_FILE = "safe_state.log"
NAME = "the safe state"
# The stop plan of the safe state command at its time limit, or at Ctrl+C: short, so that the end of a test stays
# within its abortGraceSeconds (local.END_SECONDS_MAX).
STOP_S = 5
NOT_NEEDED, DONE, FAILED, NOT_SET = "not needed", "done", "failed", "not set"
NOT_SET_WARNING = "No safe state step is set (safeState of the local file): the setup is as the programs left it"
PROGRESS = "Bringing the setup into its safe state (safeState of the local file)"


class SafeStateFailed(Exception):
    """The safe state command failed: the kit puts the message into `cleanupErrors`."""


class Cleanup:
    """The one clean-up function of a test that touched the setup. `normal_end` is set by the test, after the outcome
    of a normal end; every other way out leaves it False. `cut`: the test was ended by Ctrl+C or a signal to the tool.
    `capture`: the scope capture of the test (`scope.capture.Capture`), when it has one."""

    def __init__(self, ctx: TestContext, settings: Settings, environment: dict[str, str] | None):
        self.ctx = ctx
        self.settings = settings
        self.environment = environment
        self.normal_end = False
        self.cut = False
        self.capture = None

    def run(self) -> None:
        cut = self.cut
        try:
            try:
                # 1. What must stop at once: the scope capture is told to stop, without a wait.
                self.quietly("tell the scope capture to stop", self.stop_capture)
            finally:
                # 2. The safe state: also after a failure or Ctrl+C in part 1.
                self.safe_state()
        except BaseException as e:
            cut = cut or interruption(e) is not None
            raise
        finally:
            # 3. What may wait: the end of the scope capture; no wait after Ctrl+C or a signal (the tool must end).
            self.quietly("wait for the scope capture", lambda: self.finish_capture(cut), anyway="the test ends without it")

    def stop_capture(self) -> None:
        if self.capture is not None:
            self.capture.stop()

    def finish_capture(self, cut: bool) -> None:
        if self.capture is not None:
            self.capture.finish(normal=self.normal_end, cut=cut)

    def safe_state(self) -> None:
        ctx, safe = self.ctx, self.settings.safe_state
        if self.normal_end and (safe is None or safe.after != ALWAYS):
            ctx.summary["safeState"] = NOT_NEEDED
            return
        if safe is None:
            ctx.log.warning(NOT_SET_WARNING)
            ctx.summary["safeState"] = NOT_SET
            return
        if self.normal_end:
            ctx.log.info("The safe state step runs after every test (safeState.after: always)")
        else:
            ctx.log.warning("The test did not end in the normal way: the safe state step runs")
        # Failed until it is done: a cut (Ctrl+C, a signal) leaves it so.
        ctx.summary["safeState"] = FAILED
        log = SafeStateLog(ctx)
        try:
            self.quietly("forget the loaded firmware", self.forget_firmware)
            self.quietly("wait out the progress interval", lambda: ctx.sleep(progress_interval()))
            self.quietly("send the progress event of the safe state", lambda: ctx.progress(message=PROGRESS))
            result = run_program(
                ctx,
                safe_state_command(self.settings),
                cwd=self.settings.mosaix_root,
                env=self.environment,
                on_line=log.on_line,
                timeout_seconds=safe.timeout_seconds,
                interrupt_seconds=STOP_S,
                terminate_seconds=STOP_S,
                name=NAME,
            )
        except ProgramError as e:
            raise SafeStateFailed(f"The safe state step could not be started: {e}") from None
        except (KeyboardInterrupt, SystemExit):
            ctx.log.error("The safe state step was cut: the setup may not be safe. See %s, and bring it into its safe state by hand",
                          LOG_FILE)
            raise
        finally:
            log.close()
        if result.ended_by == "timeout":
            raise SafeStateFailed(f"The safe state step ran longer than {_seconds(safe.timeout_seconds)} s and was ended: see {LOG_FILE}")
        if result.exit_code != 0:
            raise SafeStateFailed(f"The safe state step failed ({how_it_ended(result)}): see {LOG_FILE}")
        ctx.summary["safeState"] = DONE
        ctx.log.info("The setup is in its safe state (%.1f s)", result.seconds)

    def forget_firmware(self) -> None:
        """The safe state may switch the test system or the FPGA board off: after it, what is loaded is not known."""
        fpga = self.ctx.summary.get("fpga")
        if isinstance(fpga, dict):
            fpga["now"] = None
        memory = FpgaMemory(self.settings.state_dir, self.ctx.log)
        try:
            memory.delete()
        except OSError as e:
            self.ctx.log.warning("The memory of the FPGA %s cannot be deleted before the safe state (%s): it may name a firmware "
                                 "that the safe state takes away. Delete it, or set fpga.alwaysProgram", memory.path,
                                 e.strerror or e)

    def quietly(self, what: str, step, anyway: str = "the safe state step runs anyway") -> None:
        """A step of the clean-up around the safe state command, which must not stop it: an exception is a WARNING.
        Ctrl+C and a signal to the tool go on (they cut the safe state, as they do while it runs)."""
        try:
            step()
        except Exception as e:
            self.ctx.log.warning("The clean-up could not %s (%s): %s", what, str(e) or type(e).__name__, anyway)


class SafeStateLog:
    """The `on_line` of the safe state command: each line appended to `safe_state.log` of the output folder, opened at
    the first line. It never raises: a log that cannot be opened or written is one WARNING, and the lines after it are
    dropped here (the kit still writes each line to the log of the tool at DEBUG). An exception of `on_line` would make
    the kit stop the command."""

    def __init__(self, ctx: TestContext):
        self.ctx = ctx
        self.file = None
        self.broken = False

    def on_line(self, line: str) -> None:
        if self.broken:
            return
        path = None
        try:
            path = self.ctx.output_dir / LOG_FILE
            if self.file is None:
                self.file = open(path, "a", encoding="utf-8", newline="")
            self.file.write(line + "\n")
            self.file.flush()
        except Exception as e:
            self.broken = True
            self.close()
            try:
                self.ctx.log.warning("The output of the safe state step cannot be written to %s (%s): its lines go only to the "
                                     "log of the tool now", path, getattr(e, "strerror", None) or str(e) or type(e).__name__)
            except Exception:
                pass

    def close(self) -> None:
        file, self.file = self.file, None
        if file is not None:
            try:
                file.close()
            except Exception:
                pass  # the data that the close would have written is lost: the WARNING is out already, or comes


def progress_interval() -> float:
    """The progress interval of the tool (0.5 s; the kit's test helper sets 0): the kit sends the last progress event of
    the test right before the clean-up, and holds a new one for this long."""
    from its3tool.tool import tool  # here: tool.py imports the test types, and through them this module

    return tool.progress_interval_seconds


def _seconds(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)
