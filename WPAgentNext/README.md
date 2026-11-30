# WPAgentNext — svt-wp-agent-next

The new agent of one wafer prober: a NestJS service that runs for one WP machine, side by side with the old
[WPAgent](../WPAgent/README.md). It is the proof of concept of [#425](https://github.com/SVT-WP2/SVTSW/issues/425)
([the plan](../Documentation/decisions/2026-11-wp-agent-next-poc.md), [start page](docs/poc/README.md),
[progress](docs/poc/progress.md)).

Today (#428) the agent has its own Kafka layer, answers `GetState`, publishes its state document on
`svt.wp-agent-next.state` every 5 s and after every change, and reads the machine's data from the DB agent. It does
not touch the machine yet: the tool `wptool` comes with #429, the commands with #430. Its Kafka contract, written whole
for every message, is [`svt.wp-agent-next.kafka.yaml`](../Documentation/Kafka/svt.wp-agent-next.kafka.yaml).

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
- For the Kafka spec: the e2e broker on `localhost:9185` (`../Dev/docker-compose.e2e.yml`).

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
| `npm run e2e` | The specs that need a broker (`vitest.e2e.config.ts`, `test-e2e/`): the Kafka layer, and the mock driven by a NestJS `ClientKafka`. They run only with `SVT_WP_AGENT_NEXT_E2E_KAFKA=1` |
| `npm run pre-pull-request` | lint, typecheck, unit tests |

The Kafka spec, against the e2e broker:

```bash
SVT_WP_AGENT_NEXT_E2E_KAFKA=1 npm run e2e
```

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
| `SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY` | `STANDARD` | `PRODUCTION`, `STANDARD`, `VERBOSE` or `DEBUG`, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` |
| `SVT_WP_AGENT_NEXT_TOOL_MOCK` | `false` | the tool runs on its simulator; here only `agent.mock` of the state (#429 uses it) |
| `NODE_ENV` | `development` | which `.env.<NODE_ENV>` file is read |
| `APP_VERSION` | the version of `package.json` under npm, else `local` | `agent.version` of the state |

The mock agent takes these too, and three of its own (`SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID`, `SVT_WP_AGENT_NEXT_MOCK_USERS`,
`SVT_WP_AGENT_NEXT_MOCK_SPEED`): [docs/mock.md](docs/mock.md#configuration).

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
│       ├── handlers/state/         GetState
│       ├── state/                  the state document and its publisher
│       ├── db/                     the client of the DB agent (and its fake in testing/), the periodic read
│       ├── health/                 GET /health
│       ├── commands/               the command list built from wptool describe (the agent's from #429, the mock's)
│       ├── contract/               the types of the contract checked at run time, for the specs
│       └── mock/                   the mock agent: its machine, its memory, its handlers, data/wptool-describe.json
├── test-e2e/                       the specs that need a broker
├── docs/                           architecture.md, messages.md, mock.md, poc/ (the notes of the proof of concept)
├── tsconfig.json  tsconfig.app.json  tsconfig.spec.json
└── nest-cli.json  webpack.config.js  eslint.config.mjs  vitest.config.ts  vitest.e2e.config.ts  vitest.shared.ts
```

How it works inside: [docs/architecture.md](docs/architecture.md). What it does for each message:
[docs/messages.md](docs/messages.md). The rules for working on it: [CLAUDE.md](CLAUDE.md).

## CI

[`.github/workflows/wp-agent-next.yml`](../.github/workflows/wp-agent-next.yml): on pull requests and pushes to
`master` that touch this folder, `Shared/svt-ts-types` or the workflow: install, lint, typecheck, unit tests, build
(both entry points), then the specs of the Kafka layer and of the mock against a broker service (one KRaft node on
`localhost:9185`). The image, its publishing and the
deploy come with #434.
