"""E2E-F: production flow files of examples/flows/, run with `wptool run` (opt-in: `flows` in the settings, with
`contact: true`). Steps 4 and 5 of the checklist of the run on WPMIT. The test cases:
WPTool/docs/e2e-tests.md.

A flow that stops in the middle: the chuck may be at contact. The test then connects, reads the facts, sends
MoveChuckSeparation and disconnects (step 1 of the checklist), and fails.
"""

import re

import pytest
import yaml

from e2e_support import FLOW_TIMEOUT_S, FLOWS_DIR, RUN
from wptool.data import load_data_file

STEP_LINE = re.compile(r"^\[(\d+)/(\d+)\] ")
# ITS3-order-WPMIT.yaml: step 19 (MoveChuckXYPrecise x=0 y=10) may end in "Precision not reached": a result. The file
# says what to do then: no contact for this chip (step 20), and the steps from 21 on, after Initialize and ShowStatus.
ITS3_PRECISE_STEP = 19
ITS3_GO_ON_AT = 21


def pytest_generate_tests(metafunc):
    if "flow" in metafunc.fixturenames:
        run = metafunc.config.stash.get(RUN, None)
        flows = list(run.settings.flows) if run is not None else []
        metafunc.parametrize("flow", flows or [None])


def failed_step(stdout: str) -> int | None:
    """The number of the last step that `run` started."""
    numbers = [int(m.group(1)) for line in stdout.splitlines() if (m := STEP_LINE.match(line))]
    return numbers[-1] if numbers else None


def recover(tool) -> None:
    """After a flow that stopped: Initialize, ShowStatus, MoveChuckSeparation, ShowStatus, Disconnect."""
    tool.note("The flow stopped in the middle: Initialize, ShowStatus, MoveChuckSeparation, ShowStatus, Disconnect (step 1 of the checklist).")
    tool.step("Initialize")
    tool.step("ShowStatus")
    tool.step("MoveChuckSeparation")
    tool.step("ShowStatus")
    tool.step("Disconnect")


def test_flow(flow, settings, modes, run, tool):
    """E2E-F01: `wptool run flows/<flow>.yaml` ends with exit code 0."""
    if flow is None:
        pytest.skip("flows: [] in the settings")
    assert settings.contact, "a flow makes contact: it needs contact: true"
    file = FLOWS_DIR / f"{flow}.yaml"
    done = modes.run(f"run {flow}", ["run", str(file), *modes.options()], timeout=FLOW_TIMEOUT_S, keep=f"flow-{flow}")
    if done.exit_code == 0:
        return
    step = failed_step(done.stdout)
    if flow.startswith("ITS3-order") and step == ITS3_PRECISE_STEP and "Precision not reached" in done.stdout:
        tool.record.finding(f"{flow}: step {step}, MoveChuckXYPrecise: Precision not reached (a result: the chuck has moved). "
                            f"No contact for this chip; going on from step {ITS3_GO_ON_AT}, as the file says.")
        steps = load_data_file(file)
        rest = ["Initialize", "ShowStatus", *steps[ITS3_GO_ON_AT - 1:]]
        rest_file = run.folder / f"flow-{flow}-from-step-{ITS3_GO_ON_AT}.yaml"
        rest_file.write_text(yaml.safe_dump(rest, sort_keys=False, allow_unicode=True), encoding="utf-8")
        done = modes.run(f"run {flow} from step {ITS3_GO_ON_AT}", ["run", str(rest_file), *modes.options()], timeout=FLOW_TIMEOUT_S,
                         keep=f"flow-{flow}-from-step-{ITS3_GO_ON_AT}")
        if done.exit_code == 0:
            return
        step = failed_step(done.stdout)
    recover(tool)
    last = [line for line in done.stdout.splitlines() if line.startswith(("ERROR", "run:"))]
    pytest.fail(f"{flow}: exit code {done.exit_code} at step {step}: {last[-1] if last else '(see the output in the record)'}")
