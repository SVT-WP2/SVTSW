"""
ReviewWaferContacts (actions/WPContactReviewActions.py, utilities/WPContactReview.py) on a
synthetic image archive: tiny LEC images that already have their marks report, so no
needle-mark analysis runs (except for the image without one).

Run:  python3 -m pytest tests/unit/TestContactReview.py -q
"""

import csv
import json

import cv2
import numpy as np
import pytest
from unittest.mock import patch

import actions.WPContactReviewActions as cra
from utilities import WPContactReview as cr

U = {"user": "dev", "waferAgentName": "TestAgent"}
WAFER = "L3W13_S4"
UM = 1.0                                   # um per px in the synthetic images


def _report(image, marks):
    """Marks report with two pads (144x91 and 94x91 um) and the given mark centres (px)."""
    pads = []
    for i, (box, design, (cx, cy)) in enumerate(zip([[10, 10, 144, 91], [10, 120, 94, 91]],
                                                    [[144.0, 91.0], [94.0, 91.0]], marks), 1):
        x, y, w, h = box
        pads.append({"index": i, "verdict": "SINGLE_MARK", "at_edge": False, "box_px": box,
                     "center_px": [x + w / 2, y + h / 2], "size_um": design, "design_um": design,
                     "n_marks": 1, "marks": [{"at_edge": False, "cx_px": cx, "cy_px": cy,
                                              "dx_um": cx - (x + w / 2), "dy_um": cy - (y + h / 2),
                                              "w_um": 11.0, "h_um": 13.0}]})
    return {"image": str(image), "image_size_px": [180, 230], "scale": {"um_per_px": UM}, "pads": pads}


def _die(root, label, marks):
    folder = root / WAFER / label
    folder.mkdir(parents=True)
    image = folder / f"20261201_120000_{label}_LEC.tif"
    cv2.imwrite(str(image), np.full((230, 180, 3), 180, np.uint8))
    report = image.with_name(image.stem + "_marks.json")
    report.write_text(json.dumps(_report(image, marks)))
    return report


@pytest.fixture
def archive(globals_instance, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    g = globals_instance
    g.wpAgentName = "TestAgent"
    g.set_user("dev", "Developer")
    root = tmp_path / "eos"
    _die(root, "BAM00", [(40, 60), (40, 170)])
    _die(root, "BAM01", [(50, 60), (50, 170)])
    _die(root, "BAM02", [(60, 60), (60, 170)])
    with patch("utilities.needle_mark.run", side_effect=AssertionError("must reuse the report")):
        yield root


def _review(root, **kw):
    return cra.review_wafer_contacts(wafer=WAFER, wafer_type="ER2B", root=str(root), **U, **kw)


def test_wafer_review_outputs(archive):
    r = _review(archive, dies=["BAM00", "BAM01", "BAM02"])
    assert r["status"] == "Success", r
    out = archive / WAFER / "CONTACT_REVIEW"
    for f in ["contacts_per_mark.csv", "contacts_per_die.csv", "summary.json", "lec_sketch.png",
              "pad_144x91.png", "pad_94x91.png", "overlay_mean.png", "overlay_min.png"]:
        assert (out / f).is_file(), f
    rows = {(row["die"], row["pad_type"]): row for row in csv.DictReader(open(out / "contacts_per_die.csv"))}
    assert set(rows) == {("BAM00", "all"), ("BAM01", "all"), ("BAM02", "all"),
                         ("WAFER", "all"), ("WAFER", "144x91"), ("WAFER", "94x91")}
    w = rows[("WAFER", "all")]
    assert w["n_pads"] == "6" and w["n_marks"] == "6" and w["n_no_mark"] == "0"
    assert float(w["mean_from_left_um"]) == 40.0 and abs(float(w["std_from_left_um"]) - 8.16) < 0.01
    assert float(rows[("WAFER", "144x91")]["mean_from_bottom_um"]) == 41.0      # pad 1: 10 + 91 - 60
    marks = list(csv.DictReader(open(out / "contacts_per_mark.csv")))
    assert len(marks) == 6 and marks[0]["asic"] == "babyMOSAIX" and marks[0]["w_um"] == "11.0"


def test_existing_report_is_reused_new_image_is_analysed(archive):
    folder = archive / WAFER / "BAM03"
    folder.mkdir()
    image = folder / "20261202_090000_BAM03_LEC.tif"
    cv2.imwrite(str(image), np.full((230, 180, 3), 180, np.uint8))

    def analyse(img, config):
        img.with_name(img.stem + "_marks.json").write_text(json.dumps(_report(img, [(40, 60), (40, 170)])))
    with patch("utilities.needle_mark.run", side_effect=analyse) as run:
        assert _review(archive, dies=["BAM01", "BAM03"], overlays=False)["status"] == "Success"
    assert run.call_count == 1 and run.call_args[0][0] == image


def test_missing_images_are_listed(archive):
    r = _review(archive, dies="BAM00,BAM01,BAM05", overlays=False)
    assert r["status"] == "Success", r
    summary = json.loads((archive / WAFER / "CONTACT_REVIEW" / "summary.json").read_text())
    assert list(summary["missing"]) == ["BAM05"]
    assert not (archive / WAFER / "CONTACT_REVIEW" / "overlay_min.png").exists()


def test_via_dies_are_skipped(archive):
    r = _review(archive, overlays=False)                 # whole map: BAM12 / BAM13 are via dies
    assert r["status"] == "Success", r
    summary = json.loads((archive / WAFER / "CONTACT_REVIEW" / "summary.json").read_text())
    assert "BAM12" not in summary["missing"] and "BAM13" not in summary["missing"]
    assert "BAM12" not in r["error"]["message"]


def test_refused(archive):
    assert _review(archive, dies=["XYZ99"])["status"] != "Success"
    assert cra.review_wafer_contacts(wafer="", wafer_type="ER2B", root=str(archive), **U)["status"] != "Success"
    assert _review(archive / "nothing")["status"] != "Success"


def test_pad_without_marks_and_several_marks():
    rep = _report("x", [(40, 60), (40, 170)])
    rep["pads"][0]["marks"] = []
    rep["pads"][1]["marks"] *= 2
    rows = cr.review_die(rep, "BAM01", "babyMOSAIX")
    st = cr.stats(rows)
    assert (st["n_pads"], st["n_no_mark"], st["n_multi_mark"], st["n_marks"]) == (2, 1, 1, 2)
