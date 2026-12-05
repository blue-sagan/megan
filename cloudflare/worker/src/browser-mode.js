const MAX_BROWSER_URL_LENGTH = 2048;
const MAX_MARKDOWN_LENGTH = 16000;
const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".test", ".invalid"];

function browserError(message, status = 502) {
  return Object.assign(new Error(message), { status });
}

export function normalizePublicPageUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_BROWSER_URL_LENGTH) {
    throw new TypeError("Enter a public HTTPS webpage URL no longer than 2048 characters.");
  }

  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new TypeError("Enter a valid public HTTPS webpage URL.");
  }

  const host = parsed.hostname.toLowerCase().replace(/\\.$/, "");
  const isIpv4Literal = /^(?:\\d{1,3}\\.){3}\\d{1,3}$/.test(host);
  const isIpv6Literal = host.startsWith("[") && host.endsWith("]");
  const blockedSuffix = BLOCKED_HOST_SUFFIXES.some(suffix => host === suffix.slice(1) || host.endsWith(suffix));

  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== "443") ||
    !host.includes(".") ||
    isIpv4Literal ||
    isIpv6Literal ||
    blockedSuffix
  ) {
    throw new TypeError("Megan Browser Mode only opens public HTTPS websites. Local, private, credential-bearing and non-standard-port URLs are blocked.");
  }

  parsed.hash = "";
  return parsed.toString();
}

export async function inspectPublicPage({ browser, url, now = new Date() } = {}) {
  const normalizedUrl = normalizePublicPageUrl(url);
  if (!browser || typeof browser.quickAction !== "function") {
    throw browserError("Cloud Browser Mode is not enabled on this deployment. The Windows companion is not required.", 503);
  }

  // DNS hostnames contain no regex metacharacters; URL normalization converts IDNs to punycode.
  const host = new URL(normalizedUrl).hostname.toLowerCase();
  const requestAllowlist = [`/^https:\\/\\/${host}(?::443)?(?:[/?#]|$)/`];

  let response;
  try {
    response = await browser.quickAction("markdown", {
      url: normalizedUrl,
      gotoOptions: { waitUntil: "domcontentloaded", timeout: 15000 },
      allowRequestPattern: requestAllowlist,
      allowResourceTypes: ["document"],
      setJavaScriptEnabled: false
    });
  } catch {
    throw browserError("Cloud Browser Mode could not open this public webpage. It may block automated browsers or be temporarily unavailable.", 502);
  }

  let payload = response;
  if (response && typeof response.json === "function") {
    if (response.ok === false) {
      const status = response.status === 429 ? 429 : response.status >= 500 ? 503 : 502;
      throw browserError(status === 429
        ? "Cloud Browser Mode has reached a temporary browser-service limit. Try again later."
        : "Cloud Browser Mode could not retrieve this webpage.", status);
    }
    try {
      payload = await response.json();
    } catch {
      throw browserError("Cloud Browser Mode returned an unreadable webpage response.", 502);
    }
  }

  if (!payload || payload.success === false) {
    throw browserError("Cloud Browser Mode could not retrieve this webpage.", 502);
  }
  const markdown = typeof payload.result === "string"
    ? payload.result
    : typeof payload.markdown === "string"
      ? payload.markdown
      : "";
  if (!markdown.trim()) throw browserError("The webpage did not provide readable text.", 422);

  const browserTimeHeader = response?.headers?.get?.("X-Browser-Ms-Used");
  const browserTimeMs = typeof browserTimeHeader === "string" && /^\\d+$/.test(browserTimeHeader)
    ? Number(browserTimeHeader)
    : null;

  return {
    url: normalizedUrl,
    markdown: markdown.slice(0, MAX_MARKDOWN_LENGTH),
    truncated: markdown.length > MAX_MARKDOWN_LENGTH,
    captured_at: new Date(now).toISOString(),
    source: "cloud_browser_run",
    browser_time_ms: browserTimeMs,
    untrusted_content: true,
    mode: "read_only"
  };
}

export const BROWSER_MODE_LIMITS = Object.freeze({
  max_url_length: MAX_BROWSER_URL_LENGTH,
  max_markdown_chars: MAX_MARKDOWN_LENGTH,
  accepted_protocol: "https:",
  read_only: true,
  javascript_enabled: false,
  allowed_resource_types: ["document"],
  requires_windows_companion: false,
  requires_browser_extension: false
});
