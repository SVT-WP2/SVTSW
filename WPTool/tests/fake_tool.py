"""A fake `wptool serve` for the tests of the client (#411): the cases that the real tool never gives.

    python fake_tool.py <mode> <record file> [the options that the client adds]

Each request line that it reads is written to the record file (one line each, as read), so that a test sees exactly
what the client sent. Modes:

- `echo`: `ready`, a `status` event, then each request gets `Success` with its params; `Shutdown` replies and ends 0.
- `noid`: each request gets the 400 reply without `id` that the tool gives to a line it cannot read.
- `junk`: before each reply: a line that is not JSON, a JSON list, a reply with an id of no request, a line that is
  neither a reply nor an event, a blank line, an event of an unknown kind.
- `silent`: `ready`, then no reply ever; it ignores SIGTERM, SIGBREAK and the end of its input (only a kill ends it).
- `never-ready`: no line at all; it sleeps.
- `die-before-ready`: ends with exit code 3 before `ready`.
- `die-on-request`: `ready`, then ends with exit code 5 at the first request, without a reply.
- `close-output`: `ready`, then at the first request it closes its standard output and runs on; it still reads (and
  records) its input, and ends at its end.
- `exit-keep-pipe`: `ready`, then at the first request it starts a child that keeps its standard output open for 60 s
  (the record gets `{"grandchild": <pid>}`), and ends with exit code 7: the process has ended, its output has not.

The `ready` event also has `pid`: the process id of the fake (on Windows the `python.exe` of a venv is a launcher).
"""

import json
import os
import signal
import subprocess
import sys
import time

MODE = sys.argv[1]
RECORD = sys.argv[2]
OUT = sys.stdout.buffer


def write(obj) -> None:
    OUT.write(json.dumps(obj).encode("utf-8") + b"\n")
    OUT.flush()


def write_raw(raw: bytes) -> None:
    OUT.write(raw)
    OUT.flush()


def record(line: bytes) -> None:
    with open(RECORD, "ab") as f:
        f.write(line)


def ready() -> None:
    write({"event": "ready", "tool": "wp-tool", "version": "fake", "contract": "0.1", "pid": os.getpid()})
    write({"event": "status", "data": {"machine": None, "proberConnected": False}})


def main() -> int:
    if MODE == "die-before-ready":
        return 3
    if MODE == "never-ready":
        time.sleep(120)
        return 0
    if MODE == "silent":
        for name in ("SIGTERM", "SIGBREAK"):
            if hasattr(signal, name):
                signal.signal(getattr(signal, name), signal.SIG_IGN)
    ready()
    for line in iter(sys.stdin.buffer.readline, b""):
        record(line)
        request = json.loads(line)
        if MODE == "silent":
            continue
        if MODE == "die-on-request":
            return 5
        if MODE == "close-output":
            OUT.flush()
            os.close(1)
            os.open(os.devnull, os.O_WRONLY)  # fd 1 again, so that the flush at the exit does not fail
            for rest in iter(sys.stdin.buffer.readline, b""):
                record(rest)
            return 0
        if MODE == "exit-keep-pipe":
            child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], stdin=subprocess.DEVNULL, stdout=sys.stdout)
            record(json.dumps({"grandchild": child.pid}).encode("utf-8") + b"\n")
            return 7
        if MODE == "noid":
            write({"status": "Error", "error": {"code": 400, "message": "The line is not JSON: fake"}})
            continue
        if MODE == "junk":
            write_raw(b"this is not json\n")
            write_raw(b"[1, 2]\n")
            write({"id": "no-such-request", "status": "Success", "data": {"message": "wrong id"}})
            write({"id": request["id"], "something": "else"})
            write_raw(b"\n")
            write({"event": "news", "data": {}})
        write({"id": request["id"], "status": "Success", "data": {"message": request["command"], "params": request["params"]}})
        if request["command"] == "Shutdown":
            return 0
    if MODE == "silent":
        while True:
            time.sleep(1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
