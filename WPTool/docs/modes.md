# Running the tool: the modes, the config, the flows

Part of the documentation of the WP tool: start at the [README](../README.md). The five modes in short are in the README
("The modes"); this page has how each one works, the config file, the exit codes and the production flows.

## The command line (shell and run)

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

(`MoveChuckXY` is one of the XY moves of #410: [the commands](commands.md).)

## shell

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

## run FILE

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

## serve

The JSON mode of the [tool contract](../../Documentation/Tools/tool-contract.md). One JSON object per line, UTF-8, each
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
  tool found dead (#426, see [a lost connection](machine.md#a-lost-connection-426)). None comes after the reply of
  `Shutdown`: the tool ends, and that is the news (as in the example session of the tool contract).
- `Shutdown` replies and the tool ends with exit code 0. The end of the input does the same without a reply.
  Ctrl+C, while a command runs or while the tool waits for a request, gives the machine back and ends with exit code
  130, without a reply.
- A host must read the error output too (or send it to a file): the tool writes one log line per request there, and
  a full pipe would block it.
- A host that dies during a command: the tool runs the command to its end, cannot write the reply (the pipe is broken),
  gives the machine back, writes one log line (`The output of the tool cannot be written ...`) and ends with exit code
  1. A `progress` event that cannot be written is dropped.

## call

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

### call with a machine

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
  it, `Initialize` needs `address` and `port` as parameters (or `--mock`): that is how a host such as the WP agent of
  #425 uses the tool, with the address of its DB record ([who gives the address](commands.md#who-gives-the-address)).
  People use the config.
- `log`: the log file, by default `wptool.log` in the working directory. A relative path is relative to the working
  directory. The file gets every log line at DEBUG. It is opened in append mode and never cut; with `--no-log-file`
  there is no file at all.
- A wrong config stops the tool at start, with a message that names the key (for example
  `config: machine.port must be an integer from 1 to 65535`) and exit code 2.

Options of every mode except `describe`:

- `--mock`: the machine is the simulator, no hardware, no TCP connection, no lock (see
  [the simulator](machine.md#the-simulator---mock)).
- `--log-level LEVEL`: the level of the log on the error output: `DEBUG`, `INFO` (the default), `WARNING`, `ERROR`.
- `--no-log-file` (#426): no log file is opened or written, also when the config has `log` (the option wins; it is not
  an error). The log on the error output does not change. For a service whose error output is collected (a container),
  where a file would grow without limit; a working directory that cannot be written then does not stop the tool.

## Exit codes

| Code | When |
|---|---|
| 0 | a normal end (for `call`: a `Success` reply) |
| 1 | a failed step of `run`, an `Error` reply of `call`, `serve` that cannot write its output (the host has gone), or any other failure |
| 2 | a wrong command line, config or script file |
| 130 | Ctrl+C while a command runs, or between the commands (`serve` waiting for a request, `run` between two steps). In the shell, Ctrl+C at the prompt is `Shutdown` and ends with 0 |
| 128 + the signal | SIGTERM (143), SIGHUP (129) or SIGBREAK (149); the machine is given back first |

## Production flows

The eight measurement flows of #404 (the plan, "Production flows") are script files of `run` in
[examples/flows/](../examples/flows/), with two dies each (the files have no loops, D6):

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
[progress.md](../../Documentation/Tools/wp-tool/progress.md), "The run on WPMIT".

**One computer drives one machine (D20).** Before a flow runs on WPMIT, stop every WPAgent listener of WPMIT (the
service, and any DEV listener): WPAgent opens a TCP connection to SENTIO every 5 seconds even when it is not
initialized. The tool refuses a second `wptool` on the same computer (the lock), but it cannot see a WPAgent, nor a
tool on another computer. `run` checks every step before step 1 and stops at the first step that fails; the machine
is given back after every step.
