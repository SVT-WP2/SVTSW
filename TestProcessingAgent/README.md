# TestProcessingAgent — svt-test-processing-agent

The agent of one test setup: a NestJS service that runs for one `SvtTestSetup`, next to its hardware, and runs the
tests of that setup through the test tool of their family. One generic agent serves every family; a family brings only
its tool. It is the proof of concept of #469 ([start page](docs/poc/README.md), [progress](docs/poc/progress.md)), built
like [WPAgentNext](../WPAgentNext/README.md), whose frame it copies.

It has its frame (#474): its own Kafka layer, active and standby instances of one setup, the state document of the
setup and its events on `svt.test-processing-agent.state` (every 5 s and after every change), the read of the record of
its setup from the DB agent, `GET /health`, and `GetState`. And it runs tests (#475): it learns its tools from their
`describe`, serves `StartTest` and `AbortTest`, starts the tool of the family of a test as a child process (one process
per test), passes it the test with both configurations, shows the progress in its state, and records the start and the
finish of the test through the DB agent. Its Kafka contract is
[`svt.test-processing-agent.kafka.yaml`](../Documentation/Kafka/svt.test-processing-agent.kafka.yaml). It runs as a
service (#476): one Docker image with the agent, the Dummy tool and the ITS3 tool (the simulated ITS3 setup, #499), one
compose service per test setup, and scripts for a person without the UI that set up the Dummy family or the ITS3 family
in a database and start a test ([docs/runtime-and-deployment.md](docs/runtime-and-deployment.md)). The agent of a real
setup runs on the computer of the setup without a container (#500): a service of systemd, one instance of the template
unit of [`deploy/`](deploy/) per setup, with an environment file made from
[`deploy/agent.env.example`](deploy/agent.env.example) ([On the computer of a setup, without a
container](docs/runtime-and-deployment.md#on-the-computer-of-a-setup-without-a-container)).

A standalone app, as [`WPAgentNext/`](../WPAgentNext/README.md) and [`DbAgentNext/`](../DbAgentNext/README.md): its own
`package.json`, lockfile, tsconfig and ESLint config. The only code it shares is the contract types of
[`../Shared/svt-ts-types`](../Shared/svt-ts-types/README.md) (aliases `svt-ts-types` and `svt-ts-types/kafka` in
`tsconfig.json`). It has no database of its own: what it keeps is in the one DB, through the DB agent.

## Requirements

- Node.js **^22.17** or **>= 24** (`engines` in `package.json`).
- For a local run: Kafka on `localhost:9085` (`../Dev/docker-compose.kafka-local.yml`), and the DB agent
  (`../DbAgentNext`, `npm start`) for the record of the setup and of the tests. Without the DB agent the agent runs and
  says `db.reachable: false` in its state. `.env.development` names the tool `dummytool` (the Dummy tool,
  [`../TestTools/Dummy`](../TestTools/Dummy/README.md)): install it with Python 3.12 in a virtual environment and put its
  `bin` (Windows: `Scripts`) first in the `PATH`, or set `SVT_TEST_PROCESSING_AGENT_TOOLS` in the environment (a variable
  of the environment wins over the file). Without the tool the agent runs, and `tools` says why the tool cannot run
  tests.
- For the specs that need a broker: the e2e broker on `localhost:9185` (`../Dev/docker-compose.e2e.yml`), and for the
  spec of the real tool (`test-e2e/tool/`) the Dummy tool, as above.

## Commands

All from this folder, after `npm ci`.

| Command | Does |
|---|---|
| `npm start` | Nest CLI watch build and run (`.env.development`: setup 1, broker `localhost:9085`), <http://localhost:7696/health> |
| `npm run build` | The production bundle `dist/main.js` (Nest CLI, webpack; `../Shared` bundled, npm packages external) |
| `npm run start:prod` | `node dist/main.js` |
| `npm run lint` | ESLint with `eslint.config.mjs` (the rules of `DbAgentNext` and `WPAgentNext`) |
| `npm run typecheck` | `tsc` on `tsconfig.app.json` (`strict`) |
| `npm test` | Unit tests (`vitest.config.ts`): of the app, `src/**/*.spec.ts`, and of the scripts, `scripts/**/*.spec.mjs`; no broker |
| `npm run e2e` | The specs that need a broker (`vitest.e2e.config.ts`, `test-e2e/`). They run only with `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1` |
| `npm run pre-pull-request` | lint, typecheck, unit tests |
| `node scripts/seed-dummy.mjs --help` | sets up the Dummy family in a database through the DB agent, and prints the ids ([runtime page](docs/runtime-and-deployment.md#the-scripts)) |
| `node scripts/seed-its3.mjs --help` | sets up the ITS3 family from a catalogue of the ITS3 tool, through the DB agent, and prints the ids ([runtime page](docs/runtime-and-deployment.md#a-simulated-its3-setup)) |
| `node scripts/run-test.mjs --help` | `StartTest`, `AbortTest`, `GetState` and the state events of the agent of a setup, without the UI |

The image, from the repository root: `docker build -f TestProcessingAgent/Dockerfile -t svt-test-processing-agent .`
([runtime page](docs/runtime-and-deployment.md#the-image)).

The specs that need a broker, against the e2e broker:

```bash
SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e
```

The spec of the real tool (`test-e2e/tool/`) runs `dummytool` of the `PATH`, or the command line of
`SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL` (a JSON list of words; a relative program is resolved against this folder, as
the agent resolves the programs of `SVT_TEST_PROCESSING_AGENT_TOOLS`). Without the tool it is skipped with a message
(and fails when `CI` is set). For example, with the virtual environment of the Dummy tool in `../TestTools/Dummy/.venv`:

```bash
PATH="$PWD/../TestTools/Dummy/.venv/bin:$PATH" SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e
# or
SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL='["../TestTools/Dummy/.venv/bin/dummytool"]' SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e
```

To watch the state events of a local run: the Kafka UI of the local stack (<http://localhost:8087>), topic
`svt.test-processing-agent.state`, key `1`.

## Configuration

From the environment only; `.env.<NODE_ENV>` (committed, no secrets) gives the values of a local run (`.env.development`)
and of the specs (`.env.test`). A wrong value ends the start with a message that names the variable. Later tickets add
their variables here.

| Variable | Default | Meaning |
|---|---|---|
| `SVT_TEST_PROCESSING_AGENT_SETUP_ID` | required | the id of the test setup of this instance (`SvtTestSetup.id`): an integer from 1 to 2147483647, in plain decimal form |
| `SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER` | required | `host:port` |
| `SVT_TEST_PROCESSING_AGENT_HTTP_PORT` | `7696` | the port of `GET /health`, 1 to 65535 |
| `SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS` | `5000` | the period of the state event, 1000 to 10000 |
| `SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS` | `5000` | how long the agent waits for a reply of the DB agent, 100 to 60000 |
| `SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS` | `30000` | the period of the read of the record of the setup from the DB agent, 1000 to 600000 |
| `SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY` | `STANDARD` | `PRODUCTION`, `STANDARD`, `VERBOSE` or `DEBUG`, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` |
| `SVT_TEST_PROCESSING_AGENT_TOOLS` | required | the tools of this instance: a JSON object from a test family to the command line of its tool, as a list of words (no shell), for example `{"Dummy": ["dummytool"]}` or `{"Dummy": ["/opt/svt/venv/bin/python", "-m", "dummytool"]}`. A family is 1 to 100 characters, without spaces at its ends; a command is one word or more, none empty. The program (the first word) is a name that the system finds on the `PATH`, an absolute path, or a relative path (a word with a `/`, or with the separator of the system: `\` on Windows), which the agent resolves at its start against its working directory: it runs `describe` in the temporary folder and `serve` in the output folder of a test. The other words are passed as they are: they are how a tool gets its local file, or `--mock`, since the agent appends the mode after them (`describe`, `serve ...`) and a tool of the kit takes `--config` and `--mock` before its mode, for example `{"ITS3": ["its3tool", "--config", "/etc/svt/its3tool.yaml"]}` or `{"Dummy": ["dummytool", "--mock"]}`. A tool whose local file is wrong fails its `describe`, and `tools` shows it as a tool that cannot run tests. `{}` is allowed: the instance runs no test |
| `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` | required | the folder of the files of the tests of this setup: an absolute path. Made when it is missing; an agent that cannot write there ends its start with a message. It holds `test-<testId>/` per test (the output folder, `pathToResult`) and `current.json` while a test runs |
| `SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL` | `INFO` | the log level given to a tool (`--log-level`): `DEBUG`, `INFO`, `WARNING`, `ERROR` or `CRITICAL`. The log of the tool goes into the log of the agent, marked with the family |
| `NODE_ENV` | `development` | which `.env.<NODE_ENV>` file is read |
| `APP_VERSION` | the version of `package.json` under npm, else `local` | `agent.version` of the state |

`.env.development` serves setup 1 on `localhost:9085`, with the tool `dummytool` and the results folder
`/tmp/svt-test-processing-agent/setup-1`; `.env.test` uses the e2e broker `localhost:9185`, a state event and a read of
the setup every second, and no tool (the specs give their agents the tools and a new results folder each).

The waits around the tools are one settings object (`SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS` in
`src/modules/tool/`), not variables; the specs replace it (the token `SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS`):
`describeTimeoutMs` 10000, `readyTimeoutMs` 30000, `abortExtraMs` 5000 (added to `abortGraceSeconds` of the test type),
`endWaitMs` 2000, `stopWaitMs` 20000, `termWaitMs` 10000, `killWaitMs` 10000, `dbRetryMs` 5000, `describeRefreshMs`
600000. **The stop of the agent can take** the longest `abortGraceSeconds` of its tools plus 5 s, plus 40 s for a tool
that does not end, plus one try of the finish: a container or a service manager must wait that long before it kills
the agent (the unit of `deploy/`: `TimeoutStopSec=260s` for the ITS3 tool).

**On the computer of a setup** the variables come from the environment file of the instance of the unit,
`/etc/svt/test-processing-agent/<instance>.env` ([`deploy/agent.env.example`](deploy/agent.env.example)). systemd reads
that file by its own rules: the JSON of `SVT_TEST_PROCESSING_AGENT_TOOLS` stands in single quotes there, else the agent
gets it without its first two double quotes and refuses to start.

## Layout

```
TestProcessingAgent/
├── src/
│   ├── main.ts                     the start: config, app, lifecycle, listen
│   ├── app/                        the app module and the start and stop in their order (SvtTestProcessingAgentLifecycle)
│   ├── config/                     the environment class and the typed config
│   └── modules/
│       ├── kafka/                  the topics, the producer, the consumer of requests, the reply writer, active and standby
│       ├── dispatch/               the dispatcher and the handler registry (free of Kafka)
│       ├── handlers/               GetState (state/), StartTest and AbortTest (tests/)
│       ├── tool/                   one tool process for one test: start, lines, abort, stop (from WPAgentNext)
│       ├── tools/                  the tools of the instance: their describe and its reader, tools of the state
│       ├── run/                    the slot, the run of a test, the outcome, the record, current.json
│       ├── state/                  the state document and its publisher
│       ├── db/                     the client of the DB agent (and its fake in testing/), the read of the setup
│       ├── users/                  the users of the requests, through the DB agent
│       ├── access/                 who may send a message: require(context, minimumRole)
│       ├── health/                 GET /health
│       └── contract/               the types of the contract checked at run time, for the specs
├── scripts/                        seed-dummy.mjs, seed-its3.mjs and run-test.mjs, for a person without the UI (plain
│                                   Node, not in the image); lib/ with their parts and unit specs (*.spec.mjs)
├── test/fake-test-tool/            a fake test tool in Node, for the specs
├── test-e2e/                       the specs that need a broker (kafka/, run/: the fake tool, tool/: the Dummy tool;
│                                   utils/: the harness of an agent and the Kafka of a spec)
├── docs/                           architecture.md, messages.md, runtime-and-deployment.md, poc/ (the notes of the
│                                   proof of concept)
├── deploy/                         the agent on the computer of a real setup, without a container (#500): the template
│                                   unit svt-test-processing-agent@.service and agent.env.example
├── Dockerfile  Dockerfile.dockerignore   the image (build context: the repository root; an allow-list)
├── tsconfig.json  tsconfig.app.json  tsconfig.spec.json
└── nest-cli.json  eslint.config.mjs  vitest.config.ts  vitest.e2e.config.ts  vitest.shared.ts
```

How it works inside: [docs/architecture.md](docs/architecture.md). What it does for each message:
[docs/messages.md](docs/messages.md). How it runs as a service: [docs/runtime-and-deployment.md](docs/runtime-and-deployment.md).
The rules for working on it: [CLAUDE.md](CLAUDE.md).

## CI

[`.github/workflows/test-processing-agent.yml`](../.github/workflows/test-processing-agent.yml): on pull requests and
pushes to `master` that touch this folder, `Shared/svt-ts-types`, `Shared/svt-tool-kit`, `TestTools` or the workflow:
Python 3.12 and the Dummy tool, install, lint, typecheck, unit tests (with those of the scripts), build, then the specs
against a broker service (one KRaft node on `localhost:9185`), the spec of the real tool included. On a pull request it
also builds the image and checks the tool and the results folder in it; on `master` and on a tag
`svt-test-processing-agent-<version>` it publishes the image and deploys it to the services of the dev server that are
on. `test-processing-agent-manual.yml` and `test-processing-agent-release.yml` are the manual deploy and the release
([runtime page](docs/runtime-and-deployment.md#the-workflows)).
