"""The commands of the project, the alignment and PTPA (#409): OpenProject, InitProbing, AlignWafer, FindHome,
AutoFocus, SetPTPA, RunPTPA.

Written new (D4): the machine calls of the WPAgent handler, in its order (`WPAgent/actions/WPTestingActions.py`,
commit a862772f), without the agent's checks, the DB and the globals. Then the machine facts (`finish`). The tool
remembers no project and no height (D10): what a command needs is its parameter, and what it reads goes into its reply.
None of them calls `local_mode()`: the engine gives the machine back after the request (D16).
"""

from __future__ import annotations

from typing import Callable

from wptool.checks import orientation
from wptool.commands.common import ORIENTATION_PARAMS, correction, project_name, raise_interruption, reading
from wptool.facts import finish
from wptool.registry import CommandContext, Kind, Level, Param, command
from wptool.replies import ToolError, failed

NOT_CHECKED = " (orientation not checked)"


def _open_project_precheck(projectName: str, waferOrientation: str | None, probeCardOrientation: str | None) -> None:
    # The rules of the request that ask nothing of the machine (#410): an empty name, the orientation check.
    orientation.check(project_name(projectName), waferOrientation, probeCardOrientation, quiet=True)


@command(
    name="OpenProject",
    summary="Open a SENTIO project (SENTIO restores its heights); with both orientations, the orientation check first",
    kind=Kind.MACHINE,
    level=Level.USER,
    moves_chuck=True,  # a guard: it does not move the chuck, SENTIO loads the project's settings (the review of #423)
    params={
        "projectName": Param("string", required=True, sentio_text=True, description="the name of the SENTIO project"),
        **ORIENTATION_PARAMS,
    },
    precheck=_open_project_precheck,
)
def open_project(ctx: CommandContext, projectName: str, waferOrientation: str | None, probeCardOrientation: str | None) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 1179-1225 (a862772f): open_project, get_contact_height, the facts.
    # No DB: no project id. The contact height is reported, not kept. The precheck has run the same checks before the
    # separation check of the engine (#410).
    project = project_name(projectName)
    checked = orientation.check(project, waferOrientation, probeCardOrientation)
    machine = ctx.machine
    machine.open_project(project)
    contact_height = machine.get_contact_height()
    message = f"Opened project: {project}" + ("" if checked else NOT_CHECKED)
    return finish(
        ctx,
        {"message": message, "projectName": project, "orientationChecked": checked, "contactHeight": contact_height},
    )


def _init_probing_precheck(
    projectName: str,
    alignmentProject: str,
    align_die_col: int,
    align_die_row: int,
    waferOrientation: str | None,
    probeCardOrientation: str | None,
) -> None:
    # The rules of the request that ask nothing of the machine (#410): empty names, the orientation check.
    project = project_name(projectName)
    project_name(alignmentProject, "alignmentProject")
    orientation.check(project, waferOrientation, probeCardOrientation, quiet=True)


@command(
    name="InitProbing",
    summary=(
        "Prepare the probing: separation, open the project, off-axis area, center, auto focus, align the wafer (on "
        "the alignment project), find home"
    ),
    kind=Kind.MACHINE,
    level=Level.USER,
    long=True,
    params={
        "projectName": Param("string", required=True, sentio_text=True, description="the project of the measurement"),
        "alignmentProject": Param(
            "string",
            required=True,
            sentio_text=True,
            description="the project to align with (the same name when the project aligns on itself)",
        ),
        "align_die_col": Param("integer", default=-1, description="the column of the die to align on"),
        "align_die_row": Param("integer", default=1, description="the row of the die to align on"),
        **ORIENTATION_PARAMS,
    },
    precheck=_init_probing_precheck,
)
def init_probing(
    ctx: CommandContext,
    projectName: str,
    alignmentProject: str,
    align_die_col: int,
    align_die_row: int,
    waferOrientation: str | None,
    probeCardOrientation: str | None,
) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 705-831 (a862772f), without the DB and the ASIC family: the project and
    # the alignment project are parameters (D10). It needs no earlier OpenProject: it opens projectName itself right
    # after the separation, so that the off-axis move, the centering and the focus run with that project's heights,
    # as in WPAgent, which requires the project to be open already (lines 726-730).
    # No separation check: its first call is go_to_separation().
    project = project_name(projectName)
    alignment = project_name(alignmentProject, "alignmentProject")
    # The orientation of the user's project only, as WPAgent: the alignment project is opened only to align.
    checked = orientation.check(project, waferOrientation, probeCardOrientation)
    machine = ctx.machine
    col, row = align_die_col, align_die_row
    switched = alignment.lower() != project.lower()  # as WPAgent, line 762

    # (what, the call, whether it opens the alignment project)
    steps: list[tuple[str, Callable[[], object], bool]] = [
        ("Go to separation", machine.go_to_separation, False),
        (f"Open project {project}", lambda: machine.open_project(project), False),
        ("Move to the off-axis area", machine.move_chuck_offaxis_area, False),
        ("Move to the center", machine.move_chuck_center, False),
        ("Auto focus", machine.auto_focus, False),
    ]
    if switched:
        steps.append((f"Open the alignment project {alignment}", lambda: machine.open_project(alignment), True))
    steps.append((f"Align the wafer on die col={col}, row={row}", lambda: machine.align_wafer(col, row, 0), False))
    reopen_step = len(steps) + 1  # only when the alignment project was opened
    home_step = reopen_step + 1 if switched else reopen_step
    total = home_step

    def progress(step: int, what: str) -> None:
        ctx.events.progress({"step": step, "of": total, "what": what})

    # Lines 768-797: the moves, the focus and the alignment; on a failure, the user's project is opened again when the
    # alignment project was opened (or its open was tried), and home is found only when nothing failed before.
    # (step number, what, the text of the error), in the order they failed.
    failures: list[tuple[int, str, str]] = []
    align_failed = reopen_failed = False
    switch_attempted = False
    for number, (what, run, opens_alignment) in enumerate(steps, start=1):
        # Set before the open, as WPAgent (line 775): a failed open of the alignment project opens the project again.
        switch_attempted = switch_attempted or opens_alignment
        progress(number, what)
        try:
            run()
        except Exception as e:
            failures.append((number, what, _step_error(e)))
            align_failed = True
            break
    if switch_attempted:
        what = f"Open project {project} again"
        progress(reopen_step, what)
        try:
            machine.open_project(project)
        except Exception as e:
            failures.append((reopen_step, what, _step_error(e)))
            reopen_failed = True
    if not align_failed and not reopen_failed:
        progress(home_step, "Find home")
        try:
            machine.find_home()
        except Exception as e:
            failures.append((home_step, "Find home", _step_error(e)))

    if failures:
        # Lines 799-812, with "the user's project" = projectName: every failed step, by its number.
        message = ". ".join(f"InitProbing failed at step {number} of {total} ({what}): {text}" for number, what, text in failures)
        if reopen_failed:
            message += f". The prober may still have '{alignment}' open."
        raise failed(message)

    # Lines 820-826, without the ASIC family.
    message = "Initialization complete"
    if switched:
        message += f". Alignment was done with project '{alignment}'; project '{project}' is open again."
    if not checked:
        message += NOT_CHECKED
    return finish(
        ctx,
        {
            "message": message,
            "projectName": project,
            "alignmentProject": alignment,
            "alignDie": {"col": col, "row": row},
            "orientationChecked": checked,
        },
    )


def _step_error(error: Exception) -> str:
    """The text of a failed step of InitProbing. Ctrl+C or a signal behind it, and a SENTIO that did not answer in time
    (503: the layer sends nothing more), end the command at once."""
    raise_interruption(error)
    if isinstance(error, ToolError):
        raise error
    return str(error) or type(error).__name__


@command(
    name="AlignWafer",
    summary="Align the wafer on a die (SENTIO steps to the die, then aligns)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
    long=True,
    params={
        "align_die_col": Param("integer", required=True, description="the column of the die to align on"),
        "align_die_row": Param("integer", required=True, description="the row of the die to align on"),
        "subsite": Param("integer", default=0),
    },
)
def align_wafer(ctx: CommandContext, align_die_col: int, align_die_row: int, subsite: int) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 894-936 (a862772f): align_wafer, the facts.
    ctx.machine.align_wafer(align_die_col, align_die_row, subsite)
    message = f"Wafer aligned using die at Col {align_die_col}, Row {align_die_row}, Subsite {subsite}"
    return finish(ctx, {"message": message})


@command(
    name="FindHome",
    summary="Find the home position with the vision (reports X, Y and the contact height before and after)",
    kind=Kind.MACHINE,
    level=Level.DEVELOPER,
    moves_chuck=True,
    long=True,
)
def find_home(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 834-891 (a862772f): the readings before, find_home, the readings
    # after, the facts.
    machine = ctx.machine
    before = reading(machine)
    machine.find_home()
    after = reading(machine)
    change = correction(before, after)
    message = (
        f"Found home position | before: x={before['x']:.2f}, y={before['y']:.2f}, z={before['contactHeight']:.2f} | "
        f"after: x={after['x']:.2f}, y={after['y']:.2f}, z={after['contactHeight']:.2f} | "
        f"correction: dx={change['dx']:.2f}, dy={change['dy']:.2f}, dz={change['dz']:.2f}"
    )
    return finish(ctx, {"message": message, "before": before, "after": after, "correction": change})


@command(
    name="AutoFocus",
    summary="Auto focus at the current position: SENTIO moves the microscope, not the chuck (reports the focus height)",
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,  # a guard: it moves the microscope, not the chuck (the review of #423)
)
def auto_focus(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 939-966 (a862772f): auto_focus, the facts.
    focus = ctx.machine.auto_focus()
    return finish(ctx, {"message": "Auto-focus command successfully executed", "focus": focus})


@command(
    name="SetPTPA",
    summary="Switch PTPA (probe tip to pad alignment) on or off",
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,  # a guard: it does not move the chuck (the review of #423)
    params={"enable": Param("boolean", required=True, description="true: on, false: off")},
)
def set_ptpa(ctx: CommandContext, enable: bool) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 612-640 (a862772f): set_ptpa, the facts. The reply says what was sent:
    # SENTIO cannot be asked whether PTPA is on (sentio-prober-control 24.4.0 has no query for it); SENTIO's refusal
    # is the 500 (the library's send_cmd raises on an error answer).
    ctx.machine.set_ptpa(enable)
    return finish(ctx, {"message": f"PTPA {'enabled' if enable else 'disabled'}"})


@command(
    name="RunPTPA",
    summary="Run PTPA (probe tip to pad alignment; minutes); reports X, Y and the contact height before and after",
    kind=Kind.MACHINE,
    level=Level.EXPERT,
    moves_chuck=True,
    long=True,
)
def run_ptpa(ctx: CommandContext) -> dict:
    # WPAgent/actions/WPTestingActions.py lines 643-702 (a862772f): the readings before, run_ptpa, the readings after
    # (WPAgent sends local_mode() before them; the tool gives the machine back after the request, D16), the facts.
    machine = ctx.machine
    before = reading(machine)
    machine.run_ptpa()
    after = reading(machine)
    change = correction(before, after)
    message = (
        f"PTPA executed | before: x={before['x']:.2f}, y={before['y']:.2f}, contact_height={before['contactHeight']:.2f} | "
        f"after: x={after['x']:.2f}, y={after['y']:.2f}, contact_height={after['contactHeight']:.2f} | "
        f"correction: dx={change['dx']:.2f}, dy={change['dy']:.2f}, d_contact_height={change['dz']:.2f}"
    )
    return finish(ctx, {"message": message, "before": before, "after": after, "correction": change})
