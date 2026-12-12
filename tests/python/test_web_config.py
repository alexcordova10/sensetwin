import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "pipeline"))
import gen_web_config  # noqa: E402


def test_web_acoustics_json_matches_yaml():
    current = json.loads(gen_web_config.OUT.read_text())
    assert current == json.loads(json.dumps(gen_web_config.build())), "run: python pipeline/gen_web_config.py"


def test_every_room_type_has_levels_for_all_periods():
    cfg = gen_web_config.build()
    for t, v in cfg["types"].items():
        assert set(v["level_dba"]) == {"class", "passing", "lunch"}, t
        for m in v["materials"].values():
            assert m in cfg["materials"], (t, m)


def test_web_evidence_json_matches_csv():
    current = json.loads(gen_web_config.EVIDENCE_OUT.read_text())
    assert current == gen_web_config.evidence(), "run: python pipeline/gen_web_config.py"
    assert all(r["verified"] == "needs human check" or r["verified"] for r in current)
