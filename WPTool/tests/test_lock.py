"""One wptool per machine on this computer (D20): the lock, also across tool processes, with the test seam and a local
TCP listener as the machine."""

import os
import re
import socket
import stat
import sys
import time

import pytest
from conftest import SEAM, write_config

from wptool import lock as lock_module
from wptool.config import Config
from wptool.connection import Connection
from wptool.engine import Engine, Request
from wptool.lock import MachineLock, lock_dir, lock_name, read_holder
from wptool.replies import ToolError
from wptool.state import ToolState

RETRY_S = 5.0


def resolver(table):
    """Stands for socket.getaddrinfo: the IPv4 addresses of each name of `table` (in any case); any other name is not
    found, as a name server answers."""

    def getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
        assert family == socket.AF_INET  # the SENTIO library connects over IPv4 only
        addresses = table.get(host.lower())
        if addresses is None:
            raise socket.gaierror(socket.EAI_NONAME, "Name or service not known")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port)) for address in addresses]

    return getaddrinfo


unresolvable = resolver({})


def initialize(process, request_id, port, force=False):
    params = {"address": "127.0.0.1", "port": port}
    if force:
        params["force"] = True
    return process.request({"id": request_id, "command": "Initialize", "params": params})


def start_serve(serve_tool, tmp_path, log_file, name):
    config = write_config(tmp_path / f"{name}.json", log_file.with_name(f"{name}.log"))
    process = serve_tool(config=config, env=SEAM)
    assert process.read()["event"] == "ready"
    process.read()
    return process


def initialize_until_free(process, port):
    """Initialize, again until the lock is free (the system may release it a moment after the holder ended)."""
    deadline = time.monotonic() + RETRY_S
    number = 0
    while True:
        number += 1
        reply = initialize(process, f"retry-{number}", port)
        if reply["status"] == "Success" or time.monotonic() > deadline:
            return reply
        assert reply["error"]["code"] == 409, reply
        time.sleep(0.2)


# Across tool processes


def test_the_second_wptool_gets_409_with_the_process_id_of_the_first(serve_tool, tmp_path, log_file, listener):
    first = start_serve(serve_tool, tmp_path, log_file, "first")
    second = start_serve(serve_tool, tmp_path, log_file, "second")
    assert initialize(first, "1", listener.port)["status"] == "Success"
    first.read()  # status
    reply = initialize(second, "2", listener.port)
    # The process id of the Python of the first tool (on Windows, Popen's pid of a venv is a launcher's).
    pid = first.request({"id": "p", "command": "_Pid"})["data"]["pid"]
    assert reply["error"] == {
        "code": 409,
        "message": f"The machine at 127.0.0.1:{listener.port} is used by another wptool (process {pid})",
    }
    # Nothing reached the machine for the second one: not even its TCP check (the lock comes first).
    assert listener.connections(at_least=1) == 1


def test_after_the_first_ends_the_second_gets_the_lock(serve_tool, tmp_path, log_file, listener):
    first = start_serve(serve_tool, tmp_path, log_file, "first")
    second = start_serve(serve_tool, tmp_path, log_file, "second")
    assert initialize(first, "1", listener.port)["status"] == "Success"
    first.read()
    assert first.request({"id": "2", "command": "Shutdown"})["status"] == "Success"
    assert first.wait() == 0
    assert initialize_until_free(second, listener.port)["status"] == "Success"


def test_after_the_first_is_killed_the_second_gets_the_lock(serve_tool, tmp_path, log_file, listener):
    first = start_serve(serve_tool, tmp_path, log_file, "first")
    second = start_serve(serve_tool, tmp_path, log_file, "second")
    assert initialize(first, "1", listener.port)["status"] == "Success"
    first.read()
    first.kill()
    assert initialize_until_free(second, listener.port)["status"] == "Success"


def test_after_disconnect_the_second_gets_the_lock(serve_tool, tmp_path, log_file, listener):
    first = start_serve(serve_tool, tmp_path, log_file, "first")
    second = start_serve(serve_tool, tmp_path, log_file, "second")
    assert initialize(first, "1", listener.port)["status"] == "Success"
    first.read()
    assert first.request({"id": "2", "command": "Disconnect"})["status"] == "Success"
    first.read()
    assert initialize_until_free(second, listener.port)["status"] == "Success"
    second.read()
    # Now the first one is refused.
    assert initialize(first, "3", listener.port)["error"]["code"] == 409


def test_force_on_the_machine_the_process_holds_succeeds(serve_tool, tmp_path, log_file, listener):
    process = start_serve(serve_tool, tmp_path, log_file, "one")
    assert initialize(process, "1", listener.port)["status"] == "Success"
    process.read()
    assert initialize(process, "2", listener.port, force=True)["data"]["message"] == f"Initialized 127.0.0.1:{listener.port}"


def test_a_failed_connect_leaves_no_lock_behind(serve_tool, tmp_path, log_file, closed_port):
    process = start_serve(serve_tool, tmp_path, log_file, "one")
    assert initialize(process, "1", closed_port)["error"]["code"] == 503
    # Another process (this test) can take it at once.
    MachineLock.acquire("127.0.0.1", closed_port).release()


def test_mock_takes_no_lock(serve_tool, tmp_path, log_file, lock_dir):
    config = write_config(tmp_path / "mock.json", log_file)
    process = serve_tool("--mock", config=config)
    process.read()
    process.read()
    assert process.request({"id": "1", "command": "Initialize"})["status"] == "Success"
    assert not lock_dir.exists() or list(lock_dir.iterdir()) == []


# In this process


def test_a_reconnect_to_the_same_address_keeps_its_lock(seam, listener, log_file):
    engine = Engine(Config(log=str(log_file), machine=listener.machine))
    try:
        assert engine.execute(Request(command="Initialize")).ok
        held = engine.connection.lock
        assert held.held
        assert engine.execute(Request(command="Initialize", params={"force": True})).ok
        assert engine.connection.lock is held and held.held
    finally:
        engine.connection.close()
    assert not held.held


def test_a_reconnect_to_another_address_takes_the_new_lock_first_and_releases_the_old_one_after_the_close(seam, listener, log_file):
    from conftest import Listener

    other = Listener()
    state = ToolState()
    connection = Connection(Config(log=str(log_file)), state)
    try:
        connection.open(listener.machine)
        old_lock = connection.lock
        old_machine = connection.machine
        events = []
        original_release = old_lock.release

        def release():
            # The old connection is closed before its lock is released.
            events.append(("release", old_machine._driver.connected))
            original_release()

        old_lock.release = release
        connection.open(other.machine)
        assert events == [("release", False)]
        assert connection.lock is not old_lock and connection.lock.held and not old_lock.held
    finally:
        connection.close()
        other.close()


def test_a_reconnect_to_another_address_that_fails_keeps_the_old_lock_and_releases_the_new(seam, listener, closed_port, log_file):
    from wptool.config import MachineConfig

    connection = Connection(Config(log=str(log_file)), ToolState())
    try:
        connection.open(listener.machine)
        old_lock = connection.lock
        with pytest.raises(ToolError) as e:
            connection.open(MachineConfig("127.0.0.1", closed_port))
        assert e.value.code == 503
        assert connection.lock is old_lock and old_lock.held
        # The lock of the failed address is free.
        MachineLock.acquire("127.0.0.1", closed_port).release()
    finally:
        connection.close()


def test_a_reconnect_to_the_same_address_in_another_case_keeps_its_lock(seam, listener, log_file):
    # The lock file names the address in small letters; the comparison must too, or the tool would refuse itself.
    engine = Engine(Config(log=str(log_file)))
    try:
        assert engine.execute(Request(command="Initialize", params={"address": "localhost", "port": listener.port})).ok
        held = engine.connection.lock
        reply = engine.execute(Request(command="Initialize", params={"address": "LOCALHOST", "port": listener.port, "force": True}))
        assert reply.ok, reply
        assert engine.connection.lock is held and held.held
        assert held.is_for("LocalHost", listener.port) and not held.is_for("localhost", listener.port + 1)
    finally:
        engine.connection.close()


def test_two_locks_on_one_machine_in_one_process():
    first = MachineLock.acquire("192.0.2.10", 35555)
    try:
        with pytest.raises(ToolError) as e:
            MachineLock.acquire("192.0.2.10", 35555)
        assert (e.value.code, e.value.message) == (409, f"The machine at 192.0.2.10:35555 is used by another wptool (process {os.getpid()})")
        # The failed open did not empty the file of the holder.
        assert read_holder(first.path) == str(os.getpid())
        # Another machine is another lock.
        MachineLock.acquire("192.0.2.10", 35556).release()
    finally:
        first.release()
    MachineLock.acquire("192.0.2.10", 35555).release()


def test_release_is_safe_twice_and_keeps_the_file():
    held = MachineLock.acquire("192.0.2.10", 35555)
    held.release()
    held.release()
    assert held.path.exists()


@pytest.mark.parametrize(
    "address, name",
    [
        ("192.0.2.10", "wptool-192.0.2.10-35555.lock"),
        ("::1", "wptool-__1-35555.lock"),
        ("fe80::1%eth0", "wptool-fe80__1_eth0-35555.lock"),
        ("Prober-1.Example", "wptool-prober-1.example-35555.lock"),
        ("a/b\\c:d e", "wptool-a_b_c_d_e-35555.lock"),
    ],
)
def test_the_file_name_of_an_address(address, name):
    assert lock_name(address, 35555) == name
    assert re.fullmatch(r"wptool-[a-z0-9._-]+-\d+\.lock", name)


def test_an_address_with_colons_gives_a_valid_file(lock_dir):
    held = MachineLock.acquire("::1", 35555)
    try:
        assert held.path == lock_dir / "wptool-__1-35555.lock"
        assert held.path.is_file()
        assert read_holder(held.path) == str(os.getpid())
    finally:
        held.release()


def test_the_process_id_is_written_from_byte_1():
    held = MachineLock.acquire("192.0.2.10", 35555)
    try:
        data = held.path.read_bytes()
    except PermissionError:
        # Windows: byte 0 is locked; the rest can be read.
        with open(held.path, "rb") as file:
            file.seek(1)
            data = b"?" + file.read()
    finally:
        held.release()
    assert data[1:] == f"{os.getpid()}\n".encode("ascii")


@pytest.mark.skipif(sys.platform == "win32", reason="the mode of a folder is a Linux matter")
def test_the_folder_is_made_for_every_user(tmp_path, monkeypatch):
    folder = tmp_path / "shared" / "wptool"
    monkeypatch.setenv("WPTOOL_TEST_LOCK_DIR", str(folder))
    held = MachineLock.acquire("192.0.2.10", 35555)
    try:
        assert stat.S_IMODE(folder.stat().st_mode) == 0o1777
        assert stat.S_IMODE(held.path.stat().st_mode) == 0o666
    finally:
        held.release()


def test_the_shared_folder_of_the_computer(monkeypatch):
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    if sys.platform == "win32":
        assert lock_dir() == lock_module.Path(os.environ["ProgramData"]) / "wptool"
    else:
        assert str(lock_dir()) == "/tmp/wptool"
    # Without WPTOOL_TESTING=1 the test folder is ignored.
    monkeypatch.setenv("WPTOOL_TEST_LOCK_DIR", "elsewhere")
    monkeypatch.setenv("WPTOOL_TESTING", "0")
    assert lock_dir().name == "wptool"


def test_a_lock_in_the_shared_folder_of_the_computer(monkeypatch):
    """The real folder works (%ProgramData%\\wptool or /tmp/wptool); the file of this test is removed after."""
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    # A name of its own that does not resolve (asked of no name server): the lock is named by it as it is written.
    monkeypatch.setattr(lock_module, "_getaddrinfo", unresolvable)
    address = f"wptool-test-{os.getpid()}-{time.monotonic_ns()}"
    held = MachineLock.acquire(address, 1)
    try:
        assert held.path.parent == lock_dir()
        with pytest.raises(ToolError):
            MachineLock.acquire(address, 1)
    finally:
        held.release()
        held.path.unlink()


def test_a_file_that_cannot_be_opened_is_500(tmp_path, monkeypatch):
    blocker = tmp_path / "not-a-folder"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setenv("WPTOOL_TEST_LOCK_DIR", str(blocker))
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert e.value.code == 500
    assert e.value.message.startswith("Failed to connect: cannot open the lock file")


# Every spelling of one machine is one lock (the review of #423)


def test_every_spelling_of_one_machine_is_one_lock(monkeypatch, lock_dir):
    monkeypatch.setattr(
        lock_module, "_getaddrinfo", resolver({"wpmit": ["192.0.2.10"], "wpmit.example.org": ["192.0.2.10"], "192.0.2.10": ["192.0.2.10"]})
    )
    held = MachineLock.acquire("wpmit", 35555)
    try:
        assert held.path == lock_dir / "wptool-192.0.2.10-35555.lock"
        assert (held.address, held.key) == ("wpmit", "192.0.2.10")
        assert held.is_for("192.0.2.10", 35555) and held.is_for("WPMIT.example.org", 35555)
        assert not held.is_for("wpmit", 35556)
        pid = os.getpid()
        with pytest.raises(ToolError) as e:
            MachineLock.acquire("192.0.2.10", 35555)
        assert (e.value.code, e.value.message) == (409, f"The machine at 192.0.2.10:35555 is used by another wptool (process {pid})")
        with pytest.raises(ToolError) as e:
            MachineLock.acquire("WPMIT.example.org", 35555)
        assert e.value.message == f"The machine at WPMIT.example.org:35555 (192.0.2.10) is used by another wptool (process {pid})"
    finally:
        held.release()


def test_localhost_and_its_address_are_one_lock():
    # The real resolver: localhost is 127.0.0.1 on every system (no name server is asked).
    held = MachineLock.acquire("localhost", 35555)
    try:
        assert held.key == "127.0.0.1"
        with pytest.raises(ToolError) as e:
            MachineLock.acquire("127.0.0.1", 35555)
        assert e.value.code == 409
    finally:
        held.release()


def test_a_name_with_several_addresses_takes_the_lowest(monkeypatch):
    # The lowest as a number, not as a text (as a text 192.0.2.20 comes before 192.0.2.3), the same in every process.
    monkeypatch.setattr(lock_module, "_getaddrinfo", resolver({"prober": ["192.0.2.20", "192.0.2.3", "192.0.2.20"]}))
    assert lock_module.machine_key("prober", 35555) == "192.0.2.3"


def test_a_name_that_does_not_resolve_is_named_as_it_is_written(monkeypatch, lock_dir):
    monkeypatch.setattr(lock_module, "_getaddrinfo", unresolvable)
    assert lock_module.machine_key("WPMIT", 35555) == "WPMIT"
    held = MachineLock.acquire("WPMIT", 35555)
    try:
        assert held.path == lock_dir / "wptool-wpmit-35555.lock"
    finally:
        held.release()
    # An IPv6 address (the SENTIO library cannot use one) is kept too, with the real resolver.
    assert lock_module.machine_key("::1", 35555) == "::1"


def test_a_reconnect_to_another_spelling_of_the_machine_keeps_its_lock(seam, listener, log_file):
    engine = Engine(Config(log=str(log_file)))
    try:
        assert engine.execute(Request(command="Initialize", params={"address": "localhost", "port": listener.port})).ok
        held = engine.connection.lock
        reply = engine.execute(Request(command="Initialize", params={"address": "127.0.0.1", "port": listener.port}))
        assert reply.ok, reply
        assert engine.connection.lock is held and held.held
    finally:
        engine.connection.close()
    assert not held.held


# A link in the place of the lock file or of its folder writes nothing elsewhere (the review of #423)

LOCK_FILE = "wptool-192.0.2.10-35555.lock"
PRECIOUS = b"a file of the user who runs the tool\n" * 50


def symlink_or_skip(target, link, directory=False):
    try:
        os.symlink(target, link, target_is_directory=directory)
    except (OSError, NotImplementedError) as e:
        pytest.skip(f"cannot make a symbolic link here: {e}")


def refused_lock_file(lock_dir):
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert (e.value.code, e.value.message) == (500, lock_module.NOT_A_LOCK_FILE_TEXT.format(path=lock_dir / LOCK_FILE))


def test_a_symbolic_link_to_a_file_is_refused_and_the_file_is_untouched(tmp_path, lock_dir):
    victim = tmp_path / "victim.txt"
    victim.write_bytes(PRECIOUS)
    lock_dir.mkdir()
    symlink_or_skip(victim, lock_dir / LOCK_FILE)
    refused_lock_file(lock_dir)
    assert victim.read_bytes() == PRECIOUS


def test_a_symbolic_link_to_a_file_that_is_not_there_does_not_make_it(tmp_path, lock_dir):
    target = tmp_path / "not-there.txt"
    lock_dir.mkdir()
    symlink_or_skip(target, lock_dir / LOCK_FILE)
    refused_lock_file(lock_dir)
    assert not target.exists()


def test_a_hard_link_to_a_file_is_refused_and_the_file_is_untouched(tmp_path, lock_dir):
    victim = tmp_path / "victim.txt"
    victim.write_bytes(PRECIOUS)
    lock_dir.mkdir()
    try:
        os.link(victim, lock_dir / LOCK_FILE)
    except OSError as e:
        pytest.skip(f"cannot make a hard link here: {e}")
    refused_lock_file(lock_dir)
    assert victim.read_bytes() == PRECIOUS


@pytest.mark.skipif(sys.platform == "win32", reason="a named pipe in a folder is a Linux matter")
def test_a_pipe_in_the_place_of_the_lock_file_is_refused(lock_dir):
    lock_dir.mkdir()
    os.mkfifo(lock_dir / LOCK_FILE)
    refused_lock_file(lock_dir)


def test_a_folder_that_is_a_symbolic_link_is_refused(tmp_path, monkeypatch):
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    folder = tmp_path / "linked" / "wptool"
    folder.parent.mkdir()
    symlink_or_skip(elsewhere, folder, directory=True)
    monkeypatch.setenv("WPTOOL_TEST_LOCK_DIR", str(folder))
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert (e.value.code, e.value.message) == (500, lock_module.LINKED_FOLDER_TEXT.format(folder=folder))
    assert list(elsewhere.iterdir()) == []


@pytest.mark.skipif(sys.platform != "win32", reason="a junction is a Windows matter")
def test_a_folder_that_is_a_junction_is_refused(tmp_path, monkeypatch):
    import _winapi

    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    folder = tmp_path / "wptool"
    _winapi.CreateJunction(str(elsewhere), str(folder))
    monkeypatch.setenv("WPTOOL_TEST_LOCK_DIR", str(folder))
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert (e.value.code, e.value.message) == (500, lock_module.LINKED_FOLDER_TEXT.format(folder=folder))
    assert list(elsewhere.iterdir()) == []


def test_a_lock_file_of_its_own_passes_the_check_again(lock_dir):
    # The file that the tool made (one name, a plain file) passes the check at every later Initialize.
    MachineLock.acquire("192.0.2.10", 35555).release()
    held = MachineLock.acquire("192.0.2.10", 35555)
    try:
        assert os.stat(held.path).st_nlink == 1
    finally:
        held.release()


# The lock of a machine for every user of the computer


class Runner:
    """Stands for subprocess.run: records the commands, answers with `code`."""

    def __init__(self, code=0, output=b""):
        self.calls = []
        self.code = code
        self.output = output

    def __call__(self, command, **kwargs):
        import subprocess

        self.calls.append((command, kwargs))
        kwargs["stdout"].write(self.output)  # the temporary file that the tool reads after
        return subprocess.CompletedProcess(command, self.code, None, None)


def test_on_windows_a_new_folder_is_opened_to_the_users_with_icacls(tmp_path, monkeypatch):
    runner = Runner()
    monkeypatch.setattr(lock_module, "WINDOWS", True)
    monkeypatch.setattr(lock_module, "_run", runner)
    folder = tmp_path / "ProgramData" / "wptool"
    lock_module._make_folder(folder)
    assert folder.is_dir()
    assert [command for command, _ in runner.calls] == [["icacls", str(folder), "/grant", "*S-1-5-32-545:(OI)(CI)M"]]
    # No pipe, no timeout: subprocess then starts no helper thread (whose threading.Event a signal breaks), and no read
    # waits for the end of a pipe (tests/interrupt_connection.py).
    _, kwargs = runner.calls[0]
    assert "timeout" not in kwargs and "capture_output" not in kwargs
    assert kwargs["stdin"] is lock_module.subprocess.DEVNULL and kwargs["stderr"] is lock_module.subprocess.STDOUT
    assert kwargs["stdout"] is not lock_module.subprocess.PIPE and hasattr(kwargs["stdout"], "fileno")
    # A folder that is there already is left as it is.
    lock_module._make_folder(folder)
    assert len(runner.calls) == 1


def test_a_failing_icacls_only_warns(tmp_path, monkeypatch, caplog):
    import logging

    caplog.set_level(logging.WARNING, logger="wptool.lock")
    monkeypatch.setattr(lock_module, "WINDOWS", True)
    monkeypatch.setattr(lock_module, "_run", Runner(code=5, output=b"Access is denied."))
    folder = tmp_path / "wptool"
    lock_module._make_folder(folder)
    assert folder.is_dir()
    assert any("ended with 5: Access is denied." in r.getMessage() for r in caplog.records)

    def missing(command, **kwargs):
        raise FileNotFoundError(2, "The system cannot find the file specified")

    monkeypatch.setattr(lock_module, "_run", missing)
    lock_module._make_folder(tmp_path / "other")
    assert (tmp_path / "other").is_dir()
    assert any("cannot find the file" in r.getMessage() for r in caplog.records)


def test_on_linux_no_icacls(tmp_path, monkeypatch):
    runner = Runner()
    monkeypatch.setattr(lock_module, "WINDOWS", False)
    monkeypatch.setattr(lock_module, "_run", runner)
    lock_module._make_folder(tmp_path / "wptool")
    assert runner.calls == []


def test_a_lock_file_of_another_user_says_what_to_do(monkeypatch, lock_dir):
    def refused(path):
        raise PermissionError(13, "Permission denied")

    monkeypatch.setattr(lock_module, "_open", refused)
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    path = lock_dir / "wptool-192.0.2.10-35555.lock"
    assert (e.value.code, e.value.message) == (
        500,
        f"Failed to connect: the lock file {path} was made by another user, without write rights for all users of this "
        "computer. An administrator can delete it; the next Initialize makes it again",
    )


@pytest.mark.skipif(sys.platform != "win32", reason="the rights of a Windows folder")
def test_on_windows_the_users_may_change_a_folder_that_the_tool_made(tmp_path, monkeypatch):
    """The real ACL, read as SDDL (with SIDs, so in every language of Windows): BU or S-1-5-32-545, modify (0x1301bf),
    inherited by files and folders (OICI)."""
    import subprocess

    folder = tmp_path / "made" / "wptool"
    monkeypatch.setenv("WPTOOL_TEST_LOCK_DIR", str(folder))
    MachineLock.acquire("192.0.2.10", 35555).release()
    saved = tmp_path / "acl.txt"
    subprocess.run(["icacls", str(folder), "/save", str(saved)], check=True, capture_output=True)
    sddl = saved.read_bytes().decode("utf-16")
    assert re.search(r"\(A;OICI;0x1301bf;;;(BU|S-1-5-32-545)\)", sddl), sddl
    # The lock file inherits it.
    listing = subprocess.run(["icacls", str(folder / "wptool-192.0.2.10-35555.lock")], capture_output=True).stdout
    assert b"(I)(M)" in listing, listing


# One folder for the tools of a computer that do not see one by themselves (WPTOOL_LOCK_DIR)


def test_the_variable_names_the_folder(tmp_path, monkeypatch):
    folder = tmp_path / "shared"
    folder.mkdir()
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    monkeypatch.setenv("WPTOOL_LOCK_DIR", str(folder))
    assert lock_dir() == folder
    held = MachineLock.acquire("192.0.2.10", 35555)
    try:
        assert held.path == folder / "wptool-192.0.2.10-35555.lock"
        with pytest.raises(ToolError) as e:
            MachineLock.acquire("192.0.2.10", 35555)
        assert e.value.code == 409
    finally:
        held.release()


def test_a_tool_with_the_variable_meets_the_lock_of_a_tool_without_it(serve_tool, tmp_path, log_file, listener, lock_dir):
    """A server whose agents run in containers: the tool of an agent finds the shared folder as the one of its system
    (a mount in its container; the folder of the tests stands for it here), and a tool started on the host itself
    names the same folder with the variable. They are two processes with one lock file."""
    agent = start_serve(serve_tool, tmp_path, log_file, "agent")
    assert initialize(agent, "1", listener.port)["status"] == "Success"
    agent.read()  # status
    # The tool on the host: no folder of the tests (an empty value is not set), and the variable.
    config = write_config(tmp_path / "host.json", log_file.with_name("host.log"))
    host = serve_tool(config=config, env={**SEAM, "WPTOOL_TEST_LOCK_DIR": "", "WPTOOL_LOCK_DIR": str(lock_dir)})
    assert host.read()["event"] == "ready"
    host.read()
    reply = initialize(host, "2", listener.port)
    pid = agent.request({"id": "p", "command": "_Pid"})["data"]["pid"]
    assert reply["error"] == {
        "code": 409,
        "message": f"The machine at 127.0.0.1:{listener.port} is used by another wptool (process {pid})",
    }
    # Nothing reached the machine for the tool on the host.
    assert listener.connections(at_least=1) == 1
    # And the other way round, once the agent has disconnected.
    assert agent.request({"id": "3", "command": "Disconnect"})["status"] == "Success"
    agent.read()
    assert initialize_until_free(host, listener.port)["status"] == "Success"
    host.read()
    assert initialize(agent, "4", listener.port)["error"]["code"] == 409


def test_the_folder_of_the_tests_takes_the_place_of_the_variable(tmp_path, monkeypatch, lock_dir):
    monkeypatch.setenv("WPTOOL_LOCK_DIR", str(tmp_path / "named"))
    assert lock_module.named_lock_dir() is None
    assert lock_module.lock_dir() == lock_dir


def test_an_empty_variable_is_not_set(monkeypatch):
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    monkeypatch.setenv("WPTOOL_LOCK_DIR", "")
    assert lock_module.named_lock_dir() is None
    assert lock_dir().name == "wptool"


def test_a_named_folder_is_never_made(tmp_path, monkeypatch):
    # A wrong value must not give a new, empty folder where the tool locks alone.
    folder = tmp_path / "typo" / "wptool-lock"
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    monkeypatch.setenv("WPTOOL_LOCK_DIR", str(folder))
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert (e.value.code, e.value.message) == (500, lock_module.NAMED_FOLDER_MISSING_TEXT.format(folder=folder))
    assert not folder.parent.exists()


def test_a_named_folder_needs_its_full_path(tmp_path, monkeypatch):
    # A path from the working directory would be another folder for every tool that is started elsewhere.
    monkeypatch.chdir(tmp_path)
    (tmp_path / "locks-here").mkdir()
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    monkeypatch.setenv("WPTOOL_LOCK_DIR", "locks-here")
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert (e.value.code, e.value.message) == (500, lock_module.NAMED_FOLDER_NOT_FULL_TEXT.format(folder="locks-here"))
    assert list((tmp_path / "locks-here").iterdir()) == []


def test_a_named_folder_that_is_a_symbolic_link_is_refused(tmp_path, monkeypatch):
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    folder = tmp_path / "linked"
    symlink_or_skip(elsewhere, folder, directory=True)
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    monkeypatch.setenv("WPTOOL_LOCK_DIR", str(folder))
    with pytest.raises(ToolError) as e:
        MachineLock.acquire("192.0.2.10", 35555)
    assert (e.value.code, e.value.message) == (500, lock_module.NAMED_FOLDER_LINKED_TEXT.format(folder=folder))
    assert list(elsewhere.iterdir()) == []


def test_a_named_folder_is_left_as_it_is(tmp_path, monkeypatch):
    # An administrator made it and gave it its rights: no icacls, no chmod.
    runner = Runner()
    monkeypatch.setattr(lock_module, "_run", runner)
    folder = tmp_path / "shared"
    folder.mkdir()
    mode = folder.stat().st_mode
    monkeypatch.delenv("WPTOOL_TEST_LOCK_DIR")
    monkeypatch.setenv("WPTOOL_LOCK_DIR", str(folder))
    MachineLock.acquire("192.0.2.10", 35555).release()
    assert runner.calls == []
    assert folder.stat().st_mode == mode
