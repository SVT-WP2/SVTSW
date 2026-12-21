"""The two documents of the database, their keys and every check that needs no hardware (D6 to D9 of #472).

The kit checks the top-level keys from the declared `Param`s (their types, `required`, `choices`, the limits). This
module checks the keys inside the objects and the rules of a value, by hand, as `check_setup` of the Dummy tool does.
All of it is the precheck of a test type, in its form with the settings of the local file: it runs before anything is
started and before the output folder is made, it may look at the files of this computer, and it never writes.

**No value of a document ever reaches a shell (D7).** A command is a list of words that the tool builds
(`programs.py`); a document gives only values that passed these rules:

- a tree path: a text that is not empty, relative, with `/` only, without an empty part, a `.` or `..` part, a part
  that starts with `-`, or a control character; it ends with `.json` or `.json5`; the file exists, and its real place
  (links followed) is inside `mosaixRoot`;
- a word: `[A-Za-z0-9][A-Za-z0-9_-]*`, at most 64 characters;
- a file name (`fpga.firmware.*`): `[A-Za-z0-9][A-Za-z0-9._-]*`, at most 255 characters, no `/`; the file must exist in
  `firmwareDir` of the local file;
- the name of the chip, `dut.name`: `[A-Za-z0-9][A-Za-z0-9._-]*`, at most 100 characters (an argument and a folder
  name of the programs, D15);
- an option of `RunSequence`: one of `OPTIONS`, each once; `RunTest` takes none;
- the address of the scope, `scope.address`: a network address only, `TCPIP<n>::<host or address>::...` (#497). A
  serial port or a USB device of the computer is refused: a document must not make the tool open a device of the
  computer. `scope.settings` is passed on as it is: its keys are those of the drivers, and only a scope can check them.

So no value starts with `-` (none can pass as an option of a program), none names a file outside the tree or the
firmware folder, and none holds a line break. The status file of the DAQ and the safe state are keys of the local file,
never of a document: a document cannot name a file that the tool deletes, or a program that it runs.

The order of the checks: every 400 (a wrong document), then the 409s (a right document that this computer cannot run:
a description as content, a real capture of the scope without the extra `scope`), then the 503s (a program, or a key
of the local file, is not where the test needs it).
"""

from __future__ import annotations

import ipaddress
import os
import re
from dataclasses import dataclass
from pathlib import Path

from svt_tool_kit import Param, bad_request, conflict, unavailable

from its3tool.local import Settings
from its3tool.programs import PROGRAM_MTS, SET_DAQ
from its3tool.scope.capture import MODELS, NEEDS_EXTRA, ScopePlan, has_driver_packages

WORD = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]*")
WORD_MAX = 64
FILE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
FILE_NAME_MAX = 255
CHIP_MAX = 100
DESCRIPTION_ENDINGS = (".json", ".json5")
# The options of RunSequence that a document may ask for: `x` becomes `--x`.
OPTIONS = ("reset-tile-status", "reset-hs-status")
FIRMWARES = ("testSystem", "linkTest")

NO_CONTENT = "this computer does not take a description as content (allowContent of the local file)"

TREE_PATH = "a path of a .json or .json5 file inside the tree of the test programs (mosaixRoot)"
WORD_TEXT = "a word: letters, digits, _ and -, starting with a letter or a digit, at most 64 characters"
FILE_NAME_TEXT = "a file name: letters, digits, ., _ and -, starting with a letter or a digit, no /"

# The setup configuration: the same for every test type of the tool.
SETUP_CONFIG = {
    "testSystem": Param(
        "string",
        description=f"the description of the test system: {TREE_PATH}, for example "
        "Configs/SetupConfigs/Probe/ts_mit_vertical.json5. Exactly one of testSystem and testSystemContent",
    ),
    "testSystemContent": Param(
        "object",
        description="the description of the test system as content (D9): the tool writes it into the output folder "
        "(test-system.json5) and gives that file to the programs. Only where the local file allows it (allowContent)",
    ),
    "output": Param("string", required=True, description=f"the option -o of the programs (staging, local): {WORD_TEXT}"),
    "power": Param(
        "object", required=True,
        description="profile (a word, or null: then the programs get no -p; the key must be there), daqProfile (a word "
        "or null, for set_daq.py -s; default: profile)",
    ),
    "fpga": Param(
        "object",
        description="null (the default): the tool does not program the FPGA of this setup. Else programSetup (a word, "
        "required), noSpi (true or false, required), alwaysProgram (true or false, default false), firmware "
        "(testSystem: a file name, required; linkTest: a file name)",
    ),
    "daq": Param(
        "object", required=True,
        description="prepare (true or false, required: run set_daq.py before a test; it needs power.daqProfile), "
        "removeStatusFile (true or false, required: remove the status file of the DAQ before the program)",
    ),
    "scope": Param(
        "object",
        description="the scope of the setup, or null (the default) when the setup has none: model (labmaster_mcm or "
        "dsa91204a, required), address (the VISA address on the network, TCPIP<n>::<host or address>::..., required), "
        "settings (the keys of today's scope file, laid over the defaults of the model), points, "
        "preCaptureDelaySeconds, timeoutSeconds, joinTimeoutSeconds, connectAttempts, connectBackoffSeconds, skipSetup, "
        "dryRun",
    ),
}


@dataclass(frozen=True)
class Kind:
    """What makes the two test types different: the program, the key of its description, its options."""

    test_type: str  # Sequence
    program: str  # RunSequence: a program of the build folder
    key: str  # sequence: the description, a file of the tree
    content_key: str  # sequenceContent: the description as content (D9)
    content_file: str  # sequence.json5: the file of the content, in the output folder
    example: str  # for the description of the key
    options: tuple[str, ...]  # the options that a document may ask for: `x` becomes `--x`
    # The exit code 0 without a result line is a success (RunTest, question 5 of #472).
    exit_code_zero_is_success: bool


SEQUENCE = Kind("Sequence", "RunSequence", "sequence", "sequenceContent", "sequence.json5",
                "Configs/SequenceConfigs/wafer_tile_seq.json5", OPTIONS, False)
SINGLE_TEST = Kind("SingleTest", "RunTest", "test", "testContent", "test.json5",
                   "Configs/TestConfigs/ImpedanceMeasurement/float.json5", (), True)


def test_type_config(kind: Kind) -> dict[str, Param]:
    """The test type configuration of a test type: its description (a file or its content), and the keys that both
    have."""
    if kind.options:
        options = f"options of {kind.program}, each once: {', '.join(kind.options)}"
    else:
        options = f"options of {kind.program}: none today, so only []"
    return {
        kind.key: Param(
            "string",
            description=f"the description of the {kind.key}: {TREE_PATH}, for example {kind.example}. Exactly one of "
            f"{kind.key} and {kind.content_key}",
        ),
        kind.content_key: Param(
            "object",
            description=f"the description of the {kind.key} as content (D9): the tool writes it into the output folder "
            f"({kind.content_file}) and gives that file to {kind.program}. Only where the local file allows it (allowContent)",
        ),
        "options": Param("array", default=[], description=options),
        "firmware": Param(
            "string", default="testSystem", choices=list(FIRMWARES),
            description="the firmware that the test needs: testSystem, or linkTest (loaded after set_daq.py)",
        ),
        "scopeCapture": Param(
            "boolean", default=False,
            description="true: the scope of the setup (setupConfig: scope) captures while the program drives a pattern",
        ),
        "timeoutMinutes": Param(
            "number", required=True, minimum=1, maximum=2880,
            description=f"the longest run of {kind.program}, in minutes: then the tool ends it, and the test is an ERROR",
        ),
    }


# The test type configurations of Sequence and SingleTest.
SEQUENCE_CONFIG = test_type_config(SEQUENCE)
SINGLE_TEST_CONFIG = test_type_config(SINGLE_TEST)

POWER_KEYS = ("profile", "daqProfile")
FPGA_KEYS = ("programSetup", "noSpi", "alwaysProgram", "firmware")
FIRMWARE_KEYS = ("testSystem", "linkTest")
DAQ_KEYS = ("prepare", "removeStatusFile")
SCOPE_KEYS = ("model", "address", "settings", "points", "preCaptureDelaySeconds", "timeoutSeconds", "joinTimeoutSeconds",
              "connectAttempts", "connectBackoffSeconds", "skipSetup", "dryRun")
# The numbers of scope: the minimum, the maximum, the default, and whether only a whole number is taken.
SCOPE_NUMBERS = {
    "points": (-1, 1_000_000_000, -1, True),
    "preCaptureDelaySeconds": (0, 600, 0, False),
    "timeoutSeconds": (1, 172_800, 3600, False),  # 172,800 s: the longest timeoutMinutes, 2880
    "joinTimeoutSeconds": (1, 120, 120, False),
    "connectAttempts": (1, 10, 3, True),
    "connectBackoffSeconds": (0, 60, 1, False),
}
SCOPE_BOOLEANS = ("skipSetup", "dryRun")
# The keys of the settings of the scope that the tool sets: never from a document.
TOOL_SETTINGS = {"visa_address": "scope.address", "output_dir": "the folder scope/ of the output folder"}
# A VISA address on the network, in the forms that pyvisa takes (its rname.TCPIPInstr and TCPIPSocket), ASCII only:
# - TCPIP<n>::<host>[::<LAN device name>][::INSTR]: VXI-11 or HiSLIP; the device name a word that starts with a letter
#   (inst0, hislip0), with a number after a comma (hislip0,4880; gpib0,7);
# - TCPIP<n>::<host>::<port>::SOCKET: a raw socket.
# <host>: an IPv4 address, or a host name of labels of letters, digits and -, each starting and ending with a letter or
# a digit. TCPIP in any case (pyvisa takes tcpip0); INSTR and SOCKET in upper case only (pyvisa refuses instr).
# The local computer (localhost, 127.0.0.1) is a network address too: it is taken.
HOST_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
VISA_ADDRESS = re.compile(
    rf"(?i:TCPIP)(?P<board>[0-9]*)::(?P<host>{HOST_LABEL}(?:\.{HOST_LABEL})*)"
    r"(?:(?:::(?P<device>(?!(?:INSTR|SOCKET)\b)[A-Za-z][A-Za-z0-9_]*(?:,[0-9]+)?))?(?:::INSTR)?|::(?P<port>[0-9]{1,5})::SOCKET)",
    re.ASCII,
)
NUMERIC_HOST = re.compile(r"[0-9.]+", re.ASCII)
PORT_MAX = 65535
ADDRESS_MAX = 255
ADDRESS_TEXT = ("the VISA address of the scope on the network, TCPIP<n>::<host or address>[::<device>][::INSTR] or "
                "TCPIP<n>::<host or address>::<port>::SOCKET, for example TCPIP0::192.0.2.30::inst0::INSTR")


@dataclass(frozen=True)
class FpgaPlan:
    """`fpga` of a checked setup configuration: how the tool programs the FPGA of the setup."""

    program_setup: str  # the first argument of program_mts.py
    no_spi: bool  # its option --no-spi
    always_program: bool  # load in every test, whatever the memory of the tool says
    test_system: str  # the file name of the test system firmware, in firmwareDir
    link_test: str | None  # the file name of the link test firmware, or None

    def file(self, firmware: str) -> str:
        """The file name of a firmware (`testSystem` or `linkTest`)."""
        name = self.test_system if firmware == "testSystem" else self.link_test
        if name is None:
            raise ValueError(f"fpga.firmware names no {firmware} file")  # the precheck refuses such a request
        return name


@dataclass(frozen=True)
class Plan:
    """What a checked request asks for: the values of the commands (`programs.py`) and of the steps (`steps.py`)."""

    kind: Kind
    description: str | None  # the tree path of the sequence or the test, or None for content
    description_content: dict | None
    test_system: str | None  # the tree path, or None for content
    test_system_content: dict | None
    chip: str
    profile: str | None  # -p, or None for no -p
    output: str  # -o
    options: tuple[str, ...]  # without the --
    timeout_minutes: float
    firmware: str  # testSystem or linkTest: the firmware that the test needs
    fpga: FpgaPlan | None  # None: the tool does not program the FPGA of this setup
    daq_prepare: bool
    daq_profile: str | None  # -s of set_daq.py; not None when daq_prepare
    remove_status_file: bool
    scope: ScopePlan | None = None  # the scope of the setup, when the test asks for a capture (scopeCapture)

    @property
    def program(self) -> str:
        return self.kind.program

    @property
    def shown_description(self) -> str:
        """The description for the summary: the tree path, or `content`."""
        return self.description if self.description is not None else "content"


# The prechecks of the test types.


def check_sequence(test_config: dict, setup_config: dict, dut: dict, settings: Settings) -> None:
    """The precheck of the test type Sequence (`check_request`)."""
    check_request(SEQUENCE, test_config, setup_config, dut, settings)


def check_single_test(test_config: dict, setup_config: dict, dut: dict, settings: Settings) -> None:
    """The precheck of the test type SingleTest (`check_request`)."""
    check_request(SINGLE_TEST, test_config, setup_config, dut, settings)


def check_request(kind: Kind, test_config: dict, setup_config: dict, dut: dict, settings: Settings) -> None:
    """The two documents, the rules across them, the name of the chip, then what this computer must have: the keys of
    the local file and the programs that the test runs. Raises `ToolError`: 400, 409 or 503. Looks at files; writes
    nothing."""
    check_setup_config(setup_config, settings)
    check_test_config(kind, test_config, settings)
    check_across(test_config, setup_config)
    check_chip(dut)
    check_content(setup_config, "testSystemContent", "setupConfig", settings)
    check_content(test_config, kind.content_key, "testConfig", settings)
    check_capture(test_config, setup_config, settings)
    check_preparation(setup_config, settings)
    check_program(settings.program(kind.program), kind.program, "mosaixRoot and buildDir")
    check_safe_state(settings)


def make_plan(kind: Kind, test_config: dict, setup_config: dict, dut: dict) -> Plan:
    """The plan of a request that passed `check_request`."""
    fpga = setup_config["fpga"]
    daq = setup_config["daq"]
    power = setup_config["power"]
    return Plan(
        kind=kind,
        description=test_config[kind.key],
        description_content=test_config[kind.content_key],
        test_system=setup_config["testSystem"],
        test_system_content=setup_config["testSystemContent"],
        chip=dut["name"],
        profile=power.get("profile"),
        output=setup_config["output"],
        options=tuple(test_config["options"]),
        timeout_minutes=test_config["timeoutMinutes"],
        firmware=test_config["firmware"],
        fpga=None if fpga is None else FpgaPlan(
            program_setup=fpga["programSetup"],
            no_spi=fpga["noSpi"],
            always_program=bool(fpga.get("alwaysProgram")),
            test_system=fpga["firmware"]["testSystem"],
            link_test=fpga["firmware"].get("linkTest"),
        ),
        daq_prepare=daq["prepare"],
        daq_profile=daq_profile(power),
        remove_status_file=daq["removeStatusFile"],
        scope=scope_plan(setup_config["scope"]) if test_config["scopeCapture"] else None,
    )


# The setup configuration.


def check_setup_config(setup: dict, settings: Settings) -> None:
    """The keys of the setup configuration inside its objects, and the rules of their values. Raises 400 with a message
    that starts with `setupConfig:`. An unknown key is allowed at the top level (the kit keeps it) and refused inside
    these objects. A key whose value is null counts as not given, as in the kit; `power.profile` must be there."""
    label = "setupConfig"
    exactly_one(setup, "testSystem", "testSystemContent", label)
    if setup["testSystem"] is not None:
        check_tree_path(setup["testSystem"], f"{label}: testSystem", settings)
    check_word(setup["output"], f"{label}: output")

    power = setup["power"]
    check_keys(power, POWER_KEYS, label, "power")
    if "profile" not in power:
        raise bad_request(f"{label}: power.profile is missing: a word, or null for no -p")
    for key in POWER_KEYS:
        if power.get(key) is not None:
            check_word(power[key], f"{label}: power.{key}")

    fpga = setup["fpga"]
    if fpga is not None:
        check_keys(fpga, FPGA_KEYS, label, "fpga")
        check_word(required(fpga, "programSetup", label, "fpga"), f"{label}: fpga.programSetup")
        check_boolean(required(fpga, "noSpi", label, "fpga"), f"{label}: fpga.noSpi")
        if fpga.get("alwaysProgram") is not None:
            check_boolean(fpga["alwaysProgram"], f"{label}: fpga.alwaysProgram")
        firmware = required(fpga, "firmware", label, "fpga")
        if not isinstance(firmware, dict):
            raise bad_request(f"{label}: fpga.firmware must be an object: testSystem (a file name, required), linkTest")
        check_keys(firmware, FIRMWARE_KEYS, label, "fpga.firmware")
        check_file_name(required(firmware, "testSystem", label, "fpga.firmware"), f"{label}: fpga.firmware.testSystem")
        if firmware.get("linkTest") is not None:
            check_file_name(firmware["linkTest"], f"{label}: fpga.firmware.linkTest")
        if settings.firmware_dir is not None:
            # Without firmwareDir the request is refused later (503): the local file is wrong, not the document.
            for key in FIRMWARE_KEYS:
                if firmware.get(key) is not None:
                    check_firmware_file(firmware[key], f"{label}: fpga.firmware.{key}", settings.firmware_dir)

    daq = setup["daq"]
    check_keys(daq, DAQ_KEYS, label, "daq")
    for key in DAQ_KEYS:
        check_boolean(required(daq, key, label, "daq"), f"{label}: daq.{key}")
    if daq["prepare"] and daq_profile(power) is None:
        raise bad_request(f"{label}: daq.prepare is true, but power.daqProfile is null: set_daq.py needs a profile")

    if setup["scope"] is not None:
        check_scope(setup["scope"], label)


def check_scope(scope: dict, label: str) -> None:
    """The keys of `scope` (#497): each by its type, an unknown key refused. `settings` is passed on as it is, but
    for the two keys that the tool sets. Raises 400."""
    check_keys(scope, SCOPE_KEYS, label, "scope")
    model = required(scope, "model", label, "scope")
    if model not in MODELS:
        raise bad_request(f"{label}: scope.model must be one of {', '.join(MODELS)} (the drivers of the tool), not {shown(model)}")
    address = required(scope, "address", label, "scope")
    if not network_address(address):
        raise bad_request(f"{label}: scope.address must be {ADDRESS_TEXT}, not {shown(address)}: the tool opens no other kind of "
                          "address (a serial port or a USB device of this computer)")
    settings = scope.get("settings")
    if settings is not None:
        if not isinstance(settings, dict):
            raise bad_request(f"{label}: scope.settings must be an object: the keys of today's scope file, as they are")
        for key, source in TOOL_SETTINGS.items():
            if key in settings:
                raise bad_request(f"{label}: scope.settings.{key}: the tool sets it, from {source}")
    for key, limits in SCOPE_NUMBERS.items():
        if scope.get(key) is not None:
            check_number(scope[key], f"{label}: scope.{key}", limits)
    for key in SCOPE_BOOLEANS:
        if scope.get(key) is not None:
            check_boolean(scope[key], f"{label}: scope.{key}")


def network_address(value) -> bool:
    """Whether `value` is a VISA address on the network (`VISA_ADDRESS`), with a real IPv4 address where the host is
    one of digits and dots, and a port from 1 to 65535."""
    if not isinstance(value, str) or len(value) > ADDRESS_MAX:
        return False
    match = VISA_ADDRESS.fullmatch(value)
    if match is None or len(match["host"]) > 253:
        return False
    if NUMERIC_HOST.fullmatch(match["host"]):
        try:
            ipaddress.IPv4Address(match["host"])
        except ValueError:
            return False
    return match["port"] is None or 0 < int(match["port"]) <= PORT_MAX


def scope_plan(scope: dict) -> ScopePlan:
    """The plan of a `scope` that passed `check_scope`: a key that is missing or null has its default."""

    def number(key: str):
        value = scope.get(key)
        return SCOPE_NUMBERS[key][2] if value is None else value

    return ScopePlan(
        model=scope["model"],
        address=scope["address"],
        settings=dict(scope.get("settings") or {}),
        points=int(number("points")),
        pre_capture_delay_seconds=float(number("preCaptureDelaySeconds")),
        timeout_seconds=float(number("timeoutSeconds")),
        join_timeout_seconds=float(number("joinTimeoutSeconds")),
        connect_attempts=int(number("connectAttempts")),
        connect_backoff_seconds=float(number("connectBackoffSeconds")),
        skip_setup=bool(scope.get("skipSetup")),
        dry_run=bool(scope.get("dryRun")),
    )


def daq_profile(power: dict) -> str | None:
    """The profile of set_daq.py (-s): `daqProfile`, else `profile` (both may be null)."""
    value = power.get("daqProfile")
    return value if value is not None else power.get("profile")


# The test type configuration.


def check_test_config(kind: Kind, test: dict, settings: Settings) -> None:
    """The rules of the test type configuration that the kit does not check. Raises 400 with a message that starts with
    `testConfig:`."""
    label = "testConfig"
    exactly_one(test, kind.key, kind.content_key, label)
    if test[kind.key] is not None:
        check_tree_path(test[kind.key], f"{label}: {kind.key}", settings)
    check_options(kind, test["options"], f"{label}: options")


def check_options(kind: Kind, options: list, where: str) -> None:
    if not kind.options:
        if options:
            raise bad_request(f"{where} must be empty: {kind.program} takes no option from a document")
        return
    if not all(isinstance(option, str) for option in options):
        raise bad_request(f"{where} must be a list of texts, each one of: {', '.join(kind.options)}")
    seen = set()
    for option in options:
        if option not in kind.options:
            raise bad_request(f"{where}: {shown(option)} is not an option of {kind.program} (the options: {', '.join(kind.options)})")
        if option in seen:
            raise bad_request(f"{where}: {shown(option)} is given twice")
        seen.add(option)


# Across the two documents, the chip, this computer.


def check_across(test: dict, setup: dict) -> None:
    """The rules across the two documents. Raises 400."""
    fpga = setup["fpga"]
    if test["firmware"] == "linkTest" and fpga is not None and fpga["firmware"].get("linkTest") is None:
        # With fpga null a person loads the firmware of the setup: allowed.
        raise bad_request("testConfig: firmware is linkTest, but setupConfig: fpga.firmware names no linkTest file")
    if test["scopeCapture"] and setup["scope"] is None:
        raise bad_request("testConfig: scopeCapture is true, but setupConfig: scope is null: the setup has no scope")


def check_chip(dut: dict) -> None:
    """The name of the chip becomes an argument (-c) and a folder name of the programs (D15). Raises 400."""
    name = dut["name"]
    if len(name) > CHIP_MAX or not FILE_NAME.fullmatch(name):
        raise bad_request(
            f"dut: name {shown(name)} must be letters, digits, ., _ and -, starting with a letter or a digit, at most "
            f"{CHIP_MAX} characters: it becomes an argument and a folder name of the test programs"
        )


def check_content(document: dict, key: str, label: str, settings: Settings) -> None:
    """A description as content (D9) only where the local file allows it. Raises 409."""
    if document[key] is not None and not settings.allow_content:
        raise conflict(f"{label}: {key}: {NO_CONTENT}")


def check_capture(test: dict, setup: dict, settings: Settings) -> None:
    """A real capture (not `dryRun`, not `--mock`) needs pyvisa and pyvisa-py, the extra `scope` of the package; they
    are not imported here. Raises 409."""
    if test["scopeCapture"] and not setup["scope"].get("dryRun") and not settings.mock and not has_driver_packages():
        raise conflict(NEEDS_EXTRA)


def check_preparation(setup: dict, settings: Settings) -> None:
    """What the steps that prepare the setup need of this computer: for the FPGA the two folders of the local file and
    program_mts.py, for the DAQ set_daq.py of the tree. Raises 503."""
    if setup["fpga"] is not None:
        for key, folder, what in (("fpgaProgramDir", settings.fpga_program_dir, "the folder of program_mts.py"),
                                  ("firmwareDir", settings.firmware_dir, "the folder of the firmware files")):
            if folder is None:
                raise unavailable(f"setupConfig: fpga is set, but the local file of this computer has no {key}: {what}")
        check_program(settings.fpga_program_dir / PROGRAM_MTS, PROGRAM_MTS, "fpgaProgramDir")
    if setup["daq"]["prepare"]:
        script = settings.mosaix_root / SET_DAQ
        # Run by the Python of the local file: a file is enough.
        if not script.is_file():
            raise unavailable(f"set_daq.py is not at {script}: check mosaixRoot of the local file")


def check_program(path: Path, name: str, keys: str) -> None:
    """The program must be a file that can be executed. Raises 503."""
    if not (path.is_file() and os.access(path, os.X_OK)):
        raise unavailable(f"{name} is not at {path}: check {keys} of the local file")


def check_safe_state(settings: Settings) -> None:
    """The program of the safe state, when it has a folder in its name: a relative path is a file of the tree, an
    absolute path a file of the computer, and it can be executed. A name without a folder is looked for on the PATH of
    the environment of the programs, which only setup.sh load gives: not checked here. Raises 503."""
    if settings.safe_state is None:
        return
    program = settings.safe_state.command[0]
    if "/" not in program:
        return
    path = settings.mosaix_root / program  # an absolute path replaces the root
    if not (path.is_file() and os.access(path, os.X_OK)):
        raise unavailable(f"The safe state program {program} is not a program at {path}: check safeState.command of the local file")


# The rules of a value.


def check_tree_path(value, where: str, settings: Settings) -> str:
    """A file of the tree of the test programs, by its path inside the tree (D8). Raises 400."""
    if not isinstance(value, str) or not value:
        raise bad_request(f"{where} must be {TREE_PATH}, a text that is not empty")
    if not value.isprintable():
        raise bad_request(f"{where} must not have a line break or another control character")
    if "\\" in value:
        raise bad_request(f"{where} must use / between folders, not \\")
    if value.startswith("/"):
        raise bad_request(f"{where} must be {TREE_PATH}, not an absolute path")
    parts = value.split("/")
    if ".." in parts:
        raise bad_request(f"{where} must not have a .. part: it must stay inside the tree")
    if any(part in ("", ".") for part in parts):
        raise bad_request(f"{where} must not have an empty part or a . part")
    if any(part.startswith("-") for part in parts):
        raise bad_request(f"{where} must not have a part that starts with -")
    if not value.endswith(DESCRIPTION_ENDINGS):
        raise bad_request(f"{where} must name a .json or .json5 file")
    try:
        root = settings.mosaix_root.resolve()
        path = (settings.mosaix_root / value).resolve()
        inside = path.is_relative_to(root)
        is_file = inside and path.is_file()
    except (OSError, RuntimeError, ValueError) as e:
        # A loop of links (RuntimeError on Python 3.12), a path that is too long.
        reason = (e.strerror if isinstance(e, OSError) else None) or str(e) or type(e).__name__
        raise bad_request(f"{where}: {shown(value)} cannot be read on this computer: {reason}") from None
    if not inside:
        raise bad_request(f"{where}: {shown(value)} leads out of the tree of the test programs (a link)")
    if not is_file:
        raise bad_request(f"{where}: {shown(value)} is not a file of the tree of the test programs on this computer")
    return value


def check_word(value, where: str) -> str:
    if not isinstance(value, str) or len(value) > WORD_MAX or not WORD.fullmatch(value):
        raise bad_request(f"{where} must be {WORD_TEXT}, not {shown(value)}")
    return value


def check_file_name(value, where: str) -> str:
    if not isinstance(value, str) or len(value) > FILE_NAME_MAX or not FILE_NAME.fullmatch(value):
        raise bad_request(f"{where} must be {FILE_NAME_TEXT}, not {shown(value)}")
    return value


def check_firmware_file(name: str, where: str, firmware_dir: Path) -> None:
    """A firmware file (a checked file name) must be a file of the firmware folder of this computer. Raises 400."""
    try:
        found = (firmware_dir / name).is_file()
    except OSError:
        found = False
    if not found:
        raise bad_request(f"{where}: {shown(name)} is not a file of the firmware folder of this computer (firmwareDir)")


def check_number(value, where: str, limits: tuple) -> float:
    """A number within its limits (the bounds first: they also refuse NaN and the infinities); a whole number when
    the key takes only those. Raises 400."""
    low, high, _, whole = limits
    if isinstance(value, bool) or not isinstance(value, int if whole else (int, float)) or not low <= value <= high:
        raise bad_request(f"{where} must be {'a whole number' if whole else 'a number'} from {low} to {high}, not {shown(value)}")
    return value


def check_boolean(value, where: str) -> bool:
    if not isinstance(value, bool):
        raise bad_request(f"{where} must be true or false, not {shown(value)}")
    return value


def check_keys(value: dict, keys: tuple[str, ...], label: str, name: str) -> None:
    for key in value:
        if key not in keys:
            raise bad_request(f"{label}: unknown key '{name}.{key}' (the keys of {name}: {', '.join(keys)})")


def required(value: dict, key: str, label: str, name: str):
    if value.get(key) is None:
        raise bad_request(f"{label}: missing required key '{name}.{key}'")
    return value[key]


def exactly_one(document: dict, key: str, content_key: str, label: str) -> None:
    if (document[key] is None) == (document[content_key] is None):
        raise bad_request(f"{label}: give exactly one of {key} and {content_key}")


def shown(value) -> str:
    """A value for a message: its repr, cut to 80 characters."""
    text = repr(value)
    return text if len(text) <= 80 else text[:77] + "..."
