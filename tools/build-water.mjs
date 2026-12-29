// Build a static water outline for the forecast box from OpenFreeMap z14 tiles.
import fs from "node:fs";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import pc from "polygon-clipping";
import simplify from "simplify-js";
const BOX = { w: -122.535, e: -122.37, s: 37.795, n: 37.885 };
const COVE = [-122.4235, 37.8092];
const Z = 14;
const tj = await (await fetch("https://tiles.openfreemap.org/planet")).json();
const tpl = tj.tiles[0];
const lon2x = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const lat2y = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z); };
const polys = [];
for (let x = lon2x(BOX.w); x <= lon2x(BOX.e); x++) for (let y = lat2y(BOX.n); y <= lat2y(BOX.s); y++) {
  const url = tpl.replace("{z}", Z).replace("{x}", x).replace("{y}", y);
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  const vt = new VectorTile(new Pbf(buf));
  const L = vt.layers.water; if (!L) continue;
  for (let i = 0; i < L.length; i++) {
    const gj = L.feature(i).toGeoJSON(x, y, Z);
    const g = gj.geometry;
    if (g.type === "Polygon") polys.push(g.coordinates);
    else if (g.type === "MultiPolygon") polys.push(...g.coordinates);
  }
}
console.log("tile polys", polys.length);
let u = pc.union(...polys.map((p) => [p]));
u = pc.intersection(u, [[[BOX.w, BOX.s], [BOX.e, BOX.s], [BOX.e, BOX.n], [BOX.w, BOX.n], [BOX.w, BOX.s]]]);
const mx = 88000, my = 111000;
let nv = 0;
const out = [];
for (const poly of u) {
  const rings = [];
  for (const ring of poly) {
    const pts = ring.map(([lo, la]) => ({ x: (lo - COVE[0]) * mx, y: (la - COVE[1]) * my }));
    // finer near the cove, coarser far out
    const d = Math.min(...pts.map((p) => Math.hypot(p.x, p.y)));
    const tol = d < 2500 ? 1.2 : d < 6000 ? 4 : 8;
    let s = simplify(pts, tol, true);
    if (s.length < 4) continue;
    const r = s.map((p) => [+(p.x / mx + COVE[0]).toFixed(5), +(p.y / my + COVE[1]).toFixed(5)]);
    rings.push(r); nv += r.length;
  }
  if (rings.length) out.push(rings);
}
const json = JSON.stringify(out);
fs.writeFileSync("water.json", json);
console.log("polys", out.length, "vertices", nv, "bytes", json.length);
