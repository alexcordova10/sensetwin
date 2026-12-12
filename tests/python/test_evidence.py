"""Every evidence id referenced in config/ must exist in data/evidence/evidence.csv, and every row must stay
"needs human check" until a student verifies it (honesty rule)."""
import csv
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ROWS = list(csv.DictReader(open(ROOT / "data" / "evidence" / "evidence.csv")))
IDS = {r["id"] for r in ROWS}
COLUMNS = ["id", "quantity", "value", "unit", "range_low", "range_high", "space_type", "metric", "source_title", "source_url", "notes", "confidence", "verified"]


def test_columns_and_size():
    assert list(ROWS[0].keys()) == COLUMNS
    assert len(ROWS) >= 20
    assert len(IDS) == len(ROWS), "ids must be unique"


def test_every_row_has_a_source_and_status():
    for r in ROWS:
        assert r["source_title"].strip(), r["id"]
        assert r["verified"] in ("needs human check", "verified"), r["id"]
        assert r["confidence"] in ("high", "medium", "low"), r["id"]


def test_config_references_exist():
    refs = set()
    for f in ("rooms.yaml", "national.yaml"):
        text = (ROOT / "config" / f).read_text()
        refs |= set(re.findall(r"evidence: ([a-z0-9_]+)", text))
        for group in re.findall(r"Evidence rows?: ([^\n.]+)", text):
            for part in re.split(r",\s*", group):
                part = part.strip()
                m = re.match(r"([a-z0-9_]*)\{([a-z,]+)\}([a-z0-9_]*)", part)
                if m:
                    refs |= {m.group(1) + x + m.group(3) for x in m.group(2).split(",")}
                elif re.fullmatch(r"[a-z0-9_]+", part):
                    refs.add(part)
    missing = sorted(r for r in refs if r not in IDS)
    assert not missing, f"config cites evidence ids that don't exist: {missing}"
    assert len(refs) >= 10
