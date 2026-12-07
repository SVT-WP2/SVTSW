"""The engine: every command of every mode goes through `Engine.execute(request) -> Reply`.

Every request is independent (D10): the engine keeps nothing between requests except the connection (#408).
It is not thread-safe and does not need to be: one request at a time (tool contract rule 3).

The path of a request:
1. not a command of the tool: 404 (dropped, step 2, unknown; `wptool.notintool`);
2. the keys `user` and `waferAgentName` are removed (D13);
3. the parameters are checked and converted (`wptool.params.check_params`): 400; then the precheck of the command,
   when it has one: the rules of the request that need no machine (#410; it gets no context): 400;
4. the checks before the command, in this fixed order, each a hook that raises `ToolError` to refuse:
   the connection (503 for a command with `needs_connection`), then the checks that ask the machine, always last
   (the separation check before a command with `moves_chuck`, then the contact check before a command with
   `to_contact`, D11: 409, or 503 without an answer);
5. the command runs; a `ToolError` keeps its code, any other `Exception` is 500 with the traceback in the log;
6. the hook `on_finish`: first the alive check (#426): after a reply that is an `Error`, or has facts with errors,
   when a connection is open and the request touched it (or was `Initialize`), the engine asks the driver layer
   whether the connection is still alive (`is_alive()`: it sends nothing, and it does not count as touching the
   machine), and a dead connection is closed (`Connection.check_alive`); the reply does not change. Then
   `local_mode()` is the last call of a request that touched the machine, whatever its result, when that connection is
   still open (D16);
7. the reply; 8. a `status` event after the reply when the connection changed (a connect, a disconnect, a connection
   found dead; none after the reply of Shutdown: the end of the tool is the news); 9. one log line.

The Shutdown path (`shutdown()`, the hook `on_shutdown`) closes the connection: `local_mode()`, then the close. It
runs once, and it never raises (`Connection.close`).
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from typing import Callable

import wptool.commands  # noqa: F401  (registers every command)
from wptool.checks.contact import check_contact
from wptool.checks.separation import check_separation
from wptool.config import Config
from wptool.connection import Connection
from wptool.events import EventSink, RequestEvents
from wptool.notintool import refusal
from wptool.params import check_params, drop_ignored
from wptool.registry import REGISTRY, CommandContext, CommandSpec
from wptool.replies import FAILED, Reply, ToolError
from wptool.state import ToolState

log = logging.getLogger("wptool.engine")


@dataclass(frozen=True, kw_only=True)
class Request:
    id: str | None = None  # made by the caller; copied into the reply and the progress events
    command: str
    params: dict = field(default_factory=dict)
    context: dict | None = None  # accepted and ignored (D10)


def resolve(command: str) -> CommandSpec:
    """The spec of a command of the tool. Raises `ToolError` 404 for a dropped, a step-2 or an unknown name."""
    spec = REGISTRY.get(command)
    if spec is None:
        raise refusal(command)
    return spec


def validate(request: Request) -> tuple[CommandSpec, dict]:
    """Steps 1 to 3 of the engine, without running anything and without the machine: the spec and the converted
    parameters. Step 3 ends with the precheck of the command (#410), so `run` sees its rules for every step of a file
    before step 1, `call` refuses such a request before it connects, and the engine before the separation check."""
    spec = resolve(request.command)
    params = check_params(spec, drop_ignored(request.params))
    if spec.precheck is not None:
        try:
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
        config: Config,
        events: EventSink | None = None,
        state: ToolState | None = None,
        connection: Connection | None = None,
    ):
        self.config = config
        self.events = events if events is not None else EventSink()
        self.state = state if state is not None else ToolState()
        # The one connection of the tool process; it writes the state (machine, proberConnected).
        self.connection = connection if connection is not None else Connection(config, self.state)
        # True once the Shutdown path ran: the mode ends.
        self.stopped = False

    def execute(self, request: Request, on_reply: Callable[[Reply], None] | None = None) -> Reply:
        """Run one request and return its reply.

        `on_reply` gets the reply as soon as it is known, so that the mode writes it before the `status` event.
        `KeyboardInterrupt` and `SystemExit` are not caught: they go up to the mode, which runs the Shutdown path.
        """
        started = time.perf_counter()
        before = self.state.snapshot()
        if request.context is not None:
            log.debug("Request %s has a context; it is ignored (D10): %s", request.command, _json(request.context))
        self.connection.start_request()
        reply = self._finish(request, self._run(request))
        log.info(
            "id=%s command=%s params=%s status=%s code=%s duration_ms=%d",
            request.id,
            request.command,
            _json(drop_ignored(request.params) if isinstance(request.params, dict) else request.params),
            reply.status,
            reply.error["code"] if reply.error else "-",
            round((time.perf_counter() - started) * 1000),
        )
        if on_reply is not None:
            on_reply(reply)
        after = self.state.snapshot()
        if after != before and not self.stopped:
            # Rule 3 of the tool contract: a status event comes only on a change (a connect or a disconnect).
            # None after Shutdown: the tool ends, and that is the news (the example session of the tool contract).
            self.events.status(after)
        return reply

    def _run(self, request: Request) -> Reply:
        try:
            spec, params = validate(request)
            ctx = CommandContext(
                state=self.state,
                config=self.config,
                events=RequestEvents(self.events, request.id),
                log=logging.getLogger(f"wptool.commands.{spec.name}"),
                shutdown=self.shutdown,
                connection=self.connection,
            )
            self._check_connection(spec, ctx)
            self._check_machine(spec, ctx)
            data = spec.func(ctx, **params)
            _check_data(data)
            return Reply.success(request.id, data)
        except ToolError as e:
            return Reply.failure(request.id, e.code, e.message)
        except Exception as e:
            _raise_interruption(e)
            log.exception("%s failed", request.command)
            return Reply.failure(request.id, FAILED, f"{request.command} failed: {_text(e)}")

    def _finish(self, request: Request, reply: Reply) -> Reply:
        try:
            self.on_finish(request, reply)
        except Exception as e:
            _raise_interruption(e)
            log.exception("%s: the finish of the request failed", request.command)
            if reply.ok:
                return Reply.failure(request.id, FAILED, f"{request.command} failed: {_text(e)}")
        return reply

    # The hooks.

    def _check_connection(self, spec: CommandSpec, ctx: CommandContext) -> None:
        """Check 1: a command with `needs_connection` (every MACHINE command but Initialize and Disconnect) gets 503
        without a connection."""
        if spec.needs_connection:
            self.connection.require()

    def _check_machine(self, spec: CommandSpec, ctx: CommandContext) -> None:
        """Check 2, always last: the checks that ask the machine. The separation check before every command with
        `moves_chuck` (the moves, and the commands that keep it as a guard), the contact check before every command
        that goes to contact (D11). Nothing switches them off."""
        if spec.moves_chuck:
            check_separation(self.connection.require())
        if spec.to_contact:
            check_contact(self.connection.require())

    def on_finish(self, request: Request, reply: Reply) -> None:
        """After every request, whatever its result: the alive check after a failure (#426), then `local_mode()` when
        the request touched the machine (D16).

        `Initialize` is checked also when it did not touch the open connection: a failed connect to a new machine leaves
        the old connection as it was, and it may be dead. A command that checked the connection after its last call
        (`ShowStatus`) is not checked again."""
        machine = self.connection.machine
        if (
            machine is not None
            and _went_wrong(reply)
            and (machine.touched or request.command == "Initialize")
            and not machine.alive_checked
        ):
            self.connection.check_alive()
        self.connection.give_back()

    def on_shutdown(self) -> None:
        """The Shutdown path: gives the machine back and closes the connection. Never raises."""
        self.connection.close()

    def shutdown(self) -> None:
        """The Shutdown path: the command Shutdown, the end of a mode, the end of the input, Ctrl+C, a signal.

        Runs once: `stopped` is set first, so that a second call (the `finally` of the mode after the command
        Shutdown) does nothing. `on_shutdown` never raises, so the Shutdown reply is a Success and the mode ends with
        exit code 0 (contract rule 6); an error of the machine is in the log.
        """
        if self.stopped:
            return
        self.stopped = True
        self.on_shutdown()


def interruption(error: BaseException | None) -> BaseException | None:
    """The KeyboardInterrupt (Ctrl+C) or SystemExit (a signal handler, #408) behind `error`, or None.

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


def _went_wrong(reply: Reply) -> bool:
    """An `Error` reply, or a `Success` whose machine facts have errors (a failed read never fails the command)."""
    if not reply.ok:
        return True
    facts = (reply.data or {}).get("facts")
    return isinstance(facts, dict) and bool(facts.get("errors"))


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


def _json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)
