"""The test profile `test/0.1` of the tool contract: a tool that runs tests, with one command, `RunTest`.

A test family registers its test types as plain functions; the kit does the rest: the two configurations, the output
folder, the progress, the abort, the clean-up, the outcome and `result.json`.

```python
from svt_tool_kit import Param
from svt_tool_kit.testtool import TestContext, TestResult, TestTool

tool = TestTool(name="dummy-tool", version="0.1.0", command="dummytool", family="Dummy",
                description="Simulated measurements, for trying the chain without hardware.")

@tool.test_type(name="VoltageSweep", summary="Sweep a voltage and record the current",
                test_config={"points": Param("integer", required=True, minimum=1)},
                setup_config={"voltmeter": Param("object", required=True)}, abort_grace_seconds=10)
def voltage_sweep(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: ctx.log.info("output off"))        # runs on every way out
    for step in range(1, ctx.test_config["points"] + 1):
        ctx.check_abort()                                      # an abort point
        ctx.summary["points"] = step                           # what the result says if the test is cut off here
        ctx.progress(step=step, total_steps=ctx.test_config["points"])
        ctx.sleep(0.2)                                         # a wait that an abort ends
    return TestResult.success("All points measured")
```

The path of a `RunTest`:

1. The checks (steps 1 to 8). A refusal is an `Error` reply: nothing ran and no file was written. Steps 2 to 7 never
   touch the hardware and never write: they are the precheck of `RunTest` (`engine.validate` runs it, so `run` refuses
   a wrong step before step 1). The precheck of a test type may get the settings of the tool, and look at the files
   of the computer with them. Step 8, in the command: the output folder is made, or must be empty.
2. The test (steps 9 to 13). From here on the reply is always `Success`, with a `resultStatus`: how the test function
   ends decides the outcome (`SUCCESS`, `PARTIAL_SUCCESS`, `FAILURE`, `ERROR`, `CANCELLED`); the clean-up functions
   run, the last one first; `result.json` is written. After Ctrl+C or a signal the kit still runs the clean-up and
   writes `result.json` (`CANCELLED`), then lets the interrupt go up: the tool ends without a reply.

See the contract page, "Test tools: the profile test/0.1", and README.md, "A test tool".
"""

from __future__ import annotations

import copy
import inspect
import json
import logging
import math
import os
import re
import tempfile
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Callable, Iterator, Mapping

from svt_tool_kit.abort import AbortFlag, Aborted
from svt_tool_kit.data import DuplicateKeyError, _no_constant, loads_json
from svt_tool_kit.engine import Step, interruption, run_steps
from svt_tool_kit.events import json_object
from svt_tool_kit.modes.describe import describe_params
from svt_tool_kit.params import check_document
from svt_tool_kit.registry import Level, Param, check_schema, make_spec
from svt_tool_kit.replies import ToolError, bad_request, conflict, failed
from svt_tool_kit.tool import Tool, _text, argument_count

if TYPE_CHECKING:
    from svt_tool_kit.events import RequestEvents
    from svt_tool_kit.registry import CommandContext

log = logging.getLogger("svt_tool_kit.testtool")

PROFILE = "test/0.1"
COMMAND = "RunTest"
RESULT_FILE = "result.json"

# The values of `resultStatus`: the DB enum `testResultStatus`.
SUCCESS = "SUCCESS"
PARTIAL_SUCCESS = "PARTIAL_SUCCESS"
FAILURE = "FAILURE"
ERROR = "ERROR"
CANCELLED = "CANCELLED"
RESULT_STATUSES = (SUCCESS, PARTIAL_SUCCESS, FAILURE, ERROR, CANCELLED)

STOPPED_TEXT = "the tool was stopped"

# How long the rename and the removal of result.json.part are tried again (Windows: a scanner holds the new file), and
# the wait between two tries: short, so that Ctrl+C and the signals get through.
REPLACE_WAIT_S = 1.0
REPLACE_PAUSE_S = 0.05

RUN_TEST_PARAMS = {
    "testType": Param("string", required=True, description="one of the test types of the tool"),
    "testConfig": Param(
        "document", required=True,
        description="the test type configuration, what to measure: a JSON or JSON5 text, or an object",
    ),
    "setupConfig": Param(
        "document", required=True,
        description="the test setup configuration, the instruments and the settings of the setup: a JSON or JSON5 "
        "text, or an object",
    ),
    "dut": Param("object", required=True, description="the device under test; name is required"),
    "outputDir": Param("string", required=True, description="the folder for the files of this run: new or empty"),
    "meta": Param("object", description="anything the host wants in result.json; the tool copies it unread"),
}

# The message of json5 for a key given twice, for example: Duplicate key "a" found in object.
_JSON5_DUPLICATE = re.compile(r'Duplicate key "(.*)" found in object')


@dataclass(frozen=True)
class TestResult:
    """How a test ended, when it ended by itself. Make it with one of the four makers; a test is cancelled by
    raising `Aborted`, not with a result.

    `summary`: the summary of the outcome; None (not given) uses `ctx.summary` as it is at the end."""

    __test__ = False  # not a test class of pytest

    status: str
    message: str = ""
    summary: dict | None = None

    def __post_init__(self):
        if self.status not in (SUCCESS, PARTIAL_SUCCESS, FAILURE, ERROR):
            raise ValueError(
                f"the status of a TestResult is {SUCCESS}, {PARTIAL_SUCCESS}, {FAILURE} or {ERROR}, not {self.status!r} "
                "(a test is cancelled by raising Aborted)"
            )
        if not isinstance(self.message, str):
            raise TypeError(f"the message of a TestResult is a text, not {type(self.message).__name__}")
        if self.summary is not None and not isinstance(self.summary, dict):
            raise TypeError(f"the summary of a TestResult is a dict, not {type(self.summary).__name__}")

    @classmethod
    def success(cls, message: str, summary: dict | None = None) -> TestResult:
        """The device passed the test."""
        return cls(SUCCESS, message, summary)

    @classmethod
    def partial_success(cls, message: str, summary: dict | None = None) -> TestResult:
        """The device passed a part of the test."""
        return cls(PARTIAL_SUCCESS, message, summary)

    @classmethod
    def failure(cls, message: str, summary: dict | None = None) -> TestResult:
        """The device failed the test."""
        return cls(FAILURE, message, summary)

    @classmethod
    def error(cls, message: str, summary: dict | None = None) -> TestResult:
        """The test could not be done: an instrument did not answer."""
        return cls(ERROR, message, summary)


@dataclass(frozen=True)
class TestTypeSpec:
    """One test type of a test tool (`TestTool.test_type`)."""

    __test__ = False

    name: str
    summary: str
    func: Callable[[TestContext], TestResult]
    test_config: dict[str, Param]
    setup_config: dict[str, Param]
    # precheck(test_config, setup_config, dut), or precheck(test_config, setup_config, dut, settings).
    precheck: Callable[..., None] | None = None
    abort_grace_seconds: float = 30
    # True when the precheck takes the fourth argument, the settings of the tool.
    precheck_settings: bool = False


@dataclass(frozen=True)
class _Checked:
    """A request of `RunTest` after the checks of step 1: what the test function gets."""

    spec: TestTypeSpec
    test_config: dict
    setup_config: dict
    test_config_text: str
    setup_config_text: str
    dut: dict
    meta: dict


class TestTool(Tool):
    """A tool of the profile `test/0.1`: a `Tool` with the command `RunTest` and the test types of one test family.

    - `family`: the test family, as the database will name it. A text that is not empty, without spaces at its ends.
    - `progress_interval_seconds`: the limit of the `progress` events of a test: at most one per this time (0.5 s),
      plus the last one before the reply (`TestContext.progress`). 0 sends every event.
    """

    __test__ = False
    PROFILES = (PROFILE,)

    def __init__(
        self,
        name: str,
        version: str,
        command: str,
        family: str,
        description: str,
        progress_interval_seconds: float = 0.5,
    ):
        super().__init__(name=name, version=version, command=command, description=description)
        self.family = _text("family", family)
        self.progress_interval_seconds = _interval(progress_interval_seconds)
        self._test_types: dict[str, TestTypeSpec] = {}
        # What the precheck of the request found, for the command that the engine runs right after it (`_run_test`):
        # the parameter values and the settings it was given, and its `_Checked`. Used once.
        self._prechecked: tuple[tuple, Any, _Checked] | None = None
        # Not through `self.command`: the precheck of RunTest also gets the settings of the tool, for the precheck of a
        # test type that takes them (`engine.validate`).
        self._add_command(
            make_spec(
                name=COMMAND,
                summary="Run one test and write its result into its output folder",
                level=Level.USER,
                func=self._run_test,
                params=RUN_TEST_PARAMS,
                changes_hardware=True,
                long=True,
                interruptible=True,
                precheck=self._precheck,
                precheck_settings=True,
            )
        )

    def __repr__(self) -> str:
        return f"TestTool({self.name} {self.version}, family {self.family}, {len(self._test_types)} test types)"

    # The test types.

    @property
    def test_types(self) -> Mapping[str, TestTypeSpec]:
        """The test types of the tool by name (read only)."""
        return MappingProxyType(self._test_types)

    def test_type(
        self,
        *,
        name: str,
        summary: str,
        test_config: dict[str, Param] | None = None,
        setup_config: dict[str, Param] | None = None,
        precheck: Callable[..., None] | None = None,
        abort_grace_seconds: float = 30,
    ) -> Callable[[Callable[[TestContext], TestResult]], Callable[[TestContext], TestResult]]:
        """Register the decorated function `func(ctx: TestContext) -> TestResult` as the test type `name`.
        A wrong registration raises `ValueError` at import time.

        - `name`: unique in the tool. A text that is not empty, without spaces at its ends.
        - `test_config`, `setup_config`: `{key: Param(...)}`, the keys that the test type reads from each document.
          A key of `testConfig` that the schema does not name is 400; a key of `setupConfig` that it does not name is
          kept: one setup configuration serves every test type of the setup.
        - `precheck(test_config, setup_config, dut)`: the rules that need both documents. It gets the checked
          documents, and raises `ToolError` to refuse. Or `precheck(test_config, setup_config, dut, settings)`: it
          also gets the settings of the tool (what the config hook returned, `ctx.settings` of the test that would
          run), for a rule that needs the config file of the computer. It never touches the hardware and never
          writes; with `settings` it may look at the files of the computer (does a file that a document names exist?).
        - `abort_grace_seconds`: how long the test may take to end after an abort, its clean-up included; a number
          above 0. The host reads it from describe; the kit does not enforce it.
        """

        def register(func: Callable[[TestContext], TestResult]) -> Callable[[TestContext], TestResult]:
            spec = make_test_type(
                name=name,
                summary=summary,
                func=func,
                test_config=test_config,
                setup_config=setup_config,
                precheck=precheck,
                abort_grace_seconds=abort_grace_seconds,
            )
            if spec.name in self._test_types:
                raise ValueError(f"Test type {spec.name} is registered twice")
            self._test_types[spec.name] = spec
            return func

        return register

    # What the tool adds to the frame.

    def check_registration(self) -> None:
        if not self._test_types:
            raise ValueError(f"{self.name} has no test type: register one with @tool.test_type")

    def describe_fields(self) -> dict:
        return {
            "family": self.family,
            "testTypes": [describe_test_type(self._test_types[name]) for name in sorted(self._test_types)],
        }

    # RunTest.

    def _precheck(self, settings, /, testType, testConfig, setupConfig, dut, outputDir, meta) -> None:
        """Steps 2 to 7: the checks that never touch the hardware and never write. The engine runs them after the
        parameter check, in every mode, with the settings of the tool, and then the command with the same values:
        `_run_test` takes what they found, so the documents are parsed, and the precheck of the test type runs, once
        per request."""
        values = (testType, testConfig, setupConfig, dut, outputDir, meta)
        self._prechecked = None
        self._prechecked = (values, settings, self.check_request(*values, settings=settings))

    def check_request(self, test_type, test_config, setup_config, dut, output_dir, meta, settings=None) -> _Checked:
        """Steps 2 to 7 of `RunTest`, on the converted parameters. Raises `ToolError`; returns what the test gets.
        `settings`: the settings of the tool, for a precheck of a test type that takes them (None when not given)."""
        spec = self._test_types.get(test_type)
        if spec is None:
            names = ", ".join(sorted(self._test_types))
            raise bad_request(f"{test_type} is not a test type of {self.name} (its test types: {names})")
        if not output_dir.strip():
            raise bad_request("outputDir is empty: it is the folder for the files of this run")
        test_document, test_text = parse_document("testConfig", test_config)
        setup_document, setup_text = parse_document("setupConfig", setup_config)
        checked_test = check_document("testConfig", spec.test_config, test_document, allow_unknown=False)
        checked_setup = check_document("setupConfig", spec.setup_config, setup_document, allow_unknown=True)
        checked_dut = _json_value("dut", dut)
        name = checked_dut.get("name")
        if name is None:
            raise bad_request("dut: missing required key 'name'")
        if not isinstance(name, str):
            raise bad_request("dut: invalid type for 'name': expected string")
        if not name.strip():
            raise bad_request("dut: the name is empty")
        checked_meta = _json_value("meta", meta if meta is not None else {})
        if spec.precheck is not None:
            try:
                documents = (copy.deepcopy(checked_test), copy.deepcopy(checked_setup), copy.deepcopy(checked_dut))
                if spec.precheck_settings:
                    # The settings as they are, not a copy: the test function gets the same object as ctx.settings.
                    spec.precheck(*documents, settings)
                else:
                    spec.precheck(*documents)
            except ToolError:
                raise
            except BaseException as e:
                cause = interruption(e)
                if cause is e:
                    raise
                if cause is not None:
                    raise cause from None
                log.exception("The precheck of %s failed", spec.name)
                raise failed(f"The precheck of {spec.name} failed: {_error_text(e)}") from None
        return _Checked(spec, checked_test, checked_setup, test_text, setup_text, checked_dut, checked_meta)

    def _run_test(self, ctx: CommandContext, testType, testConfig, setupConfig, dut, outputDir, meta) -> dict:
        values = (testType, testConfig, setupConfig, dut, outputDir, meta)
        prechecked, self._prechecked = self._prechecked, None
        if (
            prechecked is not None
            and prechecked[1] is ctx.settings
            and all(given is kept for given, kept in zip(values, prechecked[0], strict=True))
        ):
            # The same objects that the precheck of this request checked (the engine passes the same parameters and
            # the same settings).
            checked = prechecked[2]
        else:
            # Called without the precheck right before it (not through the engine): the checks run here.
            checked = self.check_request(*values, settings=ctx.settings)
        output_dir = prepare_output_dir(outputDir)
        return _TestRun(self, ctx, checked, output_dir).run()


class TestContext:
    """What a test function gets: the request, the output folder, the summary, the progress, the abort, the clean-up.

    - `test_type`, `test_config`, `setup_config` (checked and converted, with the defaults; a copy for the test),
      `test_config_text`, `setup_config_text` (the text as given, or the JSON of a given object: a tool whose programs
      read a config file writes this text into the output folder), `dut`, `meta`, `output_dir` (absolute, empty at
      the start), `mock`, `settings`, `log` (the logger `<command>.tests.<testType>`).
    - `summary`: a dict that the test may fill as it goes. It is the summary of the outcome when the returned
      `TestResult` gives none, so a test that is cancelled or breaks in the middle still reports what it has.
    - `abort`: the `AbortFlag` of the request. `aborted`, `check_abort()` and `sleep(seconds)` are its abort points.
    - The thread that made it is the thread of the test: the test function and the clean-up functions run there, and
      `svt_tool_kit.run_program` runs only there.
    """

    __test__ = False

    def __init__(
        self,
        *,
        test_type: str,
        test_config: dict,
        setup_config: dict,
        test_config_text: str,
        setup_config_text: str,
        dut: dict,
        meta: dict,
        output_dir: Path,
        mock: bool,
        settings: Any,
        log: logging.Logger,
        abort: AbortFlag,
        progress: ProgressLimit,
    ):
        self.test_type = test_type
        self.test_config = test_config
        self.setup_config = setup_config
        self.test_config_text = test_config_text
        self.setup_config_text = setup_config_text
        self.dut = dut
        self.meta = meta
        self.output_dir = output_dir
        self.mock = mock
        self.settings = settings
        self.log = log
        self.abort = abort
        self.summary: dict = {}
        self._progress = progress
        self._cleanups: list[Callable[[], None]] = []
        # The thread of the test (`run_program` checks it).
        self._thread = threading.current_thread()

    @property
    def aborted(self) -> bool:
        """True once the host asked the test to stop."""
        return self.abort.requested

    def check_abort(self) -> None:
        """An abort point: raises `Aborted` when the host asked the test to stop. Returns during the clean-up."""
        self.abort.check()

    def sleep(self, seconds: float) -> None:
        """Wait `seconds`, and raise `Aborted` at once when the host asks the test to stop. During the clean-up it
        waits its whole time."""
        self.abort.sleep(seconds)

    def progress(
        self,
        *,
        step: int | None = None,
        total_steps: int | None = None,
        percent: float | None = None,
        message: str | None = None,
    ) -> None:
        """A `progress` event of the request, with the data `{"step", "totalSteps", "percent", "message"}`; a key is
        left out when it has no value. With `step` and `total_steps` and no `percent`, the kit computes `percent`
        (0 to 100, one decimal). A `percent` that the test gives is kept within 0 to 100.

        The limit: the first event is sent at once, and then one when `progress_interval_seconds` of the tool have
        passed since the last one sent. Otherwise only the newest call is kept, and sent at the next call that is late
        enough, or before the reply. So a test may call it for every sample."""
        self._progress.update(step=step, total_steps=total_steps, percent=percent, message=message)

    def on_cleanup(self, func: Callable[[], None]) -> Callable[[], None]:
        """Register a clean-up function, `func()`: it runs on every way out of the test (success, failure, abort, an
        exception, Ctrl+C, a signal), the last one registered first. Each runs in its own `try`; an error of one is
        logged and goes into `cleanupErrors`, and the others still run. While the clean-up runs the abort is not
        looked at. Returns `func`, so it can be a decorator."""
        if not callable(func):
            raise TypeError(f"on_cleanup: {func!r} is not a function")
        self._cleanups.append(func)
        return func


class ProgressLimit:
    """The `progress` events of one test, at most one per `interval` seconds, and always the last state."""

    def __init__(self, events: RequestEvents, interval: float, clock: Callable[[], float] = time.monotonic):
        self._events = events
        self._interval = interval
        self._clock = clock
        self._sent_at: float | None = None
        self._pending: dict | None = None
        # (step, total_steps) of the last call, when it gave both: the message of a cancelled test.
        self.last_step: tuple[int, int] | None = None

    def update(self, *, step=None, total_steps=None, percent=None, message=None) -> None:
        data = progress_data(step=step, total_steps=total_steps, percent=percent, message=message)
        self.last_step = (step, total_steps) if step is not None and total_steps is not None else None
        now = self._clock()
        if self._sent_at is None or now - self._sent_at >= self._interval:
            self._pending = None
            self._send(data, now)
        else:
            self._pending = data

    def flush(self) -> None:
        """Send the newest call that is still waiting (before the reply)."""
        if self._pending is not None:
            data, self._pending = self._pending, None
            self._send(data, self._clock())

    def _send(self, data: dict, now: float) -> None:
        self._sent_at = now
        self._events.progress(data)


def progress_data(*, step=None, total_steps=None, percent=None, message=None) -> dict:
    """The data of a `progress` event of a test. Raises `TypeError` or `ValueError` for a wrong value: a fault of the
    test."""
    for what, value in (("step", step), ("total_steps", total_steps)):
        if value is not None and (isinstance(value, bool) or not isinstance(value, int) or value < 0):
            raise TypeError(f"progress: {what} is a whole number of 0 or more, not {value!r}")
    if percent is not None:
        if isinstance(percent, bool) or not isinstance(percent, (int, float)) or not math.isfinite(percent):
            raise TypeError(f"progress: percent is a number, not {percent!r}")
        # 0 to 100, as the contract says, also for a percent that the test gives (100.00000000000001 of a division):
        # kept within, not refused, so that a progress event never ends a test.
        percent = min(100, max(0, percent))
    if message is not None and not isinstance(message, str):
        raise TypeError(f"progress: message is a text, not {type(message).__name__}")
    if percent is None and step is not None and total_steps:
        percent = round(min(100.0, max(0.0, step * 100.0 / total_steps)), 1)
    data: dict = {}
    for key, value in (("step", step), ("totalSteps", total_steps), ("percent", percent), ("message", message)):
        if value is not None:
            data[key] = value
    return data


class _TestRun:
    """Steps 9 to 13 of one `RunTest`: the test, the outcome, the clean-up, `result.json`, the reply data."""

    def __init__(self, tool: TestTool, ctx: CommandContext, checked: _Checked, output_dir: Path):
        self.tool = tool
        self.checked = checked
        self.spec = checked.spec
        self.output_dir = output_dir
        self.log = logging.getLogger(f"{tool.command_name}.tests.{self.spec.name}")
        self.progress = ProgressLimit(ctx.events, tool.progress_interval_seconds)
        self.test = TestContext(
            test_type=self.spec.name,
            test_config=copy.deepcopy(checked.test_config),
            setup_config=copy.deepcopy(checked.setup_config),
            test_config_text=checked.test_config_text,
            setup_config_text=checked.setup_config_text,
            dut=copy.deepcopy(checked.dut),
            meta=copy.deepcopy(checked.meta),
            output_dir=output_dir,
            mock=ctx.mock,
            settings=ctx.settings,
            log=self.log,
            abort=ctx.abort,
            progress=self.progress,
        )
        # The first KeyboardInterrupt or SystemExit (Ctrl+C, a signal): raised again at the end, after result.json.
        self.interrupt: BaseException | None = None
        self.cleanup_errors: list[str] = []
        self.kit_errors: list[str] = []
        # What the steps found. The defaults hold when a step did not run to its end.
        self.status, self.message = ERROR, "the test did not run"
        self.returned_summary: dict | None = None
        self.started = self.finished = ""
        self.summary: dict = {}
        self.files: list[str] = []
        self.written = False
        self._cleanups: Iterator[Step] | None = None

    def run(self) -> dict:
        """Steps 9 to 13. Returns the reply data; after Ctrl+C or a signal raises it again, after result.json. After
        the start of the test no exception of the kit itself comes out: a failure of the kit is in `cleanupErrors`.

        Every step runs on every way out, also when Ctrl+C or a signal lands in a step or between two steps: the loop
        below and `engine.run_steps` keep the interrupt, and the next steps still run. A step that Ctrl+C cut off runs
        once more when its work is safe to repeat. What is left (`run_steps` says it in full): an interrupt while an
        `except` block handles an error or an earlier interrupt. In `run_steps` it loses the second run or the error of
        one step; in the `except` block below, it is a second interrupt, and it ends the steps: then `result.json` can
        be missing.
        """
        steps: Iterator[Step] | None = None
        while True:
            try:
                if steps is None:
                    steps = iter([
                        ("the test", self._test, False),
                        # The newest progress call that still waits, before the clean-up: the last state of the test.
                        ("the last progress event", self._flush, True),
                        ("the clean-up", self._cleanup, True),
                        # A progress call of a clean-up function.
                        ("the last progress event", self._flush, True),
                        ("the end time", self._take_finish_time, True),
                        ("the summary", self._take_summary, True),
                        ("the list of files", self._take_files, True),
                        (RESULT_FILE, self._write, True),
                    ])
                run_steps(steps, self._kit_failed)
                break
            except BaseException as e:
                self._kit_failed("the steps after the test", e)
        data = self._data(self._files(self.written))
        self.log.info("%s (%s)", data["message"], self.output_dir)
        if self.interrupt is not None:
            raise self.interrupt
        return data

    def _test(self) -> None:
        """Steps 9 and 10: the test function, and how it ended."""
        if self.interrupt is not None:
            return  # Ctrl+C or a signal before the test started: it does not start
        name = self.spec.name
        self.started = _utc_now()
        try:
            returned = self.spec.func(self.test)
            if not isinstance(returned, TestResult):
                self.log.error("%s returned %s, not a TestResult", name, type(returned).__name__)
                self.status, self.message = ERROR, f"the test function returned {type(returned).__name__}, not a TestResult"
                return
            self.status, self.message, self.returned_summary = returned.status, returned.message, returned.summary
        except BaseException as e:
            cause = interruption(e)
            if cause is not None:
                # Ctrl+C (KeyboardInterrupt), a signal (SystemExit), also when it came out as another exception: the
                # tool ends, after the clean-up and result.json.
                self.interrupt = cause
                self.log.warning("%s: %s; the clean-up runs and result.json is written, then the tool ends", name, type(cause).__name__)
                self.status, self.message = CANCELLED, STOPPED_TEXT
            elif isinstance(e, Aborted):
                self.status, self.message = CANCELLED, self._cancelled_text(e)
            else:
                # Any other exception, also one that is not an Exception (asyncio.CancelledError of a library).
                self.log.exception("%s failed", name)
                self.status, self.message = ERROR, _error_text(e)

    def _cancelled_text(self, error: Aborted) -> str:
        parts = []
        if self.progress.last_step is not None:
            parts.append("after step {} of {}".format(*self.progress.last_step))
        if str(error):
            parts.append(str(error))
        return "; ".join(parts)

    def _flush(self) -> None:
        if self.interrupt is None:
            self.progress.flush()

    def _cleanup(self) -> None:
        """Step 11: every clean-up function, the last one first, each in its own `try`. The abort is not looked at.
        A step of `run`, so it runs once more after an interrupt that came out of it: the iterator goes on with the
        functions that are left."""
        while True:
            try:
                if self._cleanups is None:
                    functions = [(f"the clean-up {_name(func)}", func, False) for func in reversed(self.test._cleanups)]
                    self._cleanups = iter([("the mute of the abort", self.test.abort.mute, True), *functions])
                run_steps(self._cleanups, self._cleanup_failed)
                return
            except BaseException as e:
                self._cleanup_failed("the clean-up", e)

    def _take_finish_time(self) -> None:
        self.finished = _utc_now()

    def _take_summary(self) -> None:
        source = self.returned_summary if self.returned_summary is not None else self.test.summary
        self.summary = json_object(source, "the summary")

    def _take_files(self) -> None:
        self.files = list_files(self.output_dir)

    def _write(self) -> None:
        write_result(self.output_dir, self._result_object(self._data(self._files(True))))
        self.written = True

    def _files(self, with_result: bool) -> list[str]:
        files = set(self.files)
        if with_result:
            files.add(RESULT_FILE)
        else:
            # result.json is not there: the reply says so.
            files.discard(RESULT_FILE)
        return sorted(files)

    def _cleanup_failed(self, what: str, error: BaseException) -> bool:
        """A clean-up function failed: its text goes into `cleanupErrors`. Ctrl+C or a signal is kept (True)."""
        if self._interrupted(what, error):
            return True
        # Kept first, then logged: an interrupt while the log writes the traceback must not lose the error.
        self.cleanup_errors.append(_error_text(error))
        self.log.exception("%s failed", what[:1].upper() + what[1:])
        return False

    def _kit_failed(self, what: str, error: BaseException) -> bool:
        """A step of the kit after the test failed: its text goes into `cleanupErrors`, and the outcome becomes ERROR
        when it was a success. Ctrl+C or a signal is kept (True)."""
        if self._interrupted(what, error):
            return True
        self.kit_errors.append(_error_text(error))  # kept first, then logged (see _cleanup_failed)
        self.log.exception("The kit failed at %s", what)
        return False

    def _interrupted(self, what: str, error: BaseException) -> bool:
        """Keep the first KeyboardInterrupt or SystemExit (also one behind another exception); it is raised again at
        the end, after result.json. Any other exception is not an interrupt."""
        cause = interruption(error)
        if cause is None:
            return False
        self.interrupt = self.interrupt or cause
        self.log.warning("%s during %s: the next steps still run; it is raised again after result.json", type(cause).__name__, what)
        return True

    def _data(self, files: list[str]) -> dict:
        """The reply data. Ctrl+C or a signal makes it CANCELLED (the tool ends; this is for result.json). A failure of
        the kit makes a success an ERROR, with the text of the failure."""
        status, message = self.status, self.message
        if self.interrupt is not None:
            status, message = CANCELLED, STOPPED_TEXT
        elif self.kit_errors and status in (SUCCESS, PARTIAL_SUCCESS):
            status, message = ERROR, self.kit_errors[0]
        data = {
            "message": f"{self.spec.name} {status}: {message}" if message else f"{self.spec.name} {status}",
            "resultStatus": status,
            "testType": self.spec.name,
            "startedAt": self.started or _utc_now(),
            "finishedAt": self.finished or _utc_now(),
            "outputDir": str(self.output_dir),
            "files": files,
            "summary": self.summary,
        }
        errors = self.cleanup_errors + self.kit_errors
        if errors:
            data["cleanupErrors"] = list(errors)
        return data

    def _result_object(self, data: dict) -> dict:
        return {
            **data,
            "tool": {"name": self.tool.name, "version": self.tool.version, "family": self.tool.family},
            "dut": self.checked.dut,
            "meta": self.checked.meta,
            "testConfig": self.checked.test_config,
            "setupConfig": self.checked.setup_config,
        }


def make_test_type(
    *,
    name: str,
    summary: str,
    func: Callable[[TestContext], TestResult],
    test_config: dict[str, Param] | None = None,
    setup_config: dict[str, Param] | None = None,
    precheck: Callable[..., None] | None = None,
    abort_grace_seconds: float = 30,
) -> TestTypeSpec:
    """The checked spec of a test type. Raises `ValueError`.

    The precheck takes 3 arguments, or 4: the fourth is the settings of the tool. A function that can take both (a
    default, `*args`) gets the settings (`tool.argument_count`)."""
    name = _text("test type name", name)
    if not isinstance(summary, str) or not summary.strip():
        raise ValueError(f"{name}: the summary is a text that is not empty")
    _check_function(name, "the test function", func, 1, "func(ctx)")
    precheck_settings = False
    if precheck is not None:
        if not callable(precheck):
            raise ValueError(f"{name}: the precheck is not a function")
        count = argument_count(precheck, (4, 3))
        if count is None:
            raise ValueError(
                f"{name}: the precheck must take 3 arguments, precheck(test_config, setup_config, dut), or 4, "
                "precheck(test_config, setup_config, dut, settings)"
            )
        precheck_settings = count == 4
    grace = abort_grace_seconds
    if isinstance(grace, bool) or not isinstance(grace, (int, float)) or not math.isfinite(grace) or grace <= 0:
        raise ValueError(f"{name}: abort_grace_seconds is a number above 0, not {grace!r}")
    return TestTypeSpec(
        name=name,
        summary=summary,
        func=func,
        test_config=check_schema(f"{name}: test_config", test_config, "key"),
        setup_config=check_schema(f"{name}: setup_config", setup_config, "key"),
        precheck=precheck,
        abort_grace_seconds=grace,
        precheck_settings=precheck_settings,
    )


def describe_test_type(spec: TestTypeSpec) -> dict:
    return {
        "name": spec.name,
        "summary": spec.summary,
        "abortGraceSeconds": spec.abort_grace_seconds,
        "testConfig": describe_params(spec.test_config),
        "setupConfig": describe_params(spec.setup_config),
    }


def parse_document(label: str, value: dict | str) -> tuple[dict, str]:
    """A document of `RunTest` (`testConfig`, `setupConfig`): the object, and its text.

    - A text is the document as the database holds it: JSON or JSON5. Strict JSON first (`data.loads_json`); a key
      given twice is 400 at once. For any other JSON error, JSON5 when the package `json5` can be imported, with a key
      given twice refused there too. If neither works: 400, `<label> is not JSON`.
    - An object is used as it is; its text is its JSON.

    The document must be a JSON object, without NaN or Infinity. Raises `ToolError` 400.
    """
    if isinstance(value, dict):
        document = _json_value(label, value)
        return document, json.dumps(document, ensure_ascii=False, indent=2)
    if not isinstance(value, str):
        raise bad_request(f"Invalid type for '{label}': expected document")
    try:
        document = loads_json(value)
    except DuplicateKeyError as e:
        raise bad_request(f"{label}: the key '{e.key}' is given twice") from None
    except ValueError as e:
        json5 = _json5()
        if json5 is None:
            raise bad_request(f"{label} is not JSON: {e} (JSON5 needs the extra json5 of svt-tool-kit)") from None
        try:
            document = json5.loads(value, allow_duplicate_keys=False, parse_constant=_no_constant)
        except ValueError as e5:
            duplicate = _JSON5_DUPLICATE.search(str(e5))
            if duplicate is not None:
                raise bad_request(f"{label}: the key '{duplicate.group(1)}' is given twice") from None
            raise bad_request(f"{label} is not JSON or JSON5: {e5}") from None
    if not isinstance(document, dict):
        raise bad_request(f"{label} must be a JSON object, not {_kind(document)}")
    return _json_value(label, document), value


def _json5():
    """The module json5 (the extra json5 of the kit), or None when it is not installed."""
    try:
        import json5
    except ImportError:
        return None
    return json5


def _json_value(label: str, value: dict) -> dict:
    """A copy of a JSON object of the request, or 400 when it has a number that JSON cannot hold (1e400 is read as
    Infinity): it could not be written into result.json."""
    try:
        return json.loads(json.dumps(value, allow_nan=False))
    except (TypeError, ValueError):
        raise bad_request(f"{label} is not JSON: a number is too large, or it is NaN or Infinity") from None


def _kind(value: Any) -> str:
    if isinstance(value, list):
        return "a list"
    if isinstance(value, str):
        return "a text"
    if isinstance(value, bool) or value is None:
        return json.dumps(value)
    return "a number"


def prepare_output_dir(output_dir: str) -> Path:
    """Step 8: the output folder, absolute against the working directory, made with its parents when it does not exist.
    409 when it exists and is not a folder, or is not empty; 500 when it cannot be made or written."""
    path = Path(os.path.abspath(output_dir))
    if path.exists() or path.is_symlink():
        if not path.is_dir():
            raise conflict(f"The output folder {path} is not a folder: every run needs its own folder")
        try:
            empty = next(path.iterdir(), None) is None
        except OSError as e:
            raise failed(f"The output folder {path} cannot be read: {_os_text(e)}") from None
        if not empty:
            raise conflict(f"The output folder {path} is not empty: every run needs its own folder")
    else:
        try:
            path.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            raise failed(f"The output folder {path} cannot be created: {_os_text(e)}") from None
    try:
        # A file without a name where the system allows it, else one that is deleted when it is closed: the folder
        # stays empty.
        with tempfile.TemporaryFile(dir=path):
            pass
    except OSError as e:
        raise failed(f"The output folder {path} cannot be written: {_os_text(e)}") from None
    return path


def list_files(output_dir: Path) -> list[str]:
    """The regular files under the output folder, as paths relative to it with `/`, sorted. Raises `OSError` when the
    folder is gone."""
    if not output_dir.is_dir():
        raise FileNotFoundError(f"cannot list the files: the output folder {output_dir} is gone")
    files = []
    errors: list[OSError] = []
    for folder, _, names in os.walk(output_dir, onerror=errors.append):
        base = Path(folder)
        for name in names:
            path = base / name
            if path.is_file() and not path.is_symlink():
                files.append(path.relative_to(output_dir).as_posix())
    if errors:
        raise OSError(f"cannot list the files of the output folder: {_os_text(errors[0])}: {errors[0].filename}")
    return sorted(files)


def write_result(output_dir: Path, result: dict) -> None:
    """`result.json`: UTF-8, indented by 2, ending with `\\n`. Written to a side file first, then renamed, so that a
    reader never sees half of it.

    On Windows the rename can fail for a moment when a virus scanner, the indexer or a sync client holds the new file
    (`PermissionError`, WinError 5 or 32). Then it is tried again for `REPLACE_WAIT_S` (1 s), in short waits, so that
    Ctrl+C and the signals still get through; then `result.json` is written directly. The side file is then removed,
    tried again in the same way. It stays only when it still cannot be removed (logged): a scanner that holds it for
    longer, or a folder that lost its write permission. Raises `OSError` when `result.json` cannot be written."""
    data = (json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
    final = output_dir / RESULT_FILE
    part = output_dir / (RESULT_FILE + ".part")
    try:
        try:
            part.write_bytes(data)
        except OSError as e:
            raise OSError(f"cannot write {RESULT_FILE} into {output_dir}: {_os_text(e)}") from None
        deadline = time.monotonic() + REPLACE_WAIT_S
        while True:
            try:
                os.replace(part, final)
                return
            except PermissionError as e:
                if time.monotonic() >= deadline:
                    log.warning("Cannot rename %s to %s (%s): it is written directly", part.name, RESULT_FILE, _os_text(e))
                    break
                time.sleep(REPLACE_PAUSE_S)
            except OSError as e:
                log.warning("Cannot rename %s to %s (%s): it is written directly", part.name, RESULT_FILE, _os_text(e))
                break
        try:
            final.write_bytes(data)
        except OSError as e:
            raise OSError(f"cannot write {RESULT_FILE} into {output_dir}: {_os_text(e)}") from None
    finally:
        _remove(part)


def _remove(path: Path) -> None:
    """Remove a side file of the kit. A `PermissionError` (Windows: a scanner holds the file) is tried again for
    `REPLACE_WAIT_S`, in short waits. When it still cannot be removed, a warning is logged and the file stays."""
    deadline = time.monotonic() + REPLACE_WAIT_S
    while True:
        try:
            path.unlink(missing_ok=True)
            return
        except PermissionError as e:
            if time.monotonic() >= deadline:
                log.warning("Cannot remove %s: %s", path, _os_text(e))
                return
            time.sleep(REPLACE_PAUSE_S)
        except OSError as e:
            log.warning("Cannot remove %s: %s", path, _os_text(e))
            return


def _utc_now() -> str:
    """The time now, UTC, ISO 8601 with milliseconds and `Z`."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _interval(value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError(f"progress_interval_seconds is a number of 0 or more, not {value!r}")
    return float(value)


def _check_function(owner: str, what: str, func: Any, count: int, form: str) -> None:
    if not callable(func):
        raise ValueError(f"{owner}: {what} is not a function")
    try:
        signature = inspect.signature(func)
    except (TypeError, ValueError):
        return  # a function of C: Python cannot tell
    try:
        signature.bind(*([None] * count))
    except TypeError:
        raise ValueError(f"{owner}: {what} must take {count} argument{'s' if count > 1 else ''}: {form}") from None


def _error_text(error: BaseException) -> str:
    return str(error) or type(error).__name__


def _os_text(error: OSError) -> str:
    return error.strerror or str(error)


def _name(func: Callable) -> str:
    return getattr(func, "__qualname__", None) or repr(func)


__all__ = [
    "Aborted",
    "CANCELLED",
    "ERROR",
    "FAILURE",
    "PARTIAL_SUCCESS",
    "PROFILE",
    "RESULT_STATUSES",
    "SUCCESS",
    "TestContext",
    "TestResult",
    "TestTool",
    "TestTypeSpec",
]
