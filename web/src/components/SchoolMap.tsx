import { useEffect, useRef } from "react";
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
  (light = calmer, dark = more overwhelming). Schools whose state isn't processed yet are hollow rings.
  Data: /data/schools.pmtiles (one file; the browser downloads only the small pieces it needs).
*/

let protocolAdded = false;
// OpenFreeMap: free, no key. "positron" is their quiet grayscale style, so the school colors stand out.
const STYLE = "https://tiles.openfreemap.org/styles/positron";
const FALLBACK_STYLE = "https://demotiles.maplibre.org/style.json";

export type MapSelection = { id: string; name: string; score: number; lo: number; hi: number; pending: boolean };

export default function SchoolMap({
  center = [-78.6, 37.9],
  zoom = 6.2,
  onSelect,
  flyTo,
  className = "",
}: {
  center?: [number, number];
  zoom?: number;
  onSelect: (s: MapSelection) => void;
  flyTo?: { lon: number; lat: number; id: string } | null;
  className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const weights = useProfile((st) => st.profile.weights);
  const weightsRef = useRef(weights);
  weightsRef.current = weights;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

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
    // Phones: keep the map credits collapsed behind the (i) button so they don't cover the map.
    if (matchMedia("(max-width: 767px)").matches) {
      m.once("load", () => {
        const a = el.current?.querySelector(".maplibregl-ctrl-attrib");
        a?.classList.remove("maplibregl-compact-show");
        a?.removeAttribute("open");
      });
    }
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
      if (m.getSource("schools")) return;
      m.addSource("schools", {
        type: "vector",
        url: `pmtiles://${location.origin}/data/schools.pmtiles`,
        attribution: "Schools: NCES EDGE 2024-25 · Noise: BTS/USDOT · Buildings: © Overture Maps (ODbL)",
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
      m.addLayer({
        id: "schools-selected",
        type: "circle",
        source: "schools",
        "source-layer": "schools",
        filter: ["==", ["get", "id"], ""],
        paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["+", radius, 5], "circle-stroke-color": "#6e2b57", "circle-stroke-width": 3 },
      });
      for (const layer of ["schools-done", "schools-pending"]) {
        m.on("click", layer, (e: maplibregl.MapLayerMouseEvent) => {
          const p = e.features?.[0]?.properties;
          if (!p) return;
          m.setFilter("schools-selected", ["==", ["get", "id"], p.id]);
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
      if (m.getLayer("schools-selected")) m.setFilter("schools-selected", ["==", ["get", "id"], flyTo.id]);
      const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      m[reduceMotion ? "jumpTo" : "flyTo"]({ center: [flyTo.lon, flyTo.lat], zoom: Math.max(m.getZoom(), 12) });
    };
    if (m.isStyleLoaded()) go();
    else m.once("idle", go);
  }, [flyTo]);

  return <div ref={el} className={className} role="region" aria-label="Map of public schools colored by estimated sensory load. Use the search box to find a school by keyboard." />;
}
