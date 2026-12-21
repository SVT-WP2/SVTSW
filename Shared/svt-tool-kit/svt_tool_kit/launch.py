"""The launcher of `run_program` on Linux (`svt_tool_kit.programs`): what must happen in the child between its start
and the program, without `preexec_fn` (the tool has threads).

The kit starts it as `[sys.executable, "-I", <the path of this file>, <tool pid>, <token>, <LC_CTYPE>, <path>, <argv0>,
<arguments>...]`, with the environment of the program, in a session of its own. Not with `-m`, and isolated (`-I`): the
environment of the program may name another Python (`PYTHONPATH`, `PYTHONHOME`, a virtual environment), and the
launcher must still start. It imports the standard library only. In this order:

1. `SIGPIPE`, `SIGXFSZ`, `SIGINT`, `SIGQUIT` and `SIGTERM` back to their default action, and not blocked. Python
   ignores `SIGPIPE` and `SIGXFSZ` at its start; a tool that was started in the background ignores `SIGINT` and
   `SIGQUIT`; and an ignored signal stays ignored over `exec`. Without this the program would ignore the interrupt of
   the stop plan, and a shell script would run its pipes otherwise than it does at the bench.
2. The parent-death signal: `SIGKILL` when the thread that started the launcher ends (`prctl(PR_SET_PDEATHSIG)`). So
   the kernel ends the program when the tool dies without running its code (`SIGKILL`, a crash of the interpreter).
3. It ends at once when its parent is not the tool any more (`<tool pid>`): the tool died before step 2.
4. `os.execve` of `<path>`, the path that the kit found, with `<argv0>` and the arguments: the program replaces the
   launcher, and keeps its process id and its session. The environment is the one the launcher got, except that
   Python may add `LC_CTYPE` at its start (PEP 538, in the C locale; `-I` cannot turn that off): `<LC_CTYPE>` is `-`
   when the program's environment has no `LC_CTYPE`, else `=` and its value, and the launcher puts that back.

A failure (a wrong command line, the parent-death signal, the tool has gone, `exec`) writes one line,
`<token> <what failed>`, on its error output (the pipe of the program) and ends with `CANNOT_START` (127). The token is
new for each start, and the program never sees it: only that line makes a `ProgramError`. A program may end with 127
by itself.

What it does not cover: a child that the program starts (the parent-death signal is not handed down); a program that
changes its user (`sudo`: the kernel clears the signal of a set-user-ID program); Windows, which has no such rule and
no launcher.

The module does nothing at its import, and names nothing at module level that Windows does not have.
"""

from __future__ import annotations

import os
import signal
import sys

# The exit code of a launcher that could not start its program (the code of a shell for a command that it cannot
# run). A program may end with it too: only the line with the token makes a ProgramError.
CANNOT_START = 127

# prctl(2): the signal that the process gets when its parent thread ends.
PR_SET_PDEATHSIG = 1

# The signals that the program gets with their default action, and not blocked.
DEFAULTS = ("SIGPIPE", "SIGXFSZ", "SIGINT", "SIGQUIT", "SIGTERM")

# `<LC_CTYPE>`: the program's environment has no LC_CTYPE.
NO_LC_CTYPE = "-"


def main(argv: list[str]) -> None:
    """Start the program of `argv` (the command line of the module docstring), or end with one line and 127."""
    defaults()
    if len(argv) < 6:
        os.write(2, b"launch.py: usage: launch.py <tool pid> <token> <LC_CTYPE> <path> <argv0> [arguments...]\n")
        os._exit(2)
    tool_pid, token, lc_ctype, path = argv[1:5]
    words = argv[5:]
    try:
        parent_death_signal()
    except (OSError, AttributeError) as e:
        fail(token, f"cannot set the parent-death signal: {e}")
    if str(os.getppid()) != tool_pid:
        fail(token, f"the tool (process {tool_pid}) has gone before the program started")
    env = dict(os.environ)
    if lc_ctype == NO_LC_CTYPE:
        env.pop("LC_CTYPE", None)
    else:
        env["LC_CTYPE"] = lc_ctype[1:]
    try:
        os.execve(path, words, env)
    except OSError as e:
        fail(token, f"cannot start {path}: {e.strerror or e}")


def defaults() -> None:
    """The signals of `DEFAULTS` back to their default action, and not blocked."""
    numbers = [getattr(signal, name) for name in DEFAULTS]
    for number in numbers:
        signal.signal(number, signal.SIG_DFL)
    signal.pthread_sigmask(signal.SIG_UNBLOCK, numbers)


def parent_death_signal() -> None:
    """`prctl(PR_SET_PDEATHSIG, SIGKILL)`. Raises `OSError` (or `AttributeError` on a system without `prctl`)."""
    import ctypes

    libc = ctypes.CDLL(None, use_errno=True)
    prctl = libc.prctl
    prctl.argtypes = (ctypes.c_int, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong)
    prctl.restype = ctypes.c_int
    if prctl(PR_SET_PDEATHSIG, signal.SIGKILL, 0, 0, 0) != 0:
        number = ctypes.get_errno()
        raise OSError(number, os.strerror(number))


def fail(token: str, text: str) -> None:
    """The one line with the token on the error output, then the end with `CANNOT_START`."""
    try:
        os.write(2, f"{token} {text}\n".encode("utf-8", "backslashreplace"))
    except OSError:
        pass  # nobody reads the pipe any more: the tool has gone
    os._exit(CANNOT_START)


if __name__ == "__main__":
    main(sys.argv)
