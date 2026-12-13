"""The documents in the forms that an agent sends: the texts as the database holds them, JSON or JSON5."""

from __future__ import annotations

import json

from conftest import csv_lines, example_document, example_text, result_json, sweep


def test_the_setup_configuration_as_json5_text_and_the_test_configuration_as_json_text(setup_config, tmp_path):
    test_text = example_text("test-config-voltage-sweep.json").replace('"settleSeconds": 0.2', '"settleSeconds": 0')
    setup_text = example_text("setup-config.json5")
    assert "//" in setup_text  # a real JSON5 text, with a comment
    reply, _ = sweep(test_text, setup_text, tmp_path / "text")
    assert reply.data["resultStatus"] == "SUCCESS"
    result = result_json(tmp_path / "text")
    assert result["setupConfig"] == setup_config
    assert result["testConfig"]["stepVoltage"] == 5

    # The same numbers as with the documents as objects.
    sweep(json.loads(test_text), setup_config, tmp_path / "objects")
    assert csv_lines(tmp_path / "text") == csv_lines(tmp_path / "objects")


def test_the_setup_configuration_as_json_text(sweep_config, setup_config, out):
    reply, _ = sweep(json.dumps(sweep_config), json.dumps(setup_config), out)
    assert reply.data["resultStatus"] == "SUCCESS"


def test_a_json5_text_with_a_key_given_twice_is_refused(sweep_config, out):
    setup_text = "{powerSupply: {address: '192.0.2.21', maxVoltage: 120}, voltmeter: {address: '192.0.2.20'}, voltmeter: {}}"
    reply, _ = sweep(sweep_config, setup_text, out)
    assert reply.error == {"code": 400, "message": "setupConfig: the key 'voltmeter' is given twice"}
    assert not out.exists()


def test_the_example_setup_configuration_is_json5_not_json():
    # The file is JSON5 on purpose: the database may hold JSON5, and the tool must read it.
    try:
        json.loads(example_text("setup-config.json5"))
    except ValueError:
        pass
    else:
        raise AssertionError("setup-config.json5 is plain JSON")
    assert set(example_document("setup-config.json5")) == {"powerSupply", "voltmeter"}
