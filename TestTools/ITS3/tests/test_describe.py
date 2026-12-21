"""describe: what the agent of a setup reads at its start. Run as a host runs it, in a child process: without a local
file, with `--mock`, and with a local file."""

from __future__ import annotations

import json

import pytest

from conftest import run_its3tool

SEQUENCE_KEYS = ["sequence", "sequenceContent", "options", "firmware", "scopeCapture", "timeoutMinutes"]
SINGLE_TEST_KEYS = ["test", "testContent", "options", "firmware", "scopeCapture", "timeoutMinutes"]
SETUP_KEYS = ["testSystem", "testSystemContent", "output", "power", "fpga", "daq", "scope"]


def describe(cwd, *before: str) -> dict:
    result = run_its3tool([*before, "describe"], cwd=cwd)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


@pytest.mark.parametrize("before", [(), ("--mock",)])
def test_the_tool_the_family_and_the_test_types(tmp_path, before):
    out = describe(tmp_path, *before)
    assert (out["tool"], out["version"], out["contract"]) == ("its3-tool", "0.1.0", "0.2")
    assert out["family"] == "ITS3"
    assert out["profiles"] == ["test/0.1"]
    assert [command["name"] for command in out["commands"]] == ["RunTest", "ShowStatus", "Shutdown"]
    assert [test_type["name"] for test_type in out["testTypes"]] == ["Sequence", "SingleTest"]
    assert [test_type["abortGraceSeconds"] for test_type in out["testTypes"]] == [180, 180]


def test_the_keys_of_both_documents(tmp_path):
    sequence, single_test = describe(tmp_path)["testTypes"]
    test, setup = sequence["testConfig"], sequence["setupConfig"]
    assert list(test) == SEQUENCE_KEYS
    assert list(setup) == SETUP_KEYS
    assert {key: test[key]["type"] for key in test} == {
        "sequence": "string", "sequenceContent": "object", "options": "array", "firmware": "string", "scopeCapture": "boolean",
        "timeoutMinutes": "number",
    }
    assert [key for key in test if test[key]["required"]] == ["timeoutMinutes"]
    assert (test["timeoutMinutes"]["minimum"], test["timeoutMinutes"]["maximum"]) == (1, 2880)
    assert (test["options"]["default"], test["firmware"]["default"], test["scopeCapture"]["default"]) == ([], "testSystem", False)
    assert test["firmware"]["choices"] == ["testSystem", "linkTest"]
    assert {key: setup[key]["type"] for key in setup} == {
        "testSystem": "string", "testSystemContent": "object", "output": "string", "power": "object", "fpga": "object",
        "daq": "object", "scope": "object",
    }
    assert [key for key in setup if setup[key]["required"]] == ["output", "power", "daq"]
    # Every key says what it is.
    assert all(entry["description"] for entry in [*test.values(), *setup.values()])
    assert "reset-tile-status" in test["options"]["description"]
    assert "programSetup" in setup["fpga"]["description"] and "daqProfile" in setup["power"]["description"]
    # SingleTest: the same setup configuration, and its own test type configuration.
    assert single_test["setupConfig"] == setup
    single = single_test["testConfig"]
    assert list(single) == SINGLE_TEST_KEYS
    assert {key: single[key]["type"] for key in single} == {
        "test": "string", "testContent": "object", "options": "array", "firmware": "string", "scopeCapture": "boolean",
        "timeoutMinutes": "number",
    }
    assert [key for key in single if single[key]["required"]] == ["timeoutMinutes"]
    assert single["options"]["default"] == [] and "none today" in single["options"]["description"]
    assert "Configs/TestConfigs/" in single["test"]["description"] and "RunTest" in single["timeoutMinutes"]["description"]
    assert {key: single[key] for key in ("firmware", "scopeCapture")} == {key: test[key] for key in ("firmware", "scopeCapture")}
    assert single_test["summary"] == "Run RunTest of the ITS3 test programs on one chip, and read its result"


def test_describe_with_a_local_file(bench):
    out = describe(bench.folder, "--config", str(bench.local_file))
    assert out["family"] == "ITS3"
