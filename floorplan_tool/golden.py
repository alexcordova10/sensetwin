"""Write golden (reference) outputs of every pipeline stage for a plan, for the TypeScript port's parity tests.
  python golden.py test_plan.png --crop 0 0 1560 1125 --corrections test_corrections.json --out ../tests/fixtures/floorplan
For the private real plan, write to data/private/golden (never committed)."""
import argparse, gzip, json, os, time
import numpy as np, cv2
import segment, labels as L, corrections, network

ap = argparse.ArgumentParser()
ap.add_argument("plan"); ap.add_argument("--out", required=True); ap.add_argument("--crop", nargs=4, type=int)
ap.add_argument("--corrections"); ap.add_argument("--labels", help="labels.json from Claude (optional; else size guess)")
a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)

def save(name, arr):
    # mtime=0: deterministic files (no timestamp in the gzip header), so unchanged arrays give unchanged files
    with open(os.path.join(a.out, name + ".bin.gz"), "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0) as f:
        f.write(np.ascontiguousarray(arr).tobytes())

T = {}; t = time.time()
img = segment.load(a.plan, a.crop); img, flattened = segment.flatten_lighting(img); cv2.imwrite(os.path.join(a.out, "test_plan_used.png"), img)
lab, walls = segment.segment(img); T["segment"] = time.time() - t; save("lab1_segment", lab.astype(np.int32))
regs = segment.regions(lab); scale = L.estimate_scale(regs)
labs = json.load(open(a.labels)) if a.labels else L.guess_by_size(regs, scale)
corr = json.load(open(a.corrections)) if a.corrections else {}
lab, labs = corrections.apply(lab, labs, corr); save("lab2_corrections", lab.astype(np.int32))
corr_ids = L.corridor_shapes(lab, labs, scale)
hall_ids = {int(k) for k, v in labs.items() if v["type"] in ("hallway", "lobby")}
lab, grown = segment.extend_hallways(img, lab, hall_ids); save("lab3_extend", lab.astype(np.int32))
skip = {int(k) for k, v in labs.items() if v["type"] in ("hallway", "lobby", "outdoor")}
lab = segment.fill_text_holes(lab, skip); save("lab4_holes", lab.astype(np.int32))
lab, nsl = segment.merge_slivers(lab, labs, scale); save("lab5_slivers", lab.astype(np.int32))
lab, nsp = segment.split_by_faint_walls(img, lab, labs, scale); save("lab6_split", lab.astype(np.int32))
labs = corrections.reapply_point_labels(lab, labs, corr); T["repairs"] = time.time() - t - T["segment"]
t2 = time.time(); net = network.build(lab, labs, scale); T["network"] = time.time() - t2
save("grid", net["grid"]); save("width", net["width"]); save("disp", net["disp"])
json.dump({"shape": list(lab.shape), "grid_shape": [net["h"], net["w"]], "scale": scale, "corridor_ids": corr_ids, "grown": grown,
           "slivers": nsl, "splits": nsp, "labels": labs, "regions_stage1": regs, "stats": net["stats"], "doors": net["doors"],
           "rooms": net["rooms"], "timings_s": T}, open(os.path.join(a.out, "golden.json"), "w"), indent=1)
print(json.dumps(net["stats"]), {k: round(v, 2) for k, v in T.items()})
