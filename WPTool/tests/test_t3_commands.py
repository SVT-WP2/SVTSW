"""The commands of #409 on the simulator, through the engine: the machine calls of the WPAgent handler in their order,
then the facts, then `local_mode()` (the engine); the separation check before every "moves" command; a failure of the
machine; every request independent of the ones before it (D10); no order check (D8)."""

import inspect

import pytest

from machine_steps import (
    BAM,
    ER2B_BAM,
    FACT_CALLS,
    SEG,
    SEPARATION_OFF_AXIS,
    connected,
    execute,
    expected_facts,
    machine_state,
    moves,
    names,
    only_the_connection,
    set_machine_state,
    without_facts,
)
from wptool.engine import Engine
from wptool.registry import REGISTRY
from wptool.simulator import CONTACT_HEIGHT_UM, FIND_HOME_SHIFT_UM, FOCUS_UM, HOME_XY, PTPA_SHIFT_UM

X, Y = HOME_XY
H = CONTACT_HEIGHT_UM


def _after(shift):
    return {"x": X + shift[0], "y": Y + shift[1], "contactHeight": H + shift[2]}


BEFORE = {"x": X, "y": Y, "contactHeight": H}
READINGS = [("get_chuck_xy", ()), ("get_contact_height", ())]

# (command, params, the machine calls of the command, the fields of the reply besides message and facts, message)
MOVES = [
    (
        "OpenProject",
        {"projectName": SEG},
        [("open_project", (SEG,)), ("get_contact_height", ())],
        {"projectName": SEG, "orientationChecked": False, "contactHeight": H},
        f"Opened project: {SEG} (orientation not checked)",
    ),
    (
        "AlignWafer",
        {"align_die_col": -1, "align_die_row": 1},
        [("align_wafer", (-1, 1, 0))],
        {},
        "Wafer aligned using die at Col -1, Row 1, Subsite 0",
    ),
    (
        "AlignWafer",
        {"align_die_col": "2", "align_die_row": 5, "subsite": 3},
        [("align_wafer", (2, 5, 3))],
        {},
        "Wafer aligned using die at Col 2, Row 5, Subsite 3",
    ),
    (
        "FindHome",
        {},
        READINGS + [("find_home", ())] + READINGS,
        {
            "before": BEFORE,
            "after": _after(FIND_HOME_SHIFT_UM),
            "correction": {"dx": FIND_HOME_SHIFT_UM[0], "dy": FIND_HOME_SHIFT_UM[1], "dz": FIND_HOME_SHIFT_UM[2]},
        },
        "Found home position | before: x=1000.00, y=-2000.00, z=10000.00 | after: x=1000.25, y=-2000.15, z=10000.05 | "
        "correction: dx=0.25, dy=-0.15, dz=0.05",
    ),
    ("MoveChuckCenter", {}, [("move_chuck_center", ())], {}, "Moved chuck to Center"),
    ("AutoFocus", {}, [("auto_focus", ())], {"focus": FOCUS_UM}, "Auto-focus command successfully executed"),
    ("MoveChuckOffAxis", {}, [("move_chuck_offaxis_area", ())], {}, "Probe station is in off-axis position"),
    (
        "MoveChuckRowColumn",
        {"col": -2, "row": 3},
        [("move_chuck_offaxis_area", ()), ("go_to_die", (-2, 3))],
        {"die": {"col": -2, "row": 3, "subsite": 0}},
        "Moved to die col=-2, row=3",
    ),
    ("SetPTPA", {"enable": True}, [("set_ptpa", (True,))], {}, "PTPA enabled"),
    ("SetPTPA", {"enable": "false"}, [("set_ptpa", (False,))], {}, "PTPA disabled"),
    (
        "RunPTPA",
        {},
        READINGS + [("run_ptpa", ())] + READINGS,
        {
            "before": BEFORE,
            "after": _after(PTPA_SHIFT_UM),
            "correction": {"dx": PTPA_SHIFT_UM[0], "dy": PTPA_SHIFT_UM[1], "dz": PTPA_SHIFT_UM[2]},
        },
        "PTPA executed | before: x=1000.00, y=-2000.00, contact_height=10000.00 | after: x=1000.35, y=-2000.20, "
        "contact_height=10000.10 | correction: dx=0.35, dy=-0.20, d_contact_height=0.10",
    ),
    ("MoveChuckWide", {}, [("move_chuck_wide", ())], {}, "Probe station is in wide position"),
    ("MoveChuckHome", {}, [("move_chuck_home", ())], {}, "Chuck moved home"),
    # The XY moves of #410: the reference goes to the machine as it is given.
    (
        "MoveChuckXY",
        {"x": 15, "y": 0, "position": "Relative"},
        [("move_chuck_xy", (15.0, 0.0, "Relative"))],
        {},
        "Moved chuck to x=15.0, y=0.0",
    ),
    (
        "MoveChuckXY",
        {"x": "-250.5", "y": 40, "position": "Zero"},
        [("move_chuck_xy", (-250.5, 40.0, "Zero"))],
        {},
        "Moved chuck to x=-250.5, y=40.0",
    ),
    ("MoveChuckXY", {"x": 1, "y": 2, "position": "Center"}, [("move_chuck_xy", (1.0, 2.0, "Center"))], {}, "Moved chuck to x=1.0, y=2.0"),
    ("MoveChuckTopLeft", {}, [("move_chuck_xy", (15.0, -10.0, "Relative"))], {}, "Moved chuck to Top Left corner"),
    ("MoveChuckTopRight", {}, [("move_chuck_xy", (-15.0, -10.0, "Relative"))], {}, "Moved chuck to Top Right corner"),
    ("MoveChuckBottomLeft", {}, [("move_chuck_xy", (15.0, 10.0, "Relative"))], {}, "Chuck moved to bottom-left"),
    ("MoveChuckBottomRight", {}, [("move_chuck_xy", (-15.0, 10.0, "Relative"))], {}, "Chuck moved to bottom-right"),
    (
        "MoveChuckXYPrecise",
        {"x": 0, "y": 10},
        # The start read, the first move, the read that finds it within the precision.
        [("get_chuck_xy", ()), ("move_chuck_xy", (0.0, 10.0, "Relative")), ("get_chuck_xy", ())],
        {
            "x": X,
            "y": Y + 10,
            "error": {"x": 0.0, "y": 0.0},
            "iterations": 0,
            "reached": True,
            "target": {"x": X, "y": Y + 10},
        },
        "x=1000.00, y=-1990.00, err=(+0.00,+0.00) µm, iter=0",
    ),
    (
        "MoveChuckXYPrecise",
        {"x": 1, "y": 2, "position": "Center"},
        # Center: the start read and one plain move, no loop (WPImagingActions.py lines 163-166).
        [("get_chuck_xy", ()), ("move_chuck_xy", (1.0, 2.0, "Center"))],
        {"x": None, "y": None, "error": None, "iterations": 0, "reached": None, "target": None},
        "Moved (unsupported reference 'Center', no loop)",
    ),
    # The commands of #413: a Z move is a move; the overtravel commands keep the separation check as a guard.
    ("MoveChuckZ", {"z": 9000}, [("move_chuck_z", (9000.0,))], {}, "Moved chuck to z=9000.0"),
    ("MoveChuckZ", {"z": "9750.5"}, [("move_chuck_z", (9750.5,))], {}, "Moved chuck to z=9750.5"),
    (
        "MoveChuckSafePosition",
        {},
        [("move_chuck_offaxis_area", ()), ("move_chuck_xy", (37500.0, 160000.0, "Center")), ("move_chuck_z", (10377.7,))],
        {"position": {"x": 37500.0, "y": 160000.0, "z": 10377.7}},
        "Probe station is in safe position",
    ),
    # Then what SENTIO has, read back (the review of #423): DisableOvertravel leaves the overtravel on.
    (
        "SetChuckOvertravel",
        {"overtravelGap": 20},
        [("enable_overtravel", (True,)), ("set_overtravel", (20.0,)), ("get_overtravel_active", ()), ("get_overtravel", ())],
        {"overtravelActive": True, "overtravelGap": 20.0},
        "SetOvertravel command successfully executed",
    ),
    (
        "DisableOvertravel",
        {},
        [("set_overtravel", (0,)), ("enable_overtravel", (True,)), ("get_overtravel_active", ()), ("get_overtravel", ())],
        {"overtravelActive": True, "overtravelGap": 0.0},
        "DisableOvertravel command successfully executed",
    ),
]
MOVE_IDS = [f"{m[0]}{m[1] or ''}" for m in MOVES]
MOVES_COMMANDS = sorted({m[0] for m in MOVES})


@pytest.fixture
def engine(mock_engine):
    return mock_engine


@pytest.mark.parametrize("command, params, calls, fields, message", MOVES, ids=MOVE_IDS)
def test_the_success_path_of_each_move(engine, command, params, calls, fields, message):
    sim = connected(engine)
    reply = execute(engine, command, **params)
    assert reply.ok, reply
    # The separation check, the calls of the WPAgent handler in its order, the facts, local_mode() last.
    assert sim.calls == [(name, ()) for name in SEPARATION_OFF_AXIS] + calls + [(name, ()) for name in FACT_CALLS] + [("local_mode", ())]
    data = dict(reply.data)
    assert data.pop("facts") == expected_facts(sim)
    assert data.pop("message") == message
    if "after" in fields:
        after = data.pop("after")
        assert after == pytest.approx(fields["after"])
        assert data.pop("correction") == pytest.approx(fields["correction"])
        fields = {key: value for key, value in fields.items() if key not in ("after", "correction")}
    assert data == fields
    only_the_connection(engine)


def test_the_success_path_of_move_chuck_separation(engine):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(engine, "MoveChuckSeparation")
    assert reply.ok, reply
    # No separation check: it moves in Z on purpose.
    assert names(sim) == ["go_to_separation"] + FACT_CALLS + ["local_mode"]
    assert reply.data == {"message": "Probe station is in separation", "facts": expected_facts(sim)}
    assert reply.data["facts"]["chuckZPositionState"] == "In Separation"
    only_the_connection(engine)


@pytest.mark.parametrize("hint", ["In Separation", "In Contact", "In Default", "In Hover"])
def test_get_chuck_position_is_one_query(engine, hint):
    sim = connected(engine)
    sim.position_text = hint
    reply = execute(engine, "GetChuckPosition")
    assert reply.ok, reply
    # A single query: no facts, then the machine is given back.
    assert reply.data == {"message": f"Chuck is {hint}", "chuckPosition": hint}
    assert names(sim) == ["get_chuck_position", "local_mode"]
    only_the_connection(engine)


def test_get_chuck_position_with_an_error_answer_is_503(engine):
    sim = connected(engine)
    # The SENTIO driver returns the text instead of raising.
    sim.position_text = "Error: socket closed"
    reply = execute(engine, "GetChuckPosition")
    assert reply.error == {"code": 503, "message": "No answer from the machine to the position query: socket closed"}
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]


def test_get_chuck_position_with_an_exception_is_503(engine):
    sim = connected(engine)
    sim.fail_next("get_chuck_position", OSError("reset by peer"))
    assert execute(engine, "GetChuckPosition").error == {
        "code": 503,
        "message": "No answer from the machine to the position query: reset by peer",
    }


def test_get_chuck_position_does_not_change_the_machine():
    assert REGISTRY["GetChuckPosition"].changes_machine is False


# The separation check (D11)


@pytest.mark.parametrize("command, params, calls, fields, message", MOVES, ids=MOVE_IDS)
def test_each_move_at_contact_is_409_and_sends_no_move(engine, command, params, calls, fields, message):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(engine, command, **params)
    assert reply.error == {
        "code": 409,
        "message": "The chuck is not in separation (SENTIO reports 'In Contact'): run MoveChuckSeparation first",
    }
    # Only the position query, the alive check after a failed request (#426: it sends nothing), then the machine is
    # given back.
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]
    assert sim.at_contact and sim.project is None


def test_a_label_move_at_contact_is_409_too(engine):
    sim = connected(engine)
    sim.project = SEG
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(engine, "MoveChuckRowColumn", label="SEG3", projectName=SEG)
    assert reply.error["code"] == 409
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]


def test_the_moves_are_those_of_the_plan():
    moving = sorted(name for name, spec in REGISTRY.items() if spec.moves_chuck and not name.startswith("_"))
    assert moving == MOVES_COMMANDS == [
        "AlignWafer", "AutoFocus", "DisableOvertravel", "FindHome", "MoveChuckBottomLeft", "MoveChuckBottomRight",
        "MoveChuckCenter", "MoveChuckHome", "MoveChuckOffAxis", "MoveChuckRowColumn", "MoveChuckSafePosition",
        "MoveChuckTopLeft", "MoveChuckTopRight", "MoveChuckWide", "MoveChuckXY", "MoveChuckXYPrecise", "MoveChuckZ",
        "OpenProject", "RunPTPA", "SetChuckOvertravel", "SetPTPA",
    ]


@pytest.mark.parametrize(
    "command, params",
    [
        ("MoveChuckSeparation", {}),
        ("GetChuckPosition", {}),
        ("InitProbing", {"projectName": SEG, "alignmentProject": BAM}),
        # It moves nothing (#413): SENTIO's set_chuck_site_heights does not move the chuck.
        ("SetContactHeight", {"contactHeight": 10050}),
    ],
)
def test_the_commands_without_the_separation_check_run_at_contact(engine, command, params):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(engine, command, **params)
    assert reply.ok, reply
    assert names(sim)[0] != "get_chuck_position" or command == "GetChuckPosition"


# A failure of the machine: 500, the machine is given back, the next command runs.

FAILURES = [
    ("OpenProject", {"projectName": SEG}, "open_project"),
    ("OpenProject", {"projectName": SEG}, "get_contact_height"),
    ("AlignWafer", {"align_die_col": -1, "align_die_row": 1}, "align_wafer"),
    ("FindHome", {}, "find_home"),
    ("FindHome", {}, "get_chuck_xy"),
    ("MoveChuckCenter", {}, "move_chuck_center"),
    ("AutoFocus", {}, "auto_focus"),
    ("MoveChuckOffAxis", {}, "move_chuck_offaxis_area"),
    ("MoveChuckRowColumn", {"col": 0, "row": 1}, "go_to_die"),
    ("SetPTPA", {"enable": True}, "set_ptpa"),
    ("RunPTPA", {}, "run_ptpa"),
    ("MoveChuckWide", {}, "move_chuck_wide"),
    ("MoveChuckHome", {}, "move_chuck_home"),
    ("MoveChuckSeparation", {}, "go_to_separation"),
    ("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"}, "move_chuck_xy"),
    ("MoveChuckTopRight", {}, "move_chuck_xy"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 10}, "move_chuck_xy"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 10}, "get_chuck_xy"),
    ("MoveChuckZ", {"z": 9000}, "move_chuck_z"),
    ("MoveChuckSafePosition", {}, "move_chuck_offaxis_area"),
    ("MoveChuckSafePosition", {}, "move_chuck_xy"),
    ("MoveChuckSafePosition", {}, "move_chuck_z"),
    ("SetChuckOvertravel", {"overtravelGap": 20}, "enable_overtravel"),
    ("SetChuckOvertravel", {"overtravelGap": 20}, "set_overtravel"),
    ("DisableOvertravel", {}, "set_overtravel"),
    ("DisableOvertravel", {}, "enable_overtravel"),
    # The read of what SENTIO has after the setting (the review of #423).
    ("SetChuckOvertravel", {"overtravelGap": 20}, "get_overtravel_active"),
    ("SetChuckOvertravel", {"overtravelGap": 20}, "get_overtravel"),
    ("DisableOvertravel", {}, "get_overtravel_active"),
    ("DisableOvertravel", {}, "get_overtravel"),
]


# A failure after a first call that changed the machine says what that call left on SENTIO (#413, the review of #422).
LEFT_ON_SENTIO = {
    ("SetChuckOvertravel", "set_overtravel"): (
        ". The overtravel was switched on before the gap was set, so it is on now, with the gap it had before."
    ),
    ("DisableOvertravel", "enable_overtravel"): (
        ". The gap was set to 0 before, so it is 0 now; the overtravel is on or off as it was before."
    ),
    **{
        ("SetChuckOvertravel", read): (
            ". The overtravel was switched on and its gap set to 20 µm before; what SENTIO has now could not be read."
        )
        for read in ("get_overtravel_active", "get_overtravel")
    },
    **{
        ("DisableOvertravel", read): (
            ". The gap was set to 0 and the overtravel switched on before; what SENTIO has now could not be read."
        )
        for read in ("get_overtravel_active", "get_overtravel")
    },
}


@pytest.mark.parametrize("command, params, method", FAILURES, ids=[f"{f[0]}-{f[2]}" for f in FAILURES])
def test_an_exception_of_the_machine_is_500_then_local_mode_and_the_next_command_runs(engine, command, params, method):
    sim = connected(engine)
    sim.fail_next(method, RuntimeError("SENTIO refused"))
    reply = execute(engine, command, **params)
    left = LEFT_ON_SENTIO.get((command, method), "")
    assert reply.error == {"code": 500, "message": f"{command} failed: SENTIO refused{left}"}
    assert sim.calls[-1] == ("local_mode", ())
    assert names(sim).count(method) == 1 or method in ("get_chuck_xy", "get_contact_height")
    assert execute(engine, "MoveChuckSeparation").ok
    only_the_connection(engine)


def test_a_failed_contact_is_500_too(engine):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.fail_next("go_to_contact", RuntimeError("Z limit"))
    assert execute(engine, "MoveChuckContact").error == {"code": 500, "message": "MoveChuckContact failed: Z limit"}
    assert sim.calls[-1] == ("local_mode", ())
    assert execute(engine, "MoveChuckSeparation").ok


def test_open_project_with_an_empty_name_is_400_and_opens_nothing(engine):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName="  ")
    assert reply.error == {"code": 400, "message": "The parameter projectName must not be empty"}
    assert moves(sim) == []


def test_open_project_without_its_name_is_400_and_sends_nothing(engine):
    sim = connected(engine)
    assert execute(engine, "OpenProject").error == {"code": 400, "message": "Missing required parameter 'projectName' for OpenProject"}
    assert sim.calls == []


def test_open_project_sends_the_name_without_the_spaces_around_it(engine):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName=f" {SEG} ")
    assert reply.data["projectName"] == SEG
    assert ("open_project", (SEG,)) in sim.calls


@pytest.mark.parametrize(
    "command, params, text",
    [
        ("AlignWafer", {"align_die_col": 1}, "Missing required parameter 'align_die_row' for AlignWafer"),
        ("AlignWafer", {"align_die_row": 1}, "Missing required parameter 'align_die_col' for AlignWafer"),
        ("AlignWafer", {"align_die_col": 1.5, "align_die_row": 1}, "Invalid type for 'align_die_col': expected integer"),
        ("SetPTPA", {}, "Missing required parameter 'enable' for SetPTPA"),
        ("SetPTPA", {"enable": "maybe"}, "Invalid type for 'enable': expected boolean"),
        ("FindHome", {"x": 1}, "Unknown parameter 'x' for FindHome"),
        ("MoveChuckSeparation", {"force": True}, "Unknown parameter 'force' for MoveChuckSeparation"),
    ],
)
def test_a_parameter_error_is_400_and_sends_nothing(engine, command, params, text):
    sim = connected(engine)
    assert execute(engine, command, **params).error == {"code": 400, "message": text}
    assert sim.calls == []


@pytest.mark.parametrize("command", sorted(name for name, spec in REGISTRY.items() if spec.needs_connection and not name.startswith("_")))
def test_without_a_connection_each_machine_command_is_503(engine, command):
    reply = execute(engine, command, **_minimal(command))
    assert reply.error == {"code": 503, "message": "Not connected to a machine: run Initialize first"}
    assert engine.connection.simulator.calls == []


def _minimal(command):
    return {
        "OpenProject": {"projectName": SEG},
        "InitProbing": {"projectName": SEG, "alignmentProject": BAM},
        "AlignWafer": {"align_die_col": -1, "align_die_row": 1},
        "MoveChuckRowColumn": {"col": 0, "row": 0},
        "SetPTPA": {"enable": True},
        "MoveChuckXY": {"x": 15, "y": 0, "position": "Relative"},
        "MoveChuckXYPrecise": {"x": 0, "y": 10},
        "MoveChuckZ": {"z": 9000},
        "SetContactHeight": {"contactHeight": 10050},
        "SetChuckOvertravel": {"overtravelGap": 20},
    }.get(command, {})


# Every request is independent (D10), and no command checks the order (D8).

# A history that leaves the machine in another state and another project open.
HISTORY = [
    ("OpenProject", {"projectName": BAM, "waferOrientation": "West", "probeCardOrientation": "West"}),
    ("InitProbing", {"projectName": SEG, "alignmentProject": BAM}),
    ("MoveChuckRowColumn", {"label": "SEG3", "projectName": SEG}),
    ("SetPTPA", {"enable": True}),
    ("RunPTPA", {}),
    ("MoveChuckWide", {}),
    # The settings of #413: none of them may change a later request (D10).
    ("SetContactHeight", {"contactHeight": 10200}),
    ("SetChuckOvertravel", {"overtravelGap": 40}),
    ("MoveChuckContact", {}),
    ("MoveChuckSeparation", {}),
    ("MoveChuckZ", {"z": 9100}),
    ("MoveChuckSeparation", {}),
    ("FindHome", {}),
    ("DisableOvertravel", {}),
    ("OpenProject", {"projectName": ER2B_BAM}),
    ("MoveChuckSafePosition", {}),
    ("MoveChuckOffAxis", {}),
]

INDEPENDENT = [(m[0], m[1]) for m in MOVES] + [
    ("MoveChuckSeparation", {}),
    ("MoveChuckContact", {}),
    ("GetChuckPosition", {}),
    ("InitProbing", {"projectName": SEG, "alignmentProject": BAM}),
    ("InitProbing", {"projectName": BAM, "alignmentProject": BAM, "align_die_col": 0, "align_die_row": 2}),
    ("MoveChuckRowColumn", {"label": "SEG3", "projectName": SEG}),
    ("MoveChuckRowColumn", {"label": "BAM02", "projectName": ER2B_BAM}),
    ("SetContactHeight", {"contactHeight": 10050}),
]


def _setup(sim, command, params):
    """The machine state that the command needs (as SENTIO's own screen could leave it)."""
    if command in ("MoveChuckContact", "SetContactHeight"):
        sim.move_chuck_wide()
    if params.get("projectName") and command == "MoveChuckRowColumn":
        sim.project = params["projectName"]


@pytest.mark.parametrize("command, params", INDEPENDENT, ids=[f"{c}{p or ''}" for c, p in INDEPENDENT])
def test_each_command_gives_the_same_calls_and_reply_whatever_ran_before(mock_config, command, params):
    alone = Engine(mock_config)
    after_history = Engine(mock_config)
    try:
        sim = connected(alone)
        _setup(sim, command, params)
        start = machine_state(sim)
        sim.calls.clear()
        first = execute(alone, command, **params)
        first_calls = list(sim.calls)

        other = connected(after_history)
        for step, step_params in HISTORY:
            assert execute(after_history, step, **step_params).ok, step
        # The same machine state as the first one had (what a real machine would keep), not the same history.
        set_machine_state(other, start)
        other.calls.clear()
        second = execute(after_history, command, **params)
        assert other.calls == first_calls
        assert without_facts(second) == without_facts(first)
        # The same machine state, so the same facts too (GetChuckPosition has none).
        assert second.data.get("facts") == first.data.get("facts")
        only_the_connection(after_history)
    finally:
        alone.connection.close()
        after_history.connection.close()


@pytest.mark.parametrize(
    "command, params",
    [
        ("MoveChuckWide", {}),
        ("RunPTPA", {}),
        ("SetPTPA", {"enable": True}),
        ("FindHome", {}),
        ("AlignWafer", {"align_die_col": -1, "align_die_row": 1}),
        ("MoveChuckRowColumn", {"col": 0, "row": 0}),
        ("MoveChuckHome", {}),
        ("AutoFocus", {}),
        ("MoveChuckCenter", {}),
        ("MoveChuckSeparation", {}),
    ],
)
def test_no_order_check_right_after_initialize(engine, command, params):
    connected(engine)
    assert execute(engine, command, **params).ok


def test_contact_right_after_initialize_and_wide(engine):
    # No flow state: MoveChuckWide, then MoveChuckContact, without a project, an alignment or a die.
    connected(engine)
    assert execute(engine, "MoveChuckWide").ok
    assert execute(engine, "MoveChuckContact").ok


# The code of the commands


def test_each_command_names_the_handler_of_wpagent_it_follows():
    for name in (
        "OpenProject", "InitProbing", "AlignWafer", "FindHome", "MoveChuckCenter", "AutoFocus", "MoveChuckOffAxis",
        "MoveChuckRowColumn", "SetPTPA", "RunPTPA", "MoveChuckWide", "MoveChuckContact", "MoveChuckSeparation",
        "MoveChuckHome", "GetChuckPosition", "MoveChuckZ", "MoveChuckSafePosition", "SetContactHeight",
        "SetChuckOvertravel", "DisableOvertravel",
    ):
        source = inspect.getsource(REGISTRY[name].func)
        assert "WPAgent/actions/WPTestingActions.py lines " in source and "a862772f" in source, name


def test_the_levels_of_wpagent():
    levels = {name: spec.level.value for name, spec in REGISTRY.items() if not name.startswith("_")}
    users = ("OpenProject", "InitProbing", "MoveChuckOffAxis", "MoveChuckContact", "MoveChuckSeparation", "MoveChuckSafePosition")
    experts = (
        "AutoFocus", "MoveChuckRowColumn", "SetPTPA", "RunPTPA", "MoveChuckWide", "SetContactHeight", "SetChuckOvertravel",
        "DisableOvertravel",
    )
    developers = ("AlignWafer", "FindHome", "MoveChuckCenter", "MoveChuckHome", "GetChuckPosition", "MoveChuckZ")
    assert {name: levels[name] for name in users} == dict.fromkeys(users, "User")
    assert {name: levels[name] for name in experts} == dict.fromkeys(experts, "Expert")
    assert {name: levels[name] for name in developers} == dict.fromkeys(developers, "Developer")
