# SVTSupervisor: what the Supervisor does for each message

The behaviour of the Supervisor, message by message, as the code does it today (#485, #486). The interface itself (the
topics, the envelope, the statuses, the headers, the schemas) is the contract,
[svt.supervisor.kafka.yaml](../../Documentation/Kafka/svt.supervisor.kafka.yaml); the inside is
[architecture.md](architecture.md).

## 1. Every request

1. **A request.** A record of `svt.supervisor.request` whose value is JSON with a text `type`. A request names no setup.
   A record that is not JSON or has no text `type` gets no reply and one log line, `A record that cannot be read as a
   request: <why>; no reply`.
2. **Taken before.** A request whose `kafka_correlationId` the Supervisor took in the last 10 minutes (at most 1000 ids)
   is dropped with a log line: no run, no reply.
3. **Age.** By the time stamp of the record (the broker's, `LogAppendTime`): older than 30 s, `Unavailable`
   `The request is too old (<n> s): send it again`; more than 30 s in the future, `Unavailable`
   `The clocks of the broker and the Supervisor differ by <n> s`. Not run.
4. **Type.** An unknown `type`: `BadRequest` `Unknown request type: <type>`, reply type `<type>Reply`. The Supervisor
   knows `GetState`, `RunTests` and `CancelTests`.
5. **Data.** `data` that is not an object, or no `data`: `BadRequest` `data must be an object`.
6. **The handler.** Its result is the `data` of a `Success`. A refusal is its status and message. An error that the
   handler did not expect is `UnexpectedError` `Unexpected error while processing <type>`; the error goes to the log
   only.
7. **The reply** goes to `kafka_replyTopic` (none without it), to the partition of `kafka_replyPartition`, with
   `kafka_correlationId` copied and `kafka_nest-is-disposed` set. The log has one line per request:
   `<type> → <status> in <n> ms user=<id, -, or invalid> [<correlation id>]`, never a raw value of the request.

Only the active instance gets requests (it holds the one partition of the request topic); a standby one gets none. The
header `svt_userId` is read (its text, `null` for a header without text, nothing when it is missing) and handed to the
handler in its context. `GetState` ignores it, also a wrong one. `RunTests` and `CancelTests` check the user and the role
with `SvtSupervisorAccess.require(context, SvtUserRole.User)` after their step 1 (D11); its refusals are in
[architecture.md](architecture.md#who-may-send-a-message).

## 2. GetState

`{ "type": "GetState", "data": {} }` → `GetStateReply` with `{ state }`: the state document of this moment, with the
`seq` of the last event (0 before the first) and `sentAt` now. It reads nothing and makes no event. No user needed. It
ignores the keys of `data`. No refusal of its own.

## 3. RunTests and CancelTests

Both take `{ "testIds": [<test id>, ...] }` and the header `svt_userId`, and answer `Success` with `{ items }`: one item
per test, in the order of the request (D12), `{ testId, outcome, testSetupId, message }`. `testSetupId` is the setup of
the test (of its setup configuration), `null` when the test is not in the DB; `message` says why for `refused`, else
it is `null`. One test that cannot be queued or cancelled does not stop the others. `<n>` is a test id, `<m>` a setup id.

The checks of both, in this order; the first that fails is the reply:

| Step | What is checked | Status | `error.message` |
|---|---|---|---|
| 1 | `data.testIds` is a list of 1 to 100 different integers from 1 to 2147483647 | 400 | `data.testIds must be a list of 1 to 100 different test ids` |
| 1 | `data` has no other key | 400 | `data has a key that <type> does not take: <key>. Send only testIds` |
| 2 | the user: known, switched on, role `User` at least | 401, 403, 503 | the texts of the access service |

### RunTests

3. `QueueSvtTests { ids: testIds }` to the DB agent, with the user in the header. No answer: 503 `The DB agent did not
   answer: the tests may be in the queue or not. Look at the list of the tests, and send the request again for those that
   are still pending`. Another status: 503 `The DB agent answered <status> (<message>): the tests were not queued. Send
   the request again`. An answer that cannot be read: 503 `The DB agent sent an answer that the Supervisor cannot read:
   the tests may be in the queue or not. ...`.
4. The items:

   | Outcome of the DB agent | Item |
   |---|---|
   | `queued` | `queued`, `message: null` |
   | `notFound` | `refused`, `Test <n> is not in the database: check the id of the test` |
   | `notPending`, state `QUEUED` | `refused`, `Test <n> is in the queue already` |
   | `notPending`, state `RUNNING` | `refused`, `Test <n> runs already` |
   | `notPending`, an ended state | `refused`, `Test <n> has ended (<state>): a test runs once; create a new test to run it again` |
   | anything else (a fault of the DB agent) | `refused`, `The DB agent answered <outcome> (<state>) for test <n>, which the Supervisor does not expect: look at the test, and send the request again` |

5. The queue is read again (not awaited; also after a refusal of step 3), and the reply goes.

The Supervisor does not look at the test type, the family or the tools: the agent of the setup refuses a test that it
cannot run when its turn comes, and the test then ends with `ERROR` and the reason (§4, the answers of `StartTest`).

### CancelTests

3. **The ids are noted** before anything else: from now on the loops send no `StartTest` for them, and the last read of
   the queue of every setup counts as old; the queue is read again (so that the other setups do not wait for the end of
   the cancel). The note ends when the reply goes (also after a refusal).
4. **A test whose `StartTest` waits for its answer**: the handler waits for that answer, at most `cancelStartWaitMs`
   (10 s). Accepted: the test runs (step 6, without step 5). Refused, or no answer in that time: step 5, and the DB
   decides. (A test refused for good by its agent is not ended with `ERROR` by its loop while the note lasts: the cancel
   ends it.)
5. `FinishQueuedSvtTests { ids, testResultStatus: 'CANCELLED', resultMessage: 'Cancelled in the queue by user <id>' }`
   for all ids that step 4 left, in one request; no request when none is left. No answer: 503 `The DB agent did not
   answer: the tests may be cancelled or not. Look at the list of the tests, and cancel again those that still wait`.
   Another status: 503 `The DB agent answered <status> (<message>): the tests may be cancelled or not. ...`.

   **Safe against a start that is on its way**: a test ended here cannot start any more (the DB agent refuses the start
   of a test that has a result, and the agent then answers 503 `The DB agent refused the start of test <n> (...): the test
   does not run`); a test whose start was recorded first comes back as `notQueued`, `RUNNING`, and is aborted.

   **A known limit of the result** (of the DB agent, `DbAgentNext/docs/messages.md` §3.16: `UpdateSvtTestFinish` writes
   in any state): a `cancelled` test can still end `ERROR` when its agent's start could not be confirmed (the agent sent
   `UpdateSvtTestStart`, which the DB refused because of the `CANCELLED`, and lost the answer; it then records `ERROR`,
   `The start of test <n> could not be confirmed: the test does not run`). Nothing ran.
6. The items; the aborts of several setups go at the same time:

   | Outcome | Item |
   |---|---|
   | `finished` | `cancelled` |
   | `notFound` | `refused`, `Test <n> is not in the database: check the id of the test` |
   | `notQueued`, state `PENDING` | `refused`, `Test <n> is not in the queue: nothing to cancel` |
   | `notQueued`, an ended state | `refused`, `Test <n> has ended already (<state>)` |
   | `notQueued`, state `RUNNING`, or a test that step 4 found accepted | `AbortTest { testSetupId, testId }` with the user of this request, waiting `abortWaitMs` (10 s): `Success` → `aborting`; a refusal → `refused` with the message of the agent; the agent not online → `refused`, `No agent serves test setup <m> now: test <n> cannot be aborted` (nothing sent); no answer → `refused`, `The agent of test setup <m> does not answer: test <n> may be aborting or not; see the state of the setup`; the client of the agents not ready → `refused`, `The Supervisor is not connected to the agents yet: test <n> cannot be aborted now. Send the request again` |

   In the short time between the start recorded in the DB and the answer of its `StartTest`, the agent answers the abort
   409 `Test <n> does not run on test setup <m>: ...`: the item is `refused` with that text, and the person tries again.
7. The note ends, the queue is read again (not awaited), and the reply goes. So a `CancelTests` is answered within about
   25 s (10 s for a start, the DB agent, 10 s for the aborts).

A cancelled test has ended: it has the result `CANCELLED` (or, in the case of the known limit of step 5, `ERROR`) and
cannot be queued again (D7).

## 4. The state event

On `svt.supervisor.state`, key `supervisor`, value `{ "type": "SupervisorState", "data": { "state": { ... } } }`, from
the active instance only:

- when the instance becomes active;
- after every real change of the state (all the changes of one turn of the event loop are one event; a change of
  `db.checkedAt`, `queue.readAt` or the `agent.lastSeenAt` of a setup alone is none);
- every `SVT_SUPERVISOR_STATE_INTERVAL_MS` (5 s), changed or not; the timer waits for nothing.

`seq` is 1 in the first event of a run and grows by one with every event; an event that cannot be sent is dropped
(logged once until events go out again). One event is on its way at a time; a change meanwhile makes one more event
after it.

**A stop sends one last event**, after the consumer of requests has left the group (the replies of the requests in
flight go out first, at most 5 s), when the instance was active as the stop began. By then a standby instance may have
taken over and sent its first events: the last event of the stopped one can come after them, with another
`supervisor.startedAt` and a `seq` that can be higher. A client keeps the newest state by the rule of the contract
("State events", "The last event of a stop"): within one run (`supervisor.startedAt`) the higher `seq`; across runs the
later `supervisor.startedAt`, and an earlier one only when the kept run has sent nothing for 15 s. Never `seq` across
runs.

What the state holds today:

| Key | Today |
|---|---|
| `seq`, `sentAt` | as above |
| `supervisor` | `version` (`APP_VERSION`, else the version of the package under npm, else `local`), `startedAt` |
| `db` | the last read of the queue: `reachable` (it got a `Success` with data that the Supervisor could read), `checkedAt` (the time of the read, answered or not), `lastError` (why it failed: `The DB client is not ready`, `The DB agent did not answer within <n> ms`, `The DB agent answered <status>: <message>`, `The DB agent sent data that the Supervisor cannot read`); the read of a user for a request does not change it |
| `queue` | `readAt` (the time of the last read that worked) and `waiting` (`totalCount` of that read: all waiting tests) |
| `setups` | every setup whose agent was seen since the start, and every setup with a waiting test at the last read, sorted by `testSetupId` (below) |

A setup of `setups`:

| Key | Today |
|---|---|
| `testSetupId` | the setup |
| `agent` | `seen` (a state event of its agent came since the start), `online` (one came within the last 15 s), `lastSeenAt` (when the last one came; `null` while none came) |
| `phase`, `testId` | in this order: `starting` and the test of the `StartTest` that waits for its answer; `running` and the `testId` of `current` when the agent is online and its last state has a `current` (a test of any phase, also one that somebody started directly); `running` and the test of a `StartTest` that was just accepted while the agent does not show it yet; `waiting` and `null` when tests wait and the first cannot start now (`hold` says why); else `idle` and `null` (nothing runs, and nothing waits or the next test is about to start) |
| `waiting`, `next` | the number of waiting tests of the setup and the ids of the first 20, at the last read of the queue (a standby instance: `0`, `[]`) |
| `hold` | `waiting` only: `{ reason, since }`; `since` stays while the reason stays (also over a `starting` in between). The reasons, the first that holds: `The agent refused test <n>, and its end with ERROR could not be recorded (<why>): the Supervisor tries again before it starts another test of this setup`; `The DB agent does not answer: the queue cannot be read` (also while the DB client cannot send); `No agent of test setup <m> was seen since the Supervisor started`; `The agent of test setup <m> sent no state since <time>`; `The Supervisor is not connected to the agents yet`; the message of the last answer of `StartTest` that means busy (423) or later (400, 500, 503), or `The agent of test setup <m> did not answer the start of test <n>` (until what runs on the setup changes or a start is accepted; when a read that began after it has not got its test, a "later" ends with its wait and the next test is tried with the next read, and a `Locked` keeps its reason until the next state of the agent) |

### The answers of StartTest

The loop of a setup (architecture.md, "The loop of a setup") sends `StartTest { testSetupId, testId }` with the header
`svt_userId` of the user who queued the test (D6; a `QUEUED` test always has one, by the check of #484; a test without
one would go without the header, and the agent would refuse it 401), and waits
`startWaitMs` (30 s). What the answer means (D14):

| Answer | What the Supervisor does |
|---|---|
| `Success` | the setup runs the test: `running`; no other start on it until a state of its agent shows the test in `current` or `last` (also one that came while the `StartTest` waited), or a state kept after the `Success` comes from a new run of the agent, or `agentOnlineMs` (15 s) pass |
| `Unauthorized`, `Forbidden`, `NotFound`, `Conflict` | `FinishQueuedSvtTests { ids: [testId], testResultStatus: 'ERROR', resultMessage: 'The agent of test setup <m> refused the test: <message>' }` (no NUL, at most 2000 characters), once a read that began after the answer still has the test (a read without it ends the write: nothing is left to write; while the queue cannot be read, the write goes anyway: the DB decides). A `notQueued` (the test has a start or a result by now) is left alone. Then the next test. A failed write is tried again every `retryMs` (10 s), before any other start of the setup. Not while a `CancelTests` names the test (it waits for the end of the note and the read after it) |
| `Locked` | nothing recorded; `waiting` with the message while the agent shows the setup free; the next state of the agent starts the loop again |
| `BadRequest`, `UnexpectedError`, `Unavailable`, another status, no answer, the client not ready, an answer that is no envelope | later: nothing recorded; `waiting` with the message (or `The agent of test setup <m> did not answer the start of test <n>`, `The Supervisor is not connected to the agents yet`); after `retryMs` the queue is read again and the start is tried again |

Log lines: `Test <n> is sent to the agent of test setup <m>, for user <u>`, `The agent of test setup <m> accepted test
<n>`, `The agent of test setup <m> refused test <n> (<status>: <message>): it ends with ERROR`, `Test <n> ended with
ERROR in the queue` or `Test <n> was left as it is (notQueued, <state>): it has a start or a result by now`, `Test
setup <m> is busy (<message>): test <n> waits for the next state of its agent`, `Test <n> did not start on test setup
<m> (<reason>): tried again in 10 s`.

## 5. The agents of the test setups

Every instance, active or standby, reads `svt.test-processing-agent.state` from the end, in a group of its own per run,
and keeps the last state of each setup:

| A record | What the Supervisor does |
|---|---|
| a `TestSetupState` event of a setup that it has not seen | keeps it; the setup is online; log `The agent of test setup <n> is seen` |
| one of the same run of the agent (`agent.startedAt`) with a higher or equal `seq` | keeps it; the 15 s of the setup start again |
| one of the same run with a lower `seq` | drops it (log at debug): it is older |
| one of a new run of the agent (another `agent.startedAt`) | keeps it, whatever its `seq` |
| a state after the setup was offline | keeps it; log `The agent of test setup <n> is online again` |
| a record that is no `TestSetupState` event of the contract | drops it; log `A record of svt.test-processing-agent.state at offset <n> (key <setup id, none, or <invalid key>>) is no state event of the contract: dropped` |
| no state of a setup for 15 s | the setup is offline; log `The agent of test setup <n> sent no state for 15 s: it is offline` |

A kept state, and a setup that goes offline, write `setups` of the state (the loops of the setups); a real change makes an
event.

## 6. Health

`GET /health` on `SVT_SUPERVISOR_HTTP_PORT` (7698): the Terminus format with one indicator, `kafka` (the broker lists
its topics within 3 s, through an admin client of its own). The DB agent and the agents are not part of it: the
Supervisor is healthy while it can talk to its broker, also when it is standby.
