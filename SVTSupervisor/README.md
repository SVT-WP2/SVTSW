# SVTSupervisor — svt-supervisor

The Supervisor: the one NestJS service that decides when each test runs. A person picks tests in the UI and asks to run
them; the Supervisor puts them into the queue of their test setup, starts the next test of a setup when the agent of
that setup is free, and shows what waits, what runs and what ended. Several setups work at the same time; a setup runs
one test at a time. It never talks to a tool: the agent of a test setup ([TestProcessingAgent](../TestProcessingAgent/README.md))
runs the test. It is the proof of concept of #471 ([start page](docs/poc/README.md), [progress](docs/poc/progress.md)),
built on the frame of the agent of a test setup.

Today (#485, #486) it has its frame (its own Kafka layer, active and standby instances, the state document and its
events on `svt.supervisor.state`, every 5 s and after every change, the watch of the agents of the test setups through
their state events, `GET /health`, `GetState`) and its work: `RunTests` puts tests into the queues of their setups in the
DB, `CancelTests` ends waiting tests and aborts running ones, and the loop of each setup starts the next waiting test
(`StartTest` to the agent of the setup) when the agent is free, and shows in the state what waits, what runs, and why a
queue waits. It runs as one Docker image and one compose service, `svt-supervisor` (#487), and a person queues and
cancels tests without the UI with `scripts/supervisor.mjs`: [docs/runtime-and-deployment.md](docs/runtime-and-deployment.md).
The UI uses it since #490: **Run** and **Cancel** of the lists of tests send `RunTests` and `CancelTests` through the BFF
(#488), and a waiting test shows its place in the queue; Abort of a running test goes to the agent directly. Since #491
the lists also run and cancel several picked tests at once, and the pages of the test setups show their queues live. Its
Kafka contract is [`svt.supervisor.kafka.yaml`](../Documentation/Kafka/svt.supervisor.kafka.yaml).

A standalone app, as [`TestProcessingAgent/`](../TestProcessingAgent/README.md) and [`DbAgentNext/`](../DbAgentNext/README.md):
its own `package.json`, lockfile, tsconfig and ESLint config. The only code it shares is the contract types of
[`../Shared/svt-ts-types`](../Shared/svt-ts-types/README.md) (aliases `svt-ts-types` and `svt-ts-types/kafka` in
`tsconfig.json`). It has no database of its own: the queue is in the one DB, through the DB agent.

## Requirements

- Node.js **^22.17** or **>= 24** (`engines` in `package.json`).
- For a local run: Kafka on `localhost:9085` (`../Dev/docker-compose.kafka-local.yml`). The DB agent (`../DbAgentNext`,
  migration 10 or later: the queue of #484) and the agents of the test setups (`../TestProcessingAgent`) are not needed
  to start: without them the Supervisor runs, its state says that the DB agent does not answer, and it starts nothing.
- `npm start` watches the sources and starts the app again after a change of a file: the old process needs some seconds
  to stop and still holds the HTTP port, so the new one can end with `EADDRINUSE`. Stop and start it by hand after a
  change while it runs a queue.
- For the specs that need a broker: the e2e broker on `localhost:9185` (`../Dev/docker-compose.e2e.yml`).

## Commands

All from this folder, after `npm ci`.

| Command | Does |
|---|---|
| `npm start` | Nest CLI watch build and run (`.env.development`: broker `localhost:9085`), <http://localhost:7698/health> |
| `npm run build` | The production bundle `dist/main.js` (Nest CLI, webpack; `../Shared` bundled, npm packages external) |
| `npm run start:prod` | `node dist/main.js` |
| `npm run lint` | ESLint with `eslint.config.mjs` (the rules of `TestProcessingAgent`) |
| `npm run typecheck` | `tsc` on `tsconfig.app.json` (`strict`) |
| `npx tsc -p tsconfig.spec.json --noEmit` | `tsc` on the specs (unit and e2e), which `typecheck` does not see |
| `npm test` | Unit tests (`vitest.config.ts`, `src/**/*.spec.ts` and the specs of the script, `scripts/**/*.spec.mjs`); no broker |
| `npm run e2e` | The specs that need a broker (`vitest.e2e.config.ts`, `test-e2e/`). They run only with `SVT_SUPERVISOR_E2E_KAFKA=1` |
| `npm run pre-pull-request` | lint, typecheck, unit tests |
| `node scripts/supervisor.mjs --help` | The script for a person without the UI: `run`, `cancel`, `state`, `watch` ([runtime page](docs/runtime-and-deployment.md#the-script)) |

The specs that need a broker, against the e2e broker:

```bash
SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e
```

To watch the state events of a local run: the Kafka UI of the local stack (<http://localhost:8087>), topic
`svt.supervisor.state`, key `supervisor`.

## Configuration

From the environment only; `.env.<NODE_ENV>` (committed, no secrets) gives the values of a local run (`.env.development`)
and of the specs (`.env.test`). A wrong value ends the start with a message that names the variable. The image sets
`NODE_ENV=production` and the port; a container needs only the broker. What the compose services set:
[docs/runtime-and-deployment.md](docs/runtime-and-deployment.md#the-variables).

| Variable | Default | Meaning |
|---|---|---|
| `SVT_SUPERVISOR_KAFKA_BROKER` | required | `host:port` |
| `SVT_SUPERVISOR_HTTP_PORT` | `7698` | the port of `GET /health`, 1 to 65535 |
| `SVT_SUPERVISOR_STATE_INTERVAL_MS` | `5000` | the period of the state event, 1000 to 10000 |
| `SVT_SUPERVISOR_DB_TIMEOUT_MS` | `5000` | how long the Supervisor waits for a reply of the DB agent, 100 to 60000 |
| `SVT_SUPERVISOR_QUEUE_READ_MS` | `30000` | the period of the read of the queue (`GetSvtTestQueue`), 1000 to 600000; the Supervisor also reads it after every change that it learns of |
| `SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY` | `STANDARD` | `PRODUCTION`, `STANDARD`, `VERBOSE` or `DEBUG`, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` |
| `NODE_ENV` | `development` | which `.env.<NODE_ENV>` file is read |
| `APP_VERSION` | the version of `package.json` under npm, else `local` | `supervisor.version` of the state |

`.env.development` uses the broker `localhost:9085` and the port 7698; `.env.test` uses the e2e broker `localhost:9185`,
the port 7699, a state event and a read of the queue every second.

The waits and limits of the work with the agents and the queue are one settings object
(`SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS` in `src/modules/agents/`), not variables; the specs replace it (the token
`SVT_SUPERVISOR_AGENTS_SETTINGS`): `agentOnlineMs` 15000 (a setup is online while a state of its agent came within this
time), `consumerRetryMs` 5000, `startWaitMs` 30000 (the wait for the answer of a `StartTest`), `abortWaitMs` 10000,
`cancelStartWaitMs` 10000 (a `CancelTests` waits so long for a `StartTest` of one of its tests), `retryMs` 10000 (the
wait after a "later", a failed write of `ERROR`, a failed read of the queue), `nextLimit` 20 (`next` of a setup),
`queueLimit` 1000 (the waiting tests of one read).

## Layout

```
SVTSupervisor/
├── src/
│   ├── main.ts                     the start: config, app, lifecycle, listen
│   ├── app/                        the app module and the start and stop in their order (SvtSupervisorLifecycle)
│   ├── config/                     the environment class and the typed config
│   └── modules/
│       ├── kafka/                  the topics, the producer, the consumer of requests, the reply writer, active and standby
│       ├── dispatch/               the dispatcher and the handler registry (free of Kafka)
│       ├── handlers/               GetState (state/), RunTests and CancelTests (tests/)
│       ├── agents/                 the agents of the test setups, from their state events; the client of the agents
│       ├── queue/                  the reads of the queue (GetSvtTestQueue); db and queue of the state
│       ├── setups/                 the loop of each setup; the setups of the state
│       ├── state/                  the state document and its publisher
│       ├── db/                     the client of the DB agent (and its fake in testing/, with the queue)
│       ├── users/                  the users of the requests, through the DB agent
│       ├── access/                 who may send a message: require(context, minimumRole)
│       ├── health/                 GET /health
│       └── contract/               the types of the contract checked at run time, for the specs
├── test-e2e/                       the specs that need a broker (kafka/, agents/, queues/; utils/: the harness of a
│                                   Supervisor, the Kafka of a spec, and the pretend agents)
├── scripts/                        supervisor.mjs, the script for a person without the UI (lib/: its options, its Kafka
│                                   part, its lines, with their specs); not in the image
├── docs/                           architecture.md, messages.md, runtime-and-deployment.md, poc/ (the notes of the
│                                   proof of concept)
├── Dockerfile                      the image (build context: the repository root), Dockerfile.dockerignore its allow-list
├── tsconfig.json  tsconfig.app.json  tsconfig.spec.json
└── nest-cli.json  eslint.config.mjs  vitest.config.ts  vitest.e2e.config.ts  vitest.shared.ts
```

How it works inside: [docs/architecture.md](docs/architecture.md). What it does for each message:
[docs/messages.md](docs/messages.md). How it runs as a service, and the script:
[docs/runtime-and-deployment.md](docs/runtime-and-deployment.md). The rules for working on it: [CLAUDE.md](CLAUDE.md).

## CI

[`.github/workflows/supervisor.yml`](../.github/workflows/supervisor.yml): on pull requests and pushes to `master` that
touch this folder, `Shared/svt-ts-types` or the workflow: install, lint, typecheck, unit tests, build, then the specs
against a broker service (one KRaft node on `localhost:9185`); on a pull request also the image and a check that a
container of it answers `/health`; on `master` and on a tag `svt-supervisor-<version>` the image in the registry and the
deploy to dev. `supervisor-manual.yml` and `supervisor-release.yml` are the manual jobs and the release
([docs/runtime-and-deployment.md](docs/runtime-and-deployment.md#the-workflows)).
