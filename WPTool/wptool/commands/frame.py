"""The commands of the frame (#407): ShowStatus and Shutdown."""

from __future__ import annotations

from wptool import TOOL_NAME, __version__
from wptool.facts import read_machine_facts
from wptool.registry import CommandContext, Kind, Level, Param, command
from wptool.state import connection_text

# The end of the message of ShowStatus when it found the connection dead (#426).
LOST = "(the connection to the machine was lost)"


@command(
    name="ShowStatus",
    summary="Show the tool and its connection to the machine",
    # A machine command that needs no connection (the review of #423): when there is one, it asks SENTIO for the facts,
    # and SENTIO is in remote mode for those queries. It changes nothing on the machine.
    kind=Kind.MACHINE,
    level=Level.USER,
    needs_connection=False,
    changes_machine=False,
    params={
        "facts": Param(
            "boolean",
            default=True,
            description=(
                "false: only check that the connection is alive, which sends nothing to SENTIO (no facts, SENTIO stays "
                "in local mode)"
            ),
        ),
    },
)
def show_status(ctx: CommandContext, facts: bool) -> dict:
    connection = ctx.connection
    # The alive check (#426): it sends nothing; a dead connection is closed, and the status event follows the reply.
    if connection.is_open and not connection.check_alive():
        return _status(ctx, lost=True)
    data = _status(ctx)
    machine = connection.machine
    if machine is None or not facts:
        return data
    # Connected: the machine facts, read live (about seven queries; a host does not poll ShowStatus). A failed read is
    # not an error of ShowStatus. The engine gives the machine back after it.
    read = read_machine_facts(machine)
    if read["errors"] and not connection.check_alive():
        # The read failed because the machine is gone: the reply of a tool that is not connected.
        return _status(ctx, lost=True)
    data["facts"] = read
    chuck = read["chuckZPositionState"] or "unknown"
    area = read["cameraMountPoint"] or "unknown"
    data["message"] = f"{data['message']} | Chuck: {chuck} | Area: {area}"
    return data


def _status(ctx: CommandContext, lost: bool = False) -> dict:
    snapshot = ctx.state.snapshot()
    message = f"Tool: {TOOL_NAME} {__version__} | Machine: {connection_text(snapshot)}"
    if lost:
        message = f"{message} {LOST}"
    return {"message": message, **snapshot}


@command(
    name="Shutdown",
    summary="Give the machine back, close the connection and end the tool",
    kind=Kind.OFFLINE,
    level=Level.USER,
)
def shutdown(ctx: CommandContext) -> dict:
    # The Shutdown path runs before the reply: the engine's on_shutdown gives the machine back and closes the
    # connection. The mode ends after the reply.
    ctx.shutdown()
    return {"message": "Shutting down"}
