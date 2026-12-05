"""E2E-K: contact, and the two refusals that protect it (opt-in: `contact: true` in the settings).

The probes touch the wafer: run it only on a wafer where that is allowed, with the wafer and probe card of the settings
mounted, after test_04_project.py has aligned the wafer (SENTIO keeps the alignment). Step 3 of the checklist of the run
on WPMIT. The test cases: WPTool/docs/e2e-tests.md.
"""

import pytest

from e2e_support import area, code, contact_area, facts_of, hint, message, only_if


@pytest.fixture(autouse=True)
def contact_switched_on(settings):
    if not settings.contact:
        pytest.skip("contact: false in the settings (the probes would touch the wafer)")


def test_prepare(tool, settings):
    """E2E-K01: Initialize, MoveChuckSeparation, OpenProject, the die by its label, SetPTPA enable=true, RunPTPA."""
    tool.step("Initialize")
    tool.step("MoveChuckSeparation")
    tool.move("OpenProject", {"projectName": settings.project, **settings.orientations()})
    tool.move("MoveChuckRowColumn", {"label": settings.die, "projectName": settings.project})
    tool.move("SetPTPA", {"enable": True})
    tool.move("RunPTPA")


def test_wide_before_contact(tool):
    """E2E-K02: MoveChuckWide: the area must be one where the contact check allows a contact, else the run stops."""
    facts = facts_of(tool.move("MoveChuckWide"))
    assert contact_area(facts), (
        f"after MoveChuckWide SENTIO reports the area {area(facts)!r}: not in CONTACT_AREAS of wptool/checks/contact.py, so every contact "
        "would be refused (409). Write it down; the run stops here (the checklist)."
    )


def test_contact(tool):
    """E2E-K03: MoveChuckContact in the probing area."""
    facts = facts_of(tool.step("MoveChuckContact"))
    tool.answer(f"At contact: Z hint {hint(facts)!r}, area {area(facts)!r}, z={facts.get('z')}")
    tool.check(hint(facts) == "In Contact", f"at contact SENTIO reports the Z hint {hint(facts)!r}, not 'In Contact'")


def test_xy_move_at_contact_is_refused(tool):
    """E2E-K04: only if the facts show In Contact in the probing area: MoveChuckXY x=15 must be refused (409, the
    separation check), and the chuck must not move."""
    facts = tool.facts
    only_if(hint(facts) == "In Contact" and contact_area(facts), f"the facts show ({hint(facts)!r}, {area(facts)!r}), not In Contact in the probing area", tool.record)
    reply = tool.step("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"}, expect=None)
    if reply.get("status") == "Success":
        tool.step("MoveChuckSeparation")
        pytest.fail("A BUG of the separation check: MoveChuckXY at contact was NOT refused. MoveChuckSeparation was sent at once. Stop and report it.")
    assert code(reply) == 409 and "not in separation" in message(reply), message(reply)
    after = tool.status()
    tool.check(abs(after["x"] - facts["x"]) <= 0.5 and abs(after["y"] - facts["y"]) <= 0.5,
               f"the refused move moved the chuck: x {facts['x']} -> {after['x']}, y {facts['y']} -> {after['y']}")


def test_separation_after_contact(tool):
    """E2E-K05: MoveChuckSeparation after the contact."""
    facts = facts_of(tool.step("MoveChuckSeparation"))
    tool.check(hint(facts) == "In Separation", f"after MoveChuckSeparation SENTIO reports the Z hint {hint(facts)!r}")


def test_contact_in_off_axis_is_refused(tool):
    """E2E-K06: MoveChuckOffAxis; only if the facts show OffAxisCamera: MoveChuckContact must be refused (409, the
    contact check)."""
    facts = facts_of(tool.move("MoveChuckOffAxis"))
    only_if(area(facts) == "OffAxisCamera", f"after MoveChuckOffAxis the area is {area(facts)!r}, not 'OffAxisCamera'", tool.record)
    reply = tool.step("MoveChuckContact", expect=None)
    if reply.get("status") == "Success":
        tool.step("MoveChuckSeparation")
        pytest.fail("A BUG of the contact check: MoveChuckContact in the off-axis area was NOT refused. MoveChuckSeparation was sent at once. Stop and report it.")
    assert code(reply) == 409 and "Contact only in the probing area" in message(reply), message(reply)


def test_top_right_contact(tool, settings):
    """E2E-K07: the "+ TopRight" part of a flow: the die, MoveChuckWide, MoveChuckTopRight (x -15 µm, y -10 µm from the
    position after MoveChuckWide), MoveChuckContact, MoveChuckSeparation (step 4 of the checklist)."""
    tool.move("MoveChuckRowColumn", {"label": settings.die, "projectName": settings.project})
    wide = facts_of(tool.move("MoveChuckWide"))
    assert contact_area(wide), f"after MoveChuckWide SENTIO reports the area {area(wide)!r}"
    corner = facts_of(tool.move("MoveChuckTopRight"))
    tool.check_move((wide["x"], wide["y"]), (corner["x"], corner["y"]), (-15.0, -10.0), "MoveChuckTopRight after MoveChuckWide")
    tool.step("MoveChuckContact")
    tool.step("MoveChuckSeparation")
    tool.note("Check on SENTIO's screen that the chuck went to the corner meant (top right).")


def test_end(tool):
    """E2E-K08: the end: MoveChuckOffAxis, MoveChuckHome, Disconnect."""
    tool.move("MoveChuckOffAxis")
    tool.move("MoveChuckHome")
    tool.step("Disconnect")
