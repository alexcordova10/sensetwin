"""Tests for the national pipeline math (no network)."""
import importlib
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "pipeline"))
feat = importlib.import_module("02_school_features")
nsi = importlib.import_module("04_national_index")


def test_lonlat_to_pixel_known_point():
    # (0,0) is the centre of the world at every zoom
    x, y = feat.lonlat_to_pixel(0.0, 0.0, 12)
    assert abs(x - 256 * 2**11) < 1e-6 and abs(y - 256 * 2**11) < 1e-6


def test_noise_legend_is_ordered_and_complete():
    bands = sorted(feat.NOISE_BANDS.values())
    assert bands[0] == (45.0, 50.0) and bands[-1][0] == 90.0
    assert all(a[1] == b[0] for a, b in zip(bands, bands[1:])), "bands must touch with no gaps"
    assert feat.BELOW_THRESHOLD == (35.0, 45.0), "below-threshold is a floor range, never zero"


def test_curves_are_smooth_and_monotonic():
    db = np.linspace(20, 80, 61)
    noise, _, _ = nsi.curves(db, np.full(61, 12.0), 12.0, 1000)
    assert np.all(np.diff(noise) > 0), "louder must always score higher (no flat caps)"
    area = np.linspace(2, 40, 50)
    _, crowd, _ = nsi.curves(np.full(50, 40.0), area, 12.0, 1000)
    assert np.all(np.diff(crowd) < 0), "more space per student must always score lower"


SCHOOL = {"NCESSCH": "510126002034", "TOTAL": 2108, "SCHOOL_LEVEL": "High"}
FEAT = {"noise": {"low": 35.0, "high": 45.0, "below_threshold": True},
        "building": {"found": True, "main_m2": 23465, "all_m2": 25000, "floors": 2, "height_m": 6.2}}


def test_monte_carlo_is_reproducible():
    a = nsi.draws_for(SCHOOL, FEAT)
    b = nsi.draws_for(SCHOOL, FEAT)
    assert np.array_equal(a["crowding"], b["crowding"]) and np.array_equal(a["noise"], b["noise"])


def test_pending_school_has_wider_range_than_processed():
    done = nsi.draws_for(SCHOOL, FEAT)
    pend = nsi.draws_for(SCHOOL, None)
    w = lambda d: np.percentile(d["crowding"], 90) - np.percentile(d["crowding"], 10)
    assert w(pend) > w(done)
    assert "outside noise not processed yet" in pend["flags"]


def test_floor_area_per_student_uses_building_data():
    d = nsi.draws_for(SCHOOL, FEAT)
    m2 = np.median(d["m2_per_student"])
    assert 22 < m2 < 24.5, m2   # (23465..25000 m2 x 2 floors) / 2108 students
