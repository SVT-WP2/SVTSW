"""The settings and heights of #413 on the simulator, through the engine: MoveChuckZ, MoveChuckSafePosition,
SetContactHeight, SetChuckOvertravel, DisableOvertravel.

The success path of the four moves (the calls in order, the facts, local_mode last), their 409 at contact, a failure of
each machine call, the 503 without a connection and the independence of each request (D10) are in the tables of
`tests/test_t3_commands.py` (MOVES, FAILURES, INDEPENDENT). Here: what is particular to each command, every refusal with
nothing set on the machine, that nothing is kept between the requests, and what the separation check does after the Z
moves on the simulator (the best guess until the run on WPMIT).
"""

import copy
import inspect
import json

import pytest

import fake_sentio
from conftest import run_tool, write_config
from machine_steps import (
    FACT_CALLS,
    SEG,
    SEPARATION_OFF_AXIS,
    SEPARATION_PROBING,
    connected,
    execute,
    expected_facts,
    moves,
    names,
    only_the_connection,
)
from wptool.commands import heights
from wptool.config import Config
from wptool.driver import Machine
from wptool.engine import Engine, Request
from wptool.registry import REGISTRY
from wptool.replies import ToolError
from wptool.simulator import CONTACT_HEIGHT_UM

HEIGHTS = ["MoveChuckZ", "MoveChuckSafePosition", "SetContactHeight", "SetChuckOvertravel", "DisableOvertravel"]
# What the WPAgent handler of each command is (WPAgent/actions/WPTestingActions.py at a862772f), and its level.
HANDLERS = {
    "MoveChuckZ": ("87-110", "Developer"),
    "MoveChuckSafePosition": ("277-320", "User"),
    "SetChuckOvertravel": ("1346-1378", "Expert"),
    "SetContactHeight": ("1381-1455", "Expert"),
    "DisableOvertravel": ("1458-1490", "Expert"),
}
OFF_AXIS_TEXT = "Cannot set contact height at the off-axis camera (current area: OffAxisCamera). Move to the probing area first."


@pytest.fixture
def engine(mock_engine):
    return mock_engine


def _in_probing(sim):
    """The chuck at separation in the probing area (after MoveChuckWide), and a clean list of calls."""
    sim.move_chuck_wide()
    sim.calls.clear()


def _settings(sim):
    return {
        "contact_height": sim.contact_height,
        "overtravel_gap": sim.overtravel_gap,
        "overtravel_enabled": sim.overtravel_enabled,
        "z": sim.z,
    }


# The commands of the plan


def test_the_five_commands_with_their_level_handler_and_moves():
    for name, (lines, level) in HANDLERS.items():
        spec = REGISTRY[name]
        assert spec.level.value == level, name
        assert spec.kind.value == "MACHINE" and spec.needs_connection and spec.changes_machine, name
        source = inspect.getsource(spec.func)
        assert f"WPAgent/actions/WPTestingActions.py lines {lines} (a862772f)" in source, name
    # The separation check: a Z move is a move; the two overtravel commands keep it as a guard, though they do not move
    # the chuck (the review of #423). SetContactHeight does not move it (SENTIO's set_chuck_site_heights moves nothing).
    assert {name: REGISTRY[name].moves_chuck for name in HEIGHTS} == {
        "MoveChuckZ": True,
        "MoveChuckSafePosition": True,
        "SetContactHeight": False,
        "SetChuckOvertravel": True,
        "DisableOvertravel": True,
    }
    assert not any(REGISTRY[name].to_contact or REGISTRY[name].long for name in HEIGHTS)


def test_the_summary_of_move_chuck_z_says_what_the_separation_check_allows():
    # The review of #422: not only from separation, also from In Default in the off-axis area (the pairs of ALLOWED).
    from wptool.checks.separation import ALLOWED, ANY_AREA

    summary = REGISTRY["MoveChuckZ"].summary
    assert ALLOWED == {("In Separation", ANY_AREA), ("In Default", "OffAxisCamera")}
    assert "In Separation" in summary and "In Default in the off-axis area (OffAxisCamera)" in summary


def test_describe_lists_the_32_commands_of_the_plan(tmp_path):
    result = run_tool(["describe"], cwd=tmp_path, testing=False)
    assert result.returncode == 0, result.stderr
    names_ = [command["name"] for command in json.loads(result.stdout.decode("utf-8"))["commands"]]
    assert len(names_) == 32
    assert set(HEIGHTS) <= set(names_)


# MoveChuckZ


@pytest.mark.parametrize("z, sent", [(9000, 9000.0), ("9500.25", 9500.25), (-120.5, -120.5), (0, 0.0)])
def test_move_chuck_z_sends_the_height_as_given(engine, z, sent):
    sim = connected(engine)
    _in_probing(sim)
    reply = execute(engine, "MoveChuckZ", z=z)
    assert reply.ok, reply
    # The separation check (In Separation: the hint alone decides), the move, the facts, local_mode() last.
    assert sim.calls == [(name, ()) for name in SEPARATION_PROBING] + [("move_chuck_z", (sent,))] + [
        (name, ()) for name in FACT_CALLS
    ] + [("local_mode", ())]
    assert reply.data == {"message": f"Moved chuck to z={sent}", "facts": expected_facts(sim)}
    assert reply.data["facts"]["z"] == sent
    only_the_connection(engine)


@pytest.mark.parametrize(
    "params, text",
    [
        ({}, "Missing required parameter 'z' for MoveChuckZ"),
        ({"z": "high"}, "Invalid type for 'z': expected number"),
        ({"z": "nan"}, "Invalid type for 'z': expected number"),
        ({"z": float("inf")}, "Invalid type for 'z': expected number"),
        ({"z": True}, "Invalid type for 'z': expected number"),
        # WPAgent's handler takes only z (the Zero reference of the SENTIO driver): no reference, no step.
        ({"z": 9000, "position": "Relative"}, "Unknown parameter 'position' for MoveChuckZ"),
    ],
)
def test_move_chuck_z_refusals_send_nothing(engine, params, text):
    sim = connected(engine)
    assert execute(engine, "MoveChuckZ", **params).error == {"code": 400, "message": text}
    assert sim.calls == []


# MoveChuckSafePosition


def test_the_safe_position_is_the_one_of_wpagent():
    # WPAgent/actions/WPTestingActions.py lines 284-290: a wafer of 300 mm, a margin of 10 mm.
    radius = 300000 / 2
    assert (heights.SAFE_X_UM, heights.SAFE_Y_UM, heights.SAFE_Z_UM) == (radius * 0.25, radius + 10000, 10377.7)
    assert (heights.SAFE_X_UM, heights.SAFE_Y_UM, heights.SAFE_Z_UM) == (37500.0, 160000.0, 10377.7)
    assert heights.SAFE_XY_REFERENCE == "Center"
    assert REGISTRY["MoveChuckSafePosition"].params == {}


@pytest.mark.parametrize("start", ["off-axis", "probing"])
def test_move_chuck_safe_position_sends_the_three_moves_of_wpagent(engine, start):
    sim = connected(engine)
    check = SEPARATION_OFF_AXIS
    if start == "probing":
        _in_probing(sim)
        check = SEPARATION_PROBING
    reply = execute(engine, "MoveChuckSafePosition")
    assert reply.ok, reply
    assert sim.calls == [(name, ()) for name in check] + [
        ("move_chuck_offaxis_area", ()),
        ("move_chuck_xy", (37500.0, 160000.0, "Center")),
        ("move_chuck_z", (10377.7,)),
    ] + [(name, ()) for name in FACT_CALLS] + [("local_mode", ())]
    assert reply.data == {
        "message": "Probe station is in safe position",
        "position": {"x": 37500.0, "y": 160000.0, "z": 10377.7},
        "facts": expected_facts(sim),
    }
    # The facts: what the simulator reports after the moves (Center plus (x, y); the area of the off-axis move).
    assert (sim.x, sim.y, sim.z, sim.area) == (37500.0, 160000.0, 10377.7, "OffAxisCamera")
    only_the_connection(engine)


def test_the_position_of_the_reply_is_what_was_sent_not_a_reading(engine):
    """With a stage that misses every XY move, the facts read where the chuck is; `position` stays what was sent."""
    sim = connected(engine)
    sim.move_error_um = (1.5, -2.0)
    reply = execute(engine, "MoveChuckSafePosition")
    assert reply.data["position"] == {"x": 37500.0, "y": 160000.0, "z": 10377.7}
    assert (reply.data["facts"]["x"], reply.data["facts"]["y"]) == (37501.5, 159998.0)


@pytest.mark.parametrize("params", [{"x": 1}, {"z": 9000}, {"position": "Center"}, {"x": 0, "y": 0, "z": 0}])
def test_move_chuck_safe_position_takes_no_parameters(engine, params):
    sim = connected(engine)
    reply = execute(engine, "MoveChuckSafePosition", **params)
    assert reply.error["code"] == 400
    assert reply.error["message"].startswith("Unknown parameter '") and reply.error["message"].endswith("' for MoveChuckSafePosition")
    assert sim.calls == []


@pytest.mark.parametrize("method, sent", [
    ("move_chuck_offaxis_area", ["move_chuck_offaxis_area"]),
    ("move_chuck_xy", ["move_chuck_offaxis_area", "move_chuck_xy"]),
    ("move_chuck_z", ["move_chuck_offaxis_area", "move_chuck_xy", "move_chuck_z"]),
])
def test_a_failed_move_of_the_safe_position_stops_it(engine, method, sent):
    sim = connected(engine)
    sim.fail_next(method, RuntimeError("SENTIO refused"))
    reply = execute(engine, "MoveChuckSafePosition")
    assert reply.error == {"code": 500, "message": "MoveChuckSafePosition failed: SENTIO refused"}
    # Nothing after the failed move, and no facts: the alive check after a failed request (#426: it sends nothing),
    # and the machine is given back.
    assert names(sim) == SEPARATION_OFF_AXIS + sent + ["is_alive", "local_mode"]


# SetContactHeight


@pytest.mark.parametrize("given, height", [(10050, 10050.0), ("9987.5", 9987.5), (0.001, 0.001)])
def test_set_contact_height_in_the_probing_area(engine, given, height):
    sim = connected(engine)
    _in_probing(sim)
    reply = execute(engine, "SetContactHeight", contactHeight=given)
    assert reply.ok, reply
    # No separation check (it moves nothing): the query of the work area, the setting, the height that SENTIO has now
    # (the review of #423), the facts, local_mode() last.
    assert sim.calls == [("get_current_working_area", ()), ("set_contact_height", (height,)), ("get_contact_height", ())] + [
        (name, ()) for name in FACT_CALLS
    ] + [("local_mode", ())]
    assert reply.data == {
        "message": f"Contact height set to {height:.2f} µm",
        "contactHeight": height,
        "facts": expected_facts(sim),
    }
    assert sim.contact_height == height
    only_the_connection(engine)


def test_set_contact_height_message_is_the_one_of_wpagent(engine):
    sim = connected(engine)
    _in_probing(sim)
    assert execute(engine, "SetContactHeight", contactHeight=10050.456).data["message"] == "Contact height set to 10050.46 µm"


def test_set_contact_height_reports_the_height_that_sentio_has(engine, monkeypatch, caplog):
    """The review of #423: the reply has what SENTIO reports after the setting, not the value of the request. A SENTIO
    that keeps another value (here it rounds to 0.1 µm) shows in the reply and in the log."""
    import logging

    sim = connected(engine)
    _in_probing(sim)
    original = sim.set_contact_height
    monkeypatch.setattr(sim, "set_contact_height", lambda height: original(round(height, 1)))
    caplog.set_level(logging.WARNING, logger="wptool.commands.heights")
    reply = execute(engine, "SetContactHeight", contactHeight=10050.456)
    assert reply.ok, reply
    assert (reply.data["contactHeight"], reply.data["message"]) == (10050.5, "Contact height set to 10050.50 µm")
    assert any("10050.456 µm was sent, SENTIO reports 10050.5 µm" in record.getMessage() for record in caplog.records)


def test_a_failed_read_after_the_contact_height_was_set_says_so(engine):
    sim = connected(engine)
    _in_probing(sim)
    sim.fail_next("get_contact_height", RuntimeError("no answer"))
    # Every digit of the value that was sent (not the 6 of %g, which would say 10050.5).
    reply = execute(engine, "SetContactHeight", contactHeight=10050.456)
    assert reply.error == {
        "code": 500,
        "message": "SetContactHeight failed: no answer. The contact height was set to 10050.456 µm before; what SENTIO "
        "has now could not be read.",
    }
    assert sim.contact_height == 10050.456
    assert names(sim) == ["get_current_working_area", "set_contact_height", "get_contact_height", "is_alive", "local_mode"]


def test_set_contact_height_at_contact_has_no_separation_check(engine):
    # As the ticket and WPAgent: SENTIO's set_chuck_site_heights does not move the chuck.
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(engine, "SetContactHeight", contactHeight=10020)
    assert reply.ok, reply
    assert names(sim)[:2] == ["get_current_working_area", "set_contact_height"]


@pytest.mark.parametrize(
    "params, text",
    [
        ({}, "Missing required parameter 'contactHeight' for SetContactHeight"),
        ({"contactHeight": None}, "Missing required parameter 'contactHeight' for SetContactHeight"),
        ({"contactHeight": 0}, "Invalid value for 'contactHeight': 0 is not above 0 (a contact height in µm)"),
        ({"contactHeight": "0.0"}, "Invalid value for 'contactHeight': 0 is not above 0 (a contact height in µm)"),
        ({"contactHeight": "-0"}, "Invalid value for 'contactHeight': 0 is not above 0 (a contact height in µm)"),
        ({"contactHeight": -5}, "Invalid value for 'contactHeight': -5 is not above 0 (a contact height in µm)"),
        ({"contactHeight": -0.25}, "Invalid value for 'contactHeight': -0.25 is not above 0 (a contact height in µm)"),
        ({"contactHeight": "nan"}, "Invalid type for 'contactHeight': expected number"),
        ({"contactHeight": "inf"}, "Invalid type for 'contactHeight': expected number"),
        ({"contactHeight": "-inf"}, "Invalid type for 'contactHeight': expected number"),
        ({"contactHeight": "tall"}, "Invalid type for 'contactHeight': expected number"),
        ({"contactHeight": False}, "Invalid type for 'contactHeight': expected number"),
        ({"contactHeight": 10000, "site": "Wafer"}, "Unknown parameter 'site' for SetContactHeight"),
    ],
)
@pytest.mark.parametrize("where", ["probing", "contact", "not connected"])
def test_set_contact_height_refusals_send_nothing(engine, params, text, where):
    sim = connected(engine)
    if where == "not connected":
        execute(engine, "Disconnect")
    else:
        sim.move_chuck_wide()
        if where == "contact":
            sim.go_to_contact()
    sim.calls.clear()
    before = _settings(sim)
    # The parameter check and the precheck come before the connection check: 400 also without a connection.
    assert execute(engine, "SetContactHeight", **params).error == {"code": 400, "message": text}
    assert sim.calls == []
    assert _settings(sim) == before


def test_set_contact_height_without_it_right_after_open_project_is_400(engine):
    """WPAgent takes the height that its last OpenProject read; the tool remembers no height (D10)."""
    sim = connected(engine)
    opened = execute(engine, "OpenProject", projectName=SEG)
    assert opened.ok and opened.data["contactHeight"] == CONTACT_HEIGHT_UM
    assert execute(engine, "MoveChuckWide").ok
    sim.calls.clear()
    reply = execute(engine, "SetContactHeight")
    assert reply.error == {"code": 400, "message": "Missing required parameter 'contactHeight' for SetContactHeight"}
    assert sim.calls == []
    only_the_connection(engine)


def test_set_contact_height_in_the_off_axis_area_is_400_and_sets_nothing(engine):
    sim = connected(engine)
    assert sim.area == "OffAxisCamera"
    reply = execute(engine, "SetContactHeight", contactHeight=10050)
    assert reply.error == {"code": 400, "message": OFF_AXIS_TEXT}
    # Only the query of the work area, the alive check (#426), then the machine is given back.
    assert names(sim) == ["get_current_working_area", "is_alive", "local_mode"]
    assert sim.contact_height == CONTACT_HEIGHT_UM
    only_the_connection(engine)


@pytest.mark.parametrize(
    "area, refused",
    [
        ("OffAxisCamera", True),
        ("OffAxis", True),
        # In any case (the review of #422): the library's own spelling of the work area is "Offaxis".
        ("Offaxis", True),
        ("offaxiscamera", True),
        ("OFFAXIS", True),
        ("Probing", False),
        ("FrontLoad", False),
    ],
)
def test_set_contact_height_refuses_every_area_with_off_axis_in_its_name(engine, area, refused):
    # As WPAgent (lines 1429-1436): "OffAxis" in the name, here in any case; any other area is SENTIO's to refuse.
    sim = connected(engine)
    sim.area = area
    sim.calls.clear()
    reply = execute(engine, "SetContactHeight", contactHeight=10050)
    if refused:
        assert reply.error["code"] == 400 and f"(current area: {area})" in reply.error["message"]
        assert "set_contact_height" not in names(sim)
    else:
        assert reply.ok, reply
        assert ("set_contact_height", (10050.0,)) in sim.calls


@pytest.mark.parametrize("error", [OSError("reset by peer"), RuntimeError("no answer")])
def test_an_error_of_the_area_query_is_503_and_sets_nothing(engine, error):
    sim = connected(engine)
    _in_probing(sim)
    sim.fail_next("get_current_working_area", error)
    reply = execute(engine, "SetContactHeight", contactHeight=10050)
    assert reply.error == {"code": 503, "message": f"No answer from the machine to the position query: {error}"}
    assert names(sim) == ["get_current_working_area", "is_alive", "local_mode"]
    assert sim.contact_height == CONTACT_HEIGHT_UM


def test_a_failed_setting_of_the_contact_height_is_500(engine):
    sim = connected(engine)
    _in_probing(sim)
    sim.fail_next("set_contact_height", RuntimeError("Contact/separation/overtravel value out of motion range"))
    reply = execute(engine, "SetContactHeight", contactHeight=10050)
    assert reply.error == {
        "code": 500,
        "message": "SetContactHeight failed: Contact/separation/overtravel value out of motion range",
    }
    assert names(sim) == ["get_current_working_area", "set_contact_height", "is_alive", "local_mode"]
    assert execute(engine, "MoveChuckSeparation").ok


def test_the_precheck_of_set_contact_height_is_also_in_the_command():
    """A later caller of the function gets the same rule before any machine call (the context is never read)."""
    with pytest.raises(ToolError) as refused:
        REGISTRY["SetContactHeight"].func(None, contactHeight=0.0)
    assert refused.value.code == 400


# SetChuckOvertravel


@pytest.mark.parametrize("given, gap", [(20, 20.0), ("12.5", 12.5), (0, 0.0)])
def test_set_chuck_overtravel_switches_it_on_then_sets_the_gap(engine, given, gap):
    sim = connected(engine)
    _in_probing(sim)
    reply = execute(engine, "SetChuckOvertravel", overtravelGap=given)
    assert reply.ok, reply
    assert sim.calls == [(name, ()) for name in SEPARATION_PROBING] + [
        ("enable_overtravel", (True,)),
        ("set_overtravel", (gap,)),
        # What SENTIO has now (the review of #423): on or off (the library), then the gap (the driver).
        ("get_overtravel_active", ()),
        ("get_overtravel", ()),
    ] + [(name, ()) for name in FACT_CALLS] + [("local_mode", ())]
    assert reply.data == {
        "message": "SetOvertravel command successfully executed",
        "overtravelActive": True,
        "overtravelGap": gap,
        "facts": expected_facts(sim),
    }
    assert (sim.overtravel_enabled, sim.overtravel_gap) == (True, gap)
    # True itself, not 1: SENTIO gets the text of the value (`enable_chuck_overtravel True`).
    assert sim.calls[1] == ("enable_overtravel", (True,)) and sim.calls[1][1][0] is True
    only_the_connection(engine)


def test_a_negative_overtravel_gap_is_sent_as_given(engine):
    """The tool sets no limit of its own on the gap (as WPAgent): SENTIO decides; nothing is changed on the way."""
    sim = connected(engine)
    _in_probing(sim)
    assert execute(engine, "SetChuckOvertravel", overtravelGap=-5).ok
    assert ("set_overtravel", (-5.0,)) in sim.calls and sim.overtravel_gap == -5.0


def test_a_failed_gap_after_the_overtravel_was_switched_on_says_so(engine):
    """The review of #422: the overtravel is on now, with the gap it had before; the 500 says it."""
    sim = connected(engine)
    _in_probing(sim)
    sim.overtravel_enabled, sim.overtravel_gap = False, 12.0
    sim.fail_next("set_overtravel", RuntimeError("Contact/separation/overtravel value out of motion range"))
    reply = execute(engine, "SetChuckOvertravel", overtravelGap=500)
    assert reply.error == {
        "code": 500,
        "message": "SetChuckOvertravel failed: Contact/separation/overtravel value out of motion range. The overtravel was "
        "switched on before the gap was set, so it is on now, with the gap it had before.",
    }
    assert (sim.overtravel_enabled, sim.overtravel_gap) == (True, 12.0)
    assert names(sim) == SEPARATION_PROBING + ["enable_overtravel", "set_overtravel", "is_alive", "local_mode"]


def test_a_failed_switch_after_the_gap_of_disable_overtravel_says_so(engine):
    sim = connected(engine)
    _in_probing(sim)
    sim.overtravel_enabled, sim.overtravel_gap = False, 30.0
    sim.fail_next("enable_overtravel", RuntimeError("SENTIO refused"))
    reply = execute(engine, "DisableOvertravel")
    assert reply.error == {
        "code": 500,
        "message": "DisableOvertravel failed: SENTIO refused. The gap was set to 0 before, so it is 0 now; the overtravel "
        "is on or off as it was before.",
    }
    assert (sim.overtravel_enabled, sim.overtravel_gap) == (False, 0.0)


@pytest.mark.parametrize(
    "command, failing",
    [
        ("SetChuckOvertravel", "set_overtravel"),
        ("DisableOvertravel", "enable_overtravel"),
        # The read of what SENTIO has after the setting (the review of #423).
        ("SetContactHeight", "get_contact_height"),
        ("SetChuckOvertravel", "get_overtravel_active"),
        ("SetChuckOvertravel", "get_overtravel"),
        ("DisableOvertravel", "get_overtravel_active"),
        ("DisableOvertravel", "get_overtravel"),
    ],
)
def test_the_second_call_keeps_a_tool_error_and_an_interrupt(engine, command, failing):
    """A SENTIO that did not answer in time keeps its own 503 (what it did is not known), and Ctrl+C behind another
    error stays Ctrl+C (#407), not the 500 of the command."""
    params = {"SetChuckOvertravel": {"overtravelGap": 20}, "SetContactHeight": {"contactHeight": 10050}}.get(command, {})
    sim = connected(engine)
    _in_probing(sim)
    sim.fail_next(failing, ToolError(503, "SENTIO did not answer within 900 s: the connection is closed. Run Initialize again."))
    assert execute(engine, command, **params).error == {
        "code": 503,
        "message": "SENTIO did not answer within 900 s: the connection is closed. Run Initialize again.",
    }
    try:
        try:
            raise KeyboardInterrupt
        except KeyboardInterrupt:
            raise RuntimeError("release unlocked lock")
    except RuntimeError as error:
        behind = error
    sim.fail_next(failing, behind)
    with pytest.raises(KeyboardInterrupt):
        execute(engine, command, **params)


@pytest.mark.parametrize(
    "params, text",
    [
        ({}, "Missing required parameter 'overtravelGap' for SetChuckOvertravel"),
        # The name of the Kafka contract is wrong (the plan, "Parameter names that differ").
        ({"overdrive": 20}, "Unknown parameter 'overdrive' for SetChuckOvertravel"),
        ({"overtravelGap": "deep"}, "Invalid type for 'overtravelGap': expected number"),
        ({"overtravelGap": "nan"}, "Invalid type for 'overtravelGap': expected number"),
        ({"overtravelGap": True}, "Invalid type for 'overtravelGap': expected number"),
    ],
)
def test_set_chuck_overtravel_refusals_send_nothing(engine, params, text):
    sim = connected(engine)
    _in_probing(sim)
    before = _settings(sim)
    assert execute(engine, "SetChuckOvertravel", **params).error == {"code": 400, "message": text}
    assert sim.calls == []
    assert _settings(sim) == before


def test_a_failed_switch_of_the_overtravel_sets_no_gap(engine):
    sim = connected(engine)
    _in_probing(sim)
    sim.fail_next("enable_overtravel", RuntimeError("SENTIO refused"))
    reply = execute(engine, "SetChuckOvertravel", overtravelGap=20)
    assert reply.error == {"code": 500, "message": "SetChuckOvertravel failed: SENTIO refused"}
    assert names(sim) == SEPARATION_PROBING + ["enable_overtravel", "is_alive", "local_mode"]
    assert sim.overtravel_gap == 0.0


# DisableOvertravel


@pytest.mark.parametrize("enabled, gap", [(False, 0.0), (True, 35.0), (False, 50.0)])
def test_disable_overtravel_sets_the_gap_0_and_switches_the_overtravel_on(engine, enabled, gap):
    """As WPAgent does it (lines 1473-1474), not as its name says: after it the overtravel is ON, with a gap of 0."""
    sim = connected(engine)
    _in_probing(sim)
    sim.overtravel_enabled, sim.overtravel_gap = enabled, gap
    reply = execute(engine, "DisableOvertravel")
    assert reply.ok, reply
    assert sim.calls == [(name, ()) for name in SEPARATION_PROBING] + [
        ("set_overtravel", (0,)),
        ("enable_overtravel", (True,)),
        ("get_overtravel_active", ()),
        ("get_overtravel", ()),
    ] + [(name, ()) for name in FACT_CALLS] + [("local_mode", ())]
    # The reply says it (the review of #423): the overtravel is on, with a gap of 0, as SENTIO reports it.
    assert reply.data == {
        "message": "DisableOvertravel command successfully executed",
        "overtravelActive": True,
        "overtravelGap": 0.0,
        "facts": expected_facts(sim),
    }
    assert (sim.overtravel_enabled, sim.overtravel_gap) == (True, 0.0)
    # The 0 goes to SENTIO as WPAgent sends it: an int (`set_chuck_overtravel_gap 0`); the switch is True itself.
    assert type(sim.calls[1][1][0]) is int
    assert sim.calls[2][1][0] is True
    only_the_connection(engine)


def test_disable_overtravel_sends_the_gap_0_as_wpagent(monkeypatch):
    impl, library = fake_sentio.install(monkeypatch)
    machine = Machine(impl("192.0.2.10:35555"), "192.0.2.10:35555")
    library.calls.clear()
    from wptool.commands.heights import disable_overtravel

    class Context:
        pass

    ctx = Context()
    ctx.machine = machine
    disable_overtravel(ctx)
    assert library.calls[:2] == [("send_cmd", ("set_chuck_overtravel_gap 0",)), ("enable_chuck_overtravel", (True,))]


def test_a_contact_after_disable_overtravel_goes_to_the_contact_height(engine):
    sim = connected(engine)
    _in_probing(sim)
    assert execute(engine, "SetChuckOvertravel", overtravelGap=30).ok
    assert execute(engine, "MoveChuckContact").data["facts"]["z"] == CONTACT_HEIGHT_UM + 30
    assert execute(engine, "MoveChuckSeparation").ok
    assert execute(engine, "DisableOvertravel").ok
    assert execute(engine, "MoveChuckContact").data["facts"]["z"] == CONTACT_HEIGHT_UM


@pytest.mark.parametrize("params", [{"overtravelGap": 20}, {"overtravelGap": None}, {"enable": False}])
def test_disable_overtravel_takes_no_parameters(engine, params):
    """WPAgent's optional overtravelGap only fills its global (line 1476): the tool has no such parameter. A null value
    counts as not given (the rule of every parameter, #407), so it is the unknown key that is refused."""
    sim = connected(engine)
    _in_probing(sim)
    reply = execute(engine, "DisableOvertravel", **params)
    key = next(iter(params))
    assert reply.error == {"code": 400, "message": f"Unknown parameter '{key}' for DisableOvertravel"}
    assert sim.calls == []


def test_a_failed_gap_of_disable_overtravel_does_not_switch_it_on(engine):
    sim = connected(engine)
    _in_probing(sim)
    sim.fail_next("set_overtravel", RuntimeError("SENTIO refused"))
    reply = execute(engine, "DisableOvertravel")
    assert reply.error == {"code": 500, "message": "DisableOvertravel failed: SENTIO refused"}
    assert names(sim) == SEPARATION_PROBING + ["set_overtravel", "is_alive", "local_mode"]
    assert sim.overtravel_enabled is False


# The separation check before every move in Z (D11)

AT_CONTACT_TEXT = "The chuck is not in separation (SENTIO reports 'In Contact'): run MoveChuckSeparation first"
THE_MOVES = [
    ("MoveChuckZ", {"z": 9000}),
    ("MoveChuckZ", {"z": 1}),
    ("MoveChuckSafePosition", {}),
    ("SetChuckOvertravel", {"overtravelGap": 20}),
    ("SetChuckOvertravel", {"overtravelGap": 0}),
    ("DisableOvertravel", {}),
]
THE_MOVE_IDS = [f"{c}{p or ''}" for c, p in THE_MOVES]


@pytest.mark.parametrize("place", ["contact", "hover", "default in probing", "z moved in probing", "error"])
@pytest.mark.parametrize("command, params", THE_MOVES, ids=THE_MOVE_IDS)
def test_every_move_is_refused_unless_the_chuck_is_in_separation(engine, command, params, place):
    sim = connected(engine)
    sim.move_chuck_wide()
    if place == "contact":
        sim.go_to_contact()
    elif place == "hover":
        sim.position_text = "In Hover"
    elif place == "default in probing":
        sim.position_text = "In Default"
    elif place == "z moved in probing":
        sim.move_chuck_z(9000.0)
    else:
        sim.position_text = "Error: socket closed"
    sim.calls.clear()
    before = (_settings(sim), sim.x, sim.y, sim.area, sim.at_contact)
    reply = execute(engine, command, **params)
    if place == "error":
        assert reply.error == {"code": 503, "message": "No answer from the machine to the position query: socket closed"}
    else:
        assert reply.error["code"] == 409
        assert reply.error["message"].startswith("The chuck is not in separation (SENTIO reports '")
    # Only the queries of the check, the alive check (#426), then the machine is given back: nothing moves, nothing is
    # set.
    assert moves(sim) == []
    assert names(sim)[-2:] == ["is_alive", "local_mode"]
    assert set(names(sim)) <= {"get_chuck_position", "get_current_working_area", "is_alive", "local_mode"}
    assert (_settings(sim), sim.x, sim.y, sim.area, sim.at_contact) == before


@pytest.mark.parametrize("command, params", THE_MOVES, ids=THE_MOVE_IDS)
def test_every_move_at_contact_is_409_with_only_the_position_query(engine, command, params):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    assert execute(engine, command, **params).error == {"code": 409, "message": AT_CONTACT_TEXT}
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]
    assert sim.at_contact


def test_after_move_chuck_z_in_the_probing_area_the_next_move_is_refused(engine):
    """The simulator's guess (the run on WPMIT records the real hint): after a Z move SENTIO reports a height without a
    name, `In Default`, which the separation check refuses outside the off-axis area. MoveChuckSeparation ends it."""
    sim = connected(engine)
    _in_probing(sim)
    moved = execute(engine, "MoveChuckZ", z=9000)
    assert moved.data["facts"]["chuckZPositionState"] == "In Default"
    assert moved.data["facts"]["cameraMountPoint"] == "Probing"
    for command, params in [("MoveChuckZ", {"z": 9500}), ("MoveChuckXY", {"x": 15, "y": 0, "position": "Relative"}), ("MoveChuckWide", {})]:
        reply = execute(engine, command, **params)
        assert reply.error == {
            "code": 409,
            "message": "The chuck is not in separation (SENTIO reports 'In Default' in Probing): run MoveChuckSeparation first",
        }, command
    assert execute(engine, "MoveChuckSeparation").ok
    assert execute(engine, "MoveChuckZ", z=9500).ok


def test_after_the_safe_position_and_a_z_move_off_axis_the_check_lets_the_next_move_run(engine):
    """The simulator's guess: after a Z move in the off-axis area SENTIO reports `In Default` there, the pair that the
    separation check allows (D11), whatever the height. The run on WPMIT records what SENTIO really reports; a flow sends
    MoveChuckSeparation after a Z move (docs/commands.md, "Settings and heights")."""
    sim = connected(engine)
    safe = execute(engine, "MoveChuckSafePosition")
    assert (safe.data["facts"]["chuckZPositionState"], safe.data["facts"]["cameraMountPoint"]) == ("In Default", "OffAxisCamera")
    assert execute(engine, "MoveChuckZ", z=9000).ok
    sim.calls.clear()
    assert execute(engine, "MoveChuckOffAxis").ok
    assert names(sim)[:2] == SEPARATION_OFF_AXIS


# The open question of the review of #422 (item 1, waiting for the owner's decision): these tests pin what the tool does
# today, so that a guard on the target height, if it comes, starts from a failing case. They are not what is wanted.


def test_open_question_a_z_move_off_axis_then_wide_brings_the_chuck_above_contact_under_the_probes(engine):
    sim = connected(engine)
    assert sim.area == "OffAxisCamera"
    up = execute(engine, "MoveChuckZ", z=CONTACT_HEIGHT_UM + 2000)
    assert up.ok, up
    wide = execute(engine, "MoveChuckWide")
    # Allowed today: In Default in OffAxisCamera is a pair of the separation check, whatever the height.
    assert wide.ok, wide
    facts = wide.data["facts"]
    assert (facts["cameraMountPoint"], facts["z"]) == ("Probing", CONTACT_HEIGHT_UM + 2000)
    assert facts["z"] > sim.contact_height


def test_open_question_the_safe_position_then_wide_brings_the_chuck_above_contact_under_the_probes(engine):
    sim = connected(engine)
    opened = execute(engine, "OpenProject", projectName=SEG)
    assert opened.data["contactHeight"] == CONTACT_HEIGHT_UM == 10000.0
    assert execute(engine, "MoveChuckSafePosition").ok
    wide = execute(engine, "MoveChuckWide")
    assert wide.ok, wide
    assert (wide.data["facts"]["cameraMountPoint"], wide.data["facts"]["z"]) == ("Probing", 10377.7)
    assert wide.data["facts"]["z"] - sim.contact_height == pytest.approx(377.7)


def test_open_question_any_z_from_separation_in_the_probing_area_is_sent(engine):
    sim = connected(engine)
    _in_probing(sim)
    reply = execute(engine, "MoveChuckZ", z=99999)
    assert reply.ok, reply
    assert ("move_chuck_z", (99999.0,)) in sim.calls


# What goes to SENTIO, through the real shared driver and the real SENTIO library, over TCP to the fake SENTIO of
# test_timeout. sentio-prober-control 24.4.0 has a bug: `enable_chuck_site_overtravel` sends `enable_chuck_site_hover`.
# The shared driver calls `enable_chuck_overtravel`, which sends the overtravel command: these tests pin the exact text.


@pytest.fixture
def sentio(monkeypatch):
    pytest.importorskip("sentio_prober_control.Sentio.ProberSentio", reason="the real SENTIO library (pip install -r requirements.txt)")
    import test_timeout

    base = test_timeout.answer

    def answer(line):
        # move_chuck_z answers the height after the move; the library reads it as a float.
        if line.startswith("move_chuck_z "):
            return line.rsplit(",", 1)[1].strip()
        # The reads after a setting (the review of #423): contact, separation, overtravel distance, hover gap; and
        # hasHome, hasContact, overtravelActive, vacuumOn.
        if line == "get_chuck_site_heights Wafer":
            return "10050.0,200.0,20.0,0.0"
        if line == "get_chuck_site_status Wafer":
            return "1,1,1,0"
        return base(line)

    monkeypatch.setattr(test_timeout, "answer", answer)
    server = test_timeout.FakeSentio()
    yield server
    server.close()


WIRE = [
    ("MoveChuckZ", {"z": 9000}, ["move_chuck_z Z, 9000.0"]),
    (
        "MoveChuckSafePosition",
        {},
        ["move_chuck_work_area Offaxis", "move_chuck_xy C, 37500.0, 160000.0", "move_chuck_z Z, 10377.7"],
    ),
    # Each setting, then the read of what SENTIO has (the review of #423).
    ("SetContactHeight", {"contactHeight": 10050}, ["set_chuck_site_heights Wafer,Contact,10050.0", "get_chuck_site_heights Wafer"]),
    (
        "SetChuckOvertravel",
        {"overtravelGap": 20},
        [
            "enable_chuck_overtravel True",
            "set_chuck_overtravel_gap 20.0",
            "get_chuck_site_status Wafer",
            "get_chuck_site_heights Wafer",
        ],
    ),
    (
        "DisableOvertravel",
        {},
        ["set_chuck_overtravel_gap 0", "enable_chuck_overtravel True", "get_chuck_site_status Wafer", "get_chuck_site_heights Wafer"],
    ),
]
QUERIES = (
    "status:get_prop", "get_chuck_position_hint", "map:", "get_chuck_xy", "get_chuck_z", "get_project", "*LOCAL", "*RCS",
)


@pytest.mark.parametrize("command, params, lines", WIRE, ids=[w[0] for w in WIRE])
def test_the_exact_text_that_goes_to_sentio(sentio, log_file, command, params, lines):
    engine = Engine(Config(log=str(log_file), machine=sentio.machine))
    try:
        assert engine.execute(Request(command="Initialize")).ok
        sentio.wait_for("*LOCAL")
        start = len(sentio.lines)
        reply = engine.execute(Request(command=command, params=params))
        assert reply.ok, reply
        sentio.wait_for("*LOCAL", after=start)
        sent = [line for line in sentio.lines[start:] if not line.startswith(QUERIES)]
        assert sent == lines
        assert not any("hover" in line.lower() for line in sentio.lines)
    finally:
        engine.connection.close()


def test_the_bug_of_the_library_that_the_tool_does_not_use():
    """`SentioProber.enable_chuck_site_overtravel` sends the hover command (24.4.0). If a new version fixes it, update the
    facts of progress.md; the tool still uses `enable_chuck_overtravel` of the shared driver."""
    try:
        from sentio_prober_control.Sentio.ProberSentio import SentioProber
    except ImportError:
        pytest.skip("the real SENTIO library is not installed (pip install -r requirements.txt)")
    assert 'self.comm.send(f"enable_chuck_site_hover {site.toSentioAbbr()}, {stat}")' in inspect.getsource(
        SentioProber.enable_chuck_site_overtravel
    )
    assert 'self.comm.send(f"enable_chuck_overtravel {stat}")' in inspect.getsource(SentioProber.enable_chuck_overtravel)
    # The installed shared driver, found without importing it (as the simulator finds the die maps).
    import importlib.util
    from pathlib import Path

    spec = importlib.util.find_spec("svt_wp_core")
    if spec is None or not spec.submodule_search_locations:
        pytest.skip("the shared package is not installed (pip install -r requirements.txt)")
    folder = Path(list(spec.submodule_search_locations)[0])
    shared = (folder / "drivers" / "WPSentioProber.py").read_text(encoding="utf-8")
    assert "self.prober.enable_chuck_overtravel(overtravel)" in shared
    assert "enable_chuck_site_overtravel" not in shared


# Nothing is kept between requests (D10)


def test_nothing_of_a_request_is_kept_by_the_tool(engine):
    """After every command of #413: ToolState has only the connection, the module and the specs are as before (no height,
    overtravel or position kept anywhere), and SetContactHeight still needs its height."""
    sim = connected(engine)
    module_before = {key: value for key, value in vars(heights).items() if not key.startswith("__")}
    # A copy of every container of the module too: a value kept inside one would not change its identity.
    contents_before = {key: copy.deepcopy(value) for key, value in module_before.items() if isinstance(value, (dict, list, set))}
    specs_before = {name: REGISTRY[name] for name in HEIGHTS}
    _in_probing(sim)
    steps = [
        ("SetContactHeight", {"contactHeight": 10075}),
        ("SetChuckOvertravel", {"overtravelGap": 25}),
        ("MoveChuckZ", {"z": 9100}),
        ("MoveChuckSeparation", {}),
        ("DisableOvertravel", {}),
        ("MoveChuckSafePosition", {}),
    ]
    for command, params in steps:
        assert execute(engine, command, **params).ok, command
        only_the_connection(engine)
    module_after = {key: value for key, value in vars(heights).items() if not key.startswith("__")}
    assert module_after.keys() == module_before.keys()
    assert all(module_after[key] is module_before[key] for key in module_before)
    assert {key: module_after[key] for key in contents_before} == contents_before
    assert {name: REGISTRY[name] for name in HEIGHTS} == specs_before
    assert REGISTRY["SetContactHeight"].params["contactHeight"].required
    assert REGISTRY["SetContactHeight"].params["contactHeight"].default is None
    sim.move_chuck_wide()
    sim.calls.clear()
    assert execute(engine, "SetContactHeight").error["code"] == 400
    assert sim.calls == []


TWICE = [
    ("MoveChuckZ", {"z": 9000}, "off-axis"),
    ("MoveChuckSafePosition", {}, "off-axis"),
    ("SetContactHeight", {"contactHeight": 10050}, "probing"),
    ("SetChuckOvertravel", {"overtravelGap": 20}, "probing"),
    ("DisableOvertravel", {}, "probing"),
]


@pytest.mark.parametrize("command, params, where", TWICE, ids=[t[0] for t in TWICE])
def test_the_same_request_twice_sends_its_calls_twice(engine, command, params, where):
    """The tool does not skip a value that it set before: somebody may have changed it on SENTIO's own screen since,
    and the tool does not know what SENTIO has (D10)."""
    sim = connected(engine)
    if where == "probing":
        _in_probing(sim)
    assert execute(engine, command, **params).ok
    first = moves(sim)
    # A person on SENTIO's own screen, between the two requests.
    sim.contact_height, sim.overtravel_gap, sim.overtravel_enabled = 9990.0, 7.0, False
    sim.calls.clear()
    assert execute(engine, command, **params).ok
    assert first and moves(sim) == first


@pytest.mark.parametrize("command, params, where", TWICE, ids=[t[0] for t in TWICE])
@pytest.mark.parametrize("query", ["get_chuck_z", "get_project"])
def test_a_failed_read_of_the_facts_keeps_the_success(engine, command, params, where, query):
    """The rule of the facts (#408): the command has run; the failed query is in `facts.errors`."""
    sim = connected(engine)
    if where == "probing":
        _in_probing(sim)
    sim.fail_next(query, RuntimeError("no answer"))
    reply = execute(engine, command, **params)
    assert reply.ok, reply
    assert reply.data["facts"]["errors"] == [f"{query}: no answer"]
    assert sim.calls[-1] == ("local_mode", ())


def test_the_values_come_from_the_request_not_from_an_earlier_one(mock_config):
    """The same request after another history sends the same values: each comes from its own parameters."""
    fresh = Engine(mock_config)
    used = Engine(mock_config)
    try:
        for engine in (fresh, used):
            connected(engine)
        for command, params in [
            ("SetContactHeight", {"contactHeight": 12000}),
            ("SetChuckOvertravel", {"overtravelGap": 60}),
            ("MoveChuckZ", {"z": 12500}),
        ]:
            used.connection.simulator.move_chuck_wide()
            assert execute(used, command, **params).ok, command
            assert execute(used, "MoveChuckSeparation").ok
        requests = [
            ("SetContactHeight", {"contactHeight": 10010}),
            ("SetChuckOvertravel", {"overtravelGap": 15}),
            ("MoveChuckZ", {"z": 9000}),
        ]
        sent = []
        for engine in (fresh, used):
            sim = engine.connection.simulator
            calls = []
            for command, params in requests:
                sim.move_chuck_wide()
                sim.go_to_separation()
                sim.calls.clear()
                assert execute(engine, command, **params).ok, command
                calls.append(moves(sim))
            sent.append(calls)
        assert sent[0] == sent[1] == [
            [("set_contact_height", (10010.0,))],
            [("enable_overtravel", (True,)), ("set_overtravel", (15.0,))],
            [("move_chuck_z", (9000.0,))],
        ]
    finally:
        fresh.connection.close()
        used.connection.close()


# The same request in every mode (D10)

CASES = [
    ("MoveChuckZ", {"z": 9000}),
    ("MoveChuckSafePosition", {}),
    # In the off-axis area of a fresh simulator: the 400 of WPAgent, the same in every mode.
    ("SetContactHeight", {"contactHeight": 10050}),
    ("SetChuckOvertravel", {"overtravelGap": 20}),
    ("DisableOvertravel", {}),
]


def _words(params):
    return [f"{key}={value}" for key, value in params.items()]


@pytest.mark.parametrize("command, params", CASES, ids=[c for c, _ in CASES])
def test_call_run_and_serve_give_the_same_reply(tmp_path, log_file, serve_tool, command, params):
    config = write_config(tmp_path / "config.json", log_file)
    called = run_tool(["call", "--mock", "--config", str(config), command, *_words(params)], cwd=tmp_path)
    assert called.returncode in (0, 1), called.stderr
    from_call = json.loads(called.stdout.decode("utf-8"))

    steps = tmp_path / "steps.json"
    steps.write_text(json.dumps(["Initialize", {"command": command, "params": params}]), encoding="utf-8")
    ran = run_tool(["run", str(steps), "--mock", "--config", str(config)], cwd=tmp_path)
    assert ran.returncode in (0, 1), ran.stderr

    serve = serve_tool("--mock", config=config)
    serve.read()
    serve.read()
    assert serve.request({"id": "1", "command": "Initialize"})["status"] == "Success"
    serve.read()  # the status event of the connect
    serve.send({"id": "2", "command": command, "params": params})
    while "event" in (line := serve.read()):
        pass
    from_serve = {key: value for key, value in line.items() if key != "id"}
    serve.close_input()
    assert serve.wait() == 0
    assert from_call == from_serve, command
    text = ran.stdout.decode("utf-8", "replace")
    if from_serve["status"] == "Success":
        assert f"OK {from_serve['data']['message']}" in text
    else:
        assert from_serve["error"] == {"code": 400, "message": OFF_AXIS_TEXT}
        assert f"ERROR 400: {OFF_AXIS_TEXT}" in text


def test_run_refuses_a_contact_height_of_0_before_step_1(tmp_path, log_file):
    config = write_config(tmp_path / "config.json", log_file)
    flow = tmp_path / "flow.yaml"
    flow.write_text("- Initialize\n- MoveChuckWide\n- SetContactHeight contactHeight=0\n", encoding="utf-8")
    ran = run_tool(["run", str(flow), "--mock", "--config", str(config)], cwd=tmp_path)
    assert ran.returncode == 2
    assert "Invalid value for 'contactHeight': 0 is not above 0" in ran.stderr.decode("utf-8", "replace")
    assert "[1/" not in ran.stdout.decode("utf-8", "replace")
