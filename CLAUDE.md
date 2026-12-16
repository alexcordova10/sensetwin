# CLAUDE.md: SenseTwin rules (read every session)

SenseTwin estimates how overwhelming school buildings are for sensory-sensitive students and helps fix it.
Full spec lives in the original build prompt; this file keeps the rules that must survive across sessions.
Build order and progress: see PLAN.md.

## Non-negotiable rules

### Honesty
- Every number shown carries a source label: `public data`, `simulated`, `literature`, `assumption`,
  `from floor plan`, `doorway guessed`, `your reading (phone, uncalibrated)`.
- Every estimate shows a range (seeded Monte Carlo, 500 draws, median + 80% range).
  (Team decision 2026-12-16: the top "Estimates, not measurements." banner was removed; source labels + ranges stay.)
- Never invent a value or a citation. Unverifiable values = ASSUMPTION with a reason and a wide range.
  Every evidence row is "needs human check" until a student verifies it.
- Never say "worst schools". Say "where fixes could help most".
- SenseTwin Score = 100 − sensory load, 0–100, HIGHER is calmer (100 = calmest, 0 = most sensory load).
  One switch: web/src/lib/score.ts toScore. Plasma colors follow the load: deep purple = calm (score 100), yellow = most load (score 0).

### Privacy & school security
- Floor plans and twins: private to the uploader. Browser IndexedDB + optional JSON download only.
  Never in git, never shown to others. Team decision (2026-12-12, updated): buildings are saved to the OWNER's
  account, encrypted per ~0.5 MB piece, readable only with that account's session (api/twins.ts);
  8 floors / 40 MB per account; deleting an account deletes its buildings.
- Audio: analyzed in the browser, discarded; only numbers kept. UI says: don't record conversations, follow school rules.
- Team decision (2026-12-12): free accounts (email + password, 13+) are required for personalization (My building,
  My day, Profile, saving readings). Profile, schedule, spots, readings, calibration sync to the account, encrypted
  (see Encryption below); passwords bcrypt; emails encrypted + looked up by salted hash. Buildings sync via api/twins.ts.
  "Export my data", "Delete all my data" (also clears the account copy) and "Delete my account" must keep working.
- No analytics that track individuals.
- Encryption (team decision 2026-12-16): no AES for new data. Every stored record = ML-KEM-768 (FIPS 203) one-time
  key + ChaCha20-Poly1305, key pair derived from SETTINGS_ENCRYPTION_KEY (api/_lib/crypto.ts). Old AES records are
  only READ, re-encrypted on read or via /admin "Re-encrypt stored data"; delete the AES reader when /admin shows 0 left.

### Secrets
- Claude API key lives only on the server: entered on /admin, encrypted in Vercel storage (Blob/KV via Marketplace),
  never returned to the browser (show last 4 only), never logged, never committed.
- Never ask the team to paste passwords/keys into chat. They run commands themselves or use /admin.
- Before every push run `scripts/secret-scan.sh` on staged files (key-like strings, .env*, floor plan
  images, twin JSON). Abort if anything is found. CI runs the same scan.

### Routing
- Routes use only hallways, lobbies, doorways (+ start and end rooms). Never through classrooms, labs,
  gyms (incl. wrestling/weight rooms), cafeteria, auditorium, restrooms, storage, mechanical.
- Last resort, with a visible note: staff rooms that open only into the library or a staff office may be reached through it.
- Calm routes add at most +35% (and at most +15 m) over the shortest route.

## How we work
- Hosting: Vercel (team chose it over Netlify). Static site from web/dist, server code in /api (Vercel Functions).
- floorplan_tool/ may be improved (team asked), but a change that alters CV/routing output is accepted only if the
  routing audits score equal or better; pure speedups must give identical output.
- Commit + push after every step (`git add -A && git commit -m "Step N: …" && git push`), confirm the
  Vercel deploy, load the live URL, fix failures before moving on. Tag milestones `step-N`.
- Never say a feature works until its test passes AND it was loaded in a browser (Playwright).
- Plain-language comments on every non-obvious function (teens must explain it to judges).
- If a URL / dataset field / library API / model name changed, find the official source, say what changed, continue.
- If truly blocked, stop and give one short numbered list of what the humans must do.
- After each step: 3–5 line status (what works, live URL, what the team must do).
- Never commit: .env*, keys, data/raw/, data/private/, real floor plans, overlays, corrections, twin JSON, files > 50 MB.

## Floor plan → twin lessons (port floorplan_tool/ faithfully, don't redesign)
- Walls = dark pixels (< 150); ignore colored stickers; close door gaps with dilation kernel ≈ width/175;
  connected components = spaces.
- Seal outside: heavy closing that also uses faint walls (< 200), flood-fill from border, grow back to wall
  line with kernel SIZE `2·(kh/2)+7` (not radius, a bug we hit). Drop thin leftover strip outside wall.
- Claude labels numbered regions only (id, name, type, label_visible, confidence, merged). Never ask Claude for coordinates.
- Edits saved as POINTS (labels_at, delete_at, carve.from_at), never region ids. Re-apply point labels after any split.
- Repairs (all required): recover pinched narrow hallways with smaller kernel (never into room halos);
  type unlabeled long-narrow spaces as hallway (don't relabel thin/branchy spaces wholesale);
  fill text holes (never in hallways; refuse fills that swallow other spaces); merge spaces enclosed by one
  room; split along faint walls.
- Doorways are inferred (maps draw swings, not gaps): shortest paths crossing only walls/unlabeled pixels,
  never another room; bridge thin lines across hallways; join hallway pieces directly; long search (~6×)
  for rooms beside dense hallways → tag "doorway guessed"; join isolated pieces; staff rooms may attach to
  library/staff office. Routing grid = image/2 with any-pooling.
- Score curves smooth and uncapped (sigmoid / 1−exp), else every hallway scores the same and routes never change.
- Never rank cells with ties broken by array order (it faked route changes).
- Hallway physics: door leak `L_room − 6 − 20·log10(1 + d/6 m)` (geodesic d); traffic sim (shortest paths,
  never through rooms, ~5 m blur); width effect RT × clamp((w/median)^0.9, 0.6, 2.4).

- Port note: the reference calls cv2.connectedComponentsWithStats(free, 4) but the 4 lands in the `labels` slot,
  so the reference really uses 8-connectivity. The TS port matches that (bit-identical on TJ floor 1 and synthetic).
- Doorway paths may tie-break differently from skimage MCP (same length, ~1 m shift); parity = same spaces, doors
  count, connected set; ts_golden.json then locks the TS output for speedups.

## Speed budget (10b) and the identical-output rule
| Moment | Target |
|---|---|
| Upload → detected spaces on screen | ≤ 2 s |
| Provisional twin usable | ≤ 8 s |
| Claude labels arrive | ≤ 20 s |
| Final twin after labels/edits | ≤ 3 s |
| Any route (with alternatives) | ≤ 150 ms |
| Period/profile change → recolor + reroute | ≤ 300 ms |
| Re-open saved twin | ≤ 1 s |

- A speedup is accepted ONLY if output is identical (spaces, labels, outlines, doorways, routing grid,
  reachability, routing-audit numbers) on the synthetic plan in CI and on the private plan (`npm run audit:private`).
  Golden-output tests are written before optimizing.
- Keep the reference optimizations: window-local doorway search, exact distanceTransform (DIST_L2, DIST_MASK_PRECISE),
  per-space work in bounding boxes, lookup tables; never allocate full-image masks inside per-room loops.
- Claude labeling runs in parallel with CV (2–4 tiles, ≤ ~1600 px, no extended thinking, cached by image hash).
- Workers + typed arrays + transferables. Traffic/leak on ¼ grid, routing on ½ grid with A*.
- Compute once per twin and cache in IndexedDB. performance.mark/measure around every stage.
