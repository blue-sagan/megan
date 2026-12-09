const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  }
});

function secure(response) {
  const headers = new Headers(response.headers);
  headers.set(
    "content-security-policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:8766 http://localhost:8766; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("x-frame-options", "DENY");
  headers.set("permissions-policy", "microphone=(self), camera=(), geolocation=()");
  headers.set("cross-origin-opener-policy", "same-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return secure(json({
        ok: true,
        service: "melyqra-jarvis",
        version: "0.1.0",
        runtime: "cloudflare-worker"
      }));
    }
    if (url.pathname === "/api/identity") {
      return secure(json({
        name: "Melyqra Jarvis",
        company: "Melyqra Tech",
        tagline: "Your personal AI. Local-first. Under your control."
      }));
    }
    if (url.pathname.startsWith("/api/")) {
      return secure(json({ error: "Not found" }, 404));
    }
    return secure(await env.ASSETS.fetch(request));
  }
};
