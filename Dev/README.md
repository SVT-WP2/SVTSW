# SVTSW - Local Development Environment

SVTSW is a **monorepo**: each team owns a top-level folder, and each folder is a
service (`UI`, `DbAgent`, `WPAgent`, ...). To test your service you bring the rest
of the stack up locally - Kafka, an (optional) database, and the other services -
all on a shared Docker network.

## Prerequisites

- [Docker Desktop](https://docs.docker.com/desktop/) (includes Docker Compose v2).
- Nothing else. Images are built from each team's folder on first run.

## The files

| File | What it gives you | Required? |
| --- | --- | --- |
| `docker-compose.kafka-local.yml` | Kafka broker + Kafka UI. **Creates the shared `svt-network--local` network** that everything else attaches to. | **Yes - start it first.** |
| `docker-compose.postgres.yml` | A Postgres 17 database in a container. | Optional - only if you do **not** have Postgres installed natively. |
| `docker-compose.swtsw.yml` | The application services (`svt-db-agent-next`, `svt-ui`, the WP agents, the agents of the test setups, the Supervisor, ...), built from each team's folder. Reads its DB connection from `.env`. | Yes |
| `.env.example` | Template for the variables (DB host/password, ports). Copy to `.env`. | Yes (copy once) |
| `docker-compose.e2e.yml` | The Kafka broker of the epic-measure-api e2e suite (localhost:9185, own compose project `svt-e2e`, no network of its own to share). See `UI/apps/epic-measure-api/test-e2e/README.md`. | Only for that suite |

There is **no separate native-DB compose file** - switching between a containerised
and a native Postgres is one variable in `.env`.

> **Why Kafka first?** `docker-compose.kafka-local.yml` *owns* the
> `svt-network--local` network; the other files join it as `external`. If you start
> them before Kafka you'll get `network svt-network--local not found`.

## One-time setup

```powershell
cd Dev
Copy-Item .env.example .env
```

The defaults in `.env` already target the containerised Postgres. One value has no default: set
`SVT_UI_AUTH_SECRET` (the key of the UI sessions) in `.env`, or compose refuses every service of
`docker-compose.swtsw.yml`. Make a value of your own, at least 32 random characters:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

Apart from that, **Setup A** needs no change.

## Two database setups

Both setups share the same `docker-compose.swtsw.yml`; only `.env` differs.

- **Setup A - Containerised Postgres.** Keep the `.env` defaults
  (`DB_HOST=postgres-db--local`). Run `docker-compose.postgres.yml` for the database.
- **Setup B - Native Postgres.** Edit `.env`:

  ```dotenv
  DB_HOST=host.docker.internal
  DB_PASS=<your native Postgres password>
  ```

  Then **skip** `docker-compose.postgres.yml`.

## Quick start

All commands assume you are in this folder (`cd Dev`).

### Setup A - containerised Postgres

```powershell
# 1) Kafka + Kafka UI (required, first - creates the network)
docker compose -f docker-compose.kafka-local.yml up -d

# 2) Postgres (optional infra)
docker compose -f docker-compose.postgres.yml up -d

# 3) Application services (build from source on first run)
docker compose -f docker-compose.swtsw.yml up -d --build
```

### Setup B - native Postgres

```powershell
# (after editing .env: DB_HOST=host.docker.internal, DB_PASS=...)

# 1) Kafka (required, first)
docker compose -f docker-compose.kafka-local.yml up -d

# 2) Application services - they pick up DB_HOST/DB_PASS from .env
docker compose -f docker-compose.swtsw.yml up -d --build
```

## Working on one service natively

The common case: you're developing **one** service (say the UI) and want everything
else running in Docker.

**Don't copy the compose file to delete a service.** Compose lets you start a
subset directly - either name the services you want, or start everything and stop
the one you'll run yourself:

```powershell
# Option 1 - start only the services you want (everything except the UI):
docker compose -f docker-compose.swtsw.yml up -d --build svt-db-agent-next

# Option 2 - start everything, then stop the one you'll run locally:
docker compose -f docker-compose.swtsw.yml up -d --build
docker compose -f docker-compose.swtsw.yml stop svt-ui
```

Then run your own service from its folder with its dev tooling, pointing it at the
host-exposed ports (see below) - e.g. Kafka on `localhost:9085`, the containerised
Postgres on `localhost:5500`.

## Ports & addresses

| Service | From other containers | From your host / a native service |
| --- | --- | --- |
| Kafka | `kafka:9084` (INSIDE) | `localhost:9085` (TUNNEL) |
| Kafka UI | - | http://localhost:8087 |
| Postgres (container) | `postgres-db--local:5432` | `localhost:5500` |
| Postgres (native) | `host.docker.internal:5432` | `localhost:5432` |
| UI | `svt-ui:7575` | http://localhost:7575 |
| DB agent (`svt-db-agent-next`) | `GET /health` on `svt-db-agent-next:7676` | - |
| WP agents (`svt-wp-agent-next-*`) | `GET /health` on port 7686 of each | - |
| Agents of the test setups (`svt-test-processing-agent-dummy-1`, `-2`, `-its3-sim`) | `GET /health` on port 7696 of each | http://127.0.0.1:7701/health, http://127.0.0.1:7702/health, http://127.0.0.1:7704/health (this computer only) |
| Supervisor (`svt-supervisor`) | `GET /health` on `svt-supervisor:7698` | http://127.0.0.1:7703/health (this computer only) |

Containerised Postgres defaults: database `svt_sw_db`, user `postgres`, password
`postgres` (all driven by `.env`).

## Large Kafka messages

Kafka caps a single message at **1 MB** by default, which list replies (wafers,
chips, ...) exceed - the producer then fails with:

> The request included a message larger than the max message size the server will accept

The local broker is configured for **50 MiB** instead, via `KAFKA_MAX_MESSAGE_BYTES`
in `.env`. Change the value there and recreate the broker:

```powershell
docker compose -f docker-compose.kafka-local.yml up -d --force-recreate kafka
```

Topics that were auto-created without an explicit override inherit the broker
default, so they pick up the new limit on restart. To check one - or to fix a
topic that *does* carry an override:

```powershell
docker exec svt.kafka-broker--local kafka-configs --bootstrap-server localhost:9084 --entity-type topics --entity-name svt.db-agent.request.reply --describe
```

```powershell
docker exec svt.kafka-broker--local kafka-configs --bootstrap-server localhost:9084 --entity-type topics --entity-name svt.db-agent.request.reply --alter --add-config max.message.bytes=52428800
```

Client-side limits live with the services: the UI's `epic-db-agent` gzips its
replies and both Nest apps raise their consumer fetch sizes in `src/main.ts`.

The deployed brokers in [`../Environment/Dev`](../Environment/Dev) and
[`../Environment/Prod`](../Environment/Prod) carry the same 50 MiB settings,
hardcoded (they have no `.env` - the compose file is copied to the host on its
own). Change the limit here and you must change it there too.

## The WP agent on the simulator

The whole chain of the new WP agent on one computer: the UI and its BFF, the DB agent, WPAgentNext
([`../WPAgentNext/`](../WPAgentNext/README.md)) and the WP tool on its simulator. Nothing here drives a machine.
How the agent runs in a container: [WPAgentNext/docs/runtime-and-deployment.md](../WPAgentNext/docs/runtime-and-deployment.md).

You need Docker and Node 22 (for steps 2 and 4), and the one-time setup above (`.env` with `SVT_UI_AUTH_SECRET`). All
commands run from `Dev/` unless a step says otherwise.

**1. The broker and PostgreSQL.**

```powershell
docker compose -f docker-compose.kafka-local.yml up -d
```

```powershell
docker compose -f docker-compose.postgres.yml up -d
```

**2. The example data.** It drops and re-creates the database `svt_sw_db` (the one of `DbAgentNext/.env.development`)
from the dump that the script names ([db-example/README.md](db-example/README.md)): everything in that database is
replaced. It has wafers and probe cards (probe cards cannot be created through the UI), and the machine record `WPMIT`.

```powershell
cd ..\DbAgentNext
npm ci
npm run db:restore
cd ..\Dev
```

**3. The DB agent.** In a container (it applies its migrations at its start):

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-db-agent-next
```

Or natively, from `DbAgentNext/`: `npm start`. Not both: two DB agents on one broker both answer every request.

**4. The first Admin.** The database has no user yet. Make the hash of a password of your own (it asks twice and shows
nothing), then insert the user by hand ([Environment/README.md](../Environment/README.md#the-first-admin), "The
first Admin", has the rules: the login in lower case, no `id`):

```powershell
cd ..\UI
npm ci
npm run auth:hash-password
cd ..\Dev
```

```powershell
docker exec -it postgres-db--local psql -U postgres -d svt_sw_db
```

```sql
INSERT INTO main."SvtUser" ("login", "name", "role", "passwordHash") VALUES ('admin.local', 'Local Admin', 'Admin', '<the hash>');
```

The other users and the machine record `WPSIM` are made on the admin pages of the UI, in step 6.

**5. The new agent**, with the tool on its simulator, for the machine name `WPSIM`:

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-wp-agent-next-wpsim
```

```powershell
docker logs -f svt.wp-agent-next-wpsim
```

The log says `This instance serves WPSIM now` and `The tool runs: wp-tool ...`. Its state events are on the topic
`svt.wp-agent-next.state` (the Kafka UI, <http://localhost:8087>), every 5 s; until the record `WPSIM` exists, the
state says that the machine has no record. Or natively, from `WPAgentNext/`: `npm start` (machine `WPSIM`, the
simulator; it needs Python 3.12 and the tool, see [WPAgentNext/README.md](../WPAgentNext/README.md#the-tool-on-a-laptop)).
Not both: the second one waits as standby.

**6. The BFF and the UI.**

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-ui
```

Open <http://localhost:7575/app> (or, natively from `UI/`, `npm run start::api` and `npm run start::ui`:
<http://localhost:7755/app>) and log in as the first Admin. Then:

- **Admin → Users → New user**: one user each with the roles `User`, `Expert` and `Developer` (made-up names; a
  password of 8 to 128 characters).
- **Admin → General → WP Machines → Create New**: name `WPSIM`, any serial number, host name `simulator`, port
  `35555` (any port from 1 to 65535: the simulator connects to nothing), any location, connection type, software and
  vendor.
- **WPM**, then the arrow of `WPSIM`: the page of the machine (`/app/wp-machines/details/<id>`). Within 5 s it says
  `agent online`, `SIMULATOR` and the version of the tool; **Take control**, then **Connect**.

The quickest way to give the page an agent without the tool is the mock agent (no tool, no prober; it reads and
writes nothing in the database): it serves the machine `WPMIT` of the example data (record 1), or the name and id
of `WP_AGENT_NEXT_MOCK_MACHINE` and `WP_AGENT_NEXT_MOCK_MACHINE_ID` in `.env`. Never start it with the name of a real
agent on this broker (A22): the two share the consumer group of that name, so one of them answers and the other waits
as standby, and the page may show the mock while you think it shows the machine.

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-wp-agent-next-mock
```

**7. The test commands of the tool** (`_Wait`, `_Sim`, ...). Set `WP_AGENT_NEXT_TOOL_TESTING=true` in `.env` and
recreate the agent (`docker compose -f docker-compose.swtsw.yml up -d svt-wp-agent-next-wpsim`); natively:
`$env:SVT_WP_AGENT_NEXT_TOOL_TESTING = 'true'` before `npm start`. The command list then has them (role
`Developer`). `_Wait { seconds }` is a command that takes that long (the `202` of the BFF after 20 s); `_Sim` plays
the machine: `action` `dropConnection` (the machine is lost), `failNext` with `method` (the next call of that method
of the SENTIO driver fails), `delay` with `method` and `seconds` (a slow machine), `restore`
([WPTool/docs/development.md](../WPTool/docs/development.md)). For this local stack only:
`SVT_WP_AGENT_NEXT_TOOL_TESTING` is never set in `Environment/`.

**8. Values that work on the simulator**, with the example data, in this order, inside your session (Take control) as
the `Developer`. On the page of the machine, or as messages on `svt.wp-agent-next.request`
([the contract](../Documentation/Kafka/svt.wp-agent-next.kafka.yaml)) with the header `svt_userId`:

| Step | Message or command | Values |
|---|---|---|
| The wafer | `SetLoadedWafer` | `waferId` 4 (`HS02695-17B4`), `orientation` `West` |
| The probe card | `SetInstalledProbeCard` | `probeCardId` 2 (`MOSAIX_LEC`), `orientation` `West` |
| Connect | `Initialize` | none: the agent takes the address from the record |
| | `MoveChuckSeparation` | none |
| Open the project | `OpenProject` | `projectName` `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW` (the agent adds the two orientations of the record: West fits `NotchW_ArrowW`) |
| Align | `InitProbing` | `projectName` `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW`, `alignmentProject` `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` |
| A die | `MoveChuckRowColumn` | `label` `SEG1` with `projectName` `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW` (col 0, row 1), or `col` 0, `row` -1 |
| | `RunPTPA`, `MoveChuckWide`, `MoveChuckContact`, `MoveChuckSeparation` | none |

A project whose name does not fit the orientations (`..._NotchE_ArrowE` with `West`) is refused with `400 Wafer
orientation mismatch: ...` before anything moves. A move to a die is refused until `InitProbing` aligned the wafer.

**9. Ending the tool process** (a crash of the tool: the agent starts it again within a second and says so; the
machine counts as not connected, and a person connects again):

```powershell
docker exec svt.wp-agent-next-wpsim pkill -KILL -f "wptool serve"
```

```powershell
docker exec svt.wp-agent-next-wpsim ps -eo pid,ppid,pgid,user,args
```

With the agent of `npm start` on Windows, end the tool's `python.exe`:

```powershell
Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object CommandLine -match 'wptool serve' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

**The stop.** `docker compose -f docker-compose.swtsw.yml stop svt-wp-agent-next-wpsim` gives the agent 45 s: it
closes the open session (`AgentRestart`), lets the tool give the machine back and ends it (`The tool ended (exit code
0)` in `docker logs`). On the simulator this takes about 10 s. A container started by hand is stopped with
`docker stop -t 45 <container>`.

## The WP agent with a real machine

For the PoC run ([#438](https://github.com/SVT-WP2/SVTSW/issues/438)): the same chain on a computer that reaches the
prober, with the tool connected to the real machine (`SVT_WP_AGENT_NEXT_TOOL_MOCK=false`). Nothing is deployed, and no
shared environment changes: the records of dev and prod stay as the old agent needs them.

1. **One agent per machine.** Stop every other program that drives the machine first: the old WPAgent (its system
   service and every listener), an agent of the machine on the servers, and on this broker the mock if it serves the
   same name (`docker compose -f docker-compose.swtsw.yml stop svt-wp-agent-next-mock`). The agent's check for the old
   WPAgent sees the heartbeats of this broker only.
2. **The record, in the local database only.** On the admin page of the local UI (Admin → General → WP Machines),
   give the machine record (for example `WPMIT` of the example data) the real host name and port of the prober. The
   agent uses `hostName` exactly as the record has it: the old system service adds a prefix to the value of its
   record, the new agent does not, so the record holds the full host name. Type the real host name into the local
   database only: never into a file, a ticket, a commit, a log or a screenshot that you post (the repository is
   public; write `192.0.2.10` instead).
3. **The name must resolve, and the machine must answer, where the agent runs.** Check from this computer, without the
   tool and without sending anything to SENTIO (a TCP connect that is closed at once, as the tool's own check):

   ```powershell
   Test-NetConnection -ComputerName <host name> -Port <port>
   ```

   `TcpTestSucceeded : True` is the answer. Without PowerShell: `nc -z -w 2 <host name> <port>`.
4. **The agent** of that machine (the name of its record in `WP_AGENT_NEXT_MACHINE` of `.env`, default `WPMIT`):

   ```powershell
   docker compose -f docker-compose.swtsw.yml up -d --build svt-wp-agent-next-machine
   ```

   Then the same checks from inside its container (the container resolves names through Docker; a VPN of this
   computer may not reach it):

   ```powershell
   docker exec svt.wp-agent-next-machine getent hosts <host name>
   ```

   ```powershell
   docker exec svt.wp-agent-next-machine python3 -c "import socket; socket.create_connection(('<host name>', <port>), timeout=2).close(); print('the machine answers')"
   ```

   If the computer reaches the machine and the container does not, run the agent natively instead, from
   `WPAgentNext/` (Python 3.12 and the tool installed, [WPAgentNext/README.md](../WPAgentNext/README.md#the-tool-on-a-laptop)):

   ```powershell
   $env:SVT_WP_AGENT_NEXT_MACHINE_NAME = 'WPMIT'; $env:SVT_WP_AGENT_NEXT_TOOL_MOCK = 'false'; npm start
   ```

   `SVT_WP_AGENT_NEXT_TOOL_TESTING` stays off with a real machine.
5. **The page** of that machine: Take control, Connect (`Initialize` reads the record and connects to it), and the
   steps of step 8 above with the projects and dies of the run.
6. **At the end**: Release, then stop the agent so that the tool gives the machine back:
   `docker compose -f docker-compose.swtsw.yml stop svt-wp-agent-next-machine` (or Ctrl+C of `npm start`). Then the
   old WPAgent may run again.

## The agents of the test setups

The agent of a test setup ([`../TestProcessingAgent/`](../TestProcessingAgent/README.md)) runs the tests of one setup
through the test tool of their family. The stack has two of them for two Dummy setups of your database (the Dummy
tool simulates the measurements: nothing is connected), `svt-test-processing-agent-dummy-1` and `-dummy-2`, and one for
the simulated ITS3 setup (below): one image with the agent, the Dummy tool and the ITS3 tool. The two Dummy agents are
in the profile `test-processing`, the ITS3 one in a profile of its own: a plain `up` leaves them out, and the stack
starts without them. **The whole way, with the scripts that make the setups and start a test without the UI, is
in [TestProcessingAgent/docs/runtime-and-deployment.md](../TestProcessingAgent/docs/runtime-and-deployment.md#two-dummy-setups-on-a-developer-computer).**
In short, after steps 1 to 4 of "The WP agent on the simulator" (the DB agent built from your working copy: the agents
need migration 9, the Supervisor below migration 10):

```powershell
cd ..\TestProcessingAgent
npm ci
node scripts/seed-dummy.mjs --setups 2
cd ..\Dev
```

It prints `SVT_TEST_SETUP_ID_DUMMY_1=<id>` and `SVT_TEST_SETUP_ID_DUMMY_2=<id>`: put both lines into `.env`. Then:

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-test-processing-agent-dummy-1 svt-test-processing-agent-dummy-2
```

Each agent has its own volume for the files of its tests (`svt-test-results-dummy-1--local`, `-2--local`), its own
health port on 127.0.0.1 (7701, 7702), and 90 s to stop: on a stop it aborts the test that runs and records it. Start a test with
`node scripts/run-test.mjs start --setup <id> --test <id> --user <id>` (from `TestProcessingAgent/`) and follow it with
`node scripts/run-test.mjs watch --setup <id>`, or on the topic `svt.test-processing-agent.state` of the Kafka UI.

**The Supervisor** ([`../SVTSupervisor/`](../SVTSupervisor/README.md)) decides when each test runs: it keeps one queue
per test setup in the database and starts the next test of a setup when its agent is free. The service
`svt-supervisor` is in the profile `test-processing` too, needs no id, and starts in any order with the DB agent and
the agents. **The whole way, with the script that queues and cancels tests without the UI, is in
[SVTSupervisor/docs/runtime-and-deployment.md](../SVTSupervisor/docs/runtime-and-deployment.md#two-dummy-setups-and-the-supervisor-on-a-developer-computer).**
In short:

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-supervisor
cd ..\TestProcessingAgent
node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user <id>
cd ..\SVTSupervisor
npm ci
node scripts/supervisor.mjs run --tests <id,id,...> --user <id>
cd ..\Dev
```

`seed-dummy.mjs --create-test` makes new tests and lists their ids; queue those of `Sweep 10 to 100 V` and `Self check`
(not `Sweep that hangs`: it holds its setup for an hour). Follow the queues with `node scripts/supervisor.mjs watch`
(from `SVTSupervisor/`), cancel with `node scripts/supervisor.mjs cancel --tests <id,id,...> --user <id>`. Its health
port is 127.0.0.1:7703, and it has 30 s to stop. Run one Supervisor on the broker: a second one (`npm start` in
`SVTSupervisor/` next to the service) waits as standby. The UI uses the Supervisor (#490): its **Run** and **Cancel**
of a test go to it through the BFF, and only **Abort** of a running test goes to the agent directly.

**The simulated ITS3 setup** (#499): `svt-test-processing-agent-its3-sim`, the same image with the ITS3 tool on the
stand-in tree that the tool brings (`its3tool --mock`): every test that the ITS3 script runs today, with no hardware.
It is in a **profile of its own, `test-processing-its3-sim`**: a stack with the profile `test-processing` starts as
before, without it. **The whole way is in the section
[A simulated ITS3 setup](../TestProcessingAgent/docs/runtime-and-deployment.md#a-simulated-its3-setup) of the runtime
page of the agent.**
In short (an ASIC of the DUT type `MOSAIX` or `BABYMOSAIX` of your database for the tests):

```powershell
cd ..\TestProcessingAgent
node scripts/seed-its3.mjs --with-standin-cases --create-test Asic:<id> --user <id>
cd ..\Dev
```

It prints `SVT_TEST_SETUP_ID_ITS3_SIM=<id>`: put the line into `.env`. Then:

```powershell
docker compose -f docker-compose.swtsw.yml up -d --build svt-test-processing-agent-its3-sim
```

Its health port is 127.0.0.1:7704, its volume `svt-test-results-its3-sim--local`, and it has 260 s to stop (the ITS3
tool may take 180 s to end a test after an abort). Queue the tests that the seed made with the Supervisor, or run them
from the UI.

## Stopping & cleanup

Tear down in reverse order (apps and DB first, Kafka last, since Kafka owns the
network):

```powershell
docker compose -f docker-compose.swtsw.yml --profile mock --profile real-machine --profile test-processing `
  --profile test-processing-its3-sim down
docker compose -f docker-compose.postgres.yml down
docker compose -f docker-compose.kafka-local.yml down

# add -v to also delete the volumes (wipes Kafka + Postgres data):
docker compose -f docker-compose.kafka-local.yml down -v
```

The `--profile` options make `down` remove the containers of the mock, of the real-machine agent, of the agents of
the test setups (the simulated ITS3 setup has a profile of its own) and of the Supervisor too: a plain `down` leaves the
container of a service that is behind a profile. `down` stops each WP agent with its 45 s, so the tool gives the machine
back, and each agent of a test setup with its 90 s (260 s for the simulated ITS3 setup). The volumes of the results
stay; `docker volume rm svt-test-results-dummy-1--local svt-test-results-dummy-2--local
svt-test-results-its3-sim--local` deletes them.

## Adding your service to the stack

Each team adds its service to `docker-compose.swtsw.yml` following the existing
pattern: a `build.context` pointing at your folder (e.g. `../WPAgent`), attachment
to `svt-network--local`, and the env vars your service needs. `svt-db-agent-next`,
`svt-ui`, `wp-agent` (the old WPAgent), the services of WPAgentNext, the agents of the
test setups (two Dummy setups, the simulated ITS3 setup) and the Supervisor are wired up
today. The C++ DB agent (`DbAgent/`, frozen) is not started here any more.
