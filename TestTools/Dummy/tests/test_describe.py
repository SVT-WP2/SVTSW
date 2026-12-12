"""describe: what a host reads at its start. Run as a host runs it, in a child process."""

from __future__ import annotations

import json

from conftest import run_dummytool


def describe(tmp_path) -> dict:
    result = run_dummytool(["describe"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_the_tool_the_family_and_the_profile(tmp_path):
    out = describe(tmp_path)
    assert (out["tool"], out["version"], out["contract"]) == ("dummy-tool", "0.1.0", "0.2")
    assert out["family"] == "Dummy"
    assert out["profiles"] == ["test/0.1"]
    assert [command["name"] for command in out["commands"]] == ["RunTest", "ShowStatus", "Shutdown"]
    run_test = out["commands"][0]
    assert run_test["interruptible"] is True and run_test["long"] is True and run_test["changesMachine"] is True


def test_the_test_types_with_their_schemas_and_grace_times(tmp_path):
    types = {test_type["name"]: test_type for test_type in describe(tmp_path)["testTypes"]}
    assert list(types) == ["SelfCheck", "VoltageSweep"]

    sweep = types["VoltageSweep"]
    assert sweep["abortGraceSeconds"] == 10
    assert list(sweep["testConfig"]) == ["startVoltage", "stopVoltage", "stepVoltage", "settleSeconds", "currentLimit", "simulate"]
    config = sweep["testConfig"]
    assert {key: config[key]["required"] for key in config} == {
        "startVoltage": True, "stopVoltage": True, "stepVoltage": True,
        "settleSeconds": False, "currentLimit": False, "simulate": False,
    }
    assert {key: config[key]["type"] for key in config} == {
        "startVoltage": "number", "stopVoltage": "number", "stepVoltage": "number",
        "settleSeconds": "number", "currentLimit": "number", "simulate": "object",
    }
    assert config["startVoltage"]["minimum"] == 0
    assert config["stepVoltage"]["minimum"] == 0.001
    assert (config["settleSeconds"]["default"], config["settleSeconds"]["minimum"], config["settleSeconds"]["maximum"]) == (0.2, 0, 60)

    check = types["SelfCheck"]
    assert check["abortGraceSeconds"] == 5
    assert list(check["testConfig"]) == ["delaySeconds", "simulate"]
    assert check["testConfig"]["delaySeconds"]["default"] == 0.2

    # One setup configuration serves both test types.
    for test_type in (sweep, check):
        assert list(test_type["setupConfig"]) == ["powerSupply", "voltmeter"]
        assert all(key["type"] == "object" and key["required"] for key in test_type["setupConfig"].values())
        assert "maxVoltage" in test_type["setupConfig"]["powerSupply"]["description"]
