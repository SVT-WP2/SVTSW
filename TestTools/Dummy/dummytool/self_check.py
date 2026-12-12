"""The test type SelfCheck: ask each instrument of the setup whether it answers.

Two steps, the power supply and then the voltmeter, each with an abort point, a wait and a progress event. An
instrument that does not answer is an error of the setup, not a failure of the device: the test returns
`TestResult.error(...)`.
"""

from __future__ import annotations

from svt_tool_kit import Param, bad_request
from svt_tool_kit.testtool import TestContext, TestResult

from dummytool.instruments import SETUP_CONFIG, InstrumentLog, PowerSupply, Voltmeter, check_setup
from dummytool.tool import tool

TEST_CONFIG = {
    "delaySeconds": Param("number", default=0.2, minimum=0, maximum=60, description="the wait for each answer"),
    "simulate": Param("object", description="noAnswerFrom: powerSupply or voltmeter, the instrument that does not answer"),
}

INSTRUMENTS = ("powerSupply", "voltmeter")


def read_no_answer(simulate: dict | None) -> str | None:
    """Check `testConfig.simulate` and return the instrument that does not answer, or None. Raises 400."""
    simulate = simulate or {}
    for key in simulate:
        if key != "noAnswerFrom":
            raise bad_request(f"testConfig: unknown key 'simulate.{key}' (the switches: noAnswerFrom)")
    no_answer = simulate.get("noAnswerFrom")
    if no_answer is not None and no_answer not in INSTRUMENTS:
        raise bad_request("testConfig: simulate.noAnswerFrom must be powerSupply or voltmeter")
    return no_answer


def check_self_check(test_config: dict, setup_config: dict, dut: dict) -> None:
    """The precheck: the same setup configuration as VoltageSweep, checked the same way, and the switch."""
    check_setup(setup_config)
    read_no_answer(test_config["simulate"])


@tool.test_type(
    name="SelfCheck",
    summary="Ask each instrument of the setup whether it answers",
    test_config=TEST_CONFIG,
    setup_config=SETUP_CONFIG,
    precheck=check_self_check,
    abort_grace_seconds=5,
)
def self_check(ctx: TestContext) -> TestResult:
    no_answer = read_no_answer(ctx.test_config["simulate"])
    log = InstrumentLog(ctx.output_dir)
    instruments = [PowerSupply(ctx.setup_config["powerSupply"], log), Voltmeter(ctx.setup_config["voltmeter"], log)]
    ctx.summary.update({instrument.key: "not asked" for instrument in instruments})
    for step, instrument in enumerate(instruments, start=1):
        ctx.check_abort()
        ctx.sleep(ctx.test_config["delaySeconds"])
        answers = instrument.identify(answers=instrument.key != no_answer)
        ctx.summary[instrument.key] = "ok" if answers else "no answer"
        ctx.progress(step=step, total_steps=len(instruments), message=f"{instrument.label}: {ctx.summary[instrument.key]}")
        if not answers:
            # Returned, not raised: the test reports an error of the setup itself.
            return TestResult.error(f"The {instrument.label} at {instrument.address} does not answer")
    return TestResult.success("Both instruments answer")
