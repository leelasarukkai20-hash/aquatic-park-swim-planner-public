// Sun altitude in degrees for a time and place (after SunCalc, Vladimir Agafonkin, BSD).
const rad = Math.PI / 180, dayMs = 86400000, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397;
export function sunAltitude(ms: number, lat: number, lng: number): number {
  const d = ms / dayMs - 0.5 + J1970 - J2000;
  const M = rad * (357.5291 + 0.98560028 * d);
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const th = rad * (280.16 + 360.9856235 * d) - (-lng * rad) - ra;
  const phi = rad * lat;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(th)) / rad;
}
export type Light = { phase: "day" | "golden" | "dusk" | "night"; sky: string; horizon: string; fog: string; bright: number; min: number; sat: number; building: string; streak: string; water: string };
export function lightFor(alt: number): Light {
  // Night and dusk stay bright enough that the photo always reads; the sky carries the time of day.
  if (alt > 12) return { phase: "day", sky: "#8fc0e8", horizon: "#dcebf5", fog: "#eef4f8", bright: 1, min: 0, sat: 0.05, building: "#ece7de", streak: "150,210,255", water: "#5b7884" };
  if (alt > 0) return { phase: "golden", sky: "#9fb6d6", horizon: "#f6cf9c", fog: "#f3dcc2", bright: 0.97, min: 0.02, sat: 0.1, building: "#f0dcc4", streak: "160,215,255", water: "#5a7381" };
  if (alt > -8) return { phase: "dusk", sky: "#3a4f78", horizon: "#d39a80", fog: "#7b7a93", bright: 0.9, min: 0.05, sat: -0.05, building: "#b4b2c6", streak: "165,215,255", water: "#4d6274" };
  return { phase: "night", sky: "#1b2b48", horizon: "#3b4f75", fog: "#4a5a7a", bright: 0.82, min: 0.07, sat: -0.12, building: "#8a93ab", streak: "165,215,255", water: "#45586b" };
}
