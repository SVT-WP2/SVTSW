"""One `wptool` per machine on this computer (D20): a lock file per machine, with the lock of the operating system.

The lock goes away by itself when the process ends, also when it is killed. It does not see WPAgent, nor a tool on
another computer (D20).

- The file: `wptool-<address>-<port>.lock` in a folder shared by all users of the computer: `%ProgramData%\\wptool\\`
  on Windows, `/tmp/wptool/` on Linux (made with mode 0o1777). `<address>` is the IPv4 address that the address of
  the request resolves to (`machine_key`): the SENTIO library connects over IPv4, so a host name, its full name,
  `localhost` and the address of one machine are one lock (the review of #423). A name that does not resolve is kept
  as it is written. In it, every character other than a letter, a digit, `.` and `-` becomes `_` (an IPv6 address has
  `:`), and letters are made small (host names have no case, and the files of Windows have none either).
- `WPTOOL_LOCK_DIR` names another folder, with its full path, on any system: for a computer where the tools do not
  see one folder by themselves. A server whose agents run in containers is one: every container has its own
  `/tmp/wptool`, so the containers mount one folder of the host there, and a tool that is started on the host itself
  names that folder with the variable. The tool never makes a folder that the variable names, and refuses one that
  is not there, is not a full path, or is a link (500): a wrong value would otherwise give a new, empty folder, where
  the tool locks alone. An empty value counts as not set.
- The folder and the file must be what they seem (the review of #423): in a folder that every user may write, another
  user could put a link in the place of a lock file, and the tool would write its process id into a file of the user
  who runs it and cut that file short. So a folder that is a symbolic link or a junction is refused, the file is
  opened with `O_NOFOLLOW` (Linux; on Windows a link to a file that is not there is not followed to make it), and
  before anything is written the open file must be a plain file with one name, the one in the folder
  (`_check_file`). Refused: 500 with a text that says so; an administrator can delete the link.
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
import socket
import stat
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
# The errors of an open with O_NOFOLLOW of a symbolic link: ELOOP (Linux), EMLINK (FreeBSD).
LINKED = {errno.ELOOP, errno.EMLINK}
# The built-in group Users of Windows (S-1-5-32-545), modify rights, inherited by the files (OI) and folders (CI).
USERS_MODIFY = "*S-1-5-32-545:(OI)(CI)M"
OTHER_USER_TEXT = (
    "Failed to connect: the lock file {path} was made by another user, without write rights for all users of this "
    "computer. An administrator can delete it; the next Initialize makes it again"
)
NOT_A_LOCK_FILE_TEXT = (
    "Failed to connect: the lock file {path} is not a plain file of its own (a link to another file, or not a file), "
    "so the tool writes nothing into it. An administrator can delete it; the next Initialize makes it again"
)
LINKED_FOLDER_TEXT = (
    "Failed to connect: the folder of the lock files {folder} is a link to another folder, so the tool writes nothing "
    "into it. An administrator can delete the link; the next Initialize makes the folder"
)
# The variable that names the folder of the lock files, for a computer where the tools do not see one folder by
# themselves (see the module).
LOCK_DIR_VARIABLE = "WPTOOL_LOCK_DIR"
NAMED_FOLDER_NOT_FULL_TEXT = (
    "Failed to connect: WPTOOL_LOCK_DIR names the folder of the lock files as {folder}, which is not a full path. "
    "Give the full path, the same for every tool of this computer that uses the machine"
)
NAMED_FOLDER_LINKED_TEXT = (
    "Failed to connect: the folder of the lock files {folder}, named by WPTOOL_LOCK_DIR, is a link to another folder, "
    "so the tool writes nothing into it. Name the folder itself"
)
NAMED_FOLDER_MISSING_TEXT = (
    "Failed to connect: the folder of the lock files {folder}, named by WPTOOL_LOCK_DIR, is not there, and the tool "
    "does not make a folder that is named for it. An administrator makes it once, open to every user of this computer "
    "(on Linux with the mode 1777)"
)

# socket.getaddrinfo, through a name that the tests can replace.
_getaddrinfo = socket.getaddrinfo


def grant_users_command(folder: Path) -> list[str]:
    return ["icacls", str(folder), "/grant", USERS_MODIFY]


def _test_lock_dir() -> Path | None:
    """The folder of the tests (WPTOOL_TEST_LOCK_DIR, read only with WPTOOL_TESTING=1), or None."""
    if os.environ.get("WPTOOL_TESTING") == "1" and os.environ.get("WPTOOL_TEST_LOCK_DIR"):
        return Path(os.environ["WPTOOL_TEST_LOCK_DIR"])
    return None


def named_lock_dir() -> Path | None:
    """The folder that WPTOOL_LOCK_DIR names, or None: not set, empty, or the folder of the tests takes its place."""
    if _test_lock_dir() is not None:
        return None
    value = os.environ.get(LOCK_DIR_VARIABLE)
    return Path(value) if value else None


def lock_dir() -> Path:
    """The folder of the lock files, shared by all users of the computer: the one that WPTOOL_LOCK_DIR names, else the
    one of the system."""
    test = _test_lock_dir()
    if test is not None:
        return test
    named = named_lock_dir()
    if named is not None:
        return named
    if WINDOWS:
        return Path(os.environ.get("ProgramData") or r"C:\ProgramData") / "wptool"
    return Path("/tmp/wptool")


def machine_key(address: str, port: int) -> str:
    """The address that names the lock of a machine: the IPv4 address that `address` resolves to.

    The SENTIO library connects over IPv4 only (`CommunicatorTcpIp`: `AF_INET`), so a host name, its full name,
    `localhost` and the address of one machine all reach the one SENTIO, and must take the one lock (D20). A name with
    several IPv4 addresses gives the lowest, so that every process picks the same one. A name that does not resolve,
    and an IPv6 address (which the library cannot use), is kept as it is written: the TCP check of Initialize then
    refuses it.
    """
    try:
        found = {info[4][0] for info in _getaddrinfo(address, port, socket.AF_INET, socket.SOCK_STREAM)}
    except (OSError, UnicodeError, ValueError, OverflowError) as e:
        log.debug("The address %s does not resolve to an IPv4 address (%s): its lock is named as it is written", address, e)
        return address
    if not found:
        return address
    return min(found, key=socket.inet_aton)


def lock_name(address: str, port: int) -> str:
    """`wptool-<address>-<port>.lock`, with every character of the address other than a letter, a digit, `.` and `-`
    made `_`. `address` is the key of the machine (`machine_key`): this function does not resolve it."""
    return f"wptool-{re.sub(r'[^a-z0-9.-]', '_', address.lower())}-{int(port)}.lock"


def lock_path(address: str, port: int) -> Path:
    return lock_dir() / lock_name(machine_key(address, port), port)


class MachineLock:
    """The lock of one machine, held from `acquire()` until `release()` or the end of the process."""

    def __init__(self, address: str, port: int, path: Path, fd: int, key: str | None = None):
        self.address = address  # as the request wrote it
        self.port = port
        self.key = address if key is None else key  # the address that names the file (machine_key)
        self.path = path
        self._fd: int | None = fd

    def __repr__(self) -> str:
        return f"MachineLock({self.path}, held={self.held})"

    @property
    def held(self) -> bool:
        return self._fd is not None

    def is_for(self, address: str, port: int) -> bool:
        """True when `address`:`port` is the machine of this lock, in any spelling of its address."""
        return lock_name(self.key, self.port) == lock_name(machine_key(address, port), port)

    @classmethod
    def acquire(cls, address: str, port: int) -> MachineLock:
        """Take the lock of the machine, without waiting.

        Raises `ToolError` 409 when another process holds it, 500 when the file cannot be opened or is not a plain
        file of its own.
        """
        folder = lock_dir()
        key = machine_key(address, port)
        path = folder / lock_name(key, port)
        try:
            if named_lock_dir() is not None:
                _check_named_folder(folder)
            else:
                _make_folder(folder)
        except OSError as e:
            raise failed(f"Failed to connect: cannot make the folder of the lock files {folder}: {e.strerror or e}") from None
        try:
            fd = _open(path)
        except PermissionError:
            log.warning("The lock file %s cannot be opened for writing: it was made by another user", path)
            raise failed(OTHER_USER_TEXT.format(path=path)) from None
        except OSError as e:
            if e.errno in LINKED:
                log.warning("The lock file %s is a symbolic link: refused", path)
                raise failed(NOT_A_LOCK_FILE_TEXT.format(path=path)) from None
            raise failed(f"Failed to connect: cannot open the lock file {path}: {e.strerror or e}") from None
        locked = False
        try:
            # Before anything is written into it: the file of that name, and of no other.
            _check_file(fd, path)
            try:
                _lock(fd)
                locked = True
            except OSError as e:
                if e.errno in HELD:
                    holder = read_holder(path)
                    machine = f"{address}:{port}" if key == address else f"{address}:{port} ({key})"
                    raise conflict(f"The machine at {machine} is used by another wptool (process {holder})") from None
                raise failed(f"Failed to connect: cannot lock the file {path}: {e.strerror or e}") from None
            try:
                _write_pid(fd)
            except OSError as e:
                # The lock holds without the process id; another process then reads "unknown".
                log.warning("Cannot write the process id into %s: %s", path, e)
            log.debug("Lock taken: %s", path)
            held = cls(address, port, path, fd, key)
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
    """Make the folder of the lock files, open to every user of the computer. A folder that exists is left as it is.

    A symbolic link or a junction in its place is refused (`ToolError` 500): another user may have made it, and the
    lock files would be written in the folder it points to."""
    if os.path.islink(folder) or os.path.isjunction(folder):
        log.warning("The folder of the lock files %s is a link: refused", folder)
        raise failed(LINKED_FOLDER_TEXT.format(folder=folder))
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


def _check_named_folder(folder: Path) -> None:
    """The folder that WPTOOL_LOCK_DIR names: a full path, there already, and no link. The tool never makes it: with a
    wrong value it would make a new, empty folder and lock there alone, and every other tool of the computer would
    find the machine free. Raises `ToolError` 500 before anything is written."""
    if not folder.is_absolute():
        log.warning("%s names the folder of the lock files as %s, not a full path: refused", LOCK_DIR_VARIABLE, folder)
        raise failed(NAMED_FOLDER_NOT_FULL_TEXT.format(folder=folder))
    if os.path.islink(folder) or os.path.isjunction(folder):
        log.warning("The folder of the lock files %s (%s) is a link: refused", folder, LOCK_DIR_VARIABLE)
        raise failed(NAMED_FOLDER_LINKED_TEXT.format(folder=folder))
    if not folder.is_dir():
        log.warning("The folder of the lock files %s (%s) is not there: refused", folder, LOCK_DIR_VARIABLE)
        raise failed(NAMED_FOLDER_MISSING_TEXT.format(folder=folder))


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
    # O_NOFOLLOW (Linux): a symbolic link in the place of the lock file is not followed, the open fails with ELOOP.
    flags = os.O_RDWR | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        return os.open(path, flags)
    except FileNotFoundError:
        if os.path.islink(path):
            # Windows has no O_NOFOLLOW: a symbolic link to a file that is not there is not followed to make that file.
            raise OSError(errno.ELOOP, "the lock file is a symbolic link", str(path)) from None
        fd = os.open(path, flags | os.O_CREAT, 0o666)
        if not WINDOWS:
            try:
                # The umask took the write right of the others away: give it back, so that another user can lock it.
                os.fchmod(fd, 0o666)
            except OSError:
                pass
        return fd


def _check_file(fd: int, path: Path) -> None:
    """The open lock file is the plain file of that name in the folder, and has no other name: not a symbolic link to
    a file elsewhere, not a hard link that gives a file of somebody a second name here, not a device or a pipe.
    Raises `ToolError` 500 before anything is written into it. Only C calls (`os.fstat`, `os.lstat`, `stat.S_IS*`)."""
    opened = os.fstat(fd)
    try:
        named = os.lstat(path)
    except OSError:
        named = None  # removed or renamed since the open: the open file is not the one of that name
    if (
        not stat.S_ISREG(opened.st_mode)
        or opened.st_nlink != 1
        or named is None
        or stat.S_ISLNK(named.st_mode)
        or (named.st_dev, named.st_ino) != (opened.st_dev, opened.st_ino)
    ):
        log.warning("The lock file %s is not a plain file of its own: refused", path)
        raise failed(NOT_A_LOCK_FILE_TEXT.format(path=path))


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
