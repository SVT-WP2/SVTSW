"""E2E-P: the project, the alignment, the die and PTPA. No contact.

The project, the die and the orientations come from the settings (what is mounted). The test cases:
WPTool/docs/e2e-tests.md.
"""

from e2e_support import area, facts_of, hint, message
from wptool.checks.orientation import expected_orientations
from wptool.checks.project import same_project

OPPOSITE = {"North": "South", "South": "North", "East": "West", "West": "East"}
# What the tests of this module pass to the next ones: the die of the label.
DIE: dict = {}


def test_initialize_and_separation(tool):
    """E2E-P01: Initialize, MoveChuckSeparation."""
    tool.step("Initialize")
    tool.step("MoveChuckSeparation")


def test_orientation_mismatch_is_refused(tool, settings):
    """E2E-P02: OpenProject with a wafer orientation that does not fit the project name: 400 before anything is sent."""
    wafer, _ = expected_orientations(settings.project)
    if wafer is None:
        tool.note(f"The project name {settings.project} names no orientations: nothing to refuse")
        return
    params = {"projectName": settings.project, "waferOrientation": OPPOSITE[wafer], "probeCardOrientation": settings.probe_card_orientation}
    reply = tool.step("OpenProject", params, expect=400)
    assert "orientation mismatch" in message(reply)


def test_open_project(tool, settings):
    """E2E-P03: OpenProject with the mounted orientations: the orientation check passes, SENTIO reports the project and
    the contact height."""
    reply = tool.move("OpenProject", {"projectName": settings.project, **settings.orientations()})
    data = reply["data"]
    facts = facts_of(reply)
    if expected_orientations(settings.project)[0] is not None:
        assert data["orientationChecked"] is True
    tool.answer(f"OpenProject: contactHeight {data['contactHeight']}; SENTIO's open project (get_project Name) {facts.get('projectName')!r}; "
                f"Z hint {hint(facts)!r}, area {area(facts)!r}")
    tool.check(same_project(facts.get("projectName") or "", settings.project),
               f"after OpenProject SENTIO reports the open project {facts.get('projectName')!r}, which the project check does not take for {settings.project}")


def test_init_probing(tool, settings):
    """E2E-P04: InitProbing (minutes): the record has the time of each of its steps."""
    col, row = settings.align_die
    params = {"projectName": settings.project, "alignmentProject": settings.alignment_project, "align_die_col": col, "align_die_row": row, **settings.orientations()}
    facts = facts_of(tool.step("InitProbing", params))
    tool.answer(f"After InitProbing: Z hint {hint(facts)!r}, area {area(facts)!r} (its time, step by step: the line Progress below)")


def test_die_by_label(tool, settings):
    """E2E-P05: MoveChuckRowColumn label=<die> projectName=<project>: the project check passes, the facts show the die."""
    reply = tool.move("MoveChuckRowColumn", {"label": settings.die, "projectName": settings.project})
    die = reply["data"]["die"]
    DIE.update(col=die["col"], row=die["row"])
    position = facts_of(reply)["waferMapDiePosition"]
    tool.check(position == {"colIndex": die["col"], "rowIndex": die["row"]},
               f"die {settings.die} is col={die['col']} row={die['row']}, but SENTIO reports the die {position}")


def test_project_check_refuses_another_project(tool, settings):
    """E2E-P06: a die move that names a project that is not the open one: 409, and the chuck does not move."""
    assert DIE, "E2E-P05 did not run"
    start = tool.xy()
    reply = tool.step("MoveChuckRowColumn", {"col": DIE["col"], "row": DIE["row"], "projectName": settings.other_project}, expect=409)
    assert "is not the open project" in message(reply)
    end = tool.xy()
    tool.check(abs(end[0] - start[0]) <= 1.0 and abs(end[1] - start[1]) <= 1.0, f"the refused die move moved the chuck: {start} -> {end}")


def test_die_by_col_row(tool):
    """E2E-P07: MoveChuckRowColumn col row without a project (as the ITS3 script sends it): no project check."""
    assert DIE, "E2E-P05 did not run"
    reply = tool.move("MoveChuckRowColumn", {"col": DIE["col"], "row": DIE["row"]})
    assert reply["data"]["die"]["col"] == DIE["col"] and reply["data"]["die"]["row"] == DIE["row"]


def test_ptpa(tool):
    """E2E-P08: SetPTPA enable=false, SetPTPA enable=true, RunPTPA (its correction in the record)."""
    tool.move("SetPTPA", {"enable": False})
    tool.move("SetPTPA", {"enable": True})
    data = tool.move("RunPTPA")["data"]
    tool.answer(f"RunPTPA: correction {data['correction']}")


def test_auto_focus(tool):
    """E2E-P09: MoveChuckOffAxis, MoveChuckCenter, AutoFocus (the order of the ITS3 init)."""
    tool.move("MoveChuckOffAxis")
    tool.move("MoveChuckCenter")
    data = tool.move("AutoFocus")["data"]
    tool.answer(f"AutoFocus: focus {data.get('focus')}")


def test_align_wafer(tool, settings):
    """E2E-P10: AlignWafer on the align die."""
    col, row = settings.align_die
    tool.move("AlignWafer", {"align_die_col": col, "align_die_row": row})


def test_find_home(tool):
    """E2E-P11: FindHome: its correction in the record."""
    data = tool.move("FindHome")["data"]
    tool.answer(f"FindHome: correction {data['correction']}")


def test_end(tool):
    """E2E-P12: the end: MoveChuckOffAxis, MoveChuckHome, Disconnect."""
    tool.move("MoveChuckOffAxis")
    tool.move("MoveChuckHome")
    tool.step("Disconnect")
