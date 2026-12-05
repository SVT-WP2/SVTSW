"""Test-only commands, to test the engine, the events and the modes, also from a separate process.

Registered only when the environment variable WPTOOL_TESTING is 1 (`wptool.commands`), so they never appear in
describe otherwise. Their names start with `_`.
"""

from __future__ import annotations

import os
import time

from wptool.connection import simulated_over_tcp
from wptool.facts import finish
from wptool.registry import CommandContext, Kind, Level, Param, command
from wptool.replies import ToolError, bad_request
from wptool.simulator import check_method


@command(
    name="_Echo",
    summary="Test: return the parameters that were given, converted",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
    params={
        "text": Param("string"),
        "name": Param("string"),
        "projectName": Param("string"),
        "file": Param("string"),
        "number": Param("number", description="any number"),
        "count": Param("integer"),
        "flag": Param("boolean"),
        "options": Param("object"),
        "orientation": Param("string", choices=["West", "East", "North", "South"], ignore_case=True),
        "level": Param("integer", minimum=0, maximum=10),
        "mode": Param("string", default="normal", choices=["normal", "fast"]),
    },
)
def echo(ctx: CommandContext, **params) -> dict:
    given = {key: value for key, value in params.items() if value is not None}
    return {"message": "Echo", "params": given}


@command(
    name="_Fail",
    summary="Test: raise an exception, or a ToolError with the given code",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
    params={"code": Param("integer", choices=[400, 404, 409, 500, 503])},
)
def fail(ctx: CommandContext, code: int | None) -> dict:
    if code is not None:
        raise ToolError(code, f"Refused on purpose with {code}")
    raise RuntimeError("failed on purpose")


@command(
    name="_Print",
    summary="Test: print a text to the standard output, as WPAgent's code does",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
    params={"text": Param("string", default="printed by _Print ✅")},
)
def print_text(ctx: CommandContext, text: str) -> dict:
    print(text)
    return {"message": "Printed"}


@command(
    name="_Progress",
    summary="Test: send two progress events, then reply",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
)
def progress(ctx: CommandContext) -> dict:
    ctx.events.progress({"step": 1, "of": 2})
    ctx.events.progress({"step": 2, "of": 2})
    return {"message": "Sent 2 progress events"}


@command(
    name="_Wait",
    summary="Test: wait a number of seconds",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
    long=True,
    params={"seconds": Param("number", required=True, minimum=0, maximum=3600)},
)
def wait(ctx: CommandContext, seconds: float) -> dict:
    # A test that cuts the wait off reads this line in the log first, so it knows the command runs.
    ctx.log.debug("_Wait starts: %s s", seconds)
    time.sleep(seconds)
    return {"message": f"Waited {seconds} s"}


@command(
    name="_Interrupt",
    summary="Test: raise KeyboardInterrupt, as Ctrl+C while a command runs",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
)
def interrupt(ctx: CommandContext) -> dict:
    raise KeyboardInterrupt


@command(
    name="_Move",
    summary="Test: a chuck move through the driver layer (moves_chuck: the separation check runs first)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
    params={
        "x": Param("number", default=0),
        "y": Param("number", default=0),
        "position": Param("string", default="Relative", choices=["Zero", "Relative", "Center"]),
    },
)
def move(ctx: CommandContext, x: float, y: float, position: str) -> dict:
    ctx.machine.move_chuck_xy(x, y, position)
    return finish(ctx, {"message": f"Moved the chuck: x={x}, y={y}, {position}"})


@command(
    name="_Pid",
    summary="Test: the process id of the tool (on Windows the process of a venv's python.exe is a launcher)",
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
)
def pid(ctx: CommandContext) -> dict:
    return {"message": "Process id", "pid": os.getpid()}


@command(
    name="_Query",
    summary="Test: a machine command that only reads the machine facts (no separation check)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    changes_machine=False,
)
def query(ctx: CommandContext) -> dict:
    return finish(ctx, {"message": "Read the machine facts"})


# _Sim (#426): the parameters that each action needs, and the ones it takes.
SIM_NEEDS = {"dropConnection": (), "failNext": ("method",), "delay": ("method", "seconds"), "restore": ()}
SIM_TAKES = {"dropConnection": (), "failNext": ("method", "message"), "delay": ("method", "seconds"), "restore": ()}
SIM_FAIL_TEXT = "The simulator failed this call on purpose (_Sim failNext)"
SIM_ONLY = "_Sim works only on the simulator"
SIM_DROPPED_SEAM = (
    "The simulator went away: every connection is dropped; the TCP check of Initialize is real here, so it finds the "
    "machine until the listener is closed"
)


def check_sim(action: str, method: str | None, seconds: float | None, message: str | None) -> None:
    """The parameters of the action: each that it needs, none that it does not take, and a method of the simulator."""
    given = {"method": method, "seconds": seconds, "message": message}
    for name in SIM_NEEDS[action]:
        if given[name] is None:
            raise bad_request(f"_Sim {action} needs the parameter {name}")
    for name, value in given.items():
        if value is not None and name not in SIM_TAKES[action]:
            raise bad_request(f"_Sim {action} does not take the parameter {name}")
    if method is not None:
        try:
            check_method(method)
        except ValueError as e:
            raise bad_request(str(e)) from None


@command(
    name="_Sim",
    summary="Test: drive the simulator from outside: drop the connection, fail or delay a method, restore",
    # It sets the simulator's test hooks, and talks to no machine through the connection: no separation check, no
    # local_mode(), no facts.
    kind=Kind.OFFLINE,
    level=Level.DEVELOPER,
    params={
        "action": Param("string", required=True, choices=list(SIM_NEEDS)),
        "method": Param("string", description="a method of the SENTIO driver (failNext, delay)"),
        "seconds": Param("number", minimum=0, maximum=3600, description="how long each call of the method takes (delay)"),
        "message": Param("string", description=f"the text of the ConnectionError (failNext); default: {SIM_FAIL_TEXT}"),
    },
)
def sim(ctx: CommandContext, action: str, method: str | None, seconds: float | None, message: str | None) -> dict:
    check_sim(action, method, seconds, message)
    if not (ctx.config.mock or simulated_over_tcp()):
        raise bad_request(SIM_ONLY)
    simulator = ctx.connection.simulator
    if action == "dropConnection":
        simulator.go_away()
        if ctx.config.mock:
            return {"message": "The simulator went away: every connection is dropped, and Initialize finds no machine"}
        # With the test seam the TCP check of Initialize is real: the test that owns the listener closes it.
        return {"message": SIM_DROPPED_SEAM}
    if action == "failNext":
        simulator.fail_next(method, ConnectionError(message if message is not None else SIM_FAIL_TEXT))
        return {"message": f"The next call of {method} fails"}
    if action == "delay":
        simulator.delay(method, seconds)
        return {"message": f"Every call of {method} takes {seconds:g} s"}
    simulator.restore()
    return {"message": "The simulator is back: Initialize connects again"}
