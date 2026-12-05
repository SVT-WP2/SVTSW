"""The contact check (D11, #409): MoveChuckContact only in the probing area, the area after MoveChuckWide. Nothing
switches it off."""

import pytest

from machine_steps import FACT_CALLS, connected, execute, moves, names
from wptool.checks.contact import CONTACT_AREAS, check_contact
from wptool.driver import Machine
from wptool.registry import Kind
from wptool.replies import ToolError
from wptool.simulator import AREA_AFTER, SimulatedProber

OFF_AXIS_TEXT = "Contact only in the probing area (SENTIO reports 'OffAxisCamera'): run MoveChuckWide first"


@pytest.fixture
def engine(mock_engine):
    return mock_engine


def test_the_area_is_the_one_after_move_chuck_wide():
    # The run on WPMIT confirms it; the simulator uses the same value.
    assert CONTACT_AREAS == {"Probing"} == {AREA_AFTER["move_chuck_wide"]}


def test_contact_in_the_off_axis_area_is_409_and_nothing_moves(engine):
    sim = connected(engine)
    assert sim.area == "OffAxisCamera"
    reply = execute(engine, "MoveChuckContact")
    assert reply.error == {"code": 409, "message": OFF_AXIS_TEXT}
    # Only the query of the area, the alive check after a failed request (#426: it sends nothing), then the machine is
    # given back.
    assert names(sim) == ["get_current_working_area", "is_alive", "local_mode"]
    assert not sim.at_contact


def test_after_move_chuck_wide_it_runs(engine):
    sim = connected(engine)
    assert execute(engine, "MoveChuckWide").ok
    sim.calls.clear()
    reply = execute(engine, "MoveChuckContact")
    assert reply.ok, reply
    assert reply.data["message"] == "Probe station is in contact"
    assert names(sim) == ["get_current_working_area", "go_to_contact"] + FACT_CALLS + ["local_mode"]
    assert reply.data["facts"]["chuckZPositionState"] == "In Contact"
    assert reply.data["facts"]["currentWorkingArea"] == "Probing"


def test_after_move_chuck_off_axis_it_is_refused_again(engine):
    sim = connected(engine)
    execute(engine, "MoveChuckWide")
    execute(engine, "MoveChuckOffAxis")
    sim.calls.clear()
    assert execute(engine, "MoveChuckContact").error["code"] == 409
    assert moves(sim) == []


# The driver layer strips the spaces around the area (#408); the case is not changed.
@pytest.mark.parametrize("area", ["OffAxisCamera", "FrontLoad", "SideLoad", "probing", "PROBING", "OffAxis", "Probing2", ""])
def test_every_other_area_is_refused(engine, area):
    sim = connected(engine)
    sim.area = area
    reply = execute(engine, "MoveChuckContact")
    assert reply.error["code"] == 409, area
    assert moves(sim) == []


def test_it_asks_the_machine_each_time(engine):
    sim = connected(engine)
    sim.area = "Probing"  # somebody moved the chuck on SENTIO's own screen
    assert execute(engine, "MoveChuckContact").ok
    execute(engine, "MoveChuckSeparation")
    sim.area = "OffAxisCamera"
    assert execute(engine, "MoveChuckContact").error["code"] == 409


def test_an_error_of_the_area_query_is_503_and_nothing_moves(engine):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.calls.clear()
    sim.fail_next("get_current_working_area", RuntimeError("no hint"))
    reply = execute(engine, "MoveChuckContact")
    assert reply.error == {"code": 503, "message": "No answer from the machine to the position query: no hint"}
    assert names(sim) == ["get_current_working_area", "is_alive", "local_mode"]


def test_no_separation_check_before_it(engine):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    # At contact already, in Probing: the separation check would refuse it; it moves in Z on purpose.
    assert execute(engine, "MoveChuckContact").ok
    assert names(sim)[:2] == ["get_current_working_area", "go_to_contact"]


def test_without_a_connection_it_is_503(engine):
    reply = execute(engine, "MoveChuckContact")
    assert reply.error["code"] == 503
    assert engine.connection.simulator.calls == []


def test_check_contact_alone():
    sim = SimulatedProber()
    machine = Machine(sim.link(), "mock:0")
    with pytest.raises(ToolError) as caught:
        check_contact(machine)
    assert caught.value.code == 409 and caught.value.message == OFF_AXIS_TEXT
    sim.move_chuck_wide()
    check_contact(machine)


def test_a_command_that_goes_to_contact_needs_a_connection(temp_command):
    with pytest.raises(ValueError, match="goes to contact needs a connection"):

        @temp_command("_ContactNoConnection", kind=Kind.MACHINE, needs_connection=False, to_contact=True)
        def contact(ctx):
            return {}


def test_only_move_chuck_contact_goes_to_contact():
    from wptool.registry import REGISTRY

    assert sorted(name for name, spec in REGISTRY.items() if spec.to_contact) == ["MoveChuckContact"]
    assert REGISTRY["MoveChuckContact"].moves_chuck is False
