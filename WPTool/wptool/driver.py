"""The driver layer (D19): `Machine` gives the commands of the tool one clean API on the machine.

It wraps an object with the API of `AbstractProber`: the shared `SentioProberImpl` (`svt_wp_core`), or the simulator's
link (`wptool.simulator`). Every command talks to the machine only through it; no command touches the SENTIO library
object of the driver (`.prober`). The queries that the shared driver lacks, the open project (#409) and whether the
overtravel of the wafer site is on (the review of #423), the layer asks the SENTIO library object for itself
(`LIBRARY_QUERIES`): the only place in the tool that reaches it. A query that the shared driver gets later is called on
the driver instead (the gap of the overtravel, `get_overtravel()`, since the copies of WPAgent at 2a49569b).

- It returns Python values: it reads the text answers of the SENTIO driver (`get_current_index()` gives
  "index,col,row", the layer gives `(index, col, row)`; `get_dies_number()` gives "n" or "n,...", the layer gives n).
- The answer `Error: ...` of `get_chuck_position()` (the SENTIO driver returns it when the query raises) becomes a
  `MachineError`, as an exception of any other query; a timeout or an early end in it is read as below.
- `touched` becomes true at the first call of any method but `is_alive()`: the engine then gives the machine back with
  `local_mode()` at the end of the request (D16). `is_alive()` sends nothing to SENTIO (the SENTIO driver looks at its
  socket), so it does not count as touching the machine (#426): the alive check after a failed request never makes
  the engine send `local_mode()`. `alive_checked` is true after an `is_alive()` that found the connection alive, until
  the next call: the engine does not check again what a command checked last (`ShowStatus`).
- Every call is logged at DEBUG as `machine: <method>(<args>)`, and its error at WARNING.
- A text argument with a line break (`\r`, `\n`) is refused with 400 before anything is sent (#409): the SENTIO
  library sends each command as one line, so the rest of the text would reach SENTIO as more commands. The commands
  refuse such a text in their parameter check already; this is the last guard.
- The wait for an answer of SENTIO has a limit (`limit_answer_wait`, the read timeout of the SENTIO driver's
  socket; `wptool.connection.ANSWER_TIMEOUT_S`). When it expires, the call raises `MachineTimeout` (503), and the
  layer refuses every later call at once, without sending it, except `local_mode()` and `disconnect()`, which wait for
  no answer: a late answer must never be read as the answer of another command. The connection closes the machine at
  the end of the request (`Connection.give_back`).
- An error of the operating system that ends a read before that limit (#426: a `TimeoutError` with an errno, which the
  keepalive of the socket or `TCP_USER_TIMEOUT` gives when the peer is gone) is not "no answer within 900 s": the call
  raises `MachineTimeout` with the text `The connection to SENTIO was lost: <error>. Run Initialize again.` (503), and
  the connection is closed as after a timeout. Python's own socket timeout has no errno: it always comes at the limit.
  The SENTIO driver turns every error of `get_chuck_position()` into the answer `Error: <error>`; the layer reads it
  the same way: `Error: timed out` (Python's own timeout), or any `Error:` answer after the limit, is the timeout; the
  text of the operating system's timeout error before the limit (`[Errno 110] Connection timed out` on Linux,
  `[WinError 10060] ...` on Windows: `EARLY_END_ERRORS`) is an early end. Any other `Error:` answer is a
  `MachineError`, as above.
- On Linux the layer also limits how long SENTIO may leave data unacknowledged (`TCP_USER_TIMEOUT`, #426;
  `wptool.connection.UNACKNOWLEDGED_TIMEOUT_S`): after a power cut or a pulled cable the system would repeat a request
  for about 15 minutes, and the keepalive does not run while data waits for an acknowledgement. A long command is not
  touched: its request was acknowledged, only its answer takes long. Windows has no such option: nothing is set there.

Only the methods that the commands of step 1 need. A step-2 command that needs another one adds it here.
"""

from __future__ import annotations

import errno
import logging
import re
import socket
import sys
import time
from typing import Any, Callable

from wptool.replies import UNAVAILABLE, ToolError, bad_request

log = logging.getLogger("wptool.machine")

REFERENCES = ("Zero", "Relative", "Center")
# The calls that wait for no answer of SENTIO: still allowed after a timeout, to give the machine back and close.
NO_ANSWER = ("local_mode", "disconnect")
# The send of *LOCAL after a timeout: at most this long (it waits for no answer, only for room to send).
LAST_SEND_TIMEOUT_S = 2.0
# The text of Python's socket timeout, which the SENTIO driver returns as "Error: timed out" from get_chuck_position.
TIMED_OUT_TEXT = "timed out"
# The errors of the operating system that end a read because the peer is gone (#426), by the form in which Python
# writes them ("[Errno 110] Connection timed out", "[WinError 10060] ..."): ETIMEDOUT (110 on Linux, and the errno of
# this system) and WSAETIMEDOUT (10060, Windows); on its own system Python makes each a `TimeoutError` with its errno.
# Both forms are read on every system (a text of the other form never comes there). The SENTIO driver returns them as
# "Error: <error>" from get_chuck_position.
EARLY_END_ERRORS = {"Errno": frozenset({110, errno.ETIMEDOUT}), "WinError": frozenset({10060})}
OS_ERROR_TEXT = re.compile(r"\[(Errno|WinError) (\d+)\]")


def _sentio_get_project(driver: Any) -> Any:
    """The open project, from the SENTIO library object of the shared driver: `get_project(ProjectFileInfo.NameOnly)`
    sends `get_project Name` and gives the message of SENTIO's answer (`sentio-prober-control` 24.4.0,
    `Sentio/ProberSentio.py`); an error answer raises the library's `ProberException`. Only for the SENTIO driver: the
    simulator has `get_project()` itself."""
    from sentio_prober_control.Sentio.Enumerations import ProjectFileInfo

    return driver.prober.get_project(ProjectFileInfo.NameOnly)


def _sentio_get_overtravel_active(driver: Any) -> Any:
    """Whether the overtravel of the wafer site is on, from the SENTIO library object of the shared driver
    (`sentio-prober-control` 24.4.0, `Sentio/ProberSentio.py`): `get_chuck_site_status(ChuckSite.Wafer)` sends
    `get_chuck_site_status Wafer` and gives (hasHome, hasContact, overtravelActive, vacuumOn). The gap is the shared
    driver's own `get_overtravel()` (`get_chuck_site_heights Wafer`, the overtravel distance). Only for the SENTIO
    driver: the simulator has `get_overtravel_active()` itself."""
    from sentio_prober_control.Sentio.Enumerations import ChuckSite

    return driver.prober.get_chuck_site_status(ChuckSite.Wafer)[2]


# The queries that the shared SENTIO driver has no method for: the layer asks the SENTIO library for them (D19 allows
# it here only). A driver that has the method itself (the simulator's link) is called directly.
LIBRARY_QUERIES: dict[str, Callable[[Any], Any]] = {
    "get_project": _sentio_get_project,
    "get_overtravel_active": _sentio_get_overtravel_active,
}


class MachineError(Exception):
    """The machine answered with an error, or with a text that cannot be read."""


class MachineTimeout(ToolError):
    """SENTIO did not answer within the limit, or (`lost`, #426) an error of the operating system ended the read before
    it: 503, and the connection is closed at the end of the request."""

    def __init__(self, seconds: float, lost: str | None = None):
        super().__init__(UNAVAILABLE, timeout_text(seconds) if lost is None else lost_text(lost))
        self.seconds = seconds
        self.lost = lost


def timeout_text(seconds: float) -> str:
    return f"SENTIO did not answer within {seconds:g} s: the connection is closed. Run Initialize again."


def lost_text(error: str) -> str:
    return f"The connection to SENTIO was lost: {error}. Run Initialize again."


def is_early_end(error: str) -> bool:
    """True for the text of an error of the operating system that ends a read because the peer is gone (#426):
    `[Errno 110] Connection timed out`, `[WinError 10060] ...` (`EARLY_END_ERRORS`), as `str()` of the exception."""
    match = OS_ERROR_TEXT.match(error)
    return match is not None and int(match.group(2)) in EARLY_END_ERRORS[match.group(1)]


class Machine:
    def __init__(self, driver: Any, where: str):
        self._driver = driver  # private: no command reaches the driver, nor its SENTIO library object (D19)
        self.where = where  # "192.0.2.10:35555", or "mock:0"
        self.touched = False
        # True after is_alive() found the connection alive, until the next call (#426): no second check is needed.
        self.alive_checked = False
        self.answer_timeout_s: float | None = None  # None: no socket (the simulator), or no limit set
        # The limit on data that SENTIO does not acknowledge (TCP_USER_TIMEOUT, #426); None: not set (not Linux).
        self.unacknowledged_timeout_s: float | None = None
        # True once SENTIO did not answer in time, or a read ended early (`lost`): nothing more is sent but *LOCAL.
        self.timed_out = False
        self.lost: str | None = None  # the error of the operating system that ended a read early (#426)

    def __repr__(self) -> str:
        return f"Machine({self.where})"

    def limit_answer_wait(self, seconds: float, unacknowledged_s: float | None = None) -> bool:
        """The read timeout of the SENTIO driver's socket (its `_socket()`); False when the driver has none.

        With `unacknowledged_s`, also `TCP_USER_TIMEOUT` on Linux (#426): data that SENTIO does not acknowledge
        within that time ends the read with an error of the operating system (see the module)."""
        sock = self._socket()
        if sock is None:
            return False
        sock.settimeout(seconds)
        self.answer_timeout_s = seconds
        log.debug("machine: the wait for an answer of SENTIO is at most %g s", seconds)
        if unacknowledged_s is not None:
            self._limit_unacknowledged(sock, unacknowledged_s)
        return True

    def _limit_unacknowledged(self, sock: Any, seconds: float) -> bool:
        option = getattr(socket, "TCP_USER_TIMEOUT", None)
        if not sys.platform.startswith("linux") or option is None:
            log.debug(
                "machine: no limit on data that SENTIO does not acknowledge: TCP_USER_TIMEOUT is an option of Linux "
                "(this is %s)", sys.platform,
            )
            return False
        try:
            sock.setsockopt(socket.IPPROTO_TCP, option, round(seconds * 1000))
        except OSError as e:
            log.warning("machine: TCP_USER_TIMEOUT could not be set on the socket: %s", _text(e))
            return False
        self.unacknowledged_timeout_s = seconds
        log.debug("machine: data that SENTIO does not acknowledge ends the read after %g s (TCP_USER_TIMEOUT)", seconds)
        return True

    def _socket(self) -> Any:
        socket_of = getattr(self._driver, "_socket", None)
        if not callable(socket_of):
            return None
        try:
            return socket_of()
        except Exception:
            return None

    def _call(self, method: str, *args: Any, touch: bool = True) -> Any:
        shown = ", ".join(repr(arg) for arg in args)
        if any(isinstance(arg, str) and ("\r" in arg or "\n" in arg) for arg in args):
            # The last guard (#409): the SENTIO library sends a command as one line, so a line break in a text would
            # end it and send the rest as more commands, and every later answer would be read for the wrong one.
            # Nothing is sent: the request was not touched by it.
            log.warning("machine: %s(%s) not sent: a text with a line break", method, shown)
            raise bad_request(f"{method}: a text with a line break cannot be sent to SENTIO (it would be more than one command)")
        if touch:
            self.touched = True
        self.alive_checked = False
        if self.timed_out:
            if method not in NO_ANSWER:
                log.warning("machine: %s(%s) not sent: SENTIO did not answer before, or the connection was lost", method, shown)
                raise MachineTimeout(self.answer_timeout_s, self.lost)
            sock = self._socket()
            if sock is not None:
                try:
                    sock.settimeout(LAST_SEND_TIMEOUT_S)
                except OSError:
                    pass
        log.debug("machine: %s(%s)", method, shown)
        started = time.monotonic()
        try:
            answer = self._function(method)(*args)
        except TimeoutError as e:
            # socket.timeout is TimeoutError, and so is an error of the operating system with the errno ETIMEDOUT (the
            # keepalive, TCP_USER_TIMEOUT). Only with a limit on the socket: a TimeoutError of the simulator is an
            # ordinary failure.
            if self.answer_timeout_s is not None and method not in NO_ANSWER:
                if e.errno is not None and time.monotonic() - started < self.answer_timeout_s:
                    # The read ended before the limit (#426): the peer is gone, not slow.
                    self.lost = _text(e)
                self._timeout(method, shown)
            log.warning("machine: %s(%s) failed: %s", method, shown, _text(e))
            raise
        except Exception as e:
            log.warning("machine: %s(%s) failed: %s", method, shown, _text(e))
            raise
        if self.answer_timeout_s is not None and isinstance(answer, str) and answer.startswith("Error:"):
            # get_chuck_position of the SENTIO driver turns its exception into the text "Error: <text>": read as the
            # exception itself would be (see the module).
            error = answer[len("Error:"):].strip()
            if error == TIMED_OUT_TEXT or time.monotonic() - started >= self.answer_timeout_s:
                self._timeout(method, shown)
            if is_early_end(error):
                # The read ended before the limit (#426): the peer is gone, not slow.
                self.lost = error
                self._timeout(method, shown)
        return answer

    def _function(self, method: str) -> Callable[..., Any]:
        """The driver's method, or for a query of `LIBRARY_QUERIES` that the driver lacks, the call of the library."""
        function = getattr(self._driver, method, None)
        if function is None and method in LIBRARY_QUERIES:
            query = LIBRARY_QUERIES[method]
            return lambda *args: query(self._driver, *args)
        if function is None:
            raise AttributeError(f"The driver has no method {method}")
        return function

    def _timeout(self, method: str, shown: str) -> None:
        self.timed_out = True
        ended = MachineTimeout(self.answer_timeout_s, self.lost)
        log.warning("machine: %s(%s): %s", method, shown, ended.message)
        raise ended from None

    def _read(self, method: str, parse: Callable[[Any], Any]) -> Any:
        """A query and the reading of its answer; an answer that cannot be read is a `MachineError`."""
        answer = self._call(method)
        try:
            return parse(answer)
        except (TypeError, ValueError, IndexError) as e:
            log.warning("machine: %s() gave an answer that cannot be read: %r (%s)", method, answer, e)
            raise MachineError(f"{method} gave an answer that cannot be read: {answer!r}") from None

    # --- The connection ---

    def disconnect(self) -> None:
        self._call("disconnect")

    def is_alive(self) -> bool:
        """Sends nothing to the machine (a command would put SENTIO into remote mode), so it does not count as
        touching it: no `local_mode()` follows it (#426)."""
        alive = bool(self._call("is_alive", touch=False))
        self.alive_checked = alive
        return alive

    def local_mode(self) -> None:
        self._call("local_mode")

    # --- The project ---

    def open_project(self, name: str) -> None:
        self._call("open_project", name)

    def get_project(self) -> str:
        """The name of the project that SENTIO has open, as SENTIO gives it (spaces around it removed); `""` when it
        answers nothing. The shared SENTIO driver has no method for it: see `LIBRARY_QUERIES`."""
        return self._read("get_project", _text_answer)

    # --- Moves ---

    def move_chuck_xy(self, x: float, y: float, reference: str) -> tuple[float, float] | None:
        """`Zero` sets the position, `Relative` adds to it, `Center` is the center plus (x, y). Any other reference is
        a `ValueError` (the SENTIO driver would pass None to the library). Gives the position after the move."""
        if reference not in REFERENCES:
            raise ValueError(f"Unknown reference '{reference}' for an XY move (the references are {', '.join(REFERENCES)})")
        answer = self._call("move_chuck_xy", x, y, reference)
        if answer is None:
            return None
        return _pair(answer)

    def move_chuck_z(self, z: float) -> float | None:
        answer = self._call("move_chuck_z", z)
        return None if answer is None else float(answer)

    def move_chuck_center(self) -> None:
        self._call("move_chuck_center")

    def move_chuck_home(self) -> None:
        self._call("move_chuck_home")

    def move_chuck_offaxis_area(self) -> None:
        self._call("move_chuck_offaxis_area")

    def move_chuck_wide(self) -> None:
        self._call("move_chuck_wide")

    def go_to_contact(self) -> None:
        self._call("go_to_contact")

    def go_to_separation(self) -> None:
        self._call("go_to_separation")

    def go_to_die(self, col: int, row: int) -> None:
        self._call("go_to_die", col, row)

    # --- Vision ---

    def find_home(self) -> None:
        self._call("find_home")

    def auto_focus(self) -> float:
        """The focus height in µm."""
        return self._read("auto_focus", float)

    def align_wafer(self, col: int, row: int, subsite: int = 0) -> None:
        self._call("align_wafer", col, row, subsite)

    # --- PTPA and heights ---

    def run_ptpa(self) -> None:
        self._call("run_ptpa")

    def set_ptpa(self, enable: bool) -> None:
        self._call("set_ptpa", enable)

    def get_contact_height(self) -> float:
        return self._read("get_contact_height", float)

    def set_contact_height(self, height: float) -> None:
        self._call("set_contact_height", height)

    def set_overtravel(self, gap: float) -> None:
        self._call("set_overtravel", gap)

    def enable_overtravel(self, on: bool) -> None:
        self._call("enable_overtravel", on)

    def get_overtravel(self) -> tuple[bool, float]:
        """(active, gap in µm) of the overtravel of the wafer site, as SENTIO reports it, in this order: whether it is on
        (`get_overtravel_active`, a query of the library: the shared driver has no method for it, see
        `LIBRARY_QUERIES`), then the gap (the shared driver's `get_overtravel()`)."""
        active = self._read("get_overtravel_active", _boolean)
        gap = self._read("get_overtravel", float)
        return active, gap

    # --- Queries ---

    def get_chuck_xy(self) -> tuple[float, float]:
        """(x, y) in µm, `Zero` reference."""
        return self._read("get_chuck_xy", _pair)

    def get_chuck_z(self) -> float:
        """Z in µm, `Zero` reference."""
        return self._read("get_chuck_z", float)

    def get_chuck_position(self) -> str:
        """The Z hint as the SENTIO driver gives it: `In Contact`, `In Separation`, `In <value>`.

        Its answer `Error: <text>` is a `MachineError` with the text.
        """
        answer = self._call("get_chuck_position")
        text = str(answer).strip()
        if text.startswith("Error:"):
            reason = text[len("Error:"):].strip() or text
            log.warning("machine: get_chuck_position() answered %r", text)
            raise MachineError(reason)
        return text

    def get_current_working_area(self) -> str:
        """The work area, the first part of SENTIO's position hint: `Probing`, `OffAxisCamera`, ..."""
        return self._read("get_current_working_area", lambda answer: str(answer).strip())

    def get_current_index(self) -> tuple[int, int, int]:
        """(index, col, row) of the current die (SENTIO's text "index,col,row")."""
        return self._read("get_current_index", _index)

    def get_dies_number(self) -> int:
        """The number of dies (the first part of the text)."""
        return self._read("get_dies_number", lambda answer: int(str(answer).split(",")[0]))


def _text_answer(answer: Any) -> str:
    if not isinstance(answer, str):
        raise TypeError(f"not a text: {answer!r}")
    return answer.strip()


def _boolean(answer: Any) -> bool:
    if not isinstance(answer, bool):
        raise TypeError(f"not a boolean: {answer!r}")
    return answer


def _pair(answer: Any) -> tuple[float, float]:
    x, y = answer
    return float(x), float(y)


def _index(answer: Any) -> tuple[int, int, int]:
    parts = str(answer).split(",")
    return int(parts[0]), int(parts[1]), int(parts[2])


def _text(error: BaseException) -> str:
    return str(error) or type(error).__name__
