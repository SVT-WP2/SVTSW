"""The checks of the two documents (the precheck): every key, every rule of a value, "exactly one of", the content
form, the rules across the documents, the scope capture without the extra scope (409; the keys of scope are in
test_scope.py), the name of the chip, the firmware files, and what this computer must have (the keys of the local file
for the FPGA, program_mts.py, set_daq.py, the program, the safe state program). Each refusal: its code and its message, nothing started (the file of
ITS3_STANDIN_CALLS stays empty, the safe state did not run), and no output folder. For both test types."""

from __future__ import annotations

import os
import sys

import pytest

from conftest import (
    CHIP, DAQ, LINK_TEST_FIRMWARE, SCOPE, SEQUENCES, TEST_SYSTEM, TEST_SYSTEM_FIRMWARE, TESTS_FOLDER, prepared_setup, run_sequence,
    run_single_test, sequence_document, setup_document, single_test_document,
)

from its3tool.documents import NO_CONTENT, shown
from its3tool.scope.capture import NEEDS_EXTRA

FPGA = {"programSetup": "prober_a", "noSpi": True, "firmware": {"testSystem": TEST_SYSTEM_FIRMWARE}}
SAFE_STATE = {"command": ["utility_scripts/standin_safe_state.py"]}


def refused(bench, out, test=None, setup=None, *, dut=None, settings=None, code=400, single=False) -> str:
    """The message of a refusal, after the checks that nothing ran and no folder was made. `single`: SingleTest."""
    run = run_single_test if single else run_sequence
    reply, events = run(bench, out, test, setup, dut=dut, settings=settings)
    assert not reply.ok, reply.data
    assert reply.error["code"] == code, reply.error
    assert events == []
    assert not out.exists()
    assert bench.calls() == []
    return reply.error["message"]


def passes(bench, out, test=None, setup=None, *, dut=None, settings=None, single=False) -> dict:
    run = run_single_test if single else run_sequence
    reply, _ = run(bench, out, test, setup, dut=dut, settings=settings)
    assert reply.ok, reply.error
    return reply.data


# The tree paths: testSystem and sequence.

TREE_PATH_RULES = [
    ("../outside.json5", "must not have a .. part: it must stay inside the tree"),
    ("Configs/../../outside.json5", "must not have a .. part: it must stay inside the tree"),
    ("/etc/svt/outside.json5", "must be a path of a .json or .json5 file inside the tree of the test programs (mosaixRoot), not an absolute path"),
    ("", "must be a path of a .json or .json5 file inside the tree of the test programs (mosaixRoot), a text that is not empty"),
    ("Configs\\SequenceConfigs\\x.json5", "must use / between folders, not \\"),
    ("Configs//x.json5", "must not have an empty part or a . part"),
    ("./Configs/x.json5", "must not have an empty part or a . part"),
    ("Configs/x.json5/", "must not have an empty part or a . part"),
    ("-x.json5", "must not have a part that starts with -"),
    ("Configs/--help.json5", "must not have a part that starts with -"),
    ("setup.sh", "must name a .json or .json5 file"),
    ("Configs/SequenceConfigs/x.JSON5", "must name a .json or .json5 file"),
    ("Configs/x.json5\nother", "must not have a line break or another control character"),
    ("Configs/x\x00.json5", "must not have a line break or another control character"),
    ("Configs/SequenceConfigs/missing.json5", ": 'Configs/SequenceConfigs/missing.json5' is not a file of the tree of the test programs on this computer"),
    ("Configs/SequenceConfigs", "must name a .json or .json5 file"),
    # A drive is a folder name on Linux: not a file of the tree.
    ("C:/Configs/x.json5", ": 'C:/Configs/x.json5' is not a file of the tree of the test programs on this computer"),
]


@pytest.mark.parametrize("value, end", TREE_PATH_RULES)
def test_the_rules_of_a_tree_path_for_the_sequence(bench, out, value, end):
    assert refused(bench, out, {**sequence_document(), "sequence": value}) == f"testConfig: sequence{'' if end.startswith(':') else ' '}{end}"


@pytest.mark.parametrize("value, end", TREE_PATH_RULES)
def test_the_rules_of_a_tree_path_for_the_test_system(bench, out, value, end):
    assert refused(bench, out, setup=setup_document(testSystem=value)) == f"setupConfig: testSystem{'' if end.startswith(':') else ' '}{end}"


def test_a_tree_path_that_is_a_number(bench, out):
    # The kit makes a text of a number for a key of the type string: 5 is "5", which is no .json file.
    assert refused(bench, out, setup=setup_document(testSystem=5)) == "setupConfig: testSystem must name a .json or .json5 file"


def test_a_link_that_leaves_the_tree(bench, out, tmp_path):
    outside = tmp_path / "outside.json5"
    outside.write_text('{"standin": {}}', encoding="utf-8")
    os.symlink(outside, bench.root / SEQUENCES / "link.json5")
    os.symlink(tmp_path, bench.root / "Configs" / "out")
    assert refused(bench, out, sequence_document("link")) == (
        f"testConfig: sequence: '{SEQUENCES}/link.json5' leads out of the tree of the test programs (a link)"
    )
    assert refused(bench, out, setup=setup_document(testSystem="Configs/out/outside.json5")) == (
        "setupConfig: testSystem: 'Configs/out/outside.json5' leads out of the tree of the test programs (a link)"
    )


def test_a_link_inside_the_tree_is_followed(bench, out):
    os.symlink("wafer_primary_seq.json5", bench.root / SEQUENCES / "inside.json5")
    assert passes(bench, out, sequence_document("inside"))["resultStatus"] == "SUCCESS"


def test_a_json_file_passes(bench, out):
    (bench.root / SEQUENCES / "plain.json").write_text('{"standin": {"steps": 1, "stepSeconds": 0}}', encoding="utf-8")
    assert passes(bench, out, {**sequence_document(), "sequence": f"{SEQUENCES}/plain.json"})["resultStatus"] == "SUCCESS"


# The words.

WORD_END = "must be a word: letters, digits, _ and -, starting with a letter or a digit, at most 64 characters, not "


@pytest.mark.parametrize("value", ["two words", "staging;id", "-o", "_staging", "staging\n", "x" * 65, "$(id)", "a.b", "é"])
def test_the_rule_of_a_word(bench, out, value):
    assert refused(bench, out, setup=setup_document(output=value)) == f"setupConfig: output {WORD_END}{value!r}"
    message = refused(bench, out, setup=setup_document(power={"profile": value}))
    assert message == f"setupConfig: power.profile {WORD_END}{value!r}"[:len(message)]


def test_a_word_of_64_characters_passes(bench, out):
    assert passes(bench, out, setup=setup_document(output="x" * 64, power={"profile": "p" * 64}))["resultStatus"] == "SUCCESS"


# The setup configuration.


@pytest.mark.parametrize("changes, message", [
    ({"output": None}, "setupConfig: missing required key 'output'"),
    ({"power": None}, "setupConfig: missing required key 'power'"),
    ({"daq": None}, "setupConfig: missing required key 'daq'"),
    ({"power": "smu"}, "setupConfig: invalid type for 'power': expected object"),
    ({"fpga": True}, "setupConfig: invalid type for 'fpga': expected object"),
    ({"scope": []}, "setupConfig: invalid type for 'scope': expected object"),
    ({"testSystemContent": "a text"}, "setupConfig: invalid type for 'testSystemContent': expected object"),
    ({"power": {}}, "setupConfig: power.profile is missing: a word, or null for no -p"),
    ({"power": {"daqProfile": "ps"}}, "setupConfig: power.profile is missing: a word, or null for no -p"),
    ({"power": {"profile": "smu", "pofile": "x"}}, "setupConfig: unknown key 'power.pofile' (the keys of power: profile, daqProfile)"),
    ({"power": {"profile": 5}}, "setupConfig: power.profile must be a word: letters, digits, _ and -, starting with a letter or a digit, at most 64 characters, not 5"),
    ({"power": {"profile": "smu", "daqProfile": "p s"}}, "setupConfig: power.daqProfile must be a word: letters, digits, _ and -, starting with a letter or a digit, at most 64 characters, not 'p s'"),
    ({"daq": {"prepare": False}}, "setupConfig: missing required key 'daq.removeStatusFile'"),
    ({"daq": {"removeStatusFile": False}}, "setupConfig: missing required key 'daq.prepare'"),
    ({"daq": {"prepare": "no", "removeStatusFile": False}}, "setupConfig: daq.prepare must be true or false, not 'no'"),
    ({"daq": {"prepare": False, "removeStatusFile": 0}}, "setupConfig: daq.removeStatusFile must be true or false, not 0"),
    ({"daq": {"prepare": False, "removeStatusFile": False, "statusFile": ".daq_status.json"}},
     "setupConfig: unknown key 'daq.statusFile' (the keys of daq: prepare, removeStatusFile)"),
    ({"power": {"profile": None}, "daq": {"prepare": True, "removeStatusFile": False}},
     "setupConfig: daq.prepare is true, but power.daqProfile is null: set_daq.py needs a profile"),
    ({"power": {"profile": None, "daqProfile": None}, "daq": {"prepare": True, "removeStatusFile": False}},
     "setupConfig: daq.prepare is true, but power.daqProfile is null: set_daq.py needs a profile"),
])
def test_each_rule_of_the_setup_configuration(bench, out, changes, message):
    assert refused(bench, out, setup=setup_document(**changes)) == message


@pytest.mark.parametrize("fpga, message", [
    ({**FPGA, "program": "x"}, "setupConfig: unknown key 'fpga.program' (the keys of fpga: programSetup, noSpi, alwaysProgram, firmware)"),
    ({k: v for k, v in FPGA.items() if k != "programSetup"}, "setupConfig: missing required key 'fpga.programSetup'"),
    ({**FPGA, "programSetup": "prober a"}, "setupConfig: fpga.programSetup must be a word"),
    ({k: v for k, v in FPGA.items() if k != "noSpi"}, "setupConfig: missing required key 'fpga.noSpi'"),
    ({**FPGA, "noSpi": "true"}, "setupConfig: fpga.noSpi must be true or false, not 'true'"),
    ({**FPGA, "alwaysProgram": 1}, "setupConfig: fpga.alwaysProgram must be true or false, not 1"),
    ({k: v for k, v in FPGA.items() if k != "firmware"}, "setupConfig: missing required key 'fpga.firmware'"),
    ({**FPGA, "firmware": "test_system-v1.0.bit"}, "setupConfig: fpga.firmware must be an object: testSystem (a file name, required), linkTest"),
    ({**FPGA, "firmware": {}}, "setupConfig: missing required key 'fpga.firmware.testSystem'"),
    ({**FPGA, "firmware": {"testSystem": "a.bit", "other": "b.bit"}},
     "setupConfig: unknown key 'fpga.firmware.other' (the keys of fpga.firmware: testSystem, linkTest)"),
    ({**FPGA, "firmware": {"testSystem": "/opt/its3/firmware/a.bit"}}, "setupConfig: fpga.firmware.testSystem must be a file name"),
    ({**FPGA, "firmware": {"testSystem": "../a.bit"}}, "setupConfig: fpga.firmware.testSystem must be a file name"),
    ({**FPGA, "firmware": {"testSystem": "-a.bit"}}, "setupConfig: fpga.firmware.testSystem must be a file name"),
    ({**FPGA, "firmware": {"testSystem": "a.bit", "linkTest": "sub/b.bit"}}, "setupConfig: fpga.firmware.linkTest must be a file name"),
    ({**FPGA, "firmware": {"testSystem": "a" * 256}}, "setupConfig: fpga.firmware.testSystem must be a file name"),
    # A file name that passes its rule must be a file of the firmware folder of this computer.
    ({**FPGA, "firmware": {"testSystem": "missing-v1.0.bit"}},
     "setupConfig: fpga.firmware.testSystem: 'missing-v1.0.bit' is not a file of the firmware folder of this computer (firmwareDir)"),
    ({**FPGA, "firmware": {"testSystem": TEST_SYSTEM_FIRMWARE, "linkTest": "missing-v1.0.bit"}},
     "setupConfig: fpga.firmware.linkTest: 'missing-v1.0.bit' is not a file of the firmware folder of this computer (firmwareDir)"),
])
def test_each_rule_of_the_fpga(bench, out, fpga, message):
    assert refused(bench, out, setup=setup_document(fpga=fpga)).startswith(message)


def test_a_firmware_file_must_be_a_file(bench, out):
    (bench.firmware / "folder.bit").mkdir()
    fpga = {**FPGA, "firmware": {"testSystem": "folder.bit"}}
    assert refused(bench, out, setup=setup_document(fpga=fpga)) == (
        "setupConfig: fpga.firmware.testSystem: 'folder.bit' is not a file of the firmware folder of this computer (firmwareDir)"
    )


def test_an_fpga_with_its_files_passes(bench, out):
    fpga = {**FPGA, "firmware": {"testSystem": TEST_SYSTEM_FIRMWARE, "linkTest": LINK_TEST_FIRMWARE}}
    assert passes(bench, out, setup=setup_document(fpga=fpga))["resultStatus"] == "SUCCESS"


@pytest.mark.parametrize("changes, message", [
    ({"daq": {"prepare": 10 ** 400, "removeStatusFile": False}}, f"setupConfig: daq.prepare must be true or false, not {repr(10 ** 400)[:77]}..."),
    ({"power": {"profile": 10 ** 400}},
     f"setupConfig: power.profile must be a word: letters, digits, _ and -, starting with a letter or a digit, at most 64 characters, "
     f"not {repr(10 ** 400)[:77]}..."),
    ({"output": 10 ** 400}, "setupConfig: output must be a word: letters, digits, _ and -, starting with a letter or a digit, at most 64 characters"),
])
def test_a_huge_number_inside_the_setup_configuration(bench, out, changes, message):
    assert refused(bench, out, setup=setup_document(**changes)).startswith(message)


def test_a_huge_number_for_the_time_limit(bench, out):
    assert refused(bench, out, sequence_document(timeoutMinutes=10 ** 400)) == "testConfig: invalid type for 'timeoutMinutes': expected number"


def test_an_unknown_key_at_the_top_of_the_setup_configuration_is_kept(bench, out):
    data = passes(bench, out, setup=setup_document(prober={"model": "SIM-PROBER"}))
    assert data["resultStatus"] == "SUCCESS"


@pytest.mark.parametrize("changes", [{}, {"testSystem": TEST_SYSTEM, "testSystemContent": {"a": 1}}])
def test_exactly_one_of_test_system_and_its_content(bench, out, changes):
    setup = {**setup_document(**changes)}
    if not changes:
        setup.pop("testSystem")
    assert refused(bench, out, setup=setup) == "setupConfig: give exactly one of testSystem and testSystemContent"


# The test type configuration.


@pytest.mark.parametrize("changes, message", [
    ({"options": ["reset-all"]}, "testConfig: options: 'reset-all' is not an option of RunSequence (the options: reset-tile-status, reset-hs-status)"),
    ({"options": ["--reset-tile-status"]}, "testConfig: options: '--reset-tile-status' is not an option of RunSequence"),
    ({"options": ["reset-tile-status", "reset-tile-status"]}, "testConfig: options: 'reset-tile-status' is given twice"),
    ({"options": [1]}, "testConfig: options must be a list of texts, each one of: reset-tile-status, reset-hs-status"),
    ({"options": "reset-tile-status"}, "testConfig: invalid type for 'options': expected array"),
    ({"firmware": "test_system"}, "testConfig: invalid value for 'firmware': test_system (allowed: testSystem, linkTest)"),
    ({"scopeCapture": "maybe"}, "testConfig: invalid type for 'scopeCapture': expected boolean"),
    ({"timeoutMinutes": 0.5}, "testConfig: invalid value for 'timeoutMinutes': 0.5 is below the minimum 1"),
    ({"timeoutMinutes": 2881}, "testConfig: invalid value for 'timeoutMinutes': 2881 is above the maximum 2880"),
    ({"timeoutMinutes": None}, "testConfig: missing required key 'timeoutMinutes'"),
    ({"timeoutMinute": 60}, "testConfig: unknown key 'timeoutMinute'"),
    ({"sequenceContent": "a text"}, "testConfig: invalid type for 'sequenceContent': expected object"),
])
def test_each_rule_of_the_test_type_configuration(bench, out, changes, message):
    assert refused(bench, out, {**sequence_document(), **changes}).startswith(message)


@pytest.mark.parametrize("both", [False, True])
def test_exactly_one_of_the_sequence_and_its_content(bench, out, both):
    test = sequence_document()
    if both:
        test["sequenceContent"] = {"standin": {}}
    else:
        test.pop("sequence")
    assert refused(bench, out, test) == "testConfig: give exactly one of sequence and sequenceContent"


# A description as content (D9).


def test_a_content_form_needs_allow_content(bench, out):
    content_test = {**sequence_document(), "sequence": None, "sequenceContent": {"standin": {}}}
    assert refused(bench, out, content_test, code=409) == f"testConfig: sequenceContent: {NO_CONTENT}"
    assert NO_CONTENT == "this computer does not take a description as content (allowContent of the local file)"
    content_setup = setup_document(testSystem=None, testSystemContent={"about": "a test system"})
    assert refused(bench, out, setup=content_setup, code=409) == f"setupConfig: testSystemContent: {NO_CONTENT}"
    settings = bench.with_local(allowContent=True)
    assert passes(bench, out, content_test, content_setup, settings=settings)["resultStatus"] == "SUCCESS"


# Across the two documents.


def test_link_test_needs_a_link_test_file_when_the_tool_programs_the_fpga(bench, out):
    assert refused(bench, out, sequence_document(firmware="linkTest"), setup_document(fpga=FPGA)) == (
        "testConfig: firmware is linkTest, but setupConfig: fpga.firmware names no linkTest file"
    )
    # With a linkTest file the documents are right, and the test runs.
    fpga = {**FPGA, "firmware": {**FPGA["firmware"], "linkTest": LINK_TEST_FIRMWARE}}
    assert passes(bench, out, sequence_document(firmware="linkTest"), setup_document(fpga=fpga))["resultStatus"] == "SUCCESS"


def test_link_test_without_an_fpga_is_allowed(bench, out):
    # A person loads the firmware of such a setup.
    assert passes(bench, out, sequence_document(firmware="linkTest"))["resultStatus"] == "SUCCESS"


def test_scope_capture_needs_a_scope(bench, out):
    assert refused(bench, out, sequence_document(scopeCapture=True)) == (
        "testConfig: scopeCapture is true, but setupConfig: scope is null: the setup has no scope"
    )
    # The refusal of #495 is gone (#497): a dry run passes.
    assert passes(bench, out, sequence_document(scopeCapture=True), setup_document(scope=SCOPE))["resultStatus"] == "SUCCESS"


def test_a_real_capture_needs_the_extra_scope(bench, out, monkeypatch):
    # The packages patched away: a real capture (not dryRun, not --mock) is refused at the checks.
    monkeypatch.setitem(sys.modules, "pyvisa", None)
    real = {**SCOPE, "dryRun": False}
    assert NEEDS_EXTRA == 'The scope capture needs the extra "scope" of its3tool: pip install "svt-its3-test-tool[scope]"'
    assert refused(bench, out, sequence_document(scopeCapture=True), setup_document(scope=real), code=409) == NEEDS_EXTRA
    assert refused(bench, out, single_test_document(scopeCapture=True), setup_document(scope=real), code=409, single=True) == NEEDS_EXTRA
    # A test without scopeCapture, or a dry run, needs no package.
    assert passes(bench, out, setup=setup_document(scope=real))["resultStatus"] == "SUCCESS"


def test_a_scope_without_scope_capture_runs(bench, out):
    assert passes(bench, out, setup=setup_document(scope=SCOPE))["resultStatus"] == "SUCCESS"


# The chip.


@pytest.mark.parametrize("name", ["CHIP 0001", "-c", "..", ".hidden", "a/b", "CHIP;id", "x" * 101, "CHIP\n", "Ä1"])
def test_the_name_of_the_chip(bench, out, name):
    assert refused(bench, out, dut={"name": name}) == (
        f"dut: name {shown(name)} must be letters, digits, ., _ and -, starting with a letter or a digit, at most 100 characters: "
        "it becomes an argument and a folder name of the test programs"
    )


@pytest.mark.parametrize("name", ["MOSAIX-1_W12345", "babyMOSAIX-1_2_W12345", "a..b", "x" * 100, CHIP])
def test_a_name_of_a_chip_that_passes(bench, out, name):
    assert passes(bench, out, dut={"name": name})["summary"]["chip"] == name


# The program.


def test_a_missing_program(bench, out):
    program = bench.root / "build" / "RunSequence"
    program.unlink()
    assert refused(bench, out, code=503) == f"RunSequence is not at {program}: check mosaixRoot and buildDir of the local file"


def test_a_program_that_cannot_be_executed(bench, out):
    program = bench.root / "build" / "RunSequence"
    program.chmod(0o644)
    assert refused(bench, out, code=503) == f"RunSequence is not at {program}: check mosaixRoot and buildDir of the local file"


def test_a_missing_run_test(bench, out):
    program = bench.root / "build" / "RunTest"
    program.unlink()
    assert refused(bench, out, single=True, code=503) == f"RunTest is not at {program}: check mosaixRoot and buildDir of the local file"


def test_another_build_folder(bench, out):
    settings = bench.with_local(buildDir="release")
    assert refused(bench, out, settings=settings, code=503) == (
        f"RunSequence is not at {bench.root / 'release' / 'RunSequence'}: check mosaixRoot and buildDir of the local file"
    )
    (bench.root / "build").rename(bench.root / "release")
    data = passes(bench, out, settings=settings)
    assert data["resultStatus"] == "SUCCESS"
    assert bench.program_calls()[0]["cwd"] == str(bench.root)


# What this computer must have: the keys of the local file, and the programs of the steps (503).


@pytest.mark.parametrize("key, what", [("fpgaProgramDir", "the folder of program_mts.py"), ("firmwareDir", "the folder of the firmware files")])
def test_an_fpga_needs_its_keys_of_the_local_file(bench, out, key, what):
    settings = bench.with_local(**{key: None})
    assert refused(bench, out, setup=setup_document(fpga=FPGA), settings=settings, code=503) == (
        f"setupConfig: fpga is set, but the local file of this computer has no {key}: {what}"
    )
    # Without fpga the keys are not needed.
    assert passes(bench, out, settings=settings)["resultStatus"] == "SUCCESS"


def test_without_firmware_dir_a_missing_firmware_file_is_not_the_fault_of_the_document(bench, out):
    settings = bench.with_local(firmwareDir=None)
    fpga = {**FPGA, "firmware": {"testSystem": "missing-v1.0.bit"}}
    assert refused(bench, out, setup=setup_document(fpga=fpga), settings=settings, code=503).endswith("has no firmwareDir: the folder of the firmware files")


@pytest.mark.parametrize("change", ["missing", "not executable"])
def test_program_mts_must_be_there(bench, out, change):
    program = bench.fx3 / "program_mts.py"
    if change == "missing":
        program.unlink()
    else:
        program.chmod(0o644)
    assert refused(bench, out, setup=setup_document(fpga=FPGA), code=503) == (
        f"program_mts.py is not at {program}: check fpgaProgramDir of the local file"
    )


def test_set_daq_must_be_there_when_the_daq_is_prepared(bench, out):
    script = bench.root / "utility_scripts" / "set_daq.py"
    script.unlink()
    assert refused(bench, out, setup=setup_document(daq=DAQ), code=503) == f"set_daq.py is not at {script}: check mosaixRoot of the local file"
    # Only removeStatusFile: set_daq.py is not needed.
    assert passes(bench, out, setup=setup_document(daq={"prepare": False, "removeStatusFile": True}))["resultStatus"] == "SUCCESS"


def test_set_daq_needs_no_mode_x(bench, out):
    # The Python of the local file runs it, as today: a file is enough.
    (bench.root / "utility_scripts" / "set_daq.py").chmod(0o644)
    assert passes(bench, out, setup=setup_document(daq=DAQ))["resultStatus"] == "SUCCESS"


@pytest.mark.parametrize("program", ["utility_scripts/missing.py", "/opt/its3/missing/safe_state.py"])
def test_the_safe_state_program_must_be_there(bench, out, program):
    settings = bench.with_local(safeState={"command": [program]})
    path = bench.root / program
    assert refused(bench, out, settings=settings, code=503) == (
        f"The safe state program {program} is not a program at {path}: check safeState.command of the local file"
    )


def test_a_safe_state_program_that_cannot_be_executed(bench, out):
    (bench.root / "utility_scripts" / "standin_safe_state.py").chmod(0o644)
    settings = bench.with_local(safeState=SAFE_STATE)
    assert refused(bench, out, settings=settings, code=503).startswith("The safe state program utility_scripts/standin_safe_state.py is not a program")


def test_a_safe_state_program_on_the_path_is_not_checked(bench, out):
    # A name without a folder is looked for on the PATH of the environment of the programs: only setup.sh load gives it.
    settings = bench.with_local(safeState={"command": ["safe-state-that-is-not-there"]})
    assert passes(bench, out, settings=settings)["resultStatus"] == "SUCCESS"


def test_the_safe_state_programs_that_pass(bench, out):
    for command in (["python3", "utility_scripts/standin_safe_state.py"], ["utility_scripts/standin_safe_state.py"],
                    [str(bench.root / "utility_scripts" / "standin_safe_state.py")]):
        settings = bench.with_local(safeState={"command": command})
        assert passes(bench, out, settings=settings)["resultStatus"] == "SUCCESS"
        out = out.parent / f"{out.name}-again"


# The order of the checks: every 400, then the 409s, then the 503s.


def test_the_order_of_the_checks(bench, out, monkeypatch):
    monkeypatch.setitem(sys.modules, "pyvisa", None)  # a real capture without the extra scope: a 409
    (bench.root / "build" / "RunSequence").unlink()
    (bench.fx3 / "program_mts.py").unlink()
    settings = bench.with_local(firmwareDir=None)
    scope = sequence_document(scopeCapture=True)
    with_scope = setup_document(fpga=FPGA, scope={**SCOPE, "dryRun": False})
    assert refused(bench, out, scope, setup_document(fpga=FPGA, output="two words", scope={"model": "x"}), settings=settings).startswith(
        "setupConfig: output must be a word")
    assert refused(bench, out, scope, setup_document(fpga=FPGA, scope={"model": "x"}), settings=settings).startswith(
        "setupConfig: scope.model must be one of labmaster_mcm, dsa91204a")
    assert refused(bench, out, scope, with_scope, dut={"name": "a b"}, settings=settings).startswith("dut: name")
    assert refused(bench, out, scope, with_scope, settings=settings, code=409) == NEEDS_EXTRA
    assert refused(bench, out, setup=with_scope, settings=settings, code=503).endswith("has no firmwareDir: the folder of the firmware files")
    settings = bench.with_local(firmwareDir=str(bench.firmware), safeState={"command": ["utility_scripts/missing.py"]})
    assert refused(bench, out, setup=with_scope, settings=settings, code=503).startswith("program_mts.py is not at")
    assert refused(bench, out, settings=settings, code=503).startswith("RunSequence is not at")
    (bench.root / "build" / "RunTest").rename(bench.root / "build" / "RunSequence")
    assert refused(bench, out, settings=settings, code=503).startswith("The safe state program")


# SingleTest: its test type configuration.


def test_single_test_takes_no_option(bench, out):
    for options in (["reset-tile-status"], ["x"]):
        assert refused(bench, out, single_test_document(options=options), single=True) == (
            "testConfig: options must be empty: RunTest takes no option from a document"
        )
    assert passes(bench, out, single_test_document(options=[]), single=True)["resultStatus"] == "SUCCESS"


@pytest.mark.parametrize("both", [False, True])
def test_exactly_one_of_the_test_and_its_content(bench, out, both):
    test = single_test_document()
    if both:
        test["testContent"] = {"standin": {}}
    else:
        test.pop("test")
    assert refused(bench, out, test, single=True) == "testConfig: give exactly one of test and testContent"


def test_single_test_refuses_the_keys_of_sequence(bench, out):
    test = {**single_test_document(), "sequence": f"{SEQUENCES}/quick.json5"}
    assert refused(bench, out, test, single=True) == "testConfig: unknown key 'sequence'"


@pytest.mark.parametrize("value, end", TREE_PATH_RULES)
def test_the_rules_of_a_tree_path_for_the_test(bench, out, value, end):
    assert refused(bench, out, {**single_test_document(), "test": value}, single=True) == f"testConfig: test{'' if end.startswith(':') else ' '}{end}"


def test_a_test_content_needs_allow_content(bench, out):
    content_test = {**single_test_document(), "test": None, "testContent": {"standin": {}}}
    assert refused(bench, out, content_test, single=True, code=409) == f"testConfig: testContent: {NO_CONTENT}"


def test_single_test_has_the_rules_across_and_the_scope(bench, out):
    assert refused(bench, out, single_test_document(firmware="linkTest"), setup_document(fpga=FPGA), single=True) == (
        "testConfig: firmware is linkTest, but setupConfig: fpga.firmware names no linkTest file"
    )
    assert refused(bench, out, single_test_document(scopeCapture=True), single=True) == (
        "testConfig: scopeCapture is true, but setupConfig: scope is null: the setup has no scope"
    )


def test_the_tests_of_today_pass_the_checks(bench, out):
    for name in ["HsChannel/pattern_prbs31_5gbps_scope_scan", "HsChannel/pattern_prbs31_10gbps_scope_scan", "ImpedanceMeasurement/float",
                 "ImpedanceMeasurement/common"]:
        assert (bench.root / TESTS_FOLDER / f"{name}.json5").is_file()
    data = passes(bench, out, single_test_document("ImpedanceMeasurement/common"), prepared_setup(power={"profile": None, "daqProfile": "imp"}),
                  single=True)
    assert (data["resultStatus"], data["message"]) == (
        "SUCCESS", f"SingleTest SUCCESS: common on {CHIP} (RunTest gave no result line: exit code 0)"
    )


def test_the_example_documents_pass(bench, out):
    data = passes(bench, out, sequence_document("wafer_primary_seq"))
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", f"Sequence SUCCESS: wafer_primary_seq on {CHIP}")


def test_a_loop_of_links(bench, out):
    os.symlink("loop.json5", bench.root / SEQUENCES / "loop.json5")
    # Python 3.12 raises at the resolve of a loop; a newer Python resolves it as far as it can, and it is no file.
    assert refused(bench, out, sequence_document("loop")) in (
        f"testConfig: sequence: '{SEQUENCES}/loop.json5' cannot be read on this computer: Symlink loop from "
        f"'{bench.root / SEQUENCES / 'loop.json5'}'",
        f"testConfig: sequence: '{SEQUENCES}/loop.json5' is not a file of the tree of the test programs on this computer",
    )


def test_a_path_that_is_too_long(bench, out):
    name = "x" * 300
    assert refused(bench, out, sequence_document(name)) == (
        f"testConfig: sequence: {shown(f'{SEQUENCES}/{name}.json5')} cannot be read on this computer: File name too long"
    )
