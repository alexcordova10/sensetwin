"""Step 6: write the files the website loads.

  web/public/data/schools.pmtiles       every school as a map point (one file, read in small pieces)
  web/public/data/search/<ST>.json      name search index per state (loaded when you search)
  web/public/data/detail/<ST>/<LEA>.json  full profile per school district (loaded when you open a school)
  web/public/data/states.json           per-state summary + data versions

Run: python pipeline/06_export_web.py
"""
from __future__ import annotations

import datetime as dt
import json
import shutil
import subprocess
from collections import defaultdict

import numpy as np

from common import BTS_YEAR, NCES_YEAR, OVERTURE_RELEASE, PROCESSED, RAW, STATES, WEB_DATA, read_json, write_json

LEVEL_CODE = {"Elementary": "E", "Middle": "M", "High": "H", "Prekindergarten": "P", "Other": "O"}


def main() -> None:
    points, states = [], {}
    for d in ("search", "detail"):
        shutil.rmtree(WEB_DATA / d, ignore_errors=True)

    for st in STATES:
        nces_path, idx_path = RAW / "nces" / f"{st}.json", PROCESSED / "index" / f"{st}.json"
        if not nces_path.exists() or not idx_path.exists():
            continue
        schools = read_json(nces_path)["schools"]
        idx = read_json(idx_path)["schools"]
        feats_path = PROCESSED / "features" / f"{st}.json"
        feats = read_json(feats_path) if feats_path.exists() else {}
        processed = any(not r["pending"] for r in idx.values())

        search, by_lea = [], defaultdict(dict)
        for s in schools:
            sid = s["NCESSCH"]
            r = idx[sid]
            lo, med, hi = r["score"]
            points.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [round(s["LONCOD"], 6), round(s["LATCOD"], 6)]},
                "properties": {"id": sid, "n": s["SCH_NAME"], "s": med, "lo": lo, "hi": hi, "l": LEVEL_CODE.get(s["SCHOOL_LEVEL"], "O"),
                               "p": int(r["pending"]), "f": int(r["fixes_help_most"]),
                               # median 0-1 parts of the score, so the map can re-weight them for a user's profile
                               "cn": round(r["components"]["outside_noise"][1], 2), "cc": round(r["components"]["crowding"][1], 2), "cs": round(r["components"]["school_size"][1], 2)},
            })
            search.append([sid, s["SCH_NAME"], s["LCITY"], s["LEA_NAME"], LEVEL_CODE.get(s["SCHOOL_LEVEL"], "O"), int(s["TOTAL"]),
                           round(s["LATCOD"], 5), round(s["LONCOD"], 5), lo, med, hi, int(r["pending"]),
                           round(r["components"]["outside_noise"][1], 2), round(r["components"]["crowding"][1], 2), round(r["components"]["school_size"][1], 2)])
            if processed:
                b = feats.get(sid, {}).get("building", {})
                by_lea[s["LEAID"]][sid] = {
                    "id": sid, "name": s["SCH_NAME"], "district": s["LEA_NAME"], "city": s["LCITY"], "county": s["NMCNTY"],
                    "state": st, "zip": s["LZIP"], "level": s["SCHOOL_LEVEL"], "grades": [s["GSLO"], s["GSHI"]],
                    "enrollment": int(s["TOTAL"]), "student_teacher_ratio": s["STUTERATIO"], "locale": s["ULOCALE"],
                    "lat": s["LATCOD"], "lon": s["LONCOD"],
                    "building": {k: b.get(k) for k in ("found", "main_m2", "all_m2", "n_buildings", "height_m", "floors", "main_class")} if b else None,
                    "footprint": json.loads(b["main_geom"]) if b.get("main_geom") else None,
                    **{k: r[k] for k in ("score", "components", "drivers", "inputs", "sources", "flags", "pending", "top_share", "fixes_help_most")},
                }
        write_json(WEB_DATA / "search" / f"{st}.json", search)
        for lea, d in by_lea.items():
            write_json(WEB_DATA / "detail" / st / f"{lea}.json", d)
        meds = np.array([idx[s["NCESSCH"]]["score"][1] for s in schools])
        states[st] = {"schools": len(schools), "processed": processed, "median": float(np.median(meds)),
                      "p10": float(np.percentile(meds, 10)), "p90": float(np.percentile(meds, 90)),
                      "fixes_help_most": sum(1 for r in idx.values() if r["fixes_help_most"])}

    write_json(WEB_DATA / "states.json", {
        "generated": dt.date.today().isoformat(),
        "sources": {"schools": f"NCES EDGE Public School Administrative Data {NCES_YEAR}",
                    "noise": f"BTS National Transportation Noise Map {BTS_YEAR}", "buildings": f"Overture Maps buildings {OVERTURE_RELEASE}"},
        "states": states,
    })

    geojson = PROCESSED / "schools.geojson"
    with open(geojson, "w") as f:
        json.dump({"type": "FeatureCollection", "features": points}, f, separators=(",", ":"))
    out = WEB_DATA / "schools.pmtiles"
    subprocess.run(["tippecanoe", "-o", str(out), "--force", "-l", "schools", "-Z", "3", "-z", "11", "-B", "7", "-r", "2",
                    "--drop-densest-as-needed", "--quiet", str(geojson)], check=True)
    print(f"exported {len(points)} schools in {len(states)} states; pmtiles {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
