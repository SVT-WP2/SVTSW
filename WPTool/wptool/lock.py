"""One `wptool` per machine on this computer (D20): a lock file per machine, with the lock of the operating system.

The lock goes away by itself when the process ends, also when it is killed. It does not see WPAgent, nor a tool on
another computer (D20).

- The file: `wptool-<address>-<port>.lock` in a folder shared by all users of the computer: `%ProgramData%\\wptool\\`
  on Windows, `/tmp/wptool/` on Linux (made with mode 0o1777). In the address, every character other than a letter, a
  digit, `.` and `-` becomes `_` (an IPv6 address has `:`), and letters are made small (host names have no case, and
  the files of Windows have none either).
- On Windows a new file gets the rights of its folder, and in `%ProgramData%` only its maker may write it. So when the
  tool makes the folder, it gives the built-in group Users the right to change it and everything in it:
  `icacls <folder> /grant *S-1-5-32-545:(OI)(CI)M` (the SID, so that it works in every language of Windows). A
  failure of `icacls` is a warning in the log. A lock file that still cannot be opened for writing (it was made by
  another user without those rights) is refused with a text that says so: an administrator can delete it.
- It is opened with `os.open(..., os.O_RDWR | os.O_CREAT, 0o666)`, never with "w", which would empty the file of the
  holder. It is first opened without `O_CREAT`: Linux refuses `O_CREAT` on a file of another user in a shared folder
  with the sticky bit (fs.protected_regular), even when the mode allows it. On Windows also with `O_BINARY`.
- The lock is taken without waiting: `fcntl.flock(fd, LOCK_EX | LOCK_NB)` on Linux, `msvcrt.locking(fd, LK_NBLCK, 1)`
  on byte 0 on Windows. Then the process id is written from byte 1 on, so that another process can read it while
  byte 0 is locked (Windows locks are mandatory).
- The file stays when the lock is released: removing it would let two processes lock two different files.

For the tests, with WPTOOL_TESTING=1, WPTOOL_TEST_LOCK_DIR names another folder (so that tests leave nothing in the
shared folder). Without WPTOOL_TESTING=1 it is ignored.
"""

from __future__ import annotations

import errno
import logging
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from wptool.replies import conflict, failed

log = logging.getLogger("wptool.lock")

WINDOWS = sys.platform == "win32"
if WINDOWS:
    import msvcrt
else:
    import fcntl

# The errors of a lock that another process holds.
HELD = {errno.EACCES, errno.EAGAIN, errno.EWOULDBLOCK, errno.EDEADLK}
# The built-in group Users of Windows (S-1-5-32-545), modify rights, inherited by the files (OI) and folders (CI).
USERS_MODIFY = "*S-1-5-32-545:(OI)(CI)M"
OTHER_USER_TEXT = (
    "Failed to connect: the lock file {path} was made by another user, without write rights for all users of this "
    "computer. An administrator can delete it; the next Initialize makes it again"
)


def grant_users_command(folder: Path) -> list[str]:
    return ["icacls", str(folder), "/grant", USERS_MODIFY]


def lock_dir() -> Path:
    """The folder of the lock files, shared by all users of the computer."""
    if os.environ.get("WPTOOL_TESTING") == "1" and os.environ.get("WPTOOL_TEST_LOCK_DIR"):
        return Path(os.environ["WPTOOL_TEST_LOCK_DIR"])
    if WINDOWS:
        return Path(os.environ.get("ProgramData") or r"C:\ProgramData") / "wptool"
    return Path("/tmp/wptool")


def lock_name(address: str, port: int) -> str:
    """`wptool-<address>-<port>.lock`, with every character of the address other than a letter, a digit, `.` and `-`
    made `_`."""
    return f"wptool-{re.sub(r'[^a-z0-9.-]', '_', address.lower())}-{int(port)}.lock"


def lock_path(address: str, port: int) -> Path:
    return lock_dir() / lock_name(address, port)


class MachineLock:
    """The lock of one machine, held from `acquire()` until `release()` or the end of the process."""

    def __init__(self, address: str, port: int, path: Path, fd: int):
        self.address = address
        self.port = port
        self.path = path
        self._fd: int | None = fd

    def __repr__(self) -> str:
        return f"MachineLock({self.path}, held={self.held})"

    @property
    def held(self) -> bool:
        return self._fd is not None

    def is_for(self, address: str, port: int) -> bool:
        return lock_name(self.address, self.port) == lock_name(address, port)

    @classmethod
    def acquire(cls, address: str, port: int) -> MachineLock:
        """Take the lock of the machine, without waiting.

        Raises `ToolError` 409 when another process holds it, 500 when the file cannot be opened.
        """
        folder = lock_dir()
        path = folder / lock_name(address, port)
        try:
            _make_folder(folder)
        except OSError as e:
            raise failed(f"Failed to connect: cannot make the folder of the lock files {folder}: {e.strerror or e}") from None
        try:
            fd = _open(path)
        except PermissionError:
            log.warning("The lock file %s cannot be opened for writing: it was made by another user", path)
            raise failed(OTHER_USER_TEXT.format(path=path)) from None
        except OSError as e:
            raise failed(f"Failed to connect: cannot open the lock file {path}: {e.strerror or e}") from None
        locked = False
        try:
            try:
                _lock(fd)
                locked = True
            except OSError as e:
                if e.errno in HELD:
                    holder = read_holder(path)
                    raise conflict(f"The machine at {address}:{port} is used by another wptool (process {holder})") from None
                raise failed(f"Failed to connect: cannot lock the file {path}: {e.strerror or e}") from None
            try:
                _write_pid(fd)
            except OSError as e:
                # The lock holds without the process id; another process then reads "unknown".
                log.warning("Cannot write the process id into %s: %s", path, e)
            log.debug("Lock taken: %s", path)
            held = cls(address, port, path, fd)
            return held
        except BaseException:
            # Refused, or Ctrl+C or a signal before the lock is handed over. Unlock first: for a file closed with a lock
            # on it, Windows documents that it frees the lock in a time that "depends upon available system resources"
            # (LockFileEx), and the next Initialize of this process could find it held.
            try:
                if locked:
                    _unlock(fd)
            except OSError:
                pass
            finally:
                os.close(fd)
            raise

    def release(self) -> None:
        """Release the lock and close the file. Never raises; safe to call twice."""
        fd, self._fd = self._fd, None
        if fd is None:
            return
        try:
            _unlock(fd)
        except OSError as e:
            log.warning("Cannot release the lock %s: %s", self.path, e)
        finally:
            try:
                os.close(fd)
            except OSError:
                pass
        log.debug("Lock released: %s", self.path)


def read_holder(path: Path) -> str:
    """The process id that the holder wrote from byte 1 on, or "unknown"."""
    try:
        with open(path, "rb") as file:
            file.seek(1)
            data = file.read(32)
    except OSError:
        return "unknown"
    text = data.split(b"\n")[0].strip(b"\0 \r\t").decode("ascii", "replace")
    return text if text.isdigit() else "unknown"


def _make_folder(folder: Path) -> None:
    """Make the folder of the lock files, open to every user of the computer. A folder that exists is left as it is."""
    if folder.is_dir():
        return
    try:
        folder.mkdir(parents=True)
    except FileExistsError:
        return  # another process made it at the same moment, and opens it to the users
    if WINDOWS:
        _grant_users(folder)
    else:
        try:
            # Every user may make a lock file, and only remove their own (the sticky bit, as /tmp).
            os.chmod(folder, 0o1777)
        except OSError as e:
            log.warning("Cannot open the folder %s to every user: %s", folder, e)


# subprocess.run, through a name that the tests can replace.
_run = subprocess.run


def _grant_users(folder: Path) -> None:
    """Windows: the group Users may change the folder and everything in it. A failure is a warning, not an error.

    The output of icacls goes into a temporary file, not a pipe, and there is no timeout: so subprocess starts no helper
    thread (whose `threading.Event` a signal can break), and no read waits for the end of a pipe. Ctrl+C in the middle
    of subprocess can leave a copy of a pipe's handle open, and the read of the pipe then never ends
    (tests/interrupt_connection.py found it).
    """
    command = grant_users_command(folder)
    try:
        with tempfile.TemporaryFile() as output:
            result = _run(command, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT, check=False)
            output.seek(0)
            text = _decode(output.read())
    except OSError as e:
        log.warning("Cannot give the users of this computer the right to change %s (%s): %s", folder, " ".join(command), e)
        return
    if result.returncode != 0:
        log.warning(
            "Cannot give the users of this computer the right to change %s: %s ended with %s: %s",
            folder, " ".join(command), result.returncode, text,
        )
    else:
        log.debug("The users of this computer may change %s (%s)", folder, " ".join(command))


def _decode(output: bytes | None) -> str:
    """The output of a Windows program (the OEM code page), for the log."""
    if not output:
        return ""
    try:
        return output.decode("oem", "replace").strip()
    except LookupError:
        return output.decode("utf-8", "replace").strip()


def _open(path: Path) -> int:
    # O_BINARY on Windows: os.open is in text mode there by default, and would write "\n" as "\r\n".
    binary = getattr(os, "O_BINARY", 0)
    try:
        return os.open(path, os.O_RDWR | binary)
    except FileNotFoundError:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | binary, 0o666)
        if not WINDOWS:
            try:
                # The umask took the write right of the others away: give it back, so that another user can lock it.
                os.fchmod(fd, 0o666)
            except OSError:
                pass
        return fd


def _lock(fd: int) -> None:
    if WINDOWS:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
    else:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)


def _unlock(fd: int) -> None:
    if WINDOWS:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)


def _write_pid(fd: int) -> None:
    data = f"{os.getpid()}\n".encode("ascii")
    os.lseek(fd, 1, os.SEEK_SET)
    os.write(fd, data)
    os.ftruncate(fd, 1 + len(data))
