"""Run step 2 (noise + buildings) for many states at once. Each state is its own process, so a slow or failed state
doesn't stop the others; everything is resumable (re-run to finish failed cells). Biggest states start first.

    python pipeline/run_features_parallel.py ALL 8      # all states, 8 at a time
"""
from __future__ import annotations

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import RAW, STATES

HERE = Path(__file__).resolve().parent


def run(st: str) -> tuple[str, int]:
    with open(RAW / f"features_{st}.log", "a") as log:
        p = subprocess.run([sys.executable, str(HERE / "02_school_features.py"), st], stdout=log, stderr=subprocess.STDOUT)
    return st, p.returncode


def main() -> None:
    arg = (sys.argv[1] if len(sys.argv) > 1 else "ALL").upper()
    workers = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    states = STATES if arg == "ALL" else arg.split(",")
    size = {st: len(json.load(open(RAW / "nces" / f"{st}.json"))["schools"]) for st in states}
    with ThreadPoolExecutor(workers) as ex:
        for st, rc in ex.map(run, sorted(states, key=lambda s: -size[s])):
            print(st, "ok" if rc == 0 else f"FAILED ({rc})", flush=True)


if __name__ == "__main__":
    main()
