"""`run_program` (`svt_tool_kit.programs`) and its launcher (`svt_tool_kit/launch.py`): the rules of #494.

The programs are small Python scripts written into the folder of the test and started with the interpreter of the
test. On Linux some tests run `cat` and `env` of the system instead: Python changes its own signals and locale at its
start, these two show what the program got. Most tests call `run_program` with a `TestContext` of their own
(`context`); the tests of the outcome run the test type `Program` of the example test tool, in this process
(`run_test`) or as a child process (`ServeSession`, `call`).

Every child process is bounded: a program by the time limit that each call gives it, a tool by `TIMEOUT_S`; the
tools and the programs that a test starts itself are killed at its end.
"""

from __future__ import annotations

import _thread
import contextlib
import json
import logging
import os
import ast
import shutil
import signal
import stat
import subprocess
import sys
import textwrap
import threading
import time
from pathlib import Path

import pytest
import conftest
from conftest import TEST_TOOL, TIMEOUT_S, pid_alive, result_json, tool_env, wait_for, wait_gone
from example_test_tool import CALLS

from svt_tool_kit import AbortFlag, Aborted, ProgramError, ProgramResult, run_program
from svt_tool_kit import programs
from svt_tool_kit.events import MemorySink, RequestEvents
from svt_tool_kit.harness import ServeSession, run_test
from svt_tool_kit.launch import CANNOT_START
from svt_tool_kit.programs import (
    AFTER_END_CHARS, BOX_CHARS, BOX_LINES, CUT_MARK, LAUNCHER, LINE_LIMIT, _held_signals, _Splitter,
)
from svt_tool_kit.signals import handle_signals
from svt_tool_kit.testtool import ProgressLimit, TestContext

WINDOWS = sys.platform == "win32"
# The tests that need Linux, by their reason (each is skipped on Windows with it).
LINUX_SIGNALS = pytest.mark.skipif(
    WINDOWS, reason="needs Linux: the stop plan sends SIGINT, SIGTERM and SIGKILL to a process group, and the test reads "
    "how a program ended from its signals (Windows: CTRL_BREAK_EVENT, taskkill)")
LINUX_LAUNCHER = pytest.mark.skipif(WINDOWS, reason="needs Linux: the launcher svt_tool_kit/launch.py (Windows has none)")
LINUX_SCRIPTS = pytest.mark.skipif(
    WINDOWS, reason="needs Linux: a script with a #! line and the mode x is a program there (Windows needs an .exe)")
LINUX_SESSION = pytest.mark.skipif(WINDOWS, reason="needs Linux: sessions, /dev/tty and SIGCHLD")
LINUX_SIGTERM_TO_SELF = pytest.mark.skipif(WINDOWS, reason="needs Linux: os.kill with SIGTERM ends the process at once on Windows")
# The bound of each program of a test that should end by itself.
LIMIT_S = 30

# The programs install their handlers before they print anything: the kit may interrupt a program as soon as it has
# read its first line (an abort at a line), or at a time limit, while its Python still starts.

# A program that ends on the interrupt: it writes its process id, says "ready", and waits. On the interrupt (Windows:
# CTRL_BREAK_EVENT) it says "interrupted" and ends with 3. os.write and os._exit: the handler may come in the middle of
# a print, and the buffer of print is not reentrant. It waits in slices of 0.05 s: on Windows a sleep of the main
# thread wakes only for SIGINT, and the handler of SIGBREAK would run only at the end of one long sleep.
ENDS_ON_INTERRUPT = """
    import os, signal, time

    def interrupted(number, frame):
        os.write(1, b"interrupted\\n")
        os._exit(3)

    signal.signal(signal.SIGINT, interrupted)
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, interrupted)
    open("pid.txt", "w").write(str(os.getpid()))
    print("ready", flush=True)
    for _ in range(1200):
        time.sleep(0.05)
"""
IGNORES_INTERRUPT = """
    import os, signal, time
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    open("pid.txt", "w").write(str(os.getpid()))
    print("ready", flush=True)
    time.sleep(60)
"""
# Ignores the interrupt and the terminate (Windows: also CTRL_BREAK_EVENT): only the kill ends it.
IGNORES_BOTH = """
    import os, signal, time
    for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), signal.SIG_IGN)
    open("pid.txt", "w").write(str(os.getpid()))
    print("ready", flush=True)
    time.sleep(60)
"""
# A program that writes every SIGINT and SIGTERM it gets, with the process id of the sender, into signals.txt, and its
# name and the time (time.monotonic, one clock for every process of Linux) into times.txt. It ignores the signals named
# on its command line, and ends with 3 on any other.
RECORDS_SIGNALS = """
    import os, signal, sys, time
    names = {signal.SIGINT: "SIGINT", signal.SIGTERM: "SIGTERM"}
    signal.pthread_sigmask(signal.SIG_BLOCK, list(names))
    open("pid.txt", "w").write(str(os.getpid()))
    open("signals.txt", "w").close()
    print("ready", flush=True)
    while True:
        info = signal.sigtimedwait(list(names), 60)
        if info is None:
            sys.exit(9)
        name = names[info.si_signo]
        with open("times.txt", "a") as f:
            f.write(f"{name} {time.monotonic()}\\n")
        with open("signals.txt", "a") as f:
            f.write(f"{name} {info.si_pid}\\n")
        if name not in sys.argv[1:]:
            print(f"got {name}", flush=True)
            sys.exit(3)
"""
# A program with a child; the program ignores the interrupt (Windows: CTRL_BREAK_EVENT), the child also the terminate.
# Linux: the terminate ends the program, and only the kill of the group ends the child. Windows: taskkill /T ends
# both. The program says "ready" once its child ignores the signals.
WITH_A_CHILD = """
    import os, signal, subprocess, sys, time
    IGNORE = ("import signal\\nfor n in ('SIGINT', 'SIGTERM', 'SIGBREAK'):\\n    if hasattr(signal, n):\\n"
              "        signal.signal(getattr(signal, n), signal.SIG_IGN)\\n")
    for name in ("SIGINT", "SIGBREAK"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), signal.SIG_IGN)
    child = subprocess.Popen([sys.executable, "-c", IGNORE + "import time\\nopen('child-ready', 'w').close()\\ntime.sleep(60)",
                              os.getcwd()])
    open("pid.txt", "w").write(str(os.getpid()))
    open("child.txt", "w").write(str(child.pid))
    deadline = time.monotonic() + 30
    while not os.path.exists("child-ready") and time.monotonic() < deadline:
        time.sleep(0.01)
    print("ready", flush=True)
    time.sleep(60)
"""
# A program that prints without a pause: lines of 100 characters, as fast as it can (as `yes` with a long line).
FLOOD = """
    import os, sys
    open("pid.txt", "w").write(str(os.getpid()))
    lines = ("y" * 100 + "\\n") * 1000
    while True:
        sys.stdout.write(lines)
"""


def script(folder: Path, text: str, name: str = "program.py") -> list[str]:
    """A Python program in `folder`, and the words that start it with the interpreter of the test."""
    path = folder / name
    path.write_text(textwrap.dedent(text), encoding="utf-8")
    return [sys.executable, str(path)]


def writes(folder: Path, data: bytes) -> list[str]:
    """A program that writes `data` as it is on its standard output, and ends with 0."""
    return script(folder, f"import sys\nsys.stdout.buffer.write({data!r})\nsys.stdout.flush()\n", "writes.py")


def executable(path: Path, text: str) -> Path:
    """A file that the system can execute (Linux): `text` with the mode rwx for the user."""
    path.write_text(text, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


def make_context(output_dir: Path) -> TestContext:
    """A TestContext in this thread, as the kit makes one for a test; `ctx.sink` has its progress events."""
    output_dir.mkdir(exist_ok=True)
    sink = MemorySink()
    ctx = TestContext(
        test_type="Program", test_config={}, setup_config={}, test_config_text="{}", setup_config_text="{}",
        dut={"name": "CHIP-0001"}, meta={}, output_dir=output_dir, mock=False, settings=None,
        log=logging.getLogger("test.programs"), abort=AbortFlag(), progress=ProgressLimit(RequestEvents(sink, "1"), 0),
    )
    ctx.sink = sink
    return ctx


@pytest.fixture
def context(tmp_path):
    return make_context(tmp_path / "out")


@pytest.fixture
def box_peak(monkeypatch):
    """The most that the box of run_program held: `running` (lines, while the bound of the run held) and `chars` (at any
    time). The end mark is not a line: the reader may put it into a full box (it is never held back), also before the
    thread of the test has seen the end of the program and lifted the bound (`after_end`)."""
    peak = {"running": 0, "chars": 0}

    class Box(programs._Box):
        def put(self, item):
            super().put(item)
            if self.max_lines != float("inf"):
                # _END is the last item that the reader puts: after it no line comes.
                lines = len(self._items) - (1 if item is programs._END else 0)
                peak["running"] = max(peak["running"], lines)
            peak["chars"] = max(peak["chars"], self._put_chars - self._taken_chars)

    monkeypatch.setattr(programs, "_Box", Box)
    return peak


@pytest.fixture
def no_start(monkeypatch):
    """Fail the test when run_program starts a process."""

    def popen(*args, **kwargs):
        raise AssertionError(f"a process was started: {args}")

    monkeypatch.setattr(programs.subprocess, "Popen", popen)


def kill_if_ours(pid: int, folder: Path) -> None:
    """Linux: SIGKILL to a process that a test may have left, when its command line names the folder of the test (a
    process id that was given to another process since is never signalled)."""
    try:
        command = Path(f"/proc/{pid}/cmdline").read_bytes()
    except OSError:
        return
    if str(folder).encode() in command:
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGKILL)


@pytest.fixture
def leftovers(tmp_path):
    """Process ids that the test may leave running when it fails: killed at its end, when they are still ours."""
    pids: list[int] = []
    yield pids
    for pid in pids:
        kill_if_ours(pid, tmp_path)


def collect(context, words, **kwargs):
    """run_program with `on_line` that collects the lines: the result and the lines."""
    lines: list[str] = []
    kwargs.setdefault("timeout_seconds", LIMIT_S)
    result = run_program(context, words, on_line=lines.append, **kwargs)
    return result, lines


def abort_at(context, text):
    """An `on_line` that asks the abort at the line `text`, as a host does, and keeps the lines."""
    lines: list[str] = []

    def on_line(line):
        lines.append(line)
        if line == text:
            context.abort.request()

    return on_line, lines


def busy(seconds: float) -> None:
    """Wait without sleeping: a sleep of a fraction of a millisecond lasts much longer on Windows."""
    end = time.perf_counter() + seconds
    while time.perf_counter() < end:
        pass


def on_exit_seen(monkeypatch, action=None) -> list[float]:
    """Call `action(program)` once, when the kit has seen the end of the program (before the reap). Returns a list that
    gets the time of that moment (time.monotonic)."""
    real = programs._Program._exited
    seen: list[float] = []

    def exited(self):
        ended = real(self)
        if ended and not seen:
            seen.append(time.monotonic())
            if action is not None:
                action(self)
        return ended

    monkeypatch.setattr(programs._Program, "_exited", exited)
    return seen


def read_pid(folder: Path, name: str = "pid.txt") -> int:
    return int((folder / name).read_text(encoding="utf-8"))


def signals_of(folder: Path) -> list[str]:
    return (folder / "signals.txt").read_text(encoding="utf-8").splitlines()


# The lines.

LINE_CASES = [
    # (what the program writes, the lines)
    (b"one\ntwo\nthree\n", ["one", "two", "three"]),
    (b"one\r\ntwo\r\n", ["one", "two"]),
    (b"10%\r20%\r100%\r\ndone\n", ["10%", "20%", "100%", "done"]),
    (b"a\r\rb\r\r\n", ["a", "b"]),
    (b"one\n\nthree\n\n", ["one", "", "three", ""]),
    (b"\nfirst line empty\n", ["", "first line empty"]),
    (b"no end at the end", ["no end at the end"]),
    (b"a\r\n\r\nb\n", ["a", "", "b"]),
    (b"a\r\r\nb\r\n\r", ["a", "b"]),
    (b"\r\n\n", ["", ""]),
    (b"\r\r\n", []),
    (b"\x1b[31mred\x1b[0m \x1b[1;32mgreen\x1b[0m\n", ["red green"]),
    (b"\x1b]0;a title\x07after the title\n", ["after the title"]),
    (b"\x1b[2K\r 50%\x1b[K\r\x1b[2K\rdone\x1b[0m\n", [" 50%", "done"]),
    (b"\x1b[0m\n", [""]),
    (b"caf\xe9 \xff\n", ["caf� �"]),
    ("ok é µ\n".encode("utf-8"), ["ok é µ"]),
    (b"", []),
]


@pytest.mark.parametrize("data, lines", LINE_CASES)
def test_the_splitter(data, lines):
    # At once, and byte by byte: a line end, an escape sequence or a character split between two reads is the same.
    splitter = _Splitter()
    assert splitter.feed(data) + splitter.end() == lines
    splitter = _Splitter()
    one_by_one = [line for i in range(len(data)) for line in splitter.feed(data[i:i + 1])]
    assert one_by_one + splitter.end() == lines


@pytest.mark.parametrize("data, lines", LINE_CASES[:9] + LINE_CASES[12:])
def test_the_lines_of_a_program_in_their_order(context, data, lines):
    result, seen = collect(context, writes(context.output_dir, data), output_file="program.log")
    assert seen == lines
    assert result.lines == len(lines)
    # The output file: the same lines, each with \n, in UTF-8.
    assert (context.output_dir / "program.log").read_bytes() == "".join(f"{line}\n" for line in lines).encode("utf-8")


def test_a_line_of_100_kib_is_cut_with_a_mark(context):
    result, lines = collect(context, writes(context.output_dir, b"x" * (100 * 1024) + b"\nnext\n"))
    assert lines == ["x" * LINE_LIMIT + CUT_MARK, "next"]
    assert result.lines == 2


def test_a_line_is_cut_between_two_characters(context):
    # 30000 characters of 3 bytes: the cut at 64 KiB falls inside one; the line keeps the whole ones.
    result, lines = collect(context, writes(context.output_dir, "€".encode("utf-8") * 30000))
    assert lines == ["€" * (LINE_LIMIT // 3) + CUT_MARK]


def test_a_program_without_output(context):
    result, lines = collect(context, script(context.output_dir, "pass\n"), output_file="program.log")
    assert (lines, result.lines, result.exit_code, result.signal) == ([], 0, 0, None)
    assert (context.output_dir / "program.log").read_bytes() == b""


def test_the_standard_output_and_the_error_output_are_one_stream(context):
    words = script(context.output_dir, """
        import sys
        print("out 1", flush=True)
        print("err 2", file=sys.stderr, flush=True)
        print("out 3", flush=True)
    """)
    assert collect(context, words)[1] == ["out 1", "err 2", "out 3"]


def test_the_output_file_is_appended(context):
    words = writes(context.output_dir, "é\n".encode("utf-8"))
    run_program(context, words, output_file="sub.log", timeout_seconds=LIMIT_S)
    run_program(context, words, output_file=context.output_dir / "sub.log", timeout_seconds=LIMIT_S)
    assert (context.output_dir / "sub.log").read_bytes() == "é\né\n".encode("utf-8")


def test_the_output_file_has_every_line_when_the_program_is_ended(context):
    # Each line is flushed: the file has the lines of a program that is still running.
    words = script(context.output_dir, """
        import time
        print("first", flush=True)
        print("ready", flush=True)
        time.sleep(60)
    """)
    seen = []

    def on_line(line):
        seen.append((context.output_dir / "program.log").read_text(encoding="utf-8"))
        if line == "ready":
            context.abort.request()

    with pytest.raises(Aborted):
        run_program(context, words, output_file="program.log", on_line=on_line, interrupt_seconds=1, timeout_seconds=LIMIT_S)
    assert seen[:2] == ["first\n", "first\nready\n"]
    if not WINDOWS:
        # Then the traceback of its KeyboardInterrupt (on Windows CTRL_BREAK_EVENT ends it without one).
        assert seen[2] == "first\nready\nTraceback (most recent call last):\n"


def test_on_line_runs_in_the_thread_of_the_test_and_may_send_progress(context):
    threads = []

    def on_line(line):
        threads.append(threading.current_thread())
        context.progress(message=line)

    run_program(context, writes(context.output_dir, b"a\nb\n"), on_line=on_line, timeout_seconds=LIMIT_S)
    assert threads == [threading.current_thread()] * 2
    assert context.sink.events == [
        {"event": "progress", "id": "1", "data": {"message": "a"}},
        {"event": "progress", "id": "1", "data": {"message": "b"}},
    ]


def test_each_line_goes_to_the_log_at_debug_with_the_name(context, caplog):
    caplog.set_level(logging.DEBUG, logger="test.programs")
    run_program(context, writes(context.output_dir, b"a\nb\n"), name="RunSequence", timeout_seconds=LIMIT_S)
    debug = [r.getMessage() for r in caplog.records if r.levelno == logging.DEBUG and r.name == "test.programs"]
    assert [m for m in debug if not m.startswith("RunSequence: process")] == ["RunSequence: a", "RunSequence: b"]
    info = [r.getMessage() for r in caplog.records if r.levelno == logging.INFO]
    assert info[0].startswith("RunSequence: start ")
    assert info[-1].startswith("RunSequence ended by itself: exit code 0, 2 lines, ")


def test_the_exit_code(context):
    result, lines = collect(context, script(context.output_dir, "import sys\nprint('bye')\nsys.exit(5)\n"))
    assert isinstance(result, ProgramResult)
    assert (result.exit_code, result.signal, result.lines, lines) == (5, None, 1, ["bye"])
    assert (result.ended_by, result.stopped_with, result.stop_seconds) == ("itself", None, None)
    assert 0 < result.seconds < LIMIT_S


@LINUX_SIGNALS
def test_a_program_that_a_signal_ended(context):
    result, _ = collect(context, script(context.output_dir, "import os, signal\nos.kill(os.getpid(), signal.SIGKILL)\n"))
    assert (result.exit_code, result.signal, result.ended_by) == (None, signal.SIGKILL, "itself")


def test_a_program_that_closes_its_outputs_is_still_waited_for(context):
    words = script(context.output_dir, """
        import os, sys, time
        print("closing", flush=True)
        os.close(1)
        os.close(2)
        time.sleep(1)
        os._exit(4)
    """)
    result, lines = collect(context, words)
    assert (result.exit_code, lines) == (4, ["closing"])
    assert result.seconds >= 0.9


def test_the_working_folder(context, tmp_path):
    words = script(tmp_path, "import os\nprint(os.getcwd())\n")
    (context.output_dir / "sub").mkdir()
    other = tmp_path / "other"
    other.mkdir()
    for cwd, folder in [(None, context.output_dir), ("sub", context.output_dir / "sub"), (other, other)]:
        _, lines = collect(context, words, cwd=cwd)
        assert os.path.samefile(lines[0], folder), (cwd, lines)


def test_the_environment(context, monkeypatch):
    words = script(context.output_dir, "import os\nprint(os.environ.get('SVT_PROGRAM_TEST', '-'))\n")
    monkeypatch.setenv("SVT_PROGRAM_TEST", "of the tool")
    assert collect(context, words)[1] == ["of the tool"]
    assert collect(context, words, env={**os.environ, "SVT_PROGRAM_TEST": "given"})[1] == ["given"]
    env = {k: v for k, v in os.environ.items() if k != "SVT_PROGRAM_TEST"}
    assert collect(context, words, env=env)[1] == ["-"]


def test_the_standard_input_is_the_null_device(context):
    # The tool's own standard input is a pipe with data: a program that inherited it would read the data.
    words = script(context.output_dir, """
        import os, stat, sys
        data = sys.stdin.read()
        if os.name == "nt":
            print(repr(data))
        else:
            info = os.fstat(0)
            print(repr(data), stat.S_ISCHR(info.st_mode), info.st_rdev == os.stat(os.devnull).st_rdev)
    """)
    read, write = os.pipe()
    os.write(write, b"from the standard input of the tool\n")
    os.close(write)
    kept = os.dup(0)
    os.dup2(read, 0)
    os.close(read)
    try:
        lines = collect(context, words)[1]
    finally:
        os.dup2(kept, 0)
        os.close(kept)
    assert lines == (["''"] if WINDOWS else ["'' True True"])


@LINUX_SESSION
def test_the_program_has_no_terminal(context):
    # A session of its own: a program that asks for a password fails at once, it does not wait for a key.
    words = script(context.output_dir, """
        import os
        try:
            open("/dev/tty")
            print("a terminal")
        except OSError:
            print("no terminal")
        print(os.getsid(0) == os.getpid(), os.getpgid(0) == os.getpid())
    """)
    assert collect(context, words)[1] == ["no terminal", "True True"]


@LINUX_SESSION
def test_a_tool_that_ignores_sigchld_is_refused(context, no_start):
    old = signal.signal(signal.SIGCHLD, signal.SIG_IGN)
    try:
        with pytest.raises(ProgramError, match="this tool ignores SIGCHLD"):
            run_program(context, [sys.executable, "-c", "pass"])
    finally:
        signal.signal(signal.SIGCHLD, old)


# The start.


@LINUX_SCRIPTS
def test_a_bare_name_is_found_on_the_path_of_env_and_not_on_the_path_of_the_test(context, tmp_path, no_start, monkeypatch):
    folder = tmp_path / "bin"
    folder.mkdir()
    executable(folder / "svt-test-program", f"#!{sys.executable}\nprint('found')\n")
    # Not on the PATH of the test: refused, and nothing was started.
    with pytest.raises(ProgramError, match="svt-test-program: svt-test-program is not a program on the PATH of its environment"):
        run_program(context, ["svt-test-program"])
    monkeypatch.undo()
    env = {**os.environ, "PATH": f"{tmp_path / 'nothing'}{os.pathsep}{folder}{os.pathsep}{os.environ.get('PATH', '')}"}
    result, lines = collect(context, ["svt-test-program"], env=env)
    assert (result.exit_code, lines) == (0, ["found"])


@LINUX_SCRIPTS
def test_a_relative_path_is_relative_to_the_working_folder(context, tmp_path):
    work = tmp_path / "work"
    (work / "build").mkdir(parents=True)
    executable(work / "build" / "RunSequence", f"#!{sys.executable}\nimport sys\nprint(sys.argv[1:])\n")
    result, lines = collect(context, ["build/RunSequence", "-c", "CHIP-0001"], cwd=work)
    assert lines == ["['-c', 'CHIP-0001']"]
    # The name of the log and of the messages: the file name of the program.
    with pytest.raises(ProgramError, match="^RunSequence: build/RunSequence is missing$"):
        run_program(context, ["build/RunSequence"])


@pytest.mark.parametrize("case", ["missing path", "missing name", "folder", "not executable"])
def test_a_program_that_cannot_be_started_is_a_program_error_and_nothing_starts(context, tmp_path, no_start, case):
    if case == "not executable" and WINDOWS:
        pytest.skip("Windows has no mode x: a file there can be started")
    (tmp_path / "a-folder").mkdir()
    (tmp_path / "plain.sh").write_text("echo no\n", encoding="utf-8")
    words, message = {
        "missing path": ([str(tmp_path / "nothing")], f"nothing: {tmp_path / 'nothing'} is missing"),
        "missing name": (["svt-no-such-program"], "svt-no-such-program: svt-no-such-program is not a program on the PATH"),
        "folder": ([str(tmp_path / "a-folder")], f"a-folder: {tmp_path / 'a-folder'} is a folder, not a program"),
        "not executable": ([str(tmp_path / "plain.sh")], f"plain.sh: {tmp_path / 'plain.sh'} cannot be executed"),
    }[case]
    with pytest.raises(ProgramError) as error:
        run_program(context, words)
    assert str(error.value).startswith(message)


def test_a_working_folder_or_an_output_file_that_is_wrong_is_a_program_error(context, tmp_path, no_start):
    words = [sys.executable, "-c", "pass"]
    with pytest.raises(ProgramError, match="its working folder .* is not a folder"):
        run_program(context, words, cwd=tmp_path / "nothing")
    with pytest.raises(ProgramError, match="cannot open its output file"):
        run_program(context, words, output_file="no-folder/program.log")


@LINUX_LAUNCHER
def test_a_file_that_the_system_cannot_execute_is_a_program_error(context, tmp_path):
    # It has the mode x, so the kit starts it; the exec of the launcher fails (no #! line): its line with the token.
    marker = tmp_path / "ran.txt"
    path = executable(tmp_path / "no-shebang", f"echo ran > {marker}\n")
    with pytest.raises(ProgramError, match=f"^no-shebang: cannot start {path}: Exec format error$"):
        run_program(context, [str(path)], timeout_seconds=LIMIT_S)
    assert not marker.exists()


def test_a_program_that_ends_with_127_by_itself_gives_a_result(context):
    words = script(context.output_dir, "import sys\nprint('svt-x: command not found')\nsys.exit(127)\n")
    result, lines = collect(context, words)
    assert (result.exit_code, lines) == (CANNOT_START, ["svt-x: command not found"])


def test_a_line_that_looks_like_the_line_of_the_launcher_is_a_line(context):
    # Another token: the program cannot know the one of its launcher.
    words = script(context.output_dir, "import sys\nprint('0123456789abcdef0123456789abcdef cannot start x')\nsys.exit(127)\n")
    result, lines = collect(context, words)
    assert (result.exit_code, lines) == (127, ["0123456789abcdef0123456789abcdef cannot start x"])


def test_the_line_of_the_launcher_after_a_warning_of_python_is_still_its_line(context, monkeypatch):
    # Python may print a warning before the launcher runs (a broken .pth file of the environment of the tool): the line
    # with the token is the launcher's wherever it comes. Here the program prints the token, which the kit made known.
    monkeypatch.setattr(programs.secrets, "token_hex", lambda size: "t0k3n")
    words = script(context.output_dir, "import sys\nprint('a warning of Python')\nprint('t0k3n cannot start x: why')\nsys.exit(127)\n")
    with pytest.raises(ProgramError, match="^check: cannot start x: why$"):
        run_program(context, words, name="check", timeout_seconds=LIMIT_S)


def test_called_from_another_thread_it_is_refused(context, no_start):
    errors = []

    def other():
        try:
            run_program(context, [sys.executable, "-c", "pass"])
        except BaseException as e:
            errors.append(e)

    thread = threading.Thread(target=other)
    thread.start()
    thread.join(TIMEOUT_S)
    assert len(errors) == 1 and isinstance(errors[0], RuntimeError)
    assert str(errors[0]).startswith("run_program (python") and "runs only in the thread of the test" in str(errors[0])


@pytest.mark.parametrize(
    "kwargs, error, text",
    [
        ({"words": "python -c pass"}, TypeError, "never a text for a shell"),
        ({"words": []}, ValueError, "words is empty"),
        ({"words": [sys.executable, 5]}, TypeError, "a word is a text"),
        ({"words": [sys.executable, "a\0b"]}, ValueError, "NUL"),
        ({"env": {"A": 1}}, TypeError, "env is a dict of texts"),
        ({"env": {"A=B": "1"}}, ValueError, "env has a wrong name"),
        ({"timeout_seconds": 0}, ValueError, "timeout_seconds is a number above 0 or None"),
        ({"interrupt_seconds": -1}, ValueError, "interrupt_seconds is a number of 0 or more"),
        ({"terminate_seconds": float("nan")}, ValueError, "terminate_seconds"),
        ({"on_line": "print"}, TypeError, "on_line is a function"),
        ({"name": ""}, TypeError, "name is a text"),
    ],
)
def test_wrong_arguments(context, no_start, kwargs, error, text):
    kwargs = {"words": [sys.executable, "-c", "pass"], **kwargs}
    with pytest.raises(error, match=text):
        run_program(context, kwargs.pop("words"), **kwargs)


def test_ctx_is_the_test_context(no_start):
    with pytest.raises(TypeError, match="ctx is the TestContext of the test, not dict"):
        run_program({}, [sys.executable, "-c", "pass"])


def test_an_abort_before_the_call_starts_nothing(context, no_start):
    context.abort.request()
    with pytest.raises(Aborted, match="^check was not started$") as error:
        run_program(context, [sys.executable, "-c", "pass"], name="check")
    assert error.value.result is None


@LINUX_LAUNCHER
def test_the_launcher_is_started_isolated_by_its_path_in_a_session_of_its_own(context, monkeypatch):
    seen = []
    real = subprocess.Popen

    def popen(argv, **kwargs):
        seen.append((argv, kwargs))
        return real(argv, **kwargs)

    monkeypatch.setattr(programs.subprocess, "Popen", popen)
    run_program(context, writes(context.output_dir, b"x\n"), timeout_seconds=LIMIT_S)
    [(argv, kwargs)] = seen
    assert argv[:3] == [sys.executable, "-I", LAUNCHER] and "-m" not in argv
    assert argv[3] == str(os.getpid())
    assert argv[6:] == [sys.executable, sys.executable, str(context.output_dir / "writes.py")]
    assert kwargs["start_new_session"] is True and "preexec_fn" not in kwargs
    assert (kwargs["stdin"], kwargs["stdout"], kwargs["stderr"]) == (subprocess.DEVNULL, subprocess.PIPE, subprocess.STDOUT)
    assert Path(LAUNCHER).is_file()


@pytest.mark.skipif(not WINDOWS, reason="Windows only")
def test_on_windows_the_program_is_started_by_its_full_path_in_a_new_process_group(context, monkeypatch):
    seen = []
    real = subprocess.Popen

    def popen(argv, **kwargs):
        seen.append((argv, kwargs))
        return real(argv, **kwargs)

    monkeypatch.setattr(programs.subprocess, "Popen", popen)
    run_program(context, writes(context.output_dir, b"x\n"), timeout_seconds=LIMIT_S)
    [(argv, kwargs)] = seen
    assert argv[0] == sys.executable and os.path.isabs(kwargs["executable"])
    assert kwargs["creationflags"] & subprocess.CREATE_NEW_PROCESS_GROUP


def test_the_lookup_of_windows_finds_a_program_with_its_extension_and_refuses_a_batch_file(tmp_path, monkeypatch):
    # Only files are looked for, nothing runs: the code of Windows runs on Linux too. The names in upper case, as
    # PATHEXT has them: a file system of Linux tells the case.
    monkeypatch.setattr(programs, "WINDOWS", True)
    (tmp_path / "svtprog.EXE").write_bytes(b"")
    (tmp_path / "svtbatch.bat").write_text("echo no\n", encoding="utf-8")
    env = {"Path": str(tmp_path), "PATHEXT": ".COM;.EXE;.BAT;.CMD"}
    assert os.path.samefile(programs._find("svtprog", str(tmp_path), env, "svtprog"), tmp_path / "svtprog.EXE")
    with pytest.raises(ProgramError, match="not a program on the PATH"):
        programs._find("svtbatch", str(tmp_path), env, "svtbatch")
    with pytest.raises(ProgramError, match="is a batch file"):
        programs._find(str(tmp_path / "svtbatch.bat"), str(tmp_path), env, "svtbatch")


# The abort, the time limit, on_line.

STOPS = [
    # (the program, the step that ends it, the exit code, the signal)
    pytest.param(ENDS_ON_INTERRUPT, "interrupt", 3, None, id="ends-on-the-interrupt"),
    pytest.param(IGNORES_INTERRUPT, "terminate", None, signal.SIGTERM if not WINDOWS else None, id="ignores-the-interrupt"),
    pytest.param(IGNORES_BOTH, "kill", None, signal.SIGKILL if not WINDOWS else None, id="ignores-both"),
]


@LINUX_SIGNALS
@pytest.mark.parametrize("text, step, exit_code, sig", STOPS)
def test_an_abort_ends_the_program_with_the_right_step(context, caplog, text, step, exit_code, sig):
    caplog.set_level(logging.INFO, logger="test.programs")
    on_line, lines = abort_at(context, "ready")
    started = time.monotonic()
    with pytest.raises(Aborted, match="^program was ended$") as error:
        run_program(context, script(context.output_dir, text), on_line=on_line, interrupt_seconds=0.5,
                    terminate_seconds=0.5, timeout_seconds=LIMIT_S, name="program")
    result = error.value.result
    assert (result.ended_by, result.stopped_with, result.exit_code, result.signal) == ("abort", step, exit_code, sig)
    # The lines that came after the abort were handled.
    assert lines == (["ready", "interrupted"] if step == "interrupt" else ["ready"])
    assert result.lines == len(lines)
    expected = {"interrupt": (0, 0.5), "terminate": (0.5, 1.0), "kill": (1.0, 1.5)}[step]
    assert expected[0] <= result.stop_seconds < expected[1] + 2
    assert time.monotonic() - started < 10
    assert not pid_alive(read_pid(context.output_dir))
    info = [r.getMessage() for r in caplog.records if r.name == "test.programs" and r.levelno == logging.INFO]
    steps = [m for m in info if "to its process group" in m]
    assert steps == [
        "program: the abort: SIGINT to its process group",
        "program: it still runs 0.5 s after the interrupt: SIGTERM to its process group",
        "program: it still runs 0.5 s after the terminate: SIGKILL to its process group",
    ][:["interrupt", "terminate", "kill"].index(step) + 1]


@LINUX_SIGNALS
@pytest.mark.parametrize("text, step, exit_code, sig", STOPS)
def test_an_abort_of_a_test_cancels_it_and_its_clean_up_runs_after_the_program_ended(tmp_path, text, step, exit_code, sig):
    reply, _ = run_test(TEST_TOOL, "Program", test_config={
        "words": script(tmp_path, text), "abortAtLine": "ready", "interruptSeconds": 0.5, "terminateSeconds": 0.5,
        "timeoutSeconds": LIMIT_S,
    }, setup_config={}, output_dir=tmp_path / "out")
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("CANCELLED", "Program CANCELLED: program was ended")
    program = data["summary"]["program"]
    assert (program["ended_by"], program["stopped_with"]) == ("abort", step)
    assert (program["exit_code"], program["signal"]) == (exit_code, sig)
    # The first clean-up function looked: the program had ended.
    assert CALLS == ["the program runs: False"]
    assert "program.log" in data["files"]


@LINUX_SIGNALS
def test_the_abort_of_a_host_in_serve_ends_the_program_before_the_clean_up(tmp_path):
    words = script(tmp_path, ENDS_ON_INTERRUPT)
    out = tmp_path / "out"
    with ServeSession(conftest.testtool_argv("serve", "--no-log-file"), cwd=tmp_path, env=tool_env()) as session:
        session.wait_ready(timeout=TIMEOUT_S)
        session.read(timeout=TIMEOUT_S)  # the status event
        request_id = session.start_request("RunTest", {
            "testType": "Program", "testConfig": {"words": words, "progress": True, "timeoutSeconds": LIMIT_S},
            "setupConfig": {}, "dut": {"name": "CHIP-0001"}, "outputDir": str(out),
        })
        assert session.read(timeout=TIMEOUT_S)["data"] == {"message": "ready"}
        session.abort(request_id)
        reply = session.read(timeout=TIMEOUT_S)
        while "event" in reply:
            reply = session.read(timeout=TIMEOUT_S)
        assert (reply["data"]["resultStatus"], reply["data"]["message"]) == ("CANCELLED", "Program CANCELLED: program was ended")
        assert reply["data"]["summary"]["program"]["stopped_with"] == "interrupt"
        assert not pid_alive(read_pid(out))
        session.request("Shutdown")
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
        err = session.stderr_text()
        assert err.index("program: the abort: SIGINT to its process group") < err.index("program was ended (abort)") \
            < err.index("Cleanup: the program runs: False")


# Windows: the clean-up function of the example tool cannot look at the process (no os.kill(pid, 0) there).
RUNS_AFTER_THE_END = f"the program runs: {None if WINDOWS else False}"


def test_a_program_in_the_clean_up_after_an_abort_runs_to_its_end(tmp_path):
    safe = script(tmp_path, "import time\ntime.sleep(1)\nprint('the setup is safe', flush=True)\n", "safe.py")
    reply, _ = run_test(TEST_TOOL, "Program", test_config={
        "words": script(tmp_path, ENDS_ON_INTERRUPT), "abortAtLine": "ready", "timeoutSeconds": LIMIT_S,
        "interruptSeconds": 2, "cleanupWords": safe, "cleanupTimeoutSeconds": LIMIT_S,
    }, setup_config={}, output_dir=tmp_path / "out")
    data = reply.data
    assert data["resultStatus"] == "CANCELLED"
    state = data["summary"]["safeState"]
    assert (state["ended_by"], state["exit_code"], state["lines"]) == ("itself", 0, 1)
    assert state["seconds"] >= 0.9
    assert CALLS == [RUNS_AFTER_THE_END, "safe state: itself, exit code 0, aborted True"]
    assert (tmp_path / "out" / "safe-state.log").read_text(encoding="utf-8") == "the setup is safe\n"


def test_the_time_limit_still_ends_a_program_in_the_clean_up(tmp_path):
    # 2 s: the program must reach its handler first (two starts of Python on a slow computer).
    reply, _ = run_test(TEST_TOOL, "Program", test_config={
        "words": script(tmp_path, ENDS_ON_INTERRUPT), "abortAtLine": "ready", "timeoutSeconds": LIMIT_S,
        "interruptSeconds": 2, "cleanupWords": script(tmp_path, ENDS_ON_INTERRUPT, "safe.py"), "cleanupTimeoutSeconds": 2,
    }, setup_config={}, output_dir=tmp_path / "out")
    state = reply.data["summary"]["safeState"]
    assert state["ended_by"] == "timeout" and state["seconds"] >= 2
    if WINDOWS:
        # CTRL_BREAK_EVENT ends it as SIGINT does on Linux (test_the_time_limit requires it); without a shared console
        # taskkill would end it after interruptSeconds.
        assert CALLS[0] == RUNS_AFTER_THE_END and CALLS[-1].startswith("safe state: timeout, exit code ")
    else:
        assert (state["stopped_with"], state["exit_code"]) == ("interrupt", 3)
        assert CALLS == [RUNS_AFTER_THE_END, "safe state: timeout, exit code 3, aborted True"]


def test_the_time_limit(context):
    # 2 s: the program must reach its handler first (two starts of Python on a slow computer).
    words = script(context.output_dir, ENDS_ON_INTERRUPT)
    started = time.monotonic()
    result = run_program(context, words, timeout_seconds=2, interrupt_seconds=2, terminate_seconds=2)
    # No exception: the test decides what it means.
    assert result.ended_by == "timeout"
    assert 2 <= result.seconds < 8 and time.monotonic() - started < 12
    # The interrupt ends it, on Windows too: CTRL_BREAK_EVENT reaches the program (CI has a console), and the program
    # sleeps in slices, so its handler runs at once.
    assert (result.stopped_with, result.exit_code) == ("interrupt", 3)
    assert result.stop_seconds < 1


def test_a_time_limit_of_a_test(tmp_path):
    reply, _ = run_test(TEST_TOOL, "Program", test_config={
        "words": script(tmp_path, ENDS_ON_INTERRUPT), "timeoutSeconds": 0.5, "interruptSeconds": 2,
    }, setup_config={}, output_dir=tmp_path / "out")
    assert (reply.data["resultStatus"], reply.data["message"]) == ("ERROR", "Program ERROR: the program did not end within 0.5 s")
    assert reply.data["summary"]["program"]["ended_by"] == "timeout"


@LINUX_SIGNALS
def test_the_times_of_the_stop_plan(context, caplog):
    # Other times than the defaults, and apart: SIGTERM after interrupt_seconds, SIGKILL after terminate_seconds more.
    caplog.set_level(logging.INFO, logger="test.programs")
    asked = []

    def on_line(line):
        if line == "ready":
            asked.append(time.monotonic())
            context.abort.request()

    with pytest.raises(Aborted) as error:
        run_program(context, script(context.output_dir, RECORDS_SIGNALS) + ["SIGINT", "SIGTERM"], on_line=on_line,
                    interrupt_seconds=1.5, terminate_seconds=0.8, timeout_seconds=LIMIT_S, name="program")
    got = dict(line.split() for line in (context.output_dir / "times.txt").read_text(encoding="utf-8").splitlines())
    assert float(got["SIGINT"]) - asked[0] < 1
    assert 1.5 <= float(got["SIGTERM"]) - asked[0] < 3
    result = error.value.result
    assert (result.stopped_with, result.signal) == ("kill", signal.SIGKILL)
    assert 2.3 <= result.stop_seconds < 4
    info = [r.getMessage() for r in caplog.records if r.name == "test.programs" and "to its process group" in r.getMessage()]
    assert info == [
        "program: the abort: SIGINT to its process group",
        "program: it still runs 1.5 s after the interrupt: SIGTERM to its process group",
        "program: it still runs 0.8 s after the terminate: SIGKILL to its process group",
    ]


def test_an_abort_point_in_on_line_is_the_abort(context, caplog):
    # ctx.check_abort() inside on_line: the stop plan, and Aborted with the result, as for an abort that the kit sees.
    def on_line(line):
        if line == "ready":
            context.abort.request()
            context.check_abort()

    with pytest.raises(Aborted, match="^check was ended$") as error:
        run_program(context, script(context.output_dir, ENDS_ON_INTERRUPT), on_line=on_line, interrupt_seconds=2,
                    timeout_seconds=LIMIT_S, name="check")
    result = error.value.result
    assert result.ended_by == "abort" and result.stopped_with in (("interrupt", "kill") if WINDOWS else ("interrupt",))
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


def test_an_abort_is_seen_soon_while_a_program_prints_without_a_pause(context, caplog):
    # The kit looks at the abort at least every 0.25 s, also when the lines never stop: about 0.5 s here at most.
    # on_line is slow until 1.5 s after the abort was asked, so that the box never empties: a kit that looked only at
    # an empty box would see the abort 1.5 s late.
    caplog.set_level(logging.INFO, logger="test.programs")
    asked = []

    def ask():
        asked.append(time.time())
        context.abort.request()

    def on_line(line):
        if not asked or time.time() - asked[0] < 1.5:
            time.sleep(0.0005)

    timer = threading.Timer(1.0, ask)
    timer.start()
    try:
        with pytest.raises(Aborted):
            run_program(context, script(context.output_dir, FLOOD), on_line=on_line, interrupt_seconds=2,
                        timeout_seconds=LIMIT_S, name="flood")
    finally:
        timer.cancel()
    [step] = [r for r in caplog.records if r.getMessage().startswith("flood: the abort: ")]
    assert 0 <= step.created - asked[0] < 1


def test_the_box_holds_at_most_its_bound_of_lines_and_never_holds_back_the_end_mark():
    box = programs._Box(max_lines=3, max_chars=1000)
    reader = threading.Thread(target=lambda: [box.put(f"line {i}") for i in range(4)], daemon=True)
    reader.start()
    wait_for(lambda: len(box._items) == 3, timeout=5, what="three lines in the box")
    time.sleep(0.3)
    # The fourth line waits: the box is full.
    assert len(box._items) == 3 and reader.is_alive()
    assert box.get(0) == "line 0"
    reader.join(5)
    assert not reader.is_alive() and list(box._items) == ["line 1", "line 2", "line 3"]
    # The end mark goes into a full box at once, and is not a line. From a thread: a box that held it back would
    # make this test fail, not hang.
    ender = threading.Thread(target=box.put, args=(programs._END,), daemon=True)
    ender.start()
    ender.join(2)
    assert not ender.is_alive()
    assert box.ended and len(box._items) == 4
    # The characters: a line counts its length and 1.
    box = programs._Box(max_lines=100, max_chars=6)
    box.put("12345")
    reader = threading.Thread(target=box.put, args=("67890",), daemon=True)
    reader.start()
    time.sleep(0.3)
    assert reader.is_alive() and len(box._items) == 1  # 5 + 1 characters: full
    # After the end of the program the box takes more: the waiting line goes in.
    box.after_end()
    reader.join(5)
    assert not reader.is_alive() and list(box._items) == ["12345", "67890"]
    assert box.max_lines == float("inf") and box.max_chars == 6 + AFTER_END_CHARS


def test_a_program_that_prints_without_a_pause_ends_at_its_time_limit_and_the_memory_stays_bounded(context, box_peak):
    # Before the bound of the box, the reader read about 80 MB/s into memory, and the kit handled it for as long again
    # after the time limit.
    count = [0]

    def on_line(line):
        count[0] += 1

    started = time.monotonic()
    result = run_program(context, script(context.output_dir, FLOOD), output_file="program.log", on_line=on_line,
                         timeout_seconds=2, interrupt_seconds=2)
    assert result.ended_by == "timeout"
    assert time.monotonic() - started < 5
    assert result.lines == count[0] > 0
    # The bounds that README.md names: 10,000 lines or 4 MiB while the program runs, 1 MiB more after its end.
    assert (BOX_LINES, BOX_CHARS, AFTER_END_CHARS) == (10_000, 4 * 1024 * 1024, 1024 * 1024 + 2 * 64 * 1024)
    assert box_peak["running"] <= 10_000
    assert box_peak["chars"] <= 5 * 1024 * 1024 + 2 * 64 * 1024


def test_after_a_normal_end_every_line_is_handled_also_when_that_takes_longer_than_2_s(context, monkeypatch, caplog):
    # 21,000 short lines in one write: the program ends at once, while the box is full (10,000 lines) and the rest
    # waits with the reader and in the pipe. on_line takes 0.25 ms: the lines after the end take about 5 s, more than
    # READ_END_WAIT_S. Every line is handled, and nothing is dropped (that is only after Ctrl+C or a signal).
    caplog.set_level(logging.WARNING, logger="test.programs")
    exit_seen = on_exit_seen(monkeypatch)
    seen = []

    def on_line(line):
        seen.append(line)
        busy(0.00025)

    words = script(context.output_dir, "import sys\nsys.stdout.write(''.join(f'line {i}\\n' for i in range(21000)))\n")
    result = run_program(context, words, on_line=on_line, output_file="program.log", timeout_seconds=LIMIT_S)
    ended = time.monotonic()
    if not WINDOWS:
        # The case is real: on Linux the pipe holds 64 KiB, and the handling after the end took longer than 2 s.
        assert ended - exit_seen[0] > programs.READ_END_WAIT_S
    assert (result.exit_code, result.lines, len(seen)) == (0, 21000, 21000)
    assert seen[-1] == "line 20999"
    assert len((context.output_dir / "program.log").read_text(encoding="utf-8").splitlines()) == 21000
    assert not [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING]


def pipe_of_1_mib() -> bool:
    try:
        return int(Path("/proc/sys/fs/pipe-max-size").read_text()) >= 1 << 20
    except (OSError, ValueError):
        return False


@pytest.mark.skipif(WINDOWS or not pipe_of_1_mib(), reason="needs Linux with pipes of 1 MiB: F_SETPIPE_SZ")
def test_after_the_end_the_box_takes_a_pipe_of_1_mib_and_the_chunk_of_the_reader(context, monkeypatch, caplog):
    # The program makes its pipe 1 MiB and writes 5,180 lines of 1 KiB while on_line waits at the first one: the box
    # (4 MiB: 4,096 lines), the chunk of the reader (64 lines) and the pipe (1,024 lines) fill, and the program ends.
    # After its end on_line is slow for 3 s. Every line must come in without waiting for room: the reader holds the
    # chunk, and the kernel the pipe (AFTER_END_CHARS).
    caplog.set_level(logging.WARNING, logger="test.programs")
    exit_seen = on_exit_seen(monkeypatch)
    count = [0]

    def on_line(line):
        count[0] += 1
        if count[0] == 1:
            time.sleep(1.0)
        elif exit_seen and time.monotonic() - exit_seen[0] < 3:
            time.sleep(0.05)

    words = script(context.output_dir, """
        import fcntl, sys
        fcntl.fcntl(1, 1031, 1 << 20)  # F_SETPIPE_SZ
        sys.stdout.write(("x" * 1023 + "\\n") * 5180)
    """)
    result = run_program(context, words, on_line=on_line, output_file="program.log", timeout_seconds=LIMIT_S)
    assert (result.exit_code, result.lines, count[0]) == (0, 5180, 5180)
    assert not [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING]


def test_an_interrupt_after_the_reap_does_not_leave_the_reader_waiting(context, monkeypatch):
    # Ctrl+C right after the reap comes out of the loop of the kit (MAX_ROUNDS 0 here) while the reader waits in a full
    # box: the last resort abandons the box, and the reader reads the rest, drops it, and ends.
    monkeypatch.setattr(programs, "MAX_ROUNDS", 0)

    def after_end(self):
        raise KeyboardInterrupt

    monkeypatch.setattr(programs._Box, "after_end", after_end)
    first = []

    def on_line(line):
        if not first:
            first.append(True)
            time.sleep(1.0)  # the box fills meanwhile, and the program writes the rest into the pipe and ends

    words = script(context.output_dir, "import sys\nsys.stdout.write(''.join(f'line {i}\\n' for i in range(15000)))\n")
    with pytest.raises(KeyboardInterrupt):
        run_program(context, words, on_line=on_line, timeout_seconds=LIMIT_S, name="reaped")
    wait_for(lambda: not [t for t in threading.enumerate() if t.name == "run_program reaped"], timeout=5,
             what="the end of the reader thread")


def test_an_abort_point_in_on_line_after_the_end_of_the_program_stops_on_line(context, monkeypatch, caplog):
    # The abort comes when the end of the program was seen and lines still wait: the program ended by itself, so the
    # result comes back; on_line raised Aborted once and is not called again; the lines still go to the file.
    caplog.set_level(logging.INFO, logger="test.programs")
    on_exit_seen(monkeypatch, lambda program: context.abort.request())
    calls, raised = [0], [0]

    def on_line(line):
        calls[0] += 1
        busy(0.0002)
        try:
            context.check_abort()
        except Aborted:
            raised[0] += 1
            raise

    words = script(context.output_dir, "import sys\nsys.stdout.write(''.join(f'line {i}\\n' for i in range(20000)))\n")
    result = run_program(context, words, on_line=on_line, output_file="program.log", timeout_seconds=LIMIT_S, name="check")
    assert (result.ended_by, result.lines) == ("itself", 20000)
    assert raised[0] == 1 and calls[0] < 20000
    assert len((context.output_dir / "program.log").read_text(encoding="utf-8").splitlines()) == 20000
    info = [r.getMessage() for r in caplog.records if "on_line stopped at the abort" in r.getMessage()]
    assert info == ["check: on_line stopped at the abort while the program has ended: it is not called any more"]


def test_a_program_that_ends_while_many_lines_wait_loses_none(context, box_peak):
    # 200,000 lines in one write: the box fills, the program waits in its write, and every line is handled.
    words = script(context.output_dir, "import sys\nsys.stdout.write(''.join(f'line {i}\\n' for i in range(200000)))\n")
    count = [0]

    def on_line(line):
        count[0] += 1

    result = run_program(context, words, output_file="program.log", on_line=on_line, timeout_seconds=LIMIT_S)
    assert (result.exit_code, result.lines, count[0]) == (0, 200000, 200000)
    lines = (context.output_dir / "program.log").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 200000 and lines[0] == "line 0" and lines[-1] == "line 199999"
    assert box_peak["running"] <= 10_000


def test_after_ctrl_c_the_lines_that_wait_are_handled_only_for_a_while(context, monkeypatch, caplog):
    # The tool must end soon after Ctrl+C or a signal (the agent gives it 10 s): what is still in the box after
    # READ_END_WAIT_S is dropped, with one WARNING. Here the handling of a line is slow, so that the box fills (also on
    # one busy CPU), and slower still after the interrupt, which comes when 5,000 lines wait.
    monkeypatch.setattr(programs, "READ_END_WAIT_S", 0.5)
    real = programs._Program._handle
    fired = []

    def handle(self, line):
        if self.interrupt is not None:
            time.sleep(0.001)
        else:
            time.sleep(0.0002)
            if not fired and len(self.box._items) >= 5000:
                fired.append(True)
                _thread.interrupt_main()
        real(self, line)

    monkeypatch.setattr(programs._Program, "_handle", handle)
    started = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        run_program(context, script(context.output_dir, FLOOD), output_file="program.log", interrupt_seconds=1,
                    timeout_seconds=LIMIT_S, name="flood")
    assert time.monotonic() - started < 5
    [warning] = [r.getMessage() for r in caplog.records if "that were not handled yet are dropped" in r.getMessage()]
    assert warning.startswith("flood: ") and int(warning.split()[1]) > 0


def test_an_exception_of_on_line_ends_the_program_and_goes_on_to_the_caller(context):
    seen = []

    def on_line(line):
        seen.append(line)
        if line == "ready":
            raise ValueError("the line of a bad parser")

    started = time.monotonic()
    with pytest.raises(ValueError, match="the line of a bad parser"):
        run_program(context, script(context.output_dir, ENDS_ON_INTERRUPT), on_line=on_line, output_file="program.log",
                    interrupt_seconds=2, timeout_seconds=LIMIT_S)
    assert time.monotonic() - started < 10
    # on_line is not called again; the lines that came after it go to the file.
    assert seen == ["ready"]
    if not WINDOWS:
        assert (context.output_dir / "program.log").read_text(encoding="utf-8") == "ready\ninterrupted\n"
        assert not pid_alive(read_pid(context.output_dir))


def test_an_exception_of_on_line_in_a_test_is_an_error(tmp_path):
    reply, _ = run_test(TEST_TOOL, "Program", test_config={
        "words": script(tmp_path, ENDS_ON_INTERRUPT), "failAtLine": "ready", "interruptSeconds": 2, "timeoutSeconds": LIMIT_S,
    }, setup_config={}, output_dir=tmp_path / "out")
    assert (reply.data["resultStatus"], reply.data["message"]) == ("ERROR", "Program ERROR: on_line failed at the line 'ready'")
    assert CALLS == [RUNS_AFTER_THE_END]


def test_an_error_of_the_output_file_ends_the_program(context, monkeypatch):
    class Broken:
        def write(self, text):
            raise OSError(28, "No space left on device")

        def flush(self):
            pass

        def close(self):
            pass

    real_open = open
    monkeypatch.setattr(programs, "open", lambda *a, **k: Broken() if str(a[0]).endswith("program.log") else real_open(*a, **k),
                        raising=False)
    with pytest.raises(OSError, match="No space left on device"):
        run_program(context, script(context.output_dir, ENDS_ON_INTERRUPT), output_file="program.log", interrupt_seconds=2,
                    timeout_seconds=LIMIT_S)
    if not WINDOWS:
        assert not pid_alive(read_pid(context.output_dir))


# Children.


def test_after_an_abort_no_process_of_the_program_is_left(context, leftovers):
    on_line, lines = abort_at(context, "ready")
    with pytest.raises(Aborted) as error:
        run_program(context, script(context.output_dir, WITH_A_CHILD), on_line=on_line, interrupt_seconds=0.5,
                    terminate_seconds=0.5, timeout_seconds=LIMIT_S)
    program, child = read_pid(context.output_dir), read_pid(context.output_dir, "child.txt")
    leftovers.append(child)
    # Linux: the terminate ended the program, and its child, which ignores it, was killed with its group. Windows:
    # both ignore CTRL_BREAK_EVENT, and taskkill /T ended the tree.
    assert error.value.result.stopped_with == ("kill" if WINDOWS else "terminate")
    assert wait_gone(program, 2)
    assert wait_gone(child, 2)


@LINUX_SIGNALS
def test_a_program_that_ends_while_its_child_holds_its_output(context, leftovers):
    words = script(context.output_dir, """
        import os, subprocess, sys
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", os.getcwd()])
        open("child.txt", "w").write(str(child.pid))
        print("bye", flush=True)
    """)
    started = time.monotonic()
    result, lines = collect(context, words)
    leftovers.append(read_pid(context.output_dir, "child.txt"))
    assert time.monotonic() - started < 5
    assert (result.ended_by, result.exit_code, lines) == ("itself", 0, ["bye"])
    assert wait_gone(read_pid(context.output_dir, "child.txt"), 2)


@LINUX_SIGNALS
def test_a_process_that_left_the_group_and_holds_the_output_is_not_waited_for(context, caplog, leftovers):
    caplog.set_level(logging.WARNING, logger="test.programs")
    words = script(context.output_dir, """
        import os, subprocess, sys
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", os.getcwd()], start_new_session=True)
        open("child.txt", "w").write(str(child.pid))
        print("bye", flush=True)
    """)
    started = time.monotonic()
    result, lines = collect(context, words)
    leftovers.append(read_pid(context.output_dir, "child.txt"))
    assert programs.READ_END_WAIT_S <= time.monotonic() - started < programs.READ_END_WAIT_S + 3
    assert (result.exit_code, lines) == (0, ["bye"])
    assert "python: its output is still open 2 s after its end: a process that it started holds it" in caplog.text


# Ctrl+C and the signals.


@LINUX_SIGNALS
def test_ctrl_c_runs_the_whole_plan_the_interrupt_first(context):
    def on_line(line):
        if line == "ready":
            _thread.interrupt_main()  # Ctrl+C, as the main thread sees it

    with pytest.raises(KeyboardInterrupt):
        run_program(context, script(context.output_dir, RECORDS_SIGNALS), on_line=on_line, interrupt_seconds=5,
                    timeout_seconds=LIMIT_S)
    assert signals_of(context.output_dir) == [f"SIGINT {os.getpid()}"]
    assert not pid_alive(read_pid(context.output_dir))


@LINUX_SIGNALS
def test_a_second_ctrl_c_during_the_plan_takes_the_short_way(context):
    # The program ignores the interrupt; the plan would wait 30 s. A second Ctrl+C: SIGTERM at once.
    def on_line(line):
        if line == "ready":
            # The timer first: the first Ctrl+C is raised at the next call.
            threading.Timer(0.5, _thread.interrupt_main).start()
            _thread.interrupt_main()

    started = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        run_program(context, script(context.output_dir, RECORDS_SIGNALS) + ["SIGINT"], on_line=on_line,
                    interrupt_seconds=30, timeout_seconds=LIMIT_S)
    assert time.monotonic() - started < 10
    assert signals_of(context.output_dir) == [f"SIGINT {os.getpid()}", f"SIGTERM {os.getpid()}"]


@LINUX_SIGNALS
def test_a_third_ctrl_c_takes_the_kill(context, caplog):
    # The program ignores the interrupt and the terminate. Ctrl+C: SIGINT; again: SIGTERM; a third time: SIGKILL at
    # once, not 2 s after the SIGTERM.
    caplog.set_level(logging.INFO, logger="test.programs")
    timers = []

    def on_line(line):
        if line == "ready":
            timers.extend([threading.Timer(0.5, _thread.interrupt_main), threading.Timer(1.0, _thread.interrupt_main)])
            for timer in timers:
                timer.start()
            _thread.interrupt_main()

    with pytest.raises(KeyboardInterrupt):
        run_program(context, script(context.output_dir, RECORDS_SIGNALS) + ["SIGINT", "SIGTERM"], on_line=on_line,
                    interrupt_seconds=30, timeout_seconds=LIMIT_S, name="program")
    for timer in timers:
        timer.join(TIMEOUT_S)
    steps = [r.getMessage() for r in caplog.records if r.name == "test.programs" and "to its process group" in r.getMessage()]
    assert steps == [
        "program: Ctrl+C: SIGINT to its process group",
        "program: KeyboardInterrupt again: SIGTERM to its process group",
        "program: KeyboardInterrupt again: SIGKILL to its process group",
    ]
    assert signals_of(context.output_dir) == [f"SIGINT {os.getpid()}", f"SIGTERM {os.getpid()}"]


def test_on_line_is_not_called_after_ctrl_c(context):
    seen = []

    def on_line(line):
        seen.append(line)
        if line == "ready":
            _thread.interrupt_main()

    with pytest.raises(KeyboardInterrupt):
        run_program(context, script(context.output_dir, ENDS_ON_INTERRUPT), on_line=on_line, output_file="program.log",
                    interrupt_seconds=2, timeout_seconds=LIMIT_S)
    assert seen == ["ready"]
    if not WINDOWS:
        # The line that came after the interrupt went to the file only.
        assert (context.output_dir / "program.log").read_text(encoding="utf-8") == "ready\ninterrupted\n"


@LINUX_SIGTERM_TO_SELF
def test_on_line_is_not_called_after_a_signal_to_the_tool(context):
    seen = []

    def on_line(line):
        seen.append(line)
        if line == "ready":
            os.kill(os.getpid(), signal.SIGTERM)

    with handle_signals(), pytest.raises(SystemExit):
        run_program(context, script(context.output_dir, RECORDS_SIGNALS), on_line=on_line, output_file="program.log",
                    timeout_seconds=LIMIT_S)
    assert seen == ["ready"]
    assert (context.output_dir / "program.log").read_text(encoding="utf-8") == "ready\ngot SIGTERM\n"


@LINUX_SIGNALS
def test_a_signal_to_the_tool_takes_the_short_way(context):
    # SIGTERM to the tool is SystemExit(143) (svt_tool_kit.signals): SIGTERM to the program, 2 s, SIGKILL. No SIGINT.
    def on_line(line):
        if line == "ready":
            os.kill(os.getpid(), signal.SIGTERM)

    started = time.monotonic()
    with handle_signals(), pytest.raises(SystemExit) as error:
        run_program(context, script(context.output_dir, RECORDS_SIGNALS) + ["SIGTERM"], on_line=on_line,
                    interrupt_seconds=30, timeout_seconds=LIMIT_S)
    assert error.value.code == 143
    assert programs.SHORT_TERMINATE_S <= time.monotonic() - started < 10
    assert signals_of(context.output_dir) == [f"SIGTERM {os.getpid()}"]
    assert not pid_alive(read_pid(context.output_dir))


def test_ctrl_c_during_the_start_waits_until_the_program_is_known(context, monkeypatch):
    # Ctrl+C right after the process was made, inside the call that starts it: without the hold of the signals it would
    # come out of the start, and the program would be left running.
    real = subprocess.Popen
    started = []

    def popen(argv, **kwargs):
        proc = real(argv, **kwargs)
        started.append(proc.pid)
        _thread.interrupt_main()
        time.sleep(0.2)  # check points of Python: the interrupt would be raised here
        return proc

    monkeypatch.setattr(programs.subprocess, "Popen", popen)
    with pytest.raises(KeyboardInterrupt):
        run_program(context, script(context.output_dir, ENDS_ON_INTERRUPT), interrupt_seconds=2, timeout_seconds=LIMIT_S)
    # The interrupt came after the start: the stop plan ended the program (it was reaped: no zombie either).
    assert len(started) == 1 and not pid_alive(started[0])


def test_an_interrupt_before_the_start_starts_nothing(context, monkeypatch, no_start):
    # Ctrl+C at the start of the start (a check point of Python before the first line): nothing is started after it.
    real = programs._Program._start
    calls = []

    def start(self):
        calls.append(1)
        if len(calls) == 1:
            raise KeyboardInterrupt
        real(self)

    monkeypatch.setattr(programs._Program, "_start", start)
    with pytest.raises(KeyboardInterrupt):
        run_program(context, [sys.executable, "-c", "pass"])
    assert calls == [1]


def test_a_fault_of_the_kit_never_leaves_the_program_running(context, monkeypatch, leftovers):
    # Every round fails, once the program ignores the interrupt and the terminate: the plan cannot end it, and after
    # MAX_ROUNDS the fault comes out. The last resort ends the program: SIGKILL to the group (Windows: taskkill).
    def watch(self):
        wait_for(lambda: (context.output_dir / "pid.txt").exists(), timeout=TIMEOUT_S, what="pid.txt")
        raise RuntimeError("a fault of the kit")

    monkeypatch.setattr(programs._Program, "_watch", watch)
    with pytest.raises(RuntimeError, match="a fault of the kit"):
        run_program(context, script(context.output_dir, IGNORES_BOTH), timeout_seconds=LIMIT_S)
    pid = read_pid(context.output_dir)
    leftovers.append(pid)
    assert wait_gone(pid, 5)


@LINUX_SIGNALS
def test_the_kit_gives_up_when_the_kill_does_not_end_the_program(context, monkeypatch, caplog, leftovers):
    # A process in the uninterruptible sleep of a driver does not end on SIGKILL: here the kill is not sent at all.
    monkeypatch.setattr(programs, "KILL_WAIT_S", 0.3)
    real = programs._Program._signal_group
    monkeypatch.setattr(programs._Program, "_signal_group",
                        lambda self, sig: None if sig == signal.SIGKILL else real(self, sig))
    on_line, _ = abort_at(context, "ready")
    started = time.monotonic()
    with pytest.raises(Aborted) as error:
        run_program(context, script(context.output_dir, IGNORES_BOTH), on_line=on_line, interrupt_seconds=0.2,
                    terminate_seconds=0.2, name="program")
    pid = read_pid(context.output_dir)
    leftovers.append(pid)
    assert time.monotonic() - started < 5
    result = error.value.result
    assert (result.exit_code, result.signal, result.stopped_with) == (None, None, None)
    assert "program (process" in caplog.text and "does not end 0.3 s after the kill: the kit leaves it" in caplog.text
    os.kill(pid, signal.SIGKILL)


def test_the_hold_of_the_signals_hands_the_signal_on_after_the_block():
    before = signal.getsignal(signal.SIGINT)
    seen = []
    with pytest.raises(KeyboardInterrupt):
        with _held_signals():
            _thread.interrupt_main()
            time.sleep(0.1)
            seen.append("the block ran to its end")
    assert seen == ["the block ran to its end"]
    assert signal.getsignal(signal.SIGINT) is before


@LINUX_SIGTERM_TO_SELF
def test_the_hold_of_the_signals_hands_a_signal_to_the_tool_on_before_ctrl_c():
    with handle_signals():
        with pytest.raises(SystemExit) as error:
            with _held_signals():
                _thread.interrupt_main()
                os.kill(os.getpid(), signal.SIGTERM)
                time.sleep(0.1)
        assert error.value.code == 143


def test_the_hold_of_the_signals_changes_nothing_in_another_thread():
    seen = []

    def other():
        with _held_signals():
            seen.append(signal.getsignal(signal.SIGINT))

    thread = threading.Thread(target=other)
    thread.start()
    thread.join(TIMEOUT_S)
    assert seen == [signal.getsignal(signal.SIGINT)]


# The tool as a child process: Ctrl+C, SIGTERM, SIGKILL, the protocol.


@contextlib.contextmanager
def tool_running(tmp_path: Path, words: list[str], *mode: str, ready: str = "signals.txt"):
    """The example test tool as a child process in a session of its own, running the test type Program with `words`:
    it yields the process and the output folder once the program has made its file `ready`. At the end the tool's
    group and the program are killed."""
    out = tmp_path / "out"
    params = {"testType": "Program", "testConfig": {"words": words, "interruptSeconds": 5, "timeoutSeconds": LIMIT_S},
              "setupConfig": {}, "dut": {"name": "CHIP-0001"}, "outputDir": str(out)}
    argv = conftest.testtool_argv(*mode, "call", "--no-log-file", "RunTest", json.dumps(params))
    proc = subprocess.Popen(argv, cwd=tmp_path, env=tool_env(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, start_new_session=True)
    try:
        wait_for(lambda: (out / ready).exists() or proc.poll() is not None, timeout=TIMEOUT_S, what="the program")
        assert proc.poll() is None, proc.communicate(timeout=TIMEOUT_S)
        yield proc, out
    finally:
        if proc.returncode is None:
            with contextlib.suppress(OSError):
                os.killpg(proc.pid, signal.SIGKILL)
        with contextlib.suppress(OSError, ValueError):
            kill_if_ours(read_pid(out), tmp_path)
        proc.communicate(timeout=TIMEOUT_S)


@LINUX_SIGNALS
def test_ctrl_c_to_the_tool_reaches_the_program_as_the_interrupt_of_the_plan(tmp_path):
    # Ctrl+C of a terminal goes to the process group of the tool: the program, in a session of its own, does not get
    # it from there. The tool sends it the interrupt itself, first, and ends with 130.
    with tool_running(tmp_path, script(tmp_path, RECORDS_SIGNALS)) as (proc, out):
        os.killpg(proc.pid, signal.SIGINT)
        assert proc.wait(timeout=TIMEOUT_S) == 130
        assert signals_of(out) == [f"SIGINT {proc.pid}"]
        assert not pid_alive(read_pid(out))
        result = result_json(out)
        assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Program CANCELLED: the tool was stopped")


@LINUX_SIGNALS
def test_sigterm_to_the_tool_ends_the_program_and_the_tool_within_10_s(tmp_path):
    # The program ignores SIGTERM: the short way kills it after 2 s.
    with tool_running(tmp_path, script(tmp_path, RECORDS_SIGNALS) + ["SIGTERM"]) as (proc, out):
        started = time.monotonic()
        os.killpg(proc.pid, signal.SIGTERM)
        assert proc.wait(timeout=TIMEOUT_S) == 143
        assert time.monotonic() - started < 10
        assert signals_of(out) == [f"SIGTERM {proc.pid}"]
        assert not pid_alive(read_pid(out))
        assert result_json(out)["resultStatus"] == "CANCELLED"


@LINUX_SIGNALS
def test_sigterm_to_the_tool_whose_program_prints_without_a_pause_ends_it_well_within_10_s(tmp_path):
    with tool_running(tmp_path, script(tmp_path, FLOOD), ready="pid.txt") as (proc, out):
        time.sleep(2)
        started = time.monotonic()
        os.killpg(proc.pid, signal.SIGTERM)
        assert proc.wait(timeout=TIMEOUT_S) == 143
        assert time.monotonic() - started < 5
        assert not pid_alive(read_pid(out))
        assert result_json(out)["resultStatus"] == "CANCELLED"


@LINUX_LAUNCHER
def test_the_program_does_not_outlive_a_tool_killed_with_sigkill(tmp_path):
    with tool_running(tmp_path, script(tmp_path, RECORDS_SIGNALS) + ["SIGINT", "SIGTERM"]) as (proc, out):
        program = read_pid(out)
        os.kill(proc.pid, signal.SIGKILL)
        assert proc.wait(timeout=TIMEOUT_S) == -signal.SIGKILL
        # The parent-death signal of the launcher.
        assert wait_gone(program, 2)
        assert signals_of(out) == []


def test_in_serve_the_program_never_writes_into_the_protocol(tmp_path):
    words = script(tmp_path, """
        import os, sys
        for i in range(50):
            print(f"out {i} {{not json", flush=True)
            print(f"err {i}", file=sys.stderr, flush=True)
            os.write(1, f"fd 1 {i}\\n".encode())
    """)
    out = tmp_path / "out"
    with ServeSession(conftest.testtool_argv("serve", "--no-log-file"), cwd=tmp_path, env=tool_env()) as session:
        session.wait_ready(timeout=TIMEOUT_S)
        session.start_request("RunTest", {"testType": "Program", "testConfig": {"words": words, "timeoutSeconds": LIMIT_S},
                                          "setupConfig": {}, "dut": {"name": "CHIP-0001"}, "outputDir": str(out)},
                              request_id="p")
        lines = []
        while True:
            line = json.loads(session.read_raw(timeout=TIMEOUT_S).decode("utf-8"))
            lines.append(line)
            if line.get("id") == "p" and "status" in line:
                break
        assert all(set(line) <= {"event", "id", "data", "status", "error"} for line in lines), lines
        assert lines[-1]["data"]["resultStatus"] == "SUCCESS"
        session.request("Shutdown")
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    logged = (out / "program.log").read_text(encoding="utf-8").splitlines()
    assert len(logged) == 150
    assert logged[:3] == ["out 0 {not json", "err 0", "fd 1 0"]


# The launcher.


@pytest.fixture
def ignored_signals():
    """The tool ignores SIGINT, SIGQUIT and SIGTERM, and blocks them in its main thread (Python ignores SIGPIPE and
    SIGXFSZ itself), as a tool started in the background with a mask: the program must get them all back."""
    names = ["SIGINT", "SIGQUIT", "SIGTERM"]
    numbers = [getattr(signal, name) for name in names]
    old = {number: signal.signal(number, signal.SIG_IGN) for number in numbers}
    mask = signal.pthread_sigmask(signal.SIG_BLOCK, numbers)
    try:
        yield
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, mask)
        for number, handler in old.items():
            signal.signal(number, handler)


@LINUX_LAUNCHER
def test_the_program_gets_the_default_signals_also_when_the_tool_ignores_them(context, ignored_signals):
    assert signal.getsignal(signal.SIGPIPE) == signal.SIG_IGN  # Python's own
    _, lines = collect(context, ["cat", "/proc/self/status"])
    masks = {line.split(":")[0]: int(line.split(":")[1], 16) for line in lines if line.startswith(("SigIgn:", "SigBlk:"))}
    for name in ("SIGPIPE", "SIGXFSZ", "SIGINT", "SIGQUIT", "SIGTERM"):
        bit = 1 << (getattr(signal, name) - 1)
        assert not masks["SigIgn"] & bit, f"{name} is ignored"
        assert not masks["SigBlk"] & bit, f"{name} is blocked"


@LINUX_LAUNCHER
def test_another_python_in_the_environment_does_not_stop_the_launcher(context, tmp_path):
    nowhere = str(tmp_path / "nowhere")
    env = {**os.environ, "PYTHONPATH": nowhere, "PYTHONHOME": nowhere, "VIRTUAL_ENV": nowhere, "PYTHONSAFEPATH": "1",
           "PYTHONSTARTUP": nowhere}
    result, lines = collect(context, ["env"], env=env)
    assert result.exit_code == 0
    # The program got them as they were given.
    for key in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV"):
        assert f"{key}={nowhere}" in lines


@LINUX_LAUNCHER
@pytest.mark.parametrize("lc_ctype", [None, "C", "C.UTF-8"])
def test_the_launcher_adds_no_lc_ctype(context, lc_ctype):
    # Python sets LC_CTYPE at its start in the C locale (PEP 538): the program gets its own environment back.
    env = {k: v for k, v in os.environ.items() if not k.startswith("LC_") and k != "LANG"}
    if lc_ctype is not None:
        env["LC_CTYPE"] = lc_ctype
    _, lines = collect(context, ["env"], env=env)
    assert [line for line in lines if line.startswith("LC_")] == ([] if lc_ctype is None else [f"LC_CTYPE={lc_ctype}"])


@LINUX_LAUNCHER
def test_the_launcher_ends_when_its_parent_is_not_the_tool(tmp_path):
    # The tool died before the launcher set its parent-death signal: the launcher is no longer its child.
    marker = tmp_path / "ran.txt"
    other = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
    try:
        run = subprocess.run(
            [sys.executable, "-I", LAUNCHER, str(other.pid), "t0k3n", "-", sys.executable, sys.executable, "-c",
             f"open({str(marker)!r}, 'w').write('ran')"],
            capture_output=True, timeout=TIMEOUT_S,
        )
    finally:
        other.kill()
        other.wait(TIMEOUT_S)
    assert run.returncode == CANNOT_START
    assert run.stdout == b""
    assert run.stderr.decode().splitlines() == [f"t0k3n the tool (process {other.pid}) has gone before the program started"]
    assert not marker.exists()


@LINUX_LAUNCHER
def test_the_launcher_alone_starts_the_program_with_its_words(tmp_path):
    # The path and the first word apart: the program gets the first word as its argv[0], as from a shell.
    cat = shutil.which("cat")
    run = subprocess.run([sys.executable, "-I", LAUNCHER, str(os.getpid()), "t0k3n", "-", cat, "argv-zero", "/proc/self/cmdline"],
                         capture_output=True, timeout=TIMEOUT_S)
    assert (run.returncode, run.stdout) == (0, b"argv-zero\0/proc/self/cmdline\0")
    run = subprocess.run([sys.executable, "-I", LAUNCHER], capture_output=True, timeout=TIMEOUT_S)
    assert run.returncode == 2 and b"usage" in run.stderr


def run_at_import(tree: ast.Module) -> list[ast.AST]:
    """The code of a module that runs at its import: its statements, the class bodies, the decorators and the defaults
    of the functions; not the bodies of the functions."""
    nodes: list[ast.AST] = []

    def statements(body):
        for node in body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                nodes.extend(node.decorator_list + node.args.defaults + [d for d in node.args.kw_defaults if d])
            elif isinstance(node, ast.ClassDef):
                nodes.extend(node.decorator_list + node.bases)
                statements(node.body)
            else:
                nodes.append(node)

    statements(tree.body)
    return nodes


def test_launch_and_programs_name_nothing_of_linux_at_module_level():
    # tests/test_installed.py imports every module on both systems; this reads the code that runs at the import for
    # the names that Windows does not have.
    for module in (programs, sys.modules["svt_tool_kit.launch"]):
        tree = ast.parse(Path(module.__file__).read_text(encoding="utf-8"))
        names = {n.attr if isinstance(n, ast.Attribute) else n.id for node in run_at_import(tree) for n in ast.walk(node)
                 if isinstance(n, (ast.Attribute, ast.Name))}
        for name in ("SIGKILL", "SIGQUIT", "killpg", "waitid", "WNOWAIT", "CLD_EXITED", "CDLL", "prctl", "CTRL_BREAK_EVENT",
                     "pthread_sigmask", "getppid"):
            assert name not in names, (module.__name__, name)
