"""The memory of the loaded firmware (`<stateDir>/fpga.json`): a first test loads, a second one with the same firmware
does not; every value that differs loads again (the firmware, `programSetup`, `noSpi`, the size or the change time
(ctime) of the file, the boot id); `alwaysProgram` loads; a load that fails leaves no memory; a memory that cannot be
read (not JSON, too large, too deep, a FIFO, a link) counts as "not known", one that cannot be deleted stops the load;
without `stateDir` every test loads; the memory is written whole or not at all, and a memory that cannot be written
never fails a test whose load worked; the safe state deletes it. And how it can be wrong: a firmware that somebody
else loaded."""

from __future__ import annotations

import json
import logging
import os
from types import SimpleNamespace

import pytest


from conftest import FPGA, LINK_TEST_FIRMWARE, TEST_SYSTEM_FIRMWARE, prepared_setup, run_sequence, run_single_test, sequence_document, single_test_document

from its3tool import memory

TS, LT = TEST_SYSTEM_FIRMWARE, LINK_TEST_FIRMWARE


@pytest.fixture
def boot(tmp_path, monkeypatch):
    """The boot id of the computer: a file of the test."""
    path = tmp_path / "boot_id"
    path.write_text("11111111-2222-3333-4444-555555555555\n", encoding="ascii")
    monkeypatch.setattr(memory, "BOOT_ID_FILE", str(path))
    return path


class Runs:
    """Tests one after the other on the same bench, each with its own output folder."""

    def __init__(self, bench, out):
        self.bench, self.out, self.count = bench, out, 0

    def run(self, test=None, setup=None, *, settings=None):
        self.count += 1
        reply, _ = run_sequence(self.bench, self.out.parent / f"run-{self.count}", test, setup if setup is not None else prepared_setup(),
                                settings=settings)
        assert reply.data["resultStatus"] in ("SUCCESS", "ERROR"), reply.data
        return reply.data

    def loads(self) -> list[str]:
        """The firmware files that program_mts.py loaded, in all the tests so far."""
        return [call["args"][1].rsplit("/", 1)[1] for call in self.bench.program_calls("program_mts.py")]


@pytest.fixture
def runs(bench, out, boot):
    return Runs(bench, out)


def test_a_second_test_with_the_same_firmware_does_not_load(runs, bench, boot, caplog):
    caplog.set_level(logging.INFO)
    first = runs.run()
    assert runs.loads() == [TS]
    assert first["summary"]["fpga"] == {"loaded": [TS], "now": TS}
    second = runs.run()
    assert second["resultStatus"] == "SUCCESS"
    assert runs.loads() == [TS]  # not again
    assert second["summary"]["fpga"] == {"loaded": [], "now": TS}
    assert f"The FPGA has {TS} (the memory of the tool, {bench.memory_file}): it is not programmed again" in caplog.messages
    # set_daq.py and the program still ran, with the firmware that the first test loaded.
    assert [call["program"] for call in bench.calls()][-3:] == ["setup.sh", "set_daq.py", "RunSequence"]
    assert bench.program_calls()[-1]["fpga"] == TS


def test_what_the_memory_holds(runs, bench, boot):
    assert not bench.state.exists()  # made by the first load
    runs.run()
    found = os.stat(bench.firmware / TS)
    memory_text = bench.memory_file.read_text(encoding="utf-8")
    remembered = json.loads(memory_text)
    loaded_at = remembered.pop("loadedAt")
    assert remembered == {"firmware": TS, "size": found.st_size, "ctimeNs": found.st_ctime_ns, "programSetup": "prober_mit",
                          "noSpi": True, "bootId": "11111111-2222-3333-4444-555555555555"}
    assert len(loaded_at) == 20 and loaded_at.endswith("Z")
    # Written whole, then renamed: nothing else is left in the folder.
    assert sorted(path.name for path in bench.state.iterdir()) == ["fpga.json"]
    assert memory_text.endswith("\n")


@pytest.mark.parametrize("change", ["firmware", "programSetup", "noSpi", "size", "changed", "copied with its time", "boot id",
                                    "alwaysProgram", "the key of before"])
def test_a_value_that_differs_loads_again(runs, bench, boot, change):
    runs.run()
    setup = prepared_setup()
    if change == "firmware":
        (bench.firmware / "mosaix_test_system-v2.16.0.bit").write_text("another firmware\n", encoding="utf-8")
        setup = prepared_setup(fpga={**FPGA, "firmware": {**FPGA["firmware"], "testSystem": "mosaix_test_system-v2.16.0.bit"}})
    elif change == "programSetup":
        setup = prepared_setup(fpga={**FPGA, "programSetup": "prober_dme"})
    elif change == "noSpi":
        setup = prepared_setup(fpga={**FPGA, "noSpi": False})
    elif change == "size":
        with open(bench.firmware / TS, "a", encoding="utf-8") as file:
            file.write("rebuilt\n")
    elif change == "changed":
        # The same size, a new time: a firmware built again with the same name.
        found = os.stat(bench.firmware / TS)
        os.utime(bench.firmware / TS, ns=(found.st_atime_ns, found.st_mtime_ns + 1_000_000_000))
    elif change == "copied with its time":
        # Another firmware of the same size, copied over the file with the modification time of the old one kept (cp
        # -p): only the change time (ctime) shows it.
        path = bench.firmware / TS
        found = os.stat(path)
        path.write_bytes(bytes(byte ^ 1 for byte in path.read_bytes()))
        os.utime(path, ns=(found.st_atime_ns, found.st_mtime_ns))
        assert (os.stat(path).st_size, os.stat(path).st_mtime_ns) == (found.st_size, found.st_mtime_ns)
    elif change == "boot id":
        # The computer was started again.
        boot.write_text("66666666-7777-8888-9999-000000000000\n", encoding="ascii")
    elif change == "alwaysProgram":
        setup = prepared_setup(fpga={**FPGA, "alwaysProgram": True})
    elif change == "the key of before":
        # A memory written before the change time was the ctime: modifiedNs in place of ctimeNs. Another memory, no fault.
        remembered = json.loads(bench.memory_file.read_text(encoding="utf-8"))
        remembered["modifiedNs"] = remembered.pop("ctimeNs")
        bench.memory_file.write_text(json.dumps(remembered), encoding="utf-8")
    second = runs.run(setup=setup)
    assert second["resultStatus"] == "SUCCESS"
    assert len(runs.loads()) == 2
    assert second["summary"]["fpga"]["loaded"] == [runs.loads()[1]]


def test_always_program_loads_in_every_test(runs, boot):
    setup = prepared_setup(fpga={**FPGA, "alwaysProgram": True})
    for _ in range(3):
        runs.run(setup=setup)
    assert runs.loads() == [TS, TS, TS]


def test_a_link_test_after_a_link_test(runs, boot):
    # The memory says link test after the first: the test system firmware is loaded for set_daq.py, then the link test
    # firmware again. Two loads per link test, as today.
    runs.run(sequence_document(firmware="linkTest"))
    runs.run(sequence_document(firmware="linkTest"))
    assert runs.loads() == [TS, LT, TS, LT]
    # Then a test system test: the memory says link test, so it loads.
    runs.run()
    assert runs.loads() == [TS, LT, TS, LT, TS]


def test_the_memory_serves_both_test_types(runs, bench, out, boot):
    runs.run()
    reply, _ = run_single_test(bench, out.parent / "single", single_test_document(), prepared_setup())
    assert reply.data["resultStatus"] == "SUCCESS"
    assert runs.loads() == [TS]
    assert reply.data["summary"]["fpga"] == {"loaded": [], "now": TS}


def test_a_load_that_fails_leaves_no_memory(runs, bench, boot, monkeypatch):
    runs.run()
    assert bench.memory_file.exists()
    monkeypatch.setenv("ITS3_STANDIN_PROGRAM_MTS", json.dumps({"exitCode": 3, "seconds": 0}))
    failed = runs.run(setup=prepared_setup(fpga={**FPGA, "programSetup": "prober_dme"}))
    assert failed["resultStatus"] == "ERROR"
    assert failed["summary"]["fpga"] == {"loaded": [], "now": None}
    # Deleted before the load: what is loaded is not known now.
    assert not bench.memory_file.exists()
    monkeypatch.delenv("ITS3_STANDIN_PROGRAM_MTS")
    # So the next test with the values of the first loads again: the failed load may have changed the FPGA.
    runs.run()
    assert runs.loads() == [TS, TS, TS]


@pytest.mark.parametrize("content, reason", [
    (b"{not json", "Expecting property name"),
    (b"[]", "it is not a JSON object"),
    (b'"fpga"', "it is not a JSON object"),
    (b"", "Expecting value"),
    (b"\xff\xfe", "codec can't decode"),
    # Deep, within the size: parsed (the size keeps it shallow enough), and not an object.
    (b"[" * 2048 + b"]" * 2048, "it is not a JSON object"),
    # Too large: not read at all (100,000 levels would make json raise RecursionError).
    (b"[" * 100_000 + b"]" * 100_000, "it is larger than 4096 bytes"),
    (json.dumps({"firmware": TS, "padding": "x" * 5000}).encode(), "it is larger than 4096 bytes"),
], ids=["not-json", "a-list", "a-text", "empty", "not-utf-8", "deep", "deep-and-large", "large"])  # PYTEST_CURRENT_TEST holds the id
def test_a_memory_that_cannot_be_read_counts_as_not_known(runs, bench, boot, content, reason, caplog):
    caplog.set_level(logging.INFO)
    bench.state.mkdir()
    bench.memory_file.write_bytes(content)
    data = runs.run()
    assert data["resultStatus"] == "SUCCESS"
    assert runs.loads() == [TS]
    [message] = [message for message in caplog.messages if message.startswith(f"The memory of the FPGA {bench.memory_file} cannot be read (")]
    assert reason in message
    # Written anew after the load.
    assert json.loads(bench.memory_file.read_text(encoding="utf-8"))["firmware"] == TS


def test_any_fault_of_the_parser_counts_as_not_known(runs, bench, boot, monkeypatch, caplog):
    # Whatever the parser raises (RecursionError of a deep file, MemoryError): not known, and the test goes on.
    caplog.set_level(logging.INFO)
    runs.run()

    def deep(text):
        raise RecursionError("maximum recursion depth exceeded while decoding a JSON array from a unicode string")

    # The json of memory.py only: the kit parses the documents with the module json too.
    monkeypatch.setattr(memory, "json", SimpleNamespace(loads=deep, dumps=json.dumps))
    data = runs.run()
    assert data["resultStatus"] == "SUCCESS"
    assert runs.loads() == [TS, TS]
    assert any("cannot be read (maximum recursion depth exceeded" in message for message in caplog.messages)


@pytest.mark.parametrize("kind", ["fifo", "link to a memory", "link to a fifo", "dangling link"])
def test_a_memory_that_is_not_a_regular_file_counts_as_not_known(runs, bench, boot, kind, caplog):
    # The watchdog of conftest bounds the test: an open() that waited for a writer of the FIFO would hold it.
    caplog.set_level(logging.INFO)
    runs.run()
    good = bench.folder / "good.json"
    good.write_bytes(bench.memory_file.read_bytes())  # a memory that says what is loaded
    bench.memory_file.unlink()
    fifo = bench.folder / "fifo"
    os.mkfifo(fifo)
    if kind == "fifo":
        os.mkfifo(bench.memory_file)
    else:
        target = {"link to a memory": good, "link to a fifo": fifo, "dangling link": bench.folder / "missing.json"}[kind]
        os.symlink(target, bench.memory_file)
    data = runs.run()
    assert data["resultStatus"] == "SUCCESS"
    # Not trusted: loaded again, and the memory is a regular file again.
    assert runs.loads() == [TS, TS]
    assert not bench.memory_file.is_symlink() and json.loads(bench.memory_file.read_text(encoding="utf-8"))["firmware"] == TS
    reason = "it is not a file" if kind == "fifo" else "it is a link"
    assert f"The memory of the FPGA {bench.memory_file} cannot be read ({reason}): the tool does not know which firmware is loaded" in caplog.messages


def test_a_memory_edited_by_hand_with_other_types_counts_as_another(runs, bench, boot):
    runs.run()
    remembered = json.loads(bench.memory_file.read_text(encoding="utf-8"))
    bench.memory_file.write_text(json.dumps({**remembered, "noSpi": 1}), encoding="utf-8")
    runs.run()
    assert runs.loads() == [TS, TS]


def test_a_memory_that_cannot_be_deleted_stops_the_load(runs, bench, boot):
    # A folder in the place of the memory: it cannot be read (so the firmware must be loaded), and it cannot be deleted
    # before the load (so a load that fails would not be seen). The test is an ERROR, and nothing is loaded.
    bench.memory_file.mkdir(parents=True)
    (bench.memory_file / "x").write_text("x", encoding="utf-8")
    data = runs.run()
    assert (data["resultStatus"], data["message"]) == (
        "ERROR",
        f"Sequence ERROR: The FPGA was not programmed: the memory of the tool {bench.memory_file} cannot be deleted (Is a directory), "
        "so a load that failed would not be seen. Delete the file, or correct stateDir of the local file",
    )
    assert runs.loads() == []
    assert bench.program_calls() == []


def test_without_state_dir_every_test_loads(runs, bench, boot, caplog):
    caplog.set_level(logging.INFO)
    settings = bench.with_local(stateDir=None)
    for _ in range(3):
        runs.run(settings=settings)
    assert runs.loads() == [TS, TS, TS]
    assert not bench.state.exists()
    assert "No memory of the FPGA (no stateDir, or --mock): the tool loads the firmware in every test" in caplog.messages


def test_without_a_boot_id_every_test_loads(runs, bench, boot, caplog):
    caplog.set_level(logging.INFO)
    boot.unlink()
    runs.run()
    runs.run()
    assert runs.loads() == [TS, TS]
    assert not bench.memory_file.exists()
    assert f"The boot id of the computer ({boot}) cannot be read: the tool has no memory of the FPGA" in caplog.messages


def test_the_boot_id_of_this_computer():
    # The real file of Linux: the tests run on Linux only.
    value = memory.boot_id()
    assert value is not None and len(value) == 36


def test_a_memory_that_cannot_be_written_does_not_fail_the_test(runs, bench, boot, caplog):
    # stateDir under a file: the folder cannot be made.
    (bench.folder / "a-file").write_text("x", encoding="utf-8")
    settings = bench.with_local(stateDir=str(bench.folder / "a-file" / "state"))
    first = runs.run(settings=settings)
    assert (first["resultStatus"], first["summary"]["fpga"]) == ("SUCCESS", {"loaded": [TS], "now": TS})
    warnings = [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING]
    assert warnings == [f"The memory of the FPGA {bench.folder / 'a-file' / 'state' / 'fpga.json'} cannot be written (Not a directory): the next "
                        "test loads the firmware again"]
    runs.run(settings=settings)
    assert runs.loads() == [TS, TS]


def test_a_write_that_fails_leaves_no_half_file(runs, bench, boot, monkeypatch):
    # The new file is written beside the memory, then renamed over it. A failure of the rename leaves neither.
    def broken_replace(source, target):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(memory.os, "replace", broken_replace)
    data = runs.run()
    assert data["resultStatus"] == "SUCCESS"
    assert list(bench.state.iterdir()) == []


def test_a_write_cut_by_ctrl_c_leaves_no_half_file(runs, bench, boot, monkeypatch):
    # Ctrl+C in the middle of the write: no memory, no temporary file; the test is CANCELLED, as for any Ctrl+C.
    def interrupted(handle):
        raise KeyboardInterrupt

    monkeypatch.setattr(memory.os, "fsync", interrupted)
    with pytest.raises(KeyboardInterrupt):
        runs.run()
    assert list(bench.state.iterdir()) == []


def test_the_safe_state_forgets_the_loaded_firmware(runs, bench, out, boot):
    # A safe state may switch the test system or the FPGA board off: after it, what is loaded is not known.
    settings = bench.with_local(safeState={"command": ["utility_scripts/standin_safe_state.py"]})
    runs.run(settings=settings)
    assert bench.memory_file.exists()
    data = runs.run(sequence_document("standin_no_result_line"), settings=settings)
    assert (data["resultStatus"], data["summary"]["safeState"]) == ("ERROR", "done")
    # The second test did not load (the memory said so), and the safe state took the memory away.
    assert data["summary"]["fpga"] == {"loaded": [], "now": None}
    assert not bench.memory_file.exists()
    runs.run(settings=settings)
    assert runs.loads() == [TS, TS]
    # A normal end runs no safe state, and the memory stays.
    assert bench.memory_file.exists()


def test_a_memory_that_cannot_be_deleted_before_the_safe_state_is_a_warning(runs, bench, boot, caplog):
    # A folder in the place of the memory: the load stops (ERROR), the safe state still runs, and says why it could
    # not forget the firmware.
    settings = bench.with_local(safeState={"command": ["utility_scripts/standin_safe_state.py"]})
    bench.memory_file.mkdir(parents=True)
    (bench.memory_file / "x").write_text("x", encoding="utf-8")
    data = runs.run(settings=settings)
    assert data["resultStatus"] == "ERROR"
    assert data["summary"]["safeState"] == "done"
    assert any(message.startswith(f"The memory of the FPGA {bench.memory_file} cannot be deleted before the safe state (Is a directory)")
               for message in caplog.messages)


def test_the_memory_can_be_wrong_and_the_two_ways_out(runs, bench, boot):
    # A person (or today's script on the same computer) loads another firmware between two tests: the memory does not
    # know it, and the second test runs with the wrong firmware. That is why a real setup starts with alwaysProgram.
    runs.run()
    bench.fpga_file.write_text("loaded-by-a-person.bit", encoding="utf-8")
    runs.run()
    assert runs.loads() == [TS]
    assert bench.program_calls()[-1]["fpga"] == "loaded-by-a-person.bit"
    # The first way out: alwaysProgram.
    runs.run(setup=prepared_setup(fpga={**FPGA, "alwaysProgram": True}))
    assert bench.program_calls()[-1]["fpga"] == TS
    # The second: delete fpga.json.
    bench.fpga_file.write_text("loaded-by-a-person.bit", encoding="utf-8")
    bench.memory_file.unlink()
    runs.run()
    assert bench.program_calls()[-1]["fpga"] == TS
    assert runs.loads() == [TS, TS, TS]
