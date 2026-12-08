# WP tool: progress notes

What each ticket of [#405](https://github.com/SVT-WP2/SVTSW/issues/405) did, what it found, and what the next ones must
know. Every pull request of a ticket updates this page. Add to it; do not rewrite what an earlier ticket wrote, except to
mark a point as done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Pull request | Note |
|---|---|---|---|
| #406 S1 | in review | [#416](https://github.com/SVT-WP2/SVTSW/pull/416), into `405-wp-tool` | `Shared/svt-wp-core/` 0.1.0 |
| #407 T1 | in review | [#417](https://github.com/SVT-WP2/SVTSW/pull/417), into `406-shared-wp-core` (then `405-wp-tool`) | `WPTool/` 0.1.0: the frame, `ShowStatus`, `Shutdown` |
| #408 T2 | in review | [#418](https://github.com/SVT-WP2/SVTSW/pull/418), into `407-wp-tool-engine` (then `405-wp-tool`) | `WPTool/`: the driver layer, the simulator, the connection and its lock, the separation check, `Initialize`, `Disconnect`, `LocalMode` |
| #409 T3 | in review | [#419](https://github.com/SVT-WP2/SVTSW/pull/419), into `408-wp-tool-driver` (then `405-wp-tool`) | `WPTool/`: the 15 commands of the project, the alignment, the die and the contact; the orientation check, the contact check, the project check of a die move; the open project in the facts |
| #410 T4 | in review | [#420](https://github.com/SVT-WP2/SVTSW/pull/420), into `409-wp-tool-project` (then `405-wp-tool`) | `WPTool/`: the 7 XY commands (`MoveChuckXY`, the four corner moves, `MoveChuckXYPrecise`, `GetChuckXY`), the precise move on the driver layer (`wptool/moves.py`), the precheck of a request (`run` checks the rules of every step before step 1), the eight flows as `run` files (`WPTool/examples/flows/`) |
| #411 T5 | in review | [#421](https://github.com/SVT-WP2/SVTSW/pull/421), into `410-wp-tool-xy-flows` (then `405-wp-tool`) | `WPTool/`: `wptool.client` (`WpToolClient`: starts `wptool serve`, one request in flight, its own process group, the stop path), `wptool.compat` (`WPAgentStyleClient`: the replies of WPAgent); the ITS3 order and the ITS3 script's own code through `wptool.compat` |
| #412 T6 | not started | | needs the ITS3 owners |
| #413 T7 | in review | [#422](https://github.com/SVT-WP2/SVTSW/pull/422), into `411-wp-tool-client` (then `405-wp-tool`) | `WPTool/`: the 5 settings and heights (`MoveChuckZ`, `MoveChuckSafePosition`, `SetContactHeight`, `SetChuckOvertravel`, `DisableOvertravel`), `wptool/commands/heights.py`; `describe` lists the 32 commands of step 1; the guard on the Z moves waits for the run on WPMIT (decided on 29 Nov 2026) |
| #414 S2 | not planned yet | | only when the WPAgent owners agree |
| #426 W1 (of #425) | in review | [#440](https://github.com/SVT-WP2/SVTSW/pull/440), into `405-wp-tool` | `WPTool/`: what a host needs: a lost connection is found after a failed request and in `ShowStatus` (closed, `status` event), `TCP_USER_TIMEOUT` of 30 s on Linux, the text of an early end, `ShowStatus { facts: false }`, `--no-log-file`, `needsConnection` in `describe`, the test command `_Sim` |

## Changes to the tickets

What a ticket did differently from its text, and why. Later tickets build on what was done, not on the text.

- **#406: the branches were rebased onto `master` first (28 Nov 2026).** The copies come from WPAgent at `a862772f`
  (`master`, #387: it adds `disconnect()` to the interface and the SENTIO driver), but the branch stack of the users
  and roles (392 to 397), and with it `405-wp-tool-docs` and `405-wp-tool`, was based on the commit before it
  (`2f38d988`). The whole stack was rebased onto `a862772f`, patch for patch unchanged, so that `WPAgent/` on the
  feature branch is the source of the copies and the twin test can pass.
- **#406: the twin test compares the text with the line endings made equal** (`\r\n` to `\n`), the map files too,
  and not the raw bytes. The line endings depend on the checkout (`core.autocrlf`), not on the content; git stores
  both files with `\n`.
- **#406: the SENTIO stub** is lines 8 to 26 of `WPAgent/tests/conftest.py` (the ticket said 9 to 27).
- **#406: `tests/test_no_kafka.py` has a second check**, with the real SENTIO library when the extra `sentio` is
  installed (CI installs it): every module still imports, so the names that the driver imports exist in 24.4.0.
- **#406: `tests/test_installed.py` builds the wheel from a copy of the sources** in a temporary folder. pip builds
  in the source folder, which would leave `build/` and `*.egg-info` in the package, and a stale `build/lib` can put
  a deleted file into a later wheel. The check runs in `python -I -S -X utf8`: `-S` keeps site-packages, and with it
  the editable install, out; `-X utf8` because `label_to_coordinates` prints an emoji, and a Windows pipe is not
  UTF-8.
- **#406: the workflow runs `python -m pytest -q -rs`**, so that the log names every skipped test and why.
- **#406: the extra `dev` also pins `setuptools==80.9.0`**, and `tests/test_installed.py` builds the wheel with
  `pip wheel --no-build-isolation`: an isolated build would fetch setuptools from PyPI, and the tests must need no
  network.
- **#406: the path filters of `shared-wp-core.yml` also have `ITS3TestAgent/run_list.csv` and
  `ITS3TestAgent/run_list_er2b.csv`**, the run lists that `tests/test_die_maps.py` checks the maps against.
- **#407: the branch is cut from `406-shared-wp-core`, and its pull request goes into it**, not into `405-wp-tool`:
  #416 was not merged yet.
- **#407: `integer` also accepts the text of a whole number written as a float** (`"3.0"` gives 3; `"3.5"` is still
  400). The ticket says "a text that `int()` reads", but it accepts the float 3.0, which JSON and YAML give; the
  shell's text `count=3.0` must give the same reply (D10).
- **#407: `number` always gives a float** (100 becomes 100.0), so that `x=100` in the shell and `"x": 100` in JSON
  give the same reply. A default too: the registry converts each default once and keeps the converted value in the
  spec, so `Param("number", default=0)` reaches the command as 0.0 and `Param("string", default=5)` as "5", given or
  not (`tests/test_engine.py`).
- **#407: `describe` adds `"ignoreCase": true`** to a parameter whose choices are accepted in any case. A host that
  checks the requests with the list must know that `west` is fine. The tool contract says so now
  (`Documentation/Tools/tool-contract.md`, "The command list").
- **#407: in the config, `machine` needs both `address` and `port`** when it is given (the ticket makes the two keys
  optional, not their subkeys). A half machine is a typo that stops the tool at start. `null` for `machine` or `log`
  counts as not given.
- **#407: a `.json` file is read as JSON, any other as YAML** (the config and the script files), and a UTF-8 BOM is
  dropped. YAML refuses the tabs that JSON files often have.
- **#407: `errors="replace"` on all three standard streams**, not only on the error output, and
  `errors="backslashreplace"` on the log file: a byte that is not UTF-8 in the shell's input, or a lone surrogate in a
  value (the JSON escape `\udc80`, or a byte of argv on Linux), must not end the tool nor drop a line of the log. The
  protocol writer writes a lone surrogate as its JSON escape. Tested in tool processes with ASCII streams: the shell
  (`tests/test_shell.py`), serve and call (`test_serve.py`, `test_call.py`, with the log file).
- **#407: serve reads the raw standard input** (`sys.stdin.buffer.raw`) in its reader thread. A daemon thread that
  blocks inside the buffered stdin holds its lock, and Python can abort at exit ("could not acquire lock for
  <_io.BufferedReader name='<stdin>'> at interpreter shutdown"). The protocol writer writes the encoded bytes to
  `sys.stdout.buffer` (UTF-8, `\n`, flushed per line) instead of a second `io.TextIOWrapper` on the same buffer: the
  same bytes on Linux and Windows.
- **#407: `CommandContext` also has `shutdown`**, the Shutdown path of the engine (`Engine.shutdown()`), which the
  command `Shutdown` calls before its reply. The ticket lists `state`, `config`, `events` and `log`.
- **#407: serve is strict about a request line.** An unknown field (`user` at the top level), an `id` that is not a
  text, or `NaN` or `Infinity` get the 400 reply without `id`. `params: null` counts as `{}`. A line may end with
  `\r\n`.
- **#407: serve skips a blank line without a reply** (the review of #417). Rule 5 of the contract gives a 400 to "a
  line that the tool cannot read"; a blank line is taken as no line at all, because a host that pairs the replies
  by their order would take a reply to it for the reply of its next request. A UTF-8 BOM at the start of the input
  is dropped.
- **#407: a key given twice is 400 in every form of a request**, not "the last one wins": a `key=value` line, the
  JSON form, a line of serve, the words of call (exit code 2 there, as for any word that cannot be read), and the
  JSON and YAML files (script and config; exit code 2). `wptool/data.py` reads all JSON with an
  `object_pairs_hook`, and YAML with a `SafeLoader` subclass that refuses a key twice in one map (a key that a merge
  `<<` brings in may still be overridden). The text is the same everywhere: `The key '<key>' is given twice`.
- **#407: the command name is taken as given in every mode** (the map form of a `run` step was stripped before):
  only the splitting of a line at its spaces removes spaces.
- **#407: `ToolState` is a `@dataclass(slots=True)`**: no attribute other than its two fields can be set, not even in
  a method (`tests/test_state.py`).
- **#407: serve waits for a line in a `LineBox`, not in a `queue.Queue`** (the ticket says "a queue"), and starts the
  reader thread before `ready`. The cause of the rare failure of
  `test_ctrl_c_while_serve_waits_for_a_line_ends_with_130` (exit code 1 instead of 130, about 1 in 170 full runs
  under load): `queue.get` waits in Python code of `threading.Condition`, and a `KeyboardInterrupt` raised between
  the release and the take-back of its lock came out of the `with` as `RuntimeError: release unlocked lock`, which
  `cli.main` turned into exit code 1. `LineBox` keeps the lines in a `deque` and waits in one C call,
  `Lock.acquire(timeout)`, which a signal interrupts cleanly. `Thread.start()` waits on a `threading.Event`, the same
  weakness, so it comes before `ready`.
- **#407: an exception with a `KeyboardInterrupt` or a `SystemExit` behind it is that interrupt**
  (`wptool.engine.interruption`): the engine raises the interrupt again instead of a 500 reply, and `cli.main` ends
  with 130 (or raises the `SystemExit` again) instead of 1. So Ctrl+C or a signal that a lock of a library turns into
  another error still ends the tool as Ctrl+C or the signal does.
- **#407: one more test-only command, `_Interrupt`** (raises `KeyboardInterrupt`). It tests Ctrl+C while a command
  runs in every mode, also on Windows, where SIGINT cannot be sent to one process. The real SIGINT test of serve runs
  on Linux only.
- **#407: the workflow runs `python -m pytest tests -q -rs`**, as #406 does, so that the log names the skipped test.
- **#407, the review of #423: `ShowStatus` is a machine command without a connection of its own** (kind `MACHINE`,
  `needs_connection=False`, `changesMachine` false), not `offline` as in the plan: when connected it asks SENTIO for
  the facts (about seven queries, and SENTIO is in remote mode for them), and `kind: OFFLINE` told a host that it
  never touches the machine. `call` connects only for a command with `needs_connection` (it was every `MACHINE`
  command), so `call ShowStatus` still connects to nothing. In `shell` its help is under "Commands of the machine".
- **#408: the branch is cut from `407-wp-tool-engine`, and its pull request goes into it**: #416 and #417 were not
  merged yet.
- **#408, the open point of #407 on the `status` event after `Shutdown`: there is none.** The engine sends no
  `status` event once the Shutdown path has run (`Engine.execute`, `not self.stopped`): the tool ends, and that is
  the news, as the example session of the tool contract shows. The end of the input, Ctrl+C and the signals send
  none either. The state is still right (`proberConnected` false after the close). The tool contract says so now
  (rule 6). Tests: `tests/test_connection.py` (`test_shutdown_calls_local_mode_before_disconnect...`,
  `test_serve_shutdown_reply_is_the_last_line`).
- **#408, the open point of #407 on the order in `Engine.shutdown()`: `stopped` stays first, and `on_shutdown` never
  raises.** `Connection.close()` runs `local_mode()` and `disconnect()` each in its own `try` (the driver layer logs
  the error), and releases the lock and sets the state in a `finally`; `disconnect()` runs also when a signal cuts
  `local_mode()` off. So the Shutdown path runs once (a second run would send `*LOCAL` to a half-closed
  connection), `Shutdown` always replies `Success`, and serve ends with exit code 0, as contract rule 6 asks; an
  error of the machine is in the log. Test: `test_a_failing_close_does_not_fail_shutdown`.
- **#408: the simulator is two classes**, `SimulatedProber` (the machine: its state, the tables, the test hooks) and
  `SimulatorLink` (one connection, with its own `connected`; `is_alive()` and `disconnect()` are the link's). The
  ticket has one object whose `connected` changes. But the new connection is opened before the old one is closed,
  both on the same simulator: with one flag, the close of the old connection would make the new one dead. Every
  link passes the other methods on to the simulator, and a call on a closed link raises `ConnectionError`, as on a
  closed socket. One more hook: `drop_connections()` (a restarted machine: `is_alive()` gives false).
- **#408: the lock is taken before the TCP check** (the ticket's order for the seam is "the TCP check, the lock"; it
  also says that the lock comes "before it connects"). A second `wptool` on a held machine so sends nothing to it,
  not even the TCP connect (`test_the_second_wptool_gets_409...` counts the connects of the listener). A failed TCP
  check releases a lock that it took.
- **#408, the lock file:** the letters of the address are made small (host names have no case, and Windows files
  have none); the file is first opened without `O_CREAT` (Linux refuses `O_CREAT` on another user's file in a
  sticky shared folder, fs.protected_regular), with `O_BINARY` on Windows (`os.open` is in text mode there, and
  wrote the process id as `<pid>\r`), and made mode 0o666 with `fchmod` on Linux (the umask takes the write right of
  the others away). A lock file that cannot be opened is 500 `Failed to connect: cannot open the lock file ...`.
- **#408: `Initialize` of another machine than the connected one connects to it, also without `force`** (the old
  connection is closed after the new one is open). The ticket's step 2 answers "Already connected to A" whatever
  machine the request names; a script that asked for B would go on, on A.
- **#408: the reply "Already connected" also has `machine` and `facts`** (the rule for every machine command).
- **#408, the separation check asks the work area only when the hint alone does not decide** (today `In Default`).
  The refusal of a hint that no pair allows (`In Contact`, `In Hover`) names no area: `The chuck is not in
  separation (SENTIO reports 'In Contact'): run MoveChuckSeparation first`. With the area: `... reports 'In
  Default' in Probing) ...`. An error of either query is the 503 of the position query (the work area comes from
  SENTIO's `get_chuck_position_hint` too).
- **#408, the facts:** a new name `dieIndex` for the index of the die; `errors` is always there (an empty list); a
  number that is not finite (NaN) is `null` with a text in `errors`: a NaN in the data would make the reply 500.
- **#408: the SENTIO driver gives `get_dies_number()` as `"n"`, not `"n,..."`**: the library's `map.get_num_dies`
  returns an int, and the driver makes it a text (`str()`). The driver layer reads the first part of either, and
  the simulator gives `"n"`.
- **#408, `call` of a machine command:** a request that fails the parameter check gets its 400 without a connect;
  the 400 of a missing machine has its own text (`No machine to connect to: give machine.address and machine.port
  in the config, or start the tool with --mock`): call takes no parameters of `Initialize`.
- **#408: the registry refuses `moves_chuck=True` with `needs_connection=False`**: the separation check asks the
  machine, so such a move would have no check.
- **#408, test-only additions:** the commands `_Move` (a `moves_chuck` XY move), `_Query` (a machine command that
  reads the facts) and `_Pid` (the process id of the tool), and the variable `WPTOOL_TEST_LOCK_DIR` (read only with
  `WPTOOL_TESTING=1`): the tests keep their lock files out of the folder of the computer. `_Pid`: on Windows, the
  `python.exe` of a venv is a launcher, so `Popen.pid` is not the process id that the tool writes into the lock.
- **#408, the simulator's own values** (the ticket leaves them open): the die (col, row) is at the home position
  plus (col, row) times a pitch of (3000, 2500) µm, so a die move changes X and Y; `move_chuck_z` reports `In
  Default` (a height without a name: the check refuses it in `Probing`); the overtravel gap is added at contact when
  it is on; `move_error_um` is a pair (dx, dy) and is added to `move_chuck_xy` only.
- **#408, the review of #418: the lock folder is writable for every Windows user.** A file in `%ProgramData%` gets
  the rights of its folder, and there only its maker may write it: a second Windows account got `PermissionError` on
  the lock file for ever. When the tool makes the folder of the lock files (on Windows), it runs `icacls <folder>
  /grant *S-1-5-32-545:(OI)(CI)M` (the SID of Users, so in every language; modify, inherited by files and folders). A
  failure of `icacls` is a warning in the log. A lock file that still cannot be opened for writing is 500 with a text
  that says it was made by another user and that an administrator can delete it. `icacls` writes into a temporary
  file, not a pipe, and runs without a timeout: see the next entry. Linux is unchanged (mode 1777 and 0666).
- **#408, the review of #418: a limit on the wait for an answer of SENTIO, `ANSWER_TIMEOUT_S = 900`**
  (`wptool/connection.py`). The SENTIO library's socket has no timeout, so a SENTIO that accepts the connection and
  does not answer made every command wait for ever. The driver layer sets the read timeout of the shared driver's
  socket (its `_socket()`, `Machine.limit_answer_wait`) when the connection is made; the library itself is not
  called (D19). When it expires: the request is 503 `SENTIO did not answer within 900 s: the connection is closed.
  Run Initialize again.`, the layer sends nothing more but `*LOCAL` (which waits for no answer; its send gets 2 s)
  and `disconnect()`, and the connection closes at the end of the request (`Connection.give_back`). A timeout in the
  read of the facts after a command that has run keeps the reply `Success` (the rule of the facts): the text is in
  `facts.errors` once, nothing more is asked, and the connection closes. The SENTIO driver turns the exception of
  `get_chuck_position` into the text `Error: timed out`; the layer takes that text, or that answer after the whole
  limit, as the timeout. The simulator has no socket, so no limit: its `TimeoutError` (`fail_next`) is an ordinary
  failure. The value is one that the run on WPMIT checks (see "The run on WPMIT").
- **#408, the review of #418: Ctrl+C or a signal in the middle of `Connection.open()` leaves nothing behind.** The lock
  is taken inside the `try` of `open()`; a driver that is not the connection's yet is given back and disconnected; the
  new machine, its lock and the old connection change in one statement; the old connection of a reconnect waits in
  `_retired` until it is closed, and `close()` closes it too when the reconnect was cut off. `MachineLock.acquire`
  takes the lock and hands it over inside one `try`, and on an interrupt unlocks before it closes the file (Windows
  documents that it frees the lock of a closed file in a time that depends on the system, LockFileEx; here it was
  free at once). Checked with `tests/interrupt_connection.py` (below).
- **#408, the review of #418, tests:** the seam is ignored without `WPTOOL_TESTING=1` (`test_the_test_seam_is_ignored_
  without_wptool_testing`); `LOCALHOST force=true` after `localhost` keeps its own lock; the signal tests wait for the
  start line of `_Wait` in the log (`_Wait starts: ...`, DEBUG) before the signal; Ctrl+C with an open connection in
  `shell` and `run` ends with `local_mode()`, `disconnect()` (`tests/test_finish.py`).
- **#408, the review of #423: the lock is by the machine, not by the spelling of its address.** The file was named by
  the address as written, so `wpmit`, its full name and `192.0.2.10` were three locks on one machine, and two tools
  could drive it (D20). Now `wptool.lock.machine_key` names it by the IPv4 address that the address resolves to (the
  SENTIO library connects over IPv4, `CommunicatorTcpIp`), the lowest one when there are several; a name that does
  not resolve, and an IPv6 address, keep the name as written. `is_for` compares the keys, so a reconnect to another
  spelling of the machine keeps its lock. The 409 names the key after the address when they differ.
- **#408, the review of #423: a link in the place of the lock file or of its folder is refused (500).** In the shared
  folder another user could put a symbolic link (or a hard link) there to a file of the user who runs the tool, and
  `_write_pid` wrote the process id into that file and cut it short (seen by hand: 18000 bytes cut to 7 on Windows, to
  4 on Linux in WSL1). Now a folder that is a symbolic link or a junction is refused; the file is opened with
  `O_NOFOLLOW` (Linux), a symbolic link to a file that is not there is not followed to make it (Windows), and
  `_check_file` refuses an open file that is not a plain file with one name, the one in the folder (`os.fstat`
  against `os.lstat`), before anything is written. Only C calls in the check, for `tests/interrupt_connection.py`.
- **#408, the review of #423, tests** (`tests/test_lock.py`): every spelling of one machine is one lock (a fake
  resolver through `wptool.lock._getaddrinfo`), `localhost` and `127.0.0.1` with the real one, the lowest of several
  addresses, a name that does not resolve, a reconnect from `localhost` to `127.0.0.1`; a symbolic link to a file (the
  file is untouched), a symbolic link to a file that is not there (not made), a hard link, a named pipe (Linux), a
  folder that is a symbolic link, a junction (Windows). `test_a_lock_in_the_shared_folder_of_the_computer` resolves no
  name now (its address is a name of its own).
- **#409: the branch is cut from `408-wp-tool-driver`, and its pull request goes into it**: #416, #417 and #418 were
  not merged yet.
- **#409, the open project: the library can report it, so the tool asks.** `sentio-prober-control` 24.4.0 has
  `SentioProber.get_project(pfi)` (see "Facts"). So, as the ticket says for that case: the driver layer has
  `get_project()` (`LIBRARY_QUERIES` in `wptool/driver.py`: the shared driver has no method for it, so the layer calls
  the library object, `driver.prober.get_project(ProjectFileInfo.NameOnly)`, in `_sentio_get_project`, the only line of
  the tool with `.prober`; `tests/test_driver_layer.py` checks it), the simulator has `get_project()`
  (`LIBRARY_METHODS`), and the facts have it. **The fact is `projectName`, not `project`** (the ticket's word): the
  facts take the names of WPAgent's reply data where they exist (#408), and WPAgent's is `projectName`. It is what
  SENTIO answers, spaces around it removed; `""` from the simulator before any `open_project`. The facts are seven
  queries now, `get_project` the last.
- **#409, the project check of a die move:** `wptool/checks/project.py`. It runs in the command, after the label is
  turned into (col, row) and before the first move: `projectName` must be SENTIO's open project, else 409
  `projectName '<given>' is not the open project '<reported>': open it first (OpenProject)`. Two choices of this ticket:
  (1) **it runs also for a move by `col` and `row` when `projectName` is given** (the ticket names the label move):
  SENTIO steps on the map of its open project either way, and a `projectName` that the tool takes and does not check
  would mislead; the ITS3 script sends `col` and `row` without `projectName`, so nothing changes for it. (2) The names
  are compared without case and spaces around them, and a `.trex` at the end of SENTIO's answer is dropped (the form
  of the answer is to be seen on WPMIT); any other form is refused, never taken as a match. A failed query is 500
  `Cannot read the open project from SENTIO: <text>` (the generic "failed on the machine"; the 503 of D15 is for the
  position query); a SENTIO that did not answer in time keeps its 503.
- **#409, the ticket's independence example of the label move changes with it:** "`MoveChuckRowColumn label=...`
  after an `OpenProject` of another project uses its own `projectName`" is now: the label is turned into (col, row) by
  the map of its own `projectName`, and the move runs only when SENTIO has that project open (409 when SENTIO still
  has the project of the earlier `OpenProject`). `tests/test_die_move.py::test_the_label_uses_the_project_of_the_
  request_not_an_earlier_open_project` opens the project "on SENTIO's own screen" (`sim.project = ...`) between them.
- **#409, the contact check is a check of the engine,** as the separation check: the spec option `to_contact=True`
  (registry; it needs a connection), and `Engine._check_machine` runs `wptool/checks/contact.py` after the separation
  check. `CONTACT_AREAS = frozenset({"Probing"})`, the same value as the simulator's `AREA_AFTER["move_chuck_wide"]`
  (a test ties them). An error of the area query is the 503 of the position query: the separation check's `_ask` is
  now `ask_position` and is shared (also by `GetChuckPosition`).
- **#409, the orientation check** (`wptool/checks/orientation.py`) runs in the command, before its first machine call,
  as the ticket says: in `OpenProject` after the separation check of the engine (so a mismatch has sent only the
  position query), in `InitProbing` before anything. The text ` (orientation not checked)` ends the message of
  `InitProbing` too, not only of `OpenProject` (the ticket names it for `OpenProject`; both open a project, and
  `orientationChecked` is in both replies).
- **#409, InitProbing:** the progress events have fixed step numbers (`of` 9 when the alignment project differs, 7 when
  the project aligns on itself; a step that is skipped after a failure leaves a gap). The failure text names every
  step that failed, the same way for each: `InitProbing failed at step <n> of <N> (<what>): <text>`, joined by `. `,
  and `The prober may still have '<alignment project>' open.` when the reopen failed (WPAgent says `Alignment failed:
  <e>` also when the separation or the focus failed; the review of #419 asked for one form). A SENTIO that does not
  answer in time (`MachineTimeout`, 503) and Ctrl+C or a signal behind another error end it at once, without the
  reopen: after a timeout the layer sends nothing more anyway.
- **#409, the review of #419: a project name holds no line break, no control character, no DEL and no comma.** The
  SENTIO library sends each command as one line (`open_project <name>, True` and `\n`), and only the ends of a name
  were stripped: against a fake SENTIO, `projectName=ER2_X<LF>move_chuck_contact<LF>map:step_die 5` sent a contact and
  a die move with no check, and every later answer was read for the wrong command. Two guards: (1) the parameter check,
  `Param(..., sentio_text=True)` and `wptool.params.check_sentio_text` (400 `Invalid value for '<name>': a line break
  cannot be sent to SENTIO`, also `the control character U+0009`, `a comma (SENTIO's separator of arguments)`), on
  `OpenProject.projectName`, `InitProbing.projectName` and `alignmentProject`, and `MoveChuckRowColumn.projectName`
  (not sent to SENTIO, but a name that the tool could never open). It is in the parameter check, not in the command,
  so that nothing at all is sent (not even the position query of the separation check), the check of a whole `run`
  file sees it, and `call` does not connect; `project_name()` of `wptool/commands/common.py` runs the same check for a
  later caller. (2) The last guard of the driver layer: `Machine._call` refuses any text argument with `\r` or `\n`,
  400 `<method>: a text with a line break cannot be sent to SENTIO (it would be more than one command)`, before it
  sends anything and before it marks the request touched; it covers the text parameters of #410 and #413 too.
  `describe` shows the rule only in the parameter's text, not as a field. Tests: `tests/test_sentio_text.py` (also with
  the real library over TCP to the fake SENTIO of `test_timeout.py`).
- **#409, the review of #419, tests:** a timeout of `get_project` keeps its 503 (`tests/test_die_move.py::test_a_
  timeout_of_the_project_query_keeps_its_503_and_nothing_moves`).
- **#409, small additions:** an empty or blank `projectName` (and `alignmentProject`) is 400 `The parameter <name> must
  not be empty` before any machine call, and the names are sent without spaces around them (as `Initialize`'s
  `address`); a lone `col` or `row` is 400 also next to a `label` (as the ticket says; WPAgent ignores it); the die maps
  wrapper (`wptool/diemaps.py`) refuses a wafer type that is not letters and digits (a path in the project name) before
  the package looks for a file, and without the shared package a label move is 500 with the install text of
  `Initialize`; `FindHome` and `RunPTPA` round the `correction` to 1 nm (3 decimals: the float differences of the
  readings, which stay as SENTIO gives them).
- **#409, tests:** `tests/test_orientation.py`, `test_contact.py`, `test_t3_commands.py` (every command: the calls in
  order, the separation check at contact, a failure of the machine, the same calls and reply after another history,
  no order check, the handler named in each command's code), `test_init_probing.py`, `test_die_move.py`,
  `test_flow_t3.py` (the flow of the ticket through the engine with the facts of each step, typed in `wptool shell
  --mock`, as a `run` file, the same replies through `call`, `run` and `serve`, and no module of `WPAgent/` nor a
  Kafka library loaded after the flow). Helpers: `tests/machine_steps.py`.
- **#410: the branch is cut from `409-wp-tool-project`, and its pull request goes into it**: #416 to #419 were not
  merged yet.
- **#410, the task of #409 (the check of a whole `run` file): a precheck in the command spec.** `@command(...,
  precheck=<function>)` (`CommandSpec.precheck`, `wptool/registry.py`). The function gets only the converted parameters,
  as keywords, and **no context**, so it cannot reach the machine: the registry refuses one that takes anything else
  (`_check_precheck`). `wptool.engine.validate` runs it right after `check_params`, so: `run` refuses a file with such a
  step before step 1 (exit code 2), `call` refuses the request before it connects, and the engine refuses it before the
  connection check and the separation check (400 also at contact, where it was the 409 of the separation check, and
  400 without a connection, where it was 503). A fault of a precheck that is not a `ToolError` is 500 in every mode
  (`run` and `call` catch only `ToolError`); Ctrl+C in it stays Ctrl+C. The prechecks: `MoveChuckRowColumn` (col and
  row together, or a label with `projectName`, a label that the die map knows: `wptool/commands/die.py::die_request`),
  `OpenProject` (an empty name, the orientation check), `InitProbing` (empty names, the orientation check),
  `MoveChuckXYPrecise` (the absolute targets). The commands run the same rules again before their first machine call.
  So that a label line and a log line come once: the precheck reads the die map with `label_to_die(..., quiet=True)`
  (the line that the die maps print is dropped there; the move prints it) and calls `orientation.check(...,
  quiet=True)` (no "not checked" log line there). Tests of #409 changed with it: `test_die_move.py::
  test_each_refusal_is_400_and_sends_nothing`, `test_an_unknown_label_is_400_and_sends_nothing`,
  `test_orientation.py::test_open_project_with_a_mismatch_sends_nothing` (nothing is sent now, not even the position
  query), `test_flow_t3.py::test_call_run_and_serve_give_the_same_reply` (`run` ends with 2 for such a request; `call`
  and `serve` give the same 400). New: `tests/test_precheck.py`.
- **#410, the text parameters:** none of the 7 commands has a free text parameter; `position` is one of three fixed
  words (a choice), so no `sentio_text` is needed. The last guard of the driver layer (#409) covers them anyway.
- **#410, `position`:** the choices are taken as written, not in any case (WPAgent and the shared driver compare
  exactly; `relative` is 400). The order of the choices is the ticket's: `Zero`, `Relative`, `Center` for
  `MoveChuckXY` (the driver layer's `REFERENCES`), `Relative`, `Zero`, `Center` for `MoveChuckXYPrecise`
  (`wptool.moves.REFERENCES`).
- **#410, MoveChuckXYPrecise, more than the ticket:** (1) one absolute target without the other is 400 (`abs_target_x
  and abs_target_y come together: give both, or neither`; WPAgent ignores a lone one, line 142); (2)
  `precise_move` itself raises `ValueError` before any machine call for an unknown reference, an absolute target with
  `Zero` or `Center`, a lone absolute target, and a negative `max_iterations` or `correction_settle_s` (a guard for a
  later caller; the command's checks come first); (3) a position read that is not a finite number (NaN, inf) stops the
  loop with `MachineError` (500) before the next move: the library formats the numbers of `move_chuck_xy` with
  `str.format`, so a NaN would reach SENTIO as `nan`; (4) the reply also has `target` `{x, y}` (the result also has
  `start` and `precision_um`); (5) `Center` (one plain move, no read after it, as WPAgent) gives `x`, `y`, `error`,
  `target` and `reached` as `null` and `iterations` 0; (6) at most 100 for `max_iterations` (the review of #420, below;
  the ticket gives no maximum). The log lines of the loop are WPAgent's prints, at INFO, without the emoji.
- **#410, GetChuckXY:** a position that is not a finite number is 500 `SENTIO gave a chuck position that is not a finite
  number: ...` (a NaN would make the data of the reply fail as JSON).
- **#410, the four corner moves are written out** as four functions (each names its WPAgent lines; a test reads them),
  with the offsets as constants `TOP_LEFT_UM`, `TOP_RIGHT_UM`, `BOTTOM_LEFT_UM`, `BOTTOM_RIGHT_UM` of
  `wptool/commands/xy.py`. The signs are those of the handlers (`WPTestingActions.py` lines 1756-1757, 1783-1784,
  1809-1810, 1835-1836), the same as the ticket.
- **#410, the flow files:** the labels of the two dies are BAM05 and BAM12 (ER2 babyMOSAIX), SEG1 and SEG3 (ER2
  MOSAIX), BAM04 and BAM12 (ER2B babyMOSAIX), SEG0 and SEG4 (thinned). `InitProbing` carries the orientations too. The
  first comment also says the D20 rule. `WPTool/.gitignore` ignores `examples/config-WPMIT.yaml`, the copy with the real
  address.
- **#410, the tests:** the XY moves are in the tables of `tests/test_t3_commands.py` too (`MOVES`, `FAILURES`, the 503
  without a connection), as #409 asked: so the success path, the 409 at contact and the independence of each request
  (D10) cover them. `tests/test_xy_commands.py`: every XY move against every position that the separation check refuses
  (`In Contact`, `In Hover`, `In Default` in `Probing`, after a Z move) and an error of the query, relative moves from
  three start positions, twice in a row. `tests/test_production_flows.py` checks the facts after each step against a
  small model of the simulator (`Expected`), the commands of each file, its first comment, and that a flow stops at the
  first error (a failed `RunPTPA`, a refused contact: no step after it, the machine given back). The ITS3 order is in a
  helper, `tests/its3_steps.py`: the dies BAM00 (-3, 0) and SEG1 (0, 1) of `ITS3TestAgent/run_list.csv`, with
  `re_enable_ptpa` and PTPA (both `SetPTPA`), `user` and `waferAgentName` on every request, the offset `[0,
  23474.965]` of the config `ER2B_Pad` with the BAM project (as the ticket says; only `ER2B_Pad` sends it in
  production), and `move_error_um = (1.5, -2.0)` during the precise moves (one correction each). More than the ticket:
  no XY move of the order is sent at contact, and the undo without its `MoveChuckSeparation` is 409.
- **#410, the review of #420: two limits of the precise move that WPAgent does not have (a behaviour that changes on
  purpose).** (1) `max_iterations` at most `MAX_ITERATIONS = 100` (`wptool/moves.py`; the most that WPAgent's own
  sequences ask for, `WPAgent/sequencer/DebugWaferGrid.yaml` line 97): 400 `Invalid value for 'max_iterations': 101 is
  above the maximum 100`, and a `ValueError` in `precise_move`. (2) No correction larger than `MAX_CORRECTION_UM = 50`
  µm on an axis: before it would send one, the loop raises `CorrectionTooLarge` (a `ToolError`, 500) with `Precise move
  stopped before correction #<n>: (<cx>, <cy>) µm is larger than the limit of 50 µm on an axis, so the stage did not
  follow. The chuck is at x=..., y=... (target x=..., y=...); the correction was not sent.` Why: WPAgent's loop has no
  limit on a correction. A stage that does not follow gets 2e, 3e, 3e; one that moves the wrong way gets corrections
  that keep growing (10, 35, 70 µm for an error of 5 µm, `tests/test_moves.py`); after a first move that did not happen,
  the first correction is twice the whole move (46.9 mm for the offset of the ITS3 config `ER2B_Pad`). A normal first
  correction is about 11 µm in x and 21 µm in y (twice the drift of one move that WPAgent's comment gives). The run on
  WPMIT confirms the 50 µm (the checklist below).
- **#410, the review of #420: every coordinate that the precise move sends is rounded to 1 nm** (`SENT_DECIMALS = 3`,
  `wptool.moves.sent`), and -0.0 is sent as 0.0: the first move, every correction, the `Center` move. The library writes
  the numbers with `str.format`, so the float rest on an axis that is on its target (3.6e-12) was sent as
  `move_chuck_xy R, -3.637978807091713e-12, ...`. The target is still the one of the values of the request (as WPAgent);
  the coupling is learned from what was sent.
- **#410, the review of #420: `examples/flows/ITS3-order-WPMIT.yaml`**, the ITS3 order with the values of the WPMIT
  checklist (the dies BAM00 and SEG1 by col and row as the script sends them, `MoveChuckXY x=15 y=0`, the precise offset
  `x=0 y=10` and its undo, the orientations `West`/`West` that #412 adds to the script), from `Initialize` and
  `MoveChuckSeparation` to `Disconnect`, 43 steps, each numbered in a comment. It is not one of the eight production
  flows (`tests/test_production_flows.py` keeps them apart): its tests compare it with `tests/its3_steps.py`, check the
  numbers, and run it on the simulator.
- **#410, the review of #420: git ignores every config and log of `WPTool/`** (`WPTool/.gitignore`): `[cC]onfig-*.yaml`,
  `.yml`, `.json` and `*.log` in any folder, but `!/examples/config-mock.yaml` and `!/examples/config-WPMIT.example.yaml`.
  `tests/test_production_flows.py::test_git_ignores_every_config_but_the_two_examples` asks `git -c core.ignorecase=false
  check-ignore --no-index` (case-sensitive as on Linux; `--no-index` also for the tracked examples); it is skipped
  outside a git work tree (a `git archive` copy).
- **#410, the review of #420, tests:** the order of a correction (the move, the wait, the read); the two limits; the
  rounding (no exponent form, no -0.0); the reply's `x`, `y` are the read position, not the target (a case within the
  precision with an error left); a SENTIO timeout in the middle of the loop (503, no correction, the connection closed);
  Ctrl+C in the settle wait (`run` ends with 130, no more moves, `local_mode` and the close); Ctrl+C behind another
  error of a precheck; the registry refuses a positional precheck; the "not checked" line of the orientation check is
  logged once; `tests/its3_steps.py` against an order written out in `tests/test_its3_order.py` and against the
  script, its configs and run lists (skipped without `ITS3TestAgent/`); `test_flow_t3.py` writes its expected precheck
  refusals itself (`PRECHECKED`) instead of asking `validate`.
- **#410, the review of #423: at most 10 s for `correction_settle_s`** (`moves.MAX_SETTLE_S`; 400 above it, and
  `precise_move` raises `ValueError`). WPAgent's own values are 0.1 and 0.2 s; a value in milliseconds (200) would wait
  200 s after each of up to 100 corrections, with every other request behind it.
- **#410, the review of #423: the workflow `wp-tool.yml` runs on a change of `ITS3TestAgent/**` too**:
  `tests/test_its3_order.py` and `tests/test_its3_order_compat.py` read the ITS3 script, its configs and its run lists,
  and run the script's own code, so a change there could break them without running them.
- **#411: the branch is cut from `410-wp-tool-xy-flows`, and its pull request goes into it**: #416 to #420 were not
  merged yet.
- **#411, a request is written only when no other one is in flight** (`WpToolClient._send`). The ticket writes the
  request at once, and the next `call()` is answered after the late reply of a request that timed out. The client
  waits for that late reply before it writes the next request; a call whose own timeout ends first raises
  `TimeoutError` with `<command> was not sent: the WP tool still runs <command> (an earlier request, id ...)`, and the
  tool never runs it. Why: the timeouts of a WPAgent script (30 s by default, 60, 90, 600 in the ITS3 script) are far
  below the 900 s of the tool's answer limit. With the ticket's order, one timeout of a long command queues every
  later command behind it: the script takes each one for failed (`timeout`) while the tool runs them all later, moves
  too. The pairing stays by `id`; Ctrl+C in a waiting call leaves the request as a timeout does. Tests:
  `tests/test_client.py::test_a_call_is_not_sent_while_the_tool_runs_a_request_whose_caller_gave_up`,
  `test_a_timeout_raises_and_the_next_call_gets_its_own_reply`. **What it does not prevent** (the review of #421): a
  command that timed out still runs, and the script's own state after it can be wrong. After an undo of a precise
  offset times out, `revert_precise_offset` keeps `_pending_offset`; the next revert's `MoveChuckSeparation` waits for
  the first undo, succeeds, and the second undo runs: the chuck moves back twice. #412 must handle it (see the
  findings for #412).
- **#411, a reply without `id` answers the request in flight** (the ticket: it is logged at ERROR). It is logged at
  ERROR and also returned to the waiting call: only one request is in flight, and the tool gives a reply without `id`
  only to a line that it could not read (contract rule 5), so it is that request's, and the tool did not run it.
  Without that the call would wait for ever. The client also refuses, before it sends anything, what the tool could not
  read: NaN and infinity (`allow_nan=False`; `ValueError`), a key that is not a text, params that are not a mapping, an
  empty command (`TypeError`). The line is ASCII JSON (`\u` escapes) and ends with `\n`.
- **#411, `close()` of a tool that still runs a request only closes its input**, without `Shutdown`: a `Shutdown` would
  be read after that command anyway, and the end of the input says the same (contract rule 7). The tool ends after the
  command with exit code 0, and a call of another thread still gets its reply. `timeout` is one deadline for
  `Shutdown` and the end of the process; then the signal, `SIGNAL_WAIT_S = 10` s, then the kill.
- **#411, the signal and the kill reach the whole process group.** Linux: `os.killpg(pid, SIGTERM)` (the tool is the
  leader of its own session), so a `command` that does not `exec` the tool (a shell around it) still reaches it
  (`tests/test_close.py::test_on_linux_the_signal_goes_to_the_whole_process_group`); the kill is `killpg(SIGKILL)`,
  and on Linux the tool counts as ended only when its whole process group has ended (`os.killpg(pid, 0)`), because
  such a shell can end at SIGTERM while the tool behind it runs on. Windows: `CTRL_BREAK_EVENT` to the group, as the
  ticket says; the kill is `taskkill /F /T /PID <pid>`, then `Popen.kill()`: `cmd /c` around the tool, killed alone,
  leaves the tool running (seen). The `python.exe` of a venv and `wptool.exe` end their child with them (see
  "Facts"). Test: `tests/test_close.py::test_a_wrapper_around_a_tool_that_ignores_the_signal_is_killed_with_the_tool`
  (`sh -c` on Linux, `cmd /c` on Windows).
- **#411, `stderr` also takes an object without a file descriptor** (`io.StringIO`, a stream of a logger): the client
  pipes the error output and copies its text from a thread (`_copy_error_output`), which keeps reading when the target
  fails, so that a full pipe never blocks the tool. `subprocess.PIPE` and `subprocess.STDOUT` are refused
  (`ValueError`): nobody would read the pipe, and the standard output carries only the protocol lines.
- **#411, the waits of the client are steps of 0.1 s** (`STEP_S`) on a `threading.Lock` per request, never an `Event`,
  `Condition` or `Queue` (#407): Ctrl+C comes out of a waiting call within 0.1 s, on Windows too, as
  `KeyboardInterrupt`. A process that has ended while its output pipe stays open (a child of the tool holds it) counts
  as ended after `END_WAIT_S = 2` s.
- **#411, `call()` and `close()` from `on_event` raise `RuntimeError`**: `on_event` runs in the thread that reads the
  replies, which would wait for itself. An exception in `on_event` is logged, and the reader goes on.
- **#411, `WPAgentStyleClient` has more than the ticket:** `initialize_timeout=120.0` (the ticket gives `Initialize` no
  timeout: a SENTIO that does not answer would hold the constructor for up to 900 s); a timeout or the end of the tool
  during `Initialize` also closes the tool and raises `WpToolStartError` (the ticket names the `Error` reply); the
  module constant `CLOSE_TIMEOUT_S = 30.0`; the attribute `client` (the `WpToolClient`, for the replies as the tool
  writes them); a context manager; `close(timeout=None)`. `NOT_SENT` is a `frozenset`. `send("Initialize")` that
  succeeds makes `is_listener_alive()` true when the client was made with `initialize=False`.
- **#411, the `data` of an `Error` reply and of a reply to a command of `NOT_SENT` comes from the last `status` event
  that the client has read** (since the review of #421 only its `proberConnected`, see below): the event comes after
  the reply line (#407), so right after a connect or a disconnect it can be the one before.
- **#411, `test_close.py` on Windows: `_Wait seconds=5`, not 60.** On Windows `CTRL_BREAK_EVENT` reaches Python only
  after `time.sleep` has ended (#408), so with 60 s the tool would be killed, not end by the signal. With 5 s it ends by
  the signal within the 10 s (exit code 149), as on Linux with 60 s (143).
- **#411, `wptool/__init__.py` keeps `TOOL_NAME` and `CONTRACT_VERSION`** next to `__version__` (the ticket: only
  `__version__`): constants, no import. `tests/test_client.py::test_the_module_imports_only_the_standard_library` checks
  in a new Python that `import wptool.client` loads only modules of the standard library and `wptool`,
  `wptool.client` (and `wptool.compat` only `wptool.client` more): no `yaml`, no `sentio_prober_control`, no
  `svt_wp_core`.
- **#411, tests more than the ticket:** `tests/fake_tool.py`, a fake `serve` for what the real tool never gives (replies
  without `id`, lines that are not JSON, a reply with the `id` of no request, a tool that ignores the signals and the end
  of its input, one that is never ready, one that ends at a request, one that closes its output and runs on, one that
  ends while a child of it keeps its output open); the ITS3 script's own code through
  `wptool.compat` (`tests/test_its3_order_compat.py::test_the_its3_script_runs_its_order_through_compat`: the helpers
  of its `WPAgentClient` on `WPAgentStyleClient`, the runner's `_wp_initialize`, `_wp_move_to_die`,
  `_change_wp_project` and the cleanup of `run()`; the tool gets exactly `tests/its3_steps.py::ORDER`; skipped without
  `ITS3TestAgent/`; the script's `confluent_kafka` and `tqdm` are stubs there); Ctrl+C in the middle of a call on both
  systems (`_thread.interrupt_main` in a child script, `tests/test_process_group.py`); a script that ends with an
  exception or with `os._exit` (the end of the input).
- **#411, the review of #421: two waits, each of at most `timeout`.** One deadline covered the wait behind an earlier
  request and the wait for the reply: `_Wait 1.0` with `timeout=0.1`, then `_Wait 0.3` with `timeout=1.0`, and the
  second was written after 0.9 s and timed out at 1.0 s while the tool ran it. Now the reply has its whole `timeout` from
  the write on (as the ITS3 script's own `WPAgentClient`, `its3_test_agent.py` lines 191-192), and `timeout` is also the
  limit of the wait behind the earlier request. A call can so take up to twice its timeout (docstring, README). Tests:
  `tests/test_client.py::test_the_reply_has_its_whole_timeout_from_the_write_on`, and the limit of the first wait in
  `test_a_call_is_not_sent_while_the_tool_runs_a_request_whose_caller_gave_up`.
- **#411, the review of #421: `WpToolNotSent(TimeoutError)`** for a request that the client did not write. Compat keeps
  `status: "timeout"` for both, puts the client's text in `output` (not `No reply within <t>s` any more), and adds
  `"sent": false` or `"sent": true`; the script reads only `status` and `output`. Test:
  `tests/test_compat.py::test_a_timeout_reply_says_whether_the_command_was_sent`.
- **#411, the review of #421: nothing is left in flight by Ctrl+C before the write.** Ctrl+C after the request was made
  the one in flight and before its line was written left a request that the tool never got, and every later call waited
  for it (for ever with `timeout=None`). Now the claim is inside the `try` (`_send`: `_claim`, then `_write`), and an
  exception before the write started clears the request. **Round 2 of the review: a Ctrl+C during or just after the
  write keeps the request in flight.** Clearing it there (as the first fix did) let the next call (the ITS3 cleanup)
  be written while the tool still ran the cut command, so that its reply deadline could end before the tool even read
  it (finding 1 again), and half a line in the pipe was read together with the next line (a 400 without `id` given to
  the wrong call). So: `request.started` is set right before each write of `_write_all`, with no call of Python code
  between (a Ctrl+C is raised between two steps of Python code: before it no byte went out, after it bytes may have);
  `request.written` after `_write_all`. An exception before the start clears the request; after the start it stays in
  flight, abandoned, and every later call is written only after its reply (`WpToolNotSent` covers the time behind it).
  A write cut before its end is ended with `\n`, best effort: the tool answers a broken line with a 400 without `id`,
  which goes to the cut request and is dropped; after a whole line it is a blank line, which the tool skips. The
  start is marked inside `_write_all`, not before the call of it, because Python checks for Ctrl+C at the start of a
  function: marked before the call, a Ctrl+C there would keep in flight a request of which nothing went out (the `\n`
  is then a blank line without a reply, and every later call would wait for ever). Left: a write that a signal cuts
  before its first byte because the pipe is full (EINTR) counts as started; the pipe is full only when the tool no
  longer reads its input. Tests: `tests/test_client.py::test_ctrl_c_before_the_line_is_written_leaves_nothing_in_flight`,
  `test_ctrl_c_just_after_the_line_went_out_keeps_the_request_in_flight`,
  `test_ctrl_c_halfway_through_a_line_ends_it_and_the_next_call_gets_its_own_reply`.
- **#411, the review of #421: compat's own data has no address.** The `data` of an `Error` reply and of a command of
  `NOT_SENT` is `{"proberConnected": <bool>}`, no more the whole last status (which has `machine.address`): the ITS3
  script logs whole replies, and its run is noted on a public issue. The tool's own reply data is unchanged.
- **#411, the review of #421: `serve` of #407, a host that dies during a command.** The reply could not be written, and
  the tool ended with `wp-tool failed`, a traceback and exit code 1. Now a failed write of the protocol (`OSError`) is
  `OutputClosed` (`wptool/modes/serve.py`, `ServeWriter`): `serve` ends as at the end of its input (the Shutdown path:
  `local_mode()`, the close), with one log line `The output of the tool cannot be written (...): the host has gone; the
  tool ends` and exit code 1; the file of the output is pointed to the null device, so that the flush at the exit of
  Python does not fail too (that would give exit code 120). A `progress` event that cannot be written is dropped, so the
  command runs to its end, as after the end of the input. Tests: `tests/test_serve.py::test_a_host_that_dies_during_a_
  command_ends_serve_with_1_and_the_machine_back`, `test_a_progress_event_that_cannot_be_written_lets_the_command_end`.
- **#411, the review of #421, smaller:** `close()` is typed `int | None` (None: the tool still ran after the kill), a
  second `close()` gives the same code (tested after a signal and after a crash), `cwd` is tested (a relative config
  and its relative log); the workflow has `timeout-minutes: 30`; the error output is still read when its target fails
  (`test_the_error_output_is_still_read_when_its_target_fails`); a real Windows Ctrl+C test
  (`tests/test_process_group.py::test_on_windows_ctrl_c_in_the_console_reaches_only_the_script`): the script runs in
  a hidden console of its own and sends Ctrl+C to it (`GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0)`); the tool does not
  see it, and the cleanup runs through the tool; the control `same-group` (the tool in the group of the script) ends the
  tool and fails the cleanup. The script first restores normal Ctrl+C processing for itself (`SetConsoleCtrlHandler(None,
  False)`): a process started by a test runner can inherit "ignore Ctrl+C", and then neither case saw it.
- **#413: the branch is cut from `411-wp-tool-client`, and its pull request goes into it**: #416 to #421 were not
  merged yet, and the stack stays in one line (the ticket needs only #410, which is below it).
- **#413: the five commands are `wptool/commands/heights.py`.** The driver layer had every call they need
  (`move_chuck_z`, `move_chuck_offaxis_area`, `move_chuck_xy`, `set_contact_height`, `set_overtravel`,
  `enable_overtravel`, `get_current_working_area`): no new method, no change of the simulator, no new state.
- **#413, SetContactHeight, the rule "above 0" is a precheck** (`_set_contact_height_precheck`), so nothing is sent, `run`
  refuses a file with such a step before step 1 (exit code 2) and `call` does not connect; the command runs the same
  rule again. The text has the form of the parameter check of the tool: `Invalid value for 'contactHeight': 0 is not
  above 0 (a contact height in µm)` (WPAgent: `Invalid contactHeight 0: must be a positive number (µm)`). NaN and
  infinity are not numbers for the tool (#407): `400 Invalid type for 'contactHeight': expected number`. The schema has
  no `minimum` (an exclusive minimum is not a field of `Param`); the description says "above 0".
- **#413, SetContactHeight, an error of the work area query is 503** `No answer from the machine to the position query:
  <text>` (`ask_position`, as the separation check and the contact check; the area is the first part of SENTIO's
  position hint, D15), not WPAgent's 500. The refusal in the off-axis area keeps WPAgent's text and rule (`OffAxis` in
  the name of the area, as written). The message is WPAgent's: `Contact height set to <h with 2 decimals> µm` (the
  inventory shortens it to `<h> um`).
- **#413, the numbers sent:** `DisableOvertravel` sends the int 0, as WPAgent (`set_chuck_overtravel_gap 0`);
  `SetChuckOvertravel` sends the gap as the float of the request (`set_chuck_overtravel_gap 20.0`), as every number
  parameter of the tool (#407), where WPAgent sends `20` for a JSON integer. `MoveChuckZ` answers `Moved chuck to
  z=9000.0` for the same reason.
- **#413, MoveChuckSafePosition reads the facts after its three moves** (WPAgent reads none there: no
  `update_current_info`, and it writes "Separation" into its global of the Z position, line 310; the tool writes
  nothing). `data.position` is what was sent (x and y from SENTIO's center, z with the `Zero` reference), not a reading:
  the facts have the reading. A failed move stops the sequence.
- **#413, describe:** the summary of `DisableOvertravel` says that the overtravel stays switched on; the description of
  `contactHeight` says "above 0" and that the tool remembers no height.
- **#413, tests more than the ticket** (`tests/test_heights.py`): every move refused at contact, in hover, `In Default`
  in `Probing`, after a Z move in `Probing` and on an error of the query (503), with nothing moved and nothing set; a
  failed move in the middle of the safe position and a failed first call of the overtravel commands send nothing after
  it; the same request twice sends its calls twice, also after a change on SENTIO's own screen; a failed read of the
  facts keeps the `Success`; the module and the specs are the same after all five (nothing kept, D10); the same values
  are sent after another history; `call`, `run` and `serve` give the same reply; what the separation check does after
  the Z moves on the simulator. The shared tables of `tests/test_t3_commands.py` (`MOVES`, `FAILURES`, `INDEPENDENT`
  and its `HISTORY`, the 503 without a connection, the levels, the handlers), `test_describe.py` (32 commands),
  `test_precheck.py` and `test_sentio_driver_calls.py` have the five commands.
- **#413, the review of #422:** (1) the guard on the target height of the Z moves waits for the owner's decision (the
  open question in "Findings for later tickets"); `tests/test_heights.py::test_open_question_*` pin what the tool does
  today. (2) The WPMIT steps of #413 are rewritten (below): Z1 read at separation in `Probing`, a `MoveChuckZ` only
  after a reply that shows it, no `MoveChuckZ` up and no `MoveChuckSafePosition` until the decision, the overtravel of
  every chuck site written down and restored, the record as a comment on #405. (3) A failure after a first call that
  changed the machine says what that call left: `SetChuckOvertravel failed: <text>. The overtravel was switched on
  before the gap was set, so it is on now, with the gap it had before.`, and for `DisableOvertravel` (when the switch
  fails after the gap) `... The gap was set to 0 before, so it is 0 now; the overtravel is on or off as it was
  before.` (`_then` in `wptool/commands/heights.py`: a `ToolError` keeps its code and text, so a timeout keeps its 503;
  Ctrl+C behind an error stays Ctrl+C). The README says that `contactHeight` has no limit but "above 0" and what a
  wrong value does. (4) Tests: a negative gap is sent as given; the switch is `True` itself, not 1; the `position` of
  the safe position is what was sent, not a reading; the open question pinned. (5) The summary of `MoveChuckZ` names
  the two pairs that the separation check allows. (6) `SetContactHeight` finds `OffAxis` in the area name in any case
  (`Offaxis`, the library's spelling, is refused too). (7) The library's `enable_chuck_site_overtravel` sends the hover
  command ("Facts"); it is not on the tool's path, so the driver layer does not change: the exact text of each of the
  five commands is pinned through the real library over TCP (`test_the_exact_text_that_goes_to_sentio`), and the bug
  in a test (`test_the_bug_of_the_library_that_the_tool_does_not_use`).
- **#413, decided by the owner on 29 Nov 2026: no guard on the Z moves now; it waits for the run on WPMIT.** No code
  change: `MoveChuckZ` and `MoveChuckSafePosition` stay as WPAgent has them, and the three
  `tests/test_heights.py::test_open_question_*` stay as they are (they pin today's behaviour, so that a guard, if the
  run asks for it, starts from failing tests). Until the guard is decided from the record of that run, the WPMIT steps
  of #413 keep their rules: every `MoveChuckZ` only down, after a reply that shows the start its step names, and no
  `MoveChuckSafePosition`. Their step 4 (E2E-H04 of the end-to-end tests) answers the question: whether SENTIO keeps
  the chuck's height when it changes the work area, from the off-axis area to the probing area; with the separation
  height of the probing area (Z1) and the z after `MoveChuckOffAxis` (Z0). The options to decide from it: refuse a z
  above the separation height of the site, or `MoveChuckZ` only downwards. Step 4 runs only when Z0 is not above Z1; if
  it is, the record says so and the question stays open (a Z move to below the lower of the two would answer it).
- **#413, the review of #423: what SENTIO has after a setting is read back, not taken from the request.** The facts
  have no heights, so the replies of `SetContactHeight` (`contactHeight`) and `SetChuckOvertravel` (`overtravelGap`)
  only repeated the request, and nothing showed that `DisableOvertravel` leaves the overtravel on. Now
  `SetContactHeight` reads `get_contact_height()` after the setting, and the two overtravel commands read
  `get_overtravel()`, a new query of the driver layer that the shared driver lacks (`LIBRARY_QUERIES`: the library's
  `get_chuck_site_status Wafer`, overtravelActive, and `get_chuck_site_heights Wafer`, the overtravel distance; the
  simulator has it as `get_overtravel()`). The replies: `contactHeight` (SENTIO's; another value than the one sent is
  a warning in the log), `overtravelActive` and `overtravelGap`. A failed read is the 500 of the command with what was
  set (`_then` returns the value now). PTPA cannot be read: the library has no query for it (`SetPTPA` says so in its
  comment). What goes to SENTIO is pinned over TCP (`test_the_exact_text_that_goes_to_sentio`). The run on WPMIT checks
  the read-backs: `SetChuckOvertravel overtravelGap=<the site's gap>` must answer that gap and `overtravelActive: true`.
- **#409, #413, the review of #423: four commands with the separation check do not move the chuck** (see Facts). The
  plan counted them as moves because that was not known. No code changes: they keep `moves_chuck=True` as a guard
  (the flows and the ITS3 script send them at separation; what SENTIO does with them at contact is not recorded). The
  docs call the column "Separation check" now (`WPTool/docs/commands.md`, `machine.md`, the tool contract) and say
  which commands keep it without moving and which move without it (`InitProbing`, `MoveChuckContact`,
  `MoveChuckSeparation`). The table also says what the tool's replies have and WPAgent's do not (`alignDie` of
  `InitProbing`, `focus` of `AutoFocus`), that `InitProbing` names no ASIC family (no DB), and why a label move needs
  `projectName` (WPAgent takes its `g.projectName`). `ShowStatus`, `GetChuckPosition` and `GetChuckXY` say "it only
  reads" instead of `changesMachine` false. The comments of the specs and the tests say the same. `AutoFocus` was
  counted with them for a day, as moving the microscope only; it moves the chuck a little (see Facts).
- **#408, the review of #423: `address` and `port` of `Initialize` stay, for a host.** People take the machine from the
  config; the WP agent of #425 starts `wptool serve` without a config and sends the address of its DB machine record
  with every `Initialize` (A3 of its plan: the address is never kept, a changed record counts at the next connect,
  without a restart of the tool). Without the parameters the agent would write a config file per record and restart
  the tool on every change. `WPTool/docs/commands.md` ("Who gives the address") and `modes.md` (the config) say so.
- **#426: the branch is cut from `405-wp-tool`, and its pull request goes into it** (a ticket of the tool for the
  agent of #425; decision A20 of that plan). After the merge, `425-wp-agent-next` is rebased onto `405-wp-tool`.
- **#426: `Machine.is_alive()` itself no longer counts as touching the machine**, rather than a second path beside it:
  the driver's `is_alive()` is still reached only through it (D19), and it sends nothing, so nothing is to be given
  back after it. `_call` has `touch=False` for it. `Initialize` ("already connected") calls it too; its facts touch the
  machine anyway. `tests/test_driver_layer.py::test_any_call_marks_the_machine_touched` no longer lists `is_alive`, and
  `test_the_alive_check_does_not_mark_the_machine_touched` is new.
- **#426: `Machine.alive_checked`.** True after an `is_alive()` that found the connection alive, until the next call;
  the engine does not check again what a command checked last. Without it a `ShowStatus` whose facts had errors on a
  live connection would check three times (before the read, after it, and in the engine). An `is_alive()` that found
  the connection dead leaves it false, so the engine still closes a connection that `Initialize` found dead.
- **#426: the early end is an error of the operating system before the limit**: a `TimeoutError` with an errno (the
  keepalive and `TCP_USER_TIMEOUT` give `ETIMEDOUT`) that came before `ANSWER_TIMEOUT_S`. The ticket says only
  "measure the time"; Python's own socket timeout (`TimeoutError("timed out")`, no errno) comes only at the limit, but
  `tests/test_xy_commands.py::test_a_timeout_in_the_middle_of_the_loop_is_503_and_nothing_more_is_sent` fakes it at
  once, and with the time alone it would read as an early end. The text is in `MachineTimeout(seconds, lost)`
  (`wptool/driver.py`, `lost_text`), so the separation check keeps it, and later calls of the same request are refused
  with it (`Machine.lost`). The answer `Error: <error>` of the SENTIO driver's `get_chuck_position` (it catches every
  error) is read the same way since the review of #440 (the owner's answer): the text of the system's timeout error
  before the limit (`[Errno 110] ...` on Linux, `[WinError 10060] ...` on Windows; `wptool.driver.EARLY_END_ERRORS`,
  `is_early_end`) is an early end, `Error: timed out` or any `Error:` answer after the limit the timeout, any other
  `Error:` answer an ordinary failure (`MachineError`).
- **#426: a dead connection is closed with `Connection.close()`**, as on the timeout path: `*LOCAL` (it waits for no
  answer; on a dead socket it fails at once, and the driver layer logs it), `disconnect()`, the lock. On the simulator
  the dropped link refuses `*LOCAL`, so the calls are `is_alive`, `disconnect`.
- **#426: `ShowStatus` counts a connection where SENTIO did not answer in time (or a read ended early) as dead**: it is
  closed at once, and the reply is that of a tool that is not connected (`... not connected (the connection to the
  machine was lost)`, no facts). Before, the reply had the facts with the text of the timeout, `proberConnected: true`,
  and the connection was closed after the reply. The other commands keep their reply (the rule of the ticket).
- **#426: `ShowStatus` on a live connection now calls `is_alive` before the facts** (point 3 of the ticket): one entry
  more at the start of its calls. No existing test pinned the calls of `ShowStatus`.
- **#426: the test of `TCP_USER_TIMEOUT` uses two connected TCP sockets, not `socket.socketpair()`** (the ticket says
  "a socket pair"): on Linux `socketpair()` gives Unix sockets, which have no TCP options. `tcp_pair()` of
  `tests/test_host_support.py`; and on the real socket of the shared driver, through the fake SENTIO of
  `tests/test_timeout.py` (Linux only).
- **#426: `UNACKNOWLEDGED_TIMEOUT_S` is in `wptool/connection.py` beside `ANSWER_TIMEOUT_S`, and the connection passes
  it to `Machine.limit_answer_wait(seconds, unacknowledged_s)`**: the driver layer cannot import the connection (the
  connection imports it). `Machine.unacknowledged_timeout_s` is 30.0 on Linux and None elsewhere.
- **#426: `--no-log-file` also sets the level of the root logger to that of the error output**: without a file, no
  record below it is made.
- **#426: `_Sim` is kind `OFFLINE`** (no connection, no separation check, no `local_mode()`, no facts;
  `needsConnection` false), and it is refused with 400 for a parameter that its action needs and lacks, or does not
  take. It checks its parameters in the command, not in a precheck: `tests/test_precheck.py` pins the list of the
  commands with a precheck (the commands of step 1). `_Sim delay` sleeps after the call is recorded in `calls`, before
  a pending `failNext` is raised.
- **#426: the simulator's new hooks** (`wptool/simulator.py`): `gone` with `go_away()` (sets `gone` and drops every
  link; a new link while `gone` is dropped from the start), `delays` with `delay(method, seconds)`, `restore()` (clears
  `gone`, every delay and every pending `fail_next`). `drop_connections()` (a restarted machine, which is still
  reachable) is unchanged; `_Sim dropConnection` is `go_away()`.
- **#426: the existing tests that changed** (the rule of the ticket: only where they assert the exact calls after a
  failed request, the key list of `describe`, or the old behaviour of the alive check): one `is_alive` before the
  `local_mode` of a failed request in `test_contact.py` (2), `test_die_move.py` (3), `test_finish.py` (3),
  `test_heights.py` (10 asserts), `test_init_probing.py` (8, through `FAILED_GIVE_BACK`), `test_its3_order.py` (2),
  `test_precheck.py` (1), `test_production_flows.py` (1, from the log), `test_separation.py` (1),
  `test_t3_commands.py` (3), `test_xy_commands.py` (4); `test_describe.py` (the key `needsConnection`, and
  `ShowStatus` has the parameter `facts`), `test_shell.py::test_help_of_a_command` (the help of `ShowStatus` lists
  `facts`; `Shutdown` is now the example of "parameters: none"), `test_driver_layer.py` (above).
- **#405, the PoC as one commit on `master` (5 Dec 2026).** The pull requests of the tickets (#415, #417 to #422) are
  closed; `405-wp-tool` is one commit, `#405 :: WP Tool :: PoC`, on `master` after the squash of the users and roles
  (#424) and #458. #458 changed four of the WPAgent files that `Shared/svt-wp-core` copies (`drivers/WPSentioProber.py`,
  `utilities/WPDieMaps.py`, both map files): the copies follow WPAgent at `2a49569b` now (`SOURCE_COMMIT` of
  `tests/test_twins.py`, the headers, the README of the package). What follows from it in the tool: (1) the shared
  driver has `get_overtravel()` (the gap of the wafer site) now, so the driver layer calls it for the gap, and asks the
  SENTIO library only whether the overtravel is on (`LIBRARY_QUERIES`: `get_overtravel_active`; the simulator has both).
  The layer kept its `get_overtravel()` -> (active, gap), and SENTIO gets the same two commands in the same order
  (`get_chuck_site_status Wafer`, `get_chuck_site_heights Wafer`); without the change the layer would have called the
  driver's method, which gives only the gap, and the read after `SetChuckOvertravel` and `DisableOvertravel` would fail
  on a real machine. (2) The ER2B map has no die `BAMTest` any more: the tests use `BAM02` (-3, 1). The die range of the
  simulator is the same (-6 to 3, -4 to 13). (3) The maps have the new keys `test_die` and `via_die` (WPDieMaps of
  #458); the tool does not use them.
## Findings for later tickets

Anything a later ticket needs: a helper that exists, a name that was chosen, a trap in the code, a test fixture to
reuse.

- **#406, the imports:** `from svt_wp_core.drivers.WPSentioProber import SentioProberImpl`,
  `from svt_wp_core.interfaces.WPProberInterface import AbstractProber`,
  `from svt_wp_core.utilities.WPDieMaps import label_to_coordinates, wafer_type, project_dies`. Install:
  `pip install -e "Shared/svt-wp-core[sentio]"` (from the repository root; the quotes are needed in zsh).
- **#406, the driver closes its connection:** `SentioProberImpl.disconnect()` sends no command (socket `shutdown`,
  the library's `comm.disconnect()`, `close`) and is safe to call twice. It does not send `*LOCAL`: giving the machine
  back stays the engine's job (D16).
- **#406, a trap for `serve` (#407, #409): the copies print to stdout.** `label_to_coordinates` prints one line with an
  emoji for every label (`WPDieMaps.py` line 121 of the copy), and the driver prints warnings and some answers
  (`WPSentioProber.py` lines 41, 80, 176, 372 of the copy). In `serve`, stdout carries the JSON lines. The copies
  cannot change (twin rule), so the tool must send stdout to stderr or to its log while it calls them (for example
  `contextlib.redirect_stdout`), and it must not fail on the emoji on a Windows console. (#407: done for the whole run
  of serve and call, `wptool/cli.py`; UTF-8 on the streams, `wptool/logs.py`.)
- **#406, the die maps keep a cache:** `WPDieMaps._maps` holds each map file once it is read. It is read-only data of
  the package, not a fact of the machine, so it does not break D10.
- **#406, the SENTIO stub of the tests:** `Shared/svt-wp-core/tests/conftest.py` puts a `MagicMock` in `sys.modules`
  for the SENTIO library before any test is collected, also when the real library is installed. A test that needs
  the real library runs in a child Python (`tests/test_no_kafka.py` shows how).
- **#406, a new copy of WPAgent** (step 2): copy it with the header and only the import prefix changed, add it to the
  lists of `tests/test_twins.py`, to the `exclude` of `Shared/svt-wp-core/.flake8`, and to the paths of
  `.github/workflows/shared-wp-core.yml`.
- **#406, lint:** `Shared/svt-wp-core/.flake8` uses `ignore =` like `WPAgent/.flake8`, which replaces flake8's whole
  default list. So new code also gets W504 (a line break after a binary operator), E226 (no spaces around an
  arithmetic operator), E704, E121, E123, E126 and E24.
- **#406, for the merge of the feature branch into `master`:** `ui.yml`, `db-agent-next.yml` and `ui-e2e.yml` change
  (their path filter is `Shared/svt-ts-types/**` now, not `Shared/**`), so the merge runs them once on `master`. They
  build the UI and the DB agent as they are and deploy the same versions to dev. Say so in that pull request.
- **#407, the hooks for #408** are empty methods of `Engine` (`wptool/engine.py`): `_check_connection` (check 1, the
  503), `_check_machine` (check 2, always last: the separation check), `on_finish(request, reply)` (after every
  request, whatever its result: `local_mode()`), `on_shutdown()` (give the machine back, close the connection).
  `needs_connection` defaults to true for kind `MACHINE`, so `Initialize` must set `needs_connection=False`.
- **#407, the Shutdown path:** every mode function calls `engine.shutdown()` in its `finally`; it runs `on_shutdown`
  once and sets `engine.stopped`. The command `Shutdown` calls it (through `ctx.shutdown()`) before its reply, and the
  modes end when `engine.stopped` is true.
- **#407, Ctrl+C and the signals (#408):** each mode catches `KeyboardInterrupt` and returns 130
  (`wptool/modes/shell.py`, `run.py`, `serve.py`, `call.py`; `cli.main` as a last net). The engine catches only
  `Exception`. For SIGTERM, SIGHUP and SIGBREAK, raise from the handler an exception that is not an `Exception`, and
  catch it next to `KeyboardInterrupt` in those places, with the code 128 plus the signal number.
- **#407, a question for #408: the `status` event after `Shutdown`.** The engine sends a `status` event after the reply
  whenever the snapshot changed. When `on_shutdown` closes the connection, a `status` event follows the reply of
  `Shutdown`; the example session of the tool contract shows none. Decide which, and test it. (#408: done, none;
  see "Changes to the tickets".)
- **#407, a failing `on_finish`:** a `Success` reply becomes 500 `<command> failed: <text>`; an `Error` reply keeps its
  error, and the failure of the finish is in the log (`Engine._finish`).
- **#407, the registry checks at import time:** the function takes the context, then exactly the parameters of the
  schema (or `**kwargs`); an `OFFLINE` command cannot set `changes_machine`, `moves_chuck` or `needs_connection`; a
  default must pass its own check; a name is registered once.
- **#407, `run` checks the steps with `wptool.engine.validate`** (the engine's steps 1 to 3, no machine). The checks
  before the command (#408) run only when the step runs.
- **#407, helpers to reuse:** `wptool.modes.ProtocolWriter` (one JSON line on a binary stream), `wptool.modes.reply_lines`
  (`OK ...`/`ERROR ...`), `wptool.lines.parse_line` and `parse_words`, `wptool.engine.resolve` (the 404 of a name),
  `wptool.events.MemorySink`.
- **#407, test fixtures** (`WPTool/tests/conftest.py`): `config` and `config_file` (the log in `tmp_path/log`, never in
  the working directory), `call_tool(*words)`, `serve_tool()` (a `ServeProcess` with `request`, `read`, `read_raw`,
  `close_input`, `wait`, `rest`), `run_tool(args, cwd)`, `temp_command` (registers a command for one test) and
  `connect_commands` (`_Connect` and `_Disconnect`, which change the state as #408's commands will, for the `status`
  lines and events). `tests/test_engine.py` has `Recorder`, an engine that records its hooks. The tool processes of the tests start with
  `PYTHONIOENCODING=ascii` and `PYTHONUTF8=0`: streams that are not UTF-8 on every system, so that a test with an
  emoji fails when the tool stops setting UTF-8 itself (Python 3.15 is in UTF-8 mode by default and would hide it).
- **#407, for #411 (the client):** a request line has only `id`, `command`, `params` and `context`, and `id` is a text.
  The reply of a line that cannot be read has no `id`; a blank line gets no reply. The client must read the error
  output of `serve` (or send it to a file): the tool writes one INFO log line per request there, and a full pipe
  would block the tool.
- **#407, for #408 and later: no wait on `queue.Queue`, `threading.Event` or `threading.Condition` in the main thread
  where Ctrl+C or a signal can come** (the signal handlers of #408 raise `SystemExit`, which has the same problem as
  `KeyboardInterrupt`): an interrupt raised in their Python code can leave a lock released and come out as
  `RuntimeError`. Wait with `threading.Lock().acquire(timeout=...)`, or use `wptool.modes.serve.LineBox`. The test
  `tests/test_serve.py::test_ctrl_c_at_every_step_after_ready_ends_with_130` shows how to check a wait: it runs
  `tests/interrupt_steps.py` in its own process, which raises `KeyboardInterrupt` with `sys.settrace` at each step that
  the main thread runs after `ready`, one try each (no real signal, so it runs on Windows too). On the old
  `queue.Queue` 14 of 159 steps failed on Python 3.15 and 18 of 159 on 3.12; none with `LineBox`. Its own process,
  because a lock that the interrupt breaks can hang the rest of a test run (the reader thread started after `ready`
  did that); the child ends with its stacks after 90 s (`faulthandler`). Real SIGINTs did not show the failure in
  4500 tries under load on the old code (Docker, 16 cores, 48 busy processes): it needs the signal in a window of a
  few steps of Python code, which only a busy computer stretches.
- **#407, for #408: the note "a rare failure of a test of #407 ... The cause is not found"** in the progress notes of
  #408 is answered above (`LineBox`); drop it when #408 is rebased onto this branch. (#408: done, the note points
  here now.)
- **#407, for #408: the order in `Engine.shutdown()`.** It sets `stopped` before it calls `on_shutdown`, so a failing
  `on_shutdown` is not tried again (the `finally` of the mode calls `shutdown()` once more, and it does nothing), and
  serve still ends with exit code 0 after a 500 reply to `Shutdown`. #408 decides the order and the exit code when it
  fills the hook, and tests them. (#408: done, `stopped` first and `on_shutdown` never raises; see "Changes to the
  tickets".)
- **#407, the log:** the handlers are on the root logger (the libraries of #408 reach the file too); the file gets
  DEBUG. One INFO line per request: `id=... command=... params=... status=... code=... duration_ms=...`.
- **#408, for every machine command of #409, #410, #413:** talk to the machine only through `ctx.machine` (the
  driver layer, `wptool/driver.py`; it raises 503 without a connection); end with `return finish(ctx, data)`
  (`wptool/facts.py`: `data.facts`), except `GetChuckPosition` and `GetChuckXY` (single queries); never call
  `local_mode()` (the engine does, `tests/test_finish.py` checks the source of `wptool/commands/`). `moves_chuck=True`
  runs the separation check first. A driver method that the layer lacks is added to `Machine` in the same ticket,
  and to `METHODS` and the simulator (`tests/test_sentio_driver_calls.py` and
  `test_every_method_of_the_layer_is_documented` list every layer method with the library calls it makes).
- **#408, for #409 (the contact check):** `MoveChuckContact` and `MoveChuckSeparation` have `moves_chuck=False` (they
  move in Z on purpose). The contact check fits in `Engine._check_machine` next to the separation check, as its own
  module in `wptool/checks/`: `machine.get_current_working_area() == "Probing"`, the value of the table
  `AREA_AFTER["move_chuck_wide"]` of the simulator. The simulator's work areas and Z hints are the tables at the top of
  `wptool/simulator.py`; the separation check's pairs are `ALLOWED` in `wptool/checks/separation.py`.
- **#408, the simulator for #409 and #410:** `project`, `ptpa_enabled`, `aligned`, `contact_height`,
  `overtravel_gap`, `overtravel_enabled`, `col`, `row` are plain attributes; `open_project` does not restore heights
  (add it when a test needs it); `find_home` and `run_ptpa` shift (x, y, contact height) by `find_home_shift_um` and
  `ptpa_shift_um`; `move_error_um` (dx, dy) is added to every `move_chuck_xy` (the precise move of #410);
  `Machine.move_chuck_xy` gives the position after the move that SENTIO answers.
- **#408, test fixtures** (`WPTool/tests/conftest.py`): `mock_engine` (an engine with `--mock`;
  `mock_engine.connection.simulator`), `seam` (the test seam in this process), `listener` (a local TCP listener:
  `listener.machine`, `listener.connections(at_least=1)`, which waits for the accept thread), `closed_port`,
  `write_config(path, log_file, machine)`, `machine_calls(log_file)` and `calls_by_request(log_file)` (the machine
  calls of a tool process from its DEBUG log, per request), `SEAM` (the variables for a tool process), the autouse
  `lock_dir`. `tests/fake_sentio.py`: `install(monkeypatch)` puts a recording fake of the SENTIO library under the
  shared driver and gives `(SentioProberImpl, library)`.
- **#408, the shared package is imported only to connect to a real machine** (`wptool.connection.sentio_driver`).
  The simulator reads the two map files from the package folder with `importlib.util.find_spec`, without importing
  it (`test_the_tool_imports_the_shared_package_only_to_connect...`).
- **#408, the copies print to stdout (the trap of #406):** `align_wafer` and `set_contact_height` of the SENTIO
  driver print a line, and the library prints `Initializing package ...` when it is imported. In `serve` and `call` it goes to the error output (#407); in `shell` and `run` it is on the
  output, among the lines for people.
- **#408, for #411 (the client):** no `status` event after the reply of `Shutdown`; the exit codes 143 (SIGTERM), 129
  (SIGHUP), 149 (SIGBREAK); on Windows the client ends the tool with `CTRL_BREAK_EVENT` to a tool started with
  `CREATE_NEW_PROCESS_GROUP` (SIGTERM ends a Windows process at once, without the close). The tool ignores a second
  signal while it closes. On Windows a signal reaches Python only between two steps of Python code: a command that
  waits for SENTIO (or `time.sleep`) ends first.
- **#408, the rare failure of `test_ctrl_c_while_serve_waits_for_a_line_ends_with_130`** that #408 saw (about 1 in
  170 full runs on Linux): its cause is the wait of `queue.Queue`, fixed in #407 (`LineBox`; see the #407 entries
  above). The code of #408 waits on no `queue.Queue`, `threading.Event` or `threading.Condition` in the main thread.
- **#408, `tests/interrupt_connection.py`, to check new code against Ctrl+C:** it raises `KeyboardInterrupt` with
  `sys.settrace` at every step of `Connection.open()` (a first open, a reopen) and of the making of the lock folder
  (`icacls` on Windows), one try each, in its own process, and checks that the interrupt comes out as Ctrl+C and that
  after the close no link is left connected and no lock is held. Unlike #407's `interrupt_steps.py` it raises no
  interrupt at a `return`, nor at the line of a lone `try:`, `else:` or `finally:`: CPython runs a signal handler only
  at a function start, a call and a jump back, and an exception that a tracer raises at the line of a `try:` is not
  caught by the `except` around it (Python 3.12 and 3.15, `tests/interrupt_connection.py` explains it; before that
  rule the check reported a lock left held, which was only this artefact). It found two bugs of this ticket (a driver
  left after an interrupt in `Machine(...)` of a first open, an old connection forgotten when its close was cut off)
  and one of `subprocess` (below).
- **#408, `subprocess` and Ctrl+C on Windows:** an interrupt in the middle of `subprocess.run` with a pipe can leave a
  copy of the pipe's write handle open in the tool, and the read of the pipe then never ends: the tool hangs (seen
  with `icacls`). With a timeout or two pipes, `subprocess` also starts helper threads, whose start waits on a
  `threading.Event`. So a program that the tool runs writes into a temporary file, and runs without a timeout.
- **#408, traps seen in the tests:** on Linux, `close()` of a listening socket does not wake an `accept()` that
  another thread waits in, and the port still listens: `shutdown()` it first (the `Listener` of conftest). On
  Windows, `os.open` without `O_BINARY` writes `\n` as `\r\n`.
- **#409, for #410 (the flows):** a label move needs its project open on SENTIO, else 409: a flow file opens it first
  (`OpenProject`, or `InitProbing`, which leaves `projectName` open at its end) and sends the same name as
  `projectName` with every `MoveChuckRowColumn label=...`. A flow that sends `col` and `row` without `projectName`
  gets no project check. `InitProbing` of an ER2 project takes `alignmentProject=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW`
  (the README of the tool has the table).
- **#409, for #410 and later, a new command that moves:** `moves_chuck=True` (the separation check), or
  `to_contact=True` for a move to contact (the contact check; no separation check). End with `return finish(ctx,
  data)`. `tests/test_t3_commands.py::test_the_moves_are_those_of_the_plan` lists the moving commands: add the new
  ones there, and to `MOVES` of that file (the success path, the 409 at contact, the independence test then cover
  them).
- **#409, test helpers** (`tests/machine_steps.py`): `connected(engine)` (Initialize, then a clean list of calls),
  `execute(engine, command, **params)`, `names(sim)`, `moves(sim)` (every call but the queries and `local_mode`),
  `FACT_CALLS` (the seven queries of the facts, in order), `SEPARATION_OFF_AXIS` (the two queries of the separation
  check at the start of the simulator, `In Default` in `OffAxisCamera`) and `SEPARATION_PROBING` (one query, `In
  Separation`), `expected_facts(sim)`, `machine_state(sim)` and `set_machine_state(sim, state)` (the machine's own
  state, to show that a command does the same after any history), `only_the_connection(engine)` (D10), and the
  projects `BAM`, `SEG`, `ER2B_BAM`.
- **#409, for #411 and #412:** the ITS3 script sends `MoveChuckRowColumn` with `col` and `row` only, so no project
  check; if it sends labels one day, it must send `projectName` too. The two orientation keys of the ITS3 config
  (#412) go to every `OpenProject` as `waferOrientation` and `probeCardOrientation`; with only one of them the
  project opens unchecked (the check needs both).
- **#409, a task of #410 (it ships the run files): the check of a whole `run` file does not see the rules inside a
  command.** `run` checks the form, the command and the parameters of every step first (`wptool.engine.validate`), but
  the request rules of `MoveChuckRowColumn` (col, row, label, a known label of the project's map) and the orientation
  check run when the step runs, after the separation check of the engine. A wrong label in step 30 stops the run at
  that step (at separation: the separation check has passed), and a wrong label at contact answers the 409 of the
  separation check, not its own 400. The review of #419 suggests: a check hook in the command spec that asks nothing of
  the machine (the request rules, the label through the die maps, the orientation check), run by `validate` before
  step 1 and by the engine right after the parameter check, before the separation check. (The project names' character
  rule is already a parameter rule, `sentio_text=True`, so `run` sees it.)
- **#409, for #413 (SetContactHeight):** `InitProbing` opens `projectName` with `restore_heights=True` (the shared
  driver's `open_project`) at its step 2, and again at step 8 when it aligned on another project, so a contact height
  set before `InitProbing` is replaced by the project's. WPAgent keeps it when the project aligns on itself: it opens
  no project then (it needs the project open already). A flow that sets a height sets it after `InitProbing`.
- **#409, traps:** the shared die maps print a line with an emoji for every label: a test process that runs the engine
  without `cli.main` must call `wptool.logs.use_utf8()` first, or the print fails on an ASCII stream and the label move
  is 500 (`tests/test_flow_t3.py::test_the_flow_imports_nothing_of_wpagent_and_no_kafka`). A method of
  `SimulatedProber` replaced on the instance is used through every link (the link asks the simulator by name), which
  the tests use to fail the n-th call of a method (`tests/test_init_probing.py`). `wptool.commands.common` imports
  `wptool.engine` inside its function (`raise_interruption`): the engine imports the commands.
- **#410, for #411 (the client):** `tests/its3_steps.py` has the ITS3 order as steps (`ORDER`, `INIT`, `chip()`,
  `SWITCH_TO_SEG`, `CLEANUP`, `run_order`): the compat test can run the same list through `wptool.compat`. A precise
  move that does not reach its precision is 500 with WPAgent's text, and the chuck has moved: the script stores the
  offset before the call and relies on that (`its3_test_agent.py` lines 296-299). `MoveChuckXY` needs `position` now
  (WPAgent never applied its schema): the script sends it. An `Error` reply carries no facts: a host that keeps a view
  sends `ShowStatus` after it.
- **#410, for #413 (and any later command):** a rule of the request that needs no machine goes into
  `@command(..., precheck=<function of the parameters>)`; then `run` sees it before step 1 and the engine before the
  separation check (`tests/test_precheck.py::test_the_commands_with_a_precheck` lists the commands that have one: add
  the new one there). `MoveChuckZ`, `MoveChuckSafePosition`, `SetChuckOvertravel`, `DisableOvertravel` have
  `moves_chuck=True`: add them to `test_the_moves_are_those_of_the_plan` and `MOVES` of `tests/test_t3_commands.py`.
  After `move_chuck_z` the simulator reports `In Default` in `Probing`, which the separation check refuses: every XY move
  after a Z move is 409 (`tests/test_xy_commands.py`, "z moved").
- **#410, traps:** `run_file` in the test process has no log file (the handlers are set by `cli.main`): read the machine
  calls with `caplog` (`tests/test_production_flows.py::_calls`). `inspect.getsource` of a command function made by a
  factory has no line numbers of its own: the handler-naming tests need the function written out. A docstring that
  writes `prober.prober` fails `test_driver_layer.py::test_no_command_reaches_the_sentio_library_object` (only
  `` `.prober` `` in backticks passes).
- **#410, the precise move on a stage that does not follow the corrections** (a limit of the stage): the learned
  coupling makes the corrections grow (with an error e: 2e, then 3e, 3e; `tests/test_moves.py::
  test_not_reached_after_every_correction`). That is WPAgent's algorithm; since the review of #420 the limit of 50 µm
  a correction stops such a loop before it sends a larger one (see "Changes to the tickets").
- **#410, the review of #420, for #411 and #412:** `tests/its3_steps.py` is the reference order, now checked against the
  script (`tests/test_its3_order.py`). A precise move can now also end with the 500 `Precise move stopped before
  correction ...`: the first move was sent, and the stage did not follow it as expected, so where the chuck is is not
  the start plus the offset. The ITS3 script stores the offset before the call and undoes `-dx, -dy` later
  (`its3_test_agent.py` lines 295-317): after such a stop the undo may move the chuck away from where it should be.
  #412 (with the ITS3 owners) should read the position (`GetChuckXY`) before the undo, or stop the run.
- **#411, for #412 (the switch of the ITS3 script):** the switch is a subclass of `WPAgentStyleClient` with the helpers
  of the script's `WPAgentClient` as they are (all but `__init__`, `send`, `_wait_reply`, `is_listener_alive`) and
  `_pending_offset = None`: `tests/test_its3_order_compat.py::script_client_class` shows it, and the runner's own code
  then sends exactly the reference order. Points to decide with the owners:
  - **The timeouts.** The helpers give 30 s (the default), 60 (`MoveChuckXYPrecise`), 90 (`AutoFocus`, `FindHome`,
    `AlignWafer`, `MoveChuckCenter`), 600 (`RunPTPA`, `InitProbing`, the `MoveChuckSeparation` of the cleanup). With
    the tool a timeout means that the command still runs; every later command waits for it, and is not sent at all
    when its own timeout ends first (its reply is the timeout reply). A timeout that is too short for a real command
    makes the rest of the run fail while the tool finishes that command. Take the durations from the run on WPMIT
    (`RunPTPA`, `InitProbing`, the precise move), and give the moving commands timeouts well above them.
  - **The precise offset after a timeout (must, not may):** the client does not make it safe. After a timeout of
    `MoveChuckXYPrecise` (the offset or its undo), the move still runs in the tool; `revert_precise_offset` keeps
    `_pending_offset`, the next revert's `MoveChuckSeparation` waits for that move and succeeds, and a second undo then
    moves the chuck by `-dx, -dy` once more. So after any timeout of `MoveChuckXYPrecise` #412 must read the position
    (`GetChuckXY`) and decide from it, or stop the run, before it sends another move. A timeout reply with `"sent":
    false` means the move never reached the tool (the review of #421): `apply_precise_offset` stores the offset before
    it sends, so after such a reply the offset must be dropped, or the next revert moves the chuck by -23474.965 µm
    from a position that never had the offset.
  - **D20:** `is_listener_alive()` of `WPAgentStyleClient` says only that the tool runs and `Initialize` succeeded; it
    knows nothing of WPAgent. The check of the WPAgent heartbeats before the tool starts stays on Kafka (the script's
    `WPAgentClient.is_listener_alive`), and must find no listener alive.
  - **After a 503 `SENTIO did not answer within 900 s`** the connection is closed, and every later command is 503 until
    `Initialize`. The client does not initialize again by itself (no retries); the script can `send("Initialize")`.
  - `ResetAgent` after a failed `RunPTPA` (`reset_on_ptpa_failure`) is not sent: the tool has no `Error` state; the next
    command just runs.
  - The tool's log goes to the script's error output by default (one INFO line per request); `stderr=open(<file>,
    "ab")`, or `log` in the tool's config (always DEBUG), keeps it apart.
  - Install: the script's environment needs `pip install --no-deps -e WPTool` (Python 3.12: `requires-python` of the
    package); `command=` runs the tool from its own environment.
  - On Windows, Ctrl+Break in the console reaches the tool too (its group shares the console): it gives the machine
    back and ends, and the cleanup of the script then gets 503 `The WP tool has ended` replies.
- **#411, for #413:** nothing of the client is per command: new commands go through `call()` and `send()` as they are;
  the compat type is `<command>Reply`.
- **#411, for a host of `serve` (the agent of phase 2):** the rules of the client are a good default: one request in
  flight; a reply without `id` belongs to it; after a timeout the late reply is dropped and the next request is written
  only after it; read the error output always.
- **#411, test helpers** (`tests/client_steps.py`): `fake_command(mode, record)` and `recorded(record)` (the fake tool
  and the request lines it read), `requests_in_log(log_file)` ((command, params, status) of each request, from the INFO
  line of the engine), `wait_for_log`, `pid_alive(pid)` (never sends anything: on Windows `os.kill(pid, 0)` ends the
  process), `wait_gone`, `kill_pid` (a crash: SIGKILL, or TerminateProcess on Windows). Fixtures (`tests/conftest.py`):
  `start_client(**options)` and `start_compat(**options)`: a real `wptool serve --mock` with the config of the test and
  its error output in `tmp_path/stderr.log`, closed at the end.
- **#411, traps:** on Windows a venv's `python.exe` (a launcher) keeps its own copy of the pipes of its child: a tool
  behind it that closes its standard output gives no end of the output until the launcher ends
  (`tests/test_client.py::test_a_tool_whose_output_ended_counts_as_ended_and_gets_nothing_more` runs its fake with
  `sys._base_executable`); `cmd /c` around a tool, killed alone, leaves the tool running; in a container whose first process reaps no children an orphaned tool stays a zombie (`pid_alive` reads
  `/proc/<pid>/stat`; the Docker runs of this ticket used `--init`); a script without a logging handler gets only
  WARNING and above from the client (the last-resort handler), so the INFO line of the `atexit` close needs
  `logging.basicConfig`; pytest's `capfd` captures the error output of a tool process that inherits it, also on
  Windows.
- **#411, the review of #421, for #412:**
  - **The address in the script's log.** Compat's own data has no address any more, but the tool's data does (the
    reply of `Initialize`: `machine` and the message `Initialized <address>:<port>`), and the script logs whole replies.
    Replace the address with `192.0.2.10` in the log before it is posted anywhere public.
  - **An open question: which Python has the ITS3 computer?** `wptool.client` and `wptool.compat` run on Python 3.9
    (seen with 3.9.0 on Windows: a `WPAgentStyleClient` with the tool from a 3.15 environment, `command=`), but the
    package has `requires-python = ">=3.12"` (the tool needs it), so `pip install --no-deps -e WPTool` refuses an older
    environment. To allow it: a small package of its own for the two modules (for example `WPTool/client/` with
    `requires-python = ">=3.9"`), or `pip install --ignore-requires-python --no-deps -e WPTool`, or the two files next to
    the script; the tool itself then runs from its own 3.12 environment (`command=`). Not changed now.
  - **Run the script from a console on Windows.** `close()` stops a tool that is still in a command with
    `CTRL_BREAK_EVENT`, which needs a console that the script and the tool share. From a script without one (a service,
    `pythonw`) the signal cannot be sent, and such a tool is killed 10 s later without giving the machine back (SENTIO
    may stay in remote mode). The same holds for the agent of phase 2 on Windows.
- **#413, an open question of safety for the plan (D11): after `MoveChuckZ` in the off-axis area the separation check
  lets every move run, whatever the height.** `In Default` in `OffAxisCamera` is an allowed pair because "the probes
  cannot touch the wafer there"; after a Z move SENTIO (on the simulator) still reports `In Default` there, at the
  height that the request gave. The next `MoveChuckWide` (and `MoveChuckCenter`, `MoveChuckHome`: `Probing` on the
  simulator) then takes the chuck to the probes at that height if SENTIO keeps the height when it changes the work area
  (the simulator keeps it; SENTIO is not known). `MoveChuckSafePosition` ends the same way, at z = 10377.7 µm. The tool
  does not compare z with the heights of the site. Not changed here (it changes D11 or adds a check): the README says
  to send `MoveChuckSeparation` after a Z move, and the WPMIT steps below find out what SENTIO does, without risk.
  Ways to decide: `MoveChuckZ` refuses a z above the separation height of the site (needs the separation gap: the
  shared driver's `get_contact_height` drops it, so a layer method on `get_chuck_site_height`, see "Facts"); or
  `MoveChuckZ` only in the probing area; or the pair (`In Default`, `OffAxisCamera`) only with a z at or below that
  separation height. **The review of #422 confirmed it** on the simulator: `OpenProject` (contact height 10000),
  `MoveChuckSafePosition`, `MoveChuckWide` leaves the chuck in `Probing` at z 10377.7, 377.7 µm above the contact
  height; `MoveChuckZ z=99999` from separation in `Probing` is sent (WPAgent allowed `MoveChuckZ` only with a Developer
  log-in). The guard that it suggests: refuse a target z above the separation height of the wafer site (the contact
  height minus the gap, read from SENTIO each time), in `MoveChuckZ`, and for the 10377.7 of `MoveChuckSafePosition`
  before its first move. **Decided by the owner on 29 Nov 2026: no guard now; it waits for the run on WPMIT**, and is
  decided from its record (step 4 of the steps of #413, E2E-H04). `tests/test_heights.py::test_open_question_*` pin
  today's behaviour, so that the guard starts from three failing cases. Until the decision is written here, the WPMIT
  steps send no `MoveChuckZ` up and no `MoveChuckSafePosition`.
- **#413: no limit on `z`, `contactHeight` (but "above 0") and `overtravelGap`** but SENTIO's own (as WPAgent).
  `MoveChuckZ` in the probing area to a z at or above the contact height presses the probes into the wafer; a wrong
  contact height or a large `overtravelGap` does it at the next `MoveChuckContact`, which has no separation check (it
  moves in Z on purpose). SENTIO refuses some of it itself (the error codes of the library: `OvertravelOutOfAxisLimit`,
  `SteppingWithWrongZPosition`), not all. The limits that fit the probe card are the agent's data (phase 2), or a
  constant confirmed on WPMIT.
- **#413: no command of the tool switches the overtravel off.** After `SetChuckOvertravel` or `DisableOvertravel` it is
  on (`DisableOvertravel` only makes the gap 0). A person switches it off on SENTIO's own screen. A later ticket that
  needs it adds a command (WPAgent has none either).
- **#413: the tool cannot read the overtravel gap, whether the overtravel is on, or the separation gap.** The shared
  driver's `get_contact_height()` reads `get_chuck_site_heights Wafer` and keeps only the contact height. A later
  ticket that needs them adds a method to the driver layer (a `LIBRARY_QUERIES` entry on the library's
  `get_chuck_site_height`, or a method of the shared driver in #414) and to the facts if every reply needs them.
- **#413, for a host (the agent of phase 2, a script):** `SetContactHeight` needs its height. `InitProbing` opens the
  project again with `restore_heights=True` (#409), so set the height after `InitProbing`, and take it from your own
  data or from the `contactHeight` of the `OpenProject` reply, never from the tool. None of the five is in the flows or
  the ITS3 script (#412 needs nothing of them).
- **#413, the simulator and the contact height:** `set_contact_height` changes only `contact_height`; the chuck does not
  move, and the separation height follows at the next `go_to_separation` (SENTIO keeps the gaps of the site). A contact
  goes to the contact height plus the gap when the overtravel is on (#408).
- **#413, test helpers** (`tests/test_heights.py`): `_in_probing(sim)` (at separation in `Probing`, a clean list of
  calls), `_settings(sim)` (the contact height, the overtravel, z), `THE_MOVES` (the four moves with their
  parameters), `TWICE` (each command with the area it needs). The mutation check of this ticket is
  `impl-413-mutate.py` in the shared notes folder of the sessions (not in the repository).
- **#413, for #414 (WPAgent on the shared core): never use the library's `enable_chuck_site_overtravel`.** In
  `sentio-prober-control` 24.4.0 it sends SENTIO's hover command (`enable_chuck_site_hover <site>, <stat>`, see
  "Facts"). WPAgent's driver and the shared driver call `enable_chuck_overtravel`, which sends the overtravel command;
  keep it so, and keep the test that pins the text (`tests/test_heights.py::test_the_exact_text_that_goes_to_sentio`).
  WPAgent itself does not change (D3).
- **#426, for the agent (#429, #430): find a lost machine with `ShowStatus { "facts": false }`.** It sends nothing to
  SENTIO (no remote mode, no `*LOCAL`) and its reply never has facts. When it finds the connection dead, the reply says
  `proberConnected: false` and `... not connected (the connection to the machine was lost)`, and a `status` event
  follows the reply (as after every change: the event comes after the reply line). The tool does not watch the
  connection between requests: the host asks.
- **#426, for the agent: a request that failed may be followed by a `status` event** with `proberConnected: false`
  (`machine` kept); its reply is not changed. The next machine command is `503 Not connected to a machine: run
  Initialize first`. Recover with `Initialize`.
- **#426, the text of an early end:** `503 The connection to SENTIO was lost: <error>. Run Initialize again.` On Linux
  `<error>` is `[Errno 110] Connection timed out`. The real effect of the 30 s needs a real network: a line of the PoC
  run (#438): during a read, pull the cable (or switch the machine off); the reply should come within about 30 s, not
  15 minutes. A long command (`InitProbing`, `RunPTPA`) must still end normally.
- **#426, the keepalive and `TCP_USER_TIMEOUT` on Linux:** with `SO_KEEPALIVE` on (the shared driver sets idle 10 s,
  3 probes 5 s apart), `TCP_USER_TIMEOUT` also decides when the keepalive gives up (tcp(7)): on an idle connection
  a vanished machine is dropped by the system after about 30 s instead of 25 s. That happens between requests, while
  nothing is read; the next request or `ShowStatus { "facts": false }` then finds the connection dead.
- **#426, Windows:** nothing limits the unacknowledged data there (Python has no `TCP_USER_TIMEOUT` on Windows; the
  option of Windows, `TCP_MAXRT`, has no name in Python's `socket` either). A vanished machine is found there by the
  keepalive of the shared driver while nothing waits for an acknowledgement, or after the 15 minutes. The agent runs on
  Linux.
- **#426, `describe`:** every command has `needsConnection`; `false` for `ShowStatus`, `Initialize`, `Disconnect`,
  `Shutdown` (and every offline command), `true` for every other.
- **#426, testing a host with `_Sim`** (only with `WPTOOL_TESTING=1`; on the simulator, else 400): `dropConnection`,
  `failNext` (`method`, `message`), `delay` (`method`, `seconds`), `restore`. `restore` does not connect again: the host
  sends `Initialize`. With `WPTOOL_TEST_MACHINE=sim-over-tcp` the TCP check of `Initialize` is real: `dropConnection`
  only makes the simulator fail, and `Initialize` connects (its facts fail, and the alive check closes it again) until
  the test closes its listener. The methods are those of the SENTIO driver that the simulator has
  (`wptool.simulator.METHODS` and `LIBRARY_METHODS`), not `is_alive` nor `disconnect`.
- **#426, the Python client:** `wptool.client.WpToolClient` has no option for `--no-log-file`; its `command` option can
  pass it. Nothing else of the client changed.
- **#426 review, for the agent: the early end of the position query.** `get_chuck_position` (the first query of the
  separation check before every move) gives its error as the text `Error: <error>` (the SENTIO driver catches every
  error of that query); the driver layer reads the timeout error of the system in it as an early end, like every other
  read: `503 The connection to SENTIO was lost: [Errno 110] Connection timed out. Run Initialize again.` The text of a
  reply is still not the only signal: on Windows the keepalive ends a read with `WSAENETRESET` (an `OSError`, not a
  `TimeoutError`), an ordinary failure, and the alive check after the request closes the connection. In every case the
  `status` event with `proberConnected: false` follows: take it as the signal of a lost machine.
- **#426 review, tests to reuse:** `FakeSentio.refused` of `tests/test_timeout.py` makes the fake SENTIO refuse a
  command with an error code (the SENTIO library then raises `ProberException`), so the alive check of the real shared
  driver (select and a peek) is tested on a live connection there, not only the simulator's flag. The fixture
  `as_on_linux` of `tests/test_host_support.py` runs the tests of `TCP_USER_TIMEOUT` on every system: a socket that
  records its options, `sys.platform` of `wptool.driver` and the option's number (18) patched; it also tests a system
  that refuses the option (one warning, the connection opens with the 900 s limit only).
- **#426 review, `_Sim dropConnection` with the test seam** says in its reply that `Initialize` still finds the machine
  until the test closes its listener (with `--mock`: that `Initialize` finds no machine).
- **For #425 (the hosts), the review of #423: `movesChuck` is the separation check, not "the chuck moves".** A host
  that shows "moves the chuck" from it is wrong for 7 commands: 4 keep the check and do not move (`OpenProject`,
  `SetPTPA`, `SetChuckOvertravel`, `DisableOvertravel`), 3 move without it (`InitProbing`,
  `MoveChuckContact`, `MoveChuckSeparation`). The UI of #425 does (`It moves the chuck.` in
  `epic-wp-machine-commands.models.ts`). Open: a field of its own in `describe` for the move, with the tool contract.
## Facts

Learned from the SENTIO library, from WPMIT, or from the code, with where it comes from.

- Connecting to SENTIO sends `*RCS 1`; any command puts SENTIO into remote mode until `*LOCAL`
  (`sentio-prober-control` 24.4.0, library research of 23 Nov 2026).
- At 24.4.0 the library has a query of the open project (`get_project`), and none for "aligned", "PTPA valid" or the
  active camera (library research of 23 Nov 2026). #409 confirms the project query.
- WPMIT reports `In Default` for the chuck in the off-axis area (seen in a status of WPMIT). Which Z hints SENTIO can
  report in general is open; #408 reads the library for them, the run on WPMIT records them.
- Today's WPAgent mock reports `WideFieldCamera` after `move_chuck_wide`; the SENTIO driver sends `WorkArea.Probing`
  (`WPAgent/drivers/WPSentioProber.py` line 212). The simulator of #408 uses `Probing` until the run on WPMIT says
  otherwise.
- `sentio-prober-control==24.4.0` requires `pyvisa` and `deprecated`, not pinned by it (pip installed PyVISA 1.16.2
  and Deprecated 3.0.1 on 28 Nov 2026). The names that `WPSentioProber.py` imports at module level exist in 24.4.0
  (`Shared/svt-wp-core/tests/test_no_kafka.py`, with the real library).
- The lists of `WPTool/wptool/notintool.py` cover the 93 names of `COMMAND_ROUTER` (`WPAgent/WPCmdMap.py`, with
  `ListAvailableCommands`) with the 30 commands that the plan moves to the tool: 52 in step 2, 11 dropped, no name
  twice, none missing (a one-time script of #407, 28 Nov 2026; the tests do not read WPAgent).
- `argparse` with `nargs=argparse.REMAINDER` after a positional takes every later word, options too: in
  `wptool call ShowStatus --mock`, `--mock` is a word of the command (Python 3.12 and 3.15).
- PyYAML reads the step `- _Echo text: a` as a map and cannot read `- _Echo {"text": "a"}` at all: a step line with
  `: ` needs quotes (PyYAML 6.0.2).
- PyYAML 6.0.2 has no wheel for Python 3.15; pip builds it from its source (seen on 28 Nov 2026). CI uses 3.12.
- **The Z hints of `sentio-prober-control` 24.4.0** (`Sentio/Enumerations.py`, `ZPositionHint`): `Default` (0,
  "unset or undefined", used internally), `Contact` (1), `Hover` (2), `Separation` (3), `Lift` (4), `Transfer` (5,
  the chuck while the loader moves a wafer). The SENTIO driver gives them as `In Default`, `In Contact`, `In Hover`,
  `In Separation`, `In Lift`, `In Transfer`. The separation check allows only `In Separation` and `In Default` in
  `OffAxisCamera`; `Hover`, `Lift` and `Transfer` stay refused (`tests/test_sentio_driver_calls.py` reads the enum of
  the installed library and fails on a new value). The driver turns any answer with "contact" into `In Contact` and
  any with "sep" into `In Separation` (`WPSentioProber.py` lines 309-317); the library's `get_prop` gives a number
  as a float (`In 3.0`). (Read in the library source, 28 Nov 2026.)
- `status.get_prop("Z_Position_Hint", "chuck")` sends `status:get_prop Z_Position_Hint, chuck`; `local_mode()` sends
  `*LOCAL` and reads no answer; `SentioProber.__init__` sends `*RCS 1` (library 24.4.0).
- The library's `map.get_num_dies(DieNumber.Selected)` returns an int, `map.step_die(col, row, site)` a tuple of three
  ints, `move_chuck_xy(ref, x, y)` the (x, y) after the move, `move_chuck_home()` (x, y), `move_chuck_contact()` and
  `move_chuck_separation()` a height. `move_chuck_xy` with `ref=None` (the driver's value for an unknown reference)
  fails with `AttributeError` before it sends anything (library 24.4.0).
- The library has no wrapper of `map:die:get_current_index`; the driver sends it raw, and the format
  "index,col,row" is how WPAgent reads it (`update_current_info`). To confirm on WPMIT.
- The work areas of the library are `WorkArea.Probing` and `WorkArea.Offaxis` (sent as `Probing` and `Offaxis`); the
  text `OffAxisCamera` of the position hint is not in the library (it comes from SENTIO; the driver's comment).
- The library's TCP communicator is IPv4 only (`AF_INET`) and splits the address at `:` into exactly two parts, with
  no timeout on the socket: an IPv6 address cannot be used with the SENTIO driver (`Failed to connect: Invalid
  address format`). The lock file name handles `:` anyway (library 24.4.0, `Communication/CommunicatorTcpIp.py`).
- The library's `send_cmd` raises `ProberException` on an error answer of SENTIO (`Response.check_resp`; library
  24.4.0, `Sentio/ProberSentio.py` and `Sentio/Response.py`, read on 29 Nov 2026, the review of #423). So the setters
  of the shared driver that send raw commands (`set_contact_height`, `set_overtravel`, `set_ptpa`,
  `move_chuck_center`) fail with 500 when SENTIO refuses, although they do not look at the answer; the `resp.ok()`
  check of `run_ptpa` never sees an error.
- `Initialize` of `192.0.2.10:35555` (never routed) answers 503 after 2.4 s, the 2 s of the TCP check (Windows, by
  hand, 28 Nov 2026).
- What the library sends for the queries of the facts (24.4.0, seen by a fake SENTIO on a local port,
  `tests/test_timeout.py`): `map:die:get_current_index`, `map:get_num_dies Selected`, `status:get_prop Z_Position_Hint,
  chuck`, `get_chuck_position_hint`, `get_chuck_xy Wafer, Z`, `get_chuck_z Z` (the reference `Zero` is sent as `Z`);
  `*RCS 1` at the connect and `*LOCAL` get no answer. An answer is `<code>,<cmd id>,<message>`.
- The library prints `Initializing package ...` lines to stdout when it is imported (at the first `Initialize` of a
  real machine): in `serve` and `call` they go to the error output (#407), in `shell` and `run` among the lines for
  people. Its `Sentio/ProberSentio.py` also gives `DeprecationWarning`s at the connect (`CompensationCommandGroup`).
- The library's socket has no timeout, and `read_line()` makes a new `makefile()` each time; a read timeout set on the
  socket (`settimeout`) applies to it and gives `TimeoutError: timed out`, which `get_chuck_position` of the driver
  returns as `Error: timed out` (library 24.4.0, the shared driver).
- On Windows, `%ProgramData%` gives a new file the rights of its folder; only the maker (and SYSTEM, administrators)
  may write it, `BUILTIN\Users` may read it. `icacls <folder> /save <file>` writes the rights as SDDL with SIDs (UTF-16):
  modify for Users, inherited, is `(A;OICI;0x1301bf;;;BU)`. Checked on a Windows 11 computer; the test
  (`test_on_windows_the_users_may_change_a_folder_that_the_tool_made`) also runs in CI on windows-latest.
- **To check on WPMIT:** `ANSWER_TIMEOUT_S = 900` against the longest command of a real flow (`AlignWafer`,
  `RunPTPA`, `InitProbing` in #409): none may come near it.
- **The project query of `sentio-prober-control` 24.4.0** (`Sentio/ProberSentio.py`, read in the library source on 28
  Nov 2026, #409): `SentioProber.get_project(pfi: ProjectFileInfo = ProjectFileInfo.FullPath) -> str` sends `get_project
  Name` (`ProjectFileInfo.NameOnly`) or `get_project FullPath` (the default: the path of the project file) and returns
  the message of the answer (`Response.check_resp(self.comm.read_line()).message()`, the part after the second comma,
  spaces at the end removed); an error answer raises the library's `ProberException`. `open_project(project,
  restore_heights=False)` sends `open_project <project>, <restore_heights>`; with a name and no path, SENTIO looks for
  it in its project folder (the docstring), and the shared driver sends `restore_heights=True`. The library has no
  query for "aligned", "PTPA valid" or the active camera (confirmed). Neither the shared SENTIO driver nor WPAgent's
  has a `get_project` method. A fake SENTIO on a local port gets `get_project Name` from the facts
  (`tests/test_timeout.py`).
- **To check on WPMIT (#409):** what `get_project Name` answers (the name with or without `.trex`; what before any
  project, or after SENTIO's start); that the work area after `MoveChuckWide` is `Probing` (the contact check,
  `CONTACT_AREAS` of `wptool/checks/contact.py`); how long `InitProbing` takes, step by step (its progress events).
- **The XY move of `sentio-prober-control` 24.4.0** (`Sentio/ProberSentio.py`, read on 28 Nov 2026, #410):
  `move_chuck_xy(ref, x, y)` sends `move_chuck_xy <ref>, <x>, <y>` with `str.format` of the numbers and returns the
  (x, y) of the answer; `get_chuck_xy(site, ref)` sends `get_chuck_xy Wafer, Z`. `ChuckXYReference.toSentioAbbr()`:
  `Zero` Z, `Home` H, `Relative` R, `Center` C, `User` U; the shared driver (and so the tool) supports only Zero,
  Relative, Center.
- The shared driver's methods `move_chuck_top_left()`, `move_chuck_top_right()`, `move_chuck_bottom_left()`,
  `move_chuck_bottom_right()` (`Shared/svt-wp-core/svt_wp_core/drivers/WPSentioProber.py` lines 100-122) move to the
  `Center` reference plus (+-20, +-15); WPAgent's handlers do not call them, they send `move_chuck_xy(+-15.0, +-10.0,
  "Relative")` (`WPTestingActions.py` lines 1746-1847). The tool does what the handlers do (#410).
- WPAgent's `max_iterations` of the precise move: 3 by default, 10 in the contacting commands
  (`WPContactingActions.py` lines 97, 126) and the precise die move, 100 in `WPAgent/sequencer/DebugWaferGrid.yaml`.
- On the simulator a constant error of every XY move (`move_error_um`) is corrected by the first correction: twice the
  error, as WPAgent's comment says (the coupling of the axes is one copy of the error). WPAgent's comment gives the
  coupling of the real stage as about X -5.6 um, Y -10.4 um per move (`WPImagingActions.py` lines 103-106); the run on
  WPMIT shows it in the log of the loop (`Precise move, learned coupling: ...`).
- **git and the ignore rules (#410, the review of #420):** `git check-ignore` answers for a tracked file only with
  `--no-index`; a Windows checkout has `core.ignorecase=true`, so `config-*.yaml` would also match `Config-...` there but
  not on Linux: the rules use `[cC]onfig-*`. A `!` rule with a `/` in it is anchored to the folder of the `.gitignore`.
- **The client on Windows (#411; Windows 11, Python 3.15.2, a venv):** `CTRL_BREAK_EVENT` to the process group of a
  venv's `python.exe` (a launcher) reaches the tool, its child, and the launcher ends with the tool's exit code (149);
  the tool ended with TerminateProcess (`os.kill(pid, signal.SIGTERM)` on Windows) gives 15, passed on by the launcher
  the same way. The venv's `python.exe` and the console script `wptool.exe` ignore `CTRL_BREAK_EVENT` themselves, wait
  for their child and end with its exit code (`wptool.exe serve`: 149); killed with TerminateProcess (`Popen.kill()`),
  each ends its child with it within 3 s. `cmd /c <python> ...` also outlives `CTRL_BREAK_EVENT`, but killed alone it
  leaves its child running. The start of `wptool serve --mock` until `ready` takes about 0.3 s; a `ShowStatus` through
  the client about 0.2 ms.
- **#411, the review of #421:** `wptool.client` and `wptool.compat` import and run on Python 3.9.0 (Windows), with the
  tool started from a Python 3.15 environment. A process that a test runner starts on Windows can inherit "ignore
  Ctrl+C" (`SetConsoleCtrlHandler(NULL, TRUE)` is inherited); `CREATE_NEW_PROCESS_GROUP` sets it for the new process.
- **The Z and height calls of `sentio-prober-control` 24.4.0** (`Sentio/ProberSentio.py`, `Sentio/Enumerations.py`,
  read in the library source on 29 Nov 2026, #413): `move_chuck_z(ref, z)` sends `move_chuck_z <ref>, <z>` with
  `str.format` and returns the float of the answer; `ChuckZReference` is `Zero` (Z), `Relative` (R), `Contact` (C),
  `Hover` (H), `Separation` (S), and the shared driver always sends `Zero` (`move_chuck_z Z, 10377.7`).
  `enable_chuck_overtravel(stat)` sends `enable_chuck_overtravel True` or `False`. The shared driver sends
  `set_chuck_overtravel_gap <gap>` and `set_chuck_site_heights Wafer,Contact,<h>` itself (`send_cmd` with an f-string:
  an int as `0`, a float as `20.0`). `get_chuck_site_height(site)` sends `get_chuck_site_heights Wafer` and gives four
  values: the contact height, the separation gap, the overtravel distance, the hover gap. Error codes of SENTIO in the
  library (`Enumerations.RemoteCommandError`): `ContactHeightNotSet = 23`, `SteppingWithWrongZPosition = 38`,
  `OvertravelOutOfAxisLimit = 120`. The library has a software fence of the chuck (`service:chuck_fence`); the tool does
  not use it.
- **A bug of `sentio-prober-control` 24.4.0** (`Sentio/ProberSentio.py`, read on 29 Nov 2026, the review of #422):
  `SentioProber.enable_chuck_site_overtravel(site, stat)` sends `enable_chuck_site_hover <site>, <stat>`, the hover
  command (the same text as its sibling `enable_chuck_site_hover`), not an overtravel command.
  `enable_chuck_overtravel(stat)` sends `enable_chuck_overtravel <stat>`, as its docstring says. The shared driver and
  WPAgent's driver call `enable_chuck_overtravel`; nothing in the repository calls `enable_chuck_site_overtravel`. What
  goes to SENTIO, through the real library over TCP (#413): `move_chuck_z Z, 9000.0`; `move_chuck_work_area Offaxis`,
  `move_chuck_xy C, 37500.0, 160000.0`, `move_chuck_z Z, 10377.7`; `set_chuck_site_heights Wafer,Contact,10050.0`;
  `enable_chuck_overtravel True`, `set_chuck_overtravel_gap 20.0`; `set_chuck_overtravel_gap 0`,
  `enable_chuck_overtravel True`. The library's `get_chuck_site_status(site)` reads whether the overtravel of a site is
  active (`get_chuck_site_status <site>`); the tool uses it since the review of #423 (`get_overtravel_active` of the
  driver layer).
- **`TCP_USER_TIMEOUT`** (#426): Python's `socket` has it on Linux only (the value in milliseconds). Python 3.15 on
  Windows 11 has `TCP_FASTOPEN`, `TCP_KEEPCNT`, `TCP_KEEPIDLE`, `TCP_KEEPINTVL`, `TCP_MAXSEG`, `TCP_NODELAY`,
  `TCP_QUICKACK`, and no `TCP_USER_TIMEOUT` nor `TCP_MAXRT` (seen on 30 Nov 2026). An `OSError` with `ETIMEDOUT` is a
  `TimeoutError` in Python, with its errno; Python's own socket timeout is a `TimeoutError("timed out")` without one.
- **The SENTIO library reads an answer with `socket.makefile().readline()`** (`sentio-prober-control` 24.4.0,
  `Communication/CommunicatorTcpIp.py`) and raises no `TimeoutError` of its own: its timeouts (`wait_complete`,
  `wait_all`) are SENTIO's, answered by SENTIO.
- **Four commands do not move the chuck** (the review of #423, 7 Dec 2026, from the people who run the prober):
  `OpenProject` (SENTIO loads the project's settings, its heights too: `restore_heights=True` of the shared driver),
  `SetPTPA` (it only switches the compensation), `SetChuckOvertravel` and `DisableOvertravel` (the gap counts at the
  next `MoveChuckContact`).
- **`AutoFocus` moves the chuck a little while it focuses** (8 Dec 2026, from the people who run the prober; on 7 Dec
  it was taken to move the microscope only). The separation check before it is needed, not a guard.
- **SENTIO takes several TCP connections at the same time** (8 Dec 2026, from the people who run the prober): a second
  client next to the first is no problem for SENTIO. So D20 (one program drives a machine; the lock of #408) is a rule
  of safety against two programs that send commands, not a limit of SENTIO. The open question of
  `inventory-B3.md` ("Two clients of SENTIO") is answered.
## The run on WPMIT

The checklist is in the plan ("Done when"). Write here, step by step, what SENTIO reported for the Z hint and the work
area, and what was corrected in the simulator and in the separation check because of it.

- (not run yet)
- The end-to-end tests ([e2e-tests.md](../../../WPTool/docs/e2e-tests.md), `WPTool/e2e/`) run the two checklists below step by step, with
  their "only if" rules, and write every value to write down into a record (`record.md`, the address replaced). Their
  test cases name the step of the checklist that each one covers.
- Values to check there (#408): the tables of `wptool/simulator.py` (work area and Z hint after each move), `ALLOWED`
  of `wptool/checks/separation.py`, the text `index,col,row` of `map:die:get_current_index`, and
  `ANSWER_TIMEOUT_S = 900` of `wptool/connection.py` against the longest command of a real flow (note how long
  `AlignWafer`, `RunPTPA`, `InitProbing` take).
- Values to check there (#409): the answer of `get_project Name` (`facts.projectName`; `wptool/checks/project.py`
  drops a `.trex` at its end and compares without case), `CONTACT_AREAS = {"Probing"}` of `wptool/checks/contact.py`
  (the work area after `MoveChuckWide`), and that `MoveChuckContact` in the off-axis area is refused (the checklist of
  the plan). The simulator reports `""` as the open project before any `open_project`: correct it from what SENTIO
  answers.
- **Before the first `MoveChuckContact` on WPMIT (#409, the review of #419):** after `MoveChuckWide`, read the work area
  with `ShowStatus` (`facts.cameraMountPoint`). `CONTACT_AREAS = {"Probing"}` is a guess: the off-axis area is
  reported by a camera name (`OffAxisCamera`), and WPAgent's mock reports `WideFieldCamera` after `move_chuck_wide`.
  If SENTIO reports another name, every contact is refused with 409: safe, but the first flow stops there. Correct
  the constant only from that run.
- **The checklist for the run on WPMIT (#410, the plan's "Done when"; rewritten after the review of #420).** Once from
  Windows and once from Linux, with the tool of this branch (`pip install -r requirements.txt` in `WPTool/`), from
  `WPTool/examples`, starting after a `MoveChuckHome`. **A step marked "only if" is sent only when the reply before it
  shows the state that it names. Otherwise do not send it: stop, and write down what SENTIO reported.** The values that
  make the refusals below work (the Z hint at contact, the work area after each move) are what this run confirms.
  0. Before anything: stop every WPAgent listener of WPMIT, the service and any DEV listener (D20). Check that the
     mounted wafer and probe card fit the projects of the files (`..._NotchW_ArrowW`: the wafer and the probe card
     West): the `West`/`West` in the files is only what the orientation check compares with the project name, not what
     is mounted. Other orientations: stop (these files need other projects). Copy `config-WPMIT.example.yaml` to
     `config-WPMIT.yaml` and put the real address there (git ignores it).
  1. **When a run or a command stops in the middle** (an `ERROR` reply, Ctrl+C, a timeout, the tool ended): the chuck
     may be at contact. Read the facts of the last reply (or in a new `wptool shell --config config-WPMIT.yaml`:
     `Initialize`, `ShowStatus`), send `MoveChuckSeparation` first, and only then look at what happened. Leave the shell
     before any `wptool run` (the lock answers 409 to a second tool on this computer).
  2. `wptool shell --config config-WPMIT.yaml`: `Initialize`, `ShowStatus`. Write down `facts.chuckZPositionState` and
     `facts.cameraMountPoint` (the state after the `MoveChuckHome` of the last run). If the first move below is refused
     by the separation check, write down the pair, send `MoveChuckSeparation`, and go on.
  3. The flow of the plan, by hand in this shell; write down the Z hint and the work area of every reply:
     `MoveChuckSeparation`; `OpenProject projectName=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW waferOrientation=West
     probeCardOrientation=West`; `InitProbing projectName=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
     alignmentProject=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW waferOrientation=West probeCardOrientation=West` (note how
     long it takes, step by step); `MoveChuckRowColumn label=BAM05 projectName=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW`;
     `SetPTPA enable=true`; `RunPTPA` (note its time); `MoveChuckWide`: the area must be `Probing` (`CONTACT_AREAS` of
     the contact check; another name: write it down and stop, every contact would be refused); `MoveChuckContact`.
     - **Only if** the facts of the `MoveChuckContact` reply show `In Contact` and `Probing`: `MoveChuckXY x=15 y=0
       position=Relative`. It **must be refused** (409, the separation check); `ShowStatus` after it must show the same
       x and y. If it is not refused: `MoveChuckSeparation` at once, stop the run, and report it (a bug of the
       separation check).
     - `MoveChuckSeparation`, `MoveChuckOffAxis`.
     - **Only if** the facts of the `MoveChuckOffAxis` reply show `OffAxisCamera`: `MoveChuckContact`. It **must be
       refused** (409, the contact check). If it is not refused: `MoveChuckSeparation` at once, stop, report.
     - `MoveChuckHome`, `Disconnect`, then `exit`: leave the shell before the next step.
  4. A flow file with the "+ TopRight" move: `wptool run flows/ER2-BAM-PTPA-TopRight.yaml --config config-WPMIT.yaml`.
     Compare the facts of `MoveChuckTopRight` with those of the `MoveChuckWide` before it: x must change by about
     -15 µm and y by about -10 µm, within the stage's own drift of one move (about 6 µm in x and 11 µm in y: WPAgent's
     comment, `WPAgent/actions/WPImagingActions.py` lines 103-106). Write down the differences, and check on SENTIO's
     screen that the chuck went to the corner meant.
  5. The ITS3 order: `wptool run flows/ITS3-order-WPMIT.yaml --config config-WPMIT.yaml` (it starts with `Initialize`
     and `MoveChuckSeparation`; its 43 steps are numbered in the file). Write down:
     - step 18, `MoveChuckXY x=15 y=0 position=Relative`: x changes by about +15 µm and y stays, within the drift above;
     - step 19, `MoveChuckXYPrecise x=0 y=10 position=Relative`: `iterations`, `error`, and the lines `Precise move,
       correction #...` and `Precise move, learned coupling ...` of `wptool.log`. Every correction must stay well below
       the limit of 50 µm (`MAX_CORRECTION_UM` of `wptool/moves.py`): write down the largest, so that the limit can be
       confirmed or corrected. A 500 `Precision not reached` is a result, not a refusal: the chuck has moved by about
       10 µm. Write down the residual, and go on as the first comment of the file says: no contact for this chip, then
       in the shell `Initialize`, `ShowStatus` and the steps from 21 on, one by one (the undo, step 23, must still be
       sent). A 500 `Precise move stopped before correction ...` means that the stage did not follow: stop,
       `MoveChuckSeparation`, write down the text and `ShowStatus`;
     - step 23, the undo `MoveChuckXYPrecise x=0 y=-10`: the chuck is back where it was before step 19, within the
       precision;
     - no other refusal may come in this order.
  6. After the run, in a shell: `Initialize`, `GetChuckXY`: it must give the x and y of `ShowStatus`.
  7. The record: the Z hint and the work area after every step (`facts.chuckZPositionState`, `facts.cameraMountPoint`).
     Correct the simulator's tables and `ALLOWED` of the separation check only from it. The result is a comment on #405:
     the repository and its issues are public, and the output of the tool and `wptool.log` name the real address of
     WPMIT. Replace it with `192.0.2.10` everywhere before posting, and post no host name and no person's name.
- **The settings and heights (#413), before any flow uses `MoveChuckZ` or `MoveChuckSafePosition`** (the ticket's "Done
  when"; rewritten after the review of #422). In a `wptool shell --config config-WPMIT.yaml`, after the run above (the
  same wafer and probe card), with no contact in any of these steps. Write down `facts.chuckZPositionState`,
  `facts.cameraMountPoint` and `facts.z` of every reply. **The guard on the Z moves waits for this run (decided by the
  owner on 29 Nov 2026), and is decided from its record: step 4 answers the question. In this run every `MoveChuckZ`
  below goes down, never up, and `MoveChuckSafePosition` is not sent.** A step marked "only if" is sent only when the
  reply before it shows what it names. When a step is refused or a reply shows something that the step does not expect:
  `MoveChuckSeparation`, write it down, and go on with the next step.
  1. `Initialize`, `MoveChuckWide`, `MoveChuckSeparation`: the last reply must show `In Separation` and `Probing`; its
     z is the separation height of the probing area (Z1). If it shows anything else: stop, and write it down.
  2. `MoveChuckOffAxis`: its z is Z0, the height in the off-axis area (expected `In Default`, `OffAxisCamera`).
  3. `MoveChuckZ z=<Z0 - 100>` (100 µm down). On the simulator: `In Default`, `OffAxisCamera`.
  4. **Only if** Z0 is not above Z1: `MoveChuckWide`. Write down z: is it still Z0 - 100 (SENTIO keeps the height when
     it changes the work area) or Z1 (it goes to separation)? This answers the open question. If Z0 is above Z1, skip
     this step.
  5. `MoveChuckSeparation`, `MoveChuckWide`, `MoveChuckSeparation`. **Only if** the last reply shows `In Separation`,
     `Probing` and z = Z1: `MoveChuckZ z=<Z1 - 100>` (down). On the simulator: `In Default`, `Probing`. Then
     `MoveChuckXY x=15 y=0 position=Relative`: on the simulator it is refused (409, `In Default` in `Probing`); write
     down whether SENTIO's pair makes it refused. Either way it is safe: the chuck is 100 µm below separation. Then
     `MoveChuckSeparation`.
  6. `MoveChuckSafePosition`: **not sent in this run** (the owner's decision; `safePosition: false` of the end-to-end
     tests). When the guard is decided, a later run: `MoveChuckOffAxis`, and **only if**
     10377.7 is not above the z of that `MoveChuckOffAxis` reply: `MoveChuckSafePosition`; write down x, y, z, the hint
     and the area, and check on SENTIO's screen that the chuck is off the wafer. Then `MoveChuckSeparation`: write down
     what it does there (z, the hint, the area). If 10377.7 is above that z, do not send it: write down the z.
  7. `MoveChuckWide`, `MoveChuckSeparation`, `OpenProject projectName=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` (or the
     project of the run): its `contactHeight` is H. `SetContactHeight contactHeight=<H>` (the same value: nothing
     changes): z and the hint stay. **Never another value here:** the tool has no limit on the contact height but
     "above 0", and a wrong value moves the chuck at the next `MoveChuckContact`, which has no separation check.
     `MoveChuckOffAxis`, `SetContactHeight contactHeight=<H>`: **must be refused** (400, the off-axis area); if it is
     not, write down the area name.
  8. The overtravel, in the probing area: `MoveChuckWide`, `MoveChuckSeparation` (WPAgent allowed these commands only
     there). `set_chuck_overtravel_gap` and `enable_chuck_overtravel` act on every chuck site: first write down, on
     SENTIO's own screen, the overtravel gap and whether the overtravel is on, **for each chuck site**.
     `DisableOvertravel`: the screen shows the gap 0 and the overtravel on, for each site; the hover must not change
     (the bug of the library, "Facts", is not on the tool's path: confirm it here). `SetChuckOvertravel
     overtravelGap=<the gap of the wafer site written down>`: the screen shows it again. Then restore, on SENTIO's own
     screen, every site that had another gap or had the overtravel off (the tool sets one gap for all and never switches
     the overtravel off). If a restore is refused (the gap stays 0): set the gaps on SENTIO's own screen, write it down,
     and make no contact until every site is as it was.
  9. `MoveChuckHome`, `Disconnect`, `exit`. Correct `HINT_AFTER_Z_MOVE` of `wptool/simulator.py` (and whether a move
     between the areas keeps the height there), and `ALLOWED` of the separation check, only from this record. The
     record is a comment on #405, as for the run above (step 7 of its checklist): replace the real address with
     `192.0.2.10` everywhere, and post no host name and no person's name.
