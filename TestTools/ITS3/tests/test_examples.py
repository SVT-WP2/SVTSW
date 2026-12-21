"""Every example file is read and passes the checks: the local file (every key, with example values only), the
documents (a setup configuration with an FPGA and the DAQ, one with a scope, a test configuration of each test type, one
with the scope capture), the two scope files of today as examples of `scope` (#497), and the three script files of
`run`, which hold documents of the catalogue and run to SUCCESS with `--mock`. The catalogue and every document that it
names (#498), with the cases of the stand-in of its block standinCases (#499): tests/test_catalogue.py."""

from __future__ import annotations

import pytest
import yaml

from conftest import (
    EXAMPLES, TIMEOUT_S, catalogue_files, example_document, example_text, result_json, run_its3tool, run_sequence, run_single_test,
    standin_case_files,
)

from its3tool.documents import check_scope
from its3tool.local import KEYS, SafeState, read_local_file
from its3tool.scope.models import DEFAULTS

# The files of examples/ that are not a document of the catalogue (the documents: tests/test_catalogue.py).
OTHERS = ["local.example.yaml", "catalogue.json", "run-sequence.yaml", "run-single-test.yaml", "scope-settings-labmaster-mcm.json5",
          "scope-settings-dsa91204a.json5", "run-scope-test.yaml"]
# The dry run files of the example with the scope: one per drive of the stand-in (two channels, one by one).
SCOPE_DRIVES = ["HsChannel_HSCHA_0", "HsChannel_HSCHA_3"]
# The files that a run with the FPGA and the DAQ writes.
PREPARED_FILES = ["environment.log", "program_mts.log", "result.json", "set_daq.log"]


def test_every_example_file_has_a_test():
    # The documents of the catalogue and of its block standinCases (#499): tests/test_catalogue.py.
    assert sorted(path.name for path in EXAMPLES.iterdir()) == sorted(OTHERS + catalogue_files() + standin_case_files())


def test_the_local_file_shows_every_key_with_example_values_only(bench):
    raw = yaml.safe_load(example_text("local.example.yaml"))
    assert list(raw) == list(KEYS)
    for key in ("mosaixRoot", "fpgaProgramDir", "firmwareDir"):
        assert raw[key].startswith("/opt/its3/"), key
    assert raw["stateDir"].startswith("/var/lib/svt/")
    assert raw["allowContent"] is False
    assert raw["daqStatusFile"] == ".daq_status.json"
    # The safe state of the example is the script of the stand-in: a real computer names the script of the team.
    assert raw["safeState"] == {"command": ["utility_scripts/standin_safe_state.py"], "timeoutSeconds": 30, "after": "abnormal"}
    # Every comment line comes before its key: the file says what each key is.
    lines = example_text("local.example.yaml").splitlines()
    for key in KEYS:
        at = next(number for number, line in enumerate(lines) if line.startswith(f"{key}:"))
        assert lines[at - 1].startswith("#"), key
    # Its values pass the checks, with the folders of this computer in place of the example paths.
    for key, folder in (("mosaixRoot", bench.root), ("fpgaProgramDir", bench.fx3), ("firmwareDir", bench.firmware),
                        ("stateDir", bench.state)):
        raw[key] = str(folder)
    settings = read_local_file(raw, False)
    assert (settings.build_dir, settings.python, settings.interrupt_seconds, settings.terminate_seconds) == ("build", "python3", 10, 10)
    assert settings.daq_status_file == ".daq_status.json"
    assert settings.safe_state == SafeState(command=("utility_scripts/standin_safe_state.py",), timeout_seconds=30, after="abnormal")
    # Under --mock the example paths are not looked at.
    assert read_local_file(yaml.safe_load(example_text("local.example.yaml")), True).mock


def test_the_example_setup_configuration_has_an_fpga_and_the_daq():
    setup = example_document("setup-config.json5")
    assert setup["fpga"]["firmware"] == {"testSystem": "mosaix_test_system-v2.15.0.bit", "linkTest": "mosaix_link_test-v2.15.0.bit"}
    # A real setup starts with alwaysProgram (question 4 of #472).
    assert setup["fpga"]["alwaysProgram"] is True
    assert setup["daq"] == {"prepare": True, "removeStatusFile": True}


def test_the_example_documents_run(bench, out):
    reply, _ = run_sequence(bench, out, example_document("test-config-wafer-primary.json5"), example_document("setup-config.json5"))
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", "Sequence SUCCESS: wafer_primary_seq on CHIP-0001")
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "program_mts.py", "set_daq.py", "RunSequence"]
    assert data["files"] == ["RunSequence.log", *PREPARED_FILES]


def test_the_examples_as_texts_in_json5(bench, out):
    # As the database holds them.
    reply, _ = run_sequence(bench, out, example_text("test-config-wafer-primary.json5"), example_text("setup-config.json5"))
    assert reply.data["resultStatus"] == "SUCCESS"
    reply, _ = run_single_test(bench, out.parent / "single", example_text("test-config-impedance-float.json5"), example_text("setup-config.json5"))
    assert reply.data["resultStatus"] == "SUCCESS", reply.data["message"]


@pytest.mark.parametrize("name, test_type, test_file, setup_file", [
    ("run-sequence.yaml", "Sequence", "test-config-wafer-primary.json5", "setup-config.json5"),
    # The impedance tests of today run RunTest without -p, and set_daq.py with another profile.
    ("run-single-test.yaml", "SingleTest", "test-config-impedance-float.json5", "setup-config-impedance.json5"),
])
def test_a_script_file_holds_the_example_documents(name, test_type, test_file, setup_file):
    steps = yaml.safe_load(example_text(name))
    assert len(steps) == 1 and steps[0]["command"] == "RunTest"
    assert steps[0]["params"] == {
        "testType": test_type,
        "testConfig": example_document(test_file),
        "setupConfig": example_document(setup_file),
        "dut": {"name": "CHIP-0001"},
        "outputDir": f"out/{name.removeprefix('run-').removesuffix('.yaml')}",
    }


@pytest.mark.parametrize("name, message, log", [
    ("run-sequence.yaml", "OK Sequence SUCCESS: wafer_primary_seq on CHIP-0001", "RunSequence.log"),
    ("run-single-test.yaml", "OK SingleTest SUCCESS: float on CHIP-0001 (RunTest gave no result line: exit code 0)", "RunTest.log"),
])
def test_the_script_file_runs_with_mock(tmp_path, name, message, log):
    (tmp_path / "examples").mkdir()
    (tmp_path / "examples" / name).write_text(example_text(name), encoding="utf-8")
    result = run_its3tool(["--mock", "run", f"examples/{name}", "--no-log-file"], cwd=tmp_path, timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.splitlines()[0] == "[1/1] RunTest"
    assert message in result.stdout.splitlines()
    out = tmp_path / "out" / name.removeprefix("run-").removesuffix(".yaml")
    assert sorted(path.name for path in out.iterdir()) == sorted([log, *PREPARED_FILES])
    summary = result_json(out)["summary"]
    # The stand-in has no version: under --mock git does not run (here the stand-in is inside a checkout of SVTSW).
    assert summary["versions"] == {"mosaixTest": None}
    assert summary["fpga"] == {"loaded": ["mosaix_test_system-v2.15.0.bit"], "now": "mosaix_test_system-v2.15.0.bit"}
    assert summary["safeState"] == "not needed"
    if name == "run-sequence.yaml":
        assert summary["resultFolder"].endswith("_CHIP-0001_WaferPrimaryTestingSequence")
    # A second run needs another folder.
    again = run_its3tool(["--mock", "run", f"examples/{name}", "--no-log-file"], cwd=tmp_path, timeout=TIMEOUT_S)
    assert again.returncode == 1
    assert "is not empty: every run needs its own folder" in again.stdout


# The scope (#497).


@pytest.mark.parametrize("name, model, address", [
    ("scope-settings-labmaster-mcm.json5", "labmaster_mcm", "TCPIP0::192.0.2.30::inst0::INSTR"),
    ("scope-settings-dsa91204a.json5", "dsa91204a", "TCPIP0::192.0.2.31::5025::SOCKET"),
])
def test_the_scope_files_of_today_as_examples(name, model, address):
    scope = example_document(name)
    # The value of the key scope of a setup configuration, with an example address: it passes the checks.
    check_scope(scope, "setupConfig")
    assert (scope["model"], scope["address"]) == (model, address)
    # The settings are the values of today's scope file, the defaults of the model, in the same order; without the two
    # keys that the tool sets.
    assert scope["settings"] == DEFAULTS[model]
    assert list(scope["settings"]) == list(DEFAULTS[model])
    assert not {"visa_address", "output_dir"} & set(scope["settings"])


def test_the_example_with_a_scope_runs(bench, out):
    setup = example_document("setup-config-scope.json5")
    assert setup["scope"]["dryRun"] is False  # as at a setup; --mock and this test make it a dry run
    setup["scope"]["dryRun"] = True
    reply, _ = run_sequence(bench, out, example_document("test-config-prbs-txvdd-sweep-scope.json5"), setup)
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", "Sequence SUCCESS: wafer_prbs_txvdd_sweep_scope on CHIP-0001")
    assert data["summary"]["scope"] == {"captures": 2, "sawDriving": True, "ended": "caller_stopped", "dryRun": True, "error": None}
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "program_mts.py", "set_daq.py", "program_mts.py", "RunSequence"]


def test_the_scope_script_file_holds_the_example_documents():
    [step] = yaml.safe_load(example_text("run-scope-test.yaml"))
    assert step["command"] == "RunTest"
    assert step["params"] == {
        "testType": "Sequence",
        "testConfig": example_document("test-config-prbs-txvdd-sweep-scope.json5"),
        "setupConfig": example_document("setup-config-scope.json5"),
        "dut": {"name": "CHIP-0001"},
        "outputDir": "out/scope-test",
    }


def test_the_scope_script_file_runs_with_mock(tmp_path):
    # The done-when of #497: SUCCESS, and scope/ with one file of the dry run per drive.
    (tmp_path / "examples").mkdir()
    (tmp_path / "examples" / "run-scope-test.yaml").write_text(example_text("run-scope-test.yaml"), encoding="utf-8")
    result = run_its3tool(["--mock", "run", "examples/run-scope-test.yaml", "--no-log-file"], cwd=tmp_path, timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "OK Sequence SUCCESS: wafer_prbs_txvdd_sweep_scope on CHIP-0001" in result.stdout.splitlines()
    out = tmp_path / "out" / "scope-test"
    assert sorted(path.name for path in out.iterdir()) == sorted([
        "RunSequence.log", "environment.log", "program_mts.log", "result.json", "set_daq.log", "scope", "scope-settings.json",
        "mosaix_scope_mode.json", "mosaix_scope_mode.stop",
    ])
    files = sorted(path.name for path in (out / "scope").iterdir())
    assert len(files) == len(SCOPE_DRIVES)
    for file, drive in zip(files, SCOPE_DRIVES):
        assert file.startswith(f"CHIP-0001_HsChannelPattern_PRBS31_{drive}_") and file.endswith(".DRYRUN.txt"), file
    summary = result_json(out)["summary"]
    assert summary["scope"] == {"captures": 2, "sawDriving": True, "ended": "caller_stopped", "dryRun": True, "error": None}
    assert summary["fpga"]["loaded"] == ["mosaix_test_system-v2.15.0.bit", "mosaix_link_test-v2.15.0.bit"]
