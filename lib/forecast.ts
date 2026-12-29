// The NOAA Bay forecast field and the route scoring for the Claude connector. Copied from
// components/Scene.tsx so the card and the 3D page agree; change both together.
import type { ModelField } from "./model";
import { metresPerDegree, distanceM, vecToBearing, type LngLat } from "./geo";
import type { Route } from "./routes";

const TZ = "America/Los_Angeles";
export const fmt = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
export const KNOT = 0.514444;
export const PACE_S_PER_M = 1.2; // 2 minutes per 100 m, used only to time the swim back
// ---- the model field: nearby cells, blended by distance and interpolated in time ----
export type Field = { m: ModelField; buckets: Map<string, number[]> };
export const BX = 0.002, BY = 0.0016;
export const key = (lon: number, lat: number) => `${Math.floor(lon / BX)},${Math.floor(lat / BY)}`;
export function makeField(m: ModelField): Field {
  const buckets = new Map<string, number[]>();
  m.cells.forEach(([lon, lat], i) => { const k = key(lon, lat); (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i); });
  return { m, buckets };
}
export function timeIndex(m: ModelField, t: number) {
  const T = m.times;
  if (t <= T[0]) return { k: 0, f: 0 };
  for (let k = 0; k < T.length - 1; k++) if (t < T[k + 1]) return { k, f: (t - T[k]) / (T[k + 1] - T[k]) };
  return { k: T.length - 1, f: 0 };
}
// Current (knots east, north) at a point, with a 0..1 weight that fades near the edge of the model area.
export function sample(F: Field, lon: number, lat: number, t: number): { e: number; n: number; w: number } | null {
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
  const edge = b ? Math.min((lon - b.w) * mp.x, (b.e - lon) * mp.x, (lat - b.s) * mp.y, (b.n - lat) * mp.y) : 1e9;
  const w = Math.max(0, Math.min(1, edge / 450)) * Math.max(0, Math.min(1, (260 - near) / 120));
  return { e: we / ws, n: wn / ws, w };
}
export function pointSeries(m: ModelField, at: LngLat) {
  const idx = m.cells.map((c, i) => [distanceM(at, c as LngLat), i]).sort((a, b) => a[0] - b[0]).slice(0, 3);
  return m.times.map((_, k) => {
    let u = 0, v = 0, w = 0;
    for (const [d, i] of idx) { const ww = 1 / Math.max(1, d); u += m.u[k][i] * ww; v += m.v[k][i] * ww; w += ww; }
    return { u: u / w, v: v / w };
  });
}
export function pointNow(m: ModelField, at: LngLat, t: number) {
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
// ---- routes: split into 25 m pieces and score each against the forecast ----
export type Piece = { a: LngLat; b: LngLat; mid: LngLat; len: number; dir: { e: number; n: number } };
export function pieces(path: LngLat[]): Piece[] {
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
export function along(F: Field, p: Piece, t: number, sign = 1) {
  const c = sample(F, p.mid[0], p.mid[1], t) ?? (() => { const s = pointNow(F.m, p.mid, t); return { e: s.u, n: s.v, w: 1 }; })();
  return sign * (c.e * p.dir.e + c.n * p.dir.n);
}
export const SWIM = 1 / PACE_S_PER_M; // still-water speed, m/s
// Swim the route piece by piece at the 2 min/100 m pace, reading the forecast at the moment you reach
// each piece, so a turn of the current partway through is counted. Returns minutes and the help in knots.
export function swimLeg(F: Field, ps: Piece[], t0: number, sign: 1 | -1) {
  let t = t0, help = 0, len = 0;
  const order = sign === 1 ? ps : [...ps].reverse();
  for (const p of order) {
    const a = along(F, p, t, sign) * KNOT; // m/s along the way you're swimming
    t += (p.len / Math.max(0.25, SWIM + a)) * 1000;
    help += (a / KNOT) * p.len; len += p.len;
  }
  return { end: t, min: (t - t0) / 60000, help: help / len };
}
export function scoreRoute(F: Field | null, r: Route, t: number) {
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
export const legWord = (k: number) => (k > 0.15 ? "easy" : k < -0.15 ? "harder" : "even");
export function summary(r: Route, s: ReturnType<typeof scoreRoute>) {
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
export function timeDelta(s: ReturnType<typeof scoreRoute>) {
  if (!s.out) return null;
  const total = s.out.min + (s.back ? s.back.min : 0), d = Math.round(total - s.still);
  const what = s.back ? "the round trip" : "the lap";
  if (Math.abs(d) < 1) return `About the same time as still water for ${what}.`;
  return `The current ${d > 0 ? "adds" : "saves"} about ${Math.abs(d)} min over ${what}, compared with still water.`;
}
