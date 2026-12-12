"""Physics: hand-checked values, and the fixture that the TypeScript tests compare against (TS = Python within 1%)."""
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "pipeline"))
import physics as P  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "physics_cases.json"


def test_sabine_by_hand():
    # 9 m x 7 m x 3 m classroom: V = 189 m3, floor = ceiling = 63 m2, walls = 2*(9+7)*3 = 96 m2.
    s = P.Surfaces(floor=63, ceiling=63, walls=96)
    # floor 0.03, ceiling 0.70 (acoustic tile), walls 0.07 (painted block):
    # A = 63*0.03 + 63*0.70 + 96*0.07 = 1.89 + 44.1 + 6.72 = 52.71 m2 sabins
    A = P.absorption(s, 0.03, 0.70, 0.07)
    assert math.isclose(A, 52.71, rel_tol=1e-9)
    # average absorption = 52.71 / 222 = 0.237 > 0.2, so Eyring is used:
    # RT = 0.161*189 / (-222 * ln(1-0.2374)) = 30.429 / 60.21 = 0.505 s
    assert abs(P.rt60(189, s, A) - 0.505) < 0.005
    # Sabine alone would say 0.161*189/52.71 = 0.577 s (Sabine overestimates in absorptive rooms)
    assert abs(P.rt60_sabine(189, A) - 0.577) < 0.005


def test_reflective_room_uses_sabine():
    s = P.shoebox_surfaces(400, 7)  # gym-like, hard surfaces
    A = P.absorption(s, 0.07, 0.05, 0.05)
    assert A / s.total < P.EYRING_THRESHOLD
    assert P.rt60(400 * 7, s, A) == P.rt60_sabine(400 * 7, A)


def test_occupied_level_clamps():
    assert P.occupied_level(70, 0.6, 0.6) == 70
    assert P.occupied_level(70, 60, 0.6) == 76  # clamped at +6
    assert abs(P.occupied_level(70, 1.2, 0.6) - (70 + 10 * math.log10(2))) < 1e-9


def test_door_leak_decreases_with_distance():
    vals = [P.door_leak(80, d) for d in (0, 6, 12, 30)]
    assert vals[0] == 74 and all(a > b for a, b in zip(vals, vals[1:]))


def test_write_fixture_for_typescript():
    cases = []
    for floor_m2, h, per, a in [(63, 3, None, (0.03, 0.7, 0.07)), (400, 7, 82, (0.07, 0.05, 0.05)), (250, 3.5, None, (0.02, 0.6, 0.1)),
                                (900, 9, 125, (0.1, 0.3, 0.07)), (30, 2.7, 22, (0.3, 0.7, 0.1))]:
        s = P.shoebox_surfaces(floor_m2, h, per)
        A = P.absorption(s, *a, people=25, a_person=0.45)
        cases.append({"floor": floor_m2, "h": h, "per": per, "a": a, "S": s.total, "A": A, "rt": P.rt60(floor_m2 * h, s, A),
                      "sab": P.rt60_sabine(floor_m2 * h, A), "eyr": P.rt60_eyring(floor_m2 * h, s.total, A),
                      "occ": P.occupied_level(68, P.rt60(floor_m2 * h, s, A), 0.6), "leak": P.door_leak(85, 17.5)})
    FIXTURE.write_text(json.dumps(cases, indent=1))
    assert len(cases) == 5
