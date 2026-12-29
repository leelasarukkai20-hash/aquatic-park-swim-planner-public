// What the Claude connector returns: conditions now, the four swims scored against the NOAA Bay
// forecast every 30 minutes for about 12 hours, and a small current grid over the cove for the widget.
// Uses the same forecast and route scoring as the 3D page, so the two agree.
import { getModel, type ModelField } from "./model";
import { getConditions, type Conditions } from "./noaa";
import { makeField, sample, pointNow, scoreRoute, summary, timeDelta, fmt, type Field } from "./forecast";
import { ROUTES, MARKS } from "./routes";
import { compass, distanceM, type LngLat } from "./geo";

export const SITE = "https://aquatic-park-3d.vercel.app";
const COVE: LngLat = [-122.4235, 37.8092];      // middle of the cove, inside the piers
const BAY: LngLat = [-122.4255, 37.8135];       // open water just outside Municipal Pier
export const VIEW = { w: -122.4375, e: -122.4105, s: 37.803, n: 37.816 }; // what the widget shows
const GRID_M = 80;

export type Level = "calm" | "moderate" | "strong";
const level = (kn: number): Level => (kn < 0.3 ? "calm" : kn < 0.8 ? "moderate" : "strong");
const r1 = (x: number) => Math.round(x * 10) / 10;
const yd = (m: number) => Math.round((m * 1.0936) / 10) * 10;

function phaseAt(m: ModelField, t: number) {
  const p = pointNow(m, BAY, t);
  // Off the cove the flood runs east into the Bay and the ebb runs west out the Gate.
  const phase = p.kn < 0.25 ? "slack" : p.u > 0 ? "flood" : "ebb";
  return { kn: p.kn, phase, turn: p.turn };
}

function routeAt(F: Field, t: number) {
  return ROUTES.map((r) => {
    const s = scoreRoute(F, r, t);
    const mean = s.strength.reduce((a, v, i) => a + v * s.ps[i].len, 0) / s.len;
    const total = s.out ? s.out.min + (s.back ? s.back.min : 0) : null;
    return {
      id: r.id,
      level: level(mean),
      kn: r1(mean),
      feel: summary(r, s),
      delta: timeDelta(s),
      minutes: total == null ? null : Math.round(total),
      still_minutes: Math.round(s.still),
      pieces: s.strength.map((k) => (k < 0.3 ? "0" : k < 0.8 ? "1" : "2")).join(""),
    };
  });
}

export type Report = Awaited<ReturnType<typeof buildReport>>;

export async function buildReport(at: number, now = Date.now()) {
  const [m, cond] = await Promise.all([getModel(now), getConditions().catch(() => null as Conditions | null)]);
  const F = makeField(m);
  const end = m.times[m.times.length - 1];
  const start = Math.min(Math.max(at, m.times[0]), end);
  // Steps every 30 minutes from now (or the asked time) to the end of the forecast, 12 hours at most.
  const t0 = Math.max(m.times[0], Math.min(now, start));
  const steps: number[] = [];
  for (let t = t0; t <= Math.min(end, t0 + 12 * 3600e3) + 1; t += 1800e3) steps.push(t);
  const startIdx = Math.max(0, Math.min(steps.length - 1, Math.round((start - t0) / 1800e3)));

  const timeline = steps.map((t) => {
    const c = pointNow(m, COVE, t);
    const b = phaseAt(m, t);
    return { t, cove: { kn: r1(c.kn), toward: compass(c.toward) }, bay: { kn: r1(b.kn), phase: b.phase, turn: b.turn }, routes: routeAt(F, t) };
  });

  // Current grid over the widget's view, one vector per model hour (knots east/north, hundredths).
  const mx = 88000, my = 111000;
  const nx = Math.round(((VIEW.e - VIEW.w) * mx) / GRID_M) + 1, ny = Math.round(((VIEW.n - VIEW.s) * my) / GRID_M) + 1;
  const hours = m.times.filter((t) => t >= t0 - 3600e3 && t <= steps[steps.length - 1] + 3600e3);
  const grid = hours.map((t) => {
    const out: (number | null)[] = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const lon = VIEW.w + ((VIEW.e - VIEW.w) * i) / (nx - 1), lat = VIEW.n - ((VIEW.n - VIEW.s) * j) / (ny - 1);
      const v = sample(F, lon, lat, t);
      if (!v) { out.push(null, null); continue; }
      out.push(Math.round(v.e * 100), Math.round(v.n * 100));
    }
    return out;
  });

  const wind = cond?.wind ? { kn: Math.round(cond.wind.knots), gust: cond.wind.gustKnots == null ? null : Math.round(cond.wind.gustKnots), from: compass(cond.wind.fromDeg), time: cond.wind.time } : null;
  const water = cond?.waterTempF ? { f: Math.round(cond.waterTempF.value), station: cond.waterTempF.station ?? "Crissy Field", by: cond.waterTempF.by ?? "NOAA", where: cond.waterTempF.where ?? null, time: cond.waterTempF.time } : null;
  const air = cond?.airTempF ? { f: Math.round(cond.airTempF.value), time: cond.airTempF.time } : null;

  return {
    now, startIdx, cycle: m.cycle, timeline, wind, water, air,
    routes: ROUTES.map((r) => ({ id: r.id, name: r.name, short: r.short, loop: r.loop, path: r.path, yards: yd(routeLength(r.id)) })),
    marks: MARKS.map((k) => ({ id: k.id, name: k.name, at: k.at })),
    grid: { view: VIEW, nx, ny, times: hours, uv: grid },
  };
}

// Distance of each route in metres (out and back counted twice).
export function routeLength(id: string) {
  const r = ROUTES.find((x) => x.id === id)!;
  let L = 0;
  for (let i = 0; i < r.path.length - 1; i++) L += distanceM(r.path[i], r.path[i + 1]);
  return r.loop ? L : 2 * L;
}
export { fmt };
