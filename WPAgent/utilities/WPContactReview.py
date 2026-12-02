"""
WPContactReview - wafer-level review of the needle contacts (no prober access).

Works on the needle-mark reports (<image>_marks.json, needle_mark) of the LEC images
of every die of a wafer, e.g. taken by LECImaging<type> at the end of a test:
where the marks are in their pads and how much they spread, per die and per wafer.
Every mark counts (test dies also carry the contact of NeedleOffsetMeasure).

Pad frame: positions are measured from the pad's LEFT and BOTTOM edges, which the
pad detection finds reliably (the top edge is sometimes cut short by the lighting).
dx_um / dy_um: from the pad centre as reported by needle_mark (image axes, +y down).

Outputs: per-mark CSV, per-die CSV (+ wafer rows), summary JSON, and sketches /
overlays as PNG (OpenCV drawing, no matplotlib needed).
"""

from __future__ import annotations

import csv
import json
from statistics import mean, pstdev

import cv2
import numpy as np

MARK_FIELDS = ["die", "asic", "pad", "pad_type", "n_marks", "mark",
               "from_left_um", "from_bottom_um", "from_right_um", "from_top_um", "dx_um", "dy_um",
               "w_um", "h_um", "at_edge"]
DIE_FIELDS = ["die", "asic", "pad_type", "image", "n_pads", "n_no_mark", "n_multi_mark", "n_marks", "n_at_edge",
              "mean_from_left_um", "std_from_left_um", "mean_from_bottom_um", "std_from_bottom_um",
              "min_from_left_um", "min_from_bottom_um", "min_from_right_um", "min_from_top_um"]


# --- geometry ------------------------------------------------------------------

def pad_type(pad):
    """Design size label, e.g. "144x91" (the measured size if no design size matched)."""
    w, h = pad.get("design_um") or pad["size_um"]
    return f"{round(w)}x{round(h)}"


def mark_frame(pad, mark, um):
    """Distances (um) of a mark centre from the four edges of its pad box."""
    x, y, w, h = pad["box_px"]
    return {"from_left_um": (mark["cx_px"] - x) * um, "from_right_um": (x + w - mark["cx_px"]) * um,
            "from_top_um": (mark["cy_px"] - y) * um, "from_bottom_um": (y + h - mark["cy_px"]) * um}


def review_die(report, die, asic):
    """One row per mark (a pad without marks gives one row with mark empty)."""
    um = report["scale"]["um_per_px"]
    rows = []
    for pad in report["pads"]:
        base = {"die": die, "asic": asic, "pad": pad["index"], "pad_type": pad_type(pad),
                "n_marks": len(pad["marks"]), "mark": "", "at_edge": False}
        if not pad["marks"]:
            rows.append(base)
        for i, m in enumerate(pad["marks"], 1):
            row = dict(base, mark=i, at_edge=bool(m.get("at_edge")), dx_um=m.get("dx_um"), dy_um=m.get("dy_um"),
                       w_um=m.get("w_um"), h_um=m.get("h_um"))
            row.update({k: round(v, 2) for k, v in mark_frame(pad, m, um).items()})
            rows.append(row)
    return rows


def stats(rows):
    """Statistics of mark rows (one die, one pad type or the whole wafer)."""
    marks = [r for r in rows if r["mark"]]
    pads = {}
    for r in rows:
        pads[(r["die"], r["pad"])] = r["n_marks"]

    def m(key, fn=mean):
        vals = [r[key] for r in marks if r.get(key) is not None]
        return round(fn(vals), 2) if vals else None

    return {
        "n_pads": len(pads), "n_no_mark": sum(1 for n in pads.values() if n == 0),
        "n_multi_mark": sum(1 for n in pads.values() if n > 1), "n_marks": len(marks),
        "n_at_edge": sum(1 for r in marks if r["at_edge"]),
        "mean_from_left_um": m("from_left_um"), "std_from_left_um": m("from_left_um", pstdev),
        "mean_from_bottom_um": m("from_bottom_um"), "std_from_bottom_um": m("from_bottom_um", pstdev),
        "min_from_left_um": m("from_left_um", min), "min_from_bottom_um": m("from_bottom_um", min),
        "min_from_right_um": m("from_right_um", min), "min_from_top_um": m("from_top_um", min),
    }


# --- files ---------------------------------------------------------------------

def write_csv(path, rows, fields):
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in fields})


def write_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


# --- drawing -------------------------------------------------------------------

def die_colors(dies):
    """A distinct BGR colour per die."""
    out = {}
    for i, d in enumerate(dies):
        hue = int(180 * i / max(len(dies), 1))
        bgr = cv2.cvtColor(np.uint8([[[hue, 220, 230]]]), cv2.COLOR_HSV2BGR)[0, 0]
        out[d] = tuple(int(c) for c in bgr)
    return out


def _text(img, text, xy, scale=0.5, color=(40, 40, 40), thick=1):
    cv2.putText(img, str(text), (int(xy[0]), int(xy[1])), cv2.FONT_HERSHEY_SIMPLEX, scale, color, thick,
                cv2.LINE_AA)


def _legend(img, colors, x, y, step=18):
    for i, (die, c) in enumerate(colors.items()):
        cv2.circle(img, (x, y + i * step), 5, c, -1, cv2.LINE_AA)
        _text(img, die, (x + 10, y + i * step + 5), 0.45)


def draw_lec_sketch(path, ref_report, rows, colors, scale_px_per_um=1.0):
    """The LEC pad column of the reference die (pads as measured, in um), with every
    mark of every die in its die colour: its outline (ellipse of the measured w x h) and
    a small dot at its centre."""
    um = ref_report["scale"]["um_per_px"]
    pads = ref_report["pads"]
    left = min(p["box_px"][0] for p in pads)
    top = min(p["box_px"][1] for p in pads)
    s = scale_px_per_um * um                                  # sketch px per image px
    margin, legend_w = 60, 120
    width = int(max(p["box_px"][0] + p["box_px"][2] for p in pads) * s - left * s) + 2 * margin + legend_w
    height = int(max(p["box_px"][1] + p["box_px"][3] for p in pads) * s - top * s) + 2 * margin
    img = np.full((height, width, 3), 255, np.uint8)
    geo = {}
    for p in pads:
        x, y, w, h = p["box_px"]
        x0, y1 = margin + (x - left) * s, margin + (y + h - top) * s    # left / bottom of the pad
        x1, y0 = x0 + w * s, y1 - h * s
        geo[p["index"]] = (x0, y1)
        cv2.rectangle(img, (int(x0), int(y0)), (int(x1), int(y1)), (190, 190, 190), -1)
        cv2.rectangle(img, (int(x0), int(y0)), (int(x1), int(y1)), (120, 120, 120), 1)
        if p["index"] % 10 == 1:
            _text(img, p["index"], (6, y1 - 3), 0.4)
    for r in rows:
        if r["pad"] not in geo or not r["mark"]:
            continue
        x0, y1 = geo[r["pad"]]
        c = (int(x0 + r["from_left_um"] * scale_px_per_um), int(y1 - r["from_bottom_um"] * scale_px_per_um))
        if r.get("w_um") and r.get("h_um"):
            axes = (max(1, round(r["w_um"] / 2 * scale_px_per_um)), max(1, round(r["h_um"] / 2 * scale_px_per_um)))
            cv2.ellipse(img, c, axes, 0, 0, 360, colors[r["die"]], 1, cv2.LINE_AA)
        cv2.circle(img, c, max(1, round(scale_px_per_um / 1.5)), colors[r["die"]], -1)
    _legend(img, colors, width - legend_w + 10, margin)
    _text(img, "Needle marks of every die, outline = measured size", (6, 20), 0.45)
    cv2.imwrite(path, img)
    return path


def draw_pad_type(path, ptype, rows, colors, scale_px_per_um=6.0):
    """One pad of size type `ptype` ("144x91") with the marks of all its pads of every die,
    their mean position (cross) and spread (1 std ellipse)."""
    w_um, h_um = (float(v) for v in ptype.split("x"))
    rows = [r for r in rows if r["pad_type"] == ptype and r["mark"]]
    margin, legend_w, info_h = 50, 120, 70
    s = scale_px_per_um
    pw, ph = int(w_um * s), int(h_um * s)
    img = np.full((ph + 2 * margin + info_h, pw + 2 * margin + legend_w, 3), 255, np.uint8)
    x0, y1 = margin, margin + ph                                        # pad left / bottom
    cv2.rectangle(img, (x0, y1 - ph), (x0 + pw, y1), (205, 205, 205), -1)
    cv2.rectangle(img, (x0, y1 - ph), (x0 + pw, y1), (110, 110, 110), 2)
    cv2.drawMarker(img, (x0 + pw // 2, y1 - ph // 2), (150, 150, 150), cv2.MARKER_CROSS, 14, 1)   # pad centre
    pts = []
    for r in rows:
        pts.append((r["from_left_um"], r["from_bottom_um"]))
        cv2.circle(img, (int(x0 + r["from_left_um"] * s), int(y1 - r["from_bottom_um"] * s)), 3,
                   colors[r["die"]], -1, cv2.LINE_AA)
    if pts:
        st = stats(rows)
        mx, my, sx, sy = (st["mean_from_left_um"], st["mean_from_bottom_um"],
                          st["std_from_left_um"], st["std_from_bottom_um"])
        cx, cy = int(x0 + mx * s), int(y1 - my * s)
        cv2.drawMarker(img, (cx, cy), (0, 0, 0), cv2.MARKER_CROSS, 18, 2)
        cv2.ellipse(img, (cx, cy), (max(1, int(sx * s)), max(1, int(sy * s))), 0, 0, 360, (0, 0, 0), 1, cv2.LINE_AA)
        _text(img, f"pad {ptype} um: {len(pts)} marks, mean {mx:.1f} um from left, {my:.1f} um from bottom, "
                   f"std {sx:.1f} / {sy:.1f} um", (10, ph + 2 * margin + 15), 0.45)
        _text(img, f"closest to the edges: left {st['min_from_left_um']}, bottom {st['min_from_bottom_um']}, "
                   f"right {st['min_from_right_um']}, top {st['min_from_top_um']} um", (10, ph + 2 * margin + 35), 0.45)
        _text(img, "black + = mean, ellipse = 1 std, grey + = pad centre", (10, ph + 2 * margin + 55), 0.45)
    _legend(img, colors, pw + 2 * margin + 10, margin)
    cv2.imwrite(path, img)
    return path


def crop_column(bgr, report, margin_px=30):
    """The pad column of one LEC image and the position of pad 1's left / bottom corner in it."""
    pads = report["pads"]
    if not pads:
        return None
    x0 = max(0, min(p["box_px"][0] for p in pads) - margin_px)
    x1 = min(bgr.shape[1], max(p["box_px"][0] + p["box_px"][2] for p in pads) + margin_px)
    y0 = max(0, min(p["box_px"][1] for p in pads) - margin_px)
    y1 = min(bgr.shape[0], max(p["box_px"][1] + p["box_px"][3] for p in pads) + margin_px)
    p1 = pads[0]["box_px"]
    return bgr[y0:y1, x0:x1].copy(), (p1[0] - x0, p1[1] + p1[3] - y0)


def draw_overlays(path_mean, path_min, crops):
    """Overlay of the LEC pad columns of every die (crop_column), aligned on pad 1's left /
    bottom edges: the mean of all images, and the darkest pixel of all images."""
    crops = [c for c in crops if c is not None]
    if not crops:
        return None
    ax = max(a[0] for _, a in crops)
    ay = max(a[1] for _, a in crops)
    w = max(ax - a[0] + c.shape[1] for c, a in crops)
    h = max(ay - a[1] + c.shape[0] for c, a in crops)
    acc = np.zeros((h, w, 3), np.float32)
    cnt = np.zeros((h, w, 1), np.float32)
    low = np.full((h, w, 3), 255, np.uint8)
    for c, a in crops:
        ox, oy = ax - a[0], ay - a[1]
        acc[oy:oy + c.shape[0], ox:ox + c.shape[1]] += c
        cnt[oy:oy + c.shape[0], ox:ox + c.shape[1]] += 1
        region = low[oy:oy + c.shape[0], ox:ox + c.shape[1]]
        np.minimum(region, c, out=region)
    cv2.imwrite(path_mean, (acc / np.maximum(cnt, 1)).astype(np.uint8))
    cv2.imwrite(path_min, low)
    return path_mean, path_min
