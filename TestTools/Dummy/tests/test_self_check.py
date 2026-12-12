"""SelfCheck, in this process: both instruments answer, or one does not."""

from __future__ import annotations

import logging

from conftest import log_actions, self_check


def test_both_answer(setup_config, out):
    reply, events = self_check({"delaySeconds": 0}, setup_config, out)
    data = reply.data
    assert data["resultStatus"] == "SUCCESS"
    assert data["message"] == "SelfCheck SUCCESS: Both instruments answer"
    assert data["summary"] == {"powerSupply": "ok", "voltmeter": "ok"}
    assert data["files"] == ["instruments.log", "result.json"]
    assert log_actions(out) == ["powerSupply 192.0.2.21 IDENTIFY ok", "voltmeter 192.0.2.20 IDENTIFY ok"]
    assert [event["data"] for event in events] == [
        {"step": 1, "totalSteps": 2, "percent": 50.0, "message": "power supply: ok"},
        {"step": 2, "totalSteps": 2, "percent": 100.0, "message": "voltmeter: ok"},
    ]


def test_the_power_supply_does_not_answer(setup_config, out, caplog):
    with caplog.at_level(logging.INFO):
        reply, events = self_check({"delaySeconds": 0, "simulate": {"noAnswerFrom": "powerSupply"}}, setup_config, out)
    # Returned, not raised: a raised error would give the same reply, but the kit would log it as a failure of the test,
    # with its traceback.
    assert [record.getMessage() for record in caplog.records if record.levelno >= logging.ERROR] == []
    assert "SelfCheck ERROR: The power supply at 192.0.2.21 does not answer" in caplog.text
    data = reply.data
    # An error of the setup, returned by the test: the reply is a Success with resultStatus ERROR.
    assert reply.ok
    assert data["resultStatus"] == "ERROR"
    assert data["message"] == "SelfCheck ERROR: The power supply at 192.0.2.21 does not answer"
    assert data["summary"] == {"powerSupply": "no answer", "voltmeter": "not asked"}
    assert log_actions(out) == ["powerSupply 192.0.2.21 IDENTIFY no answer"]
    assert len(events) == 1


def test_the_voltmeter_does_not_answer(setup_config, out):
    reply, _ = self_check({"delaySeconds": 0, "simulate": {"noAnswerFrom": "voltmeter"}}, setup_config, out)
    data = reply.data
    assert data["resultStatus"] == "ERROR"
    assert data["message"] == "SelfCheck ERROR: The voltmeter at 192.0.2.20 does not answer"
    assert data["summary"] == {"powerSupply": "ok", "voltmeter": "no answer"}
    assert log_actions(out) == ["powerSupply 192.0.2.21 IDENTIFY ok", "voltmeter 192.0.2.20 IDENTIFY no answer"]


def test_the_defaults(setup_config, out):
    reply, _ = self_check({}, setup_config, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert reply.data["summary"] == {"powerSupply": "ok", "voltmeter": "ok"}
