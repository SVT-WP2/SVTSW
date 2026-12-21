#!/usr/bin/env python3
"""The stand-in of program_mts.py, the FPGA programmer of the ITS3 setup (fx3_tools), for the ITS3 test tool
(TestTools/ITS3, D3 and D18 of #472). It is NOT the real program.

    program_mts.py <setup> <firmware file> [--no-spi]

The command of today's script (its _program_fpga). Another option, a missing one or one given twice: a usage line on
the error output, and exit code 2. A firmware file that is not a file: a line on the error output, and exit code 1.
Else it prints two lines and ends with 0. What it prints is made up. On SIGINT it prints "Interrupted" and ends with
130.

For the tests, read from the environment (it gets no description file):

    ITS3_STANDIN_PROGRAM_MTS   a JSON object: exitCode (default 0), seconds (how long the load takes, default 0.1),
                               firmware (a file name: exitCode and seconds hold only for a load of this file)
    ITS3_STANDIN_FPGA          a file that stands in for the FPGA: emptied before the load, and the file name of the
                               firmware written into it after a load that worked. Every program of the stand-in
                               records what it says
    ITS3_STANDIN_CALLS         a file: it appends one JSON line there (its name, its arguments, its working folder,
                               whether the environment was loaded, what the FPGA has, its process id)

Without such a variable it writes nothing anywhere. The standard library only, and Python 3.9.
"""

import json
import os
import signal
import sys
import time

NAME = "program_mts.py"
USAGE = "usage: program_mts.py <setup> <firmware file> [--no-spi]"
INTERRUPTED_EXIT_CODE = 130
SLICE_S = 0.05


class Usage(Exception):
    """A wrong command line."""


def main(argv):
    signal.signal(signal.SIGINT, on_interrupt)
    record_call(argv)
    try:
        setup, firmware, no_spi = parse(argv)
    except Usage as e:
        write_error("{}: {}\n{}\n".format(NAME, e, USAGE))
        return 2
    behaviour = read_behaviour(firmware)
    if not os.path.isfile(firmware):
        write_error("{}: {} is not a file\n".format(NAME, firmware))
        return 1
    spi = "no SPI" if no_spi else "SPI"
    say("programming the FPGA of the setup {} with {} ({})".format(setup, os.path.basename(firmware), spi))
    set_fpga("")
    pause(float(behaviour.get("seconds", 0.1)))
    exit_code = int(behaviour.get("exitCode", 0))
    if exit_code != 0:
        say("the FPGA could not be programmed")
        return exit_code
    set_fpga(os.path.basename(firmware))
    say("the FPGA is programmed")
    return 0


def parse(argv):
    words = [word for word in argv if word != "--no-spi"]
    if argv.count("--no-spi") > 1:
        raise Usage("--no-spi is given twice")
    if len(words) != 2 or any(word.startswith("-") for word in words):
        raise Usage("the setup and the firmware file, then --no-spi or nothing")
    return words[0], words[1], "--no-spi" in argv


def read_behaviour(firmware):
    text = os.environ.get("ITS3_STANDIN_PROGRAM_MTS")
    if not text:
        return {}
    value = json.loads(text)
    if not isinstance(value, dict) or value.get("firmware", os.path.basename(firmware)) != os.path.basename(firmware):
        return {}
    return value


def set_fpga(firmware):
    """Write what the stand-in FPGA has into the file of ITS3_STANDIN_FPGA, when it names one."""
    path = os.environ.get("ITS3_STANDIN_FPGA")
    if path:
        with open(path, "w", encoding="utf-8") as fpga:
            fpga.write(firmware)


def fpga_now():
    path = os.environ.get("ITS3_STANDIN_FPGA")
    if not path or not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as fpga:
        return fpga.read() or None


def say(text):
    sys.stdout.write("{}: {}\n".format(NAME, text))
    sys.stdout.flush()


def write_error(text):
    sys.stderr.write(text)
    sys.stderr.flush()


def pause(seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        time.sleep(min(SLICE_S, max(0.0, end - time.monotonic())))


def on_interrupt(number, frame):
    os.write(1, b"\nInterrupted\n")
    os._exit(INTERRUPTED_EXIT_CODE)


def record_call(argv):
    """One JSON line into the file of ITS3_STANDIN_CALLS, when it names one. Never the environment."""
    path = os.environ.get("ITS3_STANDIN_CALLS")
    if not path:
        return
    call = {
        "program": NAME,
        "args": list(argv),
        "cwd": os.getcwd(),
        "loaded": os.environ.get("ITS3_STANDIN_LOADED") == "1",
        "fpga": fpga_now(),
        "pid": os.getpid(),
    }
    handle = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    try:
        os.write(handle, (json.dumps(call) + "\n").encode("utf-8"))
    finally:
        os.close(handle)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
