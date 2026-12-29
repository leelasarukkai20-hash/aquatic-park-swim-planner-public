import { getModel } from "@/lib/model";
export const runtime = "nodejs";
export const maxDuration = 30;
export async function GET() {
  try {
    const m = await getModel();
    return Response.json(m, { headers: { "Cache-Control": "public, max-age=600, s-maxage=1800, stale-while-revalidate=3600" } });
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
