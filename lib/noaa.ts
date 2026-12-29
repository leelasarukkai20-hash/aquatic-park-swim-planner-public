// Live conditions from NOAA CO-OPS (tidesandcurrents.noaa.gov). Free, no key.
// All times are fetched in GMT and returned as epoch milliseconds.
import { AQUATIC_PARK, distanceM, type LngLat } from "./geo";

const DATA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const META = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json";
const APP = "bay_swim_demo";

// NOAA's San Francisco station sits at Crissy Field, about 2.5 km west of Aquatic Park.
export const OBS_STATION = { id: "9414290", name: "San Francisco (Crissy Field)" };

// A reading, with where it was measured when it isn't the Crissy Field station (water temperature).
export type Reading = { value: number; time: number; station?: string; by?: "NOAA" | "USGS"; where?: string } | null;
export type CurrentStation = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  floodDir: number; // compass degrees the water flows toward on the flood
  ebbDir: number; // and on the ebb
  series: { t: number; v: number }[]; // knots, positive = flood, negative = ebb
};
export type Tide = { time: number; ft: number; type: "H" | "L" };
export type Conditions = {
  fetchedAt: number;
  obsStation: { id: string; name: string };
  waterTempF: Reading;
  airTempF: Reading;
  wind: { knots: number; gustKnots: number | null; fromDeg: number; time: number } | null;
  waterLevelFt: Reading;
  tides: Tide[];
  currents: CurrentStation[];
  errors: string[];
};

function gmt(ts: string): number {
  // "2026-12-27 01:30" in GMT
  return Date.parse(ts.replace(" ", "T") + ":00Z");
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

async function getJSON(url: string, revalidate: number): Promise<any> {
  const res = await fetch(url, { next: { revalidate }, headers: { "user-agent": "bay-swim-demo" } });
  if (!res.ok) throw new Error(`${res.status} from NOAA`);
  const j = await res.json();
  if (j && j.error) throw new Error(String(j.error.message ?? "NOAA error"));
  return j;
}

function q(params: Record<string, string>) {
  return DATA + "?" + new URLSearchParams({ ...params, application: APP, format: "json", time_zone: "gmt" }).toString();
}

async function latest(product: string, extra: Record<string, string> = {}, station = OBS_STATION.id) {
  return getJSON(q({ station, product, date: "latest", units: "english", ...extra }), 300);
}

async function reading(product: string, extra: Record<string, string> = {}, station = OBS_STATION.id): Promise<Reading> {
  const j = await latest(product, extra, station);
  const d = j?.data?.[0];
  if (!d || d.v === "" || d.v == null) return null;
  return { value: Number(d.v), time: gmt(d.t) };
}

// Water temperature: the nearest sensors that are reporting, closest to the cove first.
// USGS Pier 17 (Embarcadero, about 2.4 km east) reports every 15 minutes, about an hour or two late.
// NOAA Crissy Field (about 3.8 km west) is next, then USGS Alcatraz (reports about once a day, so only
// when its reading is fairly recent), then NOAA's other Bay stations. Stale or missing readings are skipped.
const USGS_LATEST = "https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items";
type TempSource = { kind: "USGS" | "NOAA"; id: string; name: string; at: LngLat; maxAgeH: number };
const WATER_TEMP_SOURCES: TempSource[] = [
  { kind: "USGS", id: "USGS-374811122235001", name: "Pier 17", at: [-122.39731, 37.80305], maxAgeH: 6 },
  { kind: "NOAA", id: "9414290", name: "Crissy Field", at: [-122.4659, 37.8063], maxAgeH: 6 },
  { kind: "USGS", id: "USGS-374938122251801", name: "Alcatraz", at: [-122.42167, 37.82722], maxAgeH: 12 },
  { kind: "NOAA", id: "9414750", name: "Alameda", at: [-122.3, 37.7717], maxAgeH: 6 },
  { kind: "NOAA", id: "9414863", name: "Richmond", at: [-122.4, 37.9283], maxAgeH: 6 },
];
const DIR8 = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
function whereFromCove(at: LngLat) {
  const km = distanceM(AQUATIC_PARK, at) / 1000;
  const e = (at[0] - AQUATIC_PARK[0]) * Math.cos((AQUATIC_PARK[1] * Math.PI) / 180), n = at[1] - AQUATIC_PARK[1];
  const deg = ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km ${DIR8[Math.round(deg / 45) % 8]} of the cove`;
}
// USGS reports in Celsius; -999999 and out-of-range values mean no data.
async function usgsWaterTemps(ids: string[]): Promise<Map<string, { value: number; time: number }>> {
  const url = `${USGS_LATEST}?f=json&parameter_code=00010&monitoring_location_id=${ids.join(",")}`;
  const res = await fetch(url, { next: { revalidate: 600 }, headers: { "user-agent": "bay-swim-demo", accept: "application/geo+json" } });
  if (!res.ok) throw new Error(`${res.status} from USGS`);
  const j = await res.json();
  const out = new Map<string, { value: number; time: number }>();
  for (const f of j?.features ?? []) {
    const p = f?.properties ?? {};
    const c = Number(p.value), t = Date.parse(p.time);
    if (p.unit_of_measure && p.unit_of_measure !== "degC") continue;
    if (!Number.isFinite(c) || c < -3 || c > 35 || !Number.isFinite(t)) continue;
    const prev = out.get(p.monitoring_location_id);
    if (!prev || t > prev.time) out.set(p.monitoring_location_id, { value: (c * 9) / 5 + 32, time: t });
  }
  return out;
}
async function waterTemp(): Promise<Reading> {
  const usgsIds = WATER_TEMP_SOURCES.filter((s) => s.kind === "USGS").map((s) => s.id);
  // Ask USGS and Crissy Field at once, so the usual answer takes one round trip.
  const [usgs, crissy] = await Promise.all([
    usgsWaterTemps(usgsIds).catch(() => new Map<string, { value: number; time: number }>()),
    reading("water_temperature", {}, "9414290").catch(() => null),
  ]);
  let lastErr: Error | null = null;
  for (const st of WATER_TEMP_SOURCES) {
    let r: { value: number; time: number } | null | undefined;
    if (st.kind === "USGS") r = usgs.get(st.id);
    else if (st.id === "9414290") r = crissy;
    else {
      try { r = await reading("water_temperature", {}, st.id); } catch (e) { lastErr = e as Error; r = null; }
    }
    if (r && Number.isFinite(r.value) && Date.now() - r.time < st.maxAgeH * 3600e3 && r.time <= Date.now() + 600e3) {
      return { value: r.value, time: r.time, station: st.name, by: st.kind, where: whereFromCove(st.at) };
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

type MetaStation = { id: string; name: string; lat: number; lng: number; currbin?: number | string };

// Current prediction stations near the swim area, nearest first.
async function nearbyCurrentStations(center: LngLat, radiusM: number, max: number): Promise<MetaStation[]> {
  const j = await getJSON(`${META}?type=currentpredictions&units=english`, 86400);
  const all: MetaStation[] = (j?.stations ?? []).map((s: any) => ({
    id: String(s.id),
    name: String(s.name ?? s.id),
    lat: Number(s.lat),
    lng: Number(s.lng ?? s.lon),
    currbin: s.currbin ?? s.bin,
  }));
  const seen = new Set<string>();
  return all
    .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
    .map((s) => ({ s, d: distanceM(center, [s.lng, s.lat]) }))
    .filter((x) => x.d <= radiusM)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.s)
    .filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)))
    .slice(0, max);
}

async function currentSeries(st: MetaStation, begin: Date): Promise<CurrentStation | null> {
  const params: Record<string, string> = {
    station: st.id,
    product: "currents_predictions",
    begin_date: ymd(begin),
    range: "48",
    interval: "30",
    units: "english",
  };
  if (st.currbin != null && st.currbin !== "") params.bin = String(st.currbin);
  const j = await getJSON(q(params), 3600);
  const cp: any[] = j?.current_predictions?.cp ?? [];
  if (!cp.length) return null;
  const floodDir = Number(cp[0].meanFloodDir);
  const ebbDir = Number(cp[0].meanEbbDir);
  if (!Number.isFinite(floodDir) || !Number.isFinite(ebbDir)) return null;
  return {
    id: st.id,
    name: st.name,
    lat: st.lat,
    lng: st.lng,
    floodDir,
    ebbDir,
    series: cp.map((p) => ({ t: gmt(p.Time), v: Number(p.Velocity_Major) })).filter((p) => Number.isFinite(p.v)),
  };
}

export async function getConditions(): Promise<Conditions> {
  const errors: string[] = [];
  const safe = async <T,>(label: string, f: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      errors.push(`${label}: ${(e as Error).message}`);
      return fallback;
    }
  };

  const now = new Date();
  const yesterday = new Date(now.getTime() - 12 * 3600 * 1000);

  const [waterTempF, airTempF, windJ, waterLevelFt, tidesJ, stations] = await Promise.all([
    safe("water temperature", () => waterTemp(), null),
    safe("air temperature", () => reading("air_temperature"), null),
    safe("wind", () => latest("wind"), null),
    safe("water level", () => reading("water_level", { datum: "MLLW" }), null),
    safe(
      "tide predictions",
      () =>
        getJSON(
          q({ station: OBS_STATION.id, product: "predictions", datum: "MLLW", interval: "hilo", units: "english", begin_date: ymd(yesterday), range: "60" }),
          3600,
        ),
      null,
    ),
    safe("current stations", () => nearbyCurrentStations([-122.4215, 37.815], 3500, 8), [] as MetaStation[]),
  ]);

  const currents = (
    await Promise.all(stations.map((s) => safe(`currents at ${s.id}`, () => currentSeries(s, yesterday), null)))
  ).filter((c): c is CurrentStation => !!c && c.series.length > 0);

  const w = windJ?.data?.[0];
  const wind =
    w && w.s !== ""
      ? { knots: Number(w.s), gustKnots: w.g === "" ? null : Number(w.g), fromDeg: Number(w.d), time: gmt(w.t) }
      : null;

  const tides: Tide[] = (tidesJ?.predictions ?? []).map((p: any) => ({ time: gmt(p.t), ft: Number(p.v), type: p.type === "H" ? "H" : "L" }));

  return {
    fetchedAt: Date.now(),
    obsStation: OBS_STATION,
    waterTempF,
    airTempF,
    wind,
    waterLevelFt,
    tides,
    currents,
    errors,
  };
}
