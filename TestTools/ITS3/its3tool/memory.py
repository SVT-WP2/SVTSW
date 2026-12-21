"""The memory of the tool between two tests: which firmware it loaded into the FPGA of the setup (D11 of #472).

The memory is one file, `<stateDir>/fpga.json` of the local file, written by the tool after a load that worked:

```json
{"firmware": "mosaix_test_system-v2.15.0.bit", "size": 123, "ctimeNs": 1766224800000000000,
 "programSetup": "prober_mit", "noSpi": true, "bootId": "<the boot id of the computer>",
 "loadedAt": "2026-12-20T10:00:00Z"}
```

`ctimeNs` is the change time (ctime) of the firmware file: it changes when the file is written, replaced, or copied
with its modification time kept. The tool loads a firmware when the memory is missing or cannot be read, when one of
the values but `loadedAt` differs from what the test needs now (another file, a file that changed, another
`programSetup` or `noSpi`, a restart of the computer: another boot id), or when the setup configuration says
`fpga.alwaysProgram`. **The memory is deleted before a load and written after a load that worked**, so a load that
failed or was cut leaves "not known". **It is also deleted before the safe state command runs** (`safe_state.py`): the
safe state may switch the test system or the FPGA board off.

**It is a shortcut that is safe to lose, and it can be wrong.** It knows only the loads of this tool. It does not know
of a firmware that another program (today's script on the same computer) or a person loaded, or of a power cycle of
the test system without a restart of the computer. The two ways out: `fpga.alwaysProgram: true` in the setup
configuration, or delete `fpga.json`. Without `stateDir` the tool has no memory, and loads the firmware in every test.

It is read only when it is a regular file of at most `MEMORY_MAX` bytes (not through a link, never blocking on a
FIFO), and any failure to read or parse it is "not known": a memory that cannot be read never fails a test.

The file is written whole or not at all: a new file in the same folder, written and flushed to the disk, then renamed
over the old one. A memory that cannot be written is a WARNING, never a failure of a test whose load worked: the next
test loads again.
"""

from __future__ import annotations

import errno
import json
import logging
import os
import stat
import tempfile
import time
from pathlib import Path

from its3tool.documents import FpgaPlan
from its3tool.outcome import StepFailed

MEMORY_FILE = "fpga.json"
# The boot id of Linux: another value after every start of the computer.
BOOT_ID_FILE = "/proc/sys/kernel/random/boot_id"
# The values that must be the same for the tool to skip a load. loadedAt is for people.
COMPARED = ("firmware", "size", "ctimeNs", "programSetup", "noSpi", "bootId")
# A real memory is under 1 KiB: a larger file is not one.
MEMORY_MAX = 4096


def boot_id() -> str | None:
    """The boot id of the computer, or None when it cannot be read."""
    try:
        text = Path(BOOT_ID_FILE).read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        return None
    return text or None


class FpgaMemory:
    """The memory of one test: `<stateDir>/fpga.json`, or none without `stateDir`."""

    def __init__(self, state_dir: Path | None, log: logging.Logger):
        self.path = None if state_dir is None else state_dir / MEMORY_FILE
        self.log = log

    def wanted(self, firmware_dir: Path, file: str, fpga: FpgaPlan) -> dict | None:
        """What the memory must say for `file` to count as loaded now, and what it says after a load of it; None when the
        tool can have no memory of it: no `stateDir`, no boot id, or a firmware file that cannot be read."""
        if self.path is None:
            return None
        boot = boot_id()
        if boot is None:
            self.log.info("The boot id of the computer (%s) cannot be read: the tool has no memory of the FPGA", BOOT_ID_FILE)
            return None
        try:
            found = os.stat(firmware_dir / file)
        except OSError:
            return None  # program_mts.py says what is wrong with it
        return {"firmware": file, "size": found.st_size, "ctimeNs": found.st_ctime_ns, "programSetup": fpga.program_setup,
                "noSpi": fpga.no_spi, "bootId": boot}

    def says(self, wanted: dict | None) -> bool:
        """True when the memory says that the firmware of `wanted` is loaded, with the same values."""
        if wanted is None:
            return False
        memory = self.read()
        if memory is None:
            return False
        # The same type too: a memory edited by hand with 1 for true is not the same.
        return all(type(memory.get(key)) is type(wanted[key]) and memory.get(key) == wanted[key] for key in COMPARED)

    def read(self) -> dict | None:
        """The memory, or None when there is none or it cannot be read (the tool does not know what is loaded). Never
        raises an `Exception`."""
        if self.path is None:
            return None
        try:
            memory = json.loads(_read_regular_file(self.path, MEMORY_MAX).decode("utf-8"))
            if not isinstance(memory, dict):
                raise ValueError("it is not a JSON object")
        except (FileNotFoundError, NotADirectoryError):
            self.log.info("No memory of the FPGA (%s): the tool does not know which firmware is loaded", self.path)
            return None
        except Exception as e:  # also a RecursionError of a nested JSON: whatever is wrong with it, it is not known
            self.log.info("The memory of the FPGA %s cannot be read (%s): the tool does not know which firmware is loaded",
                          self.path, _reason(e))
            return None
        return memory

    def delete(self) -> None:
        """Delete the memory, when there is one. Raises `OSError` when it is there and cannot be deleted."""
        if self.path is None:
            return
        try:
            os.unlink(self.path)
        except (FileNotFoundError, NotADirectoryError):
            return
        self.log.info("The memory of the FPGA is deleted (%s): the tool does not know which firmware is loaded", self.path)

    def forget(self) -> None:
        """Delete the memory before a load: a load that fails or is cut leaves "not known". Raises `StepFailed` when the
        memory is there and cannot be deleted: then a load that failed would not be seen by the next test."""
        try:
            self.delete()
        except OSError as e:
            raise StepFailed(
                f"The FPGA was not programmed: the memory of the tool {self.path} cannot be deleted ({_reason(e)}), so a "
                "load that failed would not be seen. Delete the file, or correct stateDir of the local file"
            ) from None

    def remember(self, wanted: dict | None) -> None:
        """Write the memory after a load that worked. Never raises an `Exception`: a memory that cannot be written is a
        WARNING, and the next test loads again."""
        if self.path is None or wanted is None:
            return
        memory = {**wanted, "loadedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        temporary = None
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            handle, temporary = tempfile.mkstemp(dir=self.path.parent, prefix=f".{MEMORY_FILE}.", suffix=".tmp")
            with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as file:
                os.fchmod(file.fileno(), 0o644)  # not a secret: a person may look at it
                file.write(json.dumps(memory, indent=2) + "\n")
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary, self.path)
            temporary = None
            self.log.info("The memory of the FPGA (%s): %s", self.path, wanted["firmware"])
        except Exception as e:
            self.log.warning("The memory of the FPGA %s cannot be written (%s): the next test loads the firmware again", self.path,
                             _reason(e))
        finally:
            if temporary is not None:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass


def _read_regular_file(path: Path, limit: int) -> bytes:
    """The bytes of a regular file of at most `limit` bytes. Raises `OSError` for anything else: a link (`O_NOFOLLOW`),
    a FIFO or a device (opened without waiting, then refused), a larger file. The check is on the open file itself, so
    nothing can be put in its place between the check and the read."""
    try:
        handle = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError as e:
        if e.errno == errno.ELOOP and os.path.islink(path):
            raise OSError("it is a link") from None
        raise
    try:
        if not stat.S_ISREG(os.fstat(handle).st_mode):
            raise OSError("it is not a file")
        chunks, size = [], 0
        while True:
            chunk = os.read(handle, limit + 1 - size)
            if not chunk:
                break
            chunks.append(chunk)
            size += len(chunk)
            if size > limit:
                raise OSError(f"it is larger than {limit} bytes")
        return b"".join(chunks)
    finally:
        os.close(handle)


def _reason(error: BaseException) -> str:
    return (error.strerror if isinstance(error, OSError) else None) or str(error) or type(error).__name__
