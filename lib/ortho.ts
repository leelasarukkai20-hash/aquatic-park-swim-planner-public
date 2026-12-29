// Renders Web Mercator map tiles from NOAA's 2025 aerial photos of the San Francisco shoreline
// (25 cm per pixel, flown Feb 5-8, 2025, public domain). The source files are cloud-optimized
// GeoTIFFs on NOAA Digital Coast, so each tile reads only the few blocks it needs.
import { fromUrl, type GeoTIFFImage } from "geotiff";
import proj4 from "proj4";
import jpeg from "jpeg-js";
import { deflateSync } from "zlib";

const BASE = "https://coastalimagery.blob.core.windows.net/digitalcoast/SanFranciscoCA_RGBN_2025_10318/";
const UTM10 = "+proj=utm +zone=10 +ellps=GRS80 +units=m +no_defs";
const fwd = proj4("EPSG:4326", UTM10);
// 3 km files around Fort Mason, Aquatic Park, Fisherman's Wharf and Alcatraz, named by their upper-left corner.
const EASTINGS = [546000, 549000, 552000];
const NORTHINGS = [4182000, 4185000, 4188000];
const SPAN = 3010; // metres per file, including a 5 m overlap on each side
export const ORTHO_BOUNDS: [number, number, number, number] = [-122.477, 37.757, -122.386, 37.838];
export const ORTHO_CREDIT = "NOAA NGS aerial imagery, Feb 2025";

const files = new Map<string, Promise<GeoTIFFImage[]>>();
function images(e: number, n: number) {
  const k = `${e}_${n}`;
  if (!files.has(k)) {
    const p = (async () => {
      const t = await fromUrl(`${BASE}${e}e${n}n.tif`);
      const c = await t.getImageCount();
      const out: GeoTIFFImage[] = [];
      for (let i = 0; i < c; i++) out.push(await t.getImage(i));
      return out;
    })();
    p.catch(() => files.delete(k));
    files.set(k, p);
  }
  return files.get(k)!;
}

function tileToLngLat(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z;
  return [(x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI];
}

// The cove window: the part of the photo kept sharp over the even water tone, fading out at its edge.
export const COVE = { lon: -122.4238, lat: 37.809, rx: 700, ry: 500, feather: 250 };
const FEATHER_M = 300; // fade the photo's outer edge into the older USGS imagery
const MX = 111320 * Math.cos((37.81 * Math.PI) / 180), MY = 110540;
function edgeAlpha(lon: number, lat: number) {
  const d = Math.min((lon - ORTHO_BOUNDS[0]) * MX, (ORTHO_BOUNDS[2] - lon) * MX, (lat - ORTHO_BOUNDS[1]) * MY, (ORTHO_BOUNDS[3] - lat) * MY);
  return Math.max(0, Math.min(1, d / FEATHER_M));
}
function coveAlpha(lon: number, lat: number) {
  const dx = ((lon - COVE.lon) * MX) / COVE.rx, dy = ((lat - COVE.lat) * MY) / COVE.ry;
  const r = Math.hypot(dx, dy); // 1 at the ellipse edge
  const out = (r - 1) * Math.min(COVE.rx, COVE.ry); // metres outside, roughly
  return Math.max(0, Math.min(1, 1 - out / COVE.feather));
}
// Take the blue cast out of shadows and trees, and warm the photo a little toward the USGS imagery.
function grade(r: number, g: number, b: number): [number, number, number] {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b, t = 1 - lum / 255;
  const excess = Math.max(0, b - (r + g) / 2);
  return [Math.min(255, r * 1.03 + 2), Math.min(255, g * 1.01), Math.max(0, b - excess * (0.25 + 0.45 * t))];
}

export async function renderTile(z: number, x: number, y: number, S = 256, coveOnly = false): Promise<{ body: Uint8Array; type: string } | null> {
  const [w, nlat] = tileToLngLat(x, y, z);
  const [e, slat] = tileToLngLat(x + 1, y + 1, z);
  if (e < ORTHO_BOUNDS[0] || w > ORTHO_BOUNDS[2] || nlat < ORTHO_BOUNDS[1] || slat > ORTHO_BOUNDS[3]) return null;
  if (coveOnly) {
    const cx = Math.max(w, Math.min(e, COVE.lon)), cy = Math.max(slat, Math.min(nlat, COVE.lat));
    if (coveAlpha(cx, cy) <= 0) return null;
  }
  // Project a coarse grid of the tile into UTM, then interpolate per pixel.
  const G = 16;
  const grid: number[][][] = [];
  for (let j = 0; j <= G; j++) {
    const row: number[][] = [];
    for (let i = 0; i <= G; i++) row.push(fwd.forward(tileToLngLat(x + i / G, y + j / G, z)));
    grid.push(row);
  }
  const outRes = Math.hypot(grid[0][G][0] - grid[0][0][0], grid[0][G][1] - grid[0][0][1]) / S;
  let L = 0;
  while (L < 5 && 0.25 * 2 ** (L + 1) <= outRes) L++;
  const res = 0.25 * 2 ** L;
  const px = new Float64Array(S * S * 2);
  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (let v = 0; v < S; v++)
    for (let u = 0; u < S; u++) {
      const gi = (u + 0.5) / S * G, gj = (v + 0.5) / S * G;
      const i = Math.min(G - 1, Math.floor(gi)), j = Math.min(G - 1, Math.floor(gj));
      const fi = gi - i, fj = gj - j;
      const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i], d = grid[j + 1][i + 1];
      const k = (v * S + u) * 2;
      const E = (a[0] * (1 - fi) + b[0] * fi) * (1 - fj) + (c[0] * (1 - fi) + d[0] * fi) * fj;
      const N = (a[1] * (1 - fi) + b[1] * fi) * (1 - fj) + (c[1] * (1 - fi) + d[1] * fi) * fj;
      px[k] = E; px[k + 1] = N;
      if (E < minE) minE = E; if (E > maxE) maxE = E; if (N < minN) minN = N; if (N > maxN) maxN = N;
    }
  const out = new Uint8Array(S * S * 4);
  let covered = 0, full = 0;
  for (const fe of EASTINGS)
    for (const fn of NORTHINGS) {
      const ox = fe - 5, oy = fn + 5;
      if (maxE < ox || minE > ox + SPAN || maxN < oy - SPAN || minN > oy) continue;
      const img = (await images(fe, fn))[L];
      const W = img.getWidth(), H = img.getHeight();
      const c0 = Math.max(0, Math.floor((minE - ox) / res) - 1), c1 = Math.min(W, Math.ceil((maxE - ox) / res) + 1);
      const r0 = Math.max(0, Math.floor((oy - maxN) / res) - 1), r1 = Math.min(H, Math.ceil((oy - minN) / res) + 1);
      if (c1 - c0 < 2 || r1 - r0 < 2) continue;
      const data = (await img.readRasters({ window: [c0, r0, c1, r1], interleave: true })) as unknown as Uint8Array;
      const ww = c1 - c0, hh = r1 - r0, spp = data.length / (ww * hh);
      for (let p = 0; p < S * S; p++) {
        if (out[p * 4 + 3]) continue;
        const cx = (px[p * 2] - ox) / res - c0 - 0.5, cy = (oy - px[p * 2 + 1]) / res - r0 - 0.5;
        const ix = Math.floor(cx), iy = Math.floor(cy);
        if (ix < 0 || iy < 0 || ix >= ww - 1 || iy >= hh - 1) continue;
        const fx = cx - ix, fy = cy - iy;
        const i00 = (iy * ww + ix) * spp, i10 = i00 + spp, i01 = i00 + ww * spp, i11 = i01 + spp;
        if (spp > 4 && (data[i00 + 4] < 128 || data[i11 + 4] < 128)) continue;
        const px0 = p % S, py0 = (p - px0) / S;
        const [plon, plat] = tileToLngLat(x + (px0 + 0.5) / S, y + (py0 + 0.5) / S, z);
        const a = edgeAlpha(plon, plat) * (coveOnly ? coveAlpha(plon, plat) : 1);
        if (a <= 0) { out[p * 4 + 3] = 1; continue; }
        const c = [0, 1, 2].map((ch) => (data[i00 + ch] * (1 - fx) + data[i10 + ch] * fx) * (1 - fy) + (data[i01 + ch] * (1 - fx) + data[i11 + ch] * fx) * fy);
        const [gr, gg, gb] = grade(c[0], c[1], c[2]);
        out[p * 4] = Math.round(gr); out[p * 4 + 1] = Math.round(gg); out[p * 4 + 2] = Math.round(gb);
        out[p * 4 + 3] = Math.max(2, Math.round(a * 255));
        if (a >= 1) full++;
        covered++;
      }
    }
  if (!covered) return null;
  for (let p = 0; p < S * S; p++) if (out[p * 4 + 3] === 1) out[p * 4 + 3] = 0; // marks for pixels faded to nothing
  if (full === S * S) return { body: jpeg.encode({ data: out, width: S, height: S }, 84).data, type: "image/jpeg" };
  return { body: png(out, S, S), type: "image/png" };
}

// Minimal RGBA PNG writer for tiles at the edge of the photo coverage.
function png(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
let CRC: Int32Array | null = null;
function crc32(b: Buffer) {
  if (!CRC) { CRC = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c; } }
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return c ^ -1;
}
