import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "megan-chat-files";
const MAX_OBJECT_BYTES = 16 * 1024 * 1024;

Deno.serve(async (request: Request) => {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return Response.json({ error: "Sign in to access chat attachments." }, { status: 401 });
  }

  try {
    const projectUrl = Deno.env.get("SUPABASE_URL");
    const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const publishableKey = publishableKeys.default || Deno.env.get("SUPABASE_ANON_KEY");
    const secretKey = secretKeys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!projectUrl || !publishableKey || !secretKey) throw new Error("Supabase storage server configuration is unavailable.");

    const userClient = createClient(projectUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } }
    });
    const token = authHeader.slice(7);
    const { data: { user }, error: userError } = await userClient.auth.getUser(token);
    if (userError || !user) return Response.json({ error: "Your Megan session is invalid." }, { status: 401 });

    const admin = createClient(projectUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const url = new URL(request.url);
    const key = url.searchParams.get("key") || "";
    if (!key.startsWith(user.id + "/") || key.includes("..") || key.includes("\\\\")) {
      return Response.json({ error: "Chat attachment path is not owned by this account." }, { status: 403 });
    }

    const { data: buckets, error: listError } = await admin.storage.listBuckets();
    if (listError) throw listError;
    if (!(buckets || []).some((bucket) => bucket.name === BUCKET)) {
      const { error: createError } = await admin.storage.createBucket(BUCKET, {
        public: false,
        fileSizeLimit: MAX_OBJECT_BYTES
      });
      if (createError && !String(createError.message || "").toLowerCase().includes("already")) throw createError;
    }

    const storage = admin.storage.from(BUCKET);
    if (request.method === "PUT") {
      const length = Number(request.headers.get("content-length") || 0);
      if (!request.body || length > MAX_OBJECT_BYTES) return Response.json({ error: "Chat file part is empty or too large." }, { status: 413 });
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > MAX_OBJECT_BYTES) return Response.json({ error: "Chat file part is empty or too large." }, { status: 413 });
      const { error } = await storage.upload(key, bytes, {
        contentType: "application/octet-stream",
        cacheControl: "0",
        upsert: true
      });
      if (error) throw error;
      return Response.json({ ok: true, bytes: bytes.byteLength }, { headers: { "cache-control": "no-store" } });
    }

    if (request.method === "HEAD") {
      const segments = key.split("/");
      if (segments.length !== 3 || segments[2].includes("/")) {
        return Response.json({ error: "Chat attachment part path is invalid." }, { status: 400 });
      }
      const { data: listed, error: storageListError } = await storage.list(segments[0] + "/" + segments[1], {
        limit: 10,
        search: segments[2]
      });
      if (storageListError || !(listed || []).some((item) => item.name === segments[2])) {
        return Response.json({ error: "Chat attachment part was not found." }, { status: 404 });
      }
      const match = (listed || []).find((item) => item.name === segments[2]);
      return new Response(null, {
        headers: {
          "x-object-size": String(match?.metadata?.size || ""),
          "cache-control": "no-store"
        }
      });
    }

    if (request.method === "GET") {
      const { data, error } = await storage.download(key);
      if (error || !data) return Response.json({ error: "Chat attachment part was not found." }, { status: 404 });
      return new Response(data.stream(), {
        headers: { "content-type": "application/octet-stream", "cache-control": "private, no-store", "x-content-type-options": "nosniff" }
      });
    }

    if (request.method === "DELETE") {
      const segments = key.split("/");
      if (segments.length !== 3) return Response.json({ error: "Chat attachment part path is invalid." }, { status: 400 });
      const { data: listed, error: deleteListError } = await storage.list(segments[0] + "/" + segments[1], {
        limit: 10,
        search: segments[2]
      });
      if (deleteListError) throw deleteListError;
      if ((listed || []).some((item) => item.name === segments[2])) {
        const { error } = await storage.remove([key]);
        if (error) throw error;
      }
      return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
    }

    return new Response("Method not allowed", { status: 405 });
  } catch (_error) {
    return Response.json({ error: "Megan could not access private chat storage." }, { status: 500, headers: { "cache-control": "no-store" } });
  }
});
