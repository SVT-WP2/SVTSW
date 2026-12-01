"""E2E-X: the moves of the chuck without contact: the work areas, the XY moves, the corners, the precise move.

Every move goes through `tool.move`: when the separation check refuses it, the record gets the state that SENTIO
reported (a finding), MoveChuckSeparation is sent, and the move again (step 2 of the checklist). The test cases:
WPTool/docs/e2e-tests.md.
"""

import pytest

from e2e_support import allowed_to_move, area, code, contact_area, facts_of, hint, message

# The corner moves and their offsets (constants of WPAgent's handlers), each followed by the opposite one.
CORNERS = (
    ("MoveChuckTopLeft", (15.0, -10.0), "MoveChuckBottomRight", (-15.0, 10.0)),
    ("MoveChuckTopRight", (-15.0, -10.0), "MoveChuckBottomLeft", (15.0, 10.0)),
)


def test_initialize(tool):
    """E2E-X01: Initialize."""
    tool.step("Initialize")


def test_separation_first(tool):
    """E2E-X02: MoveChuckSeparation first (the chuck may be anywhere after the last run)."""
    facts = facts_of(tool.step("MoveChuckSeparation"))
    tool.answer(f"After MoveChuckSeparation at the start: Z hint {hint(facts)!r}, area {area(facts)!r}")
    tool.check(allowed_to_move(facts), f"after MoveChuckSeparation SENTIO reports ({hint(facts)!r}, {area(facts)!r}): the separation check refuses the next move")


def test_home(tool):
    """E2E-X03: MoveChuckHome."""
    facts = facts_of(tool.move("MoveChuckHome"))
    tool.answer(f"After MoveChuckHome: Z hint {hint(facts)!r}, area {area(facts)!r}")


def test_off_axis(tool):
    """E2E-X04: MoveChuckOffAxis: the off-axis area."""
    facts = facts_of(tool.move("MoveChuckOffAxis"))
    tool.answer(f"After MoveChuckOffAxis: Z hint {hint(facts)!r}, area {area(facts)!r}")
    tool.check(area(facts) == "OffAxisCamera", f"after MoveChuckOffAxis SENTIO reports the area {area(facts)!r}, not 'OffAxisCamera'")


def test_center(tool):
    """E2E-X05: MoveChuckCenter."""
    facts = facts_of(tool.move("MoveChuckCenter"))
    tool.answer(f"After MoveChuckCenter: Z hint {hint(facts)!r}, area {area(facts)!r}")


def test_wide(tool):
    """E2E-X06: MoveChuckWide: the probing area, where a contact is allowed (CONTACT_AREAS of the contact check)."""
    facts = facts_of(tool.move("MoveChuckWide"))
    tool.answer(f"After MoveChuckWide: Z hint {hint(facts)!r}, area {area(facts)!r}")
    tool.check(contact_area(facts), f"after MoveChuckWide SENTIO reports the area {area(facts)!r}: not in CONTACT_AREAS, so every contact would be refused")


def test_separation_in_probing_area(tool):
    """E2E-X07: MoveChuckSeparation in the probing area."""
    facts = facts_of(tool.step("MoveChuckSeparation"))
    tool.answer(f"After MoveChuckSeparation in the probing area: Z hint {hint(facts)!r}, area {area(facts)!r}, z={facts.get('z')}")
    tool.check(hint(facts) == "In Separation", f"after MoveChuckSeparation SENTIO reports the Z hint {hint(facts)!r}")


def test_xy_relative_and_back(tool):
    """E2E-X08: MoveChuckXY x=15 y=0 Relative (the ITS3 script's move), then back."""
    start = tool.xy()
    tool.move("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"})
    moved = tool.xy()
    tool.check_move(start, moved, (15.0, 0.0), "MoveChuckXY x=15 y=0 Relative")
    tool.move("MoveChuckXY", {"x": -15, "y": 0, "position": "Relative"})
    tool.check_move(moved, tool.xy(), (-15.0, 0.0), "MoveChuckXY x=-15 y=0 Relative")


def test_xy_zero_reference(tool):
    """E2E-X09: MoveChuckXY with the Zero reference to the position where the chuck is: it stays."""
    x, y = tool.xy()
    tool.move("MoveChuckXY", {"x": round(x, 3), "y": round(y, 3), "position": "Zero"})
    tool.check_move((x, y), tool.xy(), (0.0, 0.0), f"MoveChuckXY x={x:.3f} y={y:.3f} Zero (where it was)")


def test_corners(tool):
    """E2E-X10: the four corner moves, each with the opposite one after it."""
    for there, offset, back, back_offset in CORNERS:
        start = tool.xy()
        tool.move(there)
        moved = tool.xy()
        tool.check_move(start, moved, offset, there)
        tool.move(back)
        tool.check_move(moved, tool.xy(), back_offset, back)


def precise(tool, x: float, y: float) -> dict:
    """MoveChuckXYPrecise x y Relative, read as the checklist reads it (step 5): `Precision not reached` is a result (the
    chuck has moved), `Precise move stopped before correction` stops the run (the stage did not follow)."""
    params = {"x": x, "y": y, "position": "Relative"}
    reply = tool.step("MoveChuckXYPrecise", params, expect=None)
    if code(reply) == 409 and "not in separation" in message(reply):
        tool.record.finding(f"MoveChuckXYPrecise was refused by the separation check ({message(reply)}); sent MoveChuckSeparation and it again")
        tool.step("MoveChuckSeparation")
        reply = tool.step("MoveChuckXYPrecise", params, expect=None)
    if reply.get("status") == "Success":
        data = reply["data"]
        tool.answer(f"MoveChuckXYPrecise x={x} y={y}: {data['iterations']} corrections, error x={data['error']['x']:+.3f} y={data['error']['y']:+.3f} µm, "
                    f"reached {data['reached']} (the corrections are in the lines `Precise move` of wptool.log, in the summary)")
        tool.check(data["reached"] is True, f"MoveChuckXYPrecise x={x} y={y}: not reached: {data['message']}")
        return reply
    if code(reply) == 500 and "Precision not reached" in message(reply):
        tool.record.finding(f"MoveChuckXYPrecise x={x} y={y}: {message(reply)} (a result, not a refusal: the chuck has moved)")
        return reply
    pytest.fail(f"MoveChuckXYPrecise x={x} y={y}: {message(reply)}. If the stage did not follow: write down the text and ShowStatus.")


def test_precise_move_and_undo(tool):
    """E2E-X11: MoveChuckXYPrecise x=0 y=10 (the ITS3 script's offset on WPMIT), then its undo x=0 y=-10: back where it
    started, within the precision."""
    start = tool.xy()
    precise(tool, 0, 10)
    moved = tool.xy()
    tool.note(f"MoveChuckXYPrecise x=0 y=10: moved by dx={moved[0] - start[0]:+.3f} dy={moved[1] - start[1]:+.3f} µm")
    precise(tool, 0, -10)
    end = tool.xy()
    dx, dy = end[0] - start[0], end[1] - start[1]
    tool.note(f"After the undo: dx={dx:+.3f} dy={dy:+.3f} µm from the start")
    tool.check(abs(dx) <= 2.0 and abs(dy) <= 2.0, f"after the precise move and its undo the chuck is dx={dx:+.3f} dy={dy:+.3f} µm from where it started (allowed: 2 µm)")


def test_off_axis_and_home(tool):
    """E2E-X12: the end: MoveChuckOffAxis, MoveChuckHome, Disconnect."""
    tool.move("MoveChuckOffAxis")
    facts = facts_of(tool.move("MoveChuckHome"))
    tool.answer(f"After MoveChuckHome at the end: Z hint {hint(facts)!r}, area {area(facts)!r}")
    tool.step("Disconnect")
