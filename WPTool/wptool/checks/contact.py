"""The contact check (D11): before every command whose spec has `to_contact=True` (MoveChuckContact). Nothing
switches it off.

1. `machine.get_current_working_area()`: the work area, the first part of SENTIO's position hint.
2. A contact only in an area of `CONTACT_AREAS`: today only `Probing`, the area after MoveChuckWide (the SENTIO
   driver sends `WorkArea.Probing`). Any other area: 409, and nothing moves.
3. An error of the query: 503, as for the separation check (the work area comes from SENTIO's position hint).

A contact in the off-axis area is never meant. The ITS3 script only warns when MoveChuckWide fails and sends
MoveChuckContact anyway (`its3_test_agent.py` lines 875-907): this check stops that contact. The run on WPMIT confirms
the area names; the simulator's `AREA_AFTER["move_chuck_wide"]` is the same value.

It checks the area only, not the height: MoveChuckContact moves in Z on purpose, so it has no separation check.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from wptool.checks.separation import ask_position
from wptool.replies import conflict

if TYPE_CHECKING:
    from wptool.driver import Machine

CONTACT_AREAS = frozenset({"Probing"})

ADVICE = "run MoveChuckWide first"


def check_contact(machine: Machine) -> None:
    """Raises `ToolError` 409 unless the chuck is in the probing area, 503 when the machine gives no answer."""
    area = ask_position(machine.get_current_working_area)
    if area not in CONTACT_AREAS:
        raise conflict(f"Contact only in the probing area (SENTIO reports '{area}'): {ADVICE}")
