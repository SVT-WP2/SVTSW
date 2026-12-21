"""Fixtures and helpers of the tests of the ITS3 tool. No network and no hardware: the tool runs the stand-in tree.

The fixture `bench` copies the stand-in tree of the package into the folder of the test, writes a local file that
points to the copy (the tree, `fx3_tools/`, `firmware/`, a `stateDir` in the folder of the test, short stop times, no
`safeState`), and sets `ITS3_STANDIN_CALLS`, `ITS3_STANDIN_RESULTS_DIR` and `ITS3_STANDIN_FPGA`: every program of the
stand-in then appends one JSON line to the file of the calls, `RunSequence` and `RunTest` make their result folder in
the folder of the results, and `program_mts.py` writes the firmware that it loaded into the file of a simulated FPGA,
which every program records. A test may change its copy of the tree (a setup.sh that fails, a sequence of its own).

`catalogue()` is `examples/catalogue.json` (#498), and `catalogue_files()` the documents that it names.

`setup_document()` is the example setup configuration without the steps that prepare the setup (`fpga: null`, no DAQ):
the tests of the program use it. `prepared_setup()` has an FPGA (without `alwaysProgram`) and the DAQ. `SCOPE` is a
scope of the tests (#497): a dry run, with a short wait for the capture.

The settings of the bench put the two files of the handshake of the scope into the output folder, as `--mock` does
(`Settings.scope_files_in_output`): a test never touches the fixed files of the real programs in /tmp.

The temporary folder of `tempfile` is a folder of the test: the file of the environment is made there, and the fixture
checks at its end that no such file is left (after a run, a failure, an abort).

Most tests run one RunTest in this process, with `run_test` of the kit's harness. The tests of a child process (the
abort, a signal, the end of the input) start the tool as the agent does: `python -m its3tool --config <the local file>
serve --no-log-file`.
"""

from __future__ import annotations

import dataclasses
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

import json5
import pytest

from svt_tool_kit.harness import run_test

from its3tool.environment import ENVIRONMENT_FILE_PREFIX
from its3tool.local import STANDIN, Settings, read_local_file
from its3tool.tool import tool

TESTS = Path(__file__).resolve().parent
TOOL_ROOT = TESTS.parent
EXAMPLES = TOOL_ROOT / "examples"
CHIP = "CHIP-0001"
DUT = {"name": CHIP}
# The bound of a child process that should end by itself.
TIMEOUT_S = 60
# The longest time of one test (the fixture watchdog).
WATCHDOG_S = 60
# The stop times of the local file of the tests: the shortest that the tool takes.
STOP = {"interruptSeconds": 1, "terminateSeconds": 1}
SEQUENCES = "Configs/SequenceConfigs"
TESTS_FOLDER = "Configs/TestConfigs"
# A sequence and a test of the tests, which the fixture writes into the copy of the tree: two short steps; SUCCESS for
# RunSequence, the exit code 0 without a result line for RunTest.
QUICK = "quick"
TEST_SYSTEM = "Configs/SetupConfigs/Probe/ts_mit_vertical.json5"
PROBE = "Configs/SetupConfigs/Probe"
# The firmware files of the stand-in, and the fpga of a prepared setup (alwaysProgram false: the memory decides).
TEST_SYSTEM_FIRMWARE = "mosaix_test_system-v2.15.0.bit"
LINK_TEST_FIRMWARE = "mosaix_link_test-v2.15.0.bit"
FPGA = {"programSetup": "prober_mit", "noSpi": True, "firmware": {"testSystem": TEST_SYSTEM_FIRMWARE, "linkTest": LINK_TEST_FIRMWARE}}
DAQ = {"prepare": True, "removeStatusFile": True}
NO_DAQ = {"prepare": False, "removeStatusFile": False}
# A scope of the tests: a dry run (no driver, no instrument), and a short wait for the capture after the program.
SCOPE = {"model": "labmaster_mcm", "address": "TCPIP0::192.0.2.30::inst0::INSTR", "dryRun": True, "joinTimeoutSeconds": 10}


@dataclass
class Bench:
    """A copy of the stand-in tree, its local file, and the files that its programs write for the tests."""

    folder: Path  # the folder of the test
    standin: Path  # the copy of its3tool/standin
    calls_file: Path
    results: Path
    temp: Path  # the temporary folder of tempfile (and TMPDIR of a child process)
    local_file: Path
    fpga_file: Path  # the simulated FPGA: the firmware that program_mts.py of the stand-in loaded
    raw: dict = field(default_factory=dict)

    @property
    def root(self) -> Path:
        """The copy of mosaix_test: mosaixRoot of the local file."""
        return self.standin / "mosaix_test"

    @property
    def fx3(self) -> Path:
        """The copy of fx3_tools: fpgaProgramDir of the local file."""
        return self.standin / "fx3_tools"

    @property
    def firmware(self) -> Path:
        """The copy of firmware: firmwareDir of the local file."""
        return self.standin / "firmware"

    @property
    def state(self) -> Path:
        """stateDir of the local file: it does not exist before the first load."""
        return self.folder / "state"

    @property
    def memory_file(self) -> Path:
        return self.state / "fpga.json"

    def fpga_has(self) -> str | None:
        """What the simulated FPGA has: the file name of a firmware, or None."""
        if not self.fpga_file.exists():
            return None
        return self.fpga_file.read_text(encoding="utf-8") or None

    @property
    def settings(self) -> Settings:
        # The handshake of the scope in the output folder, as under --mock (a child process with --config does not).
        return dataclasses.replace(read_local_file(self.raw, False), scope_files_in_output=True)

    def with_local(self, **keys) -> Settings:
        """The settings of the local file with more keys (also written into the file, for a child process)."""
        self.raw = {**self.raw, **keys}
        self.local_file.write_text(json.dumps(self.raw), encoding="utf-8")
        return self.settings

    def calls(self) -> list[dict]:
        """The JSON lines that the programs of the stand-in wrote, in order."""
        if not self.calls_file.exists():
            return []
        return [json.loads(line) for line in self.calls_file.read_text(encoding="utf-8").splitlines()]

    def program_calls(self, program: str = "RunSequence") -> list[dict]:
        return [call for call in self.calls() if call["program"] == program]

    def steps(self) -> list[tuple[str, list[str], str]]:
        """The calls of the stand-in, in order: the program, its arguments word for word, its working folder."""
        return [(call["program"], call["args"], call["cwd"]) for call in self.calls()]

    def sequence_file(self, file: str, **block) -> str:
        """A sequence file of its own in the copy of the tree (its file name without its ending), with its block standin.
        Returns its tree path."""
        path = f"{SEQUENCES}/{file}.json5"
        (self.root / path).write_text(json.dumps({"standin": {"name": "TestSequence", "steps": 2, "stepSeconds": 0.05, **block}}),
                                      encoding="utf-8")
        return path

    def test_file(self, file: str, **block) -> str:
        """A test file of its own for RunTest in the copy of the tree (its file name without its ending), with its block
        standin. Returns its tree path."""
        path = f"{TESTS_FOLDER}/{file}.json5"
        (self.root / path).write_text(json.dumps({"standin": {"name": "TestRun", "steps": 2, "stepSeconds": 0.05, **block}}),
                                      encoding="utf-8")
        return path

    def test_system_file(self, file: str, **block) -> str:
        """A description of the test system of its own in the copy of the tree, with a block standin for set_daq.py
        (setDaqExitCode, setDaqSeconds). Returns its tree path."""
        path = f"{PROBE}/{file}.json5"
        (self.root / path).write_text(json.dumps({"standin": block}), encoding="utf-8")
        return path

    def setup_script(self, text: str) -> None:
        """Replace setup.sh of the copy of the tree."""
        (self.root / "setup.sh").write_text(text, encoding="utf-8")

    def env(self, **extra: str) -> dict:
        """The environment of a child process of the tool: this one (with the variables of the stand-in), the temporary
        folder of the test, and `extra`."""
        return {**os.environ, "TMPDIR": str(self.temp), **extra}

    def environment_files(self) -> list[Path]:
        return sorted(self.temp.glob(f"{ENVIRONMENT_FILE_PREFIX}*"))


class WatchdogExpired(Exception):
    """A test ran longer than WATCHDOG_S."""


@pytest.fixture(autouse=True)
def watchdog():
    """Every test fails after WATCHDOG_S instead of hanging: a run in this process of a stand-in that waits for ever
    (standin_hangs) ends only by a time limit of the tool, and a broken limit must fail the test, not hold pytest.
    SIGALRM raises WatchdogExpired in the main thread, where the test (and run_program) runs: the kit takes it as a
    fault, ends the program with its stop plan, and the test gets an ERROR that names the watchdog. An alarm is not
    inherited by a child process."""

    def expired(number, frame):
        raise WatchdogExpired(f"the test ran longer than {WATCHDOG_S} s: a time limit of the tool did not end it")

    before = signal.signal(signal.SIGALRM, expired)
    signal.alarm(WATCHDOG_S)
    try:
        yield
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, before)


@pytest.fixture
def bench(tmp_path: Path, monkeypatch) -> Bench:
    standin = tmp_path / "standin"
    # copytree copies with copy2: the modes stay (RunSequence stays executable).
    shutil.copytree(STANDIN, standin, ignore=shutil.ignore_patterns("__pycache__"))
    temp = tmp_path / "temp"
    temp.mkdir()
    results = tmp_path / "results"
    results.mkdir()
    bench = Bench(folder=tmp_path, standin=standin, calls_file=tmp_path / "calls.jsonl", results=results, temp=temp,
                  local_file=tmp_path / "its3tool.json", fpga_file=tmp_path / "fpga")
    monkeypatch.setenv("ITS3_STANDIN_CALLS", str(bench.calls_file))
    monkeypatch.setenv("ITS3_STANDIN_RESULTS_DIR", str(results))
    monkeypatch.setenv("ITS3_STANDIN_FPGA", str(bench.fpga_file))
    for name in ("ITS3_STANDIN_PROGRAM_MTS", "ITS3_STANDIN_SAFE_STATE", "ITS3_STANDIN_WRITE_DAQ_STATUS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(tempfile, "tempdir", str(temp))
    bench.with_local(mosaixRoot=str(bench.root), fpgaProgramDir=str(bench.fx3), firmwareDir=str(bench.firmware),
                     stateDir=str(bench.state), stop=STOP)
    bench.sequence_file(QUICK)
    bench.test_file(QUICK)
    yield bench
    assert bench.environment_files() == [], "the file of the environment is left"


@pytest.fixture
def out(tmp_path: Path) -> Path:
    """The output folder of one run: it does not exist yet."""
    return tmp_path / "out"


def example_text(name: str) -> str:
    return (EXAMPLES / name).read_text(encoding="utf-8")


def example_document(name: str) -> dict:
    """An example file as an object: JSON5 for a .json5 file."""
    return json5.loads(example_text(name))


def catalogue() -> dict:
    """examples/catalogue.json (#498): the setup with its configurations, the test types with theirs."""
    return json.loads(example_text("catalogue.json"))


def catalogue_files() -> list[str]:
    """The files that the catalogue names, in its order: the setup configurations, then the test configurations."""
    data = catalogue()
    return ([config["file"] for config in data["setup"]["configurations"]]
            + [config["file"] for test_type in data["testTypes"] for config in test_type["configurations"]])


def standin_case_files() -> list[str]:
    """The files of the block standinCases of the catalogue (#499), in its order: the cases of the stand-in as documents,
    which only `seed-its3.mjs --with-standin-cases` puts into a database (a simulated setup only)."""
    return [config["file"] for test_type in catalogue()["standinCases"]["testTypes"] for config in test_type["configurations"]]


def setup_document(**changes) -> dict:
    """The example setup configuration without the steps that prepare the setup (no FPGA, no DAQ), with changes."""
    return {**example_document("setup-config.json5"), "fpga": None, "daq": NO_DAQ, **changes}


def prepared_setup(**changes) -> dict:
    """A setup configuration with an FPGA (the memory decides: no alwaysProgram) and the DAQ, with changes."""
    return setup_document(**{"fpga": FPGA, "daq": DAQ, **changes})


def sequence_document(sequence: str = QUICK, **changes) -> dict:
    """A test configuration of Sequence for a sequence of the stand-in (its file name without its ending)."""
    return {**example_document("test-config-wafer-primary.json5"), "sequence": f"{SEQUENCES}/{sequence}.json5", **changes}


def single_test_document(test: str = QUICK, **changes) -> dict:
    """A test configuration of SingleTest for a test file of the stand-in (its path in Configs/TestConfigs, without its
    ending): by default the short test `quick` that the fixture writes."""
    return {**example_document("test-config-impedance-float.json5"), "test": f"{TESTS_FOLDER}/{test}.json5", **changes}


def run_sequence(bench: Bench, out: Path, test: dict | str | None = None, setup: dict | str | None = None, *,
                 dut: dict | None = None, settings: Settings | None = None):
    """One RunTest of Sequence in this process, with the settings of the bench. Returns the reply and the events."""
    return run_test(tool, "Sequence", test_config=test if test is not None else sequence_document(),
                    setup_config=setup if setup is not None else setup_document(), dut=dut or DUT, output_dir=out,
                    settings=settings or bench.settings)


def run_single_test(bench: Bench, out: Path, test: dict | str | None = None, setup: dict | str | None = None, *,
                    dut: dict | None = None, settings: Settings | None = None):
    """One RunTest of SingleTest in this process, with the settings of the bench. Returns the reply and the events."""
    return run_test(tool, "SingleTest", test_config=test if test is not None else single_test_document(),
                    setup_config=setup if setup is not None else setup_document(), dut=dut or DUT, output_dir=out,
                    settings=settings or bench.settings)


def result_json(output_dir: Path) -> dict:
    return json.loads((output_dir / "result.json").read_text(encoding="utf-8"))


def log_lines(output_dir: Path, name: str = "RunSequence.log") -> list[str]:
    return (output_dir / name).read_text(encoding="utf-8").splitlines()


def serve_argv(local_file: Path, *more: str) -> list[str]:
    """The tool in serve mode, as the agent of a setup starts it, with its local file."""
    return [sys.executable, "-m", "its3tool", "--config", str(local_file), "serve", "--no-log-file", *more]


def run_its3tool(args: list[str], cwd: Path, env: dict | None = None, timeout: float = TIMEOUT_S) -> subprocess.CompletedProcess:
    """`python -m its3tool <args>` in its own process; the output as text."""
    return subprocess.run([sys.executable, "-m", "its3tool", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                          env=env, timeout=timeout)


def run_params(test: dict, setup: dict, output_dir: Path, dut: dict | None = None, test_type: str = "Sequence") -> dict:
    """The parameters of a RunTest as an agent sends them: the documents as texts, as the database holds them."""
    return {"testType": test_type, "testConfig": json.dumps(test), "setupConfig": json.dumps(setup), "dut": dut or DUT,
            "outputDir": str(output_dir)}


def process_gone(pid: int) -> bool:
    """True when the process `pid` has ended (a zombie counts as ended: it runs no more)."""
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8") as stat:
            return stat.read().rsplit(")", 1)[1].split()[0] == "Z"
    except FileNotFoundError:
        return True


def wait_gone(pid: int, seconds: float = 10) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if process_gone(pid):
            return True
        time.sleep(0.05)
    return process_gone(pid)


def wait_for(condition, seconds: float = TIMEOUT_S, what: str = "the condition") -> None:
    deadline = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > deadline:
            raise TimeoutError(f"{what} did not come in {seconds} s")
        time.sleep(0.05)
