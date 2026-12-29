// Small geometry helpers. Positions are [lon, lat].
export type LngLat = [number, number];

export const AQUATIC_PARK: LngLat = [-122.4225, 37.8077];
// Positions checked against OpenStreetMap's outlines of Alcatraz, Municipal Pier, Hyde Street Pier and the beach.
export const ALCATRAZ_START: LngLat = [-122.4226, 37.8240]; // about 120 m off the south end of Alcatraz
export const AQUATIC_PARK_BEACH: LngLat = [-122.4235, 37.8072]; // the water's edge, middle of the beach
// The opening between the end of Municipal Pier and the breakwater off Hyde Street Pier.
export const COVE_MOUTH: LngLat = [-122.4240, 37.8106];
// A loop inside the cove: west along the beach, up the inside of Municipal Pier, across, and back down the Hyde Street Pier side.
export const COVE_LOOP: LngLat[] = [
  [-122.4232, 37.8074],
  [-122.4256, 37.8082],
  [-122.4258, 37.8095],
  [-122.4246, 37.8100],
  [-122.4236, 37.8092],
  [-122.4225, 37.8083],
];

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// Local east/north metres per degree at a latitude.
export function metresPerDegree(lat: number) {
  return { x: 111320 * Math.cos(rad(lat)), y: 110540 };
}

// Move a point by east/north metres.
export function offset(p: LngLat, eastM: number, northM: number): LngLat {
  const m = metresPerDegree(p[1]);
  return [p[0] + eastM / m.x, p[1] + northM / m.y];
}

// Compass bearing (deg, 0 = north) to east/north unit vector.
export function bearingToVec(deg: number): { e: number; n: number } {
  return { e: Math.sin(rad(deg)), n: Math.cos(rad(deg)) };
}

export function vecToBearing(e: number, n: number): number {
  return ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360;
}

export function compass(deg: number): string {
  const names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return names[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}
