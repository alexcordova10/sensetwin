"""End-to-end CLI.
  python run.py PLAN.png --out outdir [--crop x0 y0 x1 y1] [--corrections corrections.json] [--claude]
Prints timing per step. Writes overlay.png (for the editor / Claude), twin.json, twin.html.
"""
import argparse, json, os, time
import segment, labels as L, corrections, network, export

ap = argparse.ArgumentParser()
ap.add_argument("plan"); ap.add_argument("--out", default="out")
ap.add_argument("--crop", nargs=4, type=int); ap.add_argument("--corrections")
ap.add_argument("--claude", action="store_true"); ap.add_argument("--kernel", type=int); ap.add_argument("--wall", type=int, default=150)
a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)
t = time.time(); T = lambda s: print(f"{s:<28}{time.time()-t:6.1f}s")
img = segment.load(a.plan, a.crop); img, flattened = segment.flatten_lighting(img)
lab, walls = segment.segment(img, kernel=a.kernel, wall_thresh=a.wall); T("1 find spaces")
regs = segment.regions(lab)
segment.overlay(img, lab, regs, f"{a.out}/overlay.png")
cv_path = f"{a.out}/plan_used.png"; __import__("cv2").imwrite(cv_path, img)
scale = L.estimate_scale(regs)
labs = L.claude_labels(cv_path, f"{a.out}/overlay.png", regs) if a.claude else L.guess_by_size(regs, scale)
T("2 labels" + (" (Claude)" if a.claude else " (size guess)"))
corr = json.load(open(a.corrections)) if a.corrections else {}
lab, labs = corrections.apply(lab, labs, corr)
corr_ids = L.corridor_shapes(lab, labs, scale); print(f"  {len(corr_ids)} long, narrow spaces treated as hallway")
hall_ids = {int(k) for k, v in labs.items() if v["type"] in ("hallway", "lobby")}
lab, grown = segment.extend_hallways(img, lab, hall_ids, kernel=a.kernel, wall_thresh=a.wall); print(f"  {grown} px of pinched-off hallway recovered")
skip = {int(k) for k, v in labs.items() if v["type"] in ("hallway", "lobby", "outdoor")}
lab = segment.fill_text_holes(lab, skip)
lab, nsl = segment.merge_slivers(lab, labs, scale); print(f"  {nsl} small slivers merged into their rooms")
lab, nsp = segment.split_by_faint_walls(img, lab, labs, scale); print(f"  {nsp} spaces split along faint walls")
labs = corrections.reapply_point_labels(lab, labs, corr); T("3 corrections + holes")
import numpy as _np; _np.save(f"{a.out}/lab.npy", lab); json.dump(labs, open(f"{a.out}/labels.json","w"))
net = network.build(lab, labs, scale); T("4 doors + routing grid")
export.pack(net, img, f"{a.out}/twin.json", f"{a.out}/plan.b64")
export.viewer(f"{a.out}/twin.json", f"{a.out}/plan.b64", os.path.join(os.path.dirname(__file__), "viewer/template.html"), f"{a.out}/twin.html")
T("5 export")
print(json.dumps(net["stats"], indent=1))
