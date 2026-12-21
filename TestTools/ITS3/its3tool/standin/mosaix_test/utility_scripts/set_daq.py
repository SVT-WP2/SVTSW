#!/usr/bin/env python3
"""The stand-in of utility_scripts/set_daq.py of the ITS3 test programs (the tree mosaix_test), for the ITS3 test tool
(TestTools/ITS3, D3 and D18 of #472). It is NOT the real script.

    set_daq.py <test system> -s <profile>

The command of today's config files (its Initialization). Another option, a missing one or one given twice: a usage
line on the error output, and exit code 2. It reads the description of the test system as JSON; its block `standin`
says how the run goes (every key is optional):

    setDaqExitCode   its exit code (default 0)
    setDaqSeconds    how long it takes (default 0.1)

It prints two lines. What it prints is made up. On SIGINT it prints "Interrupted" and ends with 130.

For the tests: when ITS3_STANDIN_WRITE_DAQ_STATUS is set, it writes the status file of the DAQ, .daq_status.json, into
the tree (as the real script is guessed to do; the tool removes it before the program). When ITS3_STANDIN_CALLS names a
file, it appends one JSON line there (its name, its arguments, its working folder, whether the environment was loaded,
what the stand-in FPGA has, its process id). Without such a variable it writes nothing anywhere: the tree may be
read-only, and it may be the checkout of a developer. The standard library only, and Python 3.9.
"""

import json
import os
import signal
import sys
import time

NAME = "set_daq.py"
USAGE = "usage: set_daq.py <test system> -s <profile>"
STATUS_FILE = ".daq_status.json"
INTERRUPTED_EXIT_CODE = 130
SLICE_S = 0.05


class Usage(Exception):
    """A wrong command line."""


def main(argv):
    signal.signal(signal.SIGINT, on_interrupt)
    record_call(argv)
    try:
        test_system, profile = parse(argv)
    except Usage as e:
        write_error("{}: {}\n{}\n".format(NAME, e, USAGE))
        return 2
    try:
        with open(test_system, encoding="utf-8") as file:
            description = json.load(file)
    except (OSError, ValueError) as e:
        write_error("{}: {}\n".format(NAME, e))
        return 1
    block = description.get("standin") if isinstance(description, dict) else None
    block = block if isinstance(block, dict) else {}
    say("setting the DAQ of {} for the power profile {}".format(test_system, profile))
    pause(float(block.get("setDaqSeconds", 0.1)))
    exit_code = int(block.get("setDaqExitCode", 0))
    if exit_code != 0:
        say("the DAQ could not be set")
        return exit_code
    if os.environ.get("ITS3_STANDIN_WRITE_DAQ_STATUS"):
        tree = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(tree, STATUS_FILE), "w", encoding="utf-8") as status:
            status.write(json.dumps({"profile": profile}) + "\n")
    say("the DAQ is set")
    return 0


def parse(argv):
    if len(argv) != 3 or argv[0].startswith("-") or argv[1] != "-s" or argv[2].startswith("-"):
        raise Usage("the test system, then -s and a profile")
    return argv[0], argv[2]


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
