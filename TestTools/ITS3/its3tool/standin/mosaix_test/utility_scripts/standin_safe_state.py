#!/usr/bin/env python3
"""The safe state of a mocked ITS3 test tool (TestTools/ITS3, D14 and D18 of #472): the command of `safeState` of the
local file under --mock, and the example of examples/local.example.yaml. It is NOT a script of the ITS3 test programs:
what brings a real setup into its safe state only the ITS3 team can say (question 1 of #472).

    standin_safe_state.py [any arguments]

It prints a line, waits, prints "done" and ends with 0. On SIGINT it prints "Interrupted" and ends with 130.

For the tests, read from the environment:

    ITS3_STANDIN_SAFE_STATE   a JSON object: exitCode (default 0), seconds (how long it takes, default 0.2)
    ITS3_STANDIN_CALLS        a file: it appends one JSON line there (its name, its arguments, its working folder,
                              whether the environment was loaded, what the stand-in FPGA has, its process id)

Without such a variable it writes nothing anywhere. The standard library only, and Python 3.9.
"""

import json
import os
import signal
import sys
import time

NAME = "standin_safe_state.py"
INTERRUPTED_EXIT_CODE = 130
SLICE_S = 0.05


def main(argv):
    signal.signal(signal.SIGINT, on_interrupt)
    record_call(argv)
    text = os.environ.get("ITS3_STANDIN_SAFE_STATE")
    behaviour = json.loads(text) if text else {}
    behaviour = behaviour if isinstance(behaviour, dict) else {}
    say("bringing the setup into its safe state")
    pause(float(behaviour.get("seconds", 0.2)))
    exit_code = int(behaviour.get("exitCode", 0))
    if exit_code != 0:
        say("failed")
        return exit_code
    say("done")
    return 0


def fpga_now():
    path = os.environ.get("ITS3_STANDIN_FPGA")
    if not path or not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as fpga:
        return fpga.read() or None


def say(text):
    sys.stdout.write("{}: {}\n".format(NAME, text))
    sys.stdout.flush()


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
