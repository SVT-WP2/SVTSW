"""Ctrl+C at every step of `Connection.open()` and of the making of the lock folder, one try each. Run by
tests/test_connection.py in its own process (as tests/interrupt_steps.py of #407).

A KeyboardInterrupt is raised with `sys.settrace` at the n-th line or call that the main thread runs in the code under
test: for n = 1, 2, ... until a try runs to its end without one. CPython runs a signal handler only at the start of a
function, at a call and at a jump back, so a few events of the tracer are never a moment of a real signal, and get no
interrupt here: a `return` (between it and the store of its value in the caller), and the line of a lone `try:`,
`else:` or `finally:` (a no-op; an exception that a tracer raises there is not caught by the `except` around it, on
Python 3.12 and 3.15). Each try must:
- let the interrupt out as KeyboardInterrupt (or as an error with it behind, `wptool.engine.interruption`);
- leave nothing behind after the close that the mode's `finally` runs: no link to the simulator that the code got
  still connected, no lock still held (a new lock on the machine can be taken).

The parts: `open` (the seam and a local listener: the lock, the TCP check, the driver, the swap), `reopen` (open again
on an open connection to the same machine), `folder` (the lock folder made anew: on Windows `icacls` runs, the one wait
of #408 in a child process).

Usage: python interrupt_connection.py <part>. Prints one JSON line: {"part": ..., "steps": n, "bad": [[step, text], ...]};
the exit code is 0 when every try was good.
"""

import encodings.idna  # noqa: F401  (imported before any try: an interrupt in a lazy import would break it for good)
import faulthandler
import json
import linecache
import os
import socket
import sys
import tempfile
import threading
from pathlib import Path

os.environ["WPTOOL_TESTING"] = "1"
os.environ["WPTOOL_TEST_MACHINE"] = "sim-over-tcp"

from wptool import lock as lock_module  # noqa: E402
from wptool.config import Config, MachineConfig  # noqa: E402
from wptool.connection import Connection  # noqa: E402
from wptool.engine import interruption  # noqa: E402
from wptool.lock import MachineLock  # noqa: E402
from wptool.replies import ToolError  # noqa: E402
from wptool.state import ToolState  # noqa: E402

MAX_STEPS = int(os.environ.get("WPTOOL_STEPS_MAX", "5000"))
NO_OP_LINES = ("try:", "else:", "finally:")
where: list[str] = []  # where the interrupt of the last try was raised


class Listener:
    def __init__(self):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.listen(64)
        self.port = self.sock.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            conn.close()


def traced(step, run):
    """Run `run()` with Ctrl+C at `step`: (True when the interrupt was raised, the text of what came out or None)."""
    main = threading.current_thread()
    seen = 0
    where.clear()

    def tracer(frame, event, arg):
        nonlocal seen
        if frame.f_code.co_filename == __file__:
            return None  # the harness's own code (the wrapper that records the links)
        if seen >= step or event == "return" or threading.current_thread() is not main:
            return tracer
        if event == "line" and linecache.getline(frame.f_code.co_filename, frame.f_lineno).strip() in NO_OP_LINES:
            return tracer
        seen += 1
        if seen == step:
            where.append(f"{Path(frame.f_code.co_filename).name}:{frame.f_lineno} {frame.f_code.co_name} ({event})")
            raise KeyboardInterrupt
        return tracer

    error = None
    sys.settrace(tracer)
    try:
        run()
    except BaseException as e:  # noqa: B902 (the report says what came out)
        error = e
    finally:
        sys.settrace(None)
    outcome = None
    if error is not None and not isinstance(interruption(error), KeyboardInterrupt):
        outcome = f"{type(error).__name__}: {error}"
    return seen >= step, outcome


def lock_is_free(machine: MachineConfig) -> bool:
    try:
        MachineLock.acquire(machine.address, machine.port).release()
        return True
    except ToolError:
        return False


def try_open(step, machine, reopen):
    connection = Connection(Config(log=os.devnull), ToolState())
    sim = connection.simulator
    received = []
    real_link = sim.link

    def link():
        # The links that the connection got (a link made in a call that the interrupt cut off never reached it).
        made = real_link()
        received.append(made)
        return made

    sim.link = link
    if reopen:
        connection.open(machine)
    interrupted, outcome = traced(step, lambda: connection.open(machine))
    # What the mode's finally (or atexit) runs after Ctrl+C:
    connection.close()
    problems = []
    if outcome is not None:
        problems.append(f"came out as {outcome}")
    connected = [index for index, made in enumerate(received) if made.connected]
    if connected:
        problems.append(f"links still connected after the close: {connected} of {len(received)}")
    if not lock_is_free(machine):
        problems.append("the lock is still held after the close")
    return interrupted, problems


def try_folder(step, base: Path):
    folder = base / f"try-{step}" / "wptool"
    interrupted, outcome = traced(step, lambda: lock_module._make_folder(folder))
    problems = [f"came out as {outcome}"] if outcome is not None else []
    # The next Initialize still works: the folder is made, or there already.
    try:
        lock_module._make_folder(folder)
        os.environ["WPTOOL_TEST_LOCK_DIR"] = str(folder)
        MachineLock.acquire("192.0.2.10", 35555).release()
    except Exception as e:  # noqa: B902
        problems.append(f"the next lock failed: {type(e).__name__}: {e}")
    return interrupted, problems


def main() -> int:
    part = sys.argv[1]
    faulthandler.dump_traceback_later(int(os.environ.get("WPTOOL_STEPS_TIMEOUT_S", "240")), exit=True)
    base = Path(tempfile.mkdtemp(prefix="wptool-interrupt-"))
    os.environ["WPTOOL_TEST_LOCK_DIR"] = str(base / "locks")
    listener = Listener()
    machine = MachineConfig("127.0.0.1", listener.port)
    bad = []
    step = 0
    while step < MAX_STEPS:
        step += 1
        if part == "folder":
            interrupted, problems = try_folder(step, base)
        else:
            # Each try its own lock folder, made before the try: a lock that one try leaves does not fail the next.
            locks = base / f"locks-{step}"
            locks.mkdir()
            os.environ["WPTOOL_TEST_LOCK_DIR"] = str(locks)
            interrupted, problems = try_open(step, machine, reopen=part == "reopen")
        if problems:
            bad.append([step, "; ".join(problems) + f" (at {where[0] if where else '?'})"])
        if os.environ.get("WPTOOL_STEPS_VERBOSE"):
            print(step, where[0] if where else "-", problems, flush=True)
        if not interrupted:
            break  # the code ran to its end before the step: every step was tried
    faulthandler.cancel_dump_traceback_later()
    print(json.dumps({"part": part, "steps": step - 1, "bad": bad[:20], "bad_count": len(bad)}), flush=True)
    return 0 if not bad else 1


if __name__ == "__main__":
    raise SystemExit(main())
