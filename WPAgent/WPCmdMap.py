import actions.WPProjectActions as project_actions
from utilities.WPResponseBuilder import ResponseBuilder
import actions.WPSequencerActions as sequencer_actions
from actions.WPSequencerActionsYAML import run_sequencer_yaml
import actions.WPDataBaseActions as database_actions
from utilities.WPAgentLogger import WPAgentLogger, Severity
from stateMachine.WpAgentStateMachineGlobals import agentStateMachine
import actions.WPTestingActions as testing_actions
import actions.WPCommandActions as command_actions
import actions.WPLoginActions as user_actions
import actions.WPImagingActions as imaging_actions
import actions.WPContactingActions as contacting_actions
import actions.WPDieGridActions as die_grid_actions
import actions.WPTopographyActions as topography_actions
import actions.WPContactReviewActions as contact_review_actions

from drivers.WPFactory import ProberNotConnectedError
from services.WPProberConnectionWatch import is_prober_connected
from utilities.WPCommandConstants import BYPASS_COMMANDS
from utilities.WPValidationDecorator import validate_command_with_name
from utilities.WPSequenceContext import trusted_sequence, in_trusted_sequence

def _yaml_command(command_name, yaml_path):
    """Returns a handler that runs a fixed, built-in YAML file via the sequencer.

    The caller is validated once as ``command_name`` (login, agent name, hierarchy
    - see EXPERT_COMMANDS). The steps then run as a trusted sequence, so an Expert
    can use the developer-only commands those steps need (see WPSequenceContext).
    """
    @validate_command_with_name(command_name)
    def _handler(**data):
        with trusted_sequence(command_name):
            return run_sequencer_yaml(
                filepath=yaml_path,
                executor=_exec_in_sequence,
                **{k: v for k, v in data.items() if k != "filepath"}
            )
    return _handler

COMMAND_ROUTER = {

    # Database
    "ListProbers": database_actions.list_probers,
    "ListChipTypes": database_actions.list_chip_types,
    "UpdateLoadedWafer": database_actions.update_loaded_wafer,
    "UpdateInstalledProbeCard": database_actions.update_installed_probe_card,

    # User Login/Logout
    "UserLogIn": user_actions.UserLogIn,
    "UserLogOut": user_actions.UserLogOut,

    # General
    "Initialize": project_actions.initialize_machine,
    "ShowStatus": project_actions.show_status,
    "GetInfo": project_actions.get_info,  # !! irrelevant
    "Help": project_actions.help,
    "LocalMode": testing_actions.local_mode,

    # Loading/Unloading
    "LoadWafer": testing_actions.load_wafer,
    "UnloadWafer": testing_actions.unload_wafer,
    "MoveChuckLoadedWafer": testing_actions.move_chuck_loaded_wafer,
    "MoveChuckUnloadWafer": testing_actions.move_chuck_unloaded_wafer,

    # Project
    "OpenProject": testing_actions.open_project,
    "ChangeProject": testing_actions.change_project,

    "StressOpenProject": testing_actions.stress_open_project,

    # Optical
    "FindHome": testing_actions.find_home,
    "AutoFocus": testing_actions.auto_focus,
    "AlignWafer": testing_actions.align_wafer,
    "SwitchCamera": testing_actions.switch_camera,

    # Movement
    "MoveChuckCenter": testing_actions.move_chuck_center,
    "MoveChuckXY": testing_actions.move_chuck_xy,
    "MoveChuckZ": testing_actions.move_chuck_z,
    "MoveChuckRowColumn": testing_actions.move_chuck_die,
    "MoveChuckAsic": testing_actions.move_chuck_asic,
    "MoveChuckNextDie": testing_actions.move_chuck_next_die,
    "MoveChuckPreviousDie": testing_actions.move_chuck_previous_die,
    "MoveChuckHome": testing_actions.move_chuck_home,
    "MoveChuckToWorkArea": testing_actions.move_chuck_work_area,
    "MoveChuckContact": testing_actions.move_chuck_contact,
    "MoveChuckSeparation": testing_actions.move_chuck_separation,
    "MoveChuckSafePosition": testing_actions.move_chuck_safe_position,
    "InitProbing": testing_actions.init_probing,
    "GetChuckPosition": testing_actions.get_chuck_position,

    # Pad Offset Movement
    "MoveChuckTopLeft": testing_actions.move_chuck_top_left,
    "MoveChuckTopRight": testing_actions.move_chuck_top_right,
    "MoveChuckBottomLeft": testing_actions.move_chuck_bottom_left,
    "MoveChuckBottomRight": testing_actions.move_chuck_bottom_right,

    # PTPA
    "RunPTPA": testing_actions.run_ptpa,
    "SetPTPA": testing_actions.set_ptpa,
    "SetChuckOvertravel": testing_actions.set_chuck_overtravel,
    "SetContactHeight": testing_actions.set_contact_height,
    "DisableOvertravel": testing_actions.disable_overtravel,
    "MoveChuckWide": testing_actions.move_chuck_wide,
    "MoveChuckOffAxis": testing_actions.move_chuck_offaxis,

    # Imaging
    "TakeScreenshot": imaging_actions.take_screenshot,
    "TakeImage": imaging_actions.take_image,
    "TakeImageWaferER2":  _yaml_command("TakeImageWaferER2", "sequencer/TakeImageWafer_ER2.yaml"),
    "TakeImageBAM":    _yaml_command("TakeImageBAM", "sequencer/TakeImageBAM.yaml"),
    "TakeImageSEG":    _yaml_command("TakeImageSEG", "sequencer/TakeImageSEG.yaml"),
    "TakeImageLEC":    _yaml_command("TakeImageLEC", "sequencer/TakeImageLEC.yaml"),
    "TakeImageL2":    _yaml_command("TakeImageL2", "sequencer/TakeImageL2.yaml"),
    "TakeImageL1_0-3":    _yaml_command("TakeImageL1_0-3", "sequencer/TakeImageL1_0-3.yaml"),
    "TakeImageL1_1-4":    _yaml_command("TakeImageL1_1-4", "sequencer/TakeImageL1_1-4.yaml"),
    "TakeImageL0_0-2":    _yaml_command("TakeImageL0_0-2", "sequencer/TakeImageL0_0-2.yaml"),
    "TakeImageL0_1-3":    _yaml_command("TakeImageL0_1-3", "sequencer/TakeImageL0_1-3.yaml"),
    "TakeImageL0_2-4":    _yaml_command("TakeImageL0_2-4", "sequencer/TakeImageL0_2-4.yaml"),
    "BrightnessCorrection":    _yaml_command("BrightnessCorrection", "sequencer/BrightnessCorrection.yaml"),
    "FlatfieldCalibration":    _yaml_command("FlatfieldCalibration", "sequencer/FlatfieldCalibration.yaml"),
    "TakeImageLECDie":    _yaml_command("TakeImageLECDie", "sequencer/TakeImageLECDie.yaml"),
    "NeedleOffsetMeasure":    _yaml_command("NeedleOffsetMeasure", "sequencer/NeedleOffsetMeasure.yaml"),
    "MoveToPadTarget":    _yaml_command("MoveToPadTarget", "sequencer/MoveToPadTarget.yaml"),
    "LECTopographyER2":    _yaml_command("LECTopographyER2", "sequencer/LECTopography_ER2.yaml"),
    "LECTopographyER2B":    _yaml_command("LECTopographyER2B", "sequencer/LECTopography_ER2B.yaml"),
    "LECImagingER2":    _yaml_command("LECImagingER2", "sequencer/LECImaging_ER2.yaml"),
    "LECImagingER2B":    _yaml_command("LECImagingER2B", "sequencer/LECImaging_ER2B.yaml"),

    # Contacting
    "SaveChuckPosition": contacting_actions.save_chuck_position,
    "MoveChuckToSavedPosition": contacting_actions.move_chuck_to_saved_position,
    "MoveChuckBySavedOffset": contacting_actions.move_chuck_by_saved_offset,
    "AnalyzeNeedleMarks": contacting_actions.analyze_needle_marks,
    "ComputePadTargetOffset": contacting_actions.compute_pad_target_offset,

    # Die size of the wafer map (precise die moves: MoveChuckRowColumn precise=true)
    "GetDieSize": die_grid_actions.get_die_size,

    # In-house LEC topography (Contacting domain)
    "GetDieList": topography_actions.get_die_list,
    "MeasureLECTopographyDie": topography_actions.measure_lec_topography_die,
    "ComputeTopographyCorrection": topography_actions.compute_topography_correction,
    "ComputeWaferTopographyCorrections": topography_actions.compute_wafer_topography_corrections,
    "ApplyTopographyOverdrive": topography_actions.apply_topography_overdrive,

    # Wafer-level review of the contacts from the archived LEC images (files only)
    "ReviewWaferContacts": contact_review_actions.review_wafer_contacts,

    # FSM State management commands (bypass state check)
    "ResetAgent": project_actions.reset_agent,
    "ReconnectProber": project_actions.reconnect_prober,
    "GetAgentState": project_actions.get_agent_state,  # !! irrelevant
    "TestingLock": testing_actions.testing_lock,
    "TestingUnlock": testing_actions.testing_unlock,

    # Sequencer
    "RunSequencer": lambda **data: sequencer_actions.run_sequencer(
        filepath=get_filepath_param(data if data else None), executor=_exec_in_sequence
    ),
    "RunSequencerYAML": lambda **data: run_sequencer_yaml(
        filepath=get_filepath_param(data if data else None),
        executor=_exec_in_sequence,
        **{k: v for k, v in data.items() if k != "filepath"}
    ),

    # Sequencer Specific
    "ComputeCouplingConstants": imaging_actions.compute_coupling_constants,
    "GetChuckXY": imaging_actions.get_chuck_xy,
    "BuildFlatfield": imaging_actions.build_flatfield_for_folder,
    "GenerateRasterSteps": imaging_actions.generate_raster_steps,
    "MoveChuckXYPrecise": imaging_actions.move_chuck_xy_precise,
    "Sleep": imaging_actions.sleep,
    "StitchImagesFull": imaging_actions.stitch_images_large_for_wafer,
    "CropImage": imaging_actions.crop_stitched_image,
    "CleanupRasterImages": imaging_actions.cleanup_raster_images,
    "ArchiveImaging": imaging_actions.archive_imaging,
    "DeleteImagingFolder": imaging_actions.delete_imaging_folder,
}

COMMAND_ROUTER["ListAvailableCommands"] = (
    lambda **kwargs: command_actions.list_available_commands(COMMAND_ROUTER, **kwargs)
)

# Instantiation of logger
logger = WPAgentLogger()

def _exec_in_sequence(message_type, data=None):
    """
    Execute command in sequence (for sequencer)
    No state management here - handled by individual commands
    """
    return execute_command(message_type, data)


def _try_local_mode():
    """
    Try to set prober to local mode after error, on the current connection only: never a
    new connection (the globals may hold a newer address from the DB record than the
    connection, e.g. after a forced Initialize that found the machine off).
    """
    if is_prober_connected() is False:
        return
    try:
        from drivers.WPFactory import ProberFactory

        factory = ProberFactory.get_instance()
        prober = factory.peek_prober()
        if factory.is_initialized() and prober is not None:
            prober.local_mode()
            print("   🔓 Switched to local mode after error")
    except Exception:
        pass


def get_filepath_param(data):
    """Extract filepath from data"""
    # If data is already a string (CLI/kafka sent just a path)
    if isinstance(data, str) and data.endswith(".json"):
        return data
    # If data is a dict
    if isinstance(data, dict):
        if "filepath" in data:
            return data["filepath"]
        for k in data:
            if isinstance(k, str) and k.endswith(".json"):
                return k
    return None


def _normalize_boolean_param(value):
    """
    Normalize various boolean representations to Python bool.
    Handles: "true"/"false", "True"/"False", "1"/"0", 1/0, True/False
    """
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.lower() in ("true", "1", "yes")
    if isinstance(value, int):
        return value != 0
    return False


def execute_command(message_type, data=None):
    """
    Execute command via router

    """
    # Normalize data
    if isinstance(data, str):
        if message_type == "RunSequencer" and data.endswith(".json"):
            data = {"filepath": data}
        elif "=" in data:
            k, v = data.split("=", 1)
            data = {k: v}
        else:
            data = {}
    elif data is None:
        data = {}
    elif not isinstance(data, dict):
        try:
            data = dict(data)
        except Exception:
            data = {}



    # A trusted built-in sequence must never start another (custom) sequence
    if in_trusted_sequence() and message_type in ("RunSequencer", "RunSequencerYAML"):
        msg = f"'{message_type}' is not allowed inside a built-in sequence"
        result = ResponseBuilder.error(f"{message_type}Reply", msg, 403)
        logger.log_command(msg, Severity.WARNING, message_type, data, result)
        return result

    # Check if command exists
    if message_type not in COMMAND_ROUTER:
        msg = f"Unknown command: {message_type}"
        result = ResponseBuilder.error(f"{message_type}Reply", msg, 404)
        logger.log_command(msg, Severity.ERROR, message_type, data, result)
        return result

    # Check if command can be executed (unless bypass, or a step of a trusted
    # built-in sequence: the sequence command itself was checked against the state machine)
    if message_type not in BYPASS_COMMANDS and not in_trusted_sequence():
        if not agentStateMachine.can_execute(message_type):
            available = agentStateMachine.get_available_commands()
            current_state = agentStateMachine.get_state_name()
            msg = (
                f"Command '{message_type}' not allowed in state '{current_state}'. "
                f"Available: {', '.join(available)}"
            )
            result = ResponseBuilder.error(f"{message_type}Reply", msg, 409)
            logger.log_command(msg, Severity.WARNING, message_type, data, result)
            return result

    try:
        # Execute the command
        # NOTE: State transitions are now handled INSIDE each command function
        action = COMMAND_ROUTER[message_type]
        result = action(**data)

        # Determine severity based on result
        if result.get("status", "") == "Success":
            severity = Severity.INFO
        else:
            # Check if it's a parameter error (less severe)
            error_msg = result.get("error", {}).get("message", "").lower()
            if any(
                kw in error_msg for kw in ["missing", "invalid parameter", "required"]
            ):
                severity = Severity.WARNING
            else:
                severity = Severity.ERROR
                _try_local_mode()  # Try to recover by going to local mode

    except ProberNotConnectedError as e:
        # The machine is off or not initialized: a normal case, not an agent error (no Error state).
        result = ResponseBuilder.error(f"{message_type}Reply", str(e), 503)
        severity = Severity.WARNING

    except Exception as e:
        import traceback

        traceback.print_exc()

        result = ResponseBuilder.error("UnhandledErrorReply", str(e), 500)
        severity = Severity.ERROR

        # If command threw exception, put state machine in error state
        if message_type not in BYPASS_COMMANDS:
            agentStateMachine.enter_error_state(str(e))

        _try_local_mode()  # Try to recover

    # Log the command execution — read message from standard ResponseBuilder envelope
    log_msg = result.get("error", {}).get("message", "")
    logger.log_command(log_msg, severity, message_type, data, result)

    return result
