# TestProcessingAgent: runtime and deployment

How the agent of a test setup runs as a service: the image, its variables, the compose services, the results folder
and its volume, the scripts for a person without the UI, the simulated ITS3 setup, the stop, a test whose setup is left
in an unknown state, how to add an instance for a new setup, and the agent of a real setup on the computer of the
setup, as a service of systemd ([On the computer of a setup, without a container](#on-the-computer-of-a-setup-without-a-container)).
What the agent does inside is in
[architecture.md](architecture.md), what it does for each message in [messages.md](messages.md), its variables in the
[README](../README.md#configuration). The environments are described in
[Environment/README.md](../../Environment/README.md), the local stack in [Dev/README.md](../../Dev/README.md).

In short: **one image, `svt-test-processing-agent`, with the agent and two test tools (the Dummy tool, and the ITS3
tool with its stand-in); one compose service per test setup, `svt-test-processing-agent-<setup>`, with the id of its
setup and a volume of its own for the files of its tests.** The agent knows its setup only by the id
(`SvtTestSetup.id`); `<setup>` is a short name that a person chose for the service. **A real setup runs its agent on
its own computer, without a container: one instance of the unit `svt-test-processing-agent@.service` of
[`deploy/`](../deploy/), with the tool of its family in a virtual environment of that computer.**

## Where it runs

| Where | Services | Setups |
|---|---|---|
| A developer's computer, the local stack ([Dev/README.md](../../Dev/README.md)) | `svt-test-processing-agent-dummy-1` and `-dummy-2` (built from the working copy), on request: profile `test-processing`; `svt-test-processing-agent-its3-sim`, on request: profile `test-processing-its3-sim` | two Dummy setups and the simulated ITS3 setup of the local database, by their ids in `Dev/.env` |
| The dev server | `svt-test-processing-agent-dummy` and `svt-test-processing-agent-its3-sim` (image `ghcr.io/svt-wp2/svt-test-processing-agent`), each off until an admin switches it on in the server's `.env` | one Dummy setup and the simulated ITS3 setup of the dev database |
| The prod server | none: a commented block shows the form | |
| The computer of a real setup ([below](#on-the-computer-of-a-setup-without-a-container)) | `svt-test-processing-agent@<setup>`, a service of systemd (no container), with the tool of its family from a virtual environment of that computer; the first one is the ITS3 setup (#501) | that setup, in the installation (broker, DB, UI) that it joins |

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
- **The tools**: `pip install "./Shared/svt-tool-kit[json5]" ./TestTools/Dummy ./TestTools/ITS3`, from the repository
  (not from PyPI, not editable). The programs `dummytool` and `its3tool` are on the `PATH` (`/usr/local/bin`). The extra
  `json5` lets a tool read a configuration that the database keeps as JSON5. The ITS3 tool brings its stand-in tree as
  package data, its programs with their mode `x`: `its3tool --mock` runs them as the user of the image, with the
  `python3` of the image (`bash` is in the image, `git` is not; under `--mock` the version of the tree is `null`
  anyway).
  Its extra `scope` (a real scope) is not installed: under `--mock` a capture is a dry run. The image has no ITS3 test
  programs: only a simulated ITS3 setup runs in it ([A simulated ITS3 setup](#a-simulated-its3-setup)).
- **The build context** is an allow-list (`Dockerfile.dockerignore`): `TestProcessingAgent/` without its tests, docs and
  scripts, `Shared/svt-ts-types/`, and of the kit and the two tools only `pyproject.toml`, `README.md` and the package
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

Three checks of an image without a broker:

```bash
docker run --rm svt-test-processing-agent dummytool describe
docker run --rm svt-test-processing-agent its3tool describe
docker run --rm svt-test-processing-agent sh -c 'id; touch "$SVT_TEST_PROCESSING_AGENT_RESULTS_DIR/probe" && ls -la "$SVT_TEST_PROCESSING_AGENT_RESULTS_DIR"'
```

The first two print the family and the test types of each tool (`"family": "Dummy"`, `"profiles": ["test/0.1"]`,
`SelfCheck`, `VoltageSweep`; `"family": "ITS3"`, `Sequence` and `SingleTest`, each with `"abortGraceSeconds": 180`);
the third shows `uid=10001(svt)` and the file `probe` of `svt`. The check of the image in CI (below, "The workflows")
also runs one test of the ITS3 tool with `--mock`, as the user of the image.

### Another family

The tool of another family gets into an image in one of two ways:

- **An image of its own, built from this one**: `FROM ghcr.io/svt-wp2/svt-test-processing-agent:<version>`, then
  `USER root`, `pip install` of the tool from its folder (the kit is there already), `USER svt`, and
  `ENV SVT_TEST_PROCESSING_AGENT_TOOLS={"<Family>": ["<its program>"]}` (or the service sets it). Its context is an
  allow-list as this one is. This is the way for a tool with heavy dependencies or drivers of instruments.
- **A line here**: add the tool's folder to the `pip install` line of this Dockerfile and to its allow-list, and its
  family to `SVT_TEST_PROCESSING_AGENT_TOOLS` of its service. Every setup then carries every tool.

**The ITS3 tool came the second way** (#499): its folder is in the `pip install` line and its `pyproject.toml`,
`README.md` and `its3tool/` are in the allow-list. It needs nothing but Python (its extra `scope` for a real scope is
not installed), and in this image it serves the simulated ITS3 setup only: its service sets
`SVT_TEST_PROCESSING_AGENT_TOOLS` to `{"ITS3": ["its3tool", "--mock"]}`, and the default of the image stays the Dummy
tool. The agent of a real ITS3 setup
runs on the computer of the setup, next to the test programs (#500).

The services of the setups of that family then use that image. One agent can run several families: the variable maps
each family to its tool.

A tool of real programs has a **local file**: where its programs are on the computer of the setup (the database says
what to run, the computer says where). The agent gives it through the words of the command, before the mode that it
appends: `SVT_TEST_PROCESSING_AGENT_TOOLS={"ITS3": ["its3tool", "--config", "/etc/svt/its3tool.yaml"]}`, and the agent
runs `its3tool --config /etc/svt/its3tool.yaml describe` and `its3tool --config /etc/svt/its3tool.yaml serve ...`. A
simulated setup gives `--mock` the same way: `{"Dummy": ["dummytool", "--mock"]}`. The file is on the computer of the
setup (in a container: a file mounted into it), never in the image or in git. With a wrong file the `describe` of the
tool fails, and the state shows the tool with `ok: false` and the reason.

## The variables

The variables of the agent are in the [README](../README.md#configuration). A service sets these:

| Variable | Local stack (`Dev/docker-compose.swtsw.yml`) | Dev server |
|---|---|---|
| `SVT_TEST_PROCESSING_AGENT_SETUP_ID` | `SVT_TEST_SETUP_ID_DUMMY_1` and `_2` of `Dev/.env`; `SVT_TEST_SETUP_ID_ITS3_SIM` for the simulated ITS3 setup | `SVT_TEST_SETUP_ID_DUMMY` of the server's `.env`; `SVT_TEST_SETUP_ID_ITS3_SIM` |
| `SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER` | `kafka:9084` | `${SVT_KAFKA_HOST}:${SVT_KAFKA_PORT}` of the server's `.env` (`kafka:9094`) |
| `SVT_TEST_PROCESSING_AGENT_TOOLS` | `{"Dummy": ["dummytool"]}`; `{"ITS3": ["its3tool", "--mock"]}` for the simulated ITS3 setup | the same |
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
  `svt-test-results-dummy-2--local`, `svt-test-results-its3-sim--local`, `svt-test-results-dummy--dev`,
  `svt-test-results-its3-sim--dev`. At its first use a named volume takes the owner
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

- a profile: `test-processing` for the Dummy setups, `test-processing-its3-sim` of its own for the simulated ITS3 setup
  ([below](#a-simulated-its3-setup)). A stack without the setup ids still starts, and `docker compose up` leaves the
  agents out until a person names them or switches their profile on;
- `restart: unless-stopped`: a crash starts the agent again at once (a `docker stop` or `docker kill` by a person does
  not);
- `stop_grace_period`: `90s` with the Dummy tool, `260s` with the ITS3 tool ([The stop](#the-stop));
- its own volume for `/var/lib/svt-test-results`;
- on the local stack its own port for `GET /health` on this computer, published on `127.0.0.1` only (not on the network
  of the computer): <http://127.0.0.1:7701/health> (dummy-1), <http://127.0.0.1:7702/health> (dummy-2) and
  <http://127.0.0.1:7704/health> (its3-sim; 7703 is the Supervisor's). On the dev server the port is not published (the
  health check of the image runs inside).

The local stack has two Dummy setups and the simulated ITS3 setup, from the same image. The dev server has the Dummy
setup, `svt-test-processing-agent-dummy`, and the simulated ITS3 setup, `svt-test-processing-agent-its3-sim`: each runs
once an admin has made its setup in the dev database and switched the service on in the server's `.env`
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

## A simulated ITS3 setup

The agent with the ITS3 tool on the stand-in tree that the tool brings (`its3tool --mock`, D18 of #472): **every test
that the ITS3 script runs today**, as documents of the database, from the UI, with no hardware (#499). The programs of
the stand-in take the options of the real ones and print the lines that the tool reads; the FPGA, the DAQ, the scope
(a dry run) and the safe state are those of the stand-in. What the tool does:
[TestTools/ITS3/README.md](../../TestTools/ITS3/README.md).

- **The service** `svt-test-processing-agent-its3-sim`, the same image as the Dummy setups, with
  `SVT_TEST_PROCESSING_AGENT_TOOLS={"ITS3": ["its3tool", "--mock"]}`, its setup id `SVT_TEST_SETUP_ID_ITS3_SIM`, its
  own volume (`svt-test-results-its3-sim--local`, `--dev`), on the local stack its health port 127.0.0.1:7704, and
  `stop_grace_period: 260s` ([The stop](#the-stop)).
- **A profile of its own, `test-processing-its3-sim`.** The Dummy services and the Supervisor share `test-processing`,
  and the deploy job starts every agent service that the profiles of the server switch on: a service without its setup
  id ends its start at once, and the deploy would fail. With its own profile the ITS3 service is off until its setup is
  in the database and its id is set: a stack with `test-processing` and without `SVT_TEST_SETUP_ID_ITS3_SIM` starts as
  before. On the dev server an admin switches it on in three steps
  ([Environment/README.md](../../Environment/README.md#testprocessingagent-one-service-per-test-setup)).
- **The seed**: `seed-its3.mjs` ([The scripts](#the-scripts)) with the catalogue of this repository
  (`TestTools/ITS3/examples/catalogue.json`): the setup `ITS3 simulated setup` with five setup configurations, eight
  test types (`ITS3 wafer primary`, `ITS3 wafer tile`, `ITS3 ADC`, `ITS3 HS channels`, `ITS3 PRBS`, `ITS3 SBB
  crosstalk` of `Sequence`; `ITS3 HS channel pattern`, `ITS3 impedance` of `SingleTest`) with sixteen configurations,
  and the templates for `MOSAIX` and `BABYMOSAIX`.
- **The stand-in cases**, `--with-standin-cases`, **only for a simulated setup**: the test type `ITS3 stand-in cases`
  (`Sequence`), one configuration for each case of the stand-in (`standin-case-*.json5` of `TestTools/ITS3/examples/`,
  in the block `standinCases` of the catalogue): how each kind of end of a test looks in the UI. A real tree has none
  of these sequences.

**On a developer computer**, after steps 1 to 4 of
[Two Dummy setups on a developer computer](#two-dummy-setups-on-a-developer-computer) (the broker, PostgreSQL, the DB
agent, a user) and with the Supervisor (`svt-supervisor`) and the UI (`svt-ui`), from
`TestProcessingAgent/`, with an ASIC of your database whose DUT type is `MOSAIX` or `BABYMOSAIX`:

```bash
node scripts/seed-its3.mjs --with-standin-cases --create-test Asic:<id> --user <id>
```

It prints what it made (or found), the new tests with the setup configuration of each, a line to queue them all, and
the id of the setup:

```text
Test setup:
  4  "ITS3 simulated setup"  created, location CERN
       configuration 4  "ITS3 simulated setup: Vertical card, SMU"  created, the default (setup-config.json5)
       ...
Test types (each configuration with a template for MOSAIX and BABYMOSAIX):
  5  "ITS3 wafer primary" (ITS3 Sequence)  created
       configuration 12  "Primary"  created, templates 11 MOSAIX created, 12 BABYMOSAIX created
       ...
  13  "ITS3 stand-in cases" (ITS3 Sequence)  created: only for a simulated setup
       ...
New tests on Asic:1, each with the setup configuration of the catalogue:
  test 764  ITS3 wafer primary: Primary  (setup configuration 4)
  ...
The id of the setup, for Dev/.env (the service svt-test-processing-agent-its3-sim, which runs its3tool --mock):
  SVT_TEST_SETUP_ID_ITS3_SIM=4
```

Put the last line into `Dev/.env`, then, from `Dev/`:

```bash
docker compose -f docker-compose.swtsw.yml up -d --build svt-test-processing-agent-its3-sim
```

Within 30 s it is `healthy`, and its log says `Test setup <id> is in the DB` and `The tool of family ITS3: its3-tool
0.1.0, test types Sequence, SingleTest`; the page of the test setups of the UI shows the setup with its agent.

**What it shows.** Queue the tests in the UI (**Run**) or with the Supervisor (`node scripts/supervisor.mjs run --tests
<ids> --user <id>`, from `SVTSupervisor/`). Each test of the catalogue loads the firmware of the stand-in (twice for a
link test), runs `set_daq.py` and the program, and ends `SUCCESS` within a few seconds; its progress message is the
newest line of the program, and its result message `Sequence SUCCESS: <sequence> on <chip>` (`SingleTest SUCCESS:
<test> on <chip> (RunTest gave no result line: exit code 0)`). The three tests with the scope capture have
`"scope": {"captures": ..., "dryRun": true, ...}` in the summary of their `result.json`, and a `scope/` folder with one
`.DRYRUN.txt` per drive. The files are in the volume: `docker exec svt.test-processing-agent-its3-sim ls
/var/lib/svt-test-results/test-<id>`.

| Stand-in case | Takes | Record |
|---|---|---|
| Fails | 1 s | `FAILURE`, `Sequence FAILURE: standin_fails on <chip>` |
| Partly good | 1 s | `PARTIAL_SUCCESS`, `Sequence PARTIAL_SUCCESS: standin_partial on <chip>` |
| Breaks | 1 s | `ERROR`, `Sequence ERROR: standin_error on <chip>` |
| Hangs | its time limit, 1 minute (61 s here) | `ERROR`, `Sequence ERROR: RunSequence ran longer than 1 minutes and was ended`; the safe state of the stand-in ran. An abort before: `CANCELLED`, `Sequence CANCELLED: RunSequence was ended`, 4 s after the abort |
| Ignores the interrupt | until it is aborted (or its time limit, 5 minutes) | 14 s after an abort (the interrupt, 10 s, the terminate, the safe state): `CANCELLED`, `Sequence CANCELLED: RunSequence was ended`, `"stoppedWith": "terminate"`; the safe state ran |
| Crashes | 1 s | `ERROR`, `Sequence ERROR: RunSequence was ended by signal 11 and without a result line: see RunSequence.log`; the safe state ran |
| No result line | 1 s | `ERROR`, `Sequence ERROR: RunSequence ended with exit code 1 and without a result line: see RunSequence.log`; the safe state ran |

The safe state of the stand-in runs after every end that is not normal: `safe_state.log` in the folder of the test,
`"safeState": "done"` in the summary. After an abort no program of the test is left in the container (`docker exec
svt.test-processing-agent-its3-sim ps -eo pid,ppid,pgid,args`: `tini`, `node main.js` and the `ps`). A `docker kill` of
the service during a test kills the tool and its programs with the container, and no safe state runs; at its next start
the agent waits for a `result.json` of the test that does not come, as long as the abort of an ITS3 test may take
(185 s: `abortGraceSeconds` and 5 s), and then records the test `ERROR`, `The agent stopped during test <n>. The state
of the setup is unknown: a person must look at it`. Until then the setup shows the test in `recording`.

**The progress message of a test that waits** may be an older line: the kit sends at most one progress event per
0.5 s and keeps a newer line until the next one is due, so the last line before a long silence of the program (the
cases that hang print `step 2 waits for the hardware`) shows only when the program prints again or the test ends. The
stand-in cases that hang show `setup.sh load: the environment of the test programs` while they wait.

## The scripts

Three plain Node scripts in `TestProcessingAgent/scripts/` for a person without the UI. They use `kafkajs` of the app
(run `npm ci` in `TestProcessingAgent/` once) and nothing else; they are not in the image. Each takes `--help`, the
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

**`node scripts/seed-its3.mjs`** sets up the ITS3 family from a catalogue of the ITS3 tool (#499), through the DB agent,
and prints the ids. It reads the catalogue (`--catalogue <file>`, default `TestTools/ITS3/examples/catalogue.json`,
every test of today's ITS3 script) and every file that it names, before it sends anything, and makes what is missing,
found by its name (safe to run twice):

- the test setup `--name` (default: `setup.name` of the catalogue, `ITS3 simulated setup`; `--location`, default
  `CERN`) with its default configuration (`CreateSvtTestSetup`) and its other configurations
  (`CreateSvtTestSetupConfig`), each named `<name>: <configuration>` (the name of a setup configuration is unique in the
  whole database);
- each test type of the catalogue with the family `ITS3` and its test type of the tool (`Sequence` or `SingleTest`),
  with its first configuration (`CreateSvtTestType`), and its other configurations (`CreateSvtTestTypeConfig`);
- an enabled template of every configuration for every DUT type of `--dut-types` (default `MOSAIX,BABYMOSAIX`: today's
  script runs the same tests on both kinds of die).

The body of each configuration is **the text of its file, as it is** (with its comments): the script never parses it.
**Nothing can change a configuration**: one that is there with another text, a test type with another family, a test
type without one of the DUT types, a template that is switched off and another default configuration of the setup are
left as they are, with a warning that says what to do (seed under another name). `--no-setup` makes only the test
types, their configurations and the templates. `--create-test <kind>:<id>` makes one new test of every configuration on
that device, **each with the setup configuration that the catalogue names for it** (`setupConfiguration`), and prints a
line to queue them all. `--with-standin-cases` adds the test type `ITS3 stand-in cases`, **for a simulated setup
only** ([A simulated ITS3 setup](#a-simulated-its3-setup)). With the catalogue of this repository the last line is the
id of the setup for `Dev/.env`: `SVT_TEST_SETUP_ID_ITS3_SIM=<id>`. **A real ITS3 setup** is seeded from the copy of the
catalogue of the ITS3 team, with its real values, kept outside this repository: `--catalogue <its copy> --name <the
name of the setup>` ([TestTools/ITS3/docs/from-the-script.md](../../TestTools/ITS3/docs/from-the-script.md)). With
another catalogue the script prints the id plainly, and says that `SVT_TEST_SETUP_ID_ITS3_SIM` is not for it: that
variable points the agent of the simulated setup (`its3tool --mock`) at a setup, whose tests would then run on the
stand-in. The agent of a real setup gets the id in its own environment file (#500).

Both seeds share their client of the DB agent and the frame of their run (`scripts/lib/seed.mjs`).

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
- up to the longest `abortGraceSeconds` of the tools (10 s for the Dummy tool, 180 s for the ITS3 tool) + 5 s, + up to
  40 s to end a tool that does not end (20 s, then `SIGTERM` and 10 s, then the kill and 10 s), + one try of the finish
  (5 s). The sweep that hangs took 38 s here.

So the services of the Dummy setups have `stop_grace_period: 90s` (10 + 5 + 40 + 5 = 60 s, and room; Docker's default is
10 s, after which `SIGKILL` would cut the record), and a container started by hand is stopped with `docker stop -t 90`.
The service of the simulated ITS3 setup has `260s`: 180 + 5 + 40 + 5 = 230 s, and the same 30 s of room (an ITS3 test
that ends on the abort takes some seconds: the stop of its program and the safe state of the stand-in). The exit code
of a clean stop is 143. The unit of a real setup on its own computer waits as long, `TimeoutStopSec=260s`, and sends
the `SIGTERM` to `node` only ([The stop of the service](#the-stop-of-the-service)).

**A crash or a kill** (`docker kill`, a kill of `node`, a power cut) gives the agent no stop. In a container the tool
ends with it: when PID 1 of a container ends, every process of the container is killed, a tool that hangs in its test
too. So no tool runs on after its agent, but its clean-up does not run either (the Dummy tool leaves its simulated power
supply on: `instruments.log` ends with `SET 40.000 V`). When the agent starts again (`restart: unless-stopped` starts it
after a crash at once; after a `docker kill` a person starts it), it finds `current.json`, waits up to 15 s for a
`result.json` that does not come, and records the test `ERROR`, `The agent stopped during test <n>. The state of the
setup is unknown: a person must look at it`. Then the setup is free. The service of a real setup does the same: systemd
kills what is left of the service when its agent has gone, and starts the agent again after 10 s
([The stop of the service](#the-stop-of-the-service)).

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
   `tini`, `node main.js` and the `ps` itself while the setup is free (on the computer of a real setup:
   `systemctl status svt-test-processing-agent@<setup>` shows only `node` in the control group of the service).
4. Read the log of the agent around the test (`docker logs <container>`; on the computer of a real setup `journalctl
   -u svt-test-processing-agent@<setup>`): the lines of the tool are marked with the family (`[Dummy] ...`).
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
| [`test-processing-agent.yml`](../../.github/workflows/test-processing-agent.yml) | a pull request | `ci` (lint, typecheck, unit tests of the app and of the scripts, build, the specs on a broker with the Dummy tool), then `docker-build`: the image, not pushed, and in it `dummytool describe` (family `Dummy`, profile `test/0.1`), a file written into the results folder as its user, `its3tool describe` (family `ITS3`), every program of the stand-in executable by that user, and one test of `its3tool --mock run` with the FPGA and the DAQ (`examples/run-sequence.yaml`) to `SUCCESS` as that user, with its output in the results folder |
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
- **One results folder per setup.** Never mount the volume of one service into another, and never give two instances
  of the unit of a real setup the same `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR`.

## How to add an instance for a new setup

1. **The setup in the DB** of the environment: in the UI (the page `/admin/svt-test/test-setups/list`), with its
   configuration; for a Dummy setup, `seed-dummy.mjs` with a `--name` of its own; for an ITS3 setup, `seed-its3.mjs`
   with its catalogue and a `--name` of its own. Its id is in the list of the UI, or
   printed by the script.
2. **Its test types** must have `family` and `familyTestType` (the family of the tool and the name of the test type
   inside it). The UI sets them (the page of a test type, since #478); `seed-dummy.mjs` does for the Dummy family and
   `seed-its3.mjs` for the ITS3 family; or `CreateSvtTestType` or `UpdateSvtTestType` with the two fields, through the
   DB agent.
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
   **A real setup on its own computer** has no compose service: an instance of the unit of `deploy/`, with its
   environment file ([On the computer of a setup, without a container](#on-the-computer-of-a-setup-without-a-container),
   step 6), in place of steps 3 and 4.
4. **Switch it on**: on the local stack, the id into `Dev/.env` and `docker compose -f docker-compose.swtsw.yml up -d
   --build <service>`; on a server, the id and the profile of the service in `COMPOSE_PROFILES` of the server's `.env`
   (`test-processing`, or a profile of its own as the simulated ITS3 setup has), then the next deploy of the agent or
   `Environment :: Apply` (from `master`) starts it.
5. **Check it**: the service is `healthy`; `run-test.mjs state --setup <id>` shows `setup.found: true` and the tools
   with `ok: true`.

## On the computer of a setup, without a container

The agent of a **real** setup runs on the computer of the setup, as a service of systemd, next to what its tool needs:
for the ITS3 setup the tree of the test programs, the FPGA programmer and its device, the firmware files, the scope on
its own network, and the two handshake files of the scope in `/tmp` (#500 of #472). The image above serves simulated
setups. This section is the whole way for a person who installs the first real setup, in the order of the work. It
uses two files of [`deploy/`](../deploy/):

- [`svt-test-processing-agent@.service`](../deploy/svt-test-processing-agent@.service): a template unit of systemd. The
  instance name is a short name of the setup that you choose: `svt-test-processing-agent@its3-prober`.
- [`agent.env.example`](../deploy/agent.env.example): the example of the environment file of an instance, with every
  variable that a setup needs.

**Every path here is an example**: put the agent and the tool under `/opt/svt/`, the settings under `/etc/svt/`, the
files of the agent and of the tool under `/var/lib/svt/`, or where the computer keeps such things. The instance name
`its3-prober` is an example too. What goes where:

| Example path | What | Owner, mode |
|---|---|---|
| `/opt/svt/src/SVTSW` | a checkout of this repository at a release (step 2) | the person who installs |
| `/opt/svt/test-processing-agent/` | the built agent: `dist/`, `node_modules/`, `package.json`, `package-lock.json` | root, 755 |
| `/opt/svt/its3tool/` | the virtual environment of the ITS3 tool (step 3) | root, 755 |
| `/etc/svt/its3tool.yaml` | the local file of the tool (step 4) | root, 644 |
| `/etc/svt/test-processing-agent/its3-prober.env` | the environment file of the instance (step 6) | root, 644 |
| `/etc/systemd/system/svt-test-processing-agent@.service` | the unit (step 6), as it is in the repository | root, 644 |
| `/etc/systemd/system/svt-test-processing-agent@.service.d/override.conf` | the three lines of the unit that differ on this computer (step 6) | root, 644 |
| `/var/lib/svt/test-results/its3-prober/` | the results folder of the agent (`SVT_TEST_PROCESSING_AGENT_RESULTS_DIR`) | the user of the service, 750 |
| `/var/lib/svt/its3tool/` | the state folder of the tool (`stateDir`: the memory of the loaded firmware) | the user of the service, 750 |

### 1. What the computer needs

- **Linux with systemd** (`systemctl --version`). The ITS3 tool runs on Linux only.
- **Node** of the version that the agent needs: 22.17 or a later 22, or 24 and later (`node --version`), with npm 10.8
  or later for the build. On RHEL 9: the module stream `nodejs:22` of AppStream; else the packages of nodejs.org.
- **Python 3.12** for the tool (`python3.12 --version`; on RHEL 9 the package `python3.12` of AppStream). It stands next
  to the Python of the system: the tool has its own virtual environment and does not touch the one of the test
  programs, which keep their own Python.
- **`bash`** (the tool runs `setup.sh load` with it) and **`git`** (the tool reads the commit of the tree of the test
  programs into every `result.json`; without git the version is `null`).
- **The broker of the installation** (the dev stack, or the one the owner names: an open point of #472) reachable from
  this computer, by its **OUTSIDE listener**: the port 9096 of the server on dev, 9092 on prod
  ([Environment/README.md](../../Environment/README.md), the compose files of the Kafka stack). The broker has two more
  listeners: INSIDE (9094) gives its clients the address `kafka:9094`, which only the containers of the server know, and
  TUNNEL (9095 on dev) is for an SSH tunnel. Check the port: `timeout 5 bash -c '</dev/tcp/192.0.2.10/9096' && echo
  reachable`, with its host. The INSIDE port passes this check too: only the log of the agent shows the mistake (step
  9).
- **For the install**: the npm registry and PyPI. A computer without internet access: build the agent on a computer of
  the same system and copy the folder of step 2; install the tool from a folder of wheel files
  ([the README of the kit](../../Shared/svt-tool-kit/README.md), "Install it").
- **The user of the service** (below, [The user of the service](#the-user-of-the-service)): the user who runs the
  measurements today.

### 2. The agent

A checkout of the repository at a release (a tag `svt-test-processing-agent-<version>`, when there is one: none yet;
else the commit that the team names), built in its folder `TestProcessingAgent/`, then copied to the folder from which
the service runs it. The build
needs the dev packages; the service needs only the runtime packages, as the image does.

```bash
sudo install -d -o "$USER" -m 755 /opt/svt/src
git clone https://github.com/SVT-WP2/SVTSW.git /opt/svt/src/SVTSW
cd /opt/svt/src/SVTSW
git checkout <the release tag, or the commit>
cd TestProcessingAgent
npm ci
npm run build                      # dist/main.js

sudo install -d -m 755 /opt/svt/test-processing-agent
sudo rm -rf /opt/svt/test-processing-agent/dist
sudo cp -r dist package.json package-lock.json /opt/svt/test-processing-agent/
cd /opt/svt/test-processing-agent
sudo npm ci --omit=dev --no-audit --no-fund
```

A first check, without settings: `cd /opt/svt/test-processing-agent && NODE_ENV=production node dist/main.js` ends at
once with `Invalid svt-test-processing-agent environment:` and the four variables that it needs (the setup id, the
broker, the tools, the results folder). Then the agent is complete. The folder holds no `.env` file: the service gives
every variable (step 6).

### 3. The tool

A virtual environment of Python 3.12 with the kit and the ITS3 tool, installed from the checkout of step 2 (not
editable: the environment keeps its own copy, and a change of the checkout changes nothing until the next install). On a
setup with a scope, with the extra `scope` (`pyvisa` and `pyvisa-py`, pinned), for a real capture:

```bash
sudo python3.12 -m venv /opt/svt/its3tool
sudo /opt/svt/its3tool/bin/python -m pip install "/opt/svt/src/SVTSW/Shared/svt-tool-kit[json5]" "/opt/svt/src/SVTSW/TestTools/ITS3[scope]"
/opt/svt/its3tool/bin/its3tool --version       # its3-tool 0.1.0 (tool contract 0.2)
```

Without a scope leave out `[scope]`. Name both folders: the tool does not install the kit by itself (the kit is never
installed by its name: [its README](../../Shared/svt-tool-kit/README.md), "Install it"). The program of the tool is
`/opt/svt/its3tool/bin/its3tool`; it runs from any folder. pip builds each package in its folder of the checkout and
leaves a `build/` folder and a `*.egg-info` folder there, owned by root (`svt_tool_kit.egg-info`,
`svt_its3_test_tool.egg-info`): remove them, so that the checkout stays the person's:

```bash
cd /opt/svt/src/SVTSW
sudo rm -rf Shared/svt-tool-kit/build Shared/svt-tool-kit/*.egg-info TestTools/ITS3/build TestTools/ITS3/*.egg-info
```

### 4. The local file of the tool

The local file says where things are on this computer: the tree of the test programs, the FPGA programmer, the firmware
folder, the state folder of the tool, the status file of the DAQ, the stop of a program, and the command of the safe
state ([TestTools/ITS3/README.md](../../TestTools/ITS3/README.md#the-local-file)). Start from the example:

```bash
sudo install -d -m 755 /etc/svt
sudo cp /opt/svt/src/SVTSW/TestTools/ITS3/examples/local.example.yaml /etc/svt/its3tool.yaml
sudoedit /etc/svt/its3tool.yaml
```

Set `mosaixRoot`, `buildDir`, `python`, `fpgaProgramDir`, `firmwareDir` to the paths of this computer (the values of
`mosaix_root`, `build_dir`, `fpga_program_dir` and the folder of `fpga_firmware_*` of today's config file:
[TestTools/ITS3/docs/from-the-script.md](../../TestTools/ITS3/docs/from-the-script.md)), and `stateDir` to the state
folder of the table above. **`safeState`**: the example names the safe state of the stand-in, which a real tree does
not have, so with it every test is refused (503) until the command of the ITS3 team is there. Put that command there,
or leave the key out until it is known: then a test that does not end in the normal way says `"safeState": "not set"`,
and a person brings the setup into its safe state by hand. Then the folders of the agent and of the tool, owned by the
user of the service (here `<user>`):

```bash
sudo install -d -m 755 /var/lib/svt
sudo install -d -o <user> -g "$(id -gn <user>)" -m 750 /var/lib/svt/its3tool /var/lib/svt/test-results /var/lib/svt/test-results/its3-prober
```

Check the file **as the user of the service**:

```bash
sudo -u <user> /opt/svt/its3tool/bin/its3tool --config /etc/svt/its3tool.yaml describe
```

It prints the command list as one JSON object: `"family": "ITS3"`, `"profiles": ["test/0.1"]`, the test types `Sequence`
and `SingleTest`, each with `"abortGraceSeconds": 180`. A wrong file says what is wrong and ends with the exit code 2,
for example `config: mosaixRoot: '/opt/its3/mosaix_test' is not a folder` or `config: stop.interruptSeconds must be a
number from 1 to 60, not 100`. Then try each document of the setup with the tool alone, before it goes into the database
(next step).

### 5. The setup in the database

The record of the setup, its setup configurations, the test types and their configurations, and the templates: from a
copy of the catalogue of the ITS3 tool with the real values of the setup, kept by the ITS3 team outside this
repository, with the seed of the ITS3 family. From the checkout of step 2 (it has `node_modules` from `npm ci`), or any
checkout with Node 22 that reaches the broker:

```bash
cd /opt/svt/src/SVTSW/TestProcessingAgent
node scripts/seed-its3.mjs --catalogue <the copy of the team>/catalogue.json --name "<the name of the real setup>" --broker 192.0.2.10:9096
```

Without `--with-standin-cases` (that block is for a simulated setup only). It prints what it made or found, and the id
of the setup: `The id of the test setup "<name>": <id>`. The id goes into the environment file of step 6.

**A configuration cannot be changed or deleted in the database**: a correction is a new configuration with a new name,
and a test names the configuration it ran with, for ever. So prepare the documents with the real values first, and try
each at the bench with the tool alone, before the seed:
[TestTools/ITS3/docs/from-the-script.md](../../TestTools/ITS3/docs/from-the-script.md) says how ("A configuration cannot
be changed or deleted", "Try a document at the bench"), and the checklist of the first run
([TestTools/ITS3/docs/bench-checklist.md](../../TestTools/ITS3/docs/bench-checklist.md)) has the steps.

### 6. The service

The unit as it is, the lines of this computer in a drop-in, the environment file, then systemd starts the agent now
and at every boot:

```bash
sudo install -m 644 /opt/svt/src/SVTSW/TestProcessingAgent/deploy/svt-test-processing-agent@.service /etc/systemd/system/
sudo systemctl edit svt-test-processing-agent@.service
sudo install -d -m 755 /etc/svt/test-processing-agent
sudo install -m 644 /opt/svt/src/SVTSW/TestProcessingAgent/deploy/agent.env.example /etc/svt/test-processing-agent/its3-prober.env
sudoedit /etc/svt/test-processing-agent/its3-prober.env
sudo systemd-analyze verify svt-test-processing-agent@its3-prober.service
sudo systemctl daemon-reload
sudo systemctl enable --now svt-test-processing-agent@its3-prober
```

**Three lines of the unit differ on each computer** (their comments say why): `User=` (the user of the service,
below), `WorkingDirectory=` (the folder of step 2) and the path of `node` in `ExecStart=` (`command -v node`). Put them
into a drop-in, not into the unit: `systemctl edit` opens an editor for
`/etc/systemd/system/svt-test-processing-agent@.service.d/override.conf` (for every instance), and an update can replace
the unit without losing them. Its text:

```ini
[Service]
User=<the user who runs the measurements>
WorkingDirectory=/opt/svt/test-processing-agent
ExecStart=
ExecStart=/usr/local/bin/node dist/main.js
```

The empty `ExecStart=` first: a drop-in adds a command, and the empty line removes the one of the unit. (Tried with a
service of a user: the unit of the repository as it is, and a drop-in with the paths of that computer.) `systemctl cat
svt-test-processing-agent@its3-prober` shows the unit and the drop-in together. Keep the rest:

- `ExecStart` runs `node dist/main.js` as the main process of the service, with no shell and no npm in between: the
  agent itself must get the signal of a stop, because the stop of the agent is what aborts a running test and records
  it.
- `KillMode=mixed`, `KillSignal=SIGTERM`, `TimeoutStopSec=260s`: [The stop of the service](#the-stop-of-the-service),
  below.
- `Restart=on-failure` with `RestartSec=10s`: a crash or a `SIGKILL` of the agent starts it again after 10 s. A
  `SIGTERM` (`kill <pid of node>`) is a clean stop, as `systemctl stop`: the agent records the test and ends, and
  systemd does not start it again (tried: `inactive (dead)`).
- `EnvironmentFile=/etc/svt/test-processing-agent/%i.env`: the settings of the instance (`%i` is the instance name).
  `Environment=NODE_ENV=production` and `NO_COLOR=1` (a log without colour codes in the journal).
- No sandbox (`PrivateTmp=`, `ProtectHome=`, `ProtectSystem=`, `PrivateDevices=`): the tool and the test programs need
  the real `/tmp`, the tree (it may be in a home folder), and the device of the FPGA programmer.

**In the environment file, set** the setup id (step 5; empty in the example, so that an agent never serves the setup of
another computer by mistake), the broker, the tools (the program of step 3 by its absolute path, with the local file of
step 4), and the results folder of the table. One file per instance, named after it.

> **The trap of the environment file.** systemd reads it by its own rules, not by those of a shell: it takes the
> quotes of a value away. A value in double quotes loses its first two double quotes: the JSON of the tools in double
> quotes, `"{"ITS3": [...]}"`, reaches the agent as `{ITS3": [...]}"`, and the agent refuses to start
> (`SVT_TEST_PROCESSING_AGENT_TOOLS must be a JSON object ...: it is not JSON`). **The JSON stands in single quotes**,
> as in the example: `SVT_TEST_PROCESSING_AGENT_TOOLS='{"ITS3": ["/opt/svt/its3tool/bin/its3tool", "--config",
> "/etc/svt/its3tool.yaml"]}'`. **No comment after a value**: it becomes a part of the value (a results folder named
> `/var/lib/... # the results`); comments go on lines of their own. And systemd keeps a `$` as it is: no `$HOME`.
> To see what a process gets from the file: `sudo systemd-run --pipe --wait -p
> EnvironmentFile=/etc/svt/test-processing-agent/its3-prober.env /usr/bin/env | grep SVT_`.

Then look at it:

```bash
systemctl status svt-test-processing-agent@its3-prober
journalctl -u svt-test-processing-agent@its3-prober -f
curl http://127.0.0.1:7696/health
```

`status` says `active (running)`, with `node dist/main.js` as the main process. Within a few seconds the log says
`Starting the agent of test setup <id> on the broker <broker>`, `This instance serves test setup <id> now`, `Test setup
<id> is in the DB` and `The tool of family ITS3: its3-tool 0.1.0, test types Sequence, SingleTest`. `/health` answers
`{"status":"ok",...}` while the broker answers. During a test `systemctl status` shows the tool and the program of the
test in the control group of the service, under `node`.

### The user of the service

**The user who runs the measurements today** on this computer, not root (unless the ITS3 team decides otherwise; an
open point of #472). The test programs write into their own tree (status files, results), and the two handshake files
of the scope are in `/tmp` (`/tmp/mosaix_scope_mode.json`, `/tmp/mosaix_scope_mode.stop`), where only their owner may
replace them (the sticky bit of `/tmp`). A second user breaks one of the two ways, today's script or the agent, and the
first run at the bench (#501) runs both on this computer.

What that user must reach, and a check for each, run as that user (`sudo -u <user> ...`):

| What | Check |
|---|---|
| The tree of the test programs (`mosaixRoot`): read, write (status files, results), run its programs | `test -w <tree> && test -x <tree>/build/RunSequence && echo ok` |
| The FPGA programmer (`fpgaProgramDir`) and the firmware folder (`firmwareDir`) | `test -x <fpgaProgramDir>/program_mts.py && ls <firmwareDir>` |
| The device of the FPGA programmer (USB) | as today, but **without a login session**: a service gets no access that a desktop login gives (the `uaccess` of udev); the access must come from a group of the user or a rule of udev. To confirm at the bench (the checklist) |
| The results folder and the state folder of the tool | `test -w /var/lib/svt/test-results/its3-prober && test -w /var/lib/svt/its3tool && echo ok` |
| `/tmp`, and the handshake files of the scope when they are there | `ls -l /tmp/mosaix_scope_mode.*`: they belong to this user |
| git on the tree, for the version in `result.json` | `git -C <tree> rev-parse HEAD`: a commit, not `detected dubious ownership` |
| The broker | the log of the agent (above) |

**When the user changes** (the measurements move to another user, or the service gets a user of its own):

1. Stop the service, and change `User=` in the unit (`sudo systemctl daemon-reload` after it).
2. Remove the handshake files of the scope of the old user: `sudo rm -f /tmp/mosaix_scope_mode.json
   /tmp/mosaix_scope_mode.stop`.
3. Check the owner of the tree: `sudo find <tree> ! -user <new user> | head`. What the programs write must belong to the
   new user (`sudo chown -R <new user>: <tree>`, when the team agrees).
4. Tell git that the tree is safe for that user, when the tree belongs to another one: `sudo -u <new user> git config
   --global --add safe.directory <tree>` (else the version of every test is `null`).
5. Give the results folder and the state folder to the new user: `sudo chown -R <new user>: /var/lib/svt/test-results
   /var/lib/svt/its3tool`.
6. The device of the FPGA programmer: the new user in the group that may use it.
7. Start the service, and check it (step 7).

**The environment of the programs.** A service gets the environment of systemd (a short `PATH`, `HOME`, `USER`, the
language of the system), the variables of the environment file and of the unit (`NODE_ENV`, `NO_COLOR`), not the one
of a login shell: what `~/.bashrc`, `/etc/profile.d/` or a `module load` give a terminal is not there. The tool gives
the programs what `source setup.sh load` makes of it, as today's script did with its own. What the real `setup.sh`
needs from a login shell is to confirm at the bench (the checklist). The environment file holds no secret: everything
in it may reach the programs.

### The stop of the service

`systemctl stop`, `systemctl restart` and a shutdown of the computer (it waits for the stop) send `SIGTERM` to `node`,
and only to `node`
(`KillMode=mixed`): the agent stops as in a container ([The stop](#the-stop)): it takes no new test, aborts the test
that runs (as `AbortTest`), the tool stops its program in the right way (the interrupt, then harder) and runs the safe
state of the setup, and the agent records the test (`CANCELLED`) and ends. `TimeoutStopSec=260s` is longer than the
longest stop of the agent with the ITS3 tool: 180 s (`abortGraceSeconds`) + 5 + 40 + 5 = 230 s, and 30 s of room (the
sum is in a comment of the unit). A tool with a longer `abortGraceSeconds`, or a longer
`SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS`, needs the sum again.

**Why not the default of systemd** (`KillMode=control-group`): it sends `SIGTERM` to every process of the service at
once. The test program gets it from the system, not the interrupt from its tool (the way a person stops it today); the
tool ends by the kit's short way, without a reply to the agent; and the agent records the test `ERROR`, `The tool of
family ITS3 ended during test <n> without a reply (exit code 143). The state of the setup is unknown: a person must
look at it` (tried with a user service and the stand-in, #500).

**What is left is killed.** What still runs in the control group of the service when the agent has gone (also after a
crash or a `SIGKILL` of the agent), or when `TimeoutStopSec` has passed, gets `SIGKILL` from the system: the tool, the
test program, and also a process that the program started and that left its process group. So no tool and no test
program runs on without its agent: for a service this closes the limit of
[architecture.md](architecture.md#a-test-that-was-left) (a tool that hangs in its test outlives an agent that was killed
outside a container). **The other half**: a program that was killed this way left the setup as it was. No interrupt, no
safe state. The agent starts again after 10 s (`Restart=on-failure`), finds the test in `current.json`, waits up to 185
s for a `result.json` that does not come, and records the test `ERROR`, `The agent stopped during test <n>. The state of
the setup is unknown: a person must look at it`. **A person then looks at the setup** before the next test ([A test that
ends with "the state of the setup is unknown"](#a-test-that-ends-with-the-state-of-the-setup-is-unknown)). (As a plain
process, without the unit, a tool whose agent was killed aborts its test by itself at the end of its input, runs the
safe state and writes `result.json`, and the next start of the agent records that; but a tool that hangs then runs on.
The unit trades that for the certainty that nothing runs on.)

### 7. Check it

From a checkout with `npm ci` in `TestProcessingAgent/` (the one of step 2 will do), with the broker of the
installation:

```bash
node scripts/run-test.mjs state --setup <id> --broker 192.0.2.10:9096
```

`setup.found: true` with the name of the setup, `db.reachable: true`, and the tool `ITS3` with `ok: true`, the test
types `Sequence` and `SingleTest`. In the UI, Admin, SVT Test, Test Setups: the setup with its agent, "Ready: ITS3".
Then the checklist of the first run at the bench, part "With the agent, from the UI"
([TestTools/ITS3/docs/bench-checklist.md](../../TestTools/ITS3/docs/bench-checklist.md)).

### 8. An update

Do it when no test runs (`run-test.mjs state`: `current` is `null`): a stop aborts the test that runs.

- **The agent**: in the checkout, `git fetch` and `git checkout` of the new release, `npm ci`, `npm run build`, then the
  copy of step 2 again, and `sudo systemctl restart svt-test-processing-agent@its3-prober`.
- **The unit**: install the unit of the new release over the old one (the `install` line of step 6); the drop-in keeps
  your three lines. Then `sudo systemctl daemon-reload` and the restart. The environment file: compare it with the new
  `agent.env.example`.
- **The tool** (and the kit): the install of step 3 again, from the new checkout (pip installs a folder again, also
  with the same version number), then the restart of the agent, so that it reads the `describe` of the new tool at
  once (else within 10 minutes). Check `describe` as the user of the service (step 4).
- **The test programs** (the tree): the ITS3 team updates them as today. Nothing changes for the agent: the tool reads
  the commit of the tree into every `result.json` (`versions.mosaixTest`, with `dirty`), so each test says with which
  version it ran. A document that names a file that is gone is refused (400) before anything runs.
- **The documents**: a new configuration with a new name (step 5), never a change.

### 9. When something is wrong

- **The service does not start** (`systemctl status`: `activating (auto-restart)` or `failed`). `journalctl -u
  svt-test-processing-agent@its3-prober -n 50`: a wrong variable is named (`Invalid svt-test-processing-agent
  environment:`, for example the double quotes of the trap above); `status=217/USER`: no such user in `User=`;
  `status=200/CHDIR`: `WorkingDirectory=` is not a folder; `status=203/EXEC`: the path of node in `ExecStart=`; `Failed
  to load environment files: No such file or directory` (a service of a user says `Failed to spawn 'start' task: No such
  file or directory`) with `Failed with result 'resources'`: the environment file of the instance is missing (its name
  is the instance name). systemd starts a failed agent again every 10 s.
- **The agent runs, but the setup is not served**: the log says `Preparing the topics on the broker failed (Connection
  error: getaddrinfo EAI_AGAIN kafka): trying again in 5 s` again and again. The broker of the environment file is the
  INSIDE listener of the server (9094): it answers, and then gives the address `kafka:9094`, which only the containers
  of the server know. Give its OUTSIDE listener (9096 on dev, 9092 on prod), then `sudo systemctl restart
  svt-test-processing-agent@its3-prober`.
- **The tool is not `ok`** (the state, or the UI): the state says why (`tools[].error`). Run its `describe` by hand as
  the user of the service: `sudo -u <user> /opt/svt/its3tool/bin/its3tool --config /etc/svt/its3tool.yaml describe`.
  With the environment of the service: `sudo systemd-run --pipe --wait -p User=<user> -p
  EnvironmentFile=/etc/svt/test-processing-agent/its3-prober.env -p Environment=NODE_ENV=production -p
  Environment=NO_COLOR=1 /opt/svt/its3tool/bin/its3tool --config /etc/svt/its3tool.yaml describe`.
- **A test that ends with "the state of the setup is unknown"**: [its
  section](#a-test-that-ends-with-the-state-of-the-setup-is-unknown). On this computer: `journalctl -u
  svt-test-processing-agent@its3-prober --since "<time of the test>"` (the lines of the tool are marked `[ITS3]`;
  `Killing process <pid> (its3tool) with signal SIGKILL` is a kill by the system, after a crash or a `SIGKILL` of the
  agent), the files of the test (below), and `ps -eo pid,ppid,pgid,user,args | grep -E 'its3tool|RunSequence|RunTest'`:
  nothing while the setup is free. **The next test of the queue starts as soon as the test is recorded** (the Supervisor
  does not hold a setup after such a result: an open point of #472). To hold the queue while a person looks at the
  setup, stop the agent (`sudo systemctl stop svt-test-processing-agent@its3-prober`): the queue of the setup waits
  (`The agent of test setup <id> sent no state since <time>`) until it runs again.
- **Where the files of a test are**: `<results folder>/test-<test id>/` (`pathToResult` of the test in the database):
  `result.json` (how the test ended, the result folder that the program named, the firmware, the safe state), the output
  of each program (`RunSequence.log`, `program_mts.log`, `set_daq.log`, `environment.log`, `safe_state.log`). The
  results of the test programs stay in their tree, where the programs write them (`resultFolder` in `result.json`).
- **How to stop a test from the computer**: **Abort** in the UI; or `node scripts/run-test.mjs abort --setup <id> --test
  <test id> --user <user id>` (the tool interrupts its program and runs the safe state; the test is `CANCELLED`); or
  `sudo systemctl stop svt-test-processing-agent@its3-prober`, which does the same and then ends the agent (start it
  again after it). At once, without the safe state, only when the setup is in danger: `sudo systemctl kill
  --signal=SIGKILL svt-test-processing-agent@its3-prober` kills the agent, the tool and the program together, **and
  then at once `sudo systemctl stop svt-test-processing-agent@its3-prober`**. A `SIGKILL` alone is a crash for systemd:
  it starts the agent again 10 s later (`Restart=on-failure`), the agent records the test "unknown" 185 s after that,
  and the next test of the queue starts while a person still deals with the setup. The `stop` cancels that restart
  (tried with a service of a user: `activating (auto-restart)` after the kill, `inactive (dead)` after the stop, and
  still 12 s later). Start the agent again when the setup is in order: it then records the test.

### 10. What stays as today

- **The prober** is moved by hand, or with today's tools: the agent runs one test on one chip that a person has
  contacted (D2 of #472).
- **The results of the test programs** stay in their own tree, and are copied to the storage of the experiment as
  today, by a person. The agent keeps only its own files of each test (the results folder).
- **Today's script** stays on the computer and runs as before, as the same user. Never at the same time as a test of the
  agent: they share the setup, the FPGA and the handshake files of the scope. After a run of today's script the memory
  of the tool may name a firmware that is not loaded any more: the documents of a real setup start with
  `fpga.alwaysProgram: true`
  ([TestTools/ITS3/README.md](../../TestTools/ITS3/README.md#the-fpga-and-what-the-tool-remembers)).

### A real setup in a container

Possible in principle: an image of its own, built from the image of the agent with the tool and its extra `scope`
([Another family](#another-family)), and given the folders and devices of the host: the tree of the test programs, the
FPGA programmer and the firmware at the same paths, `/tmp` (the handshake files), the device of the FPGA programmer, the
network of the scope, and the user of the measurements. This plan does not start there: the test programs and what
`setup.sh load` gives them (their Python, their libraries) belong to the computer and would run with the libraries of
the image, which nobody here can try without the setup; every folder and device would be one more thing to give the
container and to get right at the bench. The agent on the computer has none of that. A container for a real setup is
not in #472.

### Windows

Not supported for the ITS3 tool: it runs on Linux only (D19 of #472: the programs, `bash` and the signals), and this
unit is for systemd. The agent itself is not tied to Linux (it ends a tool on Windows with `taskkill`), so a family
whose tool runs on Windows could have its agent there, under a service manager of Windows: not done, and not tried.

## Ending a tool from outside

For a test of a person (a tool that dies during a test):

```bash
docker exec svt.test-processing-agent-dummy-1 ps -eo pid,ppid,pgid,user,args
docker exec svt.test-processing-agent-dummy-1 pkill -KILL -f "dummytool serve"
```

`ps` shows `tini` as PID 1, `node main.js`, and during a test `/usr/local/bin/python3.12 /usr/local/bin/dummytool serve
--no-log-file --log-level INFO --abort-at-end-of-input` in a process group of its own, all of the user `svt`. After the
kill the agent records the test `ERROR`, `The tool of family Dummy ended during test <n> without a reply (signal
SIGKILL). The state of the setup is unknown: a person must look at it`. The agent starts a new tool process for the next
test. On the computer of a real setup the same, as the user of the service: `pgrep -af
'[i]ts3tool|[R]unSequence|[R]unTest'` (the brackets keep the line of `pgrep` itself out), then `kill -KILL <the pid of
the its3tool serve process>`. (A `pkill -f` with the words of the tool would also match a `sudo` or a shell around it that
carries the same words.) The program of the test ends with its tool (the kit gives it the parent-death signal), no safe
state runs, and the agent records `The tool of family ITS3 ended during test <n> without a reply (signal SIGKILL). The
state of the setup is unknown: a person must look at it` (tried with the stand-in and a user service, #500).
