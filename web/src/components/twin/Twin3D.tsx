import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { applyAffine, polygonToLngLat, type Affine } from "../../lib/georef";
import { LOAD_COLORS } from "../../lib/schools";
import acoustics from "../../data/acoustics.json";
import type { TwinRoom } from "../../lib/twin/model";

maplibregl.setWorkerUrl(workerUrl);

/*
  3D twin with MapLibre "fill-extrusion": every room outline is raised to its ceiling height (by room type) and
  colored by Sensory Load. Routes are drawn on the floor. If the plan is georeferenced it sits on the real
  building over the basemap; otherwise it is drawn at true size in a local frame on a blank background.
  Floors stack: base height = floor index x 4 m.
*/

const TYPES = (acoustics as unknown as { types: Record<string, { height_m: [number, number] }> }).types;
const heightOf = (t: string) => {
  const h = (TYPES[t] ?? TYPES.other).height_m;
  return (h[0] + h[1]) / 2;
};
// Plain background for a plan that isn't placed on the real map; uses the page background (light or dark mode).
const blankStyle = (): maplibregl.StyleSpecification => ({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": getComputedStyle(document.documentElement).getPropertyValue("--fog").trim() || "#f3f2f5" } }] });

// Local frame: plan pixels -> metres -> degrees around (0, 0), so MapLibre can draw an un-georeferenced plan.
export function localAffine(m2PerPx: number): Affine {
  const m = Math.sqrt(m2PerPx), deg = 1 / 111320;
  return [m * deg, 0, 0, 0, -m * deg, 0];
}

export default function Twin3D({
  rooms, roomSLI, affine, floorIndex = 0, route, gw, f, onRoom, live,
}: {
  rooms: TwinRoom[];
  roomSLI: Map<number, number>;
  affine: Affine;
  floorIndex?: number;
  route?: number[];
  gw: number;
  f: number;
  onRoom: (i: number) => void;
  live: boolean; // true = georeferenced (show basemap)
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const onRoomRef = useRef(onRoom);
  onRoomRef.current = onRoom;

  const fc = (): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: rooms
      .filter((r) => r.polygon && r.polygon.length >= 3)
      .map((r) => ({
        type: "Feature",
        properties: {
          i: r.i, name: r.name,
          h: (r.type === "hallway" || r.type === "lobby" ? 0.15 : heightOf(r.type)) + floorIndex * 4,
          base: floorIndex * 4,
          color: roomSLI.has(r.i) ? LOAD_COLORS[Math.max(0, Math.min(7, Math.floor(roomSLI.get(r.i)! / 12.5)))] : "#d3d9d1",
        },
        geometry: { type: "Polygon", coordinates: [polygonToLngLat(affine, r.polygon!)] },
      })),
  });
  const routeFc = (): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: route && route.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route.map((k) => applyAffine(affine, ((k % gw) + 0.5) * f, (Math.floor(k / gw) + 0.5) * f)) } }] : [],
  });

  useEffect(() => {
    if (!el.current) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const center = applyAffine(affine, (Math.max(...rooms.map((r) => r.cx)) + Math.min(...rooms.map((r) => r.cx))) / 2, (Math.max(...rooms.map((r) => r.cy)) + Math.min(...rooms.map((r) => r.cy))) / 2);
    const m = new maplibregl.Map({ container: el.current, style: live ? "https://tiles.openfreemap.org/styles/positron" : blankStyle(), center, zoom: 17.5, pitch: 55, bearing: -20, fadeDuration: reduce ? 0 : 300, attributionControl: live ? { compact: true } : false });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    m.on("load", () => {
      m.addSource("rooms", { type: "geojson", data: fc() });
      m.addLayer({ id: "rooms", type: "fill-extrusion", source: "rooms", paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-height": ["get", "h"], "fill-extrusion-base": ["get", "base"], "fill-extrusion-opacity": 0.88 } });
      m.addSource("route", { type: "geojson", data: routeFc() });
      m.addLayer({ id: "route-casing", type: "line", source: "route", paint: { "line-color": "#fff", "line-width": 7 }, layout: { "line-join": "round", "line-cap": "round" } });
      m.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#15131a", "line-width": 4 }, layout: { "line-join": "round", "line-cap": "round" } });
      const b = new maplibregl.LngLatBounds();
      for (const f of fc().features) for (const c of (f.geometry as GeoJSON.Polygon).coordinates[0]) b.extend(c as [number, number]);
      if (!b.isEmpty()) m.fitBounds(b, { padding: 30, pitch: 55, bearing: -20, duration: 0 });
      m.on("click", "rooms", (e) => {
        const p = e.features?.[0]?.properties;
        if (p) onRoomRef.current(Number(p.i));
      });
      el.current!.dataset.rendered = "true";
    });
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [affine, live, floorIndex]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const upd = () => {
      (m.getSource("rooms") as maplibregl.GeoJSONSource | undefined)?.setData(fc());
      (m.getSource("route") as maplibregl.GeoJSONSource | undefined)?.setData(routeFc());
    };
    if (m.isStyleLoaded()) upd();
    else m.once("load", upd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomSLI, route, rooms]);

  return <div ref={el} className="h-[70vh] w-full border border-line" role="region" aria-label="3D view of the building: rooms raised to ceiling height and colored by sensory load. Room details are also in the list." />;
}
