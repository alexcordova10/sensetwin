"""Validate our echo (RT60) model against pyroomacoustics, an independent open-source room acoustics library.

For shoebox (rectangular) versions of each school room type we compute RT60 three ways:
  1. our formula (pipeline/physics.py: Sabine, or Eyring when the room is absorptive)
  2. pyroomacoustics' own textbook formula (room.rt60_theory) -> should match (1) closely
  3. a simulation: pyroomacoustics bounces sound off the walls (image-source method), records the
     room's impulse response, and measures how fast it fades (room.measure_rt60) -> an independent check
Room sizes and materials are TYPICAL-ROOM ASSUMPTIONS for this check; absorption values come from
config/materials.yaml. Results -> data/processed/validation/acoustics.json (used by reports/validation.md).

Run: python pipeline/05_validate_acoustics.py
"""
from __future__ import annotations

import numpy as np
import pyroomacoustics as pra
import yaml

import physics as P
from common import CONFIG, PROCESSED, write_json

SCATTERING = (0.2, 0.5)
MAT = yaml.safe_load(open(CONFIG / "materials.yaml"))

# (name, length, width, height m, floor material, ceiling material, wall material, people)
ROOMS = [
    ("classroom (tile ceiling)", 9.0, 7.5, 3.0, "vinyl_tile_on_concrete", "acoustic_ceiling_tile", "painted_concrete_block", 25),
    ("classroom (hard ceiling)", 9.0, 7.5, 3.0, "vinyl_tile_on_concrete", "concrete_unpainted", "painted_concrete_block", 25),
    ("corridor", 40.0, 3.0, 3.0, "vinyl_tile_on_concrete", "acoustic_ceiling_tile", "painted_concrete_block", 0),
    ("library", 25.0, 18.0, 3.5, "carpet_on_concrete", "acoustic_ceiling_tile", "gypsum_board", 30),
    ("cafeteria", 30.0, 20.0, 4.5, "vinyl_tile_on_concrete", "acoustic_ceiling_tile", "painted_concrete_block", 0),
    ("gym", 34.0, 24.0, 7.0, "wood_floor", "concrete_unpainted", "painted_concrete_block", 0),
]


def ours(L, W, H, fl, ce, wa, people):
    s = P.Surfaces(floor=L * W, ceiling=L * W, walls=2 * (L + W) * H)
    A = P.absorption(s, MAT[fl]["mid"], MAT[ce]["mid"], MAT[wa]["mid"], people, MAT["person_seated_m2"]["mid"])
    return P.rt60(L * W * H, s, A), P.rt60_sabine(L * W * H, A), P.rt60_eyring(L * W * H, s.total, A)


def simulate(L, W, H, fl, ce, wa, people, fs=16000):
    """pyroomacoustics hybrid simulation (image sources + ray tracing with SCATTERING).
    Scattering = how much furniture and rough surfaces spread sound in all directions. Empty, perfectly
    flat shoebox rooms (scattering 0) trap sound between parallel walls and give unrealistically long echoes,
    so we report a realistic band: scattering 0.2 (sparse) to 0.5 (well-furnished).
    People are spread into the floor absorption (their m2 sabins / floor area)."""
    floor_a = min(MAT[fl]["mid"] + people * MAT["person_seated_m2"]["mid"] / (L * W), 0.99)

    def mats(sc):
        m = {"floor": pra.Material(floor_a, sc), "ceiling": pra.Material(MAT[ce]["mid"], sc)}
        m.update({k: pra.Material(MAT[wa]["mid"], sc) for k in ("east", "west", "north", "south")})
        return m

    theory = pra.ShoeBox([L, W, H], fs=fs, materials=mats(0.0), max_order=1)
    out = {"pra_sabine": float(theory.rt60_theory("sabine")), "pra_eyring": float(theory.rt60_theory("eyring"))}
    for sc in SCATTERING:
        sim = pra.ShoeBox([L, W, H], fs=fs, materials=mats(sc), max_order=3, ray_tracing=True, air_absorption=False)
        sim.set_ray_tracing(receiver_radius=0.5, n_rays=30000, energy_thres=1e-7)
        sim.add_source([L * 0.3, W * 0.4, min(1.5, H * 0.5)])
        sim.add_microphone([L * 0.7, W * 0.6, min(1.2, H * 0.4)])
        sim.compute_rir()
        out[f"sim_scatter_{sc}"] = float(sim.measure_rt60(decay_db=20)[0, 0])  # T20 x 3
    return out


def main():
    rows = []
    for name, L, W, H, fl, ce, wa, people in ROOMS:
        rt, sab, eyr = ours(L, W, H, fl, ce, wa, people)
        sim = simulate(L, W, H, fl, ce, wa, people)
        lo, hi = sorted(sim[f"sim_scatter_{s}"] for s in SCATTERING)
        rows.append({"room": name, "dims_m": [L, W, H], "ours_rt60": round(rt, 3), "ours_sabine": round(sab, 3), "ours_eyring": round(eyr, 3),
                     **{k: round(v, 3) for k, v in sim.items()},
                     "formula_diff_pct": round(100 * abs(sab - sim["pra_sabine"]) / sim["pra_sabine"], 2),
                     "ours_vs_sim_pct": [round(100 * (rt - hi) / hi, 1), round(100 * (rt - lo) / lo, 1)]})
        print(f"{name:26s} ours {rt:5.2f}s | pra formulas {sim['pra_sabine']:5.2f}s Sabine / {sim['pra_eyring']:5.2f}s Eyring | simulated {lo:5.2f}-{hi:5.2f}s (scattering 0.5-0.2)")
    write_json(PROCESSED / "validation" / "acoustics.json", {"rooms": rows, "pyroomacoustics": pra.__version__, "scattering": SCATTERING}, compact=False)


if __name__ == "__main__":
    np.random.seed(0)
    main()
