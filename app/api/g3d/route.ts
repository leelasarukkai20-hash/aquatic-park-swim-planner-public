// Load timings and the measured water height from the Google 3D view, logged so the next
// version can be tuned from real phones. Numbers only: no key, no location, nothing personal.
export async function POST(req: Request) {
  const text = (await req.text()).slice(0, 3000);
  try { console.log("g3d", JSON.stringify(JSON.parse(text))); } catch { /* not JSON, ignore */ }
  return new Response(null, { status: 204 });
}
