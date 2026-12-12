# School Acoustics Standards, Facade Noise Reduction, and Space Guidelines (U.S.)

Confidence key: **high** = primary source text read directly; **medium** = reliable secondary source (e.g., ASA/ICC publication or official agency page) citing the primary; **low** = uncertain or unverified.

Access notes: The ANSI webstore preview PDFs for ANSI/ASA S12.60-2010 Part 1 returned HTTP 403 (and an HTML block page via curl). FAA AC 150/5000-9B was not reachable with WebFetch (403), but I downloaded it with curl and read the text directly. codes.iccsafe.org (IBC text) returned 403. eCFR redirected to a bot-block page, so I read 14 CFR Part 150 App. A on Cornell LII instead. Maine DOE space guidelines returned 403.

## 1. ANSI/ASA S12.60-2010 Part 1: background noise and reverberation limits for core learning spaces

### Takeaway
I could not read the standard itself because it is paywalled and the preview was blocked. Two reliable secondary sources agree on the values:
- **Background noise:** 35 dBA, one-hour average, for core learning spaces up to 20,000 ft³; 40 dBA for core learning spaces over 20,000 ft³.
- **Reverberation time:** 0.6 s for spaces under 10,000 ft³ (283 m³) and 0.7 s for 10,000–20,000 ft³. It is averaged over the 500, 1000 and 2000 Hz octave bands and measured in unoccupied, furnished rooms.

All values are **medium** confidence.

### Cited Findings
- **Reverberation, from an Acoustical Society of America publication (medium).** Brill (2018), *Acoustics Today*, quoting the 2010 standard: "This standard also states that the maximum reverberation time averaged over the 500, 1,000, and 2,000 Hz octave bands should be less than or equal to 0.6 second in classrooms with an enclosed volume less than 10,000 feet3 (283 meters3) or less than or equal to 0.7 second for classrooms larger than 10,000 feet3 but smaller than 20,000 feet3." — [Brill, Acoustics Today 14(3), 2018](https://acousticstoday.org/wp-content/uploads/2018/09/Building-a-Sound-Future-for-Students-Considering-the-Acoustics-in-Occupied-Active-Classrooms-Laura-C.-Brill.pdf)
- **Background noise, same source (medium).** "The current standard recommends that the A-weighted sound level measured in an unoccupied classroom with ventilation (mechanical) systems on should not exceed 35 dB(A) (ANSI/Acoustical Society of America [ASA], 2010)." — [Brill, Acoustics Today 2018](https://acousticstoday.org/wp-content/uploads/2018/09/Building-a-Sound-Future-for-Students-Considering-the-Acoustics-in-Occupied-Active-Classrooms-Laura-C.-Brill.pdf)
- **District guideline that tabulates the ANSI values (Chicago Public Schools, medium):**
  - Fig. 2.7A, background noise: "35 dBA (NC-30)" for small classrooms, large classrooms and core learning spaces. The limit is 40 dBA (NC-35) for "core learning spaces over 20,000 ft³, assembly spaces, and multipurpose rooms."
  - Fig. 2.7E, RT60: 0.6 s for spaces under 10,000 ft³; 0.7 s for 10,000–20,000 ft³; over 20,000 ft³ is set case by case.
  - Fig. 2.7B/C, exterior noise: "The loudest 1 hr. average Leq from an exterior noise source shall not exceed 35 dBA" for classrooms and core spaces up to 20,000 ft³, and 40 dBA for larger spaces.
  - Facade: "Exterior windows/ doors must have a minimum STC 45 rating" (LEED v4 Enhanced). Sites within 0.5 mile of a major noise source should get an exterior noise survey.
  - Source: [CPS Design & Construction Guidelines – Acoustics](https://www.cps.edu/inactive/design-and-construction/new-construction-guidelines/general-standards/acoustics/)
  - Note that CPS defines RT60 using only the 500 Hz octave band ("within the 500 Hz octave band frequencies"), which differs from the 500/1000/2000 Hz definition in Brill.
- **Peer-reviewed JASA paper (medium).** "ANSI S12.60 states that RTs at the mid-frequency octave bands of 500, 1000, and 2000 Hz should not exceed 0.6 s for classrooms smaller than 283 m^3." — [JASA 150(2):864 (2021), Speech and noise levels measured in occupied K–12 classrooms](https://pubs.aip.org/asa/jasa/article-pdf/150/2/864/15354171/864_1_online.pdf) (search snippet only, not fully read).
- **Unoccupied and furnished condition (medium).** A manufacturer summary says the standard gives 0.6 s "in an unoccupied, furnished classroom with a volume under 10,000 cubic feet," and 0.7 s for 10,000–20,000 ft³. — [Armstrong, Classroom acoustics ANSI standard](https://www.armstrong.com/en-us/articles/classroom-acoustics-ansi-standard.html) (search snippet)
- **Adaptability requirement (medium).** The 2010 edition added that core learning spaces under 10,000 ft³ be readily adaptable to reverberation times as low as 0.3 s. — [American Academy of Audiology position statement](https://www.audiology.org/wp-content/uploads/2021/05/ClassroomAcousticsPosStatem.pdf_539953c8796547.05480496.pdf) (search snippet)
- **Legal status (medium).** The standard is voluntary unless a code, ordinance or contract adopts it. — [Armstrong](https://www.armstrong.com/en-us/articles/classroom-acoustics-ansi-standard.html); also Brill: "does not prescribe enforceable requirements."
- **Official product pages (not readable).** The ANSI webstore preview pages exist for "ANSI/ASA S12.60-2010 Part 1" and the reaffirmed "(R2015)" edition, but both returned 403. — [preview 2010](https://webstore.ansi.org/preview-pages/ASA/preview_ANSI+ASA+S12.60-2010+Part+1.pdf), [preview R2015](https://webstore.ansi.org/preview-pages/ASA/preview_ANSI%2BASA%2BS12.60-2010%2BPart%2B1%2B%28R2015%29.pdf)

### Inferences
- For an evidence table, the safe values are:
  - **Background noise:** 35 dBA (one-hour average Leq, unoccupied, HVAC on) for core learning spaces ≤ 20,000 ft³ (566 m³), and 40 dBA for spaces over 20,000 ft³.
  - **Reverberation time:** ≤ 0.6 s for < 10,000 ft³ (283 m³) and ≤ 0.7 s for 10,000–20,000 ft³ (283–566 m³), in unoccupied, furnished rooms at 500, 1000 and 2000 Hz.
- My recollection is that the standard's Table 1 also has C-weighted limits (55 dBC / 60 dBC), and that the RT criterion applies to each of the three bands rather than their average. I could not verify either point, so neither is listed as a finding. Brill says "averaged over"; other sources say "at" the bands.
- The "40 dBA" figure belongs to core learning spaces over 20,000 ft³. It is **not** a limit for the 10,000–20,000 ft³ band.

### Gaps
- I did not read the standard text itself (paywalled; preview blocked). Still unverified: exact table numbers, the C-weighted limits, and whether the RT limit applies to each band or to the average.
- U.S. Access Board classroom acoustics page: not retrieved.

## 2. Outdoor-to-indoor noise level reduction (NLR): windows open vs closed

### Takeaway
Primary federal sources give these figures:
- **EPA 1974 "Levels" document:** about 15 dB with windows open and 25 dB with windows closed (national average). Warm climates are 12 / 24 dB and cold climates 17 / 27 dB.
- **FHWA 2011 noise guidance:**
  - 10 dB with windows open, for all building types.
  - 20 dB for light-frame buildings with ordinary sash windows closed.
  - 25 dB for light-frame buildings with storm windows, and for masonry with single glazing.
  - 35 dB for masonry with double glazing.
- **14 CFR Part 150:** normal construction gives an NLR of 20 dB. Schools in DNL 65–75 dB zones need NLR 25 / 30 dB.
- **FAA AC 150/5000-9B (2022):** an educational facility counts as non-compatible if interior Leq over the school day is 45 dB or higher with windows closed. Sound insulation must get the interior below 45 dB and improve NLR by at least 5 dB.

### Cited Findings
- **EPA 1974, Table II "Relationship Between Indoor and Outdoor Levels" (high).** The table is reproduced from EPA 550/9-74-004 on the Noise Pollution Clearinghouse library copy:

  | Climate | Windows Opened | Windows Closed |
  |---|---|---|
  | Warm Climate | 12 dB | 24 dB |
  | Cold Climate | 17 dB | 27 dB |
  | Approximate National Average | 15 dB | 25 dB |

  The same document identifies "Leq(24) < 45 dB" for "Other indoor areas with human activities such as schools, etc." (Table VIII), and an outdoor limit of 55 dB in "sensitive areas (residences, schools, and hospitals)." — [EPA Levels Document (NPC Library copy)](https://nonoise.org/library/levels/levels.htm)
  - Caveat: this is a secondary host (nonoise.org), but the content is the EPA document's text, so I rated it high.
- **FHWA, Table 6 "Building Noise Reduction Factors" (high).**
  - Values: All / windows open = **10 dB**; light frame, ordinary sash (closed) = **20 dB**; light frame, storm windows = **25 dB**; masonry, single glazed = **25 dB**; masonry, double glazed = **35 dB**.
  - Note to the table: "The windows shall be considered open unless there is firm knowledge" that they are kept closed almost every day of the year.
  - Same page, Table 5 (23 CFR 772 Table 1): Activity Category D (interior of schools, among others) = **Leq(h) 52 dBA** / L10(h) 55 dBA.
  - Source: [FHWA Highway Traffic Noise: Analysis and Abatement Guidance](https://www.fhwa.dot.gov/Environment/noise/regulations_and_guidance/analysis_and_abatement_guidance/polguide02.cfm)
- **14 CFR Part 150, Appendix A, Table 1 (high, Cornell LII copy of the CFR).**
  - Schools row: Ldn below 65 = Y; 65–70 = N(1); 70–75 = N(1); 75–80, 80–85 and over 85 = N.
  - Note (1): "Where the community determines that residential or school uses must be allowed, measures to achieve outdoor to indoor Noise Level Reduction (NLR) of at least 25 dB and 30 dB should be incorporated into building codes…"
  - The same note says normal residential construction is expected to provide an NLR of 20 dB. Requirements are therefore often stated as 5, 10 or 15 dB over standard construction, and normally assume mechanical ventilation and closed windows year-round.
  - Source: [14 CFR App. A to Part 150 (LII)](https://www.law.cornell.edu/cfr/text/14/appendix-A_to_part_150)
- **FAA AC 150/5000-9B, "Guidelines for Sound Insulation" (6/8/2022), §6.4.2.1 (high, PDF text read directly).**
  - §6.4.2.1: "For educational facilities, the structure must have interior noise levels that are Leq 45 dB based on the length of the school day, or greater with the windows closed, to be considered non-compatible."
  - §6.5.1.1: the goal is "to attain an average interior noise level below DNL/CNEL 45 dB and at least a 5 dB NLR."
  - Footnote 40: "The 45 dB standard has been adopted by the FAA for interior noise based on 46 Federal Register 8316 (January 26, 1981). It was further clarified in 1992 by the Federal Interagency Committee on Noise (FICON) findings that 45 dB is the interior noise level that will accommodate indoor conversations or sleep."
  - §8.6.3: for educational facilities, "Leq8 represents the single noise level equivalent to noise over the 8 hours of a school day."
  - Source: [FAA AC 150/5000-9B (PDF)](https://www.faa.gov/documentLibrary/media/Advisory_Circular/150-5000-9B-Sound-Insulation-2022.pdf)
- **FICON 1992 (not verified directly).** The FAA cites FICON 1992 for the 45 dB interior criterion (footnote above). I did not find the commonly cited "~15 dB open / ~25 dB closed" figures in FICON itself. That pair matches the EPA 1974 national average. — [FICON 1992 (FAA host)](https://www.faa.gov/fican/about_ficon_findings_1992.pdf) (not read)
- **Open-window insulation in the research literature (medium).** "the insulation of an open window has been generally accepted as being 10-15 dBA." — [Napier University repository (Waters-Fuller et al.)](https://napier-repository.worktribe.com/output/246785/openclosed-window-research-sound-insulation-through-ventilated-domestic-windows) (search snippet; UK study)

### Inferences
- A defensible range for "windows open" is **10–15 dB** (FHWA 10 dB; EPA national average 15 dB; warm-climate EPA 12 dB).
- For "windows closed, typical construction," the range is **20–25 dB** (Part 150 "normal construction" 20 dB; EPA national average 25 dB; FHWA light-frame closed sash 20 dB). Upgraded facades reach about 35 dB (FHWA masonry double glazed).
- Example: an exterior Leq of 60 dBA with 25 dB NLR gives roughly 35 dBA indoors, which matches the ANSI S12.60 limit. With windows open (10–15 dB), the same exterior level gives about 45–50 dBA indoors.
- The "~25 dB closed / ~15 dB open" pair commonly attributed to FICON 1992 appears to come from EPA 1974. Cite EPA for those numbers.

### Gaps
- I did not read the FICON 1992 full text, so it is unverified whether FICON states its own NLR values.
- I did not find an ANSI S12.60 annex on exterior noise or facade NLR because the standard was inaccessible. The CPS page reports a 35 dBA exterior-source Leq limit and STC 45 facades.
- I found no NCHRP school-specific NLR document.

## 3. U.S. school gross floor area per student

### Takeaway
The best citable national figures are School Planning & Management (SP&M) medians. The 20th Annual School Construction Report covers schools completed in 2014: **elementary 188, middle 173.4, high 180 ft² per student** (medium confidence; trade-magazine survey reprinted on Spaces4Learning). Earlier SP&M medians are much lower, and the CDE (California Department of Education) table below gives them.

### Cited Findings
- **SP&M 20th Annual School Construction Report, 2014 completions (medium).** Quotes:
  - "the median elementary school provided 188 square feet for each student"
  - "the median middle school provides 173.4 square feet per student"
  - "The median high school provides 180 square feet per student"
  - Source: [Spaces4Learning, "School Costs" (07/01/2015)](https://spaces4learning.com/Articles/2015/07/01/School-Costs.aspx)
- **California Department of Education table of SP&M national medians, citing Abramson (high for the CDE page; medium for the underlying data).** Table 1(a–c), in ft² per student:

  | Year | Elementary (national) | Elementary (CA LPP) | Middle (national) | Middle (CA LPP) | High (national) | High (CA LPP) |
  |---|---|---|---|---|---|---|
  | 1987 | 90 | 59 | 111 | 80 | 153 | 95 |
  | 1997 | 119 | 73 | 146 | 80 | 185 | 95 |
  | 2006 | 122 | 73 | 144 | 80 | 167 | 95 |

  - LPP is California's Lease Purchase Program; its allowances are what School Facility Program (SFP) grants are based on.
  - Table 2 gives 2006 medians for four western states (CA, NV, AZ, HI): 88 elementary, 106 middle, 120 high.
  - The data come from Abramson, "Giving Students Some Space" (SP&M, May 2006), and the "12th Annual School Construction Report" (Feb 2007).
  - Source: [CDE, "Complete Schools" / space per student](https://www.cde.ca.gov/ls/fa/completesch.asp)
- **Education Week (1999), secondary (low).** A search snippet gave a 1999 national median of 120 ft² per student for elementary, 141.7 for middle and 178.3 for high. — [Education Week, Feb 1999](https://www.edweek.org/leadership/school-construction-in-u-s-tops-15-billion/1999/02) (not opened)

### Inferences
- The median varies a lot by year and survey sample. Elementary ranges from 122 (2006) to 188 (2014), so the student should cite a specific year rather than a single "typical" value.
- The California LPP allowances are a state funding entitlement, not gross building area as built. Label them that way.

### Gaps
- I could not get the latest SP&M report (2020s editions) directly.
- State DOE standards were not verified: the Maine Space Allocation Guidelines (10/22/2025) PDF returned 403, and I did not search Virginia.
- I found no NCES/NCEF value for ft² per student.

## 4. Corridor width and corridor crowding guidance

### Takeaway
- The IBC requires **72 inches** minimum corridor width in Group E (educational) occupancies where the corridor serves 100 or more occupants, and 44 inches generally (medium). The table number is 1020.2 in the 2015/2018 IBC and **1020.3** in the 2021/2024 IBC, where 1020.2 is the fire-resistance table. The code text was blocked, so this comes from secondary sources.
- For crowding, the HCM (Highway Capacity Manual, based on Fruin's research) walkway levels of service run from LOS A (> 60 ft² per pedestrian) to LOS F (≤ 8 ft² per pedestrian), as reproduced by NYC DCP (2006) (medium).
- I did not verify Fruin's original 1971 thresholds.

### Cited Findings
- **IBC corridor width (medium).** Secondary summaries of IBC Table 1020.3 list "Group E corridor with occupant load ≥ 100: 72 in (1829 mm)" and "General minimum corridor width … 44 in (1118 mm)." — [gocodebook California Building Code summary](https://gocodebook.com/us/california/california-building-code/means-of-egress/exit-access-travel-and-corridors/corridors-aisles-and-egress-balconies); [open-exam-prep ARE study guide](https://open-exam-prep.com/study-guides/are-pa/ch06-egress-life-safety/egress-capacity-stairs)
- **Earlier ICC wording.** An ICC committee document (2011) phrases the row as "Group E with a corridor having a required capacity of 100 or more" = 72 inches. — [ICC BU_09_06_11](https://www3.iccsafe.org/cs/committeeArea/pdf_file/BU_09_06_11.pdf) (search snippet)
- **ICC 2021 IBC Means of Egress slides (high for the table numbering only).** The deck labels Table 1020.2 as "Corridor Fire-Resistance Rating," which confirms that the width table moved to 1020.3 in 2021. — [ICC 2021 IBC Means of Egress (PDF)](https://iccsafe.org/wp-content/uploads/2021-IBC-Means-of-Egress.pdf)
- **HCM walkway LOS criteria (medium), Table 2.1, "Average Flow LOS Criteria for Walkways and Sidewalks."** NYC DCP notes the HCM pedestrian method "is mainly derived from John Fruin's research."

  | LOS | Space (ft²/person) | Flow rate (people/min/ft) | Speed (ft/s) |
  |---|---|---|---|
  | A | > 60 | ≤ 5 | > 4.25 |
  | B | > 40–60 | > 5–7 | > 4.17–4.25 |
  | C | > 24–40 | > 7–10 | > 4.00–4.17 |
  | D | > 15–24 | > 10–15 | > 3.75–4.00 |
  | E | > 8–15 | > 15–23 | > 2.50–3.75 |
  | F | ≤ 8 | variable | ≤ 2.50 |

  Source: [NYC DCP Pedestrian LOS Study Phase I, Ch. 2 (April 2006)](https://www.nyc.gov/assets/planning/download/pdf/plans/transportation/td_pedloschaptertwo.pdf)
- **Fruin standing-area value.** An FHWA summary says Fruin, Ketcham and Hecht "advocate the use of 7 ft2/person for standing area on a street corner, rather than the HCM value of 5 ft2/person." — [FHWA-RD-98-107, section 3](https://www.fhwa.dot.gov/publications/research/safety/pedbike/98107/section3.cfm) (search snippet)
- **Older HCM walkway thresholds (medium).** An FHWA summary of the older HCM gives walkway LOS A ≥ 130 ft²/person and LOS F ≤ 8 ft²/person. The space values for LOS A were revised between HCM editions. — [FHWA-RD-98-107](https://www.fhwa.dot.gov/publications/research/safety/pedbike/98107/section3.cfm) (search snippet)

### Inferences
- Metric conversions (my arithmetic, not from a source): 72 in = 1.83 m and 44 in = 1.12 m. For LOS, 60 ft² ≈ 5.6 m², 24 ft² ≈ 2.2 m², 15 ft² ≈ 1.4 m² and 8 ft² ≈ 0.74 m² per person.
- The HCM thresholds apply to outdoor walkways and sidewalks. Applying them to school hallways during class change is an analogy and should be labeled as such.

### Gaps
- I could not read the official IBC code text (codes.iccsafe.org returned 403). Local amendments such as Chicago and Minnesota can change the table.
- I did not verify Fruin's original 1971 walkway LOS thresholds (often quoted as LOS A ≥ 35 ft²/person through F < 5 ft²/person) against *Pedestrian Planning and Design*. Do not cite them without checking the book.
- I found no U.S. school-specific corridor crowding standard (ft² per student in corridors).
