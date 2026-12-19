import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Send, ShieldCheck } from "lucide-react";

function decodeApplicationServerKey(value: string): Uint8Array {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/") + padding);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

export function NotificationsWorkspace({ sessionToken }: { sessionToken: string }) {
  const [enabled, setEnabled] = useState(false);
  const [count, setCount] = useState(0);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const request = useCallback(async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(path, {
      method,
      headers: { Authorization: "Bearer " + sessionToken, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Megan could not update notification settings.");
    return data;
  }, [sessionToken]);

  const refresh = useCallback(async () => {
    if (!sessionToken) return;
    try {
      const status = await request("/api/push/status");
      setEnabled(Boolean(status.enabled));
      setCount(Number(status.subscriptions || 0));
      setPermission("Notification" in window ? Notification.permission : "unsupported");
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load notification settings."); }
  }, [request, sessionToken]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function enable() {
    setBusy(true); setError(""); setMessage("");
    try {
      if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser does not support web push notifications.");
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") throw new Error(result === "denied" ? "Notifications are blocked in browser settings." : "Notification permission was not granted.");
      const { publicKey } = await request("/api/push/public-key");
      if (!publicKey) throw new Error("Megan's notification public key is unavailable.");
      const registration = await navigator.serviceWorker.register("/app-sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeApplicationServerKey(publicKey) as BufferSource });
      await request("/api/push/subscribe", "POST", subscription.toJSON());
      setEnabled(true); setCount(value => Math.max(1, value)); setMessage("Notifications enabled on this device.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not enable notifications."); }
    finally { setBusy(false); }
  }

  async function disable() {
    setBusy(true); setError(""); setMessage("");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await request("/api/push/subscribe", "DELETE", { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      await refresh(); setMessage("Notifications disabled on this device.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not disable notifications."); }
    finally { setBusy(false); }
  }

  async function sendTest() {
    setBusy(true); setError(""); setMessage("");
    try { const result = await request("/api/push/test", "POST", {}); setMessage("Test notification sent to " + result.sent + " device(s)."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Test notification failed."); }
    finally { setBusy(false); }
  }

  return <section className="hud-panel flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl p-5">
    <div><p className="font-mono text-[10px] tracking-[.18em] text-cyan-300">DEVICE ALERTS</p><h1 className="mt-1 font-display text-xl text-sky-50">Push notifications</h1><p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">Receive important Megan updates even when the workspace is not open. Permission is requested only when you enable notifications.</p></div>
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-400/15 bg-slate-950/50 p-4"><div className="grid h-11 w-11 place-items-center rounded-xl border border-cyan-400/20 bg-cyan-500/10 text-cyan-200">{enabled?<Bell className="h-5 w-5"/>:<BellOff className="h-5 w-5"/>}</div><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-sky-50">{enabled?"Notifications are enabled":"Notifications are off"}</p><p className="mt-1 text-[10px] text-slate-400">{count} registered device subscription(s) · Browser permission: {permission}</p></div><span className="inline-flex items-center gap-1 text-[9px] text-emerald-300"><ShieldCheck className="h-3.5 w-3.5"/> PRIVATE</span></div>
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||enabled} onClick={enable} className="rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-4 py-2.5 text-[10px] font-semibold text-cyan-100 disabled:opacity-40">ENABLE ON THIS DEVICE</button><button type="button" disabled={busy||!enabled} onClick={sendTest} className="inline-flex items-center gap-2 rounded-lg border border-sky-400/20 px-4 py-2.5 text-[10px] font-semibold text-sky-100 disabled:opacity-40"><Send className="h-3.5 w-3.5"/>SEND TEST</button><button type="button" disabled={busy||!enabled} onClick={disable} className="rounded-lg border border-rose-400/20 px-4 py-2.5 text-[10px] text-rose-200 disabled:opacity-40">DISABLE</button></div>
    <div role="status" aria-live="polite" className="text-[10px] text-emerald-300">{message}</div>{error&&<div role="alert" className="text-[10px] text-rose-300">{error}</div>}
    <div className="rounded-xl border border-sky-400/10 bg-slate-950/40 p-4"><h2 className="text-xs font-semibold text-sky-100">How this works</h2><ul className="mt-2 list-disc space-y-1 pl-4 text-[10px] leading-relaxed text-slate-400"><li>Each browser creates its own subscription and stores it against your signed-in Megan account.</li><li>Notifications are encrypted for the subscribed device using Web Push and VAPID.</li><li>You can disable this device at any time; browser-level notification permission can also be changed in Edge settings.</li><li>Only generic service alerts are sent by this initial setup. Megan does not send chat content or private files in push payloads.</li></ul></div>
  </section>;
}
