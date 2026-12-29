"use client";
// How to add the Aquatic Park connector to Claude, with a live preview of the card Claude shows.
// The preview loads the same card from /api/mcp and plays the host's part of the MCP Apps handshake.
import { useEffect, useRef, useState } from "react";

const URL_ = "https://aquatic-park-3d.vercel.app/api/mcp";

async function rpc(method: string, params: unknown) {
  const r = await fetch("/api/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

export default function ClaudePage() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [h, setH] = useState(620);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [copied, setCopied] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [station, setStation] = useState<{ name: string; by: string; where: string | null } | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-color-scheme: dark)").matches) setTheme("dark");
    rpc("resources/read", { uri: "ui://aquatic-park/conditions-v1" }).then((r) => setHtml(r.contents[0].text)).catch(() => {});
  }, []);

  useEffect(() => {
    const win = () => frame.current?.contentWindow;
    let result: unknown = null, ready = false;
    const post = (m: unknown) => win()?.postMessage(m, "*");
    const sendResult = () => { if (ready && result) post({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: result }); };
    const onMsg = async (e: MessageEvent) => {
      if (e.source !== win()) return;
      const m = e.data;
      if (!m || m.jsonrpc !== "2.0") return;
      if (m.method === "ui/initialize") {
        post({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "preview", version: "1" }, hostCapabilities: { openLinks: {} }, hostContext: { theme, platform: "web", displayMode: "inline" } } });
      } else if (m.method === "ui/notifications/initialized") { ready = true; sendResult(); }
      else if (m.method === "ui/notifications/size-changed") { if (m.params?.height) setH(m.params.height); }
      else if (m.method === "ui/open-link") { window.open(m.params.url, "_blank", "noopener"); post({ jsonrpc: "2.0", id: m.id, result: {} }); }
      else if (m.method === "tools/call") { try { post({ jsonrpc: "2.0", id: m.id, result: await rpc("tools/call", m.params) }); } catch (er) { post({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: String(er) } }); } }
      else if (m.id != null) post({ jsonrpc: "2.0", id: m.id, result: {} });
    };
    window.addEventListener("message", onMsg);
    if (html) rpc("tools/call", { name: "aquatic_park_conditions", arguments: {} }).then((r) => { result = r; setText(r.content?.[0]?.text ?? null); setStation(r.structuredContent?.water_station ? { name: r.structuredContent.water_station, by: r.structuredContent.water_measured_by ?? "NOAA", where: r.structuredContent.water_where ?? null } : null); sendResult(); }).catch(() => setText("The forecast didn't load. Reload to try again."));
    return () => window.removeEventListener("message", onMsg);
  }, [html, theme]);

  const dark = theme === "dark";
  const bg = dark ? "#262624" : "#FAF9F5", fg = dark ? "#FAF9F5" : "#141413", fg2 = dark ? "#C2C0B6" : "#3D3D3A", line = dark ? "rgba(222,220,209,.15)" : "rgba(31,30,29,.15)", card = dark ? "#30302E" : "#fff";
  return (
    <main style={{ position: "fixed", inset: 0, overflowY: "auto", background: bg, color: fg, WebkitOverflowScrolling: "touch" }}>
      <div style={{ maxWidth: 680, margin: "0 auto", padding: "28px 18px 60px", lineHeight: 1.5 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, letterSpacing: "-0.02em", margin: "0 0 6px" }}>Aquatic Park in Claude</h1>
        <p style={{ margin: "0 0 20px", color: fg2, fontSize: 15 }}>Ask Claude &ldquo;How&rsquo;s Aquatic Park right now?&rdquo; and it answers with this card: the current in the cove and the Bay, when it turns, water and wind, and your four swims, with a time slider and a button into the 3D view.</p>

        <h2 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 8px" }}>Add it once, on the web or the desktop app</h2>
        <ol style={{ margin: "0 0 10px", paddingLeft: 20, fontSize: 14.5, color: fg2 }}>
          <li>Open Claude and go to <b style={{ color: fg }}>Customize &gt; Connectors</b>.</li>
          <li>Choose <b style={{ color: fg }}>Add custom connector</b>.</li>
          <li>Name it <b style={{ color: fg }}>Aquatic Park</b> and paste the address below. It needs no sign-in.</li>
          <li>Choose <b style={{ color: fg }}>Add</b>. It then shows up in the Claude app on your phone too.</li>
          <li>In a chat, ask &ldquo;How&rsquo;s Aquatic Park right now?&rdquo; or &ldquo;Is the cove calm at 7?&rdquo; If it doesn&rsquo;t answer from it, turn it on under <b style={{ color: fg }}>+ &gt; Connectors</b>.</li>
        </ol>
        <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "0 0 26px" }}>
          <code style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13.5, padding: "10px 12px", borderRadius: 8, background: card, border: `0.5px solid ${line}` }}>{URL_}</code>
          <button onClick={() => { navigator.clipboard?.writeText(URL_); setCopied(true); setTimeout(() => setCopied(false), 1600); }} style={{ all: "unset", cursor: "pointer", height: 40, padding: "0 16px", borderRadius: 8, background: fg, color: bg, fontSize: 13.5, fontWeight: 600 }}>{copied ? "Copied" : "Copy"}</button>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "0 0 8px" }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>The card, live</h2>
          <button onClick={() => setTheme(dark ? "light" : "dark")} style={{ all: "unset", cursor: "pointer", fontSize: 13, color: fg2, padding: "6px 0" }}>{dark ? "Light" : "Dark"} mode</button>
        </div>
        <div style={{ background: card, border: `0.5px solid ${line}`, borderRadius: 16, padding: 12 }}>
          {html ? <iframe ref={frame} key={theme} title="Aquatic Park card" srcDoc={html} sandbox="allow-scripts allow-popups" style={{ display: "block", width: "100%", height: h, border: 0, background: "transparent", colorScheme: theme }} /> : <div style={{ height: 620 }} />}
        </div>
        {text && (
          <details style={{ marginTop: 18, fontSize: 13.5, color: fg2 }}>
            <summary style={{ cursor: "pointer", color: fg }}>What Claude reads, and what apps without cards show</summary>
            <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: "10px 0 0" }}>{text}</pre>
          </details>
        )}
        <p style={{ marginTop: 22, fontSize: 12.5, color: fg2 }}>Read-only. It takes no personal details: just an optional time. Currents are NOAA&rsquo;s San Francisco Bay forecast (SFBOFS), not a measurement; wind is NOAA&rsquo;s reading at Crissy Field. Water temperature comes from the nearest sensor that&rsquo;s reporting (USGS at Pier 17 first, then NOAA at Crissy Field, USGS at Alcatraz, NOAA at Alameda), since there is none in the cove itself{station ? <>; right now it&rsquo;s {station.by} at {station.name}{station.where ? `, ${station.where}` : ""}</> : null}. A planning aid, not a safety tool.</p>
      </div>
    </main>
  );
}
