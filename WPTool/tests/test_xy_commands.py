"""The commands of #410 on the simulator, through the engine: the XY moves, the precise move, GetChuckXY.

The success path of each move (the calls in order, the facts, local_mode last), the 409 at contact and the independence
of each request are in `tests/test_t3_commands.py` (its table MOVES has the moves of #410 too). Here: the parameter
refusals, the separation check before every XY move for every position it refuses, relative moves that stay relative,
the query GetChuckXY, and the precise move that does not reach its precision.
"""

import inspect

import pytest

from machine_steps import FACT_CALLS, SEPARATION_OFF_AXIS, SEPARATION_PROBING, connected, execute, expected_facts, names
from wptool.registry import REGISTRY
from wptool.simulator import HOME_XY

X, Y = HOME_XY

XY_MOVES = [
    ("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"}),
    ("MoveChuckXY", {"x": 100, "y": 200, "position": "Zero"}),
    ("MoveChuckXY", {"x": 0, "y": 0, "position": "Center"}),
    ("MoveChuckTopLeft", {}),
    ("MoveChuckTopRight", {}),
    ("MoveChuckBottomLeft", {}),
    ("MoveChuckBottomRight", {}),
    ("MoveChuckXYPrecise", {"x": 0, "y": 23474.965}),
    ("MoveChuckXYPrecise", {"x": 100, "y": 200, "position": "Zero"}),
    ("MoveChuckXYPrecise", {"x": 0, "y": 0, "position": "Center"}),
    ("MoveChuckXYPrecise", {"x": 0, "y": 0, "abs_target_x": 5000, "abs_target_y": 6000}),
]
XY_IDS = [f"{c}{p or ''}" for c, p in XY_MOVES]


@pytest.fixture
def engine(mock_engine):
    return mock_engine


def _place(sim, place):
    """Put the simulated chuck where SENTIO would report `place`."""
    if place == "contact":
        sim.move_chuck_wide()
        sim.go_to_contact()
    elif place == "hover":
        sim.position_text = "In Hover"
    elif place == "default in probing":
        # In Default outside the off-axis area: any height (D11).
        sim.move_chuck_wide()
        sim.position_text = "In Default"
    elif place == "z moved":
        sim.move_chuck_wide()
        sim.move_chuck_z(9000.0)
    sim.calls.clear()


REFUSED = [
    ("contact", "The chuck is not in separation (SENTIO reports 'In Contact'): run MoveChuckSeparation first", ["get_chuck_position"]),
    ("hover", "The chuck is not in separation (SENTIO reports 'In Hover'): run MoveChuckSeparation first", ["get_chuck_position"]),
    (
        "default in probing",
        "The chuck is not in separation (SENTIO reports 'In Default' in Probing): run MoveChuckSeparation first",
        SEPARATION_OFF_AXIS,
    ),
    (
        "z moved",
        "The chuck is not in separation (SENTIO reports 'In Default' in Probing): run MoveChuckSeparation first",
        SEPARATION_OFF_AXIS,
    ),
]


@pytest.mark.parametrize("place, text, queries", REFUSED, ids=[r[0] for r in REFUSED])
@pytest.mark.parametrize("command, params", XY_MOVES, ids=XY_IDS)
def test_every_xy_move_gets_the_separation_check_and_sends_no_move(engine, command, params, place, text, queries):
    sim = connected(engine)
    _place(sim, place)
    before = (sim.x, sim.y)
    reply = execute(engine, command, **params)
    assert reply.error == {"code": 409, "message": text}
    # Only the queries of the check, the alive check (#426), then the machine is given back: no read of the precise
    # move, no move.
    assert names(sim) == queries + ["is_alive", "local_mode"]
    assert (sim.x, sim.y) == before


@pytest.mark.parametrize("command, params", XY_MOVES, ids=XY_IDS)
def test_an_error_of_the_position_query_is_503_and_nothing_moves(engine, command, params):
    sim = connected(engine)
    sim.position_text = "Error: socket closed"
    reply = execute(engine, command, **params)
    assert reply.error == {"code": 503, "message": "No answer from the machine to the position query: socket closed"}
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]


@pytest.mark.parametrize("command, params", XY_MOVES, ids=XY_IDS)
def test_every_xy_move_runs_at_separation_in_the_probing_area(engine, command, params):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.calls.clear()
    reply = execute(engine, command, **params)
    assert reply.ok, reply
    assert names(sim)[: len(SEPARATION_PROBING)] == SEPARATION_PROBING
    assert names(sim)[-len(FACT_CALLS) - 1:] == FACT_CALLS + ["local_mode"]
    assert reply.data["facts"] == expected_facts(sim)


# Relative moves stay relative (behaviour change 6: WPAgent's mock treats them as absolute).

RELATIVE = [
    ("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"}, (15.0, 0.0)),
    ("MoveChuckXY", {"x": "-2.5", "y": "7", "position": "Relative"}, (-2.5, 7.0)),
    ("MoveChuckTopLeft", {}, (15.0, -10.0)),
    ("MoveChuckTopRight", {}, (-15.0, -10.0)),
    ("MoveChuckBottomLeft", {}, (15.0, 10.0)),
    ("MoveChuckBottomRight", {}, (-15.0, 10.0)),
    ("MoveChuckXYPrecise", {"x": 0, "y": 23474.965}, (0.0, 23474.965)),
]


@pytest.mark.parametrize("start", [HOME_XY, (12345.0, -678.0), (-40000.0, 35000.5)])
@pytest.mark.parametrize("command, params, offset", RELATIVE, ids=[f"{c}{p or ''}" for c, p, _ in RELATIVE])
def test_a_relative_move_adds_to_the_position_wherever_the_chuck_is(engine, command, params, offset, start):
    sim = connected(engine)
    sim.x, sim.y = start
    reply = execute(engine, command, **params)
    assert reply.ok, reply
    assert (sim.x, sim.y) == pytest.approx((start[0] + offset[0], start[1] + offset[1]))
    assert (reply.data["facts"]["x"], reply.data["facts"]["y"]) == pytest.approx((sim.x, sim.y))
    # Twice in a row: twice the offset.
    assert execute(engine, command, **params).ok
    assert (sim.x, sim.y) == pytest.approx((start[0] + 2 * offset[0], start[1] + 2 * offset[1]))


def test_zero_and_center_set_the_position(engine):
    sim = connected(engine)
    sim.x, sim.y = 777.0, 888.0
    assert execute(engine, "MoveChuckXY", x=100, y=-200, position="Zero").ok
    assert (sim.x, sim.y) == (100.0, -200.0)
    assert execute(engine, "MoveChuckXY", x=5, y=6, position="Center").ok
    assert (sim.x, sim.y) == (sim.center_xy[0] + 5, sim.center_xy[1] + 6)


# The parameter check: 400, and nothing is sent.

REFUSALS = [
    ("MoveChuckXY", {"y": 0, "position": "Relative"}, "Missing required parameter 'x' for MoveChuckXY"),
    ("MoveChuckXY", {"x": 0, "position": "Relative"}, "Missing required parameter 'y' for MoveChuckXY"),
    # The schema of WPAgent, applied (behaviour change 2): position is required.
    ("MoveChuckXY", {"x": 15, "y": 0}, "Missing required parameter 'position' for MoveChuckXY"),
    ("MoveChuckXY", {"x": 15, "y": 0, "position": "relative"}, "Invalid value for 'position': relative (allowed: Zero, Relative, Center)"),
    ("MoveChuckXY", {"x": 15, "y": 0, "position": "Absolute"}, "Invalid value for 'position': Absolute (allowed: Zero, Relative, Center)"),
    ("MoveChuckXY", {"x": "far", "y": 0, "position": "Relative"}, "Invalid type for 'x': expected number"),
    ("MoveChuckXY", {"x": "nan", "y": 0, "position": "Relative"}, "Invalid type for 'x': expected number"),
    ("MoveChuckXY", {"x": 1, "y": "inf", "position": "Relative"}, "Invalid type for 'y': expected number"),
    ("MoveChuckXY", {"x": True, "y": 0, "position": "Relative"}, "Invalid type for 'x': expected number"),
    ("MoveChuckXY", {"x": 1, "y": 0, "position": "Relative", "z": 3}, "Unknown parameter 'z' for MoveChuckXY"),
    ("MoveChuckTopRight", {"x": 1}, "Unknown parameter 'x' for MoveChuckTopRight"),
    ("MoveChuckTopLeft", {"position": "Relative"}, "Unknown parameter 'position' for MoveChuckTopLeft"),
    ("MoveChuckBottomLeft", {"y": 1}, "Unknown parameter 'y' for MoveChuckBottomLeft"),
    ("MoveChuckBottomRight", {"x": 1}, "Unknown parameter 'x' for MoveChuckBottomRight"),
    # WPAgent's CSV file is not in the tool.
    ("GetChuckXY", {"log_file": "chuck_xy_log.csv"}, "Unknown parameter 'log_file' for GetChuckXY"),
    ("GetChuckXY", {"label": "HOME"}, "Unknown parameter 'label' for GetChuckXY"),
    ("MoveChuckXYPrecise", {"y": 1}, "Missing required parameter 'x' for MoveChuckXYPrecise"),
    ("MoveChuckXYPrecise", {"x": 1}, "Missing required parameter 'y' for MoveChuckXYPrecise"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "position": "Absolute"}, "Invalid value for 'position': Absolute (allowed: Relative, Zero, Center)"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "max_iterations": -1}, "Invalid value for 'max_iterations': -1 is below the minimum 0"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "max_iterations": 1.5}, "Invalid type for 'max_iterations': expected integer"),
    # At most 100 corrections (the review of #420): the most that WPAgent's own sequences ask for.
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "max_iterations": 101}, "Invalid value for 'max_iterations': 101 is above the maximum 100"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "correction_settle_s": -0.1}, "Invalid value for 'correction_settle_s': -0.1 is below the minimum 0"),
    # At most 10 s (the review of #423): 200 meant as 200 ms would wait for hours over the corrections.
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "correction_settle_s": 200}, "Invalid value for 'correction_settle_s': 200 is above the maximum 10"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "correction_settle_s": "10.5"}, "Invalid value for 'correction_settle_s': 10.5 is above the maximum 10"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "precision_um": "nan"}, "Invalid type for 'precision_um': expected number"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "abs_target_x": "nan", "abs_target_y": 0}, "Invalid type for 'abs_target_x': expected number"),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "reference": "Zero"}, "Unknown parameter 'reference' for MoveChuckXYPrecise"),
    # The precheck: an absolute target only with Relative, and the two together.
    (
        "MoveChuckXYPrecise",
        {"x": 0, "y": 1, "position": "Zero", "abs_target_x": 1, "abs_target_y": 2},
        "abs_target_x and abs_target_y need position Relative, not Zero",
    ),
    ("MoveChuckXYPrecise", {"x": 0, "y": 1, "abs_target_x": 1}, "abs_target_x and abs_target_y come together: give both, or neither"),
]


@pytest.mark.parametrize("command, params, text", REFUSALS, ids=[f"{c}{p}" for c, p, _ in REFUSALS])
def test_a_parameter_error_is_400_and_sends_nothing(engine, command, params, text):
    sim = connected(engine)
    assert execute(engine, command, **params).error == {"code": 400, "message": text}
    assert sim.calls == []


def test_the_user_keys_are_ignored(engine):
    sim = connected(engine)
    assert execute(engine, "MoveChuckXY", x=15.0, y=0.0, position="Relative", user="user1", waferAgentName="WPMIT").ok
    assert ("move_chuck_xy", (15.0, 0.0, "Relative")) in sim.calls


def test_the_its3_values_of_move_chuck_xy(engine):
    # The ITS3 script sends floats: x=15.0, y=0.0, position=Relative (its3_test_agent.py lines 884-890).
    sim = connected(engine)
    reply = execute(engine, "MoveChuckXY", x=15.0, y=0.0, position="Relative")
    assert reply.data["message"] == "Moved chuck to x=15.0, y=0.0"
    assert sim.calls[len(SEPARATION_OFF_AXIS)] == ("move_chuck_xy", (15.0, 0.0, "Relative"))


# GetChuckXY: a single query.


def test_get_chuck_xy_is_one_query(engine):
    sim = connected(engine)
    sim.x, sim.y = 1234.5678, -9.876
    reply = execute(engine, "GetChuckXY")
    assert reply.ok, reply
    assert reply.data == {"message": "x=1234.57, y=-9.88", "x": 1234.5678, "y": -9.876}
    # No separation check, no facts, then the machine is given back.
    assert sim.calls == [("get_chuck_xy", ()), ("local_mode", ())]
    assert REGISTRY["GetChuckXY"].changes_machine is False and REGISTRY["GetChuckXY"].moves_chuck is False


def test_get_chuck_xy_runs_at_contact(engine):
    sim = connected(engine)
    _place(sim, "contact")
    assert execute(engine, "GetChuckXY").ok
    assert names(sim) == ["get_chuck_xy", "local_mode"]


def test_a_failed_get_chuck_xy_is_500(engine):
    sim = connected(engine)
    sim.fail_next("get_chuck_xy", RuntimeError("no answer"))
    assert execute(engine, "GetChuckXY").error == {"code": 500, "message": "GetChuckXY failed: no answer"}
    assert sim.calls[-1] == ("local_mode", ())


def test_get_chuck_xy_that_is_not_a_number_is_500(engine):
    sim = connected(engine)
    sim.x = float("nan")
    assert execute(engine, "GetChuckXY").error == {
        "code": 500,
        "message": "SENTIO gave a chuck position that is not a finite number: x=nan, y=-2000.0",
    }


def test_without_a_connection_get_chuck_xy_is_503(engine):
    assert execute(engine, "GetChuckXY").error == {"code": 503, "message": "Not connected to a machine: run Initialize first"}


# MoveChuckXYPrecise through the engine


def test_the_precise_move_corrects_on_the_simulator(engine):
    # Behaviour change 6: it works on the simulator (it fails on WPAgent's mock).
    sim = connected(engine)
    sim.move_error_um = (1.5, -2.0)
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=23474.965, correction_settle_s=0)
    assert reply.ok, reply
    assert names(sim) == SEPARATION_OFF_AXIS + [
        "get_chuck_xy", "move_chuck_xy", "get_chuck_xy", "move_chuck_xy", "get_chuck_xy",
    ] + FACT_CALLS + ["local_mode"]
    target = (X, Y + 23474.965)
    data = reply.data
    assert data["iterations"] == 1 and data["reached"] is True
    assert (data["x"], data["y"]) == pytest.approx(target)
    assert data["target"] == pytest.approx({"x": target[0], "y": target[1]})
    assert data["error"] == pytest.approx({"x": 0.0, "y": 0.0})
    error = data["error"]
    assert data["message"] == f"x={data['x']:.2f}, y={data['y']:.2f}, err=({error['x']:+.2f},{error['y']:+.2f}) µm, iter=1"
    assert data["facts"] == expected_facts(sim)


def test_the_precise_move_with_an_absolute_target(engine):
    sim = connected(engine)
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=0, abs_target_x=5000, abs_target_y=6000)
    assert reply.ok, reply
    assert ("move_chuck_xy", (5000.0 - X, 6000.0 - Y, "Relative")) in sim.calls
    assert (sim.x, sim.y) == (5000.0, 6000.0)
    assert reply.data["target"] == {"x": 5000.0, "y": 6000.0}


def test_not_reached_is_500_the_chuck_has_moved_and_the_next_command_runs(engine):
    sim = connected(engine)
    sim.move_error_um = (0.0, 1.5)
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=10, max_iterations=0)
    assert reply.error == {
        "code": 500,
        "message": "Precision not reached after 0 corrections: residual=(+0.00, -1.50) µm  (tolerance=1.00 µm)",
    }
    # The chuck has moved (the ITS3 script relies on it), and the machine is given back.
    assert (sim.x, sim.y) == pytest.approx((X, Y + 11.5))
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_chuck_xy", "move_chuck_xy", "get_chuck_xy", "is_alive", "local_mode"]
    # An Error reply carries no facts: ShowStatus tells where the chuck is now.
    status = execute(engine, "ShowStatus")
    assert (status.data["facts"]["x"], status.data["facts"]["y"]) == pytest.approx((X, Y + 11.5))
    # The next command runs: no Error state.
    sim.move_error_um = (0.0, 0.0)
    undo = execute(engine, "MoveChuckXYPrecise", x=0, y=-11.5)
    assert undo.ok, undo
    assert (sim.x, sim.y) == pytest.approx(HOME_XY)


def test_not_reached_after_the_corrections_too(engine):
    sim = connected(engine)
    sim.move_error_um = (0.0, 5.0)
    original = sim.move_chuck_xy
    count = []

    def stuck(x, y, position):
        count.append(1)
        if len(count) == 1:
            return original(x, y, position)
        sim.calls.append(("move_chuck_xy", (x, y, position)))
        return sim.x, sim.y

    sim.move_chuck_xy = stuck
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=10, max_iterations=2, correction_settle_s=0)
    assert reply.error["code"] == 500
    assert reply.error["message"].startswith("Precision not reached after 2 corrections: residual=(+0.00, -5.00) µm")
    assert names(sim).count("move_chuck_xy") == 3
    assert sim.calls[-1] == ("local_mode", ())


def test_a_bad_read_in_the_loop_is_500_and_no_correction_is_sent(engine):
    sim = connected(engine)
    original = sim.get_chuck_xy
    reads = []

    def get_chuck_xy():
        reads.append(1)
        x, y = original()
        return (float("nan"), y) if len(reads) == 2 else (x, y)

    sim.get_chuck_xy = get_chuck_xy
    sim.move_error_um = (3.0, 0.0)
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=10)
    assert reply.error["code"] == 500
    assert "not a finite number" in reply.error["message"]
    assert names(sim).count("move_chuck_xy") == 1
    assert sim.calls[-1] == ("local_mode", ())


def test_the_settle_wait_after_a_correction(engine, monkeypatch):
    import wptool.moves

    waits = []
    original = wptool.moves.precise_move

    def recording(*args, **kwargs):
        return original(*args, sleep=waits.append, **kwargs)

    monkeypatch.setattr("wptool.commands.xy.precise_move", recording)
    sim = connected(engine)
    sim.move_error_um = (2.0, 0.0)
    assert execute(engine, "MoveChuckXYPrecise", x=0, y=10, correction_settle_s=0.7).ok
    assert waits == [0.7]
    # The limit itself is allowed (the review of #423).
    sim.move_error_um = (2.0, 0.0)
    waits.clear()
    assert execute(engine, "MoveChuckXYPrecise", x=0, y=10, correction_settle_s=10).ok
    assert waits == [10.0]


# The code of the commands


def test_each_command_names_the_handler_of_wpagent_it_follows():
    files = {
        "MoveChuckXY": "WPAgent/actions/WPTestingActions.py lines 50-84",
        "MoveChuckTopLeft": "WPAgent/actions/WPTestingActions.py lines 1746-1770",
        "MoveChuckTopRight": "WPAgent/actions/WPTestingActions.py lines 1773-1796",
        "MoveChuckBottomLeft": "WPAgent/actions/WPTestingActions.py lines 1799-1821",
        "MoveChuckBottomRight": "WPAgent/actions/WPTestingActions.py lines 1824-1847",
        "GetChuckXY": "WPAgent/actions/WPImagingActions.py lines 23-62",
        "MoveChuckXYPrecise": "WPAgent/actions/WPImagingActions.py lines 88-259",
    }
    for name, handler in files.items():
        source = inspect.getsource(REGISTRY[name].func)
        assert handler in source and "a862772f" in source, name


def test_the_levels_of_wpagent():
    # None of them is in USER_COMMANDS or EXPERT_COMMANDS of WPAgent/utilities/WPCommandConstants.py: Developer.
    for name in ("MoveChuckXY", "MoveChuckTopLeft", "MoveChuckTopRight", "MoveChuckBottomLeft", "MoveChuckBottomRight",
                 "GetChuckXY", "MoveChuckXYPrecise"):
        assert REGISTRY[name].level.value == "Developer", name


def test_the_corner_offsets_are_those_of_wpagent():
    from wptool.commands import xy

    # WPTestingActions.py lines 1756-1757, 1783-1784, 1809-1810, 1835-1836 (a862772f).
    assert (xy.TOP_LEFT_UM, xy.TOP_RIGHT_UM, xy.BOTTOM_LEFT_UM, xy.BOTTOM_RIGHT_UM) == (
        (15.0, -10.0), (-15.0, -10.0), (15.0, 10.0), (-15.0, 10.0),
    )
    assert xy.CORNER_REFERENCE == "Relative"


def test_the_reply_is_where_the_chuck_is_not_the_target(engine):
    # Within the precision with an error left: x and y are the read position, error what is left.
    sim = connected(engine)
    sim.move_error_um = (0.4, -0.3)
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=10)
    assert reply.ok, reply
    data = reply.data
    assert data["reached"] is True and data["iterations"] == 0
    assert (data["x"], data["y"]) == pytest.approx((X + 0.4, Y + 9.7))
    assert data["target"] == {"x": X, "y": Y + 10}
    assert data["error"] == pytest.approx({"x": -0.4, "y": 0.3})
    assert data["message"] == "x=1000.40, y=-1990.30, err=(-0.40,+0.30) µm, iter=0"


def test_a_correction_above_the_limit_is_500_and_is_not_sent(engine):
    """The review of #420: a stage that did not follow (here: the first move is lost) gets no correction of the whole
    move twice; the reply is 500, the machine is given back, and the next command runs."""
    sim = connected(engine)
    original = sim.move_chuck_xy
    lost = []

    def first_move_lost(x, y, position):
        if not lost:
            lost.append((x, y, position))
            sim.calls.append(("move_chuck_xy", (x, y, position)))
            return sim.x, sim.y
        return original(x, y, position)

    sim.move_chuck_xy = first_move_lost
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=23474.965)
    assert reply.error == {
        "code": 500,
        "message": (
            "Precise move stopped before correction #1: (+0.000, +46949.930) µm is larger than the limit of 50 µm on an "
            "axis, so the stage did not follow. The chuck is at x=1000.000, y=-2000.000 (target x=1000.000, "
            "y=21474.965); the correction was not sent."
        ),
    }
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_chuck_xy", "move_chuck_xy", "get_chuck_xy", "is_alive", "local_mode"]
    assert (sim.x, sim.y) == HOME_XY
    assert execute(engine, "GetChuckXY").ok


def test_a_timeout_in_the_middle_of_the_loop_is_503_and_nothing_more_is_sent(engine):
    """SENTIO does not answer the read after the first move: the 503 of the driver layer, no correction, and the
    connection is closed after the request (#408)."""
    sim = connected(engine)
    engine.connection.machine.answer_timeout_s = 900.0  # as on a socket with the limit of the tool
    original = sim.get_chuck_xy
    reads = []

    def get_chuck_xy():
        reads.append(1)
        if len(reads) == 2:
            sim.calls.append(("get_chuck_xy", ()))
            raise TimeoutError("timed out")
        return original()

    sim.get_chuck_xy = get_chuck_xy
    sim.move_error_um = (3.0, 0.0)
    reply = execute(engine, "MoveChuckXYPrecise", x=0, y=10)
    assert reply.error == {
        "code": 503,
        "message": "SENTIO did not answer within 900 s: the connection is closed. Run Initialize again.",
    }
    assert names(sim) == SEPARATION_OFF_AXIS + ["get_chuck_xy", "move_chuck_xy", "get_chuck_xy", "local_mode", "disconnect"]
    assert not engine.state.proberConnected


def test_ctrl_c_in_the_middle_of_the_loop_gives_the_machine_back(tmp_path, mock_config, monkeypatch, caplog):
    """Ctrl+C in the settle wait after a correction: no more moves, run ends with 130, the machine is given back
    (local_mode, then the close)."""
    import logging

    import wptool.moves
    from wptool.modes.run import run_file

    caplog.set_level(logging.DEBUG, logger="wptool.machine")
    original = wptool.moves.precise_move

    def interrupted(*args, **kwargs):
        def sleep(seconds):
            raise KeyboardInterrupt

        return original(*args, sleep=sleep, **kwargs)

    monkeypatch.setattr("wptool.commands.xy.precise_move", interrupted)
    from wptool.simulator import SimulatedProber

    start = SimulatedProber.__init__

    def with_an_error(self, *args, **kwargs):
        start(self, *args, **kwargs)
        self.move_error_um = (2.0, 0.0)

    monkeypatch.setattr(SimulatedProber, "__init__", with_an_error)
    flow = tmp_path / "flow.yaml"
    flow.write_text("- Initialize\n- MoveChuckXYPrecise x=0 y=10\n- MoveChuckContact\n", encoding="utf-8")
    replies = []
    assert run_file(flow, mock_config, on_reply=lambda number, request, reply: replies.append(request.command)) == 130
    assert replies == ["Initialize"]
    calls = [r.getMessage().removeprefix("machine: ") for r in caplog.records if r.name == "wptool.machine"]
    calls = [call for call in calls if " failed: " not in call]
    moves_sent = [call for call in calls if call.startswith("move_chuck_xy")]
    # The first move and one correction; then Ctrl+C in the wait: nothing more but giving the machine back.
    assert moves_sent == ["move_chuck_xy(0.0, 10.0, 'Relative')", "move_chuck_xy(-4.0, 0.0, 'Relative')"]
    assert calls[-2:] == ["local_mode()", "disconnect()"]
    assert "go_to_contact()" not in calls
