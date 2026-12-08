"""The die move (#409): MoveChuckRowColumn, by col and row, or by a die label with its project.

Written new (D4) after `move_chuck_die` (`WPAgent/actions/WPTestingActions.py` lines 404-547, commit a862772f),
without the precise mode (step 2 of the plan). The tool remembers no open project (D10): a label is turned into
(col, row) by the die map of the request's `projectName` (`wptool.diemaps`), and SENTIO is asked whether that project
is the one it has open (`wptool.checks.project`), because SENTIO steps on the map of its open project.

The rules of the request (col and row together, or a label with its project, a label that the die map knows) are its
precheck (#410): they ask nothing of the machine, so the engine refuses a wrong request with 400 before the separation
check (also at contact), and `run` refuses a file with such a step before step 1.
"""

from __future__ import annotations

from wptool.checks.project import check_open_project
from wptool.commands.common import given
from wptool.diemaps import label_to_die
from wptool.facts import finish
from wptool.registry import CommandContext, Kind, Level, Param, command
from wptool.replies import bad_request


def die_request(
    col: int | None, row: int | None, label: str | None, projectName: str | None, quiet: bool = False
) -> tuple[int, int, str | None, str | None]:
    """(col, row, the label, the project) of a die move request, or `ToolError` 400. Asks nothing of the machine.

    A label is turned into (col, row) by the die map of `projectName` (`quiet`: without the line that the die maps
    print, for the precheck)."""
    die_label = given(label)  # an empty or blank label counts as not given (WPTestingActions.py line 465)
    project = given(projectName)
    if (col is None) != (row is None):
        # WPAgent ignores a lone col or row next to a label; the tool refuses it as a mistake of the caller.
        raise bad_request("col and row come together: give both, or a label")
    has_coordinates = col is not None
    if not has_coordinates and die_label is None:
        raise bad_request("Must provide either (col, row) or label parameter")
    if has_coordinates and die_label is not None:
        raise bad_request("Cannot provide both coordinates (col, row) and label. Choose one.")
    if die_label is not None:
        if project is None:
            raise bad_request(
                "A label needs projectName: the die map is the one of the project's wafer type, and the tool remembers no "
                "open project"
            )
        col, row = label_to_die(die_label, project, quiet=quiet)
    return col, row, die_label, project


def _precheck(col: int | None, row: int | None, label: str | None, projectName: str | None, subsite: int) -> None:
    die_request(col, row, label, projectName, quiet=True)


@command(
    name="MoveChuckRowColumn",
    summary=(
        "Move to a die: col and row, or a die label with projectName (the off-axis area first). The precise mode of "
        "WPAgent is not in the tool yet (step 2)"
    ),
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,
    params={
        "col": Param("integer", description="the column of the die (with row)"),
        "row": Param("integer", description="the row of the die (with col)"),
        "label": Param("string", description="a die label, alias or SVT serial number (with projectName), instead of col and row"),
        "projectName": Param(
            "string",
            # It is not sent to SENTIO (it is compared with SENTIO's answer), but a name that the tool could never
            # open (OpenProject refuses it) is refused here too.
            sentio_text=True,
            description=(
                "the project whose die map turns the label into col and row (its wafer type: the part before the first "
                "'_'); it must be the project that SENTIO has open"
            ),
        ),
        "subsite": Param("integer", default=0, description="kept in the reply; not sent to the machine (as WPAgent)"),
    },
    precheck=_precheck,
)
def move_chuck_row_column(
    ctx: CommandContext, col: int | None, row: int | None, label: str | None, projectName: str | None, subsite: int
) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 404-547 (a862772f), the normal mode: move_chuck_offaxis_area(),
    # go_to_die(col, row), the facts. The precheck has refused a wrong request before the engine's separation check;
    # the same rules run here again (they ask nothing of the machine), before any machine call of the command.
    col, row, die_label, project = die_request(col, row, label, projectName)
    machine = ctx.machine
    if project is not None:
        # SENTIO steps on the map of its open project: 409 when it is another one (with col and row too, when the
        # caller names the project).
        check_open_project(machine, project)
    machine.move_chuck_offaxis_area()  # every die move starts on the off-axis side (line 400)
    machine.go_to_die(col, row)  # the subsite is not sent (line 524)
    if die_label is not None:
        message = f"Moved to die '{die_label}' (col={col}, row={row})"
    else:
        message = f"Moved to die col={col}, row={row}"
    return finish(ctx, {"message": message, "die": {"col": col, "row": row, "subsite": subsite}})
