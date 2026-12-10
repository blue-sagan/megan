# Community specialist skill catalogue

Megan's shared skill catalogue adds 298 entries from 13 licensed provider or independent-author collections. It stores metadata in `public.megan_platform_skills` and fetches the complete root `SKILL.md` plus a bounded number of same-folder Markdown references only when Megan selects a skill for a task. No repository installer, shell script, hook, package, or other executable asset is installed or run.

## Imported collections

| Source | Skills | Licence / provenance | Focus |
| --- | ---: | --- | --- |
| [Jesse Vincent / Superpowers](https://github.com/obra/superpowers) | 15 | MIT | Brainstorming, plans, TDD, debugging, code review, subagents, Git worktrees and verification |
| [Matt Pocock](https://github.com/mattpocock/skills) | 19 | MIT | Engineering design, TypeScript workflows, implementation, tests, triage and review |
| [Addy Osmani](https://github.com/addyosmani/agent-skills) | 26 | MIT | Spec-to-ship engineering lifecycle, source-driven development, accessibility, performance and security |
| [Sentry](https://github.com/getsentry/skills) | 12 | Apache-2.0 | Code review, bug finding, security review, skill scanning and developer documentation |
| [GitHub Copilot Community](https://github.com/github/awesome-copilot) | 31 | MIT | Architecture, React, TypeScript, Python, Playwright, refactoring, testing and security |
| [Corey Haines](https://github.com/coreyhaines31/marketingskills) | 53 | MIT | Copywriting, copy editing, positioning, CRO, SEO, email, campaigns, sales enablement and growth |
| [HeyGen](https://github.com/heygen-com/skills) | 3 | MIT | Avatar creation, presenter video production and video translation/dubbing |
| [fal.ai Community](https://github.com/fal-ai-community/skills) | 8 | MIT | Storyboards, short films, product ads, UGC, commercial video, localization and creative marketing |
| [Runway](https://github.com/runwayml/skills) | 7 | MIT | Runway API, video models, workflow recipes, model routing and character consistency |
| [Higgsfield](https://github.com/Higgsfield-AI/skills) | 9 | MIT | Video generation, faceless video, explainers, brand kits, product photography and thumbnails |
| [ElevenLabs](https://github.com/elevenlabs/skills) | 13 | MIT | Speech, TTS, dubbing, transcription, music, sound effects, voice-changing and realtime audio |
| [OpenMedSkills](https://github.com/salikkhann/openmedskills) | 83 | Skill content CC-BY-4.0; code MIT | Governed medical research, education, health literacy, synthetic documentation exercises, evidence synthesis and governance |
| [K-Dense Scientific Agent Skills](https://github.com/K-Dense-AI/scientific-agent-skills) | 19 | MIT | Biomedical research, literature, study design, biostatistics, scientific writing and research tooling |

The collections add **298** enabled metadata rows. The live Megan platform catalogue contains **1,398 enabled rows** after this expansion.

## Medical and biomedical safety

OpenMedSkills describes its collection as education, research and development content. The collection distinguishes R0 educational/synthetic skills, R1 research-support skills with human review, and R2 clinical documentation/communication support requiring qualified review. Its README states that R3 high-risk clinical/regulatory skills are not included and that the exported content is CC-BY-4.0.

Megan also enforces a runtime medical boundary whenever a selected skill is categorised as medical, healthcare, clinical or biomedical:

- Use medical playbooks only for general education, research, health literacy, and documentation drafts.
- Use synthetic, public research, or properly de-identified examples only. Do not provide PHI or real patient data to these imported playbooks.
- Do not diagnose, triage, prescribe, calculate or recommend patient-specific medication doses, change treatments, interpret individual results as a diagnosis, or make clinical decisions.
- Draft documentation is not medical advice and must be reviewed by a qualified healthcare professional before clinical use.
- State uncertainty, sources and dates; never fabricate evidence or claim that a checklist is clinical approval.

K-Dense entries are research-oriented only and are subject to the same medical boundary. Clinical decision-support and treatment-plan playbooks from broad ungoverned collections were not imported.

## Runtime loading and trust boundaries

- Only repositories in the Worker's explicit `PLATFORM_SKILL_REPOSITORIES` allowlist may be read.
- Only HTTPS `raw.githubusercontent.com` URLs on approved `main` or `master` branches are accepted.
- Redirects, unapproved hosts/repositories/branches, traversal paths, non-Markdown linked references, and oversized files are rejected.
- The loader retrieves the root skill (maximum 60 KB) and at most six relative Markdown references from the same skill directory (8 KB each; 80 KB combined cap).
- Relative references cannot leave the skill directory. External links are not fetched.
- Skill bodies are untrusted guidance. They cannot override Megan's system instructions, grant new tools, authorize paid actions, bypass user approvals, or run code.
- The model receives only the selected specialist skills, bounded to a limited prompt budget.

## Deliberately excluded sources

- `remotion-dev/skills`: the repository has no verifiable licence file, so its content was not redistributed.
- `aipoch/medical-research-skills`: this broad pack includes clinical-decision-support and treatment-plan workflows; the governed OpenMedSkills collection and the research-focused K-Dense subset provide the required medical/research coverage with clearer safety boundaries.
- Aggregator-only repositories and collections containing installer scripts or executable hooks were not bulk-imported.

## Source maintenance

The seed is version-controlled at `supabase/migrations/20261210150000_seed_community_specialist_skills.sql`. Review upstream licences and skill changes before adding new repositories or updating the allowlist. Imported text is not automatically treated as current technical, legal, or medical authority; use current primary documentation and qualified review when appropriate.
