"""Step 4: doorways + routing grid.

Lesson from the real test: evacuation maps draw doors as swing arcs, not gaps, so every room looks sealed.
We infer one doorway per room: the shortest connection (<= ~1.3% of image width) from the room to the
hallway network, added iteratively so rooms reached through other spaces also connect.
Result on the real map: 104 doorways inferred, 105 of 113 indoor spaces connected.
"""
import cv2, numpy as np
from scipy import ndimage as ndi

NONWALK = {"outdoor", "mechanical", "unknown", "storage"}
HALL = {"hallway", "lobby"}

def build(lab, labels, m2_per_px, grid_factor=2, bridge_px=None):
    H, W = lab.shape
    rooms, idx = [], {}
    objs = ndi.find_objects(lab)                       # SPEED: per-space bounding boxes
    for rid in np.unique(lab):
        if rid == 0: continue
        info = labels.get(str(int(rid)), dict(name=f"Space #{rid}", type="unknown", labeled=False))
        sl = objs[rid - 1]
        m = (lab[sl] == rid)
        a = int(m.sum())
        if a < 50: continue
        ys, xs = np.nonzero(m); ys = ys + sl[0].start; xs = xs + sl[1].start
        cs, _ = cv2.findContours(m.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE,
                                 offset=(sl[1].start, sl[0].start))
        idx[int(rid)] = len(rooms) + 1
        # simplified outline in image pixels (for georeferencing and the 3D view)
        big = max(cs, key=cv2.contourArea) if cs else None
        poly = cv2.approxPolyDP(big, max(1.5, W/800), True)[:, 0, :].tolist() if big is not None else []
        rooms.append(dict(id=int(rid), i=len(rooms)+1, name=info["name"], type=info["type"], polygon=poly,
                          labeled=bool(info.get("labeled")), area_m2=round(a*m2_per_px, 1),
                          perim_m=round(sum(cv2.arcLength(c, True) for c in cs)*np.sqrt(m2_per_px), 1),
                          cx=float(xs.mean()), cy=float(ys.mean())))
    lut = np.zeros(int(lab.max()) + 1, dtype=lab.dtype)    # SPEED: one lookup instead of one pass per room
    for rid, i in idx.items(): lut[rid] = i
    comp = lut[lab]
    walk_ids = [r['id'] for r in rooms if r['type'] not in NONWALK]
    hall_ids = [r['id'] for r in rooms if r['type'] in HALL]
    if not hall_ids:
        raise ValueError("No hallway region labeled; label at least one hallway before building the network.")
    seed = max(hall_ids, key=lambda h: (lab == h).sum())
    network = lab == seed
    maxd = W / 77                                         # ~26 px at 2000 px width
    remaining = set(walk_ids) - set(hall_ids)
    doors = []
    from skimage.graph import MCP_Geometric
    rooms_px = (lab != 0) & ~np.isin(lab, hall_ids)
    door_w = max(1, int(W / 800))
    def link(mask_from, target, limit):
        """Doorway = shortest path from mask_from to target that crosses only walls/unlabeled pixels,
        never another room (routes must never cut through classrooms, labs or gyms)."""
        # SPEED: work only in a window around the room (padded by the search limit). A full-image distance
        # map per room made this step ~15 s on a real map; the window gives identical results.
        ys, xs = np.nonzero(mask_from)
        pad = int(limit) + 2
        y0, y1 = max(0, ys.min()-pad), min(H, ys.max()+pad+1); x0, x1 = max(0, xs.min()-pad), min(W, xs.max()+pad+1)
        sub_from = mask_from[y0:y1, x0:x1]; sub_t = target[y0:y1, x0:x1]
        if not sub_t.any(): return False
        dwin = cv2.distanceTransform((~sub_t).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
        if dwin[sub_from].min() > limit: return False
        allowed = ~rooms_px[y0:y1, x0:x1] | sub_from | sub_t
        if not sub_t.any(): return False
        cost = np.where(allowed, 1.0, np.inf)
        mcp = MCP_Geometric(cost)
        starts = list(zip(*np.nonzero(sub_from & (ndi.binary_dilation(~sub_from)))))
        ends = list(zip(*np.nonzero(sub_t)))
        costs, _ = mcp.find_costs(starts, ends, find_all_ends=False)
        cand = np.where(sub_t, costs, np.inf)
        if not np.isfinite(cand).any(): return False
        ey, ex = np.unravel_index(np.argmin(cand), cand.shape)
        path = mcp.traceback((ey, ex))
        line = np.zeros((H, W), np.uint8)
        for py, px in path: cv2.circle(line, (int(x0+px), int(y0+py)), door_w, 1, -1)
        lb = line.astype(bool) & (~rooms_px | mask_from | target)
        nonlocal_net[0] |= mask_from | lb
        mid = path[len(path)//2]; doors.append([int(x0+mid[1]), int(y0+mid[0])])
        return True
    hall0 = np.isin(lab, hall_ids)
    # Doors drawn ACROSS hallways (fire doors) are thin lines that cut a hallway in two: bridge them with a
    # morphological closing of the hallway mask (only over wall/unlabeled pixels).
    kc = bridge_px or max(7, int(round(W / 110)) | 1)
    closed = cv2.morphologyEx(hall0.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kc, kc))).astype(bool)
    bridges = closed & ~hall0 & (lab == 0)
    nonlocal_net = [hall0 | bridges]
    hall_mask = nonlocal_net[0].copy()
    # Pass 1: each room gets a doorway to the nearest hallway piece (path may bend around other rooms).
    for rid in sorted(remaining):
        link(lab == rid, hall_mask, maxd * 2)
    # Pass 2: the HALLWAY network (hallways + bridges + doorway paths, never rooms) must be one piece, because
    # routes may not cut through rooms. Join hallway pieces to the main one; rooms hang off it at their doors.
    eight = np.ones((3, 3), bool)
    for _ in range(60):
        net = nonlocal_net[0]
        hn = net & ~rooms_px
        comps, n = ndi.label(hn, structure=eight)
        seed_lbl = comps[(lab == seed) & hn]
        main = comps == np.bincount(seed_lbl[seed_lbl > 0]).argmax()
        sizes = ndi.sum(np.ones_like(comps), comps, index=np.arange(1, n+1))
        cands = [comps == c for c in range(1, n+1) if sizes[c-1] >= 20 and not (comps == c)[main].any()]
        cands += [lab == r for r in remaining if not net[lab == r].any()]
        if not cands: break
        dist = cv2.distanceTransform((~main).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)   # exact, ~10x faster
        cands.sort(key=lambda m: dist[m].min())
        if not any(link(c, main, maxd * 2) for c in cands[:6]): break
    # Pass 3: rooms still without a door. On real maps, hallways beside some rooms are drawn so densely
    # (lockers, stairs, symbols) that no open floor is detected there. Search farther for a path to the
    # hallway network that crosses only drawn-over/unlabeled pixels, never another room.
    long_doors = []
    hn_main = lambda: nonlocal_net[0] & ~rooms_px
    def main_component():
        comps, _n = ndi.label(nonlocal_net[0], structure=np.ones((3, 3), bool))
        sl = comps[(lab == seed) & nonlocal_net[0]]
        return comps, comps == np.bincount(sl[sl > 0]).argmax()
    for _ in range(4):                                   # repeat: a new door path can bring the next room in range
        added = False
        comps, main_full = main_component()
        for rid in sorted(remaining):
            m = lab == rid
            if main_full[m].any(): continue              # already reachable from the main hallway
            # the room plus whatever small piece of network it's already attached to (e.g. a vestibule)
            piece = m.copy()
            ids = np.unique(comps[m & nonlocal_net[0]]); ids = ids[ids > 0]
            if len(ids): piece |= np.isin(comps, ids)
            if link(piece, hn_main() & main_full, maxd * 6):
                long_doors.append(labels.get(str(int(rid)), {}).get("name", str(rid))); added = True
                comps, main_full = main_component()
        if not added: break
    # Pass 4: staff rooms reachable only through the library (or a staff office): allow a door into it.
    via_types = {"library", "office", "other"}
    via_ids = [r['id'] for r in rooms if r['type'] in via_types]
    for rid in sorted(remaining):
        if nonlocal_net[0][lab == rid].any(): continue
        tgt = nonlocal_net[0] & np.isin(lab, via_ids)
        if tgt.any(): link(lab == rid, tgt, maxd * 6)
    network = nonlocal_net[0]
    remaining -= set(np.unique(lab[network]).tolist())
    comps, _n = ndi.label(network)
    network = comps == comps[lab == seed][0]
    f = grid_factor; h2, w2 = H//f, W//f
    pool = lambda a: a[:h2*f, :w2*f].reshape(h2, f, w2, f)
    # any-pooling: a 2x2 cell is walkable if any pixel is (majority pooling cut thin hallway links and
    # dropped whole corridor pieces, causing huge detours on the real map)
    walk2 = pool(network).any(axis=(1, 3))
    disp = pool(comp)[:, 0, :, 0].astype(np.uint16)
    grid = np.where(walk2, disp, 0).astype(np.uint16)
    grid[walk2 & (grid == 0)] = 65535                    # doorway cells
    n, cc = cv2.connectedComponents(walk2.astype(np.uint8), connectivity=4)
    sizes = np.bincount(cc.ravel())[1:]; big = 1 + int(np.argmax(sizes))
    grid[cc != big] = 0
    reach = set(np.unique(disp[cc == big]).tolist())
    # "Reachable" must match the routing rule: from the main hallway network without cutting through rooms,
    # except staff rooms that open only into the library / a staff office.
    hall_only = network & ~rooms_px
    hc, _n = ndi.label(hall_only, structure=np.ones((3, 3), bool))
    sl = hc[(lab == seed) & hall_only]; main_h = hc == np.bincount(sl[sl > 0]).argmax()
    near_main = ndi.binary_dilation(main_h, iterations=3)
    ok = {r['id'] for r in rooms if near_main[lab == r['id']].any()}
    via = {r['id'] for r in rooms if r['type'] in ("library", "office", "other") and r['id'] in ok}
    for v in via:
        ring = ndi.binary_dilation(network & (lab == v), iterations=4)
        ok |= {int(x) for x in np.unique(lab[ring & network]) if x}
    for r in rooms: r['reachable'] = (r['i'] in reach) and r['type'] not in NONWALK and r['id'] in ok
    width = np.clip(cv2.distanceTransform(walk2.astype(np.uint8), cv2.DIST_L2, 3), 0, 255).astype(np.uint8)
    stats = dict(bridged_px=int(bridges.sum()), long_doors=long_doors, spaces=len(rooms), labeled=sum(r['labeled'] for r in rooms), doors=len(doors),
                 walkable=len([r for r in rooms if r['type'] not in NONWALK]),
                 connected=sum(r['reachable'] for r in rooms),
                 unconnected=[r['name'] for r in rooms if r['type'] not in NONWALK and not r['reachable']])
    return dict(rooms=rooms, doors=doors, grid=grid, disp=disp, width=width, w=int(w2), h=int(h2), f=f,
                scale=m2_per_px, stats=stats)
