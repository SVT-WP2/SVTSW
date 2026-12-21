"""The test type Sequence: one request runs `RunSequence` of the test programs on one chip (D10 of #472).

`./<buildDir>/RunSequence <sequence> <testSystem> -c <chip> [-p <profile>] -o <output> [--option ...]`, after the steps
that prepare the setup. The steps, the output and the outcome are those of `SingleTest` too: `steps.py`. The outcome:
the result line decides (D13); without one, the test is an ERROR.
"""

from __future__ import annotations

from svt_tool_kit.testtool import TestContext, TestResult

from its3tool.documents import SEQUENCE, SEQUENCE_CONFIG, SETUP_CONFIG, check_sequence
from its3tool.steps import ABORT_GRACE_SECONDS, run_test
from its3tool.tool import tool


@tool.test_type(
    name="Sequence",
    summary="Run RunSequence of the ITS3 test programs on one chip, and read its result",
    test_config=SEQUENCE_CONFIG,
    setup_config=SETUP_CONFIG,
    precheck=check_sequence,
    abort_grace_seconds=ABORT_GRACE_SECONDS,
)
def sequence(ctx: TestContext) -> TestResult:
    return run_test(ctx, SEQUENCE)
