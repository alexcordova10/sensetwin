"""Step 10 summary: the headline numbers for the whole country, written to reports/summary_numbers.md.
Every number is counted from data/processed/index/*.json (run 04_national_index.py first), so it can be regenerated.

    python pipeline/07_summary.py
"""
from __future__ import annotations

import datetime as dt
from collections import Counter

import numpy as np

from common import PROCESSED, STATES, read_json

ROOT = PROCESSED.parents[1]


def main() -> None:
    rows, per_state = [], {}
    flags = Counter()
    for st in STATES:
        p = PROCESSED / "index" / f"{st}.json"
        if not p.exists():
            continue
        sch = read_json(p)["schools"]
        done = [r for r in sch.values() if not r["pending"]]
        per_state[st] = (len(sch), len(done), sum(r["fixes_help_most"] for r in done),
                         float(np.median([r["score"][1] for r in done])) if done else None)
        for r in done:
            rows.append(r)
            flags.update(r["flags"])

    total = sum(v[0] for v in per_state.values())
    processed = len(rows)
    width = [r["score"][2] - r["score"][0] for r in rows]
    noise_mapped = sum(1 for r in rows if r["sources"]["outside_noise"] == "public data" and r["inputs"]["outside_noise_db"][1] >= 45)
    help_most = sum(r["fixes_help_most"] for r in rows)
    drivers = Counter(max(r["drivers"], key=r["drivers"].get) for r in rows)

    lines = [
        "# SenseTwin: summary numbers",
        "",
        f"_Generated {dt.date.today().isoformat()} by `pipeline/07_summary.py` from data/processed/index. Estimates, not measurements._",
        "",
        "## Coverage",
        "",
        f"- Public schools on the map: **{total:,}** in {len(per_state) - ('DC' in per_state)} states{' + DC' if 'DC' in per_state else ''} (NCES EDGE 2024–25).",
        f"- Fully processed (noise + building data): **{processed:,}** ({100 * processed / max(total, 1):.1f}%)."
        + ("" if processed == total else " The rest show \"processing pending\" with wide ranges."),
        "",
        "## What the estimates say (processed schools)",
        "",
        f"- Median SenseTwin Score (100 = calmest): **{100 - np.median([r['score'][1] for r in rows]):.0f}/100** (10th–90th percentile of schools: "
        f"{100 - np.percentile([r['score'][1] for r in rows], 90):.0f}–{100 - np.percentile([r['score'][1] for r in rows], 10):.0f}).",
        f"- Typical uncertainty: the likely range is {np.median(width):.0f} points wide (median), {np.percentile(width, 90):.0f} points at the 90th percentile.",
        f"- Schools where the transportation noise map shows ≥ 45 dB nearby: **{noise_mapped:,}** ({100 * noise_mapped / max(processed, 1):.1f}%).",
        f"- What lowers the score most: " + ", ".join(f"{k.replace('_', ' ')} at {v:,} schools" for k, v in drivers.most_common()) + ".",
        f"- \"Where fixes could help most\" (stable in their state's top fifth in ≥ 80% of draws): **{help_most:,}** schools.",
        "",
        "## Data flags",
        "",
        *[f"- {k}: {v:,}" for k, v in flags.most_common()],
        "",
        "## By state",
        "",
        "| state | schools | processed | fixes could help most | median SenseTwin Score |",
        "|---|---|---|---|---|",
        *[f"| {st} | {v[0]:,} | {v[1]:,} | {v[2]:,} | {'' if v[3] is None else f'{100 - v[3]:.0f}'} |" for st, v in sorted(per_state.items())],
        "",
    ]
    out = ROOT / "reports" / "summary_numbers.md"
    out.write_text("\n".join(lines))
    print("wrote", out, f"({processed:,}/{total:,} processed)")


if __name__ == "__main__":
    main()
