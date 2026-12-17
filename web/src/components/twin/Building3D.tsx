import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import acoustics from "../../data/acoustics.json";
import { DOOR, type TwinRoom } from "../../lib/twin/model";
import { level } from "../../lib/twin/floors";
import { alignFloors, outlineCenter, type Alignment } from "../../lib/twin/align";
import { toScore } from "../../lib/score";
import { SourceTag } from "../ui";

/*
  The building in 3D (three.js): every floor stacked into one model you can spin around.
  - Floor surface = the heat map (rooms and hallway spots colored by SenseTwin Score, same colors as 2D).
  - Rooms = see-through boxes raised to their ceiling height (capped so floors don't overlap).
  - Sound flow (animated, simulated): dots start where the hallway is loudest (more dots where it's louder) and
    drift toward quieter spots, i.e. down the slope of the hallway noise field the model computes (sound leaking
    out of doors and spreading along corridors). Dot color = how loud it is there. Rooms pulse with rings: faster
    and brighter rings = a louder room. It shows where sound goes, not how fast (real sound moves at 343 m/s).
  - Each floor can be shown, made see-through, or hidden, to look at the floor under it.
  Drag = rotate, right-drag / two fingers = move, scroll / pinch = zoom. Click = the same as clicking the 2D map.
*/

export type Floor3D = {
  id: string;
  floor: string;
  scale: number; // m² per plan pixel
  grid: Uint16Array; gw: number; gh: number; f: number; // routing grid (plan pixels per cell = f)
  rooms: TwinRoom[];
  roomVals: Map<number, { SLI: number; L: number }>;
  cells: Float32Array | null; // load per grid cell (-1 = not a hallway spot)
  cellsL: Float32Array | null; // dBA per hallway cell
  paths?: { calm?: number[]; short?: number[] };
  pins?: { x: number; y: number; color: string }[]; // plan pixels
  selected?: number | null;
  connectors?: { name: string; kind: string; x: number; y: number }[]; // stairs / elevators (for lining floors up)
  place?: Place | null; // where the user put this floor by hand (saved with the floor)
};
export type Place = { ox: number; oz: number; rot: number };
export type StairLink = { a: { id: string; x: number; y: number }; b: { id: string; x: number; y: number } };
type Vis = "show" | "ghost" | "hide";

// Display only: rooms are drawn 3x taller than real and floors far apart, so the model reads well and you can see
// between floors. (The physics uses the real heights.)
const STRETCH = 3;
const FLOOR_GAP = 26; // metres between stacked floors on screen
const MAX_ROOM_H = 4.2 * STRETCH;
const TYPES = (acoustics as unknown as { types: Record<string, { height_m: [number, number] }> }).types;
const roomHeight = (t: string) => Math.min(MAX_ROOM_H, (STRETCH * ((TYPES[t] ?? TYPES.other).height_m[0] + (TYPES[t] ?? TYPES.other).height_m[1])) / 2);
const HALL_H = 2.8 * STRETCH; // drawn hallway height for the sound dots
const RELIEF = 3.2; // the floor's color map is also a relief: the most overwhelming spots rise this many metres
const RELIEF_SEG = 240; // relief detail (vertices across)
const NO_BOX = new Set(["hallway", "lobby", "outdoor"]); // every other detected space gets a box, labeled or not
const BG = new THREE.Color("#0d0c14");

// Plasma colors, the same 8 stops as the 2D map, blended smoothly. Load 0 = deep purple (calm), 100 = yellow.
const STOPS = ["#0d0887", "#5302a3", "#8b0aa5", "#b83289", "#db5c68", "#f48849", "#febd2a", "#f0f921"].map((h) => new THREE.Color(h));
function plasma(load: number, out = new THREE.Color()) {
  const t = Math.max(0, Math.min(1, load / 100)) * 7, i = Math.min(6, Math.floor(t));
  return out.copy(STOPS[i]).lerp(STOPS[i + 1], t - i);
}
/*
  Color scale. "Full" = the real 0-100 score (and 45-85 dBA for sound), the same as the 2D map. "Building" = stretched
  from this building's calmest to its most overwhelming spots (5th-95th percentile), so differences inside one
  building show; similar rooms really do score alike, and on the full scale they all look one color.
*/
export type Scale = { lo: number; hi: number; Llo: number; Lhi: number };
const FULL: Scale = { lo: 0, hi: 100, Llo: 45, Lhi: 85 };
const loadColor = (load: number, S: Scale, out?: THREE.Color) => plasma(((load - S.lo) / (S.hi - S.lo)) * 100, out);
const loudColor = (L: number, S: Scale, out?: THREE.Color) => plasma(((L - S.Llo) / (S.Lhi - S.Llo)) * 100, out);
// canvas pixels and the dots' shader expect sRGB numbers; three.js colors are linear inside
const SRGB = { r: 0, g: 0, b: 0 };
const srgb = (c: THREE.Color) => c.getRGB(SRGB, THREE.SRGBColorSpace);

function buildingScale(floors: Floor3D[]): Scale {
  const loads: number[] = [], Ls: number[] = [];
  for (const d of floors) {
    for (const r of d.rooms) {
      const v = d.roomVals.get(r.i);
      if (v && !NO_BOX.has(r.type)) (loads.push(v.SLI), Ls.push(v.L));
    }
    if (d.cells) for (let k = 0; k < d.cells.length; k += 3) if (d.cells[k] >= 0) (loads.push(d.cells[k]), d.cellsL && Ls.push(d.cellsL[k]));
  }
  const pct = (a: number[], q: number) => a[Math.min(a.length - 1, Math.floor(q * a.length))];
  loads.sort((a, b) => a - b);
  Ls.sort((a, b) => a - b);
  if (!loads.length) return FULL;
  let lo = pct(loads, 0.05), hi = pct(loads, 0.95), Llo = Ls.length ? pct(Ls, 0.05) : 45, Lhi = Ls.length ? pct(Ls, 0.95) : 85;
  if (hi - lo < 4) (lo -= 2), (hi += 2);
  if (Lhi - Llo < 4) (Llo -= 2), (Lhi += 2);
  return { lo, hi, Llo, Lhi };
}

const PARTICLES = 2600; // per floor (more, since they now fill the hallway's height)
const VERT = `
  attribute float size; attribute float alpha; attribute vec3 pcolor;
  uniform float scale; varying vec3 vC; varying float vA;
  void main() {
    vC = pcolor; vA = alpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(1.5, size * scale / -mv.z);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = `
  varying vec3 vC; varying float vA;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    float a = smoothstep(0.5, 0.0, r) * vA;
    gl_FragColor = vec4(vC * a, a);
  }`;

// Everything drawn for one floor, kept between renders so only colors / flows update when values change.
type FloorState = {
  key: string; data: Floor3D; idx: number; mpp: number; ox: number; oz: number;
  group: THREE.Group; slab: THREE.Mesh; slabMat: THREE.MeshBasicMaterial; tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D;
  relief: THREE.Mesh; reliefMat: THREE.MeshLambertMaterial; hcell: Float32Array; // relief height per grid cell
  boxes: Map<number, { mat: THREE.MeshBasicMaterial; edgeMat: THREE.LineBasicMaterial }>;
  walk: Uint8Array;
  // ok = cells a dot may be in (hallways + rooms that have a doorway); Lall = dBA everywhere (rooms: the room's level)
  flow: { dx: Float32Array; dy: Float32Array; cum: Float32Array; ks: Int32Array; ok: Uint8Array; Lall: Float32Array; Lref: Float32Array | null } | null;
  pt: { h: Float32Array; x: Float32Array; y: Float32Array; age: Float32Array; life: Float32Array; head: Float32Array; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial; points: THREE.Points };
  rings: { mesh: THREE.InstancedMesh; list: { x: number; y: number; z: number; R: number; period: number; amp: number; color: THREE.Color }[] };
  overlay: THREE.Group; // routes, pins
  cleanup: (() => void)[];
  S: Scale; sKey: string; // the color scale the floor was painted with
};

export default function Building3D({ floors, links = [], onPick, onPlace, label }: {
  floors: Floor3D[]; links?: StairLink[]; label: string;
  onPick?: (floorId: string, k: number, x: number, y: number) => void;
  onPlace?: (floorId: string, place: Place | null) => void; // save a floor's hand placement (null = automatic)
}) {
  const host = useRef<HTMLDivElement>(null);
  const three = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; floors: Map<string, FloorState>; links: THREE.Group; fitKey: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [vis, setVis] = useState<Record<string, Vis>>({});
  const [flowOn, setFlowOn] = useState(true);
  const [fullScale, setFullScale] = useState(false); // false = colors stretched to this building's range
  const [shownScale, setShownScale] = useState<Scale>(FULL);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [aligned, setAligned] = useState<Record<string, Alignment>>({});
  // moving a floor by hand: which floor, and where it is now (not saved until "Save")
  const [adjust, setAdjust] = useState<{ id: string; place: Place } | null>(null);
  const [bigSteps, setBigSteps] = useState(false);
  const home = useRef<{ target: THREE.Vector3; pos: THREE.Vector3 } | null>(null);

  /*
    CAD-style views: swing the camera to look straight down, or from the front / back / left / right, keeping the
    same distance and centre ("3D" = back to the starting angled view). Plan "up" is the back of the model.
    The swing takes ~0.4 s (instant with reduced motion).
  */
  function viewFrom(dir: [number, number, number] | "home") {
    const T = three.current;
    if (!T) return;
    const target = dir === "home" && home.current ? home.current.target.clone() : T.controls.target.clone();
    const dist = T.camera.position.distanceTo(T.controls.target);
    const end = dir === "home" ? (home.current?.pos.clone() ?? T.camera.position.clone()) : target.clone().add(new THREE.Vector3(...dir).normalize().multiplyScalar(dist));
    const start = T.camera.position.clone(), t0 = T.controls.target.clone(), began = performance.now();
    const dur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400;
    const step = () => {
      const u = dur ? Math.min(1, (performance.now() - began) / dur) : 1, e = u * u * (3 - 2 * u);
      T.controls.target.lerpVectors(t0, target, e);
      // move along the sphere around the target (not through it), keeping the distance
      const a = start.clone().sub(t0).normalize(), b = end.clone().sub(target).normalize();
      const r = start.distanceTo(t0) + (end.distanceTo(target) - start.distanceTo(t0)) * e;
      T.camera.position.copy(T.controls.target).add(a.lerp(b, e).normalize().multiplyScalar(r));
      if (u < 1) requestAnimationFrame(step);
    };
    step();
  }
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const visRef = useRef(vis);
  visRef.current = vis;
  const flowRef = useRef(flowOn);
  flowRef.current = flowOn;
  const ordered = [...floors].sort((a, b) => level(a.floor) - level(b.floor));

  // ---- set up the renderer, camera, controls and animation loop once ----
  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.domElement.setAttribute("aria-hidden", "true");
    renderer.domElement.style.touchAction = "none";
    el.prepend(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = BG;
    const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 5000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.49; // don't go under the ground
    controls.screenSpacePanning = true;
    const linksG = new THREE.Group();
    scene.add(linksG);
    // light for the floor relief (sky + a sun from above-front), set so flat tops keep their true color
    scene.add(new THREE.HemisphereLight("#ffffff", "#2a2733", 1.75));
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(0.35, 1, 0.45);
    scene.add(sun);
    three.current = { renderer, scene, camera, controls, floors: new Map(), links: linksG, fitKey: "" };

    const size = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
      const scale = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
      for (const F of three.current?.floors.values() ?? []) F.pt.mat.uniforms.scale.value = scale;
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();

    // ---- click = pick a spot on the top-most fully shown floor under the pointer; hover = tooltip ----
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    const hit = (ev: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const live = [...three.current!.floors.values()].filter((F) => (visRef.current[F.data.id] ?? "show") === "show");
      const hits = ray.intersectObjects(live.map((F) => F.relief), false);
      if (!hits.length) return null;
      const F = live.find((x) => x.relief === hits[0].object)!;
      const p = F.group.worldToLocal(hits[0].point.clone());
      const x = (p.x + F.ox) / F.mpp, y = (p.z + F.oz) / F.mpp;
      const cx = Math.floor(x / F.data.f), cy = Math.floor(y / F.data.f);
      if (cx < 0 || cy < 0 || cx >= F.data.gw || cy >= F.data.gh) return null;
      return { F, k: cy * F.data.gw + cx, x, y };
    };
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) return;
      const h = hit(e);
      if (h) pickRef.current?.(h.F.data.id, h.k, h.x, h.y);
    };
    let pending: PointerEvent | null = null;
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return setTip(null);
      pending = e;
    };
    const onLeave = () => setTip(null);
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);

    // ---- animation ----
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), c = new THREE.Color();
    let last = performance.now(), raf = 0, first = true;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = reduce ? 0 : Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = reduce ? 0.6 : now / 1000;
      for (const F of three.current!.floors.values()) {
        const v = visRef.current[F.data.id] ?? "show";
        F.group.visible = v !== "hide";
        const dim = v === "ghost" ? 0.18 : 1;
        if (F.reliefMat.transparent !== (v === "ghost")) {
          F.reliefMat.transparent = v === "ghost";
          F.reliefMat.opacity = v === "ghost" ? 0.15 : 1;
          F.reliefMat.depthWrite = v !== "ghost";
          F.reliefMat.needsUpdate = true;
        }
        const on = flowRef.current && F.flow != null && v !== "hide";
        F.pt.points.visible = on;
        F.rings.mesh.visible = on;
        if (!on) continue;
        stepParticles(F, dt, dim, c);
        // rings: each room pulses; a louder room pulses faster and brighter
        let n = 0;
        for (const r of F.rings.list) {
          for (const ph of [0, 0.5]) {
            const u = ((t / r.period + ph) % 1 + 1) % 1;
            const a = Math.pow(1 - u, 1.6) * r.amp * dim;
            // each wave spreads past the room's walls (to 1.7x its size) and lifts as it goes
            m4.compose(v3.set(r.x, r.y + u * 2.5 * STRETCH, r.z), q, s3.setScalar(Math.max(0.01, r.R * 1.7 * u)));
            F.rings.mesh.setMatrixAt(n, m4);
            F.rings.mesh.setColorAt(n, c.copy(r.color).multiplyScalar(a));
            n++;
          }
        }
        F.rings.mesh.count = n;
        F.rings.mesh.instanceMatrix.needsUpdate = true;
        if (F.rings.mesh.instanceColor) F.rings.mesh.instanceColor.needsUpdate = true;
      }
      // walker dots move along routes
      three.current!.scene.traverse((o) => {
        const w = o.userData.walker as { curve: THREE.Curve<THREE.Vector3>; len: number } | undefined;
        if (w) o.position.copy(w.curve.getPointAt(((t * 4.5) / w.len) % 1));
      });
      if (pending) {
        const h = hit(pending);
        const e = pending;
        pending = null;
        setTip(h ? { x: e.offsetX, y: e.offsetY, text: describe(h.F.data, h.k) } : null);
      }
      controls.update();
      renderer.render(scene, camera);
      if (first && three.current!.floors.size) {
        first = false;
        el.dataset.rendered = "true";
        if (el.parentElement?.parentElement) el.parentElement.parentElement.dataset.rendered = "true"; // the outer box tests look at
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      for (const F of three.current?.floors.values() ?? []) disposeFloor(F);
      disposeGroup(linksG);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, []);

  // ---- build / update floors whenever the data changes ----
  useEffect(() => {
    const T = three.current;
    if (!T) return;
    const seen = new Set<string>();
    // line the floors up (stairs, then matching room numbers, then outline centres)
    // (a floor being moved by hand uses its unsaved spot, so you see it move)
    const al = alignFloors(ordered.map((d) => ({ id: d.id, mpp: Math.sqrt(d.scale), rooms: d.rooms, connectors: d.connectors, place: adjust?.id === d.id ? adjust.place : d.place })));
    const sig = (a: Alignment) => `${a.method}${a.ox.toFixed(2)},${a.oz.toFixed(2)},${a.rot.toFixed(1)},${a.matches}`;
    if (al.map(sig).join("|") !== ordered.map((d) => (aligned[d.id] ? sig(aligned[d.id]) : "")).join("|")) setAligned(Object.fromEntries(ordered.map((d, i) => [d.id, al[i]])));
    const scale = fullScale ? FULL : buildingScale(ordered);
    if (JSON.stringify(scale) !== JSON.stringify(shownScale)) setShownScale(scale);
    ordered.forEach((d, idx) => {
      seen.add(d.id);
      const key = `${idx}:${d.gw}x${d.gh}:${d.rooms.length}:${d.rooms[0]?.id ?? ""}`;
      let F = T.floors.get(d.id);
      if (F && (F.key !== key || F.data.grid !== d.grid)) {
        disposeFloor(F);
        T.scene.remove(F.group);
        F = undefined;
      }
      if (!F) {
        F = buildFloor(d, idx, key, T.renderer.domElement.clientHeight / (2 * Math.tan((T.camera.fov * Math.PI) / 360)));
        T.scene.add(F.group);
        T.floors.set(d.id, F);
      }
      updateFloor(F, d, scale);
      // place the floor: drawing (x, y)·mpp − (ox, oz), turned by rot around that origin, then raised
      const a = al[idx], th = (-a.rot * Math.PI) / 180;
      const v = new THREE.Vector3(F.ox - a.ox, 0, F.oz - a.oz).applyAxisAngle(new THREE.Vector3(0, 1, 0), th);
      F.group.position.set(v.x, idx * FLOOR_GAP, v.z);
      F.group.rotation.y = th;
    });
    for (const [id, F] of T.floors) if (!seen.has(id)) {
      disposeFloor(F);
      T.scene.remove(F.group);
      T.floors.delete(id);
    }
    // stairs between floors: a vertical tube from where the route leaves one floor to where it arrives on the next
    disposeGroup(T.links);
    for (const l of links) {
      const A = T.floors.get(l.a.id), B = T.floors.get(l.b.id);
      if (!A || !B) continue;
      const pa = A.group.localToWorld(new THREE.Vector3(l.a.x * A.mpp - A.ox, 0.6, l.a.y * A.mpp - A.oz));
      const pb = B.group.localToWorld(new THREE.Vector3(l.b.x * B.mpp - B.ox, 0.6, l.b.y * B.mpp - B.oz));
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(pa, pb), 4, 0.45, 8), new THREE.MeshBasicMaterial({ color: "#ffffff" }));
      T.links.add(tube);
    }
    // frame the camera when the set of floors changes
    const fitKey = ordered.map((d) => d.id).join(",");
    if (fitKey !== T.fitKey && ordered.length) {
      T.fitKey = fitKey;
      const box = new THREE.Box3();
      for (const F of T.floors.values()) box.expandByObject(F.slab);
      box.max.y += MAX_ROOM_H; // the top floor's rooms
      const s = box.getSize(new THREE.Vector3()), cen = box.getCenter(new THREE.Vector3());
      const R = Math.max(s.x, s.z, 20);
      // far enough back that the whole stack (all floors, full height) fits in view
      const radius = Math.max(20, box.getBoundingSphere(new THREE.Sphere()).radius);
      const dist = (radius / Math.sin((T.camera.fov * Math.PI) / 360)) * 0.8;
      T.controls.target.copy(cen);
      T.camera.position.copy(cen).add(new THREE.Vector3(0.25, 0.6, 0.72).normalize().multiplyScalar(dist));
      home.current = { target: cen.clone(), pos: T.camera.position.clone() };
      T.camera.far = R * 20;
      T.camera.updateProjectionMatrix();
      T.controls.maxDistance = R * 4;
      T.controls.minDistance = 5;
    }
  });

  if (failed) return <p className="text-sm text-accent" role="status">This browser can't draw 3D (WebGL is off). Use the 2D view.</p>;

  return (
    // Phones: the controls sit above and below the model so nothing covers it or each other.
    // Wider screens (sm+): the same controls float over the model's corners.
    // data-testid / data-rendered sit on this outer box: it holds the model AND its controls
    <div className="relative flex flex-col gap-1" data-testid="building-3d">
        {/* camera views (CAD-style), one row */}
        <div className="z-10 flex flex-wrap gap-1 text-xs sm:absolute sm:right-2 sm:top-2 sm:justify-end sm:max-w-[60%] sm:text-white" role="group" aria-label="Camera view">
          {([["Top", [0, 1, 0.0001]], ["Front", [0, 0.02, 1]], ["Back", [0, 0.02, -1]], ["Left", [-1, 0.02, 0]], ["Right", [1, 0.02, 0]], ["3D", "home"]] as const).map(([name, d]) => (
            <button key={name} onClick={() => viewFrom(d as [number, number, number] | "home")} title={`View from ${name === "3D" ? "the starting angle" : name.toLowerCase()}`}
              className="px-2.5 min-h-8 border border-line bg-surface sm:bg-black/60 sm:border-white/40 hover:bg-white hover:text-black">{name}</button>
          ))}
        </div>
        {/* floors, sound flow, colors; alignment details fold away */}
        <div className="z-10 flex flex-col gap-1 text-xs text-white bg-black/80 p-1.5 sm:absolute sm:left-2 sm:top-2 sm:bg-black/60 sm:max-w-[16rem]">
          {ordered.length > 1 && [...ordered].reverse().map((d) => (
            <div key={d.id} role="radiogroup" aria-label={`Floor ${d.floor}`} className="flex items-center gap-1">
              <span className="w-9 shrink-0">Fl. {d.floor}</span>
              {(["show", "ghost", "hide"] as Vis[]).map((v) => (
                <button key={v} role="radio" aria-checked={(vis[d.id] ?? "show") === v} onClick={() => setVis((x) => ({ ...x, [d.id]: v }))}
                  className={`px-1.5 min-h-7 sm:min-h-6 border ${(vis[d.id] ?? "show") === v ? "bg-white text-black border-white" : "border-white/40"}`}>
                  {v === "show" ? "Show" : v === "ghost" ? "See-through" : "Hide"}
                </button>
              ))}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex items-center gap-1"><input type="checkbox" checked={flowOn} onChange={(e) => setFlowOn(e.target.checked)} /> Sound flow</label>
            <label className="flex items-center gap-1" title="Stretch the colors from this building's calmest to its loudest spots"><input type="checkbox" checked={!fullScale} onChange={(e) => setFullScale(!e.target.checked)} /> Stretch colors</label>
          </div>
          {ordered.length > 1 && (
            <details>
              <summary className="cursor-pointer">Floor alignment{onPlace ? " · move a floor" : ""}</summary>
              <p className="mt-1 text-white/80" data-testid="floor-alignment">
                Lined up by {ordered.slice(1).map((d) => {
                  const a = aligned[d.id];
                  return !a ? "…" : a.method === "manual" ? `your placement (fl. ${d.floor})` : a.method === "stairs" ? `matching stairs (fl. ${d.floor})` : a.method === "rooms" ? `room numbers (fl. ${d.floor}, ${a.matches} matches)` : `outline centres (fl. ${d.floor})`;
                }).join("; ")}. Mark the same stairs on each floor, or move a floor by hand. Heights ×3 for viewing.
              </p>
              {onPlace && !adjust && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {ordered.map((d) => (
                    <button key={d.id} className="px-2 min-h-6 border border-white/40" onClick={() => {
                      const a = aligned[d.id];
                      if (a) setAdjust({ id: d.id, place: { ox: a.ox, oz: a.oz, rot: a.rot } });
                    }}>Move floor {d.floor}</button>
                  ))}
                </div>
              )}
            </details>
          )}
        </div>
      {/* model + move pad share a box so the pad's corner is the model's corner on wider screens */}
      <div className="relative flex flex-col gap-1">
      <div ref={host} className="relative h-[60vh] min-h-[360px] sm:h-[70vh] sm:min-h-[420px] w-full overflow-hidden border border-line" data-testid="building-3d-canvas" role="img" aria-label={label}>
        {tip && <div className="pointer-events-none absolute z-10 bg-black/80 text-white text-xs px-2 py-1 whitespace-pre" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
        {!adjust && <div className="pointer-events-none absolute bottom-2 left-2 text-[11px] text-white/80 bg-black/50 px-2 py-1">
          <span className="sm:hidden">Drag to turn · two fingers to move or zoom</span>
          <span className="hidden sm:inline">Drag to turn · right-drag to move · scroll to zoom</span>
        </div>}
      </div>
          {adjust && (() => {
            const d = ordered.find((x) => x.id === adjust.id);
            const st = bigSteps ? 5 : 1, turn = bigSteps ? 90 : 1;
            // moving the floor +x shows it to the right: its offset goes down
            // (arrows move in the view's directions even after the floor is turned, so the shift is turned back first)
            const nudge = (dx: number, dz: number, dr: number) => setAdjust((x) => {
              if (!x) return x;
              const v = new THREE.Vector3(dx, 0, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), (x.place.rot * Math.PI) / 180);
              return { ...x, place: { ox: x.place.ox - v.x, oz: x.place.oz - v.z, rot: (((x.place.rot + dr) % 360) + 360) % 360 } };
            });
            const btn = (label: string, aria: string, fn: () => void) => <button aria-label={aria} title={aria} className="h-10 w-10 border border-white/50 hover:bg-white hover:text-black" onClick={fn}>{label}</button>;
            return (
              // phones: a compact strip under the model (arrow pad left, buttons right); sm+: over the bottom-right corner
              <div className="z-10 flex flex-row flex-wrap items-start gap-x-3 gap-y-1 bg-black/90 px-2 py-2 text-xs text-white sm:absolute sm:right-2 sm:bottom-2 sm:flex-col sm:flex-nowrap sm:bg-black/80" role="group" aria-label={`Move floor ${d?.floor}`} data-testid="move-floor">
                <div className="basis-full sm:basis-auto"><strong>Move floor {d?.floor}</strong>
                  <span className="hidden sm:block text-white/70 max-w-[13rem]">Line its stairs up with the floor below (set others to See-through).</span></div>
                {/* arrow pad: up / down / left / right, rotate in the top corners */}
                <div className="grid grid-cols-3 gap-1 w-fit text-lg">
                  {btn("⟲", "Rotate left", () => nudge(0, 0, -turn))}
                  {btn("↑", "Move up", () => nudge(0, -st, 0))}
                  {btn("⟳", "Rotate right", () => nudge(0, 0, turn))}
                  {btn("←", "Move left", () => nudge(-st, 0, 0))}
                  <span aria-hidden="true" />
                  {btn("→", "Move right", () => nudge(st, 0, 0))}
                  <span aria-hidden="true" />
                  {btn("↓", "Move down", () => nudge(0, st, 0))}
                  <span aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1"><input type="checkbox" checked={bigSteps} onChange={(e) => setBigSteps(e.target.checked)} /> big steps ({bigSteps ? "5 m, 90°" : "1 m, 1°"})</label>
                <span className="text-white/70 tabular-nums">turned {Math.round(adjust.place.rot)}°</span>
                <div className="flex flex-wrap gap-1">
                  <button className="px-2 min-h-8 bg-white text-black" onClick={() => { onPlace!(adjust.id, adjust.place); setAdjust(null); }}>Save placement</button>
                  <button className="px-2 min-h-8 border border-white/40" onClick={() => setAdjust(null)}>Cancel</button>
                  {d?.place && <button className="px-2 min-h-8 border border-white/40" onClick={() => { onPlace!(adjust.id, null); setAdjust(null); }}>Back to automatic</button>}
                </div>
                </div>
              </div>
            );
          })()}
      </div>

      <p className="mt-1 text-xs text-muted" data-testid="color-scale">
        Colors: yellow = score {Math.round(toScore(shownScale.hi))} → deep blue = {Math.round(toScore(shownScale.lo))}{fullScale ? " (full 0–100 scale)" : " (stretched to this building's range; hover for exact numbers)"}.
        Dots: sound drifting from louder to quieter spots, colored {Math.round(shownScale.Llo)}–{Math.round(shownScale.Lhi)} dBA; rings: room loudness (faster, brighter = louder). Shows where sound goes, not its speed. <SourceTag kind="simulated" />
      </p>
    </div>
  );
}

/*
  The floor relief: every grid cell gets a height from its load (on the current color scale): calm = low,
  overwhelming = high (up to RELIEF m). Walls and outside stay at 0, so they read as grooves between rooms.
  The mesh is coarser than the grid; each vertex takes the cell under it.
*/
function paintRelief(F: FloorState, d: Floor3D, S: Scale) {
  const { gw, gh, grid, cells } = d;
  for (let k = 0; k < gw * gh; k++) {
    const g = grid[k];
    let load = -1;
    if (cells && cells[k] >= 0) load = cells[k];
    else if (g && g !== DOOR) load = d.roomVals.get(g)?.SLI ?? -2;
    F.hcell[k] = load === -1 ? 0 : load === -2 ? 0.15 : 0.25 + RELIEF * Math.max(0, Math.min(1, (load - S.lo) / (S.hi - S.lo)));
  }
  const geo = F.relief.geometry as THREE.PlaneGeometry;
  const pos = geo.getAttribute("position") as THREE.BufferAttribute, col = geo.getAttribute("color") as THREE.BufferAttribute;
  const { widthSegments: sw, heightSegments: sh } = geo.parameters;
  const c = new THREE.Color(), wall = new THREE.Color("#1d1b25"), grey = new THREE.Color("#6f6c7d");
  const inside = new Uint8Array((sw + 1) * (sh + 1)); // vertex sits on a room / hallway (not wall or outside)
  for (let j = 0; j <= sh; j++)
    for (let i = 0; i <= sw; i++) {
      const v = j * (sw + 1) + i; // PlaneGeometry rows run from the top of the plan (j = 0) down
      const cx = Math.min(gw - 1, Math.floor((i / sw) * gw)), cy = Math.min(gh - 1, Math.floor((j / sh) * gh));
      const k = cy * gw + cx, g = grid[k];
      pos.setZ(v, F.hcell[k]);
      let load = -1;
      if (cells && cells[k] >= 0) load = cells[k];
      else if (g && g !== DOOR) load = d.roomVals.get(g)?.SLI ?? -2;
      inside[v] = load === -1 ? 0 : 1;
      const cc = load === -1 ? wall : load === -2 ? grey : loadColor(load, S, c);
      col.setXYZ(v, cc.r, cc.g, cc.b);
    }
  // Only draw squares that touch the building: the empty page around it is left out, so it never hides the
  // floor below (walls between rooms stay, as grooves, because those squares touch a room on one side).
  const idx: number[] = [];
  for (let j = 0; j < sh; j++)
    for (let i = 0; i < sw; i++) {
      const a = j * (sw + 1) + i, b = a + sw + 1, cc = b + 1, dd = a + 1;
      if (inside[a] || inside[b] || inside[cc] || inside[dd]) idx.push(a, b, dd, b, cc, dd);
    }
  geo.setIndex(idx);
  pos.needsUpdate = col.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
}

/*
  A room's outline in metres, always drawable: the traced outline (simplified if very detailed); if that can't be
  filled (a self-crossing trace), its convex hull; if there's no usable outline, a square of the room's area at
  its centre. So every detected space shows up as a box.
*/
function roomOutline(r: TwinRoom, mpp: number, ox: number, oz: number): THREE.Vector2[] {
  const P = (r.polygon ?? []).map(([x, y]) => new THREE.Vector2(x * mpp - ox, y * mpp - oz));
  if (P.length >= 3) {
    const step = Math.max(1, Math.floor(P.length / 120));
    const pts = P.filter((_, j) => j % step === 0);
    if (pts.length >= 3 && THREE.ShapeUtils.triangulateShape(pts, []).length > 0 && Math.abs(THREE.ShapeUtils.area(pts)) > 0.5) return pts;
    const hull = convexHull(P);
    if (hull.length >= 3) return hull;
  }
  const s = Math.max(2, Math.sqrt(Math.max(r.area_m2, 4))) / 2, cx = r.cx * mpp - ox, cz = r.cy * mpp - oz;
  return [new THREE.Vector2(cx - s, cz - s), new THREE.Vector2(cx + s, cz - s), new THREE.Vector2(cx + s, cz + s), new THREE.Vector2(cx - s, cz + s)];
}

// Convex hull (monotone chain).
function convexHull(P: THREE.Vector2[]): THREE.Vector2[] {
  const p = [...P].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: THREE.Vector2[] = [], hi: THREE.Vector2[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (const q of p.reverse()) {
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}

// One line of text for the hover tooltip.
function describe(d: Floor3D, k: number) {
  const g = d.grid[k];
  if (!g) return `Floor ${d.floor}: wall`;
  if (d.cells && d.cells[k] >= 0) {
    const hall = g !== DOOR ? d.rooms.find((r) => r.i === g)?.name : "Doorway";
    return `${hall ?? "Hallway"} (floor ${d.floor})\nScore here ${Math.round(toScore(d.cells[k]))}/100 · ${d.cellsL ? Math.round(d.cellsL[k]) : "–"} dBA`;
  }
  const r = d.rooms.find((x) => x.i === g), v = d.roomVals.get(g);
  return r ? `${r.name} (floor ${d.floor})${v ? `\nScore ${Math.round(toScore(v.SLI))}/100 · ${Math.round(v.L)} dBA` : "\nNot labeled yet: name it in “Edit plan” to get its score"}` : `Floor ${d.floor}`;
}

function buildFloor(d: Floor3D, idx: number, key: string, scale: number): FloorState {
  const mpp = Math.sqrt(d.scale);
  // the drawing is centred on the floor's own outline; the group is then moved into place (see the effect above)
  const [ox, oz] = outlineCenter({ id: d.id, mpp, rooms: d.rooms });
  const group = new THREE.Group();
  group.position.y = idx * FLOOR_GAP;
  const cleanup: (() => void)[] = [];

  // floor surface: the heat map as a texture
  const canvas = document.createElement("canvas");
  canvas.width = d.gw;
  canvas.height = d.gh;
  const ctx = canvas.getContext("2d")!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  const slabMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const Wm = d.gw * d.f * mpp, Hm = d.gh * d.f * mpp;
  const slab = new THREE.Mesh(new THREE.PlaneGeometry(Wm, Hm), slabMat);
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(Wm / 2 - ox, 0, Hm / 2 - oz);
  slab.renderOrder = 0;
  slabMat.colorWrite = false; // not drawn (no plane between floors); kept only to frame the camera
  group.add(slab);

  // the relief: same colors, raised by load (heights + colors filled in by updateFloor)
  const sw = Math.min(d.gw, RELIEF_SEG), sh = Math.max(2, Math.round((sw * d.gh) / d.gw));
  const rgeo = new THREE.PlaneGeometry(Wm, Hm, sw, sh);
  rgeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(rgeo.getAttribute("position").count * 3), 3));
  const reliefMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const relief = new THREE.Mesh(rgeo, reliefMat);
  relief.rotation.x = -Math.PI / 2;
  relief.position.copy(slab.position);
  relief.position.y = 0.02;
  relief.renderOrder = 1;
  group.add(relief);
  const hcell = new Float32Array(d.gw * d.gh);

  // walkable cells (hallways, lobbies, doorways) = where sound can flow
  const hall = new Set(d.rooms.filter((r) => r.type === "hallway" || r.type === "lobby").map((r) => r.i));
  const walk = new Uint8Array(d.gw * d.gh);
  for (let k = 0; k < walk.length; k++) walk[k] = d.grid[k] === DOOR || hall.has(d.grid[k]) ? 1 : 0;

  // rooms: see-through boxes with crisp edges
  const boxes = new Map<number, { mat: THREE.MeshBasicMaterial; edgeMat: THREE.LineBasicMaterial }>();
  for (const r of d.rooms) {
    if (NO_BOX.has(r.type)) continue;
    const pts = roomOutline(r, mpp, ox, oz);
    const h = roomHeight(r.type);
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: h, bevelEnabled: false });
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    // shape is drawn in (x, z); turn it so the extrusion goes up
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = h;
    mesh.renderOrder = 2;
    const edgeMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 });
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), edgeMat);
    edges.rotation.x = Math.PI / 2;
    edges.position.y = h;
    group.add(mesh, edges);
    boxes.set(r.i, { mat, edgeMat });
  }

  // sound particles
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3));
  geo.setAttribute("pcolor", new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3));
  geo.setAttribute("size", new THREE.BufferAttribute(new Float32Array(PARTICLES), 1));
  geo.setAttribute("alpha", new THREE.BufferAttribute(new Float32Array(PARTICLES), 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { scale: { value: scale } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 3;
  group.add(points);
  const pt = { h: new Float32Array(PARTICLES), x: new Float32Array(PARTICLES), y: new Float32Array(PARTICLES), age: new Float32Array(PARTICLES).fill(99), life: new Float32Array(PARTICLES).fill(1), head: new Float32Array(PARTICLES), geo, mat, points };

  // room rings (two per room, half a cycle apart)
  const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, Math.max(2, d.rooms.length * 2));
  ringMesh.setColorAt(0, new THREE.Color(0, 0, 0));
  ringMesh.count = 0;
  ringMesh.frustumCulled = false;
  ringMesh.renderOrder = 3;
  group.add(ringMesh);

  const overlay = new THREE.Group();
  group.add(overlay);
  cleanup.push(() => tex.dispose());
  return { key, data: d, idx, mpp, ox, oz, group, slab, slabMat, tex, ctx, relief, reliefMat, hcell, boxes, walk, flow: null, pt, rings: { mesh: ringMesh, list: [] }, overlay, cleanup, S: FULL, sKey: "" };
}

// New values for a floor (time of day, profile, changes): repaint the heat map, recolor rooms, rebuild the flow.
function updateFloor(F: FloorState, d: Floor3D, S: Scale) {
  const prev = F.data, sKey = `${S.lo},${S.hi},${S.Llo},${S.Lhi}`;
  F.data = d;
  const repaint = prev !== d || !F.flow || sKey !== F.sKey;
  F.S = S;
  F.sKey = sKey;
  const { gw, gh, grid, cells } = d;
  if (repaint) {
    const img = F.ctx.createImageData(gw, gh);
    const c = new THREE.Color();
    for (let k = 0; k < gw * gh; k++) {
      const g = grid[k];
      let load = -1;
      if (cells && cells[k] >= 0) load = cells[k];
      else if (g && g !== DOOR) load = d.roomVals.get(g)?.SLI ?? -2;
      const o = k * 4;
      if (load === -1) continue; // wall / outside: transparent
      if (load === -2) {
        img.data.set([90, 88, 100, 140], o); // not estimated
        continue;
      }
      const p = srgb(loadColor(load, S, c));
      img.data[o] = p.r * 255;
      img.data[o + 1] = p.g * 255;
      img.data[o + 2] = p.b * 255;
      img.data[o + 3] = F.walk[k] ? 255 : 215;
    }
    F.ctx.putImageData(img, 0, 0);
    F.tex.needsUpdate = true;
    paintRelief(F, d, S);
  }
  // rooms: color by load; the selected room stands out
  for (const [i, b] of F.boxes) {
    const v = d.roomVals.get(i);
    if (v) loadColor(v.SLI, S, b.mat.color);
    else b.mat.color.set("#8a8798"); // detected but not labeled yet (name it in "Edit plan")
    b.edgeMat.color.copy(b.mat.color).lerp(new THREE.Color("#ffffff"), 0.35);
    b.mat.userData.sel = d.selected === i;
  }
  F.slab.userData.floor = d.id;
  // sound flow field: only when the hallway noise changed
  if (!F.flow || F.flow.Lref !== d.cellsL) F.flow = buildFlow(F, d);
  // rings
  F.rings.list = [];
  for (const r of d.rooms) {
    if (NO_BOX.has(r.type)) continue;
    const v = d.roomVals.get(r.i);
    if (!v) continue;
    // ring strength on the building's own loudness range (every room pulses; louder = faster, brighter)
    const amp = Math.max(0.15, Math.min(1, (v.L - S.Llo) / Math.max(1, S.Lhi - S.Llo)));
    const rk = Math.min(gh - 1, Math.floor(r.cy / d.f)) * gw + Math.min(gw - 1, Math.floor(r.cx / d.f));
    F.rings.list.push({ x: r.cx * F.mpp - F.ox, y: F.hcell[rk] + 0.15, z: r.cy * F.mpp - F.oz, R: Math.min(30, Math.sqrt(r.area_m2 / Math.PI) * 0.95), period: 2.6 - 1.9 * amp, amp: 0.25 + 0.75 * amp, color: loudColor(v.L, S) });
  }
  if (F.rings.list.length * 2 > F.rings.mesh.instanceMatrix.count) F.rings.list.length = Math.floor(F.rings.mesh.instanceMatrix.count / 2);
  // routes and pins
  disposeGroup(F.overlay);
  const toW = (x: number, y: number, h: number) => new THREE.Vector3(x * F.mpp - F.ox, h, y * F.mpp - F.oz);
  const cellW = (k: number, h: number) => toW(((k % gw) + 0.5) * d.f, (Math.floor(k / gw) + 0.5) * d.f, h + F.hcell[k]);
  const hAt = (x: number, y: number) => F.hcell[Math.min(gh - 1, Math.max(0, Math.floor(y / d.f))) * gw + Math.min(gw - 1, Math.max(0, Math.floor(x / d.f)))];
  const tube = (path: number[], radius: number, color: string, walker: boolean) => {
    if (path.length < 2) return;
    const step = Math.max(1, Math.floor(path.length / 200));
    const pts = path.filter((_, j) => j % step === 0 || j === path.length - 1).map((k) => cellW(k, 0.6));
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
    F.overlay.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(600, pts.length * 3), radius, 8), new THREE.MeshBasicMaterial({ color })));
    if (walker) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 12), new THREE.MeshBasicMaterial({ color: "#ffffff" }));
      dot.userData.walker = { curve, len: curve.getLength() };
      F.overlay.add(dot);
    }
  };
  if (d.paths?.short && d.paths.short.join() !== d.paths.calm?.join()) tube(d.paths.short, 0.2, "#a7a3b8", false);
  if (d.paths?.calm) tube(d.paths.calm, 0.45, "#ffffff", true);
  for (const p of d.pins ?? []) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), new THREE.MeshBasicMaterial({ color: p.color }));
    s.position.copy(toW(p.x, p.y, 1.4 + hAt(p.x, p.y)));
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.4, 6), new THREE.MeshBasicMaterial({ color: p.color }));
    stick.position.copy(toW(p.x, p.y, 0.7 + hAt(p.x, p.y)));
    F.overlay.add(s, stick);
  }
}

// Which way sound drifts from each hallway cell: down the slope of the noise level (toward quieter cells),
// and where new dots start (louder cells start more: weight grows 10x per +10 dB, like sound energy).
/*
  Where the sound dots go and where they start.
  - Hallways: down the slope of the hallway noise level (toward quieter cells).
  - Rooms: toward the room's doorways (shortest way inside the room), so sound visibly comes out of classrooms,
    then into the hallway flow. Rooms without a doorway keep their sound (no dots).
  - New dots start where it's loud: weight grows 10x per +10 dB (like sound energy), rooms and hallways alike.
*/
function buildFlow(F: FloorState, d: Floor3D): FloorState["flow"] {
  const { gw, gh, grid } = d, L = d.cellsL;
  if (!L) return null;
  const N = gw * gh, dx = new Float32Array(N), dy = new Float32Array(N), Lall = new Float32Array(N), ok = new Uint8Array(N);
  const soundRoom = new Set(d.rooms.filter((r) => !NO_BOX.has(r.type) && d.roomVals.has(r.i)).map((r) => r.i));
  const isRoom = (k: number) => {
    const g = grid[k];
    return Boolean(g && g !== DOOR && !F.walk[k] && soundRoom.has(g));
  };
  // steps from each room cell to the nearest doorway (breadth-first search inside the room)
  const roomCell = new Uint8Array(N);
  for (let k = 0; k < N; k++) roomCell[k] = isRoom(k) ? 1 : 0;
  const dist = new Int32Array(N).fill(-1), q = new Int32Array(N);
  let hd = 0, tl = 0;
  for (let k = 0; k < N; k++) if (grid[k] === DOOR) (dist[k] = 0), (q[tl++] = k);
  while (hd < tl) {
    const k = q[hd++], x = k % gw, y = (k / gw) | 0;
    for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + ex, yy = y + ey;
      if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
      const kk = yy * gw + xx;
      if (dist[kk] >= 0 || !roomCell[kk] || (grid[k] !== DOOR && grid[kk] !== grid[k])) continue;
      dist[kk] = dist[k] + 1;
      q[tl++] = kk;
    }
  }
  const ks: number[] = [], w: number[] = [];
  const atL = (k: number, kk: number) => (F.walk[kk] ? L[kk] : L[k]);
  const atD = (k: number, kk: number) => (dist[kk] >= 0 && (roomCell[kk] || grid[kk] === DOOR) ? dist[kk] : dist[k]);
  for (let k = 0; k < N; k++) {
    const x = k % gw, y = (k / gw) | 0, R = x + 1 < gw ? k + 1 : k, Lf = x > 0 ? k - 1 : k, D = y + 1 < gh ? k + gw : k, U = y > 0 ? k - gw : k;
    let gx = 0, gy = 0;
    if (F.walk[k]) {
      gx = (atL(k, R) - atL(k, Lf)) / 2;
      gy = (atL(k, D) - atL(k, U)) / 2;
      Lall[k] = L[k];
    } else if (roomCell[k] && dist[k] >= 0) {
      gx = (atD(k, R) - atD(k, Lf)) / 2;
      gy = (atD(k, D) - atD(k, U)) / 2;
      Lall[k] = d.roomVals.get(grid[k])!.L;
    } else continue;
    const m = Math.hypot(gx, gy);
    if (m > 0.01) (dx[k] = -gx / m), (dy[k] = -gy / m);
    ok[k] = 1;
    ks.push(k);
    w.push(Math.pow(10, (Math.min(Lall[k], 95) - 60) / 10));
  }
  if (!ks.length) return null;
  // Rooms are much quieter than busy hallways, so by energy alone they'd almost never get a dot. For the picture,
  // about a third of the dots start in rooms (shared by loudness among the rooms), the rest in hallways.
  let wHall = 0, wRoom = 0;
  ks.forEach((k, j) => (F.walk[k] ? (wHall += w[j]) : (wRoom += w[j])));
  const share = wRoom > 0 && wHall > 0 ? 0.35 : wRoom > 0 ? 1 : 0;
  const cum = new Float32Array(w.length);
  let s = 0;
  ks.forEach((k, j) => (cum[j] = s += F.walk[k] ? (w[j] / wHall) * (1 - share) : (w[j] / wRoom) * share));
  // start every dot fresh
  F.pt.age.fill(99);
  return { dx, dy, cum, ks: Int32Array.from(ks), ok, Lall, Lref: L };
}

function spawn(F: FloorState, i: number) {
  const fl = F.flow!, tot = fl.cum[fl.cum.length - 1], r = Math.random() * tot;
  let lo = 0, hi = fl.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fl.cum[mid] < r) lo = mid + 1;
    else hi = mid;
  }
  const k = fl.ks[lo], f = F.data.f;
  F.pt.x[i] = ((k % F.data.gw) + Math.random()) * f;
  F.pt.y[i] = (Math.floor(k / F.data.gw) + Math.random()) * f;
  F.pt.life[i] = 1.6 + Math.random() * 2.4;
  F.pt.age[i] = 0;
  F.pt.head[i] = Math.random() * Math.PI * 2;
  F.pt.h[i] = 0.4 + Math.random() * HALL_H; // anywhere from the floor to the ceiling
}

// Move every dot one frame: down the noise slope (plus a little wander), fading in and out; dots that hit a wall
// or get old start again somewhere loud.
function stepParticles(F: FloorState, dt: number, dim: number, c: THREE.Color) {
  const d = F.data, fl = F.flow!, L = fl.Lall, f = d.f, gw = d.gw, gh = d.gh;
  const pos = F.pt.geo.getAttribute("position") as THREE.BufferAttribute, col = F.pt.geo.getAttribute("pcolor") as THREE.BufferAttribute;
  const size = F.pt.geo.getAttribute("size") as THREE.BufferAttribute, alpha = F.pt.geo.getAttribute("alpha") as THREE.BufferAttribute;
  const spd = 3.2 / F.mpp; // ~3 m/s on screen, in plan pixels
  const P = F.pt;
  for (let i = 0; i < PARTICLES; i++) {
    if (P.age[i] >= P.life[i]) {
      spawn(F, i);
      if (dt === 0) P.age[i] = Math.random() * P.life[i]; // reduced motion: a still snapshot
    }
    let cx = Math.floor(P.x[i] / f), cy = Math.floor(P.y[i] / f);
    let k = cy * gw + cx;
    if (dt > 0) {
      P.head[i] += (Math.random() - 0.5) * 2.5 * dt;
      const wander = F.walk[k] ? 0.35 : 0.15; // in rooms, head for the door
      P.x[i] += (fl.dx[k] * spd + Math.cos(P.head[i]) * spd * wander) * dt;
      P.y[i] += (fl.dy[k] * spd + Math.sin(P.head[i]) * spd * wander) * dt;
      P.age[i] += dt;
      cx = Math.floor(P.x[i] / f);
      cy = Math.floor(P.y[i] / f);
      k = cy * gw + cx;
      if (cx < 0 || cy < 0 || cx >= gw || cy >= gh || !fl.ok[k]) {
        P.age[i] = P.life[i]; // hit a wall
        alpha.setX(i, 0);
        continue;
      }
    }
    const u = P.age[i] / P.life[i];
    const Lk = L[k];
    // each dot floats at its own height in the hallway (fills it up to about the ceiling), bobbing gently
    pos.setXYZ(i, P.x[i] * F.mpp - F.ox, F.hcell[k] + P.h[i] + Math.sin(P.age[i] * 1.7 + i) * 0.35, P.y[i] * F.mpp - F.oz);
    const p = srgb(loudColor(Lk, F.S, c));
    col.setXYZ(i, p.r, p.g, p.b);
    size.setX(i, 0.7 + Math.max(0, Lk - 45) * 0.04);
    alpha.setX(i, Math.min(1, u * 5) * (1 - u) * 0.95 * dim);
  }
  pos.needsUpdate = col.needsUpdate = size.needsUpdate = alpha.needsUpdate = true;
}

function disposeGroup(g: THREE.Group) {
  for (const o of [...g.children]) {
    g.remove(o);
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.dispose());
  }
}

function disposeFloor(F: FloorState) {
  F.group.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []).forEach((x) => x.dispose());
  });
  F.cleanup.forEach((fn) => fn());
}
