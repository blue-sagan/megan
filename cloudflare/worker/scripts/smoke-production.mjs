// Unauthenticated production smoke checks. The owner must separately complete
// Google sign-in in a browser to verify the real provider and private dashboard.
import { pathToFileURL } from "node:url";

export async function smokeSite(origin, fetchImpl = fetch) {
  const base = new URL(origin);
  async function get(path) {
    return fetchImpl(new URL(path, base), { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "Cache-Control": "no-cache", "User-Agent": "Mozilla/5.0 (compatible; Megan-Production-Smoke/1.0)" } });
  }
  for (const path of ["/", "/landing", "/landing/"]) {
    const response = await get(path);
    if (response.status !== 200) throw new Error(`${path} returned ${response.status}, expected landing page 200 (server: ${response.headers.get("server") || "unknown"}, cf-mitigated: ${response.headers.get("cf-mitigated") || "none"}, content-type: ${response.headers.get("content-type") || "unknown"})`);
    if (!(await response.text()).includes('/auth/google')) throw new Error(`${path} is not the expected landing page`);
  }
  const asset = await get("/assets/app.js");
  if (asset.status !== 200 || !/javascript/i.test(asset.headers.get("content-type") || "")) throw new Error("Dashboard JavaScript asset did not load");
  for (const path of ["/auth/google", "/app"]) {
    const response = await get(path);
    const location = response.headers.get("location");
    if (response.status !== 302 || !location) throw new Error(`${path} did not start Google sign-in (status ${response.status})`);
    const destination = new URL(location, base);
    if (destination.origin !== "https://accounts.google.com" || destination.pathname !== "/o/oauth2/v2/auth" || !destination.searchParams.get("state")) {
      throw new Error(`${path} did not redirect to the expected Google authorization endpoint`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await smokeSite("https://megan.melyqratech.site");
    console.log("Production smoke checks passed: landing, dashboard assets and Google sign-in handoff. Complete sign-in in a browser to verify the private dashboard.");
  } catch (error) {
    const message = `Production smoke checks failed: ${error.message}`;
    console.error(process.env.GITHUB_ACTIONS ? `::error::${message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}` : message);
    process.exitCode = 1;
  }
}
