// The Claude card: widget/widget.html with the water outline from widget/mask.json.gz
// (OpenStreetMap via OpenFreeMap, clipped to the card's area). Both files ship with the function (next.config.ts).
import { readFileSync } from "fs";
import { join } from "path";
import { gunzipSync } from "zlib";

let cached: string | null = null;
export function widgetHtml(): string {
  if (cached) return cached;
  const dir = join(process.cwd(), "widget");
  const html = readFileSync(join(dir, "widget.html"), "utf8");
  const mask = gunzipSync(readFileSync(join(dir, "mask.json.gz"))).toString("utf8").trim();
  cached = html.replace("__MASK__", mask);
  return cached;
}
