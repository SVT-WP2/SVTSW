# TestProcessingAgent: runtime and deployment

How the agent of a test setup runs as a service: the image, its variables, the compose services, the results folder
and its volume, the two scripts for a person without the UI, the stop, a test whose setup is left in an unknown state,
and how to add an instance for a new setup. What the agent does inside is in [architecture.md](architecture.md), what
it does for each message in [messages.md](messages.md), its variables in the [README](../README.md#configuration). The
environments are described in [Environment/README.md](../../Environment/README.md), the local stack in
[Dev/README.md](../../Dev/README.md).

In short: **one image, `svt-test-processing-agent`, with the agent and the Dummy tool; one compose service per test
setup, `svt-test-processing-agent-<setup>`, with the id of its setup and a volume of its own for the files of its
tests.** The agent knows its setup only by the id (`SvtTestSetup.id`); `<setup>` is a short name that a person chose
for the service.

## Where it runs

| Where | Services | Setups |
|---|---|---|
| A developer's computer, the local stack ([Dev/README.md](../../Dev/README.md)) | `svt-test-processing-agent-dummy-1` and `-dummy-2` (built from the working copy), on request: profile `test-processing` | two Dummy setups of the local database, by their ids in `Dev/.env` |
| The dev server | `svt-test-processing-agent-dummy` (image `ghcr.io/svt-wp2/svt-test-processing-agent`), off until an admin switches it on in the server's `.env` | one Dummy setup of the dev database |
| The prod server | none: a commented block shows the form | |

The services of the servers run once this feature is merged into `master`: the workflows publish and deploy from
`master` only. Until then the agent runs on the local stack.

## The image

`TestProcessingAgent/Dockerfile`, built from the repository root:

```bash
docker build -f TestProcessingAgent/Dockerfile -t svt-test-processing-agent .
```

- **Two runtimes in step**, as the image of WPAgentNext ([its page](../../WPAgentNext/docs/runtime-and-deployment.md#the-image)):
  the runtime stage is `python:3.12-slim-bookworm` with the `node` program copied from `node:22-bookworm-slim` (both
  Debian 12). The image has `node`, not `npm`: the runtime packages come from the build stage (`npm ci --omit=dev` of
  the app's own lockfile). The agent is `/app/main.js`, the bundle of `npm run build`.
- **The tools**: `pip install "./Shared/svt-tool-kit[json5]" ./TestTools/Dummy`, from the repository (not from PyPI,
  not editable). The program `dummytool` is on the `PATH` (`/usr/local/bin/dummytool`). The extra `json5` lets the tool
  read a configuration that the database keeps as JSON5.
- **The build context** is an allow-list (`Dockerfile.dockerignore`): `TestProcessingAgent/` without its tests, docs and
  scripts, `Shared/svt-ts-types/`, and of the kit and the Dummy tool only `pyproject.toml`, `README.md` and the package
  folder, so that a venv, a log or the `out/` folder of a developer never reaches a layer of the image. No `.env*` file
  is in the image.
- **An init process**: `tini` is PID 1 (`ENTRYPOINT ["/usr/bin/tini", "--"]`), and `CMD ["node", "main.js"]`. `tini`
  passes `SIGTERM` on to `node`, which is what aborts a running test and records it (no `npm` and no shell in between),
  and reaps a tool that ended. A tool leads a process group of its own.
- **Not root**: the user `svt`, uid and gid 10001. `/app` cannot be written by it.
- **The results folder** `/var/lib/svt-test-results`, owned by `svt` (mode 750), declared as a `VOLUME`.
  `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` points to it.
- **Defaults in the image**: `NODE_ENV=production`, `SVT_TEST_PROCESSING_AGENT_HTTP_PORT=7696`,
  `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=/var/lib/svt-test-results`, `SVT_TEST_PROCESSING_AGENT_TOOLS={"Dummy":
  ["dummytool"]}`. `ARG APP_VERSION` becomes `agent.version` of the state; the workflows pass the short commit id or
  the release version, the local stack `local`.
- **The health check**: `GET /health` with `node -e` and `fetch`, every 10 s after a start period of 30 s; three
  failures make the container `unhealthy` ([below](#the-health-check)).
- `procps`: `ps` and `pkill`, for a person who looks into the container.
- About 460 MB.

A container needs only the setup and the broker, a volume for its results, and 90 s to stop (`--stop-timeout 90`: a
plain `docker stop` gives 10 s, and would kill an agent that still ends a test and records it; [The stop](#the-stop)):

```bash
docker run --rm --stop-timeout 90 --network svt-network--local -e SVT_TEST_PROCESSING_AGENT_SETUP_ID=1 -e SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER=kafka:9084 -v svt-test-results-try:/var/lib/svt-test-results svt-test-processing-agent
```

Two checks of an image without a broker:

```bash
docker run --rm svt-test-processing-agent dummytool describe
docker run --rm svt-test-processing-agent sh -c 'id; touch "$SVT_TEST_PROCESSING_AGENT_RESULTS_DIR/probe" && ls -la "$SVT_TEST_PROCESSING_AGENT_RESULTS_DIR"'
```

The first prints the families and test types of the tool (`"family": "Dummy"`, `"profiles": ["test/0.1"]`,
`SelfCheck`, `VoltageSweep`); the second shows `uid=10001(svt)` and the file `probe` of `svt`.

### Another family

The image holds the Dummy tool only. The tool of another family gets into an image in one of two ways; this is a
note, not a mechanism that exists today:

- **An image of its own, built from this one**: `FROM ghcr.io/svt-wp2/svt-test-processing-agent:<version>`, then
  `USER root`, `pip install` of the tool from its folder (the kit is there already), `USER svt`, and
  `ENV SVT_TEST_PROCESSING_AGENT_TOOLS={"<Family>": ["<its program>"]}` (or the service sets it). Its context is an
  allow-list as this one is. This is the way for a tool with heavy dependencies or drivers of instruments.
- **A line here**: add the tool's folder to the `pip install` line of this Dockerfile and to its allow-list, and its
  family to `SVT_TEST_PROCESSING_AGENT_TOOLS`. Every setup then carries every tool.

The services of the setups of that family then use that image. One agent can run several families: the variable maps
each family to its tool.

## The variables

The variables of the agent are in the [README](../README.md#configuration). A service sets these:

| Variable | Local stack (`Dev/docker-compose.swtsw.yml`) | Dev server |
|---|---|---|
| `SVT_TEST_PROCESSING_AGENT_SETUP_ID` | `SVT_TEST_SETUP_ID_DUMMY_1` and `_2` of `Dev/.env` | `SVT_TEST_SETUP_ID_DUMMY` of the server's `.env` |
| `SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER` | `kafka:9084` | `${SVT_KAFKA_HOST}:${SVT_KAFKA_PORT}` of the server's `.env` (`kafka:9094`) |
| `SVT_TEST_PROCESSING_AGENT_TOOLS` | `{"Dummy": ["dummytool"]}` | the same |
| `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` | `/var/lib/svt-test-results`, the volume of the service | the same |
| `SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY` | `TEST_PROCESSING_AGENT_LOG_VERBOSITY` of `Dev/.env`, default `STANDARD` | `SVT_TEST_PROCESSING_AGENT_LOG_VERBOSITY` of `.env`, default `STANDARD` |
| `APP_VERSION` | `local` (a build argument) | the version of the image (`versions.env`) |
| `NODE_ENV` | `production` | `production` |

Without its setup id a service ends its start at once with a message that names `SVT_TEST_PROCESSING_AGENT_SETUP_ID`:
that is why the services are in a profile and start only when a person switches them on.

The DB agent of the stack must have migration 9 (#473): it brings the family of a test type, the result message and
`GetSvtTestProcessingData`. It applies its migrations at its start, so rebuild its image (`up -d --build
svt-db-agent-next`) after you pull this branch.

## The results folder and its volume

The agent keeps the files of the tests of its setup in `/var/lib/svt-test-results` (D11, D14 of #469):

| Path | What |
|---|---|
| `test-<testId>/` | the output folder of a test: the working directory of the tool, and what the tool writes (the Dummy tool: `instruments.log`, `sweep.csv`, `result.json`). It is `pathToResult` of the test in the DB |
| `current.json` | the note of the test that holds the setup, from its start until its finish is in the DB. A restarted agent reads it and records the finish of the test that it left |
| `current.broken-<time>.json` | a `current.json` that the agent could not read at its start (logged at error level) |

- **One volume per setup, never shared.** Two agents that share a folder would read each other's `current.json`. Each
  service of the compose files has a named volume of its own: `svt-test-results-dummy-1--local`,
  `svt-test-results-dummy-2--local`, `svt-test-results-dummy--dev`. At its first use a named volume takes the owner
  and the mode of the folder of the image.
- **It outlives the container.** A deploy, `docker compose up -d --force-recreate` and a crash keep the files and
  `current.json`. `docker volume rm` deletes them; never remove the volume of a service while it is stopped with a
  test in `current.json`: that test then never gets its finish.
- **`pathToResult` is a path inside the container** (`/var/lib/svt-test-results/test-12`). What the path means outside
  the computer of the setup is an open point of #469. To read the files:

  ```bash
  docker exec svt.test-processing-agent-dummy-1 ls -la /var/lib/svt-test-results/test-12
  docker cp svt.test-processing-agent-dummy-1:/var/lib/svt-test-results/test-12 ./test-12
  ```

  On Linux the volume is also a folder of the host (`docker volume inspect svt-test-results-dummy-1--local`, its
  `Mountpoint`, readable by root).

## The services

One compose service per test setup, `svt-test-processing-agent-<setup>`, container
`svt.test-processing-agent-<setup>` on the local stack and `svt.test-processing-agent-<setup>--<env>` on a server,
version line `SVT_TEST_PROCESSING_AGENT_<SETUP>_VERSION` in `versions.env` (the name that
`Environment/deploy-service.sh` makes from the service name). Each block has:

- the profile `test-processing`: a stack without the setup ids still starts, and `docker compose up` leaves the agents
  out until a person names them or switches the profile on;
- `restart: unless-stopped`: a crash starts the agent again at once (a `docker stop` or `docker kill` by a person does
  not);
- `stop_grace_period: 90s` ([The stop](#the-stop));
- its own volume for `/var/lib/svt-test-results`;
- on the local stack its own port for `GET /health` on this computer, published on `127.0.0.1` only (not on the network
  of the computer): <http://127.0.0.1:7701/health> (dummy-1) and <http://127.0.0.1:7702/health> (dummy-2). On the dev
  server the port is not published (the health check of the image runs inside).

The local stack has two Dummy setups, from the same image. The dev server has one, `svt-test-processing-agent-dummy`:
it runs once an admin has made the setup in the dev database and switched the service on in the server's `.env`
([Environment/README.md](../../Environment/README.md#testprocessingagent-one-service-per-test-setup)). Prod has a
commented block only.

## Two Dummy setups on a developer computer

The whole way, from nothing to a test with its record, on the local stack. You need Docker, Node 22, and a clone of the
repository. All commands start in the folder `Dev/` of the repository unless a step says otherwise; on Windows they
are the same in PowerShell.

**1. The stack.** Follow [Dev/README.md](../../Dev/README.md): the one-time setup (`Dev/.env` from `.env.example`, with
`SVT_UI_AUTH_SECRET`), then the steps of "The WP agent on the simulator" that you need here:

- step 1, the broker and PostgreSQL;
- step 2, the example data (optional: it replaces the database `svt_sw_db`, and gives you wafers with ASICs to test);
- step 3, the DB agent, built from your working copy so that it has migration 9:
  `docker compose -f docker-compose.swtsw.yml up -d --build svt-db-agent-next`;
- step 4, the first Admin. `StartTest` and `AbortTest` need a user with the role `User` or above in the header
  `svt_userId`: the Admin will do, or a user that the Admin makes in the UI. You need its id (`select id, login from
  main."SvtUser"`).

**2. The setups and the test types.** From `TestProcessingAgent/`:

```bash
cd ../TestProcessingAgent
npm ci
node scripts/seed-dummy.mjs --setups 2
```

It prints what it made (or found) and the ids:

```text
Test setups:
  1  "Dummy bench 1"  created: configuration 1, location CERN
  2  "Dummy bench 2"  created: configuration 2, location CERN
Test types (each configuration with a template for the DUT type MOSAIX):
  1  "Dummy voltage sweep" (Dummy VoltageSweep)  created
       configuration 1  "Sweep 10 to 100 V"  created, template 1 created
       ...
  2  "Dummy self check" (Dummy SelfCheck)  created
       configuration 9  "Self check"  created, template 9 created
The ids of the setups, for Dev/.env (the services svt-test-processing-agent-dummy-<n>):
  SVT_TEST_SETUP_ID_DUMMY_1=1
  SVT_TEST_SETUP_ID_DUMMY_2=2
```

**3. The ids into `Dev/.env`.** Copy the last two lines into `Dev/.env` (they are commented out in `.env.example`).

**4. The two agents.**

```bash
cd ../Dev
docker compose -f docker-compose.swtsw.yml up -d --build svt-test-processing-agent-dummy-1 svt-test-processing-agent-dummy-2
docker compose -f docker-compose.swtsw.yml ps
docker logs svt.test-processing-agent-dummy-1
```

Within 30 s both are `healthy`, and the log says `This instance serves test setup 1 now`, `Test setup 1 is in the DB`
and `The tool of family Dummy: dummy-tool 0.1.0, test types SelfCheck, VoltageSweep`. `curl
http://127.0.0.1:7701/health` answers `{"status":"ok",...}`. The state events of each setup are on the topic
`svt.test-processing-agent.state`, key the setup id (Kafka UI, <http://localhost:8087>), or:

```bash
cd ../TestProcessingAgent
node scripts/run-test.mjs state --setup 1
```

**5. A test.** A test runs once: every run needs a new test (`SvtTestList` row) of a Dummy test type configuration and
of the configuration of the setup.

- In the UI: the page `/svt-tests`, a device whose DUT type is `MOSAIX` (an ASIC of the family type `MOSAIX`; for
  another DUT type run the seed with `--dut-type <it>`: it adds the templates), the template of the configuration you
  want, and the setup configuration `Dummy bench 1 configuration`.
- Or with the script, one new test of every configuration on each setup, on a device of your database
  (`Asic:<id>`, `Chip:<id>` or `ChipBlock:<id>`):

  ```bash
  node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 1
  ```

  It lists the tests: `setup 1  test 2  Dummy voltage sweep: Slow sweep 10 to 100 V`, and so on.

**6. Run it, and watch it.** In a second window `node scripts/run-test.mjs watch --setup 1`, then:

```bash
node scripts/run-test.mjs start --setup 1 --test 2 --user 1
```

The reply comes when the test is accepted and its start is recorded:

```json
{
  "type": "StartTestReply",
  "status": "Success",
  "data": { "testId": 2, "acceptedAt": "2026-12-12T20:07:26.875Z" },
  "error": { "code": 0, "message": "" }
}
```

`watch` shows the run, one line per state event:

```text
20:07:26 #14  test 2 (Dummy VoltageSweep) starting  | last: none
20:07:28 #16  test 2 (Dummy VoltageSweep) running 1/19 5.3 % "10 V"  | last: none
...
20:07:46 #39  test 2 (Dummy VoltageSweep) recording 19/19 100 % "100 V"  | last: none
20:07:46 #40  free  | last: test 2 SUCCESS: VoltageSweep SUCCESS: 19 of 19 points
```

**7. The record.** The DB has the start, the finish, the status, the message and the path:

```sql
select id, "startedAt", "finishedAt", "testResultStatus", "resultMessage", "pathToResult" from main."SvtTestList" where id = 2;
```

The UI shows the test as "Completed". The files are in the volume of the setup (above).

What each configuration of the seed does (the switches are in [TestTools/Dummy/README.md](../../TestTools/Dummy/README.md)):

| Configuration | Takes | Record |
|---|---|---|
| Sweep 10 to 100 V | 4 s | `SUCCESS`, `VoltageSweep SUCCESS: 19 of 19 points` |
| Slow sweep 10 to 100 V | 19 s: time to watch it, to abort it (`CANCELLED`, `VoltageSweep CANCELLED: after step <n> of 19`) or to stop its agent | `SUCCESS` |
| Sweep that skips two points | 4 s | `PARTIAL_SUCCESS`, `VoltageSweep PARTIAL_SUCCESS: 17 of 19 points` |
| Sweep that fails | 1 s | `FAILURE`, `VoltageSweep FAILURE: Simulated: the device failed at step 7` |
| Sweep that breaks | 1 s | `ERROR`, `VoltageSweep ERROR: Simulated: the voltmeter at 192.0.2.20 does not answer` |
| Sweep that hangs | until it is aborted: it waits an hour at step 3 and ignores the abort | after an abort, 15 s later: `ERROR`, `Test <n> did not stop within 15 s after the abort and its tool was ended. The state of the setup is unknown: a person must look at it` |
| Sweep that crashes | 1 s | `ERROR`, `The tool of family Dummy ended during test <n> without a reply (exit code 3). The state of the setup is unknown: a person must look at it` |
| Sweep that is refused | at once | `ERROR`, `400: testConfig: stopVoltage (500 V) is above the limit of the power supply, setupConfig: powerSupply.maxVoltage (120 V)` |
| Self check | 1 s | `SUCCESS`, `SelfCheck SUCCESS: Both instruments answer` |

A second `StartTest` while a test holds the setup gets `423`, `Test setup 1 runs test 2: wait until it has ended, or
abort it`. `node scripts/run-test.mjs abort --setup 1 --test 2 --user 1` answers `{ "testId": 2, "phase":
"aborting" }` at once; the end is in the state and in the DB.

**8. The end.** `docker compose -f docker-compose.swtsw.yml stop svt-test-processing-agent-dummy-1
svt-test-processing-agent-dummy-2` (a running test is aborted and recorded first). `docker compose -f
docker-compose.swtsw.yml --profile test-processing down` removes the containers with the rest of the stack (Dev/README,
"Stopping & cleanup"); `docker volume rm svt-test-results-dummy-1--local svt-test-results-dummy-2--local` deletes the
files of the tests.

## The scripts

Two plain Node scripts in `TestProcessingAgent/scripts/` for a person without the UI. They use `kafkajs` of the app
(run `npm ci` in `TestProcessingAgent/` once) and nothing else; they are not in the image. Both take `--help`, the
broker as `--broker host:port` (default `localhost:9085`, the local stack; on a server, an address of its broker that
your computer reaches), the user of the header `svt_userId` as `--user <id>`, and `--timeout <s>` (15). They connect to
the broker, check that the topics are there (they create none), send, and wait for the reply in a consumer group of
their own; that takes 2 to 3 s on the local broker (less on a broker without a rebalance delay). `--timeout` covers
the start of that consumer too: a broker that goes away cannot make a script wait for ever.

**`node scripts/seed-dummy.mjs`** sets up the Dummy family in a database, through the DB agent, and prints the ids. It
makes what is missing and finds by its name what is there, so it is safe to run twice:

- the test setups `<name> 1` to `<name> <n>` (`--setups <n>`, 1 to 20, default 1; `--name`, default `Dummy bench`;
  `--location`, default `CERN`), each made with `CreateSvtTestSetup` and its first configuration `<name> <n>
  configuration`, the text of `TestTools/Dummy/examples/setup-config.json5`;
- the test types `Dummy voltage sweep` (family `Dummy`, `VoltageSweep`) and `Dummy self check` (`Dummy`, `SelfCheck`)
  with the configurations of the table above, from the example files of `TestTools/Dummy/examples/` (plus the slow
  sweep), for the DUT type of `--dut-type` (default `MOSAIX`);
- one enabled template for that DUT type for each configuration, so that the dialog of the UI offers them.

`--create-test <kind>:<id>` also makes one new test of every configuration on each setup, on that device, with the
creator of `--user`: new tests at every run. `--json` prints everything as one JSON object instead of the text. A test
type that is there with another family is not changed: the script warns.

**`node scripts/run-test.mjs`** talks to the agent of a setup and prints its reply as JSON:

| Command | Sends |
|---|---|
| `start --setup <id> --test <id> --user <id>` | `StartTest` |
| `abort --setup <id> --test <id> --user <id>` | `AbortTest` |
| `state --setup <id>` | `GetState` |
| `watch --setup <id> [--json]` | nothing: it prints the state events of the setup (a line of text each, or the whole event as JSON with `--json`) until Ctrl+C |

The exit code is 0 for a `Success`, 1 for another status or no reply, 2 for a wrong command line. No reply within the
timeout means that no agent serves that setup on that broker now. The script never sends a request twice: when a
`StartTest` got no reply, look with `state` before you send it again.

## The stop

`docker stop` (a deploy, `docker compose stop`, a reboot) sends `SIGTERM` to `tini`, which passes it to `node`. The
agent then stops in the order of [architecture.md](architecture.md#start-and-stop): it takes no new test, aborts the
test that runs (as `AbortTest`), waits for its outcome and for the end of its tool, tries the finish once, and then
leaves the broker. That takes:

- a few seconds without a test (9 s here) or with a test that ends on the abort (about 5 s for a sweep of the Dummy
  tool);
- up to the longest `abortGraceSeconds` of the tools (10 s for the Dummy tool) + 5 s, + up to 40 s to end a tool that
  does not end (20 s, then `SIGTERM` and 10 s, then the kill and 10 s), + one try of the finish (5 s). The sweep that
  hangs took 38 s here.

So the services have `stop_grace_period: 90s` (Docker's default is 10 s, after which `SIGKILL` would cut the record), and
a container started by hand is stopped with `docker stop -t 90`. The exit code of a clean stop is 143.

**A crash or a kill** (`docker kill`, a kill of `node`, a power cut) gives the agent no stop. In a container the tool
ends with it: when PID 1 of a container ends, every process of the container is killed, a tool that hangs in its test
too. So no tool runs on after its agent, but its clean-up does not run either (the Dummy tool leaves its simulated power
supply on: `instruments.log` ends with `SET 40.000 V`). When the agent starts again (`restart: unless-stopped` starts it
after a crash at once; after a `docker kill` a person starts it), it finds `current.json`, waits up to 15 s for a
`result.json` that does not come, and records the test `ERROR`, `The agent stopped during test <n>. The state of the
setup is unknown: a person must look at it`. Then the setup is free.

## A test that ends with "the state of the setup is unknown"

A message that ends with `The state of the setup is unknown: a person must look at it` means that the agent could not
see the tool clean up: the tool ended without a reply (it crashed, or was killed from outside), did not stop within its
time after an abort (and was ended), or the agent itself was killed during the test. The instruments may be left as the
test left them. What to do:

1. Look at the setup itself: for a real family, its instruments (is a power supply still on, a stage in the middle of a
   move?), as the README of its tool says. The Dummy setup simulates everything: there is nothing to look at.
2. Look at the files of the test (`pathToResult`): the log of the instruments of the tool says what it did last. A
   `result.json` is missing when the tool did not end cleanly.
3. Check that no tool of the test runs any more: `docker exec <container> ps -eo pid,ppid,pgid,user,args` shows only
   `tini`, `node main.js` and the `ps` itself while the setup is free.
4. Read the log of the agent around the test (`docker logs <container>`): the lines of the tool are marked with the
   family (`[Dummy] ...`).
5. When the setup is in order, run the test again: create a new test (a test runs once).

The setup is free again as soon as the finish is recorded: the agent does not block the next test. It is the person who
starts the next test who must know that the setup is in order.

## The health check

`GET /health` of the agent: `200` while the broker answers within 3 s, `503` otherwise. The DB agent, the tools and the
setup are not part of it: an agent whose setup is not in the DB, or whose tool cannot run tests, is healthy, and says
why in its state (`setup.found`, `tools[].ok` and `tools[].error`). The image runs it with `node -e` and `fetch` every
10 s after a start period of 30 s. The agent answers `/health` 3 s after its start, so the `up --wait` of
`deploy-service.sh` (180 s) is enough.

## The workflows

| Workflow | When | What |
|---|---|---|
| [`test-processing-agent.yml`](../../.github/workflows/test-processing-agent.yml) | a pull request | `ci` (lint, typecheck, unit tests of the app and of the scripts, build, the specs on a broker with the Dummy tool), then `docker-build`: the image, not pushed, and in it `dummytool describe` (family `Dummy`, profile `test/0.1`) and a file written into the results folder as its user |
| | a push to `master` | `ci`, `docker-registry-create` (`:dev` and `:<short commit id>`), `deploy-dev` |
| | a tag `svt-test-processing-agent-<version>` | `docker-registry-create--release` (`:<version>`, and `:latest` unless it is a SNAPSHOT), `deploy-dev--release` |
| [`test-processing-agent-manual.yml`](../../.github/workflows/test-processing-agent-manual.yml) | by hand | `docker-registry-create--manual` (an image of the chosen ref), `deploy-dev--manual` (a chosen tag); `deploy-prod--manual` is hidden while prod has no service |
| [`test-processing-agent-release.yml`](../../.github/workflows/test-processing-agent-release.yml) | by hand | bumps `TestProcessingAgent/package.json`, commits `svt-test-processing-agent@<version>`, tags `svt-test-processing-agent-<version>` |

- The path filter: `TestProcessingAgent/**`, `Shared/svt-ts-types/**`, `Shared/svt-tool-kit/**`, `TestTools/**` and
  the workflow file. A change of a tool builds a new image of the agent.
- **The services of an environment** are the `svt-test-processing-agent-*` services that compose starts on the server:
  the deploy jobs ask compose for them (`config --services`, with the server's `.env` and `versions.env`), so a service
  that is commented out, or whose profile is not on in `.env`, is never deployed. This differs from the jobs of
  WPAgentNext, which read the names from the file: a service of a test setup needs the id of its setup, which only the
  server's `.env` has, and a deploy of a service without it would fail.
- The release commits are skipped by the jobs of `master`, as in `wp-agent-next.yml`.

## One instance per setup

Two rules that the software does not check for you:

- **One service per setup id on a broker.** The request topic has one partition, and the consumer group of a setup is
  fixed (`svt-test-processing-agent.<id>`): of two agents with the same id on one broker, only the one that holds the
  partition takes requests; the second waits as standby (`Another agent instance serves test setup <id>: this one
  waits`) and takes over when the first one stops. That is a mistake of configuration, not a way to run two. An agent
  that you start with `npm start` (setup 1 of `.env.development`) and a service with the id 1 are such a pair.
- **One results folder per setup.** Never mount the volume of one service into another.

## How to add an instance for a new setup

1. **The setup in the DB** of the environment: in the UI (the page `/admin/svt-test/test-setups/list`), with its
   configuration; for a Dummy setup, `seed-dummy.mjs` with a `--name` of its own. Its id is in the list of the UI, or
   printed by the script.
2. **Its test types** must have `family` and `familyTestType` (the family of the tool and the name of the test type
   inside it). The UI does not set them yet (phase 3): `seed-dummy.mjs` does for the Dummy family; for another family,
   `CreateSvtTestType` or `UpdateSvtTestType` with the two fields, through the DB agent.
3. **A service**: copy a block of `svt-test-processing-agent-*` in the compose file and change the service name, the
   container, the variable of the setup id (and add it to `.env.example` or `Dev/.env.example`), the volume (also in the
   top-level `volumes:`), on the local stack the health port, and on a server the version variable (twice); add the
   version line to `versions.env.example`. A family that this image does not hold needs its image
   ([Another family](#another-family)) and its `SVT_TEST_PROCESSING_AGENT_TOOLS`.
   A real setup may rather mount a folder of the host (a bind mount, `type: bind`), so that people reach its files
   there. Only a named volume takes the owner of the folder of the image at its first use: a host folder must be made
   writable by the user of the image, uid 10001, first (`sudo install -d -o 10001 -g 10001 -m 750 <folder>`), or the
   agent ends its start with a message that names `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR`. One folder per setup, as for
   a volume; `pathToResult` stays the path inside the container.
4. **Switch it on**: on the local stack, the id into `Dev/.env` and `docker compose -f docker-compose.swtsw.yml up -d
   --build <service>`; on a server, the id and `COMPOSE_PROFILES=test-processing` into the server's `.env`, then the
   next deploy of the agent or `Environment :: Apply` (from `master`) starts it.
5. **Check it**: the service is `healthy`; `run-test.mjs state --setup <id>` shows `setup.found: true` and the tools
   with `ok: true`.

## Ending a tool from outside

For a test of a person (a tool that dies during a test):

```bash
docker exec svt.test-processing-agent-dummy-1 ps -eo pid,ppid,pgid,user,args
docker exec svt.test-processing-agent-dummy-1 pkill -KILL -f "dummytool serve"
```

`ps` shows `tini` as PID 1, `node main.js`, and during a test `/usr/local/bin/python3.12 /usr/local/bin/dummytool serve
--no-log-file --log-level INFO --abort-at-end-of-input` in a process group of its own, all of the user `svt`. After
the kill the agent records the test `ERROR`, `The tool of family Dummy ended during test <n> without a reply (signal
SIGKILL). The state of the setup is unknown: a person must look at it`. The agent starts a new tool process for the next
test.
