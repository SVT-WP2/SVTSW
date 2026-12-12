"""The pretend instruments of the Dummy setup: a power supply and a meter. Nothing is connected and nothing is
contacted.

Both test types read the same setup configuration (`SETUP_CONFIG`, checked by `check_setup`). Each instrument writes
one line per action into `instruments.log` of the output folder, for example:

    2026-12-12T10:00:00.000Z powerSupply 192.0.2.21 OUTPUT ON

So the file shows which setup configuration a run used, and that the clean-up ran.

The device under test is a resistor: current = voltage / resistance, with a noise of at most 0.5 %. The noise depends
only on the name of the device and the step, so the same request gives the same numbers on every computer.
"""

from __future__ import annotations

import random
import zlib
from datetime import datetime, timezone
from pathlib import Path

from svt_tool_kit import Param, bad_request

LOG_FILE = "instruments.log"

# The keys that both test types read from the setup configuration. The kit checks only that they are objects;
# check_setup checks the keys inside them.
SETUP_CONFIG = {
    "powerSupply": Param(
        "object", required=True,
        description="address (a text, required), maxVoltage (a number above 0, required: the tool refuses a test that "
        "asks for more), model (a text)",
    ),
    "voltmeter": Param("object", required=True, description="address (a text, required), model (a text)"),
}


def check_setup(setup_config: dict) -> None:
    """The keys inside the two instruments. Raises 400 with a message that starts with `setupConfig:`. A key that the
    tool does not know is accepted. A key whose value is null counts as not given, as in the kit."""
    supply, meter = setup_config["powerSupply"], setup_config["voltmeter"]
    for name, instrument in (("powerSupply", supply), ("voltmeter", meter)):
        address = instrument.get("address")
        if not isinstance(address, str) or not address.strip():
            raise bad_request(f"setupConfig: {name}.address must be a text that is not empty")
        # The address goes into each line of instruments.log: a line break in it would split a line.
        if not address.isprintable():
            raise bad_request(f"setupConfig: {name}.address must not have a line break, a tab or another control character")
        model = instrument.get("model")
        if model is not None and not isinstance(model, str):
            raise bad_request(f"setupConfig: {name}.model must be a text")
    if not is_number(supply.get("maxVoltage")) or supply["maxVoltage"] <= 0:
        raise bad_request("setupConfig: powerSupply.maxVoltage must be a number above 0")


def volts_text(volts: float) -> str:
    """A voltage for sweep.csv and instruments.log: at least 3 decimals (`10.000`), and up to 6 when the voltage has
    them (`0.0005`). The points of a sweep are rounded to 6 decimals, so no digit of a point is lost."""
    whole, _, decimals = f"{volts:.6f}".rstrip("0").partition(".")
    return f"{whole}.{decimals.ljust(3, '0')}"


def is_number(value) -> bool:
    """True for a number of JSON: an int or a float, but not True or False (a bool is an int in Python)."""
    return isinstance(value, (int, float)) and not isinstance(value, bool)


class InstrumentLog:
    """The file instruments.log of the output folder. Each line is written and closed at once, so the file has every
    line also when the tool process ends suddenly. UTF-8, and `\\n` at the end of a line on every system."""

    def __init__(self, output_dir: Path):
        self.path = output_dir / LOG_FILE

    def write(self, instrument: str, address: str, action: str) -> None:
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        with open(self.path, "a", encoding="utf-8", newline="") as out:
            out.write(f"{now} {instrument} {address} {action}\n")


class Instrument:
    """A pretend instrument: its part of the setup configuration, and the log of its actions."""

    key = ""  # its key in the setup configuration
    label = ""  # its name for people

    def __init__(self, config: dict, log: InstrumentLog):
        self.address = config["address"]
        self.log = log

    def write(self, action: str) -> None:
        self.log.write(self.key, self.address, action)

    def identify(self, answers: bool) -> bool:
        """Ask whether the instrument answers. `answers`: the simulated answer."""
        self.write("IDENTIFY ok" if answers else "IDENTIFY no answer")
        return answers


class PowerSupply(Instrument):
    """The pretend power supply: `powerSupply` of the setup configuration."""

    key = "powerSupply"
    label = "power supply"

    def output_on(self) -> None:
        self.write("OUTPUT ON")

    def set_voltage(self, volts: float) -> None:
        self.write(f"SET {volts_text(volts)} V")

    def make_safe(self) -> None:
        """The clean-up: the output to 0 V, then off."""
        self.set_voltage(0)
        self.write("OUTPUT OFF")


class Voltmeter(Instrument):
    """The pretend meter: `voltmeter` of the setup configuration. It reads the current through the device."""

    key = "voltmeter"
    label = "voltmeter"

    def read_current(self, dut_name: str, step: int, volts: float, resistance_ohm: float) -> float:
        """The current through the pretend device at `volts`, in A, with 6 decimals."""
        current = round(device_current(dut_name, step, volts, resistance_ohm), 6)
        self.write(f"READ {current:.6f} A")
        return current


def device_current(dut_name: str, step: int, volts: float, resistance_ohm: float) -> float:
    """The device is a resistor: volts / resistance, with a noise of at most 0.5 %. The noise is seeded with the name of
    the device and the step, so the same request gives the same numbers on every computer."""
    noise = random.Random(zlib.crc32(f"{dut_name}:{step}".encode("utf-8"))).uniform(-0.005, 0.005)
    return volts / resistance_ohm * (1 + noise)
