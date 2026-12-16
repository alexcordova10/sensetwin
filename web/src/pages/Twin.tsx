import RequireAccount from "../components/RequireAccount";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocation } from "react-router";
import BuildingView, { type FloorsRouteRequest } from "../components/twin/BuildingView";
import type { Connector } from "../lib/twin/floors";
import { deleteAccountTwin, pushAccountTwin, useAccount } from "../store/account";
import Page from "./Page";
import PlanView, { TYPE_COLORS, type ViewSpace } from "../components/PlanView";
import { AiTag, Button, EmptyState, Panel, SourceTag } from "../components/ui";
import { buildTwinInWorker, segmentPlan, warmUpFloorPlanReader, type SpacesResult } from "../lib/floorplan/client";
import { readLabels, drawOverlay, type LabelOutcome } from "../lib/floorplan/labeling";
import { mergeClaudeLabels, type Twin as TwinT } from "../lib/floorplan/pipeline";
import { ROOM_TYPES } from "../lib/floorplan/labels";
import { NONWALK } from "../lib/floorplan/network";
import type { Corrections } from "../lib/floorplan/corrections";
import type { LabelMap } from "../lib/floorplan/segment";
import { dataUrlToImageData, deleteTwin, downloadJson, importJson, listTwins, loadTwin, packI32, packU16, packU8, saveTwin, unpackI32, unpackNetwork, type SavedTwin, type SchoolLink, type FloorPlace } from "../lib/twinstore";
import SchoolPicker from "../components/SchoolPicker";
import { useConfig } from "../store/config";
import TwinView from "../components/twin/TwinView";
import type { Period, Spot, TwinData } from "../lib/twin/model";
import { loadHomeSchool, loadUserData, saveUserData, type TwinUserData } from "../lib/userdata";

/*
  My building: turn a photo of an evacuation map into a private digital twin.
  Flow: choose photo -> (optional) click 4 corners to straighten -> computer vision finds spaces (shown at once)
  -> Claude reads labels in parallel while a provisional twin is built -> final twin -> fix mistakes in the editor.
  Everything stays in this browser (IndexedDB), except the one labeling call (image passes through our server to
  Claude and is not stored).
*/

type StepKey = "spaces" | "labels" | "doors" | "final";
type StepState = { status: "pending" | "active" | "done" | "skipped"; ms?: number; note?: string };
const STEP_LABEL: Record<StepKey, string> = { spaces: "Finding rooms", labels: "Reading labels", doors: "Connecting doorways", final: "Final twin" };

type EditMode = null | "carve" | "merge" | "door" | "corners";

export default function TwinPage() {
  return (
    <RequireAccount title="My building">
      <Twin />
    </RequireAccount>
  );
}

function Twin() {
  const aiOn = useConfig((c) => c.config?.features.floorplan ?? true);
  const [saved, setSaved] = useState<{ id: string; name: string; floor: string; updatedAt: string; school?: SchoolLink }[]>([]);
  const [image, setImage] = useState<ImageData | null>(null);
  const [corners, setCorners] = useState<[number, number][]>([]);
  const [spaces, setSpaces] = useState<SpacesResult | null>(null);
  const [plan, setPlan] = useState<ImageData | null>(null);
  const [labels, setLabels] = useState<LabelMap | null>(null);
  const [aiLabels, setAiLabels] = useState(false);
  const [twin, setTwin] = useState<TwinT | null>(null);
  const [corr, setCorr] = useState<Corrections>({});
  const [steps, setSteps] = useState<Record<StepKey, StepState> | null>(null);
  const [timings, setTimings] = useState<Record<string, number>>({});
  const [labelInfo, setLabelInfo] = useState<LabelOutcome | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<EditMode>(null);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [zoom, setZoom] = useState(1);
  const [showNet, setShowNet] = useState(true);
  const [meta, setMeta] = useState<{ id: string; name: string; floor: string; school?: SchoolLink }>({ id: "", name: "My school", floor: "1" });
  const [batch, setBatch] = useState<File[] | null>(null);
  // a building with 2+ floors opens on "All floors" (every floor on screen, routes between floors)
  const [allFloors, setAllFloors] = useState(true);
  const [floorsRoute, setFloorsRoute] = useState<FloorsRouteRequest | null>(null); // from My day's "Show on map"
  const [connectors, setConnectors] = useState<Connector[]>([]); // stairs / elevators on this floor
  const [otherStairs, setOtherStairs] = useState<{ name: string; kind: Connector["kind"]; floors: string[] }[]>([]);
  // Stairs / elevators changed: save them with this floor (on this device and to your account).
  async function updateConnectors(next: Connector[]) {
    setConnectors(next);
    if (!meta.id) return;
    const t = await loadTwin(meta.id);
    if (!t) return setMessage("Save this floor first, then mark its stairs.");
    await saveTwin({ ...t, connectors: next });
    syncAdmin([t.id]);
  }
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<"twin" | "edit">("twin");
  const [user, setUser] = useState<TwinUserData>({ spots: [], readings: {}, cellReadings: [] });
  const spots = user.spots;
  // spots + readings are saved per building, only in this browser, as soon as they change
  const updateUser = (next: TwinUserData) => {
    setUser(next);
    if (meta.id) saveUserData(meta.id, next).catch(() => undefined);
  };
  const setSpots = (s: Spot[]) => updateUser({ ...user, spots: s });
  const readingsForModel = useMemo(() => Object.fromEntries(Object.entries(user.readings).map(([k, v]) => [k, { L: v.L, RT: v.RT }])), [user.readings]);
  const cellReadingsForModel = useMemo(() => user.cellReadings.map((c) => ({ x: c.x, y: c.y, period: c.period, L: c.L })), [user.cellReadings]);
  function onReading(target: { roomId?: number; x: number; y: number }, period: Period, r: { L: number; l10: number; RT?: number; seconds: number }) {
    const at = new Date().toISOString();
    if (target.roomId != null) updateUser({ ...user, readings: { ...user.readings, [`${target.roomId}_${period}`]: { L: r.L, RT: r.RT, l10: r.l10, at, seconds: r.seconds } } });
    else updateUser({ ...user, cellReadings: [...user.cellReadings, { x: target.x, y: target.y, period, L: r.L, at }] });
  }
  const t0 = useRef(0);

  const location = useLocation();
  // stairs / elevators already marked on this building's other floors (suggested names, so floors connect)
  useEffect(() => {
    (async () => {
      const others = saved.filter((x) => x.name === meta.name && x.id !== meta.id);
      const byName = new Map<string, { name: string; kind: Connector["kind"]; floors: string[] }>();
      for (const o of others) for (const c of (await loadTwin(o.id))?.connectors ?? []) {
        const k = c.kind + c.name, e = byName.get(k) ?? { name: c.name, kind: c.kind, floors: [] };
        e.floors.push(o.floor);
        byName.set(k, e);
      }
      setOtherStairs([...byName.values()]);
    })().catch(() => undefined);
  }, [saved, meta.name, meta.id]);
  const buildingsVersion = useAccount((a) => a.buildingsVersion);
  const pullingBuildings = useAccount((a) => a.pullingBuildings);
  useEffect(() => {
    if (buildingsVersion) listTwins().then(setSaved).catch(() => undefined); // buildings arrived from your account
  }, [buildingsVersion]);
  const [initialRoute, setInitialRoute] = useState<{ from: number; to: number; period: Period } | null>(null);
  // While the upload form is showing, load the floor plan reader in the background (see warmUpFloorPlanReader).
  const showingUpload = !image && !twin;
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const id = q.get("school"), name = q.get("schoolName");
    if (id && name) setMeta((m) => ({ ...m, school: { id, name }, name: m.name === "My school" ? name : m.name }));
    else loadHomeSchool().then((h) => h && setMeta((m) => (m.school ? m : { ...m, school: { id: h.id, name: h.name }, name: m.name === "My school" ? h.name : m.name })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (showingUpload) warmUpFloorPlanReader();
  }, [showingUpload]);
  useEffect(() => {
    listTwins().then(setSaved).catch(() => setSaved([]));
    // "Show on map" from My day: open that building with the route
    const st = location.state as { open?: string; route?: { from: number; to: number; period: Period }; floorsRoute?: FloorsRouteRequest } | null;
    if (st?.open) {
      setInitialRoute(st.route ?? null);
      if (st.route) setAllFloors(false);
      if (st.floorsRoute) setFloorsRoute(st.floorsRoute);
      if (st.open === "__first__") listTwins().then((t) => t[0] && openSaved(t[0].id));
      else openSaved(st.open);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const step = (k: StepKey, s: StepState) => setSteps((prev) => ({ ...(prev ?? initSteps()), [k]: s }));

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    const jsons = files.filter((f) => f.name.endsWith(".json"));
    const images = files.filter((f) => !f.name.endsWith(".json")).sort((a, b) => (floorFromName(a.name) ?? 99) - (floorFromName(b.name) ?? 99) || a.name.localeCompare(b.name));
    if (jsons.length) {
      // building files (one per floor): import them all, open the first
      const ids: string[] = [];
      for (const f of jsons) {
        try {
          ids.push((await importJson(f)).id);
        } catch (err) {
          setMessage(`${f.name}: ${err instanceof Error ? err.message : "couldn't open that file."}`);
        }
      }
      setSaved(await listTwins());
      if (ids.length) {
        await openSaved(ids[0]);
        setMessage(`Opened ${ids.length} building file${ids.length > 1 ? "s" : ""}.`);
        syncAdmin(ids);
      }
      if (!images.length) return;
    }
    if (images.length > 1) {
      reset();
      setImage(null);
      setBatch(images);
      return;
    }
    const f = images[0];
    if (!f) return;
    const bmp = await createImageBitmap(f);
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    reset();
    setImage(ctx.getImageData(0, 0, c.width, c.height));
    setMeta((m) => ({ ...m, id: crypto.randomUUID() }));
    setUser({ spots: [], readings: {}, cellReadings: [] });
  }

  function reset() {
    setSpaces(null);
    setPlan(null);
    setTwin(null);
    setLabels(null);
    setCorr({});
    setSteps(null);
    setSelected(null);
    setCorners([]);
    setLabelInfo(null);
    setMessage(null);
  }

  // The whole import: spaces first, then AI labels and the provisional twin in parallel, then the final twin.
  async function read() {
    if (!image) return;
    t0.current = performance.now();
    performance.mark("twin:start");
    setSteps({ ...initSteps(), spaces: { status: "active" } });
    let seg: SpacesResult;
    try {
      seg = await segmentPlan(image, corners.length === 4 ? corners : undefined);
    } catch (err) {
      step("spaces", { status: "pending", note: "failed" });
      setMessage(`Couldn't read the plan: ${err instanceof Error ? err.message : err}`);
      return;
    }
    const planImg = new ImageData(new Uint8ClampedArray(seg.plan), seg.W, seg.H);
    setSpaces(seg);
    setPlan(planImg);
    setLabels(seg.provisional);
    setTimings(seg.timings);
    step("spaces", { status: "done", ms: Math.round(performance.now() - t0.current), note: `${seg.regions.length} spaces` });
    performance.mark("twin:spaces");

    // ?tiles=1 or ?tiles=4 forces a labeling mode (used to measure tiled vs single-request accuracy)
    const tilesParam = Number(new URLSearchParams(location.search).get("tiles")) as 1 | 4 | 0;
    const labelsP: Promise<LabelOutcome> = aiOn ? readLabels(planImg, seg.lab, seg.regions, tilesParam ? { tiles: tilesParam } : {}) : Promise.resolve({ kind: "demo", reason: "feature_off" });
    step("labels", { status: "active" });
    step("doors", { status: "active" });
    const prov = await buildTwinInWorker(seg.provisional, {}, true);
    setTwin(prov.twin);
    setTimings((t) => ({ ...t, ...prefix(prov.timings, "provisional: ") }));
    step("doors", { status: "done", ms: Math.round(performance.now() - t0.current), note: "provisional (size-guessed types)" });
    performance.mark("twin:provisional");

    const out = await labelsP;
    setLabelInfo(out);
    if (out.kind === "ai") {
      step("labels", { status: "done", ms: Math.round(performance.now() - t0.current), note: `${out.regions.length} spaces labeled${out.cached ? " (saved answer)" : ""}` });
      const merged = mergeClaudeLabels(seg.provisional, out.regions, seg.regions, seg.scale);
      setLabels(merged);
      setAiLabels(true);
      step("final", { status: "active" });
      const fin = await buildTwinInWorker(merged, corr);
      setTwin(fin.twin);
      setTimings((t) => ({ ...t, ...fin.timings }));
      step("final", { status: "done", ms: Math.round(performance.now() - t0.current) });
    } else {
      step("labels", { status: "skipped", note: out.kind === "demo" ? "AI labels unavailable right now: label spaces in the editor" : out.message });
      step("final", { status: "done", ms: Math.round(performance.now() - t0.current), note: "from computer vision only" });
    }
    performance.mark("twin:final");
  }

  // Re-run only the dependent stages after an edit (target <= 3 s).
  async function rebuild(nextLabels: LabelMap, nextCorr: Corrections) {
    setLabels(nextLabels);
    setCorr(nextCorr);
    const t = performance.now();
    try {
      const r = await buildTwinInWorker(nextLabels, nextCorr);
      setTwin(r.twin);
      setTimings((x) => ({ ...x, ...r.timings, "last edit (total)": Math.round(performance.now() - t) }));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function save() {
    if (!twin || !spaces || !plan || !labels) return;
    const t = { ...(await packTwin({ id: meta.id || crypto.randomUUID(), name: meta.name, floor: meta.floor, school: meta.school, plan, spaces, labels, corr, aiLabels, twin, timings })), connectors };
    const old = meta.id ? await loadTwin(meta.id) : null;
    if (old?.place) t.place = old.place; // keep where it was placed in the 3D model
    await saveTwin(t);
    setMeta((m) => ({ ...m, id: t.id }));
    setSaved(await listTwins());
    setMessage("Saving to your account…");
    syncAdmin([t.id]);
    return t;
  }

  // A floor moved / turned by hand in the 3D model (null = back to automatic): save it with that floor.
  async function placeFloor(id: string, place: FloorPlace | null) {
    const t = await loadTwin(id);
    if (!t) return;
    const next = { ...t };
    if (place) next.place = place;
    else delete next.place;
    await saveTwin(next);
    syncAdmin([id]);
  }

  // Link this building (every saved floor with the same name) to a school, and save that to your account.
  async function linkSchool(school: SchoolLink | undefined) {
    setMeta((m) => ({ ...m, school }));
    const ids = saved.filter((s) => s.name === meta.name).map((s) => s.id);
    for (const id of ids) {
      const t = await loadTwin(id);
      if (!t) continue;
      const next: SavedTwin = { ...t, school };
      if (!school) delete next.school;
      await saveTwin(next);
    }
    setSaved(await listTwins());
    syncAdmin(ids, school ? `Linked to ${school.name}.` : "School link removed.");
  }

  // Save buildings (encrypted) to your account, so they open on any device where you sign in.
  function syncAdmin(ids: string[], doneText?: string) {
    if (!useAccount.getState().account || !ids.length) return;
    (async () => {
      for (let k = 0; k < ids.length; k++)
        await pushAccountTwin(ids[k], (d, n) => setMessage(`Saving to your account… ${ids.length > 1 ? `floor ${k + 1} of ${ids.length}, ` : ""}${Math.round((100 * d) / n)}%`));
      setMessage(doneText ?? `Saved to your account${ids.length > 1 ? ` (${ids.length} floors)` : ""}.`);
    })().catch((e) => setMessage(/can save up to|storage is full/.test((e as Error).message) ? (e as Error).message : `Saved here for now. Couldn't reach the server to save to your account (${(e as Error).message}). Press Save again when you're online.`));
  }

  // Several floor plans at once: read each one fully (spaces, AI labels if available, final twin) and save it as
  // the next floor of the same building. You can review and edit any floor afterwards.
  async function readAllFloors(files: File[]) {
    const ids: string[] = [];
    const startFloor = Number(meta.floor) || 1;
    for (let i = 0; i < files.length; i++) {
      const floor = String(floorFromName(files[i].name) ?? startFloor + i);
      setMessage(`Reading floor ${floor} (${i + 1} of ${files.length}): ${files[i].name}…`);
      try {
        const img = await fileToImageData(files[i]);
        const seg = await segmentPlan(img);
        const planImg = new ImageData(new Uint8ClampedArray(seg.plan), seg.W, seg.H);
        let labs = seg.provisional, ai = false;
        if (aiOn) {
          const out = await readLabels(planImg, seg.lab, seg.regions, {});
          if (out.kind === "ai") (labs = mergeClaudeLabels(seg.provisional, out.regions, seg.regions, seg.scale)), (ai = true);
        }
        const built = await buildTwinInWorker(labs, {}, !ai);
        const t = await packTwin({ id: crypto.randomUUID(), name: meta.name, floor, school: meta.school, plan: planImg, spaces: seg, labels: labs, corr: {}, aiLabels: ai, twin: built.twin, timings: { ...seg.timings, ...built.timings } });
        await saveTwin(t);
        ids.push(t.id);
      } catch (err) {
        setMessage(`Floor ${floor} (${files[i].name}) couldn't be read: ${err instanceof Error ? err.message : err}. The other floors continue.`);
      }
    }
    setBatch(null);
    setSaved(await listTwins());
    if (ids.length) {
      await openSaved(ids[0]);
      setMessage(`Read ${ids.length} floor${ids.length > 1 ? "s" : ""} of ${meta.name}. Saving to your account…`);
      syncAdmin(ids, `Read and saved ${ids.length} floor${ids.length > 1 ? "s" : ""} of ${meta.name} to your account. Switch floors above the map.`);
    }
  }

  async function openSaved(id: string) {
    const t0 = performance.now();
    const t = await loadTwin(id);
    if (!t) return;
    const img = await dataUrlToImageData(t.planJpeg, t.W, t.H);
    setConnectors(t.connectors ?? []);
    const lab = await unpackI32(t.spacesLab);
    const net = await unpackNetwork(t);
    reset();
    setMeta({ id: t.id, name: t.name, floor: t.floor, school: t.school });
    setUser(await loadUserData(t.id));
    setPlan(img);
    setSpaces({ W: t.W, H: t.H, lab, regions: t.regions, scale: t.scale, provisional: t.labels, plan: img.data, timings: t.timings });
    setLabels(t.labels);
    setCorr(t.corrections);
    setAiLabels(t.aiLabels);
    const { lab: twinLab, ...network } = net;
    setTwin({ W: t.W, H: t.H, lab: twinLab, labels: t.twin.labels, network, scale: t.scale, provisional: t.twin.provisional, corridorIds: [], repairs: t.twin.repairs });
    setTimings({ ...t.timings, "re-open (from this device)": Math.round(performance.now() - t0) });
    // The worker needs the stage-1 spaces again to apply future edits: re-segment quietly in the background.
    segmentPlan(img).catch(() => undefined);
  }

  // ---- editor ----
  const sel = selected != null && labels ? labels[String(selected)] : null;
  const viewSpaces = useMemo(() => {
    const m = new Map<number, ViewSpace>();
    if (!twin) return m;
    for (const r of twin.network.rooms) m.set(r.id, { id: r.id, type: r.type, unreachable: !r.reachable && !NONWALK.has(r.type), lowConfidence: ((twin.labels[String(r.id)]?.confidence as number) ?? 1) < 0.5 && !twin.labels[String(r.id)]?.labeled });
    return m;
  }, [twin]);
  const editSpaces = useMemo(() => {
    const m = new Map<number, ViewSpace>();
    if (!spaces || !labels) return m;
    for (const r of spaces.regions) m.set(r.id, { id: r.id, type: labels[String(r.id)]?.type ?? "unknown" });
    return m;
  }, [spaces, labels]);

  function pickSpace(id: number, x: number, y: number) {
    if (mode === "merge" && selected && id && id !== selected && spaces) {
      const a = spaces.regions.find((r) => r.id === selected)!;
      const next: Corrections = { ...corr, merge_at: [...(corr.merge_at ?? []), [[Math.round(a.cx), Math.round(a.cy)], [x, y]]] };
      setMode(null);
      rebuild(labels!, next);
      return;
    }
    setSelected(id || null);
  }

  function pointClick(x: number, y: number) {
    if (mode === "corners") {
      const next = [...corners, [x, y] as [number, number]];
      setCorners(next);
      if (next.length === 4) setMode(null);
      return;
    }
    const pts = [...draft, [x, y] as [number, number]];
    if (pts.length < 2) return setDraft(pts);
    setDraft([]);
    setMode(null);
    if (mode === "carve" && selected && spaces) {
      const r = spaces.regions.find((q) => q.id === selected)!;
      const box: [number, number, number, number] = [Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.max(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1])];
      const name = prompt("Name of the carved-out space (e.g. Gym):", "New space") ?? "New space";
      rebuild(labels!, { ...corr, carve: [...(corr.carve ?? []), { from_at: [Math.round(r.cx), Math.round(r.cy)], box, name, type: "other" }] });
    } else if (mode === "door") {
      rebuild(labels!, { ...corr, doors_at: [...(corr.doors_at ?? []), [pts[0], pts[1]]] });
    }
  }

  function setLabel(field: "name" | "type", value: string) {
    if (!selected || !spaces || !labels) return;
    const r = spaces.regions.find((q) => q.id === selected)!;
    const cur = labels[String(selected)] ?? { name: "", type: "unknown" };
    const nextLabel = { ...cur, [field]: value, labeled: true, confidence: 1 };
    const others = (corr.labels_at ?? []).filter((v) => !(Math.round(r.cx) === v.x && Math.round(r.cy) === v.y));
    // saved as a POINT (centre of the space), never as an id
    rebuild({ ...labels, [String(selected)]: nextLabel }, { ...corr, labels_at: [...others, { x: Math.round(r.cx), y: Math.round(r.cy), name: nextLabel.name, type: nextLabel.type }] });
  }

  function deleteSpace() {
    if (!selected || !spaces) return;
    const r = spaces.regions.find((q) => q.id === selected)!;
    setSelected(null);
    rebuild(labels!, { ...corr, delete_at: [...(corr.delete_at ?? []), [Math.round(r.cx), Math.round(r.cy)]] });
  }

  // ---- render ----
  if (!image && !twin) {
    return (
      <Page title="My building" lead="Turn a photo of your school's evacuation map into a private digital twin: room-by-room noise, echo and crowding, and calm routes between classes.">
        <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
          <Panel>
            <h2 className="font-display text-xl mb-2">Add your building's floor plans</h2>
            <p className="text-muted mb-4">A clear, straight-on photo of the evacuation map for each floor. Pick one, or select several at once (one per floor). They're saved encrypted to your account: only you can see them. Only the room labels are read by AI, if AI is available.</p>
            <label className="inline-flex items-center justify-center min-h-11 px-4 bg-accent text-on-accent font-semibold cursor-pointer hover:bg-accent-hover">
              Choose a photo or saved file
              <input type="file" accept="image/*,.json" multiple onChange={onFile} className="sr-only" />
            </label>
            {message && <p role="status" className="mt-3 text-accent">{message}</p>}
            {batch && (
              <div className="mt-4 border border-line p-4 flex flex-col gap-3" data-testid="batch">
                <p className="font-semibold">{batch.length} floor plans selected</p>
                <ol className="text-sm list-decimal pl-5">{batch.map((f, i) => <li key={f.name + i}>{f.name} → floor {floorFromName(f.name) ?? (Number(meta.floor) || 1) + i}</li>)}</ol>
                <label className="flex flex-col text-sm">Building name<input value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} className="min-h-10 px-3 border border-line bg-surface" /></label>
                <SchoolPicker value={meta.school} onChange={(school) => setMeta((m) => ({ ...m, school }))} />
                <p className="text-xs text-muted">Floor numbers come from the file names (e.g. “floor2.png”), otherwise the order shown. Tilted photos? Add those one at a time to straighten them first.</p>
                <div className="flex gap-2"><Button onClick={() => readAllFloors(batch)}>Read all floors</Button><Button variant="quiet" onClick={() => setBatch(null)}>Cancel</Button></div>
              </div>
            )}
          </Panel>
          <Panel>
            <h2 className="font-semibold mb-2">Your buildings</h2>
            {saved.length ? (
              <ul className="flex flex-col gap-2">
                {saved.map((s) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <button className="text-left text-accent underline flex-1" onClick={() => openSaved(s.id)}>{s.name}, floor {s.floor}{s.school && <span className="block text-xs text-muted no-underline">{s.school.name}</span>}</button>
                    <button className="text-sm text-muted" aria-label={`Delete ${s.name}`} onClick={async () => { if (confirm("Delete this floor from your account and this device?")) { await deleteTwin(s.id); deleteAccountTwin(s.id).catch(() => undefined); setSaved(await listTwins()); } }}>Delete</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">{pullingBuildings ? "Loading your buildings from your account…" : "Nothing yet. Buildings you add are saved to your account (encrypted, only you can see them)."}</p>
            )}
          </Panel>
        </div>
      </Page>
    );
  }

  const net = twin?.network;
  const buildingFloors = saved.filter((s) => s.name === meta.name).sort((a, b) => a.floor.localeCompare(b.floor, undefined, { numeric: true }));
  const showAll = allFloors && buildingFloors.length > 1 && Boolean(twin) && !image;
  return (
    <Page title="My building" wide>
      {showAll ? (
        <p className="-mt-4 mb-4 text-lg"><strong>{meta.name}</strong> · {buildingFloors.length} floors <Button variant="quiet" className="ml-3" onClick={() => { reset(); setImage(null); }}>Add another building</Button></p>
      ) : (
      <div className="flex flex-wrap items-end gap-3 -mt-4 mb-4">
        <label className="flex flex-col text-sm">Building name<input value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} className="min-h-10 px-3 border border-line bg-surface" /></label>
        <label className="flex flex-col text-sm">Floor<input value={meta.floor} onChange={(e) => setMeta({ ...meta, floor: e.target.value })} className="w-20 min-h-10 px-3 border border-line bg-surface" /></label>
        <div className="min-w-64"><SchoolPicker value={meta.school} onChange={(s) => linkSchool(s).catch(() => undefined)} /></div>
        {twin && <Button onClick={save}>Save to my account</Button>}
        {twin && <Button variant="quiet" onClick={async () => { const t = await save(); if (t) downloadJson(t); }}>Download file</Button>}
        <Button variant="quiet" onClick={() => { reset(); setImage(null); }}>Start over</Button>
      </div>
      )}
      {/* fixed-height status line: progress messages never push the map down while you're tapping it */}
      <p role="status" className="mb-3 text-accent min-h-6 truncate" title={message ?? undefined}>{message}</p>
      {(() => {
        const floors = saved.filter((s) => s.name === meta.name).sort((a, b) => a.floor.localeCompare(b.floor, undefined, { numeric: true }));
        return floors.length > 1 ? (
          <div role="tablist" aria-label="Floors" className="flex flex-wrap gap-2 mb-4">
            <button role="tab" aria-selected={showAll} onClick={() => setAllFloors(true)} className={`px-4 min-h-10 border ${showAll ? "bg-accent text-on-accent border-accent" : "border-line"}`}>All floors</button>
            {floors.map((s) => (
              <button key={s.id} role="tab" aria-selected={!showAll && s.id === meta.id} onClick={() => { setAllFloors(false); if (s.id !== meta.id) openSaved(s.id); }} className={`px-4 min-h-10 border ${!showAll && s.id === meta.id ? "bg-accent text-on-accent border-accent" : "border-line"}`}>Floor {s.floor}</button>
            ))}
          </div>
        ) : null;
      })()}
      {showAll && <BuildingView ids={buildingFloors.map((s) => s.id)} name={meta.name} initial={floorsRoute} onOpenFloor={(id) => { setAllFloors(false); if (id !== meta.id) openSaved(id); }} onPlace={placeFloor} />}

      {!spaces && image && (
        <Panel className="mb-4">
          <h2 className="font-semibold mb-2">Before reading</h2>
          <p className="text-sm text-muted mb-3">Optional: if the photo is tilted, click the map's 4 corners (top-left, top-right, bottom-right, bottom-left) to straighten it.</p>
          <div className="flex flex-wrap gap-3 mb-3">
            <Button onClick={read}>Read my floor plan</Button>
            <Button variant="quiet" onClick={() => { setCorners([]); setMode("corners"); }}>{corners.length === 4 ? "Re-pick corners" : "Straighten (click 4 corners)"}</Button>
            {corners.length > 0 && <span className="self-center text-sm">{corners.length}/4 corners</span>}
          </div>
          <PlanView plan={image} W={image.width} H={image.height} lab={null} spaces={new Map()} mode={mode === "corners" ? "point" : "pick"} onPoint={pointClick} pointDraft={corners.at(-1) ?? null} zoom={zoom} className="max-h-[70vh]" />
        </Panel>
      )}

      {steps && <Steps steps={steps} />}

      {!showAll && plan && twin && tab === "twin" && (
        <div className="mt-4">
          {twin.provisional && <p className="text-sm text-muted mb-2">Provisional twin: room types guessed from size until labels arrive. You can already explore it.</p>}
          <TwinView
            data={twinDataOf(twin)}
            plan={plan}
            W={twin.W}
            H={twin.H}
            lab={twin.lab}
            spots={spots}
            onSpots={setSpots}
            readings={readingsForModel}
            cellReadings={cellReadingsForModel}
            onReading={onReading}
            onEditPlan={() => setTab("edit")}
            initialRoute={initialRoute}
            connectors={connectors}
            onConnectors={updateConnectors}
            otherFloorNames={otherStairs}
          />
        </div>
      )}

      {!showAll && plan && spaces && (tab === "edit" || !twin) && (
        <div className="grid gap-6 lg:grid-cols-[1fr_22rem] mt-4">
          {twin && <div className="lg:col-span-2"><Button variant="quiet" onClick={() => setTab("twin")}>← Back to the twin</Button></div>}
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <Button variant="quiet" onClick={() => setZoom((z) => Math.min(4, z * 1.5))} aria-label="Zoom in">+</Button>
              <Button variant="quiet" onClick={() => setZoom((z) => Math.max(1, z / 1.5))} aria-label="Zoom out">−</Button>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showNet} onChange={(e) => setShowNet(e.target.checked)} /> Show walking network</label>
              {twin?.provisional && <span className="text-sm text-muted">Provisional: room types guessed from size until labels arrive.</span>}
            </div>
            <PlanView
              plan={plan} W={spaces.W} H={spaces.H}
              lab={twin ? twin.lab : spaces.lab}
              spaces={twin ? viewSpaces : editSpaces}
              selected={selected}
              network={showNet && net ? net : null}
              doors={showNet ? net?.doors : []}
              zoom={zoom}
              mode={mode && mode !== "merge" ? "point" : "pick"}
              onPick={pickSpace}
              onPoint={pointClick}
              pointDraft={draft[0] ?? null}
              className="max-h-[75vh]"
            />
            <Legend />
          </div>
          <div className="flex flex-col gap-4">
            {sel && selected ? (
              <Panel>
                <h2 className="font-display text-xl mb-1">{sel.name || `Space #${selected}`}</h2>
                <div className="flex flex-wrap gap-2 mb-3 text-sm">
                  {sel.source === "claude" ? <AiTag /> : <SourceTag kind="floorplan" />}
                  {typeof sel.confidence === "number" && sel.confidence < 0.5 && !sel.labeled && <span className="text-accent">low confidence: please check</span>}
                  {sel.merged ? <span className="text-accent">may combine two spaces: carve it</span> : null}
                  {typeof sel.flag === "string" && <span className="text-accent">{sel.flag}{typeof sel.claude_said === "string" ? ` (Claude read "${sel.claude_said}")` : ""}</span>}
                  {net?.rooms.find((r) => r.id === selected)?.guessed_door && <SourceTag kind="guessed" />}
                </div>
                <label className="flex flex-col gap-1 mb-2 text-sm">Name<input defaultValue={sel.name} key={`n${selected}`} onBlur={(e) => e.target.value !== sel.name && setLabel("name", e.target.value)} className="min-h-10 px-3 border border-line bg-surface" /></label>
                <label className="flex flex-col gap-1 mb-3 text-sm">Type
                  <select aria-label="Room type" value={sel.type} onChange={(e) => setLabel("type", e.target.value)} className="min-h-10 px-2 border border-line bg-surface">
                    {ROOM_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
                  </select>
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button variant="quiet" onClick={() => { setMode("carve"); setDraft([]); }}>Carve out (2 clicks)</Button>
                  <Button variant="quiet" onClick={() => setMode("merge")}>Merge with…</Button>
                  <Button variant="quiet" onClick={deleteSpace}>Delete</Button>
                </div>
                {mode && mode !== "corners" && <p className="mt-2 text-sm text-accent" role="status">{mode === "carve" ? "Click two corners of the box to carve out." : mode === "merge" ? "Click the space to merge into this one." : "Click the two ends of the doorway."}</p>}
              </Panel>
            ) : (
              <Panel>
                <h2 className="font-semibold mb-1">Fix mistakes</h2>
                <p className="text-sm text-muted">Click a space to rename it, change its type, carve out a merged room, merge, or delete. Hatched = can't be reached from a hallway, or low confidence.</p>
                <Button variant="quiet" className="mt-3" onClick={() => { setMode("door"); setDraft([]); }}>Add a doorway (2 clicks)</Button>
              </Panel>
            )}
            {net && (
              <Panel>
                <h2 className="font-semibold mb-2">This twin</h2>
                <ul className="text-sm flex flex-col gap-1">
                  <li>{net.stats.spaces} spaces, {net.stats.connected} of {net.stats.walkable} walkable spaces reachable by hallway</li>
                  <li>{net.stats.doors} doorways inferred{net.stats.long_doors.length ? `, ${net.stats.long_doors.length} guessed from far away` : ""}</li>
                  {net.stats.via_rooms.length > 0 && <li>Reached through the library/office (last resort): {net.stats.via_rooms.join(", ")}</li>}
                </ul>
                {net.stats.unconnected.length > 0 && (
                  <details className="mt-2 text-sm"><summary className="cursor-pointer">Not reachable by hallway ({net.stats.unconnected.length})</summary><p className="mt-1 text-muted">{net.stats.unconnected.join(", ")}</p><p className="mt-1">If one of these really opens onto a hallway, use "Add a doorway".</p></details>
                )}
              </Panel>
            )}
            {plan && spaces && <BuiltPanel plan={plan} spaces={spaces} timings={timings} labelInfo={labelInfo} aiLabels={aiLabels} />}
          </div>
        </div>
      )}
    </Page>
  );
}

function initSteps(): Record<StepKey, StepState> {
  return { spaces: { status: "pending" }, labels: { status: "pending" }, doors: { status: "pending" }, final: { status: "pending" } };
}

function Steps({ steps }: { steps: Record<StepKey, StepState> }) {
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2 mb-2" aria-label="Progress">
      {(Object.keys(STEP_LABEL) as StepKey[]).map((k, i) => {
        const s = steps[k];
        return (
          <li key={k} className="flex items-center gap-2" aria-current={s.status === "active" ? "step" : undefined}>
            <span aria-hidden="true" className={`grid place-items-center w-7 h-7 text-sm font-semibold ${s.status === "done" ? "bg-load-2 text-white" : s.status === "active" ? "bg-accent text-on-accent" : "bg-sunk text-muted"}`}>
              {s.status === "done" ? "✓" : i + 1}
            </span>
            <span>
              {STEP_LABEL[k]}
              {s.status === "active" && "…"}
              {s.ms != null && <span className="text-sm text-muted tabular-nums"> · {(s.ms / 1000).toFixed(1)} s</span>}
              {s.note && <span className="block text-xs text-muted">{s.note}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Legend() {
  const shown = ["hallway", "classroom", "lab", "office", "gym", "cafeteria", "library", "auditorium", "restroom", "unknown"];
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Room type colors">
      {shown.map((t) => (
        <li key={t} className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-3.5 h-3.5 border border-line" style={{ background: `rgb(${TYPE_COLORS[t].join(",")})` }} />{t}</li>
      ))}
      <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-3 h-3 " style={{ background: "#8b0aa5" }} />doorway</li>
      <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-3 h-3 " style={{ background: "#febd2a" }} />doorway guessed</li>
    </ul>
  );
}

// "How this twin was built": the images and timings, private to this user.
function BuiltPanel({ plan, spaces, timings, labelInfo, aiLabels }: { plan: ImageData; spaces: SpacesResult; timings: Record<string, number>; labelInfo: LabelOutcome | null; aiLabels: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  return (
    <Panel>
      <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !src) setSrc(drawOverlay(plan, spaces.lab, spaces.regions).toDataURL("image/jpeg", 0.7)); }}>
        <summary className="cursor-pointer font-semibold">How this twin was built</summary>
        <ol className="mt-3 text-sm flex flex-col gap-2 list-decimal pl-5">
          <li>Computer vision found {spaces.regions.length} spaces from the wall lines (dark pixels; door gaps closed; outside sealed).</li>
          <li>{aiLabels ? <>Claude read the printed labels of the numbered spaces{labelInfo?.kind === "ai" ? ` (${labelInfo.tiles} request${labelInfo.tiles > 1 ? "s" : ""} in parallel, ${(labelInfo.ms / 1000).toFixed(1)} s)` : ""}. Shapes come only from computer vision.</> : "Room types were guessed from size and shape (AI labels not used)."}</li>
          <li>Repairs: narrow hallways recovered, text holes filled, slivers merged, faint walls split.</li>
          <li>Doorways inferred (maps draw door swings, not gaps); routes may never cut through rooms.</li>
        </ol>
        {src && <img src={src} alt="The numbered spaces Claude was shown" className="mt-3 border border-line" />}
        <table className="mt-3 text-sm w-full tabular-nums">
          <tbody>
            {Object.entries(timings).map(([k, v]) => <tr key={k} className="border-t border-line"><td className="py-1 pr-2">{k}</td><td className="text-right">{v} ms</td></tr>)}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Only you can see this. Nothing here leaves your device.</p>
      </details>
    </Panel>
  );
}

// The network from the floor plan pipeline -> the inputs of the sensory model / router.
const twinDataCache = new WeakMap<object, TwinData>();
function twinDataOf(t: TwinT): TwinData {
  const n = t.network;
  if (!twinDataCache.has(n)) twinDataCache.set(n, { grid: n.grid, disp: n.disp, width: n.width, w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms });
  return twinDataCache.get(n)!;
}

const prefix = (t: Record<string, number>, p: string) => Object.fromEntries(Object.entries(t).map(([k, v]) => [p + k, v]));

// "TJ floor2.png" -> 2, "level-3.jpg" -> 3; null if the name has no floor number.
function floorFromName(name: string): number | null {
  const m = name.toLowerCase().match(/(?:floor|level|fl|lvl)[ _-]*(\d{1,2})/) ?? name.match(/(?:^|\D)(\d)(?:\D*\.\w+$)/);
  return m ? Number(m[1]) : null;
}

async function fileToImageData(f: File): Promise<ImageData> {
  const bmp = await createImageBitmap(f);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, c.width, c.height);
}

// One saved building file (same format as "Download file").
async function packTwin(a: { id: string; name: string; floor: string; school?: SchoolLink; plan: ImageData; spaces: { W: number; H: number; regions: SpacesResult["regions"]; scale: number; lab: Int32Array }; labels: LabelMap; corr: Corrections; aiLabels: boolean; twin: TwinT; timings: Record<string, number> }): Promise<SavedTwin> {
  const c = document.createElement("canvas");
  c.width = a.plan.width;
  c.height = a.plan.height;
  c.getContext("2d")!.putImageData(a.plan, 0, 0);
  const n = a.twin.network;
  const now = new Date().toISOString();
  return {
    version: 1, id: a.id, name: a.name, floor: a.floor, createdAt: now, updatedAt: now, W: a.spaces.W, H: a.spaces.H,
    planJpeg: c.toDataURL("image/png"), regions: a.spaces.regions, scale: a.spaces.scale, spacesLab: await packI32(a.spaces.lab),
    labels: a.labels, corrections: a.corr, aiLabels: a.aiLabels,
    twin: {
      lab: await packI32(a.twin.lab), labels: a.twin.labels, provisional: a.twin.provisional, repairs: a.twin.repairs,
      network: { ...n, grid: await packU16(n.grid), disp: await packU16(n.disp), width: await packU8(n.width) },
    },
    georef: null, timings: a.timings, ...(a.school ? { school: a.school } : {}),
  };
}
