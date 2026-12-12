# Sound Absorption Coefficients for School Building Materials and Per-Person Absorption

Conventions used throughout:
- Bands are 125 / 250 / 500 / 1000 / 2000 / 4000 Hz. "Mid" = arithmetic mean of the 500 and 1000 Hz values, computed by me from the cited numbers (not a published figure). NRC = published NRC where the source gives one.
- Confidence: **High** = primary source read directly (raw file or manufacturer PDF); **Medium** = secondary reproduction that names its original source; **Low** = reproduction with no named original, or extracted by a summarizer that could not be fully checked.
- Values are listed per source. Nothing has been averaged across sources.
- Retrieval date for all sources: 2026-12-12.

## Q1: pyroomacoustics materials database (materials.json): values, keys, and cited source

### Takeaway
pyroomacoustics `materials.json` holds octave-band absorption coefficients from 125 Hz to 8 kHz under named keys. The library's docstring says the values are "taken from the annex of" Vorländer, *Auralization* (Springer, 1st ed., 2008). It covers most of the listed school materials, with three exceptions: it has no painted CMU, no ordinary 1/2-in. gypsum-on-studs entry, and no suspended mineral-fiber "ACT" entry (the closest is `ceiling_fissured_tile`). It has no per-person entry; audience absorption is given per unit floor area instead.

### Cited Findings
- File URL: https://github.com/LCAV/pyroomacoustics/blob/master/pyroomacoustics/data/materials.json (raw: https://raw.githubusercontent.com/LCAV/pyroomacoustics/master/pyroomacoustics/data/materials.json). The last commit touching the file is `021a666`, dated 2024-11-01. The top-level `center_freqs` = [125, 250, 500, 1000, 2000, 4000, 8000]. Entries with only 6 coefficients stop at 4 kHz. — [materials.json](https://raw.githubusercontent.com/LCAV/pyroomacoustics/master/pyroomacoustics/data/materials.json)
- Source citation in code: "The values given here are taken from the annex of the book Michael Vorlaender, Auralization: Fundamentals of Acoustics, Modelling, Simulation, Algorithms, and Acoustic Virtual Reality, Springer, 1st Edition, 2008." This appears in the docstring just above `_materials_database_fn = ... "data/materials.json"` (about lines 369–378). — [parameters.py](https://github.com/LCAV/pyroomacoustics/blob/master/pyroomacoustics/parameters.py)
- Values below were read directly from the raw JSON (path `absorption.<category>.<key>.coeffs`). Confidence: **High** for what pyroomacoustics contains. **Medium** that they match Vorländer's annex exactly, because I did not check them against the book.

| Target material | Category > key | Description (verbatim) | 125 | 250 | 500 | 1k | 2k | 4k | 8k | Mid (500–1k) |
|---|---|---|---|---|---|---|---|---|---|---|
| Concrete, unpainted | Massive constructions and hard surfaces > `unpainted_concrete` | Smooth unpainted concrete | 0.01 | 0.01 | 0.02 | 0.02 | 0.02 | 0.05 | 0.05 | 0.020 |
| Concrete | … > `rough_concrete` | Rough concrete | 0.02 | 0.03 | 0.03 | 0.03 | 0.04 | 0.07 | 0.07 | 0.030 |
| Concrete floor | … > `concrete_floor` | Concrete floor | 0.01 | 0.03 | 0.05 | 0.02 | 0.02 | 0.02 | 0.02 | 0.035 |
| Generic hard walls | … > `hard_surface` | Walls, hard surfaces average (brick walls, plaster, hard floors, etc.) | 0.02 | 0.02 | 0.03 | 0.03 | 0.04 | 0.05 | 0.05 | 0.030 |
| Closest to painted masonry | … > `smooth_brickwork_flush_pointing` | Smooth brickwork with flush pointing, painted | 0.01 | 0.01 | 0.02 | 0.02 | 0.02 | 0.02 | 0.02 | 0.020 |
| Gypsum (not 1/2-in. single layer) | Lightweight constructions and linings > `plasterboard` | 2 * 13 mm plasterboard on steel frame, 50 mm mineral wool in cavity, surface painted | 0.15 | 0.10 | 0.06 | 0.04 | 0.04 | 0.05 | 0.05 | 0.050 |
| Gypsum ceiling | Ceiling absorbers > `ceiling_plasterboard` | Plasterboard ceiling on battens with large air-space above | 0.20 | 0.15 | 0.10 | 0.08 | 0.04 | 0.02 | – | 0.090 |
| Glass window | Glazing > `glass_window` | Glass window, 0.68 kg/m2 | 0.10 | 0.05 | 0.04 | 0.03 | 0.03 | 0.03 | 0.03 | 0.035 |
| Glass | Glazing > `glass_3mm` | Single pane of glass, 3 mm | 0.08 | 0.04 | 0.03 | 0.03 | 0.02 | 0.02 | 0.02 | 0.030 |
| VCT/linoleum on concrete | Floor coverings > `linoleum_on_concrete` | Linoleum, asphalt, rubber, or cork tile on concrete | 0.02 | 0.03 | 0.03 | 0.03 | 0.03 | 0.02 | – | 0.030 |
| Carpet, no pad | Floor coverings > `carpet_thin` | Thin carpet, cemented to concrete | 0.02 | 0.04 | 0.08 | 0.20 | 0.35 | 0.40 | – | 0.140 |
| Carpet, no pad | … > `carpet_soft_10mm` | 10 mm soft carpet on concrete | 0.09 | 0.08 | 0.21 | 0.26 | 0.27 | 0.37 | – | 0.235 |
| Carpet, with pad | … > `carpet_1.35_kg_m2` | Carpet 1.35 kg/m2, on hair felt or foam rubber | 0.08 | 0.24 | 0.57 | 0.69 | 0.71 | 0.73 | – | 0.630 |
| Carpet, with pad | … > `carpet_tufted_9.5mm` | Loop pile tufted carpet, 1.4 kg/m2, 9.5 mm pile height: On hair pad, 3.0 kg/m2 | 0.10 | 0.40 | 0.62 | 0.70 | 0.63 | 0.88 | – | 0.660 |
| Carpet, with pad | … > `carpet_6mm_closed_cell_foam` | 6 mm pile carpet bonded to closed-cell foam underlay | 0.03 | 0.09 | 0.25 | 0.31 | 0.33 | 0.44 | 0.44 | 0.280 |
| Wood floor on sleepers (closest to gym floor) | Wood > `audience_floor` | Audience floor, 2 layers, 33 mm on sleepers over concrete | 0.09 | 0.06 | 0.05 | 0.05 | 0.05 | 0.04 | – | 0.050 |
| Wood floor over airspace | Wood > `stage_floor` | Wood, stage floor, 2 layers, 27 mm over airspace | 0.10 | 0.07 | 0.06 | 0.06 | 0.06 | 0.06 | – | 0.060 |
| Wood on studs | Wood > `wood_16mm` | 16 mm wood on 40 mm studs | 0.18 | 0.12 | 0.10 | 0.09 | 0.08 | 0.07 | 0.07 | 0.095 |
| Mineral-fiber ceiling tile (closest) | Ceiling absorbers > `ceiling_fissured_tile` | Fissured ceiling tile | 0.49 | 0.53 | 0.53 | 0.75 | 0.92 | 0.99 | – | 0.640 |
| Plastic chairs | Seating (2 seats per m2) > `chairs_unoccupied_plastic` | Unoccupied plastic chairs | 0.06 | 0.10 | 0.10 | 0.20 | 0.30 | 0.20 | 0.20 | 0.150 |
| Wooden chairs | Seating (2 seats per m2) > `chairs_wooden` | Wooden chairs without cushion | 0.05 | 0.08 | 0.10 | 0.12 | 0.12 | 0.12 | – | 0.110 |
| Upholstered chairs | Seating (2 seats per m2) > `chairs_medium_upholstered` | Medium upholstered concert chairs, empty | 0.49 | 0.66 | 0.80 | 0.88 | 0.82 | 0.70 | – | 0.840 |
| Occupied (per area) | Audience (… 2 persons per m2) > `audience_2_m2` | Audience area, 2 persons / m2 | 0.26 | 0.46 | 0.87 | 0.99 | 0.99 | 0.99 | – | 0.930 |
| Occupied (per area) | … > `audience_1_m2` | Audience area, 1 person / m2 | 0.16 | 0.29 | 0.55 | 0.80 | 0.92 | 0.90 | – | 0.675 |
| Occupied wooden chairs | … > `audience_wooden_chairs_2_m2` | Audience on wooden chairs, 2 per m2 | 0.24 | 0.40 | 0.78 | 0.98 | 0.96 | 0.87 | 0.87 | 0.880 |
| Occupied wooden chairs | … > `audience_wooden_chairs_1_m2` | Audience on wooden chairs, 1 per m2 | 0.16 | 0.24 | 0.56 | 0.69 | 0.81 | 0.78 | 0.78 | 0.625 |

- Seating and audience coefficients are **per unit floor area**, at the density in the category name (for seating, "2 seats per m2"). They are not per-person values. — [materials.json](https://raw.githubusercontent.com/LCAV/pyroomacoustics/master/pyroomacoustics/data/materials.json)
- The key named `gypsum_board` is **not** plain drywall. Its description reads "Gypsum board, perforation 19.6%, hole diameter 15 mm, backed by fibrous web 12 Rayl, 100 mm cavity filled with mineral fibre mat…" and its values are 0.30/0.69/1.00/0.81/0.66/0.62. Do not use it for plain 1/2-in. gypsum walls. — [materials.json](https://raw.githubusercontent.com/LCAV/pyroomacoustics/master/pyroomacoustics/data/materials.json)
- The docs page listing the database is at [pyroomacoustics docs: Materials Database](https://pyroomacoustics.readthedocs.io/en/stable/pyroomacoustics.materials.database.html).

### Inferences
- To get pyroomacoustics' implied per-person absorption, multiply the per-area coefficient by 1 m² and divide by the person density. `audience_2_m2` then gives 0.87/2 ≈ 0.44 m² per person at 500 Hz and 0.99/2 ≈ 0.50 m² at 1 kHz. `audience_wooden_chairs_2_m2` gives ≈ 0.39 m² (500 Hz) and 0.49 m² (1 kHz) per person, chair included. These numbers are my derivation, not published per-person values.
- For a painted-CMU wall in a pyroomacoustics model, there is no exact key. The closest options are `smooth_brickwork_flush_pointing` (painted, mid 0.02) or `hard_surface` (mid 0.03). Both are lower than the textbook "concrete block, painted" mid value of about 0.065 (see Q2).
- For a gym floor, `audience_floor` ("33 mm on sleepers over concrete") is the closest construction match.

### Gaps
- I did not verify the values against the printed Vorländer *Auralization* annex (book not accessed), so the per-key correspondence to specific annex table numbers and pages is unconfirmed.
- The 6-coefficient entries are assumed to run from 125 to 4000 Hz, based on the file's `center_freqs` list. I did not confirm in code how the library pads the missing 8 kHz value.

## Q2: Textbook and reference tables (Hall / Long / Egan / Harris / Everest) and manufacturer data (Armstrong)

### Takeaway
The most traceable textbook table found online is HyperPhysics, which reproduces Hall, *Musical Acoustics* 2nd ed., Table 15.1. It covers nearly every target material: painted CMU (mid ≈ 0.065), 1/2-in. gypsum on studs (≈ 0.045), vinyl tile on concrete (0.03), carpet on concrete (≈ 0.28), ordinary window glass (0.15), poured concrete (0.02), and suspended acoustic tile (0.65). Armstrong's official acoustical summary brochure gives octave-band ASTM C423 data, E-400 (suspended) mounting, for common school tiles: Fine Fissured NRC 0.55 (mid 0.65), Fine Fissured School Zone NRC 0.70 (mid 0.78), and Cirrus NRC 0.70 (mid 0.76). I could not access Long, Egan or Harris directly.

### Cited Findings

**A. HyperPhysics (Georgia State Univ.), "Modeling Reverberation Time" table.** The page states "Data from Hall, 2nd. Ed., Table 15.1". Confidence: **Medium** (secondary reproduction that names its original; values extracted via fetch tool). Values are dimensionless coefficients. — [HyperPhysics revmod](https://hyperphysics.gsu.edu/hbase/Acoustic/revmod.html)

| Material (verbatim label) | 125 | 250 | 500 | 1k | 2k | 4k | Mid |
|---|---|---|---|---|---|---|---|
| Acoustic tile, suspended | 0.5 | 0.7 | 0.6 | 0.7 | 0.7 | 0.5 | 0.65 |
| Acoustic tile, rigid mount | 0.2 | 0.4 | 0.7 | 0.8 | 0.6 | 0.4 | 0.75 |
| Gypsum wallboard, 1/2" on studs | 0.3 | 0.1 | 0.05 | 0.04 | 0.07 | 0.1 | 0.045 |
| Concrete block, painted | 0.1 | 0.05 | 0.06 | 0.07 | 0.1 | 0.1 | 0.065 |
| Concrete block, unpainted | 0.4 | 0.4 | 0.3 | 0.3 | 0.4 | 0.3 | 0.30 |
| Concrete, poured | 0.01 | 0.01 | 0.02 | 0.02 | 0.02 | 0.03 | 0.02 |
| Vinyl tile on concrete | 0.02 | 0.03 | 0.03 | 0.03 | 0.03 | 0.02 | 0.03 |
| Heavy carpet on concrete | 0.02 | 0.06 | 0.15 | 0.4 | 0.6 | 0.6 | 0.275 |
| Heavy carpet on felt backing | 0.1 | 0.3 | 0.4 | 0.5 | 0.6 | 0.7 | 0.45 |
| Platform floor, wooden | 0.4 | 0.3 | 0.2 | 0.2 | 0.15 | 0.1 | 0.20 |
| Ordinary window glass | 0.3 | 0.2 | 0.2 | 0.1 | 0.07 | 0.04 | 0.15 |
| Heavy plate glass | 0.2 | 0.06 | 0.04 | 0.03 | 0.02 | 0.02 | 0.035 |
| Upholstered seating, unoccupied | 0.2 | 0.4 | 0.6 | 0.7 | 0.6 | 0.6 | 0.65 |
| Upholstered seating, occupied | 0.4 | 0.6 | 0.8 | 0.9 | 0.9 | 0.9 | 0.85 |
| Wood seating, unoccupied | 0.02 | 0.03 | 0.03 | 0.06 | 0.06 | 0.05 | 0.045 |
| Wooden pews, occupied | 0.4 | 0.4 | 0.7 | 0.7 | 0.8 | 0.7 | 0.70 |

The page does not say whether the seating rows are per m² of seating area or per seat.

**B. sengpielaudio "RT60 coefficient" table.** No original source is named on the page. Confidence: **Low–Medium**. Several rows match classic US tables, for example "Concrete block – painted" ≈ Hall, and "Carpet on foam" is identical to pyroomacoustics `carpet_1.35_kg_m2`. — [sengpielaudio RT60 coefficients](https://sengpielaudio.com/calculator-RT60Coeff.htm)

| Material (page label) | 125 | 250 | 500 | 1k | 2k | 4k | Mid |
|---|---|---|---|---|---|---|---|
| Concrete block – painted (Wall) | 0.10 | 0.05 | 0.06 | 0.07 | 0.09 | 0.08 | 0.065 |
| Concrete block – coarse (Wall) | 0.36 | 0.44 | 0.31 | 0.29 | 0.39 | 0.25 | 0.30 |
| Concrete or tile (Floor) | 0.01 | 0.01 | 0.015 | 0.02 | 0.02 | 0.02 | 0.0175 |
| Sheetrock 1/2" 16" on center (Wall) | 0.29 | 0.10 | 0.05 | 0.04 | 0.07 | 0.09 | 0.045 |
| Glass: window | 0.35 | 0.25 | 0.18 | 0.12 | 0.07 | 0.04 | 0.15 |
| Carpet on concrete | 0.02 | 0.06 | 0.14 | 0.37 | 0.60 | 0.65 | 0.255 |
| Carpet on foam | 0.08 | 0.24 | 0.57 | 0.69 | 0.71 | 0.73 | 0.63 |
| Linoleum/vinyl tile on concrete | 0.02 | 0.03 | 0.03 | 0.03 | 0.03 | 0.02 | 0.03 |
| Wood on joists (Floor) | 0.15 | 0.11 | 0.10 | 0.07 | 0.06 | 0.07 | 0.085 |
| Parquet on concrete | 0.04 | 0.04 | 0.07 | 0.06 | 0.06 | 0.07 | 0.065 |
| Acoustic Tiles (Ceiling) | 0.05 | 0.22 | 0.52 | 0.56 | 0.45 | 0.32 | 0.54 |
| Acoustic Ceiling Tiles (Ceiling) | 0.70 | 0.66 | 0.72 | 0.92 | 0.88 | 0.75 | 0.82 |
| Empty metal/wood seats | 0.15 | 0.19 | 0.22 | 0.39 | 0.38 | 0.30 | 0.305 |
| Empty – fabric upholstered | 0.49 | 0.66 | 0.80 | 0.88 | 0.82 | 0.70 | 0.84 |
| People (adults) (Misc.) | 0.25 | 0.35 | 0.42 | 0.46 | 0.5 | 0.5 | 0.44 |

The page does not state units for "People (adults)"; see Q3.

**C. Montana State Univ., EELE 217 (R. C. Maher) lecture notes, "Table 12.5.1, Representative Sabine absorptivities and absorptions".** Confidence: **Medium–Low**. Values were extracted via a summarizer, and the fetch tool flagged apparent typos elsewhere in the table. — [EELE 217 Reverb Topics](https://www.montana.edu/rmaher/eele217_fl19/lectures/lecture_12a.html)

| Material | 125 | 250 | 500 | 1k | 2k | 4k | Mid |
|---|---|---|---|---|---|---|---|
| Acoustic tile, suspended | 0.40 | 0.50 | 0.60 | 0.75 | 0.70 | 0.60 | 0.675 |
| Carpet, heavy on concrete | 0.02 | 0.06 | 0.14 | 0.35 | 0.60 | 0.65 | 0.245 |
| Glass, windowpane | 0.35 | 0.25 | 0.18 | 0.12 | 0.07 | 0.04 | 0.15 |
| Concrete, poured, unpainted | 0.01 | 0.01 | 0.02 | 0.02 | 0.02 | 0.02 | 0.02 |
| Occupied audience, orchestra, chorus | 0.40 | 0.55 | 0.80 | 0.95 | 0.90 | 0.85 | 0.875 |

**D. Wood floor (Everest, *Master Handbook of Acoustics*, 4th ed., Appendix A, "Floor: wood").** 0.15 / 0.11 / 0.10 / 0.07 / 0.06 / 0.07 (mid 0.085). The appendix reportedly cites a "Compendium, ref 9-1". The same six numbers appear as "Wooden floor on joists" in an akustik.ua table hosted by the University of Thessaly. Confidence: **Low–Medium**: I could not open the GlobalSpec page (HTTP 403), so the values come from a search-result summary. They do agree with sengpielaudio "Wood on joists". — [GlobalSpec: Master Handbook of Acoustics App. A](https://www.globalspec.com/reference/69007/203279/appendix-a-selected-absorption-coefficients); [Univ. of Thessaly eclass PDF](https://eclass.uth.gr/modules/document/file.php/ARCH_U_109/ENG_datakoustik_web_absorption_data_eng.pdf); [sengpielaudio](https://sengpielaudio.com/calculator-RT60Coeff.htm)

**E. Engineering ToolBox (single broadband ranges only, no octave bands).** Concrete block painted 0.05–0.07; floor, concrete or terrazzo 0.02; gypsum board 12 mm 0.04–0.07; glass, ordinary windows 0.1–0.2; carpet heavy on concrete 0.3–0.6; carpet heavy on foam rubber 0.5–0.7; linoleum/asphalt/rubber/cork tiles on concrete 0.03; wood floor 0.06–0.1; acoustic tiles 0.4–0.8; "Persons, each" 0.2–0.5 (units unstated). No original source is cited. Confidence: **Low**. Use only as a sanity range. — [Engineering ToolBox](https://www.engineeringtoolbox.com/accoustic-sound-absorption-d_68.html)

**F. Armstrong World Industries, "UL Classified Acoustical Performance Summary" brochure (official PDF, read directly).** Header: "Sound Absorption Coefficient – E-400 Mounting" (E-400 = suspended ceiling with 400 mm plenum, per ASTM E795). Footnotes: (A) "These are representative data for the product family. Sound absorption test data for specific item tested…"; (B) data per ASTM C423; (D) NRC/CAC per ASTM E1264. Confidence: **High** (manufacturer primary data; family-representative). — [Armstrong UL Acoustical Performance Summary (PDF)](https://www.armstrongceilings.com/content/dam/armstrongceilings/commercial/north-america/brochures/ul-classified-acoustical-performance-summary-brochure.pdf)

| Product family (Mineral Fiber section) | 125 | 250 | 500 | 1k | 2k | 4k | NRC | CAC | Mid |
|---|---|---|---|---|---|---|---|---|---|
| Fine Fissured™ (e.g., item 1728 family) | 0.30 | 0.35 | 0.59 | 0.71 | 0.69 | 0.58 | 0.55 | 35 | 0.65 |
| Fine Fissured™ School Zone® | 0.29 | 0.30 | 0.65 | 0.91 | 0.85 | 0.79 | 0.70 | 40 | 0.78 |
| Fine Fissured School Zone AirAssure® | 0.29 | 0.30 | 0.65 | 0.91 | 0.85 | 0.79 | 0.70–0.75 | 42–45 | 0.78 |
| Cirrus® | 0.32 | 0.31 | 0.59 | 0.93 | 1.00 | 0.99 | 0.70 | 35 | 0.76 |
| Cirrus® High NRC | 0.33 | 0.39 | 0.85 | 1.00 | 0.96 | 0.96 | 0.75 | 35 | 0.925 |
| Dune™ | 0.39 | 0.35 | 0.60 | 0.60 | 0.51 | 0.34 | 0.50 | 30–35 | 0.60 |
| Mesa™ | 0.35 | 0.40 | 0.67 | 0.78 | 0.76 | 0.67 | 0.60 | 33–35 | 0.725 |
| Ultima® | 0.32 | 0.33 | 0.67 | 0.97 | 0.96 | 0.93 | 0.75 | 35 | 0.82 |
| Ceramaguard® Fine Fissured™ | 0.28 | 0.27 | 0.43 | 0.72 | 0.92 | 0.86 | 0.55 | 38–40 | 0.575 |

- Distributor listing: Armstrong item 1728 (Fine Fissured 24×24×5/8") is NRC 0.55, CAC 33. I did not open this listing myself; it comes from a search summary. — [Armstrong Fine Fissured product page](https://www.armstrongceilings.com/commercial/en.findproductpage.html?lineId=18)

### Inferences
- **Suspended mineral-fiber ACT:** the sources agree on a mid-frequency (500–1k) value of about **0.60–0.82**. By source: Hall/HyperPhysics 0.65, Montana 0.675, pyroomacoustics fissured 0.64, Armstrong Fine Fissured 0.65, Armstrong School Zone 0.78. The low-frequency value (125 Hz) differs a lot: Armstrong gives about 0.30, while Hall gives 0.5 and sengpiel "Acoustic Ceiling Tiles" gives 0.70.
- **Painted CMU:** the two US tables agree (Hall and sengpiel, mid 0.065). The European pyroomacoustics data has no CMU entry. Unpainted CMU is far more absorptive (mid ≈ 0.30), so the paint condition matters a lot.
- **Ordinary window glass:** the US tables give mid 0.15 (Hall, sengpiel, Montana). pyroomacoustics/Vorländer `glass_window` gives mid 0.035. This is a roughly 4× disagreement, and the model is sensitive to it if window area is large. Record both values and choose one explicitly.
- **Gypsum 1/2 in. on studs:** Hall and sengpiel agree (mid 0.045). pyroomacoustics `plasterboard` (double layer, insulated) is similar (0.05).
- **Carpet:** "on concrete, no pad" falls between mid 0.14 and 0.275 depending on source and carpet type. "With pad/foam" is about 0.45–0.66.
- **Wood gym floor:** no source found is specifically for a gym floor. Proxies range from mid 0.05 (pyroomacoustics, on sleepers over concrete) to 0.085 (wood on joists) to 0.20 (Hall "platform floor, wooden", which is an elevated platform and probably not representative).

### Gaps
- I could not access Long, *Architectural Acoustics*; Egan, *Architectural Acoustics*; or Harris, *Handbook of Acoustical Measurements and Noise Control*. No values are attributed to them here.
- I could not open the Armstrong item-level data sheet text for item 1728 (pdftotext extracted no absorption text). Its octave-band values are therefore family-representative only.
- I found no dedicated data for VCT as distinct from "vinyl/linoleum tile on concrete", for sealed versus unpainted concrete, or for hardwood gym flooring systems (e.g., maple on sleepers with pads).
- I found no octave-band data for typical school desk-and-chair combos. The closest are the pyroomacoustics plastic/wooden chair entries (per m², at 2 seats/m²) and Hall's "wood seating, unoccupied".

## Q3: Per-person absorption (seated student / standing person), m² sabins per person

### Takeaway
I found no freely accessible standard that tabulates per-pupil absorption by octave band; DIN 18041 and ÖNORM B 8115-3 contain such values but are paywalled. Available evidence points to roughly **0.4–0.5 m² per seated person at 500–1000 Hz**: a derivation from pyroomacoustics per-area audience data, and sengpiel's "People (adults)" row if read as m². One lecture table gives a higher combined value, about 0.85–0.95 m², for a "single person or heavily upholstered seat".

### Cited Findings
- Montana State EELE 217 Table 12.5.1 (Sabine absorptions in m²). "Single person or heavily upholstered seat": 0.40 / 0.70 / 0.85 / 0.95 / 0.90 / 0.80 m², mid 0.90 m². "Wooden chair, table, furnishing, for one person": 0.02 / 0.03 / 0.05 / 0.08 / 0.08 / 0.05 m², mid 0.065 m². Confidence: **Medium–Low** (summarizer extraction). — [EELE 217 Reverb Topics](https://www.montana.edu/rmaher/eele217_fl19/lectures/lecture_12a.html)
- sengpielaudio "People (adults)": 0.25 / 0.35 / 0.42 / 0.46 / 0.5 / 0.5, mid 0.44. The row is listed under "Miscellaneous" and the page states no units. Confidence: **Low** for units. — [sengpielaudio](https://sengpielaudio.com/calculator-RT60Coeff.htm)
- pyroomacoustics `audience_2_m2` per-area coefficients are 0.87 (500 Hz) and 0.99 (1 kHz) at 2 persons/m², which implies about 0.44 and 0.50 m² per person. `audience_wooden_chairs_2_m2` implies 0.39 and 0.49 m² per person (person plus wooden chair). These per-person figures are derived; the source values are **High** confidence. — [materials.json](https://raw.githubusercontent.com/LCAV/pyroomacoustics/master/pyroomacoustics/data/materials.json)
- A web Sabine calculator gives about 4.5 ft² sabins (≈ 0.42 m²) per seated adult as an approximate mid-frequency value. This comes from a search summary and no primary source is cited. Confidence: **Low**. — [calculator.academy Sabine calculator](https://calculator.academy/sabine-reverberation-time-calculator/)
- Engineering ToolBox: "Persons, each" 0.2–0.5, no frequency and no units. Confidence: **Low**. — [Engineering ToolBox](https://www.engineeringtoolbox.com/accoustic-sound-absorption-d_68.html)
- Austrian classroom compliance study (Ambros, Kraync, Reuter, Forum Acusticum/EAA 2026). It calculates occupied RT with ÖNORM B 8115-3 (2023) using "a fixed per-pupil absorption", taking "the average value for a child up to (and including) 4th grade". It assumes 20 children and treats fixed person-absorption assumptions as a source of error. The numeric per-child values are not reproduced in the paper text I extracted. — [Ambros et al., EAA 2026 paper 000171](https://dael.euracoustics.org/confs/fa2026/data/articles/000171.pdf)
- DIN 18041:2016 lists an informative annex of example absorption tables, but the standard is paywalled and no values were obtained. — [DIN 18041 store page](https://www.din.de/en/wdc-beuth:din21:245356770)
- Beranek (JASA 2006) compares per-person and per-unit-area methods for audience absorption. I did not retrieve numeric values. — noted via search only; no URL fetched.

### Inferences
- For a seated student in a hard plastic or wood chair, a defensible mid-frequency (500–1k) range is **≈ 0.4–0.5 m² per person**. This is supported by the pyroomacoustics derivation (0.44–0.50) and by the sengpiel adults row (0.44, if its units are m²).
- The Montana 0.85–0.95 m² value combines a person with a *heavily upholstered* seat, so it is likely an upper bound for a classroom.
- Children are smaller than adults and likely absorb less per person. ÖNORM B 8115-3 gives grade-dependent child values, but I could not obtain the numbers.
- Standing persons: I found no octave-band source for standing persons.

### Gaps
- Per-pupil octave-band values from DIN 18041 (Annex) and ÖNORM B 8115-3 are paywalled and were not obtained.
- I found no source for standing-person absorption.
- I did not retrieve Long or Egan's per-person sabin tables (often quoted as several ft² sabins per person).
- The units of sengpiel's "People (adults)" row are unconfirmed.
