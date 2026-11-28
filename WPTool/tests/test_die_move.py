"""MoveChuckRowColumn (#409): by col and row, or by a die label with its project. The die maps of the shared package;
the project check (409) against the project that SENTIO has open; no remembered project (D10)."""

import pytest

from machine_steps import BAM, ER2B_BAM, FACT_CALLS, SEG, SEPARATION_OFF_AXIS, connected, execute, expected_facts, moves, names
from wptool.checks.project import same_project
from wptool.diemaps import label_to_die
from wptool.driver import MachineTimeout, timeout_text
from wptool.replies import ToolError

ER2B_SEG = "ER2B_Pad_MOSAIX_Vertical_V0_NotchW_ArrowW"


@pytest.fixture
def engine(mock_engine):
    return mock_engine


def move(engine, **params):
    return execute(engine, "MoveChuckRowColumn", **params)


# The die maps of the shared package, through the tool's wrapper


@pytest.mark.parametrize(
    "label, project, die",
    [
        # ER2: a label, an alias, an SVT serial number; both ASICs.
        ("SEG3", SEG, (0, -1)),
        ("MOSAIX-4", SEG, (0, -1)),
        ("MOSAIX-4_ER2-W2", SEG, (0, -1)),
        ("BAM03", BAM, (0, 0)),
        ("babyMOSAIX-1_1", BAM, (0, 0)),
        ("babyMOSAIX-1_1_ER2-W1", BAM, (0, 0)),
        ("BAM15", BAM, (1, 9)),
        # ER2B: labels and serial numbers (its map has no aliases).
        ("BAMTest", ER2B_BAM, (-4, 1)),
        ("BAM13", ER2B_BAM, (0, 11)),
        ("BAM05_ER2B-W3", ER2B_BAM, (0, 1)),
        ("S6G4", ER2B_SEG, (-1, 4)),
        ("S3G8_ER2B-W1", ER2B_SEG, (0, 8)),
    ],
)
def test_a_label_an_alias_and_a_serial_number_of_both_map_files(label, project, die):
    assert label_to_die(label, project) == die


@pytest.mark.parametrize(
    "label, project, part",
    [
        # A label that is not in the map of the project's wafer type.
        ("SEG99", SEG, "Unknown ER2 die 'SEG99'"),
        # An ER2B label in an ER2 project.
        ("S3G0", SEG, "Unknown ER2 die 'S3G0'"),
        # A die of the other ASIC of the wafer.
        ("BAM03", SEG, "is a babyMOSAIX die, but the open project"),
        # A serial number of another wafer type.
        ("babyMOSAIX-1_1_ER2B-W1", BAM, "is a ER2B serial number"),
        # A wafer type without a map.
        ("BAM03", "ER9_babyMOSAIX_Vertical_V0_NotchW_ArrowW", "No die map for wafer type 'ER9'"),
        # A project that names no ASIC of the map.
        ("BAM03", "ER2_Other_V0", "Cannot tell from its name which dies"),
    ],
)
def test_what_the_maps_refuse_is_400(label, project, part):
    with pytest.raises(ToolError) as caught:
        label_to_die(label, project)
    assert caught.value.code == 400
    assert part in caught.value.message


@pytest.mark.parametrize("project", ["../ER2_babyMOSAIX", "ER2.x_babyMOSAIX", "_babyMOSAIX", "ER 2_babyMOSAIX", "C:\\ER2_babyMOSAIX"])
def test_a_wafer_type_that_is_not_a_name_is_400_before_the_maps_look_for_a_file(project):
    with pytest.raises(ToolError) as caught:
        label_to_die("BAM03", project)
    assert caught.value.code == 400
    assert caught.value.message.startswith(f"Cannot tell the wafer type of project '{project}'")


def test_without_the_shared_package_a_label_is_500_with_the_install_text(monkeypatch):
    import sys

    monkeypatch.setitem(sys.modules, "svt_wp_core.utilities.WPDieMaps", None)
    with pytest.raises(ToolError) as caught:
        label_to_die("BAM03", BAM)
    assert caught.value.code == 500 and "pip install -r requirements.txt" in caught.value.message


# The command


def test_col_and_row(engine):
    sim = connected(engine)
    reply = move(engine, col=-3, row=9, subsite=2)
    assert reply.ok, reply
    assert names(sim) == SEPARATION_OFF_AXIS + ["move_chuck_offaxis_area", "go_to_die"] + FACT_CALLS + ["local_mode"]
    assert ("go_to_die", (-3, 9)) in sim.calls
    assert reply.data == {
        "message": "Moved to die col=-3, row=9",
        # The subsite is not sent to the machine; the reply keeps it (as WPAgent).
        "die": {"col": -3, "row": 9, "subsite": 2},
        "facts": expected_facts(sim),
    }
    assert reply.data["facts"]["waferMapDiePosition"] == {"colIndex": -3, "rowIndex": 9}
    assert reply.data["facts"]["currentWorkingArea"] == "OffAxis"


def test_a_label_with_its_project(engine):
    sim = connected(engine)
    sim.project = SEG
    reply = move(engine, label="SEG3", projectName=SEG)
    assert reply.ok, reply
    # The project check first (SENTIO's open project), then the moves.
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_project", "move_chuck_offaxis_area", "go_to_die"] + FACT_CALLS + ["local_mode"]
    assert ("go_to_die", (0, -1)) in sim.calls
    assert reply.data["message"] == "Moved to die 'SEG3' (col=0, row=-1)"
    assert reply.data["die"] == {"col": 0, "row": -1, "subsite": 0}


def test_a_serial_number_label(engine):
    sim = connected(engine)
    sim.project = ER2B_BAM
    reply = move(engine, label="BAM05_ER2B-W3", projectName=ER2B_BAM)
    assert reply.ok, reply
    assert reply.data["message"] == "Moved to die 'BAM05_ER2B-W3' (col=0, row=1)"


@pytest.mark.parametrize("label", ["", "   "])
def test_an_empty_label_with_col_and_row_counts_as_not_given(engine, label):
    sim = connected(engine)
    reply = move(engine, col=1, row=1, label=label)
    assert reply.ok, reply
    assert reply.data["message"] == "Moved to die col=1, row=1"
    # No project query before the moves: no label, no projectName.
    assert names(sim)[: len(SEPARATION_OFF_AXIS) + 2] == SEPARATION_OFF_AXIS + ["move_chuck_offaxis_area", "go_to_die"]


@pytest.mark.parametrize(
    "params, text",
    [
        ({"col": 1, "row": 1, "label": "SEG3", "projectName": SEG}, "Cannot provide both coordinates (col, row) and label. Choose one."),
        ({}, "Must provide either (col, row) or label parameter"),
        ({"label": " "}, "Must provide either (col, row) or label parameter"),
        ({"projectName": SEG}, "Must provide either (col, row) or label parameter"),
        ({"col": 1}, "col and row come together: give both, or a label"),
        ({"row": 1}, "col and row come together: give both, or a label"),
        # Next to a label too: WPAgent ignores the lone col, the tool refuses it.
        ({"col": 1, "label": "SEG3", "projectName": SEG}, "col and row come together: give both, or a label"),
        ({"label": "SEG3"}, "A label needs projectName: the die map is the one of the project's wafer type, and the tool remembers no open project"),
        ({"label": "SEG3", "projectName": "  "}, "A label needs projectName: the die map is the one of the project's wafer type, and the tool remembers no open project"),
    ],
)
def test_each_refusal_is_400_and_only_the_position_was_queried(engine, params, text):
    sim = connected(engine)
    sim.project = SEG
    reply = move(engine, **params)
    assert reply.error == {"code": 400, "message": text}
    # The separation check of the engine asked the chuck position; nothing more, then the machine is given back.
    assert names(sim) == SEPARATION_OFF_AXIS + ["local_mode"]


def test_an_unknown_label_is_400_and_nothing_moves(engine):
    sim = connected(engine)
    sim.project = SEG
    reply = move(engine, label="SEG42", projectName=SEG)
    assert reply.error["code"] == 400
    assert reply.error["message"].startswith(f"Unknown ER2 die 'SEG42' (project '{SEG}'). Labels: SEG0, SEG1")
    assert names(sim) == SEPARATION_OFF_AXIS + ["local_mode"]


def test_an_unknown_wafer_type_is_400(engine):
    sim = connected(engine)
    reply = move(engine, label="BAM03", projectName="ER9_babyMOSAIX_Vertical_V0_NotchW_ArrowW")
    assert reply.error["code"] == 400 and "No die map for wafer type 'ER9'" in reply.error["message"]
    assert moves(sim) == []


@pytest.mark.parametrize("params", [{"precise": True}, {"precise": "false"}, {"reference": "BAMTest"}, {"precision_um": 0.5}])
def test_the_precise_mode_is_not_in_the_tool_yet(engine, params):
    sim = connected(engine)
    reply = move(engine, col=0, row=0, **params)
    assert reply.error == {"code": 400, "message": f"Unknown parameter '{next(iter(params))}' for MoveChuckRowColumn"}
    assert sim.calls == []


def test_a_die_off_the_map_is_500_from_the_machine(engine):
    sim = connected(engine)
    reply = move(engine, col=40, row=0)
    assert reply.error["code"] == 500
    assert sim.calls[-1] == ("local_mode", ())


# The project check (409): SENTIO steps on the map of its open project.


def test_a_project_that_sentio_does_not_have_open_is_409_and_nothing_moves(engine):
    sim = connected(engine)
    sim.project = BAM
    reply = move(engine, label="SEG3", projectName=SEG)
    assert reply.error == {
        "code": 409,
        "message": f"projectName '{SEG}' is not the open project '{BAM}': open it first (OpenProject)",
    }
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_project", "local_mode"]


def test_no_open_project_is_409(engine):
    sim = connected(engine)
    assert sim.project is None
    reply = move(engine, label="SEG3", projectName=SEG)
    assert reply.error == {"code": 409, "message": f"projectName '{SEG}' is not the open project '': open it first (OpenProject)"}
    assert moves(sim) == []


def test_col_and_row_with_a_project_are_checked_too(engine):
    sim = connected(engine)
    sim.project = BAM
    assert move(engine, col=0, row=-1, projectName=SEG).error["code"] == 409
    assert moves(sim) == []
    sim.project = SEG
    sim.calls.clear()
    reply = move(engine, col=0, row=-1, projectName=SEG)
    assert reply.ok, reply
    assert names(sim)[: len(SEPARATION_OFF_AXIS) + 1] == SEPARATION_OFF_AXIS + ["get_project"]


def test_a_failed_project_query_is_500_and_nothing_moves(engine):
    sim = connected(engine)
    sim.fail_next("get_project", RuntimeError("unknown command"))
    reply = move(engine, label="SEG3", projectName=SEG)
    assert reply.error == {"code": 500, "message": "Cannot read the open project from SENTIO: unknown command"}
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_project", "local_mode"]


@pytest.mark.parametrize(
    "reported, given, same",
    [
        (SEG, SEG, True),
        (SEG.lower(), SEG, True),
        (f" {SEG} ", SEG, True),
        (f"{SEG}.trex", SEG, True),
        (f"{SEG}.TREX", SEG, True),
        (BAM, SEG, False),
        ("", SEG, False),
        (f"{SEG}_copy", SEG, False),
        (f"C:\\ProgramData\\MPI Corporation\\SENTIO\\projects\\{SEG}.trex", SEG, False),
        (f"{SEG}.trex.bak", SEG, False),
    ],
)
def test_how_the_names_are_compared(reported, given, same):
    # Without case and spaces around, and SENTIO's .trex dropped; any other form is refused (409), never matched.
    assert same_project(reported, given) is same


def test_the_label_uses_the_project_of_the_request_not_an_earlier_open_project(engine):
    # D10: the tool remembers no OpenProject. SENTIO's open project decides, as it is now.
    sim = connected(engine)
    assert execute(engine, "OpenProject", projectName=SEG).ok
    # Somebody opens the ER2B project on SENTIO's own screen.
    sim.project = ER2B_BAM
    reply = move(engine, label="BAMTest", projectName=ER2B_BAM)
    assert reply.ok, reply
    assert reply.data["die"] == {"col": -4, "row": 1, "subsite": 0}
    assert reply.data["facts"]["projectName"] == ER2B_BAM
    # The project of the earlier OpenProject is refused now: SENTIO has another one open.
    assert move(engine, label="SEG3", projectName=SEG).error["code"] == 409


def test_the_same_label_on_two_wafer_types_gives_the_die_of_each_map(engine):
    sim = connected(engine)
    sim.project = BAM
    assert move(engine, label="BAM05", projectName=BAM).data["die"] == {"col": -3, "row": 1, "subsite": 0}
    sim.project = ER2B_BAM
    assert move(engine, label="BAM05", projectName=ER2B_BAM).data["die"] == {"col": 0, "row": 1, "subsite": 0}


def test_a_timeout_of_the_project_query_keeps_its_503_and_nothing_moves(engine):
    # The review of #419: the 503 of a SENTIO that did not answer in time is not turned into the 500 of a failed query.
    sim = connected(engine)
    sim.project = SEG
    sim.fail_next("get_project", MachineTimeout(900))
    reply = move(engine, label="SEG3", projectName=SEG)
    assert reply.error == {"code": 503, "message": timeout_text(900)}
    assert moves(sim) == []
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_project", "local_mode"]
