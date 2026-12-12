# floorplan_tool: floor plan photo → sensory digital twin

Reference implementation, tested on a real school evacuation map (first floor) and on a synthetic plan.
The SenseTwin app must use this pipeline for its Floor Plan Reader. In the web app, port it to TypeScript +
OpenCV.js so it runs **in the browser** (floor plans never leave the user's device except the one
labeling call to Claude).

## Pipeline

| Step | File | What it does | Time (real map, laptop) |
|---|---|---|---|
| 0 | `segment.straighten` | Perspective-correct a phone photo from 4 clicked corners | instant |
| 1 | `segment.py` | Walls = dark pixels (colored stickers ignored) → close door gaps with a small dilation → connected components = spaces | ~0.1 s |
| 2 | `labels.py` | Claude vision gets the plan + a **numbered overlay** and returns name/type/flags per region id (tool-use JSON schema). Fallback: type from size | ~30–60 s with Claude (estimate) |
| 3 | `corrections.py` | Apply editor fixes: carve a merged space, merge, delete, relabel. Use point-based (`*_at`) edits | instant |
| 3b | `segment.fill_text_holes` | Fill holes left by printed labels inside rooms (not hallways/courtyards) | ~0.5 s |
| 4 | `network.py` | **Infer doorways** (maps draw door swings, not gaps), connect every room to the hallway network, build the routing grid + hallway width map | ~1 s synthetic, ~10 s real map (optimize in the JS port by working in a window around each room) |
| 4b | `network.py` | Simplified room outlines (`polygon`, image px) for georeferencing and the 3D view | instant |
| 5 | `export.py` + `viewer/template.html` | Pack to ~80–100 KB JSON and render the twin viewer | instant |

`viewer/template.html` is the reference twin UI: Sabine echo model, typical noise/occupancy by room type and
period, hallway noise leaking from loud rooms (geodesic distance), crowding from a foot-traffic simulation
(shortest paths between classrooms for passing periods, classrooms → cafeteria for lunch, spread across the
corridor width) and hallway width, sensory
profile weights, calm route vs. shortest route (Dijkstra on the grid), quiet spots, and live fixes.

Route controls (must be kept in the app): searchable From / Stop at / To boxes (or click the map), Swap and
Clear, a shortest ↔ calmest priority slider, and "avoid going near" chips (cafeteria, gyms, mechanical,
lobbies), plus a "route changed" note that explains why. Routes prefer hallways and doorways; passing through another room is allowed only when there is
no other way (high cost).

## Results so far

- Real school map, first floor: 120 spaces found, 56 labels applied, **3 manual fixes** (gym, lobby and wrestling
  room merged into hallways), 104 doorways inferred, **105 of 113** indoor spaces connected. Misses: auditorium
  seating (seat rows read as walls), a few rooms with no inferable door, some classroom pairs merged.
- Synthetic plan (`make_test_plan.py`): 24 spaces, 20 connected. The library and 3 offices are correctly
  unreachable: their only doors open into classrooms, and routes may never cut through classrooms.

## Run

```
pip install opencv-python-headless numpy scipy anthropic
python make_test_plan.py
python run.py test_plan.png --out test_out --crop 0 0 1560 1125 --corrections test_corrections.json
# with Claude labeling (needs ANTHROPIC_API_KEY):
python run.py test_plan.png --out test_out --crop 0 0 1560 1125 --claude
```

## Rules

- **Never commit a real floor plan, overlay, corrections file or twin JSON.** Tests use the synthetic plan only.
- Tuned parameters (scale with image width): wall threshold 150, door-closing kernel ≈ width/175 (9 px at
  1560 px), max inferred-door length ≈ width/77, routing grid = image/2.
- Region ids change when parameters change: save edits as points (`labels_at`, `delete_at`, `carve.from_at`).
- `labels.claude_labels` has not been run against the live API yet; verify model name and tool-use format on docs.claude.com.
- All acoustic/occupancy values in the viewer are assumptions by room type; the app must replace them with the
  cited evidence table.

## Making routes respond to settings (lessons learned)

The first version barely changed routes: crowding was nearly uniform and capped, so every hallway scored the
same. Fixes now in the viewer: smooth (uncapped) score curves, the foot-traffic simulation spread across
corridor width, and stronger sound leakage near open doors. On the real map, the route 6 JUMP → Rooms 58/56
now switches between two corridors ~55 m apart depending on time of day, profile, and the priority slider.
Test this kind of change in CI: pick a pair and assert the route differs between passing period and class time.

## 3D view (for the app)

Each room has a `polygon` (image pixels). After georeferencing (3 point pairs → affine transform), convert the
polygons to GeoJSON and render them in MapLibre with a `fill-extrusion` layer: height = ceiling height for the
room type (stack floors with `fill-extrusion-base` = floor index × floor height), color = sensory load. Draw
routes as a line layer at the floor's height. This gives a 3D digital twin with no extra modeling.

## Spots, schedules and sound readings (in the viewer)

- **Add spots** mode: quiet spots, loud spots (calm routes steer around them at that time), locker, notes.
- **My day**: list classes in order → a calm route for every passing period (lunch if the destination is the
  cafeteria), high-load %, a "leave 2–3 min early" comparison, and the nearest quiet spot to each class.
- **Sound readings**: upload or record 10–30 s in a room or hallway. Analyzed in the browser (Web Audio):
  level in dBFS + a per-phone calibration offset (default 100 dB, uncalibrated), loudest moments (L10), and for
  a clap test the echo time via Schroeder backward integration (T20 × 3). Readings replace the estimate for
  that room and period (hallway readings blend within 10 m). Audio is discarded; only numbers are kept.
- All of this is stored only in the user's browser (localStorage), never uploaded.
- Tested: a synthetic clap with a known 1.2 s decay measured 1.20 s; a loud spot placed on the calm route
  made the route switch corridors; data survived a page reload.

### Second round (measured on the real map, 152 long trips)
- Honest finding: most trips have only **one sensible path** in a real building, so time of day or profile can
  only change ~20% of routes. Don't fake it.
- Bug to avoid: ranking hallway cells by score with ties broken by array order made routes "change" for no
  real reason (spatial artifact). Use percentile *scaling* (5th–95th) per factor instead of ranks.
- Routing score per hallway cell = profile-weighted mix of noise, echo and crowding, each scaled 0–1 against the
  building right now. Echo varies with hallway width (wide commons/atria are echoey, narrow halls are crowded),
  so different profiles prefer different hallways.
- Always give users real choices: **"Other ways to go"** (up to 2 alternatives found by discouraging cells near
  routes already found; dropped if >65% overlap or >1.8× longer) and **click a hallway to block it** (applies to
  every route, including the shortest). Tested on 3 user-picked trips: blocking always produced a new route.
- Show the **previous route** faintly and a "Route changed" note naming the reason (blocked hallway, profile,
  time of day, priority slider), or "No other reasonable way for this trip" when that's the truth.

### Third round: inefficient routes (measured on ~700 room pairs)
Shortest routes were often 3–10× the straight-line distance (e.g. two rooms across one hallway: 332 m).
Causes and fixes, all now in the code:
1. **Exterior doors drawn as gaps** let the outdoors flood a hallway, which was then discarded as "outside".
   `segment.segment` now seals the outside with a heavy closing + border flood fill.
2. **Narrow hallways (~12 px) pinched shut** by the door-closing step and dropped. `segment.extend_hallways`
   re-runs with a smaller kernel and returns lost free space to the hallway (never the halo inside rooms).
3. **Hallway pieces split off by printed names/door lines were typed as rooms.** `labels.corridor_shapes`
   types unlabeled long, narrow spaces as hallway.
4. **Doors drawn across hallways** (thin lines) cut corridors: `network.build` bridges them with a closing.
5. Routing grid uses any-pooling so thin links survive downsampling.
Result: 387 → 417 went from 332 m to 59 m; trips > 2.2× straight-line dropped from 158 to 56 of ~700, and
the remaining ones have a courtyard or solid wall in between. Keep `detour test`: median shortest/straight
≤ 1.5 and no pair of rooms on the same hallway > 2×.
6. **Calm routes are capped** at +35% (+15 m) over the shortest route (`calmRoute` relaxes the calm priority
   until it fits); alternatives are dropped if > 1.5× the main route + 20 m. Tested: 0 of 345 trips over the cap.
7. Cutting through a room (gym, classroom) costs 30× a hallway step: last resort only.

### Fourth round: never cut through classrooms or gyms
Rule: routes use only hallways, lobbies and doorways (plus the start and end rooms). Classrooms, labs, gyms,
the library, cafeteria and auditorium are never passed through. Last resort for suite rooms only: a small
office/entry space, with a visible note.
What that required in `network.py`:
- Doorways are shortest paths (skimage `MCP_Geometric`) that cross only walls/unlabeled pixels, never
  another room; a straight doorway line that would cross a room is rejected.
- The **hallway network itself** (hallways + bridges + doorway paths, excluding rooms) must be one piece;
  pieces are joined hallway-to-hallway. Before this, hallways were linked to each other *through rooms*,
  so banning cut-throughs split the floor in two (78 of 705 trips had no route).
- Spaces enclosed by one room (door-swing arcs, gym court lines) merge into that room (`merge_slivers`);
  the strip just outside the building wall is dropped; hole filling refuses to swallow other spaces.
- The traffic simulation also never walks through rooms.
- Blocking a hallway blocks its full local width (people could squeeze past a dot in a wide hall).
Audit on the real map: 705 of 705 trips route through hallways only, 0 cut-throughs, 0 failures; calm routes
≤ +35% over shortest; blocking the middle of a route changed it in 3 of 3 user-picked trips.

### Fifth round: rooms that looked unreachable but open onto hallways
Rooms 134/135, the Dome and the Planetarium do open onto hallways, but those hallways are drawn so densely
(lockers, stairs, symbols) that no open floor was detected. `network.build` pass 3 now searches farther
(~6× the normal doorway length) for a path to the hallway network that crosses only drawn-over/unlabeled
pixels, never another room, repeating so one new door can bring the next room in range. These are listed in
`stats.long_doors` and the viewer tags them "doorway guessed". Pass 4 lets staff rooms that open only into the
library (or a staff office) connect through it; routes may pass through the library/staff offices as a last
resort, never through classrooms, labs, gyms, cafeteria or auditorium.
Don't "fix" this by calling thin or branchy spaces hallways: that relabeled 33 spaces, including real classrooms.
Real map now: 110 of 113 spaces connected; 850 of 850 audited trips route through hallways with 0 cut-throughs.

### Sixth round: light-gray walls (rooms 88/89)
Rooms 88 and 89 disappeared: their walls are drawn light gray (~140–185), above the dark-wall cutoff (150),
so they blended into the outdoors. Fixes:
- The outside seal uses faint walls too (`seal_thresh=200`); the room segmentation keeps the dark cutoff
  (a global light cutoff fragmented the main hallways: don't do that).
- Bug fixed: the outside mask grew back with a kernel *size* where a *radius* was meant, leaving an 8 px strip
  around the building that connected to rooms through faint walls.
- `split_by_faint_walls` splits non-hallway spaces along faint walls into big pieces. This also separated
  room pairs that were merged before (69/70, 66/65, 74/75, 37/39, 58/56, 27/28). Point labels are re-applied
  after splitting (`corrections.reapply_point_labels`).
- Pass 3 also joins small isolated network pieces (e.g. the Dome + its vestibule) to the main hallway.
- `reachable` now follows the routing rule exactly (hallways only; staff rooms via library/staff office).
Real map now: 141 spaces, 126 of 132 walkable spaces reachable by hallway; 1141 of 1141 audited trips route
through hallways only, 0 cut-throughs, 0 failures; calm routes ≤ +35%.

### Seventh round: speed (same results)
Real map, laptop, Python: **25.5 s → 5.3 s** with bit-identical output (same spaces, labels, outlines,
doorways, routing grid). Changes: doorway search works in a window around each room instead of a
full-image distance map per room (~250 full-image transforms before); exact `cv2.distanceTransform`
(`DIST_MASK_PRECISE`) instead of SciPy where no indices are needed; every per-space step (hallway-shape check,
sliver merge, faint-wall split, room list) works in the space's bounding box (`ndi.find_objects`); one
lookup table instead of one full-image pass per room. Tried and rejected: bounding the path search by cost
(faster but changed a few doorways). Rule: **a speedup is only accepted if the output is identical** on the
synthetic plan and our private real plan.
