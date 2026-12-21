"""The commands of a tool: `Param`, `Level`, `CommandSpec`, `CommandContext`, and the checks of a registration.

A tool registers its command functions with `@tool.command(...)` (`svt_tool_kit.tool`). The function gets a
`CommandContext` and the converted parameters as keyword arguments (a parameter that was not given and has no default
is None), returns the `data` of the reply as a dict, and raises `ToolError` to refuse.

A command registered with `interruptible=True` may end early when the host aborts its request (the control line of
`serve`): it reads `ctx.abort` (`svt_tool_kit.abort.AbortFlag`) at its abort points. A command that lets `Aborted` out
gets the reply `Error` 409, `<Name> was aborted`.

A command may also have a `precheck`: the rules of a request that need no hardware (which parameters go together, a
value that depends on another one). It gets only the converted parameters, as keyword arguments, and no context: it
cannot reach the hardware. `svt_tool_kit.engine.validate` runs it after the parameter check, so `run` runs it for
every step of a file before step 1. One precheck of the kit itself, that of `RunTest`, also gets the settings of the
tool, as its first argument (`precheck_settings`): it hands them to the precheck of a test type that asks for them.
`tool.command` does not offer this.

The registry is a part of each `Tool`, not of the module: two tools can live in one Python process (the tests need it).
"""

from __future__ import annotations

import dataclasses
import inspect
import json
import logging
import re
from dataclasses import dataclass, field
from enum import StrEnum
from typing import TYPE_CHECKING, Any, Callable

from svt_tool_kit.abort import AbortFlag
from svt_tool_kit.params import TYPES, check_value
from svt_tool_kit.replies import ToolError

if TYPE_CHECKING:
    from svt_tool_kit.events import RequestEvents
    from svt_tool_kit.tool import Tool

# A command name starts with a letter, or with `_` for a test-only command; then letters, digits and `_`. So it can be
# written as the first word of a line of the shell and of a step of `run`.
COMMAND_NAME = re.compile(r"_?[A-Za-z][A-Za-z0-9_]*")

# The fields that `describe` writes itself for every command: a tool cannot set them through `extra`.
DESCRIBE_FIELDS = ("name", "summary", "level", "changesMachine", "context", "params", "long", "interruptible")


class Level(StrEnum):
    """The lowest role that may send the command. Only for `describe`: the host checks the level, a tool never does."""

    USER = "User"
    EXPERT = "Expert"
    DEVELOPER = "Developer"


@dataclass(frozen=True)
class Param:
    """One parameter of a command. Types: string, number, integer, boolean, object, array, document.

    `document` is a JSON object or a text (JSON or JSON5, as the database keeps a configuration): a text stays a text
    at the parameter check; the command parses it (`svt_tool_kit.testtool.parse_document`).

    `ignore_case=True` accepts a choice in any case and passes on the form of the list (`west` becomes `West`).
    `minimum` and `maximum` are for the types number and integer. A required parameter has no default.
    """

    type: str
    required: bool = False
    default: Any = None
    choices: tuple | list | None = None
    ignore_case: bool = False
    minimum: float | None = None
    maximum: float | None = None
    description: str = ""

    def __post_init__(self):
        if self.type not in TYPES:
            raise ValueError(f"Unknown parameter type '{self.type}' (types: {', '.join(TYPES)})")
        if self.choices is not None:
            if not self.choices:
                raise ValueError("choices must not be empty")
            object.__setattr__(self, "choices", tuple(self.choices))
        if self.ignore_case and (self.choices is None or not all(isinstance(c, str) for c in self.choices)):
            raise ValueError("ignore_case needs choices that are texts")
        if (self.minimum is not None or self.maximum is not None) and self.type not in ("number", "integer"):
            raise ValueError("minimum and maximum are only for the types number and integer")
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError("minimum is above maximum")
        if self.required and self.default is not None:
            raise ValueError("a required parameter has no default")


@dataclass
class CommandContext:
    """What a command gets besides its parameters."""

    tool: Tool
    settings: Any  # what the config hook of the tool returned (`tool.on_config`), else None
    mock: bool  # --mock: what the tool does without hardware is the tool's business
    events: RequestEvents  # ctx.events.progress({...}) during a long command
    log: logging.Logger  # the logger <command>.commands.<Name>
    shutdown: Callable[[], None]  # the Shutdown path of the engine; the command Shutdown calls it
    # The abort of this request: set only for an interruptible command, by the control line of serve. A new flag for
    # each request, so the abort of one request never reaches the next one.
    abort: AbortFlag = field(default_factory=AbortFlag)


@dataclass(frozen=True)
class CommandSpec:
    name: str
    summary: str
    level: Level
    func: Callable[..., dict]
    params: dict[str, Param]
    changes_hardware: bool = False  # `changesMachine` in describe
    long: bool = False  # the command can take more than 30 s
    # The host may abort the command while it runs (the control line of serve); `interruptible` in describe.
    interruptible: bool = False
    # The rules of the request that need no hardware: called as precheck(**params), raises ToolError to refuse.
    precheck: Callable[..., None] | None = None
    # Fields that the tool adds to the entry of the command in describe, after `long`.
    extra: dict = field(default_factory=dict)
    # True: the precheck is called as precheck(settings, **params), with the settings of the tool (`ctx.settings`).
    # Only for a command of the kit (RunTest of a test tool); `tool.command` always leaves it False.
    precheck_settings: bool = False


def make_spec(
    *,
    name: str,
    summary: str,
    level: Level | str,
    func: Callable[..., dict],
    params: dict[str, Param] | None = None,
    changes_hardware: bool = False,
    long: bool = False,
    interruptible: bool = False,
    precheck: Callable[..., None] | None = None,
    extra: dict | None = None,
    precheck_settings: bool = False,
) -> CommandSpec:
    """The checked spec of a command. Raises `ValueError` (at import time of the tool) for a registration that cannot
    work: a wrong name, a function or a precheck whose arguments do not match the schema, a default that does not pass
    its own check, a key of `extra` that describe writes itself.

    `precheck_settings`: the precheck takes the settings of the tool as its first argument, before the parameters (a
    command of the kit itself: RunTest)."""
    if not isinstance(name, str) or not COMMAND_NAME.fullmatch(name):
        raise ValueError(
            f"Command name {name!r}: it starts with a letter, or with _ for a test-only command, and has only letters, "
            "digits and _"
        )
    if not isinstance(summary, str) or not summary.strip():
        raise ValueError(f"{name}: the summary is a text that is not empty")
    level = Level(level)
    for flag, value in (("changes_hardware", changes_hardware), ("long", long), ("interruptible", interruptible)):
        if not isinstance(value, bool):
            raise ValueError(f"{name}: {flag} is true or false")
    if not callable(func):
        raise ValueError(f"{name}: the command is not a function")
    checked = check_schema(name, params, "parameter")
    _check_signature(name, func, checked)
    if precheck is not None:
        _check_precheck(name, precheck, checked, precheck_settings)
    return CommandSpec(
        name=name,
        summary=summary,
        level=level,
        func=func,
        params=checked,
        changes_hardware=changes_hardware,
        long=long,
        interruptible=interruptible,
        precheck=precheck,
        extra=_check_extra(name, extra),
        precheck_settings=precheck is not None and precheck_settings,
    )


def check_schema(owner: str, params: dict[str, Param] | None, what: str) -> dict[str, Param]:
    """The checked schema `{name: Param}` of a command (`what` "parameter") or of a document of a test type (`what`
    "key"). Raises `ValueError`: a name that is not a text without spaces and without =, a value that is not a
    `Param`, a default that does not pass its own check. The defaults are kept converted."""
    checked: dict[str, Param] = {}
    for param_name, param in dict(params or {}).items():
        if not isinstance(param_name, str) or not param_name or any(c.isspace() or c == "=" for c in param_name):
            raise ValueError(f"{owner}: {what} {param_name!r}: a name is a text without spaces and without =")
        if not isinstance(param, Param):
            raise ValueError(f"{owner}: {what} '{param_name}' is not a Param")
        if param.default is not None:
            # The default passes its own check, and the spec keeps it converted: a command gets the same type whether
            # the parameter was given or not (Param("number", default=0) gives 0.0).
            try:
                default = check_value(param_name, param, param.default)
            except ToolError as e:
                raise ValueError(f"{owner}: the default of '{param_name}' does not pass its own check: {e.message}") from None
            param = dataclasses.replace(param, default=default)
        checked[param_name] = param
    return checked


def _check_signature(name: str, func: Callable[..., dict], params: dict[str, Param]) -> None:
    """The function takes the context, then exactly the parameters of the schema (or **kwargs)."""
    args = list(inspect.signature(func).parameters.values())
    if not args or args[0].kind not in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD):
        raise ValueError(f"{name}: the first argument of the function is the CommandContext")
    rest = args[1:]
    if any(arg.kind is inspect.Parameter.VAR_KEYWORD for arg in rest):
        return
    names = {arg.name for arg in rest}
    if names != set(params):
        raise ValueError(f"{name}: the function takes {sorted(names)}, the schema has {sorted(params)}")


def _check_precheck(name: str, precheck: Callable[..., None], params: dict[str, Param], settings: bool = False) -> None:
    """The precheck takes exactly the parameters of the schema (or **kwargs), as keywords, and nothing else: no
    context, so it cannot reach the hardware. With `settings` (a precheck of the kit) it takes the settings first, by
    position, then the same."""
    if not callable(precheck):
        raise ValueError(f"{name}: the precheck is not callable")
    args = list(inspect.signature(precheck).parameters.values())
    if settings:
        if not args or args[0].kind not in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD):
            raise ValueError(f"{name}: the precheck takes the settings first, by position")
        args = args[1:]
    if any(arg.kind is inspect.Parameter.VAR_KEYWORD for arg in args):
        if any(arg.kind is not inspect.Parameter.VAR_KEYWORD for arg in args):
            raise ValueError(f"{name}: a precheck with **kwargs takes nothing else (no context)")
        return
    if any(arg.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.VAR_POSITIONAL) for arg in args):
        raise ValueError(f"{name}: the precheck takes the parameters as keywords only")
    names = {arg.name for arg in args}
    if names != set(params):
        raise ValueError(f"{name}: the precheck takes {sorted(names)}, the schema has {sorted(params)}")


def _check_extra(name: str, extra: dict | None) -> dict:
    """The fields of `extra`: texts as keys, none that describe writes itself, and JSON values. A copy."""
    if extra is None:
        return {}
    if not isinstance(extra, dict):
        raise ValueError(f"{name}: extra is a dict of the fields that the tool adds in describe")
    for key in extra:
        if not isinstance(key, str) or not key:
            raise ValueError(f"{name}: a key of extra is a text: {key!r}")
        if key in DESCRIBE_FIELDS:
            raise ValueError(f"{name}: the key '{key}' of extra is a field that describe writes itself")
    try:
        return json.loads(json.dumps(extra, allow_nan=False))
    except (TypeError, ValueError) as e:
        raise ValueError(f"{name}: extra is not JSON: {e}") from None
