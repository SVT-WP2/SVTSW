# TestProcessingAgent: what the agent does for each message

The behaviour of the agent, message by message, as the code does it today (#474, #475). The interface itself (the topics,
the envelope, the statuses, the headers, the schemas) is the contract,
[svt.test-processing-agent.kafka.yaml](../../Documentation/Kafka/svt.test-processing-agent.kafka.yaml); the inside is
[architecture.md](architecture.md).

## 1. Every request

1. **Routing.** The agent acts only on a request whose `data.testSetupId` is the setup id of this instance
   (`SVT_TEST_PROCESSING_AGENT_SETUP_ID`). `data.testSetupId` must be a JSON number that is an integer from 1 to
   2147483647. Every other record gets no reply: a request for another setup is ignored without a log line above
   debug; a record that is not JSON, has no text `type`, or has no such `data.testSetupId` (a text `"7"`, a zero, a
   negative number, a fraction, no `data`) gets one log line, `A record that cannot be read as a request: <why>; no
   reply`.
2. **Taken before.** A request whose `kafka_correlationId` the agent took in the last 10 minutes (at most 1000 ids) is
   dropped with a log line: no run, no reply.
3. **Age.** By the time stamp of the record (the broker's, `LogAppendTime`): older than 30 s, `Unavailable`
   `The request is too old (<n> s): send it again`; more than 30 s in the future, `Unavailable`
   `The clocks of the broker and the agent differ by <n> s`. Not run.
4. **Type.** An unknown `type`: `BadRequest` `Unknown request type: <type>`, reply type `<type>Reply`. The agent knows
   `GetState`, `StartTest` and `AbortTest`.
5. **Data.** `data` that is not an object: `BadRequest` `data must be an object`. (A record without an object `data`
   never gets here: it names no setup.)
6. **The handler.** Its result is the `data` of a `Success`. A refusal is its status and message. An error that the
   handler did not expect is `UnexpectedError` `Unexpected error while processing <type>`; the error goes to the log
   only.
7. **The reply** goes to `kafka_replyTopic` (none without it), to the partition of `kafka_replyPartition`, with
   `kafka_correlationId` copied and `kafka_nest-is-disposed` set. The log has one line per request for this setup:
   `<type> → <status> in <n> ms user=<id, -, or invalid> [<correlation id>]`, never a raw value of the request.

The header `svt_userId` is read (its text, `null` for a header without text, nothing when it is missing) and handed to
the handler in its context. `GetState` ignores it, also a wrong one. `StartTest` and `AbortTest` check the user and the
role with `SvtTestProcessingAgentAccess.require(context, SvtUserRole.User)`, after their step 1; its refusals are in
[architecture.md](architecture.md#who-may-send-a-message).

## 2. GetState

`{ "type": "GetState", "data": { "testSetupId": <setup id> } }` → `GetStateReply` with `{ state }`: the state document
of this moment, with the `seq` of the last event (0 before the first) and `sentAt` now. It reads nothing and makes no
event. No user needed. No refusal of its own.

## 3. StartTest

`{ "type": "StartTest", "data": { "testSetupId": <setup id>, "testId": <test id> } }`, with the header `svt_userId` →
`StartTestReply` with `{ testId, acceptedAt }` once the test is accepted and its start is recorded (D4). The run goes on
by itself and is seen only in the state events (§6). `<setup>` is the setup id of the agent, `<n>` the test id.

The checks, in this order; the first that fails is the reply.

**What a refusal means to a client** (D14 of #471; the Supervisor acts on it): `401`, `403`, `404`, `409`: this test
will not start as it is (the Supervisor ends a waiting test with `ERROR` and the message); `423`: the setup is busy;
`400`, `500`, `503`: later (nothing is recorded; the client tries again). So the refusals that a person corrects at the
setup, without a new test, are `503`: no tool of the family, a tool that cannot run tests, and an output folder that
exists already (#486; they were `409` before).

| Step | What is checked | Status | `error.message` |
|---|---|---|---|
| 1 | `data.testId` is an integer from 1 to 2147483647 | 400 | `data.testId must be the id of a test: an integer from 1 to 2147483647` |
| 1 | `data` has no other key than `testSetupId` and `testId` | 400 | `data has a key that StartTest does not take: <key>. Send only testSetupId and testId` |
| 2 | the user: known, switched on, role `User` at least | 401, 403, 503 | the texts of the access service ([architecture.md](architecture.md#who-may-send-a-message)) |
| 3 | the agent has read its setup from the DB | 503 | `Test setup <setup> cannot be checked: the agent has not read it from the database yet (<db.lastError>). Try again when the DB agent answers` |
| 3 | the setup is in the DB (`setup.found`) | 503 | `Test setup <setup> is not in the database: create it, or give its agent the id of a test setup that is there (SVT_TEST_PROCESSING_AGENT_SETUP_ID)` |
| 4 | the agent does not stop | 503 | `The agent of test setup <setup> is stopping: send the test again when it runs` |
| 4 | the instance serves the setup (it is active) | 503 | `This instance does not serve test setup <setup> now: send the test again` |
| 4 | the slot is free (no test in flight, no other `StartTest` between this step and its reply); **the slot is taken here**, and given back on every refusal below | 423 | `Test setup <setup> runs test <m>: wait until it has ended, or abort it` |
| 5 | `GetSvtTestProcessingData { id: testId }`: `NotFound` | 404 | `Test <n> is not in the database: check the id of the test` |
| 5 | no answer, another status, data that cannot be read | 503 | `Test <n> cannot be read: <the DB agent does not answer / the DB agent answered <status>: <message> / the DB agent sent data that the agent cannot read>. Try again later` |
| 6 | `testSetup.id` of the reply is the setup of this instance | 409 | `Test <n> belongs to test setup <m>: send it to the agent of test setup <m>` |
| 7 | `test.startedAt` is `null` | 409 | `Test <n> was started already: a test runs once; create a new test to run it again` |
| 7 | `test.testResultStatus` is `null` | 409 | `Test <n> has a result already: a test runs once; create a new test to run it again` |
| 8 | `testType.family` and `testType.familyTestType` are set (not null, not empty) | 409 | `The test type "<name>" has no family: no tool can run it. Set its family and familyTestType` |
| 9 | this instance has a tool of that family | 503 | `Test setup <setup> has no tool of the family "<family>": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent` |
| 9 | the tool is `ok` (one that is not is asked for its `describe` again first) | 503 | `The tool of the family "<family>" cannot run tests: <error of the tool>. Correct the tool or SVT_TEST_PROCESSING_AGENT_TOOLS, then start the test again` |
| 10 | the tool has the test type `familyTestType` | 409 | `The tool of the family "<family>" has no test type "<familyTestType>" (it has <its test types>): correct familyTestType of the test type "<name>"` |
| 11 | the output folder `<results dir>/test-<n>` does not exist, or is an empty folder | 503 | `The folder of test <n> exists already: <path>. Move it away, then start the test again` |
| 11 | the folder can be looked at | 503 | `The folder of test <n> cannot be checked: <path> (<error>). Check SVT_TEST_PROCESSING_AGENT_RESULTS_DIR of the agent` |
| 12 | the agent writes `<results dir>/current.json` | 503 | `The agent cannot write <path> (<error>): the test does not run. Check SVT_TEST_PROCESSING_AGENT_RESULTS_DIR of the agent` |
| 12 | `UpdateSvtTestStart { id, update: { startedAt: <acceptedAt> } }`: an `Error` reply (`current.json` is removed, the slot given back; nothing ran) | 503 | `The DB agent refused the start of test <n> (<status>: <message>): the test does not run` |
| 12 | the client of the DB agent cannot send (`isReady` is false before `current.json` is written: no file is written; or just before the send, or the client refuses the request as not ready: `current.json` is removed): the start was not sent, the slot is given back, nothing is in the DB | 503 | `The DB agent cannot be reached now: the start of test <n> was not sent, and the test does not run. Send it again` |
| 12 | the start was sent and no answer comes in time: it may be in the DB or not | 503 | `The start of test <n> could not be confirmed: the test does not run`. The agent keeps the slot, shows the test in `current` with the phase `recording`, records its finish `ERROR` with this text (tried again until it is written), and only then removes `current.json` and frees the slot |

A release of the setup or the stop of the agent while steps 5 to 11 run makes the request end with the first or the
second 503 of step 4, before a start is recorded.

### The run

1. `current.json` is there since step 12 (on the disk: `fsync`): `{ testId, family, testType, outputDir, acceptedAt,
   userId, abortLimitMs }` (`abortLimitMs`: the time of an abort of the test, `abortGraceSeconds` plus 5 s); it gets the
   outcome (`"outcome": { resultStatus, message, finishedAt }`) as soon as that is known (step 5). The phase is
   `starting`.
2. The output folder is made and the tool is started in it: `<words> serve --no-log-file --log-level <level>
   --abort-at-end-of-input`, its own process group, the environment of the agent. No `ready` within 30 s, or a `ready`
   without the profile `test/0.1`: the tool is killed; the outcome is `ERROR`, `The tool of family <family> did not
   start: <reason>` (`it sent no ready event within 30 s`, `its ready event does not name the profile test/0.1 (it names
   none)`, `it ended before it was ready (exit code 2): its lines in the log of the agent ([Dummy]) say why`, `the
   program dummytool was not found: check SVT_TEST_PROCESSING_AGENT_TOOLS`).
3. `RunTest` with the id `test-<n>` and the params:

   ```json
   {
     "testType": "<testType.familyTestType>",
     "testConfig": "<testTypeConfig.configBody, the text as it is>",
     "setupConfig": "<testSetupConfig.configBody, the text as it is>",
     "dut": {"name": "<dut.serialNumber>", "entityName": "<dut.entityName>", "id": 45, "type": "<dut.type>"},
     "outputDir": "<results dir>/test-<testId>",
     "meta": {"svtTestId": 123, "testSetupId": 7, "testTypeConfigId": 8, "testSetupConfigId": 3, "userId": 4}
   }
   ```

   The bodies are never parsed (D8). A device without a serial number (or with one of spaces only) is named
   `<entityName>-<id>`; a test whose device rows are missing (both null) `test-<testId>-device`.
4. The phase is `running`. Each `progress` event goes into `current.progress` (`step`, `totalSteps`, `percent`,
   `message`, each `null` when the event has none, and `at`, the time it came).
5. The outcome (D9), set once, by what comes first:

   | What happens | Recorded status | Recorded message |
   |---|---|---|
   | A `Success` reply | `data.resultStatus` | `data.message` (`finishedAt` of the data when it is a real date-time, in the form of `toISOString`) |
   | A `Success` reply whose `resultStatus` the DB does not know | `ERROR` | `The tool replied with a result status that the agent does not know ("<value>"): <data.message>. The state of the setup is unknown: a person must look at it` |
   | An `Error` reply: nothing ran | `ERROR` | `<code>: <message>` of the reply |
   | The tool ends without a reply | `ERROR` | `The tool of family <family> ended during test <n> without a reply (exit code 3). The state of the setup is unknown: a person must look at it` |
   | No reply within the time of an abort: the agent ends the tool | `ERROR` | `Test <n> did not stop within <s> s after the abort and its tool was ended. The state of the setup is unknown: a person must look at it` |
   | The tool does not start (step 2) | `ERROR` | `The tool of family <family> did not start: <reason>` |
   | An abort before the tool is ready | `CANCELLED` | `Cancelled before the test started` |
   | A fault of the agent during the run (an error that it did not expect) | `ERROR` | `The agent failed during test <n> (<what failed>). The state of the setup is unknown: a person must look at it` |

   Every message loses its NUL characters (a PostgreSQL `text` cannot hold one), a half of a character of two UTF-16
   units becomes U+FFFD, and it is cut to 2000 characters. A `finishedAt` that is no real date-time
   (`2026-02-30T00:00:00Z`, `24:00:00`) is replaced by the time of the outcome.

6. The phase is `recording`. `UpdateSvtTestFinish { id, update: { finishedAt, pathToResult, testResultStatus,
   resultMessage } }`: `finishedAt` of the reply when there is one, else the time of the outcome; `pathToResult` the
   output folder; `resultMessage` always sent. Until the DB agent answers `Success` the agent tries again every 5 s
   (`dbRetryMs`); `current` stays in `recording`, and `last` does not change. A `NotFound` (the test was deleted) ends
   the tries: logged, and `last` stays as it was. A `BadRequest` (the DB agent refuses the data: a retry cannot change
   it) makes the agent record, once, `ERROR`, `The outcome of test <n> could not be stored (<the answer>): its files are
   in <path>, and a person must look at them. It was <status>: <message>` (now; the refused outcome is cut so that the
   whole text stays within 2000 characters); when that is refused too, the tries end as for `NotFound`.
   Meanwhile the tool is stopped: `Shutdown` when it waits for a request, and its reply, before the end of its input
   (under `--abort-at-end-of-input` a request still in its pipe when the input ends is not run); 20 s in all;
   `SIGTERM` to its process group, 10 s (Linux); the kill of its tree.
7. When the finish is written and the tool has ended: `current.json` is removed, the slot is free, `current` is `null`,
   and `last` shows the test. **`last` changes only here.**

## 4. AbortTest

`{ "type": "AbortTest", "data": { "testSetupId": <setup id>, "testId": <test id> } }`, with the header `svt_userId` →
`AbortTestReply` with `{ testId, phase }`: the phase as the reply leaves.

| Step | What | Status | `error.message` / what happens |
|---|---|---|---|
| 1 | `data.testId` and the keys | 400 | the texts of step 1 of `StartTest`, with `AbortTest` |
| 1 | the user, role `User` at least | 401, 403, 503 | the texts of the access service |
| 2 | `testId` is the test in flight on this instance (in `current`) | 409 | `Test <n> does not run on test setup <setup>: it has ended, or it was never started here. See the state of the setup` |
| 3 | `starting` (the tool is not ready yet) | | the outcome is `CANCELLED`, `Cancelled before the test started`; the tool is ended; the reply says `recording` |
| 3 | `running` | | the control line `{"control": "abort", "id": "test-<n>"}` is written at once, the phase becomes `aborting`, and a timer starts: `abortGraceSeconds` of the test type plus 5 s (`abortExtraMs`), at most 2^31 - 1 ms (the longest timer of Node). The reply of the tool in time is the outcome (`CANCELLED`, or what the test could still finish); else the agent ends the tool (without `Shutdown`), and the outcome is `ERROR`, `Test <n> did not stop within <s> s after the abort and its tool was ended. ...`. The reply says `aborting` |
| 3 | `aborting` or `recording` | | nothing more to do (the timer is not started again); the reply says that phase |
| 4 | | `Success` | `{ testId, phase }` in every case of step 3 |

## 5. The stop, the release of the setup, and a start after a stop

- **The stop of the agent** (before its consumer leaves, so the state events still go out) and **an instance that gives
  its setup up** (standby, or not active again within 30 s): a test in flight is aborted as by `AbortTest`, with the
  same timer; the agent waits for the outcome and tries the finish once (a `BadRequest` to that try is followed by the
  one try of the outcome of the agent: two writes). When that fails, `current.json` keeps the
  outcome, the test keeps the slot in `recording`, and the finish is recorded when the instance is active again (and its
  DB client ready; also when it became active again while the one try was on its way), or at the next start. During
  the stop a new `StartTest` gets 503 (step 4).
- **The start, when the instance is active and the DB client is ready, with a `current.json`**: the test takes the slot
  at once (`current`, phase `recording`). Its finish is the outcome that `current.json` keeps (the agent knew it before
  it stopped); else the agent waits for `result.json`, at most `abortLimitMs` of `current.json` or the longest
  `abortGraceSeconds` of its tools plus 5 s, whichever is longer, in the output folder (a tool that lost its agent aborts its test and writes it) and records its `resultStatus`,
  `message` and `finishedAt`. A release during that wait ends it; the wait starts again when the instance is active
  again (also when that came while it waited). Without `result.json`: `ERROR`, `The agent stopped during test <n>. The
  state of the setup is unknown: a person must look at it`. Then `current.json` is removed and the slot is free.
- A `current.json` that cannot be read is logged at error level, renamed to `current.broken-<time>.json`, and the slot
  is free.

## 6. The state event

On `svt.test-processing-agent.state`, key the setup id as a text (`"7"`), value
`{ "type": "TestSetupState", "data": { "state": { ... } } }`, from an active instance only:

- when the instance becomes active;
- after every real change of the state (all the changes of one turn of the event loop are one event; a change of
  `db.checkedAt` or `setup.readAt` alone is none);
- every `SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS` (5 s), changed or not; the timer waits for nothing.

`seq` is 1 in the first event of a run and grows by one with every event; an event that cannot be sent is dropped
(logged once until events go out again). One event is on its way at a time; a change meanwhile makes one more event
after it.

What the state holds today:

| Key | Today |
|---|---|
| `testSetupId`, `agent` | from the configuration and the start: `agent.version` (`APP_VERSION`, else the version of the package under npm, else `local`), `agent.startedAt` |
| `db` | the last read of the DB agent: `reachable` (the last read got a `Success` whose data the agent could read), `checkedAt` (the time of the last read, answered or not), `lastError` (why the last read failed: `The DB client is not ready`, `The DB agent did not answer within <n> ms`, `The DB agent answered <status>: <message>`, `The DB agent sent data that the agent cannot read`) |
| `setup` | the record of the setup from the last answered read (below): `found`, `name` (as the DB has it: a text, also an empty one, or `null` when the DB has none), `generalLocation` (the same), `readAt`; `found: false` and nulls while the DB has no such setup or was never read |
| `tools` | every family of `SVT_TEST_PROCESSING_AGENT_TOOLS`, sorted by family, as its last `describe` gave it: `tool`, `version`, `ok`, `error` (why it cannot run tests; before its first answer `The agent has not asked the tool for its describe yet`), `testTypes` (`name`, `summary`, `abortGraceSeconds`); `[]` without tools |
| `current` | the test that holds the setup (§3): `testId`, `userId`, `family`, `testType` (the name inside the tool), `phase` (`starting`, `running`, `aborting`, `recording`), `acceptedAt`, `progress` (the last progress event, `null` before the first); `null` when the setup is free |
| `last` | the last test of this run of the agent whose finish is in the DB: `testId`, `resultStatus`, `message`, `finishedAt`; `null` before the first |

## 7. The read of the setup

When the instance becomes active and its client of the DB agent is ready (else as soon as the client is ready), and then
every `SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS` (30 s) when no read is pending, the agent sends
`GetAllSvtTestSetups { filter: { ids: [<setup id>] } }` to the DB agent ([its messages](../../DbAgentNext/docs/messages.md)),
without a header, and waits at most `SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS`:

| The DB agent | `db` | `setup` | Log |
|---|---|---|---|
| `Success`, with the row of the setup | `reachable: true`, `lastError: null` | `found: true`, its `name` and `generalLocation` (each a text, or `null` when the DB has none), `readAt` | `Test setup <id> is in the DB`, at the first such read and after the setup was missing |
| `Success`, without it | `reachable: true`, `lastError: null` | `found: false`, nulls, `readAt` | `The DB has no test setup <id>: this instance runs, and runs no test until the setup is in the DB. Check SVT_TEST_PROCESSING_AGENT_SETUP_ID.`, about once a minute: again at the first read that comes at least 60 s minus half a period after the last time (45 to 75 s with the default period) |
| another status, data that cannot be read, no reply | `reachable: false`, `lastError` says why | stays as it was | `The read of test setup <id> from the DB failed: <why>`, each time |

`checkedAt` is the time of every read; `readAt` that of every answered read. A standby instance reads nothing. The agent
keeps running in every case. A read that is still on its way when the instance gives its setup up (it becomes standby,
the agent stops, or it is not active again within 30 s) changes nothing and logs nothing when its answer comes.

## 8. Health

`GET /health` on `SVT_TEST_PROCESSING_AGENT_HTTP_PORT` (7696): the Terminus format with one indicator, `kafka` (the broker
lists its topics within 3 s, through an admin client of its own). The DB agent and the record of the setup are not part
of it: the agent is healthy while it can talk to its broker, also when it is standby.
