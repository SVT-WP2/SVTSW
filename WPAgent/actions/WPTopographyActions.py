"""
WPTopographyActions - in-house LEC topography (Contacting domain).

    GetDieList                   dies of the open project, from its die map (for sequences)
    MeasureLECTopographyDie      autofocus on the 9 LEC positions of one die, store the heights
    ComputeTopographyCorrection        focus-height difference of one die to its project's test die
    ComputeWaferTopographyCorrections  the same for every die of the wafer map; any failure fails the wafer
    ApplyTopographyOverdrive           overdrive = nominal (saved with ptpa_ref) + the die's correction

Sequences: sequencer/LECTopography_ER2.yaml / LECTopography_ER2B.yaml measure every
die of both chip projects of a wafer type. Storage and maths: utilities/WPTopography.py.
"""

import math
import time

from utilities.WPResponseBuilder import ResponseBuilder
from utilities.WPValidationDecorator import validate_command, validate_command_with_name, get_reply_type
from utilities.WPDieMaps import die_map, label_to_coordinates, project_dies, project_test_die, map_test_die
from utilities.WPDieMaps import wafer_type as project_wafer_type
from utilities.WPContacting import load_position
from utilities.WPImagingConfig import raster_start
from utilities.WPTopography import (CORRECTION_KEY, evaluate_correction, invalid_entry, load_die_correction,
                                    load_topography, save_corrections_summary, save_die_entry,
                                    save_die_topography, summarize, topography_path)
from stateMachine.WpAgentStateMachineGlobals import agentStateMachine

from globals.WPAagentGlobalParameters import SvtWPAagentGlobalParameters
from drivers.WPFactory import get_current_prober
from actions.WPTestingActions import _ensure_initialized, _go_to_offaxis_side, update_current_info


@validate_command
def get_die_list(test_dies_only=False, labels=None, direct_only=False, user=None, waferAgentName=None,
                 **kwargs):
    """
    Dies of the open project, from the die map of its wafer type (configs/WPMapConversion_<type>.json):
    only the dies of the project's ASIC (babyMOSAIX dies in a babyMOSAIX project, ...).
    test_dies_only: only the project's test die ("test_die": true in the map).
    labels:         only these dies, e.g. ["BAM03", "S3G0"] or "BAM03,S3G0" (the dies of the
                    other project are ignored, so one list serves both projects); a label
                    that is not in the wafer map is refused. Empty: all.
    direct_only:    leave out the dies with a "via_die" in the map (not reachable directly
                    at the off-axis camera): for topography and LEC imaging. Moves nothing.

    The reply carries them as "steps" ([{"label", "col", "row"}, ...]), so a sequence can
    loop over them:
        - command: GetDieList
          as: dies
        - foreach: $dies.steps
          as: d
          steps: [... label: $d.label ...]
    """
    reply = get_reply_type()
    g = SvtWPAagentGlobalParameters.getInstance()
    try:
        dies = project_dies(g.projectName)
        if _true(test_dies_only):
            test = project_test_die(g.projectName)
            dies = [d for d in dies if d["label"] == test]
        if _true(direct_only):
            dies = [d for d in dies if not d.get("via_die")]
        wanted = _labels(labels)
        if wanted:
            known = {d["label"] for d in die_map(project_wafer_type(g.projectName))["dies"]}
            unknown = sorted(set(wanted) - known)
            if unknown:
                raise ValueError(f"not in the {project_wafer_type(g.projectName)} map: {', '.join(unknown)}")
            dies = [d for d in dies if d["label"] in wanted]
    except (ValueError, OSError) as e:
        return ResponseBuilder.error(reply, f"Cannot list the dies: {e}", 400)

    steps = [{"label": d["label"], "col": d["column_local"], "row": d["row_local"]} for d in dies]
    result = ResponseBuilder.success(
        reply, f"{len(steps)} dies in {g.projectName}: {', '.join(s['label'] for s in steps)}")
    result["steps"] = steps
    return result


@validate_command_with_name("MeasureLECTopographyDie")   # "LEC" in capitals: not derivable from the name
def measure_lec_topography_die(label, wafer="", positions=None, n_points=9, row_spacing_um=2476,
                               start_config="LEC", settle_s=0.2, min_points=None,
                               user=None, waferAgentName=None, **kwargs):
    """
    LEC topography of one die: autofocus on the LEC column, store the focus heights.

    Off-axis: move to the die, then to the LEC positions `positions` (indices 0..n_points-1
    of the LEC imaging raster: 0 = raster start `start_config` of configs/WPImagingConfig.json,
    then row_spacing_um apart along -Y; e.g. [0, 4, 8] = first, middle, last; default all),
    autofocus at each and read the chuck Z; finally back to the die position. Stored per
    wafer in Contacting/topography/<wafer>/LEC_topography.json (utilities/WPTopography.py):
    every point, mean / std / min / max / range of the focus height and its slope along
    the column (die tilt).

    A failed autofocus is recorded and the die goes on; with fewer than min_points good
    points (default: half of the positions, rounded up) the die is stored as incomplete
    (the reply says so, but succeeds, so a wafer scan continues) and
    ComputeTopographyCorrection refuses it. A failed move puts the agent in error state.

    Args:
        label:          die label of the open project's map, e.g. "BAMTest"
        wafer:          wafer name, e.g. "L3W15" (the file is per wafer)
        positions:      LEC positions to measure, e.g. [0, 4, 8]; default all n_points
        n_points:       LEC positions of the raster (9 = the LEC imaging raster)
        row_spacing_um: distance between positions (as the LEC imaging)
        start_config:   raster start block of configs/WPImagingConfig.json
        settle_s:       wait after each move, before the autofocus
        min_points:     good points needed for a complete die (default: half of `positions`)
    """
    reply = get_reply_type()
    error = _ensure_initialized()
    if error:
        return error

    g = SvtWPAagentGlobalParameters.getInstance()
    try:
        col, row = label_to_coordinates(label, g.projectName)
        sx, sy = raster_start(start_config)
        n, spacing, settle = int(n_points), float(row_spacing_um), float(settle_s)
        selected = _positions(positions, n)
        min_points = math.ceil(len(selected) / 2) if min_points is None else int(min_points)
        path = topography_path(wafer)                     # checks the wafer name
    except (ValueError, OSError) as e:
        return ResponseBuilder.error(reply, f"Topography of '{label}' refused: {e}", 400)

    points, failed = [], []
    try:
        prober = get_current_prober()
        _go_to_offaxis_side(prober)
        prober.go_to_die(col, row)
        g.set_current_die(col, row, 0)
        x0, y0 = prober.get_chuck_xy()

        for i in selected:
            prober.move_chuck_xy(x0 + sx, y0 + sy - i * spacing, "Zero")
            if settle > 0:
                time.sleep(settle)
            x, y = prober.get_chuck_xy()
            try:
                focus = float(prober.auto_focus())
                chuck_z = float(prober.get_chuck_z())
            except Exception as e:                        # one bad focus: record it, go on
                print(f"   ⚠️  {label} point {i}: autofocus failed: {e}")
                failed.append({"index": i, "x_um": round(float(x), 2), "y_um": round(float(y), 2),
                               "error": str(e)})
                continue
            points.append({"index": i, "x_um": round(float(x), 2), "y_um": round(float(y), 2),
                           "focus_um": round(focus, 2), "chuck_z_um": round(chuck_z, 2)})
            print(f"   🔎 {label} point {i}: focus {focus:.2f} um, chuck Z {chuck_z:.2f} um")

        prober.move_chuck_xy(x0, y0, "Zero")              # back to the die position
        update_current_info(currentProber=prober)
        prober.local_mode()
    except Exception as e:
        import traceback
        traceback.print_exc()
        agentStateMachine.enter_error_state(str(e))
        return ResponseBuilder.error(reply, f"Topography of '{label}' failed: {e}", 500)

    stats = summarize(points, min_points)
    record = {
        "project": g.projectName,
        "wafer_type": project_wafer_type(g.projectName),
        "die": {"col": col, "row": row},
        "wafer_id": g.loaded_wafer_id,
        "start_config": start_config,
        "raster_start_um": [sx, sy],
        "row_spacing_um": spacing,
        "positions": selected,
        "min_points": min_points,
        **stats,
        "points": points,
        "failed": failed,
        "user": user,
    }
    try:
        save_die_topography(wafer, label, record)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return ResponseBuilder.error(reply, f"Topography of '{label}' measured but not saved: {e}", 500)

    if not stats["n_points"]:
        message = f"{label}: INCOMPLETE, no autofocus succeeded ({len(selected)} tried) -> {path}"
    else:
        message = (f"{label}: {stats['n_points']}/{len(selected)} points {selected}, "
                   f"focus mean {stats['mean_focus_um']:.2f} um, "
                   f"std {stats['std_focus_um']:.2f}, range {stats['range_um']:.2f}, "
                   f"slope {stats['slope_um_per_mm']} um/mm"
                   + ("" if stats["complete"] else f", INCOMPLETE (< {min_points} points)") + f" -> {path}")
    print(f"   🗺️  {message}")
    return ResponseBuilder.success(reply, message)


@validate_command
def compute_topography_correction(die, wafer="", reference=None, max_abs_um=40.0, min_common=2,
                                  user=None, waferAgentName=None, **kwargs):
    """
    Topography correction of one die: difference of its LEC focus heights to the
    reference die's (Contacting/topography/<wafer>/LEC_topography.json), on the LEC
    positions measured on both (the focus varies along the column the same way on
    every die, so only the same positions are compared):

        dz_um            = mean over common positions of focus(die) - focus(reference)
                           (> 0: die higher, closer to the needles)
        od_correction_um = -dz_um, to add to the nominal overdrive (a lower die needs more)

    Saved as "topography_correction" in the die's own file
    Contacting/topography/<wafer>/dies/<die>.json. |dz_um| > max_abs_um: something is
    wrong (bad focus, wrong die, tilted wafer): the entry is marked invalid and the
    agent goes to error state. Both dies must be complete. Moves nothing.
    For the whole wafer: ComputeWaferTopographyCorrections.

    A die with a "via_die" in the map (not reachable at the off-axis camera) gets the
    correction of its via die ("copied_from").

    Args:
        die:        die label, e.g. "BAM03"
        wafer:      wafer name, as for MeasureLECTopographyDie
        reference:  reference die; default the test die of the die's project (map "test_die")
        max_abs_um: largest |dz| accepted (default 40)
        min_common: LEC positions that both dies must have (default 2)
    """
    reply = get_reply_type()
    try:
        dies = load_topography(wafer)["dies"]
        via = _via_die_of(die, dies)                         # map "via_die": use that die's topography
        source = via or die
        if reference is None or str(reference).strip() == "":
            reference = _reference_for(dies.get(source), source)
    except (KeyError, ValueError, OSError) as e:
        return ResponseBuilder.error(reply, f"Cannot compute the correction of '{die}': {e}", 400)

    result = evaluate_correction(dies, source, reference, max_abs_um, min_common)
    if via:
        result = _via_result({**result, "reference": reference}, via)
    if result["status"] in ("missing", "incomplete", "too_few_common"):
        return ResponseBuilder.error(reply, f"Cannot compute the correction of '{die}': {result['reason']}", 400)

    try:
        if result["status"] == "over_limit":
            message = f"Topography correction of {result['reason']}: marked invalid"
            save_die_entry(wafer, die, CORRECTION_KEY, {**invalid_entry(result["reason"], reference),
                                                        "dz_um": result["entry"]["dz_um"]})
            agentStateMachine.enter_error_state(message)
            return ResponseBuilder.error(reply, message, 500)
        entry = {**result["entry"], "user": user}
        path = save_die_entry(wafer, die, CORRECTION_KEY, entry)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return ResponseBuilder.error(reply, f"Correction of '{die}' computed but not saved: {e}", 500)

    message = (f"{die} vs {reference}: dz={entry['dz_um']:+.2f} um on LEC positions {entry['positions']} "
               f"(spread {entry['sd_diff_um']} um), overdrive correction {entry['od_correction_um']:+.2f} um "
               f"-> {path}")
    print(f"   📐 {message}")
    return ResponseBuilder.success(reply, message)


@validate_command
def compute_wafer_topography_corrections(wafer="", wafer_type=None, max_abs_um=40.0, min_common=2,
                                         user=None, waferAgentName=None, **kwargs):
    """
    Topography corrections of every die of the wafer map (configs/WPMapConversion_<type>.json,
    both chip projects), each against the test die of its own project (map "test_die":
    BAMTest for babyMOSAIX dies, SEGTest for MOSAIX dies on ER2B). Moves nothing.

    Dies with a "via_die" in the map are not measured: they get the correction of their
    via die ("copied_from"). The wafer passes only if EVERY die of the map has a valid correction; then each die's
    file gets its "topography_correction" (the test dies: 0). Otherwise nothing usable is
    stored: every die's correction is marked invalid, so ApplyTopographyOverdrive refuses
    them all, and:
      * any |dz| > max_abs_um  -> 500 and error state: stop testing this wafer;
      * dies missing / incomplete / too few common positions -> 400 (measure them again).
    Every die's status is in Contacting/topography/<wafer>/corrections.json either way.

    Args:
        wafer:      wafer name, as for MeasureLECTopographyDie
        wafer_type: map to use (e.g. "ER2B"); default from the open project
        max_abs_um: largest |dz| accepted (default 40)
        min_common: LEC positions that a die and its test die must both have (default 2)
    """
    reply = get_reply_type()
    g = SvtWPAagentGlobalParameters.getInstance()
    try:
        kind = wafer_type if wafer_type else project_wafer_type(g.projectName)
        map_dies = die_map(kind)["dies"]
        measured = load_topography(wafer)["dies"]
    except (KeyError, ValueError, OSError) as e:
        return ResponseBuilder.error(reply, f"Cannot compute the wafer corrections: {e}", 400)

    results = {}
    for d in sorted(map_dies, key=lambda d: bool(d.get("via_die"))):     # via dies after their source
        if d.get("via_die"):
            results[d["label"]] = _via_result(results[d["via_die"]], d["via_die"])
            continue
        label, reference = d["label"], map_test_die(kind, d["SN_prefix"])
        if reference is None:
            results[label] = {"status": "no_test_die", "reference": None, "entry": None,
                              "reason": f"no test die for {d['SN_prefix']} in the {kind} map"}
        else:
            results[label] = {**evaluate_correction(measured, label, reference, max_abs_um, min_common),
                              "reference": reference}

    bad = {k: r for k, r in results.items() if r["status"] != "ok"}
    over = [k for k, r in bad.items() if r["status"] == "over_limit"]
    summary = {
        "wafer": str(wafer), "wafer_type": kind, "ok": not bad, "max_abs_um": float(max_abs_um),
        "n_dies": len(results), "n_failed": len(bad), "user": user,
        "dies": {k: {"status": r["status"], "reference": r["reference"], "reason": r["reason"],
                     "copied_from": (r["entry"] or {}).get("copied_from"),
                     "dz_um": (r["entry"] or {}).get("dz_um"),
                     "od_correction_um": (r["entry"] or {}).get("od_correction_um") if r["status"] == "ok" else None}
                 for k, r in results.items()},
    }
    try:
        path = save_corrections_summary(wafer, summary)
        if bad:
            why = f"wafer topography failed ({len(bad)} of {len(results)} dies, see {path})"
            for label, r in results.items():
                save_die_entry(wafer, label, CORRECTION_KEY,
                               {**invalid_entry(r["reason"] or why, r["reference"]), "wafer_failed": why})
        else:
            for label, r in results.items():
                save_die_entry(wafer, label, CORRECTION_KEY, {**r["entry"], "user": user})
    except Exception as e:
        import traceback
        traceback.print_exc()
        return ResponseBuilder.error(reply, f"Wafer corrections computed but not saved: {e}", 500)

    if over:
        message = (f"Wafer {wafer} topography FAILED: |dz| > {float(max_abs_um):g} um on "
                   + ", ".join(f"{k} ({results[k]['entry']['dz_um']:+.2f})" for k in over)
                   + f"; all corrections invalid -> {path}")
        agentStateMachine.enter_error_state(message)
        return ResponseBuilder.error(reply, message, 500)
    if bad:
        message = (f"Wafer {wafer} topography incomplete: "
                   + "; ".join(f"{k}: {r['reason']}" for k, r in list(bad.items())[:5])
                   + (f" (+{len(bad) - 5} more)" if len(bad) > 5 else "")
                   + f"; all corrections invalid -> {path}")
        return ResponseBuilder.error(reply, message, 400)

    dz = [r["entry"]["dz_um"] for r in results.values()]
    message = (f"Wafer {wafer}: {len(results)} dies corrected, dz from {min(dz):+.2f} to {max(dz):+.2f} um "
               f"(test dies {', '.join(sorted(set(r['reference'] for r in results.values())))}) -> {path}")
    print(f"   📐 {message}")
    return ResponseBuilder.success(reply, message)


@validate_command
def apply_topography_overdrive(die=None, wafer="", position="ptpa_ref", user=None, waferAgentName=None, **kwargs):
    """
    Set the overdrive (overtravel) for one die: nominal + the die's topography correction.

        overdrive = nominal + od_correction_um

    nominal = the overtravel saved with position `position` (SaveChuckPosition, on the
    test die of the open project, e.g. by NeedleOffsetMeasure), so it is never taken from
    the current setting and corrections cannot add up from die to die. The test die
    itself gets the nominal. Call it before MoveChuckContact; no move.

    Refused (400, nothing set) when: the die is not a die of the open project; no
    nominal is saved; the die has no valid correction (not computed, or the wafer
    computation failed) or one computed against another reference than the project's
    test die; the overdrive would be negative.

    Args:
        die:      die label, e.g. "BAM03"; empty: the project's test die, i.e. back to the
                  nominal overdrive (e.g. before opening another project)
        wafer:    wafer name, as for the topography
        position: saved position holding the nominal overdrive (default "ptpa_ref")
    """
    reply = get_reply_type()
    error = _ensure_initialized()
    if error:
        return error

    g = SvtWPAagentGlobalParameters.getInstance()
    try:
        test = project_test_die(g.projectName)
        die = die if die and str(die).strip() else test       # empty: back to the nominal
        label_to_coordinates(die, g.projectName)              # a die of the open project
        pos = load_position(g.projectName, position)
        if pos.get("overtravel_um") is None:
            raise ValueError(f"position '{position}' has no overtravel: save it again with SaveChuckPosition")
        nominal = float(pos["overtravel_um"])
        if die == test:
            correction, entry = 0.0, None
        else:
            entry = load_die_correction(wafer, die)
            if not entry.get("valid"):
                raise ValueError(f"the topography correction of '{die}' is invalid: {entry.get('error')}")
            if entry.get("reference") != test:
                raise ValueError(f"the correction of '{die}' was computed against '{entry.get('reference')}', "
                                 f"not against the test die '{test}' of {g.projectName}")
            correction = float(entry["od_correction_um"])
    except (KeyError, ValueError, OSError) as e:
        return ResponseBuilder.error(reply, f"Overdrive of '{die}' not set: {e}", 400)

    overdrive = round(nominal + correction, 2)
    if overdrive < 0:
        return ResponseBuilder.error(
            reply, f"Overdrive of '{die}' not set: nominal {nominal:.2f} + correction {correction:+.2f} "
                   f"um is negative", 400)
    try:
        prober = get_current_prober()
        prober.enable_overtravel(overtravel=True)
        prober.set_overtravel(overdrive)
        g.set_overdrive(overdrive)
        prober.local_mode()
    except Exception as e:
        import traceback
        traceback.print_exc()
        agentStateMachine.enter_error_state(str(e))
        return ResponseBuilder.error(reply, f"Overdrive of '{die}' not set: {e}", 500)

    message = (f"{die}: overdrive {overdrive:.2f} um = nominal {nominal:.2f} (position '{position}') "
               f"+ topography correction {correction:+.2f} um"
               + (" (test die)" if entry is None else f" (dz {entry['dz_um']:+.2f} vs {test})"))
    print(f"   🎚️  {message}")
    return ResponseBuilder.success(reply, message)


def _via_result(source, via):
    """Result of a via die: its via die's result, marked as copied (failures too)."""
    entry = {**source["entry"], "copied_from": via} if source.get("entry") else None
    reason = f"via die '{via}': {source['reason']}" if source.get("reason") else ""
    return {**source, "entry": entry, "reason": reason}


def _via_die_of(die, measured):
    """The map's via_die of `die` (looked up in the map of a measured die's wafer type), or None."""
    for record in measured.values():
        dmap = die_map(record["wafer_type"])
        if die in dmap["by_name"]:
            return dmap["by_name"][die].get("via_die")
    return None


def _true(value):
    return str(value).strip().lower() in ("true", "1", "yes")


def _reference_for(record, die):
    """Test die of a measured die's project (its record has the project and wafer type)."""
    if record is None:
        raise KeyError(f"die '{die}' was not measured: run MeasureLECTopographyDie first")
    return project_test_die(record["project"])


def _positions(positions, n):
    """Sorted, unique LEC position indices in 0..n-1 (None / empty = all). Raises ValueError."""
    if positions is None or positions == "" or positions == []:
        return list(range(n))
    if isinstance(positions, str):                        # "0,4,8" from a command line
        positions = [p for p in positions.replace("[", "").replace("]", "").split(",") if p.strip()]
    try:
        selected = sorted({int(p) for p in positions})
    except (TypeError, ValueError):
        raise ValueError(f"positions must be LEC position indices, e.g. [0, 4, 8], got {positions!r}")
    if not selected or selected[0] < 0 or selected[-1] >= n:
        raise ValueError(f"positions {selected} must be within 0..{n - 1}")
    return selected


def _labels(labels):
    """Die labels from a list or a "A,B" string; None / empty = no filter."""
    if labels is None or labels == "" or labels == []:
        return []
    if isinstance(labels, str):
        labels = labels.replace("[", "").replace("]", "").replace('"', "").split(",")
    return [str(x).strip() for x in labels if str(x).strip()]
