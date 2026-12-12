# PLAN.md: build order and status

Legend: ✅ done · 🔄 in progress · ⏸ blocked on team · ⬜ not started

| # | Step | Acceptance | Status |
|---|---|---|---|
| 0 | Setup: git, .gitignore, GitHub repo, Vercel, secrets, CLAUDE.md, PLAN.md, CI skeleton | Live URL shows placeholder; CI green | 🔄 repo, CI, Vercel deploy; ⏸ Vercel GitHub App |
| 1 | Design system (frontend-design): tokens, type, components, shell, nav | Shell screenshots desktop + phone | ⬜ |
| 2 | Admin page + server settings + Claude proxy + demo mode | Login, save key, test, toggles; key never returned | ⬜ |
| 3 | National data for [STATE] → PMTiles → map + school pages; national run in background | Any [STATE] school opens with ranges + sources | ⏸ need STATE |
| 4 | Evidence + physics + NSI + validation (+ pyroomacoustics) | reports/validation.md | ⬜ |
| 5 | Floor plan import (OpenCV.js worker port, parallel labels, editor, repairs, doorways, georef) | Parity + golden tests; provisional ≤ 8 s | ⬜ (reference added) |
| 6 | Twin features (2D/3D, periods, details, fixes, traffic, routing + controls) | Routing audits pass | ⬜ |
| 7 | Spots, My day, sound readings, export/delete | Clap 1.2 ± 0.1 s; loud spot changes route | ⬜ |
| 8 | Profile, Assistant, Explain, Optimizer | "$15k for [SCHOOL]" plan from tool results | ⏸ need SCHOOL |
| 9 | About, Privacy, a11y, mobile, perf | Lighthouse a11y ≥ 90; E2E green | ⬜ |
| 10 | National run finished / partial; summaries | reports/summary_numbers.md | ⬜ |
| 11 | Docs: README, DEMO_SCRIPT, JUDGE_QA, CITATIONS_TO_CHECK | | ⬜ |

Cut order if short on time: OSM distances → national beyond a few states → Optimizer → Assistant (keep Explain).
Never cut: honesty labels/ranges, privacy, hallway-only routing, admin key security, demo mode, tests.

## Open questions for the team
- [STATE] for the first national build?
- [SCHOOL NAME] for the "$15k" demo?
- Real floor plan for data/private/ (to reproduce the 141-space / 1,141-trip audit).
