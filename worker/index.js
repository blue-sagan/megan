const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return json({ ok: true, service: "melyqra-jarvis", version: "0.1.0", runtime: "cloudflare-worker" });
    }
    if (url.pathname === "/api/identity") {
      return json({ name: "Melyqra Jarvis", company: "Melyqra Tech", tagline: "Your personal AI. Local-first. Under your control." });
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    return env.ASSETS.fetch(request);
  }
};
