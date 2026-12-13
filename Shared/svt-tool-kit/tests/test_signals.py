"""The signals end the tool after its shutdown hooks: SIGTERM, SIGHUP on Linux, SIGBREAK on Windows.

On Windows SIGTERM cannot be sent to a process (it ends it at once); CTRL_BREAK_EVENT, sent to a tool started in a
new process group (the harness does that), is the signal SIGBREAK.
"""

import signal
import sys
import time

import pytest
from conftest import LAMP_OFF, STATUS_ON

from svt_tool_kit.signals import _Handler, handle_signals, signals_to_handle

WINDOWS = sys.platform == "win32"


def start(serve_session):
    session = serve_session()
    session.request("SwitchLamp", {"on": True}, request_id="1")
    assert session.read() == STATUS_ON
    return session


def send(session, sig):
    session.send_signal(signal.CTRL_BREAK_EVENT if WINDOWS else sig)


def ended_after_its_shutdown_hook(session, name, code):
    # No reply and no event after the signal.
    with pytest.raises(EOFError):
        session.read()
    err = session.stderr_text()
    assert f"{name}: the tool ends (exit code {code})" in err
    assert LAMP_OFF in err
    # The hook ran after the signal.
    assert err.index(f"{name}: the tool ends") < err.index(LAMP_OFF)


SIGNALS = [("SIGBREAK", 149)] if WINDOWS else [("SIGTERM", 143), ("SIGHUP", 129)]


@pytest.mark.parametrize("name, code", SIGNALS)
def test_a_signal_runs_the_shutdown_hooks_and_ends_the_tool(serve_session, name, code):
    session = start(serve_session)
    send(session, getattr(signal, name, None))
    assert session.wait_exit() == code
    ended_after_its_shutdown_hook(session, name, code)


@pytest.mark.skipif(WINDOWS, reason="on Windows a signal waits until the command ends (it reaches Python between two steps)")
@pytest.mark.parametrize("name, code", SIGNALS)
def test_a_signal_cuts_off_a_command_and_the_shutdown_hook_runs_after_it(serve_session, name, code):
    session = start(serve_session)
    session.send({"id": "2", "command": "_Wait", "params": {"seconds": 30}})
    assert session.read()["event"] == "progress"
    started = time.monotonic()
    send(session, getattr(signal, name))
    assert session.wait_exit() == code
    # Cut off: long before the 30 s of the command.
    assert time.monotonic() - started < 10
    ended_after_its_shutdown_hook(session, name, code)


@pytest.mark.skipif(not WINDOWS, reason="Windows only")
def test_on_windows_the_signal_ends_the_tool_after_the_command(serve_session):
    session = start(serve_session)
    session.send({"id": "2", "command": "_Wait", "params": {"seconds": 2}})
    assert session.read()["event"] == "progress"
    started = time.monotonic()
    send(session, None)
    assert session.wait_exit() == 149
    # The signal reached Python when the wait of 2 s had ended, and the command ended there, without its reply.
    assert time.monotonic() - started >= 1.0
    ended_after_its_shutdown_hook(session, "SIGBREAK", 149)


def test_the_signals_of_this_system():
    names = {sig.name for sig in signals_to_handle()}
    assert names == ({"SIGTERM", "SIGBREAK"} if WINDOWS else {"SIGTERM", "SIGHUP"})


def test_the_handler_raises_system_exit_once():
    handler = _Handler()
    with pytest.raises(SystemExit) as e:
        handler(signal.SIGTERM, None)
    assert e.value.code == 128 + signal.SIGTERM
    # A second signal while the tool ends is ignored, so that the shutdown hooks can finish.
    assert handler(signal.SIGTERM, None) is None


def test_handle_signals_installs_and_restores():
    before = {sig: signal.getsignal(sig) for sig in signals_to_handle()}
    with handle_signals():
        for sig in signals_to_handle():
            assert isinstance(signal.getsignal(sig), _Handler)
    assert {sig: signal.getsignal(sig) for sig in signals_to_handle()} == before
