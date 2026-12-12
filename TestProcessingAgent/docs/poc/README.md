# TestProcessingAgent PoC: start here

The start page for anyone, person or AI agent, who works on a ticket of the proof of concept of the agent of a test
setup: feature [#469](https://github.com/SVT-WP2/SVTSW/issues/469) and its sub-issues. The tickets are written to be
done one per session, by somebody who has not seen the discussion behind them. This page and [progress.md](progress.md)
carry what one session must pass to the next.

## Read, in this order

1. **The ticket.** It names what to read for it, what to build, the tests, and when it is done.
2. **This page**, then **[progress.md](progress.md)**: what earlier tickets did differently from their text, and what
   they found. It wins over a ticket where they differ, because it is newer.
3. **The plan**: [#469](https://github.com/SVT-WP2/SVTSW/issues/469). Above all the decisions D1 to D17 and the state
   document. In the tickets, A1 is #473, A2 is #474, A3 is #475 and A4 is #476.
4. **The model**: this agent copies the frame of [WPAgentNext](../../../WPAgentNext/README.md). Its
   [CLAUDE.md](../../../WPAgentNext/CLAUDE.md) and [architecture.md](../../../WPAgentNext/docs/architecture.md) explain
   the parts that this agent has too.
5. **The tools** that the agent starts: the [tool contract](../../../Documentation/Tools/tool-contract.md) (above all
   "Test tools"), the [tool kit](../../../Shared/svt-tool-kit/README.md), the
   [Dummy tool](../../../TestTools/Dummy/README.md) and the notes of phase 1,
   [test-tools/progress.md](../../../Documentation/Tools/test-tools/progress.md).
6. **The code** the ticket names. [CLAUDE.md](../../CLAUDE.md) has the rules of the app, and
   [`svt.test-processing-agent.kafka.yaml`](../../../Documentation/Kafka/svt.test-processing-agent.kafka.yaml) is the
   authority for the Kafka contract: where it differs from the plan, the contract file wins.

## The tickets

| # | Ticket | Needs |
|---|---|---|
| [#481](https://github.com/SVT-WP2/SVTSW/issues/481) | A0: Shared :: Tool Kit :: serve --abort-at-end-of-input | |
| [#473](https://github.com/SVT-WP2/SVTSW/issues/473) | A1: DB :: SVT Tests :: Family of a Test Type, Result Message and Processing Data | |
| [#474](https://github.com/SVT-WP2/SVTSW/issues/474) | A2: TestProcessingAgent :: Frame, Contract and State | #473 |
| [#475](https://github.com/SVT-WP2/SVTSW/issues/475) | A3: TestProcessingAgent :: Tools and the Run of a Test | #474, #481, phase 1 (#465) |
| [#476](https://github.com/SVT-WP2/SVTSW/issues/476) | A4: TestProcessingAgent :: Image, Compose and Docs | #475 |

They are done in the order of the table.

## Branches

- The feature branch is `469-test-processing-agent`, cut from `465-dummy-test-tool` (phase 1: the tool kit and the
  Dummy tool). Each ticket is worked on a branch of its own and becomes one commit on the feature branch, subject
  `#<issue> :: <the ticket's title>`.
- The owner opens one pull request of the whole feature into `465-dummy-test-tool`.
- Commit messages: `#<issue> :: <what the commit does>`. No AI attribution lines.
- **The tool kit and the Dummy tool change only in #481** (`Shared/svt-tool-kit/`, `TestTools/`). When an agent ticket
  finds that a tool must change, it stops and says so.

## Rules for every ticket

They come from the plan; the decision is in brackets.

- **One generic agent, one instance per test setup (D1, D2).** An instance is configured with the id of its setup, and a
  request names the setup in `data.testSetupId`. A family brings only a tool.
- **The tool does the test (D12, D13).** The agent never talks to the hardware. It starts one tool process per test,
  reads its progress, and records the start and the finish of the test in the DB, through the DB agent.
- **A request runs at most once.** No `@MessagePattern` on the agent's request topic. A handler never runs inside the
  consumer loop. Nothing that was sent while the agent was down is run later.
- **Nothing stops the agent.** An error is a reply or a state. Only a wrong environment variable ends the start.
- **One DB, through the DB agent.** The agent has no database. On its computer there are only the files of the tests
  (D11) and the note of the test that runs (D14), both from #475.
- **The contract file is the authority** for the Kafka interface, and changes in the same ticket as the behaviour. The
  docs describe what the code does today.
- **Nothing of `WPAgentNext/`, `DbAgentNext/` (but #473), `WPTool/`, `WPAgent/`, `TestAgent/` or `ITS3TestAgent/`
  changes**, and the agent imports nothing from them.
- **The repository is public.** No real address, host name, password, token or person's name in code, tests, logs,
  examples or docs. Use the example addresses `192.0.2.x` and made-up names.
- **Plain English** in messages and docs: short sentences, no jargon that the reader has to look up. Every refusal of
  the agent says what is wrong and what to do next.

## How to run the checks

The agent (the e2e specs need the e2e broker: `docker compose -f ../Dev/docker-compose.e2e.yml up -d`; from #475 also
the Dummy tool installed in a Python 3.12 environment, its `dummytool` first in the `PATH` or its command line in
`SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL`; see the README of the agent):

```
cd TestProcessingAgent
npm ci
npm run pre-pull-request
SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e
```

A change of `Shared/svt-ts-types` is compiled by every app that uses it: run `npm run pre-pull-request` in `UI/`,
`DbAgentNext/` and `WPAgentNext/` too. The DB agent: `npm run pre-pull-request` and `npm run e2e` (PostgreSQL) in
`DbAgentNext/`. The tool kit and the Dummy tool: their READMEs.

## When the ticket and the code disagree

- A small mistake (a file name, a line, a name that is taken, a test that cannot work as written): fix it in your work,
  and say what and why in [progress.md](progress.md).
- A question whose answer changes a Kafka message, a topic, a column, a type of `Shared/svt-ts-types`, an environment
  variable or a file name that a later ticket or the UI relies on: stop and ask on the ticket.
- Never weaken a safety rule to make a test pass: at most once, no retry, one test at a time, the record of the start
  and of the finish.
