"""`Tool`: one tool of the tool contract. Its commands, its hooks, and `main()`, the command line.

```python
tool = Tool(name="my-tool", version="0.1.0", command="mytool", description="What the tool is for.")

@tool.command(name="Greet", summary="Say hello", level=Level.USER, params={"who": Param("string", required=True)})
def greet(ctx, who):
    return {"message": f"Hello {who}."}

def main(argv=None) -> int:
    return tool.main(argv)
```

- `name` is the name in `ready` and `describe`; `command` is the name on the command line: the `prog` of argparse, the
  prompt of the shell, the default log file `<command>.log`, the loggers `<command>.commands.<Name>`. The tool keeps
  it as `tool.command_name`, because `tool.command` is the decorator.
- Every tool has the commands `ShowStatus` and `Shutdown` (`svt_tool_kit.builtin`).
- A tool that implements a profile of the contract says so in `profiles` (`ready` and `describe`). A test tool is a
  `svt_tool_kit.testtool.TestTool`: the profile `test/0.1`, with its command `RunTest`.
- The hooks: `@tool.on_config` (the tool's keys of the config file, and whether `--mock` is on), `@tool.on_shutdown`
  (leave the hardware safe), `@tool.snapshot` (the state of the tool for the `status` events and ShowStatus).
"""

from __future__ import annotations

import inspect
import re
from types import MappingProxyType
from typing import Any, Callable, Mapping

from svt_tool_kit.builtin import NAMES as BUILTIN_NAMES
from svt_tool_kit.builtin import STATUS_KEYS, register_builtins
from svt_tool_kit.events import json_object
from svt_tool_kit.registry import CommandSpec, Level, Param, make_spec

# The command of a tool on the command line: also the start of its log file name and of its logger names.
COMMAND_LINE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]*")


class Tool:
    # The profiles of the tool contract that the tool implements, for `ready` and `describe`. None for a plain tool.
    PROFILES: tuple[str, ...] = ()

    def __init__(self, name: str, version: str, command: str, description: str):
        self.name = _text("name", name)
        self.version = _text("version", version)
        if not isinstance(command, str) or not COMMAND_LINE_NAME.fullmatch(command):
            raise ValueError(f"command {command!r}: the name on the command line has only letters, digits, - and _")
        self.command_name = command
        self.description = _text("description", description)
        self._commands: dict[str, CommandSpec] = {}
        self._config_hook: Callable[..., Any] | None = None
        # True when the config hook takes the second argument, `mock`.
        self._config_hook_mock = False
        self._snapshot_hook: Callable[[], dict] | None = None
        self._shutdown_hooks: list[Callable[[], None]] = []
        register_builtins(self)

    def __repr__(self) -> str:
        return f"Tool({self.name} {self.version}, command {self.command_name}, {len(self._commands)} commands)"

    @property
    def profiles(self) -> tuple[str, ...]:
        return self.PROFILES

    def describe_fields(self) -> dict:
        """The fields that the tool adds to the object of `describe`, after `contract` and `profiles`. None for a plain
        tool; a test tool adds `family` and `testTypes`."""
        return {}

    def check_registration(self) -> None:
        """Raises `ValueError` when the tool cannot run: a test tool without a test type. Called when a mode starts
        (describe too), and by the engine."""

    # The commands.

    @property
    def commands(self) -> Mapping[str, CommandSpec]:
        """The commands of the tool by name (read only)."""
        return MappingProxyType(self._commands)

    def command(
        self,
        *,
        name: str,
        summary: str,
        level: Level | str,
        params: dict[str, Param] | None = None,
        changes_hardware: bool = False,
        long: bool = False,
        interruptible: bool = False,
        precheck: Callable[..., None] | None = None,
        extra: dict | None = None,
    ) -> Callable[[Callable[..., dict]], Callable[..., dict]]:
        """Register the decorated function as the command `name`. A wrong registration raises `ValueError` at import
        time.

        - `params`: the parameters, `{name: Param(...)}`. The function takes the context, then exactly these
          parameters as keyword arguments (or `**kwargs`).
        - `changes_hardware`: the command changes the hardware (`changesMachine` in describe: the host asks for a
          session first). Only for describe.
        - `long`: the command can take more than 30 s. Only for describe and the help of the shell.
        - `interruptible`: the host may abort the command while it runs (the control line of serve). The command
          reads `ctx.abort` at its abort points, and ends early; `interruptible` in describe.
        - `precheck`: the rules of the request that need no hardware, `precheck(**params)`; it raises `ToolError` to
          refuse. It takes exactly the parameters of the schema (or `**kwargs`), and no context.
        - `extra`: fields that the tool adds to the entry of the command in describe, after `long`.
        """

        def register(func: Callable[..., dict]) -> Callable[..., dict]:
            self._add_command(
                make_spec(
                    name=name,
                    summary=summary,
                    level=level,
                    func=func,
                    params=params,
                    changes_hardware=changes_hardware,
                    long=long,
                    interruptible=interruptible,
                    precheck=precheck,
                    extra=extra,
                )
            )
            return func

        return register

    def _add_command(self, spec: CommandSpec) -> None:
        """Add a checked spec (`registry.make_spec`): `command()` above, and a command of the kit itself (`RunTest` of
        a test tool, whose precheck also gets the settings)."""
        if spec.name in self._commands:
            if spec.name in BUILTIN_NAMES:
                raise ValueError(f"{spec.name} is a command of every tool: the kit registers it")
            raise ValueError(f"Command {spec.name} is registered twice")
        self._commands[spec.name] = spec

    # The hooks.

    @property
    def config_hook(self) -> Callable[..., Any] | None:
        return self._config_hook

    @property
    def config_hook_takes_mock(self) -> bool:
        """True when the config hook has the form `func(raw, mock)`: it also gets whether `--mock` is on."""
        return self._config_hook_mock

    @property
    def shutdown_hooks(self) -> tuple[Callable[[], None], ...]:
        return tuple(self._shutdown_hooks)

    def on_config(self, func: Callable[..., Any]) -> Callable[..., Any]:
        """Register the config hook: `func(raw: dict) -> settings`, or `func(raw: dict, mock: bool) -> settings`. It
        gets the map of the config file without `log` (`{}` without `--config`), checks it, and returns the settings
        that a command reads as `ctx.settings`. The second form also gets whether `--mock` is on: a tool may then do
        without a key that only the hardware needs. It raises `ConfigError("config: <what is wrong>")` to refuse. One
        per tool. A function that takes neither form raises `ValueError` here."""
        _check_callable("on_config", func)
        if self._config_hook is not None:
            raise ValueError(f"{self.name} has a config hook already")
        count = argument_count(func, (2, 1))
        if count is None:
            raise ValueError(f"on_config: the config hook takes 1 argument, func(raw), or 2, func(raw, mock): {func!r}")
        self._config_hook = func
        self._config_hook_mock = count == 2
        return func

    def on_shutdown(self, func: Callable[[], None]) -> Callable[[], None]:
        """Register a shutdown hook: `func()` runs once on the Shutdown path of a mode (the command Shutdown, the end
        of the input, the end of `run` and `call`, Ctrl+C, a signal), to leave the hardware safe. The hooks run in the
        order of their registration; an exception of one is logged and never raised."""
        _check_callable("on_shutdown", func)
        self._shutdown_hooks.append(func)
        return func

    def snapshot(self, func: Callable[[], dict]) -> Callable[[], dict]:
        """Register the snapshot hook: `func() -> dict`, the state of the tool for the `status` events and
        ShowStatus. A `status` event follows a request whose snapshot differs from the one before it. Without the hook
        the state is {}. One per tool."""
        _check_callable("snapshot", func)
        if self._snapshot_hook is not None:
            raise ValueError(f"{self.name} has a snapshot hook already")
        self._snapshot_hook = func
        return func

    def state(self) -> dict:
        """The snapshot of the tool now: a JSON object, a copy. Raises `TypeError` when the hook returns no JSON
        object, and `ValueError` when it has a key that ShowStatus writes itself (message, tool, version)."""
        if self._snapshot_hook is None:
            return {}
        snapshot = json_object(self._snapshot_hook(), f"the snapshot of {self.name}")
        for key in STATUS_KEYS:
            if key in snapshot:
                raise ValueError(f"the snapshot of {self.name} has the key '{key}', which ShowStatus writes itself")
        return snapshot

    # The command line.

    def main(self, argv: list[str] | None = None) -> int:
        """The command line of the tool (`svt_tool_kit.cli`): returns the exit code."""
        from svt_tool_kit.cli import main

        return main(self, argv)


def _text(what: str, value: object) -> str:
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError(f"{what} {value!r}: a text that is not empty, without spaces at its ends")
    return value


def _check_callable(what: str, func: object) -> None:
    if not callable(func):
        raise ValueError(f"{what}: {func!r} is not a function")


def argument_count(func: Callable, counts: tuple[int, ...]) -> int | None:
    """The first number of `counts` with which `func` can be called by position, or None when it takes none of them.

    A hook of the kit that has two forms (the config hook: 2 or 1; the precheck of a test type: 4 or 3) gives the
    longer form first: a function that can take both (a default, `*args`) gets the longer one. A function whose
    signature Python cannot read (one of C) gets the last number, the form of before."""
    try:
        signature = inspect.signature(func)
    except (TypeError, ValueError):
        return counts[-1]
    for count in counts:
        try:
            signature.bind(*([None] * count))
        except TypeError:
            continue
        return count
    return None
