# PLAN.md: build order and status

Legend: ✅ done · 🔄 in progress · ⏸ blocked on team · ⬜ not started

| # | Step | Acceptance | Status |
|---|---|---|---|
| 0 | Setup: git, .gitignore, GitHub repo, Vercel, secrets, CLAUDE.md, PLAN.md, CI skeleton | Live URL shows placeholder; CI green | ✅ live at https://sensetwin.vercel.app (auto-deploy from main) |
| 1 | Design system (frontend-design): tokens, type, components, shell, nav | Shell screenshots desktop + phone | ✅ docs/screenshots |
| 2 | Admin page + server settings + Claude proxy + demo mode | Login, save key, test, toggles; key never returned | 🔄 code + tests done; ⏸ team: Upstash + secrets + key |
| 3 | National data for Virginia → PMTiles → map + school pages; national run in background | Any Virginia school opens with ranges + sources | ✅ VA processed (1,850); 94,594 schools on map, other states pending |
| 4 | Evidence + physics + NSI + validation (+ pyroomacoustics) | reports/validation.md | ✅ 198 evidence rows; validation report |
| 5 | Floor plan import (OpenCV.js worker port, parallel labels, editor, repairs, doorways, georef) | Parity + golden tests; provisional ≤ 8 s | ⬜ (reference added) |
| 6 | Twin features (2D/3D, periods, details, fixes, traffic, routing + controls) | Routing audits pass | ✅ synthetic + TJ (CV-only); route 80 ms |
| 7 | Spots, My day, sound readings, export/delete | Clap 1.2 ± 0.1 s; loud spot changes route | ✅ clap 1.2 s in browser; loud spot + block tests; reload + delete e2e |
| 8 | Profile, Assistant, Explain, Optimizer | "$15k for TJHSST" plan from tool results | ✅ profile (AI + sliders, re-weights map/school/twin), assistant (8 browser tools, ≤10 calls), fix planner (twin physics + building level, greedy $/benefit) |
| 9 | About, Privacy, a11y, mobile, perf | Lighthouse a11y ≥ 90; E2E green | ✅ About (method, validation, tornado, limitations, 198-row evidence table, licenses), Privacy, Lighthouse a11y 96–100 all pages, mobile perf 79→97 (main JS 1.4 MB→310 KB), phone credits collapsed |
| 10 | National run finished / partial; summaries | reports/summary_numbers.md | ⬜ |
| 11 | Docs: README, DEMO_SCRIPT, JUDGE_QA, CITATIONS_TO_CHECK | | ⬜ |

Cut order if short on time: OSM distances → national beyond a few states → Optimizer → Assistant (keep Explain).
Never cut: honesty labels/ranges, privacy, hallway-only routing, admin key security, demo mode, tests.

## Decisions
- First state: Virginia. Demo school: Thomas Jefferson High School for Science and Technology (TJHSST), Fairfax County.
- Hosting: Vercel (auto-deploys from GitHub main).

## Added by the team (2026-12-12)
- Bell schedule editor: users enter/edit their own schedule (periods, passing, lunches, day variants); browser-only.
  Ship a TJHSST "normal week" preset (public info). Drives "what period is it" + My day.
- Profile: Claude-suggested weights (with confirm sentence) AND manual sliders; manual works with AI off.
- Loud/quiet rooms are never hand-entered by us: estimates only, replaced locally by users' own audio readings.
- Privacy page must say plainly: floor plan image (Floor Plan Reader) and profile text pass through our server to
  Claude once, nothing kept; both AI features are opt-in and the app works without them.

- 0–100 Sensory Load everywhere (higher = more overwhelming, matches map colors), always with its range:
  school (building-level, public data), room/hallway, and ROUTE (time-weighted average load along the walk,
  plus % time in high load, distance, and the shortest route's score for comparison). Profile-dependent; say so.
- National map covers every VA public school (NCES), then nationwide. Check VA/district capacity data
  (e.g. FCPS CIP capacity vs enrollment) as a cited crowding input where it exists.

## Data notes (Step 3)
- NCES EDGE admin data 2024-25: 94,594 operating, enrolled, non-virtual schools (VA 1,850; 289 VA records dropped with reasons).
- BTS noise 2022 read from official map tiles (z12 ≈ 30 m) using the legend colors of the DOT-hosted service.
  BTS caveat: for trends, not site evaluation. Tile roads look narrow → VERIFY against the raw BTS GeoTIFF (team downloads).
- Overture buildings 2026-11-18.0: 1,847/1,850 VA schools matched; floors known 181, height 1,588.
- Step 4: facade attenuation (EPA/FAA/FHWA) and m²/student (SP&M, CDE) now literature; floors-if-unknown still assumption.
- BTS raw raster (team download, 2022 edition per tiles agreement 89%) now used for all states; tiles = fallback.
- Echo formulas underestimate in corridors/large ceiling-absorptive rooms vs pyroomacoustics w/ scattering → diffuse_rt_factor.

## Notes
- Project moved to ~/Projects/sensetwin (macOS blocked Desktop access).

## Waiting on the team
- TJHSST floor plan photos → data/private/ (never committed).
- TJHSST bell schedule (passing periods, lunches).

## Added by the team (2026-12-16)
- Official OpenCV.js 5.1.0 vendored in web/vendor/opencv (no third-party npm repackage).
- Post-quantum encryption for stored data (ML-KEM-768 + ChaCha20-Poly1305); old AES records migrate via /admin.
- Look: square corners, plasma load scale, light/dark mode (accent near-black in light, white in dark).
- National map: terrain basemap (OpenFreeMap liberty + Natural Earth relief + Tilezen hillshade), state/province borders worldwide, light-blue water.
