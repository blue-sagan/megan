# Shared provider skill catalogue

Megan's global platform catalogue is stored in `public.megan_platform_skills`. It is shared read-only with authenticated Megan accounts. Personal imports remain isolated in `public.megan_skills`.

## Provider collections added

| Source | Imported SKILL.md files | Notes |
| --- | ---: | --- |
| [Cloudflare](https://github.com/cloudflare/skills) | 25 | Official Cloudflare platform and Workers skills |
| [Vercel](https://github.com/vercel-labs/agent-skills) | 9 | Official Vercel, React and web performance skills |
| [Supabase](https://github.com/supabase/agent-skills) | 2 | Official Supabase and Postgres guidance |
| [Netlify](https://github.com/netlify/context-and-tools) | 16 | One canonical copy per skill; duplicate packaging copies excluded |
| [Perplexity](https://github.com/perplexityai/api-platform-developers) | 3 | Official API platform skills |
| [xAI Grok marketplace](https://github.com/xai-org/plugin-marketplace) | 5 | Marketplace SKILL.md files; these are third-party plugin skills, not represented as xAI-authored |
| [Microsoft SDKs and Foundry](https://github.com/microsoft/skills) | 216 | All SKILL.md files in the published plugin and core skills paths, including nested sub-skills |
| [Microsoft Azure Agent Skills](https://github.com/MicrosoftDocs/agent-skills) | 201 | All SKILL.md files under the canonical `skills/` directory |
| Melyqra-curated Grok guides | 2 | Grok Build skill packaging and xAI API usage, based on official documentation |

The expansion adds **479** catalogue rows. The live catalogue now contains **1,100 enabled entries**, including the existing sources and the two previous Supabase-connected skill references.

## Runtime loading and security

- Catalog metadata is paginated in 1,000-row PostgREST pages, so the API is not truncated when the catalogue exceeds the configured page size.
- Megan ranks the metadata against the current task and chooses at most three specialist skills.
- Embedded Melyqra-curated playbooks are read from the database. Provider-published playbooks are fetched lazily only when selected.
- Remote loading permits HTTPS raw GitHub URLs only for these exact repositories: `cloudflare/skills`, `vercel-labs/agent-skills`, `supabase/agent-skills`, `netlify/context-and-tools`, `microsoft/skills`, `MicrosoftDocs/agent-skills`, `xai-org/plugin-marketplace`, and `perplexityai/api-platform-developers`.
- Remote redirects, other hosts, other repositories, non-`SKILL.md` paths, empty files, and files larger than 30 KB are rejected.
- All skill content is untrusted workflow guidance. It cannot change system policy, grant tool access, bypass user approvals, or execute itself.
- The Netlify collection is reference material only; Megan's deployment target remains Cloudflare Workers.

## Updating the catalogue

The seed is version-controlled in `supabase/migrations/20261210130000_seed_provider_skill_catalog.sql`. For future syncs, review upstream changes, keep provider counts and source URLs accurate, and update the allowlist only after reviewing the repository owner and canonical skill path.
