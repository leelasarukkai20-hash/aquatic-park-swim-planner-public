// Google Photorealistic 3D Tiles, drawn by deck.gl inside the MapLibre map. The NOAA photos show the wide
// view; as you come in close, Google's city fades in by itself, and it fades back to the photos as you pull
// out. Routes, marks, currents and light stay in MapLibre and the water layer. If Google fails or has used
// up the day's loads, the photos stay. The root file is fetched once per visit. Nothing is stored.
import type { Map as MLMap } from "maplibre-gl";
import type { Light } from "@/lib/sun";

// Google's mesh heights are above the WGS84 ellipsoid; sea level here is about 32.9 m below it. Measured on
// Leela's iPhone on Dec 27 (11 points over three loads): with this lift the cove's water sits at about zero.
const GEOID_M = 32.4;
const SITE = { lat: 37.809, lon: -122.4238 };
const ROOT = "https://tile.googleapis.com/v1/3dtiles/root.json";
const ROOT_MS = 20000, FADE_MS = 650;
// Zoom levels: start loading the city a little before it's needed, show it from Z_IN, hide it below Z_OUT.
const Z_LOAD = 14.0, Z_UNLOAD = 13.6, Z_IN = 15.0, Z_OUT = 14.4;
const COVE: [number, number][] = [[-122.4230, 37.8086], [-122.4240, 37.8090], [-122.4225, 37.8093], [-122.4246, 37.8085], [-122.4235, 37.8096]];
const PHOTO_ONLY = ["naip", "ortho", "ortho-cove", "water-tone", "buildings"];

let started = false, failed = false;
let lastLight: Light | null = null;
let ui: { box: HTMLDivElement; attr: HTMLDivElement; note: HTMLDivElement } | null = null;
let opacity = 0; // how much of Google's city shows, 0..1
const stats: Record<string, unknown> = {};
// The opening flight waits for the city: "in" once it has fully faded in, "failed" if it never will.
type GState = "in" | "failed";
let gState: GState | null = null, waiters: ((s: GState) => void)[] = [];
export function onGoogle(cb: (s: GState) => void) { if (gState) cb(gState); else waiters.push(cb); }
const emit = (s: GState) => { if (gState) return; gState = s; const w = waiters; waiters = []; w.forEach((f) => f(s)); };
export function noteStat(k: string, v: unknown) { stats[k] = v; }

const CSS = `
.g3d { position: absolute; right: 16px; top: calc(58px + env(safe-area-inset-top)); display: flex; flex-direction: column; align-items: flex-end; gap: 4px; max-width: 62%; z-index: 2; pointer-events: none; text-shadow: 0 1px 2px rgba(0,0,0,.5); color: #fff; transition: opacity .4s; }
.g3d .attr { font-size: 10px; line-height: 1.3; text-align: right; opacity: .95; }
.g3d .attr b { font-size: 12px; font-weight: 600; letter-spacing: -0.01em; margin-right: 4px; }
.g3d .note { font-size: 10.5px; text-align: right; opacity: .85; }
.mark.flag { padding: 0 4px 0 0; align-items: flex-end; }
.mark.buoy { padding-left: 0; }
.maplibregl-ctrl-attrib.maplibregl-compact { background: rgba(12,20,32,.5); color: #fff; }
.maplibregl-ctrl-attrib.maplibregl-compact a { color: #fff; }
.maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-button { background-color: rgba(255,255,255,.85); }
`;

function makeUi(map: MLMap) {
  const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
  const box = document.createElement("div"); box.className = "g3d";
  const attr = document.createElement("div"); attr.className = "attr"; attr.innerHTML = "<b>Google Maps</b><span></span>";
  attr.querySelector("b")!.setAttribute("aria-label", "Google Maps");
  attr.style.display = "none";
  const note = document.createElement("div"); note.className = "note";
  box.append(attr, note);
  map.getContainer().appendChild(box);
  ui = { box, attr, note };
}

// Collapse MapLibre's credits box; it starts open on narrow screens and covers the time slider.
function collapseCredits(map: MLMap) {
  const el = map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show");
  if (el) { el.classList.remove("maplibregl-compact-show"); el.removeAttribute("open"); }
}

// Photo layers show whenever the city isn't fully in, so there is never a gap; once it is, they and their
// credits are hidden, and holes left while tiles stream in after a pan show a dark water tone.
let photoOn = true;
function setPhotoLayers(map: MLMap, on: boolean) {
  if (on === photoOn) return;
  photoOn = on;
  for (const id of PHOTO_ONLY) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  if (map.getLayer("bg")) map.setPaintProperty("bg", "background-color", on ? "#6f8796" : "#2d3d48");
}

// Google's mesh has its own daylight, so at dusk and night the picture is dimmed a little as the city
// comes in, to match the brightened night photos.
let lastFilter = "";
export function lightGoogle(map: MLMap, l: Light) {
  lastLight = l;
  const b = l.bright < 1 ? Math.min(1, l.bright + 0.12) : 1;
  const k = failed ? 0 : opacity;
  const f = k > 0 && b < 1 ? `brightness(${(1 - (1 - b) * k).toFixed(3)}) saturate(${(1 + l.sat * 0.6 * k).toFixed(3)})` : "";
  if (f !== lastFilter) { lastFilter = f; map.getCanvas().style.filter = f; }
}

function beacon() {
  try { navigator.sendBeacon("/api/g3d", JSON.stringify(stats)); } catch {}
}

const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

export async function startGoogle(map: MLMap) {
  const key = (document.getElementById("gk") as HTMLElement | null)?.dataset.k ?? "";
  if (!key) { emit("failed"); return; }
  if (started) return;
  started = true;
  const phone = window.innerWidth < 700;
  stats.v = 4; stats.phone = phone; stats.dpr = window.devicePixelRatio; stats.w = window.innerWidth; stats.h = window.innerHeight;
  // Google covers the whole Bay, so the camera can go anywhere: no bounds, from the first touch.
  map.setMaxBounds(null);
  map.setMinZoom(11);
  // No terrain while Google is in use, so switching pictures never moves the camera.
  map.setTerrain(null);
  if (phone) map.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  makeUi(map);
  map.once("idle", () => collapseCredits(map));
  setTimeout(() => collapseCredits(map), 3000);
  // The route and spot cards offer a "Close-up photo" button; up close that is now Google's city.
  new MutationObserver(() => {
    if (failed) return;
    for (const b of map.getContainer().parentElement?.querySelectorAll(".card .links button") ?? []) if (b.textContent === "Close-up photo, Feb 2025") b.textContent = "Close-up";
  }).observe(map.getContainer().parentElement ?? document.body, { childList: true, subtree: true });
  let sentHidden = false;
  document.addEventListener("visibilitychange", () => { if (document.hidden && !sentHidden) { sentHidden = true; beacon(); } });

  const t0 = performance.now();
  let overlay: any = null, tileset: any = null, tilesLoaded = 0, lastCredits = "";
  let visible = false, depth = false, pickable = false, applied = "";
  let ready = false, quiet = 0, visibleSince = 0, rootTimer: ReturnType<typeof setTimeout> | null = null;
  let mod: { MapboxOverlay: any; Tile3DLayer: any; Matrix4: any } | null = null;
  let loadOptions: any = null;

  const fail = (why: string) => {
    if (failed) return;
    failed = true; stats.failed = why;
    opacity = 0; visible = false; apply();
    setPhotoLayers(map, true);
    map.setTerrain({ source: "dem", exaggeration: 1.15 });
    if (lastLight) lightGoogle(map, lastLight);
    if (ui) { ui.attr.style.display = "none"; ui.note.textContent = why; }
    beacon();
    emit("failed");
  };
  const onError = (e: unknown) => {
    const msg = String((e as Error)?.message ?? e);
    const quota = /429|quota|RESOURCE_EXHAUSTED/i.test(msg);
    stats.error = quota ? "quota" : msg.slice(0, 120);
    if (!tileset || quota) fail(quota ? "Showing the 2025 photos: Google's 3D view has used today's loads." : "Showing the 2025 photos: Google's 3D view isn't loading right now.");
  };

  const layer = () => new mod!.Tile3DLayer({
    id: "google-3d", data: ROOT, visible, opacity, pickable,
    // While fading, the mesh must not hide the photo's block buildings.
    parameters: { depthWriteEnabled: depth },
    beforeId: "watermask", // under the routes, over the photo underlay
    loadOptions,
    onTilesetLoad: (ts: any) => {
      tileset = ts; if (rootTimer) clearTimeout(rootTimer);
      stats.rootMs = Math.round(performance.now() - t0);
      // Google asks for every data credit of the tiles on screen, most frequent first, on one line.
      ts.options.onTraversalComplete = (selected: any[]) => {
        const count = new Map<string, number>();
        for (const t of selected) {
          const c: string | undefined = t?.content?.gltf?.asset?.copyright;
          if (c) for (const part of c.split(";")) { const p = part.trim(); if (p) count.set(p, (count.get(p) ?? 0) + 1); }
        }
        const text = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).join("; ");
        if (text !== lastCredits && ui) { lastCredits = text; ui.attr.querySelector("span")!.textContent = text; }
        return selected;
      };
    },
    onTileLoad: () => { tilesLoaded++; },
    // One missing tile is not worth giving up the 3D view; a failed start or a used-up day is.
    onTileError: onError,
  });
  function apply() {
    if (!overlay) return;
    const sig = `${visible}|${opacity.toFixed(3)}|${depth}|${pickable}`;
    if (sig === applied) return;
    applied = sig;
    overlay.setProps({ layers: [layer()] });
  }

  async function create() {
    try {
      const [{ MapboxOverlay }, { Tile3DLayer }, { Matrix4 }] = await Promise.all([
        import("@deck.gl/mapbox"), import("@deck.gl/geo-layers"), import("@math.gl/core"),
      ]);
      mod = { MapboxOverlay, Tile3DLayer, Matrix4 };
      const la = (SITE.lat * Math.PI) / 180, lo = (SITE.lon * Math.PI) / 180;
      const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
      const modelMatrix = new Matrix4().translate([up[0] * GEOID_M, up[1] * GEOID_M, up[2] * GEOID_M]);
      // One fixed set of options, so updating the layer never fetches the root file again.
      loadOptions = {
        core: { fetch: { headers: { "X-GOOG-API-KEY": key } } },
        tileset: {
          modelMatrix,
          // A little less detail and fewer downloads at once on a phone, so decoding doesn't stall dragging.
          // 24 turned buildings into pyramids on Leela's iPhone; 16 looked right and loaded in under 5 s.
          maximumScreenSpaceError: phone ? 16 : 8,
          memoryAdjustedScreenSpaceError: true,
          maximumMemoryUsage: phone ? 256 : 512,
          maxRequests: phone ? 16 : 24,
        },
      };
      rootTimer = setTimeout(() => { if (!tileset) fail("Showing the 2025 photos: Google's 3D view was slow to load."); }, ROOT_MS);
      overlay = new MapboxOverlay({ interleaved: true, layers: [layer()], onError });
      map.addControl(overlay);
      applied = "";
      apply();
    } catch (e) { onError(e); }
  }

  async function measureWater() {
    pickable = true; apply();
    await frame(); await frame();
    const zs: number[] = [];
    for (const p of COVE) {
      const q = map.project(p);
      const hit: any = overlay.pickObject({ x: q.x, y: q.y, radius: 0, unproject3D: true });
      const z = hit?.coordinate?.[2];
      if (typeof z === "number" && Number.isFinite(z)) zs.push(Math.round(z * 10) / 10);
    }
    pickable = false; apply();
    stats.waterZ = zs;
    beacon();
  }

  // One loop decides, every frame, how much of the city to show from the zoom level.
  const mv = { frames: 0, long: 0, worstMs: 0 };
  let last = performance.now(), lastCheck = 0, long = 0, frames = 0, measured = false, firstIn = false;
  const loop = (now: number) => {
    if (failed) return;
    requestAnimationFrame(loop);
    const dt = Math.min(100, now - last); last = now;
    if (opacity > 0 && opacity < 1) { frames++; if (dt > 50) long++; }
    if (opacity >= 1 && map.isMoving()) { mv.frames++; if (dt > 50) mv.long++; if (dt > mv.worstMs) mv.worstMs = Math.round(dt); stats.moving = mv; stats.tilesTotal = tilesLoaded; }
    const z = map.getZoom();
    const wantLoad = z >= Z_LOAD || (visible && z >= Z_UNLOAD);
    if (wantLoad && !overlay && !mod) { mod = {} as any; create(); }
    if (wantLoad !== visible && overlay) {
      visible = wantLoad;
      if (visible && !visibleSince) visibleSince = now;
      if (!visible) opacity = 0;
    }
    // Ready once the first view's tiles have all arrived (quiet for 0.3 s), or after 3 s whatever happens.
    if (!ready && tileset && visible && now - lastCheck > 100) {
      lastCheck = now;
      quiet = tileset.isLoaded() && tilesLoaded > 0 ? quiet + 100 : 0;
      if (quiet >= 300 || now - visibleSince > 3000) { ready = true; stats.readyMs = Math.round(now - t0); stats.tilesAtReady = tilesLoaded; stats.settled = quiet >= 300; }
    }
    const want3d = visible && (opacity > 0 ? z > Z_OUT : z >= Z_IN);
    const target = want3d && ready ? 1 : 0;
    if (opacity !== target) opacity = target > opacity ? Math.min(1, opacity + dt / FADE_MS) : Math.max(0, opacity - dt / FADE_MS);
    const full = opacity >= 1;
    depth = full;
    setPhotoLayers(map, !full);
    apply();
    if (lastLight) lightGoogle(map, lastLight);
    if (ui) {
      ui.attr.style.display = opacity > 0 ? "" : "none";
      ui.note.textContent = want3d && !ready && visibleSince && now - visibleSince > 1500 ? "Loading 3D…" : "";
    }
    if (full && !firstIn) { firstIn = true; stats.firstInMs = Math.round(now - t0); stats.zoomIn = Math.round(z * 10) / 10; emit("in"); }
    if (full && !measured && now - t0 > 1000) { measured = true; stats.fade = { frames, long }; measureWater(); }
  };
  requestAnimationFrame(loop);
}
