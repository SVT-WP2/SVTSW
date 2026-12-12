"""The checks before a test starts: a refusal is an Error reply 400, nothing runs, and no file is written."""

from __future__ import annotations

import copy

import pytest

from conftest import result_json, self_check, sweep

from dummytool.voltage_sweep import check_sweep


def refused(reply, out) -> str:
    """The message of an Error reply 400, after a check that nothing ran."""
    assert not reply.ok
    assert reply.error["code"] == 400
    assert not out.exists()
    return reply.error["message"]


def with_setup(setup_config: dict, instrument: str, **changes) -> dict:
    setup = copy.deepcopy(setup_config)
    setup[instrument].update(changes)
    return setup


@pytest.mark.parametrize("changes, start", [
    ({"stopVoltage": 5}, "testConfig: stopVoltage (5 V) is below startVoltage (10 V)"),
    ({"startVoltage": 0, "stepVoltage": 0.001}, "testConfig: the sweep has more than 10000 points: make stepVoltage larger"),
    ({"stopVoltage": 500}, "testConfig: stopVoltage (500 V) is above the limit of the power supply, setupConfig: powerSupply.maxVoltage (120 V)"),
    ({"stopVoltage": 120.5}, "testConfig: stopVoltage (120.5 V) is above the limit"),
    # The checks of the kit, from the schema of the test type.
    ({"startVoltage": -1}, "testConfig: invalid value for 'startVoltage': -1 is below the minimum 0"),
    ({"stepVoltage": 0}, "testConfig: invalid value for 'stepVoltage': 0 is below the minimum 0.001"),
    ({"settleSeconds": 61}, "testConfig: invalid value for 'settleSeconds': 61 is above the maximum 60"),
    ({"stopVoltage": "high"}, "testConfig: invalid type for 'stopVoltage': expected number"),
    ({"stepVoltage": None}, "testConfig: missing required key 'stepVoltage'"),
    ({"simulate": [1]}, "testConfig: invalid type for 'simulate': expected object"),
    # A key that the test type does not read is refused by the kit.
    ({"stopVoltag": 50}, "testConfig: unknown key 'stopVoltag'"),
])
def test_each_rule_of_the_test_configuration(sweep_config, setup_config, out, changes, start):
    message = refused(sweep({**sweep_config, **changes}, setup_config, out)[0], out)
    assert message.startswith(start), message


@pytest.mark.parametrize("simulate, start", [
    ({"failAtStpe": 3}, "testConfig: unknown key 'simulate.failAtStpe' (the switches: resistanceOhm, skipSteps, failAtStep, "),
    ({"resistanceOhm": 0}, "testConfig: simulate.resistanceOhm must be a number above 0"),
    ({"resistanceOhm": "1k"}, "testConfig: simulate.resistanceOhm must be a number above 0"),
    ({"resistanceOhm": True}, "testConfig: simulate.resistanceOhm must be a number above 0"),
    ({"skipSteps": 3}, "testConfig: simulate.skipSteps must be a list of whole numbers of 1 or above"),
    ({"skipSteps": [3, 0]}, "testConfig: simulate.skipSteps must be a list of whole numbers of 1 or above"),
    ({"skipSteps": [3.5]}, "testConfig: simulate.skipSteps must be a list of whole numbers of 1 or above"),
    ({"failAtStep": 0}, "testConfig: simulate.failAtStep must be a whole number of 1 or above"),
    ({"errorAtStep": "5"}, "testConfig: simulate.errorAtStep must be a whole number of 1 or above"),
    ({"hangAtStep": 2.5}, "testConfig: simulate.hangAtStep must be a whole number of 1 or above"),
    ({"crashAtStep": True}, "testConfig: simulate.crashAtStep must be a whole number of 1 or above"),
    ({"cleanupFails": "yes"}, "testConfig: simulate.cleanupFails must be true or false"),
])
def test_each_rule_of_the_switches(sweep_config, setup_config, out, simulate, start):
    message = refused(sweep({**sweep_config, "simulate": simulate}, setup_config, out)[0], out)
    assert message.startswith(start), message


SETUP_RULES = [
    ("powerSupply", {"maxVoltage": None}, "setupConfig: powerSupply.maxVoltage must be a number above 0"),
    ("powerSupply", {"maxVoltage": 0}, "setupConfig: powerSupply.maxVoltage must be a number above 0"),
    ("powerSupply", {"maxVoltage": "120"}, "setupConfig: powerSupply.maxVoltage must be a number above 0"),
    ("powerSupply", {"maxVoltage": True}, "setupConfig: powerSupply.maxVoltage must be a number above 0"),
    ("powerSupply", {"address": None}, "setupConfig: powerSupply.address must be a text that is not empty"),
    ("powerSupply", {"address": " "}, "setupConfig: powerSupply.address must be a text that is not empty"),
    ("voltmeter", {"address": 20}, "setupConfig: voltmeter.address must be a text that is not empty"),
    ("powerSupply", {"address": "192.0.2.21\nOUTPUT OFF"},
     "setupConfig: powerSupply.address must not have a line break, a tab or another control character"),
    ("voltmeter", {"address": "192.0.2.20\t"},
     "setupConfig: voltmeter.address must not have a line break, a tab or another control character"),
    ("powerSupply", {"model": 100}, "setupConfig: powerSupply.model must be a text"),
    ("voltmeter", {"model": ["SIM-VM-6"]}, "setupConfig: voltmeter.model must be a text"),
]


@pytest.mark.parametrize("instrument, changes, message", SETUP_RULES)
def test_each_rule_of_the_setup_configuration(sweep_config, setup_config, out, instrument, changes, message):
    setup = with_setup(setup_config, instrument, **changes)
    assert refused(sweep(sweep_config, setup, out)[0], out) == message


@pytest.mark.parametrize("instrument, changes, message", SETUP_RULES)
def test_self_check_checks_the_setup_configuration_the_same_way(setup_config, out, instrument, changes, message):
    setup = with_setup(setup_config, instrument, **changes)
    assert refused(self_check({}, setup, out)[0], out) == message


def test_a_setup_configuration_without_max_voltage(sweep_config, setup_config, out):
    del setup_config["powerSupply"]["maxVoltage"]
    assert refused(sweep(sweep_config, setup_config, out)[0], out) == "setupConfig: powerSupply.maxVoltage must be a number above 0"


@pytest.mark.parametrize("setup, message", [
    ({"voltmeter": {"address": "192.0.2.20"}}, "setupConfig: missing required key 'powerSupply'"),
    ({"powerSupply": "192.0.2.21", "voltmeter": {"address": "192.0.2.20"}}, "setupConfig: invalid type for 'powerSupply': expected object"),
])
def test_the_kit_checks_that_the_two_keys_are_objects(sweep_config, out, setup, message):
    assert refused(sweep(sweep_config, setup, out)[0], out) == message


def test_a_key_that_the_tool_does_not_know_is_accepted_in_the_setup_configuration(sweep_config, setup_config, out):
    setup_config["chiller"] = {"address": "192.0.2.30"}
    setup_config["powerSupply"]["channel"] = 2
    reply, _ = sweep(sweep_config, setup_config, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert result_json(out)["setupConfig"]["chiller"] == {"address": "192.0.2.30"}
    assert result_json(out)["setupConfig"]["powerSupply"]["channel"] == 2


def test_the_model_is_optional(sweep_config, setup_config, out):
    del setup_config["powerSupply"]["model"]
    setup_config["voltmeter"]["model"] = None
    assert sweep(sweep_config, setup_config, out)[0].data["resultStatus"] == "SUCCESS"


def test_a_switch_that_is_null_counts_as_not_given(sweep_config, setup_config, out):
    simulate = {"resistanceOhm": None, "skipSteps": None, "failAtStep": None, "cleanupFails": None}
    reply, _ = sweep({**sweep_config, "simulate": simulate}, setup_config, out)
    assert reply.data["message"] == "VoltageSweep SUCCESS: 19 of 19 points"


def test_the_limit_of_10000_points():
    setup = {"powerSupply": {"address": "192.0.2.21", "maxVoltage": 1e308}, "voltmeter": {"address": "192.0.2.20"}}
    config = {"startVoltage": 0, "stopVoltage": 9.999, "stepVoltage": 0.001, "simulate": None}
    check_sweep(config, setup, {"name": "CHIP-0001"})  # 10000 points
    with pytest.raises(Exception, match="more than 10000 points"):
        check_sweep({**config, "stopVoltage": 10}, setup, {"name": "CHIP-0001"})  # 10001 points
    # A range so large that the division gives infinity.
    with pytest.raises(Exception, match="more than 10000 points"):
        check_sweep({**config, "stopVoltage": 1e308}, setup, {"name": "CHIP-0001"})


@pytest.mark.parametrize("simulate, start", [
    ({"noAnswerFrom": "chiller"}, "testConfig: simulate.noAnswerFrom must be powerSupply or voltmeter"),
    ({"noAnswer": "voltmeter"}, "testConfig: unknown key 'simulate.noAnswer' (the switches: noAnswerFrom)"),
])
def test_the_rules_of_self_check(setup_config, out, simulate, start):
    assert refused(self_check({"simulate": simulate}, setup_config, out)[0], out) == start


def test_an_output_folder_that_is_not_empty_is_409(sweep_config, setup_config, out):
    out.mkdir()
    (out / "old.txt").write_text("old\n", encoding="utf-8")
    reply, _ = sweep(sweep_config, setup_config, out)
    assert reply.error["code"] == 409 and "every run needs its own folder" in reply.error["message"]
    assert sorted(path.name for path in out.iterdir()) == ["old.txt"]
