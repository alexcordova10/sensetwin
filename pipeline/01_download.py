"""Step 1: download the list of public schools for each state from NCES (federal school records).

Keeps schools that are operating, have students enrolled, and are not fully virtual (a fully virtual
school has no building to estimate). Writes data/raw/nces/<STATE>.json. Already-downloaded states are skipped.

Run:  python pipeline/01_download.py VA        (one state)
      python pipeline/01_download.py ALL       (every state + DC)
"""
from __future__ import annotations

import json
import sys

from common import NCES_LAYER, NCES_YEAR, RAW, STATES, http_get, write_json

FIELDS = [
    "NCESSCH", "SCH_NAME", "LEA_NAME", "LEAID", "LCITY", "LSTATE", "LZIP", "NMCNTY", "SCHOOL_LEVEL", "GSLO", "GSHI",
    "TOTAL", "FTE", "STUTERATIO", "SY_STATUS_TEXT", "VIRTUAL", "CHARTER_TEXT", "ULOCALE", "LATCOD", "LONCOD",
]
OPEN_STATUSES = {"Open", "New", "Added", "Changed Boundary/Agency", "Reopened"}


def fetch_state(st: str) -> list[dict]:
    rows, offset = [], 0
    while True:
        raw = http_get(f"{NCES_LAYER}/query", {
            "where": f"LSTATE='{st}'", "outFields": ",".join(FIELDS), "returnGeometry": "false",
            "orderByFields": "NCESSCH", "resultOffset": offset, "resultRecordCount": 2000, "f": "json",
        })
        data = json.loads(raw)
        if "error" in data:
            raise RuntimeError(data["error"])
        batch = [f["attributes"] for f in data["features"]]
        rows += batch
        if not data.get("exceededTransferLimit") and len(batch) < 2000:
            return rows
        offset += len(batch)


def keep(r: dict) -> tuple[bool, str]:
    if r.get("SY_STATUS_TEXT") not in OPEN_STATUSES:
        return False, "not operating"
    if not r.get("TOTAL") or r["TOTAL"] <= 0:
        return False, "no enrollment reported"
    if (r.get("VIRTUAL") or "").startswith("Full"):
        return False, "fully virtual"
    if r.get("LATCOD") is None or r.get("LONCOD") is None:
        return False, "no location"
    return True, ""


def main(states: list[str]) -> None:
    for st in states:
        out = RAW / "nces" / f"{st}.json"
        if out.exists():
            print(f"{st}: already downloaded")
            continue
        rows = fetch_state(st)
        kept, dropped = [], {}
        for r in rows:
            ok, why = keep(r)
            if ok:
                kept.append(r)
            else:
                dropped[why] = dropped.get(why, 0) + 1
        write_json(out, {"source": f"NCES EDGE Public School Administrative Data {NCES_YEAR}", "layer": NCES_LAYER,
                         "total_records": len(rows), "dropped": dropped, "schools": kept})
        print(f"{st}: {len(kept)} schools kept of {len(rows)} ({dropped})")


if __name__ == "__main__":
    arg = (sys.argv[1] if len(sys.argv) > 1 else "VA").upper()
    main(STATES if arg == "ALL" else arg.split(","))
