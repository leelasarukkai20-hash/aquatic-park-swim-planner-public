// The picture under everything else. Kept on its own so a different source, such as
// Google's photorealistic 3D tiles, can replace it without touching currents, light or spots.
import type { Map as MLMap } from "maplibre-gl";
import type { Light } from "@/lib/sun";
import { startGoogle, lightGoogle } from "./google3d";

export const IMAGERY_BOUNDS: [number, number, number, number] = [-122.477, 37.757, -122.386, 37.838];
export const IMAGERY_CREDIT =
  'Aerial photos: <a href="https://www.fisheries.noaa.gov/inport/item/75476" target="_blank" rel="noopener">NOAA NGS, Feb 2025</a> · Context: USGS NAIP · Terrain: Mapzen/AWS';

export function addImagery(map: MLMap, beforeId?: string) {
  // Google's 3D city goes on top once the rest of the map is set up; the photos below stay as the fallback.
  setTimeout(() => startGoogle(map), 0);
  // Without Google, keep the camera within reach of the photo, so the older imagery further out stays at the
  // edge of view. With a key the camera may start out at the Golden Gate, so it isn't clamped.
  if (!(document.getElementById("gk") as HTMLElement | null)?.dataset.k) {
    map.setMaxBounds([[-122.47, 37.79], [-122.38, 37.85]]);
    map.setMinZoom(12.4);
  }
  map.addSource("naip", {
    type: "raster",
    tiles: ["https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"],
    tileSize: 256, maxzoom: 16, attribution: "USGS The National Map",
  });
  map.addSource("ortho", {
    type: "raster", tiles: ["/api/ortho/{z}/{x}/{y}?v=2"], tileSize: 256, minzoom: 12, maxzoom: 19,
    bounds: IMAGERY_BOUNDS, attribution: IMAGERY_CREDIT,
  });
  map.addLayer({ id: "naip", type: "raster", source: "naip", paint: { "raster-fade-duration": 200 } }, beforeId);
  map.addLayer({ id: "ortho", type: "raster", source: "ortho", paint: { "raster-fade-duration": 250 } }, beforeId);
  // One even tone over open water hides the seams between photo dates; the cove stays photographic
  // through a second copy of the NOAA photo that fades out around Aquatic Park.
  map.addLayer({ id: "water-tone", type: "fill", source: "ofm", "source-layer": "water", paint: { "fill-color": "#5b7884", "fill-opacity": 0.82, "fill-antialias": true } }, beforeId);
  map.addSource("ortho-cove", {
    type: "raster", tiles: ["/api/ortho/{z}/{x}/{y}?w=cove&v=2"], tileSize: 256, minzoom: 12, maxzoom: 19,
    bounds: [-122.434, 37.804, -122.414, 37.8136],
  });
  map.addLayer({ id: "ortho-cove", type: "raster", source: "ortho-cove", paint: { "raster-fade-duration": 250 } }, beforeId);
}

export function lightImagery(map: MLMap, l: Light) {
  lightGoogle(map, l);
  for (const id of ["naip", "ortho", "ortho-cove"]) {
    if (!map.getLayer(id)) continue;
    map.setPaintProperty(id, "raster-brightness-max", l.bright);
    map.setPaintProperty(id, "raster-saturation", l.sat);
    map.setPaintProperty(id, "raster-brightness-min", l.min);
  }
  if (map.getLayer("water-tone")) map.setPaintProperty("water-tone", "fill-color", l.water);
}
