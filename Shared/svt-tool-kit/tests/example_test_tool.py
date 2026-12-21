"""A test tool made with the kit, for the tests of the test profile `test/0.1`: test types made for these tests.

Run it as any tool: `python tests/example_test_tool.py <mode> ...` (describe, shell, run FILE, serve, call ...).

- `Sweep` is the test type of the example of the contract: a voltage sweep with its two configurations.
- `Loop` waits at each point with `ctx.sleep`, an abort point; `NoAbort` never looks at the abort.
- `Echo` returns what it got. `Result`, `Crash`, `WrongReturn`, `Interrupt`, `CtrlC`, `RemoveOutput`, `BadSummary`
  and `Cleanups` make each row of the outcome table. `Progress` calls `ctx.progress` many times.
- `Program` runs a program with `run_program`, and another one in its clean-up (the step that makes a setup safe).
- Two plain commands: `_Wait` (not interruptible) and `_Count` (interruptible, lets `Aborted` out).

What the test functions and their clean-up did is logged (`Cleanup: ...`, on the error output of a child process) and
kept in `CALLS` (for a test in this process; the tests empty it before each test).
"""

from __future__ import annotations

import _thread
import copy
import dataclasses
import logging
import os
import shutil
import sys
import threading
import time

from svt_tool_kit import Aborted, Level, Param, bad_request, conflict, run_program
from svt_tool_kit.testtool import TestContext, TestResult, TestTool

tool = TestTool(
    name="example-test-tool",
    version="0.1.0",
    command="exampletesttool",
    family="Example",
    description="A test tool made with the kit, for the tests of the kit.",
)

log = logging.getLogger("exampletesttool")

# What the test functions and the clean-up functions did, in order.
CALLS: list = []

# The line of the shutdown hook, on the error output.
SAFE = "Shutdown hook: the setup is safe"


@tool.on_shutdown
def setup_safe() -> None:
    log.info(SAFE)


def record(ctx: TestContext, text: str) -> None:
    """One line `Cleanup: <text>` in the log (the tests of a child process read it) and in CALLS."""
    ctx.log.info("Cleanup: %s", text)
    CALLS.append(text)


# Sweep: the example of the contract.


def check_sweep(test_config: dict, setup_config: dict, dut: dict) -> None:
    """Rules that need both documents: the stop voltage is not above the limit of the power supply."""
    supply = setup_config.get("powerSupply") or {}
    limit = supply.get("maxVoltage")
    if limit is not None and test_config["stopVoltage"] > limit:
        raise bad_request(f"stopVoltage {test_config['stopVoltage']:g} V is above the limit of the power supply, {limit:g} V")
    if dut["name"] == "LOCKED":
        raise conflict("The device LOCKED is in use")
    if dut["name"] == "BREAKS-THE-PRECHECK":
        raise RuntimeError("the precheck broke")


@tool.test_type(
    name="Sweep",
    summary="Sweep a voltage and record the current",
    test_config={
        "startVoltage": Param("number", required=True),
        "stopVoltage": Param("number", required=True),
        "stepVoltage": Param("number", required=True, minimum=0.001),
        "settleSeconds": Param("number", default=0, minimum=0, description="the wait at each point"),
    },
    setup_config={"voltmeter": Param("object", required=True), "powerSupply": Param("object")},
    precheck=check_sweep,
    abort_grace_seconds=10,
)
def sweep(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: record(ctx, "output off"))
    start, stop, step_v = (ctx.test_config[key] for key in ("startVoltage", "stopVoltage", "stepVoltage"))
    points = int((stop - start) / step_v + 1e-9) + 1
    ctx.summary["plannedPoints"] = points
    # A tool whose programs read a config file writes the text of the configuration into the output folder.
    (ctx.output_dir / "setup-config.txt").write_text(ctx.setup_config_text, encoding="utf-8")
    with open(ctx.output_dir / "sweep.csv", "w", encoding="utf-8", newline="\n") as out:
        out.write("step,voltage_V,current_A\n")
        for step in range(1, points + 1):
            ctx.check_abort()
            volts = start + (step - 1) * step_v
            out.write(f"{step},{volts:g},{volts / 1000:g}\n")
            ctx.summary["points"] = step
            ctx.progress(step=step, total_steps=points, message=f"{volts:g} V")
            ctx.sleep(ctx.test_config["settleSeconds"])
    return TestResult.success("All points measured")


# The abort.


@tool.test_type(
    name="Loop",
    summary="Test: a loop of points, with an abort point and a wait at each",
    test_config={
        "points": Param("integer", default=5, minimum=1),
        "pause": Param("number", default=0.05, minimum=0),
        "cleanupSleep": Param("number", default=0, minimum=0, description="a wait with ctx.sleep in the clean-up"),
    },
    abort_grace_seconds=5,
)
def loop(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: record(ctx, "output off"))
    if ctx.test_config["cleanupSleep"]:
        ctx.on_cleanup(lambda: sleep_in_cleanup(ctx, ctx.test_config["cleanupSleep"]))
    points = ctx.test_config["points"]
    with open(ctx.output_dir / "points.csv", "w", encoding="utf-8", newline="\n") as out:
        for step in range(1, points + 1):
            ctx.check_abort()
            out.write(f"{step}\n")
            out.flush()
            ctx.summary["points"] = step
            ctx.progress(step=step, total_steps=points, message=f"point {step}")
            ctx.sleep(ctx.test_config["pause"])
    return TestResult.success("All points measured")


def sleep_in_cleanup(ctx: TestContext, seconds: float) -> None:
    """In the clean-up the abort is not looked at: check_abort returns and sleep waits its whole time."""
    ctx.check_abort()
    started = time.monotonic()
    ctx.sleep(seconds)
    record(ctx, f"slept {time.monotonic() - started:.2f} s, aborted {ctx.aborted}")


@tool.test_type(
    name="NoAbort",
    summary="Test: a loop that never looks at the abort",
    test_config={"points": Param("integer", default=5, minimum=1), "pause": Param("number", default=0.05, minimum=0)},
)
def no_abort(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: record(ctx, "output off"))
    points = ctx.test_config["points"]
    for step in range(1, points + 1):
        ctx.summary["points"] = step
        ctx.progress(step=step, total_steps=points)
        time.sleep(ctx.test_config["pause"])
    return TestResult.success(f"All {points} points measured", {"points": points, "aborted": ctx.aborted})


@tool.test_type(
    name="CtrlC",
    summary="Test: Ctrl+C, as the main thread sees it, while the test waits 60 s in ctx.sleep",
    test_config={"after": Param("number", default=0.3, minimum=0)},
)
def ctrl_c(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: record(ctx, "output off"))
    # _thread.interrupt_main() is Ctrl+C for the main thread: KeyboardInterrupt at its next step of Python code. No
    # real signal, so it works on Windows too, where a signal also reaches Python only between two steps.
    timer = threading.Timer(ctx.test_config["after"], _thread.interrupt_main)
    timer.daemon = True
    timer.start()
    ctx.progress(message="waiting 60 s")
    ctx.sleep(60)
    return TestResult.success("The wait was not cut off")


# What a test function gets.


@tool.test_type(
    name="Echo",
    summary="Test: return what the test function got, in the summary",
    test_config={
        "count": Param("integer", default=1, minimum=0),
        "mode": Param("string", default="fast", choices=["fast", "slow"], ignore_case=True),
        "options": Param("object"),
    },
    setup_config={"voltmeter": Param("object", required=True), "channels": Param("integer", default=2)},
)
def echo(ctx: TestContext) -> TestResult:
    got = copy.deepcopy({
        "testType": ctx.test_type,
        "testConfig": ctx.test_config,
        "setupConfig": ctx.setup_config,
        "testConfigText": ctx.test_config_text,
        "setupConfigText": ctx.setup_config_text,
        "dut": ctx.dut,
        "meta": ctx.meta,
        "mock": ctx.mock,
        "outputDir": str(ctx.output_dir),
        "outputDirEmpty": not any(ctx.output_dir.iterdir()),
        "settings": repr(ctx.settings),
        "logger": ctx.log.name,
    })
    # The test may change what it got: result.json keeps the documents as the kit gave them.
    ctx.test_config["count"] = -1
    ctx.setup_config.clear()
    return TestResult.success("Echo", got)


# The outcome table.


@tool.test_type(
    name="Result",
    summary="Test: return a TestResult with the given status",
    test_config={
        "status": Param("string", required=True, choices=["SUCCESS", "PARTIAL_SUCCESS", "FAILURE", "ERROR"]),
        "message": Param("string", default=""),
        "summary": Param("object"),
    },
)
def result(ctx: TestContext) -> TestResult:
    ctx.summary["fromContext"] = True
    maker = {
        "SUCCESS": TestResult.success,
        "PARTIAL_SUCCESS": TestResult.partial_success,
        "FAILURE": TestResult.failure,
        "ERROR": TestResult.error,
    }[ctx.test_config["status"]]
    return maker(ctx.test_config["message"], ctx.test_config["summary"])


@tool.test_type(
    name="Crash",
    summary="Test: raise an exception after a number of points",
    test_config={"after": Param("integer", default=2, minimum=0)},
)
def crash(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: record(ctx, "output off"))
    ctx.summary["points"] = ctx.test_config["after"]
    raise RuntimeError("the voltmeter did not answer")


@tool.test_type(name="WrongReturn", summary="Test: return a dict, not a TestResult")
def wrong_return(ctx: TestContext) -> TestResult:
    return {"message": "a dict"}  # type: ignore[return-value]


@tool.test_type(
    name="Interrupt",
    summary="Test: Ctrl+C or a signal during the test, as an exception",
    test_config={"kind": Param("string", required=True, choices=["KeyboardInterrupt", "SystemExit", "RuntimeError"])},
)
def interrupt(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: record(ctx, "output off"))
    ctx.summary["points"] = 1
    kind = ctx.test_config["kind"]
    if kind == "KeyboardInterrupt":
        raise KeyboardInterrupt
    if kind == "SystemExit":
        raise SystemExit(143)
    # Ctrl+C that a lock turned into another exception on its way up: it is still Ctrl+C.
    try:
        raise KeyboardInterrupt
    except KeyboardInterrupt:
        raise RuntimeError("release unlocked lock")


@tool.test_type(name="RemoveOutput", summary="Test: remove the output folder during the test")
def remove_output(ctx: TestContext) -> TestResult:
    (ctx.output_dir / "data.txt").write_text("data\n", encoding="utf-8")
    shutil.rmtree(ctx.output_dir)
    return TestResult.success("Measured")


@tool.test_type(
    name="BadSummary",
    summary="Test: a summary that is not JSON",
    test_config={"kind": Param("string", required=True, choices=["nan", "list", "context"])},
)
def bad_summary(ctx: TestContext) -> TestResult:
    kind = ctx.test_config["kind"]
    if kind == "nan":
        return TestResult.partial_success("Measured", {"current_A": float("nan")})
    if kind == "list":
        ctx.summary = [1, 2]  # type: ignore[assignment]
        return TestResult.success("Measured")
    ctx.summary["handle"] = object()
    return TestResult.failure("Measured")


@tool.test_type(
    name="Cleanups",
    summary="Test: several clean-up functions, some of which fail; then the test ends as asked",
    test_config={
        "count": Param("integer", default=3, minimum=0),
        "failing": Param("array", default=[]),
        "interrupting": Param("array", default=[]),
        "end": Param("string", default="return", choices=["return", "raise", "abort"]),
    },
)
def cleanups(ctx: TestContext) -> TestResult:
    failing = set(ctx.test_config["failing"])
    interrupting = set(ctx.test_config["interrupting"])

    def cleanup(number: int) -> None:
        record(ctx, f"clean-up {number}")
        if number in failing:
            raise RuntimeError(f"clean-up {number} failed")
        if number in interrupting:
            raise KeyboardInterrupt

    for number in range(1, ctx.test_config["count"] + 1):
        ctx.on_cleanup(lambda number=number: cleanup(number))
    end = ctx.test_config["end"]
    if end == "raise":
        raise ValueError("the test broke")
    if end == "abort":
        from svt_tool_kit import Aborted

        raise Aborted("stopped by the test")
    return TestResult.success("Done")


@tool.test_type(
    name="Progress",
    summary="Test: call ctx.progress a number of times, spread over a time",
    test_config={"count": Param("integer", default=1000, minimum=1), "seconds": Param("number", default=1, minimum=0)},
)
def progress(ctx: TestContext) -> TestResult:
    count, seconds = ctx.test_config["count"], ctx.test_config["seconds"]
    started = time.perf_counter()
    for step in range(1, count + 1):
        # A busy wait: time.sleep of 1 ms takes about 15 ms on Windows.
        while time.perf_counter() - started < seconds * (step - 1) / count:
            pass
        ctx.progress(step=step, total_steps=count, message=f"sample {step}")
    return TestResult.success(f"{count} samples")


# A program in a test.


@tool.test_type(
    name="Program",
    summary="Test: run a program with run_program, and one in the clean-up",
    test_config={
        "words": Param("array", required=True, description="the program and its arguments"),
        "cwd": Param("string", description="its working folder; default the output folder"),
        "env": Param("object", description="variables added to the environment of the tool"),
        "outputFile": Param("string", default="program.log"),
        "timeoutSeconds": Param("number", minimum=0.001),
        "interruptSeconds": Param("number", default=10, minimum=0),
        "terminateSeconds": Param("number", default=10, minimum=0),
        "progress": Param("boolean", default=False, description="each line is a progress message"),
        "abortAtLine": Param("string", description="at this line on_line asks the abort, as a host does"),
        "failAtLine": Param("string", description="at this line on_line raises an exception"),
        "cleanupWords": Param("array", description="a program that the clean-up runs: the step that makes a setup safe"),
        "cleanupTimeoutSeconds": Param("number", minimum=0.001),
    },
    abort_grace_seconds=30,
)
def program(ctx: TestContext) -> TestResult:
    config = ctx.test_config
    if config["cleanupWords"]:
        ctx.on_cleanup(lambda: safe_state(ctx))
    # Registered last, so it runs first: the program has ended when the clean-up starts.
    ctx.on_cleanup(lambda: record(ctx, f"the program runs: {program_runs(ctx)}"))
    env = {**os.environ, **config["env"]} if config["env"] is not None else None

    def on_line(line: str) -> None:
        if config["progress"]:
            ctx.progress(message=line)
        if line == config["abortAtLine"]:
            ctx.abort.request()
        if line == config["failAtLine"]:
            raise RuntimeError(f"on_line failed at the line {line!r}")

    try:
        result = run_program(
            ctx, config["words"], cwd=config["cwd"], env=env, output_file=config["outputFile"], on_line=on_line,
            timeout_seconds=config["timeoutSeconds"], interrupt_seconds=config["interruptSeconds"],
            terminate_seconds=config["terminateSeconds"], name="program",
        )
    except Aborted as e:
        # A test reports how its program stopped.
        if getattr(e, "result", None) is not None:
            ctx.summary["program"] = dataclasses.asdict(e.result)
        raise
    ctx.summary["program"] = dataclasses.asdict(result)
    if result.ended_by == "timeout":
        return TestResult.error(f"the program did not end within {config['timeoutSeconds']:g} s")
    if result.exit_code != 0:
        return TestResult.failure(f"the program ended with the exit code {result.exit_code} and the signal {result.signal}")
    return TestResult.success(f"the program printed {result.lines} lines")


def safe_state(ctx: TestContext) -> None:
    """The clean-up runs a program too: the abort is muted here, so it runs to its end; only its time limit ends it."""
    result = run_program(ctx, ctx.test_config["cleanupWords"], output_file="safe-state.log",
                         timeout_seconds=ctx.test_config["cleanupTimeoutSeconds"], name="safe-state")
    ctx.summary["safeState"] = dataclasses.asdict(result)
    record(ctx, f"safe state: {result.ended_by}, exit code {result.exit_code}, aborted {ctx.aborted}")


def program_runs(ctx: TestContext) -> bool | None:
    """Linux: whether the process of the file pid.txt in the output folder still runs (None without the file)."""
    pid_file = ctx.output_dir / "pid.txt"
    if sys.platform == "win32" or not pid_file.is_file():
        return None
    try:
        os.kill(int(pid_file.read_text(encoding="utf-8")), 0)
    except ProcessLookupError:
        return False
    return True


# Two plain commands of the test tool.


@tool.command(
    name="_Wait",
    summary="Test: send one progress event, then wait a number of seconds (not interruptible)",
    level=Level.DEVELOPER,
    long=True,
    params={"seconds": Param("number", required=True, minimum=0, maximum=3600)},
)
def wait(ctx, seconds: float) -> dict:
    ctx.events.progress({"message": "waiting"})
    ctx.abort.wait(seconds)  # never set: the command is not interruptible
    return {"message": f"Waited {seconds:g} s", "aborted": ctx.abort.requested}


@tool.command(
    name="_Count",
    summary="Test: count up to a number, one per pause, and stop at an abort",
    level=Level.DEVELOPER,
    long=True,
    interruptible=True,
    params={
        "to": Param("integer", default=1000, minimum=1),
        "pause": Param("number", default=0.05, minimum=0),
        "quiet": Param("boolean", default=False, description="on an abort reply with the count, not 409"),
    },
)
def count(ctx, to: int, pause: float, quiet: bool) -> dict:
    for number in range(1, to + 1):
        ctx.events.progress({"count": number})
        if quiet:
            if ctx.abort.wait(pause):
                return {"message": f"Stopped at {number}", "count": number}
        else:
            ctx.abort.sleep(pause)
    return {"message": f"Counted to {to}", "count": to}


def main(argv: list[str] | None = None) -> int:
    return tool.main(argv)


if __name__ == "__main__":
    raise SystemExit(main())
