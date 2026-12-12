"""Step 1: find enclosed spaces (rooms, hallways) in a floor plan image with classic computer vision.

Tested on a real school evacuation map (2000 px wide): 120 spaces found.
Lessons built in:
  - colored stickers/marks (e.g. clip art) are treated as background, not walls
  - door gaps are closed with a small dilation so each room is one region
  - printed text inside rooms leaves holes -> filled per room (not for hallways/courtyards)
"""
import cv2, numpy as np
from scipy import ndimage as ndi

def load(path, crop=None, target_width=None):
    img = cv2.imread(path)
    if img is None:
        raise FileNotFoundError(path)
    if crop:                                    # [x0, y0, x1, y1] e.g. to drop a legend
        x0, y0, x1, y1 = crop
        img = img[y0:y1, x0:x1]
    s = (target_width or img.shape[1]) / img.shape[1]
    if abs(s - 1) > 0.05:
        img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    return img

def flatten_lighting(img, min_spread=30):
    """Phone photos are often darker on one side (shadow). Divide out the paper's brightness so white is white
    everywhere; otherwise a shadowed wing reads as solid wall (on TJ floor 1 the whole right wing vanished).
    Background = max filter (removes dark lines/text) + box blur. Only applied when the paper brightness varies by
    more than `min_spread` gray levels (p95 - p5), so clean scans and the synthetic test plan are unchanged.
    Each color channel is scaled by the same factor, so colored stickers are still detected as colored."""
    H, W = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    k = max(15, int(round(W / 40)) | 1)
    bg = cv2.blur(cv2.dilate(gray, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))), (k * 3, k * 3))
    p5, p95 = np.percentile(bg, [5, 95])
    if p95 - p5 <= min_spread:
        return img, False
    f = 255.0 / np.maximum(bg.astype(np.float32), 1.0)
    out = np.clip(img.astype(np.float32) * f[..., None], 0, 255).astype(np.uint8)
    return out, True

def straighten(img, corners, out_w=2000):
    """Perspective-correct a photo. corners = 4 [x,y] points clicked by the user (TL, TR, BR, BL)."""
    src = np.float32(corners)
    w = out_w
    h = int(w * np.linalg.norm(src[3]-src[0]) / max(np.linalg.norm(src[1]-src[0]), 1))
    dst = np.float32([[0,0],[w,0],[w,h],[0,h]])
    return cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=(255,255,255))

def segment(img, wall_thresh=150, min_area=None, kernel=None, seal_div=40, seal_thresh=200):
    H, W = img.shape[:2]
    k = kernel or max(5, int(round(W / 175)) | 1)   # 9 px at 1560 px width (tuned on a real map)
    min_area = min_area or int((W/1560)**2 * 400)
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    colored = (hsv[...,1] > 80) & (hsv[...,2] > 80)          # stickers, highlights, colored arrows
    gray = gray.copy(); gray[colored] = 255
    walls = (gray < wall_thresh).astype(np.uint8)
    closed = cv2.dilate(walls, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    free = (closed == 0).astype(np.uint8)
    # Lesson from the real map: exterior doors drawn as gaps let the outdoors flood into hallways, and that
    # hallway was then thrown away as "outside" (causing 10x detours). Seal the outside with a much heavier
    # closing, flood-fill the outside from the border, and keep only free space inside the building.
    kh = max(15, int(round(W / seal_div)) | 1)                    # ~39 px at 1560 px (seal_div=40): closes double-door gaps
    # seal with FAINT walls too: some outside walls are drawn light gray (rooms 88/89 on the real map)
    faint = (gray < seal_thresh).astype(np.uint8)
    heavy = cv2.dilate(faint, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kh, kh)))
    ff = (heavy == 0).astype(np.uint8) * 255
    mask = np.zeros((H + 2, W + 2), np.uint8)
    for x, y in [(0, 0), (W-1, 0), (0, H-1), (W-1, H-1)]:
        if ff[y, x] == 255: cv2.floodFill(ff, mask, (x, y), 128)
    ko = 2 * (kh // 2) + 7                                        # kernel SIZE: grows back to the real wall line (radius kh/2 + 3)
    outside = cv2.dilate((ff == 128).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ko, ko))) > 0
    free[outside] = 0
    n, lab, stats, cent = cv2.connectedComponentsWithStats(free, 4)
    keep = []
    near_out = cv2.dilate(outside.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    for i in range(1, n):
        x, y, w, h, a = stats[i]
        if a and (near_out[y:y+h, x:x+w] & (lab[y:y+h, x:x+w] == i)).sum() > 0.3 * a:
            continue                                   # thin leftover strip just outside the building wall
        touches = x == 0 or y == 0 or x + w >= W - 1 or y + h >= H - 1
        if a < min_area or (touches and a > 20 * min_area * 2.5):   # tiny specks / the outside
            continue
        keep.append(i)
    lab = np.where(np.isin(lab, keep), lab, 0).astype(np.int32)
    return lab, walls

def fill_text_holes(lab, skip=()):
    """Fill holes left by printed labels inside rooms. Skip hallways/courtyards (they enclose whole room blocks)."""
    for rid in np.unique(lab):
        if rid == 0 or rid in skip:
            continue
        m = lab == rid
        ys, xs = np.nonzero(m)
        y0, y1, x0, x1 = ys.min(), ys.max()+1, xs.min(), xs.max()+1
        f = ndi.binary_fill_holes(m[y0:y1, x0:x1])
        sub = lab[y0:y1, x0:x1]
        add = f & (sub == 0)
        if add.sum() > 0.5 * m.sum(): continue          # that's not text: the region encloses other spaces
        sub[add] = rid
    return lab

def regions(lab):
    out = []
    for rid in np.unique(lab):
        if rid == 0: continue
        ys, xs = np.nonzero(lab == rid)
        out.append(dict(id=int(rid), area_px=int(len(xs)), cx=float(xs.mean()), cy=float(ys.mean()),
                        bbox=[int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())]))
    return out

def overlay(img, lab, regs, path):
    """Numbered, colored overlay. This is the image sent to Claude for labeling and shown in the editor."""
    ov = img.copy(); rng = np.random.default_rng(1)
    for r in regs:
        m = lab == r['id']
        ov[m] = (0.5*ov[m] + 0.5*rng.integers(60, 255, 3)).astype(np.uint8)
    for r in regs:
        p = (int(r['cx'])-10, int(r['cy'])+5)
        cv2.putText(ov, str(r['id']), p, cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0,0,0), 2)
        cv2.putText(ov, str(r['id']), p, cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255,255,255), 1)
    cv2.imwrite(path, ov)


def extend_hallways(img, lab, hall_ids, kernel=None, min_overlap=0.3, wall_thresh=150):
    """Lesson from the real map: narrow hallways (~12 px on a 1560 px map) get pinched shut by the
    door-closing step and silently dropped, forcing huge detours. Re-run with a smaller kernel and give
    back to the hallway any free space the normal pass lost (only where the normal pass found nothing)."""
    if not hall_ids: return lab, 0
    H, W = lab.shape
    k = kernel or max(5, int(round(W / 175)) | 1)
    lab2, _ = segment(img, kernel=max(3, k - 2), wall_thresh=wall_thresh)
    hall = np.isin(lab, list(hall_ids))
    keep = []
    for rid in np.unique(lab2[hall]):
        if rid == 0: continue
        m = lab2 == rid
        if (hall & m).sum() / m.sum() >= min_overlap: keep.append(rid)
    grow = np.isin(lab2, keep) & (lab == 0)
    # don't hand the halo just inside a room (e.g. around a gym floor) to the hallway
    rooms = (lab != 0) & ~hall
    near_room = ndi.distance_transform_edt(~rooms) <= 5
    grow &= ~near_room
    if not grow.any(): return lab, 0
    _, inds = ndi.distance_transform_edt(~hall, return_indices=True)
    lab = lab.copy()
    ys, xs = np.nonzero(grow)
    lab[ys, xs] = lab[inds[0][ys, xs], inds[1][ys, xs]]
    return lab, int(grow.sum())


def merge_slivers(lab, labs, m2_per_px, max_m2=500.0, keep_types=("hallway", "lobby")):
    """Unlabeled spaces enclosed by a single room (inside of a door-swing arc, court lines in a gym) belong to that room."""
    merged = 0
    objs = ndi.find_objects(lab)
    for rid in np.unique(lab):
        if rid == 0: continue
        info = labs.get(str(int(rid)), {})
        if info.get("labeled") or info.get("type") in keep_types: continue
        sl = objs[rid - 1] if rid - 1 < len(objs) else None
        if sl is None: continue
        # SPEED: work in the space's bounding box (+7 px), not the whole image
        y0, y1 = max(0, sl[0].start - 7), min(lab.shape[0], sl[0].stop + 7)
        x0, x1 = max(0, sl[1].start - 7), min(lab.shape[1], sl[1].stop + 7)
        win = lab[y0:y1, x0:x1]; m = win == rid
        if m.sum() * m2_per_px > max_m2: continue
        ring = ndi.binary_dilation(m, iterations=6) & ~m
        vals = win[ring]; others = [o for o in np.unique(vals) if o not in (0, rid)]
        # truly enclosed: most of the ring around it belongs to that one room
        if len(others) == 1 and (vals == others[0]).mean() > 0.5 and labs.get(str(int(others[0])), {}).get("type") not in keep_types:
            win[m] = others[0]; labs.pop(str(int(rid)), None); merged += 1
    return lab, merged


def split_by_faint_walls(img, lab, labs, m2_per_px, faint_thresh=200, min_part=0.2, min_m2=15.0):
    """Some walls are drawn light gray. Room segmentation uses dark walls only (light marks inside hallways
    would otherwise fragment them), so two rooms separated by a faint wall come out as one space. Split
    non-hallway spaces along faint walls when that gives big pieces (each >= 20% of the space)."""
    H, W = lab.shape
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    faint = (gray < faint_thresh).astype(np.uint8)
    k = max(3, int(round(W / 400)) | 1)
    faint = cv2.dilate(faint, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))).astype(bool)
    nxt = int(lab.max()) + 1; splits = 0
    objs = ndi.find_objects(lab)
    for rid in np.unique(lab):
        if rid == 0: continue
        info = labs.get(str(int(rid)), {})
        if info.get("type") in ("hallway", "lobby", "outdoor", "gym", "cafeteria", "auditorium"): continue
        sl = objs[rid - 1] if rid - 1 < len(objs) else None
        if sl is None: continue
        win = lab[sl]; m = win == rid                     # SPEED: bounding box only
        parts, n = ndi.label(m & ~faint[sl])
        if n < 2: continue
        sizes = ndi.sum(np.ones_like(parts), parts, index=np.arange(1, n+1))
        big = [i+1 for i, s in enumerate(sizes) if s >= min_part * m.sum() and s * m2_per_px >= min_m2]
        if len(big) < 2: continue
        # give every pixel of the space to the nearest big piece
        core = np.isin(parts, big)
        _, inds = ndi.distance_transform_edt(~core, return_indices=True)
        owner = parts[inds[0], inds[1]]
        if info.get("labeled"): labs[str(int(rid))] = dict(info, name=f"{info.get('name','Space')} (part 1)")
        for j, b in enumerate(big):
            if j == 0: continue
            sel = m & (owner == b)
            win[sel] = nxt
            labs[str(nxt)] = dict(info, name=f"{info.get('name','Space')} (part {j+1})" if info.get("labeled") else f"{info.get('type','space').capitalize()} (#{nxt})", labeled=False)
            nxt += 1
        splits += 1
    return lab, splits
