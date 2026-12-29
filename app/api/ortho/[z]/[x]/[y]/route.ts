import { renderTile } from "@/lib/ortho";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(req: Request, ctx: { params: Promise<{ z: string; x: string; y: string }> }) {
  const p = await ctx.params;
  const z = Number(p.z), x = Number(p.x), y = Number(String(p.y).replace(/\..*$/, ""));
  if (![z, x, y].every(Number.isInteger) || z < 12 || z > 19) return new Response(null, { status: 404 });
  try {
    const t = await renderTile(z, x, y, 256, new URL(req.url).searchParams.get("w") === "cove");
    if (!t) return new Response(null, { status: 204, headers: { "Cache-Control": "public, max-age=86400, s-maxage=31536000" } });
    return new Response(t.body as BodyInit, {
      headers: { "Content-Type": t.type, "Cache-Control": "public, max-age=604800, s-maxage=31536000, immutable", "Access-Control-Allow-Origin": "*" },
    });
  } catch (e) {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
