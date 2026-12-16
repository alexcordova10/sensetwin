"""Step 8: state outlines for the national map (green states with borders, light-blue ocean).

Source: U.S. Census Bureau, 2024 Cartographic Boundary Files, GeoPackage, 1:5,000,000
  https://www2.census.gov/geo/tiger/GENZ2024/gpkg/cb_2024_us_all_5m.zip   (public domain, U.S. government work)
Cartographic boundary files are the Census Bureau's generalized outlines made for maps: the coastline is
clipped to the shore, so states end at the ocean instead of at the 3-mile water boundary.

Writes web/public/data/basemap/states.geojson: one polygon per state + DC + Puerto Rico, simplified to about
250 m (plenty for a national map; ~200 KB gzipped) and coordinates rounded to 4 decimals (~10 m), with STUSPS and NAME only.
The download is cached in data/raw/census/ (not committed).

Run: python pipeline/08_basemap.py
"""
from __future__ import annotations

import json
import zipfile

import pyogrio

from common import RAW, WEB_DATA, http_get

URL = "https://www2.census.gov/geo/tiger/GENZ2024/gpkg/cb_2024_us_all_5m.zip"
KEEP_OUTSIDE_STATES = {"DC", "PR"}  # the 50 states plus these (NCES lists schools in both)


def round_coords(g):
    """Round every coordinate to 4 decimals (~10 m) to keep the file small."""
    if isinstance(g, (list, tuple)) and g and isinstance(g[0], (int, float)):
        return [round(g[0], 4), round(g[1], 4)]
    return [round_coords(x) for x in g]


def main() -> None:
    raw = RAW / "census"
    raw.mkdir(parents=True, exist_ok=True)
    zpath = raw / "cb_2024_us_all_5m.zip"
    if not zpath.exists():
        zpath.write_bytes(http_get(URL, timeout=300))
    with zipfile.ZipFile(zpath) as z:
        gpkg_name = next(n for n in z.namelist() if n.endswith(".gpkg"))
        z.extract(gpkg_name, raw)
    gpkg = raw / gpkg_name
    layer = next(name for name, _ in pyogrio.list_layers(gpkg) if "_state_" in name)
    # This GeoPackage uses lower-case field names (the shapefile edition uses upper case).
    states = pyogrio.read_dataframe(gpkg, layer=layer, columns=["stusps", "name", "statefp"], force_2d=True)
    states = states.rename(columns={"stusps": "STUSPS", "name": "NAME", "statefp": "STATEFP"})
    states = states[(states.STATEFP.astype(int) <= 56) | states.STUSPS.isin(KEEP_OUTSIDE_STATES)]
    states = states.to_crs(4326)
    # Simplify in an equal-area projection (metres), keeping shared borders from drifting much.
    states["geometry"] = states.to_crs(5070).geometry.simplify(250, preserve_topology=True).to_crs(4326)
    features = []
    for _, r in states.sort_values("STUSPS").iterrows():
        geo = r.geometry.__geo_interface__
        features.append({"type": "Feature", "properties": {"STUSPS": r.STUSPS, "NAME": r.NAME},
                         "geometry": {"type": geo["type"], "coordinates": round_coords(geo["coordinates"])}})
    out = WEB_DATA / "basemap" / "states.geojson"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"type": "FeatureCollection",
                               "source": "U.S. Census Bureau, 2024 Cartographic Boundary Files (GeoPackage, 1:5,000,000)",
                               "features": features}, separators=(",", ":")))
    print(f"wrote {out} ({len(features)} states, {out.stat().st_size / 1e3:.0f} KB) from layer {layer}")


if __name__ == "__main__":
    main()
