"""The thinned ITS3 run (the configs `thinned`, `thinned_impedance`) through the engine on the simulator: the short init
of the script (`its3_test_agent.py` lines 531-544: OpenProject of the thinned SEG project, MoveChuckOffAxis), then one
SEG chip as in step 4.9 of the ITS3 order with the thinned project. The project is SEG already, so there is no switch.
Every reply is Success.
"""

from its3_steps import CLEANUP, THINNED, chip, run_order


def test_the_thinned_order_runs_on_the_simulator(mock_engine):
    sim = mock_engine.connection.simulator
    # SEG0 of ITS3TestAgent/run_list_L2_thinned.csv.
    order = (
        [("Initialize", {}), ("OpenProject", {"projectName": THINNED}), ("MoveChuckOffAxis", {})]
        + chip(THINNED, {"col": 0, "row": 2})
        + CLEANUP
    )
    replies = run_order(mock_engine, order)
    assert [command for command, _, _ in replies] == [command for command, _ in order]
    contact = next(reply for command, _, reply in replies if command == "MoveChuckContact")
    assert contact.data["facts"]["chuckZPositionState"] == "In Contact"
    assert contact.data["facts"]["projectName"] == THINNED
    assert contact.data["facts"]["waferMapDiePosition"] == {"colIndex": 0, "rowIndex": 2}
    assert sim.calls[-2:] == [("local_mode", ()), ("disconnect", ())]
