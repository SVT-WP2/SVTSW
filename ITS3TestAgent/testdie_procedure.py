"""
Test-die procedure for the ITS3 TestAgent (``--procedure testdie``).

An alternative to the default per-die PTPA procedure of its3_test_agent.py, which
stays unchanged. The prober side runs in WPAgent (commands and sequences of the
Contacting domain); this module only orders them:

  Preparation (once per wafer, after the usual initialization)
    0. FlatfieldCalibration                 brightness correction of the wafer, used by every
                                            LEC image (failure: stop)
    1. LECTopography<type>                  focus heights of every die of the wafer map
    2. ComputeWaferTopographyCorrections    overdrive correction of every die; a die off by
                                            more than 40 um fails the wafer -> stop
  Per chip project (in the order of the run list), e.g. MOSAIX then babyMOSAIX
    3. NeedleOffsetMeasure {project}        on the project's test die (BAM00 / S3G0 on ER2B):
                                            PTPA, reference position ptpa_ref, contact,
                                            LEC image, needle marks, XY offset pad_target
                                            (failure: the project's chips are skipped)
    4. every chip of the project (TEST=yes):
         MoveChuckRowColumn precise from ptpa_ref   same point inside the die as on the test die
         MoveChuckBySavedOffset pad_target          needles onto the target on the pads
         MoveChuckWide
         [die_overrides: via_die position above, then precise_offset_um here in the probing
          area, as in the default procedure (BAM12 / BAM13 are outside the off-axis area)]
         ApplyTopographyOverdrive                   nominal overdrive + the die's correction
         MoveChuckContact
         -> set_daq and the Sequence commands, exactly as in the default procedure
       then off-axis and back to the project's nominal overdrive (ApplyTopographyOverdrive
       without a die). A failure that puts WPAgent in its Error state is followed by
       ResetAgent + UserLogIn, so the other project and the final imaging still run.
  At the end (config "testdie_final_imaging", default true)
    5. LECImaging<type> on the tested dies  LEC image + needle-mark analysis of each

Config keys (all optional; the rest of the config is shared with the default procedure):
    "testdie_wafer_type":      "ER2B"   default: prefix of wp_project_bam (ER2B_babyMOSAIX_... -> ER2B)
    "testdie_flatfield":       true     false = reuse the flatfield already measured for this wafer
    "testdie_run_topography":  true     false = reuse the topography already measured for this wafer
    "testdie_final_imaging":   true     LEC image + needle-mark analysis of the tested dies at the end
    "testdie_timeouts_s":      {"flatfield": 1800, "topography": 14400, "needle_offset": 3600,
                                "imaging": 14400, "move": 180}
"""

from __future__ import annotations

import json
import logging
import sys

from tqdm import tqdm

from its3_test_agent import ITS3Runner, build_chip_name, load_run_list

log = logging.getLogger("its3")

DEFAULT_TIMEOUTS = {"flatfield": 1800.0, "topography": 14400.0, "needle_offset": 3600.0,
                    "imaging": 14400.0, "move": 180.0}


def _ok(resp: dict) -> bool:
    return str(resp.get("status", "")).lower() in ("success", "ok")


def _why(resp: dict) -> str:
    err = resp.get("error") or {}
    return err.get("message") or resp.get("output") or str(resp)


def chip_type_of(die: str) -> str:
    """Same classification as the default procedure."""
    return "SEG" if die.startswith(("SEG", "S3G", "S6G")) else "BAM"


class TestDieRunner(ITS3Runner):
    """ITS3Runner with the test-die procedure in place of the per-die PTPA sequence.

    Initialization, the test commands of each chip and the cleanup are the default
    procedure's; only run_sequence differs.
    """

    # ------------------------------------------------------------------
    def _timeout(self, key: str) -> float:
        return float((self.cfg.get("testdie_timeouts_s") or {}).get(key, DEFAULT_TIMEOUTS[key]))

    def _wafer_type(self) -> str:
        return self.cfg.get("testdie_wafer_type") or self.cfg.get("wp_project_bam", "").split("_", 1)[0]

    def _projects(self) -> dict[str, str]:
        return {"BAM": self.cfg.get("wp_project_bam", ""), "SEG": self.cfg.get("wp_project_seg", "")}

    def _send_wp(self, command: str, params: dict | None = None, timeout: float = 30.0) -> bool:
        """Send one WPAgent command; log and return False on failure."""
        if self.dry_run:
            log.info("  -> WPAgent  %s  %s (DUMMY)", command, params or "")
            return True
        resp = self._wp_agent().send(command, params, timeout=timeout)
        self._last_reply = resp
        if not _ok(resp):
            log.error("%s failed: %s", command, _why(resp))
            return False
        msg = (resp.get("error") or {}).get("message")
        if msg:
            log.info("     %s", msg)
        return True

    def _recover_if_error(self) -> None:
        """After a failed command: if WPAgent went to its Error state (every later command
        would be refused), ResetAgent + UserLogIn so the procedure can go on."""
        resp = getattr(self, "_last_reply", None) or {}
        if self.dry_run or (resp.get("data") or {}).get("WPAG_State") != "Error":
            return
        log.warning("WPAgent is in its Error state: ResetAgent + UserLogIn to continue")
        self._send_wp("ResetAgent")
        self._send_wp("UserLogIn")

    def _park_off_axis(self) -> bool:
        """Separation, then the off-axis area (FindHome and the LEC camera need it)."""
        return self._send_wp("MoveChuckSeparation", timeout=600.0) and self._send_wp("MoveChuckOffAxis")

    # ------------------------------------------------------------------
    def _prepare_wafer(self) -> bool:
        """Topography of the whole wafer and the overdrive corrections. False = stop the wafer."""
        wtype, projects = self._wafer_type(), self._projects()
        log.info("=" * 60)
        log.info("TEST-DIE PREPARATION  (wafer=%s, type=%s)", self.wafer, wtype)
        log.info("=" * 60)
        if self.cfg.get("testdie_flatfield", True):
            log.info("--- Brightness correction (flatfield) of the wafer ---")
            if not self._send_wp("MoveChuckSeparation", timeout=600.0) or \
               not self._send_wp("FlatfieldCalibration", {"wafer": self.wafer},
                                 timeout=self._timeout("flatfield")):
                log.error("Flatfield failed: wafer NOT tested")
                return False
        else:
            log.info("--- Flatfield: reusing the one already measured for %s ---", self.wafer)
        if self.cfg.get("testdie_run_topography", True):
            log.info("--- LEC topography of the wafer ---")
            if not self._send_wp(f"LECTopography{wtype}",
                                 {"wafer": self.wafer, "baby_project": projects["BAM"],
                                  "mosaix_project": projects["SEG"]},
                                 timeout=self._timeout("topography")):
                log.error("Topography failed: wafer NOT tested")
                return False
        else:
            log.info("--- LEC topography: reusing the measurement already saved for %s ---", self.wafer)

        log.info("--- Overdrive corrections of every die ---")
        if not self._send_wp("ComputeWaferTopographyCorrections", {"wafer": self.wafer, "wafer_type": wtype}):
            log.error("Topography corrections failed (a die off by more than the limit, or dies missing): "
                      "wafer NOT tested")
            return False
        return True

    def _measure_needle_offset(self, chip_type: str) -> bool:
        """NeedleOffsetMeasure on the project's test die (opens the project and finds home)."""
        project = self._projects()[chip_type]
        log.info("=" * 60)
        log.info("TEST DIE of the %s project %s", chip_type, project)
        log.info("=" * 60)
        if not project:
            log.error("wp_project_%s not set", chip_type.lower())
            return False
        if not self._park_off_axis():
            self._recover_if_error()
            return False
        if not self._send_wp("NeedleOffsetMeasure", {"project": project, "wafer": self.wafer},
                             timeout=self._timeout("needle_offset")):
            self._recover_if_error()
            return False
        self._current_project_type = chip_type
        return True

    def _move_to_die(self, chip: dict, wp_by_die: dict) -> bool:
        """Precise move from the test die, pad target offset, corrected overdrive, contact."""
        die = chip["die"]
        override = (self.cfg.get("die_overrides") or {}).get(die) or {}
        via = override.get("via_die")
        wp_coord = wp_by_die.get(via) if via else override.get("wp", chip["wp"])
        if wp_coord is None:
            log.error("die_overrides[%s]: via_die %s not in run list", die, via)
            return False
        try:
            col, row = (int(v) for v in json.loads(wp_coord))
        except Exception:
            log.error("Cannot parse WP coordinate: %s", wp_coord)
            return False

        if not self._send_wp("MoveChuckSeparation", timeout=600.0):
            return False
        if not self._send_wp("MoveChuckRowColumn", {"col": col, "row": row, "precise": True, "reference": "ptpa_ref"},
                             timeout=self._timeout("move")):
            return False
        if not self._send_wp("MoveChuckBySavedOffset", {"name": "pad_target"}, timeout=self._timeout("move")):
            return False
        if not self._send_wp("MoveChuckWide"):
            return False
        # via-die offset in the probing area, after wide (as in the default procedure): at the
        # off-axis camera these dies are outside the chuck's working area
        offset = override.get("precise_offset_um")
        if offset is not None:
            log.info("%s: reached via %s, precise offset %s um (probing area)", die, via or wp_coord, offset)
            if not self._send_wp("MoveChuckXYPrecise", {"x": float(offset[0]), "y": float(offset[1]),
                                                        "position": "Relative"}, timeout=self._timeout("move")):
                return False
        if not self._send_wp("ApplyTopographyOverdrive", {"die": die, "wafer": self.wafer}):
            return False
        return self._send_wp("MoveChuckContact")

    def _run_chip_tests(self, chip: dict, chip_name: str, seq_templates: list, link_test_triggers: list) -> None:
        """set_daq + the Sequence commands of one chip: the default procedure's steps."""
        if not seq_templates:
            log.info("No Sequence commands in the config: contact only for %s", chip_name)
            return
        log.info("Running set_daq before test sequence commands...")
        if not self.run_set_daq():
            log.error("Failed to set DAQ for %s, skipping chip", chip_name)
            return
        tvars = {**self.template_vars, "chip_name": chip_name, "die": chip["die"]}
        for cmd_template in seq_templates:
            fw_key = ("link_test"
                      if any(t in cmd_template for t in link_test_triggers)
                      else "test_system")
            if not self._program_fpga(fw_key):
                log.error("FPGA programming failed for %s, skipping step", chip_name)
                continue
            if self.cfg.get("remove_daq_status_file", False):
                self._remove_daq_status_file()
            cmd = cmd_template.format(**tvars)
            rc = self._run_cmd(cmd, label=chip_name)
            if rc != 0:
                log.error("Sequence step failed for %s, continuing anyway...", chip_name)
        if not self._program_fpga("test_system"):
            log.error("Failed to restore test_system firmware after %s", chip_name)

    # ------------------------------------------------------------------
    def run_sequence(self) -> None:
        chips = load_run_list(str(self.run_list_path))
        wp_by_die = {c["die"]: c["wp"] for c in chips}
        seq_templates = self.cfg.get("Sequence", [])
        link_test_triggers = self.cfg.get("fpga_link_test_trigger", "wafer_prbs_seq")
        if isinstance(link_test_triggers, str):
            link_test_triggers = [link_test_triggers]

        test_chips = [c for c in chips if c["test"]]
        for chip in chips:
            if not chip["test"]:
                log.info("SKIP %s  (TEST=no)", build_chip_name(chip["die"], self.wafer))

        if not self._prepare_wafer():
            return

        # chip projects in the order of the run list
        order = []
        for chip in test_chips:
            if chip_type_of(chip["die"]) not in order:
                order.append(chip_type_of(chip["die"]))

        log.info("=" * 60)
        log.info("SEQUENCE  (%d chips to test, wafer=%s, test-die procedure)", len(test_chips), self.wafer)
        log.info("=" * 60)
        pbar = tqdm(total=len(test_chips), desc="Chips", unit="chip",
                    bar_format="{l_bar}{bar}| {n_fmt}/{total_fmt} [{elapsed}<{remaining}]",
                    file=sys.stderr)
        done, tested = 0, []
        for chip_type in order:
            group = [c for c in test_chips if chip_type_of(c["die"]) == chip_type]
            if not self._measure_needle_offset(chip_type):
                log.error("Test die of the %s project failed: skipping its %d chips", chip_type, len(group))
                pbar.update(len(group))
                done += len(group)
                continue
            for chip in group:
                chip_name = build_chip_name(chip["die"], self.wafer)
                pbar.set_postfix_str(chip_name)
                done += 1
                log.info("-" * 60)
                log.info("CHIP %d/%d: %s   WP=%s", done, len(test_chips), chip_name, chip["wp"])
                log.info("-" * 60)
                if not self._move_to_die(chip, wp_by_die):
                    log.error("Failed to move to die %s, skipping chip", chip_name)
                    self._recover_if_error()
                    pbar.update(1)
                    continue
                self._run_chip_tests(chip, chip_name, seq_templates, link_test_triggers)
                tested.append(chip["die"])
                pbar.update(1)
            # leave the project off-axis, with its nominal overdrive (the test die's)
            if self._park_off_axis():
                self._send_wp("ApplyTopographyOverdrive", {"wafer": self.wafer})
            self._recover_if_error()
        pbar.close()
        log.info("Done. %d/%d chips tested.", len(tested), len(test_chips))

        if self.cfg.get("testdie_final_imaging", True) and tested:
            log.info("=" * 60)
            log.info("FINAL LEC IMAGING of the %d tested dies", len(tested))
            log.info("=" * 60)
            projects = self._projects()
            if self._park_off_axis():
                self._send_wp(f"LECImaging{self._wafer_type()}",
                              {"wafer": self.wafer, "dies": tested, "baby_project": projects["BAM"],
                               "mosaix_project": projects["SEG"]},
                              timeout=self._timeout("imaging"))
