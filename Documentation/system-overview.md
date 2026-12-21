# System overview

The services of SVTSW, the Kafka topics between them, and which service owns which data. A flow in
[flows/](flows/README.md) starts from this picture. The terms are those of the [glossary](glossary.md); what the
data means is in the [domain model](domain-model.md).

This page is the authority for which service owns what. How a service works inside is in the docs of that service
(§2).

## 1. The picture

```mermaid
flowchart LR
    B["Browser"] -->|"HTTP /app, /api"| UI
    subgraph UI["svt-ui (one container)"]
        SPA["epic-measure-ui<br/>Angular SPA, served by nginx"]
        BFF["epic-measure-api<br/>NestJS BFF"]
        SPA -->|"HTTP /api"| BFF
    end

    BFF -->|"svt.db-agent.request"| K1
    WP["WPAgent<br/>(Python)"] -->|"svt.db-agent.request"| K1
    TA["TestAgent<br/>(Python)"] -.->|"svt.db-agent.request<br/>(own message names, not served)"| K1
    K1(["Kafka<br/>svt.db-agent.*"]) <--> DBA["DB agent<br/>svt-db-agent-next"]
    DBA <--> PG[("PostgreSQL<br/>schema main")]

    ITS3["ITS3TestAgent<br/>(Python script)"] -->|"svt.wp-agent.request"| K2(["Kafka<br/>svt.wp-agent.*"])
    K2 <--> WP
    WP <-->|"controls"| PR["Prober<br/>(SENTIO)"]

    TOOLS["TestAgent tools"] -->|"svt.test-agent.request"| K3(["Kafka<br/>svt.test-agent.*"])
    K3 <--> TA

    WPN["WPAgentNext<br/>(NestJS, one per machine;<br/>proof of concept)"] -->|"svt.db-agent.request"| K1
    K4(["Kafka<br/>svt.wp-agent-next.*"]) <--> WPN
    BFF -->|"svt.wp-agent-next.request<br/>reads .state"| K4

    SCR["run-test.mjs<br/>(a person)"] -->|"svt.test-processing-agent.request<br/>reads .state"| K5
    BFF -->|"svt.test-processing-agent.request<br/>reads .state"| K5
    K5(["Kafka<br/>svt.test-processing-agent.*"]) <--> TPA["TestProcessingAgent<br/>(NestJS, one per test setup;<br/>proof of concept)"]
    TPA -->|"svt.db-agent.request"| K1
    TPA -->|"starts, one process per test"| TT["Test tool of the family<br/>(dummytool, its3tool; Python)"]

    SSCR["supervisor.mjs<br/>(a person)"] -->|"svt.supervisor.request<br/>reads .state"| K6
    BFF -->|"svt.supervisor.request<br/>reads .state"| K6
    K6(["Kafka<br/>svt.supervisor.*"]) <--> SUP["SVTSupervisor<br/>(NestJS, one per installation;<br/>proof of concept)"]
    SUP -->|"svt.test-processing-agent.request<br/>reads .state"| K5
    SUP -->|"svt.db-agent.request"| K1
```

Three facts decide most questions:

1. **The DB agent is the only service that connects to PostgreSQL.** Every other service that needs data sends a
   request to the DB agent over Kafka.
2. **Every request over Kafka is a request with a reply.** The reply goes to the request topic plus `.reply`, and
   the client matches it by a correlation id ([conventions](Kafka/SvtKafkaConventions.md)).
3. **The UI talks only to its BFF.** The BFF has no connection to WPAgent or TestAgent: what the UI shows about
   probers and tests comes from the database, through the DB agent. The one exception is the new agent of a prober,
   WPAgentNext (a proof of concept): the BFF sends it requests and reads its state events, and passes the state on to
   the browser as Server-Sent Events ([#435](https://github.com/SVT-WP2/SVTSW/issues/435)). The agents of the test
   setups (TestProcessingAgent, a proof of concept) are the other exception: the BFF sends them `AbortTest` for the
   logged-in user, and passes the state events of all setups on as one stream of Server-Sent Events
   ([#470](https://github.com/SVT-WP2/SVTSW/issues/470)). The Supervisor (a proof of concept,
   [#471](https://github.com/SVT-WP2/SVTSW/issues/471)) runs the queues of the test setups: it alone sends `StartTest`
   to the agents (a person can also start a test with the script of the agent). The UI asks the Supervisor to run a
   test: the BFF sends it `RunTests` and `CancelTests` for the logged-in user and passes its state on in the stream of
   the test setups ([#488](https://github.com/SVT-WP2/SVTSW/issues/488)); **Run** and **Cancel** of the pages go there
   since [#490](https://github.com/SVT-WP2/SVTSW/issues/490) (Q7). Only **Abort** of a running test goes from the BFF to
   the agent directly, so that a person can stop a measurement also when the Supervisor does not run (D17 of #471).

## 2. Services

| Service | Role | Stack | Folder | Owner | Contract | Docs |
|---|---|---|---|---|---|---|
| `epic-measure-ui` | The UI: a single-page application | Angular, Nx | `UI/apps/epic-measure-ui` | ok-cern | HTTP types in `Shared/svt-ts-types` | [UI/docs](../UI/docs/ARCHITECTURE.md), [UI/CLAUDE.md](../UI/CLAUDE.md) |
| `epic-measure-api` | The BFF: turns the HTTP requests of the UI into Kafka requests to the DB agent, to the agents of the probers (WPAgentNext: `/api/wp-agent`, with their state as Server-Sent Events), to the agents of the test setups (TestProcessingAgent: `/api/test-processing`, with their state as one stream of Server-Sent Events), and to the Supervisor (`/api/supervisor`, with its state as the event `supervisor` of that stream) | NestJS, kafkajs | `UI/apps/epic-measure-api` | ok-cern | client of the DB agent contract, of [`svt.wp-agent-next.kafka.yaml`](Kafka/svt.wp-agent-next.kafka.yaml), of [`svt.test-processing-agent.kafka.yaml`](Kafka/svt.test-processing-agent.kafka.yaml) and of [`svt.supervisor.kafka.yaml`](Kafka/svt.supervisor.kafka.yaml) | same |
| `svt-db-agent-next` | The DB agent of every environment: serves the database to all other services | NestJS, MikroORM, PostgreSQL | `DbAgentNext/` | ok-cern | [`svt.db-agent-next.kafka.yaml`](Kafka/svt.db-agent-next.kafka.yaml) | [DbAgentNext/docs](../DbAgentNext/docs/README.md): the domain model, the schema, the messages |
| `svt-db-agent` | The C++ DB agent. Frozen, without support ([decision](decisions/2026-11-db-agent-next-only.md)). Not a part of the system under development | C++ | `DbAgent/` | ycorrales | [`svt.db-agent.kafka.yaml`](Kafka/svt.db-agent.kafka.yaml) | none for this system: the folder describes its own frozen state |
| `epic-db-agent` | The mock DB agent: the same messages, data in memory. For UI work without a database; not deployed | NestJS | `UI/apps/epic-db-agent` | ok-cern | the DB agent contract | [UI/docs](../UI/docs/ARCHITECTURE.md) |
| WPAgent | Controls a wafer prober (SENTIO) on commands from Kafka; reads and records the state of the prober through the DB agent | Python, confluent-kafka | `WPAgent/` | leyreflores, angie-kistina | [`svt.wp-agent.kafka.yaml`](Kafka/svt.wp-agent.kafka.yaml) | [WPAgent/README.md](../WPAgent/README.md) |
| `svt-wp-agent-next` | The new agent of one wafer prober, side by side with WPAgent: a proof of concept ([#425](https://github.com/SVT-WP2/SVTSW/issues/425), [plan](decisions/2026-11-wp-agent-next-poc.md)). One instance per machine, named by `WaferProbeMachine.name`; it reads the machine's data through the DB agent and publishes its state. One Docker image with the WP tool inside (Node 22 and Python 3.12); one compose service per machine, `svt-wp-agent-next-<machine>` | NestJS, kafkajs, the WP tool as a child process | `WPAgentNext/` | ok-cern | [`svt.wp-agent-next.kafka.yaml`](Kafka/svt.wp-agent-next.kafka.yaml) | [WPAgentNext/README.md](../WPAgentNext/README.md), [docs](../WPAgentNext/docs/architecture.md) |
| `svt-test-processing-agent` | The agent of one test setup, a proof of concept ([#469](https://github.com/SVT-WP2/SVTSW/issues/469)): runs the tests of its setup through the test tool of their family, one tool process per test, on `StartTest` and `AbortTest` from Kafka; reads each test from the DB agent, records its start and its finish, and publishes the state of the setup. One instance per test setup, named by `SvtTestSetup.id`; one Docker image with the Dummy tool and the ITS3 tool inside (Node 22 and Python 3.12; the ITS3 tool runs there only on its stand-in, `--mock`); one compose service per setup, `svt-test-processing-agent-<setup>` | NestJS, kafkajs, the test tools as child processes | `TestProcessingAgent/` | ok-cern | [`svt.test-processing-agent.kafka.yaml`](Kafka/svt.test-processing-agent.kafka.yaml) | [TestProcessingAgent/README.md](../TestProcessingAgent/README.md), [docs](../TestProcessingAgent/docs/architecture.md), [runtime](../TestProcessingAgent/docs/runtime-and-deployment.md) |
| TestAgent | Runs tests on a test setup on commands from Kafka. The older agent: not connected to the database, and not the agent of #469 | Python, confluent-kafka | `TestAgent/` | not in the root README | [`TestAgent/docs/svt.test-agent.kafka`](../TestAgent/docs/svt.test-agent.kafka) | [TestAgent/README.md](../TestAgent/README.md) |
| ITS3TestAgent | A command-line runner: test sequences on the chips of a CSV file. It drives WPAgent over Kafka | Python script | `ITS3TestAgent/` | not in the root README | client of the WPAgent contract | [ITS3TestAgent/README.md](../ITS3TestAgent/README.md) |
| `svt-supervisor` | The Supervisor, a proof of concept ([#471](https://github.com/SVT-WP2/SVTSW/issues/471)): decides when each test runs, one queue per test setup. It queues tests on `RunTests`, ends or aborts them on `CancelTests`, keeps the queue in the DB (through the DB agent), and sends `StartTest` to the agent of a setup when that agent is free; it publishes the state of the queues. It never talks to a tool. One instance per installation (a second one is standby); one Docker image (Node 22 only); one compose service, `svt-supervisor` | NestJS, kafkajs | `SVTSupervisor/` | icali | [`svt.supervisor.kafka.yaml`](Kafka/svt.supervisor.kafka.yaml) | [SVTSupervisor/README.md](../SVTSupervisor/README.md), [docs](../SVTSupervisor/docs/architecture.md), [runtime](../SVTSupervisor/docs/runtime-and-deployment.md) |

Not services: `Shared/svt-ts-types` (the TypeScript contract types that the UI workspace and the agents compile,
[README](../Shared/svt-ts-types/README.md)), `Shared/svt-tool-kit` (the Python frame of a test tool: its modes and the
JSON lines of the tool contract; [README](../Shared/svt-tool-kit/README.md)), `TestTools/` (the test tools:
command-line programs, one per test family, that the agent of a test setup runs: the Dummy tool and the ITS3 tool;
[README](../TestTools/README.md)),
`Configurations/` (wafer maps and other configuration files), `Utilities/` (one script that converts a wafer map to
SENTIO coordinates), `ExternalDrivers/` (empty), `Environment/` and `Dev/` (§5).

## 3. Kafka topics

The naming rules are in [SvtKafkaConventions.md](Kafka/SvtKafkaConventions.md): topic names are in dash-case with
dots (`svt.<service>.<purpose>`), a reply topic is the request topic plus `.reply`, the body is JSON
`{ type, data }`, and the headers `kafka_correlationId`, `kafka_replyTopic` and `kafka_replyPartition` make a
request with a reply.

| Topic | Produced by | Consumed by | Purpose |
|---|---|---|---|
| `svt.db-agent.request` | BFF, WPAgent, WPAgentNext, TestProcessingAgent, the Supervisor, TestAgent | the DB agent (consumer group `svt.db-agent.request`) | requests to the database |
| `svt.db-agent.request.reply` | the DB agent | BFF, WPAgent, WPAgentNext, TestProcessingAgent, the Supervisor, TestAgent | replies |
| `svt.db-agent.heartbeat` | the DB agent, every 2 s | the health check of the C++ image | liveness |
| `svt.wp-agent.request` | ITS3TestAgent, the WPAgent command-line sender | WPAgent | commands for the prober (open a project, move the chuck, load a wafer, …) |
| `svt.wp-agent.request.reply` | WPAgent | ITS3TestAgent, the sender | replies |
| `svt.wp-agent.heartbeat` | WPAgent, every 2 s | ITS3TestAgent, WPAgent's own health check | liveness, and the status of the machine (`proberConnected`, `proberInitialized`) |
| `svt.wp-agent.connection-status` | WPAgent | none yet | an event on every change of the status of the machine (on or off, initialized) |
| `svt.wp-agent.cache` | WPAgent, with each heartbeat | none | a snapshot of the state of the agent. Not in a contract |
| `svt.wp-agent-next.request` | the clients of WPAgentNext: the BFF (module `wp-agent`, replies read by the group `epic-ui.wp-agent-client`) | WPAgentNext (consumer group `svt-wp-agent-next.<machine>`, never commits); only the agent of the named machine answers | requests to the agent of one machine: state, commands, session, setup |
| `svt.wp-agent-next.request.reply` | WPAgentNext | its clients | replies |
| `svt.wp-agent-next.state` | WPAgentNext, after every change and every 5 s (key: the machine name) | the BFF (a new consumer group at every start, `epic-ui.wp-agent-state.<random>`, from the end of the topic) | the state document of a machine and of its agent |
| `svt.test-processing-agent.request` | the clients of the agents of the test setups: the Supervisor (`StartTest` of the next test of a queue, `AbortTest` for a `CancelTests`; replies read by the group `svt-supervisor.agents.<instance id>-client`), the BFF (module `test-processing`: `GetState` and `AbortTest` only, no `StartTest` since #490; replies read by the group `epic-ui.test-processing-client`) and the script `TestProcessingAgent/scripts/run-test.mjs` | TestProcessingAgent (consumer group `svt-test-processing-agent.<setup id>`, never commits); only the agent of the setup named in `data.testSetupId` answers | `GetState`, `StartTest`, `AbortTest` for one test setup |
| `svt.test-processing-agent.request.reply` | TestProcessingAgent | its clients | replies |
| `svt.test-processing-agent.state` | TestProcessingAgent, after every change and every 5 s (key: the setup id) | its clients: the Supervisor (every instance, a new consumer group at every start, `svt-supervisor.agents-state.<instance id>`, from the end of the topic), the BFF (a new consumer group at every start, `epic-ui.test-processing-state.<random>`, from the end of the topic) and the script's `watch` | the state document of a setup: its tools, the test that runs with its progress, the last test |
| `svt.supervisor.request` | the clients of the Supervisor: the script `SVTSupervisor/scripts/supervisor.mjs` and the BFF (module `supervisor`, [#488](https://github.com/SVT-WP2/SVTSW/issues/488), replies read by the group `epic-ui.supervisor-client`) | the Supervisor (the fixed consumer group `svt-supervisor`, never commits; one partition, so only the active instance answers) | `GetState`, `RunTests`, `CancelTests` |
| `svt.supervisor.request.reply` | the Supervisor | its clients | replies: one item per test for `RunTests` and `CancelTests` |
| `svt.supervisor.state` | the active Supervisor, after every change and every 5 s (key: `supervisor`) | the script's `watch` and the BFF (a new consumer group at every start, `epic-ui.supervisor-state.<random>`, from the end of the topic) | the state document of the Supervisor: the DB agent, the waiting tests, and for each setup its agent, its phase, its test, its waiting tests and why its queue waits |
| `svt.test-agent.request` | the TestAgent tools | TestAgent | commands to run tests |
| `svt.test-agent.request.reply` | TestAgent | none outside TestAgent | replies and progress |

Only one DB agent serves an environment: `svt-db-agent-next` and the frozen C++ agent use the same consumer group.
The mock DB agent uses its own group (`epic-ui.fake-db-agent`).

Which DB agent messages each client sends:

| Client | Messages |
|---|---|
| BFF | The messages behind the pages of the UI: wafer types, wafers, ASICs, chips, chip blocks, equipment, wafer probing, test setups, test types, templates, tests, enums |
| WPAgent | `GetAllWaferProbeProjects`, `GetAllWaferProbeMachines`, `GetAllAsics`, `UpdateWpMachineLoadedWafer`, `UpdateWpMachineInstalledProbeCard` |
| WPAgentNext | `GetWpMachineOperatingData` (every 5 s while active); later tickets of [#425](https://github.com/SVT-WP2/SVTSW/issues/425) add the session, setup and alignment messages |
| TestProcessingAgent | `GetAllSvtTestSetups` (its own setup, every 30 s while active), `GetAllUsers` (the user of a `StartTest` or `AbortTest`), `GetSvtTestProcessingData` (a test before it runs), `UpdateSvtTestStart` and `UpdateSvtTestFinish` (the start and the finish of a test) |
| The Supervisor | `QueueSvtTests` (`RunTests`), `FinishQueuedSvtTests` (`CANCELLED` for `CancelTests`, `ERROR` for a test that its agent refuses for good), `GetSvtTestQueue` (the queue, after every change and every 30 s, by the active instance), `GetAllUsers` (the user of a `RunTests` or `CancelTests`) |
| TestAgent | `GetAllAsics`, and three names that the contract does not have: `GetAllChip` (the contract has `GetAllChips`), `ResolveChipName`, `Create<chip name>Test` (the contract has `CreateSvtTest`). It also sends other header names, so the DB agent sends it no reply (§6) |

## 4. Who owns which data

| Data | Owner | How it changes |
|---|---|---|
| Everything in PostgreSQL (schema `main`) | the DB agent | Only through a message of the DB agent contract. The schema is that of [DbAgentNext/docs/database-schema.md](../DbAgentNext/docs/database-schema.md); it changes through a proposal on that page and a migration of the DB agent |
| Wafer types, wafers, chips, equipment, test setups, test types, templates, tests | the DB agent; the UI is the client that creates them | UI → BFF → DB agent |
| The loaded wafer and the installed probe card of a machine, and their histories | the DB agent; WPAgent and the UI are the clients | `UpdateWpMachineLoadedWafer`, `UpdateWpMachineInstalledProbeCard` |
| The values of the enumerations | the DB owner | Added directly in the database; the DB agent returns them with `GetAllEnums` |
| Probe cards with their family types, and the list of block types of a family type | the DB owner | Entered directly in the database; no message writes them |
| Wafer maps | the files of `Configurations/WaferTypeMappings/`; the database has a copy for each wafer type | The copy is written one time, when the wafer type is created |
| The live state of a prober (position of the chuck, open project) | WPAgent | Commands on `svt.wp-agent.request` |
| The queue: the tests that wait for their setup (`queuedAt`, `queuedByUserId` of `SvtTestList`; a test waits while it has `queuedAt`, no start and no result) | the DB agent; the Supervisor is the client that writes it | `QueueSvtTests` on `RunTests`. The DB agent queues only a test that is `PENDING`, and ends in the queue only a test that is `QUEUED` (D13 of #471). The order of a setup is `queuedAt`, then the id |
| The start and the finish of a test (`startedAt`, `finishedAt`, `testResultStatus`, `resultMessage`, `pathToResult` of `SvtTestList`) | the agent of the test setup of the test (TestProcessingAgent), through the DB agent: it alone writes them for a test that it accepted | `UpdateSvtTestStart` when the agent accepts the test, `UpdateSvtTestFinish` when the test has ended. A tool knows no database. The DB agent refuses the start of a test that has a result |
| The result of a test that never started: one that waited and was cancelled (`CANCELLED`), or that its agent refused for good (`ERROR` with the reason of the agent) | the Supervisor, through the DB agent | `FinishQueuedSvtTests`, which ends only a test that still waits: never a test with a start |
| The result files of a test | the computer of its test setup: the results folder of its agent, `<results folder>/test-<testId>` (a volume of the container) | The tool writes them; the database has only the path (`pathToResult`), a path on that computer |
| The live state of a test setup (its tools, the test that runs and its progress) | the agent of the setup | Its state events on `svt.test-processing-agent.state`; nothing of it is stored |
| The live state of the queues (for each setup: its phase, its test, its waiting tests, why its queue waits) | the Supervisor | Its state events on `svt.supervisor.state`; nothing of it is stored: the Supervisor reads it again from the DB and from the agents after a restart |
| Users and their roles | the DB agent (table `SvtUser`); the first Admin is entered by hand ([Environment/README.md](../Environment/README.md#the-first-admin)) | The BFF logs people in against it; the user management in the UI is ticket 396 |

The decisions about the data (what a valid wafer is, when a chip can be created) are rules of the DB agent
([DbAgentNext/docs/domain-model.md](../DbAgentNext/docs/domain-model.md),
[messages.md](../DbAgentNext/docs/messages.md)). What an entity means is in the [domain model](domain-model.md).
The BFF adds the status that the UI shows for a test.

## 5. Where it runs

| Where | What runs | Described in |
|---|---|---|
| **dev** server | `svt-ui` (UI + BFF) on port 8090, `svt-db-agent-next`, Kafka; once the branch of [#425](https://github.com/SVT-WP2/SVTSW/issues/425) is merged, `svt-wp-agent-next-wpsim` (WPAgentNext on the simulator of the tool: it drives no machine); once the branch of [#469](https://github.com/SVT-WP2/SVTSW/issues/469) is merged and an admin has made the Dummy setup in the dev database and switched it on, `svt-test-processing-agent-dummy` (the agent of the Dummy setup: it drives no hardware); once the branch of [#472](https://github.com/SVT-WP2/SVTSW/issues/472) is merged and an admin has seeded the simulated ITS3 setup and switched on its own profile, `svt-test-processing-agent-its3-sim` (the ITS3 tool on its stand-in: no hardware); once the branch of [#471](https://github.com/SVT-WP2/SVTSW/issues/471) is merged and the profile `test-processing` of the Dummy setup is on, `svt-supervisor` | [Environment/README.md](../Environment/README.md), [WPAgentNext/docs/runtime-and-deployment.md](../WPAgentNext/docs/runtime-and-deployment.md), [TestProcessingAgent/docs/runtime-and-deployment.md](../TestProcessingAgent/docs/runtime-and-deployment.md), [SVTSupervisor/docs/runtime-and-deployment.md](../SVTSupervisor/docs/runtime-and-deployment.md) |
| **prod** server | `svt-ui` on port 80, `svt-db-agent-next`, Kafka. No WPAgentNext service is on yet: the block of `svt-wp-agent-next-wpmit` is commented out in both environments. No agent of a test setup and no Supervisor: a commented block of each shows the form | same |
| A developer machine | Kafka (9084/9085), PostgreSQL (5500), and the application services: `svt-db-agent-next`, the UI, WPAgentNext on the simulator (`svt-wp-agent-next-wpsim`), and on request its mock or the agent of a real machine, and the agents of two Dummy test setups (`svt-test-processing-agent-dummy-1`, `-2`) and of the simulated ITS3 setup (`svt-test-processing-agent-its3-sim`) with the Supervisor (`svt-supervisor`). The proofs of concept of WPAgentNext, of TestProcessingAgent and of the Supervisor run here, the first also with the real prober | [Dev/README.md](../Dev/README.md) |
| The prober computer | WPAgent, as a systemd service | [WPAgent/README.md](../WPAgent/README.md) |
| The computer of a real test setup | the agent of that setup (TestProcessingAgent) as a service of systemd, without a container: an instance `svt-test-processing-agent@<setup>` of the unit in `TestProcessingAgent/deploy/`, with the tool of its family in a virtual environment of that computer. The first one is the ITS3 setup ([#501](https://github.com/SVT-WP2/SVTSW/issues/501)) | [TestProcessingAgent/docs/runtime-and-deployment.md](../TestProcessingAgent/docs/runtime-and-deployment.md#on-the-computer-of-a-setup-without-a-container) |

TestAgent and ITS3TestAgent are not in a compose file. The agent of a real test setup runs on the computer next to its
hardware, as a service of that computer ([#500](https://github.com/SVT-WP2/SVTSW/issues/500)): its tool needs the
programs, the devices and the files of the computer. No real setup runs one yet: the first is the ITS3 setup, at its
first run at the bench ([#501](https://github.com/SVT-WP2/SVTSW/issues/501)). The database of dev and prod is not in
the compose stacks: the DB agent gets its connection from the `.env` file of the server.

The browser reaches one container: nginx serves the UI under `/app` and passes `/api/` to the BFF in the same
container. Inside the network, the services reach Kafka as `kafka:9094`. The DB agent has no public port; its
health endpoint (`GET /health`, port 7676) is for the container health check.

## 6. Known gaps

These are facts of the current system, not plans.

- **The local application stack still runs the frozen C++ DB agent.** `svt-db-agent-next` is the DB agent of every
  environment by decision ([record](decisions/2026-11-db-agent-next-only.md#not-done-yet)); the compose files of
  the local stack are not switched yet.

- **TestAgent is not connected to the database.** It sends message names that the DB agent does not serve (§3),
  with the headers `correlationId` and `replyTopic` in place of `kafka_correlationId` and `kafka_replyTopic`, so
  it gets no reply. The topic `svt.test-agent.status` is in the TestAgent contract; the code sends progress to the
  reply topic. The agent of a test setup (TestProcessingAgent) does not use it: it runs the tests itself.
- **The UI runs tests through the Supervisor.** **Run** in the lists of tests (`/svt-tests` and the page of a device)
  puts the test into the queue of its setup (`RunTests`); **Cancel** takes a waiting test out of it (`CancelTests`); a
  waiting test shows its place in the queue and why the queue waits; **Abort** of a running test goes to the agent
  directly ([#490](https://github.com/SVT-WP2/SVTSW/issues/490), Q7). "Run selected" and "Cancel selected" send up to 100
  picked tests with one request, the list of the test setups has a column "Queue", and the details page of a setup shows
  its queue as the DB has it ([#489](https://github.com/SVT-WP2/SVTSW/issues/489), Q6), read again by itself when the
  Supervisor shows a change, with a Cancel per row ([#491](https://github.com/SVT-WP2/SVTSW/issues/491), Q8). The
  Supervisor sends `StartTest` to the agent of the setup, and the agent records the start and the finish
  ([Run an SVT test](flows/run-svt-test.md)). The scripts `SVTSupervisor/scripts/supervisor.mjs` (queue, cancel) and
  `TestProcessingAgent/scripts/run-test.mjs` (a direct start, next to the queue) do the same from a shell. Two
  families have a tool: Dummy, and ITS3 ([#472](https://github.com/SVT-WP2/SVTSW/issues/472)); the Dummy setups and
  the simulated ITS3 setup (the ITS3 tool on its stand-in) have an agent, a real ITS3 setup has none yet; a test type
  without `family` and `familyTestType` cannot be run (its test ends with `ERROR` when its turn comes; the UI sets
  them: the form of a new test type, and "Edit family" on the page of a test type).
- **Without a Supervisor nothing starts.** While the Supervisor does not run, Run and Cancel answer `503` and the pages
  say so; the tests in the queues wait, and Abort of a running test still works.
- **The Supervisor does not move a prober.** A setup on a wafer prober would need the chuck at the right die before
  each test; that is the next feature (the prober loop of #471, "Not in this feature").
- **What `pathToResult` means outside the computer of a setup is open**: it is a path inside the container of its
  agent, and the files stay in the volume of that service.
- **The users are checked by the UI, by the new agents and by the Supervisor only.** The BFF needs a session on every
  route and sends the header `svt_userId` with each request of a logged-in user; WPAgentNext and the agent of a test
  setup check the user and the role of the header (`StartTest` and `AbortTest` need the role `User`), and so does the
  Supervisor (`RunTests` and `CancelTests` need the role `User`). WPAgent and TestAgent do not send the header, and
  WPAgent keeps its own list of names ([decision](decisions/2026-11-users-and-roles.md)). The start and the finish of a
  test record no user; a queued test records who queued it (`queuedByUserId`). The UI is served over plain HTTP, so a
  password crosses the network unencrypted.
- **The BFF has two endpoints that are not backed by the DB agent**: `/api/tcp` opens a TCP connection to an
  address that the caller gives, and the WebSocket `/ws/iv-mnt` is a stub.
