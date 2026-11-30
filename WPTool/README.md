# WP tool

`wptool` is a command-line tool that runs the commands of the wafer prober (SENTIO) directly: no Kafka, no DB, no
users, no order checks. It is phase 1 of the plan [#405](https://github.com/SVT-WP2/SVTSW/issues/405)
([the plan](../Documentation/decisions/2026-11-wp-tool-phase-1.md)). WPAgent keeps running the production
measurements and does not change: the tool is a new program next to it and imports nothing from it.

**One computer drives one machine. Do not use the tool on a machine while a WPAgent listener of that machine runs
(the service, or a DEV listener), and never run two tools on one machine (D20).**

## What is in the tool

The tool is built ticket by ticket (the plan, "Tickets and order"):

| Ticket | Adds |
|---|---|
| #407 | the package, the five modes, the engine, the config, the events, the logs; `ShowStatus`, `Shutdown` |
| #408 | the driver layer on the shared SENTIO driver, the simulator (`--mock`), `Initialize`, `Disconnect`, `LocalMode`, the separation check, giving the machine back |
| #409 | the project, alignment, die and contact commands, the orientation check |
| #410 | the XY moves, the precise move, the production flows as script files |
| #411 | the Python client (`wptool.client`, `wptool.compat`) |
| #413 | the settings and heights |
| #426 | what a host needs (the WP agent of #425): a lost connection is found and said, the 30 s limit on Linux, `ShowStatus { facts: false }`, `--no-log-file`, `needsConnection` in `describe`, the test command `_Sim` |

Today the tool has the 32 commands of step 1 of the plan: `Initialize`, `Disconnect`, `LocalMode`, `ShowStatus`,
`Shutdown` (#407, #408), the 15 commands of the project, the alignment, the die and the contact (#409): `OpenProject`,
`InitProbing`, `AlignWafer`, `FindHome`, `MoveChuckCenter`, `AutoFocus`, `MoveChuckOffAxis`, `MoveChuckRowColumn`,
`SetPTPA`, `RunPTPA`, `MoveChuckWide`, `MoveChuckContact`, `MoveChuckSeparation`, `MoveChuckHome`, `GetChuckPosition`,
the 7 XY commands (#410): `MoveChuckXY`, `MoveChuckTopLeft`, `MoveChuckTopRight`, `MoveChuckBottomLeft`,
`MoveChuckBottomRight`, `MoveChuckXYPrecise`, `GetChuckXY`, and the 5 settings and heights (#413): `MoveChuckZ`,
`MoveChuckSafePosition`, `SetContactHeight`, `SetChuckOvertravel`, `DisableOvertravel`. The eight production flows
are script files of `run` (see "Production flows"). Every other
command of WPAgent is either a later ticket of this plan, a command of step 2 (it stays in WPAgent for now), or
dropped. The tool says so when it is asked for one:

```text
wptool> MoveChuckAsic
ERROR 404: MoveChuckAsic is not in the WP tool yet: use WPAgent (step 2 of the WP tool plan).
wptool> UserLogIn
ERROR 404: UserLogIn is not a command of the WP tool: users belong to the agent (phase 2).
```

`wptool describe` lists the commands with their parameters. Besides the fields of the tool contract, each command has
`kind` (`OFFLINE` or `MACHINE`), `movesChuck` (the separation check runs before it), `long` (it can take more than
30 s) and `needsConnection` (#426: without a connection it gets `503 Not connected to a machine: run Initialize
first`, so a host can refuse it early); a parameter whose choices are accepted in any case has `"ignoreCase": true`.

## Install

Python 3.12, on Windows or on Linux. From the root of the repository, with the virtual environment in `WPTool/.venv`
(ignored by `WPTool/.gitignore`):

Windows (PowerShell):

```powershell
cd WPTool
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
wptool describe
```

Linux:

```sh
cd WPTool
python3.12 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
wptool describe
```

`requirements.txt` installs two packages from their folders (editable): the shared package
`../Shared/svt-wp-core` with its extra `sentio` (the SENTIO driver of WPAgent and the SENTIO library
`sentio-prober-control==24.4.0`), and the tool with the test tools. Run `pip` from `WPTool/`: the paths in the file are
relative to the current folder. **The shared package is installed only by its path, never by its name** (D18): the
repository is public, and anybody could publish a package with that name on PyPI.

The tool starts without the shared package: `describe`, the offline commands and `--mock` work. Only `Initialize` of
a real machine needs it; without it, it answers 500 with a text that says how to install it.

## Every request is independent (D10)

The tool remembers nothing between requests except the open connection to the machine. So:

- The config file has only the machine (the default of `Initialize`) and the log file.
- A command gets everything it needs as parameters: the project, the alignment project, the die, the heights. No
  command uses a value that an earlier command left behind.
- What the machine knows (where the chuck is, the work area, the open project), the tool asks the machine at that
  moment. It keeps no copy of it.
- So the five modes give the same reply for the same request. `shell`, `run` and `serve` only keep the connection open
  between requests; `call` opens it for one command.

## The modes

```text
wptool describe
wptool shell  [--config FILE] [--mock] [--log-level LEVEL]
wptool run    FILE [--config FILE] [--mock] [--log-level LEVEL]
wptool serve  [--config FILE] [--mock] [--log-level LEVEL]
wptool call   [--config FILE] [--mock] [--log-level LEVEL] <Command> [key=value ...]
```

| Mode | What it does | For |
|---|---|---|
| `describe` | prints the command list as one JSON object and ends | the host, the docs |
| `shell` | reads a command line, prints the reply, waits for the next one | a person at the bench |
| `run FILE` | runs the steps of a script file in order and stops at the first error | a person, a test |
| `serve` | one JSON line in, one JSON line out | the host (the new WP agent), a test script |
| `call` | runs one command, prints its reply as one JSON line, ends | a script in any language |

Every command goes through the same engine, in every mode.

### The command line (shell and run)

A line is the command, then `key=value` pairs, or the command, then one JSON object:

```text
ShowStatus
OpenProject projectName=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
OpenProject projectName="ER2 test"
MoveChuckXY {"x": 100, "y": -50, "position": "Relative"}
```

- Quote a value with spaces, with `"` or `'`. A quote can start inside a word, as in `projectName="ER2 test"`.
- A backslash is a normal character, so Windows paths stay as they are: `file=C:\data\flow.yaml`,
  `file="C:\My data\flow.yaml"`.
- A value is everything after the first `=` of its word.
- The values of `key=value` are text; the tool converts them by the type of the parameter (`count=3`,
  `enable=true`, `x=-50.5`). The JSON form gives typed values directly.
- The keys `user` and `waferAgentName` are accepted and ignored (D13), so that existing scripts run unchanged.
- A key given twice is an error (400), in every form: `key=value`, the JSON form, a line of `serve`, the words of
  `call`, and the JSON and YAML script and config files. Nothing takes "the last one".
- The command name is taken as it is written: only the splitting of a line at its spaces removes spaces.

(`MoveChuckXY` is one of the XY moves of #410, below.)

### shell

```text
wptool shell --mock --log-level WARNING
wp-tool 0.1.0: type help for the commands, exit to end.
wptool> status
OK Tool: wp-tool 0.1.0 | Machine: none, not connected
{
  "machine": null,
  "proberConnected": false
}
wptool> Initialize
OK Initialized mock:0
{
  "machine": {
    "address": "mock",
    "port": 0
  },
  "facts": {
    "waferMapDiePosition": {
      "colIndex": 0,
      "rowIndex": 0
    },
    "dieIndex": 46,
    "totalDiesNumber": 180,
    "chuckZPositionState": "In Default",
    "currentWorkingArea": "OffAxis",
    "cameraMountPoint": "OffAxisCamera",
    "x": 1000.0,
    "y": -2000.0,
    "z": 9800.0,
    "projectName": "",
    "errors": []
  }
}
status: connected to mock:0
wptool> exit
OK Shutting down
```

- `help` lists the commands by kind; `help <Command>` shows one command with its parameters.
- `status` runs `ShowStatus`; `exit` and `quit` run `Shutdown`.
- A reply is `OK <message>` (then the other fields of the reply as JSON), or `ERROR <code>: <message>`.
- The end of the input (Ctrl+D on Linux, Ctrl+Z then Enter on Windows) and Ctrl+C at the prompt run `Shutdown`.
- **Ctrl+C while a command runs stops the tool, not only the command**: the tool gives the machine back, closes the
  connection and ends with exit code 130.

### run FILE

A script file is a plain list of steps, in YAML or JSON (a `.json` file is read as JSON, any other as YAML; UTF-8).
A step is a command line, as in the shell, or a map with `command` and `params`:

```yaml
# flow.yaml
- ShowStatus
- OpenProject projectName=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
- command: InitProbing
  params:
    projectName: ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
    alignmentProject: ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
- 'MoveChuckXY {"x": 15, "y": 0, "position": "Relative"}'
```

- In YAML, a step written as a line that contains `: ` (for example the JSON form) must be in quotes, as the last
  step above, or YAML reads it as a map.
- **Before the first step runs**, the tool checks every step: its form, that the command is a command of the tool, its
  parameters, and the rules of the request that need no machine (#410): a die label that the die map of its project
  knows, `col` with `row`, the orientation check, an absolute target of the precise move only with `Relative`. A file
  that fails stops before anything is sent to the machine, with exit code 2 and the number of the step. So a typo in
  step 30 does not stop a flow in the middle, at contact.
- Then each step runs as a request of its own, and the tool prints `[<n>/<total>] <command>` and the reply.
- The first step that fails ends the run: the tool gives the machine back and ends with exit code 1. A step
  `Shutdown` ends the run with exit code 0.
- No loops, no conditions, no variables: that is the sequencer of step 2.

### serve

The JSON mode of the [tool contract](../Documentation/Tools/tool-contract.md). One JSON object per line, UTF-8, each
line ends with `\n` (never `\r\n`). The host writes requests to the standard input and reads the standard output,
which carries only these lines. Everything for people (logs, and the text that WPAgent's code prints) goes to the
error output.

`>` is a line from the host, `<` a line from the tool:

```text
< {"event": "ready", "tool": "wp-tool", "version": "0.1.0", "contract": "0.1"}
< {"event": "status", "data": {"machine": null, "proberConnected": false}}
> {"id": "1", "command": "ShowStatus"}
< {"id": "1", "status": "Success", "data": {"message": "Tool: wp-tool 0.1.0 | Machine: none, not connected", "machine": null, "proberConnected": false}}
> {"id": "2", "command": "MoveChuckAsic", "params": {"asicId": 5}}
< {"id": "2", "status": "Error", "error": {"code": 404, "message": "MoveChuckAsic is not in the WP tool yet: use WPAgent (step 2 of the WP tool plan)."}}
> not json
< {"status": "Error", "error": {"code": 400, "message": "The line is not JSON: Expecting value: line 1 column 1 (char 0)"}}
> {"id": "3", "command": "Shutdown"}
< {"id": "3", "status": "Success", "data": {"message": "Shutting down"}}
```

- A request is `{"id", "command", "params", "context"}`; only `command` is required. `id` is a text that the tool
  copies into the reply and into the `progress` events of that request. `context` is accepted and ignored (D10).
- A blank line is not a request: the tool skips it, with no reply, so that the replies stay in the order of the
  requests. A UTF-8 BOM at the start of the input is dropped.
- One request at a time: the host waits for the reply before it sends the next one.
- A `status` event comes after a reply when the connection changed: a connect, a disconnect, or a connection that the
  tool found dead (#426, see "A lost connection"). None comes after the reply of `Shutdown`: the tool ends, and that
  is the news (as in the example session of the tool contract).
- `Shutdown` replies and the tool ends with exit code 0. The end of the input does the same without a reply.
  Ctrl+C, while a command runs or while the tool waits for a request, gives the machine back and ends with exit code
  130, without a reply.
- A host must read the error output too (or send it to a file): the tool writes one log line per request there, and
  a full pipe would block it.
- A host that dies during a command: the tool runs the command to its end, cannot write the reply (the pipe is broken),
  gives the machine back, writes one log line (`The output of the tool cannot be written ...`) and ends with exit code
  1. A `progress` event that cannot be written is dropped.

### call

```text
wptool call --config wptool.yaml ShowStatus
{"status": "Success", "data": {"message": "Tool: wp-tool 0.1.0 | Machine: none, not connected", "machine": null, "proberConnected": false}}
```

- The options come before the command; every word after the command is a parameter of the command.
- Each word is one `key=value` pair: the shell of the system has already split the words and removed the quotes
  (`'projectName=ER2 test'` is one pair). A single word that starts with `{` is the JSON form of the parameters.
- The standard output has only the reply line (the line of `serve` without `id`). Logs go to the error output and the
  log file; `progress` events of a long command go to the error output as JSON lines.
- Exit code 0 for a `Success` reply, 1 for an `Error` reply (its code is in the line), 2 when the command is not a
  command of the tool, or a word cannot be read (a word without `=`, a key given twice, JSON that is not valid).
  Nothing runs for 2, and the reason is on the error output.
- `Initialize`, `Disconnect` and `Shutdown` make no sense alone: call connects and disconnects by itself.

#### call with a machine

For a command of the machine (kind `MACHINE` in `describe`), call first connects as `Initialize` does, with the config
`machine` (or `--mock`), without a reply of its own. Then the command runs, the machine is given back, and the
connection is closed:

```text
wptool call --config wpmit.yaml LocalMode
{"status": "Success", "data": {"message": "Local mode", "facts": {"waferMapDiePosition": {"colIndex": 0, "rowIndex": 0}, ...}}}
```

- A failed connect is the reply of the call, and the command does not run: 400 without a `machine` in the config
  (and without `--mock`), 409 when another `wptool` holds the machine, 503 when it is not reachable, 500 when the
  connect fails.
- A request that fails the parameter check gets its 400 without a connect.
- `ShowStatus` and the offline commands get no connection (`ShowStatus` is a machine command, but it needs no
  connection: it reads the facts only when the tool is connected, which a `call` never is before it).
- So `wptool call --config wpmit.yaml MoveChuckSeparation` and the same line in `wptool shell` after `Initialize` give
  the same reply (D10), apart from the facts, which are those of that moment.
- **With `--mock`, every call starts a new simulator, in its start state**: a call after a call does not see the
  moves of the first one. Use `shell`, `run` or `serve` for a sequence on the simulator.

## The connection

| Command | Level | Parameters | What it does |
|---|---|---|---|
| `Initialize` | User | `address` (text), `port` (1 to 65535), `force` (default false) | connects to the machine: each of `address` and `port` from the parameter, else from the config `machine`. With `--mock` the machine is the simulator, `mock:0`. Connected and the connection alive: `Already connected to <address>:<port>. Use force=true to connect again.` and nothing changes. `force=true` connects again (a restarted machine; WPAgent's `ReconnectProber`). The new connection is opened first, the old one closed after it, so a failed reconnect keeps the old one. |
| `Disconnect` | User | none | gives the machine back and closes the connection; the tool keeps running. `Not connected` when there is none. |
| `LocalMode` | Developer | none | reads the machine facts; the engine's `local_mode()` after it gives the machine back. |
| `Shutdown` | User | none | gives the machine back, closes the connection, replies, and the tool ends. |

- The machine has no name in the tool: it is `<address>:<port>`.
- `Initialize` first checks with a TCP connect that sends nothing (2 s) that the machine answers: `503 The machine at
  <address>:<port> is not reachable`. A failure of the connect itself is `500 Failed to connect: <error>`.
- Without `--mock`, no `address` or no `port` (neither the parameter nor the config): 400, which names the parameter
  and the config key.
- `Initialize` of another machine than the connected one connects to it, also without `force` (the old connection is
  closed after the new one is open).
- Without a connection, every command of the machine except `Initialize` and `Disconnect` gets `503 Not connected to a
  machine: run Initialize first` (`needsConnection` in `describe`).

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

### The machine facts in every reply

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

### The separation check (D11)

Before every command that moves or may move the chuck (`movesChuck` in `describe`), the tool asks SENTIO where the
chuck is, and refuses unless SENTIO reports one of these pairs:

| Z hint | Work area |
|---|---|
| `In Separation` | any |
| `In Default` | `OffAxisCamera` (what WPMIT reports in the off-axis area, where the probes cannot touch the wafer) |

- Any other answer is `409 The chuck is not in separation (SENTIO reports '<hint>' in <area>): run MoveChuckSeparation
  first`. The work area is asked only when the hint alone does not decide (`In Default`); for `In Contact` the
  message has no area.
- An error of the query is `503 No answer from the machine to the position query: <text>` (a timeout, or a connection
  that was lost, has its own 503 text: see "When SENTIO does not answer").
- Nothing switches it off. Nothing is sent to the machine after a refusal (but `local_mode()`).
- The run on WPMIT confirms the pairs; a pair is added only from such a run.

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

## Project, alignment, die and contact (#409)

The commands that the production flows of #404 and the ITS3 script use to open a project, align the wafer, go to a
die, run PTPA and make contact. Each sends the machine calls of its WPAgent handler, in the same order, then reads the
machine facts; the engine gives the machine back after it. "Moves" (`movesChuck` in `describe`): the separation check
runs first.

| Command | Level | Moves | Parameters | Machine calls | Reply `data` besides `message` and `facts` |
|---|---|---|---|---|---|
| `OpenProject` | User | yes (SENTIO restores the project's heights) | `projectName` (required), `waferOrientation`, `probeCardOrientation` | `open_project`, `get_contact_height` (the orientation check before, without the machine) | `projectName`, `orientationChecked`, `contactHeight` (what SENTIO reports; not kept) |
| `InitProbing` | User | no: its first call is `go_to_separation` | `projectName`, `alignmentProject` (both required), `align_die_col` (default -1), `align_die_row` (default 1), `waferOrientation`, `probeCardOrientation` | see below | `projectName`, `alignmentProject`, `alignDie` `{col, row}`, `orientationChecked` |
| `AlignWafer` | Developer | yes | `align_die_col`, `align_die_row` (required), `subsite` (default 0) | `align_wafer` | — |
| `FindHome` | Developer | yes | none | `get_chuck_xy`, `get_contact_height`, `find_home`, `get_chuck_xy`, `get_contact_height` | `before`, `after` `{x, y, contactHeight}`, `correction` `{dx, dy, dz}` |
| `MoveChuckCenter` | Developer | yes | none | `move_chuck_center` | — |
| `AutoFocus` | Expert | yes (it is not known that it never moves the chuck) | none | `auto_focus` | `focus` (µm) |
| `MoveChuckOffAxis` | User | yes | none | `move_chuck_offaxis_area` | — |
| `MoveChuckRowColumn` | Expert | yes | `col` and `row`, or `label` with `projectName`; `subsite` (default 0) | the project check (with `projectName`), `move_chuck_offaxis_area`, `go_to_die` | `die` `{col, row, subsite}` |
| `SetPTPA` | Expert | yes (it is not known that it never moves the chuck) | `enable` (required) | `set_ptpa` | — |
| `RunPTPA` | Expert | yes | none | `get_chuck_xy`, `get_contact_height`, `run_ptpa`, `get_chuck_xy`, `get_contact_height` | `before`, `after`, `correction` as `FindHome` |
| `MoveChuckWide` | Expert | yes | none | `move_chuck_wide` (the probing area) | — |
| `MoveChuckContact` | User | no: it moves in Z on purpose | none | the contact check, `go_to_contact` | — |
| `MoveChuckSeparation` | User | no: it moves in Z on purpose | none | `go_to_separation` | — |
| `MoveChuckHome` | Developer | yes | none | `move_chuck_home` | — |
| `GetChuckPosition` | Developer | no (a query: `changesMachine` false) | none | `get_chuck_position` | `chuckPosition`; no facts |

- The orientations are `North`, `East`, `South` or `West`, in any case.
- A project name (`projectName`, `alignmentProject`) has no line break, no other control character, no DEL and no
  comma: 400 `Invalid value for 'projectName': a line break cannot be sent to SENTIO`, with the parameter check, so
  before anything is sent (also in the check of a whole `run` file). SENTIO gets each command as one line, and a comma
  separates its arguments: such a name would reach SENTIO as more commands. The driver layer also refuses any text with
  a line break before it sends it (`<method>: a text with a line break cannot be sent to SENTIO ...`).
- No command checks the order (D8): `MoveChuckWide` right after `Initialize` runs. Only the facts of the machine
  stop a command: the separation check, the contact check, the project check of a die move.
- A failure on the machine is 500, and the next command runs.
- `GetChuckPosition` with an `Error: ...` answer of the SENTIO driver is `503 No answer from the machine to the
  position query: <text>`.
- The precise mode of WPAgent's `MoveChuckRowColumn` (`precise`, `reference`, ...) is not in the tool yet (step 2): a
  request with `precise` gets `400 Unknown parameter 'precise' for MoveChuckRowColumn`.

### The tool remembers no project

WPAgent keeps the open project and its contact height in its globals; the tool keeps nothing (D10). So:

- `InitProbing` names the project of the measurement and the project to align with. It needs no `OpenProject`
  before it: it opens `projectName` itself.
- A label move (`MoveChuckRowColumn label=...`) names its project: `projectName` chooses the die map, and the tool
  checks with SENTIO that this project is the one SENTIO has open.
- `OpenProject` reports the contact height in its reply, and forgets it.

### InitProbing

In this order, one `progress` event `{step, of, what}` per step (it takes minutes; `long` in `describe`):

1. `go_to_separation()`
2. `open_project(projectName)`: the off-axis move, the centering and the focus run with this project's heights
3. `move_chuck_offaxis_area()`, 4. `move_chuck_center()`, 5. `auto_focus()`
6. when `alignmentProject` is another project (the names compared without their case): `open_project(alignmentProject)`
7. `align_wafer(align_die_col, align_die_row, 0)`
8. when step 6 ran: `open_project(projectName)` again
9. `find_home()`, only when nothing failed before

A project that aligns on itself has 7 steps (no 6 and 8). When a step fails, the rest is as in WPAgent: the project is
opened again when the alignment project was opened (or its open was tried), home is not found, and the reply is 500
with every step that failed (`InitProbing failed at step 7 of 9 (Align the wafer on die col=-1, row=1): <text>`; when
the open of step 8 failed too, the text ends with `The prober may still have '<alignment project>' open.`). A SENTIO
that does not answer in time ends it at once with its 503, without the rest; Ctrl+C ends the tool (exit code 130),
without the rest too.

**After Ctrl+C or a timeout at step 6 or 7, or a failed step 8, SENTIO may still have the alignment project open.**
Open the project again (`OpenProject`); `facts.projectName` of the next reply shows which project is open. The
project check stops a later label move on the wrong map, but not a move by `col` and `row` without `projectName` (as
the ITS3 script sends).

The projects to align with for the ER2 projects of today (`WPAgent/configs/WPInitProbingConfig.json`: both ASIC
families align on the babyMOSAIX project):

| Project of the measurement | `alignmentProject` |
|---|---|
| `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` | `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` (itself) |
| `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW` | `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` |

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

### The die move and its project check

- `col` and `row` together, or `label`; not both, and not neither (400). A lone `col` or `row` is 400, also next to a
  `label`. An empty `label` counts as not given. These rules and the label below are rules of the request (#410):
  they ask nothing of the machine, so a wrong request is 400 before the separation check, also at contact, and `run`
  refuses a file with such a step before step 1.
- A `label` needs `projectName` (400 without). The label (a label, an alias or an SVT serial number of the map files
  of the shared package) is turned into (col, row) by the die map of the project's wafer type, the part of its name
  before the first `_` (`ER2_...` uses `WPMapConversion_ER2.json`, `ER2B_...` `WPMapConversion_ER2B.json`). An
  unknown label, a die of the other ASIC, or a wafer type without a map: 400.
- **The project check:** with a `projectName` (with a label, or with `col` and `row`), the tool asks SENTIO for its
  open project (`get_project Name`) before it moves. SENTIO steps on the map of its open project, so another project
  is `409 projectName '<given>' is not the open project '<reported>': open it first (OpenProject)`, and nothing moves.
  The names are compared without their case and spaces, and a `.trex` at the end of SENTIO's answer is dropped. A
  failed query is 500 (`Cannot read the open project from SENTIO: ...`).
- Then `move_chuck_offaxis_area()` (every die move starts on the off-axis side, as in WPAgent) and `go_to_die(col,
  row)`. The subsite is not sent to the machine (as WPAgent); the reply keeps it in `data.die`.

### A flow in the shell

```text
wptool shell --mock --log-level WARNING
wptool> Initialize
wptool> OpenProject projectName=ER2_MOSAIX_Vertical_V0_NotchW_ArrowW waferOrientation=West probeCardOrientation=West
OK Opened project: ER2_MOSAIX_Vertical_V0_NotchW_ArrowW
wptool> InitProbing projectName=ER2_MOSAIX_Vertical_V0_NotchW_ArrowW alignmentProject=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
wptool> MoveChuckRowColumn label=SEG3 projectName=ER2_MOSAIX_Vertical_V0_NotchW_ArrowW
OK Moved to die 'SEG3' (col=0, row=-1)
wptool> SetPTPA enable=true
wptool> RunPTPA
wptool> MoveChuckContact
ERROR 409: Contact only in the probing area (SENTIO reports 'OffAxisCamera'): run MoveChuckWide first
wptool> MoveChuckWide
wptool> MoveChuckContact
OK Probe station is in contact
wptool> MoveChuckSeparation
wptool> MoveChuckOffAxis
wptool> MoveChuckHome
wptool> Disconnect
```

(The replies of the other lines, and the JSON of each reply, are left out here.)

## XY moves and the precise move (#410)

The XY moves that the ITS3 script and the "+ TopRight" flows use, the closed-loop precise move, and the query of the
XY position. Each sends the machine calls of its WPAgent handler, then reads the machine facts (not `GetChuckXY`); the
engine gives the machine back after it. Every move has the separation check first: an XY move at contact drags the
needles over the wafer.

| Command | Level | Moves | Parameters | Machine calls | Reply `data` besides `message` and `facts` |
|---|---|---|---|---|---|
| `MoveChuckXY` | Developer | yes | `x`, `y` (µm), `position` (`Zero`, `Relative` or `Center`): all three required | `move_chuck_xy(x, y, position)` | — |
| `MoveChuckTopLeft` | Developer | yes | none | `move_chuck_xy(15, -10, Relative)` | — |
| `MoveChuckTopRight` | Developer | yes | none | `move_chuck_xy(-15, -10, Relative)` | — |
| `MoveChuckBottomLeft` | Developer | yes | none | `move_chuck_xy(15, 10, Relative)` | — |
| `MoveChuckBottomRight` | Developer | yes | none | `move_chuck_xy(-15, 10, Relative)` | — |
| `MoveChuckXYPrecise` | Developer | yes | see below | the loop below | `x`, `y`, `error` `{x, y}`, `iterations`, `reached`, `target` `{x, y}` |
| `GetChuckXY` | Developer | no (a query: `changesMachine` false) | none | `get_chuck_xy` (the `Zero` reference) | `x`, `y` in µm; no facts |

- `Zero` sets the position, `Relative` adds to it, `Center` is SENTIO's center plus (x, y). The reference goes to
  SENTIO as it is: a relative move stays relative. The names are taken as written (`relative` is 400).
- WPAgent never applies its schema of `MoveChuckXY` (behaviour change 2 of the plan); the tool does: without
  `position` it is 400. The ITS3 script sends `x=15.0 y=0.0 position=Relative`.
- The offsets of the four corner moves are constants of WPAgent's handlers. The shared SENTIO driver also has methods
  `move_chuck_top_left()` and so on, with other values and the `Center` reference: neither WPAgent nor the tool uses
  them.
- `GetChuckXY` does not write WPAgent's CSV file: `log_file` and `label` are unknown parameters (400). A position that
  is not a finite number is 500.
- None of these commands has a free text parameter: nothing of the request goes to SENTIO as text but `position`, one
  of three fixed words.

### The precise move

`MoveChuckXYPrecise` is the closed loop of WPAgent (`WPAgent/actions/WPImagingActions.py` lines 88-259), written new in
`wptool/moves.py` on the driver layer: it calls only `get_chuck_xy()` and `move_chuck_xy()`, so it also works on the
simulator (it fails on WPAgent's mock, which has no SENTIO library object).

| Parameter | Type | Default | |
|---|---|---|---|
| `x`, `y` | number, required | | the move (`Relative`) or the position (`Zero`, `Center`), µm |
| `position` | `Relative`, `Zero`, `Center` | `Relative` | |
| `abs_target_x`, `abs_target_y` | number | none | an absolute target (µm, `Zero` reference): both, and only with `Relative`, else 400 |
| `precision_um` | number | 1.0 | the error allowed on each axis; at least 0.10 is used (the encoder step) |
| `max_iterations` | integer, 0 to 100 | 3 | the most corrections after the first move (101 or more is 400) |
| `correction_settle_s` | number, 0 to 10 | 0.2 | the wait after each correction, in seconds (more is 400: a value in milliseconds would wait for hours) |

1. Read the position (the start). The target is the start plus (x, y) for `Relative`, (x, y) for `Zero`, or the
   absolute target when it is given (then the first move goes from the start to it).
2. The first move, with `position`. Then read, compare with the target, and while the error on an axis is above the
   precision and corrections are left, send a relative correction and read again. The first correction is twice the
   error (the coupling of the axes is not known yet: the probe of WPAgent); after it the coupling of one correction
   move is known (`error before - command - error after`), and every later correction is `error - coupling`.
3. `Center` is one plain move, without the loop (as WPAgent): `x`, `y`, `error`, `target` and `reached` are `null`, and
   the message is `Moved (unsupported reference 'Center', no loop)`.

**Not reached:** the reply is 500 with WPAgent's text, `Precision not reached after <n> corrections: residual=(<ex>,
<ey>) µm  (tolerance=<precision> µm)`. **The chuck has moved** (the ITS3 script relies on it); an `Error` reply carries
no facts, so send `ShowStatus` (or `GetChuckXY`) to see where it is. The next command runs as after any failure.

**Two limits that WPAgent does not have:** at most 100 corrections (`MAX_ITERATIONS`, the most that WPAgent's own
sequences ask for), and **no correction larger than 50 µm on an axis** (`MAX_CORRECTION_UM` in `wptool/moves.py`). A
larger correction means that the stage did not follow: it did not make the first move (the first correction would be
twice the whole move: 46.9 mm for the offset of the ITS3 config `ER2B_Pad`), it moves the wrong way (the corrections
would keep growing), or it is at a limit. The loop then stops before it sends that correction, with 500 `Precise move
stopped before correction #<n>: (<cx>, <cy>) µm is larger than the limit of 50 µm on an axis, so the stage did not
follow. The chuck is at x=..., y=... (target x=..., y=...); the correction was not sent.` A normal first correction
is about 11 µm in x and 21 µm in y (twice the drift of one move that WPAgent's comment gives, X -5.6 µm, Y -10.4 µm);
the run on WPMIT confirms the limit.

Every coordinate that the precise move sends is rounded to 1 nm (0.001 µm), and -0.0 is sent as 0.0: the SENTIO
library writes the numbers into the command line as Python writes them, so the rest of a float subtraction on an axis
that is on its target (3.6e-12) would be sent in the exponent form. The target is still the one of the request.

Also different from WPAgent, on purpose: an absolute target with `Zero` or `Center` is 400 (WPAgent sends the relative
correction with that reference, which moves to the wrong place), one absolute target without the other is 400
(WPAgent ignores it), and a position read that is not a finite number stops the loop with 500 before the next move.
The loop keeps nothing between requests (D10): the coupling it learns is for that one request.

## Settings and heights (#413)

Five commands of WPAgent that the production flows and the ITS3 script do not use: a move in Z, WPAgent's safe
position, the contact height and the overtravel. Each sends the machine calls of its WPAgent handler
(`WPAgent/actions/WPTestingActions.py`), in the same order, then reads what SENTIO has after a setting (the facts have
no heights) and the machine facts; the engine gives the machine back after it.

| Command | Level | Moves | Parameters | Machine calls | Reply `data` besides `message` and `facts` |
|---|---|---|---|---|---|
| `MoveChuckZ` | Developer | yes | `z` (required, µm, `Zero` reference: the height to go to, not a step) | `move_chuck_z(z)` | — |
| `MoveChuckSafePosition` | User | yes | none | `move_chuck_offaxis_area`, `move_chuck_xy(37500, 160000, Center)`, `move_chuck_z(10377.7)` | `position` `{x, y, z}`: what was sent (x and y from SENTIO's center, z with the `Zero` reference) |
| `SetContactHeight` | Expert | no: SENTIO does not move the chuck for it | `contactHeight` (required, µm, above 0) | `get_current_working_area`, `set_contact_height(contactHeight)`, `get_contact_height` | `contactHeight`: what SENTIO reports after the setting |
| `SetChuckOvertravel` | Expert | yes (it is not known that it never moves the chuck) | `overtravelGap` (required, µm) | `enable_overtravel(True)`, `set_overtravel(overtravelGap)`, `get_overtravel` | `overtravelActive`, `overtravelGap`: what SENTIO reports for the wafer site after the setting |
| `DisableOvertravel` | Expert | yes (as `SetChuckOvertravel`) | none | `set_overtravel(0)`, `enable_overtravel(True)`, `get_overtravel` | `overtravelActive` (true: see below), `overtravelGap` (0), as SENTIO reports them |

- **The tool remembers no height, no overtravel and no position (D10).** Every value is a parameter of the request
  (or a constant of WPAgent's handler). What SENTIO has after it is read from SENTIO: the facts of the reply, and the
  values of the table above (`get_contact_height`; `get_overtravel` asks the SENTIO library for
  `get_chuck_site_status Wafer` and `get_chuck_site_heights Wafer`). A read that fails after the setting is `500
  <Command> failed: <text>. <what was set before>; what SENTIO has now could not be read.` PTPA cannot be read (the
  library has no query for it): the reply of `SetPTPA` says what was sent. So `SetContactHeight`
  needs `contactHeight`: WPAgent takes the height that its last `OpenProject` read when it is missing; the tool answers
  `400 Missing required parameter 'contactHeight' for SetContactHeight`, also right after an `OpenProject`. Take the
  height from the `contactHeight` of the `OpenProject` reply, or from your own data.
- `SetContactHeight` with a value that is not above 0 is `400 Invalid value for 'contactHeight': 0 is not above 0 (a
  contact height in µm)`, before anything is sent (also in the check of a whole `run` file); NaN and infinity are not
  numbers (400). In the off-axis area (any area with `OffAxis` in its name, in any case) it is refused as in WPAgent,
  before anything is set: `400 Cannot set contact height at the off-axis camera (current area: OffAxisCamera). Move to
  the probing area first.` (SENTIO disables "Set Contact" there). An error of the work area query is `503 No answer
  from the machine to the position query: ...`, as in the separation check. SENTIO keeps the separation and overtravel
  gaps of the site (the absolute heights follow) and does not move the chuck, so it has no separation check.
- `MoveChuckSafePosition` has WPAgent's fixed position and no parameters: with parameters this User-level command would
  be a free XY and Z move (`MoveChuckSafePosition x=1` is `400 Unknown parameter 'x' for MoveChuckSafePosition`). The
  position comes from a 300 mm wafer: x a quarter of the radius, y the radius plus 10 mm (off the wafer), both from
  SENTIO's center, in the off-axis area; z 10377.7 µm. A move that fails stops it: nothing after it is sent.
- **`DisableOvertravel` does not switch the overtravel off.** As WPAgent does it, it sets the gap to 0 and switches the
  overtravel **on** (`enable_overtravel(True)`): a contact after it goes to the contact height itself. Its reply says
  so: `overtravelActive: true`, `overtravelGap: 0`, as SENTIO reports them. The tool keeps this on purpose (the same
  machine calls as WPAgent); no command of the tool switches the overtravel off: do it on SENTIO's own screen. WPAgent's optional `overtravelGap` only fills a variable of WPAgent: the tool has no such
  parameter (`400 Unknown parameter 'overtravelGap' for DisableOvertravel`). The 0 is sent as WPAgent sends it:
  `set_chuck_overtravel_gap 0`.
- `SetChuckOvertravel` switches the overtravel on first, then sets the gap (WPAgent's order). The name of the Kafka
  contract, `overdrive`, is wrong (400 `Unknown parameter`). When the gap then fails, the overtravel is on with the gap
  it had before, and the 500 says so: `SetChuckOvertravel failed: <text>. The overtravel was switched on before the
  gap was set, so it is on now, with the gap it had before.` (`DisableOvertravel` the same way: `... The gap was set
  to 0 before, so it is 0 now; the overtravel is on or off as it was before.`). Both commands act on every chuck site
  (SENTIO's `set_chuck_overtravel_gap` and `enable_chuck_overtravel`).
- The overtravel is switched with the SENTIO library's `enable_chuck_overtravel` (`enable_chuck_overtravel True`). The
  library's `enable_chuck_site_overtravel` sends SENTIO's hover command instead (a bug of `sentio-prober-control`
  24.4.0): neither the shared driver nor the tool uses it.
- **The tool sets no limit on `z`, `contactHeight` (but "above 0") and `overtravelGap` other than SENTIO's own.** It
  does not compare `z` with the contact height, nor the gap with what the probe card can take. A wrong contact height or
  a large gap moves the chuck at the next `MoveChuckContact`, which goes to the contact height (plus the gap when the
  overtravel is on) and has no separation check (it moves in Z on purpose): the probes are pressed into the wafer. Know
  the heights of the site before you send them (the facts and the `OpenProject` reply have `z` and `contactHeight`). A
  guard on the target height of the Z moves is an open question of the plan (`progress.md`).
- **After `MoveChuckZ` (and `MoveChuckSafePosition`, which ends with one), send `MoveChuckSeparation` before any other
  move.** In the probing area SENTIO reports a height without a name after a Z move (the simulator's guess: `In
  Default`), and the separation check refuses the next move until `MoveChuckSeparation`. In the off-axis area `In
  Default` is a pair that the separation check allows (D11), whatever the height that `MoveChuckZ` gave: there the check
  does not stop the next move, `MoveChuckWide` to the probes too. The run on WPMIT records what SENTIO reports after
  these moves; a flow uses them only after it.

## Production flows

The eight measurement flows of #404 (the plan, "Production flows") are script files of `run` in
[examples/flows/](examples/flows/), with two dies each (the files have no loops, D6):

| Files | Project | Alignment |
|---|---|---|
| `ER2-BAM-PTPA.yaml`, `ER2-BAM-PTPA-TopRight.yaml` | `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` | `InitProbing` (on itself) |
| `ER2-SEG-PTPA.yaml`, `ER2-SEG-PTPA-TopRight.yaml` | `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW` | `InitProbing` (on the babyMOSAIX project) |
| `ER2B-BAM-PTPA.yaml`, `ER2B-BAM-PTPA-TopRight.yaml` | `ER2B_babyMOSAIX_Vertical_V0_NotchW_ArrowW` | `AlignWafer align_die_col=-1 align_die_row=1`, `FindHome` |
| `ER2-thinned-PTPA.yaml`, `ER2-thinned-PTPA-TopRight.yaml` | `ER2_MOSAIX_Thinned_L2_Vertical_V0_NotchW_ArrowW` | `MoveChuckOffAxis`, `InitProbing` (on the babyMOSAIX project) |

Each goes from `Initialize` to `Disconnect`: `MoveChuckSeparation` first (the chuck may be anywhere after the last run,
and the separation check would refuse the first move), `OpenProject` with the orientations, the alignment, then for
each die `MoveChuckRowColumn label=... projectName=...`, `SetPTPA enable=true`, `RunPTPA`, `MoveChuckWide`, (in the
"+ TopRight" files `MoveChuckTopRight`), `MoveChuckContact`, the tests of the die (a comment), `MoveChuckSeparation`;
at the end `MoveChuckOffAxis`, `MoveChuckHome`, `Disconnect`. Every command carries its values (D10). #404 says "Next
die: repeat from step 5"; the plan reads it as a loop from `MoveChuckRowColumn` in every flow, to be confirmed with the
author of #404.

The orientations in the files are `West`/`West`, which fit these projects: set the ones that are mounted. On the
simulator (from `WPTool/examples`):

```sh
wptool run flows/ER2-BAM-PTPA.yaml --config config-mock.yaml --mock
```

On the prober WPMIT: copy `config-WPMIT.example.yaml` to `config-WPMIT.yaml`, put the real address of SENTIO there,
and run the flow (with no `wptool shell` open on this computer: the lock of a second tool answers 409):

```sh
wptool run flows/ER2-BAM-PTPA.yaml --config config-WPMIT.yaml
```

**The real address never goes into the repository** (it is public): git ignores every `config-*.yaml` (`.yml`, `.json`,
also `Config-...`) and every `*.log` of `WPTool/`, in any folder, except the two committed examples. The output of the
tool and its log name the address: replace it with `192.0.2.10` before you paste them anywhere public (an issue, a pull
request).

`examples/flows/ITS3-order-WPMIT.yaml` is not a production flow: it is the command order of the ITS3 script for the run
on WPMIT (one BAM chip with the precise offset `x=0 y=10` and its undo, the switch to the SEG project, one SEG chip,
the cleanup), with its steps numbered. The checklist of that run is in
[progress.md](../Documentation/Tools/wp-tool/progress.md), "The run on WPMIT".

**One computer drives one machine (D20).** Before a flow runs on WPMIT, stop every WPAgent listener of WPMIT (the
service, and any DEV listener): WPAgent opens a TCP connection to SENTIO every 5 seconds even when it is not
initialized. The tool refuses a second `wptool` on the same computer (the lock), but it cannot see a WPAgent, nor a
tool on another computer. `run` checks every step before step 1 and stops at the first step that fails; the machine
is given back after every step.

## Using the tool from a Python script (#411)

Two helpers of the package `wptool`, which need only the standard library:

- `wptool.client.WpToolClient` starts `wptool serve` as a program of its own and sends it one request at a time.
- `wptool.compat.WPAgentStyleClient`, on top of it: its `send()` gives the replies in the shape of WPAgent's Kafka
  replies, so that a script written for WPAgent switches with a few lines (the ITS3 script, #412).

**Install.** The script's environment always needs the package `wptool` for the client (`import wptool.client`). The
client needs only the standard library, so there `pip install --no-deps -e WPTool` (from the repository root,
Python 3.12) is enough. The tool itself runs where `command=` says: by default with the script's Python
(`[sys.executable, "-m", "wptool", "serve"]`), which then needs the full install (`cd WPTool`,
`pip install -r requirements.txt`); or from its own environment: `command=["<venv>/bin/wptool", "serve"]` (Windows:
`<venv>\Scripts\wptool.exe`).

**One computer drives one machine (D20)**: no WPAgent listener of the machine may run while a script uses the tool.

### WpToolClient

```python
from wptool.client import WpToolClient

with WpToolClient(config="wptool.yaml") as tool:
    tool.call("Initialize")
    tool.call("OpenProject", {"projectName": "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"})
    reply = tool.call("RunPTPA", timeout=600)
    if reply["status"] != "Success":
        print(reply["error"])
```

- `WpToolClient(config=None, *, mock=False, command=None, cwd=None, env=None, log_level="INFO", stderr=None,
  start_timeout=30.0, on_event=None)` starts the tool and waits for its `ready` event. `WpToolStartError` (with
  `exit_code`) when the program cannot run, ends first, or is not ready in time.
- `call(command, params=None, timeout=None)` returns the reply as the tool wrote it: `{id, status, data}` or `{id,
  status, error}`. An `Error` reply is returned, not raised. `WpToolEnded` (with `exit_code`) when the tool has ended.
  `TimeoutError` or `WpToolNotSent` (below). A request that is not JSON (NaN, a key that is not a text) is refused with
  `ValueError` or `TypeError`, and nothing is sent.
- `status` is the data of the last `status` event (the connection only, D10); `alive` is true while the tool runs.
- `on_event(event)` gets every event (`ready`, `status`, `progress`) as a dict, in the thread of the client that reads
  the replies: it must return quickly, and must not call `call()`.
- `stderr`: the error output of the tool (its log, one line per request) is inherited by default, so it appears in the
  script's error output; or give a file, `subprocess.DEVNULL`, or any object with `write()` (the client copies the text
  to it from a thread). The client always reads that pipe: a full pipe never blocks the tool.
- `close(timeout=30.0)` returns the exit code of the tool (None when it still ran after the kill); a second call gives
  the same code. The context manager calls it.

What the client does and does not do:

- **It adds no check and changes no request**: the tool's checks decide. It never sends a request again by itself, and
  it never hides an error reply.
- **One request at a time, and two waits.** When `timeout` seconds pass without the reply, `call()` raises
  `TimeoutError`, and the tool still runs the command to its end (the tool contract has no way to stop a command yet).
  Its reply comes later and is dropped, with a warning in the log. The client writes the next request only after that
  reply: while it waits behind it, at most `timeout` seconds, the request is not written, and when they pass first,
  `call()` raises `WpToolNotSent` (a `TimeoutError`, "was not sent"): the tool never runs it. Once written, the reply
  has its whole `timeout` from the write on. So a call can take up to twice its timeout, and the tool never runs a
  queue of commands that the script took for failed. A long command needs a long `timeout`, or none.
- The tool itself waits at most 900 s for an answer of SENTIO (see "When SENTIO does not answer"); a shorter timeout of
  the client only ends the wait of the script.
- **Ctrl+C reaches only the script.** The tool runs in its own process group (its own session on Linux,
  `CREATE_NEW_PROCESS_GROUP` on Windows). A call that waits raises `KeyboardInterrupt` within 0.1 s, the tool finishes
  the command, and the script's cleanup (for example `MoveChuckSeparation` in a `finally`) runs through the tool after
  it. In the same group the tool would end at the same moment, and the chuck could stay at contact. On Windows,
  Ctrl+Break in the console reaches the tool too: it gives the machine back and ends.
- **On Windows, run the script from a console.** `close()` stops a tool that is still in a command with
  `CTRL_BREAK_EVENT`, which needs a console that the script and the tool share. From a script without one (a service,
  `pythonw`) the signal cannot be sent, and such a tool is killed 10 s later without giving the machine back.
- **The end.** `close()` sends `Shutdown` and closes the input of the tool (when the tool still runs a request, it
  only closes the input: the tool ends after that command, contract rule 7). A tool that still runs `timeout` seconds
  later (a long command, or one that waits for SENTIO) gets SIGTERM on Linux, or `CTRL_BREAK_EVENT` on Windows, so that
  it gives the machine back itself (on Windows after the command ends); only 10 s later is it killed, with a warning
  that SENTIO may be left in remote mode (give it back on SENTIO's own screen). A script that ends without `close()`:
  the client closes the tool at the exit (`atexit`). A script that dies (killed, `os._exit`): the tool sees the end of
  its input and gives the machine back.

### WPAgentStyleClient

```python
from wptool.compat import WPAgentStyleClient

wp = WPAgentStyleClient(config="wptool.yaml")   # starts the tool and sends Initialize
alive, age = wp.is_listener_alive()             # (True, 0.0)
resp = wp.send("MoveChuckSeparation", {"user": "user1", "waferAgentName": "WPMIT"})
if resp.get("status", "").lower() not in ("success", "ok"):
    print(resp.get("output", resp))
wp.close()
```

`WPAgentStyleClient(config=None, *, mock=False, initialize=True, initialize_params=None, initialize_timeout=120.0,
**client_kwargs)`: the other options go to `WpToolClient`. An `Initialize` that fails, does not reply in time, or
whose tool ends closes the tool and raises `WpToolStartError`. `send(command, params=None, timeout=30.0)` removes
`user` and `waferAgentName` from `params` and returns (the shapes of `WPAgent/utilities/WPResponseBuilder.py`):

| When | Reply |
|---|---|
| `Success` | `{"status": "Success", "type": "<command>Reply", "data": <the reply's data, with its facts>, "error": {"code": 0, "message": <data.message>}}` (WPAgent puts its success text into `error`) |
| `Error` | `{"status": "UnexpectedError", "type": "<command>Reply", "data": {"proberConnected": <bool>}, "error": {"code": <code>, "message": <message>}}` |
| a timeout | `{"status": "timeout", "output": <the text of the client>, "sent": <bool>}`: the status of the ITS3 script's `WPAgentClient.send`. `"sent": true`: the tool got the command and still runs it; `"sent": false`: it never got it (it still ran an earlier one) |
| the tool has ended | `{"status": "UnexpectedError", "type": "<command>Reply", "data": null, "error": {"code": 503, "message": "The WP tool has ended (exit code <n>)"}}` |
| `UserLogIn`, `UserLogOut`, `ResetAgent`, `TestingLock`, `TestingUnlock` | not sent: `{"status": "Success", "type": "<command>Reply", "data": {"proberConnected": <bool>}, "error": {"code": 0, "message": "<command> not sent: the WP tool has no users or agent state"}}` |

`client` is the `WpToolClient` below it. What differs from WPAgent over Kafka:

- The script starts the tool, and the tool ends with the script. It connects at its start (`Initialize`): today the
  ITS3 script needs a WPAgent that somebody else initialized.
- The user commands are not sent: the tool has no users and no agent state.
- A timeout leaves the tool busy until the command ends, and the next command waits for it; a command whose timeout
  ends before the tool is free is not sent at all (its reply is the timeout reply with `"sent": false`). A `send()` can
  so take up to twice its timeout. WPAgent runs up to four commands at once.
- A script that keeps its own state across a timeout must look at `sent`, and after a timeout of a move it must read
  the position (`GetChuckXY`) before it sends another move: the timed-out move still runs, and the client does not
  know where the chuck ends.
- `is_listener_alive()` is `(True, 0.0)` while the tool runs and `Initialize` succeeded, else `(False, inf)`: there is
  no heartbeat.
- The `data` of an error reply is the connection (`proberConnected` of the last `status` event), not the state of an
  agent, and without the machine's address: a script logs whole replies. The data of a `Success` reply is the tool's,
  and has the address in some commands (`Initialize`): replace it in a log before posting it anywhere public.
- The tool checks what WPAgent does not (the separation check, the contact check, the project of a die move): a move
  that WPAgent ran may be refused with 409 (the plan, "Behaviour that changes on purpose").
- One computer drives one machine (D20): stop every WPAgent listener of the machine first.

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

## The config file

`--config FILE`, YAML or JSON. Both keys are optional, and there are no others: every other input is a parameter of
its command (D10).

```yaml
machine:                    # the default of Initialize (and of the mode call): where SENTIO listens
  address: 192.0.2.10       # an example address; never commit a real one
  port: 35555
log: wptool.log
```

- `machine`: `address` (a text) and `port` (an integer from 1 to 65535), both needed when `machine` is given. Without
  it, `Initialize` needs `address` and `port` as parameters (or `--mock`).
- `log`: the log file, by default `wptool.log` in the working directory. A relative path is relative to the working
  directory. The file gets every log line at DEBUG. It is opened in append mode and never cut; with `--no-log-file`
  there is no file at all.
- A wrong config stops the tool at start, with a message that names the key (for example
  `config: machine.port must be an integer from 1 to 65535`) and exit code 2.

Options of every mode except `describe`:

- `--mock`: the machine is the simulator, no hardware, no TCP connection, no lock (see "The simulator").
- `--log-level LEVEL`: the level of the log on the error output: `DEBUG`, `INFO` (the default), `WARNING`, `ERROR`.
- `--no-log-file` (#426): no log file is opened or written, also when the config has `log` (the option wins; it is not
  an error). The log on the error output does not change. For a service whose error output is collected (a container),
  where a file would grow without limit; a working directory that cannot be written then does not stop the tool.

## Error codes

| Code | When |
|---|---|
| 400 | a parameter is missing, unknown, has the wrong type or a value that is not allowed, or the line cannot be read |
| 404 | not a command of the tool: unknown, not in the tool yet (step 2), or dropped |
| 409 | not allowed now, because of the state of the machine: the separation check, the contact check, a die move whose `projectName` is not the project that SENTIO has open, or a machine that another `wptool` uses |
| 500 | the command failed in the tool or on the machine |
| 503 | the machine is not reachable, the tool is not connected, no answer to the position query, no answer of SENTIO within 15 minutes, or the connection to SENTIO was lost |

A failed command does not block the tool: the next command runs.

## Exit codes

| Code | When |
|---|---|
| 0 | a normal end (for `call`: a `Success` reply) |
| 1 | a failed step of `run`, an `Error` reply of `call`, `serve` that cannot write its output (the host has gone), or any other failure |
| 2 | a wrong command line, config or script file |
| 130 | Ctrl+C while a command runs, or between the commands (`serve` waiting for a request, `run` between two steps). In the shell, Ctrl+C at the prompt is `Shutdown` and ends with 0 |
| 128 + the signal | SIGTERM (143), SIGHUP (129) or SIGBREAK (149); the machine is given back first |

## Development

```sh
cd WPTool
pip install -r requirements.txt
python -m flake8 wptool tests
python -m pytest tests -q
wptool describe
```

The tests need no network and no prober: they run on the simulator. The test-only commands (`_Echo`, `_Fail`,
`_Print`, `_Progress`, `_Wait`, `_Interrupt`, `_Move`, `_Query`, `_Pid`, `_Sim`) are registered only when the
environment variable `WPTOOL_TESTING=1` is set; the tests set it, and `describe` lists them only then.

`_Sim` (#426) drives the simulator from outside the process, for a host that tests what it does when the machine is
lost or slow (the hooks of the simulator are attributes inside the tool process). It works only on the simulator
(`--mock`, or the seam below), else `400 _Sim works only on the simulator`. It does not use the connection: no
separation check, no `local_mode()`, no facts.

| `action` | Parameters | Does |
|---|---|---|
| `dropConnection` | none | the machine went away: every connection of the simulator is dropped (a call fails as on a closed socket, `is_alive()` is false), and while it is gone `Initialize` with `--mock` answers `503 The machine at mock:0 is not reachable` |
| `failNext` | `method`, `message` (optional) | the next call of that method of the SENTIO driver raises `ConnectionError(message)`, once |
| `delay` | `method`, `seconds` (0 to 3600) | every call of that method takes `seconds` more, until `restore` (a command that runs; a read that hangs) |
| `restore` | none | the machine is back: ends `dropConnection` and every `delay`, clears a pending `failNext`. Dropped connections stay dead, as after a restart of a machine: only a new `Initialize` connects |

A `method` that the simulator does not have, a parameter that the action needs and is missing, or one that it does
not take, is 400. With `WPTOOL_TEST_MACHINE=sim-over-tcp` the TCP check of `Initialize` is real, so `dropConnection`
only makes the simulator fail; the test that owns the listener closes it.

```text
> {"id": "1", "command": "_Sim", "params": {"action": "delay", "method": "move_chuck_xy", "seconds": 5}}
< {"id": "1", "status": "Success", "data": {"message": "Every call of move_chuck_xy takes 5 s"}}
```

With `WPTOOL_TESTING=1` two more variables are read, and ignored otherwise:

- `WPTOOL_TEST_MACHINE=sim-over-tcp`: a real address works as for a real machine (the TCP check, the lock, the
  address in the state), but the simulator is behind it. The tests start a local TCP listener as the machine.
- `WPTOOL_TEST_LOCK_DIR=<folder>`: the lock files go there, not into the folder shared by the users of the computer.
CI: [.github/workflows/wp-tool.yml](../.github/workflows/wp-tool.yml), on Linux and Windows. Notes between the
tickets: [progress.md](../Documentation/Tools/wp-tool/progress.md).
