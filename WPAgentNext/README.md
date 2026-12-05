# WPAgentNext — svt-wp-agent-next

The new agent of one wafer prober: a NestJS service that runs for one WP machine, side by side with the old
[WPAgent](../WPAgent/README.md). It is the proof of concept of [#425](https://github.com/SVT-WP2/SVTSW/issues/425)
([the plan](../Documentation/decisions/2026-11-wp-agent-next-poc.md), [start page](docs/poc/README.md),
[progress](docs/poc/progress.md)).

Today (#464) the agent has its own Kafka layer, answers the eight messages of its contract (`GetState`, `GetCommands`,
`ExecuteCommand`, `OpenSession`, `CloseSession`, `TakeOverSession`, `SetLoadedWafer`, `SetInstalledProbeCard`) and its
nine functions (`Connect`, `Disconnect`, the moves, `AlignLoadedWafer`, `MoveToDie`, `Contact`;
[docs/messages.md](docs/messages.md#9-the-functions)),
publishes its state document on `svt.wp-agent-next.state` every 5 s and after every change, and reads the machine's data
from the DB agent. It runs the WP tool ([`WPTool/`](../WPTool/README.md))
as a child process, `wptool serve`: it keeps it running, builds the command list from `wptool describe`, and stops it
cleanly. `ExecuteCommand` runs one raw command at a time through it (the operation slot), with the requirement checks;
a raw command needs at least the role `Expert` (#464: what a `User` does is a function); the
state is the live view of the machine: connected or not, the command in progress, the last result, the machine facts
with their read time. Every request but `GetState` and `GetCommands` needs the header `svt_userId` of a user of the DB
agent whose role is high enough, and a command that changes the machine needs that user's open session (#432): the
session lives in the DB, a stop or a restart of the agent closes it, and while one is open the agent reads the machine
by itself. It refuses `Connect` and every command that changes the machine while a listener of the old WPAgent for
the same machine sends heartbeats on the same broker (#431). The loaded wafer and the probe card are recorded through
the agent inside the session (#433); `OpenProject` and `InitProbing` get their orientations from the DB; a move to a die
needs a recorded wafer that was aligned, and a successful alignment is recorded in the DB for its load. Its Kafka
contract, written whole for every message, is
[`svt.wp-agent-next.kafka.yaml`](../Documentation/Kafka/svt.wp-agent-next.kafka.yaml).

The same app has a second entry point, **the mock agent** (#441): it answers the whole contract with a simulated
machine in memory, for building the BFF and the page without the tool, the DB agent or a prober
([below](#the-mock)).

A standalone app, as [`DbAgentNext/`](../DbAgentNext/README.md): its own `package.json`, lockfile, tsconfig and ESLint
config. The only code it shares is the contract types of [`../Shared/svt-ts-types`](../Shared/svt-ts-types/README.md)
(aliases `svt-ts-types` and `svt-ts-types/kafka` in `tsconfig.json`). It has no database of its own: what it keeps is
in the one DB, through the DB agent.

## Requirements

- Node.js **^22.17** or **>= 24** (`engines` in `package.json`).
- For a local run: Kafka on `localhost:9085` (`../Dev/docker-compose.kafka-local.yml`), and the DB agent
  (`../DbAgentNext`, `npm start`) for the machine's data. Without the DB agent the agent runs and says
  `db.ok: false` in its state.
- **The WP tool**: Python 3.12 or newer with the tool installed ([below](#the-tool-on-a-laptop)). Without it the agent
  runs, says `tool.running: false` and why, and tries again; `GetCommands` then lists the command of the agent (`RestartTool`).
- For the specs that need a broker: the e2e broker on `localhost:9185` (`../Dev/docker-compose.e2e.yml`); the tool
  spec also needs the tool.

## Commands

All from this folder, after `npm ci`.

| Command | Does |
|---|---|
| `npm start` | Nest CLI watch build and run (`.env.development`: machine `WPSIM`, broker `localhost:9085`), <http://localhost:7686/health> |
| `npm run build` | Production bundles `dist/main.js` (the agent) and `dist/main.mock.js` (the mock) (Nest CLI, webpack with `webpack.config.js`; `../Shared` bundled, npm packages external) |
| `npm run start:prod` | `node dist/main.js` |
| `npm run start:mock` | The mock agent: watch build and run of `src/main.mock.ts` ([docs/mock.md](docs/mock.md)) |
| `npm run start:mock:prod` | `node dist/main.mock.js` |
| `npm run lint` | ESLint with `eslint.config.mjs` (the rules of `DbAgentNext`) |
| `npm run typecheck` | `tsc` on `tsconfig.app.json` (`strict`) |
| `npm test` | Unit tests (`vitest.config.ts`, `src/**/*.spec.ts`), no broker |
| `npm run e2e` | The specs that need a broker (`vitest.e2e.config.ts`, `test-e2e/`): the Kafka layer (with the fake tool of `test/fake-tool/`), the mock driven by a NestJS `ClientKafka`, and the agent with the real tool (`test-e2e/tool/`). They run only with `SVT_WP_AGENT_NEXT_E2E_KAFKA=1` |
| `npm run pre-pull-request` | lint, typecheck, unit tests |

The specs that need a broker, against the e2e broker:

```bash
SVT_WP_AGENT_NEXT_E2E_KAFKA=1 npm run e2e
```

The tool spec starts `python -m wptool`; `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names another one, in the form of
`SVT_WP_AGENT_NEXT_TOOL_COMMAND` (a venv: `["C:\\venvs\\wptool\\Scripts\\python.exe", "-m", "wptool"]`). When it cannot start
the tool, the spec is skipped with a message that says so; in CI (`CI` set) it fails instead.

To watch the state events of a local run: the Kafka UI of the local stack (<http://localhost:8087>), topic
`svt.wp-agent-next.state`.

## Configuration

From the environment only; `.env.<NODE_ENV>` (committed, no secrets) gives the values of a local run. A wrong value
ends the start with a message that names the variable. Later tickets add their variables here.

| Variable | Default | Meaning |
|---|---|---|
| `SVT_WP_AGENT_NEXT_MACHINE_NAME` | required | the `WaferProbeMachine.name` this instance serves; trimmed, 1 to 50 characters |
| `SVT_WP_AGENT_NEXT_KAFKA_BROKER` | required | `host:port` |
| `SVT_WP_AGENT_NEXT_HTTP_PORT` | `7686` | the port of `GET /health` |
| `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS` | `5000` | the period of the state event and of the read from the DB, 1000 to 10000 (the BFF counts an agent as offline after 15 s without a state) |
| `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS` | `5000` | how long the agent waits for a reply of the DB agent, 100 to 60000 |
| `SVT_WP_AGENT_NEXT_MACHINE_READ_MS` | `5000` | the read during a session (#432): while a session is open, the tool is connected and no command runs, the agent reads the machine (`ShowStatus`) when its copy of the facts is older than this; 1000 to 600000. Apart from the period of the state event: the run on the machine (#438) decides its value |
| `SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY` | `STANDARD` | `PRODUCTION`, `STANDARD`, `VERBOSE` or `DEBUG`, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` |
| `SVT_WP_AGENT_NEXT_TOOL_MOCK` | `false` | `true` (or `1`): the tool runs on its simulator (`serve --mock`), and `agent.mock` of the state is true |
| `SVT_WP_AGENT_NEXT_TOOL_COMMAND` | `python3 -m wptool` | the program of the tool and its first words; `serve` or `describe` and the options follow. A value that starts with `[` is a JSON list of words (a path with a space, as on Windows, needs it); else it is split at spaces |
| `SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL` | `INFO` | the `--log-level` of the tool: `DEBUG`, `INFO`, `WARNING`, `ERROR` or `CRITICAL`. Its log lines go to the log of the agent with the prefix `[wptool]` |
| `SVT_WP_AGENT_NEXT_TOOL_TESTING` | `false` | `true`: the child processes get `WPTOOL_TESTING=1`, so the tool has its test commands (`_Wait`, `_Sim`, ...) and `GetCommands` lists them. For tests and the local stack only |
| `NODE_ENV` | `development` | which `.env.<NODE_ENV>` file is read |
| `APP_VERSION` | the version of `package.json` under npm, else `local` | `agent.version` of the state |

The tool's child processes (`serve` and `describe`) get the environment of the agent, so a test can also give them
`WPTOOL_TEST_MACHINE` or `WPTOOL_TEST_LOCK_DIR`.

The mock agent takes these too (it starts no tool: the tool's command, log level and testing flag do nothing there), and three of its own (`SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID`, `SVT_WP_AGENT_NEXT_MOCK_USERS`,
`SVT_WP_AGENT_NEXT_MOCK_SPEED`): [docs/mock.md](docs/mock.md#configuration).

## The tool on a laptop

The agent runs the tool on its simulator with `SVT_WP_AGENT_NEXT_TOOL_MOCK=true` (the default of `.env.development`).
Install the tool once, with Python 3.12 or newer (`requirements.txt` names its paths relative to `WPTool/`, so run it
from there):

```bash
cd ../WPTool
python -m pip install -r requirements.txt
cd ../WPAgentNext
npm start
```

The default command is `python3 -m wptool`. On Windows the Python is usually `python` (and `python3` may be the
Microsoft Store's stand-in), and a path with a space needs the JSON form:

```powershell
$env:SVT_WP_AGENT_NEXT_TOOL_COMMAND = '["python", "-m", "wptool"]'
npm start
```

```powershell
$env:SVT_WP_AGENT_NEXT_TOOL_COMMAND = '["C:\\venvs\\wptool\\Scripts\\python.exe", "-m", "wptool"]'
npm start
```

The state events then show `tool.running: true` and the version of the tool; a killed tool shows `tool.running: false`
and `tool.lastExit`, then runs again a second later with `tool.restarts: 1`. Ctrl+C of the agent ends the tool with
exit code 0 (`The tool ended (exit code 0)` in the log).

## The mock

`npm run start:mock` starts the **mock agent** of one machine instead of the agent: the same Kafka layer, topics and
state events, and every message of the contract answered with the texts of the agent's tickets, from a simulated machine
with its sessions, setup, alignment and users in memory. No Python, no tool, no DB agent, no prober. The BFF and the
page of the UI (#435 to #437) are built against it; `agent.mock` is `true` in its state, and the log says at the start
that it is the mock. Its test command `_Mock` puts it into each state that the page must show (a lost machine, a crash
of the tool, a command that fails or hangs, an old WPAgent, the DB agent away, a changed address).

A mock of the UI's mock DB agent's `CERN WP`, with that agent's users:

```bash
SVT_WP_AGENT_NEXT_MACHINE_NAME="CERN WP" SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID=1 \
SVT_WP_AGENT_NEXT_MOCK_USERS=docs/mock-users.example.json npm run start:mock
```

A mock named after a machine of your own local database, with the id of its record (`<id>`), and every user id an
active `Developer` (no users file; the mock reads and writes nothing in that database):

```bash
SVT_WP_AGENT_NEXT_MACHINE_NAME=WPSIM SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID=<id> npm run start:mock
```

A mock and a real agent must not serve the same machine name on one broker. The PowerShell lines, the users file,
`_Mock`, what it does not simulate, and how to make the copy of `wptool describe` again when the tool changes:
[docs/mock.md](docs/mock.md). A ticket that changes the contract changes the mock in the same pull request.

## Layout

```
WPAgentNext/
├── src/
│   ├── main.ts                     the start: config, app, lifecycle, listen
│   ├── main.mock.ts                the start of the mock agent (docs/mock.md)
│   ├── app/                        the app module and the start and stop in their order (SvtWpAgentNextLifecycle)
│   ├── config/                     the environment class and the typed config
│   └── modules/
│       ├── kafka/                  the topics, the producer, the consumer of requests, the reply writer, active and standby
│       ├── dispatch/               the dispatcher and the handler registry (free of Kafka)
│       ├── handlers/               GetState (state/), GetCommands (commands/)
│       ├── state/                  the state document and its publisher
│       ├── db/                     the client of the DB agent (and its fake in testing/), the periodic read
│       ├── health/                 GET /health
│       ├── tool/                   the tool process wptool serve, its client of the JSON lines, the command list of describe
│       ├── commands/               the command list built from wptool describe (the agent's from #429, the mock's); pipeline/: ExecuteCommand
│       ├── old-agent/              the guard against the old WPAgent: the consumer of its heartbeats, the check noOldAgent
│       ├── contract/               the types of the contract checked at run time, for the specs
│       └── mock/                   the mock agent: its machine, its memory, its handlers, data/wptool-describe.json
├── test/fake-tool/                 the fake tool of the specs: fake-tool.mjs (its commands are listed at its top), describe.json
├── test-e2e/                       the specs that need a broker (kafka/, commands/, mock/, old-agent/, tool/)
├── docs/                           architecture.md, messages.md, mock.md, runtime-and-deployment.md, poc/ (the notes of the proof of concept)
├── Dockerfile  Dockerfile.dockerignore   the image (built from the repository root)
├── tsconfig.json  tsconfig.app.json  tsconfig.spec.json
└── nest-cli.json  webpack.config.js  eslint.config.mjs  vitest.config.ts  vitest.e2e.config.ts  vitest.shared.ts
```

How it works inside: [docs/architecture.md](docs/architecture.md). What it does for each message:
[docs/messages.md](docs/messages.md). The rules for working on it: [CLAUDE.md](CLAUDE.md).

## CI

[`.github/workflows/wp-agent-next.yml`](../.github/workflows/wp-agent-next.yml): on pull requests and pushes to
`master` that touch this folder, `Shared/svt-ts-types`, `WPTool`, `Shared/svt-wp-core` or the workflow: Python 3.12
and the tool, install, lint, typecheck, unit tests, build (both entry points), then the specs of the Kafka layer, of the
commands, of the mock, of the guard against the old WPAgent and of the tool against a broker service (one KRaft node on
`localhost:9185`). On a pull request it then builds the image and runs the tool in it; on `master` and on a release
tag it publishes the image and deploys it to dev. Manual builds and deploys: `wp-agent-next-manual.yml`; releases:
`wp-agent-next-release.yml` ([docs/runtime-and-deployment.md](docs/runtime-and-deployment.md#the-workflows)).

## The image

One Docker image with Node 22, Python 3.12, the agent and the WP tool ([`Dockerfile`](Dockerfile), built from the
repository root); one compose service per machine. The image, its services, the stop, the health check, the lock
folder of the tool and the rules for a real machine: [docs/runtime-and-deployment.md](docs/runtime-and-deployment.md).
The local stack with the agent on the simulator, and with a real machine: [Dev/README.md](../Dev/README.md).

```bash
docker build -f WPAgentNext/Dockerfile -t svt-wp-agent-next .
```
