"""The FPGA of the setup: a firmware is loaded with `program_mts.py`, when the memory of the tool says that another one
is loaded, or says nothing (D11 of #472).

`./program_mts.py <fpga.programSetup> <firmwareDir>/<file> [--no-spi]`, the command of today's script (its
`_program_fpga`), with the working folder `fpgaProgramDir`, the environment of the programs, a time limit of 600 s
and the stop times of the local file; its output goes into `program_mts.log` (two loads of one test: both, in order).

The summary of the test has `fpga: {loaded: [<the files loaded in this test, in order>], now: <the file that is loaded
now, or null when not known>}`. The memory: `memory.py`.
"""

from __future__ import annotations

from svt_tool_kit import ProgramError, run_program
from svt_tool_kit.testtool import TestContext

from its3tool.documents import Plan
from its3tool.local import Settings
from its3tool.memory import FpgaMemory
from its3tool.outcome import StepFailed, how_it_ended
from its3tool.programs import PROGRAM_MTS, program_mts_command

LOG_FILE = "program_mts.log"
TIMEOUT_S = 600


def load_firmware(ctx: TestContext, settings: Settings, plan: Plan, environment: dict[str, str], firmware: str) -> None:
    """Load the firmware `firmware` (`testSystem` or `linkTest`) of the setup configuration, unless the memory says that
    it is loaded and `fpga.alwaysProgram` is false. Raises `StepFailed` (the test is an ERROR), `Aborted`."""
    fpga = plan.fpga
    file = fpga.file(firmware)
    state = ctx.summary["fpga"]
    memory = FpgaMemory(settings.state_dir, ctx.log)
    wanted = memory.wanted(settings.firmware_dir, file, fpga)
    if not fpga.always_program and memory.says(wanted):
        ctx.log.info("The FPGA has %s (the memory of the tool, %s): it is not programmed again", file, memory.path)
        state["now"] = file
        return
    if memory.path is None:
        ctx.log.info("No memory of the FPGA (no stateDir, or --mock): the tool loads the firmware in every test")
    ctx.check_abort()
    ctx.progress(message=f"Programming the FPGA: {file}")
    # From here until a load that worked, what is loaded is not known: also for the next test.
    state["now"] = None
    memory.forget()
    try:
        result = run_program(
            ctx,
            program_mts_command(settings, fpga, file),
            cwd=settings.fpga_program_dir,
            env=environment,
            output_file=LOG_FILE,
            timeout_seconds=TIMEOUT_S,
            interrupt_seconds=settings.interrupt_seconds,
            terminate_seconds=settings.terminate_seconds,
            name=PROGRAM_MTS,
        )
    except ProgramError as e:
        raise StepFailed(f"The FPGA could not be programmed with {file}: {e}") from None
    if result.ended_by == "timeout":
        raise StepFailed(f"The FPGA could not be programmed with {file} ({PROGRAM_MTS} ran longer than {TIMEOUT_S} s and was "
                         f"ended): see {LOG_FILE}")
    if result.exit_code != 0:
        raise StepFailed(f"The FPGA could not be programmed with {file} ({how_it_ended(result)}): see {LOG_FILE}")
    state["loaded"].append(file)
    state["now"] = file
    memory.remember(wanted)
