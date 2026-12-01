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

Today the tool has the 32 commands of step 1 of the plan: the list, what each one does and its rules are in
[the commands](docs/commands.md). The eight production flows are script files of `run`
([production flows](docs/modes.md#production-flows)).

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

Every command goes through the same engine, in every mode. How each mode works, the config file and the exit codes:
[running the tool](docs/modes.md).

## The documentation

This page is the start. The rest is in [docs/](docs/), one page per topic:

| Page | What is in it |
|---|---|
| [Running the tool](docs/modes.md) | the command line, `shell`, `run`, `serve`, `call`, the config file and its options, the exit codes, the production flows |
| [The commands](docs/commands.md) | every command in one table (level, parameters, machine calls, reply), the rules of each group, `InitProbing`, the die move, the precise move, the error codes |
| [The machine](docs/machine.md) | the connection to SENTIO (one computer per machine, a lost connection, SENTIO that does not answer, giving the machine back), the facts in every reply, the checks before a command, the simulator (`--mock`) |
| [The Python client](docs/python-client.md) | `WpToolClient` and `WPAgentStyleClient`: the tool from a Python script |
| [Development](docs/development.md) | the tests, the test-only commands and `_Sim`, CI |
| [The end-to-end tests](docs/e2e-tests.md) | the tests on the prober, by hand at the machine: how to run them, the plan of the test cases |

## Development

The tests, the lint and CI: [development](docs/development.md). The end-to-end tests on the prober:
[the end-to-end tests](docs/e2e-tests.md).
