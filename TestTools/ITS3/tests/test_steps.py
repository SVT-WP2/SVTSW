"""The steps that prepare the setup, against the copy of the stand-in (the kit's `run_test`, in this process): the calls
that reached the stand-in, word for word and in order, with the working folder of each and the firmware that the
simulated FPGA had when each ran; for a test system test and a link test, with `fpga: null`, with `daq.prepare: false`,
with and without `removeStatusFile`; and a step that fails or runs into its time limit: ERROR with its message, and the
later steps did not run.

Today's script, for one chip: set_daq.py while the test system firmware is loaded; the link test firmware just before
the program that needs it; the test system firmware again after the chip. One test of the tool keeps that order,
without the restore (D11)."""

from __future__ import annotations

import json
import logging
import shutil

import pytest

from conftest import (
    CHIP, DAQ, FPGA, LINK_TEST_FIRMWARE, NO_DAQ, SEQUENCES, TEST_SYSTEM, TEST_SYSTEM_FIRMWARE, TESTS_FOLDER, prepared_setup,
    run_sequence, run_single_test, sequence_document, single_test_document,
)

from its3tool import daq, fpga, steps

TS, LT = TEST_SYSTEM_FIRMWARE, LINK_TEST_FIRMWARE
QUICK = [f"{SEQUENCES}/quick.json5", TEST_SYSTEM, "-c", CHIP, "-p", "smu", "-o", "staging"]


def setup_sh(bench):
    return ("setup.sh", ["load"], str(bench.root))


def program_mts(bench, file):
    return ("program_mts.py", ["prober_mit", str(bench.firmware / file), "--no-spi"], str(bench.fx3))


def set_daq(bench, profile="smu", test_system=TEST_SYSTEM):
    return ("set_daq.py", [test_system, "-s", profile], str(bench.root))


def run_sequence_call(bench, args=None):
    return ("RunSequence", args or QUICK, str(bench.root))


def fpga_at_each_call(bench) -> list:
    """What the simulated FPGA had when each program started (setup.sh records nothing of it)."""
    return [call.get("fpga") for call in bench.calls()]


def messages(events) -> list[str]:
    return [event["data"]["message"] for event in events]


# The order.


def test_a_test_system_test(bench, out):
    reply, events = run_sequence(bench, out, setup=prepared_setup())
    data = reply.data
    assert data["resultStatus"] == "SUCCESS", data["message"]
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), set_daq(bench), run_sequence_call(bench)]
    # set_daq.py and the program ran with the test system firmware.
    assert fpga_at_each_call(bench) == [None, None, TS, TS]
    # Every program had the environment of setup.sh.
    assert all(call["loaded"] for call in bench.calls()[1:])
    assert data["summary"]["fpga"] == {"loaded": [TS], "now": TS}
    assert data["files"] == ["RunSequence.log", "environment.log", "program_mts.log", "result.json", "set_daq.log"]
    # The progress says each step.
    shown = messages(events)
    at = [shown.index(text) for text in ("setup.sh load: the environment of the test programs", f"Programming the FPGA: {TS}",
                                         "Preparing the DAQ", f"RunSequence quick on {CHIP}")]
    assert at == sorted(at)
    assert (out / "program_mts.log").read_text(encoding="utf-8").splitlines() == [
        f"program_mts.py: programming the FPGA of the setup prober_mit with {TS} (no SPI)", "program_mts.py: the FPGA is programmed",
    ]
    assert (out / "set_daq.log").read_text(encoding="utf-8").splitlines() == [
        f"set_daq.py: setting the DAQ of {TEST_SYSTEM} for the power profile smu", "set_daq.py: the DAQ is set",
    ]


def test_a_link_test(bench, out):
    reply, events = run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup())
    data = reply.data
    assert data["resultStatus"] == "SUCCESS", data["message"]
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), set_daq(bench), program_mts(bench, LT), run_sequence_call(bench)]
    # set_daq.py with the test system firmware, the program with the link test firmware.
    assert fpga_at_each_call(bench) == [None, None, TS, TS, LT]
    assert data["summary"]["fpga"] == {"loaded": [TS, LT], "now": LT}
    # Two loads, both in program_mts.log, in order.
    assert [line for line in (out / "program_mts.log").read_text(encoding="utf-8").splitlines() if "programming" in line] == [
        f"program_mts.py: programming the FPGA of the setup prober_mit with {TS} (no SPI)",
        f"program_mts.py: programming the FPGA of the setup prober_mit with {LT} (no SPI)",
    ]
    shown = messages(events)
    assert shown.index(f"Programming the FPGA: {TS}") < shown.index("Preparing the DAQ") < shown.index(f"Programming the FPGA: {LT}")


def test_a_second_link_test_loads_both_again(bench, out):
    # No restore after a test (D11): the next test asks for what it needs. A link test costs two loads, as today.
    run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup())
    first = len(bench.calls())
    reply, _ = run_sequence(bench, out.parent / "second", sequence_document(firmware="linkTest"), prepared_setup())
    assert bench.steps()[first:] == [setup_sh(bench), program_mts(bench, TS), set_daq(bench), program_mts(bench, LT),
                                     run_sequence_call(bench)]
    assert reply.data["summary"]["fpga"] == {"loaded": [TS, LT], "now": LT}


def test_a_test_system_test_after_a_link_test(bench, out):
    run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup())
    first = len(bench.calls())
    reply, _ = run_sequence(bench, out.parent / "second", setup=prepared_setup())
    assert bench.steps()[first:] == [setup_sh(bench), program_mts(bench, TS), set_daq(bench), run_sequence_call(bench)]
    assert fpga_at_each_call(bench)[first:] == [None, LT, TS, TS]


def test_without_an_fpga(bench, out):
    # fpga null: the tool does not program the FPGA; a person loads the firmware of such a setup (also for a link test).
    for number, firmware in enumerate(["testSystem", "linkTest"]):
        before = len(bench.calls())
        reply, events = run_sequence(bench, out.parent / f"out-{number}", sequence_document(firmware=firmware), prepared_setup(fpga=None))
        assert reply.data["resultStatus"] == "SUCCESS"
        assert bench.steps()[before:] == [setup_sh(bench), set_daq(bench), run_sequence_call(bench)]
        assert reply.data["summary"]["fpga"] == {"loaded": [], "now": None}
        assert not any(message.startswith("Programming the FPGA") for message in messages(events))


def test_without_the_daq(bench, out):
    reply, events = run_sequence(bench, out, setup=prepared_setup(daq=NO_DAQ))
    assert reply.data["resultStatus"] == "SUCCESS"
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), run_sequence_call(bench)]
    assert "Preparing the DAQ" not in messages(events)
    assert "set_daq.log" not in reply.data["files"]


def test_a_link_test_without_the_daq(bench, out):
    # The order of the ticket: the test system firmware first, also when set_daq.py does not run (a load that only
    # set_daq.py needs: to confirm at the bench, question 4).
    reply, _ = run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup(daq=NO_DAQ))
    assert reply.data["resultStatus"] == "SUCCESS"
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), program_mts(bench, LT), run_sequence_call(bench)]


def test_without_an_fpga_and_without_the_daq(bench, out):
    run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup(fpga=None, daq=NO_DAQ))
    assert bench.steps() == [setup_sh(bench), run_sequence_call(bench)]


def test_the_command_of_program_mts_without_no_spi_and_with_another_setup(bench, out):
    run_sequence(bench, out, setup=prepared_setup(fpga={**FPGA, "programSetup": "prober_dme", "noSpi": False}))
    assert bench.steps()[1] == ("program_mts.py", ["prober_dme", str(bench.firmware / TS)], str(bench.fx3))


def test_the_daq_profile_and_the_profile_differ(bench, out):
    # One file of today: power_profile rs_ps for -p, and set_daq.py -s ps.
    reply, _ = run_sequence(bench, out, setup=prepared_setup(power={"profile": "rs_ps", "daqProfile": "ps"}))
    assert reply.data["resultStatus"] == "SUCCESS"
    assert bench.steps()[2] == set_daq(bench, "ps")
    assert bench.steps()[3] == run_sequence_call(bench, [*QUICK[:4], "-p", "rs_ps", "-o", "staging"])


def test_without_a_daq_profile_the_profile_is_taken(bench, out):
    run_sequence(bench, out, setup=prepared_setup(power={"profile": "smu"}))
    assert bench.steps()[2] == set_daq(bench, "smu")


def test_a_test_system_given_as_content(bench, out):
    settings = bench.with_local(allowContent=True)
    run_sequence(bench, out, setup=prepared_setup(testSystem=None, testSystemContent={"about": "content"}), settings=settings)
    # set_daq.py gets the content file of the output folder, by its absolute path, as the program does.
    assert bench.steps()[2] == set_daq(bench, test_system=str(out / "test-system.json5"))
    assert bench.program_calls()[0]["args"][1] == str(out / "test-system.json5")


def test_the_python_of_the_local_file(bench, out, caplog):
    # An absolute path of a Python, as a local file may give it: the first word of the command of set_daq.py.
    caplog.set_level(logging.INFO)
    python = shutil.which("python3")
    settings = bench.with_local(python=python)
    reply, _ = run_sequence(bench, out, setup=prepared_setup(), settings=settings)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert any(message.startswith(f"set_daq.py: start {python} utility_scripts/set_daq.py {TEST_SYSTEM} -s smu in ")
               for message in caplog.messages)


def test_single_test_has_the_same_steps(bench, out):
    reply, _ = run_single_test(bench, out, single_test_document(firmware="linkTest"), prepared_setup())
    assert reply.data["resultStatus"] == "SUCCESS", reply.data["message"]
    assert bench.steps() == [
        setup_sh(bench), program_mts(bench, TS), set_daq(bench), program_mts(bench, LT),
        ("RunTest", [f"{TESTS_FOLDER}/quick.json5", TEST_SYSTEM, "-c", CHIP, "-p", "smu", "-o", "staging"], str(bench.root)),
    ]
    assert fpga_at_each_call(bench)[-1] == LT


# The status file of the DAQ.


def test_the_status_file_is_gone_before_the_program(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_WRITE_DAQ_STATUS", "1")  # set_daq.py of the stand-in writes it
    reply, _ = run_sequence(bench, out, setup=prepared_setup())
    assert reply.data["resultStatus"] == "SUCCESS"
    assert bench.program_calls()[0]["daqStatus"] is False
    assert not (bench.root / ".daq_status.json").exists()


def test_without_remove_status_file_the_program_sees_it(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_WRITE_DAQ_STATUS", "1")
    run_sequence(bench, out, setup=prepared_setup(daq={"prepare": True, "removeStatusFile": False}))
    # The same calls as with removeStatusFile (the removal is no program), and the program sees the file.
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), set_daq(bench), run_sequence_call(bench)]
    assert bench.program_calls()[0]["daqStatus"] is True
    assert (bench.root / ".daq_status.json").is_file()


def test_the_status_file_is_removed_also_without_set_daq(bench, out):
    (bench.root / ".daq_status.json").write_text("{}\n", encoding="utf-8")
    run_sequence(bench, out, setup=prepared_setup(fpga=None, daq={"prepare": False, "removeStatusFile": True}))
    assert bench.steps() == [setup_sh(bench), run_sequence_call(bench)]
    assert bench.program_calls()[0]["daqStatus"] is False


def test_a_status_file_that_is_not_there_is_fine(bench, out, caplog):
    caplog.set_level(logging.INFO)
    reply, _ = run_sequence(bench, out, setup=prepared_setup())
    assert reply.data["resultStatus"] == "SUCCESS"
    assert f"The status file of the DAQ is not there: {bench.root / '.daq_status.json'}" in caplog.messages


def test_a_status_file_that_cannot_be_removed_is_a_warning(bench, out, caplog):
    (bench.root / ".daq_status.json").mkdir()  # a folder: os.unlink refuses it, whoever runs the test
    (bench.root / ".daq_status.json" / "x").write_text("x", encoding="utf-8")
    reply, _ = run_sequence(bench, out, setup=prepared_setup())
    assert reply.data["resultStatus"] == "SUCCESS"
    warnings = [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING]
    assert warnings == [f"The status file of the DAQ {bench.root / '.daq_status.json'} cannot be removed (Is a directory): the test goes on"]
    assert len(bench.program_calls()) == 1


def test_another_status_file_of_the_local_file(bench, out):
    settings = bench.with_local(daqStatusFile="daq.status")
    (bench.root / "daq.status").write_text("{}\n", encoding="utf-8")
    (bench.root / ".daq_status.json").write_text("{}\n", encoding="utf-8")
    run_sequence(bench, out, setup=prepared_setup(fpga=None, daq={"prepare": False, "removeStatusFile": True}), settings=settings)
    assert not (bench.root / "daq.status").exists()
    assert (bench.root / ".daq_status.json").exists()


# A step that fails: ERROR, and the later steps do not run.


def test_a_load_that_fails(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_PROGRAM_MTS", json.dumps({"exitCode": 3, "seconds": 0}))
    reply, _ = run_sequence(bench, out, setup=prepared_setup())
    data = reply.data
    assert (data["resultStatus"], data["message"]) == (
        "ERROR", f"Sequence ERROR: The FPGA could not be programmed with {TS} (exit code 3): see program_mts.log"
    )
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS)]
    assert data["summary"]["fpga"] == {"loaded": [], "now": None}
    assert data["summary"]["exitCode"] is None  # of the program, which did not run


def test_a_load_of_the_link_test_firmware_that_fails(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_PROGRAM_MTS", json.dumps({"exitCode": 1, "seconds": 0, "firmware": LT}))
    reply, _ = run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup())
    data = reply.data
    assert data["message"] == f"Sequence ERROR: The FPGA could not be programmed with {LT} (exit code 1): see program_mts.log"
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), set_daq(bench), program_mts(bench, LT)]
    assert data["summary"]["fpga"] == {"loaded": [TS], "now": None}


def test_a_load_that_runs_into_its_time_limit(bench, out, monkeypatch):
    monkeypatch.setattr(fpga, "TIMEOUT_S", 1)
    monkeypatch.setenv("ITS3_STANDIN_PROGRAM_MTS", json.dumps({"seconds": 30}))
    reply, _ = run_sequence(bench, out, setup=prepared_setup())
    assert reply.data["message"] == (
        f"Sequence ERROR: The FPGA could not be programmed with {TS} (program_mts.py ran longer than 1 s and was ended): see program_mts.log"
    )
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS)]
    assert (out / "program_mts.log").read_text(encoding="utf-8").splitlines()[-1] == "Interrupted"


def test_program_mts_that_cannot_be_started(bench, out, monkeypatch):
    monkeypatch.setattr(fpga, "program_mts_command", lambda settings, plan, file: ["./program-that-is-not-there", file])
    reply, _ = run_sequence(bench, out, setup=prepared_setup())
    assert reply.data["message"] == (
        f"Sequence ERROR: The FPGA could not be programmed with {TS}: program_mts.py: ./program-that-is-not-there is missing"
    )
    assert bench.steps() == [setup_sh(bench)]


def test_set_daq_that_fails(bench, out):
    test_system = bench.test_system_file("ts_daq_fails", setDaqExitCode=2, setDaqSeconds=0)
    reply, _ = run_sequence(bench, out, setup=prepared_setup(testSystem=test_system))
    assert reply.data["message"] == "Sequence ERROR: The DAQ could not be prepared (set_daq.py, exit code 2): see set_daq.log"
    assert bench.steps() == [setup_sh(bench), program_mts(bench, TS), set_daq(bench, test_system=test_system)]


def test_set_daq_that_runs_into_its_time_limit(bench, out, monkeypatch):
    monkeypatch.setattr(daq, "TIMEOUT_S", 1)
    test_system = bench.test_system_file("ts_daq_hangs", setDaqSeconds=30)
    reply, _ = run_sequence(bench, out, sequence_document(firmware="linkTest"), prepared_setup(testSystem=test_system))
    assert reply.data["message"] == "Sequence ERROR: The DAQ could not be prepared (set_daq.py ran longer than 1 s and was ended): see set_daq.log"
    # The link test firmware was not loaded, and the program did not run.
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "program_mts.py", "set_daq.py"]


def test_set_daq_without_its_python(bench, out):
    settings = bench.with_local(python="python-that-is-not-there")
    reply, _ = run_sequence(bench, out, setup=prepared_setup(), settings=settings)
    assert reply.data["message"] == (
        "Sequence ERROR: The DAQ could not be prepared: set_daq.py: python-that-is-not-there is not a program on the PATH of its environment"
    )


def test_the_time_limits_of_the_steps():
    assert (fpga.TIMEOUT_S, daq.TIMEOUT_S) == (600, 600)
    assert steps.ABORT_GRACE_SECONDS == 180


@pytest.mark.parametrize("daq_document", [DAQ, NO_DAQ])
def test_the_status_file_is_not_touched_when_a_step_before_failed(bench, out, monkeypatch, daq_document):
    (bench.root / ".daq_status.json").write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("ITS3_STANDIN_PROGRAM_MTS", json.dumps({"exitCode": 3, "seconds": 0}))
    run_sequence(bench, out, setup=prepared_setup(daq={**daq_document, "removeStatusFile": True}))
    assert (bench.root / ".daq_status.json").exists()
