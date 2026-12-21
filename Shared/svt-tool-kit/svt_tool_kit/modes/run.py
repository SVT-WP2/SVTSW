"""run FILE: runs a script file, a plain list of commands, one request each.

Every step is checked before the first one runs, so that a typo in step 30 does not stop a sequence in the middle.
Then each step runs through the engine as a request of its own. The first step that fails ends the run.
No loops, no conditions, no variables.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable

from svt_tool_kit.config import ToolConfig
from svt_tool_kit.data import DataFileError, load_data_file
from svt_tool_kit.engine import Engine, Request, validate
from svt_tool_kit.events import EventSink, TextSink
from svt_tool_kit.lines import parse_line
from svt_tool_kit.modes import CTRL_C_TEXT, log, print_error, print_line, reply_lines
from svt_tool_kit.replies import Reply, ToolError, bad_request

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

STEP_KEYS = ("command", "params")


class ScriptError(Exception):
    """A script file that cannot run: it cannot be read, or a step does not pass the check. Exit code 2."""


def load_steps(tool: Tool, path: str | Path, settings: Any = None) -> list[Request]:
    """The requests of a script file, each checked as the engine checks it (steps 1 and 2), with the settings of the
    tool (`engine.validate`: the precheck of a test type may need them). Raises `ScriptError`."""
    try:
        raw = load_data_file(path)
    except DataFileError as e:
        raise ScriptError(f"run: {e}") from None
    if not isinstance(raw, list):
        raise ScriptError(f"run: {path} must be a list of steps")
    requests = []
    for number, step in enumerate(raw, start=1):
        try:
            request = step_request(step)
            validate(tool, request, settings)
        except ToolError as e:
            raise ScriptError(f"run: step {number} ({_show_step(step)}): {e.message}") from None
        requests.append(request)
    return requests


def step_request(step: Any) -> Request:
    """A step is a line (`Greet who=world`) or a map {command: <name>, params: {...}}."""
    if isinstance(step, str):
        command, params = parse_line(step)
        return Request(command=command, params=params)
    if isinstance(step, dict):
        for key in step:
            if key not in STEP_KEYS:
                raise bad_request(f"Unknown key '{key}' in the step (the keys are command and params)")
        command = step.get("command")
        if not isinstance(command, str) or not command:
            raise bad_request("The step has no command (a text)")
        params = step.get("params")
        if params is None:
            params = {}
        if not isinstance(params, dict):
            raise bad_request("The params of the step must be a map")
        # The command name as given, as serve and call take it: only the line parser splits at spaces.
        return Request(command=command, params=params)
    raise bad_request("A step is a command line (a text) or a map with command and params")


def run_file(
    tool: Tool,
    path: str | Path,
    config: ToolConfig,
    on_reply: Callable[[int, Request, Reply], None] | None = None,
    *,
    events: EventSink | None = None,
    on_step: Callable[[int, int, Request], None] | None = None,
) -> int:
    """Run the script file `path` and return the exit code.

    0: every step ran, or a step Shutdown ended the run; 1: a step failed (no step after it runs);
    2: the file cannot be read or a step does not pass the check (no step runs); 130: Ctrl+C.
    `on_reply(step_number, request, reply)` gets every reply; `on_step(step_number, total, request)` comes before
    each step runs. The step numbers start at 1.
    """
    try:
        requests = load_steps(tool, path, config.settings)
    except ScriptError as e:
        print_error(str(e))
        return 2
    engine = Engine(tool, settings=config.settings, mock=config.mock, events=events)
    total = len(requests)
    try:
        for number, request in enumerate(requests, start=1):
            if on_step is not None:
                on_step(number, total, request)
            reply = engine.execute(request, on_reply=_deliver(on_reply, number, request))
            if not reply.ok:
                log.error("Step %d of %d failed: the run stops", number, total)
                return 1
            if engine.stopped:
                # A step Shutdown ends the run.
                return 0
        return 0
    except KeyboardInterrupt:
        log.warning(CTRL_C_TEXT)
        return 130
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


def run_mode(tool: Tool, path: str | Path, config: ToolConfig, write: Callable[[str], None] = print_line) -> int:
    """The mode run: the output of the shell, with one line `[<n>/<total>] <command>` before each step."""

    def on_step(number: int, total: int, request: Request) -> None:
        write(f"[{number}/{total}] {request.command}")

    def on_reply(number: int, request: Request, reply: Reply) -> None:
        for line in reply_lines(reply):
            write(line)

    return run_file(tool, path, config, on_reply, events=TextSink(write), on_step=on_step)


def _deliver(on_reply: Callable[[int, Request, Reply], None] | None, number: int, request: Request) -> Callable[[Reply], None] | None:
    if on_reply is None:
        return None
    return lambda reply: on_reply(number, request, reply)


def _show_step(step: Any) -> str:
    if isinstance(step, str):
        return step.strip()
    return json.dumps(step, ensure_ascii=False, default=str)
