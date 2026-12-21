"""The tests of today as documents (#498): examples/catalogue.json, the documents that it names, and the page for the
ITS3 team (docs/from-the-script.md).

- The catalogue: its keys; every file once; every document of examples/ in it; the names fit the columns of the
  database, and the name of a setup configuration is built from the name of the setup; the notes.
- Each document says what today's config files say. What those files say is written down below, independent of the
  catalogue: the line of each configuration (TODAY), the setup configuration of the file of today that holds it
  (SETUP_OF), what each such setup configuration gives a command line (TODAY_SETUP), and the trigger words of the
  firmware (LINK_TEST_TRIGGERS). Words of the command lines and names of the catalogue only, never a value of a
  laboratory; the tests need no branch of the bench. The catalogue must name SETUP_OF for each test configuration.
- Each of the 16 test configurations runs through the checks of the tool and to SUCCESS with `its3tool --mock run`, with
  the setup configuration that the catalogue names for it, the two documents as the texts that the database keeps. The
  programs of the stand-in record what they got: their command lines must be those of today word for word, built from
  TODAY, SETUP_OF and TODAY_SETUP (not from the catalogue), with the paths of the stand-in for the firmware files and
  the chip of the tests for {chip_name}. So a test configuration that names another setup configuration than the one of
  its file of today fails here too, unless the two give the same command lines.
- No file of examples/ and no page of the tool holds a value of a laboratory, by its form (`found_in`, which names its
  limits); the copies of today's config files in the page have example values only, by their keys; the page names
  every key of today's config files.
- The block standinCases (#499): the cases of the stand-in as one more test type, only for a simulated setup, which
  only `seed-its3.mjs --with-standin-cases` reads: its keys, its documents, and each case that ends by itself runs
  with `its3tool --mock run` to the end that its note says.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import sys

import json5
import pytest
import yaml

from conftest import (
    CHIP, EXAMPLES, TIMEOUT_S, TOOL_ROOT, catalogue, catalogue_files, example_document, example_text, result_json, run_its3tool,
    standin_case_files,
)

from its3tool.documents import SEQUENCE_CONFIG, SETUP_CONFIG, SINGLE_TEST_CONFIG
from its3tool.local import KEYS, STANDIN, STANDIN_FIRMWARE, STANDIN_FPGA, STANDIN_ROOT
from its3tool.scope.models import DEFAULTS
from its3tool.tool import tool

CATALOGUE = catalogue()
SETUPS = {config["name"]: config for config in CATALOGUE["setup"]["configurations"]}
CONFIGS = [(test_type, config) for test_type in CATALOGUE["testTypes"] for config in test_type["configurations"]]
CONFIG_IDS = [config["name"] for _, config in CONFIGS]
# The columns of the database (DbAgentNext/docs/database-schema.md): SvtTestSetup.name, SvtTestSetupConfig.name (unique
# in the whole table), SvtTestType.name (unique), SvtTestTypeConfig.name (unique in its test type), all varchar(100).
NAME_MAX = 100
PROGRAMS = {"Sequence": "RunSequence", "SingleTest": "RunTest"}
CONTENT_KEYS = ("testSystemContent", "sequenceContent", "testContent")

VERTICAL = "Configs/SetupConfigs/Probe/ts_mit_vertical.json5"
DME = "Configs/SetupConfigs/Probe/ts_mit_vertical_DME.json5"
SEQUENCES = "./{build_dir}/RunSequence Configs/SequenceConfigs"
TESTS = "./{build_dir}/RunTest Configs/TestConfigs"
WITH_P = "{setup_config} -c {chip_name} -p {power_profile} -o {output}"
# The lines of the lists Sequence of today's config files (its3_test_agent_config*.json of the branch of the bench), by
# the configuration that replaces each. The words in braces are those of today's script.
TODAY = {
    "Primary": f"{SEQUENCES}/wafer_primary_seq.json5 {WITH_P}",
    "Tile, full": f"{SEQUENCES}/wafer_tile_seq.json5 {WITH_P} --reset-tile-status",
    "Tile, minimal": f"{SEQUENCES}/wafer_tile_seq_min.json5 {WITH_P} --reset-tile-status",
    "Tile, HS ladder": f"{SEQUENCES}/wafer_tile_seq_hs_ladder.json5 {WITH_P}",
    "ADC": f"{SEQUENCES}/ADC_seq.json5 {WITH_P}",
    "HS channels, status reset": f"{SEQUENCES}/wafer_hsch_seq.json5 {WITH_P} --reset-hs-status",
    "HS channels": f"{SEQUENCES}/wafer_hsch_seq.json5 {WITH_P}",
    "HS channels, NJ test": f"{SEQUENCES}/wafer_hsch_seq_nj_test.json5 {WITH_P}",
    "PRBS": f"{SEQUENCES}/wafer_prbs_seq.json5 {WITH_P}",
    "PRBS, TXVDD sweep, crosstalk": f"{SEQUENCES}/wafer_prbs_txvdd_sweep_crosstalk.json5 {WITH_P}",
    "PRBS, TXVDD sweep, scope": f"{SEQUENCES}/wafer_prbs_txvdd_sweep_scope.json5 {WITH_P}",
    "SBB crosstalk fault search": f"{SEQUENCES}/sbb_crosstalk_faultsearch.json5 {WITH_P}",
    "PRBS31, 5 Gbps, scope scan": f"{TESTS}/HsChannel/pattern_prbs31_5gbps_scope_scan.json5 {WITH_P}",
    "PRBS31, 10 Gbps, scope scan": f"{TESTS}/HsChannel/pattern_prbs31_10gbps_scope_scan.json5 {WITH_P}",
    "Impedance, float": f"{TESTS}/ImpedanceMeasurement/float.json5 {{setup_config}} -c {{chip_name}} -o {{output}}",
    "Impedance, common": f"{TESTS}/ImpedanceMeasurement/common.json5 {{setup_config}} -c {{chip_name}} -o {{output}}",
}
# The setup configuration of the file of today that holds each line (in the comment: the files). Names only.
SETUP_OF = {
    "Primary": "Vertical card, SMU",  # its3_test_agent_config.json, _er2b, _thinned, _prim_only, _tile_min
    "Tile, full": "Vertical card, SMU",  # its3_test_agent_config.json, _er2b, _thinned
    "Tile, minimal": "Vertical card, SMU",  # _tile_min
    "Tile, HS ladder": "Vertical card, power supply",  # _er2b_tile_ladder
    "ADC": "Vertical card, SMU",  # its3_test_agent_config.json, _er2b, _thinned
    "HS channels, status reset": "Vertical card, SMU",  # its3_test_agent_config.json, _er2b, _thinned
    "HS channels": "Vertical card, SMU",  # _hsch
    "HS channels, NJ test": "Vertical card, SMU",  # _nj
    "PRBS": "Vertical card, SMU",  # its3_test_agent_config.json, _er2b, _thinned
    "PRBS, TXVDD sweep, crosstalk": "Vertical card, power supply",  # _er2b_txvdd_sweep
    "PRBS, TXVDD sweep, scope": "DME with scope, power supply",  # _er2b_txvdd_sweep_scope
    "SBB crosstalk fault search": "Vertical card, power supply",  # _er2b_sbb
    "PRBS31, 5 Gbps, scope scan": "DME with scope, SMU",  # _scope
    "PRBS31, 10 Gbps, scope scan": "DME with scope, SMU",  # _scope
    "Impedance, float": "Vertical card, impedance",  # _thinned_impedance
    "Impedance, common": "Vertical card, impedance",  # _thinned_impedance
}
# What today's config files give each setup configuration: setup_config, power_profile and output of the command
# lines, the -s of set_daq.py in the line of Initialization, fpga_program_setup, and scope_capture (the values that a
# document carries). Every file of today calls program_mts.py with --no-spi.
SCOPE_TODAY = {"model": "labmaster_mcm", "points": 1000000, "timeoutSeconds": 3600, "joinTimeoutSeconds": 120, "dryRun": False}
TODAY_SETUP = {
    "Vertical card, SMU": {"setup_config": VERTICAL, "power_profile": "smu", "output": "staging", "daq": "smu",
                           "fpga_program_setup": "prober_mit", "scope": None},
    "Vertical card, power supply": {"setup_config": VERTICAL, "power_profile": "rs_ps", "output": "staging", "daq": "ps",
                                    "fpga_program_setup": "prober_mit", "scope": None},
    "DME with scope, power supply": {"setup_config": DME, "power_profile": "rs_ps", "output": "staging", "daq": "ps",
                                     "fpga_program_setup": "prober_mit_DME", "scope": {**SCOPE_TODAY, "preCaptureDelaySeconds": 3}},
    "DME with scope, SMU": {"setup_config": DME, "power_profile": "smu", "output": "local", "daq": "smu",
                            "fpga_program_setup": "prober_mit_DME", "scope": {**SCOPE_TODAY, "preCaptureDelaySeconds": 1.5}},
    # power_profile imp: the RunTest lines of this file have no -p.
    "Vertical card, impedance": {"setup_config": VERTICAL, "power_profile": None, "output": "staging", "daq": "imp",
                                 "fpga_program_setup": "prober_mit", "scope": None},
}
# The trigger words of today (fpga_link_test_trigger of every file): a line that holds one runs on the link test
# firmware. Two files have no key of the FPGA (_nj, _tile_min): the firmware of their lines comes from the other files.
LINK_TEST_TRIGGERS = ("wafer_prbs_seq", "wafer_hsch_seq_nj_test", "wafer_prbs_txvdd_sweep", "pattern_prbs31_5gbps_scope_scan",
                      "pattern_prbs31_10gbps_scope_scan")
# The firmware files: version 2.15.0, as every file of today but two (to confirm at the bench).
FIRMWARE = {"testSystem": "mosaix_test_system-v2.15.0.bit", "linkTest": "mosaix_link_test-v2.15.0.bit"}
# The times of the tests: the generous limits of the ticket, until the ITS3 team sets the real ones.
TIMEOUT_MINUTES = {"Primary": 30, "Tile, full": 360, "ADC": 30, "HS channels, status reset": 120, "HS channels": 120,
                   "Tile, minimal": 120}
TIMEOUT_OTHERS = 240


def comment_text(text: str) -> str:
    """The comments of a JSON5 document as one line of words."""
    return " ".join(" ".join(line.strip().removeprefix("//").split()) for line in text.splitlines() if line.strip().startswith("//"))


def today_of(config: dict) -> dict:
    """What the file of today of a test configuration gives its command lines: from SETUP_OF, never from the catalogue."""
    return TODAY_SETUP[SETUP_OF[config["name"]]]


def today_line(config: dict) -> list[str]:
    """The line of today for a test configuration, with the values of its file of today and the chip of the tests: a list
    of words."""
    today = today_of(config)
    return TODAY[config["name"]].format(build_dir="build", setup_config=today["setup_config"], chip_name=CHIP,
                                        power_profile=today["power_profile"], output=today["output"]).split(" ")


# The catalogue.


def test_the_catalogue_has_the_one_setup_and_the_test_types_of_today():
    # standinCases: the cases of the stand-in, for a simulated setup only (#499; below).
    assert list(CATALOGUE) == ["about", "family", "setup", "testTypes", "standinCases"]
    assert CATALOGUE["family"] == tool.family == "ITS3"
    setup = CATALOGUE["setup"]
    assert list(setup) == ["name", "configurationName", "configurations"]
    assert list(SETUPS) == list(TODAY_SETUP)
    assert [config["name"] for config in setup["configurations"] if config["default"]] == ["Vertical card, SMU"]
    for config in setup["configurations"]:
        assert list(config) == ["name", "file", "default", "note"], config["name"]
        assert isinstance(config["default"], bool)
    assert [test_type["name"] for test_type in CATALOGUE["testTypes"]] == [
        "ITS3 wafer primary", "ITS3 wafer tile", "ITS3 ADC", "ITS3 HS channels", "ITS3 PRBS", "ITS3 SBB crosstalk",
        "ITS3 HS channel pattern", "ITS3 impedance"]
    for test_type in CATALOGUE["testTypes"]:
        assert list(test_type) == ["name", "familyTestType", "configurations"], test_type["name"]
        assert test_type["familyTestType"] in tool.test_types
        for config in test_type["configurations"]:
            assert list(config) == ["name", "file", "setupConfiguration", "note"], config["name"]
            # Its tests use the setup configuration of its file of today.
            assert config["setupConfiguration"] == SETUP_OF[config["name"]], config["name"]
    # Every command line of today has its configuration, and no other.
    assert sorted(config["name"] for _, config in CONFIGS) == sorted(TODAY) == sorted(SETUP_OF)
    assert set(SETUP_OF.values()) == set(TODAY_SETUP)


def test_the_catalogue_names_every_file_once_and_every_document_of_the_examples():
    files = catalogue_files()
    assert len(files) == len(set(files)) == 5 + 16
    for file in files:
        assert (EXAMPLES / file).is_file(), file
        assert file.endswith(".json5")
    # Every document of examples/ is in the catalogue (the script files of run hold some of them: test_examples.py).
    documents = sorted(path.name for path in EXAMPLES.iterdir() if path.name.startswith(("setup-config", "test-config")))
    assert documents == sorted(files)
    assert all(file.startswith("setup-config") for file in files[:5]) and all(file.startswith("test-config") for file in files[5:])


def test_every_name_fits_its_column_and_the_names_of_the_setup_configurations_are_built_from_the_name_of_the_setup():
    setup = CATALOGUE["setup"]
    assert len(setup["name"]) <= NAME_MAX
    # The name of a setup configuration is unique in the whole table: it starts with the name of the setup.
    assert setup["configurationName"] == "{setup}: {name}"
    built = [setup["configurationName"].format(setup=setup["name"], name=name) for name in SETUPS]
    assert built[0] == "ITS3 simulated setup: Vertical card, SMU"
    assert len(set(built)) == len(built)
    for name in built:
        assert name.startswith(setup["name"] + ": ") and len(name) <= NAME_MAX, name
    # The longest name of a setup that keeps every name of a configuration in its column, for the copy of a team.
    assert NAME_MAX - len(": ") - max(len(name) for name in SETUPS) >= 60
    names = [test_type["name"] for test_type in CATALOGUE["testTypes"]]
    assert len(set(names)) == len(names)
    for test_type in CATALOGUE["testTypes"]:
        assert 0 < len(test_type["name"]) <= NAME_MAX and test_type["name"].startswith("ITS3 ")
        configs = [config["name"] for config in test_type["configurations"]]
        assert len(set(configs)) == len(configs), test_type["name"]
        for name in configs:
            assert 0 < len(name) <= NAME_MAX and name == name.strip(), name


@pytest.mark.parametrize("test_type, config", CONFIGS, ids=CONFIG_IDS)
def test_the_note_says_what_the_test_does_and_which_command_of_today_it_replaces(test_type, config):
    note = config["note"]
    # The command of today, in the words of today's script, and the files of today that hold it.
    assert f" It replaces the line {TODAY[config['name']]} of today's config file" in note, note
    assert "its3_test_agent_config" in note
    # What it does: the program and its description file, and the firmware.
    document = example_document(config["file"])
    key = "sequence" if test_type["familyTestType"] == "Sequence" else "test"
    assert f"{PROGRAMS[test_type['familyTestType']]} with {document[key]}, on the " in note
    assert ("link test firmware" if document["firmware"] == "linkTest" else "test system firmware") in note
    # The comment of the document names the same command and the configuration.
    text = comment_text(example_text(config["file"]))
    assert f'The configuration "{config["name"]}" of the test type "{test_type["name"]}"' in text
    assert f'Its tests use the setup configuration "{SETUP_OF[config["name"]]}".' in text
    assert " ".join(TODAY[config["name"]].split()) in text


@pytest.mark.parametrize("name", list(TODAY_SETUP))
def test_the_note_of_a_setup_configuration_names_the_files_of_today(name):
    note = SETUPS[name]["note"]
    assert "its3_test_agent_config" in note and "From the config file" in note, note
    assert f'The setup configuration "{name}" of the ITS3 setup' in comment_text(example_text(SETUPS[name]["file"]))


# Each document says what today's config files say.


@pytest.mark.parametrize("name", list(TODAY_SETUP))
def test_each_setup_configuration_says_what_its_files_of_today_say(name):
    document = example_document(SETUPS[name]["file"])
    today = TODAY_SETUP[name]
    assert document["testSystem"] == today["setup_config"]
    assert document["output"] == today["output"]
    assert document["power"] == {"profile": today["power_profile"], "daqProfile": today["daq"]}
    # program_mts.py <fpga_program_setup> <firmware> --no-spi; a real setup starts with alwaysProgram (question 4).
    assert document["fpga"] == {"programSetup": today["fpga_program_setup"], "noSpi": True, "alwaysProgram": True, "firmware": FIRMWARE}
    # remove_daq_status_file: true and an Initialization line with set_daq.py in every file.
    assert document["daq"] == {"prepare": True, "removeStatusFile": True}
    assert not set(CONTENT_KEYS) & set(document)
    if today["scope"] is None:
        assert document["scope"] is None
        return
    scope = document["scope"]
    assert {key: scope[key] for key in today["scope"]} == today["scope"]
    # An example address; the settings are those of today's scope file (the defaults of the model).
    assert scope["address"] == "TCPIP0::192.0.2.30::inst0::INSTR"
    assert scope["settings"] and all(DEFAULTS[scope["model"]][key] == value for key, value in scope["settings"].items())
    assert set(scope) == {*today["scope"], "address", "settings", "preCaptureDelaySeconds"}


@pytest.mark.parametrize("test_type, config", CONFIGS, ids=CONFIG_IDS)
def test_each_test_configuration_says_what_its_line_of_today_says(test_type, config):
    document = example_document(config["file"])
    line = TODAY[config["name"]].split(" ")
    program = PROGRAMS[test_type["familyTestType"]]
    assert line[0] == f"./{{build_dir}}/{program}"
    key = "sequence" if program == "RunSequence" else "test"
    assert list(document) == [key, "options", "firmware", "scopeCapture", "timeoutMinutes"]
    assert document[key] == line[1]
    assert document["options"] == [word.removeprefix("--") for word in line if word.startswith("--")]
    firmware = "linkTest" if any(trigger in TODAY[config["name"]] for trigger in LINK_TEST_TRIGGERS) else "testSystem"
    assert document["firmware"] == firmware
    # scope_capture of today watches every line of its two files (one by its trigger words, the other without any).
    assert document["scopeCapture"] is (today_of(config)["scope"] is not None)
    assert document["timeoutMinutes"] == TIMEOUT_MINUTES.get(config["name"], TIMEOUT_OTHERS)
    # The line of today has -p exactly when its file of today has a profile for the programs.
    assert ("-p" in line) is (today_of(config)["power_profile"] is not None)


def test_the_stand_in_has_every_file_that_a_document_names():
    # The description files, each with a block standin of a short run to SUCCESS (RunTest: the exit code 0, no result
    # line), the scope tests with the drive of the handshake (#497); the firmware files.
    for _, config in CONFIGS:
        document = example_document(config["file"])
        block = json.loads((STANDIN_ROOT / (document.get("sequence") or document["test"])).read_text(encoding="utf-8"))["standin"]
        assert block.get("result", "SUCCESS") == "SUCCESS" and block.get("exitCode", 0) == 0, config["name"]
        assert block["steps"] * block["stepSeconds"] <= 3, config["name"]
        assert not {"hangAtStep", "crashAtStep", "child", "ignoreInterrupt", "ignoreTerminate"} & set(block), config["name"]
        assert ("scope" in block) is document["scopeCapture"], config["name"]
    for name in SETUPS:
        document = example_document(SETUPS[name]["file"])
        assert (STANDIN_ROOT / document["testSystem"]).is_file()
        for file in document["fpga"]["firmware"].values():
            assert (STANDIN_FIRMWARE / file).is_file()


# Each test configuration runs with its setup configuration.


@pytest.mark.parametrize("test_type, config", CONFIGS, ids=CONFIG_IDS)
def test_each_test_configuration_runs_to_success_with_mock(tmp_path, test_type, config):
    """The two documents as texts, as the database keeps them, in a script file of run: the checks of the tool, then the
    test against the stand-in tree. The programs of the stand-in record their command lines (ITS3_STANDIN_CALLS) and the
    firmware that the simulated FPGA had (ITS3_STANDIN_FPGA). The expected command lines come from TODAY, SETUP_OF and
    TODAY_SETUP, not from the documents."""
    setup_file = SETUPS[config["setupConfiguration"]]["file"]
    step = {"command": "RunTest", "params": {
        "testType": test_type["familyTestType"], "testConfig": example_text(config["file"]),
        "setupConfig": example_text(setup_file), "dut": {"name": CHIP}, "outputDir": "out/test"}}
    (tmp_path / "test.yaml").write_text(yaml.safe_dump([step], sort_keys=False), encoding="utf-8")
    calls, fpga = tmp_path / "calls.jsonl", tmp_path / "fpga"
    env = {key: value for key, value in os.environ.items() if not key.startswith("ITS3_STANDIN_")}
    env.update(ITS3_STANDIN_CALLS=str(calls), ITS3_STANDIN_FPGA=str(fpga))
    result = run_its3tool(["--mock", "run", "test.yaml", "--no-log-file"], cwd=tmp_path, env=env, timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stdout + result.stderr
    document = example_document(config["file"])
    description = document.get("sequence") or document["test"]
    name = description.rsplit("/", 1)[1].removesuffix(".json5")
    assert f"OK {test_type['familyTestType']} SUCCESS: {name} on {CHIP}" in result.stdout
    summary = result_json(tmp_path / "out" / "test")["summary"]
    assert summary["reportedResult"] == ("SUCCESS" if test_type["familyTestType"] == "Sequence" else None)

    # The command lines of today, word for word: program_mts.py, set_daq.py, then the program.
    today = today_of(config)
    line = today_line(config)
    program = PROGRAMS[test_type["familyTestType"]]
    assert line[0] == f"./build/{program}"

    def load(firmware: str) -> tuple:
        return ("program_mts.py", [today["fpga_program_setup"], str(STANDIN_FIRMWARE / FIRMWARE[firmware]), "--no-spi"], str(STANDIN_FPGA))

    expected = [("setup.sh", ["load"], str(STANDIN_ROOT)), load("testSystem"),
                ("set_daq.py", [today["setup_config"], "-s", today["daq"]], str(STANDIN_ROOT))]
    firmware = "linkTest" if any(trigger in TODAY[config["name"]] for trigger in LINK_TEST_TRIGGERS) else "testSystem"
    if firmware == "linkTest":
        expected.append(load("linkTest"))
    expected.append((program, line[1:], str(STANDIN_ROOT)))
    recorded = [json.loads(text) for text in calls.read_text(encoding="utf-8").splitlines()]
    assert [(call["program"], call["args"], call["cwd"]) for call in recorded] == expected
    # The program ran with the firmware of its line of today.
    assert recorded[-1]["fpga"] == FIRMWARE[firmware]
    assert summary["fpga"]["now"] == FIRMWARE[firmware]
    if today["scope"] is not None:
        # Under --mock the capture is a dry run: one capture per drive of the stand-in.
        scope = summary["scope"]
        assert (scope["dryRun"], scope["sawDriving"], scope["ended"], scope["error"]) == (True, True, "caller_stopped", None)
        assert scope["captures"] >= 2
    else:
        assert summary["scope"] is None


# The cases of the stand-in (#499): only for a simulated setup.

STANDIN_CASES = CATALOGUE["standinCases"]
CASES = [config for test_type in STANDIN_CASES["testTypes"] for config in test_type["configurations"]]
# Each case: its sequence of the stand-in, its time limit, and for a case that ends by itself the outcome of its note
# (the result status, the message, the safe state: a result line is a normal end).
CASE_OUTCOMES = {
    "Fails": ("standin_fails", 30, ("FAILURE", f"Sequence FAILURE: standin_fails on {CHIP}", "not needed")),
    "Partly good": ("standin_partial", 30, ("PARTIAL_SUCCESS", f"Sequence PARTIAL_SUCCESS: standin_partial on {CHIP}", "not needed")),
    "Breaks": ("standin_error", 30, ("ERROR", f"Sequence ERROR: standin_error on {CHIP}", "not needed")),
    # It waits for its time limit (1 minute) or an abort: the run of the local stack shows it (progress.md, #499).
    "Hangs": ("standin_hangs", 1, None),
    # It waits for an abort (or its time limit): the same.
    "Ignores the interrupt": ("standin_ignores_interrupt", 5, None),
    "Crashes": ("standin_crashes", 30, (
        "ERROR", "Sequence ERROR: RunSequence was ended by signal 11 and without a result line: see RunSequence.log", "done")),
    "No result line": ("standin_no_result_line", 30, (
        "ERROR", "Sequence ERROR: RunSequence ended with exit code 1 and without a result line: see RunSequence.log", "done")),
}
SIMULATED_ONLY = "Only for a simulated setup (its3tool --mock): a case of the stand-in tree of the tool, not a test of the ITS3 team. "


def test_the_stand_in_cases_are_one_test_type_for_a_simulated_setup_only():
    assert list(STANDIN_CASES) == ["about", "testTypes"]
    assert STANDIN_CASES["about"].startswith("ONLY FOR A SIMULATED SETUP (its3tool --mock)")
    assert "--with-standin-cases" in STANDIN_CASES["about"]
    [test_type] = STANDIN_CASES["testTypes"]
    assert list(test_type) == ["name", "familyTestType", "configurations"]
    assert (test_type["name"], test_type["familyTestType"]) == ("ITS3 stand-in cases", "Sequence")
    assert test_type["name"] not in [other["name"] for other in CATALOGUE["testTypes"]]
    # A sequence that fails, one that is partly good, one that breaks, one that hangs, one that ignores the interrupt,
    # one that crashes, one without a result line: the cases of the ticket.
    assert [config["name"] for config in CASES] == list(CASE_OUTCOMES)
    for config in CASES:
        assert list(config) == ["name", "file", "setupConfiguration", "note"], config["name"]
        assert config["setupConfiguration"] == "Vertical card, SMU" and config["setupConfiguration"] in SETUPS
        assert config["note"].startswith(SIMULATED_ONLY), config["name"]
        assert len(config["name"]) <= NAME_MAX
    files = standin_case_files()
    assert len(set(files)) == len(files) == 7
    assert all(file.startswith("standin-case-") and file.endswith(".json5") for file in files)
    assert sorted(files) == sorted(path.name for path in EXAMPLES.iterdir() if path.name.startswith("standin-case-"))
    # The documents of today and the cases are apart: a seed without the option never sees a case.
    assert not set(files) & set(catalogue_files())


@pytest.mark.parametrize("config", CASES, ids=[config["name"] for config in CASES])
def test_each_case_names_its_sequence_of_the_stand_in(config):
    sequence, minutes, _ = CASE_OUTCOMES[config["name"]]
    document = example_document(config["file"])
    assert document == {"sequence": f"Configs/SequenceConfigs/{sequence}.json5", "options": [], "firmware": "testSystem",
                        "scopeCapture": False, "timeoutMinutes": minutes}
    assert (STANDIN_ROOT / document["sequence"]).is_file()
    assert f"Configs/SequenceConfigs/{sequence}.json5" in config["note"]
    # The comment says it first: only for a simulated setup; and it names the configuration and its setup configuration.
    text = comment_text(example_text(config["file"]))
    assert text.startswith("ONLY FOR A SIMULATED SETUP (its3tool --mock): ")
    assert f'the configuration "{config["name"]}" of the test type "ITS3 stand-in cases"' in text
    assert f'Its tests use the setup configuration "{config["setupConfiguration"]}".' in text


@pytest.mark.parametrize("config", [config for config in CASES if CASE_OUTCOMES[config["name"]][2]],
                         ids=[config["name"] for config in CASES if CASE_OUTCOMES[config["name"]][2]])
def test_each_case_that_ends_by_itself_runs_with_mock(tmp_path, config):
    """The two documents as texts, as the database keeps them: the end that the note of the case says."""
    status, message, safe_state = CASE_OUTCOMES[config["name"]][2]
    step = {"command": "RunTest", "params": {
        "testType": "Sequence", "testConfig": example_text(config["file"]),
        "setupConfig": example_text(SETUPS[config["setupConfiguration"]]["file"]), "dut": {"name": CHIP}, "outputDir": "out/test"}}
    (tmp_path / "test.yaml").write_text(yaml.safe_dump([step], sort_keys=False), encoding="utf-8")
    result = run_its3tool(["--mock", "run", "test.yaml", "--no-log-file"], cwd=tmp_path, timeout=TIMEOUT_S)
    data = result_json(tmp_path / "out" / "test")
    assert (data["resultStatus"], data["message"], data["summary"]["safeState"]) == (status, message, safe_state), result.stdout + result.stderr
    assert status in config["note"]
    assert ("the safe state of the stand-in runs" in config["note"]) is (safe_state == "done")


# Nothing of a laboratory.

PAGE = TOOL_ROOT / "docs" / "from-the-script.md"
# Every file of examples/, and every page of the tool: its README, the pages of docs/, the README files of the stand-in.
PAGES = [TOOL_ROOT / "README.md", *sorted((TOOL_ROOT / "docs").rglob("*.md")), *sorted(STANDIN.rglob("*.md"))]
# An IPv4 address anywhere, also glued to a word; not a part of a longer row of numbers (a version).
IP_ADDRESS = re.compile(r"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\d)")
# A candidate of an IPv6 address: groups of hex digits with at least two colons; ipaddress decides.
IPV6_ADDRESS = re.compile(r"(?<![\w:.])(?:[0-9A-Fa-f]{0,4}:){2,7}(?:[0-9A-Fa-f]{1,4}|(?:\d{1,3}\.){3}\d{1,3})?(?![\w:])")
# The roots of the folders of the users (built here, so that this file holds no such path), and the home of the user.
HOME_ROOTS = tuple(f"/{root}/" for root in ("home", "root", "Users")) + ("~/",)
# The host of a URL, of a host with a port (a broker), of a mail address, and of a VISA address on the network.
URL_HOST = re.compile(r"\b[A-Za-z][A-Za-z0-9+.-]*://([^/\s:?#)\]>\"'`]+)")
HOST_PORT = re.compile(r"(?<![\w.:/@-])([A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*):\d{2,5}(?![\w:.])")
MAIL_HOST = re.compile(r"[\w.+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
VISA_HOST = re.compile(r"TCPIP(?:\d+|<n>)?::(<[^>]*>|[^:\s'\"`,;)\]}]+)", re.IGNORECASE)
# A dotted name: labels of letters, digits and -, the last one of letters first; not a part of a path or of a longer name.
DOTTED = re.compile(r"(?<![\w.@/-])((?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+([A-Za-z][A-Za-z0-9-]*[A-Za-z0-9]))(?![\w-]|\.[A-Za-z0-9])")
# The endings of the files that the pages name: a dotted name with one of them is a file, not a host.
FILE_ENDINGS = {"json5", "json", "yaml", "yml", "toml", "md", "txt", "log", "csv", "sh", "py", "mjs", "js", "ts", "bit", "csv", "cfg",
                "ini", "html", "xml", "png", "svg", "whl", "gz", "zip", "stop",
                # The units of systemd and their environment files and drop-ins (#500).
                "service", "target", "slice", "env", "conf"}
# The endings of the units of systemd: an instance of a template (`svt-test-processing-agent@its3-bench.service`, #500)
# has the form of a mail address, and its "host" is no host. Only these: a mail host that ends with the ending of another
# file (`@lab.md`, `@pc.sh`) may be a real one.
UNIT_ENDINGS = {"service", "target", "slice", "socket", "timer", "mount"}
# The first words of a dotted name of two labels that is code or a key, not a host: the modules of Python, the keys of
# the documents and of the local file (power.profile, scope.address), and the names of the code that the pages quote.
CODE_WORDS = ({name.lower() for name in sys.stdlib_module_names}
              | {key.lower() for key in [*SETUP_CONFIG, *SEQUENCE_CONFIG, *SINGLE_TEST_CONFIG, *KEYS]}
              | {"dut", "setup", "network", "its3", "its3tool", "oscilloscope", "ctx", "cfg", "safe"})
# A call of code: a dotted name right before `(` (`session.read(`, `line.get(` in the Python of a page, #500). A host is
# never written so.
CALL = "("
# The hosts that a file may name: the example network, the local computer, the example domains; and two public hosts,
# the host of this repository (its issues) and the registry of the image whose Python 3.9 ran the stand-in (#495).
EXAMPLE_HOST = re.compile(r"localhost|127\.0\.0\.1|192\.0\.2\.\d{1,3}|(?:[A-Za-z0-9-]+\.)*example\.(?:org|com)|github\.com|"
                          r"registry\.access\.redhat\.com|<[^>]*>", re.IGNORECASE)
EXAMPLE_NETWORK = ipaddress.ip_network("192.0.2.0/24")
EXAMPLE_NETWORK_6 = ipaddress.ip_network("2001:db8::/32")
# The keys of today's config files whose values are of a laboratory, and the form of their example values in the page.
EXAMPLE_PATH = ("/opt/its3/", "/etc/svt/")
LAB_NAMES = ("wp_user", "wp_agent_name", "wp_project_bam", "wp_project_seg")


def ipv6_addresses(text: str) -> list[str]:
    found = []
    for candidate in IPV6_ADDRESS.findall(text):
        try:
            address = ipaddress.IPv6Address(candidate)
        except ValueError:
            continue  # a time (10:00:03)
        # At least two groups: ::5025 is a part of a VISA address (TCPIP0::<host>::5025::SOCKET).
        groups = [group for group in candidate.split(":") if group]
        if len(groups) >= 2 and not address.is_loopback and address not in EXAMPLE_NETWORK_6:
            found.append(candidate)
    return found


def host_names(text: str) -> list[str]:
    """The dotted names that may be hosts: any last label that is not the ending of a file. A name in mixed case is taken
    for code or a key (fpga.alwaysProgram, logging.getLogger), and so is a name of two labels that starts with a word of
    CODE_WORDS (power.profile, os.unlink), and a name right before `(` (a call: session.read(...), #500)."""
    hosts = []
    for match in DOTTED.finditer(text):
        name, last = match.groups()
        if last.lower() in FILE_ENDINGS or name not in (name.lower(), name.upper()) or text.startswith(CALL, match.end()):
            continue
        labels = name.lower().split(".")
        if len(labels) == 2 and labels[0] in CODE_WORDS:
            continue
        hosts.append(name)
    return hosts


def found_in(text: str) -> list[str]:
    """What a text holds of a laboratory, by its form. Each once, sorted:

    - an IPv4 address that is not 192.0.2.x or 127.0.0.1; an IPv6 address of at least two groups that is not ::1 or in
      2001:db8::/32;
    - a path in the folder of a user: a root of HOME_ROOTS (home, root and Users at the root of the file system, ~);
    - a host that is not an example (EXAMPLE_HOST): of a URL, of a host with a port, of a mail address, of a VISA address
      (TCPIP<n>::<host>::..., also a short name), and any dotted name whose last label is not the ending of a file. The
      instance of a unit of systemd (`svt-test-processing-agent@its3-bench.service`, #500) has the form of a mail address:
      a "mail host" that ends with one of UNIT_ENDINGS is no host.

    Its limits: a host name without a dot outside a URL, a port, a mail address or a VISA address (a short name in a
    sentence) has no form to find; a dotted name in mixed case, or of two labels that start with a word of CODE_WORDS, or
    right before `(` (a call), is taken for code or a key; a path of a laboratory outside the folders of the users (/data/...) is not found. The copies
    of today's files in the page are checked by their keys too (test_the_copies_of_today_s_files_...)."""
    found = [address for address in IP_ADDRESS.findall(text)
             if address != "127.0.0.1" and ipaddress.ip_address(address) not in EXAMPLE_NETWORK]
    found += ipv6_addresses(text)
    found += [root for root in HOME_ROOTS if root in text]
    for pattern in (URL_HOST, HOST_PORT, VISA_HOST):
        found += [host for host in pattern.findall(text) if not EXAMPLE_HOST.fullmatch(host)]
    found += [host for host in MAIL_HOST.findall(text)
              if not EXAMPLE_HOST.fullmatch(host) and host.rsplit(".", 1)[-1].lower() not in UNIT_ENDINGS]
    found += [host for host in host_names(text) if not EXAMPLE_HOST.fullmatch(host)]
    return sorted(set(found))


def test_the_search_finds_each_form():
    # Made from example values here: no value of a laboratory is written in this file.
    near = str(ipaddress.ip_address("192.0.2.30") + 256)
    assert found_in(f"ip: {near}/24, v2.15.0.bit, 8.0e10, 192.0.2.30, 127.0.0.1") == found_in(f"host_{near}") == [near]
    near6 = str(ipaddress.ip_address("2001:db8::30") + 2 ** 96)
    assert found_in(f"addr {near6}, fe80::1, 2001:db8::1, ::1, ::, `::5025`, 10:00:03, TCPIP0::192.0.2.30::inst0::INSTR") == sorted(["fe80::1", near6])
    for root in HOME_ROOTS:
        assert found_in(f'"mosaix_root": "{root}x/mosaix_test"') == [root]
    assert found_in('"kafka_broker": "broker7:9092", "b": "broker.example.org:9092", localhost:9092') == ["broker7"]
    assert found_in("https://github.com/SVT-WP2/SVTSW/issues/472, http://wiki.lab.net/x, https://www.example.org") == ["wiki.lab.net"]
    assert found_in("someone@lab.example.org, someone@site.ch") == ["site.ch"]
    assert found_in("svt-test-processing-agent@its3-prober.service, its3-prober.env, multi-user.target") == []
    # A mail host that ends with the ending of another file may be a real host (#500).
    assert found_in("someone@lab.md, a@pc.sh, b@lab.py, c@x.zip, d@its3-bench.service") == ["lab.md", "lab.py", "pc.sh", "x.zip"]
    # A call is code; the same name without the call is a host (#500).
    assert found_in("session.read(timeout=1), line.get('id'), session.lab, line.de") == ["line.de", "session.lab"]
    assert found_in("TCPIP0::scopehost::inst0::INSTR, TCPIP0::192.0.2.30::5025::SOCKET, TCPIP<n>::<host or address>::INSTR, "
                    "TCPIP::scope-1.example.com::INSTR") == ["scopehost"]
    # Any last label that is not the ending of a file, in lower or in upper case.
    assert found_in("the hosts pc1.site.it, host.lab.de, PC2.LAB.FR, scope-1.example.com") == ["PC2.LAB.FR", "host.lab.de", "pc1.site.it"]
    # Files, code and the keys of the documents are no hosts.
    assert found_in("setup.sh, result.json, README.md, power.profile, fpga.alwaysProgram, scope.address, os.unlink, "
                    "logging.getLogger, its3tool.scope, 10:00:03, e.g. this") == []


def test_no_value_of_a_laboratory_in_the_examples_or_the_pages():
    files = sorted(path for path in EXAMPLES.iterdir() if path.is_file()) + PAGES
    assert PAGE in files and EXAMPLES / "catalogue.json" in files and len(files) > 30
    found = {str(path.relative_to(TOOL_ROOT)): found_in(path.read_text(encoding="utf-8")) for path in files}
    assert {path: values for path, values in found.items() if values} == {}


def json_blocks(text: str) -> list[dict]:
    return [json.loads(block) for block in re.findall(r"^```json\n(.*?)^```$", text, re.MULTILINE | re.DOTALL)]


def strings(value, key: str = "") -> list[tuple[str, str]]:
    """Every text of a JSON value, with its key."""
    if isinstance(value, dict):
        return [item for inner, child in value.items() for item in strings(child, inner)]
    if isinstance(value, list):
        return [item for child in value for item in strings(child, key)]
    return [(key, value)] if isinstance(value, str) else []


def test_the_copies_of_today_s_files_in_the_page_have_example_values_only():
    text = PAGE.read_text(encoding="utf-8")
    blocks = json_blocks(text)
    # The copy of its3_test_agent_config_er2b.json, and the block scope_capture of another file.
    [copy] = [block for block in blocks if "mosaix_root" in block]
    assert len(copy["Sequence"]) == 5 and copy["power_profile"] == "smu"
    assert any("scope_capture" in block for block in blocks)
    for key, value in [item for block in blocks for item in strings(block)]:
        if value.startswith("/"):
            assert value.startswith(EXAMPLE_PATH), (key, value)
        if key in LAB_NAMES:
            assert "example" in value, (key, value)
        if key == "kafka_broker":
            assert EXAMPLE_HOST.fullmatch(value.rsplit(":", 1)[0]), value
    for key in ("mosaix_root", "fpga_program_dir", "fpga_firmware_test_system", "fpga_firmware_link_test"):
        assert copy[key].startswith("/opt/its3/"), key


# Every key of today's config files (the names of the keys, never their values), and the words of their command lines.
KEYS_OF_TODAY = [
    "mosaix_root", "build_dir", "run_list", "kafka_broker", "kafka_ip_family", "wp_user", "wp_agent_name", "wp_project_bam",
    "wp_project_seg", "run_ptpa_bam", "run_ptpa_seg", "ptpa_chips_bam", "ptpa_chips_seg", "reset_on_ptpa_failure",
    "re_enable_ptpa", "log_cmd_output", "show_cmd_output", "fpga_program_dir", "fpga_program_setup",
    "fpga_firmware_test_system", "fpga_firmware_link_test", "fpga_link_test_trigger", "setup_config", "power_profile",
    "output", "remove_daq_status_file", "daq_status_file", "Initialization", "Sequence", "die_overrides", "flatfield",
    "flatfield_timeout_s", "final_lec_imaging", "final_lec_imaging_timeout_s", "_comment", "testdie_wafer_type",
    "testdie_flatfield", "testdie_run_topography", "testdie_final_imaging", "scope_capture", "thinned_layer",
    "reset_agent_at_login",
    "scope_capture.enabled", "scope_capture.model", "scope_capture.scope_config", "scope_capture.output_dir",
    "scope_capture.points", "scope_capture.dry_run", "scope_capture.pre_capture_delay_s", "scope_capture.timeout_s",
    "scope_capture.join_timeout_s", "scope_capture.trigger_when_cmd_contains", "scope_capture.network",
    "{chip_name}", "{die}", "{wafer}", "{setup_config}", "{power_profile}", "{output}", "{build_dir}",
]


def test_the_script_file_of_the_page_runs_with_mock(tmp_path):
    # "Try a document at the bench": the example script file, as the page shows it, runs with --mock.
    text = PAGE.read_text(encoding="utf-8").split("## Try a document at the bench", 1)[1]
    [block] = re.findall(r"^( *)```yaml\n(.*?)^\1```$", text, re.MULTILINE | re.DOTALL)[:1]
    indent, script = block
    script = "\n".join(line.removeprefix(indent) for line in script.splitlines())
    [step] = yaml.safe_load(script)
    assert json5.loads(step["params"]["testConfig"]) == example_document("test-config-wafer-tile.json5")
    assert json5.loads(step["params"]["setupConfig"]) == example_document("setup-config.json5")
    (tmp_path / "try-tile.yaml").write_text(script, encoding="utf-8")
    result = run_its3tool(["--mock", "run", "try-tile.yaml", "--no-log-file"], cwd=tmp_path, timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stdout + result.stderr
    assert f"OK Sequence SUCCESS: wafer_tile_seq on {CHIP}" in result.stdout
    assert (tmp_path / "out" / "try-tile" / "result.json").is_file()


def test_the_page_names_every_key_of_today_s_files():
    text = PAGE.read_text(encoding="utf-8")
    table = text.split("## Every key of today's file", 1)[1].split("\n## ", 1)[0]
    missing = [key for key in KEYS_OF_TODAY if f"`{key}`" not in table]
    assert missing == []
    # And every key of the copy of today's file.
    [copy] = [block for block in json_blocks(text) if "mosaix_root" in block]
    assert [key for key in copy if key not in KEYS_OF_TODAY] == []
