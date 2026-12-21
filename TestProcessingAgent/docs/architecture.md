# TestProcessingAgent: architecture

How the agent works inside, today (#474: the frame; #475: the tools and the run of a test). The plan is #469
([poc/README.md](poc/README.md)); the Kafka interface is
[svt.test-processing-agent.kafka.yaml](../../Documentation/Kafka/svt.test-processing-agent.kafka.yaml); what the agent
does for each message is [messages.md](messages.md). The frame is a copy of the generic parts of
[WPAgentNext](../../WPAgentNext/docs/architecture.md) under new names: where this page is short, that one has the
details of the same code.

## The modules

```mermaid
flowchart LR
  subgraph kafka["modules/kafka"]
    TOP["topics"]
    CON["request consumer<br/>(plain kafkajs)"]
    INS["instance:<br/>joining, active, standby"]
    PRO["producer"]
    RW["reply writer"]
  end
  DIS["modules/dispatch<br/>dispatcher"]
  H["modules/handlers<br/>GetState, StartTest, AbortTest"]
  RUN["modules/run<br/>the slot, the run, the record"]
  TLS["modules/tools<br/>describe of each tool"]
  TL["modules/tool<br/>one tool process"]
  AC["modules/access<br/>require(context, role)"]
  US["modules/users<br/>users, kept 30 s"]
  ST["modules/state<br/>state service + publisher"]
  DB["modules/db<br/>DB client + setup reader"]
  HE["modules/health"]
  LC["app/lifecycle<br/>start and stop"]

  CON -- "GROUP_JOIN" --> INS
  CON -- "hand over, not awaited" --> DIS
  DIS --> H
  H --> ST
  H --> AC
  H --> RUN
  RUN --> TLS
  RUN -- "serve, RunTest, abort" --> TL
  RUN -- "start, finish" --> DB
  RUN -- "current, last" --> ST
  TLS -- "tools" --> ST
  INS -- "active, release" --> RUN
  CON -- "reply" --> RW --> PRO
  ST -- "event" --> PRO
  INS -- "active" --> DB
  INS -- "active" --> ST
  DB -- "update(change)" --> ST
  AC -- "user, role" --> US
  US -- "GetAllUsers" --> DB
  LC --> TOP & PRO & CON & ST & DB & TLS & RUN
```

| Module | What it holds |
|---|---|
| `config/` | The environment class (`class-validator`) and the typed configuration. A wrong value ends the start with a message that names the variable. |
| `modules/tool/` | One run of a tool in `serve` mode for one test (`SvtTestProcessingAgentToolClient`), its start in a process group of its own and the kill of its tree (`-tool-spawn`), the line splitter, the settings of the waits (`SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS`). Copied from WPAgentNext and made to serve one test. |
| `modules/tools/` | `SvtTestProcessingAgentTools`: the `describe` of every tool of the configuration, its own reader of it, and `tools` of the state. |
| `modules/run/` | `SvtTestProcessingAgentRuns`: the slot, `StartTest` from its step 3 and `AbortTest` from its step 2, the run of a test, the outcome, the record of the finish, the release, the stop, and the start with `current.json`. Its files: the texts, the files of the results folder, the outcome, `SvtTestProcessingAgentRun` (one test in the slot). |
| `modules/kafka/` | `SvtTestProcessingAgentKafkaTopics` (creates the topics), `SvtTestProcessingAgentKafkaProducer` (the one producer), `SvtTestProcessingAgentRequestConsumer` (the consumer of requests, the routing and the checks), the reply writer, `SvtTestProcessingAgentInstanceService` (active or standby, and whether it keeps its setup), the partition assigner, the health indicator. |
| `modules/dispatch/` | `SvtTestProcessingAgentDispatcher`: finds the handlers by their decorator and turns every outcome into a reply envelope. Free of Kafka. |
| `modules/handlers/` | One folder and module per group of messages: `state/` (`GetState`), `tests/` (`StartTest` and `AbortTest`: their step 1, the user, then `modules/run`). |
| `modules/state/` | `SvtTestProcessingAgentStateService` (the one state document) and `SvtTestProcessingAgentStatePublisher` (the events and the timer). |
| `modules/db/` | `SvtTestProcessingAgentDbClient` (the DI token; the real `SvtTestProcessingAgentKafkaDbClient`, a fake in `testing/`) and `SvtTestProcessingAgentSetupReader` (the read of the record of the setup). |
| `modules/users/` | `SvtTestProcessingAgentUsers`: one user by its id through the DB agent (`GetAllUsers`, filter `ids`, no header), kept 30 s; while the DB agent does not answer, a user read before counts as it was. It never logs a name or a login. |
| `modules/access/` | `SvtTestProcessingAgentAccess.require(context, minimumRole)`: the two checks of a user of WPAgentNext (`checkUser`, `checkRole`) in one call, for `StartTest` and `AbortTest` (below). |
| `modules/health/` | `GET /health` with one indicator, `kafka`. |
| `modules/contract/` | The types of the contract checked at run time (`shapeOfState`, `shapeOfStateEvent`, `svtTestProcessingAgentReplyProblems`), for the specs. Typed with the types they mirror: a key added to or removed from a type fails `npm run typecheck` until the shape follows. |
| `app/` | The app module and `SvtTestProcessingAgentLifecycle`: the start and the stop, in their order. |

## How a request flows

1. kafkajs gives a record of `svt.test-processing-agent.request` to `eachMessage` of the consumer.
2. The consumer reads it (`readRequestRecord`): the value must be JSON with a text `type` and a `data.testSetupId` that
   is a JSON number, an integer from 1 to 2147483647; else one log line, no reply.
3. A request for another setup (`data.testSetupId` is not the setup id of this instance) is ignored: no reply, no log
   above debug.
4. A correlation id that the agent took in the last 10 minutes is dropped (`SvtTestProcessingAgentSeenRequests`): no
   run, no reply.
5. A record older than 30 s by the broker's time stamp, or as much in the future, is answered `Unavailable`.
6. Else the request goes to the dispatcher, **without waiting** for it: `eachMessage` returns at once, and the next
   record is read meanwhile. The promise ends in a `catch` that logs.
7. The dispatcher finds the handler; an unknown type, `data` that is not an object, a refusal and an error each become
   a reply envelope. A handler gets `data` and the context: `type`, the user
   header, the correlation id, the time it was taken.
8. The consumer logs one line (`<type> → <status> in <n> ms user=<id or -> [<correlation id>]`) and, when the request
   named `kafka_replyTopic`, the reply writer builds the reply record (the partition of `kafka_replyPartition`,
   `kafka_correlationId`, `kafka_nest-is-disposed`, the envelope in key order), and the producer sends it. A reply that
   cannot be sent is logged.

## Active and standby

As in WPAgentNext ([its page](../../WPAgentNext/docs/architecture.md#active-and-standby)): the request topic has one
partition, and the consumer group is the same for every instance of one setup (`svt-test-processing-agent.<setup id>`).
The broker gives the partition to one member: that instance is **active** (`SvtTestProcessingAgentInstanceService`, told
by the kafkajs event `GROUP_JOIN`). Another member gets nothing and is **standby**: it sends no state event, reads nothing
from the DB, and logs `Another agent instance serves test setup <id>: this one waits` once a minute. Before its consumer
has joined (the start, a crash, the stop) an instance is **joining**, and acts as standby.

- The partition stays with the member that holds it: the assigner `svtTestProcessingAgentHolderAssigner` has each member
  say in its join what it holds, and the leader keeps it there; kafkajs's own assigner would hand it to a second
  instance half of the time.
- When an instance becomes active, the listeners of `onActive` run (a state event; the read of the setup and the record
  of a test that waits for its finish, each when the client of the DB agent is ready).
- **Keeping the setup.** An active instance whose consumer leaves its group without another instance taking the
  partition (a crash, which kafkajs may start again) is `joining`, but `keepsSetup` stays true for 30 s
  (`SVT_TEST_PROCESSING_AGENT_KEEP_SETUP_MS`). Active again within that time, it goes on where it was. Else, and at once
  when it becomes standby or the agent stops, it **gives the setup up**: the listeners of `onRelease` run, with why
  (`standby`, `stop`, `not active again`). The run of the tests listens: a test in flight is aborted, and its finish
  tried once ("The release and the stop", below).
- A clean stop of the active instance leaves the group at once, and the standby one gets the partition. After a crash
  the broker waits for the session timeout of the consumer, 10 s.
- After every change of the group the active consumer starts at the end of the topic (the group has no stored offset):
  a request produced in that moment can be lost.

A crash of the consumer is handled as in WPAgentNext: kafkajs starts it again by itself when it can (`restart: true`);
else the agent disconnects it, waits 5 s, and builds one new consumer with the same group.

## The state

`SvtTestProcessingAgentStateService` holds the one state document of the contract (`EpicTestProcessingState` of
`svt-ts-types`), with every key from the start: `testSetupId`, `agent`, `db`, `setup`, `tools` (the tools service),
`current` and `last` (the run service). It changes only through `update(change)`: a change gives the keys that change, each
with its whole new value. `update` compares before and after **without `db.checkedAt` and `setup.readAt`**: a read that
found nothing new is no real change, and its times go out with the next event. A real change tells the publisher, which
sends one event for all the changes of one turn of the event loop.

`SvtTestProcessingAgentStatePublisher`:

- sends the document on `svt.test-processing-agent.state` (key: the setup id as a text; value
  `{ type: 'TestSetupState', data: { state } }`) after a real change, when the instance becomes active, and every
  `SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS`;
- gives every event the next `seq` (1 for the first event of a run) and `sentAt` now; `GetState` gives the current
  `seq` without an event, 0 before the first one;
- sends one event at a time: a change while one is on its way makes one more event after it, with the document of that
  moment, so events never overtake each other; an event that cannot be sent is dropped (and said once in the log);
- the timer is on time: a tick sends its event and waits for nothing.

## The record of the setup

`SvtTestProcessingAgentSetupReader` sends `GetAllSvtTestSetups { filter: { ids: [<setup id>] } }` (no header):

- when the instance becomes active and the client of the DB agent is ready (`isReady`), else when the client becomes
  ready (`onReady`) while the instance is active: at the start both consumers join their groups at the same time, and
  the client is often not ready yet at the activation;
- then every `SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS` (its own timer, started by the lifecycle), when no read is
  pending. A standby instance reads nothing.

The answer is a normal change of the state (`stateOfTestSetups`): a `Success` with the row of the setup gives
`db.reachable` and `setup` with `found`, `name`, `generalLocation`, `readAt` (the DB allows `NULL` in the name and the
location of a setup: such a row is found, with the null); a `Success` without it gives `setup.found: false`; any other
status, data that the agent cannot read, or no reply gives `db.reachable: false` with the reason in `db.lastError`, and
`setup` stays. The first answered read after a start, or after the setup was missing, logs `Test setup <id> is in the
DB`. `read()` also returns what it found, for a caller that needs it now.

- **No setup in the DB** is said in the log about once a minute (`The DB has no test setup <id>: ...`): again at the
  first read that comes at least `SVT_TEST_PROCESSING_AGENT_NOT_FOUND_LOG_MS` (60 s) minus half a period after the last
  time. The first read (at the activation, or when the client gets ready) is not on the beat of the timer; without the
  slack the line would come every 60 to 90 s.
- **A read on its way when the instance gives its setup up** (`onRelease`: standby, the stop, not active again) or when
  the reader stops (`stop()`, in the stop of the agent): its answer is returned to a caller of `read()`, but it changes
  nothing in the state and logs nothing. The reader keeps a generation that both raise; a read of an older one is
  dropped.

`SvtTestProcessingAgentKafkaDbClient` is the client of WPAgentNext under the new names: a NestJS `ClientKafka` on
`svt.db-agent.request`, a new `ClientKafka` for each attempt to connect (every 5 s), ready once its consumer holds its
partition of `svt.db-agent.request.reply` (then it tells the listeners of `onReady`). Its consumer group is
`svt-test-processing-agent.<setup id>.<instance id>-client`: one group per run of the agent, so that two instances of
one setup never fight over the one partition of the reply topic; it never commits. A crash of its consumer makes it not
ready until the consumer joins again; when kafkajs does not start the consumer again, the client is closed and a new one
connects after 5 s. A request waits at most `SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS` for its reply.

## Who may send a message

`SvtTestProcessingAgentAccess.require(context, minimumRole)` (`modules/access/`) resolves with the user of the header
`svt_userId` (`SvtUser`) when it may send the request, and otherwise throws the refusal, a
`SvtTestProcessingAgentRequestError`:

1. no header: 401, `<type> needs a user: send the header svt_userId`;
2. a header that is no user id (a positive integer up to 2147483647 in plain decimal form): 401, `The header svt_userId
   must be a positive integer`;
3. the user is read through `SvtTestProcessingAgentUsers`: no such user, 401 `Unknown user: <id>`; the DB agent does not
   answer and the user was never read, 503 `The DB agent does not answer: the user <id> cannot be checked`;
4. the user is switched off: 403, `User <id> is switched off`;
5. the role is below `minimumRole` (`isSvtUserRoleAtLeast`): 403, `<type> needs the role <level>; user <id> has the
   role <role>: ask a user with the role <level> or higher`.

The texts are those of WPAgentNext. `StartTest` and `AbortTest` call it with `SvtUserRole.User` (D16), after their step
1 (the data); their handler module imports `SvtTestProcessingAgentAccessModule`.

## The tools

`SvtTestProcessingAgentTools` (`modules/tools/`) holds the tools of this instance (D12): one per family of
`SVT_TEST_PROCESSING_AGENT_TOOLS`, a JSON object from a family to the command line of its tool as a list of words
(`{"Dummy": ["dummytool"]}`; no shell; `{}`: the instance runs no test).

- At the start (the lifecycle) and then every `describeRefreshMs` (10 minutes) the agent runs `<words> describe` for
  each family: in the temporary folder of the system, with the environment of the agent, in a process group of its own,
  killed after `describeTimeoutMs` (10 s). Two that ask for one family at the same time share one run.
- **Its own reader** of the command list (`readSvtTestProcessingAgentToolDescribe`; the reader of WPAgentNext expects
  the fields of the WP tool). A tool is `ok` when the command printed one JSON object in time, `profiles` holds
  `test/0.1`, `family` is the family of the configuration, and `testTypes` is a list of entries with `name`, `summary`
  and `abortGraceSeconds` (a number of 0 or more), each name once. Otherwise `ok` is false and `error` says why in one
  sentence: `dummytool describe ended with exit code 1: <the last line of its error output>`, `... did not end within
  10 s`, `... printed something that is not one JSON object`, `The tool does not have the profile test/0.1 (its
  profiles: none)`, `The tool reports the family "Dummy2", the configuration says "Dummy"`, `The test type "Run" of the
  tool has no abortGraceSeconds that is a number of 0 or more`, `... the program dummytool was not found: check
  SVT_TEST_PROCESSING_AGENT_TOOLS`.
- `tools` of the state shows every family of the configuration, sorted by family; before its first answer a tool is
  `ok: false` with `The agent has not asked the tool for its describe yet`. A change is logged.
- **The program of a command line** (its first word) is a name that the system finds on the `PATH`, an absolute path,
  or a relative path: a word with a `/`, or with the separator of the system (`\` on Windows). The configuration
  resolves a relative one at the start against the working directory of the agent (`svtTestProcessingAgentProgramOf`):
  the tool runs elsewhere (`describe` in the temporary folder, `serve` in the output folder of a test). The other words
  are passed as they are.
- A tool that is not `ok` is asked again at the next `StartTest` for its family (`ensure`), before the refusal.

## The run of a test

`SvtTestProcessingAgentRuns` (`modules/run/`) runs one test at a time. `StartTest` and `AbortTest` are in
[messages.md](messages.md), with every refusal; this is the inside.

**The slot** (D5) is the one test that holds the setup (`SvtTestProcessingAgentRun`). `StartTest` takes it at its step
4, before it reads the test, so that two requests that come together cannot both pass: the second gets 423. Every
refusal after that step gives it back. The slot is free again only in the last step of a run, after the finish is in the
DB. A `StartTest` that is still being checked is in the slot but not in `current` of the state.

**The files** (D11, D14): the results folder `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` has a folder per test,
`test-<testId>` (the output folder: `pathToResult`, the working directory of the tool, `outputDir` of `RunTest`), and
`current.json`, the note of the test that runs: `{ testId, family, testType, outputDir, acceptedAt, userId,
abortLimitMs }` (`abortLimitMs`: the time of an abort of the test, see "The abort"), written (to a side file, forced to
the disk with `fsync`, then renamed, and the folder forced too) before the start is recorded, so that a power cut cannot
lose the note of a test whose start is in the DB; written again with `outcome` (`{ resultStatus, message, finishedAt }`)
as soon as the outcome is known, and removed (the folder forced again) after the finish is recorded.

**The steps of a run** (`execute`), after the reply of `StartTest` (the phase `starting`):

1. The output folder is made, and the tool is started (`SvtTestProcessingAgentToolClient`): `<words> serve --no-log-file
   --log-level <SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL> --abort-at-end-of-input`, in the output folder, in a process
   group of its own (Linux; on Windows a hidden window and its own console), with the environment of the agent. Its
   error output goes line by line into the log of the agent, marked with the family (`[Dummy] ...`), at the level of the
   line. A line of its output or error output longer than 16 MiB (`\r` progress, or bytes without `\n`) is not kept:
   it is dropped up to its `\n` and logged with its length and start, so that the memory of the agent stays bounded (a
   reply that is dropped so is a tool that ends without a reply). The agent waits for `ready` (`readyTimeoutMs`, 30 s) and checks that it names the profile `test/0.1`; else the
   tool is killed, and the outcome is `ERROR`, `The tool of family <f> did not start: <reason>`.
2. `RunTest`, with the request id `test-<testId>` (each tool runs one test, so an id is never used twice), and the
   phase `running`. The params are built by `svtTestProcessingAgentRunTestParams`: `testType` is `familyTestType`;
   `testConfig` and `setupConfig` are the `configBody` texts of the DB as they are (never parsed: D8); `dut` is
   `{ name, entityName, id, type }`, `name` the serial number, else `<entityName>-<id>`, else `test-<testId>-device`;
   `outputDir`; `meta` `{ svtTestId, testSetupId, testTypeConfigId, testSetupConfigId, userId }`. Each `progress` event
   of the request goes into `current.progress`, with the time it came; a `status` event is logged at debug.
3. **The outcome** is set once, by what comes first: the reply (`Success`: its `resultStatus` and `message`; `Error`:
   `ERROR`, `<code>: <message>`), the end of the tool without a reply (`ERROR`, what happened and that the state of the
   setup is unknown), the timer of an abort, or an abort before the tool was ready (`CANCELLED`). The phase is
   `recording` from then on; what comes later (a late reply, the end of a tool that the agent ended) is logged and
   changes nothing. The message loses its NUL characters (a PostgreSQL `text` cannot hold one), a half of a character
   of two UTF-16 units becomes U+FFFD, and it is cut to 2000 characters (UTF-16 units, as the DB agent counts them, never
   half of a character); a `finishedAt` that is no real date-time is replaced by now; `current.json` gets the outcome.
4. **The record and the stop of the tool, side by side.** `UpdateSvtTestFinish { id, update: { finishedAt,
   pathToResult, testResultStatus, resultMessage } }` (`finishedAt` of the reply when it has one, else the time of the
   outcome; `resultMessage` always sent), tried again every `dbRetryMs` (5 s) until the DB agent answers `Success`; a
   `NotFound` (the test is not in the DB any more) ends the tries with a log line. A `BadRequest` (the DB agent refuses
   the data; a retry cannot change it) replaces the outcome once by one of the agent (`ERROR`, `The outcome of test <n>
   could not be stored (...): its files are in <path>, ... It was <status>: <message>`, the refused outcome cut so that
   the whole stays within 2000 characters); when that is refused too, the tries end as for
   `NotFound`. Meanwhile the tool is stopped: `Shutdown` when it waits for a request, and its reply, before the end of
   its input (under `--abort-at-end-of-input` a request still in its pipe when the input ends is not run; the kit says
   so with a WARNING), `stopWaitMs` (20 s) in all; on Linux `SIGTERM` to its process group and `termWaitMs` (10 s); then
   the kill of its tree (`SIGKILL` to the group; on Windows `taskkill /pid <pid> /T
   /F`, as the `python.exe` of a venv is a launcher) and `killWaitMs` (10 s). When the tool has ended, what still runs
   of its process group is killed. No tool is started again (D13). The stop of the tool never throws: a failure is
   logged, and the slot is freed all the same.
5. When both are done: `current.json` is removed, the slot is free, `current` is `null`, and `last` shows the test.
   **`last` changes only here, after the finish is in the DB.**

**The abort** (`AbortTest`, the stop, the release), by the phase: `starting`, the outcome is `CANCELLED` at once and the
tool is ended (step 4, without `Shutdown` while it is not ready); `running`, the control line `{"control": "abort", "id":
"test-<testId>"}` is written at once (it does not wait behind the request in flight), the phase is `aborting`, and a
timer of `abortGraceSeconds` of the test type plus `abortExtraMs` (5 s) starts (at most 2^31 - 1 ms, about 24.8 days, the
longest timer of Node: a tool may declare any grace): when the tool has not replied by then,
the outcome is `ERROR`, `Test <n> did not stop within <s> s after the abort and its tool was ended. ...`, and step 4 ends
the tool without `Shutdown` (its request is still in flight). `aborting` and `recording`: nothing more.

**The start that could not be confirmed** (step 12 of `StartTest`, no answer to `UpdateSvtTestStart`): the test does
not run. It keeps the slot, `current` shows it in `recording`, and its finish, `ERROR` with the text of the reply, is
recorded by step 4; then the slot is free. A refused start (`Error` reply), and a start that was not sent (the client of
the DB agent is not ready, or refuses the request as not ready), remove `current.json` and give the slot back at once:
nothing ran, and nothing is in the DB. `isReady` is checked before `current.json` is written (then no file is written)
and again just before the send.

## The release and the stop

- **An instance that gives its setup up** (`onRelease`: standby, or not active again within 30 s) and **the stop of the
  agent** (the first step of the stop, while the instance is still active) abort a test in flight as `AbortTest` does,
  with the same timer, and wait for its outcome; then the finish is tried **once** (also when the release comes while
  the agent waits between two tries: one more, and no more; a `BadRequest` to that try is followed by the one try of
  the outcome of the agent, so two writes). When that try fails, the test keeps the slot in
  `recording`, `current.json` keeps its outcome, and its finish is recorded when the instance is active again, or at the
  next start. Wherever a task ends with the slot still held (that try failed; the wait for `result.json` of a left test
  ended by a release), the service looks again: when the instance is active and its DB client ready by then (it became
  active while the task ran, so `onActive` found the test busy), the record goes on at once (`idle`, `resume`).
- The waits of a run (`SvtTestProcessingAgentRun.nap`) end at a release (`wake`); each clears only its own wake-up, and
  the wait that bounds the first `describe` of the tools is cancelled when the `describe` comes first, so that its
  timer keeps nothing alive.
- A `StartTest` that is still being checked when the release or the stop comes is refused before it records a start
  (503); one whose start is being recorded becomes a test that is cancelled before it starts.
- During the stop a new `StartTest` gets 503 `The agent of test setup <id> is stopping: ...`. The stop resolves when
  nothing works on the slot any more.

## A test that was left

When the agent starts, the run service reads `current.json` (when the modules start):

- None: the slot is free.
- A file that cannot be read (not JSON, a key missing or wrong): it is logged, renamed to
  `current.broken-<time>.json` (`2026-12-12T10-15-30-123Z`: no `:`, which Windows does not take), and the slot is free.
- The note of a test: it takes the slot, and `current` shows it with the phase `recording`. When the instance is active
  and its client of the DB agent is ready (`onActive`, `onReady`), the agent records its finish: the outcome that
  `current.json` keeps, when the agent that wrote it knew it; else it waits for `result.json` in the output folder of
  the test (a tool that lost its agent aborts its test and writes it, D14), at most the time of an abort of the test
  (`abortLimitMs` of `current.json`) or the longest `abortGraceSeconds` of its tools (after their first `describe`) plus
  `abortExtraMs`, whichever is longer (a tool whose `describe` fails now still gets the time of its test), and records
  its `resultStatus` and `message` (and
  `finishedAt`); without it `ERROR`, `The agent stopped during test <n>. The state of the setup is unknown: a person
  must look at it`. The finish is tried as in step 4 of a run; then `current.json` is removed and the slot is free.

A tool whose agent died ends by itself: its input closes with the agent, and `--abort-at-end-of-input` makes it abort
its test, run its clean-up, write `result.json` (`CANCELLED`) and end (exit code 1: its output is closed too). A tool
that hangs in its test does not end that way: the agent of the next start cannot know its process, and does not kill it.
That holds for an agent that runs as a plain process. In a container, every process ends with the first one; under the
unit of a real setup (`deploy/`, `KillMode=mixed`) systemd kills what is left of the service when the agent has gone, at
once: the tool and its program then end without their clean-up, and the test is recorded "unknown" at the next start
([runtime-and-deployment.md](runtime-and-deployment.md#the-stop-of-the-service)).

## Start and stop

`SvtTestProcessingAgentLifecycle` (`src/app/`), called by `main.ts` after `app.init()` (which registers the handlers):

1. the topics: created when missing; while the broker does not answer, again every 5 s, said in the log;
2. the producer;
3. the client of the DB agent, in the background;
4. the consumer of requests (it joins its group; the first read of the setup comes when it becomes active);
5. the timers: the state event, the read of the setup, and the `describe` of the tools (at once, then every 10 minutes);
6. `main.ts` listens on the HTTP port.

Before that, when the modules start (`app.init()`), the run service checks the results folder (it makes it when it is
missing, and writes and removes a file in it: a folder that cannot be written ends the start, with a message that names
`SVT_TEST_PROCESSING_AGENT_RESULTS_DIR`) and reads `current.json` ("A test that was left", above).

The stop (`enableShutdownHooks`, `beforeApplicationShutdown`), in this order:

1. the test in flight (`SvtTestProcessingAgentRuns.stop`), while the instance is still active and sends its state: no
   new `StartTest` is taken (503), the test is aborted as by `AbortTest` with the same timer, its outcome is waited for,
   and its finish is tried once; when that fails, `current.json` keeps the outcome for the next start;
2. the consumer of requests, so that no new request arrives (the instance gives its setup up at once);
3. the timers of the read of the setup and of the tools (a `describe` on its way is ended);
4. the replies of the requests that were in flight (`SvtTestProcessingAgentRequestConsumer.settle`, at most 5 s), and
   one last state event when the instance was active as the stop began (`SvtTestProcessingAgentStatePublisher.last`,
   which also ends the timer of the state);
5. the client of the DB agent, the producer.

The first step can take as long as the longest `abortGraceSeconds` of the tools, plus `abortExtraMs` (5 s), plus the
stop of a tool that does not answer (`stopWaitMs` 20 s, `termWaitMs` 10 s, `killWaitMs` 10 s), plus one try of the
finish (`SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS`): a container or a service manager must give the agent that long
before it kills it (the compose services have `stop_grace_period: 90s` with the Dummy tool and `260s` with the ITS3
tool, the unit of a real setup `TimeoutStopSec=260s`: [runtime-and-deployment.md](runtime-and-deployment.md#the-stop)).

`main.ts` also logs an unhandled rejection instead of letting it end the process.

## Tests

- **Unit** (next to the code): the copied specs of the Kafka layer, the dispatcher, the state service and the publisher,
  the users and the DB client, adapted; the request record with a text, a zero, a negative or a missing `testSetupId`;
  a request for another setup; the access service; `GetState`; the reader of the setup (found, with a null name or
  location, not found and its log, the DB agent away, the name changes, a read that ends after the release or the stop);
  the shapes of the contract. From #475:
  - the configuration (`TOOLS` that is not JSON, not an object, a command that is not a list of words, a wrong family;
    a relative program resolved against the working directory, a bare name and an absolute path kept; a relative
    results folder; a results folder that cannot be written);
  - the client of one tool (`tool/`: the start and its profile, no `ready`, no program, the request and its progress,
    the abort beside the request in flight, the lines that are not of the contract, the end of the tool, `SIGTERM`, the
    kill, a process left in the group) and the line splitter;
  - the reader of `describe` (each reason for `ok: false`), its run (the exit code, the time, two objects, no program,
    the stop) and the tools service (sorted, asked again for a `StartTest`, one run for two callers, the refresh);
  - `StartTest` and `AbortTest` through the dispatcher: step 1 and step 2 in their order (`handlers/tests/`);
  - the run service (`run/svt-test-processing-agent-runs.service.spec.ts`, with the fake test tool as a child
    process): each refusal of steps 3 to 12 in its order, and the slot given back (also the 503 of a folder that cannot
    be looked at, and of a start that was not sent); two `StartTest` at once; the `RunTest` that is sent (the bodies
    byte for byte, the device and its name, the folder, the meta, the command line and the working directory of the
    tool); each row of the outcome table (also a folder that cannot be made, and a fault of the agent); the cut and the
    cleaning of the message, and a `finishedAt` that is no real time; `Shutdown` and its reply before the end of the
    input; the retry of the finish, a test that is not in the DB any more, a finish that the DB agent refuses (once, and
    twice); `AbortTest` in each phase and its timer (a reply in time, a tool that ignores the abort and `SIGTERM`, a
    tool that ends by itself while aborting); the stop during a test, during the retry, during the checks and during
    the record of the start; the release and the activation after it, in both orders (active again while the one try,
    or the wait for `result.json`, is on its way, and after it); each case of the start with `current.json`; every state
    of a run against the contract. `svt-test-processing-agent-run.spec.ts`: the waits of a run (`nap`, `wake`,
    `cancel`) and its outcome.
- **e2e** (`test-e2e/`, on the e2e broker, with the fake client of the DB agent but in one case, which plays the DB agent
  for the real client):
  - `kafka/`: `GetState`, a request for another setup and for no setup, a request older than 30 s (the agent's consumer
    is paused while the record waits, with `pauseFetchingForSpecs()` of the consumer of requests: the request topic
    keeps the broker's time stamps), a correlation id twice, `StartTest` and `AbortTest` without a user, the state events
    (the key, the timer, an event after a change and none for a read that found nothing new), the topics, a restart, a
    second instance of the same setup (standby, no event) and the hand-over to it;
  - `run/` (the fake test tool): a whole run seen from Kafka (the reply, the state events of each phase with the
    progress, then `last`; the writes of the start and the finish in their order), an abort, a second `StartTest`
    during a run, an `AbortTest` of another test, a `StartTest` without a user;
  - `tool/` (the real Dummy tool, `dummytool` of the PATH or `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL`; skipped with a
    message without it, and failing when `CI` is set): the example configurations of `TestTools/Dummy/examples/` give
    `SUCCESS` (the sweep and `SelfCheck`), `FAILURE`, `ERROR` through an exception, `PARTIAL_SUCCESS`, an `Error` reply
    (the refused one), no reply after an abort (the hanging one: the tool is ended) and no reply at all (the crashing
    one), each with the record of the outcome table; an abort of a running sweep gives `CANCELLED`; two instances for
    two setups run a sweep each at the same time.

  The e2e specs check every reply and every state event that they get against the shapes of the contract
  (`modules/contract`; `test-e2e/utils/e2e-kafka.ts` does it for `run/` and `tool/`).
- **The scripts** (`scripts/`, #476: not part of the app): `scripts/lib/*.spec.mjs` check the command lines of
  `seed-dummy.mjs` and `run-test.mjs` (every option, the defaults, each refusal), the configurations of the Dummy family
  against the example files of the tool, the lines of `watch`, and their Kafka part with a fake kafkajs (the headers,
  the reply, the timeout that also covers the start of their consumer, a consumer that crashes or never fetches). On a
  broker they were tried by hand on the local stack ([runtime-and-deployment.md](runtime-and-deployment.md), and the
  notes of #476 in [poc/progress.md](poc/progress.md)).
- **What the unit specs check against the shapes**: the replies of the `GetState` spec and of the spec of the handlers
  of `StartTest` and `AbortTest`, the value of every event of the specs of the publisher, the states and the events of
  the spec of the reader of the setup, the first state of the state service, the states of the tools service and of a
  run. The other unit specs check their replies field by field.
- `SvtTestProcessingAgentFakeDbClient` (`modules/db/testing`) answers `GetAllSvtTestSetups` (`setSetup`), `GetAllUsers`
  (`setUser`), and `GetSvtTestProcessingData`, `UpdateSvtTestStart` and `UpdateSvtTestFinish` (`setTest`; the updates
  change the test, `test(id)` reads it back, `writes` lists the two updates in their order) as the DB agent does, and any
  type that a spec sets (`answer`, `hang`); `ready = false` makes it reject as the real client does before it can send.
  `fakeProcessingData()` is a test of the family `Fake`.
- **The fake test tool** (`test/fake-test-tool/fake-test-tool.mjs`, in the style of WPAgentNext's fake tool): `describe`
  and `serve` of the profile `test/0.1`; its options (before the mode) change its family, its grace time, its
  `describe` and its `ready`; its behaviour for a `RunTest` comes from the test configuration it gets (steps and their
  progress, a result, an `Error` reply, no reply, an exit in the middle, an abort that is ignored, slow or hangs,
  `SIGTERM` ignored). It honours `--abort-at-end-of-input` and writes `fake-start.json` (its words and working directory)
  and `fake-request.json` (the params of `RunTest`).
