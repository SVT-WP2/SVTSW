"""The config file (`--config FILE`): YAML or JSON. The kit owns one key, `log`; every other key belongs to the tool.

```yaml
log: mytool.log     # the log file; default <command>.log in the working directory
greeting: Hello     # a key of the tool: its config hook checks it
```

- `log`: the path of the log file, relative to the working directory. `--no-log-file` wins over it.
- A tool reads its own keys with a hook, `@tool.on_config`: `func(raw)` gets the map of the file without `log`,
  checks it, and returns the settings of the tool, which a command reads as `ctx.settings`. It raises
  `ConfigError("config: <what is wrong>")` to refuse. Without `--config` the hook gets {}. A hook of the form
  `func(raw, mock)` also gets whether `--mock` is on: a tool can then do without a key that only the hardware needs.
- A tool without the hook accepts no other key.
- Any other exception of the hook is a `ConfigError` too: `config: the config hook of <tool> failed: <error>`, with
  the exception as its cause (its traceback follows the line on the error output).

A wrong config stops the tool at start with the message on the error output and exit code 2.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from svt_tool_kit.data import DataFileError, load_data_file
from svt_tool_kit.engine import interruption

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

LOG_KEY = "log"


class ConfigError(Exception):
    """A config that cannot be read or does not pass the check. The message starts with `config:`."""


@dataclass(frozen=True)
class ToolConfig:
    log: str  # the log file; a relative path is relative to the working directory
    settings: object = None  # what the config hook of the tool returned, else None
    mock: bool = False  # --mock
    path: str | None = None  # the file it came from


def default_log(tool: Tool) -> str:
    """The log file without a config: `<command>.log` in the working directory."""
    return f"{tool.command_name}.log"


def load_config(tool: Tool, path: str | Path | None, mock: bool) -> ToolConfig:
    """The checked config of the file `path`, or the defaults when there is no file. Raises `ConfigError`."""
    if path is None:
        return parse_config(tool, None, mock=mock)
    try:
        raw = load_data_file(path)
    except DataFileError as e:
        raise ConfigError(f"config: {e}") from None
    return parse_config(tool, raw, mock=mock, path=str(path))


def parse_config(tool: Tool, raw: Any, mock: bool = False, path: str | None = None) -> ToolConfig:
    """Check the data of a config file. An empty file (or none) is the defaults."""
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ConfigError("config: the file must be a map")
    own = dict(raw)
    log = own.pop(LOG_KEY, None)
    if log is None:
        log = default_log(tool)
    elif not isinstance(log, str) or not log.strip():
        raise ConfigError("config: log must be the path of a file")
    return ToolConfig(log=log, settings=settings_of(tool, own, mock=mock), mock=mock, path=path)


def settings_of(tool: Tool, raw: dict, mock: bool = False) -> object:
    """The settings of the tool from the keys of a config file without `log`: what its config hook returns, or None
    for a tool without the hook, which accepts no key. A hook of the form `func(raw, mock)` gets `mock` (`--mock`).
    Raises `ConfigError`."""
    hook = tool.config_hook
    if hook is None:
        for key in raw:
            raise ConfigError(f"config: unknown key '{key}'")
        return None
    try:
        if tool.config_hook_takes_mock:
            return hook(dict(raw), mock)
        return hook(dict(raw))
    except ConfigError as e:
        text = str(e)
        if text.startswith("config:"):
            raise
        raise ConfigError(f"config: {text}") from None
    except Exception as e:
        # Any other error of the hook (a KeyError, say): the config is the cause in nearly every case, so the tool
        # ends with exit code 2 and this one line; the error is kept as the cause, for its traceback (`cli.main`).
        cause = interruption(e)
        if cause is not None:
            raise cause from None
        what = f"{type(e).__name__}: {e}" if str(e) else type(e).__name__
        raise ConfigError(f"config: the config hook of {tool.name} failed: {what}") from e
