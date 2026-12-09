# Megan
Clean Cloudflare-native rebuild. The only carry-forward asset is the user-approved Megan logo. No old app source, backend, bundles, credentials, or migrations are reused.

Supabase Auth/Postgres memory and task-aware model provider routing require secure project configuration. Composio is the only app-connection provider. API routes fail closed until authentication and bindings are ready. Never expose service-role keys or provider secrets in the browser.

Deploy using Wrangler to Cloudflare Workers. Do not use Netlify.