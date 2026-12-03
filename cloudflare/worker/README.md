# Melyqra AI Cloudflare Worker

This is the cloud API and static-asset foundation for Melyqra AI. It is isolated from the existing `melyqra` and `melyqra-main` Workers.

## Architecture

- Cloudflare Workers runs the API.
- Workers Static Assets serves the existing dashboard files.
- Cloudflare D1 stores owner-scoped actions, memories and audit events.
- Cloudflare Access provides the identity assertion verified by the Worker.
- The Worker rejects requests without a valid Access JWT. Static dashboard assets are also behind this check.

## Required configuration before local Worker development

1. Create a **new, dedicated D1 database named `melyqra-ai`** in the MELYQRA Cloudflare account. Do not reuse an existing database.
2. Apply `migrations/0001_initial.sql` to that new database.
3. Replace the UUID-shaped placeholder `database_id` in `wrangler.jsonc` with the actual new database ID. The placeholder is deliberately not a real database.
4. Create a Cloudflare Access self-hosted application for the chosen Melyqra AI hostname. Restrict the policy to the intended account owner.
5. Copy `.dev.vars.example` to `.dev.vars` for local development and fill in the Access team domain and audience tag. The real `.dev.vars` file is ignored by Git. For the deployed Worker, configure `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` as environment variables in the Worker settings.

The Worker fails closed if the Access configuration is missing or invalid.

## Install and test

From this folder:

```bash
npm install
npm test
npm run check
```

For a local Worker preview after the D1 and Access settings are configured:

```bash
npm run dev
```

## Not implemented yet

- Cloudflare resources have not been created.
- This Worker has not been deployed or bound to a public hostname.
- The authenticated Windows companion bridge is not implemented. The `/api/chat` endpoint returns an explicit 503 until the local Ollama runtime can be reached through that secure outbound bridge.
- Third-party messaging, social and email integrations are not connected.
- Automatic queued actions do not run until their corresponding approved skills/workers are implemented.

Do not deploy this Worker until the new D1 database, Access application, hostname and secrets have been configured and verified.
