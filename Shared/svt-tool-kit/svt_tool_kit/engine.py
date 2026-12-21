"""The engine: every command of every mode goes through `Engine.execute(request) -> Reply`.

The engine keeps nothing between requests: what a tool keeps is the tool's own business, and the tool says it through
its snapshot (`tool.snapshot`). It is not thread-safe and does not need to be: one request at a time (tool contract
rule 3). The one exception is its `AbortGate` (`svt_tool_kit.abort`): the reader thread of `serve` calls
`engine.gate.request_abort(id)` while a request runs, and `engine.gate.abort_all()` at the end of the input with
`--abort-at-end-of-input`.

The path of a request:
1. not a command of the tool: 404;
2. the parameters are checked and converted (`svt_tool_kit.params.check_params`): 400; then the precheck of the
   command, when it has one (it gets no context; the precheck of `RunTest` also gets the settings of the engine): a
   `ToolError` keeps its code, any other exception is 500;
3. the command runs, with a new `AbortFlag` of the gate (`ctx.abort`); a `ToolError` keeps its code, `Aborted` out
   of an interruptible command is 409 `<Name> was aborted`, any other exception (also one that is not an
   `Exception`, such as `asyncio.CancelledError`) is 500 with the traceback in the log. `KeyboardInterrupt` and
   `SystemExit` are not caught: they go up to the mode, which runs the Shutdown path;
4. the data of the reply must be a JSON object without NaN, else 500;
5. one log line;
6. the reply; then a `status` event when the snapshot of the tool differs from the one before the request, and never
   after the reply of Shutdown (the end of the tool is the news).

The Shutdown path (`shutdown()`) runs the shutdown hooks of the tool, once. It never raises an `Exception`: the reply
of Shutdown stays a `Success` (contract rule 6), and an error of a hook is in the log.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Callable, Iterator

from svt_tool_kit.abort import AbortGate, Aborted
from svt_tool_kit.events import EventSink, RequestEvents
from svt_tool_kit.params import check_params
from svt_tool_kit.registry import CommandContext, CommandSpec
from svt_tool_kit.replies import CONFLICT, FAILED, Reply, ToolError, not_found

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

log = logging.getLogger("svt_tool_kit.engine")

# A step that must run on every way out (a shutdown hook, a clean-up function of a test, result.json): its name for
# the log, the function, and whether it runs once more after Ctrl+C or a signal cut it off (its work is safe to
# repeat).
Step = tuple[str, Callable[[], Any], bool]


@dataclass(frozen=True, kw_only=True)
class Request:
    id: str | None = None  # made by the caller; copied into the reply and the progress events
    command: str
    params: dict = field(default_factory=dict)
    context: dict | None = None  # accepted and ignored


def resolve(tool: Tool, command: str) -> CommandSpec:
    """The spec of a command of the tool. Raises `ToolError` 404 for a name that the tool does not have."""
    spec = tool.commands.get(command)
    if spec is None:
        raise not_found(f"{command} is not a command of {tool.name}")
    return spec


def validate(tool: Tool, request: Request, settings: Any = None) -> tuple[CommandSpec, dict]:
    """Steps 1 and 2 of the engine, without running anything: the spec and the converted parameters. Step 2 ends with
    the precheck of the command, so `run` sees its rules for every step of a file before step 1.

    `settings`: the settings of the tool (what its config hook returned), for a precheck of the kit that takes them
    (`CommandSpec.precheck_settings`: the precheck of `RunTest`, for a precheck of a test type with four arguments).
    The engine and `run` pass the settings of the mode; without them such a precheck gets None. The precheck of every
    other command gets only the parameters."""
    spec = resolve(tool, request.command)
    params = check_params(spec, request.params)
    if spec.precheck is not None:
        try:
            if spec.precheck_settings:
                spec.precheck(settings, **params)
            else:
                spec.precheck(**params)
        except ToolError:
            raise
        except Exception as e:
            # A fault of the precheck itself is 500 in every mode (run and call catch only ToolError).
            _raise_interruption(e)
            log.exception("The precheck of %s failed", spec.name)
            raise ToolError(FAILED, f"{spec.name} failed: {_text(e)}") from None
    return spec, params


class Engine:
    def __init__(
        self,
        tool: Tool,
        settings: Any = None,
        mock: bool = False,
        events: EventSink | None = None,
        gate: AbortGate | None = None,
    ):
        # A tool that cannot run (a test tool without a test type) fails here, in every mode.
        tool.check_registration()
        self.tool = tool
        self.settings = settings
        self.mock = mock
        self.events = events if events is not None else EventSink()
        # The door of the abort: serve gives its reader thread the same gate. In the other modes nobody aborts.
        self.gate = gate if gate is not None else AbortGate()
        # True once the Shutdown path ran: the mode ends.
        self.stopped = False

    def execute(self, request: Request, on_reply: Callable[[Reply], None] | None = None) -> Reply:
        """Run one request and return its reply.

        `on_reply` gets the reply as soon as it is known, so that the mode writes it before the `status` event.
        `KeyboardInterrupt` and `SystemExit` are not caught: they go up to the mode, which runs the Shutdown path.
        """
        started = time.perf_counter()
        before = self.snapshot()
        if request.context is not None:
            log.debug("Request %s has a context; it is ignored: %s", request.command, _json(request.context))
        reply = self._run(request)
        log.info(
            "id=%s command=%s params=%s status=%s code=%s duration_ms=%d",
            request.id,
            request.command,
            _json(request.params),
            reply.status,
            reply.error["code"] if reply.error else "-",
            round((time.perf_counter() - started) * 1000),
        )
        if on_reply is not None:
            on_reply(reply)
        if not self.stopped:
            # Rule 3 of the tool contract: a status event comes only on a change of the state of the tool.
            # None after Shutdown: the tool ends, and that is the news.
            after = self.snapshot()
            if after is not None and after != before:
                self.events.status(after)
        return reply

    def _run(self, request: Request) -> Reply:
        # The gate knows the request from its start, so that an abort that came before it (a kept id) is used up also
        # by a request that the checks refuse.
        found = self.tool.commands.get(request.command)
        interruptible = found is not None and found.interruptible
        flag = self.gate.start(request.id, request.command, interruptible)
        try:
            spec, params = validate(self.tool, request, self.settings)
            ctx = CommandContext(
                tool=self.tool,
                settings=self.settings,
                mock=self.mock,
                events=RequestEvents(self.events, request.id),
                log=logging.getLogger(f"{self.tool.command_name}.commands.{spec.name}"),
                shutdown=self.shutdown,
                abort=flag,
            )
            data = spec.func(ctx, **params)
            _check_data(data)
            return Reply.success(request.id, data)
        except ToolError as e:
            return Reply.failure(request.id, e.code, e.message)
        except BaseException as e:
            if isinstance(e, (KeyboardInterrupt, SystemExit)):
                raise
            # Any other exception, also one that is not an Exception (asyncio.CancelledError of a library), is a
            # fault of the command: 500, and the tool goes on.
            _raise_interruption(e)
            if interruptible and isinstance(e, Aborted):
                # An interruptible command that has nothing else to say after its abort. A command that is not
                # interruptible never gets an abort: Aborted out of it is a fault, 500 below.
                log.info("%s was aborted", request.command)
                return Reply.failure(request.id, CONFLICT, aborted_text(request.command, e))
            log.exception("%s failed", request.command)
            return Reply.failure(request.id, FAILED, f"{request.command} failed: {_text(e)}")
        finally:
            self.gate.finish()

    def snapshot(self) -> dict | None:
        """The snapshot of the tool, or None when its hook fails (logged): then no status event is compared with it,
        and none is sent. A broken hook never ends a mode: only ShowStatus replies 500."""
        try:
            return self.tool.state()
        except Exception as e:
            _raise_interruption(e)
            log.exception("The snapshot of %s failed", self.tool.name)
            return None

    def shutdown(self) -> None:
        """The Shutdown path: the command Shutdown, the end of a mode, the end of the input, Ctrl+C, a signal.

        Runs once: `stopped` is set first, so that a second call (the `finally` of the mode after the command
        Shutdown) does nothing. Then the shutdown hooks of the tool, in the order of their registration, each in its
        own `try`: an exception of one is logged and the next one still runs, so the Shutdown reply is a `Success`
        and the mode ends with exit code 0 (contract rule 6). Ctrl+C or a signal during a hook, or between two hooks,
        does not stop the others either: the first one is kept and raised again after the last hook, so that the
        tool still ends with its exit code.

        The start of this function is a check point of CPython, outside every `try` of it, and `stopped` is still
        False there: an interrupt there would run no hook. So the `finally` of each mode calls it in a loop of its
        own, inside a `try`, until `stopped` is True, and raises the first interrupt after it. That loop is written
        out in each mode, not in a helper function: the start of a helper would be a new check point outside a `try`.
        """
        if self.stopped:
            return
        self.stopped = True
        kept: list[BaseException] = []

        def on_error(what: str, error: BaseException) -> bool:
            cause = interruption(error)
            if cause is not None:
                kept.append(cause)  # kept first, then logged
                log.warning("%s during %s: the other shutdown hooks still run", type(cause).__name__, what)
                return True
            log.exception("%s failed", what[:1].upper() + what[1:])
            return False

        hooks: Iterator[Step] | None = None
        # The loop of run_steps: see there. An interrupt that comes out of it (between two hooks) is kept, and the
        # next round goes on with the next hook. What is left: a second interrupt while the except block below handles
        # the first one ends the hooks.
        while True:
            try:
                if hooks is None:
                    hooks = iter([(f"the shutdown hook {_name(hook)}", hook, False) for hook in self.tool.shutdown_hooks])
                run_steps(hooks, on_error)
                break
            except BaseException as e:
                on_error("the shutdown hooks", e)
        if kept:
            raise kept[0]


def run_steps(steps: Iterator[Step], on_error: Callable[[str, BaseException], bool]) -> None:
    """Run each step of the iterator `steps` once, in order, on every way out: an exception of one step goes to
    `on_error(what, error)`, and the next step still runs. `on_error` returns True for Ctrl+C or a signal (the caller
    keeps the first one and raises it again after the last step); then a step with `retry` runs once more.

    CPython runs a signal handler (Ctrl+C, a signal) only at a check point of its eval loop: at a call (also the start
    of a Python function), and at the jump back of a loop. The jump back of this loop, between two steps, is one, and
    no `try` of a step covers it. So the caller runs this function inside a `while True: try:` loop of its own, on the
    same iterator: an interrupt between two steps comes out of here, the caller keeps it, and its next round goes on
    with the next step. This holds because there is no check point between the step taken from the iterator and the
    `try` of the step: an interrupt there would come out with the step taken and never run (tests/test_engine.py
    checks the bytecode). For the same reason `steps` is an iterator of a list, not a generator: the resume of a
    generator is a check point too, and an interrupt there would end the generator.

    What is left: an interrupt that lands while an `except` block handles an error or an interrupt. Here (at the call
    of `on_error`, inside it, or at the jump back to the second run of a step), it comes out of this function: that
    step does not run its second time, or its error is lost (not logged, not in `cleanupErrors`). The caller keeps the
    interrupt, and the next steps still run. In the `except` block of the caller, it is a second interrupt while the
    first one is handled: it ends the steps.
    """
    for what, step, retry in steps:
        # Nothing between the step taken from the iterator and the `try`: no call, no jump back (tests/test_engine.py
        # checks the bytecode). An interrupt there would lose the step: see above.
        while True:
            try:
                step()
                break
            except BaseException as e:
                if not on_error(what, e) or not retry:
                    break
                retry = False  # once more, not again and again


def aborted_text(command: str, error: Aborted) -> str:
    """The message of the 409 reply of an aborted command: `<Name> was aborted`, then the text of the `Aborted`."""
    text = str(error)
    return f"{command} was aborted: {text}" if text else f"{command} was aborted"


def interruption(error: BaseException | None) -> BaseException | None:
    """The KeyboardInterrupt (Ctrl+C) or SystemExit (a signal handler) behind `error`, or None.

    An interrupt raised in the middle of a lock or a `with` block of Python code can come out as another exception,
    with the interrupt as its context: for example "RuntimeError: release unlocked lock" from `queue.get`. It is still
    Ctrl+C or the signal, and the tool must end as for them (130, or 128 + the signal number), not reply 500 or end 1.
    """
    seen = set()
    while error is not None and id(error) not in seen:
        if isinstance(error, (KeyboardInterrupt, SystemExit)):
            return error
        seen.add(id(error))
        error = error.__cause__ if error.__cause__ is not None else error.__context__
    return None


def _raise_interruption(error: Exception) -> None:
    cause = interruption(error)
    if cause is not None:
        log.warning("%s came out as %s: it is handled as %s", type(cause).__name__, type(error).__name__, type(cause).__name__)
        raise cause


def _check_data(data: object) -> None:
    """The data of a reply is a JSON object, so that every mode can write it (strict JSON: no NaN)."""
    if not isinstance(data, dict):
        raise TypeError(f"the command returned {type(data).__name__}, not a dict")
    try:
        json.dumps(data, allow_nan=False)
    except (TypeError, ValueError) as e:
        raise TypeError(f"the data of the reply is not JSON: {e}") from None


def _text(error: Exception) -> str:
    return str(error) or type(error).__name__


def _name(func: Callable) -> str:
    return getattr(func, "__qualname__", None) or repr(func)


def _json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)
