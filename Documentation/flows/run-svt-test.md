# Run an SVT test

**Goal.** A test of one device is in the database, from its creation to its result.

**Touches.** The [UI and its BFF](../../UI/docs/ARCHITECTURE.md), the
[DB agent](../../DbAgentNext/docs/README.md), the [Supervisor](../../SVTSupervisor/README.md), the agent of the test
setup ([TestProcessingAgent](../../TestProcessingAgent/README.md)) and the [test tool](../../TestTools/README.md) of the
family of the test.

**State of this flow: it works end to end for the Dummy family, and for the ITS3 family on the simulated ITS3 setup**
(the ITS3 tool on its stand-in, [#472](https://github.com/SVT-WP2/SVTSW/issues/472)). The UI prepares and creates a test
(steps 1 to 6). Then a person asks the Supervisor to run it (steps 7 to 11): **Run** in the lists of tests of the UI
([#490](https://github.com/SVT-WP2/SVTSW/issues/490), Q7), or the script `SVTSupervisor/scripts/supervisor.mjs`. The
Supervisor starts each test of a setup when the agent of that setup is free, in the order of the queue, several setups
at the same time ([#471](https://github.com/SVT-WP2/SVTSW/issues/471)). **The UI never sends `StartTest` itself**: the
Supervisor does. Only a person with the script of the agent can still start a test directly
([below](#a-direct-start-a-script-only)).

The agent records the start (step 9) and the finish (step 10). The list shows the test "Running" with its
progress while it runs, and its outcome when it ends; **Abort** ends it. The section
[What is missing](#what-is-missing) says what is still to build.

What the entities mean: [domain model §5](../domain-model.md#5-testing).

## Before you start

- **The device exists**: an ASIC, a chip or a chip block.
- **The DUT type exists.** The enum `dutType` has a value that is equal to the family type of the device (for a
  chip block: to its block type). See [Add an ASIC family type](add-asic-family-type.md), step 6.
- The test setup and the test type can exist already; steps 1 to 5 are done one time for each of them, not for
  each test.
- **For step 7: the Supervisor runs** (the service `svt-supervisor`, [its runtime page](../../SVTSupervisor/docs/runtime-and-deployment.md#two-dummy-setups-and-the-supervisor-on-a-developer-computer)),
  and the DB agent has migration 10 (the queue).
- **For step 8: an agent serves the test setup** (a service `svt-test-processing-agent-<setup>` with the id of the
  setup), and **the test type names its tool**: `family` and `familyTestType` of `SvtTestType` are set (in the UI: the
  fields "Family" and "Test type in the tool" of a new test type, or "Edit family" on the page of a test type). For
  the Dummy family the script
  `TestProcessingAgent/scripts/seed-dummy.mjs` makes the setups, the test types with their configurations and the
  templates
  ([the runtime page](../../TestProcessingAgent/docs/runtime-and-deployment.md#two-dummy-setups-on-a-developer-computer));
  for the ITS3 family `TestProcessingAgent/scripts/seed-its3.mjs` does it from the catalogue of the ITS3 tool
  ([A simulated ITS3 setup](../../TestProcessingAgent/docs/runtime-and-deployment.md#a-simulated-its3-setup)).
- The user who queues or starts the test has the role `User` or above.

## Steps

| # | Service | What to do | Where (files, tables, messages) | Docs |
|---|---|---|---|---|
| 1 | UI → BFF → DB agent | Create the test setup with its first configuration, which becomes the default | page `/admin/svt-test/test-setups/list`; `POST /api/svt-test-setups`; `CreateSvtTestSetup`; tables `SvtTestSetup`, `SvtTestSetupConfig`, `SvtTestSetupDefaultConfig` | [DbAgentNext/docs/01 §6.7](../../DbAgentNext/docs/01-behaviour-decisions.md#67-svt-test-setups-test-types-templates) |
| 2 | UI → BFF → DB agent | Optional: add more configurations to the setup | `POST /api/svt-test-setup-configs`; `CreateSvtTestSetupConfig`; table `SvtTestSetupConfig` | same |
| 3 | UI → BFF → DB agent | Create the test type with its DUT types and its first configuration | page `/admin/svt-test/test-types/list`; `POST /api/svt-test-types`; `CreateSvtTestType`; tables `SvtTestType`, `SvtTestTypeDUTTypeList`, `SvtTestTypeConfig` | same |
| 4 | UI → BFF → DB agent | Optional: add more configurations to the test type | `POST /api/svt-test-type-configs`; `CreateSvtTestTypeConfig`; table `SvtTestTypeConfig` | same |
| 5 | UI → BFF → DB agent | Create a template: one DUT type with one test type configuration, enabled | page `/admin/svt-test/test-templates/list`; `POST /api/svt-test-templates`; `CreateSvtTestTemplate`; table `SvtTestTemplate` | same |
| 6 | UI → BFF → DB agent | Create the test. The dialog offers the enabled templates of the DUT type of the device, and sends the test type configuration of the chosen template with the setup configuration | page `/svt-tests`; `POST /api/svt-tests`; `CreateSvtTest` with `dutEntityName`, `dutId`, `testTypeConfigId`, `testSetupConfigId`, and the logged-in user in the header `svt_userId`; tables `SvtTestList` (`createdByUserId`: that user), `SvtTestListToEntityName`, `SvtTestListToEntityId` | [DbAgentNext/docs/01 §6.8](../../DbAgentNext/docs/01-behaviour-decisions.md#68-svt-tests) |
| 7 | UI → BFF → the Supervisor → DB agent | Queue the test: it waits in the queue of its setup (the setup of its setup configuration). The Supervisor checks the user, and the DB agent queues only a test that is `PENDING`; the answer has one item per test (`queued`, or `refused` with the reason). In the UI: **Run** of a Pending test in `/svt-tests` or on the page of a device (no question; the notice "Test <n> is in the queue of test setup <m>"), or **Run selected** for up to 100 picked tests at once ([#491](https://github.com/SVT-WP2/SVTSW/issues/491)); or a person with `SVTSupervisor/scripts/supervisor.mjs run` | `POST /api/supervisor/tests/run` (#488), then `RunTests { testIds }` on `svt.supervisor.request`, header `svt_userId`; `QueueSvtTests { ids }`: columns `SvtTestList.queuedAt` and `queuedByUserId`, the state `QUEUED` | [SVTSupervisor/docs/messages.md](../../SVTSupervisor/docs/messages.md#3-runtests-and-canceltests), [DbAgentNext/docs/messages.md](../../DbAgentNext/docs/messages.md) |
| 8 | the Supervisor → the agent of the setup | The turn of the test: it is the first of the queue of its setup (by `queuedAt`, then the id), and the agent of the setup is online and free. The Supervisor sends `StartTest` with the user who queued the test. The agent checks the user, its setup, the test (`GetSvtTestProcessingData`: it belongs to this setup, it never ran, its test type has a family), and that it has a tool of that family which knows `familyTestType`. A refusal for good (`401`, `403`, `404`, `409`) ends the waiting test with `ERROR` and the reason of the agent, and the next test comes; "busy" (`423`) and "later" (`400`, `500`, `503`, no answer) keep the test first, and the state of the Supervisor says why its queue waits | `StartTest { testSetupId, testId }` on `svt.test-processing-agent.request`, header `svt_userId`; the end in the queue: `FinishQueuedSvtTests` (`ERROR`); the state on `svt.supervisor.state` | [SVTSupervisor/docs/architecture.md](../../SVTSupervisor/docs/architecture.md#the-loop-of-a-setup), [the agent's messages](../../TestProcessingAgent/docs/messages.md#3-starttest) |
| 9 | the agent of the setup → DB agent | Record the start, then reply to `StartTest`: the test leaves the queue (it is `RUNNING`). Then the agent starts the tool of the family (one process per test) with both configurations, and shows the progress in its state events | `UpdateSvtTestStart` with `id` and `update.startedAt`; column `SvtTestList.startedAt`. The run: `RunTest` of the [tool contract](../Tools/tool-contract.md); the state on `svt.test-processing-agent.state` | [DbAgentNext/docs/01 §6.8](../../DbAgentNext/docs/01-behaviour-decisions.md#68-svt-tests), [TestProcessingAgent/docs/architecture.md](../../TestProcessingAgent/docs/architecture.md#the-run-of-a-test) |
| 10 | the agent of the setup → DB agent | Record the finish: the time, the path to the result, the result status and the result message, from the reply of the tool, or the outcome of the agent when the tool gave none (an abort with `AbortTest`, a tool that crashed or hung, a stop of the agent) | `UpdateSvtTestFinish` with `id` and `update.finishedAt`, `update.pathToResult`, `update.testResultStatus`, `update.resultMessage`; columns of `SvtTestList`. The files of the test stay on the computer of the setup, in `pathToResult` | [the outcome table](../../TestProcessingAgent/docs/messages.md#the-run) |
| 11 | the agent → the Supervisor | The next test: the state event of the agent that shows the test ended (`last`) frees the setup; the Supervisor reads the queue again and goes back to step 8 | `svt.test-processing-agent.state` | [SVTSupervisor/docs/architecture.md](../../SVTSupervisor/docs/architecture.md#the-loop-of-a-setup) |

**Cancel.** `CancelTests { testIds }` to the Supervisor (**Cancel** of a Queued test in the lists of the UI or in the
card "Queue" of a setup, after the question "Cancel test <n>?", or **Cancel selected** for the picked waiting and
running tests after one question with the two counts, `POST /api/supervisor/tests/cancel`; or `supervisor.mjs cancel`)
ends a waiting test without a run (`CANCELLED`, `Cancelled in the queue by user <id>`, through `FinishQueuedSvtTests`),
and sends `AbortTest` for a test that runs (its agent records the outcome, step 10). The **Abort** of the UI for a
running test keeps its direct way to the agent (`POST /api/test-processing/tests/:testId/abort`, D17 of #471), so that a
person can stop a measurement also when the Supervisor does not run.

The code of steps 1 to 6: the BFF controllers are in `UI/apps/epic-measure-api/src/modules/svt-test/controllers/`,
the handlers of the DB agent are in `DbAgentNext/src/modules/handlers/svt-test-*/` and `svt-tests/`, and the UI
libraries are in `UI/libs/epic-ui/shared/svt-tests/`. Steps 7, 8 and 11: `SVTSupervisor/src/modules/handlers/tests/`
(`RunTests`, `CancelTests`), `SVTSupervisor/src/modules/setups/` (the loop of each setup) and
`SVTSupervisor/src/modules/queue/` (the reads of the queue); the queue of the DB agent is in
`DbAgentNext/src/modules/handlers/svt-tests/`. Steps 8 to 10 on the side of the agent:
`TestProcessingAgent/src/modules/run/` (the slot, the run, the outcome, the record) and
`TestProcessingAgent/src/modules/handlers/tests/`; the tool of the Dummy family is `TestTools/Dummy/`, that of the ITS3
family `TestTools/ITS3/`.

The status that the UI shows comes from the result status, the start time and the request of a run. The BFF derives
it (`resolveEpicSvtTestStatus` in `UI/libs/epic/entities/src/svt-tests/models/epic-svt-test-status.models.ts`):

| The test has | Status |
|---|---|
| a result `SUCCESS` or `PARTIAL_SUCCESS` | Completed |
| a result `FAILURE` or `ERROR` | Failed |
| a result `CANCELLED` | Cancelled |
| no result, and a start time (step 9) | Running |
| no result, no start time, and `queuedAt` (step 7) | Queued |
| none of them | Pending |

The finish time has no effect on it. A waiting test shows its place in the queue when the Supervisor shows it ("Queued
(3)", the place and why the queue waits in the tooltip), from the event `supervisor` of the stream of the test setups.
The filter "Queued" of the lists finds the waiting tests (the state `QUEUED`), and "Pending" the tests that nobody asked
to run (`PENDING`). The lists show who asked to run a test and when ("Queued By",
"Queued At"), and the details page of a test setup shows its queue in the card "Queue": the waiting tests in their order,
read from the DB agent (`GET /api/svt-tests/queue`, `GetSvtTestQueue`), when the page opens and on Refresh
([#489](https://github.com/SVT-WP2/SVTSW/issues/489)). While an agent runs the test, the list shows its progress with
it ("Running 37 %", the step and the message in the tooltip, "Aborting" after **Abort**), from the state events of the
agents; it reads the row of the test again when the test starts, changes its phase and ends (`UI/docs/ARCHITECTURE.md`,
§12, "The pages").

### A direct start (a script only)

A person with `TestProcessingAgent/scripts/run-test.mjs start` sends `StartTest { testSetupId, testId }` with a user to
the agent of the setup itself, as in step 8, and the agent answers it; steps 9 and 10 follow. A busy setup answers
`423`, and nothing queues the test. A queued test that is started this way leaves the queue (it is `RUNNING`, and keeps
`queuedAt`); the Supervisor shows the setup running that test, and starts its next waiting test when it has ended. The
UI has no such way since [#490](https://github.com/SVT-WP2/SVTSW/issues/490): its BFF has no route that starts a test.

## Check

- After step 6: the page `/svt-tests` lists the test with the status "Pending" and the name of its creator in
  "Created By", and the details page of the device shows it.
- After step 7: **Run** of the UI shows the notice "Test <n> is in the queue of test setup <m>" (a refused test shows
  the text of the Supervisor as a warning; no Supervisor: `The Supervisor does not run: tests cannot be queued or
  cancelled now`, and the mark "The Supervisor does not run" next to the list); `supervisor.mjs run` prints `test <n>
  (setup <m>): queued`. The row of the test has `queuedAt` and `queuedByUserId`, and no start. While it waits,
  `/svt-tests` shows it "Queued (<place>)" without a reload, with "Queued At" and "Queued By", the filter "Queued" finds
  it, and the card "Queue" of the details page of its setup shows it at its place. `supervisor.mjs watch` shows the setup `starting` and `running` the first test of its
  queue, `<k> in the queue (<ids>)` for the others, or `waiting` with the reason when the first cannot start.
- After a direct start with the script: `run-test.mjs start` prints `StartTestReply` with `Success`.
- After step 9, either way: the row of the test shows "Running" with its percent, without a reload; the column "Agent"
  of `/admin/svt-test/test-setups/list` shows "Runs test <n>". `run-test.mjs watch --setup <id>` shows the test
  `starting`, `running` with its progress, `recording`, then `free` with the test in `last`. The filter "Running" of
  `/svt-tests` finds the test.
- After step 10: the row of the test has `startedAt`, `finishedAt`, `testResultStatus`, `resultMessage` and
  `pathToResult`; the list shows "Completed", "Failed" or "Cancelled", and the result message in the column
  "Result". The e2e specs of
  `TestProcessingAgent/test-e2e/tool/` run every switch of the Dummy tool this way. A cancelled waiting test has
  `CANCELLED` and no start; a test that its agent refused for good has `ERROR`, `The agent of test setup <m> refused the
  test: <message>`, and no start.

## What is missing

- **The files of a result in the UI.** The list shows `pathToResult`, a path on the computer of the setup; the UI does
  not show the files.
- **More of the UI of the queue.** A page of all queues, a change of the order of a queue, and a pause of a setup are
  not built ([#491](https://github.com/SVT-WP2/SVTSW/issues/491), "Not in this ticket"); neither is the creation of
  several tests with one click.
- **The prober between two tests.** The Supervisor does not move a wafer prober: a test of a setup on a prober needs the
  chuck at its die first. That is the next feature after #471.
- **The open points of [#471](https://github.com/SVT-WP2/SVTSW/issues/471)**: how the Supervisor knows that a person
  uses a bench setup by hand; who may cancel the tests of others (today every `User` may); what the queue shows for a
  test whose device is not at the setup yet.
- **Agents for real setups.** Two families have a tool, Dummy and ITS3; the Dummy setups and the simulated ITS3 setup
  (the ITS3 tool on its stand-in, no hardware) have an agent service. The agent of the real ITS3 setup is
  [#500](https://github.com/SVT-WP2/SVTSW/issues/500), its first run at the bench
  [#501](https://github.com/SVT-WP2/SVTSW/issues/501).
- **TestAgent is not connected** (it is not the agent of steps 8 to 10): it speaks another dialect to the DB agent
  (`TestAgent/svt_test_agent/db_client.py`: `GetAllChip`, `ResolveChipName`, `Create<chip name>Test`, the headers
  `correlationId` and `replyTopic`), and nothing sends it a command for a test that the UI created.
- **Decisions that are open** ([domain model §5.2](../domain-model.md#52-test)): the vocabulary of the result
  status, whether the DB agent enforces the whole order created, started, finished (it enforces a part since #484: see
  the pitfalls; the agent of a setup keeps the rest), what the path to the result points to (today a path on the computer of the setup, inside the container of its agent), and
  whether one test can have several devices.

## Pitfalls

- **The DB agent enforces only this about the order: a test that has a result does not start, and the queue writes
  only a test that is `PENDING` (`QueueSvtTests`) or `QUEUED` (`FinishQueuedSvtTests`)** (#484). A finish before a
  start is recorded and logged. A second start of a test without a result, and a second finish, replace the first.
  The agent of a setup keeps the order: it runs only a test that never started, records the start before the run and
  the finish after it, and gives every started test a finish.
- **A test runs once.** To run the same configuration again, create a new test.
- **A message that ends with "The state of the setup is unknown: a person must look at it"** means that the tool did
  not end cleanly: look at the setup before the next test
  ([the runtime page](../../TestProcessingAgent/docs/runtime-and-deployment.md#a-test-that-ends-with-the-state-of-the-setup-is-unknown)).
  **With the queue, the Supervisor starts the next waiting test as soon as the agent records the finish**, also after
  such a test: to look at the setup first, cancel the waiting tests of that setup (or stop the Supervisor)
  ([SVTSupervisor/docs/runtime-and-deployment.md](../../SVTSupervisor/docs/runtime-and-deployment.md#when-a-queue-waits)).
- **`CANCELLED` exists only in a database that has migration 2** of the DB agent.
- **A template has no id in the test.** The test keeps the test type configuration; a template that is disabled
  later does not change the test.
