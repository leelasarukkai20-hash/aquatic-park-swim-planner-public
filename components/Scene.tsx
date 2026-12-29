"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { type Map as MLMap, type StyleSpecification, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Conditions } from "@/lib/noaa";
import type { ModelField } from "@/lib/model";
import { compass, metresPerDegree, distanceM, vecToBearing, type LngLat } from "@/lib/geo";
import { sunAltitude, lightFor, type Light } from "@/lib/sun";
import { ROUTES, MARKS, type Route } from "@/lib/routes";
import { addImagery, lightImagery } from "./imagery";
import { onGoogle, noteStat } from "./google3d";

const TZ = "America/Los_Angeles";
const fmt = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const KNOT = 0.514444;
const PACE_S_PER_M = 1.2; // 2 minutes per 100 m, used only to time the swim back
const CAM = { label: "South End Rowing Club webcam", href: "https://www.earthcam.com/usa/california/sanfrancisco/?cam=rowingclub" };
const NEAR_CAM: LngLat = [-122.4228, 37.8088];
// Opening views. With Google's city, the camera starts just west of the Golden Gate Bridge, looking east, waits
// (under a dark veil, 4 s at most) for the 3D city, then flies east along the shore to the cove. Without it, or
// if Google fails, the older opening over the Bay plays on the photos.
const COVE_VIEW = { center: [-122.4235, 37.8092] as [number, number], zoom: 16.1, pitch: 62, bearing: 183 };
const OLD_START = { center: [-122.4262, 37.8335] as [number, number], zoom: 13.4, pitch: 72, bearing: 196 };
const BRIDGE_START = { center: [-122.4781, 37.8172] as [number, number], zoom: 15.2, pitch: 60, bearing: 112 };
const HOLD_MAX_MS = 4000, FLIGHT_MS = 5500;
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

const STYLE: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    ofm: { type: "vector", url: "https://tiles.openfreemap.org/planet", attribution: "© OpenStreetMap contributors · OpenFreeMap" },
    dem: { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 14 },
  },
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#6f8796" } }],
};

// The forecast area ends out in the Bay; current lines fade out over this distance from its edge, so no line
// marks where the data stops. The south edge runs mostly through the city, close to the cove, so it fades sooner.
const EDGE_FADE_M = 1400, EDGE_FADE_S_M = 600;

// The water the current lines are drawn on: a fixed outline of the Bay over the whole forecast area, from
// OpenStreetMap (OpenFreeMap tiles, zoom 14), stored as rounded deltas in public/water.json. A fixed outline
// can't go stale while the camera flies or waits for map tiles, which is what drew a hard edge before.
type Rings = number[][][][]; // polygons > rings > [lng, lat]
let waterOutline: Promise<Rings | null> | null = null;
function loadWater(): Promise<Rings | null> {
  waterOutline ??= fetch("/water.json").then((r) => (r.ok ? r.json() : null)).then((d: number[][][] | null) => d && d.map((poly) => poly.map((ring) => {
    const out: number[][] = [];
    let x = 0, y = 0;
    for (let i = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; out.push([x / 1e5, y / 1e5]); }
    return out;
  }))).catch(() => null);
  return waterOutline;
}
// Keep only the part of a ring in front of the camera, so nothing behind it is projected onto the screen.
// minAhead is how far ahead of the camera's ground point (in metres, along the view) the ground must be.
function clipFront(ring: number[][], c: { lng: number; lat: number }, bearing: number, minAhead: number): number[][] {
  const b = (bearing * Math.PI) / 180, mx = Math.cos((c.lat * Math.PI) / 180) * 111320, my = 110540;
  const dx = Math.sin(b), dy = Math.cos(b);
  const ahead = (p: number[]) => (p[0] - c.lng) * mx * dx + (p[1] - c.lat) * my * dy - minAhead;
  const out: number[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], z = ring[(i + 1) % ring.length], da = ahead(a), dz = ahead(z);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (dz >= 0)) { const t = da / (da - dz); out.push([a[0] + (z[0] - a[0]) * t, a[1] + (z[1] - a[1]) * t]); }
  }
  return out;
}

// ---- the model field: nearby cells, blended by distance and interpolated in time ----
type Field = { m: ModelField; buckets: Map<string, number[]> };
const BX = 0.002, BY = 0.0016;
const key = (lon: number, lat: number) => `${Math.floor(lon / BX)},${Math.floor(lat / BY)}`;
function makeField(m: ModelField): Field {
  const buckets = new Map<string, number[]>();
  m.cells.forEach(([lon, lat], i) => { const k = key(lon, lat); (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i); });
  return { m, buckets };
}
function timeIndex(m: ModelField, t: number) {
  const T = m.times;
  if (t <= T[0]) return { k: 0, f: 0 };
  for (let k = 0; k < T.length - 1; k++) if (t < T[k + 1]) return { k, f: (t - T[k]) / (T[k + 1] - T[k]) };
  return { k: T.length - 1, f: 0 };
}
// Current (knots east, north) at a point, with a 0..1 weight that fades near the edge of the model area.
function sample(F: Field, lon: number, lat: number, t: number): { e: number; n: number; w: number } | null {
  const { m } = F;
  const bx = Math.floor(lon / BX), by = Math.floor(lat / BY);
  const { k, f } = timeIndex(m, t);
  const k2 = Math.min(k + 1, m.times.length - 1);
  let we = 0, wn = 0, ws = 0, near = Infinity;
  const mp = metresPerDegree(lat);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const list = F.buckets.get(`${bx + dx},${by + dy}`);
    if (!list) continue;
    for (const i of list) {
      const [clon, clat] = m.cells[i];
      const d = Math.hypot((clon - lon) * mp.x, (clat - lat) * mp.y);
      if (d < near) near = d;
      const w = 1 / (d * d + 900);
      const u = m.u[k][i] * (1 - f) + m.u[k2][i] * f, v = m.v[k][i] * (1 - f) + m.v[k2][i] * f;
      we += u * w; wn += v * w; ws += w;
    }
  }
  if (!ws || near > 260) return null;
  const b = m.box;
  const edge = b ? Math.min((lon - b.w) * mp.x, (b.e - lon) * mp.x, (b.n - lat) * mp.y, ((lat - b.s) * mp.y * EDGE_FADE_M) / EDGE_FADE_S_M) : 1e9;
  const w = Math.max(0, Math.min(1, edge / EDGE_FADE_M)) * Math.max(0, Math.min(1, (260 - near) / 120));
  return { e: we / ws, n: wn / ws, w };
}
function pointSeries(m: ModelField, at: LngLat) {
  const idx = m.cells.map((c, i) => [distanceM(at, c as LngLat), i]).sort((a, b) => a[0] - b[0]).slice(0, 3);
  return m.times.map((_, k) => {
    let u = 0, v = 0, w = 0;
    for (const [d, i] of idx) { const ww = 1 / Math.max(1, d); u += m.u[k][i] * ww; v += m.v[k][i] * ww; w += ww; }
    return { u: u / w, v: v / w };
  });
}
function pointNow(m: ModelField, at: LngLat, t: number) {
  const s = pointSeries(m, at);
  const { k, f } = timeIndex(m, t);
  const k2 = Math.min(k + 1, s.length - 1);
  const u = s[k].u * (1 - f) + s[k2].u * f, v = s[k].v * (1 - f) + s[k2].v * f;
  let turn: number | null = null;
  for (let j = k + 1; j < s.length; j++) {
    const a = s[j - 1], b = s[j];
    const pa = a.u * u + a.v * v, pb = b.u * u + b.v * v;
    if (pa > 0 && pb <= 0) { const fr = pa / (pa - pb || 1); turn = m.times[j - 1] + (m.times[j] - m.times[j - 1]) * fr; break; }
  }
  if (turn != null && turn < t) turn = null;
  return { kn: Math.hypot(u, v), toward: vecToBearing(u, v), u, v, turn };
}
function ahead(h: number) {
  const mins = Math.round(h * 60), hr = Math.floor(mins / 60), mn = mins % 60;
  if (!hr) return `in ${mn} min`;
  return `in ${hr} hour${hr > 1 ? "s" : ""}${mn ? ` ${mn} min` : ""}`;
}
const roundTime = (ms: number) => fmt(Math.round(ms / 300e3) * 300e3);

// ---- routes: split into 25 m pieces and score each against the forecast ----
type Piece = { a: LngLat; b: LngLat; mid: LngLat; len: number; dir: { e: number; n: number } };
function pieces(path: LngLat[]): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const A = path[i], B = path[i + 1], L = distanceM(A, B), n = Math.max(1, Math.round(L / 25));
    for (let j = 0; j < n; j++) {
      const a: LngLat = [A[0] + ((B[0] - A[0]) * j) / n, A[1] + ((B[1] - A[1]) * j) / n];
      const b: LngLat = [A[0] + ((B[0] - A[0]) * (j + 1)) / n, A[1] + ((B[1] - A[1]) * (j + 1)) / n];
      const mp = metresPerDegree(a[1]), de = (b[0] - a[0]) * mp.x, dn = (b[1] - a[1]) * mp.y, d = Math.hypot(de, dn) || 1;
      out.push({ a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], len: L / n, dir: { e: de / d, n: dn / d } });
    }
  }
  return out;
}
function along(F: Field, p: Piece, t: number, sign = 1) {
  const c = sample(F, p.mid[0], p.mid[1], t) ?? (() => { const s = pointNow(F.m, p.mid, t); return { e: s.u, n: s.v, w: 1 }; })();
  return sign * (c.e * p.dir.e + c.n * p.dir.n);
}
const SWIM = 1 / PACE_S_PER_M; // still-water speed, m/s
// Swim the route piece by piece at the 2 min/100 m pace, reading the forecast at the moment you reach
// each piece, so a turn of the current partway through is counted. Returns minutes and the help in knots.
function swimLeg(F: Field, ps: Piece[], t0: number, sign: 1 | -1) {
  let t = t0, help = 0, len = 0;
  const order = sign === 1 ? ps : [...ps].reverse();
  for (const p of order) {
    const a = along(F, p, t, sign) * KNOT; // m/s along the way you're swimming
    t += (p.len / Math.max(0.25, SWIM + a)) * 1000;
    help += (a / KNOT) * p.len; len += p.len;
  }
  return { end: t, min: (t - t0) / 60000, help: help / len };
}
function scoreRoute(F: Field | null, r: Route, t: number) {
  const ps = pieces(r.path);
  const len = ps.reduce((s, p) => s + p.len, 0);
  const strength = ps.map((p) => {
    if (!F) return 0;
    const c = sample(F, p.mid[0], p.mid[1], t) ?? (() => { const q = pointNow(F.m, p.mid, t); return { e: q.u, n: q.v, w: 1 }; })();
    return Math.hypot(c.e, c.n);
  });
  if (!F) return { ps, len, strength, out: null, back: null, still: 0 };
  const out = swimLeg(F, ps, t, 1);
  const back = r.loop ? null : swimLeg(F, ps, out.end, -1);
  const still = ((r.loop ? len : 2 * len) / SWIM) / 60;
  return { ps, len, strength, out, back, still };
}
const legWord = (k: number) => (k > 0.15 ? "easy" : k < -0.15 ? "harder" : "even");
function summary(r: Route, s: ReturnType<typeof scoreRoute>) {
  if (!s.out) return null;
  const mean = s.strength.reduce((a, v, i) => a + v * s.ps[i].len, 0) / s.len;
  if (r.loop) {
    const feelLap = mean < 0.3 ? "Calm lap" : mean < 0.8 ? "Some current on the lap" : "Strong current on parts of the lap";
    return feelLap;
  }
  const o = legWord(s.out.help), b = legWord(s.back!.help);
  if (o === "even" && b === "even") return "Little current either way";
  const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
  return `${cap(o)} out, ${b} back`;
}
function timeDelta(s: ReturnType<typeof scoreRoute>) {
  if (!s.out) return null;
  const total = s.out.min + (s.back ? s.back.min : 0), d = Math.round(total - s.still);
  const what = s.back ? "the round trip" : "the lap";
  if (Math.abs(d) < 1) return `About the same time as still water for ${what}.`;
  return `The current ${d > 0 ? "adds" : "saves"} about ${Math.abs(d)} min over ${what}, compared with still water.`;
}
const CALM = "#e8eef6", MODERATE = "#7fd3ff", STRONG = "#ffb26b";
const strengthColor = (k: number) => (k < 0.3 ? CALM : k < 0.8 ? MODERATE : STRONG);
const dist = (m: number) => `${Math.round(m / 10) * 10} m (${Math.round((m * 1.0936) / 10) * 10} yd)`;

type Card =
  | { kind: "point"; title: string; at: LngLat; how?: string }
  | { kind: "route"; id: string };

export default function Scene() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const rippleCanvas = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [veil, setVeil] = useState<"on" | "fading" | "off">("off");
  const [cond, setCond] = useState<Conditions | null>(null);
  const [model, setModel] = useState<ModelField | null>(null);
  const [modelErr, setModelErr] = useState(false);
  const [now, setNow] = useState(0);
  const [offsetH, setOffsetH] = useState(0);
  const [ready, setReady] = useState(false);
  const [mapErr, setMapErr] = useState<string | null>(null);
  const [route, setRoute] = useState<string | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const t = now + offsetH * 3600e3;
  const tRef = useRef(t); tRef.current = t;
  const field = useMemo(() => (model ? makeField(model) : null), [model]);
  const fieldRef = useRef<Field | null>(null); fieldRef.current = field;
  const light: Light = useMemo(() => lightFor(sunAltitude(t || Date.now(), 37.81, -122.42)), [Math.round(t / 600e3)]);
  const lightRef = useRef(light); lightRef.current = light;
  const maxH = model ? Math.max(0, (model.times[model.times.length - 1] - now) / 3600e3) : 12;
  const routeRef = useRef(route); routeRef.current = route;

  useEffect(() => {
    setNow(Date.now());
    // Links from the Claude card can open a chosen swim and time: /?swim=east&at=<ms>. Without them the page opens as usual.
    const q = new URLSearchParams(window.location.search);
    const sw = q.get("swim"), at = Number(q.get("at"));
    if (sw && ROUTES.some((r) => r.id === sw)) { setRoute(sw); setCard({ kind: "route", id: sw }); }
    if (at > Date.now()) setOffsetH(Math.min(12, Math.round(((at - Date.now()) / 3600e3) * 4) / 4));
    const tick = setInterval(() => setNow(Date.now()), 60000);
    fetch("/api/conditions").then((r) => r.json()).then(setCond).catch(() => {});
    fetch("/api/model").then((r) => (r.ok ? r.json() : Promise.reject())).then(setModel).catch(() => setModelErr(true));
    return () => clearInterval(tick);
  }, []);

  // Map, camera fly-in, layers
  useEffect(() => {
    if (!box.current) return;
    let map: MLMap;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hasKey = !!(document.getElementById("gk") as HTMLElement | null)?.dataset.k;
    const swimLink = ROUTES.some((r) => r.id === new URLSearchParams(window.location.search).get("swim"));
    const bridge = hasKey && !reduce && !swimLink;
    if (bridge) setVeil("on");
    const start = bridge ? BRIDGE_START : OLD_START;
    try {
      map = new maplibregl.Map({
        container: box.current, style: STYLE,
        ...start, maxPitch: 78, minZoom: 11, maxZoom: 19.5,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2), attributionControl: { compact: true },
      });
    } catch {
      setVeil("off");
      setMapErr("The 3D view needs WebGL, which most phones and laptops have.");
      return;
    }
    mapRef.current = map;
    map.on("load", () => {
      addImagery(map);
      map.setTerrain({ source: "dem", exaggeration: 1.15 });
      map.addLayer({ id: "watermask", type: "fill", source: "ofm", "source-layer": "water", paint: { "fill-color": "#000", "fill-opacity": 0.01 } });
      map.addLayer({
        id: "buildings", type: "fill-extrusion", source: "ofm", "source-layer": "building", minzoom: 14.5,
        paint: {
          "fill-extrusion-color": lightRef.current.building,
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.32,
        },
      });
      map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "route-casing", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#0b1628", "line-opacity": 0.45, "line-width": ["interpolate", ["linear"], ["zoom"], 14, 5, 18, 11] } });
      map.addLayer({ id: "route-line", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "c"], "line-width": ["interpolate", ["linear"], ["zoom"], 14, 2.5, 18, 6] } });
      applyLight(map, lightRef.current);
      setReady(true);
      if (bridge) { bridgeIntro(map); return; }
      map.once("idle", () => {
        const r = ROUTES.find((x) => x.id === routeRef.current);
        if (r) {
          const b = new maplibregl.LngLatBounds(r.path[0], r.path[0]);
          r.path.forEach((p) => b.extend(p));
          map.fitBounds(b, { padding: { top: 90, bottom: 260, left: 40, right: 40 }, pitch: 55, bearing: 183, maxZoom: 17.2, duration: reduce ? 0 : 4000 });
          return;
        }
        if (reduce) map.jumpTo(COVE_VIEW); else map.flyTo({ ...COVE_VIEW, duration: 7000, curve: 1.25, essential: true });
      });
      map.on("click", (e) => {
        const hit = map.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], { layers: ["route-line"] });
        if (hit.length && routeRef.current) { setCard({ kind: "route", id: routeRef.current }); return; }
        const wet = map.queryRenderedFeatures(e.point, { layers: ["watermask"] });
        if (wet.length) setCard({ kind: "point", title: "Here", at: [e.lngLat.lng, e.lngLat.lat] });
        else setCard(null);
      });
    });
    return () => map.remove();
  }, []);

  // The bridge opening: hold under the veil until Google's city is in (or 4 s), lift the veil, fly to the cove.
  // A touch, click or scroll at any point hands the camera to the visitor. If Google fails, the old opening plays.
  function bridgeIntro(map: MLMap) {
    const t0 = performance.now();
    let went = false, yours = false;
    const el = map.getContainer();
    const lift = () => { setVeil("fading"); setTimeout(() => setVeil("off"), 700); };
    const mine = () => { yours = true; map.stop(); };
    const stopOn = ["pointerdown", "wheel", "touchstart"] as const;
    stopOn.forEach((e) => el.addEventListener(e, mine, { passive: true }));
    const cleanup = () => stopOn.forEach((e) => el.removeEventListener(e, mine));
    const go = (why: "in" | "cap" | "failed") => {
      if (went) return;
      went = true;
      noteStat("intro", { why, holdMs: Math.round(performance.now() - t0) });
      lift();
      if (yours) { cleanup(); return; }
      if (why === "failed") {
        // The photos can't show the bridge well, so go back to the opening over the Bay.
        map.jumpTo(OLD_START);
        map.once("idle", () => { if (!yours) map.flyTo({ ...COVE_VIEW, duration: 7000, curve: 1.25, essential: true }); cleanup(); });
        return;
      }
      map.easeTo({ ...COVE_VIEW, duration: FLIGHT_MS, easing: easeInOut, essential: true });
      map.once("moveend", () => { noteStat("introDoneMs", Math.round(performance.now() - t0)); cleanup(); });
    };
    onGoogle((s) => go(s === "in" ? "in" : "failed"));
    setTimeout(() => go("cap"), HOLD_MAX_MS);
  }

  useEffect(() => { const map = mapRef.current; if (ready && map) applyLight(map, light); }, [ready, light]);

  // The two marks
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const ms = MARKS.map((m) => {
      const el = document.createElement("button");
      el.className = `mark ${m.id}`;
      el.setAttribute("aria-label", m.name);
      el.innerHTML = m.id === "flag"
        ? `<svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true"><path d="M2 1v16" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M2.8 1.8h9l-2.2 3 2.2 3h-9z" fill="#ff6b5a"/></svg><span></span>`
        : `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="#ffb020" stroke="#fff" stroke-width="1.6"/></svg><span></span>`;
      (el.querySelector("span") as HTMLElement).textContent = m.name;
      el.addEventListener("click", (e) => { e.stopPropagation(); setCard({ kind: "point", title: m.name, at: m.at, how: m.how }); });
      return new maplibregl.Marker({ element: el, anchor: m.id === "flag" ? "bottom-left" : "left", offset: m.id === "flag" ? [-2, 0] : [-7, 0], opacity: "1", opacityWhenCovered: "1" }).setLngLat(m.at).addTo(map);
    });
    return () => ms.forEach((m) => m.remove());
  }, [ready]);

  // Draw the chosen route, coloured by how strong the forecast current is along it
  const scored = useMemo(() => {
    const r = ROUTES.find((x) => x.id === route);
    return r ? { r, s: scoreRoute(field, r, t) } : null;
  }, [route, field, Math.round(t / 300e3)]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = map.getSource("route") as GeoJSONSource | undefined;
    if (!src) return;
    if (!scored) { src.setData({ type: "FeatureCollection", features: [] }); return; }
    const { s } = scored;
    src.setData({
      type: "FeatureCollection",
      features: s.ps.map((p, i) => ({
        type: "Feature", properties: { c: field ? strengthColor(s.strength[i]) : CALM },
        geometry: { type: "LineString", coordinates: [p.a, p.b] },
      })),
    });
  }, [ready, scored, field]);
  useEffect(() => {
    const map = mapRef.current;
    const r = ROUTES.find((x) => x.id === route);
    if (!map || !r) return;
    const b = new maplibregl.LngLatBounds(r.path[0], r.path[0]);
    r.path.forEach((p) => b.extend(p));
    map.fitBounds(b, { padding: { top: 90, bottom: 260, left: 40, right: 40 }, pitch: 55, bearing: 183, maxZoom: 17.2, duration: 1400 });
  }, [route]);

  // The water layer: fine current lines that drift with the forecast, and soft ripples when close in.
  // Lines live in map coordinates, so they stay on and move with the map while you drag, zoom or move the
  // time. Slow water shows as faint, slow drift; where the forecast has no data, nothing is drawn.
  const [slack, setSlack] = useState(false);
  useEffect(() => {
    const map = mapRef.current, cv = canvas.current, rc = rippleCanvas.current;
    if (!ready || !map || !cv || !rc) return;
    const ctx = cv.getContext("2d")!, rctx = rc.getContext("2d")!;
    const mcv = document.createElement("canvas");
    const mctx = mcv.getContext("2d", { willReadFrequently: true })!;
    let mask: Uint8ClampedArray | null = null, mw = 0, mh = 0, raf = 0, moving = false, lastMask = 0, wetFrac = 0;
    let polys: Rings = []; // water outline, in lng/lat
    let fixed = false; // true once the fixed outline has loaded; until then (or if it fails) the map's own water is read
    const MS = 4, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const phone = window.innerWidth < 700;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const resize = () => {
      const r = map.getContainer().getBoundingClientRect();
      cv.width = r.width * dpr; cv.height = r.height * dpr; cv.style.width = r.width + "px"; cv.style.height = r.height + "px"; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rc.width = r.width; rc.height = r.height; rc.style.width = r.width + "px"; rc.style.height = r.height + "px"; // ripples at 1x: soft is fine
    };
    resize();
    const readWater = () => {
      if (fixed) return;
      const next: Rings = [];
      for (const f of map.queryRenderedFeatures({ layers: ["watermask"] })) {
        const g = f.geometry as GeoJSON.Geometry;
        if (g.type === "Polygon") next.push(g.coordinates as number[][][]);
        else if (g.type === "MultiPolygon") next.push(...(g.coordinates as number[][][][]));
      }
      if (next.length) polys = next;
    };
    const drawMask = () => {
      lastMask = performance.now();
      mw = Math.ceil(cv.clientWidth / MS); mh = Math.ceil(cv.clientHeight / MS);
      if (mcv.width !== mw) mcv.width = mw;
      if (mcv.height !== mh) mcv.height = mh;
      mctx.clearRect(0, 0, mw, mh); mctx.fillStyle = "#fff";
      if (!polys.length) { mask = null; return; }
      // Ground behind the camera would land on the screen mirrored, so it is cut off first. A point on the
      // ground h metres ahead of the camera's ground point sits h*sin(pitch) + alt*cos(pitch) in front of it.
      let cam: { lng: number; lat: number } | null = null, minAhead = 0;
      try {
        const tr = (map as any).transform, p = (map.getPitch() * Math.PI) / 180;
        const alt = Math.max(1, tr?.getCameraAltitude?.() ?? 0);
        if (Math.sin(p) > 0.05) { cam = tr?.getCameraLngLat?.() ?? null; minAhead = (alt * 0.05 - alt * Math.cos(p)) / Math.sin(p); }
      } catch { cam = null; }
      const bearing = map.getBearing();
      for (const poly of polys) {
        mctx.beginPath();
        for (const r of poly) {
          const ring = cam ? clipFront(r, cam, bearing, minAhead) : r;
          ring.forEach((c, i) => { const q = map.project(c as [number, number]); i ? mctx.lineTo(q.x / MS, q.y / MS) : mctx.moveTo(q.x / MS, q.y / MS); });
          if (ring.length) mctx.closePath();
        }
        mctx.fill("evenodd");
      }
      mask = mctx.getImageData(0, 0, mw, mh).data;
      let n = 0; for (let i = 3; i < mask.length; i += 16) if (mask[i] > 128) n++;
      wetFrac = n / (mask.length / 16);
    };
    const wet = (x: number, y: number) => !mask ? false : x >= 0 && y >= 0 && x < mw * MS && y < mh * MS && mask[(Math.floor(y / MS) * mw + Math.floor(x / MS)) * 4 + 3] > 128;
    // Metres per screen pixel at the map's centre, to turn the on-screen pace of a line into map distance.
    const mpp = (lat: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * Math.pow(2, map.getZoom()));

    // "Slack here" when almost none of the water on screen runs at 0.15 kn or more.
    let slackT = -1;
    const checkSlack = () => {
      const F = fieldRef.current;
      slackT = Math.round(tRef.current / 120e3);
      if (!F || !mask) { setSlack(false); return; }
      let wetN = 0, running = 0;
      const G = 44;
      for (let y = G / 2; y < cv.clientHeight; y += G) for (let x = G / 2; x < cv.clientWidth; x += G) {
        if (!wet(x, y)) continue;
        const ll = map.unproject([x, y]);
        const v = sample(F, ll.lng, ll.lat, tRef.current);
        if (!v || v.w < 0.05) continue;
        wetN++; if (Math.hypot(v.e, v.n) >= 0.15) running++;
      }
      setSlack(wetN > 0 && running < Math.max(2, wetN * 0.05));
    };

    // Ripple texture: short soft crests, light and dark, tiled seamlessly.
    const T = 256, tex = document.createElement("canvas"); tex.width = T; tex.height = T;
    const tctx = tex.getContext("2d")!;
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    tctx.lineCap = "round";
    for (let k = 0; k < 170; k++) {
      const x = rnd() * T, y = rnd() * T, L = 6 + rnd() * 16, a = (rnd() - 0.5) * 0.5, light = rnd() > 0.45;
      tctx.strokeStyle = light ? `rgba(255,255,255,${0.35 + rnd() * 0.4})` : `rgba(0,10,25,${0.25 + rnd() * 0.3})`;
      tctx.lineWidth = 1 + rnd() * 1.4;
      for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) {
        tctx.beginPath(); tctx.moveTo(x + ox - Math.cos(a) * L / 2, y + oy - Math.sin(a) * L / 2);
        tctx.quadraticCurveTo(x + ox, y + oy - 1.5, x + ox + Math.cos(a) * L / 2, y + oy + Math.sin(a) * L / 2); tctx.stroke();
      }
    }
    const pattern = rctx.createPattern(tex, "repeat")!;
    let off = { x: 0, y: 0 }, drift = { x: 0, y: 0 }, last = 0, frameN = 0;

    type P = { lng: number; lat: number; age: number; life: number };
    let parts: P[] = [];
    const spawn = (): P | null => {
      const F = fieldRef.current;
      if (!F || !mask) return null;
      for (let k = 0; k < 6; k++) {
        const x = Math.random() * cv.clientWidth, y = Math.random() * cv.clientHeight;
        if (!wet(x, y)) continue;
        const ll = map.unproject([x, y]);
        const v = sample(F, ll.lng, ll.lat, tRef.current);
        if (!v || v.w < 0.05) continue;
        return { lng: ll.lng, lat: ll.lat, age: Math.floor(Math.random() * 20), life: 50 + Math.random() * 60 };
      }
      return null;
    };
    const clearRipples = () => rctx.clearRect(0, 0, rc.width, rc.height);
    const drawStatic = () => {
      const F = fieldRef.current;
      ctx.clearRect(0, 0, cv.width, cv.height);
      if (!F || !mask) return;
      const col = lightRef.current.streak, G = 22;
      ctx.lineWidth = 1; ctx.lineCap = "round";
      for (let y = G / 2; y < cv.clientHeight; y += G) for (let x = G / 2; x < cv.clientWidth; x += G) {
        if (!wet(x, y)) continue;
        const ll = map.unproject([x, y]);
        const v = sample(F, ll.lng, ll.lat, tRef.current);
        if (!v || v.w < 0.05) continue;
        const sp = Math.hypot(v.e, v.n), m = metresPerDegree(ll.lat);
        const q = map.project([ll.lng + (v.e / (sp || 1)) * 4 / m.x, ll.lat + (v.n / (sp || 1)) * 4 / m.y]);
        const dx = q.x - x, dy = q.y - y, d = Math.hypot(dx, dy) || 1, L = sp < 0.15 ? 2.5 : 4 + 4 * Math.min(sp, 2);
        ctx.strokeStyle = `rgba(${col},${((sp < 0.15 ? 0.14 : 0.35) * v.w).toFixed(2)})`;
        ctx.beginPath(); ctx.moveTo(x - (dx / d) * L, y - (dy / d) * L); ctx.lineTo(x + (dx / d) * L, y + (dy / d) * L); ctx.stroke();
      }
      ctx.globalCompositeOperation = "destination-in"; ctx.drawImage(mcv, 0, 0, cv.clientWidth, cv.clientHeight); ctx.globalCompositeOperation = "source-over";
    };
    const onStart = () => { moving = true; clearRipples(); };
    const settle = () => { moving = false; readWater(); drawMask(); checkSlack(); if (reduce.matches) drawStatic(); };
    const onResize = () => { resize(); drawMask(); };
    map.on("movestart", onStart); map.on("moveend", settle); map.on("idle", settle); map.on("resize", onResize);
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const F = fieldRef.current;
      if (!F) return;
      // While the map moves, redraw the water outline about twelve times a second.
      if (moving && now - lastMask > 80) drawMask();
      if (!mask) return;
      if (Math.round(tRef.current / 120e3) !== slackT) { checkSlack(); if (reduce.matches) drawStatic(); }
      if (reduce.matches) { if (moving) drawStatic(); return; }
      const w = cv.clientWidth, h = cv.clientHeight, z = map.getZoom();
      const dt = last ? Math.min(100, now - last) : 16; last = now;
      frameN++;
      // Ripples, every other frame to stay light on a phone, only close in and only while the map is still.
      const rz = Math.max(0, Math.min(1, (z - 14.8) / 1.5));
      if (frameN % 2 === 0 && !moving) {
        clearRipples();
        if (rz > 0) {
          off.x += (drift.x * 0.6 + 0.08) * dt / 16; off.y += (drift.y * 0.6 + 0.03) * dt / 16;
          const pitch = (map.getPitch() * Math.PI) / 180, sy = Math.max(0.35, Math.cos(pitch));
          rctx.save();
          rctx.globalAlpha = 0.11 * rz;
          rctx.setTransform(1, 0, 0, sy, 0, h * (1 - sy) * 0.15);
          rctx.translate(off.x % T, (off.y / sy) % T);
          rctx.fillStyle = pattern; rctx.fillRect(-T, -T, w + 2 * T, h / sy + 2 * T);
          rctx.restore();
          rctx.globalCompositeOperation = "destination-in"; rctx.imageSmoothingEnabled = true; rctx.drawImage(mcv, 0, 0, w, h); rctx.globalCompositeOperation = "source-over";
        }
      }
      // Current lines: trails fade each frame, faster while the map moves so they don't smear.
      ctx.globalCompositeOperation = "destination-in"; ctx.fillStyle = `rgba(0,0,0,${moving ? 0.6 : 0.9})`; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = "source-over";
      const target = Math.round((phone ? 650 : 1200) * Math.min(1, wetFrac * 1.4));
      for (let k = 0; k < 40 && parts.length < target; k++) { const p = spawn(); if (!p) break; parts.push(p); }
      if (parts.length > target) parts.length = target;
      const col = lightRef.current.streak, t = tRef.current, step = dt / 16;
      ctx.lineWidth = z > 16 ? 1.2 : 0.9; ctx.lineCap = "round";
      let sx = 0, sy = 0, sn = 0;
      for (let i = parts.length - 1; i >= 0; i--) {
        const q = parts[i];
        const v = sample(F, q.lng, q.lat, t);
        if (!v || v.w < 0.05) { parts.splice(i, 1); continue; }
        const sp = Math.hypot(v.e, v.n);
        // On-screen pace: 0.6 px a frame for slack water, up to about 4.6 px for strong current.
        const px = (sp < 0.15 ? 0.6 : 0.7 + 1.3 * Math.min(sp, 3)) * step, mm = mpp(q.lat) * px, m = metresPerDegree(q.lat);
        const nl = q.lng + (sp > 0.005 ? (v.e / sp) * mm / m.x : 0), nt = q.lat + (sp > 0.005 ? (v.n / sp) * mm / m.y : 0);
        const a = map.project([q.lng, q.lat]), b = map.project([nl, nt]);
        q.age++;
        if (!wet(b.x, b.y) || q.age > q.life || b.x < -20 || b.y < -20 || b.x > w + 20 || b.y > h + 20) { parts.splice(i, 1); continue; }
        const life = Math.sin(Math.PI * (q.age / q.life));
        const alpha = (sp < 0.15 ? 0.13 : Math.min(0.6, 0.2 + sp / 4)) * v.w * life;
        ctx.strokeStyle = `rgba(${col},${alpha.toFixed(3)})`;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        if (sp >= 0.15) { sx += (b.x - a.x) / step; sy += (b.y - a.y) / step; sn++; }
        q.lng = nl; q.lat = nt;
      }
      if (sn) drift = { x: sx / sn / 2.5, y: sy / sn / 2.5 };
      ctx.globalCompositeOperation = "destination-in"; ctx.imageSmoothingEnabled = false; ctx.drawImage(mcv, 0, 0, w, h); ctx.globalCompositeOperation = "source-over";
    };
    raf = requestAnimationFrame(frame);
    if (map.loaded()) settle();
    let gone = false;
    loadWater().then((w) => { if (gone || !w) return; polys = w; fixed = true; drawMask(); checkSlack(); if (reduce.matches) drawStatic(); });
    return () => { gone = true; cancelAnimationFrame(raf); map.off("movestart", onStart); map.off("moveend", settle); map.off("idle", settle); map.off("resize", onResize); };
  }, [ready]);
  const when = offsetH ? `${fmt(t)} · ${ahead(offsetH)}` : `Now · ${t ? fmt(t) : ""}`;
  const pickRoute = (id: string) => { const next = route === id ? null : id; setRoute(next); setCard(next ? { kind: "route", id: next } : null); };

  // The time slider: "Now" at the left, every third hour marked, the chosen time over the thumb.
  const sliderMax = Math.max(1, Math.floor(maxH * 4) / 4);
  const ticks: { p: number; label: string }[] = [];
  if (now) {
    for (let ms = Math.ceil(now / 3600e3) * 3600e3; ms <= now + sliderMax * 3600e3; ms += 3600e3) {
      const hr = Number(new Date(ms).toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
      const p = (ms - now) / (sliderMax * 3600e3);
      if (hr % 3 === 0 && p > 0.14 && p < 0.95) ticks.push({ p, label: new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", timeZone: TZ }) });
    }
  }

  let cardBody: React.ReactNode = null;
  if (card?.kind === "point") {
    const pn = model ? pointNow(model, card.at, t) : null;
    const nearCam = distanceM(card.at, NEAR_CAM) < 700;
    cardBody = (
      <>
        <h2>{card.title}</h2>
        {pn ? <p className="big">{pn.kn.toFixed(1)} kn <span>toward {compass(pn.toward)} · forecast</span></p> : <p className="big"><span>{modelErr ? "Forecast unavailable right now" : "Loading forecast…"}</span></p>}
        {pn?.turn ? <p>Turns about {roundTime(pn.turn)}.</p> : null}
        {card.how && <p className="muted">{card.how}</p>}
        <div className="links">
          <button onClick={() => mapRef.current?.easeTo({ center: card.at, zoom: 18.8, pitch: 30, duration: 1600 })}>Close-up</button>
          {nearCam && <a href={CAM.href} target="_blank" rel="noopener">{CAM.label} ↗</a>}
        </div>
      </>
    );
  } else if (card?.kind === "route" && scored) {
    const { r, s: sc } = scored;
    const line = summary(r, sc), delta = timeDelta(sc);
    const turn = model ? pointNow(model, r.path[Math.floor(r.path.length / 2)], t).turn : null;
    const swimEnd = sc.out ? (sc.back ? sc.back.end : sc.out.end) : t;
    cardBody = (
      <>
        <h2>{r.name}</h2>
        <p className="big">{dist(r.loop ? sc.len : sc.len * 2)} <span>{r.loop ? "one lap" : "out and back"}</span></p>
        {line ? (
          <>
            <p><b>{line}.</b>{turn && turn - t < 6 * 3600e3 ? ` The current turns about ${roundTime(turn)}${turn < swimEnd ? ", while you're out" : ""}.` : ""}</p>
            {delta && <p className="muted">{delta} Estimate at 2 min per 100 m, from the NOAA forecast.</p>}
          </>
        ) : <p className="muted">{modelErr ? "Forecast unavailable right now." : "Loading forecast…"}</p>}
        <p className="key"><i style={{ background: CALM }} /> calm <i style={{ background: MODERATE }} /> moderate <i style={{ background: STRONG }} /> strong current</p>
        <div className="links">
          <a href={CAM.href} target="_blank" rel="noopener">{CAM.label} ↗</a>
        </div>
      </>
    );
  }

  return (
    <div className="wrap" data-phase={light.phase}>
      <div ref={box} className="map" />
      {veil !== "off" && <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "#0b1628", opacity: veil === "on" ? 1 : 0, transition: "opacity .6s ease", pointerEvents: "none" }} />}
      <canvas ref={rippleCanvas} className="streaks" aria-hidden="true" style={veil === "on" ? { opacity: 0 } : { opacity: 1, transition: "opacity .6s ease" }} />
      <canvas ref={canvas} className="streaks" aria-hidden="true" style={veil === "on" ? { opacity: 0 } : { opacity: 1, transition: "opacity .6s ease" }} />
      <header className="hud top">
        <div><b>Aquatic Park</b><span>{when}</span></div>
        <div className="r">{cond?.wind ? <span>Wind {compass(cond.wind.fromDeg)} {cond.wind.knots.toFixed(0)} kn</span> : null}{cond?.waterTempF ? <span title={cond.waterTempF.where ? `Measured ${cond.waterTempF.where}` : undefined}>Water {cond.waterTempF.value.toFixed(0)}°{cond.waterTempF.station ? ` · ${cond.waterTempF.station}` : ""}</span> : null}</div>
      </header>
      {cardBody && (
        <section className="card" aria-live="polite">
          <button className="x" aria-label="Close" onClick={() => setCard(null)}>×</button>
          {cardBody}
        </section>
      )}
      <footer className="hud bottom">
        <div className="routes" role="group" aria-label="Routes">
          {ROUTES.map((r) => (
            <button key={r.id} className={route === r.id ? "on" : ""} aria-pressed={route === r.id} onClick={() => pickRoute(r.id)}>{r.short}</button>
          ))}
        </div>
        <div className="time" style={{ ["--p" as string]: String(offsetH / sliderMax) }}>
          {offsetH ? <output className="bubble" aria-hidden="true">{fmt(t)}</output> : null}
          <input aria-label="Time" aria-valuetext={offsetH ? `${fmt(t)}, ${ahead(offsetH)}` : "Now"} type="range" min={0} max={sliderMax} step={0.25} value={offsetH} onChange={(e) => setOffsetH(Number(e.target.value))} />
          <div className="ticks" aria-hidden="true">
            <span className="now">Now</span>
            {ticks.map((k) => <span key={k.label} style={{ ["--p" as string]: String(k.p) }}>{k.label}</span>)}
          </div>
        </div>
        <small><i className="swatch" aria-hidden="true" />{mapErr ?? (modelErr ? "Water current: forecast unavailable right now" : slack ? "Slack here: little current, so the lines are faint and slow. NOAA Bay forecast." : "Moving lines show the water's current: faint and slow where it's weak, bright and quick where it runs. NOAA Bay forecast; tap the water for a reading.")}</small>
      </footer>
    </div>
  );
}

function applyLight(map: MLMap, l: Light) {
  try { map.setSky({ "sky-color": l.sky, "horizon-color": l.horizon, "fog-color": l.fog, "sky-horizon-blend": 0.5, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.2 } as any); } catch {}
  lightImagery(map, l);
  if (map.getLayer("buildings")) map.setPaintProperty("buildings", "fill-extrusion-color", l.building);
}
