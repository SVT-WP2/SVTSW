# Run an SVT test

**Goal.** A test of one device is in the database, from its creation to its result.

**Touches.** The [UI and its BFF](../../UI/docs/ARCHITECTURE.md), the
[DB agent](../../DbAgentNext/docs/README.md), the agent of the test setup
([TestProcessingAgent](../../TestProcessingAgent/README.md)) and the [test tool](../../TestTools/README.md) of the
family of the test.

**State of this flow: it works end to end for the Dummy family, from the UI.** The UI prepares and creates a test
(steps 1 to 6). **Run** in the list of tests sends `StartTest` to the agent of the setup through the BFF (step 7): the
agent records the start (step 8) and the finish (step 9). The list shows the test "Running" with its progress while it
runs, and its outcome when it ends; **Abort** ends it. The section [What is missing](#what-is-missing) says what is still
to build.

What the entities mean: [domain model §5](../domain-model.md#5-testing).

## Before you start

- **The device exists**: an ASIC, a chip or a chip block.
- **The DUT type exists.** The enum `dutType` has a value that is equal to the family type of the device (for a
  chip block: to its block type). See [Add an ASIC family type](add-asic-family-type.md), step 6.
- The test setup and the test type can exist already; steps 1 to 5 are done one time for each of them, not for
  each test.
- **For step 7: an agent serves the test setup** (a service `svt-test-processing-agent-<setup>` with the id of the
  setup), and **the test type names its tool**: `family` and `familyTestType` of `SvtTestType` are set (in the UI: the
  fields "Family" and "Test type in the tool" of a new test type, or "Edit family" on the page of a test type). For
  the Dummy family the script
  `TestProcessingAgent/scripts/seed-dummy.mjs` makes the setups, the test types with their configurations and the
  templates ([the runtime page](../../TestProcessingAgent/docs/runtime-and-deployment.md#two-dummy-setups-on-a-developer-computer)).
- The user who starts the test has the role `User` or above.

## Steps

| # | Service | What to do | Where (files, tables, messages) | Docs |
|---|---|---|---|---|
| 1 | UI → BFF → DB agent | Create the test setup with its first configuration, which becomes the default | page `/admin/svt-test/test-setups/list`; `POST /api/svt-test-setups`; `CreateSvtTestSetup`; tables `SvtTestSetup`, `SvtTestSetupConfig`, `SvtTestSetupDefaultConfig` | [DbAgentNext/docs/01 §6.7](../../DbAgentNext/docs/01-behaviour-decisions.md#67-svt-test-setups-test-types-templates) |
| 2 | UI → BFF → DB agent | Optional: add more configurations to the setup | `POST /api/svt-test-setup-configs`; `CreateSvtTestSetupConfig`; table `SvtTestSetupConfig` | same |
| 3 | UI → BFF → DB agent | Create the test type with its DUT types and its first configuration | page `/admin/svt-test/test-types/list`; `POST /api/svt-test-types`; `CreateSvtTestType`; tables `SvtTestType`, `SvtTestTypeDUTTypeList`, `SvtTestTypeConfig` | same |
| 4 | UI → BFF → DB agent | Optional: add more configurations to the test type | `POST /api/svt-test-type-configs`; `CreateSvtTestTypeConfig`; table `SvtTestTypeConfig` | same |
| 5 | UI → BFF → DB agent | Create a template: one DUT type with one test type configuration, enabled | page `/admin/svt-test/test-templates/list`; `POST /api/svt-test-templates`; `CreateSvtTestTemplate`; table `SvtTestTemplate` | same |
| 6 | UI → BFF → DB agent | Create the test. The dialog offers the enabled templates of the DUT type of the device, and sends the test type configuration of the chosen template with the setup configuration | page `/svt-tests`; `POST /api/svt-tests`; `CreateSvtTest` with `dutEntityName`, `dutId`, `testTypeConfigId`, `testSetupConfigId`, and the logged-in user in the header `svt_userId`; tables `SvtTestList` (`createdByUserId`: that user), `SvtTestListToEntityName`, `SvtTestListToEntityId` | [DbAgentNext/docs/01 §6.8](../../DbAgentNext/docs/01-behaviour-decisions.md#68-svt-tests) |
| 7 | a client → the agent of the setup | Start the test. The agent checks the user, its setup, the test (`GetSvtTestProcessingData`: it belongs to this setup, it never ran, its test type has a family), and that it has a tool of that family which knows `familyTestType`; one test at a time (a busy setup answers `423`). The client is the BFF, for **Run** in the lists of tests of the UI (the page `/svt-tests` and the page of a device; `POST /api/test-processing/tests/:testId/start`), or a person with `TestProcessingAgent/scripts/run-test.mjs start`. The UI shows the refusal of the agent as it is | `StartTest { testSetupId, testId }` on `svt.test-processing-agent.request`, header `svt_userId`; its refusals are in [the agent's messages](../../TestProcessingAgent/docs/messages.md#3-starttest) | [TestProcessingAgent/docs/messages.md](../../TestProcessingAgent/docs/messages.md) |
| 8 | the agent of the setup → DB agent | Record the start, then reply to `StartTest`. Then the agent starts the tool of the family (one process per test) with both configurations, and shows the progress in its state events | `UpdateSvtTestStart` with `id` and `update.startedAt`; column `SvtTestList.startedAt`. The run: `RunTest` of the [tool contract](../Tools/tool-contract.md); the state on `svt.test-processing-agent.state` | [DbAgentNext/docs/01 §6.8](../../DbAgentNext/docs/01-behaviour-decisions.md#68-svt-tests), [TestProcessingAgent/docs/architecture.md](../../TestProcessingAgent/docs/architecture.md#the-run-of-a-test) |
| 9 | the agent of the setup → DB agent | Record the finish: the time, the path to the result, the result status and the result message, from the reply of the tool, or the outcome of the agent when the tool gave none (an abort with `AbortTest`, a tool that crashed or hung, a stop of the agent) | `UpdateSvtTestFinish` with `id` and `update.finishedAt`, `update.pathToResult`, `update.testResultStatus`, `update.resultMessage`; columns of `SvtTestList`. The files of the test stay on the computer of the setup, in `pathToResult` | [the outcome table](../../TestProcessingAgent/docs/messages.md#the-run) |

The code of steps 1 to 6: the BFF controllers are in `UI/apps/epic-measure-api/src/modules/svt-test/controllers/`,
the handlers of the DB agent are in `DbAgentNext/src/modules/handlers/svt-test-*/` and `svt-tests/`, and the UI
libraries are in `UI/libs/epic-ui/shared/svt-tests/`. Steps 7 to 9: `TestProcessingAgent/src/modules/run/` (the slot,
the run, the outcome, the record) and `TestProcessingAgent/src/modules/handlers/tests/`; the tool of the Dummy family
is `TestTools/Dummy/`.

The status that the UI shows comes from the result status and the start time. The BFF derives it
(`resolveEpicSvtTestStatus` in `UI/libs/epic/entities/src/svt-tests/models/epic-svt-test-status.models.ts`):
`SUCCESS` and `PARTIAL_SUCCESS` are "Completed"; `FAILURE` and `ERROR` are "Failed"; `CANCELLED` is "Cancelled"; no
result and a start time (step 8) is "Running"; no result and no start time is "Pending". The finish time has no effect
on it. While an agent runs the test, the list shows its progress with it ("Running 37 %", the step and the message in
the tooltip, "Aborting" after **Abort**), from the state events of the agents; it reads the row of the test again when
the test starts, changes its phase and ends (`UI/docs/ARCHITECTURE.md`, §12, "The pages").

## Check

- After step 6: the page `/svt-tests` lists the test with the status "Pending" and the name of its creator in
  "Created By", and the details page of the device shows it.
- After step 7: **Run** shows the notice "Test <n> started on test setup <m>" (a refusal shows the text of the agent,
  for example "No agent serves test setup <m>"), and the row of the test shows "Running" with its percent, without a
  reload; the column "Agent" of `/admin/svt-test/test-setups/list` shows "Runs test <n>". With the script:
  `run-test.mjs start` prints `StartTestReply` with `Success`, and `run-test.mjs watch --setup <id>` shows the test
  `starting`, `running` with its progress, `recording`, then `free` with the test in `last`. The filter "Running" of
  `/svt-tests` finds the test.
- After step 9: the row of the test has `startedAt`, `finishedAt`, `testResultStatus`, `resultMessage` and
  `pathToResult`; the list shows "Completed", "Failed" or "Cancelled", and the result message in the column
  "Result". The e2e specs of
  `TestProcessingAgent/test-e2e/tool/` run every switch of the Dummy tool this way.

## What is missing

- **The files of a result in the UI.** The list shows `pathToResult`, a path on the computer of the setup; the UI does
  not show the files.
- **A queue.** A setup runs one test at a time and refuses a second one (`423`); nothing plans the tests. That is the
  Supervisor (phase 4, [#471](https://github.com/SVT-WP2/SVTSW/issues/471)).
- **Agents for real setups.** Only the Dummy family has a tool, and only Dummy setups have an agent service.
- **TestAgent is not connected** (it is not the agent of steps 7 to 9): it speaks another dialect to the DB agent
  (`TestAgent/svt_test_agent/db_client.py`: `GetAllChip`, `ResolveChipName`, `Create<chip name>Test`, the headers
  `correlationId` and `replyTopic`), and nothing sends it a command for a test that the UI created.
- **Decisions that are open** ([domain model §5.2](../domain-model.md#52-test)): the vocabulary of the result
  status, whether the DB agent enforces the order created, started, finished (the agent of a setup keeps it), what
  the path to the result points to (today a path on the computer of the setup, inside the container of its agent), and
  whether one test can have several devices.

## Pitfalls

- **The DB agent does not enforce the order.** A finish before a start is recorded and logged. A second start or
  finish replaces the first. The agent of a setup keeps the order: it runs only a test that never started, records the
  start before the run and the finish after it, and gives every started test a finish.
- **A test runs once.** To run the same configuration again, create a new test.
- **A message that ends with "The state of the setup is unknown: a person must look at it"** means that the tool did
  not end cleanly: look at the setup before the next test
  ([the runtime page](../../TestProcessingAgent/docs/runtime-and-deployment.md#a-test-that-ends-with-the-state-of-the-setup-is-unknown)).
- **`CANCELLED` exists only in a database that has migration 2** of the DB agent.
- **A template has no id in the test.** The test keeps the test type configuration; a template that is disabled
  later does not change the test.
