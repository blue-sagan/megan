# Megan scheduled research monitors

Megan supports recurring, read-only research and price-comparison monitors. The Worker Cron trigger checks every 15 minutes; a schedule becomes eligible at its stored due time and is claimed once before execution.

## Enable the feature

1. Review `cloudflare/worker/migrations/0004_scheduled_tasks.sql`.
2. From `cloudflare/worker`, apply the migration to the dedicated Megan D1 database:

```powershell
npx wrangler d1 migrations apply megan-assistant --remote --config wrangler.jsonc
```

3. Deploy the Worker after reviewing the configured Cron trigger in `wrangler.jsonc`:

```powershell
npx wrangler deploy --config wrangler.jsonc
```

No additional secrets are required. Scheduled runs use the existing Workers AI binding and the configured general model.

## Behavior

- Allowed schedule types: read-only web research and price comparison.
- Allowed intervals: 60 minutes through 7 days.
- The Cron trigger checks for due schedules every 15 minutes.
- At most 20 due schedules are claimed per Cron invocation.
- Each schedule and run is scoped to the owner who created it.
- Results are stored in D1 and displayed in the dashboard.
- Pausing a schedule disables future runs without deleting its history.
- If Workers AI is unavailable, the runner skips work and does not claim due schedules.
- A claimed schedule is advanced to its next interval before execution to prevent concurrent duplicate runs.

Scheduled monitors cannot send messages, submit forms, book, purchase, transfer money, run shell commands, or modify accounts.
