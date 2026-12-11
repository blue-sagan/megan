# Supabase migration reconciliation (read-only audit, 2026-12-11)

## Scope and safety

This records the migration metadata and SQL-source fingerprints read from the
`MEGAN-MEMORY` project (`izikbvbjndjviljentqs`). Queries were `SELECT` only. No
migration was executed, and no production data or schema was changed.

**This repository is not yet a complete or safe fresh-database baseline.** Do
not run `supabase db push`, reset, rollback, or manually replay a migration
against production. The mapping below identifies exact source matches and
outstanding source/content drift; it does not authorize applying anything.

The Supabase history table exposes `version`, `name`, `created_by`, `statements`,
`rollback`, and `idempotency_key`. All 65 listed rows have a populated `created_by`
field; the queried desktop-agent rows have null rollback and idempotency keys.
`created_by` is recorded attribution, not proof of which client or process
submitted the SQL.

## Desktop-agent migration: verified source mapping

| Applied version | Applied name | Database SQL evidence | Repository source |
|---|---|---|---|
| `20261211101538` | `megan_desktop_agent` | One stored SQL statement, 16,270 characters, MD5 `0e2b232566b958c163dd00c4132570db`. The statement was retrieved read-only from `supabase_migrations.schema_migrations.statements`. | **Not yet restored to the repository.** No blob with this fingerprint was found among 333 migration-history blobs reachable from the fetched GitHub branches/PR refs. Do not substitute the upgrade SQL. |
| `20261211102440` | `megan_desktop_agent_upgrade` | One stored SQL statement, 18,070 characters, MD5 `0054d8bb41eae7f63a83a426bdcdd8ed`. | The repository's former `20261211193000_megan_desktop_agent.sql` has the same 18,070-byte size, MD5, and SHA-256 `0d8d97e4b8ce03f4a75b30222a4daf261777cab2cadf104b61b192b8a4b64087`; it is the **upgrade** source, not the base migration. It is now named `20261211102440_megan_desktop_agent_upgrade.sql`. |

The source for `20261211101538` is available in the live migration-history row,
but still needs a verified export into the repository and a byte/hash check. The
old PR #75 premise that the 18,070-byte repository file was byte-identical to
`20261211101538` is disproven by the recorded 16,270-character statement and its
MD5. PR #75's proposed rename would assign the upgrade SQL to the base version.

GitHub commit `b726a84fa574f453a85f86256400b067089760dd` added the
18,070-byte desktop migration to PR #73. Its file MD5 is the same as the
`20261211102440` database statement. This ties the upgrade source to the PR #73
code history. The database record for the other version has the same recorded
creator, but the GitHub refs and workflow artifacts examined do not identify
what client/process introduced that original statement.

## Complete live-to-repository mapping

The live project has **65 migration records**. Exact SQL-content matches below
were determined by comparing the database-recorded MD5 with hashes of tracked
repository migration SQL. Only **10** live rows have a byte-content match in the
current repository. Matching content does not by itself make a migration safe
to replay.

### Exact SQL-content matches

| Live version | Live name | Exact repository source |
|---|---|---|
| `20261209234706` | `megan_execution_engine` | `supabase/migrations/20261209234706_megan_execution_engine.sql` |
| `20261209234727` | `megan_execution_engine_tuning` | `supabase/migrations/20261209234727_megan_execution_engine_tuning.sql` |
| `20261209235945` | `seed_provider_platform_skill_catalog` | `supabase/migrations/20261210130000_seed_provider_skill_catalog.sql` (content matches; filename version/name differ) |
| `20261210001629` | `seed_community_specialist_skills` | `supabase/migrations/20261210150000_seed_community_specialist_skills.sql` (content matches; version differs) |
| `20261210005609` | `megan_chat_file_storage` | `supabase/migrations/20261210180000_megan_chat_file_storage.sql` (content matches; version differs) |
| `20261210010326` | `megan_keep_chat_file_in_chat` | `supabase/migrations/20261210190000_megan_keep_chat_file_in_chat.sql` (content matches; version differs) |
| `20261210213446` | `20261210_agentic_upgrade` | `supabase/migrations/20261210_agentic_upgrade.sql` |
| `20261210213513` | `20261211_agentic_fk_indexes` | `supabase/migrations/20261211_agentic_fk_indexes.sql` |
| `20261210215429` | `20261211_agentic_routine_run_link` | `supabase/migrations/20261211_agentic_routine_run_link.sql` |
| `20261211102440` | `megan_desktop_agent_upgrade` | `supabase/migrations/20261211102440_megan_desktop_agent_upgrade.sql` |

### Live records without an exact tracked SQL-content match

| Live version(s) | Live name(s) | Repository comparison |
|---|---|---|
| `20261209170134`, `20261209172620`, `20261209172825`, `20261209172939`, `20261209195312`, `20261209201637`, `20261209222115`, `20261209223345` | `megan_persistent_memory`, `megan_memory_workspace`, `megan_provider_routing_and_rls_hardening`, `megan_provider_protocols`, `megan_custom_mcp_servers`, `megan_voice_settings`, `megan_github_skills`, `megan_composio_client_keys` | Files with the same version/name exist, but each recorded SQL MD5 differs from its tracked file. |
| `20261209230639` | `megan_platform_skill_catalog` | A same-name local file exists at version `20261210120000`, but its SQL MD5 differs. |
| `20261209230825`, `20261209231034`, `20261209231044`, `20261209231052`, `20261209231250`, `20261209231259`, `20261209231308`, `20261209231317`, `20261209231327`, `20261209231336`, `20261209231346`, `20261209231355`, `20261209231404`, `20261209231414`, `20261209231423`, `20261209231433`, `20261209231444`, `20261209231453`, `20261209231504`, `20261209231514`, `20261209231523`, `20261209231533`, `20261209231543`, `20261209231552`, `20261209231637`, `20261209231648`, `20261209231658`, `20261209231708`, `20261209231718`, `20261209231728` | `seed_megan_platform_skills_0021_0030`, `_0031_0040`, `_0041_0050`, `_0051_0060`, `_0061_0070`, `_0071_0080`, `_0081_0090`, `_0091_0100`, `_0101_0110`, `_0111_0120`, `_0121_0130`, `_0131_0140`, `_0141_0150`, `_0151_0160`, `_0161_0170`, `_0171_0180`, `_0181_0190`, `_0191_0200`, `_0201_0210`, `_0211_0220`, `_0221_0230`, `_0231_0240`, `_0241_0250`, `_0251_0260`, `_0261_0270`, `_0271_0280`, `_0281_0290`, `_0291_0300`, `_0301_0310`, `_0311_0318` | Thirty individual applied seed statements; no one-to-one tracked migration file/hash was found. The matching provider-catalog seed file above is a separate live record. |
| `20261209231905` | `megan_composio_sessions` | A same-name local file exists at version `20261209231500`, but its SQL MD5 differs. |
| `20261209232418` | `megan_composio_pending_actions` | No matching tracked migration file. |
| `20261210004417` | `megan_model_preferences` | Same-version/name local file exists; recorded SQL MD5 differs. |
| `20261210194618`, `20261210194621`, `20261210194623`, `20261210194627`, `20261210194630`, `20261210194632`, `20261210194635`, `20261210194638` | `megan_memory_conversation_controls`, `megan_provider_key_lifecycle`, `megan_model_fallbacks`, `megan_usage_tracking`, `megan_composio_execution_policies`, `megan_voice_preferences`, `megan_pinned_messages`, `megan_provider_circuit_breakers` | Local files with these names exist under earlier `2026121012...`–`2026121017...` prefixes; all recorded SQL MD5s differ from the tracked sources. |
| `20261210194723`, `20261210194803` | `megan_rls_policy_performance_and_file_indexes`, `megan_usage_conversation_index` | Same-version/name local files exist; both recorded SQL MD5s differ. |
| `20261210203408` | `add_sculta_platform_skill` | Local `20261210195000_add_sculta_platform_skill.sql` has a different filename/name and SQL MD5. |
| `20261211061316` | `megan_execution_lease_recovery` | Same-version/name local file exists; recorded SQL MD5 differs. |
| `20261211101538` | `megan_desktop_agent` | Exact source is in the live `statements` field (MD5 above), but no matching repository file/blob is present. |

The local `20261210120000` and `20261210150000` prefixes each occur on two
separate SQL files, and the repository also has date-only prefixes for three
agentic migrations. The original records for all 65 versions are shown above;
this audit does **not** claim that the 33 current files form a replayable
migration set.

## Search evidence and unresolved attribution

- Enumerated GitHub branches and PR-head refs; searched their current migration
  trees and reachable migration-file history. No `megan_desktop_agent_upgrade`
  or `20261211102440` source path exists outside the PR #73 source identified
  above. The exact `20261211101538` SQL fingerprint is absent from all 333
  reachable migration blobs.
- GitHub tags endpoint returned no tags. GitHub Actions reported zero retained
  artifacts; inspected run history/logs did not expose a migration artifact.
- Available PR titles/bodies and issue text contained no other reference to the
  upgrade identifier/version. GitHub code/issue search endpoints returned 404 in
  this environment, so that search path was unavailable; the fetched refs and
  repository history were searched directly instead.
- The three reported abbreviated commit IDs `954ba92`, `457ca17`, `129c34c`
  were absent from the 1,346 commits reachable from fetched branch/PR refs and
  had no matching prefix in those histories. GitHub commit lookups/searches also
  returned no result. They cannot be attributed without their full SHAs or an
  external source/ref.

## Required follow-up before calling migration history reconciled

1. Export the exact `statements[1]` value for version `20261211101538` from the
   authorized project history, preserve it byte-for-byte, and verify its
   recorded length and MD5 before adding the correctly named
   `20261211101538_megan_desktop_agent.sql` file. Do not copy the upgrade SQL
   into that path.
2. Recover/verify exact sources for the unmatched rows listed above. Do not
   infer SQL from current schema or rewrite historical migrations from memory.
3. Establish canonical treatment for existing files whose content differs from
   live history (including the two duplicate timestamp prefixes) without
   deleting their SQL or making them runnable as duplicate migrations.
4. Add tests against a checked-in, reviewed version/name/content-hash manifest
   that requires every expected live version exactly once and reports missing
   or duplicate files. Until that manifest is complete, retain this explicit
   blocked status and do not use migration push/reset commands.
5. Only after repository review, use separate authorization for any future
   production migration or deployment. This reconciliation itself requires no
   production write.
