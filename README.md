# SenseTwin

**How loud, echoey and crowded is a school, and what would help?**
A Presidential AI Challenge project (Trailblazer track).

Live site: **https://sensetwin.vercel.app**

SenseTwin works at two scales:

1. **Every U.S. public school (building level).** A map of about 94,600 public schools. Each one gets a *Sensory Load* from 0 to 100, with a likely range, estimated from public data: school records (NCES), the national transportation noise map (BTS) and open building footprints (Overture). The map shows where fixes could help most. It is not a ranking of "worst" schools.
2. **Your own building (room by room).** Add your school's evacuation map. SenseTwin turns it into a private *digital twin*: rooms, hallways and doors with estimated noise, echo and crowding for class time, passing periods and lunch. On that twin you get calm routes between classes (hallways only), a plan for your whole day from the bell schedule, quiet spots, your own sound readings, and a fix planner.

**Estimates, not measurements.** Every number shows where it came from (public data, simulated, literature, assumption, from floor plan, doorway guessed, or your reading) and a range from 500 Monte Carlo draws.

## What you can do

| Page | What it does |
|---|---|
| Schools (home) | Search or click any school; see its score, range, drivers and sources |
| School profile | Score, what drives it, inputs with sources, fix ideas, "Explain this school" (Claude) |
| My building | Upload an evacuation map → private twin; edit labels and doors; explore, plan routes, add spots, take sound readings |
| My day | Bell schedule (TJHSST Anchor/Blue/Red presets or your own) → calm route, walking time and route score for every class change (route scores are averaged over walking time: crowded halls are slower, so they count for longer) |
| Profile | Describe what's hard for you (Claude turns it into settings you confirm) or use sliders; every score re-weights for you |
| Planning assistant | Ask questions like "We have $15,000 for TJHSST, what first?"; Claude calls SenseTwin's own tools, which run in your browser |
| Fix planner | Free fixes first, then most benefit per dollar within a budget; costs are marked "ESTIMATE – verify" |
| How it works | Method, validation, biggest uncertainties, limitations, every cited number (all "needs human check"), licenses |
| Privacy | What stays on your device; Export my data / Delete all my data |

## Privacy and school safety

- **Floor plans and twins are private to your account**: encrypted before they're saved (post-quantum: ML-KEM-768 + ChaCha20-Poly1305), readable only when you're signed in, never shown to anyone else, never committed to git (up to 8 floors per account). If you choose the AI label reader, the image passes once through our server to Claude and is not kept.
- **Sound** is analyzed in the browser and thrown away; only numbers are saved. Don't record conversations; follow your school's rules.
- **Free accounts, no tracking analytics.** Personal features (your building, My day, profile, saving readings) need a free account (13+). Profile, schedule, spots, readings and calibration are saved encrypted (post-quantum: ML-KEM-768 + ChaCha20-Poly1305) to the account so they sync between devices; passwords are bcrypt-hashed and emails encrypted. Buildings (floor plans) are saved to the account encrypted the same way.
- **The Claude API key lives only on the server**: entered on `/admin`, encrypted at rest (post-quantum: ML-KEM-768 + ChaCha20-Poly1305), never sent to the browser (only its last 4 characters are shown), never logged or committed.

## Run it yourself

You need Node 22+ and Python 3.12+.

```bash
npm ci && npm ci --prefix web      # install
npm run dev --prefix web           # site at http://localhost:5173 (AI features show demo mode)
```

To run the site *with* the API functions locally, build and preview with `LOCAL_API=1` (what the browser tests do):

```bash
cd web && npm run build && LOCAL_API=1 npx vite preview
```

Secrets are never typed into a chat or a file in the repo. Set them with `npm run setup:secrets` in your own terminal (it asks with hidden input and stores them in Vercel), then add the Claude key on the `/admin` page.

## Tests

```bash
npm test                               # unit tests (physics, routing, floor plan CV, audio, server security)
cd web && npx playwright test          # browser tests (desktop + phone)
.venv/bin/python -m pytest tests/python  # pipeline, physics, evidence table
npm run audit:private                  # routing audit on our own (private, not committed) TJ twin
```

CI runs the secret scan, type checks, unit tests, browser tests and Python tests on every push. A pre-commit hook (`scripts/secret-scan.sh`) blocks anything key-like, `.env*` files, floor plan images and twin files.

## Data pipeline

```bash
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python pipeline/run_all.py VA            # one state, end to end
.venv/bin/python pipeline/run_features_parallel.py ALL 8   # noise + buildings for every state, 8 at a time
.venv/bin/python pipeline/05_validate.py           # validation report -> reports/validation.md
.venv/bin/python pipeline/gen_web_config.py        # copy cited ranges + evidence into the web app
```

Raw downloads go in `data/raw/` and results in `data/processed/`; both are git-ignored. The BTS noise rasters were exported per state from the official geodatabase with GDAL.

## Project layout

```
api/            Vercel functions: Claude proxy (caps, budget, demo fallback), admin login/settings/usage
pipeline/       Python: download, school features, national index, validation, web export
config/         Cited model inputs: rooms, materials, schedules, fixes, national weights
data/evidence/  Evidence table (every number with its source; all "needs human check")
web/src/        React app: pages, map, floor plan CV (OpenCV.js in a worker), twin physics + routing (worker)
floorplan_tool/ Original Python floor plan tool (reference for the browser port; golden tests compare them)
tests/          Unit, Python and private audit tests
reports/        Validation report, summary numbers
docs/           Demo script, judge Q&A, citations to check, screenshots
```

## Team

alexcordova10 (lead), doodlena, avnikhare3-hue. Built with Claude Code.

## Credits and licenses

School data: NCES EDGE / CCD 2024–25 (public domain). Noise: U.S. DOT BTS National Transportation Noise Map 2022 (public domain). Buildings: Overture Maps Foundation (includes OpenStreetMap data, ODbL 1.0). Validation: NoiseCapture / Noise-Planet (ODbL 1.0), pyroomacoustics (MIT). Base map: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors. AI: Claude by Anthropic.

### Optional Google sign-in

Create a Web application client in [Google Auth Platform](https://console.cloud.google.com/auth/clients).
Choose an External audience and publish to production for public access. Add each exact
origin under Authorized JavaScript origins, including the production domain and the
forwarded HTTPS Codespace origin or http://localhost:5173 for development.
The Google Identity Services popup returns an ID token to the page. No redirect URI
or client secret is needed.

Set VITE_GOOGLE_CLIENT_ID to the public client ID in Vercel for both the build and
server functions and redeploy. Locally export it before starting the Vite dev server.
Without this value the button is hidden. Never put a secret in a VITE_ variable.

To test, open Create account, confirm the 13+ checkbox and continue with Google.
Sign out and sign back in on the Sign in tab. Check that your data returns.
Google identities use the Google subject and are separate from password accounts
even if emails match. Existing users should keep using their original login for saved data.
