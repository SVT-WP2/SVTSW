# SVTSupervisor: architecture

How the Supervisor works inside, today (#485: the frame, the contract and the state; #486: the queues, `RunTests`,
`CancelTests` and the loop of a setup). The plan is #471
([poc/README.md](poc/README.md)); the Kafka interface is
[svt.supervisor.kafka.yaml](../../Documentation/Kafka/svt.supervisor.kafka.yaml); what the Supervisor does for each
message is [messages.md](messages.md). The frame is a copy of the generic parts of
[TestProcessingAgent](../../TestProcessingAgent/docs/architecture.md) under new names, without the setup id: where this
page is short, that one has the details of the same code.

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
  H["modules/handlers<br/>GetState, RunTests, CancelTests"]
  AG["modules/agents<br/>the agents of the setups,<br/>the client of the agents"]
  Q["modules/queue<br/>the reads of the queue"]
  SE["modules/setups<br/>the loop of each setup,<br/>the setups of the state"]
  AGR[("svt.test-processing-agent.request")]
  AC["modules/access<br/>require(context, role)"]
  US["modules/users<br/>users, kept 30 s"]
  ST["modules/state<br/>state service + publisher"]
  DB["modules/db<br/>DB client"]
  HE["modules/health"]
  LC["app/lifecycle<br/>start and stop"]
  AGT[("svt.test-processing-agent.state")]

  CON -- "GROUP_JOIN" --> INS
  CON -- "hand over, not awaited" --> DIS
  DIS --> H
  H --> ST
  CON -- "reply" --> RW --> PRO
  ST -- "event" --> PRO
  INS -- "active" --> ST
  AGT -- "state events (every instance)" --> AG
  AG -- "onState, onOffline" --> SE
  SE -- "update(setups)" --> ST
  Q -- "GetSvtTestQueue" --> DB
  Q -- "update(db, queue)" --> ST
  SE -- "reads" --> Q
  SE -- "StartTest" --> AG
  SE -- "FinishQueuedSvtTests ERROR" --> DB
  H -- "QueueSvtTests, FinishQueuedSvtTests" --> DB
  H -- "note, startOf" --> SE
  H -- "AbortTest" --> AG
  AG --> AGR
  INS -- "active, release" --> SE
  AC -- "user, role" --> US
  US -- "GetAllUsers" --> DB
  LC --> TOP & PRO & CON & ST & DB & AG
```

| Module | What it holds |
|---|---|
| `config/` | The environment class (`class-validator`) and the typed configuration. A wrong value ends the start with a message that names the variable. |
| `modules/kafka/` | `SvtSupervisorKafkaTopics` (creates the topics), `SvtSupervisorKafkaProducer` (the one producer), `SvtSupervisorRequestConsumer` (the consumer of requests and the checks), the reply writer, `SvtSupervisorInstanceService` (active or standby, and whether it keeps its work), the partition assigner, the health indicator; `SvtSupervisorRequestClient` (the base of the two clients) and `SvtSupervisorKafkaLink` (the NestJS `ClientKafka` that both clients use). |
| `modules/dispatch/` | `SvtSupervisorDispatcher`: finds the handlers by their decorator and turns every outcome into a reply envelope. Free of Kafka. |
| `modules/handlers/` | One folder and module per group of messages: `state/` (`GetState`), `tests/` (`RunTests`, `CancelTests`). |
| `modules/agents/` | `SvtSupervisorAgents`: the consumer of the state events of the agents, the store of their last states, online and offline, and the listeners `onState` and `onOffline`. `SvtSupervisorAgentsClient` (the DI token; the real `SvtSupervisorKafkaAgentsClient`, a fake in `testing/`): `StartTest` and `AbortTest`. The waits and limits of the work with the agents and the queue (`SVT_SUPERVISOR_AGENTS_SETTINGS`). |
| `modules/queue/` | `SvtSupervisorQueue`: the reads of the queue (`GetSvtTestQueue`), one at a time; `db` and `queue` of the state; the marks of the rule "never from an old read". |
| `modules/setups/` | `SvtSupervisorSetups`: the loop of each setup (only in the active instance), the notes of `CancelTests`, and `setups` of the state. A harness of the specs in `testing/`. |
| `modules/state/` | `SvtSupervisorStateService` (the one state document) and `SvtSupervisorStatePublisher` (the events and the timer). |
| `modules/db/` | `SvtSupervisorDbClient` (the DI token; the real `SvtSupervisorKafkaDbClient`, a fake in `testing/` with the queue in memory, by the rules of the DB agent). |
| `modules/users/` | `SvtSupervisorUsers`: one user by its id through the DB agent (`GetAllUsers`, filter `ids`, no header), kept 30 s; while the DB agent does not answer, a user read before counts as it was. It never logs a name or a login, and never changes `db` of the state. |
| `modules/access/` | `SvtSupervisorAccess.require(context, minimumRole)`: the two checks of a user of the agent of a test setup in one call (below). `RunTests` and `CancelTests` use it. |
| `modules/health/` | `GET /health` with one indicator, `kafka`. |
| `modules/contract/` | The types of the contract checked at run time (`shapeOfState`, `shapeOfStateEvent`, `svtSupervisorReplyProblems`), for the specs. Typed with the types they mirror: a key added to or removed from a type fails `npm run typecheck` until the shape follows. |
| `app/` | The app module and `SvtSupervisorLifecycle`: the start and the stop, in their order. |

## How a request flows

1. kafkajs gives a record of `svt.supervisor.request` to `eachMessage` of the consumer.
2. The consumer reads it (`readRequestRecord`): the value must be JSON with a text `type`; else one log line, no reply.
   A request names no setup: there is no routing.
3. A correlation id that the Supervisor took in the last 10 minutes is dropped (`SvtSupervisorSeenRequests`): no run,
   no reply.
4. A record older than 30 s by the broker's time stamp, or as much in the future, is answered `Unavailable`.
5. Else the request goes to the dispatcher, **without waiting** for it: `eachMessage` returns at once, and the next
   record is read meanwhile. The promise ends in a `catch` that logs.
6. The dispatcher finds the handler; an unknown type, `data` that is not an object (also no `data`), a refusal and an
   error each become a reply envelope. A handler gets `data` and the context: `type`, the user header, the correlation
   id, the time it was taken.
7. The consumer logs one line (`<type> → <status> in <n> ms user=<id or -> [<correlation id>]`) and, when the request
   named `kafka_replyTopic`, the reply writer builds the reply record (the partition of `kafka_replyPartition`,
   `kafka_correlationId`, `kafka_nest-is-disposed`, the envelope in key order), and the producer sends it. A reply that
   cannot be sent is logged.

## Active and standby

As in the agent of a test setup ([its page](../../TestProcessingAgent/docs/architecture.md#active-and-standby)), without
the setup id: the request topic has one partition, and the consumer group is the fixed `svt-supervisor`. The broker
gives the partition to one member: that instance is **active**, the Supervisor (`SvtSupervisorInstanceService`, told
by the kafkajs event `GROUP_JOIN`; its log says `This instance is the Supervisor now`). Another member gets nothing and
is **standby**: it sends no state event, and logs `Another Supervisor instance is active: this one waits` once a minute
(at the level `log`: a second Supervisor is no mistake, D1). Before its consumer has joined (the start, a crash, the
stop) an instance is **joining**, and acts as standby.

- The partition stays with the member that holds it (the assigner `svtSupervisorHolderAssigner`).
- When an instance becomes active, the listeners of `onActive` run: one state event at once, and the loops of the setups
  start (the first read of the queue).
- **Keeping the work.** An active instance whose consumer leaves its group without another instance taking the
  partition is `joining`, but `keepsWork` stays true for 30 s (`SVT_SUPERVISOR_KEEP_WORK_MS`). Active again within that
  time, it goes on where it was. Else, and at once when it becomes standby or the Supervisor stops, it **gives its work
  up**: the listeners of `onRelease` run, with why (`standby`, `stop`, `not active again`): the loops of the setups stop,
  and nothing new is sent. While it keeps its work without being active it starts nothing new either.
- A clean stop of the active instance leaves the group at once, and the standby one gets the partition. After a crash
  the broker waits for the session timeout of the consumer, 10 s.
- **The watch of the agents runs in every instance**, active or standby: an instance that takes over knows the agents
  at once, and its first state event shows them.

**The id of a run of the instance** (`SVT_SUPERVISOR_INSTANCE_ID`, 8 hexadecimal characters, a provider of the Kafka
module, new at every start) names the groups that are the instance's own: the client of the DB agent
(`svt-supervisor.<instance id>`, NestJS adds `-client`), so that an active and a standby instance each read the replies,
and the watch of the agents (`svt-supervisor.agents-state.<instance id>`). The start logs it: `Starting the Supervisor on
the broker <broker>, as the instance <instance id>`.

## The agents of the test setups

`SvtSupervisorAgents` (`modules/agents/`), modelled on the state service of the BFF
(`UI/apps/epic-measure-api/src/modules/test-processing/services/epic-test-processing-state.service.ts`):

- **The consumer** of `svt.test-processing-agent.state`: a plain kafkajs consumer (client id `svt-supervisor-agents`)
  in a group that is new at every start (`svt-supervisor.agents-state.<instance id>`), from the end of the topic, never
  committing, with fetches of at most 1 s (`SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS`: the stop waits for the fetch in flight). The lifecycle starts it in the background after the topics and the producer; it connects again
  `consumerRetryMs` (5 s) after a start that failed or a crash that kafkajs does not restart itself.
- **The store**: one entry per setup id (`state.testSetupId`): the last state of its agent and when it came. A state of
  the same run of the agent (the same `agent.startedAt`) with a lower `seq` than the kept one is dropped; a state of a
  new run is taken as it comes. A record that is no `TestSetupState` event of the contract (not JSON, another type, a
  state without an integer `testSetupId` from 1 to 2147483647, an integer `seq`, a text `sentAt`, an `agent.startedAt`,
  a `current` that is null or has an integer `testId`) is logged and dropped; the log never prints a raw key.
- **Online**: a state of the setup came within `agentOnlineMs` (15 s). A timer per setup, started again by each kept
  state of that setup, marks it offline (`The agent of test setup <n> sent no state for 15 s: it is offline`); a state
  of setup B never touches the timer of setup A. The first state of a setup logs `The agent of test setup <n> is seen`,
  a state after it was offline `... is online again`. The stop of the Supervisor clears the timers.
- **Listeners**: `onState(agent, previous)` hears every kept state, with what the Supervisor knew before (`undefined`
  for the first state of a setup); `onOffline(agent)` every setup that goes offline. The loops of the setups listen to
  them. `list()` gives every seen setup sorted by its id, `agent(id)` one of them (copies).
- **The settings** are one object (`SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS`, below), the token
  `SVT_SUPERVISOR_AGENTS_SETTINGS`: the e2e specs give `agentOnlineMs` 3000.

The read of a state checks what the loops read of it: `testSetupId`, `seq`, `sentAt`, `agent.startedAt`, and a `current`
and a `last` that are each `null` or have an integer `testId`. `SvtSupervisorSetups` (below) writes `setups` of the state
after every kept state and every setup that goes offline, in every instance (a standby one publishes nothing).

## The client of the agents

`SvtSupervisorKafkaAgentsClient` (`modules/agents/`) is built like the client of the DB agent (`SvtSupervisorKafkaLink`
of `modules/kafka/`, which both use): a NestJS `ClientKafka` on `svt.test-processing-agent.request`, client id
`svt-supervisor-agents` (NestJS adds `-client`), its own group per run of the instance
(`svt-supervisor.agents.<instance id>-client`), **one consumer of `svt.test-processing-agent.request.reply` for all
requests** (it reads the replies of the BFF too and drops them), fetches of at most 1 s, never committing, a new
`ClientKafka` for each attempt to connect (every 5 s), ready once its consumer holds the partition of the reply topic.
`request(type, data, { userId, waitMs })` sets the header `svt_userId`, resolves with the reply envelope whatever its
status, and rejects when the client is not ready (`The client of the agents is not ready`) or no reply came within
`waitMs` (`The agent of test setup <m> did not answer within <n> ms`). A reply that comes later finds no listener and
is dropped.

The waits and limits are one settings object, `SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS` (token
`SVT_SUPERVISOR_AGENTS_SETTINGS`; the specs give shorter ones): `agentOnlineMs` 15000, `consumerRetryMs` 5000,
`startWaitMs` 30000 (a request waits up to 30 s in the topic, and the agent may then need about 25 s: a start can reach
the agent after this time), `abortWaitMs` 10000, `cancelStartWaitMs` 10000, `retryMs` 10000, `nextLimit` 20,
`queueLimit` 1000.

## The queue

The queue lives in the DB (D2): a test waits in the queue of its setup when its state is `QUEUED`. `SvtSupervisorQueue`
(`modules/queue/`) reads it and keeps only its last read, which it can read again:

- **The read**: `GetSvtTestQueue { pager: { limit: queueLimit, offset: 0 } }`, no filter, no header. The items come in
  the order of the queue (`queuedAt`, then `id`); they are split by `testSetupId`, each test with its `queuedByUserId`.
  Data that cannot be read (no list `items` of `{ testSetupId, test: { id, queuedByUserId } }`, no integer `totalCount`,
  a test twice) counts as a failed read.
- **When**: when the instance becomes active (when the DB client is ready, else as soon as it is), when the DB client
  becomes ready, after every `RunTests` and `CancelTests`, as a `CancelTests` notes its ids (so that the other setups do
  not wait for its end), after every answer of a `StartTest`, when the agent of a setup
  changes what runs or ran there or comes online, after the "later" wait of a setup, and every
  `SVT_SUPERVISOR_QUEUE_READ_MS` (30 s). **One read runs at a time**; a request for a read during a read makes one more
  read after it. Only while the instance works (from `onActive` to `onRelease`); a read that was on its way when the
  instance gave its work up changes nothing.
- **`db` and `queue` of the state**: every read writes `db` (`reachable` after a `Success` with readable data, else
  `false` and `lastError` says why; `checkedAt` the time of the read, answered or not), and a read that worked `queue`
  (`readAt`, `waiting: totalCount`). A read that failed keeps the last queue, starts nothing new (the rule of a start
  needs a read that worked), and is tried again after `retryMs`. The log says it once (`The queue cannot be read (<why>):
  nothing new is started; tried again in 10 s`) and once when it works again.
- **The marks**: one counter (`mark()`) for the reads and for what the loops learn: a read takes its number as it begins,
  so a loop knows whether a read began after the last thing that it learned of its setup.
- **A known limit**: with more waiting tests than `queueLimit`, a setup whose waiting tests are all behind the limit
  waits until the queue is shorter. One warning says so (`<n> tests wait, more than the 1000 that one read of the queue
  takes: ...`), again only after the queue was shorter.

## The loop of a setup

`SvtSupervisorSetups` (`modules/setups/`) runs one loop per setup, all setups at the same time, only in the active
instance. A loop takes one step at a time: a `StartTest` that waits for its answer, or a write of `ERROR` that waits for
the DB agent, holds that setup only. It steps after every read of the queue, every kept state of an agent, every answer,
every timer of its own, and when a client becomes ready.

**What a loop keeps**, and can learn again: the mark of the last thing it learned of its setup (rule 4), the `StartTest`
that waits for its answer, the `StartTest` that was just accepted, a `Locked` that waits for the next state of the agent,
the time of a "later", the last refusal (for `hold`), a write of `ERROR` that waits. All of it goes when the instance
gives its work up.

**The rule of a start.** `StartTest { testSetupId, testId }` for the first waiting test of the setup, with the header
`svt_userId` of `queuedByUserId` (D6; a `QUEUED` test always has one, by the check `SvtTestList_queue_check` of #484; a
test without one would go without the header, and its agent would refuse it 401), when all of this holds:

1. the instance is active, and both clients are ready;
2. the agent of the setup is online, and its last state has `current: null`;
3. no `StartTest` of the Supervisor for this setup waits for its answer, and none was just accepted;
4. the last read of the queue worked, and began after the last thing that the Supervisor learned of this setup: its own
   `RunTests` (when the DB agent answered) and `CancelTests` (when it began, and when it ended; each time the queue is
   read again, so that the other setups need not wait for the end of a cancel), the activation of the
   instance, the answer of its last `StartTest`, the end of a "later", and a kept state of the agent that is the first
   since the start, comes after the agent was offline, comes from a new run, or changes `current` or `last`. **Never from
   an old read**: the first test of an old read may run or have ended. (A state changes nothing in the DB that a read
   before it did not see: the agent records the start before it shows the test, and the finish before `last`.)
5. no `CancelTests` that is being served names the test; the next test of the setup is not taken instead.

Also: no write of `ERROR` waits, no `Locked` waits for the next state of the agent, and no "later" waits for its time.

**The answer of `StartTest`** (D14), and after each of them the queue is read again:

| Answer | What the loop does |
|---|---|
| `Success` | The setup is busy with that test: `running`. A state of the agent that showed the test (in `current` or `last`) while the `StartTest` waited counts at once. Else the loop holds the setup until a state kept after the `Success` shows the test or comes from a new run, or `agentOnlineMs` pass (a new run seen while the `StartTest` waited does not end the hold: that run may be the one that answered). From then on the state of the agent decides (rule 2) |
| `Unauthorized`, `Forbidden`, `NotFound`, `Conflict` | `FinishQueuedSvtTests { ids: [testId], testResultStatus: 'ERROR', resultMessage: 'The agent of test setup <m> refused the test: <message>' }` (no NUL, cut to 2000 characters without halving a character), sent once a read that began after the answer (and after the last `RunTests` or `CancelTests`) still has the test; a read that has not got it ends the write: the test left the queue, nothing is left to write. While the queue cannot be read, the write goes anyway: the DB decides. The DB decides: a test that has a start or a result by now is `notQueued`, and left alone. Then the next test. A write that gets no answer or another status than `Success` keeps the setup `waiting` with the reason, and is tried again after `retryMs` before any `StartTest` of this setup. **Not while a `CancelTests` names the test**: the cancel ends it (the write waits for the end of the note and the read after it; when the cancel's write failed, the test is still in the queue, and the write goes then) |
| `Locked` | Nothing recorded. While the last state of the agent shows `current: null`, `waiting` with the message of the agent; the next kept state of the agent starts the loop again (with a new read) |
| `BadRequest`, `UnexpectedError`, `Unavailable`, another status, no answer within `startWaitMs`, the client not ready, an answer that is no envelope | Later. Nothing recorded. `waiting` with the message, or `The agent of test setup <m> did not answer the start of test <n>`, or `The Supervisor is not connected to the agents yet`. After `retryMs` the queue is read again and the rule of a start is tried again |

- **A start that reached the agent after all** (the answer came too late, or not at all): the test leaves the queue when
  the agent records its start. A second `StartTest` of it does no harm: the agent refuses it (`Locked` while it holds the
  setup, `Conflict` after), and the DB leaves alone a test that has a start. The agent's slot (taken at step 4 of
  `StartTest`) makes two starts of one test, or two tests on one setup, impossible.
- **The 503 of a start that the DB refused** (`The DB agent refused the start of test <n> (BadRequest: Test <n> has a
  result already (CANCELLED): ...)`, when a cancel ended the test between the agent's read and its write) is "later":
  the next read has not got the test any more, and the next test starts; nothing is written.
- **A queue never gets stuck without a way out for a person**: `hold` says why it waits, and a `CancelTests` of the first
  test lets the next one start (also when the write of its `ERROR` keeps failing: the cancel ends the test, and the read
  after the note has not got it, so the write is dropped).

**The phases** of a setup in the state: `starting` (a `StartTest` waits for its answer; `testId` its test), `running`
(the online agent shows a test in `current`, also one that somebody started directly; or a `StartTest` was just accepted
and the agent does not show it yet), `waiting` (tests wait and the first cannot start now: `hold`), `idle` (else: nothing
runs, and nothing waits or the next test is about to start). The reasons of `hold`, the first that holds: the write of
`ERROR` failed; the queue cannot be read, or the DB client cannot send (`The DB agent does not answer: the queue cannot be
read`); no agent seen; the agent offline (`... sent no state since <lastSeenAt>`); the client of the agents not ready;
the last refusal of `StartTest` (until what runs on the setup changes or a start is accepted; when a read that began
after it has not got its test, a "later" ends with its wait, so that the next test is tried with the next read, and a
`Locked` keeps its reason until the next state of the agent, which ends it: a setup never shows `idle` while a wait
blocks its next test). `hold.since` stays while the reason stays, also over a `starting` in between. `setups` holds every setup
whose agent was seen and every setup with a waiting test, sorted by id; `waiting` and `next` (the first `nextLimit` ids)
come from the last read. An instance that does not work shows what its agents show and its last read, without a hold
(the last state event of a stop).

**What the Supervisor never does**: it never writes the start of a test, never writes a result for a test that has a
start (`FinishQueuedSvtTests` only, which the DB guards), never sends `AbortTest` by itself (only for a `CancelTests`),
and never talks to a tool.

## Cancel against start

`CancelTests` (`modules/handlers/tests/`) notes its ids **before anything else** after the checks of the data and the
user (`SvtSupervisorSetups.note`): from then on no loop sends a `StartTest` for them (rule 5), and the last read of every
setup counts as old (rule 4). Because the note is taken in the same turn of the event loop in which the loops decide, a
`StartTest` of a noted test either went out before the note (the handler finds it with `startOf`) or does not go at all.

- A `StartTest` of a noted test that waits for its answer is waited for (at most `cancelStartWaitMs`). Accepted: the test
  runs, and gets `AbortTest`. Refused or no answer: `FinishQueuedSvtTests` with `CANCELLED`, and the DB decides.
- `FinishQueuedSvtTests` locks the rows and ends only a `QUEUED` test; `UpdateSvtTestStart` refuses a test that has a
  result. So either the cancel came first (`finished`: the start of the agent is refused, it answers 503, nothing runs),
  or the start came first (`notQueued`, `RUNNING`: the test gets `AbortTest`). Never both, never neither.
- **A known limit of the result** (outside the Supervisor): `UpdateSvtTestFinish` writes in any state
  (`DbAgentNext/docs/messages.md` §3.16). When the agent's `UpdateSvtTestStart` was sent but its answer was lost ("the
  start could not be confirmed", step 12 of `StartTest`), the agent records `ERROR` for the test, also over the
  `CANCELLED` of a cancel that came first. So a test that `CancelTests` answered `cancelled` can still end `ERROR`
  (`The start of test <n> could not be confirmed: the test does not run`). Nothing runs, and nothing is lost: only the
  result differs from the item.
- The note ends when the handler returns (also after a refusal), the read after it begins after the end, and the loops
  go on with that read.

## The restart and the hand-over

Nothing is kept that cannot be read again, so there is nothing to restore. An instance that becomes active (a start, or
a standby one when the active one stops) marks every setup, reads the queue, knows the agents from their state events (a
standby one has watched them all along; a new process within 5 s), and the rule of a start does the rest. A `StartTest`
that was on its way when the old instance stopped was either accepted (the DB has its start, the test is not in the
queue) or not (the test is still the first, and is sent again: `Locked` while the agent still holds it). A test that the
DB shows as running and that no agent shows is left alone: its agent records it when it comes back (#475). The answer of
a `StartTest` of an earlier time of work changes nothing.

## The state

`SvtSupervisorStateService` holds the one state document of the contract (`EpicSupervisorState` of `svt-ts-types`),
with every key from the start: `seq`, `sentAt`, `supervisor` (`version`, `startedAt`), `db` (`reachable: false`, two
nulls), `queue` (`readAt: null`, `waiting: 0`) and `setups` (`[]`). It changes only through `update(change)`: a change
gives the keys that change, each with its whole new value. `update` compares before and after **without
`db.checkedAt`, `queue.readAt` and the `agent.lastSeenAt` of each setup**: the agents send a state every 5 s each, and
the time it came alone is no real change; it goes out with the next event. A real change tells the publisher, which
sends one event for all the changes of one turn of the event loop. `db` and `queue` are written by the reads of the queue
(`SvtSupervisorQueue`), `setups` by the loops (`SvtSupervisorSetups`).

`SvtSupervisorStatePublisher`:

- sends the document on `svt.supervisor.state` (key `supervisor`; value `{ type: 'SupervisorState', data: { state } }`)
  after a real change, when the instance becomes active, and every `SVT_SUPERVISOR_STATE_INTERVAL_MS`;
- gives every event the next `seq` (1 for the first event of a run) and `sentAt` now; `GetState` gives the current
  `seq` without an event, 0 before the first one;
- sends one event at a time: a change while one is on its way makes one more event after it, with the document of that
  moment, so events never overtake each other; an event that cannot be sent is dropped (and said once in the log);
- sends nothing while the instance is standby or joining; the timer is on time: a tick sends its event and waits for
  nothing.

## Who may send a message

`SvtSupervisorAccess.require(context, minimumRole)` (`modules/access/`) resolves with the user of the header
`svt_userId` (`SvtUser`) when it may send the request, and otherwise throws the refusal, a `SvtSupervisorRequestError`:

1. no header: 401, `<type> needs a user: send the header svt_userId`;
2. a header that is no user id (a positive integer up to 2147483647 in plain decimal form): 401, `The header svt_userId
   must be a positive integer`;
3. the user is read through `SvtSupervisorUsers`: no such user, 401 `Unknown user: <id>`; the DB agent does not answer
   and the user was never read, 503 `The DB agent does not answer: the user <id> cannot be checked`;
4. the user is switched off: 403, `User <id> is switched off`;
5. the role is below `minimumRole` (`isSvtUserRoleAtLeast`): 403, `<type> needs the role <level>; user <id> has the
   role <role>: ask a user with the role <level> or higher`.

The texts are those of the agent of a test setup and of WPAgentNext. `RunTests` and `CancelTests` call it with
`SvtUserRole.User` (D11).

## The client of the DB agent

`SvtSupervisorKafkaDbClient` is the client of the agent of a test setup under the new names: a NestJS `ClientKafka` on
`svt.db-agent.request` (client id `svt-supervisor`), a new `ClientKafka` for each attempt to connect (every 5 s), ready
once its consumer holds its partition of `svt.db-agent.request.reply` (then it tells the listeners of `onReady`). Its
consumer group is `svt-supervisor.<instance id>-client`: one group per run, so that an active and a standby instance
never fight over the one partition of the reply topic; it never commits. A request waits at most
`SVT_SUPERVISOR_DB_TIMEOUT_MS` for its reply. `request(type, data, { userId })` sets the header `svt_userId`. The users
service, the reads of the queue, the writes of `ERROR` and the two handlers use it. The connection is
`SvtSupervisorKafkaLink` (`modules/kafka/`), shared with the client of the agents.

## Start and stop

`SvtSupervisorLifecycle` (`src/app/`), called by `main.ts` after `app.init()` (which registers the handlers):

1. the topics: created when missing (the three of the Supervisor, `svt.db-agent.request.reply`, and the three of the
   agents with their settings); while the broker does not answer, again every 5 s, said in the log;
2. the producer;
3. the client of the DB agent and the client of the agents, in the background;
4. the watch of the agents, in the background (every instance);
5. the consumer of requests (it joins its group; the instance becomes active or standby);
6. the timer of the state event;
7. `main.ts` listens on the HTTP port.

The stop (`enableShutdownHooks`, `beforeApplicationShutdown`), in this order:

1. the consumer of requests, so that no new request arrives (the instance gives its work up at once: the loops stop,
   and nothing new is sent; a test that runs goes on, its agent owns it);
2. the replies of the requests that were in flight (`SvtSupervisorRequestConsumer.settle`, at most 5 s), and one last
   state event when the instance was active as the stop began (`SvtSupervisorStatePublisher.last`, which also ends the
   timer of the state). A `CancelTests` can take about 25 s (up to `cancelStartWaitMs` for a start, the DB agent, up to
   `abortWaitMs` for its aborts): one in flight at a stop can lose its reply, because the clients stop after this step.
   Its writes are guarded by the DB (`FinishQueuedSvtTests` ends only a waiting test); the sender times out and reads the
   tests again;
3. the watch of the agents (its consumer leaves its group; the timers of the setups end), the client of the DB agent and
   the client of the agents, side by side;
4. the producer.

**How long a stop takes.** A kafkajs consumer that leaves its group waits for its fetch in flight, which waits up to its
`maxWaitTimeInMs` on a quiet topic: 5 s (the default) for the consumer of requests and for the client of the DB agent,
1 s for the watch of the agents and the client of the agents. The replies of requests in flight can add up to 5 s, and
the last event up to 5 s. Measured on the e2e broker (#485, `node dist/main.js`, SIGTERM to the end of the process):
about 7.0 s on a quiet broker, about 9.8 s right after some requests; with the client of the agents (#486, the run by
hand on the dev broker, SIGTERM to the end of the process while tests ran): 8.5 and 8.7 s. The last event and the
hand-over to a standby instance come after the first step.
A container or a service manager must give the Supervisor 30 s before it kills it.

`main.ts` also logs an unhandled rejection instead of letting it end the process.

## Tests

- **Unit** (next to the code): the copied specs of the Kafka layer, the dispatcher, the state service and the publisher,
  the users, the access service and the DB client, adapted; the request record without `data.testSetupId` and with a
  `data` that is no object; the topics (also those of the agents); the lifecycle; the configuration; `GetState`; the
  shapes of the contract; the fake DB client and its queue (the rules of #484); the watch of the agents (a state, an
  older state dropped, a new run of an agent, online and offline by time with two setups, a record of another type, a
  `current` or `last` without a test id, the consumer: its group, a start that failed, a crash).
  - **The queue** (`svt-supervisor-queue.service.spec.ts`): the read with its pager, the split by setup and the order,
    `db` and `queue` of the state, no read in a standby instance and the period, one read at a time and the read after,
    the DB agent away and back, the limit, the data that cannot be read.
  - **The loop** (`svt-supervisor-setups.service.spec.ts`, with the harness of `modules/setups/testing/`: the real agents,
    queue, state and instance, the fake clients, fake timers): the rule of a start point by point (an old read with a
    late answer of an early read), each row of the table of answers, the hold after a `Success` (the state after the
    reply, the state before the reply, a new run after the `Success` and one while the `StartTest` waited, the time), the
    write of `ERROR` and its tries, a test that left the queue before the write, a `notQueued`, the 503 of a start that
    the DB refused, an answer that is no envelope, the DB client away after a read that worked, a state that changes only
    `last`, an agent back online with the same state, the mark of a `CancelTests`, an agent offline and back, a test
    started directly, two setups, the instance not active during a `StartTest`, the phases, `next` and the holds (a
    refusal whose test left the queue).
  - **`RunTests` and `CancelTests`** (`svt-supervisor-tests.handlers.spec.ts`): the checks and their texts, every row of
    both tables in the order of the request, the 503s, a noted test not started while the request is served, the cancel
    of a test whose `StartTest` waits (accepted; refused; no answer with the start recorded before and after the write of
    `CANCELLED`), no write when no id is left, the aborts of two setups at the same time, and a cancel of a test whose
    write of `ERROR` fails (a retry inside the cancel waits for it; a write that always fails is dropped once the test
    left the queue).
  - **The client of the agents** (`svt-supervisor-kafka-agents-client.spec.ts`): its options per run of the instance, the
    text before it is ready, the reply partition, the header `svt_userId`, the text of the time.
- **e2e** (`test-e2e/`, on the e2e broker, with the fake client of the DB agent; every reply and every state event is
  checked against the shapes of the contract (`test-e2e/utils/e2e-kafka.ts`)):
  - `kafka/`: `GetState`, a NestJS `ClientKafka` gets one value, `RunTests` and `CancelTests` per test and without a
    user, `data` that is no object, a record without a text type, a correlation id twice, a request older than 30 s (the
    consumer is paused while the record waits, with `pauseFetchingForSpecs()`), the topics and their settings, a request
    produced while no Supervisor ran is not run by the next one;
  - `agents/`: an event with the key `supervisor` after a change at once (a timer of 10 s) and none for a state of an
    agent that changes only its time; a running test of an agent and its end; an agent that is silent goes offline and
    comes back; a record that is no state event and an older state are dropped; a second instance is standby, watches
    the agents, publishes nothing, and takes over with the agents known; the events of its timer (1 s);
  - `queues/` (the spec plays the agents with `SvtSupervisorE2eAgents`: it answers `StartTest` and `AbortTest` as an
    agent does, records the start and the finish in the fake DB, sends the state events, and shows a test 400 ms after
    the reply of its `StartTest`): ten tests of two setups with one `RunTests` (both at a time, the order, the user,
    `waiting` and `next` go down); a 409 ends a test with `ERROR` and the next one starts, a 423 and a 503 keep the test;
    `CancelTests` of a waiting and of a running test; a silent agent; the Supervisor stopped and a new one started while
    a test runs, and a standby instance that takes over while a test runs (the pretend agent holds the test until the
    spec ends it: the new instance shows it `running`, starts it not again, and sends the next one only after it ended).
