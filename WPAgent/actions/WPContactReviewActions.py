"""
WPContactReviewActions - wafer-level review of the needle contacts (Contacting domain).

    ReviewWaferContacts   needle-mark analysis of the LEC images of every die of a wafer
                          (archive on EOS) and a summary of where the needles landed in
                          the pads: CSV per mark and per die, JSON, sketches and image overlays.

Maths and drawing: utilities/WPContactReview.py. Files only: moves nothing.
"""

import os
from pathlib import Path

from utilities.WPResponseBuilder import ResponseBuilder
from utilities.WPValidationDecorator import validate_command, get_reply_type
from utilities.WPDieMaps import die_map, wafer_type as project_wafer_type
from utilities import WPContactReview as cr

from globals.WPAagentGlobalParameters import SvtWPAagentGlobalParameters

EOS_ARCHIVE = "/eos/project/a/aliceits3/ITS3-WP3/MOSAIX/prober_imaging"


@validate_command
def review_wafer_contacts(wafer="", wafer_type=None, root=EOS_ARCHIVE, dies=None, config="lec", reanalyze=False,
                          out_folder="CONTACT_REVIEW", overlays=True, overlay_margin_px=30, sketch_um_per_px=1.0,
                          pad_px_per_um=6.0,
                          user=None, waferAgentName=None, **kwargs):
    """
    Review the needle contacts of a whole wafer from its archived LEC images.

    For every die of the wafer map (or only `dies`) with an image in <root>/<wafer>/<die>/
    (dies with a "via_die" in the map are skipped: LEC imaging leaves them out):
      * needle-mark analysis of the newest *_LEC.tif, unless its report
        <image>_marks.json is already there (or reanalyze);
      * every mark: distances from the pad edges and from the pad centre;
      * mean position and spread, per die / pad size and for the wafer.
    Written to <root>/<wafer>/<out_folder>/:
      contacts_per_mark.csv, contacts_per_die.csv (+ WAFER rows), summary.json,
      lec_sketch.png       the LEC pad column with every mark of every die
      pad_<type>.png       one pad per size type with all its marks, mean and spread
      overlay_min.tif      the LEC pad columns of every die on top of each other (darkest
                           pixel), aligned on pad 1, full resolution
    Moves nothing.

    Args:
        wafer:      wafer name, as for the imaging (e.g. "L3W13_S4")
        wafer_type: map to use, e.g. "ER2B" (default: from the open project)
        root:       where the images are (default: the EOS archive)
        dies:       only these die labels (default: every die of the map)
        config:     needle_mark config for the analysis
        reanalyze:  analyse every image again
        overlays:   also write the image overlay (reads every full image)
        overlay_margin_px: image kept around the pad column in the overlays (full resolution)
    """
    reply = get_reply_type()
    g = SvtWPAagentGlobalParameters.getInstance()
    try:
        from utilities.needle_mark import NeedleMarkError, load_image
        kind = wafer_type or project_wafer_type(g.projectName)
        map_dies = die_map(kind)["dies"]
        if not str(wafer).strip():
            raise ValueError("a wafer name is required")
        wanted = _labels(dies)
        unknown = sorted(set(wanted) - {d["label"] for d in map_dies})
        if unknown:
            raise ValueError(f"not in the {kind} map: {', '.join(unknown)}")
    except (ValueError, OSError, ImportError) as e:
        return ResponseBuilder.error(reply, f"Contact review refused: {e}", 400)

    rows, per_die, missing, crops, reports = [], [], {}, [], {}
    try:
        for d in map_dies:
            if (wanted and d["label"] not in wanted) or d.get("via_die"):
                continue                    # via dies are never LEC-imaged (see GetDieList direct_only)
            try:
                report, image = _die_report(root, wafer, d["label"], config, reanalyze)
            except NeedleMarkError as e:
                missing[d["label"]] = str(e)
                continue
            die_rows = cr.review_die(report, d["label"], d["SN_prefix"])
            rows += die_rows
            reports[d["label"]] = report
            per_die.append({"die": d["label"], "asic": d["SN_prefix"], "pad_type": "all", "image": str(image),
                            **cr.stats(die_rows)})
            if cr_true(overlays):
                crops.append(cr.crop_column(load_image(image).bgr, report, int(overlay_margin_px)))
            st = per_die[-1]
            print(f"   ✅ {d['label']}: {st['n_marks']} marks on {st['n_pads']} pads ({st['n_no_mark']} without), "
                  f"mean from left {st['mean_from_left_um']} / bottom {st['mean_from_bottom_um']} um")
    except Exception as e:
        import traceback
        traceback.print_exc()
        return ResponseBuilder.error(reply, f"Contact review failed: {e}", 500)

    if not rows:
        return ResponseBuilder.error(
            reply, f"No die of wafer {wafer} has an analysable LEC image in {root}/{wafer}: "
                   + "; ".join(f"{k}: {v}" for k, v in list(missing.items())[:5]), 400)

    # the sketch is drawn on the pads of the die with the most pads found
    ref_report = max(reports.values(), key=lambda r: len(r["pads"]))
    out = os.path.join(str(root), str(wafer), out_folder)
    try:
        wafer_rows = _write_outputs(out, wafer, kind, root, rows, per_die, missing, ref_report, crops,
                                    float(sketch_um_per_px), float(pad_px_per_um), user)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return ResponseBuilder.error(reply, f"Contact review computed but not written: {e}", 500)

    w = wafer_rows[0]
    per_type = "; ".join(f"{r['pad_type']}: mean {r['mean_from_left_um']} / {r['mean_from_bottom_um']} um, "
                         f"std {r['std_from_left_um']} / {r['std_from_bottom_um']} um" for r in wafer_rows[1:])
    message = (f"Wafer {wafer}: {len(per_die)} dies, {w['n_marks']} marks on {w['n_pads']} pads "
               f"({w['n_no_mark']} without, {w['n_multi_mark']} with several); from left / bottom: {per_type}"
               + (f"; no image: {', '.join(missing)}" if missing else "") + f" -> {out}")
    print(f"   📊 {message}")
    return ResponseBuilder.success(reply, message)


def _die_report(root, wafer, label, config, reanalyze):
    """(needle-mark report, image) of the newest LEC image of a die; analysed if no report yet.
    The report carries the image name (and so its timestamp): <image>_marks.json."""
    from utilities.needle_mark import latest_image, run
    image = latest_image(os.path.join(str(root), str(wafer), label))
    marks = image.with_name(image.stem + "_marks.json")
    if cr_true(reanalyze) or not marks.exists():
        print(f"   🔬 {label}: needle-mark analysis of {image.name}")
        run(image, config)
    return _read_json(marks), image


def _write_outputs(out, wafer, kind, root, rows, per_die, missing, ref_report, crops,
                   sketch_um_per_px, pad_px_per_um, user):
    """CSVs, sketches, overlays and summary.json into `out`. Returns the wafer rows
    (all pads, then one per pad size)."""
    os.makedirs(out, exist_ok=True)
    types = sorted({r["pad_type"] for r in rows})
    wafer_rows = [{"die": "WAFER", "asic": "", "pad_type": "all", "image": "", **cr.stats(rows)}]
    wafer_rows += [{"die": "WAFER", "asic": "", "pad_type": t, "image": "",
                    **cr.stats([r for r in rows if r["pad_type"] == t])} for t in types]
    cr.write_csv(os.path.join(out, "contacts_per_mark.csv"), rows, cr.MARK_FIELDS)
    cr.write_csv(os.path.join(out, "contacts_per_die.csv"), per_die + wafer_rows, cr.DIE_FIELDS)
    colors = cr.die_colors([r["die"] for r in per_die])
    files = {"mark_csv": "contacts_per_mark.csv", "die_csv": "contacts_per_die.csv", "lec_sketch": "lec_sketch.png"}
    cr.draw_lec_sketch(os.path.join(out, "lec_sketch.png"), ref_report, rows, colors, 1.0 / sketch_um_per_px)
    for ptype in types:
        files[f"pad_{ptype}"] = f"pad_{ptype}.png"
        cr.draw_pad_type(os.path.join(out, f"pad_{ptype}.png"), ptype, rows, colors, pad_px_per_um)
    if crops:
        cr.draw_overlay(os.path.join(out, "overlay_min.tif"), crops)
        files["overlay_min"] = "overlay_min.tif"
    cr.write_json(os.path.join(out, "summary.json"), {
        "wafer": str(wafer), "wafer_type": kind, "root": str(root), "wafer_stats": wafer_rows,
        "dies": per_die, "missing": missing, "files": files, "user": user})
    return wafer_rows


def _read_json(path):
    import json
    with open(Path(path), encoding="utf-8") as f:
        return json.load(f)


def _labels(labels):
    if labels is None or labels == "" or labels == []:
        return []
    if isinstance(labels, str):
        labels = labels.replace("[", "").replace("]", "").replace('"', "").split(",")
    return [str(x).strip() for x in labels if str(x).strip()]


def cr_true(value):
    return str(value).strip().lower() in ("true", "1", "yes")
