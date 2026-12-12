"""Copy the cited acoustics inputs (config/rooms.yaml + config/materials.yaml) into the web app as JSON, so the
browser twin uses exactly the same evidence-based ranges as the Python model. Run after editing the YAML:
    python pipeline/gen_web_config.py
A test (tests/python/test_web_config.py) fails if the JSON is out of date."""
import csv
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "src" / "data" / "acoustics.json"
EVIDENCE_OUT = ROOT / "web" / "public" / "data" / "evidence.json"  # shown on the How it works page


def evidence() -> list[dict]:
    keep = ["id", "quantity", "value", "unit", "range_low", "range_high", "space_type", "metric", "source_title", "source_url", "notes", "confidence", "verified"]
    with open(ROOT / "data" / "evidence" / "evidence.csv", newline="") as f:
        return [{k: r[k] for k in keep} for r in csv.DictReader(f)]


def build() -> dict:
    rooms = yaml.safe_load(open(ROOT / "config" / "rooms.yaml"))
    mats = yaml.safe_load(open(ROOT / "config" / "materials.yaml"))
    periods = yaml.safe_load(open(ROOT / "config" / "periods.yaml"))
    fixes = yaml.safe_load(open(ROOT / "config" / "fixes.yaml"))["fixes"]
    return {"_note": "GENERATED from config/rooms.yaml + materials.yaml + periods.yaml + fixes.yaml by pipeline/gen_web_config.py. Do not edit.",
            "rt_reference_s": rooms["rt_reference_s"], "types": rooms["types"], "materials": mats, "bell_presets": periods, "fixes": fixes}


if __name__ == "__main__":
    OUT.write_text(json.dumps(build(), indent=1) + "\n")
    EVIDENCE_OUT.write_text(json.dumps(evidence(), separators=(",", ":")) + "\n")
    print("wrote", OUT, "and", EVIDENCE_OUT)
