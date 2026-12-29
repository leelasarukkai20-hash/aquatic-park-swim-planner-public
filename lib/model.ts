// Surface currents from NOAA's San Francisco Bay Operational Forecast System (SFBOFS),
// read cell by cell from NOAA's data server. It's a model forecast, not a measurement.
const ROOT = "https://opendap.co-ops.nos.noaa.gov/thredds/dodsC/NOAA/SFBOFS/MODELS";
// Model cells from the Golden Gate to Angel Island and the Bay Bridge. In the model's numbering nearly all
// of them sit between these two indexes (checked Dec 27 against the full grid of 102,264 cells).
const I0 = 22286, I1 = 30947;
const BOX = { w: -122.535, e: -122.37, s: 37.795, n: 37.885 };
// Every cell within 1.6 km of the cove; further out, about one cell every 190 m, then every 250 m,
// so the page stays light on a phone.
const COVE = { lon: -122.4235, lat: 37.8092 };
function thinKey(lon: number, lat: number): string | null {
  const d = Math.hypot((lon - COVE.lon) * 88000, (lat - COVE.lat) * 111000);
  if (d < 1600) return null;
  const [gx, gy] = d < 4000 ? [0.0022, 0.0017] : [0.003, 0.0023];
  return `${d < 4000 ? "a" : "b"}${Math.floor(lon / gx)},${Math.floor(lat / gy)}`;
}
export type ModelField = {
  cycle: string;           // e.g. "2026-12-26T21:00Z"
  times: number[];         // epoch ms of each hour
  cells: [number, number][]; // lon, lat
  u: number[][];           // per time, knots east
  v: number[][];           // per time, knots north
  source: string;
  box: { w: number; e: number; s: number; n: number };
};
const KN = 1 / 0.514444;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function fileUrl(cycle: Date, hour: number) {
  const y = cycle.getUTCFullYear(), m = pad(cycle.getUTCMonth() + 1), d = pad(cycle.getUTCDate()), c = pad(cycle.getUTCHours());
  return `${ROOT}/${y}/${m}/${d}/sfbofs.t${c}z.${y}${m}${d}.fields.f${pad(hour, 3)}.nc`;
}
const q = (s: string) => encodeURIComponent(s).replace(/%2C/g, ",");
function parseArrays(txt: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const parts = txt.split(/\n(?=[A-Za-z_]+\[)/);
  for (const part of parts) {
    const m = part.match(/^([A-Za-z_]+)\[/);
    if (!m || part.startsWith("Dataset")) continue;
    const nums = part.split("\n").slice(1).join(",").replace(/\[[0-9]+\]/g, "").split(",").map((s) => s.trim()).filter(Boolean).map(Number);
    out[m[1]] = nums;
  }
  return out;
}
async function get(url: string, revalidate: number) {
  const r = await fetch(url, { next: { revalidate } } as RequestInit);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}
async function latestCycle(now: number): Promise<Date> {
  const base = new Date(now);
  base.setUTCMinutes(0, 0, 0);
  // Runs start at 03, 09, 15 and 21 UTC and appear a few hours later.
  for (let back = 0; back <= 36; back++) {
    const t = new Date(base.getTime() - back * 3600e3);
    if (t.getUTCHours() % 6 !== 3) continue;
    try { await get(fileUrl(t, 1) + ".dds", 1800); return t; } catch {}
  }
  throw new Error("No recent SFBOFS run found");
}
export async function getModel(now = Date.now(), hours = 13): Promise<ModelField> {
  const cycle = await latestCycle(now);
  const h0 = Math.max(0, Math.min(48 - hours + 1, Math.floor((now - cycle.getTime()) / 3600e3)));
  const grid = parseArrays(await get(fileUrl(cycle, Math.max(1, h0)) + ".ascii?" + q(`lonc[${I0}:1:${I1}],latc[${I0}:1:${I1}]`), 86400 * 7));
  const keep: number[] = [];
  const cells: [number, number][] = [];
  const seen = new Set<string>();
  grid.lonc.forEach((lo, i) => {
    const lon = lo > 180 ? lo - 360 : lo, lat = grid.latc[i];
    if (!(lon > BOX.w && lon < BOX.e && lat > BOX.s && lat < BOX.n)) return;
    const k = thinKey(lon, lat);
    if (k) { if (seen.has(k)) return; seen.add(k); }
    keep.push(i); cells.push([+lon.toFixed(4), +lat.toFixed(4)]);
  });
  const hrs = Array.from({ length: hours }, (_, k) => h0 + k);
  const fields = await Promise.all(hrs.map(async (h) => {
    const a = parseArrays(await get(fileUrl(cycle, h) + ".ascii?" + q(`u[0:1:0][0:1:0][${I0}:1:${I1}],v[0:1:0][0:1:0][${I0}:1:${I1}]`), 3600 * 6));
    return { u: keep.map((i) => +(a.u[i] * KN).toFixed(2)), v: keep.map((i) => +(a.v[i] * KN).toFixed(2)) };
  }));
  return {
    cycle: cycle.toISOString().slice(0, 13) + ":00Z",
    times: hrs.map((h) => cycle.getTime() + h * 3600e3),
    cells,
    u: fields.map((f) => f.u),
    v: fields.map((f) => f.v),
    source: "NOAA SFBOFS forecast, surface layer",
    box: BOX,
  };
}
