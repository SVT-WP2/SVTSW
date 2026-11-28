"""The project check of a die move (D15, #409): the project of the request must be the one that SENTIO has open.

SENTIO steps on the wafer map of its open project. A die move whose `projectName` (the project whose die map turned the
label into col and row) is not that project would go to another die than the one the caller means. So
MoveChuckRowColumn with a `projectName` asks SENTIO (`machine.get_project()`, the library's `get_project Name`) right
before it moves, and refuses with 409 when they differ. Nothing is remembered: the project of the request is compared
with what SENTIO reports at that moment (D10).

The names are compared without their case and spaces around them (Windows file names have no case, and SENTIO opens a
project by its file name), and a `.trex` at the end of SENTIO's answer is dropped (the extension of a SENTIO project
file). In what form SENTIO gives the name is to be seen on WPMIT; a form that does not match is refused (409), never
taken as a match.

An error of the query is 500 (`Cannot read the open project from SENTIO`), and nothing moves; a SENTIO that did not
answer in time is the 503 of the driver layer.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from wptool.replies import ToolError, conflict, failed

if TYPE_CHECKING:
    from wptool.driver import Machine

PROJECT_EXTENSION = ".trex"


def same_project(reported: str, given: str) -> bool:
    """True when SENTIO's answer `reported` names the project `given`."""
    name = reported.strip()
    if name.lower().endswith(PROJECT_EXTENSION):
        name = name[: -len(PROJECT_EXTENSION)]
    return name.strip().casefold() == given.strip().casefold()


def check_open_project(machine: Machine, project_name: str) -> str:
    """Raises `ToolError` 409 unless SENTIO has `project_name` open; 500 when the query fails. Returns SENTIO's answer."""
    try:
        reported = machine.get_project()
    except ToolError:
        raise
    except Exception as e:
        raise failed(f"Cannot read the open project from SENTIO: {str(e) or type(e).__name__}") from None
    if not same_project(reported, project_name):
        raise conflict(f"projectName '{project_name}' is not the open project '{reported}': open it first (OpenProject)")
    return reported
