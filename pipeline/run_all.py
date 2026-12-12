"""Run the national pipeline state by state. Resumable: finished steps are skipped, failures are logged
and the loop continues. Every school always appears on the map (from NCES); states whose noise/building
step hasn't run yet are marked "processing pending" and get wide ranges.

  python pipeline/run_all.py VA            # just Virginia
  python pipeline/run_all.py VA,MD,DC      # a few states
  python pipeline/run_all.py ALL --index-only   # scores for every state from NCES alone (pending), then export
"""
from __future__ import annotations

import datetime as dt
import importlib
import sys
import traceback

from common import RAW, STATES

download = importlib.import_module("01_download")
features = importlib.import_module("02_school_features")
index = importlib.import_module("04_national_index")
export = importlib.import_module("06_export_web")


def log(msg: str) -> None:
    line = f"{dt.datetime.now().isoformat(timespec='seconds')} {msg}"
    print(line, flush=True)
    with open(RAW / "run_all.log", "a") as f:
        f.write(line + "\n")


def main() -> None:
    arg = (sys.argv[1] if len(sys.argv) > 1 else "VA").upper()
    index_only = "--index-only" in sys.argv
    states = STATES if arg == "ALL" else arg.split(",")
    download.main(states)
    for st in states:
        try:
            if not index_only:
                features.main(st)
            index.main(st)
        except Exception:
            log(f"{st}: FAILED\n{traceback.format_exc()}")
            continue
        log(f"{st}: done")
    export.main()


if __name__ == "__main__":
    main()
