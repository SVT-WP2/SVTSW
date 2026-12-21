"""The default settings of each model of scope (#497): the values of today's two scope files, kept here as Python data
and not as files that a person edits:

- ITS3TestAgent/oscilloscope/configs/labmaster_mcm_config.json, commit 850572adcd61ecec9a0a7404b234ab7f7b32db4d;
- ITS3TestAgent/oscilloscope/configs/dsa91204a_config.json, commit cff41160e440a98e2637be6263076968b3c50cea.

Left out: the comment keys (`_model`, `_driver`, `_notes`), and `visa_address` and `output_dir`, which the tool sets
(`scope.address` of the setup configuration, and `scope/` of the output folder). `scope.settings` of the setup
configuration is laid over these values (`capture.scope_settings`). The meaning of each key: the README of the tool
("The scope") and the example files `examples/scope-settings-*.json5`, which hold the same values.
"""

from __future__ import annotations

DEFAULTS: dict[str, dict] = {
    # Teledyne LeCroy LabMaster MCM Zi-A / 10-36Zi-A: the math trace F1 = C3 - C4, with C3 and C4 saved too.
    "labmaster_mcm": {
        "timeout_ms": 60000,
        "channel": "C4",
        "channel_scale_v": 0.1,
        "amplitude_window_v": None,
        "channel_offset_v": 0.0,
        "channel_coupling": "DC",
        "sample_rate_sps": 8.0e10,
        "acquire_points": 1000000,
        "trigger_source": "C3",
        "trigger_level_v": 0.0,
        "trigger_slope": "Positive",
        "force_trigger": True,
        "acquisition_timeout_s": 60.0,
        "default_setup": True,
        "math_enable": True,
        "math_channel": "F1",
        "math_source1": "C3",
        "math_source2": "C4",
        "math_operator": "Difference",
        "math_scale_v": None,
        "math_amplitude_window_v": None,
        "math_offset_v": 0.0,
        "math_hide_sources": True,
        "math_save_sources": True,
    },
    # Keysight/Agilent DSA91204A (Infiniium 90000 series): one channel.
    "dsa91204a": {
        "timeout_ms": 15000,
        "channel": "CHANnel2",
        "channel_scale_v": 0.4,
        "amplitude_window_v": None,
        "channel_offset_v": 0.0,
        "channel_coupling": "DC",
        "sample_rate_sps": 4.0e10,
        "acquire_points": 1000000,
        "trigger_source": None,
        "trigger_level_v": 0.0,
        "trigger_slope": "POSitive",
        "force_trigger": True,
        "acquisition_timeout_s": 30.0,
        "reset": True,
        "autoscale": False,
    },
}
