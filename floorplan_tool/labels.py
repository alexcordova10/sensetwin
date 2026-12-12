"""Step 2: name and type each region.

Primary: Claude vision reads the numbered overlay and the original plan and returns, for each region id,
a name (only if a label is visible), a type, and suggestions (merge/split). Fallback: guess type from size.
NOTE: the Claude call is written against the Anthropic Python SDK but was NOT run in the test (no key).
Check current model names / tool-use format on docs.claude.com.
"""
import base64, json, os, cv2

TYPES = ["classroom","lab","office","hallway","lobby","cafeteria","gym","gym_small","auditorium",
         "library","restroom","stairs","storage","mechanical","outdoor","other","unknown"]

def guess_by_size(regs, m2_per_px, hallway_ids=()):
    out = {}
    for r in regs:
        m2 = r['area_px'] * m2_per_px
        if r['id'] in hallway_ids: t = "hallway"
        elif m2 < 40: t = "office"
        elif m2 < 300: t = "classroom"
        else: t = "unknown"
        out[str(r['id'])] = dict(name=f"{t.capitalize()} (#{r['id']})", type=t, labeled=False, confidence=0.3)
    return out

def estimate_scale(regs, classroom_m2=70.0):
    """Assumed scale: the median mid-sized region is a typical classroom (~70 m²). Replace with the real
    building footprint when available (georeferencing step)."""
    a = sorted(r['area_px'] for r in regs)
    mid = [x for x in a if a[len(a)//4] <= x <= a[3*len(a)//4]] or a
    return classroom_m2 / mid[len(mid)//2]

def claude_labels(plan_path, overlay_path, regs, model="claude-sonnet-5-5"):
    import anthropic                                   # pip install anthropic
    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    def b64(p):
        ok, buf = cv2.imencode(".png", cv2.imread(p)); return base64.b64encode(buf).decode()
    tool = {"name": "label_regions", "description": "Labels for numbered floor plan regions",
            "input_schema": {"type": "object", "properties": {"regions": {"type": "array", "items": {
                "type": "object", "properties": {
                    "id": {"type": "integer"}, "name": {"type": "string"},
                    "type": {"type": "string", "enum": TYPES},
                    "label_visible": {"type": "boolean"},
                    "confidence": {"type": "number"},
                    "merged_with_other_space": {"type": "boolean"},
                    "note": {"type": "string"}},
                "required": ["id", "type", "label_visible", "confidence"]}}},
                "required": ["regions"]}}
    ids = ", ".join(str(r['id']) for r in regs)
    msg = client.messages.create(
        model=model, max_tokens=8000, tools=[tool], tool_choice={"type": "tool", "name": "label_regions"},
        system=("You label regions of a school floor plan. Use only what is visible. If no label is visible, "
                "set label_visible=false and infer the type only from clear drawing cues (basketball court -> gym, "
                "long connected corridors -> hallway, open hatched areas -> outdoor); otherwise 'unknown'. "
                "Flag regions that clearly combine two spaces (e.g. a gym merged into a hallway). Never invent room numbers."),
        messages=[{"role": "user", "content": [
            {"type": "text", "text": "Image 1: original floor plan."},
            {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64(plan_path)}},
            {"type": "text", "text": f"Image 2: same plan with numbered regions. Label every region id: {ids}"},
            {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64(overlay_path)}}]}])
    data = next(b.input for b in msg.content if b.type == "tool_use")
    out = {}
    for r in data["regions"]:
        out[str(r["id"])] = dict(name=r.get("name") or f"{r['type']} (#{r['id']})", type=r["type"],
                                 labeled=bool(r.get("label_visible")), confidence=r.get("confidence", 0.5),
                                 note=r.get("note", ""), merged=r.get("merged_with_other_space", False))
    return out


def corridor_shapes(lab, labs, m2_per_px, max_width_m=4.0, min_aspect=3.0):
    """Lesson from the real map: printed hallway names and door lines cut pieces off a hallway, and those
    pieces were typed as rooms, so routes avoided them (10x detours). Any space that is NOT confirmed by a
    visible label/user and is long and narrow is treated as hallway."""
    import cv2, numpy as np
    m_per_px = m2_per_px ** 0.5
    changed = []
    from scipy import ndimage as _nd
    objs = _nd.find_objects(lab)
    for k, v in list(labs.items()):
        if v.get("labeled") or v.get("type") in ("hallway", "lobby", "outdoor"):
            continue
        sl = objs[int(k) - 1] if int(k) - 1 < len(objs) else None      # SPEED: work in the space's bounding box
        if sl is None: continue
        m = np.pad((lab[sl] == int(k)).astype(np.uint8), 1)
        if m.sum() < 30: continue
        cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        (cx, cy), (w, h), _ = cv2.minAreaRect(max(cs, key=cv2.contourArea))
        short, long_ = sorted([w, h])
        fill = m.sum() / max(w * h, 1)
        # thinness test that also works for L-shaped / branching hallways: the space is narrow everywhere
        # (95th-percentile half-width) and many widths long (area / width²).
        from scipy import ndimage as _ndi
        hw = np.percentile(_ndi.distance_transform_edt(m)[m.astype(bool)], 95) * m_per_px
        widths_long = (m.sum() * m2_per_px) / max((2 * hw) ** 2, 1e-6)
        thin_branchy = hw <= max_width_m / 2 + 0.3 and widths_long >= 5 and m.sum() * m2_per_px >= 10
        if short * m_per_px <= max_width_m and long_ / max(short, 1) >= min_aspect and fill > 0.5:
            labs[k] = dict(v, name=f"Hallway segment (#{k})", type="hallway", labeled=False, auto="corridor-shape")
            changed.append(int(k))
    return changed
