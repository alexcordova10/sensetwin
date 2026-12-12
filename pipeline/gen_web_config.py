"""Copy the cited acoustics inputs (config/rooms.yaml + config/materials.yaml) into the web app as JSON, so the
browser twin uses exactly the same evidence-based ranges as the Python model. Run after editing the YAML:
    python pipeline/gen_web_config.py
A test (tests/python/test_web_config.py) fails if the JSON is out of date."""
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "src" / "data" / "acoustics.json"


def build() -> dict:
    rooms = yaml.safe_load(open(ROOT / "config" / "rooms.yaml"))
    mats = yaml.safe_load(open(ROOT / "config" / "materials.yaml"))
    periods = yaml.safe_load(open(ROOT / "config" / "periods.yaml"))
    fixes = yaml.safe_load(open(ROOT / "config" / "fixes.yaml"))["fixes"]
    return {"_note": "GENERATED from config/rooms.yaml + materials.yaml + periods.yaml + fixes.yaml by pipeline/gen_web_config.py. Do not edit.",
            "rt_reference_s": rooms["rt_reference_s"], "types": rooms["types"], "materials": mats, "bell_presets": periods, "fixes": fixes}


if __name__ == "__main__":
    OUT.write_text(json.dumps(build(), indent=1) + "\n")
    print("wrote", OUT)
