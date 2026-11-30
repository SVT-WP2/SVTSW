"""The connection to the machine: the only state of the tool (D10), with the lock that goes with it (D20).

One `Connection` per tool process (each mode makes one engine, and the engine makes one connection).

- `open(machine)`: the lock (not with --mock), the TCP check (2 s, sends nothing; 503), the driver (the shared
  `SentioProberImpl("<address>:<port>")`, or a link to the simulator with --mock), wrapped in the driver layer. A
  connection that is open already is closed after the new one is open, so that a failed reconnect keeps it
  (`WPAgent/drivers/WPFactory.py` lines 164-176). The lock follows: a reconnect to the machine it holds keeps it, in
  any spelling of its address (`wptool.lock.machine_key`); a reconnect to another machine takes the new lock first and
  releases the old one after the old connection is closed; a failed open releases a lock that it took for it.
- `close()`: `local_mode()`, then `disconnect()` (the order of `WPProberConnectionWatch.py` lines 147-153), then the
  lock is released. It never raises: an error is logged.
- `give_back()`: after every request (the engine's `on_finish`), `local_mode()` when the request touched the machine
  and the connection is still open (D16). A connection that the request closed was given back by `close()`. A
  connection where SENTIO did not answer in time, or where a read ended early (#426), is closed here (`close()`): a
  late answer would otherwise be read as the answer of the next command.
- `check_alive()` (#426): the alive check of the driver layer (`is_alive()`: it sends nothing and does not count as
  touching the machine), and the close of a dead connection, as after a timeout: the lock is released,
  `proberConnected` becomes false and `machine` stays. The engine runs it after a request that failed (`on_finish`,
  before `give_back()`), `ShowStatus` before and after it reads the facts.
- The wait for an answer of SENTIO has a limit, `ANSWER_TIMEOUT_S` (15 minutes: far above the 300 s that the library
  gives `wait_complete`, so it catches a SENTIO that is gone or frozen, never a slow command): the read timeout of the
  SENTIO driver's socket, set when the connection is made (`Machine.limit_answer_wait`). Then the request answers
  503 (`MachineTimeout`), or, when it was the read of the facts after the command, the facts carry the text.
- Data that SENTIO does not acknowledge ends the read after `UNACKNOWLEDGED_TIMEOUT_S` (30 s, `TCP_USER_TIMEOUT`, on
  Linux only, #426): a machine that vanished (a power cut, a pulled cable) is found within 30 s, not 15 minutes.
- With --mock, while the simulator is gone (`_Sim dropConnection`, #426), `open()` answers 503 "not reachable" where
  a real machine gets the TCP check.
- `atexit` closes a connection that is still open when the process ends: the last guard behind the modes' `finally`.
- An interrupt (Ctrl+C, a signal) in the middle of `open()` leaves nothing behind: a driver that is not the
  connection's yet is given back and disconnected, a lock taken for it released.

The test seam: with WPTOOL_TESTING=1 and WPTOOL_TEST_MACHINE=sim-over-tcp, `open()` works as for a real machine (the
lock, the TCP check, the address in the state) but wraps the simulator instead of `SentioProberImpl`. Without
WPTOOL_TESTING=1 the variable is ignored.
"""

from __future__ import annotations

import atexit
import logging
import os
import socket
from typing import Any, Callable

from wptool.config import Config, MachineConfig
from wptool.driver import Machine
from wptool.lock import MachineLock
from wptool.replies import ToolError, bad_request, failed, unavailable
from wptool.simulator import SimulatedProber
from wptool.state import ToolState

log = logging.getLogger("wptool.connection")

MOCK_MACHINE = MachineConfig(address="mock", port=0)
TCP_CHECK_TIMEOUT_S = 2.0
# The longest wait for an answer of SENTIO (see the module). The run on WPMIT checks it.
ANSWER_TIMEOUT_S = 900.0
# The longest time that SENTIO may leave data unacknowledged, on Linux (TCP_USER_TIMEOUT, see the module, #426).
UNACKNOWLEDGED_TIMEOUT_S = 30.0
NOT_CONNECTED = "Not connected to a machine: run Initialize first"
INSTALL_TEXT = (
    "The shared package svt-wp-core with its extra sentio is not installed ({error}): "
    "in WPTool/, run pip install -r requirements.txt (it installs ../Shared/svt-wp-core[sentio] by its path)"
)


def where(machine: MachineConfig) -> str:
    return f"{machine.address}:{machine.port}"


def is_reachable(address: str, port: int, timeout: float = TCP_CHECK_TIMEOUT_S) -> bool:
    """A TCP connect that sends nothing (`WPProberConnectionWatch.py` lines 160-169)."""
    try:
        with socket.create_connection((address, port), timeout=timeout):
            return True
    except (OSError, ValueError, OverflowError):
        return False


def simulated_over_tcp() -> bool:
    """The test seam: a real address, the simulator behind it."""
    return os.environ.get("WPTOOL_TESTING") == "1" and os.environ.get("WPTOOL_TEST_MACHINE") == "sim-over-tcp"


def sentio_driver(address: str) -> Any:
    """The shared SENTIO driver, connected to "<address>:<port>". It is imported only here (D18)."""
    try:
        from svt_wp_core.drivers.WPSentioProber import SentioProberImpl
    except ImportError as e:
        raise failed(INSTALL_TEXT.format(error=e)) from None
    return SentioProberImpl(address)


def resolve_machine(config: Config, address: str | None, port: int | None) -> MachineConfig:
    """The machine of Initialize: each of address and port from the parameter, else from the config `machine`.

    With --mock it is the simulator, and address and port are not needed. Raises `ToolError` 400.
    """
    if config.mock:
        return MOCK_MACHINE
    if address is not None:
        address = address.strip()
        if not address:
            raise bad_request("The parameter address must not be empty")
    if address is None and config.machine is not None:
        address = config.machine.address
    if port is None and config.machine is not None:
        port = config.machine.port
    if address is None and port is None:
        raise bad_request(
            "No machine address and port: give the parameters address and port, or the config keys machine.address "
            "and machine.port (or start the tool with --mock)"
        )
    if address is None:
        raise bad_request("No machine address: give the parameter address, or the config key machine.address")
    if port is None:
        raise bad_request("No machine port: give the parameter port, or the config key machine.port")
    return MachineConfig(address=address, port=port)


class Connection:
    def __init__(self, config: Config, state: ToolState, driver_factory: Callable[[str], Any] = sentio_driver):
        self.config = config
        self.state = state
        self._driver_factory = driver_factory
        self._machine: Machine | None = None
        self._target: MachineConfig | None = None
        self._lock: MachineLock | None = None
        # The old connection of a reconnect, and its lock when it is another one, until they are closed.
        self._retired: tuple[Machine | None, MachineLock | None] | None = None
        self._simulator: SimulatedProber | None = None

    def __repr__(self) -> str:
        return f"Connection({self.where or 'not connected'})"

    @property
    def simulator(self) -> SimulatedProber:
        """The simulator of this tool process: made at the first use, then the same for every connection."""
        if self._simulator is None:
            self._simulator = SimulatedProber()
        return self._simulator

    @property
    def is_open(self) -> bool:
        return self._machine is not None

    @property
    def machine(self) -> Machine | None:
        """The driver layer of the open connection, or None."""
        return self._machine

    @property
    def target(self) -> MachineConfig | None:
        """The machine of the open connection, or None."""
        return self._target if self._machine is not None else None

    @property
    def where(self) -> str | None:
        return self._machine.where if self._machine is not None else None

    @property
    def lock(self) -> MachineLock | None:
        return self._lock

    def require(self) -> Machine:
        """The driver layer, or 503 without a connection."""
        if self._machine is None:
            raise unavailable(NOT_CONNECTED)
        return self._machine

    def open(self, target: MachineConfig) -> Machine:
        """Connect to `target` (the simulator with --mock). Raises `ToolError`: 409 locked, 503 not reachable,
        500 a failed connect. On a failure nothing changes: an open connection stays as it was."""
        mock = self.config.mock
        if mock:
            target = MOCK_MACHINE
        text = where(target)
        # The last guard first (registered once): a close at exit with nothing open does nothing.
        atexit.unregister(self.close)
        atexit.register(self.close)
        new_lock: MachineLock | None = None
        driver: Any = None
        machine: Machine | None = None
        old_machine, old_lock = self._machine, self._lock
        try:
            if not mock and not (old_lock is not None and old_lock.held and old_lock.is_for(target.address, target.port)):
                new_lock = MachineLock.acquire(target.address, target.port)
            # The TCP check; with --mock, in its place, the simulator that went away (_Sim dropConnection, #426).
            reachable = not self.simulator.gone if mock else is_reachable(target.address, target.port)
            if not reachable:
                raise unavailable(f"The machine at {text} is not reachable")
            driver = self._new_driver(text, simulated=mock or simulated_over_tcp())
            machine = Machine(driver, text)
            machine.limit_answer_wait(ANSWER_TIMEOUT_S, UNACKNOWLEDGED_TIMEOUT_S)
            # One statement: from here on the new machine and its lock are the connection's, and the old connection
            # (and its lock, when it is another one) waits in _retired until it is closed; close() closes it too.
            self._machine, self._target, self._lock, self._retired = (
                machine, target, new_lock or old_lock, (old_machine, old_lock if new_lock is not None else None),
            )
        except BaseException:
            # A failed open, or Ctrl+C or a signal in the middle of it: the old connection stays as it was, and nothing
            # of the new one is left behind (SentioProberImpl has sent *RCS 1 already).
            if driver is not None and (machine is None or self._machine is not machine):
                self._give_back_and_disconnect(machine if machine is not None else Machine(driver, text))
            if new_lock is not None and self._lock is not new_lock:
                new_lock.release()
            raise
        # The new connection is open: now the old one is given back and closed, and its lock released.
        self._close_retired()
        self.state.machine = {"address": target.address, "port": target.port}
        self.state.proberConnected = True
        log.info("Connected to %s", text)
        return machine

    def _new_driver(self, text: str, simulated: bool) -> Any:
        if simulated:
            return self.simulator.link()
        try:
            return self._driver_factory(text)
        except ToolError:
            raise
        except Exception as e:
            log.warning("Failed to connect to %s", text, exc_info=True)
            raise failed(f"Failed to connect: {str(e) or type(e).__name__}") from None

    def _close_retired(self) -> None:
        """Give back and close the old connection of a reconnect, and release its lock. Safe to run again: close() runs
        it when a reconnect was cut off (Ctrl+C, a signal) before it was done."""
        retired = self._retired
        if retired is None:
            return
        old_machine, old_lock = retired
        try:
            if old_machine is not None:
                self._give_back_and_disconnect(old_machine)
        finally:
            if old_lock is not None:
                old_lock.release()
        # Only when the close ran to its end; cut off, close() runs it again (disconnect and release are safe twice).
        self._retired = None
        if old_machine is not None:
            log.info("Connection to %s closed", old_machine.where)

    def close(self) -> bool:
        """`local_mode()`, then `disconnect()`, then the lock is released. Never raises. True when there was a
        connection. The machine stays known in the state; `proberConnected` becomes false."""
        self._close_retired()
        machine, lock = self._machine, self._lock
        if machine is None:
            return False
        try:
            self._give_back_and_disconnect(machine)
        finally:
            self._machine = None
            self._target = None
            self._lock = None
            if lock is not None:
                lock.release()
            self.state.proberConnected = False
            atexit.unregister(self.close)
            log.info("Connection to %s closed", machine.where)
        return True

    def start_request(self) -> None:
        """The start of a request: nothing touched the machine yet, nothing checked it yet."""
        if self._machine is not None:
            self._machine.touched = False
            self._machine.alive_checked = False

    def check_alive(self) -> bool:
        """The alive check of the open connection (#426): `is_alive()` of the driver layer, which sends nothing and does
        not count as touching the machine. A dead connection is closed as after a timeout: `*LOCAL` (it waits for no
        answer), the close, the lock released; `proberConnected` becomes false, `machine` stays. A connection where
        SENTIO did not answer in time is closed too, without a check. True when a connection is open and alive.

        Never raises an `Exception` (the driver layer logs an error of the check, and the connection counts as dead).
        """
        machine = self._machine
        if machine is None:
            return False
        if machine.timed_out:
            self._close_ended(machine)
            return False
        try:
            if machine.is_alive():
                return True
        except Exception:
            pass
        log.warning("The connection to %s was lost: it is closed. The next request needs Initialize", machine.where)
        self.close()
        return False

    def give_back(self) -> None:
        """The end of a request: `local_mode()` as its last call when it touched the open connection (D16).

        An error of `local_mode()` is logged by the driver layer, not raised."""
        machine = self._machine
        if machine is None:
            return
        if machine.timed_out:
            self._close_ended(machine)
            return
        if not machine.touched:
            return
        try:
            machine.local_mode()
        except Exception:
            pass
        finally:
            machine.touched = False

    def _close_ended(self, machine: Machine) -> None:
        """SENTIO did not answer in time, or a read ended early (#426): *LOCAL (it waits for no answer), the close, and
        the next request starts with Initialize. A late answer is never read as the answer of another command."""
        if machine.lost is not None:
            log.warning("The connection to SENTIO at %s was lost (%s): the connection is closed", machine.where, machine.lost)
        else:
            log.warning("SENTIO at %s did not answer within %g s: the connection is closed", machine.where, machine.answer_timeout_s)
        self.close()

    @staticmethod
    def _give_back_and_disconnect(machine: Machine) -> None:
        # The driver layer logs every error. disconnect() runs also when local_mode() is cut off (a signal).
        try:
            try:
                machine.local_mode()
            except Exception:
                pass
        finally:
            try:
                machine.disconnect()
            except Exception:
                pass
