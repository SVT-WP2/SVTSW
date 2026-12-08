"""The settings and heights (#413): MoveChuckZ, MoveChuckSafePosition, SetContactHeight, SetChuckOvertravel,
DisableOvertravel.

Written new (D4): the machine calls of the WPAgent handler, in its order (`WPAgent/actions/WPTestingActions.py`,
commit a862772f), without the agent's checks, the state machine and the globals; then the machine facts (`finish`).
The production flows and the ITS3 script do not use them (the plan, "Settings and heights (T7)").

- The tool keeps no height, no overtravel and no position (D10): every value is a parameter of the request or a
  constant of WPAgent's handler. SetContactHeight has no default: WPAgent's default is the height that its last
  OpenProject read, and the tool remembers none.
- What SENTIO has after the command is read from SENTIO, not taken from the request (the review of #423): the facts
  of the reply (the Z hint, X, Y, Z, ...) for every command; and, since the facts have no heights, the setting itself
  after SetContactHeight (`contactHeight`, `get_contact_height()`) and after SetChuckOvertravel and DisableOvertravel
  (`overtravelActive` and `overtravelGap` of the wafer site, `get_overtravel()`). So the reply of DisableOvertravel
  shows that the overtravel is on. A failed read after the setting is the 500 of the command with what was set
  (`_then`). PTPA cannot be read: the SENTIO library has no query for it (24.4.0).
- MoveChuckZ, MoveChuckSafePosition, SetChuckOvertravel and DisableOvertravel have `moves_chuck=True`: the separation
  check runs before them (D11). A Z move is a move. The two overtravel commands do not move the chuck (the review of
  #423: the gap counts at the next MoveChuckContact); they keep the check as a guard, because what SENTIO does with a
  new gap while the chuck is at contact is not recorded.
- SetContactHeight moves nothing: SENTIO's `set_chuck_site_heights` does not move the chuck (the shared SENTIO driver,
  `WPSentioProber.py`, `set_contact_height`). So no separation check, as in the ticket; it refuses in the off-axis
  area (400), as WPAgent does, before anything is set.
- None of them calls `local_mode()`: the engine gives the machine back after the request (D16).
- No text of a request goes to SENTIO: every parameter is a number. The driver layer refuses a text with a line break
  anyway (#409).
"""

from __future__ import annotations

import logging
from typing import Any, Callable

from wptool.checks.separation import ask_position
from wptool.commands.common import raise_interruption
from wptool.facts import finish
from wptool.registry import CommandContext, Kind, Level, Param, command
from wptool.replies import ToolError, bad_request, failed

log = logging.getLogger("wptool.commands.heights")

# A contact height that SENTIO reports this far (µm) from the one that was sent is logged: SENTIO may round it.
REPORTED_DIFFERENCE_UM = 0.001


@command(
    name="MoveChuckZ",
    summary=(
        "Move the chuck to the height z (µm, Zero reference); the separation check first: only from In Separation, or "
        "from In Default in the off-axis area (OffAxisCamera)"
    ),
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
    params={"z": Param("number", required=True, description="µm, Zero reference: the height to move to, not a step")},
)
def move_chuck_z(ctx: CommandContext, z: float) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 87-110 (a862772f): move_chuck_z(z), the facts. The shared SENTIO driver
    # moves with the Zero reference (`move_chuck_z Z, <z>`).
    ctx.machine.move_chuck_z(z)
    return finish(ctx, {"message": f"Moved chuck to z={z}"})


# WPAgent's safe position (WPTestingActions.py lines 284-290): off the wafer in the off-axis area. x is a quarter of
# the wafer radius and y the radius plus a margin, both from SENTIO's Center reference; z is a fixed height, Zero
# reference. Constants as in WPAgent, and no parameters: with parameters this User-level command would be a free XY and
# Z move.
WAFER_DIAMETER_UM = 300000
MARGIN_UM = 10000
RADIUS_UM = WAFER_DIAMETER_UM / 2
SAFE_X_UM = RADIUS_UM * 0.25  # 37500.0
SAFE_Y_UM = RADIUS_UM + MARGIN_UM  # 160000.0
SAFE_Z_UM = 10377.7
SAFE_XY_REFERENCE = "Center"


@command(
    name="MoveChuckSafePosition",
    summary=(
        f"Move the chuck to WPAgent's safe position: the off-axis area, then x={SAFE_X_UM:g}, y={SAFE_Y_UM:g} µm from the "
        f"center (off the wafer), then z={SAFE_Z_UM:g} µm (Zero reference)"
    ),
    kind=Kind.MACHINE,
    level=Level.USER,
    moves_chuck=True,
)
def move_chuck_safe_position(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 277-320 (a862772f): move_chuck_offaxis_area, move_chuck_xy(37500.0,
    # 160000.0, Center), move_chuck_z(10377.7), the facts (WPAgent reads none; the tool reads them after every command).
    # A failed move stops the sequence: nothing after it is sent. WPAgent writes "Separation" into its global of the Z
    # position (line 310); the tool writes nothing, and the facts have what SENTIO reports.
    machine = ctx.machine
    machine.move_chuck_offaxis_area()
    machine.move_chuck_xy(SAFE_X_UM, SAFE_Y_UM, SAFE_XY_REFERENCE)
    machine.move_chuck_z(SAFE_Z_UM)
    return finish(
        ctx,
        {"message": "Probe station is in safe position", "position": {"x": SAFE_X_UM, "y": SAFE_Y_UM, "z": SAFE_Z_UM}},
    )


# SENTIO disables "Set Contact" at the off-axis camera and refuses the remote command there (WPAgent's comment, lines
# 1426-1428): an area with this in its name, in any case, is refused before anything is set (WPAgent compares the case
# too; ignoring it can only refuse more).
OFF_AXIS_MARK = "OffAxis"


def _set_contact_height_precheck(contactHeight: float) -> None:
    # The rule of the request that asks nothing of the machine (#410): a finite number (the parameter check refuses NaN
    # and infinity) above 0, as WPAgent's check (lines 1409-1422).
    if not contactHeight > 0:
        shown = int(contactHeight) if contactHeight.is_integer() else contactHeight
        raise bad_request(f"Invalid value for 'contactHeight': {shown} is not above 0 (a contact height in µm)")


@command(
    name="SetContactHeight",
    summary=(
        "Set the contact height of the wafer site (µm); SENTIO keeps the separation and overtravel gaps and does not "
        "move the chuck. Not in the off-axis area"
    ),
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    params={
        "contactHeight": Param(
            "number",
            required=True,
            description="µm, above 0; required: the tool does not remember the height of an earlier OpenProject",
        ),
    },
    precheck=_set_contact_height_precheck,
)
def set_contact_height(ctx: CommandContext, contactHeight: float) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1381-1455 (a862772f): get_current_working_area, refused at the off-axis
    # camera (lines 1429-1436), set_contact_height, the facts. WPAgent's default (g.contact_height, the height of its
    # last OpenProject, line 1400) is not in the tool (D10): contactHeight is required. The precheck has refused a
    # value that is not above 0 before any machine call; the same rule here guards a later caller.
    _set_contact_height_precheck(contactHeight)
    machine = ctx.machine
    # The work area is the first part of SENTIO's position hint: an error of the query is the 503 of the position query,
    # as in the separation check and the contact check.
    area = ask_position(machine.get_current_working_area)
    if OFF_AXIS_MARK.casefold() in area.casefold():
        raise bad_request(
            f"Cannot set contact height at the off-axis camera (current area: {area}). Move to the probing area first."
        )
    machine.set_contact_height(contactHeight)
    # What SENTIO has now, not the value of the request (the review of #423); WPAgent reads nothing back.
    height = _then(
        machine.get_contact_height,
        "SetContactHeight",
        f"The contact height was set to {contactHeight:.15g} µm before; what SENTIO has now could not be read",
    )
    if abs(height - contactHeight) > REPORTED_DIFFERENCE_UM:
        log.warning("SetContactHeight: %.15g µm was sent, SENTIO reports %.15g µm", contactHeight, height)
    return finish(ctx, {"message": f"Contact height set to {height:.2f} µm", "contactHeight": height})


def _then(call: Callable[[], Any], command: str, state: str) -> Any:
    """A machine call after a first call of the command has changed the machine: an error of it is the 500 of the
    command with `state` (what the first call left on SENTIO) after the text. A ToolError keeps its own code and text
    (a SENTIO that did not answer in time is 503, and what it did is not known); Ctrl+C or a signal behind an error
    stays that interrupt. Returns what the call returns."""
    try:
        return call()
    except ToolError:
        raise
    except Exception as e:
        raise_interruption(e)
        raise failed(f"{command} failed: {str(e) or type(e).__name__}. {state}.") from None


@command(
    name="SetChuckOvertravel",
    summary="Switch the overtravel on and set its gap (µm past the contact height) for every chuck site",
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,  # a guard: it does not move the chuck (the review of #423)
    params={"overtravelGap": Param("number", required=True, description="µm (the overdrive of the Kafka contract is wrong)")},
)
def set_chuck_overtravel(ctx: CommandContext, overtravelGap: float) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1346-1378 (a862772f): enable_overtravel(True), set_overtravel(gap), the
    # facts. WPAgent's global of the overtravel (line 1363) is not in the tool (D10). The overtravel is switched on
    # before the gap is set (WPAgent's order): when the gap then fails, the 500 says that the overtravel is on now with
    # the gap it had before, so that nobody makes a contact with a gap they did not mean.
    machine = ctx.machine
    machine.enable_overtravel(True)
    _then(
        lambda: machine.set_overtravel(overtravelGap),
        "SetChuckOvertravel",
        "The overtravel was switched on before the gap was set, so it is on now, with the gap it had before",
    )
    # What SENTIO has now (the review of #423); WPAgent reads nothing back.
    active, gap = _then(
        machine.get_overtravel,
        "SetChuckOvertravel",
        f"The overtravel was switched on and its gap set to {overtravelGap:.15g} µm before; what SENTIO has now could not "
        "be read",
    )
    return finish(
        ctx, {"message": "SetOvertravel command successfully executed", "overtravelActive": active, "overtravelGap": gap}
    )


@command(
    name="DisableOvertravel",
    summary=(
        "Set the overtravel gap to 0, as WPAgent does it: the overtravel stays switched ON (with a gap of 0), it is not "
        "switched off"
    ),
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,  # a guard, as SetChuckOvertravel: it does not move the chuck (the review of #423)
)
def disable_overtravel(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1458-1490 (a862772f): set_overtravel(0), enable_overtravel(True), the
    # facts. Not what its name says: the gap becomes 0 and the overtravel is switched ON (line 1474), not off. A contact
    # after it goes to the contact height itself. The tool does it as WPAgent does, on purpose (the ticket); no command
    # of the tool switches the overtravel off (that is done on SENTIO's own screen). WPAgent's optional overtravelGap
    # only fills its global (line 1476): the tool has no such parameter (400 Unknown parameter). The 0 is sent as WPAgent
    # sends it (`set_chuck_overtravel_gap 0`).
    machine = ctx.machine
    machine.set_overtravel(0)
    _then(
        lambda: machine.enable_overtravel(True),
        "DisableOvertravel",
        "The gap was set to 0 before, so it is 0 now; the overtravel is on or off as it was before",
    )
    # What SENTIO has now (the review of #423): the reply shows that the overtravel is on, with a gap of 0.
    active, gap = _then(
        machine.get_overtravel,
        "DisableOvertravel",
        "The gap was set to 0 and the overtravel switched on before; what SENTIO has now could not be read",
    )
    return finish(
        ctx, {"message": "DisableOvertravel command successfully executed", "overtravelActive": active, "overtravelGap": gap}
    )
