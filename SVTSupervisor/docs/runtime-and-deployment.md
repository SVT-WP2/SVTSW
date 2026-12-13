# SVTSupervisor: runtime and deployment

How the Supervisor runs as a service: the image, its variables, the compose services, one instance and standby, the
script for a person without the UI, what a person sees and does when a queue waits, the restart, the health check and
the workflows. What the Supervisor does inside is in [architecture.md](architecture.md), what it does for each message
in [messages.md](messages.md), its variables in the [README](../README.md#configuration). The environments are
described in [Environment/README.md](../../Environment/README.md), the local stack in [Dev/README.md](../../Dev/README.md),
and the agents of the test setups, which run the tests, in
[TestProcessingAgent/docs/runtime-and-deployment.md](../../TestProcessingAgent/docs/runtime-and-deployment.md).

In short: **one image, `svt-supervisor`, with Node only; one compose service, `svt-supervisor`, per installation.** It
needs the broker, the DB agent with the queue (migration 10, #484) and the agents of the test setups; it starts in any
order with them. A second instance on the same broker waits as standby.

## Where it runs

| Where | Service | |
|---|---|---|
| A developer's computer, the local stack ([Dev/README.md](../../Dev/README.md)) | `svt-supervisor` (built from the working copy), on request: profile `test-processing` | health on <http://127.0.0.1:7703/health> |
| The dev server | `svt-supervisor` (image `ghcr.io/svt-wp2/svt-supervisor`), off until an admin switches the profile `test-processing` on in the server's `.env` | no published port |
| The prod server | none: a commented block shows the form | |

The service of the dev server runs once this feature is merged into `master`: the workflows publish and deploy from
`master` only. Until then the Supervisor runs on the local stack.

**The UI uses the Supervisor** (#488, #490): its **Run** puts a test into the queue of its setup (`RunTests` through the
BFF) and its **Cancel** takes a waiting test out of it (`CancelTests`); the UI never sends `StartTest` itself. The BFF
reads the state of the Supervisor and passes it on in the stream of the test setups, where the pages show the place of a
waiting test and why a queue waits. **Abort** of a running test goes from the BFF to the agent directly, so that it works
also when the Supervisor does not run. While no Supervisor runs, Run and Cancel of the UI answer `503 The Supervisor does
not run: tests cannot be queued or cancelled now` and the lists say so; the tests in the queues wait. A person can still
queue tests with the [script](#the-script), and start a test directly with the script of the agent: a test started so
while tests of its setup wait is no harm (the setup shows it `running`, and the queue goes on when it has ended).

## The image

`SVTSupervisor/Dockerfile`, built from the repository root:

```bash
docker build -f SVTSupervisor/Dockerfile -t svt-supervisor .
```

- **Node 22 only**: the build stage and the runtime stage are `node:22-bookworm-slim`. **No Python and no tool**: the
  Supervisor never talks to a tool. The runtime packages come from the build stage (`npm ci --omit=dev` of the app's
  own lockfile); the Supervisor is `/app/main.js`, the bundle of `npm run build`.
- **The build context** is an allow-list (`Dockerfile.dockerignore`): `SVTSupervisor/` without its tests, docs and
  script, and `Shared/svt-ts-types/`. No `.env*` file is in the image.
- **No init process**: `CMD ["node", "main.js"]`, `node` is PID 1 and gets `SIGTERM` itself (no `npm` and no shell in
  between). The Supervisor starts no child process.
- **Not root**: the user `node` of the Node image (uid and gid 1000). `/app` cannot be written by it.
- **No volume**: the Supervisor keeps nothing on a disk. The queue is in the DB; the rest it learns again at its start.
- **Defaults in the image**: `NODE_ENV=production`, `SVT_SUPERVISOR_HTTP_PORT=7698`. `ARG APP_VERSION` (default
  `unknown`) becomes `supervisor.version` of the state; the workflows pass the short commit id or the release version,
  the local stack `local`.
- **The health check**: `GET /health` with `node -e` and `fetch`, every 10 s after a start period of 30 s; three
  failures make the container `unhealthy` ([below](#the-health-check)).
- About 400 MB (88 MB compressed).

A container needs only the broker, and 30 s to stop (`--stop-timeout 30`: a stop takes 5 to 10 s, more with requests
in flight, and a plain `docker stop` gives only 10 s; [The restart and a deploy](#the-restart-and-a-deploy)):

```bash
docker run --rm --stop-timeout 30 --network svt-network--local -e SVT_SUPERVISOR_KAFKA_BROKER=kafka:9084 svt-supervisor
```

On a broker where no Supervisor runs, such a container **is** the Supervisor: it starts the waiting tests of every
setup. Where one runs, it waits as standby ([One instance](#one-instance-and-standby)).

## The variables

The variables of the Supervisor are in the [README](../README.md#configuration). A service sets these:

| Variable | Local stack (`Dev/docker-compose.swtsw.yml`) | Dev server |
|---|---|---|
| `SVT_SUPERVISOR_KAFKA_BROKER` | `kafka:9084` (`KAFKA_SERVER`, `KAFKA_PORT` of `Dev/.env`) | `${SVT_KAFKA_HOST}:${SVT_KAFKA_PORT}` of the server's `.env` (`kafka:9094`) |
| `SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY` | `SUPERVISOR_LOG_VERBOSITY` of `Dev/.env`, default `STANDARD` | `SVT_SUPERVISOR_LOG_VERBOSITY` of `.env`, default `STANDARD` |
| `APP_VERSION` | `local` (a build argument) | the version of the image (`versions.env`) |
| `NODE_ENV` | `production` | `production` |

`SVT_SUPERVISOR_HTTP_PORT` (7698, from the image), `SVT_SUPERVISOR_STATE_INTERVAL_MS` (5000),
`SVT_SUPERVISOR_DB_TIMEOUT_MS` (5000) and `SVT_SUPERVISOR_QUEUE_READ_MS` (30000) keep their defaults; a service may set
them. A wrong value ends the start with a message that names the variable.

What else it needs, and what happens without it:

- **The DB agent with migration 10** (the queue of #484). Without a DB agent the Supervisor runs, its state says `db:
  reachable: false` with the reason, and every setup with waiting tests holds them (`The DB agent does not answer: the
  queue cannot be read`). A DB agent without migration 10 does not know `GetSvtTestQueue`: the same hold, with its
  answer in `db.lastError`. The DB agent applies its migrations at its start: rebuild its image (`up -d
  --build svt-db-agent-next`) after you pull this branch.
- **The agents of the test setups with the three refusals of #486** (no tool of the family, a tool that cannot run
  tests, the folder of the test exists already: `503`). An agent of an earlier build answers `409` for them, and the
  Supervisor then ends the waiting test with `ERROR` instead of keeping it first in the queue. Rebuild the agents
  (`up -d --build svt-test-processing-agent-dummy-1 svt-test-processing-agent-dummy-2`).
- **Its topics**: it creates its three topics (`svt.supervisor.request`, `.request.reply`, `.state`) and the three of
  the agents at its start, with their settings. A reader of `svt.supervisor.state` that starts before any Supervisor ran
  makes the broker create that topic with its defaults (seven days); the [script](#the-script) refuses to read a topic
  that is not there.

## The services

One compose service, `svt-supervisor`, container `svt.supervisor` on the local stack and `svt.supervisor--<env>` on a
server, version line `SVT_SUPERVISOR_VERSION` in `versions.env` (the names that `Environment/deploy-service.sh` makes
from the service name). The block has:

- the profile `test-processing`, with the agents of the test setups: `docker compose up` leaves it out until a person
  names it or switches the profile on. It needs no id and no other variable;
- `restart: unless-stopped`: a crash starts it again at once (a `docker stop` by a person does not);
- `stop_grace_period: 30s` ([The restart and a deploy](#the-restart-and-a-deploy));
- no volume, and no `depends_on`: it starts in any order with the broker, the DB agent and the agents, waits for each,
  and says in its state and its log what it waits for;
- on the local stack its port for `GET /health` on this computer, published on `127.0.0.1` only:
  <http://127.0.0.1:7703/health>. On the dev server the port is not published (the health check of the image runs
  inside).

## One instance, and standby

**One Supervisor serves an installation** (D1 of #471). The request topic has one partition and the consumer group is
the fixed `svt-supervisor`: the broker gives the partition to one instance, which is the Supervisor (`This instance is
the Supervisor now`). Another instance on the same broker gets nothing and is **standby**: it logs `Another Supervisor
instance is active: this one waits` once a minute, watches the agents, answers `/health`, and sends no state event and
no `StartTest`. When the active one stops, the standby one takes over (`This instance is the Supervisor now`), reads the
queue and goes on with it; the tests that run go on, and none is started twice. That takes a few seconds after a clean
stop (5 to 10 s here: the stopping instance leaves its group after its fetch in flight, and the standby one notices at
its next heartbeat), and up to about 10 s more after a crash (the session timeout of the consumer).

A second instance is no mistake, but it is not needed: the dev server has one service. `npm start` in
`SVTSupervisor/` and the compose service on the same broker are such a pair: the one that came second waits. During a
run by hand, run one of them, so that you read the log of the one that works.

To see a hand-over on the local stack, start a second instance from the same image (it needs no port of its own; this
one publishes its health port on 7713), stop the first, and remove the second at the end:

```bash
docker run -d --name svt-supervisor-standby --stop-timeout 30 --network svt-network--local -p 127.0.0.1:7713:7698 -e SVT_SUPERVISOR_KAFKA_BROKER=kafka:9084 -e APP_VERSION=standby svt-supervisor:local
docker stop svt.supervisor
docker start svt.supervisor          # it waits as standby now
docker stop svt-supervisor-standby && docker rm svt-supervisor-standby
```

## Two Dummy setups and the Supervisor on a developer computer

The whole way, from nothing to ten tests that run in their queues, on the local stack. You need Docker, Node 22, and a
clone of the repository. All commands start in the folder `Dev/` unless a step says otherwise; on Windows they are the
same in PowerShell.

**1. The stack and the two agents.** Follow
[TestProcessingAgent/docs/runtime-and-deployment.md](../../TestProcessingAgent/docs/runtime-and-deployment.md#two-dummy-setups-on-a-developer-computer),
steps 1 to 4: the broker and PostgreSQL, the DB agent built from your working copy (it applies migration 10 at its
start), the first Admin, `seed-dummy.mjs --setups 2`, the two ids in `Dev/.env`, and the two agents built from your
working copy. `RunTests` and `CancelTests` need a user with the role `User` or above: the Admin will do, or a user that
the Admin makes in the UI; you need its id.

**2. The Supervisor.**

```bash
docker compose -f docker-compose.swtsw.yml up -d --build svt-supervisor
docker logs svt.supervisor
curl http://127.0.0.1:7703/health
```

Within some seconds the log says `This instance is the Supervisor now`, `The agent of test setup 1 is seen` and `The
agent of test setup 2 is seen`, and `/health` answers `{"status":"ok","info":{"kafka":{"status":"up"}},...}`.

**3. Tests.** A test runs once: every run needs new tests. From `TestProcessingAgent/`, on a device of your database:

```bash
cd ../TestProcessingAgent
node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user <id>
```

It makes one test of every Dummy configuration on each setup and lists them (`setup 1  test 259  Dummy voltage sweep:
Sweep 10 to 100 V`, ...). **Queue the configurations that end by themselves**: `Sweep 10 to 100 V` (4 s), `Self check`
(1 s), and `Slow sweep 10 to 100 V` (19 s) for a test that runs long enough to watch or abort. The others end with
`PARTIAL_SUCCESS`, `FAILURE` or `ERROR` on purpose, and the next test runs after them, **also after `Sweep that
crashes`**, which ends with `... The state of the setup is unknown: a person must look at it` ([When a queue
waits](#when-a-queue-waits)); **never queue `Sweep that hangs`**: it holds its setup for an hour and ignores an abort,
so its setup waits until a person cancels it (its tool is ended 15 s after the abort, and the test ends in an unknown
state too). The table of what each configuration does is on the
[runtime page of the agent](../../TestProcessingAgent/docs/runtime-and-deployment.md#two-dummy-setups-on-a-developer-computer).

**4. Watch, and queue.** From `SVTSupervisor/` (`npm ci` once, for `kafkajs`), in a second window:

```bash
cd ../SVTSupervisor
npm ci
node scripts/supervisor.mjs watch
```

Then queue ten tests of the two setups with one request (the ids of your seed):

```bash
node scripts/supervisor.mjs run --tests 259,268,267,276,277,286,285,294,295,304 --user <id>
```

```text
test 259 (setup 1): queued
test 268 (setup 2): queued
test 267 (setup 1): queued
...
test 304 (setup 2): queued
```

`watch` shows both setups at work at the same time, each one test after the other, in the order of the queue (the
order of the requests, then the ids):

```text
18:11:34 #19  queue: 10 waiting  | setup 1 starting test 259, 5 in the queue (259,267,277,285,295) | setup 2 starting test 268, 5 in the queue (268,276,286,294,304)
18:11:34 #22  queue: 8 waiting  | setup 1 running test 259, 4 in the queue (267,277,285,295) | setup 2 running test 268, 4 in the queue (276,286,294,304)
18:11:38 #25  queue: 8 waiting  | setup 1 starting test 267, 4 in the queue (267,277,285,295) | setup 2 idle, 4 in the queue (276,286,294,304)
...
18:11:47 #54  queue: 0 waiting  | setup 1 idle | setup 2 idle
```

A test leaves the queue when its agent records its start. All ten end with `SUCCESS` within about 15 s.

**5. Cancel.** `cancel` ends a waiting test (`cancelled`: `CANCELLED`, `Cancelled in the queue by user <id>`, no
start), and aborts a running one (`aborting`: its agent records the outcome, `VoltageSweep CANCELLED: after step <n> of
19`); the next test of the setup starts then:

```bash
node scripts/supervisor.mjs run --tests 278,303,313 --user <id>      # setup 1: a slow sweep, a self check, a sweep
node scripts/supervisor.mjs cancel --tests 303 --user <id>           # test 303 (setup 1): cancelled
node scripts/supervisor.mjs cancel --tests 278 --user <id>           # test 278 (setup 1): aborting
```

**6. The record.** The DB has the queue, the start, the finish, the status and the message of each test:

```sql
select id, "queuedAt", "queuedByUserId", "startedAt", "finishedAt", "testResultStatus", "resultMessage" from main."SvtTestList" where id in (278, 303, 313);
```

**7. The end.** `docker compose -f docker-compose.swtsw.yml stop svt-supervisor` (the tests that run go on: their agents
own them; the waiting tests stay in the queue for the next start). `docker compose -f docker-compose.swtsw.yml
--profile test-processing down` removes the containers with the rest of the stack (Dev/README, "Stopping & cleanup").

## The script

`node scripts/supervisor.mjs`, a plain Node script in `SVTSupervisor/scripts/` for a person without the UI. It uses
`kafkajs` of the app (run `npm ci` in `SVTSupervisor/` once) and nothing else; it is not in the image. Its Kafka part
and its options are those of the scripts of the agent (`TestProcessingAgent/scripts/run-test.mjs`).

| Command | Sends | Prints |
|---|---|---|
| `run --tests <id,id,...> --user <id>` | `RunTests` | one line per test: `test <n> (setup <m>): queued`, or `refused: <message>` |
| `cancel --tests <id,id,...> --user <id>` | `CancelTests` | one line per test: `cancelled`, `aborting`, or `refused: <message>` |
| `state` | `GetState` | the run of the Supervisor and one line of the state (as `watch`) |
| `watch` | nothing | one line per state event, until Ctrl+C: the time and the number of the event, the waiting tests of all setups, and for each setup its agent when it is not online, its phase, its test, its waiting tests (the first five ids) and the reason of a hold. A line `Supervisor <version>, started at <time>` comes first, and again when another run sends (a restart, a hand-over) |

- `--tests`: 1 to 100 different test ids with commas; the script refuses a wrong list before it sends.
- `--user`: the user of the header `svt_userId`. `RunTests` and `CancelTests` need the role `User` or above; a test
  starts later with the user who queued it.
- `--json`: the reply whole as JSON (`run`, `cancel`, `state`), or every state event whole as one JSON line (`watch`).
- `--broker host:port` (default `localhost:9085`, the local stack; on a server, an address of its broker that your
  computer reaches) and `--timeout <s>` (40 for `run` and `cancel`, which answer within about 25 s at most; 15 for
  `state` and `watch`). The timeout covers the start of the consumer of the script too (2 to 3 s on the local broker).
- **The exit code** is 0 for a `Success` in which no test is refused, 1 for a refused test, another status (the whole
  request refused: one line `RunTestsReply: Unauthorized (401): ...`) or no reply, 2 for a wrong command line.
- The script checks that the topics of the Supervisor are there (it creates none: `The broker <broker> has no topic
  svt.supervisor.state: no Supervisor has run on this broker yet`), and never sends a request twice. When `run` or
  `cancel` got no reply, the request may have been served or not: look with `state`, or at the list of the tests, before
  you send it again. A request that waited in the topic more than 30 s is not run (`Unavailable`).

## When a queue waits

A setup whose first waiting test cannot start shows the phase `waiting` and a `hold`: its `reason` and `since` when
(`watch`: `setup 2 (agent offline) waiting, 2 in the queue (330,340); held since 18:13:45: <reason>`). The Supervisor
tries again by itself; the reason says what a person can do. **In every case, a `cancel` of the first test lets the next
one start.**

| `hold.reason` | What it means | What to do |
|---|---|---|
| `The agent of test setup <m> sent no state since <time>` | the agent of the setup stopped, or lost its broker (it is `offline` 15 s after its last state) | start the agent again (`docker start svt.test-processing-agent-dummy-2`, its service on a server). Its queue goes on with its next state; the other setups do not wait |
| `No agent of test setup <m> was seen since the Supervisor started` | no agent serves that setup on this broker (or the Supervisor started less than 5 s ago) | start the agent of the setup, with the id of the setup |
| `The DB agent does not answer: the queue cannot be read` | the DB agent is away, or has no migration 10 (`db.lastError` of the state says which); nothing new starts on any setup | start or rebuild the DB agent (`docker logs svt.db-agent-next`) |
| `The Supervisor is not connected to the agents yet` | the first seconds after its start | wait; if it stays, look at the broker |
| `Test setup <m> has no tool of the family "<family>": ...`, `The tool of the family "<family>" cannot run tests: ...` (the agent's `503`) | the agent cannot run that test now; the test stays first, and is tried again every 10 s | correct the tools of the agent (`SVT_TEST_PROCESSING_AGENT_TOOLS`), or cancel the test |
| `The folder of test <n> exists already: <path>. Move it away, then start the test again` (`503`) | the results folder of the agent has a folder of that test | move the folder away (it is tried again every 10 s), or cancel the test |
| another answer of `StartTest` that means "later" (`400`, `500`, `503`), or `The agent of test setup <m> did not answer the start of test <n>` | the agent could not take the test now (its DB agent, its stop, ...) | read the message and the log of the agent; it is tried again every 10 s |
| `Test setup <m> runs test <n>: wait until it has ended, or abort it` (`423`) | somebody else started a test on the setup just before (`run-test.mjs`; the UI's **Run** did so until #490); it lasts until the next state of the agent, which shows that test | wait: the queue goes on when that test has ended; or abort it |
| `The agent refused test <n>, and its end with ERROR could not be recorded (<why>): ...` | the agent refused the test for good, and the DB agent did not take its end; tried again every 10 s before any other test of the setup | look at the DB agent; or cancel the test |

A setup that runs a test that somebody started directly shows `running` with that test and no hold; its next waiting
test starts when it has ended.

**The queue does not wait after a test whose setup is left in an unknown state.** A test that ends with `... The state
of the setup is unknown: a person must look at it` (its tool crashed or hung, or its agent was killed during the test:
[the runtime page of the agent](../../TestProcessingAgent/docs/runtime-and-deployment.md#a-test-that-ends-with-the-state-of-the-setup-is-unknown))
frees its setup like any other end: the Supervisor starts the next waiting test of that setup as soon as the agent
records the finish, within a moment, so a person cannot look at the setup in between. **To look at the setup first,
cancel the waiting tests of that setup** (`supervisor.mjs cancel`; they end `CANCELLED`, and new tests are queued once
the setup is in order), **or stop the Supervisor** (`docker compose -f docker-compose.swtsw.yml stop svt-supervisor`;
the waiting tests of every setup stay in the queue and start when it runs again). For the Dummy setup this does no
harm: it simulates everything. Whether such a result should hold the queue of its setup is an open point
([progress.md](poc/progress.md#open-point-for-the-owner)).

**A test that its agent refuses for good** (`401`, `403`, `404`, `409`: for example its test type has no family) ends
in the queue with `ERROR` and `The agent of test setup <m> refused the test: <message of the agent>`, without a start,
and the next test runs. Correct the test type (or the user), and create a new test.

**A known limit of a very long queue** (#486): one read of the queue takes at most 1000 waiting tests of all setups.
With more, a setup whose waiting tests are all behind the first 1000 waits until the queue is shorter; one warning in
the log says so (`<n> tests wait, more than the 1000 that one read of the queue takes: ...`), and `queue.waiting` of the
state counts them all.

## The restart and a deploy

`docker stop`, `docker restart`, a deploy or a reboot sends `SIGTERM` to `node`. The Supervisor then stops in the order of
[architecture.md](architecture.md#start-and-stop): it takes no new request and starts nothing more, answers the requests
in flight (at most 5 s), sends a last state event, and leaves the broker. **A stop takes 5 to 10 s, more with requests
in flight** (the consumer of requests, then the clients, each wait up to 5 s for their fetch in flight; measured:
`docker stop` 5.1 to 10.2 s on a quiet broker, `node dist/main.js` about 9.8 s right after some requests, #485); the
services give it 30 s
(`stop_grace_period: 30s`), and the exit code of a clean stop is 0. The `docker-build` job of the workflow fails on
another exit code.

**Nothing is lost by a stop, a restart or a crash.** The Supervisor keeps nothing that it cannot read again: the queue
is in the DB, and the tests that run belong to their agents, which go on and record them. The new instance (or the
standby one) reads the queue and learns the agents from their next state events (within 5 s): for that moment its
first events may show `No agent of test setup <m> was seen since the Supervisor started`. Then it waits for the
running tests to end, and starts the next ones; no test is started twice. A `CancelTests` that is served while the
Supervisor stops may lose its reply (the script then says that no reply came): look at the tests, and cancel again
those that still wait.

A crash (`docker kill`, a crash of `node`) is the same, except that a standby instance takes over only after the
session timeout of the consumer (10 s), and `restart: unless-stopped` starts the container again.

## The health check

`GET /health` of the Supervisor: `200` while the broker answers within 3 s (`{"status":"ok","info":{"kafka":{"status":
"up"}},...}`), `503` otherwise. The DB agent and the agents are not part of it: a Supervisor whose DB agent is away is
healthy and says so in its state; a standby one is healthy too. It answers once it has made its topics, a few seconds
after its start; while the broker is away at its start it does not answer, and tries again every 5 s. The image runs it
with `node -e` and `fetch` every 10 s after a start period of 30 s, so the `up --wait` of `deploy-service.sh` (180 s) is
enough.

## The workflows

| Workflow | When | What |
|---|---|---|
| [`supervisor.yml`](../../.github/workflows/supervisor.yml) | a pull request | `ci` (lint, typecheck, unit tests of the app and of the script, build, the specs on a broker), then `docker-build`: the image, not pushed, and a container of it on a broker service that answers `/health` with the broker up, becomes `healthy`, runs as a user that is not root, and stops cleanly within 30 s (exit code 0) |
| | a push to `master` | `ci`, `docker-registry-create` (`:dev` and `:<short commit id>`), `deploy-dev` |
| | a tag `svt-supervisor-<version>` | `docker-registry-create--release` (`:<version>`, and `:latest` unless it is a SNAPSHOT), `deploy-dev--release` |
| [`supervisor-manual.yml`](../../.github/workflows/supervisor-manual.yml) | by hand | `docker-registry-create--manual` (an image of the chosen ref), `deploy-dev--manual` (a chosen tag); `deploy-prod--manual` is hidden while prod has no service |
| [`supervisor-release.yml`](../../.github/workflows/supervisor-release.yml) | by hand | bumps `SVTSupervisor/package.json`, commits `svt-supervisor@<version>`, tags `svt-supervisor-<version>` |

- The path filter: `SVTSupervisor/**`, `Shared/svt-ts-types/**` and the workflow file.
- **The deploy jobs deploy `svt-supervisor` only when compose starts it on the server**: they ask compose for the
  services of the file with the server's `.env` and `versions.env` (`config --services`), as the jobs of the agents do.
  While its profile is not on in `.env`, a deploy says `svt-supervisor is not on in dev (...): nothing to deploy.` and
  ends green.
- The release commits are skipped by the jobs of `master`, as in `test-processing-agent.yml`.
