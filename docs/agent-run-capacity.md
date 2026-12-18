# Configurable agent run capacity

Megan's agent planner and persisted run-step schema support a bounded configurable step ceiling.

## Defaults and limits

- Default: 8 steps, preserving the existing production behavior.
- Configurable environment variable: AGENT_MAX_STEPS.
- Hard platform ceiling: 128 steps.
- Invalid, missing, zero or negative values fall back to the default of 8; values above 128 are clamped to 128.
- The same limit is used by new agent runs, scheduled routines, planner prompts, persisted step indexes and memory-write telemetry. Resumed plans retain their saved length (up to the hard cap) so lowering the current setting does not strand a paused run.

## Configuration

The repository's wrangler.toml explicitly sets AGENT_MAX_STEPS = "8". To increase the ceiling, change this value only after reviewing the mission's tool-call count, execution time and Cloudflare request budget. A higher ceiling does not grant additional tools or bypass approval policy.

The setting takes effect only after the normal manual Cloudflare deployment. This change does not auto-deploy.

## Database migration

Migration 20261218200000_megan_agent_run_step_capacity.sql widens the existing agent_steps step_index check from 0–7 to 0–127. It does not alter or delete existing run records. The current default remains eight, so production behavior does not change until the environment setting is raised.

Apply the migration before deploying a Worker configured above eight steps.

## Reliability boundary

This setting increases the number of steps a single agent run can plan and persist. It does not, by itself, provide background execution after an HTTP/SSE request is disconnected or guarantee that a 128-step run fits within a request's execution budget. Durable background continuation and stale-run recovery remain separate engineering work. Keep the default at eight until those runtime limits have been measured in the target Cloudflare plan.
