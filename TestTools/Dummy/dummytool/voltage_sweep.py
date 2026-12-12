"""The test type VoltageSweep: raise a voltage in steps and record the current at each point.

The run: the clean-up is registered (0 V, output off), then the output of the power supply goes on. Then for each
point: an abort point, the switches of the step, the voltage, the wait, the current, one row of sweep.csv, the summary,
a progress event. The switches of `testConfig.simulate` make the test fail, break, hang or crash, so that a host can try
every outcome without hardware (README.md, "The switches").
"""

from __future__ import annotations

import math
import os
import time
from dataclasses import dataclass
from typing import TextIO

from svt_tool_kit import Param, bad_request
from svt_tool_kit.testtool import TestContext, TestResult

from dummytool.instruments import SETUP_CONFIG, InstrumentLog, PowerSupply, Voltmeter, check_setup, is_number, volts_text
from dummytool.tool import tool

CSV_FILE = "sweep.csv"
MAX_POINTS = 10000
CRASH_EXIT_CODE = 3
HANG_SECONDS = 3600

TEST_CONFIG = {
    "startVoltage": Param("number", required=True, minimum=0, description="the first point, in V"),
    "stopVoltage": Param("number", required=True, description="in V: the last point is the highest one that is not above it"),
    "stepVoltage": Param("number", required=True, minimum=0.001, description="the distance of two points, in V"),
    "settleSeconds": Param("number", default=0.2, minimum=0, maximum=60, description="the wait at each point"),
    "currentLimit": Param("number", description="in A: a point above it ends the test, the device failed"),
    "simulate": Param(
        "object",
        description="the switches: resistanceOhm, skipSteps, failAtStep, errorAtStep, hangAtStep, crashAtStep, "
        "cleanupFails",
    ),
}

# The keys of testConfig.simulate, in the order in which they act at a step.
SWITCHES = ("resistanceOhm", "skipSteps", "failAtStep", "errorAtStep", "hangAtStep", "crashAtStep", "cleanupFails")
STEP_SWITCHES = ("failAtStep", "errorAtStep", "hangAtStep", "crashAtStep")


@dataclass(frozen=True)
class Switches:
    """`testConfig.simulate`, checked, with the defaults. A step is counted from 1."""

    resistance_ohm: float = 1000.0
    skip_steps: frozenset[int] = frozenset()
    fail_at_step: int | None = None
    error_at_step: int | None = None
    hang_at_step: int | None = None
    crash_at_step: int | None = None
    cleanup_fails: bool = False


def read_switches(simulate: dict | None) -> Switches:
    """Check `testConfig.simulate` and return its switches. Raises 400 with a message that starts with `testConfig:`.
    A key whose value is null counts as not given, as in the kit."""
    simulate = simulate or {}
    for key in simulate:
        if key not in SWITCHES:
            raise bad_request(f"testConfig: unknown key 'simulate.{key}' (the switches: {', '.join(SWITCHES)})")
    resistance = simulate.get("resistanceOhm")
    if resistance is not None and not (is_number(resistance) and resistance > 0):
        raise bad_request("testConfig: simulate.resistanceOhm must be a number above 0")
    skip = simulate.get("skipSteps")
    if skip is not None and not (isinstance(skip, list) and all(is_step(item) for item in skip)):
        raise bad_request("testConfig: simulate.skipSteps must be a list of whole numbers of 1 or above")
    for key in STEP_SWITCHES:
        if simulate.get(key) is not None and not is_step(simulate[key]):
            raise bad_request(f"testConfig: simulate.{key} must be a whole number of 1 or above")
    cleanup_fails = simulate.get("cleanupFails")
    if cleanup_fails is not None and not isinstance(cleanup_fails, bool):
        raise bad_request("testConfig: simulate.cleanupFails must be true or false")
    return Switches(
        resistance_ohm=float(resistance) if resistance is not None else 1000.0,
        skip_steps=frozenset(skip or ()),
        fail_at_step=simulate.get("failAtStep"),
        error_at_step=simulate.get("errorAtStep"),
        hang_at_step=simulate.get("hangAtStep"),
        crash_at_step=simulate.get("crashAtStep"),
        cleanup_fails=bool(cleanup_fails),
    )


def is_step(value) -> bool:
    """A step number: a whole number of 1 or above (not True or False)."""
    return isinstance(value, int) and not isinstance(value, bool) and value >= 1


def point_count(start: float, stop: float, step: float) -> int:
    """The number of points: the last one is the highest that is not above `stop`. The 1e-9 keeps a last point that the
    rounding of floats would lose: (100 - 10) / 5 can be 17.999999999999996."""
    return math.floor((stop - start) / step + 1e-9) + 1


def check_sweep(test_config: dict, setup_config: dict, dut: dict) -> None:
    """The precheck: the rules that the types of the keys cannot catch alone. It runs before the test, and touches
    neither the setup nor the disk. Raises 400 with a message that starts with `testConfig:` or `setupConfig:`."""
    check_setup(setup_config)
    start, stop, step = test_config["startVoltage"], test_config["stopVoltage"], test_config["stepVoltage"]
    if stop < start:
        raise bad_request(f"testConfig: stopVoltage ({number_text(stop)} V) is below startVoltage ({number_text(start)} V)")
    # point_count(...) > MAX_POINTS, written so that a huge range (the division gives inf) is refused too.
    if (stop - start) / step + 1e-9 >= MAX_POINTS:
        raise bad_request(f"testConfig: the sweep has more than {MAX_POINTS} points: make stepVoltage larger")
    limit = setup_config["powerSupply"]["maxVoltage"]
    if stop > limit:
        raise bad_request(
            f"testConfig: stopVoltage ({number_text(stop)} V) is above the limit of the power supply, "
            f"setupConfig: powerSupply.maxVoltage ({number_text(limit)} V)"
        )
    read_switches(test_config["simulate"])


@tool.test_type(
    name="VoltageSweep",
    summary="Raise a voltage in steps and record the current at each point",
    test_config=TEST_CONFIG,
    setup_config=SETUP_CONFIG,
    precheck=check_sweep,
    abort_grace_seconds=10,
)
def voltage_sweep(ctx: TestContext) -> TestResult:
    config = ctx.test_config
    switches = read_switches(config["simulate"])
    start, stop, step_volts = config["startVoltage"], config["stopVoltage"], config["stepVoltage"]
    limit = config["currentLimit"]
    planned = point_count(start, stop, step_volts)
    log = InstrumentLog(ctx.output_dir)
    supply = PowerSupply(ctx.setup_config["powerSupply"], log)
    meter = Voltmeter(ctx.setup_config["voltmeter"], log)
    measured: list[tuple[float, float]] = []  # (volts, amps) of each measured point
    ctx.summary.update(sweep_summary(measured, planned))

    # The clean-up that switches the output off, registered BEFORE the output goes on: it is harmless on a supply that
    # is still off, and so it runs also when the switch-on itself fails half-way. The kit runs it on every way out.
    def switch_off() -> None:
        supply.make_safe()
        if switches.cleanup_fails:
            raise RuntimeError("Simulated: the clean-up failed after the output was switched off")

    ctx.on_cleanup(switch_off)
    supply.output_on()

    # newline="": "\n" stays "\n" on Windows too.
    with open(ctx.output_dir / CSV_FILE, "w", encoding="utf-8", newline="") as csv:
        csv.write("step,voltage_V,current_A\n")
        csv.flush()
        for step in range(1, planned + 1):
            ctx.check_abort()
            # Never above stopVoltage: the 1e-9 of point_count and the rounding could add a hair to the last point.
            volts = min(round(start + (step - 1) * step_volts, 6), stop)
            # The switches of this step act here, before the voltage is set.
            if step in switches.skip_steps:
                ctx.progress(step=step, total_steps=planned, message=f"{number_text(volts)} V skipped")
                continue
            if step == switches.fail_at_step:
                ctx.summary["failedAtStep"] = step
                return TestResult.failure(f"Simulated: the device failed at step {step}")
            if step == switches.error_at_step:
                raise RuntimeError(f"Simulated: the voltmeter at {meter.address} does not answer")
            if step == switches.hang_at_step:
                hang(ctx, step)
            if step == switches.crash_at_step:
                crash(ctx, step, csv)
            supply.set_voltage(volts)
            ctx.sleep(config["settleSeconds"])
            amps = meter.read_current(ctx.dut["name"], step, volts, switches.resistance_ohm)
            # Written and flushed at once: a test that is cut off leaves the rows it has.
            csv.write(f"{step},{volts_text(volts)},{amps:.6f}\n")
            csv.flush()
            measured.append((volts, amps))
            ctx.summary.update(sweep_summary(measured, planned))
            ctx.progress(step=step, total_steps=planned, message=f"{number_text(volts)} V")
            if limit is not None and amps > limit:
                ctx.summary["failedAtStep"] = step
                return TestResult.failure(f"Current {amps:.6f} A at {number_text(volts)} V is above the limit {number_text(limit)} A")
    message = f"{len(measured)} of {planned} points"
    if len(measured) < planned:
        return TestResult.partial_success(message)
    return TestResult.success(message)


def sweep_summary(measured: list[tuple[float, float]], planned: int) -> dict:
    """The summary of the points measured so far. The three numbers are left out while no point was measured;
    `resistance_Ohm` is the mean of volts / amps over the points with a current above 0 (not at 0 V)."""
    summary: dict = {"points": len(measured), "plannedPoints": planned}
    if measured:
        currents = [amps for _, amps in measured]
        summary["minCurrent_A"] = min(currents)
        summary["maxCurrent_A"] = max(currents)
        ratios = [volts / amps for volts, amps in measured if amps > 0]
        if ratios:
            summary["resistance_Ohm"] = round(sum(ratios) / len(ratios), 1)
    return summary


def hang(ctx: TestContext, step: int) -> None:
    """hangAtStep: the test no longer looks at the abort and waits an hour. `time.sleep` in slices of 1 s, so that
    Ctrl+C and a signal still end it: on Windows a signal reaches Python only between two slices."""
    ctx.log.warning("Simulated: the test hangs at step %d for an hour, and no longer looks at the abort", step)
    for _ in range(HANG_SECONDS):
        time.sleep(1)


def crash(ctx: TestContext, step: int, csv: TextIO) -> None:
    """crashAtStep: the tool process ends at once with exit code 3: no clean-up, no reply, no result.json. The rows of
    sweep.csv before this step are on the disk."""
    ctx.log.critical("Simulated: the tool process ends at once at step %d, with exit code %d", step, CRASH_EXIT_CODE)
    csv.flush()
    os._exit(CRASH_EXIT_CODE)


def number_text(value: float) -> str:
    """A number for people, without losing a digit: 10.0 is "10", 12.5 stays "12.5", 0.01234567 stays "0.01234567"."""
    text = repr(float(value))
    return text[:-2] if text.endswith(".0") else text
