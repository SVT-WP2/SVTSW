"""The scope capture (#497), all with the stand-in and the dry run of the capture code, but the drivers:

- the checks of the key scope (each key, an unknown key, a wrong model, an address that is not a network address),
  and the defaults of a plan;
- the drivers can be loaded: with a fake pyvisa, the class of each model is found through MODEL_REGISTRY (no
  instrument opened); with the real pyvisa when the extra scope is installed;
- the copied code: its first lines, only the drivers import pyvisa, the tool imports nothing of ITS3TestAgent, and
  no address of a laboratory is left in its3tool/scope/ or examples/;
- the capture in both test types: one by one, broadcast, a scan, the settings, without scopeCapture, a program that
  ends before any drive, a capture that fails, one that does not end in its wait, an abort during a drive, Ctrl+C,
  two tools at once;
- the order of the end in the one clean-up function: the stop of the capture, the safe state, the wait.

The settings of the bench put the two files of the handshake into the output folder (conftest.py), as --mock does.
"""

from __future__ import annotations

import ast
import dataclasses
import ipaddress
import json
import logging
import os
import re
import signal
import subprocess
import sys
import threading
import time
import types
from pathlib import Path
from types import SimpleNamespace

import pytest

from svt_tool_kit import ToolError

from conftest import (
    CHIP, EXAMPLES, SCOPE, TIMEOUT_S, example_text, log_lines, result_json, run_sequence, run_single_test, sequence_document,
    setup_document, single_test_document, wait_gone,
)

from its3tool import documents, outcome, safe_state, steps
from its3tool.scope import acquire, capture, scope_mode_watcher
from its3tool.scope.capture import THREAD_NAME
from its3tool.scope.models import DEFAULTS

PACKAGE = Path(capture.__file__).resolve().parent
ORIGIN = "ITS3TestAgent/oscilloscope/"
COPIED = ["acquire.py", "scope_mode_watcher.py", "scope_mode_sim.py", "scopes/__init__.py", "scopes/instrument.py",
          "scopes/labmaster_mcm_utils.py", "scopes/dsa91204a_utils.py"]
DRIVERS = [("labmaster_mcm", "its3tool.scope.scopes.labmaster_mcm_utils", "LabMasterMCM"),
           ("dsa91204a", "its3tool.scope.scopes.dsa91204a_utils", "DSA91204A")]
CHANNELS = ["HsChannel_HSCHA[0]", "HsChannel_HSCHA[3]", "HsChannel_HSCHA[7]"]
SAFE = ["utility_scripts/standin_safe_state.py"]
DRY_RUN_NAME = re.compile(r"CHIP-0001_(?P<type>HsChannelPattern(?:ScanTest)?)_PRBS31_(?P<channel>\S+?)_\d{8}_\d{6}\.DRYRUN\.txt")


def scoped_sequence(bench, file: str = "scoped", **scope) -> str:
    """A sequence of the copy of the tree whose program drives a pattern after two short steps (the block scope of
    the stand-in): the three channels one by one, each up to 10 s unless a stop comes."""
    return bench.sequence_file(file, scope={"channels": CHANNELS, "driveSeconds": 10, **scope})


def scoped_test(bench, file: str = "scoped", **scope) -> str:
    return bench.test_file(file, scope={"channels": CHANNELS, "driveSeconds": 10, **scope})


def name_of(path: str) -> str:
    return Path(path).stem


def run_scoped(bench, out, sequence: str, scope: dict | None = None, *, settings=None, **test):
    """One Sequence of `sequence` (a tree path) with the scope capture."""
    document = {**sequence_document(), "sequence": sequence, "scopeCapture": True, **test}
    return run_sequence(bench, out, document, setup_document(scope={**SCOPE, **(scope or {})}), settings=settings)


def dry_run_files(out: Path) -> list[str]:
    folder = out / "scope"
    return sorted(path.name for path in folder.iterdir()) if folder.is_dir() else []


def capture_threads() -> list[threading.Thread]:
    return [thread for thread in threading.enumerate() if thread.name == THREAD_NAME]


@pytest.fixture(autouse=True)
def no_capture_is_left():
    """Every test leaves no thread of a capture behind (a test that holds one frees it at its end)."""
    yield
    deadline = time.monotonic() + 10
    while (capture_threads() or capture.RUNNING) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert capture_threads() == [] and not capture.RUNNING, "a thread of the scope capture is left"


@pytest.fixture
def held(monkeypatch):
    """The capture of the dry run waits at its first drive until the test ends: a capture that does not end."""
    release = threading.Event()

    def capture_that_waits(self, scope, status, generation):
        release.wait(TIMEOUT_S)

    monkeypatch.setattr(scope_mode_watcher.ScopeModeWatcher, "_capture", capture_that_waits)
    yield release
    release.set()


# The checks of scope.


ADDRESS = ("setupConfig: scope.address must be the VISA address of the scope on the network, TCPIP<n>::<host or "
           "address>[::<device>][::INSTR] or TCPIP<n>::<host or address>::<port>::SOCKET, for example "
           "TCPIP0::192.0.2.30::inst0::INSTR, not {}: the tool opens no other kind of address (a serial port or a USB device "
           "of this computer)")
# Addresses on the network that the tool takes: each one pyvisa takes too (test_every_address_taken_is_one_of_pyvisa).
NETWORK_ADDRESSES = [
    "TCPIP0::192.0.2.30::inst0::INSTR", "TCPIP0::192.0.2.31::5025::SOCKET", "TCPIP::scope-1.example.org::INSTR",
    "tcpip1::192.0.2.32::hislip0::INSTR", "TCPIP0::192.0.2.30", "TCPIP0::192.0.2.30::INSTR", "TCPIP0::192.0.2.30::inst0",
    "TCPIP0::192.0.2.30::hislip0,4880::INSTR", "TCPIP0::192.0.2.30::gpib0,7::INSTR", "TCPIP0::scope.example.com::INSTRUMENT::INSTR",
    # The local computer is on the network too (a scope behind a tunnel, a test): taken.
    "TCPIP0::localhost::INSTR", "TCPIP0::127.0.0.1::inst0::INSTR",
]
# Forms that look like one, and that pyvisa refuses or reads otherwise, and letters that are not ASCII.
NOT_NETWORK_ADDRESSES = [
    "TCPIP0::a..b::INSTR", "TCPIP0::1..::INSTR", "TCPIP0::scope-::INSTR", "TCPIP0::host_name::INSTR", "TCPIP0::999.0.2.30::INSTR",
    "TCPIP0::192.0.2::INSTR", "TCPIP0::[fe80::1]::INSTR", "TCP\u0131P0::192.0.2.30::INSTR", "TCPIP0::192.0.2.30::inst0::INS\u212aTR",
    "TCPIP0::192.0.2.30::inst0::instr", "TCPIP0::192.0.2.30::5025::socket", "TCPIP0::192.0.2.30::INSTR::x::y",
    "TCPIP0::192.0.2.30::inst0::INSTR::x", "TCPIP0::192.0.2.30::SOCKET", "TCPIP0::192.0.2.30::5025", "TCPIP0::192.0.2.30::0::SOCKET",
    "TCPIP0::192.0.2.30::65536::SOCKET", "VICP::192.0.2.30::INSTR",
]


@pytest.mark.parametrize("changes, message", [
    ({"model": None}, "setupConfig: missing required key 'scope.model'"),
    ({"model": "tds3000"}, "setupConfig: scope.model must be one of labmaster_mcm, dsa91204a (the drivers of the tool), not 'tds3000'"),
    ({"model": 5}, "setupConfig: scope.model must be one of labmaster_mcm, dsa91204a (the drivers of the tool), not 5"),
    ({"address": None}, "setupConfig: missing required key 'scope.address'"),
    ({"address": "ASRL/dev/ttyUSB0::INSTR"}, ADDRESS.format("'ASRL/dev/ttyUSB0::INSTR'")),
    ({"address": "ASRL1::INSTR"}, ADDRESS.format("'ASRL1::INSTR'")),
    ({"address": "USB0::0x0957::0x1796::MY00000000::INSTR"}, ADDRESS.format("'USB0::0x0957::0x1796::MY00000000::INSTR'")),
    ({"address": "GPIB0::7::INSTR"}, ADDRESS.format("'GPIB0::7::INSTR'")),
    ({"address": "TCPIP0::"}, ADDRESS.format("'TCPIP0::'")),
    ({"address": "TCPIP0::-scope::INSTR"}, ADDRESS.format("'TCPIP0::-scope::INSTR'")),
    ({"address": "TCPIP0::/dev/ttyS0::INSTR"}, ADDRESS.format("'TCPIP0::/dev/ttyS0::INSTR'")),
    ({"address": "TCPIP0::192.0.2.30::inst0::INSTR\n"}, ADDRESS.format(repr("TCPIP0::192.0.2.30::inst0::INSTR\n"))),
    ({"address": "TCPIP0::192.0.2.30::inst0::INSTR x"}, ADDRESS.format("'TCPIP0::192.0.2.30::inst0::INSTR x'")),
    ({"address": "TCPIP0::192.0.2.30::" + "x" * 300}, None),
    ({"address": 5}, ADDRESS.format("5")),
    ({"settings": []}, "setupConfig: scope.settings must be an object: the keys of today's scope file, as they are"),
    ({"settings": {"visa_address": "TCPIP0::192.0.2.31::INSTR"}}, "setupConfig: scope.settings.visa_address: the tool sets it, from scope.address"),
    ({"settings": {"output_dir": "data"}},
     "setupConfig: scope.settings.output_dir: the tool sets it, from the folder scope/ of the output folder"),
    ({"points": -2}, "setupConfig: scope.points must be a whole number from -1 to 1000000000, not -2"),
    ({"points": 1.5}, "setupConfig: scope.points must be a whole number from -1 to 1000000000, not 1.5"),
    ({"points": 1e6}, "setupConfig: scope.points must be a whole number from -1 to 1000000000, not 1000000.0"),
    ({"points": True}, "setupConfig: scope.points must be a whole number from -1 to 1000000000, not True"),
    ({"points": 10 ** 400}, None),
    ({"preCaptureDelaySeconds": -0.5}, "setupConfig: scope.preCaptureDelaySeconds must be a number from 0 to 600, not -0.5"),
    ({"preCaptureDelaySeconds": "3"}, "setupConfig: scope.preCaptureDelaySeconds must be a number from 0 to 600, not '3'"),
    ({"timeoutSeconds": 0}, "setupConfig: scope.timeoutSeconds must be a number from 1 to 172800, not 0"),
    ({"timeoutSeconds": 172801}, "setupConfig: scope.timeoutSeconds must be a number from 1 to 172800, not 172801"),
    ({"joinTimeoutSeconds": 0.5}, "setupConfig: scope.joinTimeoutSeconds must be a number from 1 to 120, not 0.5"),
    ({"joinTimeoutSeconds": 121}, "setupConfig: scope.joinTimeoutSeconds must be a number from 1 to 120, not 121"),
    ({"connectAttempts": 0}, "setupConfig: scope.connectAttempts must be a whole number from 1 to 10, not 0"),
    ({"connectAttempts": 2.0}, "setupConfig: scope.connectAttempts must be a whole number from 1 to 10, not 2.0"),
    ({"connectBackoffSeconds": 61}, "setupConfig: scope.connectBackoffSeconds must be a number from 0 to 60, not 61"),
    ({"skipSetup": "no"}, "setupConfig: scope.skipSetup must be true or false, not 'no'"),
    ({"dryRun": 1}, "setupConfig: scope.dryRun must be true or false, not 1"),
    ({"dry_run": True}, "setupConfig: unknown key 'scope.dry_run' (the keys of scope: model, address, settings, points, "
                        "preCaptureDelaySeconds, timeoutSeconds, joinTimeoutSeconds, connectAttempts, connectBackoffSeconds, skipSetup, dryRun)"),
])
def test_each_rule_of_scope(bench, out, changes, message):
    # Checked for every test of the setup, as the other keys of the setup configuration: also without scopeCapture.
    scope = {key: value for key, value in {**SCOPE, **changes}.items() if value is not None}
    for test, single in ((sequence_document(), False), (single_test_document(scopeCapture=True), True)):
        run = run_single_test if single else run_sequence
        reply, events = run(bench, out, test, setup_document(scope=scope))
        assert not reply.ok and reply.error["code"] == 400, reply.data
        if message is not None:
            assert reply.error["message"] == message
        else:
            assert reply.error["message"].startswith(("setupConfig: scope.address must be", "setupConfig: scope.points must be"))
        assert events == [] and not out.exists() and bench.calls() == []


@pytest.mark.parametrize("address", NETWORK_ADDRESSES[:5])
def test_a_network_address_passes(bench, out, address):
    reply, _ = run_sequence(bench, out, setup=setup_document(scope={"model": "dsa91204a", "address": address}))
    assert reply.data["resultStatus"] == "SUCCESS", reply.error


def test_the_forms_of_an_address():
    assert [address for address in NETWORK_ADDRESSES if not documents.network_address(address)] == []
    assert [address for address in NOT_NETWORK_ADDRESSES if documents.network_address(address)] == []
    for address in NOT_NETWORK_ADDRESSES[:3]:
        with pytest.raises(ToolError) as refused:
            documents.check_scope({"model": "labmaster_mcm", "address": address}, "setupConfig")
        assert refused.value.message == ADDRESS.format(repr(address))


def test_every_address_taken_is_one_of_pyvisa():
    pytest.importorskip("pyvisa", reason="the extra scope is not installed (pip install '.[scope]')")
    from pyvisa import rname

    for address in NETWORK_ADDRESSES:
        resource = rname.parse_resource_name(address)
        assert resource.interface_type == "TCPIP" and resource.resource_class in ("INSTR", "SOCKET"), address
    # The forms that pyvisa refuses are refused by the tool too (the list above has them).
    for address in ("TCPIP0::192.0.2.30::inst0::instr", "TCPIP0::192.0.2.30::5025::socket", "TCPIP0::192.0.2.30::INSTR::x::y"):
        with pytest.raises(rname.InvalidResourceName):
            rname.parse_resource_name(address)


def test_a_scope_with_every_key_and_the_defaults_of_a_plan():
    every = {"model": "dsa91204a", "address": "TCPIP0::192.0.2.31::5025::SOCKET", "settings": {"channel": "CHANnel1"}, "points": 0,
             "preCaptureDelaySeconds": 1.5, "timeoutSeconds": 60, "joinTimeoutSeconds": 5, "connectAttempts": 2, "connectBackoffSeconds": 0,
             "skipSetup": True, "dryRun": True}
    documents.check_scope(every, "setupConfig")
    assert documents.scope_plan(every) == capture.ScopePlan(
        model="dsa91204a", address="TCPIP0::192.0.2.31::5025::SOCKET", settings={"channel": "CHANnel1"}, points=0,
        pre_capture_delay_seconds=1.5, timeout_seconds=60.0, join_timeout_seconds=5.0, connect_attempts=2, connect_backoff_seconds=0.0,
        skip_setup=True, dry_run=True,
    )
    # A key that is missing or null has its default (the table of #497).
    least = {"model": "labmaster_mcm", "address": "TCPIP0::192.0.2.30::inst0::INSTR", "points": None}
    documents.check_scope(least, "setupConfig")
    assert documents.scope_plan(least) == capture.ScopePlan(
        model="labmaster_mcm", address="TCPIP0::192.0.2.30::inst0::INSTR", settings={}, points=-1, pre_capture_delay_seconds=0.0,
        timeout_seconds=3600.0, join_timeout_seconds=120.0, connect_attempts=3, connect_backoff_seconds=1.0, skip_setup=False,
        dry_run=False,
    )


def test_the_models_are_those_of_the_drivers():
    assert capture.MODELS == tuple(DEFAULTS) == tuple(acquire.MODEL_REGISTRY) == ("labmaster_mcm", "dsa91204a")
    for model, module, name in DRIVERS:
        # The module paths of today (oscilloscope.scopes...) would never load: they are those of this package.
        assert acquire.MODEL_REGISTRY[model][1:] == (module, name)
    for settings in DEFAULTS.values():
        assert not {"visa_address", "output_dir"} & set(settings)
        assert not [key for key in settings if key.startswith("_")]


def test_a_real_capture_without_the_packages_is_refused_but_mock_and_a_dry_run_are_not(bench, out, monkeypatch):
    monkeypatch.setitem(sys.modules, "pyvisa", None)
    assert not capture.has_driver_packages()
    real = {"dryRun": False}
    reply, _ = run_scoped(bench, out, scoped_sequence(bench), real)
    assert (reply.error["code"], reply.error["message"]) == (409, capture.NEEDS_EXTRA)
    # Under --mock the capture is always a dry run: no package needed.
    reply, _ = run_scoped(bench, out, scoped_sequence(bench), real, settings=dataclasses.replace(bench.settings, mock=True))
    assert reply.data["resultStatus"] == "SUCCESS"
    assert reply.data["summary"]["scope"]["dryRun"] is True
    assert reply.data["summary"]["scope"]["captures"] == 3


def test_the_packages_are_looked_for_without_an_import(monkeypatch):
    monkeypatch.setitem(sys.modules, "pyvisa", types.ModuleType("pyvisa"))
    monkeypatch.setitem(sys.modules, "pyvisa_py", types.ModuleType("pyvisa_py"))
    assert capture.has_driver_packages()
    monkeypatch.setitem(sys.modules, "pyvisa_py", None)
    assert not capture.has_driver_packages()
    monkeypatch.delitem(sys.modules, "pyvisa_py")
    monkeypatch.setattr(capture.importlib.util, "find_spec", lambda name: None)
    assert not capture.has_driver_packages()


# The drivers.


def fake_pyvisa() -> types.ModuleType:
    """A pyvisa that opens nothing: a ResourceManager raises."""
    module = types.ModuleType("pyvisa")
    errors = types.ModuleType("pyvisa.errors")

    class VisaIOError(Exception):
        pass

    class ResourceManager:
        def __init__(self, *args, **keys):
            raise AssertionError("an instrument was opened")

    errors.VisaIOError = VisaIOError
    module.errors = errors
    module.ResourceManager = ResourceManager
    return module


def forget_the_drivers() -> None:
    for name in [name for name in sys.modules if name.startswith("its3tool.scope.scopes")]:
        del sys.modules[name]


@pytest.mark.parametrize("model, module, name", DRIVERS)
def test_the_drivers_can_be_loaded(monkeypatch, model, module, name):
    # The one test that touches the path of a real capture: acquire.load_scope_class, as ScopeModeWatcher.run calls it.
    fake = fake_pyvisa()
    monkeypatch.setitem(sys.modules, "pyvisa", fake)
    monkeypatch.setitem(sys.modules, "pyvisa.errors", fake.errors)
    forget_the_drivers()
    try:
        driver = acquire.load_scope_class(model)
        assert (driver.__module__, driver.__name__) == (module, name)
        instrument = sys.modules["its3tool.scope.scopes.instrument"]
        assert instrument.pyvisa is fake
        assert issubclass(driver, instrument.Instrument)
        # What a real capture does before the first drive: the capture plan of the defaults of the model.
        plan = acquire.resolve_capture_plan(driver, DEFAULTS[model])
        if model == "labmaster_mcm":
            assert plan["math"]["channel"] == "F1" and plan["acquire_channels"] == ["F1", "C3", "C4"]
        else:
            assert plan["acquire_channels"] == ["CHANnel2"] and plan["math"] is None
        # A driver opens its session only when it is used.
        scope = driver("TCPIP0::192.0.2.30::inst0::INSTR", timeout_ms=1000)
        assert scope._session is None and scope._rm is None
    finally:
        forget_the_drivers()


@pytest.mark.parametrize("model, module, name", DRIVERS)
def test_the_drivers_load_with_the_real_pyvisa(model, module, name):
    pytest.importorskip("pyvisa", reason="the extra scope is not installed (pip install '.[scope]')")
    pytest.importorskip("pyvisa_py", reason="the extra scope is not installed (pip install '.[scope]')")
    forget_the_drivers()
    try:
        driver = acquire.load_scope_class(model)
        assert (driver.__module__, driver.__name__) == (module, name)
        assert sys.modules["its3tool.scope.scopes.instrument"].pyvisa is sys.modules["pyvisa"]
    finally:
        forget_the_drivers()


def test_the_tool_does_not_import_pyvisa(tmp_path):
    # Only the drivers import it, and only a real capture loads them: the tool, its checks and a dry run do not.
    code = ("import sys; import its3tool.tool, its3tool.scope.capture as c; c.has_driver_packages(); "
            "print(sorted(n for n in sys.modules if n.split('.')[0] in ('pyvisa', 'pyvisa_py') or n.startswith('its3tool.scope.scopes')))")
    result = subprocess.run([sys.executable, "-c", code], cwd=tmp_path, capture_output=True, text=True, timeout=TIMEOUT_S)
    assert (result.returncode, result.stdout.strip()) == (0, "[]"), result.stderr
    importing = {}
    for path in PACKAGE.rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            names = [alias.name for alias in node.names] if isinstance(node, ast.Import) else [node.module or ""] if isinstance(node, ast.ImportFrom) else []
            for imported in names:
                if imported.split(".")[0] in ("pyvisa", "pyvisa_py", "oscilloscope"):
                    importing.setdefault(str(path.relative_to(PACKAGE)), []).append(imported)
    assert importing == {"scopes/instrument.py": ["pyvisa"]}


# The copied code.


@pytest.mark.parametrize("file", COPIED)
def test_a_copied_file_names_its_origin(file):
    first = (PACKAGE / file).read_text(encoding="utf-8").splitlines()[0]
    assert re.fullmatch(rf"# Copied from {re.escape(ORIGIN + file)}, commit [0-9a-f]{{40}} \(#497\); every change: "
                        r"TestTools/ITS3/docs/poc/progress\.md", first), first


def test_the_tool_imports_nothing_of_its3_test_agent():
    root = PACKAGE.parent
    for path in root.rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.level == 0:
                assert (node.module or "").split(".")[0] in sys.stdlib_module_names | {"its3tool", "svt_tool_kit", "pyvisa", "__future__"}, path


# An IPv4 address anywhere, also glued to a word (host_<address>); not a part of a longer row of numbers (a version).
IP_ADDRESS = re.compile(r"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\d)")
ADAPTER = re.compile(r"\b(?:enx[0-9a-fA-F]{6,}|enp\d+s\d+\w*|eth\d+)\b")
# The host of a VISA address on the network (TCPIP0::<host>::...), also a name, and a placeholder in angle brackets.
VISA_HOST = re.compile(r"TCPIP(?:\d+|<n>)?::(<[^>]*>|[^:\s'\"`,;)\]}]+)", re.IGNORECASE)
# The hosts that a file may name: the example network, the local computer, the example domains, a placeholder.
EXAMPLE_HOST = re.compile(r"192\.0\.2\.\d{1,3}|127\.0\.0\.1|localhost|(?:[A-Za-z0-9-]+\.)*example\.(?:org|com)|<[^>]*>")
# Every file of the tool but its tests: the package (the scope, the stand-in), the examples, the README, the notes.
SCANNED = [PACKAGE.parent, EXAMPLES, PACKAGE.parent.parent / "README.md", PACKAGE.parent.parent / "docs"]


def addresses_of(text: str) -> list[str]:
    return IP_ADDRESS.findall(text)


def scanned_files() -> list[Path]:
    files = []
    for place in SCANNED:
        files += [place] if place.is_file() else [path for path in place.rglob("*") if path.is_file() and "__pycache__" not in path.parts]
    return files


def test_the_search_for_addresses_finds_one():
    # An address of any form is found (made from the example address here: no other address is written in this file).
    near, far = str(ipaddress.ip_address("192.0.2.30") + 256), str(ipaddress.ip_address(int(ipaddress.ip_address("192.0.2.30")) >> 1))
    assert addresses_of(f"visa_address: TCPIP0::{near}::inst0::INSTR, ip addr add {near}/24, '{far}', host_{near}") == [near, near, far, near]
    assert addresses_of("v2.15.0.bit, 8.0e10, 1.16.2, 1.16.2.0.1, TCPIP0::192.0.2.30::inst0::INSTR") == ["192.0.2.30"]
    assert ADAPTER.search("dev enx00e04c680001") and ADAPTER.search("eth0")
    hosts = VISA_HOST.findall("TCPIP0::scope7.lab::INSTR, 'TCPIP0::192.0.2.30::5025::SOCKET', TCPIP<n>::<host or address>::..., "
                              "tcpip::scope-1.example.org::INSTR")
    assert hosts == ["scope7.lab", "192.0.2.30", "<host or address>", "scope-1.example.org"]
    assert [host for host in hosts if not EXAMPLE_HOST.fullmatch(host)] == ["scope7.lab"]


def test_no_address_of_a_laboratory_in_the_tool_or_the_examples():
    # The ticket names its3tool/scope/ and examples/; every file of the tool but its tests is read.
    examples = ipaddress.ip_network("192.0.2.0/24")
    files = scanned_files()
    assert len(files) > 50 and PACKAGE / "acquire.py" in files and EXAMPLES / "run-scope-test.yaml" in files
    found = {}
    for path in files:
        text = path.read_text(encoding="utf-8")
        for address in addresses_of(text):
            if ipaddress.ip_address(address) not in examples and address != "127.0.0.1":
                found.setdefault(str(path), []).append(address)
        for host in VISA_HOST.findall(text):
            if not EXAMPLE_HOST.fullmatch(host):
                found.setdefault(str(path), []).append(host)
        if ADAPTER.search(text):
            found.setdefault(str(path), []).append(ADAPTER.search(text).group())
    assert found == {}


# The capture in a test.


def test_one_by_one_a_capture_per_channel(bench, out):
    sequence = scoped_sequence(bench)
    started = time.monotonic()
    reply, _ = run_scoped(bench, out, sequence)
    took = time.monotonic() - started
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", f"Sequence SUCCESS: scoped on {CHIP}")
    assert data["summary"]["scope"] == {"captures": 3, "sawDriving": True, "ended": "caller_stopped", "dryRun": True, "error": None}
    # The stop file ended each drive long before its 10 s.
    assert [line.split("] ", 1)[1] for line in log_lines(out) if "the drive ended" in line] == [
        f"ScopeMode: {channel}: the drive ended (a stop)" for channel in CHANNELS]
    assert took < 20
    # One file of the dry run per drive, with the names of today: the chip, the test type, the pattern, the channel, the
    # time.
    files = dry_run_files(out)
    assert [DRY_RUN_NAME.fullmatch(file).group("channel") for file in files] == ["HsChannel_HSCHA_0", "HsChannel_HSCHA_3", "HsChannel_HSCHA_7"]
    [program] = bench.program_calls()
    for file, channel in zip(files, CHANNELS):
        lines = (out / "scope" / file).read_text(encoding="utf-8").splitlines()
        assert lines[0] == "# DRY RUN — no scope contacted, no waveform captured."
        assert f"# channels  : {channel}" in lines and f"# mosaix_pid: {program['pid']}" in lines
    # The program got the two files of the handshake of the output folder; the last state is done.
    status, stop = out / "mosaix_scope_mode.json", out / "mosaix_scope_mode.stop"
    assert program["scopeFiles"] == [str(status), str(stop)]
    assert json.loads(status.read_text(encoding="utf-8"))["state"] == "done"
    assert sorted(data["files"]) == sorted(["RunSequence.log", "environment.log", "result.json", "scope-settings.json", "mosaix_scope_mode.json",
                                            "mosaix_scope_mode.stop", *(f"scope/{file}" for file in files)])
    assert data["summary"]["safeState"] == "not needed"


def test_broadcast_one_capture(bench, out):
    reply, _ = run_scoped(bench, out, scoped_sequence(bench, mode="broadcast"))
    assert reply.data["summary"]["scope"]["captures"] == 1
    [file] = dry_run_files(out)
    assert DRY_RUN_NAME.fullmatch(file).group("channel") == "broadcast_3ch"
    assert "# channels  : HsChannel_HSCHA[0], HsChannel_HSCHA[3], HsChannel_HSCHA[7]" in (out / "scope" / file).read_text(encoding="utf-8")


def test_single_test_a_scan_of_today(bench, out):
    # SingleTest too: the stand-in of pattern_prbs31_5gbps_scope_scan drives three scan points; each file names its
    # point.
    test = single_test_document("HsChannel/pattern_prbs31_5gbps_scope_scan", scopeCapture=True)
    reply, _ = run_single_test(bench, out, test, setup_document(scope=SCOPE))
    data = reply.data
    assert data["resultStatus"] == "SUCCESS", data["message"]
    assert data["summary"]["scope"] == {"captures": 3, "sawDriving": True, "ended": "caller_stopped", "dryRun": True, "error": None}
    channels = [DRY_RUN_NAME.fullmatch(file).group("channel") for file in dry_run_files(out)]
    assert channels == ["HsChannel_HSCHA_3_pt001_dllChargePumpCurrent0_preEmphasisStrengthMIN",
                        "HsChannel_HSCHA_3_pt002_dllChargePumpCurrent1_preEmphasisStrengthMED",
                        "HsChannel_HSCHA_3_pt003_dllChargePumpCurrent2_preEmphasisStrengthMAX"]
    assert {DRY_RUN_NAME.fullmatch(file).group("type") for file in dry_run_files(out)} == {"HsChannelPatternScanTest"}


def test_the_settings_of_the_capture(bench, out):
    # The defaults of the model, laid over by settings; visa_address from address; output_dir the folder scope/.
    scope = {"model": "dsa91204a", "address": "TCPIP0::192.0.2.31::5025::SOCKET", "settings": {"channel": "CHANnel1", "extra_key": [1, 2]}}
    reply, _ = run_scoped(bench, out, scoped_sequence(bench, channels=["HsChannel_HSCHA[1]"]), scope)
    assert reply.data["summary"]["scope"]["captures"] == 1
    written = json.loads((out / "scope-settings.json").read_text(encoding="utf-8"))
    assert written == {**DEFAULTS["dsa91204a"], "channel": "CHANnel1", "extra_key": [1, 2], "visa_address": "TCPIP0::192.0.2.31::5025::SOCKET",
                       "output_dir": str(out / "scope")}
    assert list(written)[:len(DEFAULTS["dsa91204a"])] == list(DEFAULTS["dsa91204a"])
    plan = documents.scope_plan({**SCOPE, "settings": {"channel": "C2"}})
    assert capture.scope_settings(plan, Path("/x")) == {**DEFAULTS["labmaster_mcm"], "channel": "C2", "visa_address": SCOPE["address"],
                                                        "output_dir": "/x"}


def test_without_scope_capture_no_capture_starts(bench, out):
    # Also on a setup with a scope: no thread, no file, no variable; nobody stops the drives, so each runs its time.
    sequence = scoped_sequence(bench, driveSeconds=0.3)
    reply, _ = run_sequence(bench, out, {**sequence_document(), "sequence": sequence}, setup_document(scope=SCOPE))
    data = reply.data
    assert data["resultStatus"] == "SUCCESS"
    assert data["summary"]["scope"] is None
    assert not (out / "scope").exists() and not (out / "scope-settings.json").exists() and not (out / "mosaix_scope_mode.json").exists()
    assert bench.program_calls()[0]["scopeFiles"] is None
    assert [line for line in log_lines(out) if "the drive ended" in line][-1].endswith("the drive ended (its time)")


def test_the_program_ends_before_any_drive(bench, out):
    # sawDriving is false, and the tool does not wait for the time limit of the capture (an hour).
    started = time.monotonic()
    reply, _ = run_scoped(bench, out, "Configs/SequenceConfigs/quick.json5", {"timeoutSeconds": 3600, "joinTimeoutSeconds": 120})
    assert time.monotonic() - started < 10
    assert reply.data["resultStatus"] == "SUCCESS"
    assert reply.data["summary"]["scope"] == {"captures": 0, "sawDriving": False, "ended": "caller_stopped", "dryRun": True, "error": None}
    assert dry_run_files(out) == []


class FakeScope:
    """A driver of the tests, with the uniform API of acquire.py; how it fails is set by the test."""

    DEFAULT_CHANNEL = "C1"
    MODEL = "a scope of the tests"
    fails_to_open = False

    def __init__(self, address, timeout_ms=15000):
        self.address = address

    def initialize(self, channel="C1", channels_to_enable=None, **options):
        pass

    def set_math(self, **keys):
        pass

    def open(self):
        if self.fails_to_open:
            raise RuntimeError("the scope does not answer")

    def close(self):
        pass


@pytest.mark.parametrize("how, captures, saw_driving, ended, error", [
    ("connect", 0, True, "caller_stopped",
     "scope: could not connect to TCPIP0::192.0.2.30::inst0::INSTR after 1 attempt(s): the scope does not answer — skipping capture for "
     "channels ['HsChannel_HSCHA[0]'] (drive left to run its test_duration; next channel will retry) (and "),
    ("acquisition", 0, True, "caller_stopped",
     "scope: capture failed for generation"),
    ("driver", 0, None, None, "The scope capture failed: no driver for this scope"),
])
def test_a_capture_that_fails_does_not_change_the_outcome(bench, out, monkeypatch, how, captures, saw_driving, ended, error):
    # A real capture (not a dry run) with a driver of the test, patched in: the scope is never reached.
    monkeypatch.setattr(documents, "has_driver_packages", lambda: True)
    monkeypatch.setattr(scope_mode_watcher, "_local_ipv4_addresses", lambda: ["192.0.2.1"])
    monkeypatch.setattr(FakeScope, "fails_to_open", how == "connect")

    def load_scope_class(model):
        if how == "driver":
            raise ImportError("no driver for this scope")
        return FakeScope

    def capture_on_open_scope(*args, **keys):
        raise RuntimeError("no trigger came")

    monkeypatch.setattr(acquire, "load_scope_class", load_scope_class)
    monkeypatch.setattr(acquire, "capture_on_open_scope", capture_on_open_scope)
    sequence = scoped_sequence(bench, driveSeconds=1)
    reply, _ = run_scoped(bench, out, sequence, {"dryRun": False, "connectAttempts": 1, "connectBackoffSeconds": 0})
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", f"Sequence SUCCESS: scoped on {CHIP}")
    assert "cleanupErrors" not in data and data["summary"]["safeState"] == "not needed"
    scope = data["summary"]["scope"]
    assert (scope["captures"], scope["sawDriving"], scope["ended"], scope["dryRun"]) == (captures, saw_driving, ended, False)
    assert scope["error"].startswith(error), scope["error"]
    assert dry_run_files(out) == []


def test_a_capture_whose_thread_cannot_start(bench, out, monkeypatch):
    # "can't start new thread": the program runs without the capture, the summary has the error, and the end does not
    # wait for a thread that never ran (joinTimeoutSeconds 120).
    original = threading.Thread.start

    def start(self):
        if self.name == THREAD_NAME:
            raise RuntimeError("can't start new thread")
        return original(self)

    monkeypatch.setattr(threading.Thread, "start", start)
    started = time.monotonic()
    reply, _ = run_scoped(bench, out, scoped_sequence(bench, driveSeconds=0.3), {"joinTimeoutSeconds": 120})
    assert time.monotonic() - started < 15
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", f"Sequence SUCCESS: scoped on {CHIP}")
    assert data["summary"]["scope"] == {"captures": 0, "sawDriving": False, "ended": None, "dryRun": True,
                                        "error": "The scope capture could not start: can't start new thread"}
    assert not capture.RUNNING and capture_threads() == []
    assert (out / "scope-settings.json").is_file() and not (out / "scope").exists()


def test_a_capture_that_does_not_end_in_its_wait_after_a_normal_end(bench, out, held):
    sequence = scoped_sequence(bench, driveSeconds=0.3)
    reply, _ = run_scoped(bench, out, sequence, {"joinTimeoutSeconds": 1})
    data = reply.data
    assert data["resultStatus"] == "SUCCESS"
    assert data["summary"]["scope"] == {
        "captures": 0, "sawDriving": None, "ended": None, "dryRun": True,
        "error": "The scope capture did not end within 1 s of the wait after the test: it was left, and ends with the tool",
    }
    assert len(capture_threads()) == 1 and capture_threads()[0].daemon  # left: it ends with the tool
    held.set()


def test_after_an_end_that_is_not_normal_the_wait_is_at_most_abnormal_wait_s(bench, out, held, monkeypatch):
    monkeypatch.setattr(capture, "ABNORMAL_WAIT_S", 0.5)
    # No result line: an abnormal end.
    sequence = bench.sequence_file("abnormal", resultLine=False, scope={"channels": CHANNELS, "driveSeconds": 0.3})
    started = time.monotonic()
    reply, _ = run_scoped(bench, out, sequence, {"joinTimeoutSeconds": 60})
    assert time.monotonic() - started < 15
    assert reply.data["resultStatus"] == "ERROR"
    # The wait starts after the safe state (here not set: a WARNING), not at the end of the program.
    assert reply.data["summary"]["scope"]["error"] == (
        "The scope capture did not end within 0.5 s of the wait after the test: it was left, and ends with the tool")
    held.set()


def test_an_abort_during_the_wait_after_a_normal_end_cuts_it(bench, out, held, monkeypatch):
    monkeypatch.setattr(capture, "ABNORMAL_WAIT_S", 0.5)
    seen = {}
    original = outcome.OutputReader.on_line

    def on_line(self, line):
        seen["ctx"] = self.ctx
        original(self, line)

    monkeypatch.setattr(outcome.OutputReader, "on_line", on_line)
    original_finish = capture.Capture.finish

    def finish(self, normal, cut):
        # The abort comes 0.5 s into the wait of 60 s.
        threading.Timer(0.5, seen["ctx"].abort.request).start()
        started = time.monotonic()
        original_finish(self, normal, cut)
        seen["waited"] = time.monotonic() - started

    monkeypatch.setattr(capture.Capture, "finish", finish)
    reply, _ = run_scoped(bench, out, scoped_sequence(bench, driveSeconds=0.3), {"joinTimeoutSeconds": 60})
    # The test had ended in the normal way: its outcome stays.
    assert reply.data["resultStatus"] == "SUCCESS"
    assert 0.9 <= seen["waited"] < 5
    assert reply.data["summary"]["scope"]["error"] == (
        "The scope capture did not end within 0.5 s of the abort: it was left, and ends with the tool")
    held.set()


def test_an_abort_during_a_drive(bench, out, monkeypatch):
    # The program is ended, the safe state runs before the wait for the capture, the whole end takes less than the
    # time a test has, and no thread is left.
    settings = bench.with_local(safeState={"command": SAFE})
    order, seen = [], {}
    original_on_line = outcome.OutputReader.on_line

    def on_line(self, line):
        original_on_line(self, line)
        if "ScopeMode: driving" in line and "aborted" not in seen:
            seen["aborted"] = time.monotonic()
            self.ctx.abort.request()

    def recorded(name, function):
        def wrapper(*args, **keys):
            order.append(name)
            return function(*args, **keys)
        return wrapper

    monkeypatch.setattr(outcome.OutputReader, "on_line", on_line)
    monkeypatch.setattr(capture.Capture, "stop", recorded("the stop of the capture", capture.Capture.stop))
    monkeypatch.setattr(safe_state.Cleanup, "safe_state", recorded("the safe state", safe_state.Cleanup.safe_state))
    monkeypatch.setattr(capture.Capture, "finish", recorded("the wait for the capture", capture.Capture.finish))
    reply, _ = run_scoped(bench, out, scoped_sequence(bench, driveSeconds=30), settings=settings)
    took = time.monotonic() - seen["aborted"]
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("CANCELLED", "Sequence CANCELLED: RunSequence was ended")
    assert order == ["the stop of the capture", "the safe state", "the wait for the capture"]
    assert data["summary"]["safeState"] == "done"
    scope = data["summary"]["scope"]
    assert (scope["ended"], scope["error"]) == ("caller_stopped", None)
    # Whether the capture saw the drive before the abort ended the program is a race (it looks every 0.25 s): both are
    # right.
    assert (scope["sawDriving"], scope["captures"]) in ((False, 0), (True, 0), (True, 1))
    assert took < steps.ABORT_GRACE_SECONDS and took < 20
    assert capture_threads() == []
    [program] = bench.program_calls()
    assert wait_gone(program["pid"])
    assert log_lines(out)[-1] == "Interrupted"


def test_ctrl_c_does_not_wait_for_the_capture(bench, out, held, monkeypatch):
    # The tool must end: after Ctrl+C or a signal to the tool there is no wait (the agent kills a tool 10 s after its
    # SIGTERM); the summary says that the capture was left.
    original = steps.run_the_program

    def interrupted(*args, **keys):
        original(*args, **keys)
        raise KeyboardInterrupt

    monkeypatch.setattr(steps, "run_the_program", interrupted)
    started = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        run_scoped(bench, out, scoped_sequence(bench, driveSeconds=0.3), {"joinTimeoutSeconds": 60})
    assert time.monotonic() - started < 15
    result = result_json(out)
    assert result["resultStatus"] == "CANCELLED"
    assert result["summary"]["scope"]["error"] == "The scope capture was not waited for (Ctrl+C or a signal to the tool): it was left, and ends with the tool"
    held.set()


def test_ctrl_c_during_the_wait_leaves_the_capture(bench, out, held, monkeypatch):
    # Ctrl+C (or a signal to the tool) while the tool waits for the capture after a normal end: the wait ends at once,
    # and the summary says that the capture was left. (In Python 3.12 an interrupt of Thread.join() marks a thread
    # that still runs as stopped, bpo-45274: the tool does not ask the thread, it keeps its own record.)
    def interrupt(number, frame):
        raise KeyboardInterrupt

    original = capture.Capture._wait

    def wait(self, limit, waited):
        timer = threading.Timer(0.3, os.kill, (os.getpid(), signal.SIGUSR1))
        timer.start()
        try:
            original(self, limit, waited)
        finally:
            timer.cancel()

    monkeypatch.setattr(capture.Capture, "_wait", wait)
    before = signal.signal(signal.SIGUSR1, interrupt)
    try:
        started = time.monotonic()
        with pytest.raises(KeyboardInterrupt):
            run_scoped(bench, out, scoped_sequence(bench, driveSeconds=0.3), {"joinTimeoutSeconds": 60})
        assert time.monotonic() - started < 15
    finally:
        signal.signal(signal.SIGUSR1, before)
    result = result_json(out)
    assert result["resultStatus"] == "CANCELLED"
    assert result["summary"]["scope"] == {
        "captures": 0, "sawDriving": None, "ended": None, "dryRun": True,
        "error": "The scope capture was not waited for (Ctrl+C or a signal to the tool): it was left, and ends with the tool",
    }
    # It still runs (it waits in its acquisition): it was left, and not taken for ended.
    assert len(capture.RUNNING) == 1 and len(capture_threads()) == 1
    held.set()


def test_two_tools_at_once_do_not_see_each_other(tmp_path):
    # Two simulated setups on one computer (--mock), each with a scope test at the same time: each has the two files of
    # its own output folder, and its captures name its own program.
    (tmp_path / "examples").mkdir()
    processes = []
    for name in ("a", "b"):
        script = example_text("run-scope-test.yaml").replace("outputDir: out/scope-test", f"outputDir: out/{name}")
        (tmp_path / "examples" / f"{name}.yaml").write_text(script, encoding="utf-8")
        env = {key: value for key, value in os.environ.items() if not key.startswith("ITS3_STANDIN_")}
        env["ITS3_STANDIN_CALLS"] = str(tmp_path / f"calls-{name}.jsonl")
        processes.append(subprocess.Popen([sys.executable, "-m", "its3tool", "--mock", "run", f"examples/{name}.yaml", "--no-log-file"],
                                          cwd=tmp_path, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env))
    outputs = [process.communicate(timeout=TIMEOUT_S) for process in processes]
    for name, process, (stdout, stderr) in zip(("a", "b"), processes, outputs):
        assert process.returncode == 0, stdout + stderr
        out = tmp_path / "out" / name
        assert result_json(out)["summary"]["scope"]["captures"] == 2
        pid = next(json.loads(line)["pid"] for line in (tmp_path / f"calls-{name}.jsonl").read_text(encoding="utf-8").splitlines()
                   if json.loads(line)["program"] == "RunSequence")
        assert json.loads((out / "mosaix_scope_mode.json").read_text(encoding="utf-8"))["pid"] == pid
        for file in dry_run_files(out):
            assert f"# mosaix_pid: {pid}" in (out / "scope" / file).read_text(encoding="utf-8").splitlines()


# The one clean-up function: the order, and nothing of the scope stops the safe state.


class Recorder:
    """A capture of the tests: it records the calls, and fails where it is told to."""

    def __init__(self, order: list, fails: dict):
        self.order, self.fails = order, fails

    def stop(self):
        self.order.append("stop")
        if "stop" in self.fails:
            raise self.fails["stop"]

    def finish(self, normal, cut):
        self.order.append(("finish", normal, cut))
        if "finish" in self.fails:
            raise self.fails["finish"]


def cleanup_of(bench, monkeypatch, order: list, fails: dict, safe_state_fails: BaseException | None = None):
    def run_program(ctx, words, **keys):
        order.append("safe state")
        if safe_state_fails is not None:
            raise safe_state_fails
        return SimpleNamespace(ended_by="itself", exit_code=0, seconds=0.1)

    monkeypatch.setattr(safe_state, "run_program", run_program)
    ctx = SimpleNamespace(summary={}, log=logging.getLogger("its3tool.tests.Scope"), progress=lambda **keys: None, sleep=lambda seconds: None,
                          output_dir=bench.folder)
    cleanup = safe_state.Cleanup(ctx, bench.with_local(safeState={"command": SAFE}), {})
    cleanup.capture = Recorder(order, fails)
    return cleanup


def test_the_order_of_the_end(bench, monkeypatch):
    order = []
    cleanup = cleanup_of(bench, monkeypatch, order, {})
    cleanup.run()
    assert order == ["stop", "safe state", ("finish", False, False)]
    order.clear()
    cleanup.normal_end = True
    cleanup.run()  # after: abnormal; a normal end runs no safe state
    assert order == ["stop", ("finish", True, False)]


def test_a_failure_of_the_scope_does_not_stop_the_safe_state(bench, monkeypatch, caplog):
    order = []
    cleanup = cleanup_of(bench, monkeypatch, order, {"stop": RuntimeError("it broke"), "finish": OSError("gone")})
    cleanup.run()
    assert order == ["stop", "safe state", ("finish", False, False)]
    assert cleanup.ctx.summary["safeState"] == "done"
    assert [message for message in caplog.messages if message.startswith("The clean-up could not")] == [
        "The clean-up could not tell the scope capture to stop (it broke): the safe state step runs anyway",
        "The clean-up could not wait for the scope capture (gone): the test ends without it",
    ]


def test_ctrl_c_in_the_stop_still_runs_the_safe_state(bench, monkeypatch):
    order = []
    cleanup = cleanup_of(bench, monkeypatch, order, {"stop": KeyboardInterrupt()})
    with pytest.raises(KeyboardInterrupt):
        cleanup.run()
    # The safe state ran; then no wait for the capture: the tool must end.
    assert order == ["stop", "safe state", ("finish", False, True)]


def test_a_safe_state_that_fails_or_is_cut_still_ends_the_capture(bench, monkeypatch):
    order = []
    cleanup = cleanup_of(bench, monkeypatch, order, {}, safe_state_fails=safe_state.ProgramError("cannot start"))
    with pytest.raises(safe_state.SafeStateFailed):
        cleanup.run()
    assert order == ["stop", "safe state", ("finish", False, False)]
    order.clear()
    cleanup = cleanup_of(bench, monkeypatch, order, {}, safe_state_fails=SystemExit(143))
    with pytest.raises(SystemExit):
        cleanup.run()
    assert order == ["stop", "safe state", ("finish", False, True)]
    # A cut that came during the test: no wait either.
    order.clear()
    cleanup = cleanup_of(bench, monkeypatch, order, {})
    cleanup.cut = True
    cleanup.run()
    assert order == ["stop", "safe state", ("finish", False, True)]
