"""The moves of the chuck between its places, and the query of its height (#409): MoveChuckCenter,
MoveChuckOffAxis, MoveChuckWide, MoveChuckHome, MoveChuckContact, MoveChuckSeparation, GetChuckPosition.

Written new (D4): the machine call of the WPAgent handler (`WPAgent/actions/WPTestingActions.py`, commit a862772f),
then the machine facts (`finish`). The tool never writes or keeps the chuck position or the work area (D10).

- The moves in X and Y and between the work areas have `moves_chuck=True`: the separation check runs before them.
- MoveChuckContact and MoveChuckSeparation move in Z on purpose: no separation check. MoveChuckContact has
  `to_contact=True`: the contact check runs before it (D11).
- None of them calls `local_mode()`: the engine gives the machine back after the request (D16).
"""

from __future__ import annotations

from wptool.checks.separation import ask_position
from wptool.facts import finish
from wptool.registry import CommandContext, Kind, Level, command


@command(
    name="MoveChuckCenter",
    summary="Move the chuck to the center",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
)
def move_chuck_center(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 113-137 (a862772f).
    ctx.machine.move_chuck_center()
    return finish(ctx, {"message": "Moved chuck to Center"})


@command(
    name="MoveChuckOffAxis",
    summary="Move the chuck to the off-axis area (the camera side, where the probes cannot touch the wafer)",
    kind=Kind.MACHINE,
    level=Level.USER,
    moves_chuck=True,
)
def move_chuck_off_axis(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 205-238 (a862772f).
    ctx.machine.move_chuck_offaxis_area()
    return finish(ctx, {"message": "Probe station is in off-axis position"})


@command(
    name="MoveChuckWide",
    summary="Move the chuck to the probing area (under the probes), at separation",
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,
)
def move_chuck_wide(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 241-274 (a862772f).
    ctx.machine.move_chuck_wide()
    return finish(ctx, {"message": "Probe station is in wide position"})


@command(
    name="MoveChuckHome",
    summary="Move the chuck to its home position",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
)
def move_chuck_home(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 140-164 (a862772f).
    ctx.machine.move_chuck_home()
    return finish(ctx, {"message": "Chuck moved home"})


@command(
    name="MoveChuckContact",
    summary="Move the chuck up to contact; only in the probing area (the contact check: run MoveChuckWide first)",
    kind=Kind.MACHINE,
    level=Level.USER,
    to_contact=True,
)
def move_chuck_contact(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 323-355 (a862772f). The contact check of the engine has asked the work
    # area before (get_current_working_area); no separation check: it moves in Z on purpose.
    ctx.machine.go_to_contact()
    return finish(ctx, {"message": "Probe station is in contact"})


@command(
    name="MoveChuckSeparation",
    summary="Move the chuck down to separation",
    kind=Kind.MACHINE,
    level=Level.USER,
)
def move_chuck_separation(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 358-389 (a862772f). No separation check: it moves in Z on purpose.
    ctx.machine.go_to_separation()
    return finish(ctx, {"message": "Probe station is in separation"})


@command(
    name="GetChuckPosition",
    summary="The Z position hint of the chuck, as SENTIO reports it (In Separation, In Contact, ...)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    changes_machine=False,
)
def get_chuck_position(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1324-1343 (a862772f). A single query: no facts. The SENTIO driver
    # returns the text "Error: ..." instead of raising (the shared WPSentioProber.py lines 319-320): 503, as in the separation
    # check.
    position = ask_position(ctx.machine.get_chuck_position)
    return {"message": f"Chuck is {position}", "chuckPosition": position}
