"""Ctrl+C at every step of `serve` after `ready`, one try each. tests/test_serve.py runs it in its own process.

A KeyboardInterrupt is raised with `sys.settrace` at the n-th line, call or return that the main thread runs after
the status event, as Ctrl+C that comes at that moment: for n = 1, 2, ... a few rounds of the wait for a line. Each try
must end serve with exit code 130 and run the Shutdown path. No real signal is needed, so it runs on Windows too.

Why its own process: an interrupt inside the Python code of a lock (`queue.Queue`, `threading.Event`, and the lock of
`Thread.start`) can leave the lock in a broken state, and then the next try, or the next test, hangs. Here the child
ends with the stacks after a timeout instead (faulthandler), and the test sees it.

Usage: python interrupt_steps.py <steps>. Prints one JSON line: {"steps": n, "bad": [[step, result], ...],
"shutdowns": n}; the exit code is 0 when every try ended with 130.
"""

import faulthandler
import io
import json
import os
import sys
import threading

import svt_tool_kit.modes.serve as serve_module
from svt_tool_kit import Tool
from svt_tool_kit.config import ToolConfig
from svt_tool_kit.modes.serve import serve


class NeverEnds(io.RawIOBase):
    """A standard input that sends nothing until the gate opens: the reader thread blocks in read()."""

    def __init__(self):
        self.gate = threading.Event()

    def readable(self):
        return True

    def readinto(self, buffer):
        self.gate.wait()
        return 0


class ArmedAfterStatus(io.BytesIO):
    """The standard output of serve: `armed` once the status event (after ready) is written."""

    def __init__(self):
        super().__init__()
        self.armed = False

    def write(self, data):
        written = super().write(data)
        if b'"event": "status"' in data:
            self.armed = True
        return written


def interrupted_at(step: int, tool: Tool, config: ToolConfig):
    """The exit code of serve with Ctrl+C at `step`, or the text of the exception that came out of serve."""
    stdin, out = NeverEnds(), ArmedAfterStatus()
    main = threading.current_thread()
    seen = 0

    def tracer(frame, event, arg):
        nonlocal seen
        if seen >= step or not out.armed or threading.current_thread() is not main:
            return tracer
        seen += 1
        if seen == step:
            raise KeyboardInterrupt
        return tracer

    sys.settrace(tracer)
    try:
        return serve(tool, config, io.BufferedReader(stdin), out)
    except BaseException as e:  # noqa: B902 (the report says what came out)
        return f"{type(e).__name__}: {e} (after {type(e.__context__).__name__})"
    finally:
        sys.settrace(None)
        stdin.gate.set()


def main() -> int:
    steps = int(sys.argv[1])
    faulthandler.dump_traceback_later(int(os.environ.get("KIT_STEPS_TIMEOUT_S", "90")), exit=True)
    shutdowns = []
    tool = Tool(name="steps-tool", version="0.1.0", command="stepstool", description="Ctrl+C at every step of serve.")
    tool.snapshot(lambda: {"steps": "on"})
    tool.on_shutdown(lambda: shutdowns.append(1))
    # Many rounds of the wait in a short time; the code of a round is the same as with 0.5 s.
    serve_module.WAIT_S = 0.001
    config = ToolConfig(log=os.devnull)
    bad = []
    for step in range(1, steps + 1):
        result = interrupted_at(step, tool, config)
        if result != 130:
            bad.append([step, str(result)])
    faulthandler.cancel_dump_traceback_later()
    print(json.dumps({"steps": steps, "bad": bad, "shutdowns": len(shutdowns)}), flush=True)
    return 0 if not bad else 1


if __name__ == "__main__":
    raise SystemExit(main())
