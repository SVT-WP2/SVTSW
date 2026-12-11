# WPAgentNext PoC: start here

The start page for anyone, person or AI agent, who works on a ticket of the proof of concept of the new WP agent: feature [#425](https://github.com/SVT-WP2/SVTSW/issues/425) and its sub-issues. The tickets are written to be done one per session, by somebody who has not seen the discussion behind them. This page and [progress.md](progress.md) carry what one session must pass to the next.

## Read, in this order

1. **The ticket.** It names what to read for it, what to build, the tests, and when it is done.
2. **This page**, then **[progress.md](progress.md)**: what earlier tickets did differently from their text, and what they found. It wins over a ticket where they differ, because it is newer.
3. **The plan**: [2026-11-wp-agent-next-poc](../../../Documentation/decisions/2026-11-wp-agent-next-poc.md). Above all the decisions A1 to A21 that the ticket names, and the sections "The Kafka contract", "How a command runs" and "What can go wrong".
4. **Who owns which state, and why**: [2026-11-wp-state](../../../Documentation/decisions/2026-11-wp-state.md).
5. **The tool** that the agent starts: [WPTool/README.md](../../../WPTool/README.md), the [tool contract](../../../Documentation/Tools/tool-contract.md), and the tool's own notes, [wp-tool/progress.md](../../../Documentation/Tools/wp-tool/progress.md).
6. **The code** the ticket names, and the code of the earlier tickets. Once it exists, `WPAgentNext/CLAUDE.md` has the rules of the app, and `Documentation/Kafka/svt.wp-agent-next.kafka.yaml` is the authority for the Kafka contract: where it differs from the plan, the contract file wins.

## The tickets

| # | Ticket | Goes into | Needs |
|---|---|---|---|
| [#426](https://github.com/SVT-WP2/SVTSW/issues/426) | W1: WP Tool :: CLI :: Host Support | `405-wp-tool` | |
| [#427](https://github.com/SVT-WP2/SVTSW/issues/427) | D1: DB :: WPAgentNext :: Sessions and Wafer Alignment | `425-wp-agent-next` | |
| [#428](https://github.com/SVT-WP2/SVTSW/issues/428) | N1: WPAgentNext :: App, Kafka Layer and Contract | `425-wp-agent-next` | [#427](https://github.com/SVT-WP2/SVTSW/issues/427) |
| [#441](https://github.com/SVT-WP2/SVTSW/issues/441) | M1: WPAgentNext :: Mock Agent | `425-wp-agent-next` | [#428](https://github.com/SVT-WP2/SVTSW/issues/428), [#426](https://github.com/SVT-WP2/SVTSW/issues/426) |
| [#429](https://github.com/SVT-WP2/SVTSW/issues/429) | N2: WPAgentNext :: Tool Process and Command List | `425-wp-agent-next` | [#441](https://github.com/SVT-WP2/SVTSW/issues/441) |
| [#430](https://github.com/SVT-WP2/SVTSW/issues/430) | N3: WPAgentNext :: Commands and Live View | `425-wp-agent-next` | [#429](https://github.com/SVT-WP2/SVTSW/issues/429) |
| [#431](https://github.com/SVT-WP2/SVTSW/issues/431) | N4: WPAgentNext :: Old WPAgent Guard | `425-wp-agent-next` | [#430](https://github.com/SVT-WP2/SVTSW/issues/430) |
| [#432](https://github.com/SVT-WP2/SVTSW/issues/432) | N5: WPAgentNext :: Users, Roles and Sessions | `425-wp-agent-next` | [#431](https://github.com/SVT-WP2/SVTSW/issues/431) |
| [#433](https://github.com/SVT-WP2/SVTSW/issues/433) | N6: WPAgentNext :: Setup and Alignment | `425-wp-agent-next` | [#432](https://github.com/SVT-WP2/SVTSW/issues/432) |
| [#434](https://github.com/SVT-WP2/SVTSW/issues/434) | N7: WPAgentNext :: Image and Deployment | `425-wp-agent-next` | [#433](https://github.com/SVT-WP2/SVTSW/issues/433) |
| [#435](https://github.com/SVT-WP2/SVTSW/issues/435) | U1: UI :: WPAgentNext :: BFF Module | `425-wp-agent-next` | [#441](https://github.com/SVT-WP2/SVTSW/issues/441) |
| [#436](https://github.com/SVT-WP2/SVTSW/issues/436) | U2: UI :: WPAgentNext :: Machine Page, State and Session | `425-wp-agent-next` | [#435](https://github.com/SVT-WP2/SVTSW/issues/435) |
| [#437](https://github.com/SVT-WP2/SVTSW/issues/437) | U3: UI :: WPAgentNext :: Machine Page, Commands and Setup | `425-wp-agent-next` | [#436](https://github.com/SVT-WP2/SVTSW/issues/436) |
| [#459](https://github.com/SVT-WP2/SVTSW/issues/459) | WPAgentNext :: Shared Manual Session, Exclusive Sessions by Id | `425-wp-agent-next` | [#432](https://github.com/SVT-WP2/SVTSW/issues/432), [#433](https://github.com/SVT-WP2/SVTSW/issues/433), [#437](https://github.com/SVT-WP2/SVTSW/issues/437) |
| [#461](https://github.com/SVT-WP2/SVTSW/issues/461) | DB :: WP Project :: Alignment Project, Alignment Die Format and Update | `425-wp-agent-next` | |
| [#462](https://github.com/SVT-WP2/SVTSW/issues/462) | WPAgentNext :: Function Messages | `425-wp-agent-next` | [#459](https://github.com/SVT-WP2/SVTSW/issues/459), [#461](https://github.com/SVT-WP2/SVTSW/issues/461) |
| [#463](https://github.com/SVT-WP2/SVTSW/issues/463) | UI :: WPAgentNext :: Function Routes and Machine Page | `425-wp-agent-next` | [#462](https://github.com/SVT-WP2/SVTSW/issues/462) |
| [#464](https://github.com/SVT-WP2/SVTSW/issues/464) | WPAgentNext :: ExecuteCommand for Raw Commands Only | `425-wp-agent-next` | [#463](https://github.com/SVT-WP2/SVTSW/issues/463) |
| [#438](https://github.com/SVT-WP2/SVTSW/issues/438) | P1: WPAgentNext :: PoC Run | (a run by a person) | all |

They are done in the order of the table. After [#441](https://github.com/SVT-WP2/SVTSW/issues/441), two lines can run side by side: the agent ([#429](https://github.com/SVT-WP2/SVTSW/issues/429) to [#434](https://github.com/SVT-WP2/SVTSW/issues/434)) and the UI ([#435](https://github.com/SVT-WP2/SVTSW/issues/435) to [#437](https://github.com/SVT-WP2/SVTSW/issues/437)), which is built against the mock agent.

## Branches and pull requests

- The feature branch is `425-wp-agent-next`. It is cut from `405-wp-tool`, the branch of the WP tool, and its first commit holds these pages. Nothing of this plan reaches `master` before the PoC works.
- One pull request per ticket. Branch name `<issue>-<short-name>`, cut from `425-wp-agent-next` after the ticket before it was merged there. The pull request goes into `425-wp-agent-next`.
- **Merging.** After a ticket's independent review and the fixes of its findings, its pull request is squash-merged into `425-wp-agent-next`: one commit per ticket, subject `#<issue> :: <the ticket's title>`. `425-wp-agent-next` itself is merged by the owner only, after the PoC run.
- **A change of the tool is never part of an agent ticket.** `WPTool/` and `Shared/svt-wp-core/` change only in a ticket of their own, with a branch cut from `405-wp-tool` and a pull request into `405-wp-tool` ([#426](https://github.com/SVT-WP2/SVTSW/issues/426) is the first). After such a merge, `425-wp-agent-next` is rebased onto `405-wp-tool`. When an agent ticket finds that the tool must change, it stops and says so on the ticket.
- Title: `#<issue> :: <the ticket's title>`. Commit messages: `#<issue> :: <what the commit does>`. No AI attribution lines in commit messages.
- The pull request description says what was built, how it was tested (the commands and their result), and has a section **Notes for later tickets**. Copy those notes into [progress.md](progress.md) in the same pull request.
- CI must be green before a review is asked.

## Rules for every ticket

They come from the plan; the decision is in brackets.

- **Side by side (A1, A21).** Nothing of `WPAgent/` changes, and the new agent imports nothing from it. The old topics, the old agent and the old pages keep working.
- **The tool does the machine work (A4).** The agent never talks to SENTIO. It starts `wptool serve`, sends one request at a time, and never retries a command.
- **A request runs at most once (A6).** No `@MessagePattern` on the agent's request topic. A handler never runs inside the consumer loop. Nothing that was sent while the agent was down is run later.
- **The address of the machine is never kept (A3).** It is read from the DB before every connect. No config, no cache and no variable of the agent holds it; only the state document says what the tool is connected to.
- **The agent refuses only on what it owns (A8).** Users, roles, sessions, the tool, the connection, a running command, and what the DB says. Whether the chuck may move is the tool's question to SENTIO. The copy of the machine facts is for showing, never for deciding.
- **Nothing stops the agent (A15).** An error is a reply or a state. The agent never connects to the machine by itself.
- **One DB, through the DB agent.** The agent has no database and no state file. What cannot be rebuilt from SENTIO is written to the DB when it happens.
- **The contract file is the authority** for the Kafka interface, and changes in the same pull request as the behaviour. Docs describe what the code does today.
- **The mock agent follows the contract (A22).** A ticket that changes the contract changes the mock agent of [#441](https://github.com/SVT-WP2/SVTSW/issues/441) in the same pull request.
- **The repository is public.** No real machine address, host name, password, token or person's name in code, tests, logs, examples or pull requests. Use the example address `192.0.2.10` and made-up user names.
- **Plain English** in messages, docs and pull requests: short sentences, no jargon that the reader has to look up. Every refusal of the agent says what to do next.

## How to run the checks

The agent (from [#428](https://github.com/SVT-WP2/SVTSW/issues/428) on; the tool spec from [#429](https://github.com/SVT-WP2/SVTSW/issues/429) on needs Python 3.12 and the tool):

```
cd WPTool
pip install -r requirements.txt
cd ../WPAgentNext
npm ci
npm run pre-pull-request
npm run e2e
```

The DB agent:

```
cd DbAgentNext
npm run pre-pull-request
npm run e2e
```

The UI and the BFF (its lint also checks `Shared/svt-ts-types`, so run it after any change of the shared types):

```
cd UI
npm run pre-pull-request
npm run e2e::api
```

The tool: see [wp-tool/README.md](../../../Documentation/Tools/wp-tool/README.md).

## When the ticket and the code disagree

The tickets were written from the code of `405-wp-tool` at `95a857c5`, before any code of the agent existed, and they can be wrong.

- A small mistake (a file name, a line, a name that is taken, a test that cannot work as written): fix it in your work, and say what and why in the pull request and in [progress.md](progress.md).
- A rule that cannot hold, or a change of design (a new state, a new dependency, a change of a decision or of the contract that other tickets build on): stop and ask in a comment on the ticket.
- Never weaken a safety rule to make a test pass: at most once, no retry, no automatic connect, the session check, the guard of the DB agent, the tool's own checks.

## What only the machine can tell

The agent is built and tested on the simulator of the tool. Some things are known only from the real prober: how long commands take, how a lost machine shows, what the periodic read does to a person at the SENTIO screen. The run of [#438](https://github.com/SVT-WP2/SVTSW/issues/438) finds them; write every such fact into [progress.md](progress.md), section "Facts".
