"""The Python reference (floorplan_tool/) on the SYNTHETIC test plan: 24 spaces, 20 connected, and the library +
3 offices correctly unreachable (their only doors open into classrooms, and routes may never cut through rooms)."""
import json
import sys
from pathlib import Path

import numpy as np

FT = Path(__file__).resolve().parents[2] / "floorplan_tool"
sys.path.insert(0, str(FT))
import corrections, labels as L, network, segment  # noqa: E402


def run():
    img = segment.load(str(FT / "test_plan.png"), [0, 0, 1560, 1125])
    img, flattened = segment.flatten_lighting(img)
    lab, _ = segment.segment(img)
    regs = segment.regions(lab)
    scale = L.estimate_scale(regs)
    labs = L.guess_by_size(regs, scale)
    corr = json.load(open(FT / "test_corrections.json"))
    lab, labs = corrections.apply(lab, labs, corr)
    L.corridor_shapes(lab, labs, scale)
    hall = {int(k) for k, v in labs.items() if v["type"] in ("hallway", "lobby")}
    lab, _ = segment.extend_hallways(img, lab, hall)
    lab = segment.fill_text_holes(lab, {int(k) for k, v in labs.items() if v["type"] in ("hallway", "lobby", "outdoor")})
    lab, _ = segment.merge_slivers(lab, labs, scale)
    lab, _ = segment.split_by_faint_walls(img, lab, labs, scale)
    labs = corrections.reapply_point_labels(lab, labs, corr)
    return flattened, network.build(lab, labs, scale)


def test_synthetic_plan_reference_results():
    flattened, net = run()
    s = net["stats"]
    assert not flattened, "the clean synthetic plan must not trigger lighting flattening"
    assert s["spaces"] == 24
    assert s["connected"] == 20
    assert set(s["unconnected"]) >= {"Library"}
    assert len(s["unconnected"]) == 4  # library + 3 offices whose only doors open into classrooms
    names = {r["name"]: r for r in net["rooms"]}
    assert not names["Library"]["reachable"]
    assert names["Gym"]["reachable"] and names["Cafeteria"]["reachable"]


def test_routing_grid_is_any_pooled_half_resolution():
    _, net = run()
    assert net["f"] == 2 and net["grid"].shape == (1125 // 2, 1560 // 2)
    assert (net["grid"] > 0).sum() > 0
