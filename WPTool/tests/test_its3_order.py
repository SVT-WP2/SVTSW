"""The command order of the ITS3 script (`ITS3TestAgent/its3_test_agent.py`, inventory B3, C.3) through the engine on
the simulator, without the users (`UserLogIn`, `UserLogOut`, `ResetAgent`: the client of #411 answers them itself).

Init, a BAM chip with a precise offset, the switch to the SEG project (which first undoes the pending offset), a SEG
chip, the cleanup. Every reply is Success; at the end `local_mode()` is the last call before `disconnect()`. #411 runs
the same order through `wptool.compat`.
"""

import csv
import io
import json
from pathlib import Path

import pytest

from its3_steps import BAM, BAM_DIE, INIT, MOVE_ERROR_UM, OFFSET_Y, ORDER, SEG, SEG_DIE, USER, chip, run_order
from machine_steps import execute, names, only_the_connection
from wptool.simulator import HOME_XY


def test_the_order_is_that_of_the_script():
    """The order of inventory B3, C.3, as the ticket lists it."""
    commands = [command for command, _ in ORDER]
    die = ["MoveChuckSeparation", "MoveChuckOffAxis", "OpenProject", "FindHome", "MoveChuckRowColumn", "SetPTPA", "SetPTPA",
           "RunPTPA", "MoveChuckWide", "MoveChuckXY"]
    assert commands == (
        ["Initialize", "OpenProject", "MoveChuckOffAxis", "MoveChuckCenter", "AutoFocus", "AlignWafer", "FindHome"]
        + die + ["MoveChuckXYPrecise", "MoveChuckContact"]
        + ["MoveChuckSeparation", "MoveChuckSeparation", "MoveChuckXYPrecise", "MoveChuckOffAxis", "OpenProject",
           "MoveChuckCenter", "AutoFocus", "FindHome"]
        + die + ["MoveChuckContact"]
        + ["MoveChuckSeparation", "MoveChuckOffAxis", "MoveChuckHome", "Shutdown"]
    )
    # No user commands: the tool has none (#411 answers them in the client).
    assert not {"UserLogIn", "UserLogOut", "ResetAgent"} & set(commands)


def test_the_its3_order_runs_on_the_simulator(mock_engine):
    sim = mock_engine.connection.simulator
    precise = [index for index, (command, _) in enumerate(ORDER) if command == "MoveChuckXYPrecise"]
    assert len(precise) == 2

    def before(index, command):
        # The simulator's XY moves miss by MOVE_ERROR_UM while the precise moves run, so that the loop corrects.
        sim.move_error_um = MOVE_ERROR_UM if index in precise else (0.0, 0.0)

    positions = {}

    def remember(index, command):
        before(index, command)
        positions[index] = (sim.x, sim.y)

    replies = run_order(mock_engine, ORDER, before=remember)
    assert len(replies) == len(ORDER)

    # The precise offset: the loop corrected once and reached its precision; the chuck is at the start plus the offset.
    for index in precise:
        command, params, reply = replies[index]
        assert reply.data["reached"] is True and reply.data["iterations"] == 1, reply.data
        start = positions[index]
        target = (start[0] + params["x"], start[1] + params["y"])
        assert (reply.data["x"], reply.data["y"]) == pytest.approx(target)
        assert reply.data["target"] == pytest.approx({"x": target[0], "y": target[1]})
    # The undo brought the chuck back to where the offset started (after MoveChuckXY of the BAM chip).
    apply_index, undo_index = precise
    assert positions[undo_index] == pytest.approx((positions[apply_index][0], positions[apply_index][1] + OFFSET_Y))
    assert (replies[undo_index][2].data["x"], replies[undo_index][2].data["y"]) == pytest.approx(positions[apply_index])

    # The two contacts, in the probing area, after the manual offset of MoveChuckXY.
    contacts = [reply for command, _, reply in replies if command == "MoveChuckContact"]
    assert len(contacts) == 2
    for reply in contacts:
        assert reply.data["facts"]["chuckZPositionState"] == "In Contact"
        assert reply.data["facts"]["cameraMountPoint"] == "Probing"
    # Each OpenProject: the project SENTIO reports; unchecked (the script sends no orientations, #412 adds them).
    opened = [(params["projectName"], reply) for command, params, reply in replies if command == "OpenProject"]
    assert [name for name, _ in opened] == [BAM, BAM, SEG, SEG]
    for name, reply in opened:
        assert reply.data["facts"]["projectName"] == name and reply.data["orientationChecked"] is False
    # The dies of the run list.
    dies = [reply.data["die"] for command, _, reply in replies if command == "MoveChuckRowColumn"]
    assert dies == [{**BAM_DIE, "subsite": 0}, {**SEG_DIE, "subsite": 0}]
    # The cleanup: home, then Shutdown gives the machine back and closes: local_mode() last before disconnect().
    assert (replies[-2][2].data["facts"]["x"], replies[-2][2].data["facts"]["y"]) == HOME_XY
    assert sim.calls[-2:] == [("local_mode", ()), ("disconnect", ())]
    assert mock_engine.stopped
    only_the_connection(mock_engine)


def test_every_request_of_the_order_gives_the_machine_back(mock_engine):
    sim = mock_engine.connection.simulator
    seen = []

    def before(index, command):
        sim.move_error_um = MOVE_ERROR_UM if command == "MoveChuckXYPrecise" else (0.0, 0.0)
        if index:
            # The request before this one ended with local_mode() (D16), and nothing came after it.
            seen.append(sim.calls[-1])

    run_order(mock_engine, ORDER, before=before)
    assert seen == [("local_mode", ())] * (len(ORDER) - 1)


def test_no_xy_move_of_the_order_runs_at_contact(mock_engine):
    """The separation check ran before every move of the order: each XY move was sent at separation."""
    sim = mock_engine.connection.simulator
    sent_at = []
    original = sim.move_chuck_xy

    def move(x, y, position):
        sent_at.append(sim._hint())
        return original(x, y, position)

    sim.move_chuck_xy = move
    run_order(mock_engine, ORDER)
    # MoveChuckXY twice, two precise moves of a start, a move and a read each (no error: no correction).
    assert len(sent_at) == 4
    assert set(sent_at) == {"In Separation"}


def test_the_order_without_the_separation_before_the_undo_is_refused(mock_engine):
    """Behaviour change 9: the order of the script is not checked, but a move at contact is: without the
    MoveChuckSeparation of the undo (after the contact of the BAM chip), the precise move back is refused."""
    sim = mock_engine.connection.simulator
    order = [("Initialize", {})] + INIT + chip(BAM, BAM_DIE, precise_offset=(0.0, OFFSET_Y))
    run_order(mock_engine, order)
    assert sim.at_contact
    sim.calls.clear()
    reply = execute(mock_engine, "MoveChuckXYPrecise", x=-0.0, y=-OFFSET_Y, position="Relative")
    assert reply.error == {
        "code": 409,
        "message": "The chuck is not in separation (SENTIO reports 'In Contact'): run MoveChuckSeparation first",
    }
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]


def test_the_start_of_the_script_with_the_chuck_at_contact_is_refused(mock_engine):
    """Behaviour change 9: an ITS3 run that starts with the chuck at contact stops at its first move, OpenProject."""
    sim = mock_engine.connection.simulator
    assert execute(mock_engine, "Initialize").ok
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(mock_engine, "OpenProject", projectName=BAM, **USER)
    assert reply.error == {
        "code": 409,
        "message": "The chuck is not in separation (SENTIO reports 'In Contact'): run MoveChuckSeparation first",
    }
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]
    assert sim.project is None


# tests/its3_steps.py is the reference order of the ITS3 script for #411 (the review of #420): its parameters are
# written out here, and checked against the script, its configs and its run lists.

DIE_STEPS = [
    ("MoveChuckSeparation", {}),
    ("MoveChuckOffAxis", {}),
]
EXPECTED_ORDER = (
    [
        ("Initialize", {}),
        ("OpenProject", {"projectName": "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"}),
        ("MoveChuckOffAxis", {}),
        ("MoveChuckCenter", {}),
        ("AutoFocus", {}),
        ("AlignWafer", {"align_die_col": -1, "align_die_row": 1}),
        ("FindHome", {}),
    ]
    + DIE_STEPS
    + [
        ("OpenProject", {"projectName": "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"}),
        ("FindHome", {}),
        ("MoveChuckRowColumn", {"col": -3, "row": 0}),
        ("SetPTPA", {"enable": False}),
        ("SetPTPA", {"enable": True}),
        ("RunPTPA", {}),
        ("MoveChuckWide", {}),
        ("MoveChuckXY", {"x": 15.0, "y": 0.0, "position": "Relative"}),
        ("MoveChuckXYPrecise", {"x": 0.0, "y": 23474.965, "position": "Relative"}),
        ("MoveChuckContact", {}),
        ("MoveChuckSeparation", {}),
        ("MoveChuckSeparation", {}),
        ("MoveChuckXYPrecise", {"x": -0.0, "y": -23474.965, "position": "Relative"}),
        ("MoveChuckOffAxis", {}),
        ("OpenProject", {"projectName": "ER2_MOSAIX_Vertical_V0_NotchW_ArrowW"}),
        ("MoveChuckCenter", {}),
        ("AutoFocus", {}),
        ("FindHome", {}),
    ]
    + DIE_STEPS
    + [
        ("OpenProject", {"projectName": "ER2_MOSAIX_Vertical_V0_NotchW_ArrowW"}),
        ("FindHome", {}),
        ("MoveChuckRowColumn", {"col": 0, "row": 1}),
        ("SetPTPA", {"enable": False}),
        ("SetPTPA", {"enable": True}),
        ("RunPTPA", {}),
        ("MoveChuckWide", {}),
        ("MoveChuckXY", {"x": 15.0, "y": 0.0, "position": "Relative"}),
        ("MoveChuckContact", {}),
        ("MoveChuckSeparation", {}),
        ("MoveChuckOffAxis", {}),
        ("MoveChuckHome", {}),
        ("Shutdown", {}),
    ]
)


def test_the_order_with_its_parameters():
    assert ORDER == EXPECTED_ORDER


ITS3 = Path(__file__).resolve().parents[2] / "ITS3TestAgent"


def _its3_text(name):
    path = ITS3 / name
    if not path.is_file():
        pytest.skip(f"{path} is not in this copy of the repository")
    return path.read_text(encoding="utf-8")


def _run_list(name):
    rows = csv.DictReader(io.StringIO(_its3_text(name)))
    return {row["DIE"]: json.loads(row["WP[col,row]"]) for row in rows}


def test_the_values_are_those_of_the_script_and_its_configs():
    from its3_steps import THINNED

    script = _its3_text("its3_test_agent.py")
    # The lines that the values of the order come from (its3_test_agent.py; a change there must change its3_steps.py).
    for line in (
        'def align_wafer(self, align_die_col: int = -1, align_die_row: int = 1) -> dict:',
        'return self.send("SetPTPA", {"enable": False})',
        'return self.send("SetPTPA", {"enable": True})',
        'manual_offsets = {"SEG": (15.0, 0.0), "BAM": (15.0, 0.0)}',
        'def move_chuck_xy_precise(self, x: float, y: float, position: str = "Relative") -> dict:',
        'resp = self.move_chuck_xy_precise(-dx, -dy)',
        'return self.send("MoveChuckRowColumn", {"col": col, "row": row})',
    ):
        assert line in script, line
    base = json.loads(_its3_text("its3_test_agent_config.json"))
    assert (base["wp_project_bam"], base["wp_project_seg"]) == (BAM, SEG)
    assert json.loads(_its3_text("its3_test_agent_config_thinned.json"))["wp_project_seg"] == THINNED
    pad = json.loads(_its3_text("its3_test_agent_config_ER2B_Pad.json"))
    assert pad["die_overrides"]["BAM12"]["precise_offset_um"] == [0, OFFSET_Y]
    dies = _run_list("run_list.csv")
    assert dies["BAM00"] == [BAM_DIE["col"], BAM_DIE["row"]] and dies["SEG1"] == [SEG_DIE["col"], SEG_DIE["row"]]
    assert _run_list("run_list_L2_thinned.csv")["SEG0"] == [0, 2]
