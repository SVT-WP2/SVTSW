"""The steps of one test, the same for the two test types (`Sequence`: `RunSequence`, `SingleTest`: `RunTest`).

Today's script, for one chip: `set_daq.py` runs while the test system firmware is loaded; a step that needs the link
test firmware loads it just before its program; after the chip the test system firmware is loaded again. One test of
the tool keeps that order, without the restore (D11, D12 of #472):

1. The checks (the precheck, `documents.check_request`; a refusal means: nothing ran, no output folder), the files of
   a content form, the environment of the programs (`environment.load_environment`), the version of the tree.
2. **The clean-up of the tool is registered** (`safe_state.Cleanup`), before anything touches the setup. From here on
   the test "touched the setup": an end that is not normal runs the safe state.
3. **The FPGA, test system firmware** (`fpga.load_firmware`): loaded when the memory of the tool says that another
   firmware is loaded, or says nothing. Skipped when the setup configuration has `fpga: null`.
4. **The DAQ** (`daq.prepare_daq`): `set_daq.py`. Skipped when `daq.prepare` is false.
5. **The FPGA, link test firmware**: loaded when the test has `firmware: "linkTest"`. Skipped when `fpga` is null.
6. **The status file of the DAQ** is removed (`daq.remove_status_file`), when `daq.removeStatusFile` is true.
7. **The program** (`RunSequence` or `RunTest`), its output (`outcome.OutputReader`), and the outcome
   (`outcome.program_outcome`). When the test asks for it (`scopeCapture`), the scope capture starts right before the
   program, in a thread of its own (`scope/capture.py`); the clean-up tells it to stop and waits for it.

A step that fails ends the test with ERROR; the later steps do not run; the clean-up runs. An abort during a step ends
the program of that step (`run_program`): CANCELLED. The summary is filled as soon as each part is known, so that a
test that was cut off reports what it has.
"""

from __future__ import annotations

import json
from pathlib import Path, PurePosixPath

from svt_tool_kit import Aborted, ProgramError, run_program
from svt_tool_kit.engine import interruption
from svt_tool_kit.testtool import TestContext, TestResult

from its3tool.daq import prepare_daq, remove_status_file
from its3tool.documents import Kind, Plan, make_plan
from its3tool.environment import load_environment, mosaix_version
from its3tool.fpga import load_firmware
from its3tool.local import Settings
from its3tool.outcome import Outcome, OutputReader, StepFailed, program_outcome, record
from its3tool.programs import program_command
from its3tool.safe_state import NOT_NEEDED, Cleanup
from its3tool.scope.capture import Capture

TEST_SYSTEM_FILE = "test-system.json5"
# How long a test may take to end after an abort, its clean-up included: the stop of a program and the safe state (at
# most local.END_SECONDS_MAX, 120 s, together), the kit's waits after the two kills (5 s each, and 2 s each for the
# pipe), the wait of the progress interval (0.5 s), the stop of the safe state command (5 s, 5 s), the wait for the
# scope capture (at most scope.capture.ABNORMAL_WAIT_S, 30 s): about 174.5 s.
ABORT_GRACE_SECONDS = 180
# timeoutMinutes in seconds (a test of the time limit makes a minute shorter).
SECONDS_PER_MINUTE = 60


def run_test(ctx: TestContext, kind: Kind) -> TestResult:
    """One test of the test type `kind`: the steps above. Returns its outcome; raises `Aborted` on an abort."""
    settings: Settings = ctx.settings
    plan = make_plan(kind, ctx.test_config, ctx.setup_config, ctx.dut)
    ctx.summary.update({
        "program": plan.program,
        "description": plan.shown_description,
        "chip": plan.chip,
        "exitCode": None,
        "signal": None,
        "reportedResult": None,
        "resultFolder": None,
        "seconds": None,
        "stoppedWith": None,
        "stopSeconds": None,
        "versions": {"mosaixTest": None},
        "fpga": {"loaded": [], "now": None},
        "safeState": NOT_NEEDED,
        "scope": None,
    })

    # 1. The files of a content form, the environment of the programs, the version of the tree.
    test_system = plan.test_system if plan.test_system is not None else write_content(ctx, TEST_SYSTEM_FILE, plan.test_system_content)
    description = plan.description if plan.description is not None else write_content(ctx, kind.content_file, plan.description_content)
    ctx.check_abort()
    ctx.progress(message="setup.sh load: the environment of the test programs")
    try:
        environment = load_environment(ctx, settings)
    except StepFailed as e:
        return TestResult.error(str(e))
    ctx.check_abort()
    ctx.summary["versions"] = {"mosaixTest": mosaix_version(ctx, settings)}

    # 2. The clean-up, before anything touches the setup.
    cleanup = Cleanup(ctx, settings, environment)
    ctx.on_cleanup(cleanup.run)
    try:
        # 3. The FPGA, test system firmware.
        if plan.fpga is not None:
            load_firmware(ctx, settings, plan, environment, "testSystem")
        # 4. The DAQ, while the test system firmware is loaded.
        if plan.daq_prepare:
            prepare_daq(ctx, settings, plan, test_system, environment)
        # 5. The FPGA, link test firmware.
        if plan.fpga is not None and plan.firmware == "linkTest":
            load_firmware(ctx, settings, plan, environment, "linkTest")
        # 6. The status file of the DAQ.
        if plan.remove_status_file:
            ctx.check_abort()
            remove_status_file(ctx, settings)
    except StepFailed as e:
        return TestResult.error(str(e))

    # 7. The program, its output, the outcome; the scope capture next to it, when the test asks for it.
    ctx.check_abort()
    try:
        program_environment = environment
        if plan.scope is not None:
            cleanup.capture = Capture(ctx, plan.scope, plan.chip, dry_run=plan.scope.dry_run or settings.mock,
                                      files_in_output=settings.scope_files_in_output)
            program_environment = cleanup.capture.start(environment)
        ctx.progress(message=f"{plan.program} {description_name(plan)} on {plan.chip}")
        outcome = run_the_program(ctx, settings, plan, program_command(settings, plan, description, test_system), program_environment)
    except BaseException as e:
        # Ctrl+C or a signal to the tool: the clean-up does not wait for the capture, the tool must end.
        cleanup.cut = interruption(e) is not None
        raise
    cleanup.normal_end = outcome.normal
    return outcome.result


def run_the_program(ctx: TestContext, settings: Settings, plan: Plan, words: list[str], environment: dict[str, str]) -> Outcome:
    """Step 7: the program, its output, the outcome."""
    reader = OutputReader(ctx, ctx.output_dir / f"{plan.program}.log")
    try:
        result = run_program(
            ctx,
            words,
            cwd=settings.mosaix_root,
            env=environment,
            on_line=reader.on_line,
            timeout_seconds=plan.timeout_minutes * SECONDS_PER_MINUTE,
            interrupt_seconds=settings.interrupt_seconds,
            terminate_seconds=settings.terminate_seconds,
            name=plan.program,
        )
    except ProgramError as e:
        return Outcome(TestResult.error(str(e)), False)
    except Aborted as e:
        # How the tool stopped it, for the summary of the cancelled test.
        record(ctx.summary, getattr(e, "result", None))
        raise
    finally:
        reader.close()
    record(ctx.summary, result)
    return program_outcome(plan.program, result, reader.reported, description_name(plan), plan.chip, plan.timeout_minutes,
                           plan.kind.exit_code_zero_is_success)


def write_content(ctx: TestContext, name: str, content: dict) -> str:
    """A description given as content (D9): written into the output folder as JSON (JSON is JSON5), and given to the
    program by its absolute path."""
    path: Path = ctx.output_dir / name
    with open(path, "w", encoding="utf-8", newline="") as file:
        file.write(json.dumps(content, ensure_ascii=False, indent=2) + "\n")
    return str(path)


def description_name(plan: Plan) -> str:
    """The file name of the sequence or the test without its ending: `wafer_tile_seq`; `sequence` or `test` for a
    content form."""
    path = PurePosixPath(plan.description if plan.description is not None else plan.kind.content_file)
    return path.name.removesuffix(path.suffix)
