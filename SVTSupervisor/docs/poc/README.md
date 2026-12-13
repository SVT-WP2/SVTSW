# SVTSupervisor PoC: start here

The start page for anyone, person or AI agent, who works on a ticket of the proof of concept of the Supervisor: feature
[#471](https://github.com/SVT-WP2/SVTSW/issues/471) and its sub-issues. The tickets are written to be done one per
session, by somebody who has not seen the discussion behind them. This page and [progress.md](progress.md) carry what
one session must pass to the next.

## Read, in this order

1. **The ticket.** It names what to read for it, what to build, the tests, and when it is done.
2. **This page**, then **[progress.md](progress.md)**: what earlier tickets did differently from their text, and what
   they found. It wins over a ticket where they differ, because it is newer.
3. **The plan**: [#471](https://github.com/SVT-WP2/SVTSW/issues/471). Above all the decisions D1 to D18, "What the
   Supervisor does for one setup", and the state document. In the tickets, Q1 is #484, Q2 is #485, Q3 is #486, Q4 is
   #487, Q5 is #488, Q6 is #489, Q7 is #490 and Q8 is #491.
4. **The model**: the Supervisor copies the frame of the agent of a test setup,
   [TestProcessingAgent](../../../TestProcessingAgent/README.md). Its [CLAUDE.md](../../../TestProcessingAgent/CLAUDE.md),
   [architecture.md](../../../TestProcessingAgent/docs/architecture.md) and [messages.md](../../../TestProcessingAgent/docs/messages.md)
   explain the parts that the Supervisor has too, and `StartTest`, `AbortTest` and the state of an agent, which the
   Supervisor uses.
5. **The DB side**: the queue of Q1 in [DbAgentNext/docs/messages.md](../../../DbAgentNext/docs/messages.md)
   (`QueueSvtTests`, `FinishQueuedSvtTests`, `GetSvtTestQueue`).
6. **The code** the ticket names. [CLAUDE.md](../../CLAUDE.md) has the rules of the app, and
   [`svt.supervisor.kafka.yaml`](../../../Documentation/Kafka/svt.supervisor.kafka.yaml) is the authority for the Kafka
   contract: where it differs from the plan, the contract file wins.

## The tickets

| # | Ticket | Needs |
|---|---|---|
| [#484](https://github.com/SVT-WP2/SVTSW/issues/484) | Q1: DB :: SVT Tests :: Queue | phase 2 (#469) |
| [#485](https://github.com/SVT-WP2/SVTSW/issues/485) | Q2: SVTSupervisor :: Frame, Contract and State | phase 2 (#469) |
| [#486](https://github.com/SVT-WP2/SVTSW/issues/486) | Q3: SVTSupervisor :: Queues (RunTests, CancelTests and the Loop of a Setup) | #484, #485 |
| [#487](https://github.com/SVT-WP2/SVTSW/issues/487) | Q4: SVTSupervisor :: Image, Compose and Docs | #486 |
| [#488](https://github.com/SVT-WP2/SVTSW/issues/488) | Q5: UI :: BFF :: Supervisor Module (Requests and State Stream) | #485; #487 for the run by hand |
| [#489](https://github.com/SVT-WP2/SVTSW/issues/489) | Q6: UI :: SVT Tests :: Status Queued and the Queue of a Setup | #484, phase 3 (#470) |
| [#490](https://github.com/SVT-WP2/SVTSW/issues/490) | Q7: UI :: SVT Tests :: Run and Cancel through the Supervisor | #486 to #489 |
| [#491](https://github.com/SVT-WP2/SVTSW/issues/491) | Q8: UI :: SVT Tests :: Several Tests at Once and the Live Queue of a Setup | #490 |

They are done in the order of the table.

## Branches

- The feature branch is `471-svt-supervisor`, cut from `470-ui-test-processing` (phase 3: the UI of a test run). Each
  ticket is worked on a branch of its own and becomes one commit on the feature branch, subject `#<issue> :: <the
  ticket's title>`.
- The owner opens one pull request of the whole feature into `470-ui-test-processing`.
- Commit messages: `#<issue> :: <what the commit does>`. No AI attribution lines.

## Rules for every ticket

They come from the plan; the decision is in brackets.

- **The Supervisor owns the order and nothing else** ("Where it fits"). It never talks to a tool. The start and the
  finish of a test that an agent accepted are written by that agent alone. The Supervisor writes a result only for a
  test that no agent accepted (D8, D9, D13).
- **The queue lives in the DB (D2).** The memory of the Supervisor holds only what it can read again: the queue from
  the DB agent, the running tests from the state events of the agents.
- **One Supervisor serves an installation (D1).** A second instance is standby. Every instance watches the agents.
- **A request runs at most once.** No `@MessagePattern` on the request topic. A handler never runs inside the consumer
  loop. Nothing that was sent while the Supervisor was down is run later.
- **Nothing stops the Supervisor.** An error is a reply or a state. Only a wrong environment variable ends the start.
- **The contract file is the authority** for the Kafka interface, and changes in the same ticket as the behaviour. The
  docs describe what the code does today.
- **Nothing of `WPAgentNext/`, `WPTool/`, `WPAgent/`, `TestAgent/`, `ITS3TestAgent/`, `Shared/svt-tool-kit/` or
  `TestTools/` changes.** `DbAgentNext/` changes only in #484; `TestProcessingAgent/` only in #484 (so that it compiles)
  and in #486 (three refusals of `StartTest`).
- **The repository is public.** No real address, host name, password, token or person's name in code, tests, logs,
  examples or docs. Use the example addresses `192.0.2.x` and made-up names.
- **Plain English** in messages and docs: short sentences, no jargon that the reader has to look up. Every refusal of
  the Supervisor says what is wrong and what to do next.

## How to run the checks

The Supervisor (the e2e specs need the e2e broker: `docker compose -f ../Dev/docker-compose.e2e.yml up -d`):

```
cd SVTSupervisor
npm ci
npm run pre-pull-request
npx tsc -p tsconfig.spec.json --noEmit
SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e
```

A change of `Shared/svt-ts-types` is compiled by every app that uses it: run `npm run pre-pull-request` in `UI/`,
`DbAgentNext/`, `WPAgentNext/` and `TestProcessingAgent/` too, and the builds of `UI/`. A commit that touches
`SVTSupervisor/` needs `npm ci` in `SVTSupervisor/` of the checkout (the pre-commit hook lints it).

## When the ticket and the code disagree

- A small mistake (a file name, a line, a name that is taken, a test that cannot work as written): fix it in your work,
  and say what and why in [progress.md](progress.md).
- A question whose answer changes a Kafka message, a topic, a column, a type of `Shared/svt-ts-types`, an HTTP route, an
  environment variable or a file name that a later ticket or the UI relies on: stop and ask on the ticket.
- Never weaken a safety rule to make a test pass: at most once, no retry of a request, one test at a time per setup,
  the agent alone records the start and the finish of a test that it accepted.
