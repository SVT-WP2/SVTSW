# The WP tool and WPAgentNext on the real prober: what to confirm

What the code of `WPTool/` and `WPAgentNext/` assumes about SENTIO, and about how people use the prober, and could not
check: until now everything ran on the simulator, on a fake SENTIO, or was read in the source of the SENTIO library.
One list for both runs at the machine: the tool alone ([#405](https://github.com/SVT-WP2/SVTSW/issues/405): the
checklist in [wp-tool/progress.md](wp-tool/progress.md), "The run on WPMIT", and the end-to-end tests of
[WPTool/docs/e2e-tests.md](../../WPTool/docs/e2e-tests.md)) and the agent
([#438](https://github.com/SVT-WP2/SVTSW/issues/438): "Done when" of
[2026-11-wp-agent-next-poc](../decisions/2026-11-wp-agent-next-poc.md)).

Collected on 2026-12-08 from the code and the notes of the branch `425-wp-agent-next` (`f6232589`). Both progress pages
say "not run yet": tick off what the first sessions at the machine already answered.

How to read the tables:

- **Pri 1**: safety. Confirm it before the first contact, or before anybody else uses the page on a real machine.
  **Pri 2**: a flow or the agent stops, or shows something wrong, when the assumption is off. **Pri 3**: a value to
  tune, or a text.
- **By**: `e2e <ids>`: the end-to-end tests of the tool record it by themselves (the ids of `e2e-tests.md`). `page`: by
  hand on the page of the machine, through the agent. `screen`: look at SENTIO's own screen. `ask`: the people who run
  the prober, or the owner, decide; no measurement answers it.
- An item with no `e2e` in **By** is in no checklist yet: these are the gaps.

## 1. Directives for every session at the machine

1. **The order.** The tool alone first (the e2e passes: no contact, contact, flows). Then correct the tables from its
   record (section 9), build the image of the agent again (it holds the tool), and only then the agent. An agent run
   before that repeats the same guesses through more layers.
2. **One program drives the machine, and in this run nothing checks it for you.**
   - Stop the service of the old WPAgent and every DEV listener of the machine: its watch opens a TCP connection to
     SENTIO every 5 s, also when it is not initialized.
   - The agent's check for the old WPAgent reads the heartbeats of its own broker: from the local stack it does not see
     the listeners of the servers.
   - The lock of the tool is per computer and per lock folder: an agent in a container and a `wptool` (or the e2e tests)
     started natively on the same computer do not see each other. Never start the e2e tests while an agent is connected.
3. **The record is all the agent knows about what is mounted.** In the local database: the full host name and the port
   of the prober, and the wafer and the probe card that are really mounted, with their real orientations. The
   orientation check compares the record with the project name, not with the machine: a wrong record switches it off.
4. **After anything unexpected: `MoveChuckSeparation` first**, then `ShowStatus`, then look at what happened.
5. **Not from the page in this run** (E4, E6, E7 say why): `MoveChuckSafePosition`; any `MoveChuckZ` upwards;
   `SetContactHeight` with another value than the `contactHeight` that `OpenProject` reported; `SetChuckOvertravel` and
   `DisableOvertravel` outside the steps of E2E-H08.
6. **Contact only on a wafer where it is allowed**, and a person at the machine watches every pass that moves the chuck.
7. **Write down how the program reaches the prober** in each session: directly from Linux (a container), natively from
   Windows, or through the SSH tunnel. D4 gives another result on each path.
8. **Keep the record.** The tool: `record.md` of the e2e run. The agent: its log (`docker logs`) and the state events of
   `svt.wp-agent-next.state` for the time of the run. Replace the real address and every host name before anything is
   posted: the repository and its issues are public.

## 2. What SENTIO reports: the values that the checks are built on

| # | Pri | Assumed, not confirmed | Confirm | By |
|---|---|---|---|---|
| A1 | 1 | The separation check allows exactly two pairs: `In Separation` in any work area, and `In Default` in `OffAxisCamera`. Only the second was seen once, in a status of WPMIT | The Z hint and the work area after every move. A move that is refused although the chuck is separated is a missing pair: write it down, `MoveChuckSeparation`, go on | e2e X02 to X07, X12, the findings of `tool.move` |
| A2 | 1 | At contact SENTIO reports `In Contact`, so an XY move there is refused | Not refused is a bug: `MoveChuckSeparation` at once, stop the run | e2e K03, K04 |
| A3 | 1 | After `MoveChuckWide` the work area is named `Probing`. A guess: the off-axis area is named after its camera, and WPAgent's mock says `WideFieldCamera`. With another name every contact is refused (safe, but nothing works), and the page shows the `probingArea` warning always | `facts.cameraMountPoint` after `MoveChuckWide`, before the first contact | e2e X06, K02 |
| A4 | 1 | A contact in the off-axis area is refused | Not refused is a bug: `MoveChuckSeparation` at once, stop | e2e K06 |
| A5 | 2 | The work area and the hint after `MoveChuckCenter` and after `MoveChuckHome` are not known (the simulator says `Probing`, `In Separation`). The ITS3 init sends `AutoFocus` right after `MoveChuckCenter`, and every run starts after the `MoveChuckHome` of the last one | The pairs after both; that `AutoFocus` is not refused | e2e C03, X03, X05, P09 |
| A6 | 2 | After `OpenProject` (SENTIO restores the heights of the project) the hint is still an allowed one, and the chuck has not moved. The ER2B flows send `AlignWafer` right after it, the ITS3 order `FindHome` | The hint and z before and after `OpenProject`, in the probing area and in the off-axis area | e2e P03, H07, F01 |
| A7 | 1 | After a `MoveChuckZ` SENTIO reports `In Default` (a guess). Whether SENTIO keeps that height when it changes the work area is not known. This decides the guard of the Z moves (E7) | Only downwards, as the steps say | e2e H03 to H05 |
| A8 | 2 | `get_project Name` gives the name of the open project, maybe with `.trex`. Not known: the answer before any project, right after a start of SENTIO, and for a project that was opened by a path on SENTIO's screen. Three things read it: the project check of a label move (409 when the form does not match), the alignment record of the agent (E3), the page | The answer after `Initialize` (what the last run left), after `OpenProject`, and once after a restart of SENTIO (D3) | e2e C03, P03, and by hand |
| A9 | 2 | `map:die:get_current_index` answers `index,col,row`: the library has no call for it, the driver sends it raw | `facts.dieIndex` and `facts.waferMapDiePosition` are not null and name the die that the screen shows | e2e P05 (its facts), screen |
| A10 | 3 | The Z hint comes as a name. A number would show as `In 3.0` and be refused by every check | Any reply | any |
| A11 | 2 | All seven queries of the facts answer in every state: both work areas, at contact, with no project open, after a failed command | `errors` of the facts is empty in the whole record | e2e (a finding when not) |

## 3. Moves and fixed values

| # | Pri | Assumed, not confirmed | Confirm | By |
|---|---|---|---|---|
| B1 | 1 | The four corner moves are relative moves with the values of WPAgent's handlers: top right (-15, -10) µm, top left (15, -10), bottom left (15, 10), bottom right (-15, 10). Whether "top right" is the corner of the pad that people mean is only seen on the screen | The numbers, then the screen before the contact | e2e X10, K07, screen |
| B2 | 2 | A die label goes to the die meant: the two map files of `Shared/svt-wp-core` (ER2, ER2B, chosen by the first part of the project name) fit the wafer maps of the SENTIO projects | `MoveChuckRowColumn` with a label, and the die on the screen; one ER2B label when such a wafer is mounted | e2e P05, screen |
| B3 | 2 | The stage misses a plain move by about 6 µm in x and 11 µm in y (a comment in WPAgent); the precise move reaches its precision in a few corrections, each far below 50 µm (`MAX_CORRECTION_UM`) | The differences, the iterations, the largest correction, the lines `learned coupling` of the log | e2e X08 to X11, F01 |
| B4 | 1 | `MoveChuckSafePosition`: WPAgent's constants (the off-axis area, x 37500 and y 160000 µm from the center, then z 10377.7 µm, a fixed height) are right for this chuck and this wafer. **Not sent until the guard is decided** | Now, on paper: compare 10377.7 with the z of the off-axis area (H02) and with the contact height (P03). Later: H06 | later, e2e H06 |
| B5 | 2 | `SetContactHeight` keeps the gaps of the site and moves nothing; SENTIO refuses it off-axis. `SetChuckOvertravel` and `DisableOvertravel` act on every chuck site, never switch the overtravel off, and leave the hover alone | The steps with SENTIO's screen; restore every site | e2e H07, H08 |
| B6 | 3 | `move_chuck_center` is sent with no wait for its end: the move is over when SENTIO answers (`InitProbing` sends the focus right after it) | x and y of the `MoveChuckCenter` reply are those of a `ShowStatus` two seconds later | by hand, once |

## 4. Times

| # | Pri | Assumed, not confirmed | Confirm | By |
|---|---|---|---|---|
| C1 | 2 | No real command comes near the 900 s after which the tool gives up (`ANSWER_TIMEOUT_S`) | The time of `InitProbing` step by step, `AlignWafer`, `FindHome`, `RunPTPA`, `AutoFocus`, `OpenProject`, the precise move | e2e (the record has the time of every request) |
| C2 | 2 | A full read of the machine (`ShowStatus`: seven queries, then `*LOCAL`) is short and does not disturb. The agent sends one every 5 s while a session is open and nothing runs; a command waits behind it; opening a session waits for one for up to 5 s; after 30 s without an answer the page says that the machine does not answer | Its time in the record. Then with a session open and idle for five minutes: does SENTIO's screen lock or flicker every 5 s, can a person still work at it? This gives the value of `SVT_WP_AGENT_NEXT_MACHINE_READ_MS` (open point 2 of the PoC) | e2e C04, page, screen |
| C3 | 2 | Connected and with no session, the agent sends nothing to SENTIO: every 5 s it only looks at its socket. SENTIO stays in local mode and a person can work at its screen | Connect, release, work at SENTIO's screen for some minutes; the state stays connected | page, screen |
| C4 | 3 | The page with real durations: a command of more than 20 s is answered `202` and its result comes with the state; the steps of `InitProbing` show one by one; the stream stays up for minutes | `InitProbing` and `RunPTPA` from the page | page |
| C5 | 3 | For #412: the timeouts of the ITS3 helpers (30, 60, 90, 600 s) are well above the real durations | From C1 | the record |

## 5. The connection

| # | Pri | Assumed, not confirmed | Confirm | By |
|---|---|---|---|---|
| D1 | 2 | The first real `Initialize` through the agent works. The SENTIO library has only met a fake SENTIO (the tests of the tool); the specs of the agent use the simulator or a fake tool, and CI runs only `--version` and `describe` in the image. The library prints lines when it is imported and warnings when it connects: they must land in the agent's log (`[wptool]`) and leave the JSON lines alone | The agent's log at the first `Initialize`; the state connected, with facts; the host name of the record resolves to an IPv4 address where the agent runs (step 4 of "The WP agent with a real machine" in `Dev/README.md`) | page, log |
| D2 | 2 | An idle connection stays: neither SENTIO nor a firewall on the way drops a remote client that sends nothing for a long time (the TCP keepalive is all that goes) | Connected, no session, 30 minutes or more; the state still says connected and the next `ShowStatus` answers | page |
| D3 | 2 | SENTIO closed or started again while connected is found: within about 5 s without a session, at the next read with one. The state says not connected, with the reason; `Initialize` works when SENTIO is back. The alignment record still says "aligned" then (E2) | With the prober people, at a safe state: restart the SENTIO program. Write down A8 after it | page, ask |
| D4 | 2 | A machine that vanishes (power, cable) ends a waiting request after about 30 s, not 900 s. Only on Linux with a direct path: through the SSH tunnel the ssh client acknowledges the data (900 s), and natively on Windows nothing limits it. A long command must not be cut by the 30 s (C1 shows it) | Only on the path of a real deployment (a container on Linux, straight to the prober): the network cable of the prober computer for a minute, the chuck at separation, a session open so that the read of every 5 s is the request that waits. Expected: `The connection to SENTIO was lost: [Errno 110] ...` | by hand, with the owners' agreement; may wait for the server |
| D5 | 1 | The tool killed while connected (a crash, or `RestartTool`): the agent says that SENTIO may be left in remote mode. What SENTIO does is not known: is its screen locked? does a move that was running go on or stop? how does a person get the screen back (on the screen itself, or `Initialize` and `LocalMode`)? | First while nothing runs (the tool has sent `*LOCAL` after its last request, so the screen should be free): step 9 of `Dev/README.md`. During a command only with the owners' agreement, at separation in the off-axis area | page, screen, ask |
| D6 | 1 | **Answered on 2026-12-08 by the people who run the prober:** SENTIO takes several TCP connections at the same time, without a problem. So SENTIO keeps no second client out, and the access guard matters fully: a developer through the tunnel, a `wptool` in a shell of the server, an agent in dev and one in prod can all reach the machine at once (`Documentation/Tools/wp-tool/progress.md`, Facts) | Optional, to see it once, with queries only: the agent connected and idle, `wptool call GetChuckXY` from another computer; both answer | by hand |
| D7 | 2 | "Every other program is stopped" is a rule for people (directive 2). Can SENTIO show who is connected to it? | | ask |
| D8 | 2 | `Disconnect`, a stop of the agent (`docker compose stop`, 45 s) and Ctrl+C of the tool each leave SENTIO in local mode | SENTIO's screen after each | page, screen |
| D9 | 3 | A changed address in the record shows as `addressChanged` while connected, and the next `Initialize` uses it | Change the port of the local record while connected, see the flag, set it back | page |
| D10 | 3 | The tool does the same from Windows and from Linux (the plan asks for the run once from each) | The pass without contact from both | e2e |

## 6. Rules that depend on how people work

Decisions, not measurements. The run gives what is needed to take them.

| # | Pri | Today in the code | The question | Who |
|---|---|---|---|---|
| E1 | 1 | A recorded wafer is needed for `InitProbing`, `AlignWafer`, `MoveChuckRowColumn`, `MoveChuckContact`; an alignment only for `MoveChuckRowColumn` (open point 1 of the PoC). So with a wafer recorded and nothing else (no project, no alignment, no PTPA), `MoveChuckWide` and then `MoveChuckContact` go to contact, at the contact height that SENTIO has at that moment | Does that fit the work? Should a contact need the alignment? Do `RunPTPA` and `FindHome` need a wafer? | the people who run the prober |
| E2 | 1 | "Aligned" is a row in the DB for this load; SENTIO cannot be asked. After SENTIO lost its alignment the agent still allows a move to a die, and a move with `col` and `row` and no `projectName` has no project check in the tool either | When does SENTIO lose its alignment (a restart, another project, the wafer moved by hand)? What does it answer to a die move then: its own refusal, or a move? Should the page warn when `facts.projectName` is not the project of the alignment record? | ask, and D3 |
| E3 | 2 | The alignment record of the path by hand (`AlignWafer`, then `FindHome`) takes both project names from `facts.projectName`, in SENTIO's form: the alignment project after `AlignWafer`, the work project after `FindHome`. The `InitProbing` path stores the names as the caller typed them. With A8, one project can be stored in two forms | Once on the page: `OpenProject` (the alignment project), `AlignWafer`, `OpenProject` (the work project), `FindHome`; read `alignment` of the state. Also how long the write of the alignment takes after `InitProbing` | page |
| E4 | 1 | The page asks before a command only at the level `Developer`, and before `RestartTool`. With no question, at one click: `MoveChuckContact`, `MoveChuckSafePosition`, `DisableOvertravel`; after their form: `InitProbing`, `OpenProject`, `SetContactHeight`, `SetChuckOvertravel`. When nobody holds the machine, that click takes control too | Is that what we want on a real machine? | the owner, before more people get the page |
| E5 | 2 | The levels are WPAgent's: `User` for `OpenProject`, `InitProbing`, `MoveChuckOffAxis`, `MoveChuckContact`, `MoveChuckSeparation`, `MoveChuckSafePosition`; `Expert` for `MoveChuckRowColumn`, `RunPTPA`, `MoveChuckWide`; `Developer` for `MoveChuckHome`, `AlignWafer`, `FindHome`. With the old agent a Developer log-in switched the checks off, and the ITS3 script uses one (the tool plan, D8). Now the role counts: every production flow of #404 ends with `MoveChuckHome` (`Developer`), and the ER2B flows need `AlignWafer` and `FindHome` | Do the levels fit the roles that people will have? | ask |
| E6 | 1 | No limit on `z`, `contactHeight` (but above 0) and `overtravelGap` but SENTIO's own. A wrong value presses the probes into the wafer at the next `MoveChuckContact` | Limits per probe card (data of the agent), or constants from this run? | the owner, after H07 and H08 |
| E7 | 1 | The guard of the Z moves waits for this run: after `MoveChuckZ` or `MoveChuckSafePosition` in the off-axis area the separation check lets `MoveChuckWide` run, at that height | Decided from A7 | the owner |
| E8 | 2 | The flow files read "Next die: repeat from step 5" of #404 as a loop from `MoveChuckRowColumn` in all eight flows. In the ER2B flows step 5 is `FindHome`, and the ITS3 script runs `FindHome` before every die | Which is meant? | the author of #404 |
| E9 | 3 | The page writes "It moves the chuck." from `movesChuck`, which means "the separation check runs": wrong for 7 commands (`AutoFocus` moves the chuck a little, 2026-12-08) | A field of its own in `describe` | a later ticket |
| E10 | 3 | The library can read `get_chuck_site_status Wafer`: has home, has contact, overtravel active, vacuum on. The tool reads only the overtravel from it. An idea, not checked: "has home" and "vacuum on" may tell what the agent takes from the record today (E2, a wafer on the chuck) | Read it once before and after a load, an alignment and `FindHome` (a few lines of Python with the library, or a query added to the tool) | later, if E2 hurts |

## 7. The run of the agent on the page

The steps of "Done when" of the PoC plan, on the real machine, after the run of the tool. What to look at beyond them:

| # | Pri | Look at | By |
|---|---|---|---|
| F1 | 2 | The whole chain: take control, record the wafer and the probe card, connect, `MoveChuckSeparation`, `OpenProject`, `InitProbing`, `MoveChuckRowColumn`, `RunPTPA`, `MoveChuckWide`, `MoveChuckContact`, `MoveChuckSeparation`, `MoveChuckOffAxis`, `MoveChuckHome`, release. Every step shows in the state within a second, and the facts on the page are those of SENTIO's screen | page, screen |
| F2 | 1 | The orientation check with the values of the record: with `West` recorded, `OpenProject` of a `..._NotchE_ArrowE` project answers 400 before anything is sent. Safe to try | page |
| F3 | 2 | The warnings of the page agree with the machine: no "not in separation" while the chuck is separated, and "not in the probing area" goes away after `MoveChuckWide`. The agent has its own copy of the tool's table (section 9) | page |
| F4 | 3 | An error of SENTIO itself reaches the page as a text that an operator understands, and the facts are read again after it. Do not provoke one: when SENTIO refuses a command during the run, write down the text as the page shows it | page |
| F5 | 2 | A stop and a start of the agent with the real machine: the session is closed, SENTIO is in local mode, the new run is not connected and has the setup and the alignment of the DB; a person connects again | page, screen |
| F6 | 3 | Who holds the machine, the take-over, the roles: the simulator is enough; on the machine once | page |

## 8. Open for a deployment, not for this run

- **A service for the real machine** (open point 3 of the PoC): in which environment, never in both; what happens to
  the old listener; the record on the servers holds only a part of the host name (the old service adds a prefix), and
  the new agent uses the record as it is.
- **Dev and prod name the same physical machine.** The check for the old WPAgent sees one broker; the lock sees one
  host folder.
- **The lock outside the agents:** a `wptool` by hand in a shell of the server takes the lock of the agents once the
  host names their folder with `WPTOOL_LOCK_DIR` (`Environment/README.md`, "The lock folder of the WP tool"); without
  the variable it locks in `/tmp/wptool` and sees nobody. A developer's tool through the tunnel is seen by nobody. The
  access guard for it is not decided; D6 answers its first input: SENTIO takes every connection, so only the guard can
  keep a second program out.
- **ITS3 (#412):** which Python its computer has; the timeouts (C5); reading the position before an undo after a
  precise move that stopped; who sends `Initialize`.
- **A host on Windows:** no signal reaches the tool there; a tool that is killed cannot give the machine back (D5).

## 9. After the run: what changes together

Correct a value only from the record of a run.

| Answer | Change |
|---|---|
| A1, A5, A7: the pairs, the areas, the hint after a Z move | `ALLOWED` in `WPTool/wptool/checks/separation.py`; the tables at the top of `WPTool/wptool/simulator.py` (`AREA_AFTER`, `HINT_SEPARATED`, `HINT_AFTER_Z_MOVE`) |
| A3: the name of the probing area | `CONTACT_AREAS` in `WPTool/wptool/checks/contact.py`, and the simulator |
| A1, A3, in the agent | The same values are written again in `svtWpAgentNextStateHints` (`WPAgentNext/src/modules/commands/svt-wp-agent-next-command-rules.ts`), in the mock machine (`src/modules/mock/svt-wp-agent-next-mock-machine.ts`) and in the mock twin of the UI (`UI/libs/epic-ui/api/__mock__/src/wp-agent/`): change them with the tool |
| A8: the form of the project name | `WPTool/wptool/checks/project.py` (`same_project`), the `""` of the simulator before any project; E3 |
| B3: the corrections | `MAX_CORRECTION_UM` in `WPTool/wptool/moves.py`; the drift limits of the e2e tests |
| C1 | `ANSWER_TIMEOUT_S` in `WPTool/wptool/connection.py`; the timeouts of #412 |
| C2 | `SVT_WP_AGENT_NEXT_MACHINE_READ_MS` (default 5000) |
| E1 | `SVT_WP_AGENT_NEXT_NEEDS_WAFER`, `SVT_WP_AGENT_NEXT_NEEDS_ALIGNMENT` in `svt-wp-agent-next-command-rules.ts`, with the mock and the contract |
| E4 | `needsConfirmation` in `UI/libs/epic-ui/shared/wp/main/src/models/epic-wp-machine-commands.models.ts` |
| Any change of the tool | A new image of the agent, and `src/modules/mock/data/wptool-describe.json` again when `describe` changed |

The results go where the plans ask for them: the record of the tool as a comment on #405 and into
[wp-tool/progress.md](wp-tool/progress.md) ("The run on WPMIT"); the run of the agent into
[WPAgentNext/docs/poc/progress.md](../../WPAgentNext/docs/poc/progress.md) ("The PoC run").
