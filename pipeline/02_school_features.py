"""Step 2: measure what public data says about the outside of each school.

A) Outside transportation noise (BTS National Transportation Noise Map 2022, 24-hour LAeq, all modes).
   BTS publishes this as map tiles where each color is one official decibel band (legend below, read from
   the DOT-hosted service's legend). We look up the LOUDEST band within 100 m of the school point.
   Transparent = below the mapped threshold (< 45 dB): stored as a band of 35-45 dB with a flag, never 0.
   BTS caveat (shown in the app): modeled average-day noise for tracking trends, not a measurement at a site.

B) Building size (Overture Maps buildings, release in common.py), via DuckDB reading only small areas.
   Per school: total footprint of buildings within 150 m, the main (largest) building polygon, and height /
   number of floors when known. Flags: "floors unknown", "no building within 150 m".

Results are cached per state in data/processed/features/<STATE>.json; tiles and building queries are cached
in data/raw so re-runs are fast. Resumable: cells already done are skipped.
"""
from __future__ import annotations

import math
import sys
from collections import defaultdict

import cv2
import numpy as np

from common import BTS_TILES, OVERTURE_RELEASE, PROCESSED, RAW, http_get, read_json, write_json

# ---------------- A) noise ----------------

# Official legend (BGR colors of the swatches) -> (low dB, high dB). "> 90" is capped at 100 for ranges.
NOISE_BANDS = {
    (7, 193, 255): (45.0, 50.0),
    (0, 128, 255): (50.0, 55.0),
    (0, 0, 255): (55.0, 60.0),
    (153, 51, 255): (60.0, 70.0),
    (204, 0, 163): (70.0, 80.0),
    (204, 0, 82): (80.0, 90.0),
    (255, 0, 0): (90.0, 100.0),
}
BELOW_THRESHOLD = (35.0, 45.0)
ZOOM = 12  # deepest cached level; ~30 m per pixel in Virginia, about the native resolution of the data
TILE_CACHE = RAW / "bts_tiles"


def lonlat_to_pixel(lon: float, lat: float, z: int) -> tuple[float, float]:
    """Web-Mercator: longitude/latitude -> global pixel coordinates at zoom z (256-px tiles)."""
    n = 256 * 2**z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return x, y


_tiles: dict[tuple[int, int], np.ndarray | None] = {}


def tile(tx: int, ty: int) -> np.ndarray | None:
    """One 256x256 BGRA tile, cached on disk. None = no tile (no mapped noise there)."""
    key = (tx, ty)
    if key in _tiles:
        return _tiles[key]
    path = TILE_CACHE / f"{ZOOM}_{ty}_{tx}.png"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            path.write_bytes(http_get(f"{BTS_TILES}/{ZOOM}/{ty}/{tx}"))
        except Exception:
            path.write_bytes(b"")  # 404 = no data in this tile
    data = path.read_bytes()
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_UNCHANGED) if data else None
    _tiles[key] = img
    return img


def noise_at(lon: float, lat: float, radius_m: float = 100.0) -> dict:
    """Loudest BTS noise band within radius_m of a point."""
    px, py = lonlat_to_pixel(lon, lat, ZOOM)
    m_per_px = 156543.03392 * math.cos(math.radians(lat)) / 2**ZOOM
    r = radius_m / m_per_px
    best, unknown_colors = None, 0
    for gy in range(int(py - r), int(py + r) + 1):
        for gx in range(int(px - r), int(px + r) + 1):
            if (gx + 0.5 - px) ** 2 + (gy + 0.5 - py) ** 2 > r * r:
                continue
            img = tile(gx // 256, gy // 256)
            if img is None:
                continue
            b, g, rr, a = img[gy % 256, gx % 256]
            if a == 0:
                continue
            band = NOISE_BANDS.get((int(b), int(g), int(rr)))
            if band is None:
                unknown_colors += 1
                continue
            if best is None or band[0] > best[0]:
                best = band
    if best is None:
        return {"low": BELOW_THRESHOLD[0], "high": BELOW_THRESHOLD[1], "below_threshold": True, "unknown_colors": unknown_colors}
    return {"low": best[0], "high": best[1], "below_threshold": False, "unknown_colors": unknown_colors}


# ---------------- B) buildings ----------------

CELL_DEG = 0.5      # group schools into ~50 km cells; one Overture query per cell that only keeps buildings near a school
                    # (2-3x faster than 0.1-degree cells; checked identical on all 243 DC schools)
SEARCH_M = 150.0


def duck():
    import duckdb
    con = duckdb.connect()
    # Path-style S3 URLs: some home networks fail to resolve the bucket's own hostname.
    con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';"
                "SET s3_url_style='path'; SET geometry_always_xy=true; SET threads=4; SET http_retries=5;"
                "SET enable_object_cache=true;")
    return con


def buildings_for_cell(con, schools: list[dict]) -> dict[str, dict]:
    """Query Overture once for a group of nearby schools; summarize buildings within 150 m of each."""
    pad = 0.0025  # ~200 m, a bit more than the 150 m search radius
    xmin = min(s["LONCOD"] for s in schools) - pad
    xmax = max(s["LONCOD"] for s in schools) + pad
    ymin = min(s["LATCOD"] for s in schools) - pad
    ymax = max(s["LATCOD"] for s in schools) + pad
    # only buildings whose box touches the ~200 m box around some school (the cell's outer box lets DuckDB skip files)
    near_any = " OR ".join(
        f"(bbox.xmin < {s['LONCOD'] + pad} AND bbox.xmax > {s['LONCOD'] - pad} AND bbox.ymin < {s['LATCOD'] + pad} AND bbox.ymax > {s['LATCOD'] - pad})"
        for s in schools)
    rows = con.execute(f"""
        SELECT id, height, num_floors, class,
               ST_Area_Spheroid(geometry) AS m2,
               ST_X(ST_Centroid(geometry)) AS cx, ST_Y(ST_Centroid(geometry)) AS cy,
               ST_AsGeoJSON(ST_SimplifyPreserveTopology(geometry, 0.00002)) AS geom
        FROM read_parquet('s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=buildings/type=building/*', hive_partitioning=1)
        WHERE bbox.xmin < {xmax} AND bbox.xmax > {xmin} AND bbox.ymin < {ymax} AND bbox.ymax > {ymin}
          AND ({near_any})
          AND ST_Area_Spheroid(geometry) > 40
    """).fetchall()
    out = {}
    for s in schools:
        lat, lon = s["LATCOD"], s["LONCOD"]
        kx = 111320 * math.cos(math.radians(lat))
        near = []
        for (bid, h, nf, cls, m2, cx, cy, geom) in rows:
            # distance from school point to building centroid, minus an allowance for building size
            d = math.hypot((cx - lon) * kx, (cy - lat) * 110540) - math.sqrt(m2 / math.pi)
            if d <= SEARCH_M:
                near.append({"id": bid, "height": h, "floors": nf, "class": cls, "m2": m2, "dist": d, "geom": geom})
        if not near:
            out[s["NCESSCH"]] = {"found": False}
            continue
        near.sort(key=lambda b: -b["m2"])
        main = near[0]
        out[s["NCESSCH"]] = {
            "found": True,
            "main_m2": round(main["m2"]),
            "all_m2": round(sum(b["m2"] for b in near)),
            "n_buildings": len(near),
            "main_class": main["class"],
            "height_m": round(main["height"], 1) if main["height"] else None,
            "floors": int(main["floors"]) if main["floors"] else None,
            "main_geom": main["geom"],
        }
    return out


RAW_RASTERS = RAW / "bts" / "state"
MODEL_UNCERTAINTY_DB = 5.0  # assumption: +/- range around a BTS modeled value (BTS gives no site-level error)


def noise_from_raw(st: str, schools: list[dict], radius_m: float = 100.0) -> dict[str, dict] | None:
    """Exact BTS values (dB, 30 m cells) from the raw state raster exported from the BTS geodatabase:
    gdal_translate "OpenFileGDB:<gdb>:<ST>_rail_road_aviation_noise" data/raw/bts/state/<ST>.tif
    Returns None if that state's raster isn't available (then the map-tile bands are used)."""
    path = RAW_RASTERS / f"{st}.tif"
    if not path.exists():
        return None
    import rasterio
    from rasterio.warp import transform
    out = {}
    with rasterio.open(path) as ds:
        xs, ys = transform("EPSG:4326", ds.crs, [s["LONCOD"] for s in schools], [s["LATCOD"] for s in schools])
        cell = abs(ds.res[0])
        r = int(math.ceil(radius_m / cell))
        yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
        inside = (xx**2 + yy**2) * cell * cell <= radius_m**2
        for s, x, y in zip(schools, xs, ys):
            row, col = ds.index(x, y)
            a = ds.read(1, window=rasterio.windows.Window(col - r, row - r, 2 * r + 1, 2 * r + 1), boundless=True, fill_value=ds.nodata)
            v = a[inside & (a < 1e30) & (a > 0)]
            if v.size == 0:
                out[s["NCESSCH"]] = {"low": BELOW_THRESHOLD[0], "high": BELOW_THRESHOLD[1], "below_threshold": True, "method": "raw raster"}
            else:
                m = float(v.max())
                out[s["NCESSCH"]] = {"low": round(max(m - MODEL_UNCERTAINTY_DB, 35.0), 1), "high": round(m + MODEL_UNCERTAINTY_DB, 1),
                                     "value": round(m, 1), "below_threshold": False, "method": "raw raster"}
    return out


def main(st: str) -> None:
    schools = read_json(RAW / "nces" / f"{st}.json")["schools"]
    out_path = PROCESSED / "features" / f"{st}.json"
    feats: dict = read_json(out_path) if out_path.exists() else {}

    # A) noise: exact raw raster values when available, otherwise the official map-tile bands
    raw = noise_from_raw(st, schools)
    for s in schools:
        if raw is not None:
            feats.setdefault(s["NCESSCH"], {})["noise"] = raw[s["NCESSCH"]]
            continue
        f = feats.setdefault(s["NCESSCH"], {})
        if "noise" not in f:
            f["noise"] = noise_at(s["LONCOD"], s["LATCOD"])
    write_json(out_path, feats)
    print(f"{st}: noise sampled for {len(schools)} schools")

    # B) buildings, one query per cell, saving after each cell so a crash loses little
    cells = defaultdict(list)
    for s in schools:
        if "building" not in feats[s["NCESSCH"]]:
            cells[(math.floor(s["LONCOD"] / CELL_DEG), math.floor(s["LATCOD"] / CELL_DEG))].append(s)
    if not cells:
        print(f"{st}: buildings already done")
        return
    con = duck()
    for i, (cell, group) in enumerate(sorted(cells.items())):
        try:
            res = buildings_for_cell(con, group)
        except Exception as e:
            print(f"  cell {cell}: FAILED ({type(e).__name__}); will retry on next run")
            continue
        for sid, b in res.items():
            feats[sid]["building"] = b
        write_json(out_path, feats)
        print(f"  cell {i + 1}/{len(cells)}: {len(group)} schools", flush=True)
    done = sum(1 for f in feats.values() if "building" in f)
    print(f"{st}: buildings for {done}/{len(schools)} schools")


if __name__ == "__main__":
    main((sys.argv[1] if len(sys.argv) > 1 else "VA").upper())
