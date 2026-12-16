import { useEffect, useRef } from "react";
import { toScore } from "../lib/score";
import * as maplibregl from "maplibre-gl";
type MLMap = maplibregl.Map;
import { Protocol } from "pmtiles";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 does map work in a background module worker; let Vite bundle it and tell MapLibre where it is.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
maplibregl.setWorkerUrl(workerUrl);
import { LOAD_COLORS } from "../lib/schools";
import { isDefault, nationalWeights } from "../lib/personal";
import { useProfile } from "../store/profile";
import type { Weights } from "../lib/twin/model";

// Map color = the default score, or (with a personal profile) the parts re-weighted for that profile.
function scoreExpr(w: Weights): maplibregl.ExpressionSpecification {
  if (isDefault(w)) return ["get", "s"];
  const nw = nationalWeights(w);
  const sum = nw.outside_noise + nw.crowding + nw.school_size || 1;
  return ["/", ["*", 100, ["+", ["*", nw.outside_noise, ["get", "cn"]], ["*", nw.crowding, ["get", "cc"]], ["*", nw.school_size, ["get", "cs"]]]], sum];
}
const colorFor = (w: Weights): maplibregl.ExpressionSpecification => ["step", scoreExpr(w), LOAD_COLORS[0], 12.5, LOAD_COLORS[1], 25, LOAD_COLORS[2], 37.5, LOAD_COLORS[3], 50, LOAD_COLORS[4], 62.5, LOAD_COLORS[5], 75, LOAD_COLORS[6], 87.5, LOAD_COLORS[7]];

/*
  The national school map: one dot per public school, colored by its median Sensory Load
  (plasma: deep purple = calmer, bright yellow = more overwhelming). Schools whose state isn't processed yet are hollow rings.
  Data: /data/schools.pmtiles (one file; the browser downloads only the small pieces it needs).
*/

/*
  Terrain basemap (the same everywhere on the globe, and in light and dark mode, since the map is data):
  - OpenFreeMap "liberty": land cover (woods, grass, sand, ice), water, roads, labels.
  - Natural Earth II shaded relief (part of liberty) made stronger at country/continent zoom.
  - Hillshade from open elevation data (Tilezen terrain tiles on AWS Open Data), so mountains and valleys
    still show when zoomed in, where the Natural Earth image fades out.
  - State/province borders (admin level 4) for every country: solid lines from zoom 3; county lines hidden.
  - Ocean and lakes light blue.
*/
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const MAP_COLORS = { water: "#a8d4f0", stateBorder: "#5b5346", hillShadow: "#4a4036", hillHighlight: "#ffffff" };

function paintBasemap(m: maplibregl.Map) {
  const has = (id: string) => Boolean(m.getLayer(id));
  if (has("water")) m.setPaintProperty("water", "fill-color", MAP_COLORS.water);
  if (has("natural_earth")) m.setPaintProperty("natural_earth", "raster-opacity", ["interpolate", ["linear"], ["zoom"], 0, 0.9, 5, 0.7, 7, 0.25]);
  if (has("boundary_3")) {
    m.setFilter("boundary_3", ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]]);
    m.setLayerZoomRange("boundary_3", 2.5, 24);
    m.setPaintProperty("boundary_3", "line-dasharray", [1, 0]); // solid
    m.setPaintProperty("boundary_3", "line-color", MAP_COLORS.stateBorder);
    m.setPaintProperty("boundary_3", "line-opacity", 0.75);
    m.setPaintProperty("boundary_3", "line-width", ["interpolate", ["linear"], ["zoom"], 3, 0.6, 7, 1.3, 12, 2]);
  }
  if (m.getSource("terrain")) return;
  m.addSource("terrain", {
    type: "raster-dem",
    tiles: [TERRAIN_TILES],
    encoding: "terrarium",
    tileSize: 256,
    maxzoom: 13,
    attribution: "Terrain: Tilezen (AWS Open Data)",
  });
  // just above the land colors, below water, roads, borders and labels
  const before = has("park") ? "park" : m.getStyle().layers.find((l) => l.type !== "background" && l.type !== "raster")?.id;
  m.addLayer({
    id: "hillshade",
    type: "hillshade",
    source: "terrain",
    paint: { "hillshade-shadow-color": MAP_COLORS.hillShadow, "hillshade-highlight-color": MAP_COLORS.hillHighlight, "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 4, 0.25, 10, 0.45] },
  }, before);
}

let protocolAdded = false;
// OpenFreeMap: free, no key. "liberty" has land cover colors and shaded relief; paintBasemap() adds hillshade + borders.
const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const FALLBACK_STYLE = "https://demotiles.maplibre.org/style.json";

export type MapSelection = { id: string; name: string; score: number; lo: number; hi: number; pending: boolean };
// name/score are optional: without them the school is highlighted but no popup is shown.
export type FlyTarget = { lon: number; lat: number; id: string; name?: string; score?: number; lo?: number; hi?: number };
export type Nearby = MapSelection & { lon: number; lat: number; km: number };

// Straight-line distance in km between two points (haversine), for "schools near you".
function km(a: [number, number], b: [number, number]) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// Small popup over the selected school: name, score, range and a link to the profile. Built with text nodes
// (never HTML strings), so a school name can't inject markup.
function popupContent(s: { id: string; name: string; score: number; lo: number; hi: number }, open: (id: string) => void) {
  const box = document.createElement("div");
  box.className = "st-popup";
  const name = document.createElement("strong");
  name.textContent = s.name;
  const score = document.createElement("div");
  score.textContent = `${Math.round(toScore(s.score))}/100 SenseTwin Score · likely ${Math.round(toScore(s.hi))}–${Math.round(toScore(s.lo))}`;
  const link = document.createElement("button");
  link.type = "button";
  link.textContent = "Open school profile →";
  link.onclick = () => open(s.id);
  box.append(name, score, link);
  return box;
}

export default function SchoolMap({
  center = [-78.6, 37.9],
  zoom = 6.2,
  onSelect,
  flyTo,
  locate,
  onNearby,
  onOpen,
  className = "",
}: {
  center?: [number, number];
  zoom?: number;
  onSelect: (s: MapSelection) => void;
  flyTo?: FlyTarget | null;
  /** A location to find schools around (from "Use my location"); t makes repeated requests distinct. */
  locate?: { lon: number; lat: number; t: number } | null;
  onNearby?: (schools: Nearby[]) => void;
  onOpen?: (id: string) => void;
  className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const weights = useProfile((st) => st.profile.weights);
  const weightsRef = useRef(weights);
  weightsRef.current = weights;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const popup = useRef<maplibregl.Popup | null>(null);
  const ready = useRef(false); // true once the style and school layers exist (first "load"); tiles may still be loading
  const youAreHere = useRef<maplibregl.Marker | null>(null);
  // Highlight a school (ring + white halo) and show its popup.
  const highlight = (m: MLMap, s: { id: string; name?: string; score?: number; lo?: number; hi?: number }, at: [number, number]) => {
    for (const l of ["schools-selected", "schools-selected-halo"]) if (m.getLayer(l)) m.setFilter(l, ["==", ["to-string", ["get", "id"]], String(s.id)]);
    // after the map redraws, note whether the ring is really on screen (tests check this)
    m.once("idle", () => {
      if (el.current) el.current.dataset.selectedDrawn = String(m.getLayer("schools-selected") ? m.queryRenderedFeatures({ layers: ["schools-selected"] }).length : 0);
    });
    popup.current?.remove();
    if (s.name == null || s.score == null || s.lo == null || s.hi == null) return;
    popup.current = new maplibregl.Popup({ offset: 14, closeButton: true, maxWidth: "260px" })
      .setLngLat(at)
      .setDOMContent(popupContent({ id: s.id, name: s.name, score: s.score, lo: s.lo, hi: s.hi }, (id) => onOpenRef.current?.(id)))
      .addTo(m);
  };

  useEffect(() => {
    if (!el.current) return;
    if (!protocolAdded) {
      maplibregl.addProtocol("pmtiles", new Protocol().tile);
      protocolAdded = true;
    }
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLE,
      center,
      zoom,
      attributionControl: { compact: true },
      fadeDuration: reduceMotion ? 0 : 300,
    });
    map.current = m;
    ready.current = false;
    m.once("load", () => (ready.current = true));
    // Keep the map credits collapsed behind the (i) button so they don't cover the map (tap it to read them).
    m.once("load", () => {
      const a = el.current?.querySelector(".maplibregl-ctrl-attrib");
      a?.classList.remove("maplibregl-compact-show");
      a?.removeAttribute("open");
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    let triedFallback = false;
    m.on("error", (e: maplibregl.ErrorEvent) => {
      // If the basemap can't load, switch to MapLibre's demo tiles so the school dots still show.
      if (!triedFallback && /style|tiles\.openfreemap/.test(String(e.error?.message ?? ""))) {
        triedFallback = true;
        m.setStyle(FALLBACK_STYLE);
      }
    });

    m.on("style.load", () => {
      paintBasemap(m);
      if (m.getSource("schools")) return;
      m.addSource("schools", {
        type: "vector",
        url: `pmtiles://${location.origin}/data/schools.pmtiles`,
        attribution: "Schools: NCES · Noise: BTS · Buildings: © Overture Maps (ODbL)",
      });
      const color = colorFor(weightsRef.current);
      const radius: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 4, 2, 8, 4, 12, 8];
      // processed schools: filled dots with a thin outline so pale (calm) dots stay visible
      m.addLayer({
        id: "schools-done",
        type: "circle",
        source: "schools",
        "source-layer": "schools",
        filter: ["==", ["get", "p"], 0],
        paint: { "circle-color": color, "circle-radius": radius, "circle-stroke-color": "#1c2327", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 5, 0.3, 10, 1], "circle-stroke-opacity": 0.6 },
      });
      // processing pending: hollow rings, so they never look like finished estimates
      m.addLayer({
        id: "schools-pending",
        type: "circle",
        source: "schools",
        "source-layer": "schools",
        filter: ["==", ["get", "p"], 1],
        paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 1.5, 8, 3, 12, 7], "circle-stroke-color": "#4f5a5f", "circle-stroke-width": 0.8, "circle-stroke-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0.18, 9, 0.45] },
      });
      // selected school: white halo + dark ring, drawn on top so it's easy to spot. (The size must be its own zoom
      // curve: MapLibre rejects a zoom curve nested inside math like ["+", curve, 7], which silently dropped these layers.)
      const ringRadius: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 4, 9, 8, 11, 12, 15];
      m.addLayer({
        id: "schools-selected-halo",
        type: "circle",
        source: "schools",
        "source-layer": "schools",
        filter: ["==", ["get", "id"], ""],
        paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ringRadius, "circle-stroke-color": "#ffffff", "circle-stroke-width": 7 },
      });
      m.addLayer({
        id: "schools-selected",
        type: "circle",
        source: "schools",
        "source-layer": "schools",
        filter: ["==", ["get", "id"], ""],
        paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ringRadius, "circle-stroke-color": "#15131a", "circle-stroke-width": 3 },
      });
      for (const layer of ["schools-done", "schools-pending"]) {
        m.on("click", layer, (e: maplibregl.MapLayerMouseEvent) => {
          const p = e.features?.[0]?.properties;
          if (!p) return;
          const at = (e.features![0].geometry as GeoJSON.Point).coordinates as [number, number];
          highlight(m, { id: p.id, name: p.n, score: p.s, lo: p.lo, hi: p.hi }, at);
          onSelectRef.current({ id: p.id, name: p.n, score: p.s, lo: p.lo, hi: p.hi, pending: p.p === 1 });
        });
        m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
      }
    });
    // Test hook + accessibility: mark the map once school dots are actually on screen.
    m.on("idle", () => {
      if (el.current && m.getLayer("schools-done") && m.queryRenderedFeatures({ layers: ["schools-done", "schools-pending"] }).length > 0) {
        el.current.dataset.schoolsRendered = "true";
      }
    });
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // re-color when the profile changes
  useEffect(() => {
    const m = map.current;
    if (m?.getLayer("schools-done")) m.setPaintProperty("schools-done", "circle-color", colorFor(weights));
  }, [weights]);

  useEffect(() => {
    const m = map.current;
    if (!m || !flyTo) return;
    const go = () => {
      highlight(m, flyTo, [flyTo.lon, flyTo.lat]);
      const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      m[reduceMotion ? "jumpTo" : "flyTo"]({ center: [flyTo.lon, flyTo.lat], zoom: Math.max(m.getZoom(), 12) });
    };
    // Don't wait for every tile ("idle" can take long on slow connections): the style + school layers are enough.
    if (ready.current) go();
    else m.once("load", go);
  }, [flyTo]);

  /*
    "Use my location": center the map there, then list the closest schools among the dots now on screen.
    The location stays in this browser (it is never sent to our server). If too few schools are in view
    (rural areas), zoom out once and look again.
  */
  useEffect(() => {
    const m = map.current;
    if (!m || !locate) return;
    const here: [number, number] = [locate.lon, locate.lat];
    youAreHere.current?.remove();
    const dot = document.createElement("div");
    dot.className = "st-you-are-here";
    dot.setAttribute("aria-label", "Your location");
    youAreHere.current = new maplibregl.Marker({ element: dot }).setLngLat(here).addTo(m);
    const search = (zoom: number, retry: boolean) => {
      m.jumpTo({ center: here, zoom });
      m.once("idle", () => {
        const seen = new Map<string, Nearby>();
        for (const f of m.queryRenderedFeatures({ layers: ["schools-done", "schools-pending"] })) {
          const p = f.properties as { id: string; n: string; s: number; lo: number; hi: number; p: number };
          if (seen.has(p.id)) continue;
          const at = (f.geometry as GeoJSON.Point).coordinates as [number, number];
          seen.set(p.id, { id: p.id, name: p.n, score: p.s, lo: p.lo, hi: p.hi, pending: p.p === 1, lon: at[0], lat: at[1], km: km(here, at) });
        }
        const near = [...seen.values()].sort((a, b) => a.km - b.km).slice(0, 5);
        if (near.length < 3 && retry) return search(zoom - 2.5, false);
        onNearby?.(near);
      });
    };
    const go = () => search(11.5, true);
    if (m.isStyleLoaded() && m.getLayer("schools-done")) go();
    else m.once("idle", go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locate]);

  return <div ref={el} className={className} role="region" aria-label="Map of public schools colored by estimated sensory load. Use the search box to find a school by keyboard." />;
}
