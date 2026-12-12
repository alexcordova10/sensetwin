"""Step 3: apply human corrections from the editor (in the real app these come from the UI).

corrections.json example:
{
  "carve":  [{"from_at": [250, 500], "box": [200,400,400,600], "name": "Gym", "type": "gym"}],
  "merge":  [[12, 13]],
  "labels": {"7": {"name": "Cafeteria", "type": "cafeteria"}},
  "delete": [9],
  "labels_at": [{"x": 1400, "y": 900, "name": "Cafeteria", "type": "cafeteria"}],
  "delete_at": [[300, 120]]
}
Region ids change whenever segmentation settings change, so tests and saved edits should use the *_at
forms (a point inside the space) instead of ids.
In the test on a real school map, 3 carves were needed (gym, lobby and wrestling room merged into hallways).
"""
import numpy as np

def apply(lab, labels, corr):
    lab = lab.copy(); labels = dict(labels)
    nxt = int(lab.max()) + 1
    at = lambda x, y: int(lab[int(y), int(x)])
    for c in corr.get("carve", []):
        if "from_at" in c: c = dict(c, **{"from": at(*c["from_at"])})
        x0, y0, x1, y1 = c["box"]
        sub = lab[y0:y1, x0:x1]; sub[sub == c["from"]] = nxt
        labels[str(nxt)] = dict(name=c["name"], type=c["type"], labeled=True, confidence=1.0)
        nxt += 1
    for a, b in corr.get("merge", []):
        lab[lab == b] = a; labels.pop(str(b), None)
    for rid in corr.get("delete", []):
        lab[lab == rid] = 0; labels.pop(str(rid), None)
    for x, y in corr.get("delete_at", []):
        rid = at(x, y)
        if rid: lab[lab == rid] = 0; labels.pop(str(rid), None)
    for v in corr.get("labels_at", []):
        rid = at(v["x"], v["y"])
        if rid: labels[str(rid)] = dict(name=v["name"], type=v["type"], labeled=True, confidence=1.0)
    for k, v in corr.get("labels", {}).items():
        labels[str(k)] = dict(labels.get(str(k), {}), **v, labeled=True, confidence=1.0)
    return lab, labels


def reapply_point_labels(lab, labels, corr):
    """Point labels are re-applied after spaces are split (a split can create the space a point names)."""
    for v in corr.get("labels_at", []):
        rid = int(lab[int(v["y"]), int(v["x"])])
        if rid: labels[str(rid)] = dict(labels.get(str(rid), {}), name=v["name"], type=v["type"], labeled=True, confidence=1.0)
    return labels
