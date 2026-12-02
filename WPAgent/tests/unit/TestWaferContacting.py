"""
Wafer contacting flow: test dies from the map, ComputeWaferTopographyCorrections,
ApplyTopographyOverdrive, the nominal overdrive saved with ptpa_ref, the wafer check of
the precise-move reference, and the generic NeedleOffsetMeasure sequence.

Run:  python3 -m pytest tests/unit/TestWaferContacting.py -q
"""

import json
import os

import pytest
from unittest.mock import patch

import actions.WPTopographyActions as ta
from drivers.WPMockProber import MockProberImpl
from stateMachine.WpAgentStateMachine import WPAgentState as S
from stateMachine.WpAgentStateMachineGlobals import agentStateMachine as sm
from utilities import WPContacting, WPTopography as topo
from utilities.WPDieMaps import die_map, map_test_die, project_test_die

BABY = "ER2B_Pad_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
MOSAIX = "ER2B_Pad_MOSAIX_Vertical_V0_NotchW_ArrowW"
U = {"user": "dev", "waferAgentName": "TestAgent"}
WAFER = "L3W15"
ER2B = [d for d in die_map("ER2B")["dies"]]


class Prober(MockProberImpl):
    """Mock prober: the focus height is a property of the die (col, row) and of the project."""

    def __init__(self):
        super().__init__("mock:35555")
        self.height = {}              # (project ASIC, col, row) -> focus height

    def auto_focus(self):
        from globals.WPAagentGlobalParameters import SvtWPAagentGlobalParameters
        asic = "MOSAIX" if "_MOSAIX" in SvtWPAagentGlobalParameters.getInstance().projectName else "babyMOSAIX"
        return self.height.get((asic, self._current_die["col"], self._current_die["row"]), 8550.0)


@pytest.fixture
def setup(globals_instance, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    g = globals_instance
    g.wpAgentName = "TestAgent"
    g.set_user("dev", "Developer")
    g.set_wafer_loaded(7, "West")
    g.set_probe_card(2, "West")
    g.projectName = BABY
    mp = Prober()
    with patch("actions.WPTopographyActions._ensure_initialized", return_value=None), \
         patch("actions.WPTopographyActions.get_current_prober", return_value=mp), \
         patch("actions.WPContactingActions._ensure_initialized", return_value=None), \
         patch("actions.WPContactingActions.get_current_prober", return_value=mp), \
         patch("time.sleep"):
        yield g, mp
    sm.force_state(S.ServiceOn)


def _set_height(mp, label, z):
    d = next(d for d in ER2B if d["label"] == label)
    mp.height[(d["SN_prefix"], d["column_local"], d["row_local"])] = z


def _measure_wafer(g, skip=()):
    """Every map die of both projects on positions 0, 4, 8."""
    for project, asic in ((BABY, "babyMOSAIX"), (MOSAIX, "MOSAIX")):
        g.projectName = project
        for d in ER2B:
            if d["SN_prefix"] == asic and d["label"] not in skip and not d.get("via_die"):
                r = ta.measure_lec_topography_die(label=d["label"], wafer=WAFER, positions=[0, 4, 8], **U)
                assert r["status"] == "Success", r["error"]["message"]
    g.projectName = BABY


def _correction(label):
    return json.load(open(topo.die_file_path(WAFER, label)))["topography_correction"]


# --- map ---------------------------------------------------------------------------

def test_test_dies_from_the_map():
    assert not any(d["label"] == "BAMTest" for d in ER2B)
    assert project_test_die(BABY) == "BAM00" and project_test_die(MOSAIX) == "S3G0"
    assert map_test_die("ER2B", "MOSAIX") == "S3G0"
    assert not any(d["label"] == "SEGTest" for d in ER2B)
    with pytest.raises(ValueError, match="test_die"):
        project_test_die("ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW")


# --- ComputeWaferTopographyCorrections ---------------------------------------------

def test_wafer_corrections_each_against_its_test_die(setup):
    g, mp = setup
    _set_height(mp, "BAM00", 8550.0)
    _set_height(mp, "BAM03", 8547.5)               # 2.5 um lower -> 2.5 um more overdrive
    _set_height(mp, "S3G0", 8552.0)
    _set_height(mp, "S6G0", 8558.0)                # 6 um higher than S3G0 -> 6 um less
    _measure_wafer(g)
    r = ta.compute_wafer_topography_corrections(wafer=WAFER, **U)
    assert r["status"] == "Success", r["error"]["message"]
    assert _correction("BAM03")["od_correction_um"] == pytest.approx(2.5)
    assert _correction("BAM03")["reference"] == "BAM00"
    assert _correction("S6G0")["od_correction_um"] == pytest.approx(-6.0)
    assert _correction("S6G0")["reference"] == "S3G0"
    assert _correction("BAM00")["dz_um"] == 0 and _correction("S3G0")["dz_um"] == 0
    assert all(_correction(d["label"])["valid"] for d in ER2B)
    summary = json.load(open(topo.corrections_path(WAFER)))
    assert summary["ok"] and summary["n_dies"] == len(ER2B) and summary["n_failed"] == 0


def test_wafer_corrections_over_limit_fail_the_wafer(setup):
    g, mp = setup
    _measure_wafer(g)
    assert ta.compute_wafer_topography_corrections(wafer=WAFER, **U)["status"] == "Success"
    assert _correction("BAM05")["valid"]
    _set_height(mp, "BAM05", 8550.0 + 41.0)
    g.projectName = BABY
    ta.measure_lec_topography_die(label="BAM05", wafer=WAFER, positions=[0, 4, 8], **U)
    sm.force_state(S.Aligned)
    r = ta.compute_wafer_topography_corrections(wafer=WAFER, **U)
    assert r["error"]["code"] == 500 and "BAM05 (+41.00)" in r["error"]["message"]
    assert sm.get_state() == S.Error
    assert not any(_correction(d["label"])["valid"] for d in ER2B)     # no earlier value is left usable
    summary = json.load(open(topo.corrections_path(WAFER)))
    assert not summary["ok"] and summary["dies"]["BAM05"]["status"] == "over_limit"


def test_wafer_corrections_missing_die(setup):
    g, mp = setup
    _measure_wafer(g, skip=("S6G3",))
    sm.force_state(S.Aligned)
    r = ta.compute_wafer_topography_corrections(wafer=WAFER, **U)
    assert r["error"]["code"] == 400 and "S6G3" in r["error"]["message"]
    assert sm.get_state() == S.Aligned                                 # not an error state
    assert not any(_correction(d["label"])["valid"] for d in ER2B)
    assert json.load(open(topo.corrections_path(WAFER)))["dies"]["S6G3"]["status"] == "missing"


def test_single_correction_defaults_to_the_projects_test_die(setup):
    g, mp = setup
    _set_height(mp, "S3G0", 8552.0)
    _set_height(mp, "S6G1", 8549.0)
    _measure_wafer(g)
    r = ta.compute_topography_correction(die="S6G1", wafer=WAFER, **U)
    assert r["status"] == "Success", r["error"]["message"]
    assert _correction("S6G1")["reference"] == "S3G0" and _correction("S6G1")["dz_um"] == pytest.approx(-3.0)


# --- ApplyTopographyOverdrive -------------------------------------------------------

def _ptpa_ref(project, overtravel=50.0, **extra):
    WPContacting.save_position(project, "ptpa_ref", {"x_um": 0.0, "y_um": 0.0, "overtravel_um": overtravel,
                                                     "wafer_id": 7, "work_area": "OffAxis", **extra})


def test_apply_overdrive(setup):
    g, mp = setup
    _set_height(mp, "BAM03", 8547.5)
    _measure_wafer(g)
    assert ta.compute_wafer_topography_corrections(wafer=WAFER, **U)["status"] == "Success"
    _ptpa_ref(BABY, 50.0)
    r = ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)
    assert r["status"] == "Success", r["error"]["message"]
    assert mp.get_overtravel() == pytest.approx(52.5) and mp._overtravel_enabled
    assert g.overdrive == pytest.approx(52.5)
    # always from the nominal: applying twice does not add up
    assert ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)["status"] == "Success"
    assert mp.get_overtravel() == pytest.approx(52.5)
    assert ta.apply_topography_overdrive(die="BAM00", wafer=WAFER, **U)["status"] == "Success"
    assert mp.get_overtravel() == pytest.approx(50.0)
    ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)
    assert ta.apply_topography_overdrive(wafer=WAFER, **U)["status"] == "Success"        # no die: nominal
    assert mp.get_overtravel() == pytest.approx(50.0)


def test_apply_overdrive_refusals(setup):
    g, mp = setup
    _measure_wafer(g)
    mp.set_overtravel(33.0)
    assert ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)["error"]["code"] == 400   # no ptpa_ref
    _ptpa_ref(BABY, 50.0)
    assert ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)["error"]["code"] == 400   # not computed
    assert ta.apply_topography_overdrive(die="S3G0", wafer=WAFER, **U)["error"]["code"] == 400    # other project
    _set_height(mp, "S6G0", 8550.0 + 45.0)
    g.projectName = MOSAIX
    ta.measure_lec_topography_die(label="S6G0", wafer=WAFER, positions=[0, 4, 8], **U)
    ta.compute_wafer_topography_corrections(wafer=WAFER, **U)                                     # fails
    g.projectName = BABY
    r = ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)                              # invalid
    assert r["error"]["code"] == 400 and "invalid" in r["error"]["message"]
    topo.save_die_entry(WAFER, "BAM03", "topography_correction",
                        {"valid": True, "reference": "BAM01", "dz_um": 1.0, "od_correction_um": -1.0})
    r = ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)                              # other reference
    assert r["error"]["code"] == 400 and "BAM01" in r["error"]["message"]
    topo.save_die_entry(WAFER, "BAM03", "topography_correction",
                        {"valid": True, "reference": "BAM00", "dz_um": 60.0, "od_correction_um": -60.0})
    assert ta.apply_topography_overdrive(die="BAM03", wafer=WAFER, **U)["error"]["code"] == 400   # negative
    assert mp.get_overtravel() == 33.0                                                            # never changed


# --- nominal overdrive and wafer of the saved reference -----------------------------

def test_save_chuck_position_records_the_overdrive(setup):
    import actions.WPContactingActions as ca
    g, mp = setup
    mp.set_overtravel(45.0)
    with patch("actions.WPContactingActions.update_current_info"):
        r = ca.save_chuck_position(name="ptpa_ref", label="BAM00", **U)
    assert r["status"] == "Success", r["error"]["message"]
    assert WPContacting.load_position(BABY, "ptpa_ref")["overtravel_um"] == 45.0


def test_precise_reference_from_another_wafer_is_refused(setup):
    from actions.WPDieGridActions import read_reference
    g, mp = setup
    mp.move_chuck_offaxis_area()
    area = str(mp.get_current_working_area()).removesuffix("Camera")
    _ptpa_ref(BABY, die={"col": -4, "row": 1}, work_area=area)
    assert read_reference(mp, BABY, "ptpa_ref")[0] == (-4, 1)
    g.set_wafer_loaded(8, "West")
    with pytest.raises(ValueError, match="wafer 7"):
        read_reference(mp, BABY, "ptpa_ref")


# --- NeedleOffsetMeasure (generic) --------------------------------------------------

def test_needle_offset_measure_uses_the_projects_test_die(setup):
    """Prober and imaging steps stubbed: checks the order and that every step gets the test die."""
    import WPCmdMap
    from utilities.WPSequenceContext import trusted_sequence
    from actions.WPSequencerActionsYAML import run_sequencer_yaml
    g, mp = setup
    calls = []

    def executor(command, data):
        calls.append((command, data))
        if command == "OpenProject":
            g.projectName = data["projectName"]
        if command == "GetDieList":
            return WPCmdMap._exec_in_sequence(command, data)
        return {"status": "Success"}

    path = os.path.join(os.path.dirname(WPCmdMap.__file__), "sequencer", "NeedleOffsetMeasure.yaml")
    with trusted_sequence("NeedleOffsetMeasure"):
        r = run_sequencer_yaml(filepath=path, executor=executor, project=MOSAIX, wafer=WAFER, **U)
    assert r["status"] == "Success", r["error"]["message"]
    assert [c for c, _ in calls] == ["MoveChuckSeparation", "MoveChuckOffAxis", "OpenProject", "FindHome",
                                     "GetDieList", "MoveChuckRowColumn", "RunPTPA",
                                     "SaveChuckPosition", "MoveChuckWide", "MoveChuckContact",
                                     "MoveChuckSeparation", "MoveChuckOffAxis", "TakeImageLECDie",
                                     "AnalyzeNeedleMarks", "ComputePadTargetOffset"]
    data = dict(calls)
    assert data["MoveChuckRowColumn"]["label"] == "S3G0"
    assert data["SaveChuckPosition"] == {**U, "name": "ptpa_ref", "label": "S3G0"}
    assert data["TakeImageLECDie"]["die"] == "S3G0" and data["TakeImageLECDie"]["wafer"] == WAFER
    assert data["ComputePadTargetOffset"]["folder"] == "S3G0"
    assert data["ComputePadTargetOffset"]["inset_um"] is None        # criteria from the config


# --- GetDieList labels / LECImaging ---------------------------------------------------

def test_die_list_labels_filter(setup):
    g, mp = setup
    one_list = ["BAM03", "S3G0", "BAM00"]
    assert [d["label"] for d in ta.get_die_list(labels=one_list, **U)["steps"]] == ["BAM00", "BAM03"]
    g.projectName = MOSAIX
    assert [d["label"] for d in ta.get_die_list(labels="S3G0, BAM03", **U)["steps"]] == ["S3G0"]
    assert len(ta.get_die_list(labels=[], **U)["steps"]) == sum(d["SN_prefix"] == "MOSAIX" for d in ER2B)
    r = ta.get_die_list(labels=["S3G0", "BAM99"], **U)
    assert r["error"]["code"] == 400 and "BAM99" in r["error"]["message"]


@pytest.mark.parametrize("dies", [None, ["BAM03", "S3G0"]])
def test_lec_imaging_sequence(setup, dies):
    """Imaging stubbed: every die of both projects imaged first, then every die analysed."""
    import WPCmdMap
    from utilities.WPSequenceContext import trusted_sequence
    from actions.WPSequencerActionsYAML import run_sequencer_yaml
    g, mp = setup
    calls = []

    def executor(command, data):
        calls.append((command, data))
        if command == "OpenProject":
            g.projectName = data["projectName"]
        if command == "GetDieList":
            return WPCmdMap._exec_in_sequence(command, data)
        return {"status": "Success"}

    path = os.path.join(os.path.dirname(WPCmdMap.__file__), "sequencer", "LECImaging_ER2B.yaml")
    extra = {"dies": dies} if dies else {}
    with trusted_sequence("LECImagingER2B"):
        r = run_sequencer_yaml(filepath=path, executor=executor, wafer=WAFER, **extra, **U)
    assert r["status"] == "Success", r["error"]["message"]
    direct = [d for d in ER2B if not d.get("via_die")]                  # BAM12/13 skipped (fence)
    expected = dies or [d["label"] for d in direct if d["SN_prefix"] == "babyMOSAIX"] + \
        [d["label"] for d in direct if d["SN_prefix"] == "MOSAIX"]
    imaged = [d["die"] for c, d in calls if c == "TakeImageLECDie"]
    analysed = [d["folder"] for c, d in calls if c == "AnalyzeNeedleMarks"]
    assert imaged == expected and analysed == expected
    names = [c for c, _ in calls]
    assert names.index("AnalyzeNeedleMarks") > max(i for i, c in enumerate(names) if c == "TakeImageLECDie")
    for i, c in enumerate(names):                    # FindHome always after separation + off-axis
        if c == "OpenProject":
            assert names[i - 2:i] == ["MoveChuckSeparation", "MoveChuckOffAxis"] and names[i + 1] == "FindHome"
    opened = [(c, d.get("projectName")) for c, d in calls if c in ("OpenProject", "FindHome")]
    assert opened == [("OpenProject", "ER2B_babyMOSAIX_Vertical_V0_NotchW_ArrowW"), ("FindHome", None),
                      ("OpenProject", "ER2B_MOSAIX_Vertical_V0_NotchW_ArrowW"), ("FindHome", None)]
    assert all(d["wafer"] == WAFER for c, d in calls if c == "TakeImageLECDie")


# --- via dies (BAM12 / BAM13: not reachable at the off-axis camera) -------------------

def test_via_dies_in_the_map():
    via = {d["label"]: d.get("via_die") for d in ER2B if d.get("via_die")}
    assert via == {"BAM12": "BAM09", "BAM13": "BAM10"}


def test_map_refuses_a_bad_via_die(tmp_path, monkeypatch):
    import utilities.WPDieMaps as dm
    bad = {"wafer_type": "XX", "dies": [
        {"label": "A", "aliases": [], "SN_prefix": "babyMOSAIX", "column_local": 0, "row_local": 0},
        {"label": "B", "aliases": [], "SN_prefix": "MOSAIX", "column_local": 0, "row_local": 1, "via_die": "A"}]}
    (tmp_path / "WPMapConversion_XX.json").write_text(json.dumps(bad))
    monkeypatch.setattr(dm, "CONFIG_DIR", str(tmp_path))
    monkeypatch.setattr(dm, "_maps", {})
    with pytest.raises(ValueError, match="via_die of 'B'"):
        dm.die_map("XX")


def test_die_list_direct_only(setup):
    g, mp = setup
    labels = [d["label"] for d in ta.get_die_list(direct_only=True, **U)["steps"]]
    assert "BAM09" in labels and "BAM12" not in labels and "BAM13" not in labels
    assert "BAM12" in [d["label"] for d in ta.get_die_list(**U)["steps"]]


def test_via_dies_get_their_via_dies_correction(setup):
    g, mp = setup
    _set_height(mp, "BAM09", 8546.0)               # 4 um below BAM00
    _set_height(mp, "BAM10", 8553.0)               # 3 um above
    _measure_wafer(g)                              # BAM12 / BAM13 not measured
    r = ta.compute_wafer_topography_corrections(wafer=WAFER, **U)
    assert r["status"] == "Success", r["error"]["message"]
    assert _correction("BAM12")["od_correction_um"] == pytest.approx(4.0)
    assert _correction("BAM12")["copied_from"] == "BAM09" and _correction("BAM12")["reference"] == "BAM00"
    assert _correction("BAM13")["od_correction_um"] == pytest.approx(-3.0)
    assert json.load(open(topo.corrections_path(WAFER)))["dies"]["BAM13"]["copied_from"] == "BAM10"
    # the single-die command does the same
    assert ta.compute_topography_correction(die="BAM12", wafer=WAFER, **U)["status"] == "Success"
    assert _correction("BAM12")["copied_from"] == "BAM09"
    # and the overdrive is applied like for any die
    _ptpa_ref(BABY, 50.0)
    assert ta.apply_topography_overdrive(die="BAM12", wafer=WAFER, **U)["status"] == "Success"
    assert mp.get_overtravel() == pytest.approx(54.0)


def test_via_die_fails_with_its_via_die(setup):
    g, mp = setup
    _measure_wafer(g, skip=("BAM09",))
    r = ta.compute_wafer_topography_corrections(wafer=WAFER, **U)
    assert r["error"]["code"] == 400
    dies = json.load(open(topo.corrections_path(WAFER)))["dies"]
    assert dies["BAM09"]["status"] == "missing" and dies["BAM12"]["status"] == "missing"
    assert "via die 'BAM09'" in dies["BAM12"]["reason"]
    assert dies["BAM13"]["status"] == "ok"
