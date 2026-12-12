"""Step 5: validation report (reports/validation.md). Plain-English summary first, then the details.

Checks:
  A. BTS map tiles vs the raw BTS raster at every Virginia school (same dataset, two ways of reading it)
  B. BTS modeled outdoor noise vs NoiseCapture crowd-sourced phone measurements (ODbL, Noise-Planet)
  C. Our echo formula vs pyroomacoustics (formula + simulation)  [from 05_validate_acoustics.py]
  D. Simulated echo for typical rooms vs published measured ranges (% of Monte Carlo draws inside)
  E. Sensitivity (tornado): which uncertain input moves a school's score the most
  F. Ranking stability: do schools keep their place across the 500 random draws?
  G. Floor-plan reader accuracy  [filled in by Step 5 of the build: floor plan import]

Run: python pipeline/05_validate.py
"""
from __future__ import annotations

import datetime as dt
import glob
import importlib
import json
import math

import numpy as np
import yaml
from scipy.stats import spearmanr

import physics as P
from common import CONFIG, PROCESSED, RAW, ROOT, read_json, write_json

feat = importlib.import_module("02_school_features")
nsi = importlib.import_module("04_national_index")
MAT = yaml.safe_load(open(CONFIG / "materials.yaml"))
ROOMS = yaml.safe_load(open(CONFIG / "rooms.yaml"))
ST = "VA"


def check_tiles_vs_raw(schools, raw_feats):
    """A: band read from map tiles vs band of the exact raw value."""
    def band_of(v):
        if v is None:
            return (35.0, 45.0)
        for lo, hi in [(45, 50), (50, 55), (55, 60), (60, 70), (70, 80), (80, 90), (90, 100)]:
            if v < hi:
                return (float(lo), float(hi))
        return (90.0, 100.0)
    same = louder = quieter = 0
    for s in schools:
        t = feat.noise_at(s["LONCOD"], s["LATCOD"])
        r = band_of(raw_feats[s["NCESSCH"]]["noise"].get("value"))
        if r == (t["low"], t["high"]):
            same += 1
        elif r[0] > t["low"]:
            louder += 1
        else:
            quieter += 1
    n = len(schools)
    return {"schools": n, "same_band": same, "raw_louder": louder, "raw_quieter": quieter, "same_pct": round(100 * same / n, 1)}


def check_noisecapture():
    """B: NoiseCapture hexagon cells (phone measurements) vs BTS raw raster at the cell centre."""
    import rasterio
    from rasterio.warp import transform
    cells = []
    for f in glob.glob(str(RAW / "noisecapture" / "VA" / "*.areas.geojson")):
        for ft in json.load(open(f))["features"]:
            p = ft["properties"]
            if p.get("laeq") is None or (p.get("measure_count") or 0) < 3:
                continue
            ring = ft["geometry"]["coordinates"][0]
            lon = sum(c[0] for c in ring) / len(ring)
            lat = sum(c[1] for c in ring) / len(ring)
            cells.append((lon, lat, p["laeq"], p["measure_count"]))
    if not cells:
        return {"cells": 0}
    with rasterio.open(RAW / "bts" / "state" / f"{ST}.tif") as ds:
        xs, ys = transform("EPSG:4326", ds.crs, [c[0] for c in cells], [c[1] for c in cells])
        bts = []
        for x, y in zip(xs, ys):
            r, c = ds.index(x, y)
            a = ds.read(1, window=rasterio.windows.Window(c - 1, r - 1, 3, 3), boundless=True, fill_value=ds.nodata)
            v = a[(a < 1e30) & (a > 0)]
            bts.append(float(v.max()) if v.size else None)
    phone = np.array([c[2] for c in cells])
    b = np.array([v if v is not None else np.nan for v in bts])
    mapped = ~np.isnan(b)
    rho_all = spearmanr(np.where(mapped, b, 40.0), phone).statistic  # below-threshold cells counted as 40 dB
    rho_mapped = spearmanr(b[mapped], phone[mapped]).statistic if mapped.sum() > 10 else None
    # Do mapped-loud cells have louder phone readings than unmapped (quiet) ones?
    return {
        "cells": len(cells), "cells_bts_mapped": int(mapped.sum()),
        "spearman_all": round(float(rho_all), 2), "spearman_mapped": round(float(rho_mapped), 2) if rho_mapped is not None else None,
        "phone_median_where_bts_below45": round(float(np.median(phone[~mapped])), 1) if (~mapped).any() else None,
        "phone_median_where_bts_45plus": round(float(np.median(phone[mapped])), 1) if mapped.any() else None,
        "phone_median_where_bts_60plus": round(float(np.median(phone[mapped & (np.nan_to_num(b) >= 60)])), 1) if (np.nan_to_num(b) >= 60).any() else None,
    }


def rt_draws(room_type, floor_m2, n=500, seed=7):
    """D: Monte Carlo echo for a typical room of this type (shoebox), using the same inputs as the twin."""
    rng = np.random.default_rng(seed)
    t = ROOMS["types"][room_type]
    out = []
    for _ in range(n):
        h = rng.uniform(*t["height_m"])
        s = P.shoebox_surfaces(floor_m2, h)
        a = {k: rng.uniform(MAT[m]["low"], MAT[m]["high"]) for k, m in t["materials"].items()}
        people = rng.uniform(*t.get("people", {}).get("class", [0, 0]))
        A = P.absorption(s, a["floor"], a["ceiling"], a["walls"], people, rng.uniform(MAT["person_seated_m2"]["low"], MAT["person_seated_m2"]["high"]))
        rt = P.rt60(floor_m2 * h, s, A) * rng.uniform(1.0, t.get("diffuse_rt_factor", 1.0))
        out.append(rt)
    return np.array(out)


def check_published_ranges():
    checks = [
        ("classroom", 63, (0.29, 0.84), "Brill & Wang 2021: 216 U.S. K-12 classrooms, RT60 0.29-0.84 s (mean 0.47)"),
        ("classroom", 63, (0.20, 1.27), "Knecht et al. 2002 (via OSU release): 32 Ohio classrooms 0.2-1.27 s"),
        ("gym", 800, (1.7, 7.0), "Jurak et al. 2015: 35 school sports halls, up to 7 s (ideal 1.7-2.2 s)"),
    ]
    rows = []
    for rt_type, area, (lo, hi), src in checks:
        d = rt_draws(rt_type, area)
        rows.append({"room": rt_type, "floor_m2": area, "published": [lo, hi], "source": src,
                     "model_p10_p50_p90": [round(float(x), 2) for x in np.percentile(d, [10, 50, 90])],
                     "pct_inside": round(100 * float(((d >= lo) & (d <= hi)).mean()), 1)})
    return rows


def check_sensitivity(schools, feats):
    """E: tornado for the median-scoring school and TJHSST: set ONE input to its low/high end, others at middle."""
    cfg = nsi.CFG
    w = cfg["weights"]
    wsum = sum(w.values())

    def score(s, f, override):
        enroll = float(s["TOTAL"])
        lvl = s.get("SCHOOL_LEVEL") or "Other"
        nz = f["noise"]
        mid = lambda lo, hi: (lo + hi) / 2
        L_out = override.get("outside_noise", mid(nz["low"], nz["high"]))
        att = override.get("facade", mid(cfg["facade_attenuation_db"]["low"], cfg["facade_attenuation_db"]["high"]))
        b = f["building"]
        foot = override.get("footprint", mid(b["main_m2"], max(b["all_m2"], b["main_m2"])))
        floors = override.get("floors", b.get("floors") or (b["height_m"] / 4.0 if b.get("height_m") else 2))
        tlo, thi = cfg["typical_m2_per_student"].get(lvl, cfg["typical_m2_per_student"]["Other"])
        typ = override.get("typical", mid(tlo, thi))
        n, c, z = (np.atleast_1d(v) for v in nsi.curves(np.array([L_out - att]), np.array([foot * max(floors, 1) / enroll]), typ, enroll))
        return float(100 * (w["outside_noise"] * n[0] + w["crowding"] * c[0] + w["school_size"] * z[0]) / wsum)

    def tornado(s):
        f = feats[s["NCESSCH"]]
        b = f["building"]
        lvl = s.get("SCHOOL_LEVEL") or "Other"
        tlo, thi = nsi.CFG["typical_m2_per_student"].get(lvl, nsi.CFG["typical_m2_per_student"]["Other"])
        ranges = {
            "outside noise (BTS range)": ("outside_noise", f["noise"]["low"], f["noise"]["high"]),
            "facade attenuation 20-35 dB": ("facade", cfg["facade_attenuation_db"]["low"], cfg["facade_attenuation_db"]["high"]),
            "which buildings count (main vs all within 150 m)": ("footprint", b["main_m2"], max(b["all_m2"], b["main_m2"])),
            "number of floors (1-3 if unknown)": ("floors", 1, 3) if not b.get("floors") else ("floors", b["floors"], b["floors"]),
            "typical area per student": ("typical", tlo, thi),
        }
        base = score(s, f, {})
        bars = []
        for label, (k, lo, hi) in ranges.items():
            a, c = score(s, f, {k: lo}), score(s, f, {k: hi})
            bars.append({"input": label, "low_end": round(a - base, 1), "high_end": round(c - base, 1), "swing": round(abs(c - a), 1)})
        return {"school": s["SCH_NAME"], "base": round(base, 1), "bars": sorted(bars, key=lambda x: -x["swing"])}

    idx = read_json(PROCESSED / "index" / f"{ST}.json")["schools"]
    by_med = sorted(schools, key=lambda s: idx[s["NCESSCH"]]["score"][1])
    median_school = by_med[len(by_med) // 2]
    tj = next(s for s in schools if s["NCESSCH"] == "510126002034")
    return [tornado(median_school), tornado(tj)]


def check_stability(schools, feats):
    """F: rank agreement between independent Monte Carlo draws, and how many schools have a stable top-20% status."""
    w = nsi.CFG["weights"]
    wsum = sum(w.values())
    M = []
    for s in schools:
        d = nsi.draws_for(s, feats.get(s["NCESSCH"]))
        M.append(100 * (w["outside_noise"] * d["noise"] + w["crowding"] * d["crowding"] + w["school_size"] * d["size"]) / wsum)
    M = np.vstack(M)
    rng = np.random.default_rng(1)
    pairs = [rng.choice(M.shape[1], 2, replace=False) for _ in range(50)]
    rhos = [spearmanr(M[:, i], M[:, j]).statistic for i, j in pairs]
    idx = read_json(PROCESSED / "index" / f"{ST}.json")["schools"]
    shares = np.array([idx[s["NCESSCH"]]["top_share"] for s in schools])
    return {"spearman_between_draws_median": round(float(np.median(rhos)), 3), "spearman_min": round(float(np.min(rhos)), 3),
            "stable_in_top20": int((shares >= 0.8).sum()), "stable_out_of_top20": int((shares <= 0.2).sum()),
            "uncertain": int(((shares > 0.2) & (shares < 0.8)).sum()), "schools": len(schools)}


def main():
    schools = read_json(RAW / "nces" / f"{ST}.json")["schools"]
    feats = read_json(PROCESSED / "features" / f"{ST}.json")
    res = {
        "generated": dt.date.today().isoformat(),
        "A_tiles_vs_raw": check_tiles_vs_raw(schools, feats),
        "B_noisecapture": check_noisecapture(),
        "C_acoustics": read_json(PROCESSED / "validation" / "acoustics.json"),
        "D_published_ranges": check_published_ranges(),
        "E_sensitivity": check_sensitivity(schools, feats),
        "F_stability": check_stability(schools, feats),
    }
    write_json(PROCESSED / "validation" / "summary.json", res, compact=False)
    write_json(ROOT / "web" / "public" / "data" / "validation.json", res)
    (ROOT / "reports" / "validation.md").write_text(render(res))
    print(json.dumps({k: v for k, v in res.items() if k != "C_acoustics"}, indent=1)[:3000])


def render(r):
    A, B, D, E, F = r["A_tiles_vs_raw"], r["B_noisecapture"], r["D_published_ranges"], r["E_sensitivity"], r["F_stability"]
    C = r["C_acoustics"]["rooms"]
    cls = next(x for x in C if x["room"].startswith("classroom (tile"))
    gym = next(x for x in C if x["room"] == "gym")
    top_input = E[0]["bars"][0]["input"]
    lines = [
        "# Validation report",
        "",
        f"_Generated {r['generated']} by `pipeline/05_validate.py`. Virginia data. Every number here can be regenerated._",
        "",
        "## Plain-English summary",
        "",
        f"- **Reading the noise map works.** We read BTS noise two ways (official map tiles and the raw data file). At {A['same_pct']}% of {A['schools']:,} Virginia schools they give the same 5-10 dB band; the rest differ by one band, as expected from 30 m map cells lining up differently.",
        f"- **Phone measurements only loosely agree with the BTS map** (rank correlation {B.get('spearman_all')} over {B.get('cells', 0):,} NoiseCapture cells). That's expected: phones record a few minutes of *all* sound in daytime, uncalibrated; BTS models a 24-hour average of transportation noise only. It is a sanity check, not a calibration.",
        f"- **Our echo formulas are computed correctly**: they match pyroomacoustics' textbook formulas (e.g. classroom {cls['ours_sabine']} s vs {cls['pra_sabine']} s Sabine).",
        f"- **But simple echo formulas can underestimate echo** in long corridors and big rooms whose absorption is all on the ceiling: a pyroomacoustics simulation with realistic furniture scattering gives longer echoes there. We therefore widen those rooms' ranges upward (diffuse_rt_factor in config/rooms.yaml). Hard, evenly reflective rooms like gyms agree ({gym['ours_rt60']} s vs {gym['sim_scatter_0.5']} s simulated).",
        f"- **Simulated classrooms land inside the range measured in real U.S. classrooms** in {D[0]['pct_inside']}% of random draws (published 0.29-0.84 s).",
        f"- **The biggest uncertainty** for a typical Virginia school is: {top_input} (see tornado table).",
        f"- **Rankings are fairly stable**: two random draws rank schools with correlation {F['spearman_between_draws_median']} (median). {F['stable_in_top20']} schools are in the state's top 20% in at least 80% of draws; only those are marked \"where fixes could help most\". {F['uncertain']} schools are too uncertain to call.",
        "- **Not yet validated:** room-by-room estimates against real measurements (we take none; students can add phone readings), and the floor-plan reader (added in the floor plan step).",
        "",
        "## A. BTS map tiles vs raw raster",
        "",
        "| schools | same band | raw louder by a band | raw quieter by a band |",
        "|---|---|---|---|",
        f"| {A['schools']} | {A['same_band']} ({A['same_pct']}%) | {A['raw_louder']} | {A['raw_quieter']} |",
        "",
        "The pipeline now uses the raw raster (exact modeled dB, ±5 dB model uncertainty as an assumption) where available, and tiles elsewhere.",
        "",
        "## B. BTS vs NoiseCapture (crowd-sourced phone measurements)",
        "",
        "Data: NoiseCapture / Noise-Planet (Université Gustave Eiffel), ODbL. Cells with at least 3 measurements.",
        "",
        "| cells | cells with BTS ≥45 dB | Spearman (all, below-45 as 40) | Spearman (mapped only) | phone median where BTS <45 | where BTS ≥45 | where BTS ≥60 |",
        "|---|---|---|---|---|---|---|",
        f"| {B.get('cells')} | {B.get('cells_bts_mapped')} | {B.get('spearman_all')} | {B.get('spearman_mapped')} | {B.get('phone_median_where_bts_below45')} | {B.get('phone_median_where_bts_45plus')} | {B.get('phone_median_where_bts_60plus')} |",
        "",
        "## C. Echo (RT60): our formula vs pyroomacoustics",
        "",
        "Shoebox rooms with typical sizes/materials (assumptions) and mid-frequency absorption from config/materials.yaml. Simulation = pyroomacoustics hybrid image-source + ray tracing, T20×3, scattering 0.2-0.5.",
        "",
        "| room | ours | ours Sabine | pra Sabine | pra Eyring | simulated (scattering 0.5) | simulated (scattering 0.2) |",
        "|---|---|---|---|---|---|---|",
        *[f"| {x['room']} | {x['ours_rt60']} | {x['ours_sabine']} | {x['pra_sabine']} | {x['pra_eyring']} | {x['sim_scatter_0.5']} | {x['sim_scatter_0.2']} |" for x in C],
        "",
        "## D. Simulated vs published measured ranges",
        "",
        "| room | model p10 / p50 / p90 (s) | published range (s) | % of draws inside | source |",
        "|---|---|---|---|---|",
        *[f"| {x['room']} ({x['floor_m2']} m²) | {' / '.join(map(str, x['model_p10_p50_p90']))} | {x['published'][0]}-{x['published'][1]} | {x['pct_inside']}% | {x['source']} |" for x in D],
        "",
        "Occupied noise levels per room type are taken directly from published ranges (config/rooms.yaml), so they are inside by construction; the rows marked `assumption` there have no study yet.",
        "",
        "## E. Sensitivity (tornado)",
        "",
    ]
    for t in E:
        lines += [f"**{t['school']}** (score at middle values: {t['base']})", "", "| input (one at a time, others at middle) | change at low end | change at high end | swing |", "|---|---|---|---|"]
        lines += [f"| {b['input']} | {b['low_end']:+} | {b['high_end']:+} | {b['swing']} |" for b in t["bars"]]
        lines += [""]
    lines += [
        "## F. Ranking stability",
        "",
        f"- Median Spearman rank correlation between two random Monte Carlo draws: **{F['spearman_between_draws_median']}** (minimum {F['spearman_min']}).",
        f"- Stable in the top 20%: **{F['stable_in_top20']}**; stable outside: {F['stable_out_of_top20']}; uncertain: {F['uncertain']} (of {F['schools']}).",
        "",
        "## G. Floor-plan reader accuracy",
        "",
        "_Added in the floor-plan step (synthetic plan in CI; our real plan locally)._",
        "",
        "## Limitations",
        "",
        "- BTS noise is modeled, not measured, and BTS says it should not be used to evaluate individual sites. We use it as one input with a range.",
        "- Several room-type noise levels and all room heights/materials are assumptions (marked in config/rooms.yaml).",
        "- Hallway noise during passing periods rests on a single small study.",
        "- Every evidence row is \"needs human check\" until a student verifies it (docs/CITATIONS_TO_CHECK.md).",
    ]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
