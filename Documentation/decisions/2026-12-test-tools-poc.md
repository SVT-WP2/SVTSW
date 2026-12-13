# 2026-12: the test tools, proof of concept

**Decided 2026-12-12.** A proof of concept of a **test tool**, with a shared Python kit for every tool and a first family, Dummy, that simulates a measurement. The feature is [#465](https://github.com/SVT-WP2/SVTSW/issues/465), with its tickets [#466](https://github.com/SVT-WP2/SVTSW/issues/466), [#467](https://github.com/SVT-WP2/SVTSW/issues/467) and [#468](https://github.com/SVT-WP2/SVTSW/issues/468). Who works on a ticket starts at [Tools/test-tools](../Tools/test-tools/README.md). It builds on the [tool contract](../Tools/tool-contract.md) and on the frame of the WP tool ([2026-11-wp-tool-phase-1](2026-11-wp-tool-phase-1.md)).

## Goal

A proof of concept of a **test tool**: a command-line program that runs the tests of one test family on one test setup, with no Kafka, no DB and no users. The first family is **Dummy**: it simulates a measurement (a voltage sweep), so that the whole chain above it can be built and shown without hardware.

Two things come out of this feature:

1. `Shared/svt-tool-kit/`: a small Python package that gives every tool the modes and the JSON lines of the [tool contract](../Tools/tool-contract.md), an abort, and the command `RunTest`. A team that writes a test family writes only its test functions.
2. `TestTools/Dummy/`: the Dummy tool, built on the kit. It is the example that the ITS3 team copies when it writes the ITS3 tool.

## Where it fits

The final goal: a person creates tests in the UI and starts them; the SVT Supervisor orders them; a generic agent at each test setup runs them through the tool of their family and records the result.

```mermaid
flowchart TB
    UI["Web UI and BFF"] --> K(["Kafka"])
    SUP["SVTSupervisor/ (NestJS)<br/>one queue per test setup"] <--> K
    DBA["DB agent"] <--> K
    K <--> A1["TestProcessingAgent/ (NestJS)<br/>one instance per test setup"]
    A1 -->|"JSON lines"| TOOL["a test tool (Python)<br/>TestTools/Dummy, later ITS3, ..."]
    TOOL --> HW["the instruments of the setup"]
```

| Phase | What | Where | State |
|---|---|---|---|
| 1 | **The test tool: the kit, the test profile of the contract, the Dummy family** | `Shared/svt-tool-kit/`, `TestTools/Dummy/` | **this feature** |
| 2 | The generic agent of one test setup: it gets `StartTest { testId }`, reads the test and its two configurations from the DB agent, runs the tool, publishes its state, records start and finish. Built like WPAgentNext (one instance per setup, a mock agent, the tool as a child process) | `TestProcessingAgent/`, DB agent | next, own feature ticket |
| 3 | The UI: Run and Abort on a test, the status "Running" with progress | `UI/` | after 2 |
| 4 | The Supervisor: the queue of each setup (several setups at once, one test at a time on a setup), later the moves of the prober between two tests | `SVTSupervisor/` | after 3 |
| 5 | The ITS3 tool, written by the ITS3 team with the kit, then the tools of the other families | the family's folder | after the chain works with Dummy |

Who owns what: the **Supervisor** decides when and in which order; the **agent** knows its setup, the users and the DB; the **tool** knows how to run one test on one device and nothing else.

## Decisions

"Owner" means decided by the owner of this feature on 2026-12-12. "Proposed" means the design of this plan: it holds unless the owner changes it on #465.

| # | Decision | Status |
|---|---|---|
| D1 | One generic agent per test setup (`TestProcessingAgent/`, NestJS), the same code for every family. A family delivers only a tool. No own agent and no own Kafka interface per family | Owner |
| D2 | A tool is written in Python. The Dummy tool is `TestTools/Dummy/`. The ITS3 team adopts the pattern after the chain works with Dummy | Owner |
| D3 | The shared code of the tools is the Python package `Shared/svt-tool-kit/` (import name `svt_tool_kit`). Its frame is copied from `WPTool/wptool/`. The WP tool does not change and does not use the kit | Proposed |
| D4 | The tool contract becomes draft 0.2. It adds: a control line `abort`, the field `interruptible` of a command, the field `profiles` of `ready` and `describe`, and the profile `test/0.1`. A tool of 0.1 (the WP tool) stays valid | Proposed |
| D5 | The profile `test/0.1`: one command `RunTest` with `testType`, `testConfig`, `setupConfig`, `dut`, `outputDir` and `meta`. `progress` events during the test. `describe` lists the family and its test types | Proposed |
| D6 | The two configurations travel as the DB holds them: a text with JSON or JSON5. A tool also accepts an object (for a script file at the bench). The tool parses; the agent never looks inside | Proposed |
| D7 | The outcome of `RunTest`: an `Error` reply means that nothing ran. A `Success` reply carries `resultStatus`, one of `SUCCESS`, `PARTIAL_SUCCESS`, `FAILURE`, `ERROR`, `CANCELLED` (the values of the DB enum `testResultStatus`). No reply (the tool died or was killed) means that the state of the setup is unknown | Proposed |
| D8 | Abort: the host writes `{"control": "abort", "id": "<request id>"}`. The test stops at its next abort point, its clean-up runs, and the one reply of `RunTest` says `CANCELLED`; the tool keeps running. Ctrl+C and a signal stop a running test through its clean-up, then the tool ends. The end of the input stays as in 0.1: the running test finishes first, so a test can be piped into the tool, and a test survives the end of its host | Proposed |
| D9 | A tool leaves its setup safe on every way out of a test: the kit runs the clean-up functions of the test after success, failure, abort, an exception, Ctrl+C and a signal | Proposed |
| D10 | The kit writes `result.json` into the output folder of every test that started: the outcome, the times, the device, both configurations as used, the files | Proposed |
| D11 | A tool knows no DB id. `dut.name` is the name that people use for the device; `meta` is copied into `result.json` unread | Proposed |
| D12 | Python 3.12, Linux and Windows. The kit needs PyYAML only; JSON5 is an optional extra | Proposed |

**Changed later, the end of the input of D8.** Decision D14 of [#469](https://github.com/SVT-WP2/SVTSW/issues/469) (a
test does not outlive its agent) and [#481](https://github.com/SVT-WP2/SVTSW/issues/481) added the option
`serve --abort-at-end-of-input`, and a host starts its tools with it: then the end of the input (the host closed it,
or died) stops the running test through its clean-up, and a test does not survive the end of its host. Without the
option the end of the input stays as D8 says, so a test can still be piped into the tool. See the
[tool contract](../Tools/tool-contract.md), rule 8.

## The profile in one example

`>` is a line of the host, `<` a line of the tool. The addresses are example addresses.

```text
< {"event": "ready", "tool": "dummy-tool", "version": "0.1.0", "contract": "0.2", "profiles": ["test/0.1"]}
< {"event": "status", "data": {}}
> {"id": "7", "command": "RunTest", "params": {"testType": "VoltageSweep", "testConfig": "{\"startVoltage\": 10, \"stopVoltage\": 100, \"stepVoltage\": 5, \"settleSeconds\": 1}", "setupConfig": "{\"powerSupply\": {\"model\": \"SIM-PS-100\", \"address\": \"192.0.2.21\", \"maxVoltage\": 120}, \"voltmeter\": {\"model\": \"SIM-VM-6\", \"address\": \"192.0.2.20\"}}", "dut": {"name": "CHIP-0001"}, "outputDir": "/data/svt-tests/000123"}}
< {"id": "7", "event": "progress", "data": {"step": 1, "totalSteps": 19, "percent": 5.3, "message": "10 V"}}
< {"id": "7", "event": "progress", "data": {"step": 2, "totalSteps": 19, "percent": 10.5, "message": "15 V"}}
> {"control": "abort", "id": "7"}
< {"id": "7", "status": "Success", "data": {"message": "VoltageSweep CANCELLED: after step 2 of 19", "resultStatus": "CANCELLED", "testType": "VoltageSweep", "startedAt": "2026-12-12T10:00:00.000Z", "finishedAt": "2026-12-12T10:00:02.100Z", "outputDir": "/data/svt-tests/000123", "files": ["instruments.log", "result.json", "sweep.csv"], "summary": {"points": 2, "plannedPoints": 19, "minCurrent_A": 0.010012, "maxCurrent_A": 0.014968, "resistance_Ohm": 1000.4}}}
```

The numbers of the summary are examples. The test waits 1 s at each point here, so every `progress` event passes the limit of the kit (one event per 0.5 s).

## Tickets

| # | Ticket | Branch | Needs |
|---|---|---|---|
| [#466](https://github.com/SVT-WP2/SVTSW/issues/466) | Shared :: Tool Kit :: Frame of a Tool (Modes, Engine, JSON Lines) | `466-tool-kit-frame` | the feature branch |
| [#467](https://github.com/SVT-WP2/SVTSW/issues/467) | Shared :: Tool Kit :: Abort and the Test Profile (RunTest) | `467-tool-kit-test-profile` | #466 |
| [#468](https://github.com/SVT-WP2/SVTSW/issues/468) | Test Tools :: Dummy :: Simulated Test Family | `468-dummy-test-tool` | #467 |

The feature branch `465-dummy-test-tool` is cut from `425-wp-agent-next` (it has the newest `WPTool/`, which #466 copies from). The owner of the feature, or the session that runs the tickets for the owner, creates it before #466 starts; a ticket never creates it.

**How the tickets land.** The tickets are done one after the other. Each ticket is done on its own branch, cut from the tip of `465-dummy-test-tool`, and checked with the local checks (the commands of the start page, with Python 3.12 on Linux). The session that runs the tickets for the owner has each one reviewed, and squashes it into **one commit per ticket** on `465-dummy-test-tool`. Nothing is pushed per ticket, and there is no pull request per ticket. When the three tickets are in, the owner opens **one pull request of the whole feature** into `425-wp-agent-next`; CI on Linux and Windows runs there.

Each ticket is written for an AI agent working alone in one session: it names what to read, what to build, the tests and when it is done. Between sessions, the notes go into [progress.md](../Tools/test-tools/progress.md) (#466 creates it).

## Done when

- [ ] `dummytool describe` lists the family `Dummy`, the profile `test/0.1`, and the test types `VoltageSweep` and `SelfCheck` with the keys of their two configurations.
- [ ] `dummytool run examples/run-voltage-sweep.yaml` runs a sweep at the bench and leaves `sweep.csv` and `result.json` in the output folder.
- [ ] In `serve` mode a `RunTest` sends `progress` events and one reply; an abort line ends the test with `CANCELLED` and the tool keeps running.
- [ ] The switches of the Dummy configuration make a test fail, break, hang or crash, so that a host can try each outcome of D7 without hardware.
- [ ] A person who has not seen this plan can write a new test type with `TestTools/README.md` alone.
- [ ] CI is green on Linux and Windows for `Shared/svt-tool-kit/` and `TestTools/Dummy/`.
- [ ] Nothing of `WPTool/`, `WPAgent/`, `WPAgentNext/`, `TestAgent/` and `ITS3TestAgent/` changed.

## Not in this feature

- `TestProcessingAgent/`, the DB changes it needs, the UI and `SVTSupervisor/` (phases 2 to 4).
- The ITS3 tool, and any change of `ITS3TestAgent/` or `TestAgent/`.
- Moving the WP tool onto the kit.
- A Python client for a script that drives a test tool (the WP tool has one, `WPTool/wptool/client.py`).

## Open points for the later phases

- Which tool runs a test type: `SvtTestType` has only a name today. The tool reports its `family` and its test types in `describe`; the DB needs the family of a test type.
- How an agent names its setup: `SvtTestSetup.name` can be empty and is not unique.
- What `pathToResult` means for a setup in another laboratory. For now it is the output folder on the computer of the setup.
- The queue of the Supervisor needs a "run requested" state of a test in the DB. **Answered by [#471](https://github.com/SVT-WP2/SVTSW/issues/471):** the columns `queuedAt` and `queuedByUserId` of `SvtTestList` and the state `QUEUED` (#484).
- The Python version on the computers of the ITS3 setup (the kit needs 3.12).
- The reader of `describe` in WPAgentNext (`WPAgentNext/src/modules/commands/svt-wp-agent-next-tool-describe.models.ts`) expects the WP tool's own fields (`kind`, `movesChuck`, `needsConnection`) and knows no parameter type `array` or `document`. The agent of a setup copies the frame of WPAgentNext, and writes its own reader of `describe`.
