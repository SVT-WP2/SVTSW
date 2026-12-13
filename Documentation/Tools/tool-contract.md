# Tool contract: how a tool and its host talk

**Draft 0.2, 12 Dec 2026.** A tool is a command-line program with a list of commands for one kind of hardware or test. A
host starts it and turns it into a service. This page is everything the two agree on. The first tool is the WP tool
(`WPTool/`, plan [2026-11-wp-tool-phase-1](../decisions/2026-11-wp-tool-phase-1.md)); its host will be the new WP agent
([2026-11-wp-state](../decisions/2026-11-wp-state.md)). The first test tool is the Dummy tool (`TestTools/Dummy/`, plan
[2026-12-test-tools-poc](../decisions/2026-12-test-tools-poc.md)), made with the tool kit `Shared/svt-tool-kit/`. Every
name here can still change while the contract is a draft.

## What 0.2 adds

- **The control line `abort`**: the host stops a long command in the middle ([rule 8](#the-rules)).
- **`interruptible`**, a field of a command in the command list: the host may abort it.
- **`profiles`**, a field of the `ready` event and of the command list: the profiles of the contract that the tool
  implements, for example `["test/0.1"]`.
- **The parameter type `document`**: a JSON object, or a text that holds one in JSON or JSON5.
- **The test profile `test/0.1`**: a tool that runs tests has one command, `RunTest`
  ([Test tools](#test-tools-the-profile-test01)).
- **`serve --abort-at-end-of-input`**: with this option the end of the input aborts the running command, and the
  requests that wait are not run ([rule 8](#the-rules)). A host starts its tools with it, so that a tool whose host
  died stops its test.

A tool of 0.1 is a valid tool of 0.2. It has no interruptible command and no profile, and it never gets a control line:
a host sends `abort` only for a command that `describe` marks `interruptible`. A host does not start it with
`--abort-at-end-of-input`: a tool of 0.1 does not know the option. The WP tool stays a tool of 0.1.

## Ways to run a tool

Every tool has the same commands on the command line. `wptool` is the example.

| Command line | What it does | Who uses it |
|---|---|---|
| `wptool shell` | Reads a command, prints the reply, waits for the next one | A person at the bench |
| `wptool run flow.yaml` | Runs the commands of a script file in order and stops at the first error | A person, or a test |
| `wptool serve` | The JSON mode: one line of JSON in, one line of JSON out. A tool of 0.2 also takes `--abort-at-end-of-input`: the end of the input aborts ([rule 8](#the-rules)) | The host, with the option; or a test script at the bench, without it |
| `wptool call <Command> key=value ...` | Runs one command, prints its reply as one JSON line, ends | A script in any language |
| `wptool describe` | Prints the list of its commands as JSON and ends | The host, and whoever writes the documentation |

- `--config <file>` gives the settings of the tool (for the WP tool: the address and port of the machine, and the log
  file).
- `--mock` runs the tool without hardware, in every mode.
- `--abort-at-end-of-input` is an option of `serve` only (new in 0.2): the end of the input aborts the running command,
  and the requests that wait are not run ([rule 8](#the-rules)). A host starts its tools with it. A person who pipes a
  file into `serve` does not use it. The other modes refuse it as any option they do not know (exit code 2).
- A script file of `run` is a plain list of commands with their parameters, in YAML or JSON. Loops and conditions are
  not part of draft 0.2.

## The lines of the JSON mode

One message is one JSON object on one line, in UTF-8, ending with `\n` (never `\r\n`). The host writes to the
standard input of the tool and reads its standard output.

| Line | From | Fields | Meaning |
|---|---|---|---|
| Request | Host | `id`, `command`, `params`, `context` | Run this command. `id`, `params` and `context` are optional |
| Control line | Host | `control`, `id` | Stop the running request: `control` is `abort`; `id` is optional. It gets no reply ([rule 8](#the-rules)). New in 0.2 |
| Reply | Tool | `id`, `status`, `data` or `error` | The end of that request. `status` is `Success` or `Error`; `error` is `{code, message}` |
| `ready` event | Tool | `event`, `tool`, `version`, `contract`, `profiles` | The first line after the start. `profiles` (0.2) only when the tool implements a profile |
| `status` event | Tool | `event`, `data` | The state of the tool changed |
| `progress` event | Tool | `id`, `event`, `data` | Optional news during a long command |

### The rules

1. The host makes the `id` of a request. It names that one request, not the kind of command. The tool copies it into
   the reply and into the progress events of that request.
2. Every request gets exactly one reply. The one exception: a request that still waits when the input ends, under
   `serve --abort-at-end-of-input`, is not run and gets no reply (rule 8, the last point).
3. One request at a time. The host waits for the reply before it sends the next request. A control line is not a
   request: the host may write it while a request runs, and it gets no reply.
4. The standard output carries only these lines. Everything for people goes to the error output.
5. A line that the tool cannot read gets a reply with the status `Error`, the code 400 and no `id`. The exception of
   rule 2 holds here too.
6. `Shutdown` is a command of every tool: it gives the hardware back, closes the connections and replies, and then the
   tool ends with exit code 0. The host waits 30 seconds, then ends the tool itself. No `status` event follows the
   reply of `Shutdown`: the end of the tool is the news.
7. The end of the standard input means the same as `Shutdown`, without a reply, and the tool ends with exit code 0: the
   host closed the pipe, so it wants the tool to end. A tool that ends for any other reason ends with a code other
   than 0, and the host starts it again. What happens first to the running request, and to the requests that wait,
   depends on `--abort-at-end-of-input` (rule 8, the last point).
8. The control line `{"control": "abort", "id": "7"}` asks the tool to stop the request `7` in the middle. `control`
   is `abort`, the only value; `id` is optional, and it is a text.
   - The request with that id runs, and its command is `interruptible`: the tool asks the command to stop. The
     command stops at its next abort point and ends early. Its one reply follows as for any request; what the reply
     says is the command's business (for `RunTest`: `resultStatus` `CANCELLED`).
   - The request with that id runs, and its command is not `interruptible`: the tool drops the line, with one log line.
   - No request with that id runs: the tool keeps the id, and a request with that id that starts later is asked to stop
     at its start. A host may write a request and its abort one after the other. The tool keeps the last 100 such ids.
     An id of a request that already ended matches nothing and does no harm, as long as the host uses each id once: a
     host that sends control lines never uses an id twice while the tool runs.
   - Without an `id`: the tool asks the command of the running request to stop, when a request runs and its command is
     `interruptible`. Otherwise it drops the line, with one log line.
   - A second abort for the same request changes nothing, and an abort never reaches the next request.
   - A line with `control` and another value, a field other than `control` and `id`, or an `id` that is not a text,
     is dropped with a warning in the log. It gets no reply either: a reply without an id in the middle of a request
     would be taken for the reply of that request.
   - The end of the input does not abort, unless the tool was started with `serve --abort-at-end-of-input` (new in
     0.2). Then the end of the input acts as a control line without an id, and the requests that wait are dropped:

     | At the end of the input | Without the option | With the option |
     |---|---|---|
     | No request runs | The tool ends, exit code 0 | The same |
     | A request runs, its command is `interruptible` | The command runs to its end, its reply is written, the tool ends | The command is asked to stop, as by a control line without an id. It ends at its next abort point; its one reply is written; the tool ends |
     | A request runs, its command is not `interruptible` | The command runs to its end, its reply is written, the tool ends | The same |
     | Requests wait behind the running one (lines that came before the end) | They are run in their order, then the tool ends | They are not run: one log line each, no reply. Nobody reads a reply |

     With the option the exit code is 0 too. When the reply cannot be written because the output is closed as well
     (the host died), the tool ends with exit code 1 (rule 7: any other reason), after the clean-up of its command.
     The tool leaves its hardware safe at every end (rule 6 of a tool). A request that is still waiting is not run
     also when nothing ran before it: a host that uses the option keeps the input open until it has the replies it
     waits for. Ctrl+C and the signals do not change, with or without the option: the tool leaves its hardware safe
     and ends without a reply.

## An example session

An example of the WP tool, a tool of contract 0.1. `>` is a line from the host, `<` is a line from the tool. The
address is an example address. An example of a test tool is in [Test tools](#an-example-session-of-a-test-tool).

```text
< {"event": "ready", "tool": "wp-tool", "version": "0.1.0", "contract": "0.1"}
< {"event": "status", "data": {"machine": null, "proberConnected": false}}
> {"id": "1", "command": "Initialize", "params": {"address": "192.0.2.10", "port": 35555}}
< {"id": "1", "status": "Success", "data": {"message": "Initialized 192.0.2.10:35555", "facts": {"chuckZPositionState": "In Separation"}}}
< {"event": "status", "data": {"machine": {"address": "192.0.2.10", "port": 35555}, "proberConnected": true}}
> {"id": "2", "command": "MoveChuckXY", "params": {"x": 1200, "y": -300, "position": "Relative"}}
< {"id": "2", "status": "Success", "data": {"message": "Moved chuck to x=1200, y=-300", "facts": {"x": 1200.0, "y": -300.0}}}
> {"id": "3", "command": "MoveChuckXY", "params": {"x": "far", "y": 0, "position": "Relative"}}
< {"id": "3", "status": "Error", "error": {"code": 400, "message": "Invalid type for 'x': expected number"}}
> {"id": "4", "command": "Shutdown"}
< {"id": "4", "status": "Success", "data": {"message": "Shutting down"}}
```

The facts are shortened here; a real reply of the WP tool carries all of them.

## The command list

`describe` prints one JSON object. The host reads it at its start and uses it to check each request before the tool
sees it. The example is the WP tool, a tool of 0.1. A tool of 0.2 that implements a profile adds `profiles` after
`contract`, and a test tool adds `family` and `testTypes` ([Test tools](#test-tools-the-profile-test01)).

```json
{
  "tool": "wp-tool",
  "version": "0.1.0",
  "contract": "0.1",
  "commands": [
    {
      "name": "MoveChuckXY",
      "summary": "Move the chuck in X and Y",
      "level": "Developer",
      "changesMachine": true,
      "context": [],
      "params": {
        "x": {"type": "number", "required": true},
        "y": {"type": "number", "required": true},
        "position": {"type": "string", "required": true, "choices": ["Zero", "Relative", "Center"]}
      }
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `level` | The lowest role that may send the command: `User`, `Expert` or `Developer`. The host checks it. In `shell`, `run` and `call` nobody is asked |
| `changesMachine` | `true`: the host asks for a session first. `false`: a read-only command |
| `context` | The data from outside that the command needs, by name (see below) |
| `params` | The parameters, with their type, whether they are required, and their default, choices and limits when they have them. The types are `string`, `number`, `integer`, `boolean`, `object`, `array` and `document` (0.2: a JSON object, or a text that holds one in JSON or JSON5; the tool parses the text) |
| `interruptible` | `true`: the host may stop the command in the middle with the control line `abort` ([rule 8](#the-rules)). Left out when false. New in 0.2 |

A tool may add fields of its own to a command. The WP tool adds `kind` (`OFFLINE` or `MACHINE`), `movesChuck` (the
separation check runs before the command; it does not say whether the chuck moves: [the
commands](../../WPTool/docs/commands.md#all-commands)), `long`
and `needsConnection` (without a connection the command gets 503, so a host can refuse it early with a clear reason),
and `"ignoreCase": true` to a parameter whose choices it accepts in any case (it passes on the form of the list:
`west` becomes `West`), so that a host that checks the requests does not refuse `west`.

## Data from outside

A tool never fetches data: no database, no Kafka, no other service. What a command needs comes with the request.

- A tool may name what a command needs in `context`, and get it with the request.
- A tool may also take every input as a parameter and declare no context. The WP tool does that: its requests are
  independent of each other, and its only state is the connection to the machine. A request's `context` is then
  accepted and ignored.
- What a command did, and what the hardware says after it, goes into the `data` of its reply. The host records what it
  needs.

## Error codes

| Code | When |
|---|---|
| 400 | A parameter is missing, has the wrong type or a value that is not allowed, or the line is not valid JSON |
| 404 | The tool has no command with this name (also a command the tool does not have yet, with a text that says so) |
| 409 | The command is not allowed now, because of the state of the hardware (for the WP tool: the chuck is not in separation, or another tool uses the machine). Also: an interruptible command was aborted and has nothing else to say |
| 500 | The command failed in the tool or on the hardware |
| 503 | The hardware is off or not reachable, or the tool is not connected to it |

The codes 401, 403 and 423 never come from a tool. They belong to the host: no session, wrong role, machine held.

## Rules for a tool

1. No Kafka, no database, no users. A tool does not know who sent a command.
2. A command runs from start to end and then replies. It does not reply half-way. An interruptible command may end
   early after an abort; it still replies once.
3. A tool reports every change of its state as a `status` event. The less state, the better: the WP tool keeps only its
   connection, and sends the event after the reply of a request that connected, disconnected, or found the connection
   dead (after a request that failed, or in `ShowStatus`; `ShowStatus { "facts": false }` checks the connection and
   sends nothing to the machine).
4. The same request gives the same result in every mode.
5. The command names and the parameter names are those that the service accepts today, where the tool takes over a
   command of a service. Where they differ from the Kafka contract of the service, the code of the service wins.
6. A tool leaves its hardware safe when it ends: on `Shutdown`, at the end of its input, on a signal, and as far as it
   can on a failure.

## Test tools: the profile test/0.1

A test tool runs the tests of one test family (Dummy, ITS3, ...) on one test setup. It says so with
`"profiles": ["test/0.1"]` in its `ready` event and in its command list. It has the commands of every tool and one
more, `RunTest`, the same for every family: a host needs to know nothing of a family to run its tests. A test tool
made with the tool kit is a `TestTool` (`Shared/svt-tool-kit/README.md`, "A test tool").

### RunTest

Level `User`, `changesMachine` true, `long` true, `interruptible` true.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `testType` | string | yes | One of the test types of the tool (`testTypes` of the command list) |
| `testConfig` | document | yes | The test type configuration: what to measure |
| `setupConfig` | document | yes | The test setup configuration: the instruments and the settings of the setup |
| `dut` | object | yes | The device under test. `name` is required: a text that is not empty, the name that people use for the device. Other keys are allowed; the tool does not read them |
| `outputDir` | string | yes | The folder for the files of this run, on the computer of the tool. It must be new or empty; the tool makes it with its parents. A relative path is relative to the working directory of the tool |
| `meta` | object | no | Anything the host wants in `result.json`, for example the id of the test in the database. The tool copies it unread |

**The two forms of a document.** `testConfig` and `setupConfig` have the type `document`:

- a text: the document as the database holds it (`SvtTestTypeConfig.configBody`, `SvtTestSetupConfig.configBody`),
  JSON or JSON5. The host passes the text as it is and never looks inside; the tool parses it. A key given twice is
  refused;
- a JSON object: for a script file at the bench.

Either way the document is one JSON object, without NaN or Infinity.

**The checks.** Before the test starts, the tool checks the request: the test type; each document against the keys
that the test type reads (`testConfig` with a key that the test type does not read is refused; `setupConfig` may have
keys that it does not read: one setup configuration serves every test type of the setup); `dut.name`; the rules of the
test type that need both documents; the output folder. A refusal is an `Error` reply: 400 for a wrong request (a rule
of the test type may give another code); 409 for an output folder that is not empty or is a file (`every run needs its
own folder`); 500 when the folder cannot be made or written. Nothing ran, the setup was not touched, and no file was
written.

**The reply.** Once the test has started, the reply is always `Success`:

```json
{
  "message": "VoltageSweep SUCCESS: All points measured",
  "resultStatus": "SUCCESS",
  "testType": "VoltageSweep",
  "startedAt": "2026-12-12T10:00:00.000Z",
  "finishedAt": "2026-12-12T10:00:01.000Z",
  "outputDir": "/data/svt-tests/000123",
  "files": ["result.json", "sweep.csv"],
  "summary": {"points": 5}
}
```

- `message`: `<testType> <resultStatus>`, then `: <the message of the test>` when it has one, for example
  `VoltageSweep CANCELLED: after step 2 of 19`.
- `resultStatus`: the values of the database enum `testResultStatus`.

  | `resultStatus` | Meaning |
  |---|---|
  | `SUCCESS` | The device passed the test |
  | `PARTIAL_SUCCESS` | The device passed a part of the test |
  | `FAILURE` | The device failed the test |
  | `ERROR` | The test could not be done: an instrument did not answer, the test broke, or the tool could not write its result |
  | `CANCELLED` | The test was aborted. The message says after which step, when the test reported its steps |

- `startedAt`, `finishedAt`: UTC, ISO 8601 with milliseconds and `Z`.
- `outputDir`: the absolute path of the output folder. `files`: the regular files under it, as paths relative to it
  with `/`, sorted; `result.json` is among them when it could be written.
- `summary`: what the test reports, a JSON object; `{}` when it reports nothing. A test that was aborted or broke in
  the middle reports what it has.
- `cleanupErrors`: a list of texts, only when a part of the clean-up failed, or the tool itself failed after the start
  of the test (then a `SUCCESS` or `PARTIAL_SUCCESS` becomes `ERROR`).

**result.json.** The tool writes `result.json` into the output folder of every test that started, also when Ctrl+C or
a signal ends the tool during the test or its clean-up (then with `CANCELLED` and `the tool was stopped`). It is UTF-8, indented, and
holds the reply data and:

```json
{
  "tool": {"name": "dummy-tool", "version": "0.1.0", "family": "Dummy"},
  "dut": {"name": "CHIP-0001"},
  "meta": {},
  "testConfig": {"startVoltage": 10, "stopVoltage": 100, "stepVoltage": 5},
  "setupConfig": {"voltmeter": {"model": "SIM-VM-6", "address": "192.0.2.20"}}
}
```

`testConfig` and `setupConfig` are the documents as the test got them: parsed, with the defaults. A change that the
test makes to its own copy is not in `result.json`.

**Progress.** During the test the tool sends `progress` events with the data `{"step", "totalSteps", "percent",
"message"}`; a key is left out when it has no value. With `step` and `totalSteps` the tool gives `percent` too (0 to
100, one decimal). At most about two events a second: the first one at once, then at most one per 0.5 s, and the last
state of the test before the reply. A host shows the newest one; it does not need any of them.

### The command list of a test tool

`describe` adds `profiles`, `family` (the test family, as the database will name it) and `testTypes`, sorted by name.
A test type has its name, its summary, `abortGraceSeconds` (how long it may take to end after an abort, its clean-up
included) and the keys that it reads from each document, in the form of `params`:

```json
{
  "contract": "0.2",
  "profiles": ["test/0.1"],
  "family": "Dummy",
  "testTypes": [
    {
      "name": "VoltageSweep",
      "summary": "Sweep a voltage and record the current",
      "abortGraceSeconds": 10,
      "testConfig": {"startVoltage": {"type": "number", "required": true}, "stopVoltage": {"type": "number", "required": true}, "stepVoltage": {"type": "number", "required": true, "minimum": 0.001}},
      "setupConfig": {"voltmeter": {"type": "object", "required": true}}
    }
  ]
}
```

`RunTest` is in `commands` like every command, with `"interruptible": true`.

### The outcome, for the host

| What the host sees | What happened | What the host records |
|---|---|---|
| A `Success` reply | The test started and ended in a way the tool understands | `data.resultStatus`, and `data.outputDir` as the place of the result |
| An `Error` reply | The request was refused: nothing ran, the setup was not touched | `ERROR`, with the message |
| No reply: the tool ended or was killed | Unknown. `result.json` may be in the output folder, with what the tool knew | `ERROR`; the state of the setup is unknown, a person must look at it |

### How a host aborts a test

The host writes the control line with the id of the request: `{"control": "abort", "id": "7"}` (rule 8). The test
stops at its next abort point, its clean-up runs, and the one reply of `RunTest` says `CANCELLED`; the tool keeps
running and takes the next request. The reply comes within `abortGraceSeconds` of the test type. If it does not, the
host ends the process (the kill of a tool that does not end, as a host does it for any tool), and records the third
row of the table above.

Closing the input aborts a test only when the tool was started with `serve --abort-at-end-of-input` (rule 8). **A
host starts its tools with it**, so that a tool whose host died stops its test: the test stops at its next abort
point, its clean-up runs, `result.json` and the reply say `CANCELLED`, and the tool ends. A request that waited behind
the test is not run. When the host died, its end of the output is closed too: the reply is lost and the tool ends with
exit code 1, but the clean-up ran and `result.json` is written.

Without the option, closing the input does not abort a test: the test finishes first, its reply is written, and then
the tool ends. So `dummytool serve < one-request.jsonl` runs a test to its end. A person who pipes a file into `serve`
does not use the option.

One `RunTest` at a time (rule 3). A host that has two setups runs two tools.

### An example session of a test tool

`>` is a line of the host, `<` a line of the tool. The addresses are example addresses; the numbers of the summary are
examples.

```text
< {"event": "ready", "tool": "dummy-tool", "version": "0.1.0", "contract": "0.2", "profiles": ["test/0.1"]}
< {"event": "status", "data": {}}
> {"id": "7", "command": "RunTest", "params": {"testType": "VoltageSweep", "testConfig": "{\"startVoltage\": 10, \"stopVoltage\": 100, \"stepVoltage\": 5, \"settleSeconds\": 1}", "setupConfig": "{\"powerSupply\": {\"model\": \"SIM-PS-100\", \"address\": \"192.0.2.21\", \"maxVoltage\": 120}, \"voltmeter\": {\"model\": \"SIM-VM-6\", \"address\": \"192.0.2.20\"}}", "dut": {"name": "CHIP-0001"}, "outputDir": "/data/svt-tests/000123"}}
< {"id": "7", "event": "progress", "data": {"step": 1, "totalSteps": 19, "percent": 5.3, "message": "10 V"}}
< {"id": "7", "event": "progress", "data": {"step": 2, "totalSteps": 19, "percent": 10.5, "message": "15 V"}}
> {"control": "abort", "id": "7"}
< {"id": "7", "status": "Success", "data": {"message": "VoltageSweep CANCELLED: after step 2 of 19", "resultStatus": "CANCELLED", "testType": "VoltageSweep", "startedAt": "2026-12-12T10:00:00.000Z", "finishedAt": "2026-12-12T10:00:02.100Z", "outputDir": "/data/svt-tests/000123", "files": ["instruments.log", "result.json", "sweep.csv"], "summary": {"points": 2, "plannedPoints": 19, "minCurrent_A": 0.010012, "maxCurrent_A": 0.014968, "resistance_Ohm": 1000.4}}}
```

The test waits 1 s at each point here, so every `progress` event passes the limit of one per 0.5 s.

## Not decided yet

- How long the host waits for the reply of a command. A test type gives its own time for an abort
  (`abortGraceSeconds`, [Test tools](#how-a-host-aborts-a-test)).
- A shared Python helper that gives every tool these modes: decided for new tools, the tool kit `Shared/svt-tool-kit/`.
  The WP tool keeps its own frame.
- Whether the level of a command stays in the tool or moves to the config of the host.
- Lines for a tool that asks for a command of another tool. Draft 0.2 has none: a supervisor calls the tools one after
  another.
