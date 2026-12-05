"""Helpers of the tests of the machine commands of #409: the projects, the machine calls, a fresh machine state.

Not a test file: the test files import it, as `fake_sentio`.
"""

from __future__ import annotations

import dataclasses

from wptool.engine import Engine, Request
from wptool.replies import Reply
from wptool.simulator import SimulatedProber
from wptool.state import ToolState

# The ER2 projects of today (WPAgent/configs/WPInitProbingConfig.json: both ASIC families align on BAM).
BAM = "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
SEG = "ER2_MOSAIX_Vertical_V0_NotchW_ArrowW"
ER2B_BAM = "ER2B_Pad_babyMOSAIX_Vertical_V0_NotchW_ArrowW"

# The queries of the machine facts, in their order (wptool.facts).
FACT_CALLS = [
    "get_current_index",
    "get_dies_number",
    "get_chuck_position",
    "get_current_working_area",
    "get_chuck_xy",
    "get_chuck_z",
    "get_project",
]
# The separation check at the start of the simulator (In Default: it also asks the work area, OffAxisCamera).
SEPARATION_OFF_AXIS = ["get_chuck_position", "get_current_working_area"]
# The separation check In Separation: the hint alone decides.
SEPARATION_PROBING = ["get_chuck_position"]


def names(sim: SimulatedProber) -> list[str]:
    return [name for name, _ in sim.calls]


def moves(sim: SimulatedProber) -> list[tuple[str, tuple]]:
    """The calls that move something: every call but the queries and local_mode."""
    queries = set(FACT_CALLS) | {"get_contact_height", "get_overtravel_active", "get_overtravel", "is_alive", "local_mode"}
    return [call for call in sim.calls if call[0] not in queries]


def execute(engine: Engine, command: str, **params) -> Reply:
    return engine.execute(Request(command=command, params=params))


def connected(engine: Engine) -> SimulatedProber:
    """Initialize on the simulator, then a clean list of calls."""
    reply = execute(engine, "Initialize")
    assert reply.ok, reply
    sim = engine.connection.simulator
    sim.calls.clear()
    return sim


# The machine's own state in the simulator: what a real machine keeps while the tool's requests come and go.
_NOT_STATE = {"calls", "links", "_fail", "local_mode_calls"}


def machine_state(sim: SimulatedProber) -> dict:
    return {key: value for key, value in vars(sim).items() if key not in _NOT_STATE}


def set_machine_state(sim: SimulatedProber, state: dict) -> None:
    """Put the machine back into `state` (as a person on SENTIO's own screen could)."""
    for key, value in state.items():
        setattr(sim, key, value)


def expected_facts(sim: SimulatedProber) -> dict:
    """The machine facts as the simulator reports them now."""
    return {
        "waferMapDiePosition": {"colIndex": sim.col, "rowIndex": sim.row},
        "dieIndex": sim.die_index(sim.col, sim.row),
        "totalDiesNumber": sim.dies_number(),
        "chuckZPositionState": sim._hint(),
        "currentWorkingArea": sim.area.removesuffix("Camera"),
        "cameraMountPoint": sim.area,
        "x": sim.x,
        "y": sim.y,
        "z": sim.z,
        "projectName": sim.project or "",
        "errors": [],
    }


def without_facts(reply: Reply) -> dict:
    assert reply.ok, reply
    return {key: value for key, value in reply.data.items() if key != "facts"}


def only_the_connection(engine: Engine) -> None:
    """ToolState has only the connection (D10)."""
    assert [field.name for field in dataclasses.fields(ToolState)] == ["machine", "proberConnected"]
    assert not hasattr(engine.state, "__dict__")
    assert set(engine.state.snapshot()) == {"machine", "proberConnected"}
