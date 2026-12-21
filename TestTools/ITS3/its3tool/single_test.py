"""The test type SingleTest: one request runs `RunTest` of the test programs on one chip (D10 of #472).

`./<buildDir>/RunTest <test> <testSystem> -c <chip> [-p <profile>] -o <output>`, after the steps that prepare the
setup. The steps, the output and the outcome are those of `Sequence`: `steps.py`. The outcome: a result line decides,
as for `Sequence`; without one, the exit code 0 is a SUCCESS and another exit code an ERROR. Today's script judges a
`RunTest` only by its exit code, and whether it prints a result line is not known (question 5 of #472).
"""

from __future__ import annotations

from svt_tool_kit.testtool import TestContext, TestResult

from its3tool.documents import SETUP_CONFIG, SINGLE_TEST, SINGLE_TEST_CONFIG, check_single_test
from its3tool.steps import ABORT_GRACE_SECONDS, run_test
from its3tool.tool import tool


@tool.test_type(
    name="SingleTest",
    summary="Run RunTest of the ITS3 test programs on one chip, and read its result",
    test_config=SINGLE_TEST_CONFIG,
    setup_config=SETUP_CONFIG,
    precheck=check_single_test,
    abort_grace_seconds=ABORT_GRACE_SECONDS,
)
def single_test(ctx: TestContext) -> TestResult:
    return run_test(ctx, SINGLE_TEST)
