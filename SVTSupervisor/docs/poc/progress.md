# SVTSupervisor PoC: progress notes

What each ticket of [#471](https://github.com/SVT-WP2/SVTSW/issues/471) did, what it found, and what the next ones must
know. Every ticket updates this page. Add to it; do not rewrite what an earlier ticket wrote, except to mark a point as
done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Note |
|---|---|---|
| [#484](https://github.com/SVT-WP2/SVTSW/issues/484) Q1 | done, commit `019e1bd` on `471-svt-supervisor` | migration 10: `SvtTestList.queuedAt`, `queuedByUserId`; the state `QUEUED`; `QueueSvtTests`, `FinishQueuedSvtTests`, `GetSvtTestQueue`; `UpdateSvtTestStart` refuses a test with a result |
| [#485](https://github.com/SVT-WP2/SVTSW/issues/485) Q2 | done, commit `a3ff9d7` on `471-svt-supervisor` | the frame copied from TestProcessingAgent, the contract of the three messages and the state, the shared types, `GetState`, the watch of the agents, the state events, CI |
| [#486](https://github.com/SVT-WP2/SVTSW/issues/486) Q3 | done, commit `879133e` on `471-svt-supervisor` | the client of the agents, the reads of the queue, the loop of each setup, `RunTests`, `CancelTests`, `SVT_SUPERVISOR_QUEUE_READ_MS`; three refusals of the agent are 503 |
| [#487](https://github.com/SVT-WP2/SVTSW/issues/487) Q4 | done, commit `abf532f` on `471-svt-supervisor` | the image, the compose service `svt-supervisor` (local stack, dev, a commented block for prod), the image and deploy jobs of `supervisor.yml`, `supervisor-manual.yml`, `supervisor-release.yml`, the script `scripts/supervisor.mjs`, `docs/runtime-and-deployment.md`, the pages of the repository |
| [#488](https://github.com/SVT-WP2/SVTSW/issues/488) Q5 | done, commit `919d9f6` on `471-svt-supervisor` | the BFF module `supervisor` (`GET /api/supervisor/state`, `POST /api/supervisor/tests/run`, `.../cancel`), the consumer of `svt.supervisor.state` with the rule of the contract, the event `supervisor` in the stream `GET /api/test-processing/events`, the three topics at the start of the BFF, the HTTP types and DTOs, the e2e spec with `E2eFakeSupervisor` |
| [#489](https://github.com/SVT-WP2/SVTSW/issues/489) Q6 | done, commit `013a396` on `471-svt-supervisor` | the status `Queued` (the rule with `queuedAt`, both ways), the columns "Queued At" and "Queued By", `GET /api/svt-tests/queue` (`EpicSvtTestQueueListQuery`, `EpicSvtTestQueuePage`), `fetchQueue`, the card "Queue" of the details page of a test setup, the queue in the mock DB agent and the UI mocks |
| [#490](https://github.com/SVT-WP2/SVTSW/issues/490) Q7 | done, commit `f2688a6` on `471-svt-supervisor` | Run and Cancel of the lists through the Supervisor (`EpicSupervisorApiClient`, `EpicSupervisorFacade`, `EpicSupervisorLive`), the event `supervisor` in the events client, the place in the queue and the hold in the status cell, Cancel of a waiting test, the mark "The Supervisor does not run", the pretend Supervisor of the mock mode; the route `start` of the BFF, `startTest`, `start` of the facade and `EpicTestProcessingStartResult` are gone |
| [#491](https://github.com/SVT-WP2/SVTSW/issues/491) Q8 | built (branch `491-ui-selection-live-queue`) | several tests at once ("Run selected", "Cancel selected", the check boxes of the two lists for the role `User`, at most 100 tests, the question with the two counts), `calling` of `EpicSupervisorFacade`, the column "Queue" of the test setups, the live card "Queue" (the line of the Supervisor, a Cancel per row, a read by itself at most once a second), the mark on the details page; no change of the BFF or of the shared types |

## #484 (Q1): DB :: SVT Tests :: Queue

#484 had no progress page of its own; its notes are here, as its worker wrote them (only what changed since is marked).

**What Q1 did differently from its ticket, and why**

- The texts of the validation of `data` of `QueueSvtTests` and `FinishQueuedSvtTests` follow the code
  (`validateRequestData`, `<path>: <violation>`): `data: ids must be a list of 1 to 100 different test ids`,
  `data: property <key> should not exist`, `data: testResultStatus must be CANCELLED or ERROR: a test that waits did not
  run`, `data: resultMessage must be 1 to 2000 characters long`, `data: resultMessage must not contain the character
  NUL (U+0000)`. The ticket wrote `data.ids …` and `data.testResultStatus …`.
- The migration is `Migration20261213000010_svt_test_queue`.
- The e2e of the three messages is `DbAgentNext/test-e2e/svt-tests/svt-test-queue.e2e-spec.ts`, and
  `svt-test-queue-time-zone.e2e-spec.ts` checks that `queuedAt` and the `finishedAt` of an end in the queue are UTC in a
  session in `Europe/Zurich`; `TEST_KEYS` is `SVT_TEST_KEYS` of `test-e2e/utils/svt-test-fixtures.ts`.
- Docs changed beyond the list of the ticket, each a fact that the change made wrong: `Documentation/flows/
  run-svt-test.md` (the pitfall of the order: the DB agent refuses the start of a test with a result, and the queue
  writes only a `PENDING` or a `QUEUED` test; #487 rewrites the page), `UI/docs/ARCHITECTURE.md` §3 (the filter Pending
  asks for `PENDING` and `QUEUED`; the DB agent reads `queuedAt` too; #489 rewrites the section),
  `DbAgentNext/docs/domain-model.md` (entity table), `01-behaviour-decisions.md` §6.8 (who sends the start and the
  finish).
- `SVT_DB_UTC_NOW_SQL` (the SQL of the time now in UTC) is in `DbAgentNext/src/db/data/common` now, for the WP agent
  and the tests.
- The BFF e2e has a block "A queued test (#484)" (the test is queued with SQL).

**The queue in the DB: what #485, #486 and #487 must know**

- Contract: `SvtDbAgentKafkaSvtTests` of `svt-ts-types/kafka`; shapes `EpicSvtTestQueueResult`, `EpicSvtTestQueueItem`,
  `EpicSvtTestQueueOutcome` of `svt-ts-types`, `EpicSvtTestQueueItemEntity` of `svt-ts-types/kafka`.
- `QueueSvtTestsMessage({ ids })` **needs the header `svt_userId`** (the user who queues; `BadRequest` `QueueSvtTests
  needs the header svt_userId` without it). `ids`: 1 to 100 different integers from 1 to 2147483647 (check it before
  you send). Reply `{ items }`, one per id in the order of the request: `{ id, outcome, state, testSetupId }`, with
  `outcome` `queued`, `notPending` or `notFound`; `state` the state after the request (`QUEUED` for a test that was
  queued already, `RUNNING`, a result); `testSetupId` the setup of its setup configuration; `state` and `testSetupId`
  are `null` for `notFound`. A request that queues nothing is still `Success`.
- `FinishQueuedSvtTestsMessage({ ids, testResultStatus, resultMessage })`: `testResultStatus` is
  `EpicSvtTestResultStatus.Cancelled` or `.Error` (type `FinishQueuedSvtTestsStatus`); **`resultMessage` is required**,
  1 to 2000 characters, no NUL (not `null`, not empty). No header needed, no user recorded. Outcomes `finished`,
  `notQueued` (pending, running or ended: nothing written), `notFound`. A test ended so has `finishedAt` (DB time),
  `startedAt` and `pathToResult` `null`, and keeps `queuedAt`/`queuedByUserId`.
- `GetSvtTestQueueMessage({ filter?: { testSetupIds }, pager? })` → `{ items: [{ testSetupId, test }], totalCount }`,
  by `queuedAt` then `id`; `test` is an item of `GetAllSvtTests`. Without `pager`: every waiting test; `pager: {}` gives
  20. Another filter key: `BadRequest` `Error: <key> is not an allowed filter.`
- All tests of one `QueueSvtTests` have the same `queuedAt`; the order inside one request is the id.
- Every test in every reply (`GetAllSvtTests`, `GetSvtTestQueue`, `GetSvtTestProcessingData.test`, the replies of the
  start and the finish) has `queuedAt`, `queuedByUserId`, `queuedByUserName` after `createdByUserName`. The user to
  start a test with (D6) is `test.queuedByUserId`.
- The state rule: result, else `RUNNING` (a start), else `QUEUED` (`queuedAt`), else `PENDING`. A queued test that is
  started directly (`StartTest` to its agent, the UI's Run of #479, `run-test.mjs`) becomes `RUNNING` and leaves the
  queue; it keeps `queuedAt`. A queued test of a setup whose agent does not run stays `QUEUED`.
- `UpdateSvtTestStart` refuses a test with a result: `BadRequest`, `Test <n> has a result already (<status>): it cannot
  be started`. **The agent of a test setup turns that into `Unavailable` (503)**: `The DB agent refused the start of
  test <n> (BadRequest: Test <n> has a result already (CANCELLED): it cannot be started): the test does not run` (seen
  on the stack). By D14 a 503 means "later", but here the test has ended: the Supervisor must not try that test again;
  its next `GetSvtTestQueue` no longer has it. When the end in the queue came before the agent read the test, the agent
  answers `Conflict` (409) `Test <n> has a result already: a test runs once; create a new test to run it again` (its
  own check).
- `UpdateSvtTestFinish` still writes in any state (known limit, `DbAgentNext/docs/messages.md` §3.16): an agent whose
  start was not confirmed records `ERROR` over the result of the queue.
- The three writes lock the rows (`SELECT … FOR UPDATE`, ascending ids) and decide after the lock. On the stack the DB
  agent serves its requests one after the other anyway: a slow request of anybody delays the Supervisor's.
- The mock DB agent of `UI/apps/epic-db-agent` does not serve the three messages; its tests and the UI mock client
  have `null` in the three members. **Changed in #489**: the mock DB agent serves `GetSvtTestQueue`, and four of its
  generated tests (and four of the UI mock) are queued.

**For the UI tickets (#489 to #491)**

- `EpicSvtTestState.Queued` exists. `EPIC_SVT_TEST_STATUS_OF_STATE` maps `QUEUED` to Pending (comment "#489"), so
  `resolveEpicSvtTestStates([Pending])` is `[PENDING, QUEUED]`; `resolveEpicSvtTestState` and
  `resolveEpicSvtTestStatus` do not read `queuedAt` yet. The spec of the mock DB agent leaves `QUEUED` out of "every
  state" with a comment. **Done in #489**: `QUEUED` is `Queued`, both functions read `queuedAt`, and the spec has
  `QUEUED` in "every state".
- `EpicSvtTestDto` has the three members; the BFF's `resolveEntity` puts them after `createdByUserName` (the BFF e2e
  checks the key order).
- `EpicSvtTestQueueItem` is the HTTP form of a queue item (for the route of #489).
- `MOCK_NOT_QUEUED` in the UI mock client gives every mock test the three `null`s. **Changed in #489**: all but the four
  queued tests 1997 to 2000.
- Four UI spec fixtures do not have the three members (`epic-svt-tests-list.component.spec.ts`,
  `epic-svt-tests-grid.models.spec.ts`, `epic-svt-tests-live.models.spec.ts`, `epic-svt-dut-tests.data-source.spec.ts`):
  no check type-checks UI specs, and they pass. Left for #489. **Done in #489**: the three members are in all four.

**The stack**

- `svt_sw_db_471_stack` is at migration 10 now, with tests 24 to 77 of three seed runs. Test 33 (setup 2, "Sweep 10 to
  100 V") is `QUEUED` by user 2; 32, 50, 68 `CANCELLED` in the queue; 9, 24, 42, 60 `SUCCESS`. (#485: the run by hand
  of #485 made tests 78 to 95, and ran 78 and 95 directly: both `SUCCESS`.)
- The exited containers of `svt-470-stack` held the default container names of the compose file, so that `up` of
  `svt-471-stack` failed with a name conflict. Done: the orchestrator removed them.

## #485 (Q2): SVTSupervisor :: Frame, Contract and State

### What #485 built

- `SVTSupervisor/`: the generic parts of `TestProcessingAgent/` under new names (class prefix `SvtSupervisor`, files
  `svt-supervisor-*`, variables `SVT_SUPERVISOR_*`), without the setup id, with the specs of what was copied, adapted,
  and new specs. `TestProcessingAgent/` did not change.
- `src/modules/agents/` (new): `SvtSupervisorAgents` (the consumer of `svt.test-processing-agent.state`, the store, online
  and offline, `onState`, `onOffline`), `SvtSupervisorAgentSetups` (writes `setups` of the state), the read of a state of
  an agent and the rule of an older one (`svt-supervisor-agents.models.ts`), and in `testing/` the states of a pretend
  agent for the specs (`fakeAgentState`, `fakeCurrentTest`, `fakeAgentStateEvent`).
- The contract `Documentation/Kafka/svt.supervisor.kafka.yaml`: the three topics (and the topics of the agents that the
  Supervisor creates), the envelope, the nine statuses, the users, `GetState`, `RunTests` and `CancelTests` (both
  described in full and marked "served from #486"), the item of their answer, the state event and the state document.
- The shared types: `SvtSupervisorKafka` (`Shared/svt-ts-types/kafka/src/supervisor/`) and
  `Shared/svt-ts-types/main/src/supervisor/` (`EpicSupervisorState` and its parts, `EpicSupervisorSetupPhase`,
  `EpicSupervisorTestOutcome`, `EpicSupervisorTestResult`, `EpicSupervisorReplyStatus`, `EPIC_SUPERVISOR_REPLY_CODE`),
  exported by the two barrels; the three READMEs of `Shared/svt-ts-types` name the new folders.
- `.github/workflows/supervisor.yml` (the job `ci`), the lint-staged of the folder in `UI/.husky/pre-commit` and in the
  table and the list of `UI/README.md`, "Git hook", and the docs of the folder (`README.md`, `CLAUDE.md`,
  `docs/architecture.md`, `docs/messages.md`, `docs/poc/`).

### What #485 did differently from its text

- **The lockfile** is the one of `TestProcessingAgent/` with `npm install` run on it: only the two `name` lines changed
  (`svt-supervisor`). No new package.
- **A request without `data`, or with a `data` that is no object, is readable**: the record is a request when its value
  is JSON with a text `type`, as the ticket says, and the dispatcher answers `BadRequest`, `data must be an object`
  (in the agent such a record never reached the dispatcher: it named no setup). The contract says it.
- **The texts of active and standby**: `This instance is the Supervisor now`; `Another Supervisor instance is active:
  this one waits`, once a minute at the level `log`, not `warn`, and without the agent's "a mistake of configuration: stop
  one of them" (a second Supervisor is planned, D1); `This instance is not the Supervisor for now (...): it keeps its work
  for 30 s and starts nothing meanwhile`; `This instance gives its work as the Supervisor up (<why>)`. The future clock:
  `The clocks of the broker and the Supervisor differ by <n> s`.
- **No setup id anywhere in the Kafka layer**: `SVT_SUPERVISOR_ID = 'svt-supervisor'` is the group of the request topic
  and the client id (`-admin`, `-health`, `-agents` for the clients of their own); `SvtSupervisorInstanceService` and
  `SvtSupervisorRequestConsumer` take no `ConfigService`. The DB client: client id `svt-supervisor` (NestJS adds
  `-client`), group `svt-supervisor.<instance id>-client`.
- **One id per run of the instance** (after the review of #485): the provider `SVT_SUPERVISOR_INSTANCE_ID` of the Kafka
  module (8 hexadecimal characters, new at every start) names both groups of the instance's own, as the ticket names
  them: `svt-supervisor.<instance id>-client` (the DB client) and `svt-supervisor.agents-state.<instance id>` (the watch
  of the agents). The start logs it: `Starting the Supervisor on the broker <broker>, as the instance <instance id>`.
- **The stop** (after the review of #485): after the last event, the watch of the agents and the DB client stop side by
  side (`Promise.all`), and the consumer of the agents' states fetches with `maxWaitTimeInMs` 1000
  (`SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS`; kafkajs's default is 5000). See "For #487" for the time of a stop.
- **The settings of the agents** have two times: `agentOnlineMs` (15000) and `consumerRetryMs` (5000, the retry of the
  consumer of the state events, as the BFF's `consumerRetryMs`), token `SVT_SUPERVISOR_AGENTS_SETTINGS`, defaults
  `SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS`.
- **`onState(agent, previous)`**: a listener also gets what the Supervisor knew of the agent before this state
  (`undefined` for the first), so that #486 sees a setup come online or a test leave `current` without a store of its
  own. `onOffline(agent)` as the ticket says.
- **`setups` is written by a service of its own**, `SvtSupervisorAgentSetups` (in `modules/agents/`, it listens to the
  agents and calls `state.update({ setups })`), so that #486 replaces one small part.
- **The read of a state of an agent** checks what the Supervisor reads of it: an integer `testSetupId` from 1 to
  2147483647, an integer `seq`, a text `sentAt`, an `agent.startedAt`, and a `current` that is null or has such a
  `testId` (the BFF checks `testSetupId`, `seq`, `sentAt`). The rest is the agent's.
- **An older state is one of the same run with a lower `seq`** (as the ticket says). The BFF also drops one with the same
  `seq` and an earlier `sentAt`, because it mixes the replies of `GetState` with the events; the Supervisor reads events
  only.
- **The log of a dropped record never prints a raw key** (`<invalid key>` for a key that is no setup id).
- **Named parts of the state type**: `EpicSupervisorStateSupervisor`, `EpicSupervisorStateDb`, `EpicSupervisorStateQueue`,
  `EpicSupervisorSetupAgent`, `EpicSupervisorSetupHold`; the enums `EpicSupervisorSetupPhase` and
  `EpicSupervisorTestOutcome` are in `enums/`, `EpicSupervisorTestResult` in `responses/`. Times are `EpicDateTimeString`.
  `SvtSupervisorKafka` also has `STATE_KEY` (`supervisor`), `MAX_ID`, `REQUEST_TYPES`, `TestIdsMessageData`,
  `TestResultsReplyMessageData` (the data of `RunTests` and `CancelTests` and of their replies), and
  `GetStateMessageData = Record<string, never>` (`new GetStateMessage()` sends `{}`).
- **The contract**: the schema of the state is `SupervisorStateDocument` (the event type is `SupervisorState`). The
  statuses `NotFound`, `Conflict`, `Locked` are in the list (the agent's nine) but no message answers them: a test that
  cannot be queued or cancelled is an item `refused` (D12). The refusals of `RunTests` say 503 also when the user cannot
  be checked (the access service).
- **CI** has the steps of the agent's job `ci` without Python and the tool, and without the agent's `if` for release
  commits (the Supervisor has no release yet, #487). The check of the specs with `tsconfig.spec.json` is a check of the
  ticket, not a step of CI (as in the agent).
- **Two e2e files**: `test-e2e/kafka/` (the Kafka layer; also the case of the model "a request produced while no
  Supervisor ran is not run", added after the review) and `test-e2e/agents/` (the state events, the agents, standby).
  The harness is `SvtSupervisorTestSupervisor.start(env, agentsSettings?, db?)` (`test-e2e/utils/test-supervisor.ts`).
  The first Supervisor of `agents/` has a timer of 10 s, so that an event between two ticks comes from a change; "on the
  timer" is checked with the second one (1 s), whose events while the agents change nothing are those of its timer.
- **`.env.test`**: port 7699, a state event every second, the DB timeout 2000 ms, `PRODUCTION` verbosity.
- **The warning about a request topic with two partitions** says `... else two instances of the Supervisor can both get
  requests`.

### What #486 (Q3) must know

- **The agents**: `SvtSupervisorAgents` (`modules/agents/`): `onState(agent, previous)`, `onOffline(agent)`, `list()`
  (sorted, copies), `agent(id)`. An agent is `{ testSetupId, state, receivedAt, online }`. A setup is online for
  `agentOnlineMs` after each kept state; the timer is per setup. A state of the same run with a lower `seq` is dropped;
  a state of a new run (another `agent.startedAt`) is taken. The watch runs in every instance, from the end of the topic:
  after a start an agent is known with its next state event (within 5 s).
- **`agentOnlineMs` is in `SVT_SUPERVISOR_AGENTS_SETTINGS`.** Your ticket lists it in the settings object of the client
  of the agents: keep one value (read it from this token, or move it and change the token), not two.
- **`SvtSupervisorAgentSetups` writes `setups`** after each kept state and each offline. Replace it with the loop of the
  setups (remove its provider from `SvtSupervisorAgentsModule`), or the two will write `setups` in turn. Its rule today:
  `running` with the `testId` of `current` when the agent is online and its last state has a `current` (any phase of the
  agent), else `idle` (also an offline agent whose last state had a test); `waiting: 0`, `next: []`, `hold: null`.
- **The state**: `state.update({ db })`, `update({ queue })`, `update({ setups })` (whole values). A change of
  `db.checkedAt`, `queue.readAt` or a setup's `agent.lastSeenAt` alone is no real change (`withoutTimes` in
  `svt-supervisor-state.models.ts`); `hold.since` is compared, so set it once when a hold starts. `db` and `queue` are at
  their first values today.
- **The instance**: `onActive` (the publisher listens), `onRelease` (nothing listens yet: the loops stop there),
  `isActive`, `keepsWork`.
- **The DB client**: `db.request(type, data, { userId })` sets `svt_userId`; `isReady`, `onReady`. The fake
  (`modules/db/testing/`) answers `GetAllUsers` (`setUser`), and any type with `answer(type, fn)`, `hang(type)`,
  `answerByRules(type)`; `ready = false` rejects as the real client does. Add the queue to it.
- **A handler group**: a folder in `src/modules/handlers/` with a provider marked `@SvtSupervisorHandlers()`, its module
  added to `SvtSupervisorHandlersModule`; it imports `SvtSupervisorAccessModule` and calls
  `access.require(context, SvtUserRole.User)` (D11). Then change the specs that expect `RunTests` and `CancelTests` as
  unknown types: the dispatcher spec, the consumer spec, the spec of the `GetState` handlers ("registers GetState only")
  and the e2e case of `test-e2e/kafka/` ("answers RunTests and CancelTests as types that it does not know"), and
  `docs/messages.md` §1 and §3.
- **The types are there**: `SvtSupervisorKafka.RunTestsMessageData` / `CancelTestsMessageData` (`{ testIds }`),
  `RunTestsReplyMessageData` / `CancelTestsReplyMessageData` (`{ items: EpicSupervisorTestResult[] }`), `MAX_TEST_IDS`,
  `EpicSupervisorTestOutcome`, `EpicSupervisorSetupHold`. The shapes of `src/modules/contract/` check the items already.
- **The topics of the agents** are created at the start with their settings (`SVT_SUPERVISOR_TOPICS`): the client of
  the agents can subscribe to `svt.test-processing-agent.request.reply` at once.
- **The lifecycle** (`src/app/svt-supervisor-lifecycle.service.ts`): `db.start()`, `agents.start()` (background), the
  consumer of requests, the timer of the state; the stop: the consumer, the settle, the last event, then
  `agents.stop()` and the DB client side by side, the producer. Put the client of the agents and the reads of the queue
  there; a client of the agents with a consumer (a `ClientKafka`) is one more consumer that waits for its fetch at the
  stop: stop it side by side with the other two, and keep its fetches short. The id of the run of the instance for its
  group (`svt-supervisor.agents.<instance id>` in your ticket) is the provider `SVT_SUPERVISOR_INSTANCE_ID`.
- **The e2e harness plays the agents** only by their state events (`SvtSupervisorE2eKafka.sendAgentState`,
  `sendAgentRecord`). For `StartTest` and `AbortTest` add a consumer of `svt.test-processing-agent.request` that answers
  them. All Supervisors of the e2e specs share the group `svt-supervisor`: two of them in one spec are an active and a
  standby one; start the Supervisor before the consumers of a spec (a consumer of a topic that is not there makes the
  broker create it with its defaults).
- **A spec gotcha**: a helper with a default parameter (`data = {}`) sends the default for `undefined`; build the record
  without `data` to test that case.

### For #487 (Q4) and #488 (Q5)

- **Create the topics of the Supervisor before anything reads them.** In the run by hand the watcher of the state was
  started a few seconds before the first Supervisor, and the broker made `svt.supervisor.state` with its defaults
  (`retention.ms` 7 days, no `segment.ms`); the Supervisor then found it and created only the two others. The settings
  were set by hand on the dev broker afterwards (`retention.ms=3600000`, `segment.ms=600000`). So: the BFF (#488) should
  create the three topics of `SvtSupervisorKafka.TOPIC_SETTINGS` at its start, as it does for the agents, and the
  compose service (#487) should not depend on the order of the starts. **Done for the BFF in #488**
  (`EPIC_MEASURE_API_KAFKA_TOPICS`).
- The ports: 7698 (`.env.development`, the default), 7699 (`.env.test`). A second instance by hand:
  `SVT_SUPERVISOR_HTTP_PORT=7708 APP_VERSION=<name> node dist/main.js` from `SVTSupervisor/` after `npm run build`.
- **The time of a stop, to the end of the process** (measured after the review, `node dist/main.js` with `NODE_ENV=test`
  on the e2e broker, SIGTERM until the process ended, three runs each): **about 7.0 s on a quiet broker, about 9.8 s
  right after some requests** (before the changes of the review: 7.3 s and 12.1 to 12.6 s, the review's numbers). The
  three kafkajs consumers each wait for their fetch in flight when they leave their groups (up to 5 s for the consumer of
  requests and for the client of the DB agent, 1 s for the watch of the agents); the replies of requests in flight and
  the last event can add up to 5 s each. The last event and the hand-over to a standby instance come after the first
  step (in the run by hand: the last event about 2 s after SIGTERM, the standby instance active about 1 s later).
  **#487: set `stop_grace_period: 30s` on the compose service** (the default of `docker stop` is 10 s, and #486 adds a
  consumer). `nest start --watch` stays until it is stopped too.
- **#488: the last event of a stopping instance can come after the first events of the instance that took over** (the
  contract, "State events", "The last event of a stop"). The BFF must not take it as the newest state: within one run
  (the same `supervisor.startedAt`) the higher `seq` wins; across runs the later `supervisor.startedAt` wins, and an
  event of a run with an earlier `startedAt` is dropped unless the kept run has sent nothing for 15 s. Never compare
  `seq` across runs. **Done in #488** (`isOlderEpicSupervisorState` of the BFF, unit specs and an e2e case).
- The state of the Supervisor: key `supervisor`, event type `SupervisorState`; `GetState` takes `data: {}`.

### The run by hand of #485 (the shared stack of the run, dev broker `localhost:9085`)

Running when it began: the DB agent (migration 10) and the agents of the Dummy setups 1 and 2 (`svt-471-stack`). A
small kafkajs reader of `svt.supervisor.state` and a sender of one request were used (not committed); times are UTC.

1. `npm start` in `SVTSupervisor/`: `Created topic(s) svt.supervisor.request, svt.supervisor.request.reply` (the state
   topic was there already: see "For #487 and #488"), `This instance is the Supervisor now`, `Consuming
   svt.test-processing-agent.state as group svt-supervisor.agents-state.<id>` (then a random id of its own; since the
   review the id of the run of the instance), `The agent of test setup 2 is seen`,
   `... 1 is seen`. `GET /health` on 7698: `{"status":"ok", ... "kafka":{"status":"up"}}`.
2. The state events: key `supervisor`, type `SupervisorState`, every 5 s (`14:31:28.497`, `33.496`, `38.495`, ...),
   both setups `seen`, `online`, `idle`, `testId: null`; `db` at its first value, `queue` `{ readAt: null, waiting: 0 }`.
   `lastSeenAt` moved with every event of the agents, and made no event of its own.
3. `GetState` (`data: {}`): `Success` in 9 ms with the same document (`seq` of the last event).
4. A running test: `node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2` made tests 78 to 95;
   `node scripts/run-test.mjs start --setup 1 --test 78 --user 2` (setup 1, "Sweep 10 to 100 V"): `Success`. Events
   between the ticks: `14:32:10.436` setup 1 `running`, `testId: 78`; `14:32:14.399` setup 1 `idle` again (the agent:
   `last` test 78 `SUCCESS`, `VoltageSweep SUCCESS: 19 of 19 points`).
5. An agent stopped: `$DC stop svt-test-processing-agent-dummy-2` at `14:32:36`, its last state came at `14:32:40.405`;
   at `14:32:55.406` (15 s later, between two ticks) an event with setup 2 `online: false`, `idle`; the log: `The agent
   of test setup 2 sent no state for 15 s: it is offline`. `$DC start svt-test-processing-agent-dummy-2` at `14:33:22`:
   at `14:33:25.515` an event with setup 2 `online: true`; the log: `... is online again`.
6. A second instance: `SVT_SUPERVISOR_HTTP_PORT=7708 APP_VERSION=second-485 node dist/main.js`: `Another Supervisor
   instance is active: this one waits`, it saw both agents, its `/health` was `ok`, and no event with its version came
   (`GetState` was answered by the first, `version` `0.1.0`). SIGTERM to the first at `14:34:40.5`: its last event
   (`seq` 52) at `14:34:42.497`; the second: `This instance is the Supervisor now` and its first event (`seq` 1) at
   `14:34:43.769`, with both setups `online`. `GetState` then gave `version` `second-485`; `RunTests` was answered
   `BadRequest`, `Unknown request type: RunTests`. A Self check on setup 2 (`run-test.mjs start --setup 2 --test 95
   --user 2`) showed setup 2 `running`, `testId: 95` at `14:35:40.017`, and `idle` at `14:35:40.477` (`SUCCESS`).
7. Both instances and the reader were stopped. The DB agent and the two Dummy agents run on.

Not looked at: the Kafka UI (the reader showed the events).

### Checks of #485 (Linux; Windows not checked)

`SVTSupervisor`: `npm run pre-pull-request` 21 files, 177 passed (176 before the review); `npx tsc -p tsconfig.spec.json
--noEmit` clean; `SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e` 2 files, 12 passed, twice (11 before the review); `npm run
build` makes `dist/main.js`. The shared types:
`UI` `npm run pre-pull-request` 1039 passed (with `lint:shared`), `rm -rf .nx && npm run build::all && npm run
build::db-agent` built; `DbAgentNext` 95 passed, 3 skipped; `WPAgentNext` 620 passed; `TestProcessingAgent` 323 passed.

## #486 (Q3): SVTSupervisor :: Queues (RunTests, CancelTests and the Loop of a Setup)

### What #486 built

- **The client of the agents** (`src/modules/agents/`): `SvtSupervisorAgentsClient` (the DI token) and
  `SvtSupervisorKafkaAgentsClient` (a NestJS `ClientKafka` on `svt.test-processing-agent.request`, client id
  `svt-supervisor-agents`, group `svt-supervisor.agents.<instance id>-client`, one consumer of the reply topic for all
  requests, fetches of at most 1 s), and its fake `SvtSupervisorFakeAgentsClient` in `testing/` (`answer`, `hang`,
  `defer`, `ready`). The connection of a `ClientKafka` is one class now, `SvtSupervisorKafkaLink`
  (`src/modules/kafka/svt-supervisor-request-client.ts`), used by the client of the DB agent and the client of the agents;
  `SvtSupervisorRequestClient` is the base of both DI tokens (`isReady`, `onReady`, `start`, `stop`).
- **The settings** (`SVT_SUPERVISOR_AGENTS_SETTINGS`, `SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS`): one object with
  `agentOnlineMs` 15000 and `consumerRetryMs` 5000 (#485), and `startWaitMs` 30000, `abortWaitMs` 10000,
  `cancelStartWaitMs` 10000, `retryMs` 10000, `nextLimit` 20, `queueLimit` 1000. `agentOnlineMs` is in it once.
- **The queue** (`src/modules/queue/`): `SvtSupervisorQueue` reads `GetSvtTestQueue { pager: { limit: queueLimit,
  offset: 0 } }`, one read at a time (a request during a read makes one more read after it), splits it by setup, writes
  `db` and `queue` of the state, tries again after `retryMs`, and keeps the counter of the marks (`mark()`) that the
  loops use for "never from an old read".
- **The loops** (`src/modules/setups/`): `SvtSupervisorSetups`, one loop per setup in the active instance: the rule of a
  start, the answers of `StartTest`, the write of `ERROR`, the notes of `CancelTests` (`note`, `startOf`), and `setups`
  of the state (it replaces `SvtSupervisorAgentSetups` of #485, which is gone). A harness of the specs is in
  `src/modules/setups/testing/`.
- **The handlers** (`src/modules/handlers/tests/`): `RunTests` and `CancelTests`, their texts in
  `svt-supervisor-tests-texts.ts`.
- **The fake DB client** has the queue in memory by the rules of #484 (`addTest`, `QueueSvtTests`,
  `FinishQueuedSvtTests`, `GetSvtTestQueue`, `UpdateSvtTestStart` with its refusal, `UpdateSvtTestFinish`, the helpers
  `startTest`, `finishTest`, `test`, `stateOf`, `queued`), and `defer(type, 'request' | 'release')`.
- **The e2e** `test-e2e/queues/` with pretend agents (`test-e2e/utils/e2e-agents.ts`), and the changed cases of
  `kafka/` (GetState now shows the reads of the queue; `RunTests` and `CancelTests` are answered).
- **The variable** `SVT_SUPERVISOR_QUEUE_READ_MS` (1000 to 600000, default 30000; `.env.test`: 1000).
- **The agent** (`TestProcessingAgent/`, the three refusals only): step 9 (no tool of the family; the tool cannot run
  tests) and step 11 (the folder of the test exists already) of `StartTest` are `Unavailable` (503) now, with their texts
  unchanged; their unit specs (there was no e2e spec of the three); `docs/messages.md`, the contract
  `svt.test-processing-agent.kafka.yaml` (also "later the Supervisor" in its two places) and the comments of
  `EpicTestProcessingReplyStatus` say the rule: 401, 403, 404, 409 this test will not start as it is; 423 the setup is
  busy; 400, 500, 503 later.

### What #486 did differently from its text, and why

- **The rule 4 marks more than the ticket lists**: a kept state of the agent counts as "learned" when it is the first of
  the setup since the start, comes after the agent was offline, comes from a new run, or changes `current` or `last` (the
  ticket names "the state event that freed the setup"), and so do the end of a "later" wait and the activation. More marks
  only make a loop wait for one more read, which each mark asks for. `CancelTests` marks every setup when it notes its ids
  and again when the note ends, so that a read that began before the cancel's write does not count after it.
- **A refusal for good of a test that a `CancelTests` names writes no `ERROR`**: the cancel ends the test with `CANCELLED`
  (the ticket lets both writes race, "the DB decides"; the person then saw `refused`, `Test <n> has ended already
  (ERROR)` for a test that never ran). A write of `ERROR` that waits for a retry waits for the end of the note and the
  read after it; when the cancel's own write failed, the test is still in the queue, and the write goes then (since the
  first review).
- **The hold of a refusal** stays until what runs on the setup changes (a kept state that changes `current` or `last`, a
  new run, the agent back online) or a start is accepted; when a read that began after it has not got its test, a
  "later" ends with its wait and a `Locked` keeps its reason until the next state of the agent (since the second review);
  `hold.since` stays while the reason stays, also over a `starting` in between (several `Locked` in a row keep one
  `since`).
- **An answer of `StartTest` that is no envelope** (and a reply of the DB agent that is no envelope) counts as no answer,
  so that the loop can never be stuck on it.
- **A test without `queuedByUserId`** cannot be in the queue (the check `SvtTestList_queue_check` of #484 keeps
  `queuedAt` and `queuedByUserId` together); the code handles it anyway: its `StartTest` goes without the header, the
  agent refuses it 401, and it ends with `ERROR` (`StartTest needs a user: send the header svt_userId`).
- **Two extra refusal texts**: `CancelTests` of a running test while the client of the agents is not ready: `refused`,
  `The Supervisor is not connected to the agents yet: test <n> cannot be aborted now. Send the request again`; an
  outcome of the DB agent that its contract does not have: `refused`, `The DB agent answered <outcome> (<state>) for test
  <n>, which the Supervisor does not expect: look at the test, and send the request again`. A reply of the DB agent that
  cannot be read: 503 `The DB agent sent an answer that the Supervisor cannot read: ...`. The 503 of another status than
  `Success` reads `The DB agent answered <status> (<message>): the tests were not queued. Send the request again`
  (`RunTests`) and `... the tests may be cancelled or not. Look at the list of the tests, and cancel again those that
  still wait` (`CancelTests`).
- **The text of the write of `ERROR` that failed** (`hold.reason`): `The agent refused test <n>, and its end with ERROR
  could not be recorded (<why>): the Supervisor tries again before it starts another test of this setup`.
- **The first read** after the activation runs when the DB client is ready (also later, when it gets ready); an instance
  that is active again within the 30 s of `keepsWork` marks every setup and reads again, and keeps its loops.
- **The last event of a stop** shows the last read of the queue and the agents, without a hold (the instance starts
  nothing any more). Before the fix found in the run by hand it showed `waiting: 0` for every setup.
- **The log line of a crash of the consumer of the DB client** reads `The consumer of the client of the DB agent
  crashed ...` (the one class of both clients).
- **The read of a state of an agent** also checks `last` (null or an integer `testId`), as `current`: the loop follows
  its test in both.
- `TestProcessingAgent/src/modules/run/svt-test-processing-agent-run-texts.ts`: only the comment above the texts of the
  steps 6 to 11 changed (it named 409 for all). `TestProcessingAgent/docs/poc/progress.md` (a log of #474 and #475 that
  names the 409 of the folder) is left as it was.

### Runtime notes

- **A known limit**: one read takes at most `queueLimit` (1000) waiting tests of the whole queue. With more waiting
  tests, a setup whose waiting tests are all behind the first 1000 waits until the queue is shorter; one warning in the
  log says so (`<n> tests wait, more than the 1000 that one read of the queue takes: ...`), and `queue.waiting` shows all.
- The DB agent serves its requests one after the other: the reads of the queue (after every change, and every 30 s), the
  writes of `ERROR` and `CANCELLED`, and the queue of `RunTests` wait behind any slow request of anybody.
- The first event of an instance that becomes active can show the setups of the first read as `waiting` with `No agent
  of test setup <m> was seen since the Supervisor started`, for up to 5 s (until the agents' next states come).
- `npm start` restarts the app after a change of a source file; the new process can end with `EADDRINUSE` (the old one
  still stops and holds the port). It happened once in the run by hand; the app had to be started again.

### What #487 (Q4) must know

- The client of the agents is a third consumer of the instance (group `svt-supervisor.agents.<instance id>-client`): the
  stop took 8.5 and 8.7 s in the run by hand (SIGTERM to the end of the process, tests running). `stop_grace_period:
  30s` stays right.
- The compose service needs no new variable but may set `SVT_SUPERVISOR_QUEUE_READ_MS` (default 30000).
- The DB agent must be at migration 10 (the queue of #484), and the agents of the setups need the three refusals of #486
  (an agent of phase 3 answers 409 for a missing tool: its waiting tests would end with `ERROR`).
- `Documentation/flows/run-svt-test.md` still describes the start by the UI; #487 rewrites it.
- The script for a person: `RunTests` and `CancelTests` answer within about 25 s at most (a `CancelTests` waits up to
  10 s for a start and up to 10 s for its aborts); a sender's timeout of 40 s is enough.

### For the UI (#488 to #491)

- **`RunTests` and `CancelTests` answer per test** (`items`, in the order of the request): show each item's `outcome`
  and `message` as it is. A whole-request refusal is 400 (the ids), 401, 403, 503 (the user, the DB agent). A 503 of the
  DB agent says "the tests may be in the queue (cancelled) or not": the UI reads the tests again.
- **`CancelTests` of a running test** answers `aborting` when its agent took the abort; the end comes through the state
  of the agent (`last`). In the short time between the recorded start and the answer of `StartTest`, the agent refuses
  the abort (409): the item is `refused` with that text; the person tries again.
- **A cancelled test** has the result `CANCELLED` and `resultMessage` `Cancelled in the queue by user <id>`, no start and
  no `pathToResult`. **A known limit**: a `cancelled` test can still end `ERROR` when its agent's start could not be
  confirmed (`UpdateSvtTestFinish` writes in any state, `DbAgentNext/docs/messages.md` §3.16; the agent records
  `The start of test <n> could not be confirmed: the test does not run`). Nothing ran; show the result of the test, not
  the item of the reply. **A test that its agent refused for good** has `ERROR` and `The agent of test setup <m> refused the
  test: <message of the agent>`, no start. **A test that the tool refused** (the Dummy "Sweep that is refused") is
  accepted by its agent, so it has a start and the agent's `ERROR` (`400: testConfig: ...`).
- **The state of a setup** (`setups` of the Supervisor's state): `phase` `starting` and `running` carry `testId`;
  `waiting` carries `hold.reason` and `hold.since` (show both: the reason says what to do); `idle` with `waiting > 0`
  means the next test is about to start (for a moment). `waiting` and `next` are from the last read (up to 30 s old when
  nothing changed). Do not show `next` as the full queue: the list of a queue is `GetSvtTestQueue` (#489). **#489**: the
  BFF serves it as `GET /api/svt-tests/queue`, and the card "Queue" of the details page of a setup shows it.
- **A setup without an agent** is in `setups` only while it has waiting tests (`agent.seen: false`, `hold` `No agent of
  test setup <m> was seen since the Supervisor started`).
- **`db.reachable: false`** with `lastError` means the queue cannot be read; the last `queue` and `next` stay and
  nothing starts. Before the first read (the first event of an instance) `db` is `reachable: false, lastError: null`.
- **The holds** a person can act on: the agent offline (start it), the tool missing or broken (`Test setup <m> has no tool
  of the family ...`: correct the agent; the test stays first), the output folder exists (move it away), `Locked` (a
  test that somebody started directly runs; wait or abort it), the write of `ERROR` failed (the DB agent), and in every
  case `CancelTests` of the first test lets the next one start.
- The comments of the Supervisor's own types (`Shared/svt-ts-types/main/src/supervisor/`, `kafka/src/supervisor/`) say
  what the Supervisor does now (fixed after the first review: they said "until #486"); no type changed.
- The pretend Supervisor of the UI mock mode (#490) can copy the rules of `docs/messages.md` §3 and §4; the pretend
  agents of the mock mode must answer 503 for the three refusals of #486.
- **For #490 (Q7): two lines of `UI/docs/ARCHITECTURE.md` are false since #486** (UI/ was out of its scope): about line
  954 (`Conflict` 409 "... no family, no tool, ...": no tool of the family is 503 now) and about line 1132 (the mock
  agents answer 409 for a family that the tool does not have: the agent answers 503 for a missing tool and a tool that
  cannot run tests). Correct both with the pretend agents. **Done in #490** (both lines, and the pretend agents answer 503).

### The run by hand of #486 (the shared stack, dev broker `localhost:9085`)

Running when it began: the DB agent of the feature branch (`svt_sw_db_471_stack`, migration 10) and the agents of the
Dummy setups 1 and 2. A small kafkajs sender of one request and a watcher of `svt.supervisor.state` and
`svt.test-processing-agent.request` were used (not committed). Times are UTC; "the watcher" means a line of its log.

1. **The agents rebuilt** from the branch (they need the three refusals): `STACK_COMPOSE=<worktree>/Dev/docker-compose.
   swtsw.yml`, `source .../stack.env`, `$DC up -d --build --no-deps svt-test-processing-agent-dummy-1
   svt-test-processing-agent-dummy-2`: a new `svt-test-processing-agent:local` (`:phase3` stays), both healthy, `The tool
   of family Dummy: dummy-tool 0.1.0, test types SelfCheck, VoltageSweep`.
2. **Tests**: `node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2` from `TestProcessingAgent/`, 7
   times: tests 96 to 221 and 223 to 258. Queued were only "Sweep 10 to 100 V" and "Self check", and for the cases that
   need time "Slow sweep 10 to 100 V"; for the refusals one test 222 of the test type 3 "UI 478 sweep" (no family; made
   in phase 3), made with `CreateSvtTest` (user 2), and one "Sweep that is refused".
3. **The Supervisor** (`npm start` in `SVTSupervisor/`): `This instance is the Supervisor now`, both clients `can send`,
   `The agent of test setup 2 is seen`, `... 1 is seen`. Test 33 (setup 2, `QUEUED` by user 2 since the run of #484) was
   started at once: `StartTest {"testSetupId":2,"testId":33} user=2`, `SUCCESS` at 15:56:13.
4. **Ten tests of two setups with one `RunTests`** (user 2): `RunTests {"testIds":[96,105,104,113,114,123,122,131,132,
   141]}` at 15:56:32.62, answered in 27 ms, all `queued`. The watcher: both setups `starting` at 15:56:32.65, `waiting` 5
   and 5 with `next` `96,104,114,122,132` and `105,113,123,131,141`, then 4, 3, 2, 1, 0; a `StartTest` for each setup
   about 5 ms after its agent showed the last test ended, in the order of the queue, each with `user=2`. The DB: all ten
   `SUCCESS`, setup 1 started 96 at 15:56:32.664, 104 at :36.563, 114 at :37.152, 122 at :41.049, 132 at :41.543, setup 2
   the same, side by side; the last ended at 15:56:45.4. No `Locked`, no second `StartTest` of any test.
5. **A waiting test cancelled, a running test aborted**: `RunTests [115,158,168]` (setup 1: a slow sweep, a self check, a
   sweep) at 16:01:28; `CancelTests [158]` at 16:01:34.5: `cancelled`; 158 `CANCELLED`, `Cancelled in the queue by user
   2`, no start. `CancelTests [115]` at 16:01:39.6, answered in 16 ms: `aborting`; 115 `CANCELLED` (`VoltageSweep
   CANCELLED: after step 11 of 19`) at 16:01:39.636; 168 started at 16:01:39.660 and ended `SUCCESS`. (A first try with a
   sender that waited 45 s before it ended came too late: `CancelTests` of tests that had ended answered `refused`, `Test
   140 has ended already (SUCCESS)` and `Test 97 has ended already (SUCCESS)`: the row of an ended test.)
6. **The Supervisor stopped and started again in the middle**: `RunTests [151,194,142,185]` at 16:03:29.5 (a slow sweep
   and a self check per setup); SIGTERM to the app at 16:03:30.6 (its log: `This instance gives its work as the
   Supervisor up (stop)`), the process ended at 16:03:39.4; `npm start` again at 16:03:39.9, `This instance is the
   Supervisor now` at 16:03:44. Its first events: setups 1 and 2 `waiting` with `No agent of test setup <m> was seen since
   the Supervisor started` for 0.3 s, then `running t=151` and `running t=142` (the running tests, from the agents'
   states). 151 and 142 ended `SUCCESS` at 16:03:48.69; 194 and 185 were sent at 16:03:48.72 and ended `SUCCESS`. Each
   test was started once (one `StartTest` each in the watcher). A first restart (16:02:21, `[133,176,186,124,167,177]`)
   took longer: the running tests ended while no Supervisor ran, and the new one started the rest; all six `SUCCESS`,
   one `StartTest` each.
7. **The hand-over to a standby instance**: `SVT_SUPERVISOR_HTTP_PORT=7708 APP_VERSION=standby-486 node dist/main.js`:
   `Another Supervisor instance is active: this one waits`, both agents seen. `RunTests [169,241,249,178,213,221]` at
   16:11:45.7 (a slow sweep first on each setup); SIGTERM to the active one at 16:11:48.8; the standby `This instance is
   the Supervisor now` at 16:11:51, its first event `running t=169`, `running t=178`, `waiting` 2 and 2. 169 and 178
   ended at 16:12:04.8; it sent 241 and 213, then 249 and 221; all six `SUCCESS`, one `StartTest` each.
8. **An agent stopped**: `$DC stop svt-test-processing-agent-dummy-2` at 16:08:05.9; at 16:08:21.4 the watcher: `[2 OFF
   idle]`. `RunTests [195,203,204,212]` at 16:08:30.9: setup 2 `waiting` with `The agent of test setup 2 sent no state
   since 2026-12-13T16:08:06.376Z`, `next=195,203`; setup 1 ran 204 and 212 (`SUCCESS`). `$DC start
   svt-test-processing-agent-dummy-2` at 16:08:49.4: at 16:08:52.86 setup 2 `idle w=2`, 195 sent 5 ms later, then 203;
   both `SUCCESS`. (Before: an agent stopped before the Supervisor started is `No agent of test setup 2 was seen since the
   Supervisor started`.)
9. **A test that its agent refuses for good, in the middle of a queue**: `RunTests [223]`, then `RunTests [222,230,231]`
   (setup 1). 223 ran first (`SUCCESS`); `StartTest 222` at 16:09:57.594, answered 409; the log: `The agent of test setup
   1 refused test 222 (Conflict: The test type "UI 478 sweep" has no family: no tool can run it. Set its family and
   familyTestType): it ends with ERROR`, `Test 222 ended with ERROR in the queue`; 222 `ERROR`, `The agent of test setup 1
   refused the test: The test type "UI 478 sweep" has no family: ...`, no start. 230 ("Sweep that is refused") was sent
   at 16:09:57.626 (32 ms after the 409): the agent accepted it, the tool refused it, the agent recorded `ERROR` (`400:
   testConfig: stopVoltage (500 V) is above the limit of the power supply, ...`); then 231 `SUCCESS`.
10. **A test that somebody started directly**: `node scripts/run-test.mjs start --setup 2 --test 160 --user 2` (a slow
    sweep) at 16:10:28, then `RunTests [232,240]`: setup 2 `running t=160 w=2 next=232,240` (no hold); 160 ended at
    16:10:47.11, 232 was sent at 16:10:47.14, then 240; all `SUCCESS`.
11. **A fault found and fixed**: the last event of the stopping instance (item 6, first restart) showed `waiting: 0` and
    `next: []` for both setups while 4 tests waited (the release dropped the last read). Fixed: the last read stays for
    the last event (see "What #486 did differently").
12. The Supervisors and the watcher were stopped at the end. The DB agent and the two Dummy agents (now the image of this
    branch) run on.

Not looked at: the Kafka UI (the watcher showed the events). Not seen on the stack: the 503 `The DB agent refused the start
of test <n> (... CANCELLED ...)` and the 409 `Test <n> has a result already` of a cancel that races a start (the timing
is too narrow by hand; the unit specs of the loop and of `CancelTests` cover both).

### Fixes after the first review of #486

The first review (0 MUST, 6 SHOULD, 7 NIT) found no lost test, no test run twice and no wrong result. What changed:

- **The e2e of the restart and of the hand-over** (`test-e2e/queues/`): the pretend agent holds the first test until the
  spec ends it (`agents.play(setup, 'hold')`, `endCurrent`), so the test runs while the new instance takes over. The spec
  checks that the new instance shows it `running` with its `testId`, that the agent still runs it, that no `StartTest` of
  it after the hand-over was accepted, and that the next test is sent only after it ended. Before, the test had ended
  before the new instance was active.
- **A new run seen while a `StartTest` waits no longer ends the hold after its `Success`**: only a state that shows the
  test counts while it waits; a new run counts only when it is kept after the `Success` (as for the hold itself). Before,
  the next test could be sent while the agent had not shown the accepted one (a real agent answers it `Locked`).
- **A write of `ERROR` whose test left the queue is dropped**: a read that began after the write was set up (and after the
  last `RunTests` or `CancelTests`) and has not got the test ends it (log: `Test <n> is not in the queue any more: its end
  with ERROR is not written`). A write also waits for such a read before it goes, so a retry inside a `CancelTests` waits
  for the end of the note and the read after it. Before, a `CancelTests` of the first test did not free the setup while
  every write of `ERROR` failed.
- **The holds**: `The DB agent does not answer: the queue cannot be read` also while the client of the DB agent cannot
  send (after a read that worked, the setup showed `idle` until the next read failed); a refusal no longer holds once a
  read that began after it has not got its test (it named a cancelled test).
- **A `CancelTests` asks for a read as it notes its ids**, so that the other setups, whose last read counts as old from
  then on, start from that read and do not wait for the end of the cancel. A spec shows the mark (rule 4) and the read.
- **New specs**: the DB client away after a read that worked (rule 1), a state that changes only `last`, an agent back
  online with the same state while an old read is in flight, the mark and the read of a `CancelTests`, a new run before
  and after the `Success`, a write of `ERROR` sent once while it is on its way, a refusal whose test left the queue, a
  retry of `ERROR` inside a `CancelTests`, a write of `ERROR` that always fails and a `CancelTests`, the race of a start
  between the read and the write; the replies of `cancel()` of the handlers spec are checked against the contract; and
  `svt-supervisor-kafka-agents-client.spec.ts` (the client of the agents: its options per run, the not-ready text, the
  header, the text of the time).
- **Mutations** (the review's `mutate.py`, adapted to the code, on a scratch copy; the unit specs of `setups/`, `queue/`
  and `handlers/tests/`): before 11 of 22 survived; after 5 of 27 (M2, M6, M9, M22: the check of the identity of the
  loop covers them; M10: rule 4 makes an old read harmless; none of the 5 new mutations of the fixes survives).
- **Docs**: the known limit of the result (a `cancelled` test can still end `ERROR` when its agent's start could not be
  confirmed: `UpdateSvtTestFinish` writes in any state, `DbAgentNext/docs/messages.md` §3.16) in `architecture.md`,
  `messages.md`, the contract (step 5 of `CancelTests`) and "For the UI"; a `CancelTests` in flight at a stop can lose its
  reply (`settle` waits 5 s, a `CancelTests` can take about 25 s; the DB guards its writes) in the lifecycle and
  `architecture.md`; a `QUEUED` test always has a user (the check of #484); the stale comments of the instance service and
  of the Supervisor's own types (`Shared/svt-ts-types/main/src/supervisor/`, `kafka/src/supervisor/`: "until #486",
  "from #486") say what is true now; the wording of `Unavailable` of `EpicTestProcessingReplyStatus`; the two lines of
  `UI/docs/ARCHITECTURE.md` for #490 (in "For the UI").

### Fixes after the second review of #486

The second review (0 MUST, 2 SHOULD, 2 NIT) found the 13 findings of the first fixed, and no lost, doubled or wrong test.
What changed:

- **A setup never shows `idle` while a wait blocks its next test.** The fix of the first review dropped a refusal whose
  test left the queue, but kept its wait, so the setup showed `idle` for up to 10 s (a "later") or 5 s (a `Locked`). Now a
  "later" whose test left the queue ends with its wait (the next test is tried with the next read: after a cancel that
  won the race, the next test starts at once), and a `Locked` keeps its reason until the next state of the agent, which
  ends it (its message names the test that holds the setup). Specs: the review's R1 and R2 (the phase every 500 ms:
  never `idle` while the next test cannot start).
- **The write of `ERROR` while the queue cannot be read** goes anyway (the DB decides): now in `architecture.md`,
  `messages.md`, the contract and the class comment, and a spec (the review's R3).
- **The read at the start of a `CancelTests`** is in the lists of when the queue is read (`architecture.md`, the contract)
  and in step 3 of `CancelTests` (`messages.md`, the contract).
- **The ten-test e2e** asserts what every published event guarantees: in every event with waiting tests, `next` is the
  rest of the queue in its order; `waiting` never grows after its first positive value; each test shows in its order;
  the last event is `idle` with nothing waiting; and the order and the two-at-a-time of the starts. It no longer needs
  the event with 5 waiting tests, which lasted about 3 ms (the publisher folds the changes of a moment into one event).

### Checks of #486 (Linux; Windows not checked)

`SVTSupervisor`: `npm run pre-pull-request` 23 files, 234 passed (177 before #486); `npx tsc -p tsconfig.spec.json
--noEmit` clean; `SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e` 3 files, 18 passed, twice in a row on the final code (12
before; one earlier run had a failing case of the silent agent, a timing of the spec, fixed before the commit).
`TestProcessingAgent`: `npm run pre-pull-request` 31 files, 323 passed; `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run
e2e` (the Dummy tool in the virtual environment) 3 files, 28 passed. The comments of a shared type: `UI` `npm run
pre-pull-request` 1039 passed, `rm -rf .nx && npm run build::all && npm run build::db-agent` built, `npm run e2e::api` 354
passed and 2 expected fail; `DbAgentNext` 95 passed, 3 skipped; `WPAgentNext` 620 passed. Every e2e suite ran under the
lock of the run. `git diff --stat 471-svt-supervisor`: nothing under `DbAgentNext/`, `UI/`, `WPAgentNext/`,
`Shared/svt-tool-kit/`, `TestTools/`; under `TestProcessingAgent/` the three refusals only.

After the fixes of the first review (`3132a90`): `SVTSupervisor` `npm run pre-pull-request` 24 files, 249 passed; `npx tsc
-p tsconfig.spec.json --noEmit` clean; `SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e` 3 files, 18 passed, three runs in a row
(the restart case 10.3 s, the hand-over case 17.1 s each time); `TestProcessingAgent` `npm run pre-pull-request` 323
passed; `UI` `npm run lint:shared` clean and `npm run pre-pull-request` 1039 passed.

After the fixes of the second review (`1ee50b7`): `SVTSupervisor` `npm run pre-pull-request` 24 files, 251 passed; `npx
tsc -p tsconfig.spec.json --noEmit` clean; the ten-test case of the e2e alone six times, 1 passed (5 skipped) each time;
`SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e` 3 files, 18 passed, three runs in a row.

## #487 (Q4): SVTSupervisor :: Image, Compose and Docs

### What #487 built

- **The image**: `SVTSupervisor/Dockerfile` and `Dockerfile.dockerignore` (an allow-list: `SVTSupervisor/` without tests,
  docs, scripts and `.env*`, and `Shared/svt-ts-types/`). Two stages of `node:22-bookworm-slim`; `npm ci`, `npm run build`,
  then the runtime packages (`npm ci --omit=dev`). No Python, no tool, no volume, no init process (`node` is PID 1),
  the user `node`, `NODE_ENV=production`, `SVT_SUPERVISOR_HTTP_PORT=7698`, `ARG APP_VERSION` (default `unknown`), a
  `HEALTHCHECK` on `/health` with `node -e` and `fetch` (10 s, start period 30 s), `CMD ["node", "main.js"]`. About
  400 MB (88 MB compressed).
- **The compose services**: `svt-supervisor` in `Dev/docker-compose.swtsw.yml` (container `svt.supervisor`, image
  `svt-supervisor:local`, profile `test-processing`, `restart: unless-stopped`, `stop_grace_period: 30s`,
  `127.0.0.1:7703:7698`, the broker of `KAFKA_SERVER`/`KAFKA_PORT`, the log of `SUPERVISOR_LOG_VERBOSITY`, new in
  `Dev/.env.example`); in `Environment/Dev/docker-compose-svtsw-dev.yml` (container `svt.supervisor--dev`, profile
  `test-processing`, no published port, `SVT_SUPERVISOR_VERSION` in `versions.env.example`, `SVT_SUPERVISOR_LOG_VERBOSITY`
  in `.env.example`); a commented block in `Environment/Prod/` with its commented lines in both example files. No
  `depends_on`: it starts in any order.
- **The workflows**: `supervisor.yml` has the jobs of `test-processing-agent.yml` after `ci` (`docker-build` on a pull
  request, `docker-registry-create`, `docker-registry-create--release`, `deploy-dev`, `deploy-dev--release`), the tag
  `svt-supervisor-*`, and the `if` of the release commits (`svt-supervisor@`) on `ci`; `supervisor-manual.yml` and
  `supervisor-release.yml` are the twins of the agent's. The path filter is unchanged.
- **The script** `scripts/supervisor.mjs` (`run`, `cancel`, `state`, `watch`), with `scripts/lib/arguments.mjs`,
  `kafka.mjs` (copied from `TestProcessingAgent/scripts/lib/kafka.mjs`, the topics and the names of the Supervisor) and
  `lines.mjs`, each with its spec; `vitest.config.ts` runs `scripts/**/*.spec.mjs`.
- **The docs**: `docs/runtime-and-deployment.md` (new); `README.md`, `CLAUDE.md` of the Supervisor; `Dev/README.md`,
  `Environment/README.md` (the section "SVTSupervisor: one service of an installation", the image in the list of the
  private images); `Documentation/system-overview.md`, `flows/run-svt-test.md`, `glossary.md` (the row "Supervisor"),
  `Documentation/README.md`, the root `README.md`, one line of `decisions/2026-12-test-tools-poc.md`.

### What #487 did differently from its text, and why

- **The user of the image is `node`** (uid 1000) of the Node image, as in `DbAgentNext/Dockerfile`, not a user of its
  own: the image has no volume and no file to own. No `tini`: the Supervisor starts no child process (the ticket names
  only the `CMD`).
- **The `docker-build` job has a broker service of its own** (the one of `ci`), and runs the container with `--network
  host`: `/health` answers `ok` only while the broker answers. Its check also waits for the `HEALTHCHECK` of the image
  (`healthy`), checks that the user is not root, and stops the container with `docker stop -t 30`; since the review
  the step fails unless the stop ends with the exit code 0 (a container killed after the 30 s ends with 137). The log
  of the container is printed in a step that always runs.
- **The deploy jobs** check one service (`grep -qx svt-supervisor` in `config --services`), not a list as the agent's
  jobs; while the profile is off in the server's `.env`, they say so and end green (the prod job of
  `supervisor-manual.yml` fails, as the agent's does).
- **The script**: `--json` for all four commands (`state` prints its lines by default, the reply as JSON with
  `--json`; `watch --json` prints each event whole); `--user` only for `run` and `cancel` (`state` and `watch` refuse
  it); `--timeout` 40 s for `run` and `cancel` (they answer within about 25 s, #486) and 15 s for `state` and `watch`;
  the script refuses a list with a wrong id, more than 100 ids or an id twice before it sends. The lib of its lines is
  `lines.mjs` (the items of a reply too), not `state-lines.mjs`; its `arguments.mjs` has only its own command line.
  `watch` prints one line per event with all setups, and a line `Supervisor <version>, started at <time>` when another
  run sends (a restart, a hand-over).
- **The check of the image** was made on the e2e broker under the e2e lock, with the script of the workflow's step
  (taken from the YAML), not on the dev broker: a container on the dev broker would be the Supervisor of the stack.
- **Docs beyond the list of the ticket**, each a fact that this change made wrong: `Documentation/flows/README.md` (the
  flow "run-svt-test" was "only the first half is built"), `Dev/README.md` "migration 9" of the agents (the Supervisor
  needs 10).
- `src/` did not change.

### Runtime notes

- **The time of a stop** (the service on the dev broker): `docker restart` 7.0 s with two tests running; `docker stop`
  5.3 and 5.9 s; on the e2e broker 5.1 s (the review) and 10.2 s (after the review: the consumer of requests and then the
  client of the DB agent each waited for their fetch of up to 5 s); the exit code of a clean stop is 0. The pages say
  one thing everywhere: "5 to 10 s, more with requests in flight". `stop_grace_period: 30s` stays right; a plain
  `docker stop` (10 s) is too short.
- **The hand-over to a standby container took 9.2 s** here (`docker stop` of the active one at 18:15:10.8, the standby
  `This instance is the Supervisor now` at 18:15:20), and 5.2 s the second time; #485 and #486 measured 2 to 3 s with
  `node dist/main.js`. The stopping instance leaves its group after its fetch in flight (up to 5 s); the standby one
  noticed the rebalance at its next heartbeat (`The group is rebalancing, re-joining`). Nothing was lost: the tests
  that ran went on, and the next ones started once (below). The runtime page says "5 to 10 s".
- **The first event of a new run** shows `db.reachable: false` with `lastError: null` for a moment (before its first
  read), and after a restart `No agent of test setup <m> was seen since the Supervisor started` until the next states of
  the agents (here less than a second; up to 5 s, #486); a standby instance that takes over shows the running tests at
  once (it watched the agents).
- The script needs 2 to 3 s to join its consumer group on the dev broker before it sends: `queuedAt` is about 3 s after
  the command starts. With `--timeout 3` it fails (`its consumer did not join its group and fetch`).
- The health-check container on the e2e broker sent `GetSvtTestQueue` to `svt.db-agent.request` of the e2e broker,
  where no DB agent ran; harmless (a DB agent of a later e2e run answers an old request or drops it).

### The run by hand of #487 (the shared stack, dev broker `localhost:9085`)

Running when it began: the DB agent of the feature branch (`svt_sw_db_471_stack`, migration 10; tests up to 258,
none `QUEUED`) and the agents of the Dummy setups 1 and 2 (built from #486). No Supervisor. Times are UTC. A scratch
kafkajs reader of `svt.test-processing-agent.request` (not committed) counted the `StartTest`s; `watch` below is
`node scripts/supervisor.mjs watch`, started before the service.

1. **The image**: `docker build -f SVTSupervisor/Dockerfile -t svt-supervisor .` from the root of the worktree: built.
   The step "A container of the image answers /health" of `supervisor.yml`, run as a script under the e2e lock:
   `healthy` about 5 s after the start, `{"status":"ok","info":{"kafka":{"status":"up"}},"error":{},"details":{"kafka":
   {"status":"up"}}}`, user `node`, `docker stop -t 30`: exit code 0; the container and the tag were removed.
2. **The service**: `STACK_COMPOSE=<worktree>/Dev/docker-compose.swtsw.yml`, `source .../stack.env`, `$DC up -d --build
   svt-supervisor` (18:10:16): `Starting the Supervisor on the broker kafka:9084, as the instance 0e66eb1f`, `This
   instance is the Supervisor now`, `The agent of test setup 2 is seen`, `... 1 is seen`; `healthy`;
   `curl http://127.0.0.1:7703/health` `{"status":"ok",...}`. `watch`: `Supervisor local, started at
   2026-12-13T18:10:16.528Z`, `18:10:24 #3  queue: 0 waiting  | setup 1 idle | setup 2 idle`.
3. **Tests**: `node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2` from `TestProcessingAgent/`, 7
   times: tests 259 to 384. Queued were only "Sweep 10 to 100 V", "Self check" and, for a test that runs long enough,
   "Slow sweep 10 to 100 V". Test 385: `CreateSvtTest` of the test type 3 "UI 478 sweep" (configuration 10, no family) on
   the setup configuration 1, user 2 (a scratch script).
4. **Ten tests of two setups with one `run`**: `node scripts/supervisor.mjs run --tests
   259,268,267,276,277,286,285,294,295,304 --user 2` printed ten lines `test 259 (setup 1): queued` ... `test 304 (setup
   2): queued`, exit 0. `watch`:
   `18:11:34 #19  queue: 10 waiting  | setup 1 starting test 259, 5 in the queue (259,267,277,285,295) | setup 2 starting
   test 268, 5 in the queue (268,276,286,294,304)`, then 4, 3, 2, 1 in each queue, `18:11:47 #54  queue: 0 waiting  |
   setup 1 idle | setup 2 idle`. The `StartTest`s went in pairs (18:11:34.716, 38.62, 39.12, 43.03, 43.59), each with
   `user=2`, in the order of the queue. The DB: all ten `SUCCESS`; setup 1 259 34.723 to 38.593, 267 38.630 to 39.095,
   277 39.134 to 43.005, 285 43.039 to 43.500, 295 43.598 to 47.459, and setup 2 (268, 276, 286, 294, 304) within 10 ms
   of them.
5. **A waiting test cancelled, a running one aborted**: `run --tests 278,303,313 --user 2` (setup 1: a slow sweep, a
   self check, a sweep); `state`: `setup 1 running test 278, 2 in the queue (303,313)`. `cancel --tests 303 --user 2`:
   `test 303 (setup 1): cancelled`; 303 `CANCELLED`, `Cancelled in the queue by user 2`, no start. `cancel --tests 278
   --user 2`: `test 278 (setup 1): aborting` (`AbortTest` at 18:12:05.731); 278 `CANCELLED`, `VoltageSweep CANCELLED:
   after step 10 of 19`; 313 was sent 21 ms later and ended `SUCCESS`.
6. **`docker restart` in the middle**: `run --tests 296,321,331,287,312,322 --user 2` (a slow sweep first on each setup);
   both slow sweeps started at 18:12:19.38; `docker restart svt.supervisor` at 18:12:21.2 (7.0 s). The last event of the
   stopping run (#75, 18:12:24) showed both running and 2 + 2 waiting; the new run (started 18:12:28.334, active at
   18:12:31): `#1 ... setup 1 (no agent seen) waiting, 2 in the queue (321,331); held since 18:12:31: No agent of test
   setup 1 was seen since the Supervisor started | ...`, then `#3  queue: 4 waiting  | setup 1 running test 296, 2 in the
   queue (321,331) | setup 2 running test 287, 2 in the queue (312,322)`. 296 and 287 ended `SUCCESS` at 18:12:38.46;
   the new run sent 312/321 at 18:12:38.58 and 322/331 at 18:12:39.09; all six `SUCCESS`, one `StartTest` each.
7. **An agent stopped**: `docker stop svt.test-processing-agent-dummy-2` (18:13:22.9 to 28.5). The log: `The agent of
   test setup 2 sent no state for 15 s: it is offline` (18:13:39); `watch`: `setup 2 (agent offline) idle`. `run --tests
   330,340,339,349 --user 2`: `setup 1 starting test 339, 2 in the queue (339,349) | setup 2 (agent offline) waiting, 2
   in the queue (330,340); held since 18:13:45: The agent of test setup 2 sent no state since 2026-12-13T18:13:24.104Z`
   (`state` printed the same). Setup 1 ran 339 and 349 (`SUCCESS`). `docker start svt.test-processing-agent-dummy-2` at
   18:13:51.5: `The agent of test setup 2 is online again` (18:13:54); 330 was sent at 18:13:54.929, then 340; both
   `SUCCESS`.
8. **A test without a family in the middle of a queue**: `run --tests 350`, `run --tests 385`, `run --tests 367,375`
   (setup 1); `state`: `setup 1 running test 350, 3 in the queue (385,367,375)`. When 350 had ended, `StartTest 385`
   (18:14:39.397); the log: `The agent of test setup 1 refused test 385 (Conflict: The test type "UI 478 sweep" has no
   family: no tool can run it. Set its family and familyTestType): it ends with ERROR`, `Test 385 ended with ERROR in the
   queue`; 385 `ERROR`, `The agent of test setup 1 refused the test: The test type "UI 478 sweep" has no family: ...`,
   no start. 367 was sent 27 ms later, then 375; both `SUCCESS`.
9. **A second Supervisor container**: `docker run -d --name svt-supervisor-standby-487 --stop-timeout 30 --network
   svt-network--local -p 127.0.0.1:7713:7698 -e SVT_SUPERVISOR_KAFKA_BROKER=kafka:9084 -e APP_VERSION=standby-487
   svt-supervisor:local`: `Another Supervisor instance is active: this one waits`, both agents seen, `healthy`; `state`
   was still answered by the first (`Supervisor local, ...`). `run --tests 314,357,305,358,366 --user 2` (a slow sweep
   first on each setup; started at 18:15:10.80), then `docker stop svt.supervisor` at once (5.9 s). The standby one:
   `This instance is the Supervisor now` (18:15:20); `watch`: `Supervisor standby-487, started at
   2026-12-13T18:14:54.972Z`, `#1 ... | setup 1 running test 314 | setup 2 running test 305`, `#2  queue: 3 waiting`.
   314 and 305 ended at 18:15:29.88; it sent 358/357, then 366; all five `SUCCESS`, one `StartTest` each. Then `docker
   start svt.supervisor` (it waited as standby), `docker stop svt-supervisor-standby-487` and `docker rm`: the service
   `This instance is the Supervisor now` again (18:16:10).
10. **Refusals of the script**: `run --tests 259,999999 --user 2`: `test 259 (setup 1): refused: Test 259 has ended
    (SUCCESS): a test runs once; create a new test to run it again`, `test 999999 (no setup): refused: Test 999999 is not
    in the database: check the id of the test`, exit 1; `run --tests 376` (no user): `RunTestsReply: Unauthorized (401):
    RunTests needs a user: send the header svt_userId`, exit 1; `cancel --tests 260 --user 2 --json`: the reply with
    `refused`, `Test 260 is not in the queue: nothing to cancel`, exit 1. No Supervisor: `state --timeout 5` `No reply to
    GetState within 5 s: no Supervisor answers on localhost:9085 now. ...`, exit 1; another broker: `The broker
    localhost:9999 does not answer (...)`, exit 1; `run --tests 1,1`: `--tests names test 1 twice: name each test once`,
    exit 2.
11. Over the whole run: 31 `StartTest`s, one per test, 1 `AbortTest`; no `423` in the logs of the agents.
12. At the end: the service `svt-supervisor` (container `svt.supervisor`, image `svt-supervisor:local` of this branch)
    runs on the stack with the DB agent and the two agents, one instance; the watchers were stopped.

Not looked at: the Kafka UI. Not run: the workflows (only CI on GitHub runs them: the broker service and `--network host`
of `docker-build`, the GHA cache, the push to `ghcr.io` of the new package `svt-supervisor`, the deploy jobs on the
self-hosted runner, `RELEASE_PAT` of the release); they parse as YAML, and the step of the health check ran here.

### Open point for the owner

- **Should a result that ends with "The state of the setup is unknown: a person must look at it" hold the queue of its
  setup?** Today it does not: the agent records the finish (its tool crashed or hung, or the agent was killed during the
  test), its next state shows the setup free, and the Supervisor starts the next waiting test of that setup within a
  moment (`SVTSupervisor/src` has no case for it; #471, "What the Supervisor does for one setup", step 4). The agent's
  page said "the person who starts the next test must know that the setup is in order", and with the queue nobody
  starts it by hand. For the Dummy setup it does no harm; for a real family the next test would run on instruments in an
  unknown state. The pages now say how a person looks at the setup first: cancel the waiting tests of that setup, or
  stop the Supervisor (`docs/runtime-and-deployment.md`, "When a queue waits"; `Documentation/flows/run-svt-test.md`,
  "Pitfalls"). A hold would need a way to clear it (a message, or a new state of the agent) and is a change of the
  Supervisor's code and contract: not in #487 (the review of #487, SHOULD-2; the orchestrator raises it with the owner).

### For #488 (Q5) and later

- **The Supervisor of the stack is the compose service** `svt-supervisor` of `svt-471-stack` (container `svt.supervisor`,
  health on <http://127.0.0.1:7703/health>), built from `487-supervisor-image`; `src/` is that of `879133e`. Rebuild it
  from your worktree with `STACK_COMPOSE=<worktree>/Dev/docker-compose.swtsw.yml`, `$DC up -d --build svt-supervisor`.
  Do not start a second one with `npm start` on the dev broker unless you want a standby one.
- **Queue tests for a run by hand** with `node scripts/supervisor.mjs run --tests <ids> --user 2` from `SVTSupervisor/`
  (`npm ci` first), and follow them with `watch`. The tests 259 to 385 are used; new ones with `seed-dummy.mjs
  --create-test` (PENDING tests of the other configurations of the seed are left: do not queue them).
- **#488: create the three topics of the Supervisor at the start of the BFF** (the note of #485 stays): the service
  creates them at its start, but a BFF that starts first and reads `svt.supervisor.state` would make the broker create
  it with its defaults. **Done in #488.**
- The image, the service and the workflows need nothing from the UI tickets; the BFF talks to the Supervisor only over
  Kafka.

### For the UI (#488 to #491), added by #487

- **The texts of `hold.reason` and what a person does** for each are in `docs/runtime-and-deployment.md`, "When a queue
  waits": the UI can show the reason as it is and the hint of that table; in every case "cancel the first test" lets the
  next one start.
- **A restart or a hand-over** shows a new `supervisor.startedAt`; its first event has `db.reachable: false` and
  `lastError: null` (before the first read), and after a restart the setups `waiting` with `No agent of test setup <m>
  was seen since the Supervisor started` for up to 5 s. Show them as they are (a moment), not as an error.
- **Until Q7, a test that the UI starts directly** while its setup has waiting tests runs: the setup shows `running`
  with that test, and the queue goes on after it. Nothing to guard in the UI.
- The Supervisor of the dev server runs only when its profile is on (`COMPOSE_PROFILES=test-processing`): a UI without
  a Supervisor gets no state event, and its `RunTests` no reply. The BFF (#488) and the UI should say that no Supervisor
  answers, rather than wait. **Done for the BFF in #488**: `run` and `cancel` answer `503 The Supervisor does not run:
  tests cannot be queued or cancelled now` at once after 15 s without a state, `GET /api/supervisor/state` says
  `online: false`, and the stream sends one event `supervisor` with `online: false`; the UI is #490. **Done in #490**:
  the mark "The Supervisor does not run" next to the lists, and the `503` of the BFF as the notice of Run and Cancel.

### Checks of #487 (Linux; Windows not checked)

`SVTSupervisor`: `npm run pre-pull-request` 27 files, 278 passed (251 before; 27 new specs of the script); `npx tsc -p
tsconfig.spec.json --noEmit` clean; `SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e` (under the e2e lock) 3 files, 18 passed;
`docker build -f SVTSupervisor/Dockerfile -t svt-supervisor .` built, and a container of it answered `/health`. The
three workflows parse as YAML (`yaml` of the UI and PyYAML). `git diff --stat 471-svt-supervisor`: nothing under
`SVTSupervisor/src`, `TestProcessingAgent/`, `WPAgentNext/`, `DbAgentNext/`, `UI/`.

### Fixes after the review of #487

The review (0 MUST, 2 SHOULD, 6 NIT) found no fault of the image, the services or the script. What changed:

- **SHOULD-1**: the step "A container of the image answers /health" of `supervisor.yml` fails unless `docker stop -t 30`
  ends with the exit code 0, and prints the time of the stop. Run again on the e2e broker under the lock: the image of
  the branch passed (exit code 0, the stop took 10.15 s); an image built `FROM` it with `CMD ["sh", "-c", "trap \"\"
  TERM; node main.js"]` (a process that ignores SIGTERM) failed the step (exit code 137 after 30.2 s), as it should.
- **SHOULD-2**: the pages say that the queue goes on after a test that ends with "the state of the setup is unknown",
  and how a person looks at the setup first (cancel the waiting tests of that setup, or stop the Supervisor):
  `Documentation/flows/run-svt-test.md` ("Pitfalls"), `docs/runtime-and-deployment.md` (step 3 and "When a queue
  waits"). The design question is in "Open point for the owner" above. No code changed.
- **NIT-1** (the runtime stage keeps npm, yarn and corepack): no change, as the other images of the repository; a later
  change for all images.
- **NIT-2**: one statement of the time of a stop ("5 to 10 s, more with requests in flight", with the measured values on
  the runtime page) in `SVTSupervisor/Dockerfile` (a comment), `Dev/docker-compose.swtsw.yml` (a comment) and
  `docs/runtime-and-deployment.md`.
- **NIT-3**: `Environment/README.md`, switching the Supervisor off: the agents' containers must be removed too, and the
  Supervisor cannot be switched off alone while the agents stay on (one profile).
- **NIT-4**: `Environment/README.md`: a missing version line stops a compose command with the compose file of `master`,
  not the server's own copy nor the systemd unit (`deploy-service.sh` copies the file and adds the line in one run).
- **NIT-5**: `Documentation/system-overview.md`, Known gaps: the Supervisor checks the user too, and a queued test records
  who queued it.
- **NIT-6**: `Documentation/flows/run-svt-test.md`, Check: the notice of **Run** belongs to the direct start; the row
  "Running", the column "Agent" and the filter to both ways.

Checks after the fixes (Linux; Windows not checked): `SVTSupervisor` `npm run pre-pull-request` 27 files, 278 passed; the
three workflows parse as YAML; the step of the health check as above. `src/` and `test-e2e/` did not change, so the e2e
did not run again. The `Dockerfile` changed (a comment only), so the service of the stack was rebuilt from this worktree
(`$DC up -d --build svt-supervisor`, 18:44:32): compose recreated the container, its `main.js` and its packages are the
same as before (`sha256sum`), it is `healthy` and the Supervisor again (`This instance is the Supervisor now`), with
nothing waiting.

## #488 (Q5): UI :: BFF :: Supervisor Module (Requests and State Stream)

### What #488 built

- **The module** `UI/apps/epic-measure-api/src/modules/supervisor/`, built like `test-processing`:
  `EpicSupervisorController` (`GET /supervisor/state`, `POST /supervisor/tests/run`, `POST /supervisor/tests/cancel`, no
  `@EpicRoles`), `EpicSupervisorService` (the waits, "online", the items), `EpicSupervisorKafkaService` (one
  `ClientKafka`, client id and group `epic-ui.supervisor`, so the group `epic-ui.supervisor-client`; replies on
  `svt.supervisor.request.reply`; `sendEpicKafkaRequest` with the rxjs `timeout`), `EpicSupervisorStateService` (the
  kafkajs consumer of `svt.supervisor.state` in the group `epic-ui.supervisor-state.<8 hex>`, new at every start, from
  the end, the one kept state, and `stream()`), `models/` (settings, texts, the status table, the read of the items, the
  pipe of the body), `testing/` (a state, a setup, an item, a reply). `AppModule` imports it, and so does
  `EpicTestProcessingModule` (the module exports `EpicSupervisorStateService`).
- **The settings** (`EPIC_SUPERVISOR_SETTINGS`, token `EpicSupervisorSvc.SETTINGS`): `readWaitMs` 3000, `runWaitMs`
  15000, `cancelWaitMs` 30000, `onlineMs` 15000, `consumerRetryMs` 5000.
- **The stream**: `EpicTestProcessingService.events()` merges `EpicSupervisorStateService.stream()` as events of the type
  `supervisor` (`EPIC_SUPERVISOR_EVENT`) after the first events of the setups. Nothing else of `test-processing` changed
  (its routes, its texts, the events of the setups, the ping).
- **The topics**: `EPIC_MEASURE_API_KAFKA_TOPICS` (and `E2E_KAFKA_TOPICS` of the e2e harness) has the three topics of
  `SvtSupervisorKafka.TopicName` with `SvtSupervisorKafka.TOPIC_SETTINGS`.
- **The types** (`Shared/svt-ts-types/main/src/supervisor/`): `requests/` `EpicSupervisorTestsRequest`; `responses/`
  `EpicSupervisorStateReceived`, `EpicSupervisorTestsResult`, `EPIC_SUPERVISOR_EVENT = 'supervisor'`, as the ticket
  wrote them. **The DTOs** (`UI/libs/epic/entities/src/supervisor/`): `EpicSupervisorTestsRequestDto` (the validation),
  `EpicSupervisorStateReceivedDto`, `EpicSupervisorTestsResultDto` and `EpicSupervisorTestResultDto` (Swagger).
- **The specs**: unit specs of the models, the pipe, the state service, the service, the controller, the stream of
  `test-processing` and the topics; the e2e spec `UI/apps/epic-measure-api/test-e2e/supervisor/` with `E2eFakeSupervisor`
  in the spec; the three routes in `routes.e2e-spec.ts`; `TestSetup.close()` stops the new consumer too.
- **The docs**: `UI/docs/ARCHITECTURE.md` §13 "The Supervisor" (new), "The stream" of §12, and the lines of §1, §4 and
  §5 that list the services and modules of the BFF; `UI/CLAUDE.md` (the intro, a flow line, a gotcha line);
  `UI/docs/RECIPES.md` (next to recipe 7); `UI/apps/epic-measure-api/test-e2e/README.md`.

### What #488 did differently from its text, and why

- **The body is checked by a pipe of the route** (`EpicSupervisorTestsBodyPipe`, a `ValidationPipe` with
  `expectedType: EpicSupervisorTestsRequestDto`, `whitelist`, `forbidNonWhitelisted`, `stopAtFirstError`), and the body
  param is typed with the plain type `EpicSupervisorTestsRequest`. The ticket asks for a `400` on another key; the
  global `ValidationPipe` has `whitelist` without `forbidNonWhitelisted` (the open finding E2E-8 of the e2e README) and
  would drop the key in silence before a pipe of the route saw it; it leaves a param whose metatype is `Object` as it
  came. The `400` is the usual list of the `ValidationPipe`: `testIds must be a list of 1 to 100 different test ids,
  each an integer from 1 to 2147483647` (one text for every fault of `testIds`), `property <key> should not exist`. The
  member keeps the value of the JSON (`TransformKeepPlainValue`): `["4"]` is a `400`, as the Supervisor would answer.
- **The read of a state of the Supervisor** checks what the rule of the contract reads: an integer `seq`, a `sentAt` and
  a `supervisor.startedAt` that `Date.parse` reads. The rest is passed on as it came. A run is known by the time of
  `startedAt` (two texts of the same time are one run).
- **The rule of the kept state** is the contract's (progress.md wins over the ticket, which named only "the same run, a
  lower `seq`"): the same run, a lower `seq` or the same `seq` with an earlier `sentAt` (a reply of `GetState`, as in
  `test-processing`); a later run always wins; an earlier run is dropped while the kept run is online (a state of it in
  the last 15 s), and taken after that.
- **The items of `run` and `cancel`** are passed on as the same array of the same objects; the BFF checks only that it
  can read them (a list of objects with a number `testId` and a text `outcome`), else `500 The Supervisor sent a reply
  that the BFF cannot read`. It does not check that there is one item per id.
- **Two texts of the BFF that the ticket does not name**: `The Supervisor sent a reply that the BFF cannot read` (500)
  and `The Supervisor answered <status>` (a refusal with an empty message).
- **Docs beyond the list of the ticket**, each a fact that the change made wrong: `UI/docs/ARCHITECTURE.md` §1, §4 and
  §5 (the services and modules of the BFF), the intro of `UI/CLAUDE.md` ("three kinds of services"),
  `Shared/svt-ts-types/main/README.md` (the types of `supervisor/`), `Documentation/system-overview.md` (the diagram,
  fact 3, the row of the BFF, the two topics of the Supervisor, "Known gaps": "the BFF does not talk to it yet").
- **Not changed although now stale**: `SVTSupervisor/docs/runtime-and-deployment.md` says "the BFF does not read the
  state of the Supervisor until #488 (Q5)" (about line 27). This ticket may change nothing under `SVTSupervisor/` but
  this page: #490 corrects it (`SVTSupervisor/README.md`, "The UI does not use it yet (#488 to #491)", stays true for
  the pages until #490). **Done in #490** (both pages).

### For the UI (#489 to #491), added by #488

- **The routes** (`UI/docs/ARCHITECTURE.md` §13): `GET /api/supervisor/state` → `EpicSupervisorStateReceived`
  `{ online, receivedAt, state }` (answers within 3 s when no Supervisor runs: it waits for `GetState`);
  `POST /api/supervisor/tests/run` and `.../cancel` with `{ testIds }` → `200 { items }` (`EpicSupervisorTestsResult`),
  one item per id in the order of the request, passed on as the Supervisor gave them: show each item's `outcome` and
  `message` ("For the UI" of #486). No `@EpicRoles`: a person without the role `User` gets `403` with the Supervisor's
  text (`Unauthorized` of the Supervisor is `403` too).
- **The `503`s** of `run` and `cancel`: `The Supervisor does not run: tests cannot be queued or cancelled now` (at once,
  nothing was sent: no state of the Supervisor in the last 15 s) and `The Supervisor does not answer` (after 15 s for
  `run`, 30 s for `cancel`: **the request may have been served or not**; read the tests again, as for the `503` of the
  DB agent). Other refusals of the whole request come with the Supervisor's text and its code.
- **The `400`s of the body** are the list of the `ValidationPipe` (`message` is an array): `testIds must be a list of 1
  to 100 different test ids, each an integer from 1 to 2147483647`, `property <key> should not exist`. A page should
  send 1 to 100 different ids and nothing else; more than 100 tests at once are several requests.
- **The stream**: the state of the Supervisor is the named event `supervisor` (`EPIC_SUPERVISOR_EVENT` of
  `svt-ts-types`) of `GET /api/test-processing/events`; its data is an `EpicSupervisorStateReceived`. An `EventSource`
  needs `addEventListener('supervisor', ...)`: `onmessage` does not see it, so the events client of #479
  (`EpicTestProcessingEventsClient`, which passes the states of the setups and counts `ping`) gets nothing new until
  #490/#491 add the listener. The event comes every 5 s while the Supervisor runs, so it is a sign of life of the
  stream too. After a reconnect (the client closes the stream while the tab is hidden) the first events are again the
  states of the setups, then the kept state of the Supervisor, when the BFF has one.
- **Online**: `online` is true while a state of the Supervisor came within 15 s; `state` stays (with `online: false`)
  after it went away, and is `null` only when the BFF never saw a Supervisor since its start. A new run (a restart, a
  standby that took over) shows a new `state.supervisor.startedAt` and `seq` from 1. The BFF keeps the newest by the rule
  of the contract, so a page can take each event as the newest: a run that started later wins at once and the last event
  of the stopping instance is dropped; in the rare case of a standby that started earlier than the stopping instance,
  the BFF keeps the last event of the stopping one for up to 15 s and then takes the earlier run (`UI/docs/ARCHITECTURE.md`
  §13, "The state events"). A pretend Supervisor of the mock mode has one run, so it needs no rule.
- **Mock mode** (#490): the pretend Supervisor in the browser gives the same shapes (`EpicSupervisorStateReceived`, the
  event `supervisor`, `{ items }`) and the same `503` texts.
- `POST /api/test-processing/tests/:testId/start` is unchanged (#490 ends it); `abort` stays (D17).

### The run by hand of #488 (the shared stack, dev broker `localhost:9085`)

Running when it began: the DB agent, the two Dummy agents and the service `svt-supervisor` (`svt.supervisor`, run
started 18:44:35Z) of `svt-471-stack`. The BFF and the Angular app of this worktree with `npm run start` in `UI/`; curl
logged in as `operator.local` (user 2, role `User`) with the session cookie in a file of the run (deleted at the end).
A small reader of the stream (`curl -sN ... | node <a script that prints one line per event>`, not committed) wrote the
summaries below. Times are UTC.

1. **The start**: `Mapped {/api/supervisor/state, GET}`, `.../tests/run`, `.../tests/cancel`; the client group
   `epic-ui.supervisor-client` joined with `svt.supervisor.request.reply` assigned; `API is running` (19:13:28). The
   three topics were on the dev broker already (no `Created topic`).
2. **`GET /api/supervisor/state`** (19:13:36): `200`, `online: true`, `receivedAt` 19:13:33.540, the whole document
   (`seq` 350, `version` `local`, both setups `idle`), in 3 ms (no `GetState`: the kept state was fresh).
3. **`curl -N -b <cookie> http://localhost:7373/api/test-processing/events`** for 16 s (19:13:39.6 to 19:13:55.6): the
   two states of the setups (no `event:` line), then `event: supervisor` with the kept state (`seq` 351), then at
   19:13:43.540, 48.540, 53.540 one `event: supervisor` each (`seq` 352, 353, 354), between the states of the setups
   (19:13:39.4/39.9, 44.4/44.9, 49.4/49.9, 54.4/54.9) and an `event: ping` (19:13:54.068). The lines of the setups are
   as before.
4. **New tests**: `node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2` from `TestProcessingAgent/`, 4
   times: tests 386 to 457. Queued were only "Sweep 10 to 100 V" and "Self check".
5. **`POST /api/supervisor/tests/run {"testIds":[386,395,394,403]}`** (19:14:22.485): `200` in 19 ms, four items
   `queued` (setups 1, 2, 1, 2, `message: null`). The stream: 22.512 `waiting=4 | 1:starting t=386 w=2 next=386,394 |
   2:starting t=395 w=2 next=395,403`, then `running`, `w=1 next=394` / `next=403`; 26.402 setup 1 `idle w=1`, 26.410
   `starting t=394`, ..., 26.439 `waiting=0`, 26.911 both `idle`. All four `SUCCESS`; the Supervisor's log: `RunTests →
   Success ... user=2`.
6. **A waiting test cancelled, and refused items**: `run [404,422,412]` (setup 1: sweep, sweep, self check; 19:14:39.5):
   three `queued`; the stream `1:running t=404 w=2 next=412,422`. `cancel [412,386]` at 19:14:40.6: `200`, `{ testId:
   412, outcome: "cancelled", testSetupId: 1, message: null }` and `{ testId: 386, outcome: "refused", testSetupId: 1,
   message: "Test 386 has ended already (SUCCESS)" }`; the stream `w=1 next=422`. `run [386,999999]`: `refused`, `Test
   386 has ended (SUCCESS): a test runs once; create a new test to run it again` and `refused`, `testSetupId: null`,
   `Test 999999 is not in the database: check the id of the test`, as the Supervisor sent them. 422 then ran.
7. **`400` and `401`** (19:14:55): `run {"testIds":[]}`, `{"testIds":["430"]}`, `cancel {"testIds":[430,430]}`: `400`
   `["testIds must be a list of 1 to 100 different test ids, each an integer from 1 to 2147483647"]`; `run
   {"testIds":[430],"force":true}`: `400` `["property force should not exist"]`; without the cookie `run`, `cancel`,
   `GET .../state` and the stream: `401 {"message":"Unauthorized","statusCode":401}`. The Supervisor's log has no request
   of them (only the four requests of items 5 and 6).
8. **The routes of `test-processing`**: `GET .../setups` and `GET .../setups/1/state` `200` as before; `POST
   .../tests/430/start` (a self check, setup 1) `200 { testId: 430, testSetupId: 1, acceptedAt }`, `SUCCESS`; `POST
   .../tests/413/start` (a sweep, setup 2), then `.../413/abort` 1 s later: `200 { phase: "aborting" }`, 413 `CANCELLED`
   (`VoltageSweep CANCELLED: after step 4 of 19`).
9. **No Supervisor**: `docker stop svt.supervisor` at 19:15:18.2 (6.5 s); its last event (`seq` 397) reached the
   stream at 19:15:20.757. At once (19:15:24.5): `GET .../state` `online: true` (the state of 4 s before); `run [421]`
   `503 The Supervisor does not answer` after 15.0 s. At 19:15:35.757 (15 s after the last state) one `event:
   supervisor online=false seq=397`; no other event `supervisor` came while it was stopped (the setups and the pings
   went on). At 19:15:43: `GET .../state` `200 { online: false, receivedAt: 19:15:20.756, state: <seq 397> }` in 3.0 s
   (the `GetState` had no answer); `run [421]` and `cancel [421]` `503 The Supervisor does not run: tests cannot be
   queued or cancelled now` in 2 ms.
10. **A BFF started while no Supervisor runs**: `npm run start` stopped and started again (19:16:32); `API is running`
    at 19:16:58. `GET .../state` `200 {"online":false,"receivedAt":null,"state":null}` in 3.0 s; `run [421]` `503 The
    Supervisor does not run: ...` at once; a new stream gave the states of the setups and no event `supervisor`.
11. **The Supervisor back**: `docker start svt.supervisor` at 19:17:14.8: the stream `19:17:18.136 event: supervisor
    online=true seq=1 run=2026-12-13T19:17:15.082Z` (no setups yet), `seq=2` with setup 1, `seq=3` with both, then every
    5 s; `/health` `ok`. Test 421 (the `RunTests` sent while no Supervisor ran) stayed `PENDING` without `queuedAt`: the
    new instance did not run the old request. `run [421,439,431]` (all three of setup 2): `queued`, and the stream showed
    `2:starting t=421 w=3 next=421,431,439` ... `waiting=0`, all three `SUCCESS`.
12. **The dev proxy**: `curl -N` of `http://localhost:7755/api/test-processing/events` (the proxy of the Angular dev
    server) for 12 s: the states of the setups, the kept state of the Supervisor, then `event: supervisor` at 33.115,
    38.115, 43.115, as they came.
13. **The pages of #479** (the built-in browser, `http://localhost:7755/app`, as `operator.local`; the session was the
    cookie of the curl log-in, removed from the browser at the end): `/svt-tests` lists the tests with Run and Abort;
    **Run** of test 440 (a sweep, setup 1): the notice `Test 440 started on test setup 1`, the status cell `Running 21 %`,
    then `Completed`, `VoltageSweep SUCCESS: 19 of 19 points`. The list of the test setups: the column "Agent" `Ready:
    Dummy` for 1 and 2, `No agent` for 3; the page of setup 1: the panel of the agent with its tool and the last test 440
    `SUCCESS`. The console had no error but a `401` of the log-in page before the session was set.
14. At the end the BFF, the Angular app and the readers were stopped; `svt.supervisor` (run started 19:17:15Z), the DB
    agent and the two Dummy agents run on.

Not looked at: the Kafka UI; the nginx of the image (no change: the route of #477).

### Checks of #488 (Linux; Windows not checked)

From the worktree, after `npm ci` in `UI/`, `DbAgentNext/`, `WPAgentNext/`, `TestProcessingAgent/`, `SVTSupervisor/`:
`UI` `npm run pre-pull-request` (with `lint:shared`) 97 files, 1166 passed (1039 before); `rm -rf .nx && npm run
build::all && npm run build::db-agent` built; `npm run e2e::api` (under the e2e lock) 17 files, 384 passed and 2
expected fail (354 and 2 before; 30 new in `test-e2e/supervisor/`). The shared types: `DbAgentNext` 95 passed, 3
skipped; `WPAgentNext` 620 passed; `TestProcessingAgent` 323 passed; `SVTSupervisor` 27 files, 278 passed. `git diff
--stat 471-svt-supervisor`: nothing under `UI/apps/epic-measure-ui/`, `UI/libs/epic-ui/`, the module `wp-agent`,
`UI/docker/`, `TestProcessingAgent/`, `DbAgentNext/`, `WPAgentNext/`; under `SVTSupervisor/` this page only.

### Fixes after the review of #488

The review (0 MUST, 0 SHOULD, 5 NIT) confirmed the named event (the events of the setups and the ping unchanged), the
items passed on as they are and `Unauthorized` as 403. What changed (`3562cc6`):

- **NIT-1**: `UI/docs/ARCHITECTURE.md` §13, "When the Supervisor is away", and "For the UI" above: the first event of a
  new run is taken at once only when that run started later than the stopping one; in the rare case of the contract (a
  standby that started earlier) the last event of the stopping instance stays for up to 15 s.
- **NIT-2**: §12, "The first events": when the BFF knows no setup, the kept state of the Supervisor can come first.
- **NIT-3**: the 400 cases of the e2e run while the (fake) Supervisor is online and answers, so an empty `fake.seen`
  means that nothing was sent.
- **NIT-4**: the e2e tests of the stream and of the rule of the runs send one event at a time and wait until the BFF
  keeps it (`sendKept`), instead of counting on the BFF to take it within 500 ms.
- **NIT-5**: the Swagger text of `receivedAt`: "When the BFF received the kept state".

Checks after the fixes (Linux; Windows not checked): `UI` `npm run pre-pull-request` 97 files, 1166 passed;
`test-e2e/supervisor` alone, three times under the lock, 30 passed each time; `npm run e2e::api` 17 files, 384 passed and
2 expected fail.

## #489 (Q6): UI :: SVT Tests :: Status Queued and the Queue of a Setup

### What #489 built

- **The status rule** (`UI/libs/epic/entities/src/svt-tests/models/epic-svt-test-status.models.ts`): `EpicSvtTestStatus.Queued`
  (between Pending and Running); `resolveEpicSvtTestState` and `resolveEpicSvtTestStatus` take `queuedAt` as a third,
  required parameter (result, else `RUNNING` with a start, else `QUEUED` with `queuedAt`, else `PENDING`);
  `EPIC_SVT_TEST_STATUS_OF_STATE` maps `QUEUED` to Queued, so the filter Pending is `PENDING` alone and Queued is
  `QUEUED`. Callers: the BFF's `resolveEntity`, the mock DB agent (`stateOf`), and the copy of the rule in the UI mock
  (`resolveMockEpicSvtTestStatus`).
- **The route** `GET /api/svt-tests/queue` (module `svt-test`, declared before `/:id`): query `EpicSvtTestQueueListQuery`
  (`testSetupIds`) and `EpicApiPager`, DTO `EpicSvtTestQueueGetAllParamsDto` (paired in the contract checks); answer
  `EpicSvtTestQueuePage` = `EpicApiPageResponse<EpicSvtTestQueueItem>` (new type in
  `responses/epic-svt-test-queue.models.ts`), DTOs `EpicSvtTestQueueDto`, `EpicSvtTestQueueItemDto`;
  `EpicSvtTestsService.getQueue` sends `GetSvtTestQueue` with `sendEpicDbAgentRequest` and builds each test with
  `resolveEntity`. No role limit.
- **The browser**: `EpicSvtTestsApiClient.fetchQueue(testSetupId, pager)` and its mock twin; the lists of tests have
  "Queued At" and "Queued By" after "Created By"; the status label of Queued; `EpicSvtTestsLive.isOpen` counts Queued;
  the tile "Not Finished" counts Pending, Queued and Running (`<n> pending, <n> queued, <n> running`).
- **The card "Queue"** (`epic-ui/shared/svt-tests`): the component `epic-svt-test-setup-queue` (inputs `queue`,
  `loading`, `error`; output `refresh$`), its rules `EpicSvtTestSetupQueue` (`LIMIT` 50, `viewOf`, the texts), and the
  page-scoped `EpicSvtTestSetupQueueDataSource` (a `SimpleDataSource`: `show(testSetupId)`, `refresh()`, the newest
  read wins) in the `providers` of the details page of a test setup, under the panel of the agent.
- **The mocks**: the mock DB agent queues 4 generated tests (`QUEUED_TESTS_COUNT`, next to `PENDING_TESTS_COUNT`) and
  serves `GetSvtTestQueue` (order, `testSetupIds`, pager, `totalCount`, `BadRequest` `Error: <key> is not an allowed
  filter.` for another key, as the DB agent); the UI mock has the same 4 queued tests and `fetchQueue`.
- **Tests**: the specs of the rule (every row, both ways), the DTO of the query, the client, the UI mock, the mock DB
  agent, the grid (colour, filter offer, the two columns), the live rules of a queued row, the tiles, the card and its
  data source; the BFF e2e blocks "The status Queued (#489)" and "GET /api/svt-tests/queue (#489)", and the route in
  `routes.e2e-spec.ts`.
- **Docs**: `UI/docs/ARCHITECTURE.md` §3 ("The status of a test" rewritten, "The queue of a test setup" new) and two
  lines of §12; `Documentation/glossary.md` ("Test status"), `Documentation/flows/run-svt-test.md` (the table of the
  statuses, Check, What is missing).

### What #489 did differently from its text, and why

- **The colour of Queued** is `DEFAULT_SYSTEM_COLORS.QUALITATIVE_4` (`#2a29cc`, an indigo) on `QUALITATIVE_PAIRED_7`
  (`#bfbff0`, lavender): no other status uses either, it is not the neutral grey of Pending, and it is not the sky blue
  of Running (`INFO_400` on `INFO_50`); contrast about 5.2:1. `PRIMARY_*` was too close to Running.
- **The names of the types**: the query is `EpicSvtTestQueueListQuery` (the rule of `UI/CLAUDE.md`: a list filter ends
  in `ListQuery`), and the reply is a type of its own, `EpicSvtTestQueuePage`.
- **The query**: `testSetupIds` takes integers from 1 to 2147483647 (a larger id would reach PostgreSQL as an `integer`
  and be a 500); `limit` and `offset` are checked as those of the list of the tests (`@IsNumber`, `limit` at most
  10 000, 40 and 0 by default), so a negative or broken pager is the 400 of the DB agent, as for the list.
- **"Empty for a test that was never queued"** is a dash `-` in both columns, as in the other columns of a date or a
  user of the lists ("Started At", "Created By").
- **A queued row has neither Run nor Abort**: `canRun` stays "Pending only" and `canAbort` "Running only" (the ticket);
  so until #490 the list offers nothing for a waiting test (an agent that shows it running enables Abort).
- **The mock queued tests come before the running ones** (mock DB agent 1993 to 1996; UI mock 1997 to 2000), so that
  the ids of the pending and running tests that the pretend agents and their specs use stay. They are on the setups 1,
  2, 1, 2, in two requests; the two newer tests were queued first, so the queue of a setup is not the order of the ids
  (setup 1 of the UI mock: 1999, then 1997). Users: `Mock User` (the first request) and `Mock Expert`.
- **The card** has texts beyond the ticket: `Reading the queue…` before the first answer, and `The queue could not be
  read: <text of the BFF>` after a read that failed (the last page stays). Refresh is a stroked button with an icon and
  the text, off while a read is on its way. The device is a link to its page. The page also reads again when it shows
  another setup, and does not show the queue of the setup before meanwhile.
- **The e2e queues tests with `QueueSvtTests`** through the BFF's own client of the DB agent, in a request context with
  the user (no SQL); the README of the e2e says how. The block "A queued test (#484)" became "The status Queued (#489)".
- **Docs beyond the ticket's list**, each a fact that the change made wrong: `Documentation/domain-model.md` §5.2 (a
  queued test "is Pending too"), `Documentation/system-overview.md` ("Known gaps"), `UI/docs/ARCHITECTURE.md` §12 (the
  status cell, the mock mode), `UI/apps/epic-measure-api/test-e2e/README.md` (how a spec sends a message that no route
  sends).
- The code matched the ticket otherwise (the files, `resolveTestStatus` and `fulfilsFilter` of the mocks, the panel of
  the agent).

### For the UI (#490, #491), added by #489

- **A queued test in the list** shows "Queued" (indigo) with "Queued At" and "Queued By"; an agent that shows it in
  `current` makes the row "Running 37 %" at once (seen on the stack, item 6 below); a `last` gives its result. Run is
  off for it and Abort too: **#490** adds Cancel of a waiting test (`CancelTests`) and makes Run queue a Pending test.
- **The queue of a setup**: `fetchQueue(testSetupId, { limit, offset })` (`GET /api/svt-tests/queue?testSetupIds=<id>`).
  The card is `epic-svt-test-setup-queue` with the inputs `queue`, `loading`, `error` and the output `refresh$`; the
  page reads through `EpicSvtTestSetupQueueDataSource` (`refresh()`). **#491** can call `refresh()` when the event
  `supervisor` shows a change of `waiting` or `next` of the setup, or put a live source in its place; the component
  reads nothing itself.
- **The mock mode**: the queued tests 1997 to 2000 (setups 1 and 2, whose pretend agents are online and free) wait
  because there is no pretend Supervisor; the pretend Supervisor of #490 would start them at once. **Done in #490**: it
  starts them when it starts (with its first use), and writes the queue with `recordQueued` and `recordFinishInQueue`. `EpicSvtTestsMockDb`
  has no write of the queue yet: a pretend `RunTests` sets `queuedAt`, `queuedByUserId`, `queuedByUserName` (and the
  status follows `resolveMockEpicSvtTestStatus` in `change`), a pretend `CancelTests` of a waiting test sets
  `CANCELLED`, `finishedAt` and `Cancelled in the queue by user <id>` with no start. `fetchQueue` of the mock finds the
  setup of a test through `EpicSvtTestSetupConfigsApiClient` (the mock of the configurations), as the pretend agents do.
- The mock DB agent serves `GetSvtTestQueue` only, not `QueueSvtTests` or `FinishQueuedSvtTests`. Since the review it
  refuses in `GetSvtTestQueue` and `GetAllSvtTests` what the DB agent refuses, with its texts (a bad pager, a `data` or
  `data.filter` that is no object, an unknown test state, see "Fixes after the review of #489"); a pretend Supervisor
  that sends them (#490) gets the same answers as from the DB agent.

### The run by hand of #489 (the shared stack, dev broker `localhost:9085`)

Running when it began: the DB agent, the two Dummy agents and the service `svt-supervisor` (run started 19:17:15Z) of
`svt-471-stack`. The BFF and the Angular app of this worktree with `npm run start` in `UI/` (`Mapped {/api/svt-tests/
queue, GET}`). curl logged in as `operator.local` (user 2, `User`; the password from the users file, not printed); the
session cookie of that log-in was set in the built-in browser with `document.cookie` (no password typed into a page) and
removed at the end; the cookie file was deleted. Times are UTC.

1. **Tests**: `node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2` from `TestProcessingAgent/`: tests 458
   to 475 (and later 476 to 493). Queued were only "Sweep 10 to 100 V" and "Self check"; one "Slow sweep" (459) for the
   Abort of item 5.
2. **A test that stays queued**: `docker stop svt.test-processing-agent-dummy-2` (20:05:11); `supervisor.mjs state` at
   20:05:29: `setup 2 (agent offline) idle`. `supervisor.mjs run --tests 475 --user 2` (20:05:35), then `run --tests 467
   --user 2` (20:05:39): both `queued`; `state`: `setup 2 (agent offline) waiting, 2 in the queue (475,467); held since
   20:05:39: The agent of test setup 2 sent no state since 2026-12-13T20:05:11.702Z`. curl: `GET /api/svt-tests?ids=467,475`
   both `Queued`, no start, `queuedAt` 20:05:38.919Z and 20:05:42.350Z, `queuedByUserId` 2, `Local Operator`;
   `?statuses=Queued` exactly 475 and 467; `?statuses=Pending&ids=467,475,458` only 458; `GET /api/svt-tests/queue?
   testSetupIds=2` `totalCount 2`, `[2, 475]`, `[2, 467]` (queuedAt before id); `?testSetupIds=1` empty;
   `?testSetupIds=x` 400 with the three texts of the DTO.
3. **Item 1 in the browser** (`/svt-tests`, after a load): 475 and 467 "Queued" in indigo, their Run and Abort off;
   "Queued At" `13.12.26 - 21:05:38` / `21:05:42` (the local time of the browser, UTC+1) and "Queued By" `Local Operator`
   after "Created By", dashes in the other rows; the filter "Status" offers Pending, Queued, Running, Completed,
   Failed, Cancelled; "Queued" (`GET /api/svt-tests?statuses=Queued`) listed 475 and 467 only; "Pending"
   (`?statuses=Pending`) listed 474 ... 468, 466 ..., without 475 and 467.
4. **Item 2**: the details page of setup 2: the panel `Offline since 13.12.26 - 21:05:11`, under it the card `Queue (2)`:
   `1  475  Asic 1  13.12.26 - 21:05:38  Local Operator`, `2  467  Asic 1  13.12.26 - 21:05:42  Local Operator` (the device
   links to `/app/asics/details/1`). Setup 1: `Queue (0)`, `No test waits for this test setup`.
   `docker start svt.test-processing-agent-dummy-2` at 20:07:14: the Supervisor's log `The agent of test setup 2 is
   online again`, `Test 475 is sent ...` (20:07:17), `Test 467 is sent ...` (20:07:18); `queue: 0 waiting` at 20:07:22.
   The card still showed `Queue (2)` (nothing live) until **Refresh**: `Queue (0)`, `No test waits for this test setup`;
   the panel showed the last test 467 `SUCCESS`. After a reload of `/svt-tests`: 475 "Completed" (`SelfCheck SUCCESS: Both
   instruments answer`), 467 "Completed" (`VoltageSweep SUCCESS: 19 of 19 points`), with "Queued At" and "Queued By"
   kept and their start and finish.
5. **Item 4, Run and Abort of #479** (search `458,459`): **Run** of 458 (Sweep 10 to 100 V, setup 1) at 20:07:54:
   `Running 5 %` ... `84 %`, then `Completed` at 20:07:58 without a reload. **Run** of 459 (Slow sweep): the notice `Test
   459 started on test setup 1`, `Running 5 %`; **Abort** asked `Abort test 459?`, Abort: `Running 42 %`, then at
   20:08:14 `Cancelled`, `VoltageSweep CANCELLED: after step 8 of 19`. Console: no error but the 401 of the log-in page
   before the session was set.
6. **A queued row while its agent comes back, without a reload**: agent 2 stopped again (20:10:16), `run --tests 485,493`
   (20:10:33, both `queued`); `/svt-tests` loaded: both "Queued". `docker start` at 20:10:57; the cells, read every 200
   ms: 20:11:01.3 485 `Running`, `Running 5 %` ... `84 %`, 20:11:05.1 `Completed`; 493 `Queued` until 20:11:05.3, then
   `Running`, `Running 50 %`, `Completed` at 20:11:05.7.
7. **Item 3, the mock mode** (`localStorage['epic.mockSettings'] = {"useMockData":true}` and the mock user `user` set in
   `localStorage['epic.mockAuth.login']`, so no password was typed; the BFF was not used): `/svt-tests`: 2005 to 2003
   Pending, 2002 and 2001 Running, 2000 to 1997 "Queued" in indigo, then ended tests; Run on for the Pending ones, off
   for the queued ones. "Queued At" / "Queued By": 2000 and 1999 `13.12.26 - 20:38:38` `Mock User`, 1998 and 1997
   `20:48:38` `Mock Expert`, dashes elsewhere. The filter "Queued": 2000, 1999, 1998, 1997 only; "Pending": 2005, 2004,
   2003, 5. The card of setup 1: `Queue (2)`, `1  1999  Chip 20  ...  Mock User`, `2  1997  ChipBlock 18  ...  Mock
   Expert`; setup 2: `1  2000  ChipBlock 1`, `2  1998  Asic 19` (Refresh off during the read, same answer); setup 3:
   `Queue (0)`, `No test waits for this test setup`. The page of chip block 1: test 2000 "Queued" and the tile `Not
   Finished 1`, `0 pending, 1 queued, 0 running`. (A reload makes the mock data again, with new times.) Both keys were
   removed at the end.
8. After this run, `EpicSvtTestSetupQueueDataSource.show` (the queue of another setup is not shown while the next one
   is read) and the check of `testSetupIds` in the mock DB agent were added; the page is made anew when it is opened from
   the list, so nothing that this run looked at changed; their unit specs cover them.
9. At the end: the session cookie removed from the browser (`/api/auth/me` 401), the viewport reset and the tab closed;
   `POST /api/auth/logout` of the curl session (204) and the cookie file deleted; the BFF, the Angular app and the nx
   daemon of the worktree stopped. `svt.test-processing-agent-dummy-2` runs again; the DB agent, the two agents and
   `svt.supervisor` run on.

Not looked at: the Kafka UI; the dev proxy beyond the pages (the pages used it); the nginx of the image (no change).

### Checks of #489 (Linux; Windows not checked)

From the worktree, after `npm ci` in `UI/`, `DbAgentNext/`, `WPAgentNext/`, `TestProcessingAgent/`, `SVTSupervisor/`:
`UI` `npm run pre-pull-request` (with `lint:shared`) 103 files, 1224 passed (1166 before); `rm -rf .nx && npm run
build::all && npm run build::db-agent` built; `npm run e2e::api` (under the e2e lock) 17 files, 394 passed and 2 expected
fail (384 and 2 before; run before the last small change of the page's data source and the mock DB agent, which the
BFF e2e does not touch). The shared types: `DbAgentNext` 16 files, 95 passed, 3 skipped; `WPAgentNext` 38 files, 620
passed; `TestProcessingAgent` 31 files, 323 passed; `SVTSupervisor` 27 files, 278 passed. `git diff --stat
471-svt-supervisor`: nothing under `DbAgentNext/`, `TestProcessingAgent/`, `WPAgentNext/`, the BFF modules
`test-processing`, `supervisor` and `wp-agent`; under `SVTSupervisor/` this page only. Run and Abort (`canRun`,
`canAbort`, the facade) did not change.

### Fixes after the review of #489

The review (0 MUST, 1 SHOULD, 4 NIT) found the status rule right in every copy and both ways. What changed:

- **SHOULD-1**: the mock DB agent refuses in `GetSvtTestQueue` what the DB agent refuses, in its order and with its
  texts: `data must be an object`, `data.filter must be an object`, `Error: <key> is not an allowed filter.`, a pager
  (`data.pager must be an object`; `data.pager: property <key> should not exist`, `<limit|offset> must not be less than
  0`, `<limit|offset> must be an integer number`, joined with `; ` in the order of class-validator, checked against the
  DTO of the DB agent with its class-validator), then `data.filter.testSetupIds must be a list of integers`. The same
  checks of `data`, `data.filter` and the pager serve `GetAllSvtTests` (`getAllReply`, which the controller of the mock
  calls now; a pager without `limit` or `offset` takes 20 and 0, as the DB agent). Specs: each row of the review's table
  and more.
- **NIT-1**: the UI mock's `fetchQueue` answers a setup id that the BFF refuses (no integer from 1 to 2147483647) with the
  400 of the BFF and the texts of its validation (an array, in the order of the DTO). Spec.
- **NIT-2**: the title of the spec "reads the start before the queue: a queued test that started is Running" (it does
  not check `queuedAt`; the e2e and the UI mock spec do).
- **NIT-3**: the e2e checks the key order of a test in the queue (the order of `GET /api/svt-tests/:id`, and the list of
  the keys).
- **NIT-4**: the mock DB agent's `GetAllSvtTests` refuses a value of `testStates` that is no test state (`Error:
  "<value>" is not a test state: PENDING, QUEUED, ...`) and a list that is no list of texts (`data.filter.testStates must
  be a list of strings`), as the DB agent. Spec.
- `UI/docs/ARCHITECTURE.md` §3 says what the two mocks refuse.

Checks after the fixes (Linux; Windows not checked): `UI` `npm run pre-pull-request` 103 files, 1246 passed; `rm -rf .nx
&& npm run build::db-agent` built; `npm run e2e::api` (under the e2e lock) 17 files, 394 passed and 2 expected fail.

## #490 (Q7): UI :: SVT Tests :: Run and Cancel through the Supervisor

### What #490 built

- **The client** `EpicSupervisorApiClient` (`UI/libs/epic-ui/api/main/src/supervisor/`): `fetchState()`, `runTests(testIds)`,
  `cancelTests(testIds)`. **No second stream** (D18): `EpicTestProcessingEventsClient` listens to the named event
  `supervisor` of its one `EventSource` and gives `{ kind: 'supervisor', received }` (`EpicTestProcessingEvents.
  parseSupervisorState` drops data that is no `EpicSupervisorStateReceived`); the event is a sign of life, its listener is
  removed with the `EventSource` (a hidden tab gives nothing).
- **`EpicTestProcessingFacade`** keeps `supervisor` (the last `EpicSupervisorStateReceived` of the stream, or of
  `GET /api/supervisor/state`), `supervisorKnown` and `supervisor$`. It reads the state next to each read of the setups:
  once when the stream opens (so that a page knows also a Supervisor that the BFF never saw: no event comes then), and
  every 5 s while the stream is not open; an answer does not undo an event that came while it was on its way. Its
  `start` is gone; `abort` stays (D17).
- **`EpicSupervisorFacade`** (`epic-ui/shared/svt-tests`, `services/`), provided in the four places that provide
  `EpicTestProcessingFacade` (the two pages of the test setups provide it and use no part of it yet): `online`, `known`,
  `down`, `setupById`, `placeByTestId`, `sending`, `run(testIds)`, `cancel(testIds)` with their notices, `testChanged$`.
  Its pure rules are `EpicSupervisorLive` (`models/`, with a spec).
- **The lists**: `EpicSvtTestsLive.View` has `places` and `setups`; the cell of a Queued test is `Queued (3)` with the
  tooltip `Place 3 in the queue of test setup <m> · The queue waits: <reason>`; Run (tooltip `Run: put the test into the
  queue of its test setup`) calls `run([id])`; the stop icon is Cancel (`stopKindOf`: a Queued test that no online agent
  shows) or Abort; `CellEventEvent.Cancel` and the output `cancel$` of both lists; the dialog `Cancel test <n>?`
  (`EpicSvtTestCancelDialogService`); the component `epic-supervisor-mark` next to "No live updates". The page
  `/svt-tests` and `epic-svt-dut-tests-container` merge both `testChanged$` into `rowReads`.
- **The mock mode**: the pretend Supervisor `EpicSupervisorMockSupervisor` and `EpicSupervisorApiClientMock`
  (`UI/libs/epic-ui/api/__mock__/src/supervisor/`), wired in `app.mock.providers.ts`; its state goes through
  `EpicTestProcessingEventsClientMock` as the event `supervisor`. `EpicSvtTestsMockDb.recordQueued` and
  `recordFinishInQueue` (the rules of `QueueSvtTests` and `FinishQueuedSvtTests`). The pretend agents: `start(testSetupId,
  testId, userId)` (only the pretend Supervisor calls it; the mock's own type `EpicTestProcessingMock.StartResult`),
  `hasAgent`, `stateOf`, `currentOf`, `agentStates`, `abortOn`; 503 for no tool of the family and for a tool that cannot
  run tests. Two more pending mock tests, 1995 (setup 1) and 1996 (setup 2).
- **Removed**: the route `POST /api/test-processing/tests/:testId/start` (controller, `EpicTestProcessingService.start`,
  `startWaitMs`, `EpicTestProcessingStartResultDto`, `EpicTestProcessingStartResult` of `svt-ts-types`, their specs and
  e2e cases, the line of `routes.e2e-spec.ts`), `startTest` of the browser's client and of its mock, `start` of the facade
  and its texts.
- **Docs**: `UI/docs/ARCHITECTURE.md` (§3, §12: the routes, the answers table with 503, the pages, the mock mode; §13: the
  intro and the new part "The pages", its tests), `UI/CLAUDE.md`, `UI/docs/RECIPES.md`, `Shared/svt-ts-types/main/README.md`,
  `Documentation/system-overview.md`, `Documentation/flows/run-svt-test.md`, `Dev/README.md`, and under `SVTSupervisor/`
  `README.md` and `docs/runtime-and-deployment.md` (the stale lines of #488 and #487).

### What #490 did differently from its text, and why

- **The read of the state of the Supervisor also runs once when the stream opens**, next to the read of the setups (the
  ticket names the reads "while the stream is down"). A BFF that started while no Supervisor ran sends no event
  `supervisor` (#488, item 10 of its run), so a page would never know; with the read it shows the mark at once.
- **`known` is true also after a read that failed** (the ticket: "or the first read failed"): a page that cannot reach
  the BFF shows "The Supervisor does not run" next to "No live updates". Run and Cancel then show the error of the BFF.
- **The mark** shows a short label, `The Supervisor does not run`, and the text of the ticket as its tooltip, with
  `Abort of a running test still works.`; the whole sentence in the filter bar squeezed the filters.
- **The tooltip of a queued cell is one line**, `Place 3 in the queue of test setup 2 · The queue waits: <reason>` (the
  ticket: "under it"): the label cell shows its tooltip with `matTooltip`, which has no line break; the tooltip of a
  running test is built the same way.
- **The notices**: a call of one test whose item is refused shows the message alone, as a warning (the ticket's count,
  `0 of 1 tests are in the queue`, says nothing more). For `cancel` the count reads `<k> of <n> tests are cancelled or
  aborting`. A refusal of the whole request gives `testChanged` for every test of the call too: a `503 The Supervisor
  does not answer` may have been served (#488).
- **`testChanged` is not given for the first state of the Supervisor** (the list was read just now), as for the first
  state of a setup in #479.
- **Run and Cancel stay enabled while the Supervisor does not run**: a click shows the `503` of the BFF, which says why
  (D4 of #470: no button is off for a reason that only a server knows).
- **The service spec of the BFF** keeps the cases of the read of the setup of a test (404, the DB agent away, its
  refusal, a missing configuration, a setup never seen), now through `abort` of a test that no kept state runs: that read
  stays for `abort`. The e2e keeps the table of the refusals of the agent and the user of the header through `abort`, and
  checks that `POST .../tests/:testId/start` is a `404` and sends nothing.
- **The pretend agents' `start` takes the setup** from the pretend Supervisor (`start(testSetupId, testId, userId)`) and
  answers an unknown test with the agent's `404 Test <n> is not in the database: ...`; `abort` keeps the texts of the BFF.
- **The mock data**: two older pending tests (1995, 1996), so that five pending tests on the setups 1 and 2 can be run
  (the ticket's "five pending tests of two setups"); the ids of the other mock tests stay.
- **Not pretended in the mock mode**: a Supervisor that does not run (the BFF's 503s), a standby instance, the DB agent
  away. The #488 note asked for "the same 503 texts": the pretend Supervisor always runs, so only the 400 of the ids and
  the 403 of a missing user are there.
- Docs beyond the ticket, each a fact that the change made wrong: `UI/docs/RECIPES.md`, `Dev/README.md`, the table of the
  holds of `SVTSupervisor/docs/runtime-and-deployment.md` ("the UI's Run until Q7"), and the row of
  `svt.test-processing-agent.request` of `Documentation/system-overview.md`.

### Fixes after the review of #490

The review (1 MUST, 0 SHOULD, 5 NIT) confirmed the main points: only the route `start` is gone, Abort does not need the
Supervisor, there is no second stream, and the pretend Supervisor has the texts of the real one. What changed:

- **MUST-1**: `UI/docs/ARCHITECTURE.md` §12 no longer names the removed `EpicTestProcessingStartResult` (the docs were
  searched again for the removed names: only this page and the facade of a WP machine, which is another `start`).
- **NIT-1**: after the answer of `run` or `cancel`, Run and Cancel turned on again for a moment while the row still showed
  Pending or Queued. Now a test that the answer changed stays in `sending` of `EpicSupervisorFacade` until the page read
  its row again (`rowRead(testId)`, called by `/svt-tests` and the container of a device for each row of `rowReads`), at
  most `EpicSupervisorLive.ROW_READ_WAIT_MS` (5 s); a refused item and a refused request leave `sending` with the answer
  (their rows do not change). Specs in the spec of the facade. Looked at again in the mock mode (`npm run start::ui`, the
  cells and buttons of one row read every 50 ms): Run of 2005: `Pending play:on` → the click → `Pending play:off stop:off`
  → `Queued (1) play:off stop:on`; Cancel of the waiting 2004: `Queued (1) stop:on` → `Queued (1) stop:off` →
  `Cancelled stop:off`; no moment with a button on again before the row changed.
- **NIT-2** (the mark also when the page cannot reach the BFF and knows no state): no change; the ticket asks for it
  ("or the first read failed"), and the mark "No live updates" stands next to it then. The tooltip stays: a clause "or
  the BFF cannot be reached" would make the usual case (the Supervisor stopped) less clear.
- **NIT-3**: the pretend Supervisor writes no `ERROR` for a test refused for good while a `cancel` names it: the cancel
  ends it (`cancelled`, `CANCELLED`), as the real one.
- **NIT-4**: the `since` of a hold stays while its reason stays, also over the `starting` of a retry: a `starting` leaves
  it as it is, and a "later" keeps its hold until the next start is sent (no `idle` in between). As
  `SvtSupervisorSetups.view`.
- **NIT-5**: an abort of the pretend Supervisor with no answer is `refused` with the real text `The agent of test setup <m>
  does not answer: test <n> may be aborting or not; see the state of the setup` (`EpicSupervisorMock.TEXT.abortNoAnswer`);
  the pretend agent's tool that cannot run tests says `no reason` when the tool gives none, as the agent. Specs: each
  NIT-3 to NIT-5 in the specs of the mocks (NIT-3 and NIT-4 fail without their fix).

### For the UI (#491), added by #490

- **The state of the Supervisor in a page**: inject `EpicSupervisorFacade` (it is in the `providers` of the two pages of
  the test setups already, unused): `setupById()` (phase, testId, waiting, hold, agentOnline), `placeByTestId()`,
  `online()`, `down()`, `testChanged$`. A new state comes with every event `supervisor` (every 5 s and every change), and
  `EpicTestProcessingFacade.supervisor$` gives the raw state. The card "Queue" can call
  `EpicSvtTestSetupQueueDataSource.refresh()` when `setupById().get(id)?.waiting` or the places of the setup change.
- **Several tests at once**: `run(testIds)` and `cancel(testIds)` take up to 100 ids (the BFF refuses more: split), their
  notices already count (`7 of 10 tests are in the queue: <messages>; and <n> more`), and `sending` holds all ids of a
  call (a changed test until the page calls `rowRead` for it, at most 5 s: a page with a new list must call it too). The
  lists have no selection yet.
- **The mark**: `epic-supervisor-mark` with `[down]="supervisor.down()"`; the pages of the test setups have none yet.
- **The mock mode**: `EpicSupervisorMockSupervisor` serves several ids per call already, and its state has `next` (at most
  20) per setup; the card "Queue" of the mock reads `fetchQueue`, which sees the same mock tests.
- The order of one request is the id (all tests of one `RunTests` share `queuedAt`): a person who clicks Run one by one
  gets the order of the clicks.

### The run by hand of #490 (the shared stack, dev broker `localhost:9085`)

Running when it began: the DB agent, the two Dummy agents and `svt.supervisor` of `svt-471-stack`. The BFF and the
Angular app of this worktree with `npm run start` in `UI/` (`Mapped {/api/test-processing/tests/:testId/abort, POST}`, no
`start`). curl logged in as `operator.local` (user 2, `User`; the password from the users file, passed to `node` only, not
printed); its session cookie set in the built-in browser with `document.cookie` (no password typed into a page). A scratch
kafkajs reader of `svt.test-processing-agent.request` and `svt.supervisor.request` (not committed) printed one line per
request. New tests: `seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2`, 7 runs, tests 494 to 619; queued only
"Sweep 10 to 100 V", "Self check" and, for the cases that need time, "Slow sweep 10 to 100 V". The cells were read every
200 ms by a script in the page (not committed). Times are UTC.

1. **Ten tests of two setups, ten clicks of Run** (`/svt-tests`, searched `494,503,...`): Run of 494, 503, 502, 511, 512,
   521, 520, 529, 530, 539 (setups 1, 2 in turn). The reader: ten `RunTests` of one id each (21:18:39.78 to .97, user 2);
   notices `Test <n> is in the queue of test setup <m>`. The cells: 21:18:40.15 `494: Running 5 %`, `502: Queued (1)`,
   `512: Queued (2)`, `520: Queued (3)`, `530: Queued (4)`, the same on setup 2; at 43.90 `494: Completed`, `502: Running`,
   `512: Queued (1)`, `520: Queued (2)`, `530: Queued (3)`; then 1, 2 ... until all ten `Completed` at 21:18:52.7. The
   `StartTest`s went in pairs (setup 1 and 2 within 15 ms) in the order of the queue; the DB: each test started after
   the one before it on its setup ended (494 39.806 to 43.686, 502 43.725 to 44.186, 512 44.219 to 48.090, ...), all
   `SUCCESS`, "Queued By" `Local Operator`.
2. **Cancel and Abort**: Run of 495 (slow sweep), 538 (self check), 548 (sweep), setup 1. The cell of 538: `Queued (1)`,
   tooltip `Place 1 in the queue of test setup 1`; the stop icon of 538 had the tooltip "Cancel". Cancel asked `Cancel test
   538?` with the text of the ticket and the buttons "Keep it in the queue" and "Cancel the test"; after it: the notice
   `Test 538 is cancelled`, the cell `Cancelled`, the result `Cancelled in the queue by user 2`, no start; 548 became
   `Queued (1)`. (The Abort of 495 came after it had ended: the error `Test 495 does not run on test setup 1: it has
   ended, or it was never started here. See the state of the setup`, as the agent says.) Then Run of the slow sweep 513
   and Abort 2.5 s later: `Abort test 513?`, the notice `Test 513 is aborting on test setup 1`, the cell `Cancelled`,
   `VoltageSweep CANCELLED: after step 3 of 19`; the reader: `AbortTest {"testSetupId":1,"testId":513}` on the topic of the
   agents (directly, not `CancelTests`).
3. **`docker restart svt.supervisor` in the middle of a queue**: Run of 531 and 522 (slow sweeps, setups 1 and 2), 556 and
   547 (self checks), 566 and 557 (sweeps); `docker restart` at 21:20:26.9 to 29.4 while the slow sweeps ran (its log:
   `gives its work as the Supervisor up (stop)`, `Starting ... as the instance 927d0f99`, `This instance is the Supervisor
   now` at 21:20:32). The cells kept `Running <n> %` and `Queued (1)`, `Queued (2)` through it; the slow sweeps ended
   `Completed` at 21:20:42.3, and the new instance sent 556/547 at 42.15, then 566/557 at 42.72; all six `SUCCESS`, one
   `StartTest` each.
4. **`docker stop svt.test-processing-agent-dummy-2`** (21:21:13 to 19). Run of 565, 575 (setup 2) and 574, 584, 592
   (setup 1) at 21:21:34: setup 2 `Queued (1)`, `Queued (2)` with the tooltip `Place 1 in the queue of test setup 2 · The
   queue waits: The agent of test setup 2 sent no state since 2026-12-13T21:21:17.727Z`; setup 1 ran 574, 584, 592
   (`Completed` at 21:21:39.3). `docker start ...-dummy-2` at 21:21:51: 565 `Running` at 21:21:54.9, then 575; both
   `Completed` at 21:21:59.3.
5. **The UI never sends `StartTest`**: `curl -X POST .../api/test-processing/tests/583/start` (the BFF and the dev proxy):
   `404 Cannot POST /api/test-processing/tests/583/start`. The reader saw 26 `StartTest`s from 21:18 to 21:24, and the log
   of the Supervisor has 26 lines `Test <n> is sent to the agent of test setup <m>` in that time; the BFF has no code that
   sends it (`grep` of `UI/`: only the pretend agents and the pretend Supervisor of the mock mode, and the docs).
6. **`docker stop svt.supervisor`** (21:22:34.6 to 37.9) while the slow sweep 585 ran and 603 waited (`Queued (1)`):
   **Abort** of 585 at once: `Test 585 is aborting on test setup 1`, `Cancelled`, `VoltageSweep CANCELLED: after step 10
   of 19` (the reader: `AbortTest` to the agent). At 21:22:51.4 (15 s after the last state) the mark `The Supervisor does
   not run` appeared, with its tooltip. **Run** of 583: the error notice `Run test 583`, `The Supervisor does not run:
   tests cannot be queued or cancelled now`; **Cancel** of 603 (after the question): the same text, `Cancel test 603`;
   no `RunTests`/`CancelTests` on the topic. The page of ASIC 1 (`/asics/details/1/svt-tests`) worked and showed the mark
   (its read of `GET /api/supervisor/state` at the open: the BFF asked `GetState`, no answer, `online: false`), 603
   `Queued (1)`, tiles and filter as usual. `docker start svt.supervisor` at 21:23:23.6: the mark went away at 21:23:27.3,
   603 `Running` at 21:23:29.9, `Completed` at 21:23:48.9.
7. **The pages of the test setups** (details of setup 2): the panel of the agent and the card "Queue" as before. Console:
   only the HTTP errors of the run (the 401 of the log-in page before the cookie, the 409 of the late Abort, the two 503s of
   item 6); no error of the code.
8. **The mock mode** (`localStorage['epic.mockSettings'] = {"useMockData":true}` and the mock user `user` in
   `epic.mockAuth.login`; no backend): at the open the pretend Supervisor started the queued 1999 and 2000, then 1997 and
   1998 (`Queued (1)` until then). Run of 2005, 2003, 1995, 1996, 5 one by one (and 2004 of setup 3): the notices `Test
   <n> is in the queue of test setup <m>`, the cells `Queued (1)`, `Queued (2)`, `Queued (3)` (5 on setup 2), each setup
   one test after the other, all `Completed`; Cancel of 5 (`Queued (2)`): `Cancel test 5?`, `Test 5 is cancelled`, the
   result `Cancelled in the queue by user 4`. 2004 stayed `Queued (1)` with the tooltip `Place 1 in the queue of test
   setup 3 · The queue waits: No agent of test setup 3 was seen since the Supervisor started`. After a reload, Abort of
   the running 1999: `Aborting`, `Test 1999 is aborting on test setup 1`, then `Cancelled` (`VoltageSweep CANCELLED: 7 of
   10 steps`), and 1997 started next.
9. At the end: the mock keys and the session cookie removed from the browser (`/api/auth/me` 401), the viewport reset and
   the tab closed; `POST /api/auth/logout` of the curl session (204) and the cookie file deleted; the reader, the BFF, the
   Angular app and the nx daemon of the worktree stopped. The DB agent, both Dummy agents and `svt.supervisor` run (as at
   the start).

Not looked at: the Kafka UI; a standby Supervisor with the pages; the details page of a chip or a chip block (the same
container as the ASIC's); nginx of the image (no change).

### Checks of #490 (Linux; Windows not checked)

From the worktree, after `npm ci` in `UI/`, `DbAgentNext/`, `WPAgentNext/`, `TestProcessingAgent/`, `SVTSupervisor/`:
`UI` `npm run pre-pull-request` (with `lint:shared`) 108 files, 1294 passed (1246 before); `rm -rf .nx && npm run
build::all && npm run build::db-agent` built; `npm run e2e::api` (under the e2e lock) 17 files, 393 passed and 2 expected
fail (394 and 2 before: the start cases went, the read of the setup and the refusals moved to abort, one 404 case came).
The shared types: `DbAgentNext` 16 files, 95 passed, 3 skipped; `WPAgentNext` 38 files, 620 passed; `TestProcessingAgent`
31 files, 323 passed; `SVTSupervisor` 27 files, 278 passed. `git diff --stat 471-svt-supervisor`: nothing under
`DbAgentNext/`, `TestProcessingAgent/`, `WPAgentNext/`, the BFF modules `supervisor` and `wp-agent`, the page of a WP
machine; under `SVTSupervisor/` docs only.

## #491 (Q8): UI :: SVT Tests :: Several Tests at Once and the Live Queue of a Setup

### What #491 built

- **The selection** (`epic-ui/shared/svt-test/tests`): `EpicSvtTestsGrid.getRowSelection(canRun, rowModel)` (a check box
  per row for `canRun`, no click selection; `/svt-tests`: no check box in the header, only a loaded row has a check box;
  the list of a device: the header picks the rows of the filter, `selectAll: 'filtered'`) and `EpicSvtTestsGrid.deselect`;
  the rules `EpicSvtTestsSelection` (`LIMIT` 100, `Context` `{ calling, supervisor }`, `viewOf` of the two buttons with
  the rules of the buttons of a row: `canRun`, `canCancel`, `canAbort`; `Click` `{ button, pickedIds }`); the component
  `epic-svt-tests-selection-bar` (input `view`, outputs `run$`, `cancel$`; the tooltip on a wrapper); in both lists the
  bar above the grid for `canRun`, `rowSelection`, `selectedRows`, `selection`, the input `selectionContext`, the outputs
  `runSelected$` and `cancelSelected$` (a `Click`), `clearSelection(testIds?)`; `/svt-tests` lets go of all picks with a
  new data source. The question `EpicSvtTestsCancelSelectedDialog` (`questionOf`) and
  `EpicSvtTestsCancelSelectedDialogService.ask(waiting, running)`. The page `/svt-tests` and the container of a device:
  `selectionContext`, `onRunSelected`, `onCancelSelected` (one `run` or `cancel`, then the picks of the click let go).
- **`EpicSupervisorFacade.calling`**: a call of `run` or `cancel` is on its way.
- **The column "Queue"** (`epic-ui/shared/svt-tests`): `EpicSupervisorLive.queueSummaryOf`, `isSameQueueSummary`,
  `SetupView.next`; `EpicSvtTestSetupsGrid` `ColId.queue`, `QueuesView`, `queueOf`, `changedQueueIds`, `applyQueues`,
  `getQueueLabelConfig`, `refreshLiveCells`; `epic-svt-test-setups-list` inputs `supervisorSetups`, `supervisorKnown`,
  `supervisorOnline`; the list page gives them from its `EpicSupervisorFacade`.
- **The live card**: `EpicSvtTestSetupQueue.supervisorLineOf`, `queueKeyOf`, `reloads` (`RELOAD_INTERVAL_MS` 1000),
  `readTestIds`; `epic-svt-test-setup-queue` inputs `supervisorLine`, `canCancel`, `sending`, output `cancel$`; the details
  page: the line, the Cancel of a row (`EpicSvtTestCancelDialogService` and `cancel([id])`), the reads by itself, `rowRead`
  for the tests that a read no longer lists, and the mark `epic-supervisor-mark`.
- **Specs**: the selection, the bar, the dialog, the lists (with a stub of the grid and `epicHasRole` in a host), the
  container of a device, `calling`, the column "Queue", the card and its rules; 113 files, 1345 UI tests (108 and 1294
  before).
- **Docs**: `UI/docs/ARCHITECTURE.md` §3, §12, §13 ("Several tests at once", "The pages of the test setups", mock mode,
  tests); `Documentation/system-overview.md` and `Documentation/flows/run-svt-test.md` (facts the change made wrong).

### What #491 did differently from its text, and why

- **The two buttons are part of the two list components**, above the grid, shown with the check boxes for `canRun`: one
  input from `'User' | epicHasRole` of the page hides both (no second role check in the page).
- **"After an answered call the selection is cleared"**: the list lets go of the rows that were picked at the click
  (`Click.pickedIds`); a row picked while the call ran stays picked. Found in the run by hand: the answer let go of rows
  that the person had picked meanwhile. "Answered" means the Supervisor answered with items; a refusal of the whole
  request (`503`, `403`) keeps the picks, so that the person can try again.
- **Off while the page does not know the state of the Supervisor yet** (tooltip `The state of the Supervisor is being
  read`), as while it does not run (tooltip `The Supervisor does not run`; the ticket: "the mark of Q7 says why").
- **The ids of a click go in the order of the ids** (a test picked twice counts once): the Supervisor queues the tests of
  one request in that order (one `queuedAt`).
- **The question**: the title names only the kinds that were picked (`Cancel 3 waiting tests?`, `Abort 2 running tests?`,
  `Cancel 6 waiting tests and abort 2 running tests?`), one short paragraph per kind and `A test runs once: ...`; the
  buttons `Keep them` and `Cancel the tests` / `Abort the tests` / `Cancel and abort`.
- **The column "Queue"**: `<n> waiting` wears the colours of the status Queued (indigo); `…` and `no Supervisor` have a
  tooltip (`The state of the Supervisor is being read`, `The Supervisor does not run: the tests in the queues wait until
  it runs again`).
- **`refreshLiveCells`**: the grid of the setups draws the rows that it gets at its start before `gridReady`; a view that
  came in between was put into the holder and drawn nowhere ("…" stayed in the run by hand). The live cells ("Agent" and
  "Queue") are drawn once more when the grid is ready; the column "Agent" of #479 had the same race.
- **The details page shows the mark "The Supervisor does not run"** next to the mark of the stream (not in the ticket):
  its Cancel would get the `503` then, and the line of the Supervisor says nothing while none runs.
- **The card reads by itself** not for the first state that the page knows (it read the queue when it opened), only for a
  change of `waiting` or `next` (the ticket); the throttle gives the first change at once and the last change of a burst
  at its end.
- **No shared type changed** (no member was missing). `SVTSupervisor/README.md` said "Several tests at once and the live
  queue of a setup are #491"; first left as it was (the ticket changes nothing in `SVTSupervisor/` but this page), then
  corrected after the review with the orchestrator's consent (NIT-2 below).

### The run by hand of #491 (the shared stack, dev broker `localhost:9085`)

Running when it began: the DB agent, both Dummy agents and `svt.supervisor` of `svt-471-stack`. The BFF and the Angular
app of this worktree (`npm run start` in `UI/`). curl logged in as `operator.local` (user 2, `User`; the password passed
from the users file to `node` only, not printed); its session cookie set in the built-in browser with `document.cookie`
(no password typed into a page). A scratch kafkajs reader (not committed) printed every request of
`svt.supervisor.request` and `svt.test-processing-agent.request`; scripts in the pages read the cells every 100 to 200 ms
(not committed). New tests: `seed-dummy.mjs --setups 2 --create-test Asic:1 --user 2`, 8 runs, tests 620 to 763; queued
only "Sweep 10 to 100 V", "Self check" and, where a test had to run long, "Slow sweep 10 to 100 V". The viewport was set to
1440x900 (the pane is narrow). Times are UTC; the cells show the browser's time (UTC+1).

1. **Ten tests of two setups with one click** (`/svt-tests`, searched by id): first the slow sweeps 621 (setup 1) and 630
   (setup 2) with "Run selected (2)" (`RunTests [621,630]` 22:23:41.1, notice `Run 2 tests` / `2 tests are in the queue`,
   the picks let go). Then ten picked, five per setup: "Run selected (10)", one click: **one** `RunTests
   {"testIds":[620,628,629,637,638,646,647,655,656,665]}` user 2 at 22:23:50.03. Cells at 22:23:50.2: setup 1 620
   `Queued (1)`, 628 `(2)`, 638 `(3)`, 646 `(4)`, 656 `(5)`; setup 2 629 `(1)` ... 665 `(5)`; "Run selected (0)" off. The
   `StartTest`s in pairs in the order of the queue (620/629 22:24:00.32, 628/637 04.33, 638/647 04.87, 646/655 08.79,
   656/665 09.28); all `Completed` at 22:24:13.2; in the DB each test started after the one before it ended (620
   00.328–04.208, 628 04.345–04.809, ...), one `queuedAt` 22:23:50.033, "Queued By" `Local Operator`.
2. **The column "Queue" during item 1** (a second tab with the list of the setups): 22:23:59.1 `5 waiting` on both setups
   (indigo), "Agent" `Runs test 621 (90 %)` / `630`; then 4 (22:24:00.5), 3 (04.5), 2 (05.1), 1 (08.9), empty (09.5), at
   the moments of the `StartTest`s; setup 3 empty.
3. **An agent stopped**: `docker stop svt.test-processing-agent-dummy-2` (22:30:33–37). "Run selected (7)" of 710, 718
   (setup 1) and 719, 727, 737, 745, 755 (setup 2): one `RunTests` 22:30:54.8; setup 1 ran 710 and 718. The list: setup 2
   "Agent" `Offline since 13.12.26 - 23:30:36`, "Queue" `5 waiting` in the colours of a warning, tooltip `The queue waits
   since 13.12.26 - 23:30:54: The agent of test setup 2 sent no state since 2026-12-13T22:30:36.429Z`. The card of setup 2:
   `Queue (5)`, the line in the colour of a warning `Waits since 13.12.26 - 23:30:54: The agent of test setup 2 sent no
   state since ...`, five rows with Cancel.
4. **Cancel of a row in the card**: Cancel of 755, `Cancel test 755?`, "Cancel the test": its Cancel off at 22:31:28.56,
   `CancelTests [755]` 28.56, a read of the queue by itself at 28.67, `Queue (4)` at 28.74, notice `Test 755 is cancelled`.
5. **"Cancel selected" on waiting and running tests together**: picked 737, 727, 719 (`Queued (3)` ... `(1)`, setup 2) and
   the pending slow sweep 711 (setup 1); Run of the row 711 (`RunTests [711]` 22:31:43.0), then the label `Cancel selected
   (4)`. The question: `Cancel 3 waiting tests and abort 1 running test?`, the two paragraphs and `A test runs once: ...`,
   "Keep them" / "Cancel and abort". After it: **one** `CancelTests {"testIds":[711,719,727,737]}` 22:31:52.90 and the
   Supervisor's `AbortTest {1, 711}` 52.92; notice `Cancel 4 tests` / `3 tests are cancelled, 1 is aborting`; 719, 727,
   737 `Cancelled`, `Cancelled in the queue by user 2`, no start; 711 `Cancelled`, `VoltageSweep CANCELLED: after step 9 of
   19`; the picks let go; 745 `Queued (1)`. The card read by itself at 22:31:52.93: `Queue (1)`, 745.
6. **The agent started again** (`docker start` 22:32:04): the card `Starts test 745` (22:32:08.34), a read at 08.43,
   `Queue (0)`, `No test waits for this test setup`, `Runs test 745`, then no line (08.94); 745 `Completed`. The card read
   the queue three times from 22:31:21 to 22:32:09, each after a change of the queue.
7. **`docker restart svt.supervisor`** (22:34:13.1–18.8) right after "Run selected (7)" of 728, 729, 736, 746 (setup 1)
   and 738, 756, 763 (setup 2) (`RunTests` 22:34:13.107, `Success in 102 ms` of the old instance, which then stopped). The
   column: empty until the first state of the new instance at 22:34:22.2, `4 waiting` / `3 waiting` in the colours of a
   warning for a moment (a new instance has not seen the agents yet), then counted down as 738 (22:34:23.3) and 728
   (24.6) started. No `no Supervisor` (away less than 15 s). Then **`docker stop svt.supervisor`** (22:34:44.4–47.9)
   while 729 and 756 ran: both ended `Completed` without it (22:34:47.6, 22:35:01.7); at 22:35:02.2 all three cells `no
   Supervisor` (warning). A reload of the page then showed `no Supervisor` within 0.4 s (the stream gives the kept state
   with `online: false` at once). **`docker start`** 22:35:28.7: 22:35:32.5 `2 waiting` / `1 waiting` (warning, then
   plain), 763, 736, 746 ran; all seven `Completed` by 22:35:39.
8. **Without a Supervisor** (`docker stop` 22:40:53–58, `docker start` 22:41:32): at 22:41:09 the mark `The Supervisor
   does not run` on `/svt-tests`; a picked pending test: `Run selected (1)` off, tooltip `The Supervisor does not run`; the
   details page of setup 1 showed the mark, and the card no line. The marks went away at 22:41:38.
9. **Abort stays direct** (D17): Run of the slow sweep 747 (22:40:28.9), Abort of the row: `Abort test 747?`,
   `AbortTest {1, 747}` from the BFF at 22:40:39.3 (no `CancelTests`), notice `Test 747 is aborting on test setup 1`,
   `Cancelled`, `VoltageSweep CANCELLED: after step 10 of 19`.
10. **The UI never sends `StartTest`**: 40 `StartTest`s on the topic from 22:23 to 22:41, and 40 lines `Test <n> is sent
    to the agent of test setup <m>` in the log of the Supervisor in that time; `POST /api/test-processing/tests/748/start`
    `404` on 7373 and through the dev proxy; no `StartTest` in `UI/apps/epic-measure-api/src`.
11. **Two faults found and fixed** during this run: the answer of a call let go of rows picked while it ran (item 5 was
    tried three times; fixed with `Click.pickedIds`); the column "Queue" stayed `…` after the load of the list (fixed with
    `refreshLiveCells`). After both fixes the run went on with the new code (the dev server rebuilt it).
12. **The role**: the scratch database has no role below `User`; "a user below `User` sees no check box" is shown by the
    specs only (a host with `epicHasRole`: no user, and a role that is no role).
13. **The mock mode** (`localStorage['epic.mockSettings'] = {"useMockData":true}`, the mock user `user` in
    `epic.mockAuth.login`; no backend; the pages opened through the links of the app, as a reload starts the mock data
    again): "Run selected (5)" of 2005, 1995, 2003, 1996, 5 with one click: `Run 5 tests` / `5 tests are in the queue`,
    places `(2)`, `(3)` on setup 1 and `(2)` ... `(4)` on setup 2; the column "Queue" `2 waiting` / `3 waiting`, then 1 / 2,
    empty / 1; the card of setup 2 `Queue (1)`, `Runs test 1996`, 2003 with Cancel, then `Runs test 2003`, `Queue (0)` (it
    started before my Cancel came). After a reload, with 2004 (setup 3, no pretend agent) in the click: setup 3 `1
    waiting` in the colours of a warning; its card `Waits since 13.12.26 - 23:38:13: No agent of test setup 3 was seen since
    the Supervisor started`, Cancel of 2004: `Test 2004 is cancelled`, `Queue (0)`. After another reload, "Run selected
    (6)", then the same six picked while 1995 and 5 ran: `Cancel 4 waiting tests and abort 2 running tests?`, then `Cancel
    6 tests` / `4 tests are cancelled, 2 are aborting`; four `Cancelled in the queue by user 4`, 1995 `VoltageSweep
    CANCELLED: 8 of 10 steps`, 5 `SelfCheck CANCELLED: 8 of 10 steps`; the picks let go. The list of `asic-1` (34 tests,
    filter Status Failed: 15 on two pages): the check box of the header picked the 15, `Run selected (0)`, `Cancel selected
    (0)`. Both keys were removed at the end.
14. Console: the `401` of the log-in page before the cookie; on the details page of a test setup two errors of its card of
    the configuration (`NG02300` of the date pattern `dd.MM.YYYY` of `EpicSvtTestSetupConfigPageComponent`, and `couldn't
    load module ace/theme/ace/theme/github`): neither is in a file of #491. No error of the code of #491.
15. At the end: the session cookie and the mock keys removed from the browser (`/api/auth/me` 401), the viewports reset
    and the tabs closed; `POST /api/auth/logout` of the curl session (204; the token stays valid until it expires, §10 of
    `UI/docs/ARCHITECTURE.md`) and the cookie file deleted; the reader, the BFF, the Angular app and the nx daemon of the
    worktree stopped. The DB agent, both Dummy agents and `svt.supervisor` run (as at the start).

Not looked at: the Kafka UI; a standby Supervisor with the pages; `…` in the column for longer than an instant (the stream
gives the kept state at once; the specs cover it); the selection of the list of a device with the real chain (mock only);
the details page of a chip or a chip block. In the built-in browser some clicks of a batch with waits were applied late
(a tool effect: a Run of the bar came after the next picks); the steps were done again with single clicks.

### #471, "Done when", once more with this last UI

- **Ten Dummy tests for two setups, queued in the UI; both setups at the same time, each one test after the other, in
  the order of the queue**: seen (item 1: one click, the order of the queue, the column and the cells).
- **A waiting test can be cancelled; a running test can be aborted; both show their outcome**: seen (items 4, 5, 9).
- **The Supervisor is restarted in the middle: the running tests finish, and the queues go on**: seen (item 7).
- **An agent is stopped: its queue waits and the UI says why; the other setup goes on**: seen (items 3, 6).
- **The UI never sends `StartTest` to an agent itself**: seen (item 10).

### Checks of #491 (Linux; Windows not checked)

From the worktree, after `npm ci` in `UI/`, `DbAgentNext/` (and `TestProcessingAgent/`, `SVTSupervisor/` for the scripts
of the run by hand): `UI` `npm run pre-pull-request` (with `lint:shared`) 113 files, 1345 passed (108 and 1294 before);
`rm -rf .nx && npm run build::all` built; `npm run e2e::api` (under the e2e lock) 17 files, 393 passed and 2 expected
fail (as before: this ticket changes nothing of the BFF). All three ran on the last code commit (`2e43e90`); the first
commit had passed them too (1343 tests). No shared type changed, so the checks of the other projects and
`build::db-agent` were not needed. `git diff --stat 471-svt-supervisor`: nothing under the BFF (`apps/epic-measure-api`),
`DbAgentNext/`, `TestProcessingAgent/`, `WPAgentNext/`, `Shared/`; under `SVTSupervisor/` this page only.

### Fixes after the review of #491

The review (0 MUST, 2 SHOULD, 6 NIT) found the limits of the selection, the role check and the redraw of only the
changed cells of the column "Queue" right (in the code, the specs, and the browser with a spy on `refreshCells`). The
orchestrator had all eight fixed. What changed (`2a440d4`):

- **SHOULD-1**: while its own call ran, a button read `Run selected (0)` and `Pick Pending tests to run them` over the
  rows that were still picked (the facade puts the tests of a call into `sending` at once). Now, while a call runs, both
  buttons count the picked tests that they would send without the call, and both say `A request is on its way: wait for
  its answer` (that reason comes first now). Specs: the rules with the call's own ids in `sending`, and the container of a
  device with the real `EpicSupervisorFacade`, the bar in the DOM and a `run` that takes 10 s: `Run selected (2)` and
  `Cancel selected (1)`, both off with that tooltip, until the answer (the spec fails without the fix).
- **SHOULD-2**: the rows of a block of `/svt-tests` that is still loading showed a check box (the grid makes them
  selectable and asks `isRowSelectable` only when their data comes). Now `checkboxes: ({ data }) => !!data` hides it; the
  grid asks it again when the data of the row comes. `isRowSelectable` stays for the API. Spec of the option; docs fixed.
- **NIT-1**: the Cancel of the card is off for the test that the Supervisor starts or runs (`EpicSvtTestSetupQueue.
  cancelOffIds`, given to the card as `sending`): its row stays until the next read, and "The test has not started"
  would be false. Spec.
- **NIT-2**: `SVTSupervisor/README.md`: "Since #491 the lists also run and cancel several picked tests at once, and the
  pages of the test setups show their queues live" (with the orchestrator's consent: outside this ticket's folders).
- **NIT-3**: the paragraph "Cancel." of `Documentation/flows/run-svt-test.md` rewrapped (one line had 136 characters).
- **NIT-4**: the question of one test says `Cancel the test` / `Abort the test` and `Keep it`. Spec.
- **NIT-5**: three known points added to the list below (a standby that started earlier, the runtime image, what the mock
  mode does not pretend).
- **NIT-6**: a spec of `epic-svt-test-setups-list`: `onGridReady` draws the cells "Agent" and "Queue" once (it fails
  without the call).

Looked at again in the mock mode (`npm run start::ui`, the mock keys removed at the end): `/svt-tests` scrolled to row
1190 at once: the rows of the block on its way showed skeleton bars and no check box (`ag-invisible`), and their check
boxes came with their data (ids 815 ...). Four pending tests picked, "Run selected (4)", the bar read every 25 ms: before
the click `Run selected (4)` on; from 25 ms to 700 ms `Run selected (4)` and `Cancel selected (0)`, both off with
`A request is on its way: wait for its answer`; after the answer the picks were let go and `Run selected (0)`. The
Cancel of a test that just started (NIT-1, under a second) was not looked at in the browser: its spec covers it.

Checks after the fixes (Linux; Windows not checked), on `2a440d4`: `UI` `npm run pre-pull-request` 114 files, 1348 passed
(113 and 1345 before); `rm -rf .nx && npm run build::all` built; `npm run e2e::api` (under the e2e lock) 17 files, 393
passed and 2 expected fail.

## After #471: what is open

For the owner and for the next feature (the prober between two tests). From all sections of this page.

**Questions for the owner**

- **A result "The state of the setup is unknown: a person must look at it"** does not hold the queue of its setup: the next
  waiting test starts at once (#487, "Open point for the owner"). A hold needs a way to clear it (a message, or a new state
  of the agent): a change of the Supervisor and of its contract.
- **The open points of #471**: how the Supervisor knows that a person uses a bench setup by hand (for the prober, the
  session of the WP agent says it); who may cancel the tests of others (today every `User` may; the plan: `User` for the
  own tests, `Expert` for those of others); what the queue shows for a test whose device is not at the setup.

**Known limits**

- `UpdateSvtTestFinish` writes in any state: a test that the Supervisor cancelled in the queue can still end `ERROR` when
  the start of its agent could not be confirmed (#484, #486; `DbAgentNext/docs/messages.md` §3.16).
- `UpdateSvtTestStart` of a test that has a result is a `BadRequest` of the DB agent, which the agent passes on as `503`
  ("later" by D14); the Supervisor does not try it again only because its next read no longer has the test (#484).
- One read of the queue takes at most 1000 waiting tests (#486); the DB agent serves its requests one after the other, so
  a slow request of anybody delays the Supervisor (#484, #486).
- The first state of a new instance (a restart, a hand-over) shows the setups with waiting tests as held (`No agent of
  test setup <m> was seen since the Supervisor started`) for up to 5 s (#486; seen again in #491: the column "Queue" in
  the colours of a warning for a moment).
- The UI: a selection keeps only loaded rows of `/svt-tests` (no "select all" there); more than 100 tests at once are
  several clicks; the pages show no page of all queues, no change of the order, no pause of a setup (#491, "Not in this
  ticket").
- In the rare case of a standby that started earlier than the stopping instance, the BFF keeps the last state of the
  stopping instance for up to 15 s, and the pages show it for that time (#488, NIT-1 of its review).
- The runtime stage of the image of the Supervisor keeps npm, yarn and corepack, as the other images of the repository;
  left for a later change of all images (#487, NIT-1 of its review).

**Not looked at, or not run, in the whole feature**

- Windows (never checked); the workflows on GitHub (the image push to `ghcr.io`, the deploy jobs, the release, #487);
  the Kafka UI; a standby Supervisor with the pages; the nginx of the image (no change); the details page of a chip or a
  chip block with the queue cells; races too narrow by hand (the `503` of a start refused for a cancelled test, the `409`
  of a cancel that races a start: unit specs only, #486).
- The mock mode pretends no stopped Supervisor and no standby (`UI/docs/ARCHITECTURE.md` §13, "Not pretended"): the marks
  "The Supervisor does not run", `no Supervisor` in the column "Queue", and the buttons while no Supervisor runs were
  seen with the real chain only (#490, #491).
- Seen and outside the scope of #471: two console errors of the card of a configuration on the details page of a test
  setup (`NG02300`, date pattern `dd.MM.YYYY`; the ace theme `github` not loaded).

**For the next feature: the prober between two tests**

- It needs a link from a test setup to a prober in the DB and a rule per test type for what to ask of the prober (#471).
  The Supervisor would open a session of the WP agent, align, move to the die, contact, start the test and separate after
  it; a setup on a prober that is used by hand waits (D10: the session of the WP agent says it).
- The UI shows what the Supervisor does through `phase`, `testId` and `hold` of a setup: the line of the card
  (`EpicSvtTestSetupQueue.supervisorLineOf`) knows `running`, `starting` and a hold, and shows nothing for another phase;
  the column "Queue" shows a hold as a warning with its reason. A new step of the prober is best a new `phase` of the
  contract (with its text in `supervisorLineOf`) or a `hold.reason` that says what the prober does; `setupsOf` of the UI
  already passes a state of another version on without breaking.
