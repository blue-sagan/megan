# Megan agent framework integration review

Reviewed 18 December 2026. This is a capability and architecture review of the user-supplied upstream projects. Megan remains a Cloudflare Worker + Supabase + Windows companion application; upstream runtimes are not installed as competing agent hosts.

## Integration decisions

| Upstream | Useful pattern | Megan decision |
|---|---|---|
| [Langchain-Chatchat](https://github.com/chatchat-space/Langchain-Chatchat) | File RAG, BM25 + vector retrieval, reranking, local model adapters, document Q&A | Adopt hybrid retrieval design: lexical + semantic retrieval, reranking, provenance and citations. Do not deploy its Python/FastAPI/Streamlit runtime in the Worker. Root LICENSE is Apache-2.0 while Poetry metadata says MIT; resolve before copying code. |
| [AudioGPT](https://github.com/AIGC-Audio/AudioGPT) | Speech recognition, TTS, audio understanding, enhancement, separation and generation | Use as a capability taxonomy only. README marks several paths WIP and no root LICENSE exists. Do not vendor code or weights until licences are verified. Keep Megan's browser microphone, Kokoro voice and optional compatible audio endpoints. |
| [AI System Design Guide](https://github.com/ombharatiya/ai-system-design-guide) | Production patterns for RAG, evaluation, model routing, observability, agent systems and security | Use as an engineering reference/checklist, not a runtime dependency. MIT-licensed; retain attribution if text or code is copied. |
| [AutoGPT](https://github.com/Significant-Gravitas/AutoGPT) | Manager/specialist delegation, goal-oriented work, routines, human review and task progress | Adopt manager + specialist concepts within Megan's durable run model. Only code outside autogpt_platform/ is MIT; autogpt_platform/ is Polyform Shield. Do not assume the entire repository is MIT. |
| [Promptflow](https://github.com/microsoft/promptflow) | Prompt/tool flow composition, tracing, datasets and evaluation in CI | Adopt traceable steps and evaluation gates, not the runtime. README warns Promptflow is no longer recommended for new development and retires on 20 April 2027; runtime images no longer receive security updates. |
| [Eino](https://github.com/cloudwego/eino) | Typed components, graph composition, sub-agent coordination, interrupt/resume and HITL | Adopt graph/workflow concepts and explicit interruption points. Do not add a Go microservice to the Worker; preserve Megan's JS execution and durable Supabase state. Eino advertises Apache-2.0. |
| [Confucius](https://github.com/shizhl/Confucius) | Progressive tool-learning curriculum and iterative introspection feedback | Use its lesson: measure tool selection and repair quality on staged evaluation data. Specified repository says code moved to mangopy/Confucius-tool-learning on 3 February 2025 and has no root LICENSE; no source or training data is copied. |
| [Ruflo](https://github.com/ruvnet/ruflo) | Agent meta-harness, bounded swarms, project memory, workflow monitoring and MCP | Adopt specialist boundaries, task journals and inspectable progress. Do not install its CLI/hooks/agents into Megan; it is designed as a harness for Claude Code/Codex. Repository declares MIT. |
| [OGX](https://github.com/ogx-ai/ogx) | Provider-neutral OpenAI-compatible API, Responses/tool calling, file search, versioned skills | Keep Megan's OpenAI-compatible and Anthropic adapters. OGX is an optional external inference gateway, not a required dependency: its Python project explicitly restricts environments to Linux/macOS and says Windows is unsupported. MIT. |
| [GPT4Tools](https://github.com/AILab-CVC/GPT4Tools) | Visual tool router mapping language requests to specialised vision tools | Utilise the architecture through Megan's visual_analyst specialist and credential-backed vision profile. Do not download Vicuna-13B/LoRA weights or its 71K dataset into production: model-base and weight licences are separate, and it requires a GPU-oriented Python stack. Enable visual operations only with actual image input and a connected vision model/tool. |
| [Claude Code Best](https://github.com/claude-code-best/claude-code) | Persistent goals, workflow phases, token budgets, MCP, voice, computer-use and run journals | Use feature patterns only: pause/resume, bounded budgets, explicit phases and auditable events. This is an unofficial Claude Code reimplementation, not Anthropic's official product. Its README advertises disabling external controls; do not import its code, credential/config compatibility claims, hooks or permission-bypass behavior. Megan retains its own auth, credentials, allowlists and approvals. |

## Implemented in this change

- Added one bounded specialist registry: strategist, researcher, developer, knowledge curator, visual analyst, voice specialist and desktop operator.
- Plans assign specialists from task title, tool and model profile, or accept a known specialist ID.
- A specialist without an explicit model profile receives its registered profile; explicit valid profile choices remain authoritative.
- Specialist instructions and bounded recent-step context are included in model execution prompts.
- The orchestrator emits an agent_specialist event and stores the specialist ID in existing JSON step records. No database migration is required.
- A result evaluator rejects empty objects and explicit failed outputs before the existing one-repair loop. Repaired tool actions still pass through the same approval gate.
- Specialist roles are prompts and routing metadata, not permission grants. Tool allowlists, connected-account ownership, desktop scopes and approvals remain the execution authority.

## Private knowledge implementation in this branch

- Added a Knowledge Library workspace and authenticated source/search/delete endpoints.
- Uses Workers AI BGE-base embeddings, pgvector cosine search, PostgreSQL full-text candidate retrieval, BM25 ranking and reciprocal-rank fusion.
- Normal chat turns best-effort retrieve relevant private excerpts; the system prompt treats them as untrusted evidence and requires source-span citations.
- Supports text-based sources only; PDF and Office parsing and connected-drive ingestion remain future work.
- Adds an additive Supabase migration with per-user RLS and 70 MiB quota accounting. The migration is not applied to production by this branch.

## Deliberately not added

- No Python, Go, Docker, GPU model server, second agent runtime or external scheduler.
- No unlicensed repository code, model weights or datasets copied into Megan.
- No autonomous parallel swarm yet. Parallel work requires isolated context, per-branch budgets, independent approvals, deterministic merge rules and durable cancellation.
- No Promptflow dependency because its announced retirement makes it unsuitable as a new production dependency.
- No execution of untrusted skills, web pages, MCP descriptions or model-generated shell commands.

## Next engineering increments

1. <strong>Hybrid private RAG — implemented in this branch:</strong> authenticated text ingestion, owner-scoped embeddings and lexical indexes, BM25/vector fusion, source offsets, RLS, quota accounting and deletion cleanup. See docs/private-knowledge.md.
2. Audio task adapters: expose transcription, speech output and optional sound understanding as capability contracts. Reuse browser audio first; add a service only when a connected provider is available and licence/latency are acceptable.
3. Visual tool contracts: add OCR, image caption, chart extraction and visual comparison only behind real provider/tool capability checks. Keep GPT4Tools as a design reference, not a bundled model.
4. Evaluation harness: deterministic tests for tool selection, source grounding, argument validity, approval classification, repair and completion evidence. Track latency/failures without logging secrets or private content.
5. Bounded delegation: add parallel specialists only after resource limits, cancellation, idempotency, provenance and approval ownership are implemented and tested.

## Production status

Code-branch change only. No Supabase schema, Cloudflare production, model credentials, Defender settings or enrolled Windows companion changes. Run the full Node suite and production build before review; keep the feature behind the existing authenticated agent-run endpoint until the Windows companion security review is cleared.
