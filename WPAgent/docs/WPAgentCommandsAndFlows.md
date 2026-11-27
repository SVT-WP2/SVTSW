# WPAgent commands and flow

Every command is sent as a Kafka message to `svt.wp-agent.request`:

```json
{ "type": "<Command>", "data": { "user": "<wp_user>", "waferAgentName": "<wp_agent_name>", ...parameters } }
```

The reply comes back on `svt.wp-agent.request.reply` as `{ "status", "type": "<Command>Reply", "data": WpMachineStateDto, "error" }`. `its3 script` treats `status` = `Success` / `ok` as success. `WpMachineStateDto` is the agent and machine state: `WPAG_State`, user, opened project, loaded wafer, current die, `proberConnected`, `proberInitialized`.

## Part 1. Commands

| Command | Relevance | Required parameters | Reply | What it does | Example |
| --- | --- | --- | --- | --- | --- |
| `Initialize` | Relevant | `force` (bool, optional: initialize again when already initialized). Manual address fallback: not in the current WPAgent code, any other key gets error 400 | `InitializeReply` + machine state, or error 503 if the machine is off | The only way to connect the agent to the WP machine. The user sends it when the machine is needed; the address comes from the DB. | `python3.12 main.py send Initialize --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `UserLogIn` | Relevant | none | `UserLogInReply` + machine state | Logs the user in. Needed before the other commands. | `python3.12 main.py send UserLogIn --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `UserLogOut` | Relevant | none | `UserLogOutReply` + machine state | Logs the user out. The last command of the run. | `python3.12 main.py send UserLogOut --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `ResetAgent` | Relevant | none | `ResetAgentReply` + machine state | Resets the agent state machine. Logs the user out, so `UserLogIn` must follow. | `python3.12 main.py send ResetAgent --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `OpenProject` | Relevant | `projectName` (string) | `OpenProjectReply` + machine state | Opens the prober project for the chip type (BAM or SEG). | `python3.12 main.py send OpenProject --data='{"user":"user1","waferAgentName":"WPMIT_DEV","projectName":"<project_name>"}'` |
| `MoveChuckOffAxis` | Relevant | none | `MoveChuckOffAxisReply` + machine state | Moves the chuck to the off-axis (camera) area, away from the probes. | `python3.12 main.py send MoveChuckOffAxis --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckCenter` | Relevant | none | `MoveChuckCenterReply` + machine state | Moves the chuck to the wafer center. | `python3.12 main.py send MoveChuckCenter --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `AutoFocus` | Relevant | none | `AutoFocusReply` + machine state | Auto-focuses the active camera. | `python3.12 main.py send AutoFocus --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `AlignWafer` | Relevant | none in spec. The py file sends `align_die_col: -1`, `align_die_row: 1` | `AlignWaferReply` + machine state | Aligns the wafer. | `python3.12 main.py send AlignWafer --data='{"user":"user1","waferAgentName":"WPMIT_DEV","align_die_col":-1,"align_die_row":1}'` |
| `InitProbing` | Relevant | none | `InitProbingReply` + machine state | Runs OffAxis, Center, AutoFocus, AlignWafer and FindHome in one command. Run after loading a wafer, before testing. | `python3.12 main.py send InitProbing --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `FindHome` | Relevant | none | `FindHomeReply` + machine state, or error "Failed to find home position" | Finds the home die using vision, so row/column moves are correct. | `python3.12 main.py send FindHome --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckRowColumn` | Relevant | **Either** `col` + `row` (int) **or** `label` (string), not both. Optional: `subsite` (int, default 0), `precise` (bool, default false), `reference`, `precision_um`, `max_iterations`, `correction_settle_s`, `step_tolerance_um` (see below) | `MoveChuckDieReply` + machine state, message e.g. "Moved to die 'BAM03' (col=.., row=..)". Error 400 if neither or both of col/row and label are given | Moves to a die. Always goes to the off-axis side first, so the state becomes `OnDie_OffAxis_withoutPTPA`. With `precise: true` it moves by exact die pitches with closed-loop XY instead of the prober's step_die. | `python3.12 main.py send MoveChuckRowColumn --data='{"user":"user1","waferAgentName":"WPMIT_DEV","col":3,"row":2}'`<br>`python3.12 main.py send MoveChuckRowColumn --data='{"user":"user1","waferAgentName":"WPMIT_DEV","label":"BAM03"}'`<br>`python3.12 main.py send MoveChuckRowColumn --data='{"user":"user1","waferAgentName":"WPMIT_DEV","label":"BAM03","precise":true,"reference":"BAMTest"}'` |
| `SetPTPA` | Relevant with condition | `enable` (true / false) | `SetPTPAReply` + machine state | Enables or disables Probe Tip Position Alignment. | `python3.12 main.py send SetPTPA --data='{"user":"user1","waferAgentName":"WPMIT_DEV","enable":true}'` |
| `RunPTPA` | Relevant | none | `RunPTPAReply` + machine state | Runs Probe Tip Position Alignment: aligns the probe tips to the die pads with vision. | `python3.12 main.py send RunPTPA --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckWide` | Relevant | none | `MoveChuckWideReply` + machine state | Moves the die from off-axis to the wide area under the probes, ready for contact. | `python3.12 main.py send MoveChuckWide --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckXY` | Relevant | `x`, `y` (µm, float), `position`: `"Relative"` or `"Zero"` (all required) | `MoveChuckXYReply` + machine state, message "Moved chuck to x=.., y=.." | Plain (open-loop) XY move of the chuck. Developer-only: allowed only in state `UsedByDeveloper` (developer login). In its3.py it is only sent if the manual offset is not 0 (it is 0 now), so it is never sent. | `python3.12 main.py send MoveChuckXY --data='{"user":"user1","waferAgentName":"WPMIT_DEV","x":15,"y":15,"position":"Relative"}'` |
| `MoveChuckXYPrecise` | Relevant | `x`, `y` (µm). Optional: `position` `"Relative"` (default), `"Zero"` or `"Center"`, `precision_um` (default 1.0), `max_iterations` (default 3), `correction_settle_s` (default 0.2) | `MoveChuckXYPreciseReply` + machine state (not in the Swagger file) | Closed-loop XY move: moves, reads the real position, and corrects until it is within `precision_um`. Developer/sequencer command (not in the user or expert command lists). its3.py uses it for dies with `precise_offset_um` in `die_overrides` and undoes it after separation. | `python3.12 main.py send MoveChuckXYPrecise --data='{"user":"user1","waferAgentName":"WPMIT_DEV","x":1.5,"y":-0.5,"position":"Relative"}'` |
| `MoveChuckContact` | Relevant | none | `MoveChuckContactReply` + machine state | Raises the chuck so the probes touch the die. | `python3.12 main.py send MoveChuckContact --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckSeparation` | Relevant | none | `MoveChuckSeparationReply` + machine state | Lowers the chuck so the probes lift off the die. | `python3.12 main.py send MoveChuckSeparation --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckHome` | Relevant | none | `MoveChuckHomeReply` + machine state | Moves the chuck to the home (park) position. | `python3.12 main.py send MoveChuckHome --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `ShowStatus` | Relevant | none (no `user` needed) | `ShowStatusReply`, message "Agent: .. \| Machine: connected/not connected, initialized/not initialized \| State: .. \| User: .. \| Project: .. \| Wafer: .." | Shows the agent and machine status. Reads only the agent's own state, so it works in any state, before `Initialize` and while the machine is off. | `python3.12 main.py send ShowStatus --data='{"waferAgentName":"WPMIT_DEV"}'` |
| `SetContactHeight` | Relevant | `contactHeight` (µm, positive number, optional). If omitted, uses the contact height saved by the last `OpenProject` | `SetContactHeightReply` + machine state. Error 400 if no height is known or the value is not a positive number | Sets the contact height of the current chuck site. Does not move the chuck. Allowed in `OnDie_Wide_withPTPA`, `OnDie_Wide_withoutPTPA`, `UsedByDeveloper`. | `python3.12 main.py send SetContactHeight --data='{"user":"user1","waferAgentName":"WPMIT_DEV","contactHeight":10500.0}'` |
| `SetChuckOvertravel` | Relevant | `overtravelGap` (µm). Swagger calls it `overdrive` | `SetChuckOvertravelReply` + machine state, message "SetOvertravel command successfully executed" | Enables overtravel and sets the overtravel gap for all chuck sites. Allowed in `OnDie_Wide_withPTPA`, `OnDie_Wide_withoutPTPA`, `UsedByDeveloper`. | `python3.12 main.py send SetChuckOvertravel --data='{"user":"user1","waferAgentName":"WPMIT_DEV","overtravelGap":20.0}'` |
| `DisableOvertravel` | Relevant | none | `DisableOvertravelReply` + machine state, message "DisableOvertravel command successfully executed" | Sets the overtravel gap to 0. Allowed only in `UsedByDeveloper` (developer login). | `python3.12 main.py send DisableOvertravel --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckTopLeft` | Relevant | none | `MoveChuckTopLeftReply` + machine state | Relative XY move of x=+15, y=-10 µm (fixed in code). Allowed only in `UsedByDeveloper` (developer login). | `python3.12 main.py send MoveChuckTopLeft --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckTopRight` | Relevant | none | `MoveChuckTopRightReply` + machine state | Relative XY move of x=-15, y=-10 µm (fixed in code). Allowed only in `UsedByDeveloper` (developer login). | `python3.12 main.py send MoveChuckTopRight --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckBottomLeft` | Relevant | none | `MoveChuckBottomLeftReply` + machine state | Relative XY move of x=+15, y=+10 µm (fixed in code). Allowed only in `UsedByDeveloper` (developer login). | `python3.12 main.py send MoveChuckBottomLeft --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckBottomRight` | Relevant | none | `MoveChuckBottomRightReply` + machine state, message "Chuck moved to bottom-right" | Relative XY move of x=-15, y=+10 µm (fixed in code). Allowed only in `UsedByDeveloper` (developer login). | `python3.12 main.py send MoveChuckBottomRight --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckZ` | Relevant | `z` (µm, float, required) | `MoveChuckZReply` + machine state, message "Moved chuck to z=.." | Moves the chuck to a Z height. Allowed only in `UsedByDeveloper` (developer login). | `python3.12 main.py send MoveChuckZ --data='{"user":"user1","waferAgentName":"WPMIT_DEV","z":10377.7}'` |
| `MoveChuckSafePosition` | Relevant | none | `MoveChuckSafePositionReply` + machine state, message "Probe station is in safe position" | Off-axis, then XY to x=37500, y=160000 µm from center, then Z=10377.7 µm (all fixed in code). Allowed in `OpenedProject` or `Aligned`, ends in `ChuckSafePosition`. | `python3.12 main.py send MoveChuckSafePosition --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `LocalMode` | Relevant | none | `LocalModeReply` + machine state, message "Local mode" | Gives control of the prober back to its local UI (SENTIO). Allowed only in `UsedByDeveloper` (developer login). Most commands already do this at the end. | `python3.12 main.py send LocalMode --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `LoadWafer` | Relevant | `waferId` (number, required), `orientation` (string) | `LoadWaferReply`, "Wafer has been loaded". Error 400 "Wafer already loaded" | Loads a wafer onto the chuck and updates the loaded wafer in the DB. State `Unloaded` → `UserLogged`. | `python3.12 main.py send LoadWafer --data='{"user":"user1","waferAgentName":"WPMIT_DEV","waferId":25,"orientation":"<orientation>"}'` |
| 🔴 `MoveChuckLoadedWafer` | Relevant | none | `MoveChuckLoadedWaferReply` + machine state | Loads the same wafer again (load + off-axis), no DB update. State `ChuckUnloaded` → `UserLogged`. | `python3.12 main.py send MoveChuckLoadedWafer --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `UnloadWafer` | Relevant | none | `UnloadWaferReply`, "Wafer unloaded". Error 400 "No wafer loaded" | Unloads the wafer and clears it in the DB. From `OpenedProject`, `Aligned`, `ChuckSafePosition` → `Unloaded`. | `python3.12 main.py send UnloadWafer --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `MoveChuckUnloadWafer` | Relevant | none | `MoveChuckUnloadWaferReply`, "Wafer unloaded". Error 400 "No wafer loaded" | Unloads the wafer without a DB update. From `OpenedProject`, `Aligned`, `ChuckSafePosition` → `ChuckUnloaded`. | `python3.12 main.py send MoveChuckUnloadWafer --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `MoveChuckAsic` | Irrelevant to me | `asicId` (int, DB id, required), `subsite` (int, default 0) | `MoveChuckAsicReply` + machine state | Moves to the die of an ASIC from the DB with the full sequence: OffAxis → RowColumn → AutoFocus → RunPTPA → Wide. From `Aligned` or any `OnDie_*` → `OnDie_Wide_withPTPA`. | `python3.12 main.py send MoveChuckAsic --data='{"user":"user1","waferAgentName":"WPMIT_DEV","asicId":123}'` |
| `MoveChuckNextDie` | Relevant | none | `MoveChuckNextDieReply` + machine state | Goes off-axis and steps to the next die of the wafer map. From `Aligned` or any `OnDie_*` → `OnDie_OffAxis_withoutPTPA`. | `python3.12 main.py send MoveChuckNextDie --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckPreviousDie` | Relevant | none | `MoveChuckPreviousDieReply` + machine state | Goes off-axis and steps to the previous die. Same states as `MoveChuckNextDie`. | `python3.12 main.py send MoveChuckPreviousDie --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `MoveChuckToWorkArea` | Relevant | `workArea` (string, required by the validator; the function argument is `work_area`) | `MoveChuckToWorkAreaReply` + machine state | Moves the chuck to a named work area of the prober. Developer only (`UsedByDeveloper`). | `python3.12 main.py send MoveChuckToWorkArea --data='{"user":"user1","waferAgentName":"WPMIT_DEV","workArea":"<work_area>"}'` |
| `SwitchCamera` | Relevant | `mountPoint` (string, required) | `SwitchCameraReply` + machine state | Switches the active camera. Developer only (`UsedByDeveloper`). | `python3.12 main.py send SwitchCamera --data='{"user":"user1","waferAgentName":"WPMIT_DEV","mountPoint":"<mount_point>"}'` |
| 🔴 `TakeScreenshot` | Relevant | all optional: `fileName`, `snapshot_type` (`CameraRaw` / `WithOverlays`), `save_locally` (default true), `outputDir` (default `screenshotsSVT`), `wafer` | `TakeScreenshotReply` + file path | Saves a camera image (.jpg), under `Imaging/<wafer>/<outputDir>` when `wafer` is set. Developer only (`UsedByDeveloper`). | `python3.12 main.py send TakeScreenshot --data='{"user":"user1","waferAgentName":"WPMIT_DEV","snapshot_type":"CameraRaw","wafer":"Wafer25","outputDir":"BAM00"}'` |
| 🔴 `TestingLock` | Relevant but for old flow | `reason` (default "Testing in progress"), `testSequenceId` (optional) | `TestingLockReply`. Error if already locked by someone else | Locks the agent during a test so other users can't interfere. State `AtContact` → `AtContact_Locked`. | `python3.12 main.py send TestingLock --data='{"user":"user1","waferAgentName":"WPMIT_DEV","reason":"Testing BAM00"}'` |
| 🔴 `TestingUnlock` | Relevant but for old flow | `force` (bool, developer only) | `TestingUnlockReply`, or "WP Agent is not locked" | Releases the lock. Only the user who locked it or a developer can unlock. `AtContact_Locked` → `AtContact`. Swagger spells it `TestingUnLock`, the code uses `TestingUnlock`. | `python3.12 main.py send TestingUnlock --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `StressOpenProject` | Irrelevant | `projectNameFirst`, `projectNameSecond`, `iterations` (required), `delay` (s, default 0) | `StressOpenProjectReply`, "test is DONE" | Opens the two projects in turn N times to stress-test project switching. Not in any state's command list, so developer only. | `python3.12 main.py send StressOpenProject --data='{"user":"user1","waferAgentName":"WPMIT_DEV","projectNameFirst":"<project_1>","projectNameSecond":"<project_2>","iterations":10}'` |
| `RunSequencer` | Relevant | `filepath` (path to a .json sequence). Swagger and the validator say `filePath`, but the code reads `filepath` | `RunSequencerReply` with the result of each step | Runs the commands listed in a JSON file one after another. Developer only. | `python3.12 main.py send RunSequencer --data='{"user":"user1","waferAgentName":"WPMIT_DEV","filepath":"<sequence.json>"}'` |
| 🔴 `Help` | Irrelevant | `command` (optional) | `HelpReply` with the help text | Shows help for all commands or for one, from `utilities/WPCommandsHelpList.json`. Works in any state. | `python3.12 main.py send Help --data='{"waferAgentName":"WPMIT_DEV","command":"MoveChuckRowColumn"}'` |
| 🔴 `ListProbers` | Irrelevant | `timeout` (s, default 15, optional) | `ListProbersReply` with the machines. Error 404 if none or the DB agent doesn't answer | Lists all wafer probe machines from the DB. Works in any state. | `python3.12 main.py send ListProbers --data='{"waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `ListChipTypes` | Irrelevant | none | `ListChipTypesReply`, "Chip types retrieval not yet implemented" | Not implemented yet in the code. | `python3.12 main.py send ListChipTypes --data='{"waferAgentName":"WPMIT_DEV"}'` |
| 🔴 `ListOrientations` | Irrelevant | none | none: not registered in `WPCmdMap.py`, so the agent doesn't run it | A function exists in `actions/WPDataBaseActions.py` but it isn't connected to a command, and it's not implemented yet either. | `python3.12 main.py send ListOrientations --data='{"waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `UpdateLoadedWafer` | Irrelevant | `waferId` (must match the loaded wafer), `orientation` | `UpdateLoadedWaferReply` | Corrects the orientation stored in the DB for the loaded wafer. Moves nothing, cannot load/unload. Expert, only in `OpenedProject`. | `python3.12 main.py send UpdateLoadedWafer --data='{"user":"user1","waferAgentName":"WPMIT_DEV","waferId":25,"orientation":"<orientation>"}'` |
| 🟠 `UpdateInstalledProbeCard` | Irrelevant | `probeCardId` (must match the installed card), `orientation` | `UpdateInstalledProbeCardReply` | Corrects the orientation stored in the DB for the installed probe card. Moves nothing. Expert, only in `OpenedProject`. | `python3.12 main.py send UpdateInstalledProbeCard --data='{"user":"user1","waferAgentName":"WPMIT_DEV","probeCardId":3,"orientation":"<orientation>"}'` |
| 🟠 `GetInfo` | Irrelevant | none | `GetInfoReply` with die position and wafer map info | Shows the current die position and wafer map info. Read-only, works in any state. Marked `# !! irrelevant` in `WPCmdMap.py`. | `python3.12 main.py send GetInfo --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `ChangeProject` | Relevant but duplicate OpenProject | `projectName` (string) | `ChangeProjectReply` + machine state | Switches to another prober project. Expert command. | `python3.12 main.py send ChangeProject --data='{"user":"user1","waferAgentName":"WPMIT_DEV","projectName":"<project_name>"}'` |
| 🟠 `GetChuckPosition` | Relevant | none | `GetChuckPositionReply`: In Contact or In Separation | Reports whether the chuck is in contact or in separation. Developer only. | `python3.12 main.py send GetChuckPosition --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `ReconnectProber` | Relevant | none | `ReconnectProberReply` + machine state. Error 409 while another command runs | Reconnects to the prober after it was powered off or restarted, without restarting WPAgent. Forgets project, die, chuck position and lock, returns to `UserLogged`: run `OpenProject` and `InitProbing` after it. Expert. | `python3.12 main.py send ReconnectProber --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `GetAgentState` | Irrelevant | none | `GetAgentStateReply` with the state machine status | Returns the agent state machine status. Read-only, any state. Marked `# !! irrelevant` in `WPCmdMap.py`. | `python3.12 main.py send GetAgentState --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `ListAvailableCommands` | Irrelevant | none | `ListAvailableCommandsReply` with the command list | Lists all commands registered in `WPCmdMap.py`. Read-only, any state. | `python3.12 main.py send ListAvailableCommands --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `RunSequencerYAML` | Relevant, but can be refactored | `filepath` (path to a .yaml sequence); any other key overrides a `params` value of the file | `RunSequencerYAMLReply` with the result of each step | Runs the steps of a YAML sequence file (with `$param` substitution). Not allowed inside a built-in sequence (error 403). Developer only. | `python3.12 main.py send RunSequencerYAML --data='{"user":"user1","waferAgentName":"WPMIT_DEV","filepath":"sequencer/<sequence>.yaml"}'` |
| 🟠 `SaveChuckPosition` | Relevant | all optional: `name` (default `contact`), `label` (die label, e.g. `BAM00`) | `SaveChuckPositionReply` | Reads chuck X/Y (Zero reference), contact height and current die and saves them in `Contacting/<project>/positions.json`. Moves nothing. Developer/sequence step. | `python3.12 main.py send SaveChuckPosition --data='{"user":"user1","waferAgentName":"WPMIT_DEV","name":"contact","label":"BAM00"}'` |
| 🟠 `MoveChuckToSavedPosition` | Relevant | all optional: `name` (default `ptpa_ref`), `precision_um` (0.15), `max_iterations` (10), `correction_settle_s` (0.1) | `MoveChuckToSavedPositionReply` + machine state | Closed-loop XY move to a position saved by `SaveChuckPosition`. No Z move. Developer/sequence step. | `python3.12 main.py send MoveChuckToSavedPosition --data='{"user":"user1","waferAgentName":"WPMIT_DEV","name":"ptpa_ref"}'` |
| 🟠 `MoveChuckBySavedOffset` | Relevant | all optional: `name` (default `pad_target`), `max_offset_um` (40), `precision_um` (0.15), `max_iterations` (10), `correction_settle_s` (0.1) | `MoveChuckBySavedOffsetReply` + machine state. Offset above `max_offset_um`: error state, nothing moves | Closed-loop relative XY move by the offset saved by `ComputePadTargetOffset`. Meant right after `MoveChuckToSavedPosition`. Developer/sequence step. | `python3.12 main.py send MoveChuckBySavedOffset --data='{"user":"user1","waferAgentName":"WPMIT_DEV","name":"pad_target"}'` |
| 🟠 `AnalyzeNeedleMarks` | Relevant | `folder` (die folder, required). Optional: `wafer`, `config` (default `lec`), `pattern` (default `*_LEC.tif`), `contrast`, `require_ok`, `root` | `AnalyzeNeedleMarksReply`; JSON, CSV and overlay written next to the image | Needle-mark analysis of the newest stitched LEC image of a die. No prober movement. Developer/sequence step. | `python3.12 main.py send AnalyzeNeedleMarks --data='{"user":"user1","waferAgentName":"WPMIT_DEV","folder":"BAM00","wafer":"Wafer"}'` |
| 🟠 `ComputePadTargetOffset` | Relevant | `folder` (required). Optional: `wafer`, `root`, `corner`, `inset_um`, `name` (default `pad_target`), `max_aspect`, `min_valid_fraction`, `max_spread_um`, `chuck_sign_x`, `chuck_sign_y` (defaults from `configs/WPContactingConfig.json`) | `ComputePadTargetOffsetReply` with dx/dy | Computes the chuck offset to a target on the pads from the newest needle-mark report and saves it in `Contacting/<project>/offsets.json`. No prober movement. Developer/sequence step. | `python3.12 main.py send ComputePadTargetOffset --data='{"user":"user1","waferAgentName":"WPMIT_DEV","folder":"C0R0","wafer":"Wafer"}'` |
| `GetDieSize` | Relevant | none | `GetDieSizeReply` with die size, axis orientation, grid origin, current die, learned steps | Reads the die size (pitch) of the open project's wafer map from SENTIO. Used by precise `MoveChuckRowColumn`. Moves nothing, any state. | `python3.12 main.py send GetDieSize --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| `GetDieList` | Relevant | none | `GetDieListReply` with `steps` [{label, col, row}] | Lists the dies of the open project from its die map, so a sequence can loop over them. Moves nothing, any state. | `python3.12 main.py send GetDieList --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `MeasureLECTopographyDie` | Relevant | `label`, `wafer` (required). Optional: `positions`, `n_points` (9), `row_spacing_um` (2476), `start_config` (`LEC`), `settle_s` (0.2), `min_points` | `MeasureLECTopographyDieReply`; saved in `Contacting/topography/<wafer>/LEC_topography.json` | LEC topography of one die: autofocus on the 9 LEC positions and store focus heights, chuck Z and stats. Developer/sequence step. | `python3.12 main.py send MeasureLECTopographyDie --data='{"user":"user1","waferAgentName":"WPMIT_DEV","label":"BAMTest","wafer":"L3W15"}'` |
| 🟠 `ComputeTopographyCorrection` | Relevant | `die`, `wafer` (required). Optional: `reference` (default `BAMTest`), `max_abs_um` (40), `min_common` (2) | `ComputeTopographyCorrectionReply`; saved in `Contacting/topography/<wafer>/dies/<die>.json`. abs(dz) > `max_abs_um`: error state | dz = LEC focus height of a die minus that of the reference die; overdrive correction = -dz. Moves nothing. Developer/sequence step. | `python3.12 main.py send ComputeTopographyCorrection --data='{"user":"user1","waferAgentName":"WPMIT_DEV","die":"BAM03","wafer":"L3W15"}'` |
| 🟠 `TakeImage` | Relevant | all optional: `snapshot_type`, `save_locally`, `outputDir`, `num_columns` (5), `num_rows` (5), `column_spacing_um`, `row_spacing_um`, `start_x_um`, `start_y_um`, ... | `TakeImageReply` with the stitched image path | Steps the chuck in a row/column raster, takes a JPEG at each position, then stitches them into one image. Developer only. | `python3.12 main.py send TakeImage --data='{"user":"user1","waferAgentName":"WPMIT_DEV","num_columns":5,"num_rows":5,"outputDir":"screenshots"}'` |
| 🟠 `TakeImageWaferER2` | Relevant | optional: any `params` key of `TakeImageWafer_ER2.yaml`, e.g. `wafer` | `TakeImageWaferER2Reply` with the result of each step | Built-in sequence: full 300 mm ER2 wafer mosaic (103 × 123 tiles, circular mask). Expert. | `python3.12 main.py send TakeImageWaferER2 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageBAM` | Relevant | optional: `bams` (default BAM00..BAM19), `wafer`, raster and flatfield params of the YAML | `TakeImageBAMReply` with the result of each step | Built-in sequence: opens the ER2 babyMOSAIX project and images each BAM die (10 × 9 tiles), stitched to TIFF in `Imaging/<wafer>/<die>/`. Expert. | `python3.12 main.py send TakeImageBAM --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25","bams":["BAM00"]}'` |
| 🟠 `TakeImageSEG` | Relevant | optional: `segs` (default `SEG4`), `wafer`, raster and flatfield params of the YAML | `TakeImageSEGReply` with the result of each step | Built-in sequence: images SEG dies (91 × 41 tiles), stitched to TIFF. Expert. | `python3.12 main.py send TakeImageSEG --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageLEC` | Relevant | optional: `bams`, `segs`, `wafer`, raster and flatfield params of the YAML | `TakeImageLECReply` with the result of each step | Built-in sequence: images the LEC column (1 × 9 tiles) of every BAM and SEG die, file suffix `_LEC`. Expert. | `python3.12 main.py send TakeImageLEC --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageL2` | Relevant | optional: `segs` (default `SEG4`), `wafer`, raster params of the YAML | `TakeImageL2Reply` with the result of each step | Built-in sequence: L2 area image of the MOSAIX die (91 × 41 tiles), folder `L2`. Expert. | `python3.12 main.py send TakeImageL2 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageL1_0-3` | Relevant | optional: `segs` (default `SEG3`), `wafer`, raster params of the YAML | `TakeImageL1_0-3Reply` with the result of each step | Built-in sequence: L1 area image (91 × 33 tiles) on SEG3, folder `L1`. Expert. | `python3.12 main.py send TakeImageL1_0-3 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageL1_1-4` | Relevant | optional: `segs` (default `SEG4`), `wafer`, raster params of the YAML | `TakeImageL1_1-4Reply` with the result of each step | Built-in sequence: L1 area image (91 × 33 tiles) on SEG4, folder `L1`. Expert. | `python3.12 main.py send TakeImageL1_1-4 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageL0_0-2` | Relevant | optional: `segs` (default `SEG2`), `wafer`, raster params of the YAML | `TakeImageL0_0-2Reply` with the result of each step | Built-in sequence: L0 area image (1 × 25 tiles) on SEG2, folder `L0`. Expert. | `python3.12 main.py send TakeImageL0_0-2 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageL0_1-3` | Relevant | optional: `segs` (default `SEG3`), `wafer`, raster params of the YAML | `TakeImageL0_1-3Reply` with the result of each step | Built-in sequence: L0 area image (91 × 25 tiles) on SEG3, folder `L0`. Expert. | `python3.12 main.py send TakeImageL0_1-3 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageL0_2-4` | Relevant | optional: `segs` (default `SEG4`), `wafer`, raster params of the YAML | `TakeImageL0_2-4Reply` with the result of each step | Built-in sequence: L0 area image (91 × 25 tiles) on SEG4, folder `L0`. Expert. | `python3.12 main.py send TakeImageL0_2-4 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `BrightnessCorrection` | Relevant | optional: `wafer`, `num_columns`/`num_rows` (5 × 5), `flatfield_sigma` (300), ... | `BrightnessCorrectionReply` with the result of each step | Built-in sequence: images a 5 × 5 grid near the wafer centre and builds the illumination flatfield `Imaging/<wafer>/CALIBRATION_COLOR/flatfield.npy` used by the TakeImage sequences. Expert. | `python3.12 main.py send BrightnessCorrection --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `TakeImageLECDie` | Relevant | `label` or `col`+`row`. Optional: `die` (folder name), `wafer` | `TakeImageLECDieReply` with the result of each step | Built-in sequence: LEC imaging of one die (raster, stitch, cleanup, archive). Expert. | `python3.12 main.py send TakeImageLECDie --data='{"user":"user1","waferAgentName":"WPMIT_DEV","col":0,"row":0,"die":"C0R0","wafer":"Wafer"}'` |
| 🟠 `NeedleOffsetMeasureER2B` | Relevant | `label` or `col`+`row`. Optional: `die`, `wafer`, `corner` (default `bottom_left`), `inset_um` (20) | `NeedleOffsetMeasureER2BReply` with the result of each step | Built-in sequence, part 1 of pad-target contacting on ER2B: PTPA, save position, contact, LEC image, needle-mark analysis, offset to the pad target. Expert. | `python3.12 main.py send NeedleOffsetMeasureER2B --data='{"user":"user1","waferAgentName":"WPMIT_DEV","col":0,"row":0,"die":"C0R0","wafer":"Wafer"}'` |
| 🟠 `MoveToPadTarget` | Relevant | optional: `position_name` (`ptpa_ref`), `offset_name` (`pad_target`), `max_offset_um` (40) | `MoveToPadTargetReply` with the result of each step | Built-in sequence: `MoveChuckToSavedPosition` then `MoveChuckBySavedOffset`. XY only, no wide/contact. Expert. | `python3.12 main.py send MoveToPadTarget --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `LECTopographyER2` | Relevant | `wafer` (required) | `LECTopographyER2Reply` with the result of each step | Built-in sequence: `MeasureLECTopographyDie` on every die of the ER2 babyMOSAIX and MOSAIX projects. Expert. | `python3.12 main.py send LECTopographyER2 --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"L3W15"}'` |
| 🟠 `LECTopographyER2B` | Relevant | `wafer` (required) | `LECTopographyER2BReply` with the result of each step | Built-in sequence: `MeasureLECTopographyDie` on every die of the ER2B projects. Expert. | `python3.12 main.py send LECTopographyER2B --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"L3W15"}'` |
| 🟠 `ComputeCouplingConstants` | Relevant | optional: `log_file` (default `chuck_xy_log.csv`), `wafer` | `ComputeCouplingConstantsReply` | Computes the XY axis-coupling constants from a `DebugChuckMovement` log and saves them in `Imaging/<wafer>/CALIBRATION_MOVEMENT/`. Sequencer step. | `python3.12 main.py send ComputeCouplingConstants --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |
| 🟠 `GetChuckXY` | Relevant | optional: `log_file` (default `chuck_xy_log.csv`), `label` | `GetChuckXYReply` with actual x, y (µm, Zero reference) | Reads the real chuck XY and appends it to a CSV log, to diagnose drift. Sequencer step. | `python3.12 main.py send GetChuckXY --data='{"user":"user1","waferAgentName":"WPMIT_DEV","label":"row0_col3"}'` |
| 🟠 `BuildFlatfield` | Relevant | `folder` (required). Optional: `wafer`, `sample_n` (64), `sigma` (300), `output` (`flatfield.npy`) | `BuildFlatfieldReply` | Builds an illumination flatfield from a sample of tiles in a folder. Sequencer step. | `python3.12 main.py send BuildFlatfield --data='{"user":"user1","waferAgentName":"WPMIT_DEV","folder":"CALIBRATION_COLOR","wafer":"Wafer25"}'` |
| 🟠 `GenerateRasterSteps` | Relevant | optional: `num_columns`, `num_rows`, `column_spacing_um`, `row_spacing_um`, `start_x_um`, `start_y_um`, `wafer_radius_um`, ... | `GenerateRasterStepsReply` with the steps | Pre-computes the raster positions and file names (with drift correction, optional circular mask) for imaging sequences. Moves nothing. Sequencer step. | `python3.12 main.py send GenerateRasterSteps --data='{"user":"user1","waferAgentName":"WPMIT_DEV","num_columns":10,"num_rows":9}'` |
| 🟠 `Sleep` | Relevant | `seconds` (default 1) | `SleepReply` | Waits the given number of seconds. Sequencer step. | `python3.12 main.py send Sleep --data='{"user":"user1","waferAgentName":"WPMIT_DEV","seconds":2}'` |
| 🟠 `StitchImagesFull` | Relevant | `folder` (required). Optional: `wafer`, `save_overview_jpg`, `pyramid_tiff`, `tiff_quality` (75), `name_suffix`, `n_workers`, `flatfield`, `flatfield_strength` (1.0) | `StitchImagesFullReply` with the image path | Stitches the raster tiles of a folder into one large image (RAM-bounded), with optional flatfield correction. Sequencer step. | `python3.12 main.py send StitchImagesFull --data='{"user":"user1","waferAgentName":"WPMIT_DEV","folder":"BAM00","wafer":"Wafer25"}'` |
| 🟠 `CropImage` | Relevant | `folder` (required). Optional: `wafer`, `x_px`, `y_px`, `width_px`, `height_px`, `source`, `output`, `tif_quality` | `CropImageReply` | Crops a stitched image (bottom-left origin). Sequencer step. | `python3.12 main.py send CropImage --data='{"user":"user1","waferAgentName":"WPMIT_DEV","folder":"BAM00","wafer":"Wafer25","x_px":0,"y_px":0,"width_px":2000,"height_px":2000}'` |
| 🟠 `CleanupRasterImages` | Relevant | `folder` (required). Optional: `wafer` | `CleanupRasterImagesReply` | Deletes the raster tile images of a folder, keeps the stitched results, TIFFs and logs. Sequencer step. | `python3.12 main.py send CleanupRasterImages --data='{"user":"user1","waferAgentName":"WPMIT_DEV","folder":"BAM00","wafer":"Wafer25"}'` |
| 🟠 `ArchiveImaging` | Relevant | optional: `source_dir` (default `Imaging`), `dest_dir` (default the EOS `prober_imaging` folder) | `ArchiveImagingReply` | Moves the imaging results file by file to EOS, then deletes the local folder. Sequencer step. | `python3.12 main.py send ArchiveImaging --data='{"user":"user1","waferAgentName":"WPMIT_DEV"}'` |
| 🟠 `DeleteImagingFolder` | Relevant | `wafer` | `DeleteImagingFolderReply` | Deletes `Imaging/<wafer>` with all its contents, including calibration folders. Run `ArchiveImaging` first. Sequencer step. | `python3.12 main.py send DeleteImagingFolder --data='{"user":"user1","waferAgentName":"WPMIT_DEV","wafer":"Wafer25"}'` |

🟠 = the remaining commands from the command map `WPAgent/WPCmdMap.py` (`COMMAND_ROUTER`) that are not in the Swagger file or have to be tested on real machine. With them the table lists every command of the CMD map.

### `MoveChuckRowColumn` variants

| Variant | Parameters | How it moves |
| --- | --- | --- |
| By coordinates | `col`, `row`, optional `subsite` | Prober `step_die` to that column/row of the wafer map. |
| By label | `label`, optional `subsite` | The label is turned into col/row with the die map of the open project. ITS3 labels like `BAM00`, `SEG0`; SVT labels like `MOSAIX-1_ER2-W1` or `babyMOSAIX-1_1_ER2-W1`. |
| Precise | `col`+`row` or `label`, plus `precise: true` | Target XY = reference XY + whole die pitches (die size from the wafer map), reached with closed-loop `MoveChuckXYPrecise`. The chuck lands on the same point inside the target die as on the reference die. No calibration needed. Cannot be combined with `subsite` (error 400). |

Precise-only parameters:

| Parameter | Default | Meaning |
| --- | --- | --- |
| `reference` | empty | A position saved with `SaveChuckPosition` in the off-axis area, e.g. `BAMTest` (after PTPA on it). Empty means the current position/die. |
| `precision_um` | 0.5 | Target accuracy of the closed-loop XY move, µm. |
| `max_iterations` | 10 | Max correction steps of the closed-loop move. |
| `correction_settle_s` | 0.1 | Wait between correction steps, s. |
| `step_tolerance_um` | 50.0 | Accepted difference between the prober's die-to-die step and the die size, µm. |

## Part 2. Flows

### ER2-BAM: PTPA only

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the ER2 babyMOSAIX project
4. `InitProbing` (aligns on the same babyMOSAIX project, no project switch)
5. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
6. `SetPTPA` true (optional), then `RunPTPA`
7. `MoveChuckWide`
8. `MoveChuckContact`
9. Run the tests
10. `MoveChuckSeparation`
11. Next die: repeat from step 5 (after the last die, continue)
12. `MoveChuckOffAxis`
13. `MoveChuckHome`
14. `UserLogOut`

### ER2-BAM: PTPA + TopRight

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the ER2 babyMOSAIX project
4. `InitProbing` (aligns on the same babyMOSAIX project, no project switch)
5. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
6. `SetPTPA` true (optional), then `RunPTPA`
7. `MoveChuckWide`
8. `MoveChuckTopRight` (relative x=-15, y=-10 µm) *(guess: developer login needed, and TopRight is done in addition to PTPA)*
9. `MoveChuckContact`
10. Run the tests
11. `MoveChuckSeparation`
12. Next die: repeat from step 5 (after the last die, continue)
13. `MoveChuckOffAxis`
14. `MoveChuckHome`
15. `UserLogOut`

### ER2-SEG (Mosaix): PTPA only

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the ER2 MOSAIX project
4. `InitProbing` (opens the babyMOSAIX alignment project, aligns, reopens the MOSAIX project, runs FindHome)
5. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
6. `SetPTPA` true (optional), then `RunPTPA`
7. `MoveChuckWide`
8. `MoveChuckContact`
9. Run the tests
10. `MoveChuckSeparation`
11. Next die: repeat from step 5 (after the last die, continue)
12. `MoveChuckOffAxis`
13. `MoveChuckHome`
14. `UserLogOut`

### ER2-SEG (Mosaix): PTPA + TopRight

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the ER2 MOSAIX project
4. `InitProbing` (opens the babyMOSAIX alignment project, aligns, reopens the MOSAIX project, runs FindHome)
5. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
6. `SetPTPA` true (optional), then `RunPTPA`
7. `MoveChuckWide`
8. `MoveChuckTopRight` (relative x=-15, y=-10 µm) *(guess: developer login needed, and TopRight is done in addition to PTPA)*
9. `MoveChuckContact`
10. Run the tests
11. `MoveChuckSeparation`
12. Next die: repeat from step 5 (after the last die, continue)
13. `MoveChuckOffAxis`
14. `MoveChuckHome`
15. `UserLogOut`

### ER2B-BAM: PTPA only

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the ER2B babyMOSAIX project
4. `AlignWafer`
5. `FindHome`
6. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
7. `SetPTPA` true (optional), then `RunPTPA`
8. `MoveChuckWide`
9. `MoveChuckContact`
10. Run the tests
11. `MoveChuckSeparation`
12. Next die: repeat from step 5 (after the last die, continue)
13. `MoveChuckOffAxis`
14. `MoveChuckHome`
15. `UserLogOut`

### ER2B-BAM: PTPA + TopRight

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the ER2B babyMOSAIX project
4. `AlignWafer`
5. `FindHome`
6. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
7. `SetPTPA` true (optional), then `RunPTPA`
8. `MoveChuckWide`
9. `MoveChuckTopRight` (relative x=-15, y=-10 µm) *(guess: developer login needed, and TopRight is done in addition to PTPA)*
10. `MoveChuckContact`
11. Run the tests
12. `MoveChuckSeparation`
13. Next die: repeat from step 5 (after the last die, continue)
14. `MoveChuckOffAxis`
15. `MoveChuckHome`
16. `UserLogOut`

### ER2-thinned: PTPA only

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the SEG project
4. `MoveChuckOffAxis`
5. `InitProbing` (opens the babyMOSAIX alignment project, aligns, reopens the MOSAIX project, runs FindHome)
6. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
7. `SetPTPA` true (optional), then `RunPTPA`
8. `MoveChuckWide`
9. `MoveChuckContact`
10. Run the tests
11. `MoveChuckSeparation`
12. Next die: repeat from step 5 (after the last die, continue)
13. `MoveChuckOffAxis`
14. `MoveChuckHome`
15. `UserLogOut`

### ER2-thinned: PTPA + TopRight

1. `Initialize`
2. `UserLogIn`
3. `OpenProject` with the SEG project
4. `MoveChuckOffAxis`
5. `InitProbing` (opens the babyMOSAIX alignment project, aligns, reopens the MOSAIX project, runs FindHome)
6. `MoveChuckRowColumn` to the die (`label`, or `col` + `row`)
7. `SetPTPA` true (optional), then `RunPTPA`
8. `MoveChuckWide`
9. `MoveChuckTopRight` (relative x=-15, y=-10 µm) *(guess: developer login needed, and TopRight is done in addition to PTPA)*
10. `MoveChuckContact`
11. Run the tests
12. `MoveChuckSeparation`
13. Next die: repeat from step 5 (after the last die, continue)
14. `MoveChuckOffAxis`
15. `MoveChuckHome`
16. `UserLogOut`
