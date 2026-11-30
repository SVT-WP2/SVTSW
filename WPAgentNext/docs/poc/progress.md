# WPAgentNext PoC: progress notes

What each ticket of [#425](https://github.com/SVT-WP2/SVTSW/issues/425) did, what it found, and what the next ones must know. Every pull request of a ticket updates this page. Add to it; do not rewrite what an earlier ticket wrote, except to mark a point as done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Pull request | Note |
|---|---|---|---|
| [#426](https://github.com/SVT-WP2/SVTSW/issues/426) W1 | done | [#440](https://github.com/SVT-WP2/SVTSW/pull/440), squash-merged into `405-wp-tool` as `6baaffcb` | its notes are in `Documentation/Tools/wp-tool/progress.md` |
| [#427](https://github.com/SVT-WP2/SVTSW/issues/427) D1 | not started | | |
| [#428](https://github.com/SVT-WP2/SVTSW/issues/428) N1 | not started | | |
| [#441](https://github.com/SVT-WP2/SVTSW/issues/441) M1 | not started | | |
| [#429](https://github.com/SVT-WP2/SVTSW/issues/429) N2 | not started | | |
| [#430](https://github.com/SVT-WP2/SVTSW/issues/430) N3 | not started | | |
| [#431](https://github.com/SVT-WP2/SVTSW/issues/431) N4 | not started | | |
| [#432](https://github.com/SVT-WP2/SVTSW/issues/432) N5 | not started | | |
| [#433](https://github.com/SVT-WP2/SVTSW/issues/433) N6 | not started | | |
| [#434](https://github.com/SVT-WP2/SVTSW/issues/434) N7 | not started | | |
| [#435](https://github.com/SVT-WP2/SVTSW/issues/435) U1 | not started | | |
| [#436](https://github.com/SVT-WP2/SVTSW/issues/436) U2 | not started | | |
| [#437](https://github.com/SVT-WP2/SVTSW/issues/437) U3 | not started | | |
| [#438](https://github.com/SVT-WP2/SVTSW/issues/438) P1 | not started | | a run by a person |

## Changes to the tickets

What a ticket did differently from its text, and why. Later tickets build on what was done, not on the text.

Nothing yet.

## Notes for later tickets

What a ticket learned that a later one needs: a name that was chosen, a helper that exists, a trap.

- **Known when the plan was written (29 Nov 2026).** The tickets were written from the code of `405-wp-tool` at `95a857c5`. At that commit `ShowStatus` needs no connection, and the tool connects for `call` only when a command needs it. The run of the tool on the real prober had not happened yet.
- **The record of WPMIT.** Its `hostName` on the servers holds only a part of the host name, because the old system service adds a prefix. The new agent uses a record as it is. So the PoC run uses a record in the local database of the local stack, and the records of the servers stay as they are ([#434](https://github.com/SVT-WP2/SVTSW/issues/434), [#438](https://github.com/SVT-WP2/SVTSW/issues/438)).
- **`Dev/docker-compose.swtsw.yml`** still built the old C++ DB agent when the plan was written ([#434](https://github.com/SVT-WP2/SVTSW/issues/434)).

## Facts

What was learned on the machine, or from a library, that the simulator or the plan had wrong or did not know.

Nothing yet.

## Open points

Decisions that the plan left open on purpose. The run of [#438](https://github.com/SVT-WP2/SVTSW/issues/438) gives what is needed to decide them.

1. Which commands need a recorded wafer, and which need an alignment. Today: `InitProbing`, `AlignWafer`, `MoveChuckRowColumn` and `MoveChuckContact` need a wafer; `MoveChuckRowColumn` needs an alignment.
2. The period of the read during a session (5 s).
3. Whether a service of the new agent is switched on for the real machine, in which environment, and what then happens to the old listener of WPMIT and to the `hostName` of its record.
4. The order of the merges into `master`: the users and roles, the tool, then this branch.

Known limits, not decisions: the tool cannot stop a command that runs (the agent's way out of a tool that hangs is `RestartTool`); a session that a crashed agent left open stays open until that agent starts again, or until somebody closes it in the DB agent by hand (`WPAgentNext/docs/messages.md`).

## The PoC run

Filled by [#438](https://github.com/SVT-WP2/SVTSW/issues/438).
