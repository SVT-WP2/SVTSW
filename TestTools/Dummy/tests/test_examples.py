"""Every example file is read and runs. A person pastes them into the UI when the Dummy family is set up there: they
must stay valid. The hang and the crash run only in a child process (test_serve.py)."""

from __future__ import annotations

import pytest
import yaml

from conftest import EXAMPLES, FAST, csv_steps, example_document, example_text, fast, log_actions, run_dummytool, self_check, sweep

from dummytool.voltage_sweep import check_sweep

# Each test configuration of VoltageSweep, with the outcome it shows (the outcome table of README.md).
SWEEPS = {
    "test-config-voltage-sweep.json": ("SUCCESS", "19 of 19 points", 19),
    "test-config-voltage-sweep-partial.json": ("PARTIAL_SUCCESS", "17 of 19 points", 17),
    "test-config-voltage-sweep-fails.json": ("FAILURE", "Simulated: the device failed at step 7", 6),
    "test-config-voltage-sweep-breaks.json": ("ERROR", "Simulated: the voltmeter at 192.0.2.20 does not answer", 4),
}
IN_A_CHILD_PROCESS = ["test-config-voltage-sweep-hangs.json", "test-config-voltage-sweep-crashes.json"]
REFUSED = "test-config-voltage-sweep-refused.json"
OTHERS = ["setup-config.json5", "test-config-self-check.json", "run-voltage-sweep.yaml", "run-self-check.yaml"]


def test_every_example_file_has_a_test():
    assert sorted(path.name for path in EXAMPLES.iterdir()) == sorted([*SWEEPS, *IN_A_CHILD_PROCESS, REFUSED, *OTHERS])


def test_the_example_files_keep_the_wait_for_a_person_at_the_bench():
    for name in [*SWEEPS, *IN_A_CHILD_PROCESS, REFUSED]:
        assert example_document(name)["settleSeconds"] == 0.2, name


@pytest.mark.parametrize("name", list(SWEEPS))
def test_each_sweep_example(name, setup_config, out):
    status, message, points = SWEEPS[name]
    reply, _ = sweep(fast(example_document(name)), setup_config, out)
    assert reply.data["resultStatus"] == status
    assert reply.data["message"] == f"VoltageSweep {status}: {message}"
    assert len(csv_steps(out)) == points
    assert log_actions(out)[-1] == "powerSupply 192.0.2.21 OUTPUT OFF"


@pytest.mark.parametrize("name", IN_A_CHILD_PROCESS)
def test_the_hang_and_the_crash_pass_the_checks(name, setup_config):
    # They run in test_serve.py; here only the checks before the test.
    check_sweep(example_document(name), setup_config, {"name": "CHIP-0001"})


def test_the_refused_example_is_an_error_reply_and_leaves_no_file(setup_config, out):
    reply, events = sweep(fast(example_document(REFUSED)), setup_config, out)
    assert reply.error == {
        "code": 400,
        "message": "testConfig: stopVoltage (500 V) is above the limit of the power supply, setupConfig: powerSupply.maxVoltage (120 V)",
    }
    assert events == []
    assert not out.exists()


def test_the_self_check_example(setup_config, out):
    reply, _ = self_check(example_document("test-config-self-check.json"), setup_config, out)
    assert reply.data["message"] == "SelfCheck SUCCESS: Both instruments answer"


@pytest.mark.parametrize("name, test_type, test_config, output_dir", [
    ("run-voltage-sweep.yaml", "VoltageSweep", "test-config-voltage-sweep.json", "out/voltage-sweep"),
    ("run-self-check.yaml", "SelfCheck", "test-config-self-check.json", "out/self-check"),
])
def test_a_script_file_holds_the_example_documents(name, test_type, test_config, output_dir):
    steps = yaml.safe_load(example_text(name))
    assert len(steps) == 1 and steps[0]["command"] == "RunTest"
    params = steps[0]["params"]
    assert params == {
        "testType": test_type,
        "testConfig": example_document(test_config),
        "setupConfig": example_document("setup-config.json5"),
        "dut": {"name": "CHIP-0001"},
        "outputDir": output_dir,
    }


@pytest.mark.parametrize("name, folder, files", [
    ("run-voltage-sweep.yaml", "voltage-sweep", ["instruments.log", "result.json", "sweep.csv"]),
    ("run-self-check.yaml", "self-check", ["instruments.log", "result.json"]),
])
def test_a_script_file_runs(name, folder, files, tmp_path):
    # A copy with a short wait. outputDir is relative to the working directory of the tool.
    text = example_text(name).replace("settleSeconds: 0.2", f"settleSeconds: {FAST}")
    (tmp_path / name).write_text(text, encoding="utf-8")
    result = run_dummytool(["run", name, "--no-log-file"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines()[0] == "[1/1] RunTest"
    assert any(line.startswith("OK ") for line in result.stdout.splitlines())
    assert sorted(path.name for path in (tmp_path / "out" / folder).iterdir()) == files
    # A second run needs another folder.
    again = run_dummytool(["run", name, "--no-log-file"], cwd=tmp_path)
    assert again.returncode == 1
    assert "is not empty: every run needs its own folder" in again.stdout
