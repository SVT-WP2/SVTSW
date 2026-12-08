"""E2E-H: the settings and heights (#413), with no contact: the checklist "The settings and heights (#413)" of
progress.md, step by step.

- Every MoveChuckZ goes down (100 µm below a height that SENTIO reported), never up.
- MoveChuckSafePosition only with `safePosition: true` (not before the decision on the guard of the Z moves).
- SetContactHeight only with the contact height that OpenProject reported: nothing changes.
- DisableOvertravel and SetChuckOvertravel only with `overtravelGap` and a person at the machine (pytest -s).

The test cases: WPTool/docs/e2e-tests.md.
"""

from e2e_support import area, code, facts_of, hint, message, only_if

Z_STEP_UM = 100.0
# The z of MoveChuckSafePosition (WPAgent's handler), µm.
SAFE_Z_UM = 10377.7
# What the tests of this module pass to the next ones: Z1 (separation in the probing area), Z0 (the off-axis area).
HEIGHTS: dict = {}


def pair(facts) -> str:
    return f"Z hint {hint(facts)!r}, area {area(facts)!r}, z={(facts or {}).get('z')}"


def test_separation_height(tool):
    """E2E-H01 (step 1): Initialize, MoveChuckWide, MoveChuckSeparation: In Separation in the probing area; its z is Z1."""
    tool.step("Initialize")
    tool.move("MoveChuckWide")
    facts = facts_of(tool.step("MoveChuckSeparation"))
    assert hint(facts) == "In Separation" and area(facts) == "Probing", f"after MoveChuckSeparation in the probing area: {pair(facts)}. Write it down; the run stops."
    HEIGHTS["z1"] = facts["z"]
    tool.answer(f"Z1 (separation in the probing area): {pair(facts)}")


def test_off_axis_height(tool):
    """E2E-H02 (step 2): MoveChuckOffAxis: its z is Z0."""
    facts = facts_of(tool.move("MoveChuckOffAxis"))
    HEIGHTS["z0"] = facts["z"]
    tool.answer(f"Z0 (the off-axis area): {pair(facts)}")


def test_z_down_in_off_axis(tool):
    """E2E-H03 (step 3): MoveChuckZ z=Z0-100 (down)."""
    z = round(HEIGHTS["z0"] - Z_STEP_UM, 3)
    facts = facts_of(tool.step("MoveChuckZ", {"z": z}))
    tool.answer(f"After MoveChuckZ z={z} in the off-axis area: {pair(facts)}")
    tool.check(abs(facts["z"] - z) <= 1.0, f"MoveChuckZ z={z}: SENTIO reports z={facts['z']}")


def test_area_change_after_z_move(tool):
    """E2E-H04 (step 4): only if Z0 is not above Z1: MoveChuckWide. Does SENTIO keep the height when it changes the area
    (z = Z0-100), or go to separation (z = Z1)? The open question of the guard of the Z moves."""
    z0, z1 = HEIGHTS["z0"], HEIGHTS["z1"]
    only_if(z0 <= z1, f"Z0={z0} is above Z1={z1}: MoveChuckWide is not sent (step 4 of the checklist)", tool.record)
    reply = tool.step("MoveChuckWide", expect=None)
    if reply.get("status") != "Success":
        assert code(reply) == 409 and "not in separation" in message(reply), message(reply)
        tool.answer(f"MoveChuckWide after MoveChuckZ in the off-axis area was refused by the separation check: {message(reply)}")
        return
    facts = facts_of(reply)
    lowered = z0 - Z_STEP_UM
    if abs(facts["z"] - lowered) <= 1.0:
        kept = "SENTIO KEEPS the height across the change of the area (z = Z0-100)"
    elif abs(facts["z"] - z1) <= 1.0:
        kept = "SENTIO goes to SEPARATION when it changes the area (z = Z1)"
    else:
        kept = f"z is neither Z0-100={lowered} nor Z1={z1}"
    tool.answer(f"MoveChuckWide after MoveChuckZ in the off-axis area: {kept}. {pair(facts)}")


def test_z_down_in_probing_and_xy(tool):
    """E2E-H05 (step 5): MoveChuckSeparation, MoveChuckWide, MoveChuckSeparation; only if In Separation, Probing and z = Z1:
    MoveChuckZ z=Z1-100 (down), then MoveChuckXY x=15: refused or not, write it down (safe: 100 µm below separation).
    Then MoveChuckSeparation."""
    tool.step("MoveChuckSeparation")
    tool.move("MoveChuckWide")
    facts = facts_of(tool.step("MoveChuckSeparation"))
    z1 = HEIGHTS["z1"]
    only_if(hint(facts) == "In Separation" and area(facts) == "Probing" and abs(facts["z"] - z1) <= 1.0,
            f"not In Separation in Probing at Z1={z1}: {pair(facts)}", tool.record)
    z = round(z1 - Z_STEP_UM, 3)
    facts = facts_of(tool.step("MoveChuckZ", {"z": z}))
    tool.answer(f"After MoveChuckZ z={z} in the probing area: {pair(facts)}")
    reply = tool.step("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"}, expect=None)
    if reply.get("status") == "Success":
        tool.answer(f"MoveChuckXY after MoveChuckZ in the probing area was NOT refused: the separation check allows ({hint(facts)!r}, {area(facts)!r})")
    else:
        assert code(reply) == 409, message(reply)
        tool.answer(f"MoveChuckXY after MoveChuckZ in the probing area was refused: {message(reply)}")
    tool.step("MoveChuckSeparation")


def test_safe_position(tool, settings, operator):
    """E2E-H06 (step 6, opt-in: safePosition): MoveChuckOffAxis; only if 10377.7 is not above its z:
    MoveChuckSafePosition, a look at SENTIO's screen, then MoveChuckSeparation."""
    only_if(settings.safe_position, "safePosition: false in the settings (not before the decision on the guard of the Z moves)", tool.record)
    facts = facts_of(tool.move("MoveChuckOffAxis"))
    if settings.mock:
        tool.note("The simulator: the gate on the height is not applied")
    else:
        only_if(SAFE_Z_UM <= facts["z"], f"{SAFE_Z_UM} is above the z of the off-axis area ({facts['z']}): not sent (step 6 of the checklist)", tool.record)
    reply = tool.step("MoveChuckSafePosition")
    facts = facts_of(reply)
    tool.answer(f"MoveChuckSafePosition sent {reply['data']['position']}; SENTIO reports x={facts['x']}, y={facts['y']}, {pair(facts)}")
    if not operator.confirm("Is the chuck off the wafer on SENTIO's screen?"):
        tool.record.finding("After MoveChuckSafePosition the chuck is NOT off the wafer (the person at the machine)")
    facts = facts_of(tool.step("MoveChuckSeparation"))
    tool.answer(f"MoveChuckSeparation after MoveChuckSafePosition: {pair(facts)}")


def test_contact_height_same_value(tool, settings):
    """E2E-H07 (step 7): MoveChuckWide, MoveChuckSeparation, OpenProject: its contactHeight is H. SetContactHeight H (the
    same value: nothing changes). Then MoveChuckOffAxis and SetContactHeight H: refused (400, the off-axis area)."""
    tool.move("MoveChuckWide")
    tool.step("MoveChuckSeparation")
    reply = tool.move("OpenProject", {"projectName": settings.project, **settings.orientations()})
    h = reply["data"]["contactHeight"]
    before = facts_of(reply)
    only_if(isinstance(h, (int, float)) and h > 0, f"OpenProject reported the contact height {h!r}", tool.record)
    only_if("offaxis" not in (area(before) or "").lower(), f"after OpenProject the area is {area(before)!r}: SetContactHeight would be refused there", tool.record)
    reply = tool.step("SetContactHeight", {"contactHeight": h})
    after = facts_of(reply)
    tool.check(abs(reply["data"]["contactHeight"] - h) <= 0.01, f"SetContactHeight {h}: SENTIO reports {reply['data']['contactHeight']}")
    tool.check(hint(after) == hint(before) and abs(after["z"] - before["z"]) <= 1.0, f"SetContactHeight with the same value changed the chuck: {pair(before)} -> {pair(after)}")
    facts = facts_of(tool.move("MoveChuckOffAxis"))
    reply = tool.step("SetContactHeight", {"contactHeight": h}, expect=None)
    if reply.get("status") == "Success":
        tool.record.finding(f"SetContactHeight in the off-axis area was NOT refused: SENTIO reports the area {area(facts)!r} (the same value: nothing changed)")
    else:
        assert code(reply) == 400 and "off-axis" in message(reply), message(reply)


def test_overtravel(tool, settings, operator):
    """E2E-H08 (step 8, opt-in: overtravelGap; a person at the machine): in the probing area, DisableOvertravel (gap 0,
    overtravel on), then SetChuckOvertravel with the gap of the wafer site; the other sites are restored on SENTIO's
    screen."""
    gap = settings.overtravel_gap
    only_if(gap is not None, "overtravelGap: null in the settings", tool.record)
    tool.move("MoveChuckWide")
    tool.step("MoveChuckSeparation")
    only_if(operator.confirm("Have you written down, from SENTIO's screen, the overtravel gap and whether the overtravel is on, for EVERY chuck site?"),
            "the chuck sites are not written down: the overtravel commands are not sent", tool.record)
    data = tool.step("DisableOvertravel")["data"]
    tool.answer(f"DisableOvertravel: SENTIO reports overtravelActive {data['overtravelActive']}, overtravelGap {data['overtravelGap']}")
    tool.check(data["overtravelActive"] is True and data["overtravelGap"] == 0, f"DisableOvertravel: {data}")
    if not operator.confirm("Does SENTIO's screen show the gap 0 and the overtravel on for each site, and the hover as before?"):
        tool.record.finding("After DisableOvertravel SENTIO's screen does not show the gap 0 and the overtravel on for each site, or the hover changed")
    data = tool.step("SetChuckOvertravel", {"overtravelGap": gap})["data"]
    tool.answer(f"SetChuckOvertravel {gap}: SENTIO reports overtravelActive {data['overtravelActive']}, overtravelGap {data['overtravelGap']}")
    tool.check(abs(data["overtravelGap"] - gap) <= 0.01, f"SetChuckOvertravel {gap}: SENTIO reports the gap {data['overtravelGap']}")
    restored = operator.confirm("Restore NOW, on SENTIO's screen, every site that had another gap or had the overtravel off. Is every site as you wrote it down?")
    assert restored, "the chuck sites are not as they were: make no contact until every site is restored on SENTIO's screen"


def test_end(tool):
    """E2E-H09 (step 9): MoveChuckHome, Disconnect."""
    tool.move("MoveChuckHome")
    tool.step("Disconnect")
