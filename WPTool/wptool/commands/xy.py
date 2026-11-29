"""The XY moves of the chuck and the query of its XY position (#410): MoveChuckXY, MoveChuckTopLeft,
MoveChuckTopRight, MoveChuckBottomLeft, MoveChuckBottomRight, MoveChuckXYPrecise, GetChuckXY.

Written new (D4): the machine calls of the WPAgent handler, in its order (`WPAgent/actions/WPTestingActions.py` and
`WPAgent/actions/WPImagingActions.py`, commit a862772f), then the machine facts (`finish`), except GetChuckXY (a single
query). The tool keeps no position (D10).

- Every move has `moves_chuck=True`: the separation check of the engine runs before it (D11). An XY move at contact
  would drag the needles over the wafer.
- `position` is one of `Zero`, `Relative`, `Center` (SENTIO's references), checked before any machine call. A relative
  move stays relative: the driver layer passes the reference to SENTIO as it is.
- None of them calls `local_mode()`: the engine gives the machine back after the request (D16).
- No text parameter here goes to SENTIO: `position` is one of three fixed words.
"""

from __future__ import annotations

import math

from wptool import moves
from wptool.driver import REFERENCES
from wptool.facts import finish
from wptool.moves import not_reached_text, precise_move, reached_text
from wptool.registry import CommandContext, Kind, Level, Param, command
from wptool.replies import bad_request, failed


@command(
    name="MoveChuckXY",
    summary="Move the chuck in X and Y (µm): Zero sets the position, Relative adds to it, Center is the center plus (x, y)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
    params={
        "x": Param("number", required=True, description="µm"),
        "y": Param("number", required=True, description="µm"),
        "position": Param("string", required=True, choices=REFERENCES, description="the reference of x and y"),
    },
)
def move_chuck_xy(ctx: CommandContext, x: float, y: float, position: str) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 50-84 (a862772f): move_chuck_xy(x, y, position), the facts. The schema
    # of WPAgent (WPValidator.py lines 353-357) is applied: x, y and position are required (behaviour change 2).
    ctx.machine.move_chuck_xy(x, y, position)
    return finish(ctx, {"message": f"Moved chuck to x={x}, y={y}"})


# The four corner moves: fixed relative offsets (x, y) in µm, constants in the code as in WPAgent
# (WPTestingActions.py lines 1746-1847). The shared SENTIO driver also has methods move_chuck_top_left() and so on,
# with other values and the Center reference: WPAgent's handlers do not use them, and neither does the tool.
TOP_LEFT_UM = (15.0, -10.0)
TOP_RIGHT_UM = (-15.0, -10.0)
BOTTOM_LEFT_UM = (15.0, 10.0)
BOTTOM_RIGHT_UM = (-15.0, 10.0)
CORNER_REFERENCE = "Relative"


def _corner_summary(offset: tuple[float, float]) -> str:
    return f"Move the chuck by the fixed offset of WPAgent: x={offset[0]:+g} µm, y={offset[1]:+g} µm, Relative"


def _move_corner(ctx: CommandContext, offset: tuple[float, float], message: str) -> dict:
    ctx.machine.move_chuck_xy(offset[0], offset[1], CORNER_REFERENCE)
    return finish(ctx, {"message": message})


@command(
    name="MoveChuckTopLeft",
    summary=_corner_summary(TOP_LEFT_UM),
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
)
def move_chuck_top_left(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1746-1770 (a862772f): move_chuck_xy(15.0, -10.0, Relative), the facts.
    return _move_corner(ctx, TOP_LEFT_UM, "Moved chuck to Top Left corner")


@command(
    name="MoveChuckTopRight",
    summary=_corner_summary(TOP_RIGHT_UM),
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
)
def move_chuck_top_right(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1773-1796 (a862772f): move_chuck_xy(-15.0, -10.0, Relative), the facts.
    return _move_corner(ctx, TOP_RIGHT_UM, "Moved chuck to Top Right corner")


@command(
    name="MoveChuckBottomLeft",
    summary=_corner_summary(BOTTOM_LEFT_UM),
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
)
def move_chuck_bottom_left(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1799-1821 (a862772f): move_chuck_xy(15.0, 10.0, Relative), the facts.
    return _move_corner(ctx, BOTTOM_LEFT_UM, "Chuck moved to bottom-left")


@command(
    name="MoveChuckBottomRight",
    summary=_corner_summary(BOTTOM_RIGHT_UM),
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
)
def move_chuck_bottom_right(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1824-1847 (a862772f): move_chuck_xy(-15.0, 10.0, Relative), the facts.
    return _move_corner(ctx, BOTTOM_RIGHT_UM, "Chuck moved to bottom-right")


@command(
    name="GetChuckXY",
    summary="The X and Y position of the chuck in µm, as SENTIO reports it (Zero reference)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    changes_machine=False,
)
def get_chuck_xy(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPImagingActions.py lines 23-62 (a862772f): get_chuck_xy(ChuckSite.Wafer, ChuckXYReference.Zero),
    # here through the driver layer (D19). A single query: no facts. WPAgent also appends the position to a CSV file
    # in its working directory (log_file, label); the tool does not, so those keys are unknown parameters (400).
    x, y = ctx.machine.get_chuck_xy()
    if not (math.isfinite(x) and math.isfinite(y)):
        raise failed(f"SENTIO gave a chuck position that is not a finite number: x={x}, y={y}")
    return {"message": f"x={x:.2f}, y={y:.2f}", "x": x, "y": y}


def _precise_precheck(
    x: float,
    y: float,
    position: str,
    abs_target_x: float | None,
    abs_target_y: float | None,
    precision_um: float,
    max_iterations: int,
    correction_settle_s: float,
) -> None:
    # The rules of the request that ask nothing of the machine (#410).
    if (abs_target_x is None) != (abs_target_y is None):
        raise bad_request("abs_target_x and abs_target_y come together: give both, or neither")
    if abs_target_x is not None and position != "Relative":
        # WPAgent sends the relative correction with the given reference (WPImagingActions.py lines 142-151 and 169):
        # with Zero or Center that would move to the wrong place.
        raise bad_request(f"abs_target_x and abs_target_y need position Relative, not {position}")


@command(
    name="MoveChuckXYPrecise",
    summary=(
        "Move the chuck in X and Y, then read and correct until the position is within precision_um (the closed loop "
        "of WPAgent); Center is one plain move"
    ),
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
    params={
        "x": Param("number", required=True, description="µm: the move (Relative) or the position (Zero, Center)"),
        "y": Param("number", required=True, description="µm: the move (Relative) or the position (Zero, Center)"),
        "position": Param("string", default="Relative", choices=moves.REFERENCES, description="the reference of x and y"),
        "abs_target_x": Param("number", description="µm, Zero reference: an absolute target, with abs_target_y; only with Relative"),
        "abs_target_y": Param("number", description="µm, Zero reference: an absolute target, with abs_target_x; only with Relative"),
        "precision_um": Param("number", default=1.0, description="the error allowed on each axis, in µm (at least 0.10 is used)"),
        "max_iterations": Param(
            "integer", default=3, minimum=0, maximum=moves.MAX_ITERATIONS, description="the most corrections after the first move"
        ),
        "correction_settle_s": Param(
            "number", default=0.2, minimum=0, maximum=moves.MAX_SETTLE_S, description="the wait after each correction, in s"
        ),
    },
    precheck=_precise_precheck,
)
def move_chuck_xy_precise(
    ctx: CommandContext,
    x: float,
    y: float,
    position: str,
    abs_target_x: float | None,
    abs_target_y: float | None,
    precision_um: float,
    max_iterations: int,
    correction_settle_s: float,
) -> dict:
    # WPAgent/actions/WPImagingActions.py lines 88-259 (a862772f): the loop of wptool.moves.precise_move on the driver
    # layer, then the facts. Not reached: 500 with WPAgent's text (lines 243-248); the chuck has moved, and the engine
    # gives the machine back as after every request. A correction above moves.MAX_CORRECTION_UM is the 500 of
    # moves.CorrectionTooLarge (a ToolError), before it is sent.
    result = precise_move(
        ctx.machine,
        x,
        y,
        position,
        abs_target_x=abs_target_x,
        abs_target_y=abs_target_y,
        precision_um=precision_um,
        max_iterations=max_iterations,
        correction_settle_s=correction_settle_s,
    )
    if result.looped and not result.reached:
        raise failed(not_reached_text(result))
    data: dict = {
        "message": reached_text(result),
        "x": result.x,
        "y": result.y,
        "error": None if result.error is None else {"x": result.error[0], "y": result.error[1]},
        "iterations": result.iterations,
        "reached": result.reached,
        "target": None if result.target is None else {"x": result.target[0], "y": result.target[1]},
    }
    return finish(ctx, data)
