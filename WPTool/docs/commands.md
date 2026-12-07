# The commands

Part of the documentation of the WP tool: start at the [README](../README.md). What the tool checks before a command and
how it talks to SENTIO: [the machine](machine.md).

Today the tool has the 32 commands of step 1 of the plan, in one table below, then the rules of each group. Every other
command of WPAgent is either a later ticket of this plan, a command of step 2 (it stays in WPAgent for now), or
dropped. The tool says so when it is asked for one:

```text
wptool> MoveChuckAsic
ERROR 404: MoveChuckAsic is not in the WP tool yet: use WPAgent (step 2 of the WP tool plan).
wptool> UserLogIn
ERROR 404: UserLogIn is not a command of the WP tool: users belong to the agent (phase 2).
```

`wptool describe` lists the commands with their parameters. Besides the fields of the tool contract, each command has
`kind` (`OFFLINE` or `MACHINE`), `movesChuck` (the separation check runs before it; despite its name, not "the chuck
moves": see [All commands](#all-commands)), `long` (it can take more than
30 s) and `needsConnection` (#426: without a connection it gets `503 Not connected to a machine: run Initialize
first`, so a host can refuse it early); a parameter whose choices are accepted in any case has `"ignoreCase": true`.

## All commands

Every command is of the kind `MACHINE` but `Shutdown` (`OFFLINE`). A machine command replies with `data.facts`, the
facts of the machine after it ([the facts](machine.md#the-machine-facts-in-every-reply)), unless the last column says
otherwise.

"Separation check" is `movesChuck` in `describe`: the separation check ([the
machine](machine.md#the-separation-check-d11)) runs before the command, and refuses it unless the chuck is in
separation. **It does not say whether the chuck moves:**

- `OpenProject`, `AutoFocus`, `SetPTPA`, `SetChuckOvertravel` and `DisableOvertravel` do not move the chuck (the review
  of #423, from the people who run the prober; `AutoFocus` moves the microscope). They keep the check as a guard: the flows and the ITS3 script send
  them at separation, and what SENTIO does with them at contact is not recorded.
- `InitProbing`, `MoveChuckContact` and `MoveChuckSeparation` move the chuck without the check: `InitProbing` goes to
  separation itself first, and the other two move in Z on purpose.

| Command | Level | Separation check | Parameters | Machine calls | Reply `data` besides `message` and `facts` |
|---|---|---|---|---|---|
| **The connection** (#407, #408, #426) | | | | | |
| `Initialize` | User | no | `address` (text), `port` (1 to 65535): optional, for a host ([who sends them](#who-gives-the-address)); `force` (default false) | connects to the machine: [the connection](#the-connection) | `machine` `{address, port}` |
| `Disconnect` | User | no | none | gives the machine back and closes the connection; the tool keeps running. `Not connected` when there is none. | no facts (it closes first) |
| `LocalMode` | Developer | no | none | reads the machine facts; the engine's `local_mode()` after it gives the machine back. | — |
| `ShowStatus` | User | no: it only reads | `facts` (default true) | none without a connection; connected: the alive check of the connection, then the facts. `facts: false`: only the alive check, nothing is sent to SENTIO ([a lost connection](machine.md#a-lost-connection-426)) | `machine`, `proberConnected`; `facts` only when connected and not `facts: false`; ` \| Chuck: <hint> \| Area: <area>` in the message with the facts |
| `Shutdown` | User | no | none | gives the machine back, closes the connection, replies, and the tool ends. | — |
| **Project, alignment, die and contact** (#409) | | | | | |
| `OpenProject` | User | yes, as a guard: it does not move the chuck (SENTIO loads the project's settings, its heights too) | `projectName` (required), `waferOrientation`, `probeCardOrientation` | `open_project`, `get_contact_height` (the orientation check before, without the machine) | `projectName`, `orientationChecked`, `contactHeight` (what SENTIO reports; not kept) |
| `InitProbing` | User | no, but it moves the chuck: its first call is `go_to_separation`, then the off-axis area, the center, the alignment and find home | `projectName`, `alignmentProject` (both required), `align_die_col` (default -1), `align_die_row` (default 1), `waferOrientation`, `probeCardOrientation` | [InitProbing](#initprobing) | `projectName`, `alignmentProject`, `alignDie` `{col, row}`, `orientationChecked`; no ASIC family (the tool has no DB; [the tool remembers no project](#the-tool-remembers-no-project)) |
| `AlignWafer` | Developer | yes | `align_die_col`, `align_die_row` (required), `subsite` (default 0) | `align_wafer` | — |
| `FindHome` | Developer | yes | none | `get_chuck_xy`, `get_contact_height`, `find_home`, `get_chuck_xy`, `get_contact_height` | `before`, `after` `{x, y, contactHeight}`, `correction` `{dx, dy, dz}` |
| `MoveChuckCenter` | Developer | yes | none | `move_chuck_center` | — |
| `AutoFocus` | Expert | yes, as a guard: it does not move the chuck (SENTIO moves the microscope to focus) | none | `auto_focus` | `focus` (µm): what the driver's `auto_focus()` returns; WPAgent's reply does not have it |
| `MoveChuckOffAxis` | User | yes | none | `move_chuck_offaxis_area` | — |
| `MoveChuckRowColumn` | Expert | yes | `col` and `row`, or `label` with `projectName` ([why](#the-tool-remembers-no-project)); `subsite` (default 0) | the project check (with `projectName`), `move_chuck_offaxis_area`, `go_to_die` | `die` `{col, row, subsite}` |
| `SetPTPA` | Expert | yes, as a guard: it does not move the chuck (it only switches the compensation on or off) | `enable` (required) | `set_ptpa` | — |
| `RunPTPA` | Expert | yes | none | `get_chuck_xy`, `get_contact_height`, `run_ptpa`, `get_chuck_xy`, `get_contact_height` | `before`, `after`, `correction` as `FindHome` |
| `MoveChuckWide` | Expert | yes | none | `move_chuck_wide` (the probing area) | — |
| `MoveChuckContact` | User | no, but it moves the chuck: in Z, on purpose (the contact check runs instead) | none | the contact check, `go_to_contact` | — |
| `MoveChuckSeparation` | User | no, but it moves the chuck: in Z, on purpose | none | `go_to_separation` | — |
| `MoveChuckHome` | Developer | yes | none | `move_chuck_home` | — |
| `GetChuckPosition` | Developer | no: it only reads | none | `get_chuck_position` | `chuckPosition`; no facts |
| **XY moves and the precise move** (#410) | | | | | |
| `MoveChuckXY` | Developer | yes | `x`, `y` (µm), `position` (`Zero`, `Relative` or `Center`): all three required | `move_chuck_xy(x, y, position)` | — |
| `MoveChuckTopLeft` | Developer | yes | none | `move_chuck_xy(15, -10, Relative)` | — |
| `MoveChuckTopRight` | Developer | yes | none | `move_chuck_xy(-15, -10, Relative)` | — |
| `MoveChuckBottomLeft` | Developer | yes | none | `move_chuck_xy(15, 10, Relative)` | — |
| `MoveChuckBottomRight` | Developer | yes | none | `move_chuck_xy(-15, 10, Relative)` | — |
| `MoveChuckXYPrecise` | Developer | yes | [the precise move](#the-precise-move) | [the loop](#the-precise-move) | `x`, `y`, `error` `{x, y}`, `iterations`, `reached`, `target` `{x, y}` |
| `GetChuckXY` | Developer | no: it only reads | none | `get_chuck_xy` (the `Zero` reference) | `x`, `y` in µm; no facts |
| **Settings and heights** (#413) | | | | | |
| `MoveChuckZ` | Developer | yes | `z` (required, µm, `Zero` reference: the height to go to, not a step) | `move_chuck_z(z)` | — |
| `MoveChuckSafePosition` | User | yes | none | `move_chuck_offaxis_area`, `move_chuck_xy(37500, 160000, Center)`, `move_chuck_z(10377.7)` | `position` `{x, y, z}`: what was sent (x and y from SENTIO's center, z with the `Zero` reference) |
| `SetContactHeight` | Expert | no: SENTIO does not move the chuck for it | `contactHeight` (required, µm, above 0) | `get_current_working_area`, `set_contact_height(contactHeight)`, `get_contact_height` | `contactHeight`: what SENTIO reports after the setting |
| `SetChuckOvertravel` | Expert | yes, as a guard: it does not move the chuck (the next `MoveChuckContact` goes the gap past the contact height) | `overtravelGap` (required, µm) | `enable_overtravel(True)`, `set_overtravel(overtravelGap)`, `get_overtravel` | `overtravelActive`, `overtravelGap`: what SENTIO reports for the wafer site after the setting |
| `DisableOvertravel` | Expert | yes, as a guard: it does not move the chuck (as `SetChuckOvertravel`) | none | `set_overtravel(0)`, `enable_overtravel(True)`, `get_overtravel` | `overtravelActive` (true: see [the notes](#settings-and-heights-413)), `overtravelGap` (0), as SENTIO reports them |

## The connection

- `Initialize` connects to the machine: each of `address` and `port` from the parameter, else from the config
  `machine`. With `--mock` the machine is the simulator, `mock:0`. Connected and the connection alive: `Already
  connected to <address>:<port>. Use force=true to connect again.` and nothing changes. `force=true` connects again (a
  restarted machine; WPAgent's `ReconnectProber`). The new connection is opened first, the old one closed after it, so
  a failed reconnect keeps the old one.
- The machine has no name in the tool: it is `<address>:<port>`.
- `Initialize` first checks with a TCP connect that sends nothing (2 s) that the machine answers: `503 The machine at
  <address>:<port> is not reachable`. A failure of the connect itself is `500 Failed to connect: <error>`.
- Without `--mock`, no `address` or no `port` (neither the parameter nor the config): 400, which names the parameter
  and the config key.
- `Initialize` of another machine than the connected one connects to it, also without `force` (the old connection is
  closed after the new one is open).

### Who gives the address

**A person does not send `address` and `port`:** the config has the machine (`--config config-WPMIT.yaml`, then a bare
`Initialize`), as in the flow files, the ITS3 script (`wptool.compat`) and the end-to-end tests (all but the one that
tries an address that cannot be reached, for its 503).

The two parameters are for a host that has the address from elsewhere. The WP agent of #425 (`WPAgentNext/`) starts
`wptool serve` without a config and sends `Initialize` with the address and the port of the machine record, read from
the DB before every connect (decision A3 of `Documentation/decisions/2026-11-wp-agent-next-poc.md`: the address is
never kept). So a changed record counts at the next `Initialize`, without a config file and without a restart of the
tool. The agent always puts the record's address in, so a person in the UI cannot choose another machine.

WPAgent's `Initialize` has no address either: it reads the machine record from the DB, which the tool cannot (the
plan, "Commands").
- Without a connection, every command of the machine except `Initialize` and `Disconnect` gets `503 Not connected to a
  machine: run Initialize first` (`needsConnection` in `describe`).
- How the connection behaves after that (the lock of one machine, a lost connection, SENTIO that does not answer,
  giving the machine back): [the machine](machine.md).

## Project, alignment, die and contact (#409)

The commands that the production flows of #404 and the ITS3 script use to open a project, align the wafer, go to a
die, run PTPA and make contact. Each sends the machine calls of its WPAgent handler, in the same order, then reads the
machine facts; the engine gives the machine back after it. "Separation check" (`movesChuck` in `describe`): the
separation check runs first; `OpenProject`, `AutoFocus` and `SetPTPA` keep it as a guard, though they do not move the
chuck ([All commands](#all-commands)).

- The orientations are `North`, `East`, `South` or `West`, in any case.
- A project name (`projectName`, `alignmentProject`) has no line break, no other control character, no DEL and no
  comma: 400 `Invalid value for 'projectName': a line break cannot be sent to SENTIO`, with the parameter check, so
  before anything is sent (also in the check of a whole `run` file). SENTIO gets each command as one line, and a comma
  separates its arguments: such a name would reach SENTIO as more commands. The driver layer also refuses any text with
  a line break before it sends it (`<method>: a text with a line break cannot be sent to SENTIO ...`).
- No command checks the order (D8): `MoveChuckWide` right after `Initialize` runs. Only the facts of the machine
  stop a command: the separation check, the contact check, the project check of a die move.
- A failure on the machine is 500, and the next command runs.
- `GetChuckPosition` with an `Error: ...` answer of the SENTIO driver is `503 No answer from the machine to the
  position query: <text>`.
- The precise mode of WPAgent's `MoveChuckRowColumn` (`precise`, `reference`, ...) is not in the tool yet (step 2): a
  request with `precise` gets `400 Unknown parameter 'precise' for MoveChuckRowColumn`.

### The tool remembers no project

WPAgent keeps the open project and its contact height in its globals; the tool keeps nothing (D10). So:

- `InitProbing` names the project of the measurement and the project to align with. It needs no `OpenProject`
  before it: it opens `projectName` itself. WPAgent finds the alignment project from the ASIC family of its open
  project (the family from the DB, then `configs/WPInitProbingConfig.json`) and names the family in its message; the
  tool has no DB, so its reply has no ASIC family.
- A label move (`MoveChuckRowColumn label=...`) names its project: WPAgent takes it from its globals
  (`g.projectName`, the project of its last `OpenProject`); the tool has none. `projectName` chooses the die map, and
  the tool checks with SENTIO that this project is the one SENTIO has open. A move by `col` and `row` needs no
  `projectName`; when it has one, the same check runs.
- `OpenProject` reports the contact height in its reply, and forgets it.

### InitProbing

In this order, one `progress` event `{step, of, what}` per step (it takes minutes; `long` in `describe`):

1. `go_to_separation()`
2. `open_project(projectName)`: the off-axis move, the centering and the focus run with this project's heights
3. `move_chuck_offaxis_area()`, 4. `move_chuck_center()`, 5. `auto_focus()`
6. when `alignmentProject` is another project (the names compared without their case): `open_project(alignmentProject)`
7. `align_wafer(align_die_col, align_die_row, 0)`
8. when step 6 ran: `open_project(projectName)` again
9. `find_home()`, only when nothing failed before

A project that aligns on itself has 7 steps (no 6 and 8). When a step fails, the rest is as in WPAgent: the project is
opened again when the alignment project was opened (or its open was tried), home is not found, and the reply is 500
with every step that failed (`InitProbing failed at step 7 of 9 (Align the wafer on die col=-1, row=1): <text>`; when
the open of step 8 failed too, the text ends with `The prober may still have '<alignment project>' open.`). A SENTIO
that does not answer in time ends it at once with its 503, without the rest; Ctrl+C ends the tool (exit code 130),
without the rest too.

**After Ctrl+C or a timeout at step 6 or 7, or a failed step 8, SENTIO may still have the alignment project open.**
Open the project again (`OpenProject`); `facts.projectName` of the next reply shows which project is open. The
project check stops a later label move on the wrong map, but not a move by `col` and `row` without `projectName` (as
the ITS3 script sends).

The projects to align with for the ER2 projects of today (`WPAgent/configs/WPInitProbingConfig.json`: both ASIC
families align on the babyMOSAIX project):

| Project of the measurement | `alignmentProject` |
|---|---|
| `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` | `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` (itself) |
| `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW` | `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` |

### The die move and its project check

- `col` and `row` together, or `label`; not both, and not neither (400). A lone `col` or `row` is 400, also next to a
  `label`. An empty `label` counts as not given. These rules and the label below are rules of the request (#410):
  they ask nothing of the machine, so a wrong request is 400 before the separation check, also at contact, and `run`
  refuses a file with such a step before step 1.
- A `label` needs `projectName` (400 without). The label (a label, an alias or an SVT serial number of the map files
  of the shared package) is turned into (col, row) by the die map of the project's wafer type, the part of its name
  before the first `_` (`ER2_...` uses `WPMapConversion_ER2.json`, `ER2B_...` `WPMapConversion_ER2B.json`). An
  unknown label, a die of the other ASIC, or a wafer type without a map: 400.
- **The project check:** with a `projectName` (with a label, or with `col` and `row`), the tool asks SENTIO for its
  open project (`get_project Name`) before it moves. SENTIO steps on the map of its open project, so another project
  is `409 projectName '<given>' is not the open project '<reported>': open it first (OpenProject)`, and nothing moves.
  The names are compared without their case and spaces, and a `.trex` at the end of SENTIO's answer is dropped. A
  failed query is 500 (`Cannot read the open project from SENTIO: ...`).
- Then `move_chuck_offaxis_area()` (every die move starts on the off-axis side, as in WPAgent) and `go_to_die(col,
  row)`. The subsite is not sent to the machine (as WPAgent); the reply keeps it in `data.die`.

### A flow in the shell

```text
wptool shell --mock --log-level WARNING
wptool> Initialize
wptool> OpenProject projectName=ER2_MOSAIX_Vertical_V0_NotchW_ArrowW waferOrientation=West probeCardOrientation=West
OK Opened project: ER2_MOSAIX_Vertical_V0_NotchW_ArrowW
wptool> InitProbing projectName=ER2_MOSAIX_Vertical_V0_NotchW_ArrowW alignmentProject=ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW
wptool> MoveChuckRowColumn label=SEG3 projectName=ER2_MOSAIX_Vertical_V0_NotchW_ArrowW
OK Moved to die 'SEG3' (col=0, row=-1)
wptool> SetPTPA enable=true
wptool> RunPTPA
wptool> MoveChuckContact
ERROR 409: Contact only in the probing area (SENTIO reports 'OffAxisCamera'): run MoveChuckWide first
wptool> MoveChuckWide
wptool> MoveChuckContact
OK Probe station is in contact
wptool> MoveChuckSeparation
wptool> MoveChuckOffAxis
wptool> MoveChuckHome
wptool> Disconnect
```

(The replies of the other lines, and the JSON of each reply, are left out here.)

## XY moves and the precise move (#410)

The XY moves that the ITS3 script and the "+ TopRight" flows use, the closed-loop precise move, and the query of the
XY position. Each sends the machine calls of its WPAgent handler, then reads the machine facts (not `GetChuckXY`); the
engine gives the machine back after it. Every move has the separation check first: an XY move at contact drags the
needles over the wafer.

- `Zero` sets the position, `Relative` adds to it, `Center` is SENTIO's center plus (x, y). The reference goes to
  SENTIO as it is: a relative move stays relative. The names are taken as written (`relative` is 400).
- WPAgent never applies its schema of `MoveChuckXY` (behaviour change 2 of the plan); the tool does: without
  `position` it is 400. The ITS3 script sends `x=15.0 y=0.0 position=Relative`.
- The offsets of the four corner moves are constants of WPAgent's handlers. The shared SENTIO driver also has methods
  `move_chuck_top_left()` and so on, with other values and the `Center` reference: neither WPAgent nor the tool uses
  them.
- `GetChuckXY` does not write WPAgent's CSV file: `log_file` and `label` are unknown parameters (400). A position that
  is not a finite number is 500.
- None of these commands has a free text parameter: nothing of the request goes to SENTIO as text but `position`, one
  of three fixed words.

### The precise move

`MoveChuckXYPrecise` is the closed loop of WPAgent (`WPAgent/actions/WPImagingActions.py` lines 88-259), written new in
`wptool/moves.py` on the driver layer: it calls only `get_chuck_xy()` and `move_chuck_xy()`, so it also works on the
simulator (it fails on WPAgent's mock, which has no SENTIO library object).

| Parameter | Type | Default | |
|---|---|---|---|
| `x`, `y` | number, required | | the move (`Relative`) or the position (`Zero`, `Center`), µm |
| `position` | `Relative`, `Zero`, `Center` | `Relative` | |
| `abs_target_x`, `abs_target_y` | number | none | an absolute target (µm, `Zero` reference): both, and only with `Relative`, else 400 |
| `precision_um` | number | 1.0 | the error allowed on each axis; at least 0.10 is used (the encoder step) |
| `max_iterations` | integer, 0 to 100 | 3 | the most corrections after the first move (101 or more is 400) |
| `correction_settle_s` | number, 0 to 10 | 0.2 | the wait after each correction, in seconds (more is 400: a value in milliseconds would wait for hours) |

1. Read the position (the start). The target is the start plus (x, y) for `Relative`, (x, y) for `Zero`, or the
   absolute target when it is given (then the first move goes from the start to it).
2. The first move, with `position`. Then read, compare with the target, and while the error on an axis is above the
   precision and corrections are left, send a relative correction and read again. The first correction is twice the
   error (the coupling of the axes is not known yet: the probe of WPAgent); after it the coupling of one correction
   move is known (`error before - command - error after`), and every later correction is `error - coupling`.
3. `Center` is one plain move, without the loop (as WPAgent): `x`, `y`, `error`, `target` and `reached` are `null`, and
   the message is `Moved (unsupported reference 'Center', no loop)`.

**Not reached:** the reply is 500 with WPAgent's text, `Precision not reached after <n> corrections: residual=(<ex>,
<ey>) µm  (tolerance=<precision> µm)`. **The chuck has moved** (the ITS3 script relies on it); an `Error` reply carries
no facts, so send `ShowStatus` (or `GetChuckXY`) to see where it is. The next command runs as after any failure.

**Two limits that WPAgent does not have:** at most 100 corrections (`MAX_ITERATIONS`, the most that WPAgent's own
sequences ask for), and **no correction larger than 50 µm on an axis** (`MAX_CORRECTION_UM` in `wptool/moves.py`). A
larger correction means that the stage did not follow: it did not make the first move (the first correction would be
twice the whole move: 46.9 mm for the offset of the ITS3 config `ER2B_Pad`), it moves the wrong way (the corrections
would keep growing), or it is at a limit. The loop then stops before it sends that correction, with 500 `Precise move
stopped before correction #<n>: (<cx>, <cy>) µm is larger than the limit of 50 µm on an axis, so the stage did not
follow. The chuck is at x=..., y=... (target x=..., y=...); the correction was not sent.` A normal first correction
is about 11 µm in x and 21 µm in y (twice the drift of one move that WPAgent's comment gives, X -5.6 µm, Y -10.4 µm);
the run on WPMIT confirms the limit.

Every coordinate that the precise move sends is rounded to 1 nm (0.001 µm), and -0.0 is sent as 0.0: the SENTIO
library writes the numbers into the command line as Python writes them, so the rest of a float subtraction on an axis
that is on its target (3.6e-12) would be sent in the exponent form. The target is still the one of the request.

Also different from WPAgent, on purpose: an absolute target with `Zero` or `Center` is 400 (WPAgent sends the relative
correction with that reference, which moves to the wrong place), one absolute target without the other is 400
(WPAgent ignores it), and a position read that is not a finite number stops the loop with 500 before the next move.
The loop keeps nothing between requests (D10): the coupling it learns is for that one request.

## Settings and heights (#413)

Five commands of WPAgent that the production flows and the ITS3 script do not use: a move in Z, WPAgent's safe
position, the contact height and the overtravel. Each sends the machine calls of its WPAgent handler
(`WPAgent/actions/WPTestingActions.py`), in the same order, then reads what SENTIO has after a setting (the facts have
no heights) and the machine facts; the engine gives the machine back after it.

- **The tool remembers no height, no overtravel and no position (D10).** Every value is a parameter of the request (or a
  constant of WPAgent's handler). What SENTIO has after it is read from SENTIO: the facts of the reply, and the values
  of [the table](#all-commands) (`get_contact_height`; `get_overtravel`: whether it is on, from the SENTIO library,
  `get_chuck_site_status Wafer`, and the gap, from the shared driver, `get_chuck_site_heights Wafer`). A read that fails
  after the setting is `500 <Command> failed: <text>. <what was set before>; what SENTIO has now could not be read.`
  PTPA cannot be read (the library has no query for it): the reply of `SetPTPA` says what was sent. So
  `SetContactHeight` needs `contactHeight`: WPAgent takes the height that its last `OpenProject` read when it is
  missing; the tool answers `400 Missing required parameter 'contactHeight' for SetContactHeight`, also right after an
  `OpenProject`. Take the height from the `contactHeight` of the `OpenProject` reply, or from your own data.
- `SetContactHeight` with a value that is not above 0 is `400 Invalid value for 'contactHeight': 0 is not above 0 (a
  contact height in µm)`, before anything is sent (also in the check of a whole `run` file); NaN and infinity are not
  numbers (400). In the off-axis area (any area with `OffAxis` in its name, in any case) it is refused as in WPAgent,
  before anything is set: `400 Cannot set contact height at the off-axis camera (current area: OffAxisCamera). Move to
  the probing area first.` (SENTIO disables "Set Contact" there). An error of the work area query is `503 No answer
  from the machine to the position query: ...`, as in the separation check. SENTIO keeps the separation and overtravel
  gaps of the site (the absolute heights follow) and does not move the chuck, so it has no separation check.
- `SetChuckOvertravel` and `DisableOvertravel` do not move the chuck either (the review of #423): the gap counts at the
  next `MoveChuckContact`. They keep the separation check as a guard: what SENTIO does with a new gap while the chuck
  is at contact is not recorded.
- `MoveChuckSafePosition` has WPAgent's fixed position and no parameters: with parameters this User-level command would
  be a free XY and Z move (`MoveChuckSafePosition x=1` is `400 Unknown parameter 'x' for MoveChuckSafePosition`). The
  position comes from a 300 mm wafer: x a quarter of the radius, y the radius plus 10 mm (off the wafer), both from
  SENTIO's center, in the off-axis area; z 10377.7 µm. A move that fails stops it: nothing after it is sent.
- **`DisableOvertravel` does not switch the overtravel off.** As WPAgent does it, it sets the gap to 0 and switches the
  overtravel **on** (`enable_overtravel(True)`): a contact after it goes to the contact height itself. Its reply says
  so: `overtravelActive: true`, `overtravelGap: 0`, as SENTIO reports them. The tool keeps this on purpose (the same
  machine calls as WPAgent); no command of the tool switches the overtravel off: do it on SENTIO's own screen. WPAgent's optional `overtravelGap` only fills a variable of WPAgent: the tool has no such
  parameter (`400 Unknown parameter 'overtravelGap' for DisableOvertravel`). The 0 is sent as WPAgent sends it:
  `set_chuck_overtravel_gap 0`.
- `SetChuckOvertravel` switches the overtravel on first, then sets the gap (WPAgent's order). The name of the Kafka
  contract, `overdrive`, is wrong (400 `Unknown parameter`). When the gap then fails, the overtravel is on with the gap
  it had before, and the 500 says so: `SetChuckOvertravel failed: <text>. The overtravel was switched on before the
  gap was set, so it is on now, with the gap it had before.` (`DisableOvertravel` the same way: `... The gap was set
  to 0 before, so it is 0 now; the overtravel is on or off as it was before.`). Both commands act on every chuck site
  (SENTIO's `set_chuck_overtravel_gap` and `enable_chuck_overtravel`).
- The overtravel is switched with the SENTIO library's `enable_chuck_overtravel` (`enable_chuck_overtravel True`). The
  library's `enable_chuck_site_overtravel` sends SENTIO's hover command instead (a bug of `sentio-prober-control`
  24.4.0): neither the shared driver nor the tool uses it.
- **The tool sets no limit on `z`, `contactHeight` (but "above 0") and `overtravelGap` other than SENTIO's own.** It
  does not compare `z` with the contact height, nor the gap with what the probe card can take. A wrong contact height or
  a large gap moves the chuck at the next `MoveChuckContact`, which goes to the contact height (plus the gap when the
  overtravel is on) and has no separation check (it moves in Z on purpose): the probes are pressed into the wafer. Know
  the heights of the site before you send them (the facts and the `OpenProject` reply have `z` and `contactHeight`). A
  guard on the target height of the Z moves waits for the run on WPMIT (the owner's decision, 29 Nov 2026; see
  `progress.md`).
- **`MoveChuckZ` can drive the chuck up into the probes, to any height that SENTIO accepts** (as in WPAgent, which
  allowed it only for a Developer log-in): type `z` with care.
- **After `MoveChuckZ` (and `MoveChuckSafePosition`, which ends with one), send `MoveChuckSeparation` before any other
  move.** In the probing area SENTIO reports a height without a name after a Z move (the simulator's guess: `In
  Default`), and the separation check refuses the next move until `MoveChuckSeparation`. In the off-axis area `In
  Default` is a pair that the separation check allows (D11), whatever the height that `MoveChuckZ` gave: there the check
  does not stop the next move, `MoveChuckWide` to the probes too. The run on WPMIT records what SENTIO reports after
  these moves; a flow uses them only after it.

## Error codes

| Code | When |
|---|---|
| 400 | a parameter is missing, unknown, has the wrong type or a value that is not allowed, or the line cannot be read |
| 404 | not a command of the tool: unknown, not in the tool yet (step 2), or dropped |
| 409 | not allowed now, because of the state of the machine: the separation check, the contact check, a die move whose `projectName` is not the project that SENTIO has open, or a machine that another `wptool` uses |
| 500 | the command failed in the tool or on the machine |
| 503 | the machine is not reachable, the tool is not connected, no answer to the position query, no answer of SENTIO within 15 minutes, or the connection to SENTIO was lost |

A failed command does not block the tool: the next command runs.
