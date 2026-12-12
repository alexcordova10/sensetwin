"""Step 4: building-level Sensory Load (0-100) for every school, with an honest range.

How it works, in plain words:
  1. Outside noise: the BTS band at the school, minus how much the walls/windows block (facade attenuation).
     The result is compared with the 35 dBA classroom target using a smooth S-curve.
  2. Crowding: building floor area per student, compared with a typical value. Less space per student -> higher.
  3. School size: more students -> bigger crowds at passing periods.
  4. Score = weighted mix x 100. Every uncertain input is drawn randomly from its range 500 times
     (Monte Carlo, fixed seed so results are reproducible); we report the median and the 10th-90th
     percentile (80% range).
Schools without processed building/noise data ("processing pending") use wide default ranges.

Run: python pipeline/04_national_index.py VA
"""
from __future__ import annotations

import hashlib
import math
import sys

import numpy as np
import yaml

from common import CONFIG, PROCESSED, RAW, read_json, write_json

CFG = yaml.safe_load(open(CONFIG / "national.yaml"))
N = CFG["draws"]
NOT_SCHOOL_CLASSES = {"apartments", "house", "residential", "detached", "semidetached_house", "church", "commercial", "retail", "industrial", "garage"}


def rng_for(school_id: str) -> np.random.Generator:
    """Each school gets its own reproducible random stream (same id + seed -> same draws)."""
    h = int(hashlib.sha256(f"{CFG['seed']}:{school_id}".encode()).hexdigest()[:16], 16)
    return np.random.default_rng(h)


def U(rng, lo, hi, n=N):
    return rng.uniform(lo, hi, n)


def curves(noise_in_db, m2_per_student, typical_m2, enrollment):
    """The three 0-1 components. Smooth and uncapped (no flat tops), so differences always show."""
    c = CFG["curves"]
    noise = 1 / (1 + np.exp(-(noise_in_db - c["outside_noise"]["center_db"]) / c["outside_noise"]["width_db"]))
    crowd = 1 - np.exp(-typical_m2 / np.maximum(m2_per_student, 0.5))
    size = 1 - np.exp(-enrollment / c["school_size"]["scale_students"])
    return noise, crowd, size


def draws_for(s: dict, f: dict | None) -> dict:
    """Monte Carlo draws of each input and component for one school."""
    rng = rng_for(s["NCESSCH"])
    enroll = float(s["TOTAL"])
    level = s.get("SCHOOL_LEVEL") or "Other"
    flags, sources = [], {}

    # --- outside noise ---
    att = U(rng, CFG["facade_attenuation_db"]["low"], CFG["facade_attenuation_db"]["high"])
    if f and "noise" in f:
        nz = f["noise"]
        L_out = U(rng, nz["low"], nz["high"])
        sources["outside_noise"] = "public data"
        if nz["below_threshold"]:
            flags.append("outside noise below mapped threshold (<45 dB)")
    else:
        L_out = U(rng, 35, 75)
        sources["outside_noise"] = "assumption"
        flags.append("outside noise not processed yet")
    noise_in = L_out - att

    # --- floor area ---
    b = (f or {}).get("building")
    if b and b.get("found"):
        area_lo, area_hi = b["main_m2"], max(b["all_m2"], b["main_m2"])
        if b.get("main_class") in NOT_SCHOOL_CLASSES:
            # The biggest nearby building is tagged as something else: it may not be the school.
            flags.append(f"largest nearby building is tagged '{b['main_class']}', may not be the school")
            area_lo, area_hi = 0.5 * area_lo, 1.5 * area_hi
        footprint = U(rng, area_lo, area_hi)
        if b.get("floors"):
            floors = np.full(N, float(b["floors"]))
        elif b.get("height_m"):
            fh = U(rng, CFG["floor_height_m"]["low"], CFG["floor_height_m"]["high"])
            floors = np.clip(np.round(b["height_m"] / fh), 1, 6)
            flags.append("floors estimated from building height")
        else:
            lo, hi = CFG["floors_if_unknown"].get(level, [1, 3])
            floors = rng.integers(lo, hi + 1, N).astype(float)
            flags.append("floors unknown")
        sources["crowding"] = "public data"
    else:
        # no building matched: very wide range of area per student
        footprint = U(rng, 4, 25) * enroll
        floors = np.ones(N)
        sources["crowding"] = "assumption"
        flags.append("no building found within 150 m" if b else "building not processed yet")
    m2_per_student = footprint * floors / enroll
    tlo, thi = CFG["typical_m2_per_student"].get(level, CFG["typical_m2_per_student"]["Other"])
    typical = U(rng, tlo, thi)

    noise_c, crowd_c, size_c = curves(noise_in, m2_per_student, typical, enroll)
    sources["school_size"] = "public data"
    return {"noise": noise_c, "crowding": crowd_c, "size": size_c, "noise_in": noise_in, "L_out": L_out,
            "m2_per_student": m2_per_student, "flags": flags, "sources": sources}


def q(a, digits=1):
    p10, p50, p90 = np.percentile(a, [10, 50, 90])
    return [round(float(p10), digits), round(float(p50), digits), round(float(p90), digits)]


def main(st: str) -> None:
    schools = read_json(RAW / "nces" / f"{st}.json")["schools"]
    fpath = PROCESSED / "features" / f"{st}.json"
    feats = read_json(fpath) if fpath.exists() else {}
    w = CFG["weights"]
    wsum = sum(w.values())

    all_scores, results = [], {}
    for s in schools:
        d = draws_for(s, feats.get(s["NCESSCH"]))
        score = 100 * (w["outside_noise"] * d["noise"] + w["crowding"] * d["crowding"] + w["school_size"] * d["size"]) / wsum
        all_scores.append(score)
        # Each component's share of the median score: the "drivers" bar chart.
        parts = {k: float(np.median(100 * w[key] * d[k2] / wsum)) for k, key, k2 in
                 [("outside_noise", "outside_noise", "noise"), ("crowding", "crowding", "crowding"), ("school_size", "school_size", "size")]}
        pending = not feats.get(s["NCESSCH"], {}).get("building")
        results[s["NCESSCH"]] = {
            "score": q(score, 0),
            "components": {"outside_noise": q(d["noise"], 3), "crowding": q(d["crowding"], 3), "school_size": q(d["size"], 3)},
            "drivers": {k: round(v, 1) for k, v in parts.items()},
            "inputs": {
                "outside_noise_db": q(d["L_out"], 0),
                "indoor_from_outside_db": q(d["noise_in"], 0),
                "m2_per_student": q(d["m2_per_student"], 1),
                "enrollment": int(s["TOTAL"]),
            },
            "sources": d["sources"],
            "flags": d["flags"],
            "pending": pending,
        }

    # "Where fixes could help most": top 20% of the state in >= 80% of draws (rank stability).
    M = np.vstack(all_scores)  # schools x draws
    cutoff = np.quantile(M, 1 - CFG["high_load"]["top_fraction"], axis=0)
    share_top = (M >= cutoff).mean(axis=1)
    for i, s in enumerate(schools):
        r = results[s["NCESSCH"]]
        r["top_share"] = round(float(share_top[i]), 2)
        r["fixes_help_most"] = bool(share_top[i] >= CFG["high_load"]["min_share_of_draws"])

    write_json(PROCESSED / "index" / f"{st}.json", {"state": st, "config": CFG, "schools": results})
    meds = np.median(M, axis=1)
    print(f"{st}: {len(schools)} schools; median score {np.median(meds):.0f} (p10 {np.percentile(meds, 10):.0f}, p90 {np.percentile(meds, 90):.0f}); "
          f"{sum(r['fixes_help_most'] for r in results.values())} stable in top 20%; {sum(r['pending'] for r in results.values())} pending")


if __name__ == "__main__":
    for st in (sys.argv[1] if len(sys.argv) > 1 else "VA").upper().split(","):
        main(st)
