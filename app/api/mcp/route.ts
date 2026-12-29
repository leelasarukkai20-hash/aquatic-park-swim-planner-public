// The Claude connector for Aquatic Park (MCP over Streamable HTTP, stateless JSON responses).
// One tool answers "how's Aquatic Park right now?" with a plain text answer for any app, and an
// interactive card (MCP Apps) where Claude can show one: conditions now, the four swims, a time slider
// and a button that opens the 3D view. Read-only. Takes no personal data.
import { buildReport, SITE, type Report } from "@/lib/report";
import { parseWhen } from "@/lib/time";
import { widgetHtml } from "@/lib/widget-html";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SERVER = { name: "aquatic-park", title: "Aquatic Park swims", version: "1.0.0" };
const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const UI = "ui://aquatic-park/conditions-v1";

const TIME_ARG = {
  type: "string",
  description: "Optional. 'now' (default), a Pacific time today like '7:30' or '18:00', or '2026-12-28 07:30' (Pacific). The forecast covers about the next 12 hours.",
};
const TOOLS = [
  {
    name: "aquatic_park_conditions",
    title: "Aquatic Park swim conditions",
    description:
      "Open-water swim conditions at Aquatic Park, San Francisco: the current in the cove and out in the Bay, when it turns, water temperature, wind, and how four regular swims look (Far flag, Cove loop, East past Hyde Street, West toward Fort Mason), each rated calm, moderate or strong, with a forecast for about the next 12 hours. Currents are NOAA's San Francisco Bay forecast model (SFBOFS); water temperature comes from the nearest working sensor (USGS at Pier 17 first, then NOAA at Crissy Field, USGS at Alcatraz, NOAA at Alameda), measured near the cove rather than in it, and the answer names the one used; wind is NOAA's measurement at Crissy Field. Use for questions like 'how's Aquatic Park right now?', 'is the cove calm at 7?' or 'when does the current turn?'. Shows an interactive card with a time slider where the app supports it.",
    inputSchema: { type: "object", properties: { time: TIME_ARG }, additionalProperties: false },
    annotations: { title: "Aquatic Park swim conditions", readOnlyHint: true, openWorldHint: true },
    _meta: { ui: { resourceUri: UI }, "ui/resourceUri": UI },
  },
  {
    name: "aquatic_park_view",
    title: "Aquatic Park card data",
    description: "Data for the Aquatic Park card. Used by the card itself.",
    inputSchema: { type: "object", properties: { time: TIME_ARG }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: { ui: { resourceUri: UI, visibility: ["app"] }, "ui/resourceUri": UI },
  },
];

const TZ = "America/Los_Angeles";
const fmt = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const LVL: Record<string, string> = { calm: "calm", moderate: "moderate", strong: "strong" };

function describe(r: Report) {
  const st = r.timeline[r.startIdx];
  const isNow = r.startIdx === 0;
  const head = `Aquatic Park, ${isNow ? `now (${fmt(st.t)} Pacific)` : `${fmt(st.t)} Pacific`}. Currents are NOAA's Bay forecast, not a measurement.`;
  const bay = st.bay.phase === "slack" ? "near slack" : `${st.bay.phase === "flood" ? "flooding" : "ebbing"} at ${st.bay.kn.toFixed(1)} knots`;
  const turn = st.bay.turn ? ` It turns ${st.bay.phase === "flood" ? "to ebb" : st.bay.phase === "ebb" ? "to flood" : ""} about ${fmt(st.bay.turn)}.`.replace("  ", " ") : "";
  const lines = [
    head,
    `Current: ${st.cove.kn.toFixed(1)} knots in the cove (${LVL[st.cove.kn < 0.3 ? "calm" : st.cove.kn < 0.8 ? "moderate" : "strong"]}). Out in the Bay off Municipal Pier it's ${bay}.${turn}`,
    [
      r.water ? `Water ${r.water.f}°F (measured by ${r.water.by} at ${r.water.station}${r.water.where ? `, ${r.water.where}` : ""}, ${fmt(r.water.time)})` : "Water temperature unavailable right now",
      r.wind ? `wind ${r.wind.from} ${r.wind.kn} knots${r.wind.gust ? `, gusts ${r.wind.gust}` : ""} (Crissy Field, ${fmt(r.wind.time)})` : "wind unavailable right now",
    ].join("; ") + ".",
    "Swims, at 2 min per 100 m:",
    ...r.routes.map((rt) => {
      const s = st.routes.find((x) => x.id === rt.id)!;
      return `- ${rt.name} (${rt.yards.toLocaleString("en-US")} yd ${rt.loop ? "lap" : "out and back"}): ${s.level}, ${s.kn.toFixed(1)} kn on average. ${s.feel ?? ""}${s.minutes != null ? `, about ${s.minutes} min` : ""}.`.replace(". ,", ".").replace(" .", ".");
    }),
  ];
  // The calmest half hour ahead for the swims outside the piers.
  const outside = r.timeline.slice(r.startIdx).map((x) => ({ t: x.t, k: Math.max(...x.routes.filter((q) => q.id === "east" || q.id === "west").map((q) => q.kn)) }));
  if (outside.length > 2) {
    const best = outside.reduce((a, b) => (b.k < a.k ? b : a));
    const last = r.timeline[r.timeline.length - 1].t;
    if (best.t !== outside[0].t) lines.push(`Calmest time for the East and West swims before ${fmt(last)}: about ${fmt(best.t)} (${best.k.toFixed(1)} kn on average).`);
  }
  lines.push(`3D view with the time slider: ${SITE}`);
  lines.push("A forecast to help plan, not a safety tool.");
  return lines.join("\n");
}

function compact(r: Report) {
  const st = r.timeline[r.startIdx];
  return {
    time: new Date(st.t).toISOString(),
    cove_current_knots: st.cove.kn,
    bay_current: { phase: st.bay.phase, knots: st.bay.kn, turns_at: st.bay.turn ? new Date(st.bay.turn).toISOString() : null },
    water_temp_f: r.water?.f ?? null,
    water_station: r.water?.station ?? null,
    water_measured_by: r.water?.by ?? null,
    water_where: r.water?.where ?? null,
    water_time: r.water ? new Date(r.water.time).toISOString() : null,
    wind: r.wind ? { from: r.wind.from, knots: r.wind.kn, gust_knots: r.wind.gust } : null,
    swims: r.routes.map((rt) => {
      const s = st.routes.find((x) => x.id === rt.id)!;
      return { name: rt.name, yards: rt.yards, level: s.level, avg_knots: s.kn, feel: s.feel, minutes_at_2min_per_100m: s.minutes };
    }),
    next_hours: r.timeline.filter((_, i) => i > r.startIdx && (i - r.startIdx) % 2 === 0).map((x) => ({
      time: new Date(x.t).toISOString(), cove_knots: x.cove.kn, bay: `${x.bay.phase} ${x.bay.kn}`, swims: Object.fromEntries(x.routes.map((q) => [q.id, q.level])),
    })),
    source: `NOAA SFBOFS forecast made ${fmt(Date.parse(r.cycle))} Pacific; water temperature measured by ${r.water ? `${r.water.by} at ${r.water.station}` : "nobody just now"}; wind measured by NOAA at Crissy Field`,
    open_3d: SITE,
  };
}

type RPC = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: any };
const ok = (id: RPC["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const err = (id: RPC["id"], code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

async function callTool(name: string, args: any) {
  if (name !== "aquatic_park_conditions" && name !== "aquatic_park_view") return null;
  const at = parseWhen(args?.time);
  if (at == null) return { content: [{ type: "text", text: "I couldn't read that time. Use 'now', '7:30', '18:00' or '2026-12-28 07:30' (Pacific)." }], isError: true };
  const r = await buildReport(at);
  if (name === "aquatic_park_view") return { content: [{ type: "text", text: "Card data." }], _meta: { "aquatic-park/view": r } };
  return { content: [{ type: "text", text: describe(r) }], structuredContent: compact(r), _meta: { "aquatic-park/view": r } };
}

async function handle(msg: RPC) {
  const { id, method, params } = msg;
  switch (method) {
    case "initialize": {
      const v = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[1];
      return ok(id, {
        protocolVersion: v,
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: SERVER,
        instructions: "Swim conditions at Aquatic Park, San Francisco, from NOAA: cove and Bay current, when it turns, water temperature, wind, and four regular swims rated calm, moderate or strong for the next 12 hours. Say that currents are a forecast.",
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS });
    case "tools/call":
      try {
        const r = await callTool(params?.name, params?.arguments ?? {});
        return r ? ok(id, r) : err(id, -32602, `Unknown tool: ${params?.name}`);
      } catch (e) {
        return ok(id, { content: [{ type: "text", text: "NOAA's forecast didn't load just now. Try again in a minute." }], isError: true });
      }
    case "resources/list":
      return ok(id, { resources: [{ uri: UI, name: "Aquatic Park card", description: "Interactive card for Aquatic Park swim conditions", mimeType: "text/html;profile=mcp-app" }] });
    case "resources/templates/list":
      return ok(id, { resourceTemplates: [] });
    case "resources/read":
      if (params?.uri !== UI) return err(id, -32002, "Resource not found");
      return ok(id, {
        contents: [{
          uri: UI, mimeType: "text/html;profile=mcp-app", text: widgetHtml(),
          _meta: { ui: { csp: { resourceDomains: [SITE], connectDomains: [] }, prefersBorder: false } },
        }],
      });
    case "prompts/list":
      return ok(id, { prompts: [] });
    default:
      return err(id, -32601, `Method not found: ${method}`);
  }
}

export async function POST(req: Request) {
  let body: any;
  try { body = await req.json(); } catch { return Response.json(err(null, -32700, "Parse error"), { status: 400 }); }
  const batch = Array.isArray(body) ? body : [body];
  const out = [];
  for (const m of batch) {
    if (!m || typeof m.method !== "string") { out.push(err(m?.id ?? null, -32600, "Invalid request")); continue; }
    if (m.id === undefined || m.id === null) continue; // notification
    out.push(await handle(m));
  }
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? out : out[0], { headers: { "cache-control": "no-store" } });
}
const notAllowed = () => Response.json(err(null, -32000, "Method not allowed. Use POST."), { status: 405, headers: { Allow: "POST" } });
export const GET = notAllowed;
export const DELETE = notAllowed;
