# WPAgentNext PoC: progress notes

What each ticket of [#425](https://github.com/SVT-WP2/SVTSW/issues/425) did, what it found, and what the next ones must know. Every pull request of a ticket updates this page. Add to it; do not rewrite what an earlier ticket wrote, except to mark a point as done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Pull request | Note |
|---|---|---|---|
| [#426](https://github.com/SVT-WP2/SVTSW/issues/426) W1 | done | [#440](https://github.com/SVT-WP2/SVTSW/pull/440), squash-merged into `405-wp-tool` as `6baaffcb` | its notes are in `Documentation/Tools/wp-tool/progress.md` |
| [#427](https://github.com/SVT-WP2/SVTSW/issues/427) D1 | in review | [#442](https://github.com/SVT-WP2/SVTSW/pull/442) | migration 7, the four messages, the guard |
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

**#427 (D1).** The tables, the messages, the texts and the guard are as the ticket says. Small additions and fixes:

- `GetWpMachineOperatingData`: `wpMachineName` must be 1 to 50 characters after trimming (the length of the column;
  the ticket said "not empty"). A name that two machines have in different cases (the unique constraint of `name`
  is case-sensitive, so they can exist) is a `BadRequest`: `Wafer probe machine '<name>' names <n> machines
  (<names>): give each machine a name that differs in more than case`. The ticket did not cover it; the agent must not
  pick one of two records, because the address comes from the record.
- `CloseWpAgentSession` of an unknown machine answers `NotFound`, `Wafer probe machine <id> not found`, as the other
  three messages do (the ticket named it for `OpenWpAgentSession` and `AddWpAgentWaferAlignment` only).
- `AddWpAgentWaferAlignment`: `alignDieCol` and `alignDieRow` must be in the range of a PostgreSQL `integer`
  (`... must not be greater than 2147483647`), else the insert would end in `UnexpectedError`.
- `OpenWpAgentSession` checks the header before `data`, in the order of the ticket. `takeOver: null` is no take-over.
- The handlers check that the machine exists before the repository takes the lock: the lock takes the id as a
  PostgreSQL `integer`, and an id out of that range would fail there.
- The two existing setup writes read the machine again after the lock (`refresh: true`); without a race nothing
  changes.
- `closedByUserId` of a close is the user of the request, also for `AgentRestart` when a header is sent (the column
  note of the ticket, "null for `AgentRestart`", describes the agent's own close, which sends no header).
- `SVT_DB_WP_WAFER_LOADED` and `SVT_DB_WP_WAFER_UNLOADED` moved from `svt-db-wp-machines.repository.ts` to the load
  entity file (same barrel), so that the two WP repositories do not import each other. The trim of the user DTOs is
  now the shared `trimmedText` of `modules/dispatch`.
- The UI enums spec changed in two lines, not one: the title said "four more".
- `npm run db:schema:update:dump` compares an index by its name only (MikroORM 7.2.8): a changed column or `WHERE`
  of `WpAgentSession_machineId_open_idx` would not show. The e2e spec tests both rules of `WpAgentSession` on the
  database (`database-schema.md` §9 says so).
- The review (#443), on the owner's answer: `openedAt`, `closedAt` and `alignedAt` are stamped with
  `now() AT TIME ZONE 'utc'`, not `CURRENT_TIMESTAMP` as the ticket said ("as `SvtUser.createdAt`"), so that they are
  UTC whatever the `TimeZone` of the database. The columns stay `timestamp without time zone`.

## Notes for later tickets

What a ticket learned that a later one needs: a name that was chosen, a helper that exists, a trap.

- **Known when the plan was written (29 Nov 2026).** The tickets were written from the code of `405-wp-tool` at `95a857c5`. At that commit `ShowStatus` needs no connection, and the tool connects for `call` only when a command needs it. The run of the tool on the real prober had not happened yet.
- **The record of WPMIT.** Its `hostName` on the servers holds only a part of the host name, because the old system service adds a prefix. The new agent uses a record as it is. So the PoC run uses a record in the local database of the local stack, and the records of the servers stay as they are ([#434](https://github.com/SVT-WP2/SVTSW/issues/434), [#438](https://github.com/SVT-WP2/SVTSW/issues/438)).
- **`Dev/docker-compose.swtsw.yml`** still built the old C++ DB agent when the plan was written ([#434](https://github.com/SVT-WP2/SVTSW/issues/434)).
- **#427: the DB agent's messages for the WP agent.** The behaviour is `DbAgentNext/docs/messages.md` §3.19, the
  contract the tag *WP Agent* of `Documentation/Kafka/svt.db-agent-next.kafka.yaml`.
  - Types: `SvtDbAgentKafkaWpAgent` in `svt-ts-types/kafka` (`MessageType`, the message and reply classes,
    `CloseReason`); the shapes `EpicWpAgentSession`, `EpicWpAgentWaferAlignment`, `EpicWpMachineOperatingData` in
    `svt-ts-types`. `sessionId?: number | null` is on the Kafka types `EpicWpMachineUpdateLoadedWafer` and
    `EpicWpMachineUpdateInstalledProbeCard` only, not on the HTTP `...Request` types.
  - `GetWpMachineOperatingData { wpMachineName }` gives `{ machine, loadedWaferLoadId, session, alignment }` in one
    snapshot. The agent reads its machine by the name of its config, so its `wpMachineId` comes from this reply.
  - `OpenWpAgentSession { wpMachineId, process, takeOver? }` needs the header `svt_userId` (the owner). The DB agent
    checks no role: the role rule of a take-over is the WP agent's (#432).
  - `CloseWpAgentSession { wpMachineId, sessionId, reason }`, `reason` `Closed` or `AgentRestart`. Without the header
    `closedByUserId` is `null`: the agent's own close after a restart. A session that the agent finds open at its
    start (`session` of `GetWpMachineOperatingData`) is its own from before the stop: close it with `AgentRestart`.
  - `AddWpAgentWaferAlignment` needs the current load. A wafer that is on the record without a load row (recorded
    before the history existed) gets `Wafer probe machine <id> has no loaded wafer with a load record: record the
    wafer again`: the agent should tell the user to set the loaded wafer again.
  - The refusals, all `BadRequest` (`NotFound` for an unknown machine), with these exact texts: `Wafer probe machine
    <id> is held by session <n>` (open without take-over); `Wafer probe machine <id> is held by session <n>: the
    change must carry its sessionId` (a guarded write without `sessionId`); `Session <n> is not the open session of
    wafer probe machine <id>` (a wrong, closed or unknown session, or any `sessionId` while none is open). After a
    take-over by another user, the old owner's writes get the third text.
  - The five writes of a machine run one at a time (`pg_advisory_xact_lock(427, machineId)`). The times are stamped by
    the database in UTC (`now() AT TIME ZONE 'utc'`), whatever its `TimeZone` (#427 review, below).
  - `GetAllEnums` returns the new type `wpAgentSessionCloseReason`. A new enum type must also be added to the list of
    `UI/apps/epic-measure-api/test-e2e/enums/enums.e2e-spec.ts`, else the BFF e2e fails. `EpicEnumName` of the UI does
    not list it.
  - The mock DB agent of the UI (`UI/apps/epic-db-agent`) does not serve the four messages: the BFF sends none of
    them. A ticket whose BFF sends one adds it there.
  - e2e: `inOrderBehindLock` in `DbAgentNext/test-e2e/wp-agent/wp-agent.e2e-spec.ts` puts two requests in a known
    order behind a table lock, to test what the lock of the machine does. To keep a branch's migrations out of the
    e2e databases that other worktrees share, put `SVT_DB_AGENT_DB_NAME=<name>_e2e_test` in `DbAgentNext/.env.test.local`
    and `EPIC_API_E2E_DB_NAME=<name>_e2e_test` in `UI/apps/epic-measure-api/.env.test.local` (both git-ignored; the BFF
    harness creates its database, the agent's must exist).
- **#427 review.** No must-fix; the review added tests and doc fixes in
  [#443](https://github.com/SVT-WP2/SVTSW/pull/443), a pull request into the branch of
  [#442](https://github.com/SVT-WP2/SVTSW/pull/442), with the findings.
  - The race tests now cover all five writes of a machine: each fails when its `lockWpMachine` is removed. A new write
    of a machine's session, setup or alignment takes `lockWpMachine` first, then `checkWpMachineSession` as its last
    check, and gets a race test with `inOrderBehindLock`.
  - The session and alignment replies give the user ids only (`userId`, `closedByUserId`, `alignedByUserId`), not the
    names that history rows and tests give. The WP agent reads a name with the users messages when it shows one
    (#432).
  - **The time zone of the time stamps (answered by the owner: "Yes, UTC now").** `CURRENT_TIMESTAMP` written into
    `timestamp without time zone` stores the wall time of the session's `TimeZone`, and the DB agent sends every such
    value as UTC (`…Z`): under `Europe/Zurich`, `current_timestamp::timestamp` gives 13:51 when UTC is 12:51. So
    `openedAt`, `closedAt` and `alignedAt` now take `now() AT TIME ZONE 'utc'` (`SVT_DB_UTC_NOW_SQL`: the defaults of
    migration 7 and the close), and `test-e2e/wp-agent/wp-agent-time-zone.e2e-spec.ts` checks them with the agent's
    connections in `Europe/Zurich` (`PGOPTIONS='-c TimeZone=Europe/Zurich'`, which `pg` reads for every new
    connection). A new time stamp that the database sets uses `SVT_DB_UTC_NOW_SQL` too.
  - **Still open, for a ticket of its own:** the older stamps `SvtUser.createdAt` and `SvtTestList.createdAt` still
    take `CURRENT_TIMESTAMP`, so they hold UTC only while the database's `TimeZone` is UTC. Prod uses a PostgreSQL on
    its host, whose zone the review could not see. They were not changed here.
  - A database that ran migration 7 before this change (the private e2e databases of the #427 worktrees) keeps the old
    defaults, and `npm run db:schema:update:dump` then shows them: recreate such a database.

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
