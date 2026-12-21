"""The DAQ of the setup: `set_daq.py` before the test, and its status file removed before the program (D12 of #472).

- `<python> utility_scripts/set_daq.py <testSystem> -s <power.daqProfile>`, the command of today's script (its
  `run_set_daq`), in the tree as its working folder, with the environment of the programs, a time limit of 600 s and
  the stop times of the local file; its output goes into `set_daq.log`. It runs while the test system firmware is
  loaded, as today.
- The status file: `<mosaixRoot>/<daqStatusFile>` of the local file (default `.daq_status.json`, the name of today).
  A document of the database says whether (`daq.removeStatusFile`), never which file: the tree is the one that the
  measurements of today use. A file that is not there is fine; a removal that fails is a WARNING, as today (its
  `_remove_daq_status_file`), and the test goes on.
"""

from __future__ import annotations

import os

from svt_tool_kit import ProgramError, run_program
from svt_tool_kit.testtool import TestContext

from its3tool.documents import Plan
from its3tool.local import Settings
from its3tool.outcome import StepFailed, how_it_ended
from its3tool.programs import set_daq_command

PROGRAM = "set_daq.py"
LOG_FILE = "set_daq.log"
TIMEOUT_S = 600


def prepare_daq(ctx: TestContext, settings: Settings, plan: Plan, test_system: str, environment: dict[str, str]) -> None:
    """Run set_daq.py. `test_system`: the tree path of the description of the test system, or the absolute path of its
    content file. Raises `StepFailed` (the test is an ERROR), `Aborted`."""
    ctx.check_abort()
    ctx.progress(message="Preparing the DAQ")
    try:
        result = run_program(
            ctx,
            set_daq_command(settings, test_system, plan.daq_profile),
            cwd=settings.mosaix_root,
            env=environment,
            output_file=LOG_FILE,
            timeout_seconds=TIMEOUT_S,
            interrupt_seconds=settings.interrupt_seconds,
            terminate_seconds=settings.terminate_seconds,
            name=PROGRAM,
        )
    except ProgramError as e:
        raise StepFailed(f"The DAQ could not be prepared: {e}") from None
    if result.ended_by == "timeout":
        raise StepFailed(f"The DAQ could not be prepared ({PROGRAM} ran longer than {TIMEOUT_S} s and was ended): see {LOG_FILE}")
    if result.exit_code != 0:
        raise StepFailed(f"The DAQ could not be prepared ({PROGRAM}, {how_it_ended(result)}): see {LOG_FILE}")


def remove_status_file(ctx: TestContext, settings: Settings) -> None:
    """Remove the status file of the DAQ. Never fails the test: a removal that fails is a WARNING."""
    path = settings.mosaix_root / settings.daq_status_file
    try:
        os.unlink(path)
    except FileNotFoundError:
        ctx.log.info("The status file of the DAQ is not there: %s", path)
        return
    except OSError as e:
        ctx.log.warning("The status file of the DAQ %s cannot be removed (%s): the test goes on", path, e.strerror or e)
        return
    ctx.log.info("Removed the status file of the DAQ: %s", path)
