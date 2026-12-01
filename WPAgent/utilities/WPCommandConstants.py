"""
WPCommandConstants - Single source of truth for command classification.

Import from here instead of defining local bypass/exempt sets in each module.
"""

# Commands that bypass state machine checks entirely.
# These execute from ANY agent state without requiring a valid transition.
BYPASS_COMMANDS: set[str] = {
    # Auth — must always work regardless of state
    "UserLogIn",
    "UserLogOut",
    # System control
    "Initialize",
    "ResetAgent",
    # Read-only queries — never change state
    "Help",
    "GetAgentState",
    "GetInfo",
    "ShowStatus",
    "ShowProjectStatus",
    "ListProbers",
    "ListChipTypes",
    "ListAvailableCommands",
    "GetDieSize",
    "GetDieList",
    # Hardware ops allowed in any state
    "AutoFocus",
}


# ── User hierarchy permission sets ────────────────────────────────────────────
# Add new commands here when registering them in COMMAND_ROUTER.
# Developer hierarchy has no restrictions — all commands always allowed.

USER_COMMANDS: set[str] = {
    "OpenProject",
    "InitProbing",
    "MoveChuckLoadedWafer",
    "LoadWafer",
    "MoveChuckUnloadWafer",
    "UnloadWafer",
    "MoveChuckAsic",
    "MoveChuckSeparation",
    "MoveChuckSafePosition",
    "MoveChuckContact",
    "ShowStatus",
    "MoveChuckOffAxis",
    "TestingLock",
    "TestingUnlock",
    "GetLockStatus",
    "UserLogIn",
    "UserLogOut",
}

EXPERT_COMMANDS: set[str] = {
    "MoveChuckWide",
    "ChangeProject",
    "MoveChuckNextDie",
    "RunPTPA",
    "SetPTPA",
    "MoveChuckPreviousDie",
    "SetChuckOvertravel",
    "SetContactHeight",
    "DisableOvertravel",
    "AutoFocus",
    "MoveChuckRowColumn",
    "ReconnectProber",  # reconnect after the machine was powered off
    # DB corrections; the state machine allows them for experts only in OpenedProject
    "UpdateLoadedWafer",
    "UpdateInstalledProbeCard",
}

# Built-in YAML sequences (COMMAND_ROUTER entries made with _yaml_command).
# Experts may run them; the developer-only commands used by their steps are allowed
# only while the sequence runs (see utilities/WPSequenceContext.py).
SEQUENCE_COMMANDS: set[str] = {
    "TakeImageWaferER2",
    "TakeImageBAM",
    "TakeImageSEG",
    "TakeImageLEC",
    "TakeImageL2",
    "TakeImageL1_0-3",
    "TakeImageL1_1-4",
    "TakeImageL0_0-2",
    "TakeImageL0_1-3",
    "TakeImageL0_2-4",
    "BrightnessCorrection",
    "FlatfieldCalibration",
    "TakeImageLECDie",
    "NeedleOffsetMeasure",
    "MoveToPadTarget",
    "LECTopographyER2",
    "LECTopographyER2B",
    "LECImagingER2",
    "LECImagingER2B",
}
EXPERT_COMMANDS |= SEQUENCE_COMMANDS

# Developer commands are not listed — Developers can execute ALL commands.
# Any command not in USER_COMMANDS or EXPERT_COMMANDS is implicitly developer-only.
