# The machine: the connection, the facts, the checks, the simulator

Part of the documentation of the WP tool: start at the [README](../README.md). How the tool talks to SENTIO, what it
reads from it, what it refuses before a command, and the simulator that stands in for SENTIO. The commands themselves:
[the commands](commands.md).

## The connection

### One computer drives one machine (D20)

While a `wptool` is connected to a machine, it holds a lock of the operating system on a file
`wptool-<address>-<port>.lock` in `%ProgramData%\wptool\` (Windows) or `/tmp/wptool/` (Linux). A second `wptool` on
the same computer that connects to the same machine gets `409 The machine at <address>:<port> is used by another
wptool (process <id>)` (with the address that names the lock after it when it differs: `wpmit:35555 (192.0.2.10)`),
and nothing is sent to the machine. The lock goes away by itself when the process ends, also when it is killed;
`Disconnect` releases it.

**The lock does not see WPAgent, nor a tool on another computer.** Stop every WPAgent listener of the machine (the
service and any DEV listener) before you use the tool on it. `--mock` takes no lock. The lock is by the IPv4 address
that the address resolves to (the SENTIO library connects over IPv4): a host name, its full name and its address are
one lock, and so are `localhost` and `127.0.0.1`. A name that does not resolve is named as it is written, in any case;
its `Initialize` then fails with 503 anyway.

**One folder for every tool of a computer: `WPTOOL_LOCK_DIR`.** Two tools meet only in one folder. Where the tools of
a computer do not find the same folder by themselves, the variable `WPTOOL_LOCK_DIR` names it, with its full path, on
Linux and on Windows. A server whose agents run in containers is such a computer: every container has its own
`/tmp/wptool`, so the containers mount one folder of the host there
([the lock folder of the tool](../../WPAgentNext/docs/runtime-and-deployment.md#the-lock-folder-of-the-tool)), and a
tool that is started on the host itself names that folder with the variable. An administrator sets the variable once
for all users of the computer and makes the folder once, open to every user (on Linux with the mode 1777).

- The tool never makes a folder that the variable names: with a wrong value it would lock alone in a new, empty
  folder, and every other tool would find the machine free. So `Initialize` answers 500, and nothing is sent, for a
  folder that is not there (`500 Failed to connect: the folder of the lock files <folder>, named by WPTOOL_LOCK_DIR, is
  not there, and the tool does not make a folder that is named for it. ...`), for a value that is not a full path, and
  for a folder that is a link.
- An empty value counts as not set. `--mock` takes no lock, with or without the variable.
- A tool that is started without the variable locks in the folder of the system and does not see the others. A
  program that does not get the variables of a log-in (a cron job, a service) sets it itself. To check: after the
  first `Initialize`, the lock file of the machine is in the named folder (the file stays when the lock is released).

A link in the place of the folder or of a lock file is refused, so that the tool never writes into a file elsewhere
(in a folder that every user may write, another user could put one there): `500 Failed to connect: the lock file
<path> is not a plain file of its own (a link to another file, or not a file), so the tool writes nothing into it. An
administrator can delete it; the next Initialize makes it again`, or `500 Failed to connect: the folder of the lock
files <folder> is a link to another folder, so the tool writes nothing into it. An administrator can delete the link;
the next Initialize makes the folder`.

Every user of the computer must be able to take the lock. On Linux the folder has the mode 1777, like `/tmp`. On
Windows a file in `%ProgramData%` can be changed only by the user who made it, so when the tool makes
`%ProgramData%\wptool\`, it gives the built-in group Users the right to change it and every file in it
(`icacls <folder> /grant *S-1-5-32-545:(OI)(CI)M`; when `icacls` fails, the log says so and the tool goes on). A lock
file that another user made without that right (for example before this rule, or in a folder that somebody else made)
gives `500 Failed to connect: the lock file <path> was made by another user, without write rights for all users of this
computer. An administrator can delete it; the next Initialize makes it again`.

### A lost connection (#426)

The tool finds out that SENTIO went away (switched off, restarted, a cable), and says so. For a host that runs
`wptool serve` for a long time, such as the WP agent of #425:

- **After a request that went wrong** (an `Error` reply, or facts with `errors`), when the request touched the
  connection (or was `Initialize`), the tool checks whether its connection is still alive. The check is the driver's
  `is_alive()`: it looks at the socket and **sends nothing** to SENTIO, so no `local_mode()` follows it. A dead
  connection is closed (the lock is released), and a `status` event with `proberConnected: false` follows the reply;
  `machine` stays. The reply itself does not change. A request that did not touch the machine (a parameter error, an
  offline command) is not checked.
- **`ShowStatus` checks the connection first**, and again when its read of the facts gave errors. A dead connection:
  the reply of a tool that is not connected (`machine` kept, `proberConnected: false`, no `facts`) with the message
  `Tool: wp-tool 0.1.0 | Machine: <address>:<port>, not connected (the connection to the machine was lost)`, and the
  `status` event.
- **`ShowStatus { "facts": false }` only checks the connection**: no query, no `local_mode()`, so SENTIO stays in local
  mode, and a person at its screen is not disturbed. Its reply has `message`, `machine` and `proberConnected`, never
  `facts`. A host sends it every few seconds to see a lost machine also while nobody sends commands; the tool itself
  does not watch the connection between requests.
- **A failed `Initialize`** (the new machine is not reachable) keeps the old connection when it is alive, and closes it
  when it is dead (with the `status` event).
- After the close, every machine command answers `503 Not connected to a machine: run Initialize first`, as after
  `Disconnect`.

```text
> {"id": "7", "command": "ShowStatus", "params": {"facts": false}}
< {"id": "7", "status": "Success", "data": {"message": "Tool: wp-tool 0.1.0 | Machine: 192.0.2.10:35555, not connected (the connection to the machine was lost)", "machine": {"address": "192.0.2.10", "port": 35555}, "proberConnected": false}}
< {"event": "status", "data": {"machine": {"address": "192.0.2.10", "port": 35555}, "proberConnected": false}}
```

### When SENTIO does not answer

The tool waits at most 15 minutes (`ANSWER_TIMEOUT_S = 900` in `wptool/connection.py`) for an answer of SENTIO to
one query or command: far above the 5 minutes that the SENTIO library gives a long command (`wait_complete`), so it
only catches a SENTIO that is gone or frozen, never a slow command. Then:

- the request answers `503 SENTIO did not answer within 900 s: the connection is closed. Run Initialize again.`;
  when it was the read of the facts after a command that has run, the reply stays `Success`, and the facts carry that
  text in `errors`;
- nothing more is sent on that connection (a late answer would be read as the answer of the next command), except
  `*LOCAL`, which waits for no answer; then the connection is closed (a `status` event says so);
- the next command needs `Initialize`.

**A machine that vanished (#426).** After a power cut or a pulled cable, a request sent to SENTIO does not fail: the
operating system repeats the data that SENTIO does not acknowledge for about 15 minutes, and the keepalive of the
socket does not run while data waits. So on Linux the tool sets `TCP_USER_TIMEOUT` on the socket of the SENTIO driver:
data that SENTIO does not acknowledge for 30 s (`UNACKNOWLEDGED_TIMEOUT_S = 30` in `wptool/connection.py`) ends the
read. A long command is not touched: its request was acknowledged, only its answer takes long, and the 15 minutes stay.
Windows has no such option in the same form: there the tool sets nothing (one DEBUG line in the log says so), and a
vanished machine is found by the keepalive of the shared driver while nothing waits, or after the 15 minutes.

**An early end.** When the operating system ends a read before the 15 minutes with its timeout error (`ETIMEDOUT`: on
Linux the keepalive of the socket, or the 30 s above, found SENTIO gone), the request answers `503 The connection to
SENTIO was lost: <error>. Run Initialize again.` instead of the text of the 15 minutes, and the connection is closed in
the same way (`*LOCAL`, the close, a `status` event). The position query (`get_chuck_position`, the first query of the
separation check before every move) is read the same way, although the SENTIO driver gives its error as a text
(`Error: [Errno 110] Connection timed out`, `Error: [WinError 10060] ...`). On Windows the keepalive ends a read with
another error (Windows documents `WSAENETRESET`): that is an ordinary failure, and the alive check after the request
closes the connection, with the same `status` event.

While the tool waits for an answer of a machine that is still there, `is_alive()` still says the connection is alive
(the socket is open), and on Windows Ctrl+C and Ctrl+Break do not reach the tool until the wait ends. What a person
does: wait for the 15 minutes, or end the tool (close its window, or end its process); then give SENTIO back on its own
screen (local mode), because the tool could not send `*LOCAL` while it waited.

### Giving the machine back (D16)

Any command puts SENTIO into remote mode, so that its own screen is locked. The tool gives it back:

- **after every request** that touched the machine (a command, or the query of the separation check), whatever its
  result (success, 400, 409, 500): `local_mode()` is its last call. Each step of `run` is a request. The commands
  never call it themselves.
- **when it closes a connection** (`Disconnect`, `Shutdown`, the old connection of `Initialize force=true`):
  `local_mode()`, then the close. Nothing is sent after the close.
- **at the end**: the end of `run`, the end of the input in `serve`, the end of `call`, Ctrl+C in every mode, and the
  signals SIGTERM, SIGHUP (Linux) and SIGBREAK (Windows: Ctrl+Break, or `CTRL_BREAK_EVENT` to the tool's process
  group). A command cut off by a signal ends there, and the machine is given back after it. On Windows a signal
  waits until a command that waits for SENTIO has its answer. If none of these runs (an error of the tool itself),
  the close at the exit of the process is the last guard.
- After a failure the tool stays usable: there is no blocked state (D15). The next command runs.

## The machine facts in every reply

Every reply of a machine command (except `Disconnect`, which closes first, and `GetChuckPosition`, a single query) has
`data.facts`: what SENTIO says after
the command, read live. `ShowStatus` has them too when connected, and ` | Chuck: <hint> | Area: <area>` in its
message.

| Fact | What | From |
|---|---|---|
| `waferMapDiePosition` | `{colIndex, rowIndex}` of the current die | `get_current_index()` |
| `dieIndex` | the index of the current die | `get_current_index()` |
| `totalDiesNumber` | the number of dies of the map | `get_dies_number()` |
| `chuckZPositionState` | the Z hint: `In Contact`, `In Separation`, `In Default`, ... | `get_chuck_position()` |
| `currentWorkingArea` | the work area without the suffix `Camera`: `Probing`, `OffAxis` | `get_current_working_area()` |
| `cameraMountPoint` | the work area as SENTIO gives it: `Probing`, `OffAxisCamera` | `get_current_working_area()` |
| `x`, `y`, `z` | the chuck position in µm, `Zero` reference | `get_chuck_xy()`, `get_chuck_z()` |
| `projectName` | the project that SENTIO has open, as SENTIO gives it (`""` when it answers nothing) | `get_project()`: the SENTIO library's `get_project Name` |
| `errors` | the queries that failed, as texts (an empty list when none failed) | |

- The tool never keeps the facts (D10): the next request asks the machine again. A host that keeps a view keeps the
  last facts itself.
- A query that fails gives `null` for its facts and a text in `errors`; **it never changes the status of the reply**:
  the command has run. An `Error` reply has no facts: send `ShowStatus` after one to see the machine.
- Reading the facts is seven queries, and every query puts SENTIO into remote mode for a moment: do not poll
  `ShowStatus`. Poll `ShowStatus { "facts": false }` instead: it sends nothing to SENTIO (#426).

## The checks

The checks of the machine's state (D11). The project check of a die move is with its command: [the die
move](commands.md#the-die-move-and-its-project-check).

### The separation check (D11)

Before every command with `movesChuck` in `describe` (the moves in X, Y and between the work areas, `AutoFocus`, and
four commands that do not move the chuck but keep the check as a guard: [All commands](commands.md#all-commands)), the
tool asks
SENTIO where the chuck is, and refuses unless SENTIO reports one of these pairs:

| Z hint | Work area |
|---|---|
| `In Separation` | any |
| `In Default` | `OffAxisCamera` (what WPMIT reports in the off-axis area, where the probes cannot touch the wafer) |

- Any other answer is `409 The chuck is not in separation (SENTIO reports '<hint>' in <area>): run MoveChuckSeparation
  first`. The work area is asked only when the hint alone does not decide (`In Default`); for `In Contact` the
  message has no area.
- An error of the query is `503 No answer from the machine to the position query: <text>` (a timeout, or a connection
  that was lost, has its own 503 text: see [When SENTIO does not answer](#when-sentio-does-not-answer)).
- Nothing switches it off. Nothing is sent to the machine after a refusal (but `local_mode()`).
- The run on WPMIT confirms the pairs; a pair is added only from such a run.

### The orientation check (D11)

`OpenProject` and `InitProbing` (for `projectName`; the alignment project is opened only to align) check the
orientations that the request carries, before any machine call: it is a rule of the request (#410), so it runs before
the separation check of the engine, and `run` checks it for every step of a file before step 1:

- The project name gives the expected orientations: the new form `..._Notch<E|W|N|S>_Arrow<E|W|N|S>` (wafer, then
  probe card), else the old form with `East`, `West`, `North` or `South` anywhere in the name (both the same).
- Both `waferOrientation` and `probeCardOrientation` given, and the name gives orientations: each must be equal, else
  400 with WPAgent's text (`Wafer orientation mismatch: Project '<p>' requires wafer in West orientation, but wafer is
  loaded in East orientation. ...`), and nothing is opened. `orientationChecked` is true.
- Not both given, or a name without orientations (a warning in the log): the project opens unchecked,
  `orientationChecked` is false, and the message ends with ` (orientation not checked)`.
- **It checks only what the request carries.** It does not know what is mounted. That the mounted wafer and probe
  card fit the project is the rule of the agent (phase 2), with the values of the DB at that moment; at a bench
  without the agent, the script or the person sends the mounted orientations with each request.

### The contact check (D11)

`MoveChuckContact` first asks SENTIO for the work area. It goes to contact only in the probing area (`Probing`, the
area after `MoveChuckWide`); anywhere else it is `409 Contact only in the probing area (SENTIO reports '<area>'): run
MoveChuckWide first`, and nothing moves. A contact in the off-axis area is never meant: the ITS3 script only warns
when `MoveChuckWide` fails and sends `MoveChuckContact` anyway. An error of the query is the 503 of the position query.
Nothing switches it off. The run on WPMIT confirms the area name (`CONTACT_AREAS` in `wptool/checks/contact.py`).

## The simulator (`--mock`)

`--mock` makes the machine a simulator in every mode (`wptool/simulator.py`): no TCP connection, no lock, and
`machine.address` of the config is not used. It follows the SENTIO driver (D19):

- `Zero` sets the chuck position, `Relative` adds to it, `Center` is the center (0, 0) plus (x, y). A test can make
  every XY move miss by a fixed error (`move_error_um`), so that the precise move corrects.
- It starts separated in the off-axis area (`OffAxisCamera`, Z hint `In Default`, as WPMIT reports there); after
  `move_chuck_wide`, `move_chuck_center` and `move_chuck_home` the area is `Probing` and the hint `In Separation`; at
  contact `In Contact`; after `move_chuck_z` (`MoveChuckZ`, `MoveChuckSafePosition`) `In Default` in any area, until
  the next contact or separation (a move between the areas keeps the height). These values are in one table at the top
  of `wptool/simulator.py`, so that the run on WPMIT can correct them.
- It keeps the contact height, the overtravel gap and whether the overtravel is on; a contact goes to the contact
  height plus the gap when the overtravel is on.
- The die map covers every die of the two map files of the shared package, widened by 2 (columns -6 to 3, rows -4 to
  13); a die outside it is refused, as SENTIO refuses it.
- One simulator per tool process: after `Disconnect` and `Initialize force=true` the simulator keeps its state, as a
  real machine does. Every `call --mock` is a new process, so a new simulator.
- It reports as its open project the one that `open_project` opened last, and `""` before any (what SENTIO reports
  then is to be seen on WPMIT). It opens any name.
