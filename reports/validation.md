# Validation report

_Generated 2026-12-12 by `pipeline/05_validate.py`. Virginia data. Every number here can be regenerated._

## Plain-English summary

- **Reading the noise map works.** We read BTS noise two ways (official map tiles and the raw data file). At 89.4% of 1,850 Virginia schools they give the same 5-10 dB band; the rest differ by one band, as expected from 30 m map cells lining up differently.
- **Phone measurements only loosely agree with the BTS map** (rank correlation 0.11 over 1,671 NoiseCapture cells). That's expected: phones record a few minutes of *all* sound in daytime, uncalibrated; BTS models a 24-hour average of transportation noise only. It is a sanity check, not a calibration.
- **Our echo formulas are computed correctly**: they match pyroomacoustics' textbook formulas (e.g. classroom 0.513 s vs 0.513 s Sabine).
- **But simple echo formulas can underestimate echo** in long corridors and big rooms whose absorption is all on the ceiling: a pyroomacoustics simulation with realistic furniture scattering gives longer echoes there. We therefore widen those rooms' ranges upward (diffuse_rt_factor in config/rooms.yaml). Hard, evenly reflective rooms like gyms agree (6.642 s vs 6.44 s simulated).
- **Simulated classrooms land inside the range measured in real U.S. classrooms** in 100.0% of random draws (published 0.29-0.84 s).
- **The biggest uncertainty** for a typical Virginia school is: number of floors (1-3 if unknown) (see tornado table).
- **Rankings are fairly stable**: two random draws rank schools with correlation 0.776 (median). 170 schools are in the state's top 20% in at least 80% of draws; only those are marked "where fixes could help most". 397 schools are too uncertain to call.
- **Not yet validated:** room-by-room estimates against real measurements (we take none; students can add phone readings), and the floor-plan reader (added in the floor plan step).

## A. BTS map tiles vs raw raster

| schools | same band | raw louder by a band | raw quieter by a band |
|---|---|---|---|
| 1850 | 1654 (89.4%) | 114 | 82 |

The pipeline now uses the raw raster (exact modeled dB, ±5 dB model uncertainty as an assumption) where available, and tiles elsewhere.

## B. BTS vs NoiseCapture (crowd-sourced phone measurements)

Data: NoiseCapture / Noise-Planet (Université Gustave Eiffel), ODbL. Cells with at least 3 measurements.

| cells | cells with BTS ≥45 dB | Spearman (all, below-45 as 40) | Spearman (mapped only) | phone median where BTS <45 | where BTS ≥45 | where BTS ≥60 |
|---|---|---|---|---|---|---|
| 1671 | 703 | 0.11 | 0.12 | 62.4 | 65.1 | 65.3 |

## C. Echo (RT60): our formula vs pyroomacoustics

Shoebox rooms with typical sizes/materials (assumptions) and mid-frequency absorption from config/materials.yaml. Simulation = pyroomacoustics hybrid image-source + ray tracing, T20×3, scattering 0.2-0.5.

| room | ours | ours Sabine | pra Sabine | pra Eyring | simulated (scattering 0.5) | simulated (scattering 0.2) |
|---|---|---|---|---|---|---|
| classroom (tile ceiling) | 0.439 | 0.513 | 0.513 | 0.44 | 0.472 | 0.839 |
| classroom (hard ceiling) | 1.548 | 1.548 | 1.549 | 1.478 | 1.44 | 1.55 |
| corridor | 0.589 | 0.589 | 0.59 | 0.529 | 0.668 | 1.231 |
| library | 0.458 | 0.572 | 0.572 | 0.459 | 1.106 | 2.325 |
| cafeteria | 0.856 | 0.994 | 0.995 | 0.856 | 1.011 | 2.42 |
| gym | 6.642 | 6.642 | 6.647 | 6.456 | 6.44 | 6.662 |

## D. Simulated vs published measured ranges

| room | model p10 / p50 / p90 (s) | published range (s) | % of draws inside | source |
|---|---|---|---|---|
| classroom (63 m²) | 0.39 / 0.44 / 0.51 | 0.29-0.84 | 100.0% | Brill & Wang 2021: 216 U.S. K-12 classrooms, RT60 0.29-0.84 s (mean 0.47) |
| classroom (63 m²) | 0.39 / 0.44 / 0.51 | 0.2-1.27 | 100.0% | Knecht et al. 2002 (via OSU release): 32 Ohio classrooms 0.2-1.27 s |
| gym (800 m²) | 5.17 / 6.16 / 7.13 | 1.7-7.0 | 86.4% | Jurak et al. 2015: 35 school sports halls, up to 7 s (ideal 1.7-2.2 s) |

Occupied noise levels per room type are taken directly from published ranges (config/rooms.yaml), so they are inside by construction; the rows marked `assumption` there have no study yet.

## E. Sensitivity (tornado)

**Bennett Elementary** (score at middle values: 34.8)

| input (one at a time, others at middle) | change at low end | change at high end | swing |
|---|---|---|---|
| number of floors (1-3 if unknown) | +10.1 | -7.2 | 17.3 |
| which buildings count (main vs all within 150 m) | +4.1 | -3.1 | 7.2 |
| typical area per student | -3.8 | +3.2 | 7.0 |
| facade attenuation 20-35 dB | +0.7 | -0.1 | 0.8 |
| outside noise (BTS range) | -0.1 | +0.3 | 0.4 |

**Thomas Jefferson High for Science and Technology** (score at middle values: 40.0)

| input (one at a time, others at middle) | change at low end | change at high end | swing |
|---|---|---|---|
| typical area per student | -0.8 | +0.8 | 1.6 |
| facade attenuation 20-35 dB | +0.7 | -0.1 | 0.8 |
| outside noise (BTS range) | -0.1 | +0.3 | 0.4 |
| which buildings count (main vs all within 150 m) | +0.1 | -0.1 | 0.2 |
| number of floors (1-3 if unknown) | +0.0 | +0.0 | 0.0 |

## F. Ranking stability

- Median Spearman rank correlation between two random Monte Carlo draws: **0.776** (minimum 0.75).
- Stable in the top 20%: **170**; stable outside: 1283; uncertain: 397 (of 1850).

## G. Floor-plan reader accuracy

_Added in the floor-plan step (synthetic plan in CI; our real plan locally)._

## Limitations

- BTS noise is modeled, not measured, and BTS says it should not be used to evaluate individual sites. We use it as one input with a range.
- Several room-type noise levels and all room heights/materials are assumptions (marked in config/rooms.yaml).
- Hallway noise during passing periods rests on a single small study.
- Every evidence row is "needs human check" until a student verifies it (docs/CITATIONS_TO_CHECK.md).
