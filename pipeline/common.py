"""Shared paths, constants and small helpers for the national data pipeline.

Plain-language summary: the pipeline turns free public datasets into one estimate per school.
  01_download.py         list of every public school (NCES)
  02_school_features.py  outside noise at each school (BTS noise map) + building size (Overture Maps)
  04_national_index.py   Sensory Load 0-100 with a Monte Carlo range
  06_export_web.py       map tiles (PMTiles) + small per-district JSON files for the website
  run_all.py             runs the steps state by state; skips finished states; logs failures
"""
from __future__ import annotations

import json
import os
import ssl
import time
import urllib.parse
import urllib.request
from pathlib import Path

import certifi

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"            # gitignored downloads and caches
PROCESSED = ROOT / "data" / "processed"  # gitignored intermediate results
WEB_DATA = ROOT / "web" / "public" / "data"
CONFIG = ROOT / "config"
for p in (RAW, PROCESSED, WEB_DATA):
    p.mkdir(parents=True, exist_ok=True)

STATES = [
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY",
    "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH",
    "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]

# NCES EDGE "Public School Administrative Data 2024-25" (school year 2024-25, latest available Dec 2026).
NCES_LAYER = "https://nces.ed.gov/opengis/rest/services/K12_School_Locations/EDGE_ADMINDATA_PUBLICSCH_2425/MapServer/1"
NCES_YEAR = "2024-25"

# BTS National Transportation Noise Map 2022 (24-h LAeq; aviation + rail + road combined), public domain.
# Served by BTS as cached map tiles; the 7 colors are the official legend classes (checked against the
# legend of the DOT-hosted service, see 02_school_features.py).
BTS_TILES = "https://tiles.arcgis.com/tiles/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_Noise_2022_CONUS_aviation_rail_road/MapServer/tile"
BTS_YEAR = "2022 (aviation/rail 2022, road 2023; released May 2026)"

OVERTURE_RELEASE = "2026-11-18.0"

_ctx = ssl.create_default_context(cafile=certifi.where())


def http_get(url: str, params: dict | None = None, retries: int = 4, timeout: int = 60) -> bytes:
    """GET with retries and a polite pause between attempts."""
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "SenseTwin student research pipeline (contact via GitHub)"})
            with urllib.request.urlopen(req, timeout=timeout, context=_ctx) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            last = e
        except Exception as e:  # network hiccup: wait and retry
            last = e
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"GET failed after {retries} tries: {url[:120]} ({last})")


def write_json(path: Path, data, compact: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w") as f:
        json.dump(data, f, separators=(",", ":") if compact else None, indent=None if compact else 1)
    os.replace(tmp, path)  # atomic: a crash never leaves a half-written file


def read_json(path: Path):
    with open(path) as f:
        return json.load(f)
