import { getConditions } from "@/lib/noaa";

export const dynamic = "force-dynamic";

export async function GET() {
  const c = await getConditions();
  return Response.json(c, { headers: { "cache-control": "public, s-maxage=120, stale-while-revalidate=600" } });
}
