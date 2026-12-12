"""A tool made with the kit, for the tests of the kit: a few commands, the three hooks, and the test-only commands.

Run it as any tool: `python tests/example_tool.py <mode> ...` (describe, shell, run FILE, serve, call ...).

Its "hardware" is a lamp: `SwitchLamp` changes it, the snapshot says whether it is on, and the shutdown hook switches
it off. `Measure` needs `--mock` (there is no voltmeter). The test-only commands, whose names start with `_`, are those
of `WPTool/wptool/commands/_testing.py` that need no machine. A real tool registers such commands only for its own
tests.
"""

from __future__ import annotations

import logging
import os
import time
from dataclasses import dataclass

from svt_tool_kit import ConfigError, Level, Param, Tool, ToolError, bad_request, unavailable

tool = Tool(
    name="example-tool",
    version="0.1.0",
    command="exampletool",
    description="A tool made with the kit, for the tests of the kit.",
)

log = logging.getLogger("exampletool")

# The state of the hardware of the example. The tests set it back before each test (tests/conftest.py).
LAMP = {"on": False}


@dataclass(frozen=True)
class Settings:
    """The settings of the config file: one key of the tool."""

    greeting: str = "Hello"


@tool.on_config
def read_settings(raw: dict) -> Settings:
    for key in raw:
        if key != "greeting":
            raise ConfigError(f"config: unknown key '{key}' (the key of example-tool is greeting)")
    greeting = raw.get("greeting", "Hello")
    if not isinstance(greeting, str) or not greeting.strip():
        raise ConfigError("config: greeting must be a text")
    return Settings(greeting=greeting.strip())


@tool.snapshot
def snapshot() -> dict:
    return {"lamp": "on" if LAMP["on"] else "off"}


@tool.on_shutdown
def lamp_off() -> None:
    LAMP["on"] = False
    log.info("Shutdown hook: the lamp is off")


# The commands of the example.


@tool.command(
    name="Greet",
    summary="Say hello",
    level=Level.USER,
    params={"who": Param("string", required=True), "times": Param("integer", default=1, minimum=1, maximum=10)},
)
def greet(ctx, who: str, times: int) -> dict:
    if who == "nobody":
        raise bad_request("Nobody is not a name")
    ctx.events.progress({"message": "greeting"})
    greeting = ctx.settings.greeting if ctx.settings is not None else "Hello"
    return {"message": " ".join([f"{greeting} {who}."] * times)}


@tool.command(
    name="SwitchLamp",
    summary="Switch the lamp on or off",
    level=Level.EXPERT,
    changes_hardware=True,
    params={"on": Param("boolean", required=True, description="true: on, false: off")},
)
def switch_lamp(ctx, on: bool) -> dict:
    LAMP["on"] = on
    return {"message": f"The lamp is {'on' if on else 'off'}"}


def check_measure(channel: int, volts: float | None) -> None:
    """The precheck of Measure: a rule of two parameters, checked before anything runs."""
    if channel == 3 and volts is not None and volts > 5:
        raise bad_request("Channel 3 takes at most 5 V")


@tool.command(
    name="Measure",
    summary="Measure the voltage of a channel",
    level=Level.USER,
    long=True,
    params={
        "channel": Param("integer", required=True, choices=[1, 2, 3]),
        "volts": Param("number", minimum=0, maximum=10, description="the voltage that the channel should have"),
    },
    precheck=check_measure,
    extra={"unit": "V"},
)
def measure(ctx, channel: int, volts: float | None) -> dict:
    if not ctx.mock:
        raise unavailable("There is no voltmeter: start the tool with --mock")
    value = 1.5 * channel
    return {"message": f"Channel {channel}: {value:g} V", "channel": channel, "volts": value}


# The test-only commands.


@tool.command(
    name="_Echo",
    summary="Test: return the parameters that were given, converted",
    level=Level.DEVELOPER,
    params={
        "text": Param("string"),
        "name": Param("string"),
        "file": Param("string"),
        "number": Param("number", description="any number"),
        "count": Param("integer"),
        "flag": Param("boolean"),
        "options": Param("object"),
        "items": Param("array"),
        "colour": Param("string", choices=["Red", "Green", "Blue"], ignore_case=True),
        "level": Param("integer", minimum=0, maximum=10),
        "mode": Param("string", default="normal", choices=["normal", "fast"]),
    },
)
def echo(ctx, **params) -> dict:
    given = {key: value for key, value in params.items() if value is not None}
    return {"message": "Echo", "params": given}


@tool.command(
    name="_Fail",
    summary="Test: raise an exception, or a ToolError with the given code",
    level=Level.DEVELOPER,
    params={"code": Param("integer", choices=[400, 404, 409, 500, 503])},
)
def fail(ctx, code: int | None) -> dict:
    if code is not None:
        raise ToolError(code, f"Refused on purpose with {code}")
    raise RuntimeError("failed on purpose")


@tool.command(
    name="_Print",
    summary="Test: print a text to the standard output, as the code of a library may do",
    level=Level.DEVELOPER,
    params={"text": Param("string", default="printed by _Print ✅")},
)
def print_text(ctx, text: str) -> dict:
    print(text)
    return {"message": "Printed"}


@tool.command(name="_Progress", summary="Test: send two progress events, then reply", level=Level.DEVELOPER)
def progress(ctx) -> dict:
    ctx.events.progress({"step": 1, "of": 2})
    ctx.events.progress({"step": 2, "of": 2})
    return {"message": "Sent 2 progress events"}


@tool.command(
    name="_Wait",
    summary="Test: send one progress event, then wait a number of seconds",
    level=Level.DEVELOPER,
    long=True,
    params={"seconds": Param("number", required=True, minimum=0, maximum=3600)},
)
def wait(ctx, seconds: float) -> dict:
    # A test that cuts the wait off reads this event first, so it knows that the command runs.
    ctx.events.progress({"message": "waiting", "seconds": seconds})
    time.sleep(seconds)
    return {"message": f"Waited {seconds:g} s"}


@tool.command(name="_Interrupt", summary="Test: raise KeyboardInterrupt, as Ctrl+C while a command runs", level=Level.DEVELOPER)
def interrupt(ctx) -> dict:
    raise KeyboardInterrupt


@tool.command(
    name="_Pid",
    summary="Test: the process id of the tool (on Windows the process of a venv's python.exe is a launcher)",
    level=Level.DEVELOPER,
)
def pid(ctx) -> dict:
    return {"message": "Process id", "pid": os.getpid()}


def main(argv: list[str] | None = None) -> int:
    return tool.main(argv)


if __name__ == "__main__":
    raise SystemExit(main())
