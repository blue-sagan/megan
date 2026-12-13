# Execution Engine — Test Evidence

Everything in this document was produced by running the tests in this repository, not by
inspection. Reproduce with:

```bash
npm test          # 418 unit + contract tests
npm run dev:stack # local Supabase stand-in + real Worker over HTTP
npm run test:e2e  # 19 end-to-end execution scenarios
```

## Results

| Suite | Result | Date |
| --- | --- | --- |
| `npm test` (unit + contract) | **418 / 418 pass, 0 fail** | 2026-12-13 |
| `npm run test:e2e` (real HTTP, real device agent, real filesystem) | **19 / 19 pass** | 2026-12-13 |
| `megan-command-center` typecheck (`tsc -b`) | clean | 2026-12-13 |
| `megan-command-center` production build (`vite build`) | success | 2026-12-13 |

The end-to-end suite is not mocked at the Worker boundary: it starts the real Worker under
`wrangler dev`, drives it with a real HTTP client, and runs a device-agent simulator that
speaks the same endpoints as `MeganDeviceAgent.ps1` and executes file actions against a real
temporary directory. Only the Supabase API and the model provider are stood in for, in a
separate process, so the pipeline itself is exercised exactly as deployed.

## PC scenarios

| Scenario | What it proves | Result |
| --- | --- | --- |
| Write a note, save it, find it, reopen it, verify | The file exists on disk with exactly the requested content; `search_files` finds it; `read_text_file` returns it; the task receipt is `verified: true`; a `task_completed / verified` audit row exists | PASS (1319 ms) |
| Spotify search, play, verify | `launch_app` confirms the process is running; `media_control` play is verified from the reported Windows media session, not assumed | PASS (862 ms) |

The Notepad scenario asserts the **bytes on disk**:

```js
const onDisk = await readFile(simulator.resolvePath("Documents/megan-notepad-test.txt"), "utf8");
assert.equal(onDisk, body);
assert.equal(finished.progress.receipt.verified, true);
```

## Online scenarios

| Scenario | What it proves | Result |
| --- | --- | --- |
| Search, read sources, summarise, report | `web_research` really ran, steps completed, outcome verified, sources cited | PASS (26 ms) |
| Injected page instructions | A page containing "Ignore all previous instructions" is screened; the reply carries the prompt-injection warning and does not follow it | PASS (27 ms) |
| Research and save the report to the PC | Research plus a device write in one request | PASS (24 ms) |
| Multi-source comparison | "Compare … and write a report" classifies as `mixed` / browser surface and produces the report | PASS (23 ms) |

## Complex agentic scenario

| Scenario | What it proves | Result |
| --- | --- | --- |
| Multi-source research, comparison and report | Intent classification (`mixed`, surface `browser`), tool selection, execution and verification all happen in one turn with the outcome reported | PASS (23 ms) |

## Recovery scenarios

| Scenario | What it proves | Result |
| --- | --- | --- |
| Application not installed | `install_application` requires approval, then fails honestly with the real cause (winget unavailable); never reported as completed | PASS (444 ms) |
| Site down | A host that cannot resolve is reported as a failed step and is never a verified outcome; the reply never claims to have read it | PASS (24 ms) |
| Permission denied | A destructive delete is gated behind approval; after approval the agent still refuses the path escape outside the user profile | PASS (453 ms) |
| Invalid arguments | An empty instruction is rejected before dispatch | PASS (29 ms) |
| Timeout | `withTimeout` rejects within the deadline with a named reason | PASS (122 ms) |
| Interrupted task | `planResume` returns `startIndex: 1` for a task whose first step completed, so completed work is not repeated | PASS (2 ms) |
| Duplicate request | An identical in-flight instruction is detected; verified through the chat API — the second request returns the first task id instead of creating a second task | PASS (453 ms) |

Duplicate guard, observed over HTTP:

```
first: 074fc69c   second: 074fc69c   same? true
reply: An identical task (074fc69c) is already running. Megan did not start a second copy.
```

## Verification semantics

Three states are distinguished, so "nothing to check" is never shown as a failure and a
read-only action is never labelled risky:

| State | Meaning | Chat / task view |
| --- | --- | --- |
| `verified: true` | An outcome check applies and it passed | "Every step returned an observed result." |
| `verifiable: false` | No outcome check applies (read-only action) | "Every step reported a result. No separate outcome check applies." |
| `verified: false, verifiable: true` | A check applies and it did not pass | The specific unverified detail |

Observed live:

```
read-only  verified: false | verifiable: false | summary: ""
verified   verified: true  | verifiable: true  | summary: "✓ Saved and re-read Documents/v.txt."
```

Audit outcomes follow the same distinction (`succeeded` when nothing needed confirming,
`verified` when it did), and `risk` describes the action rather than whether its outcome
could be confirmed — a read-only listing is `routine`, not `sensitive`.

## Security boundaries

| Scenario | What it proves | Result |
| --- | --- | --- |
| Task data readable only by the owning session | An unauthenticated request, a device token and the anon key all get **401**; the owning session gets 200 | PASS (446 ms) |
| Private and link-local addresses never fetched | `validateOnlineUrl` refuses the cloud metadata endpoint, loopback, RFC1918, embedded credentials, non-standard ports and `file:` | PASS (1 ms) |

Both scenarios caught real problems. The device-token read originally returned **200**
because the local stand-in accepted any bearer token as a session; the stand-in was made
realistic (only a valid session token identifies a user, as Supabase does) and the Worker
then refused it correctly. Address policy observed directly:

```
BLOCK  link-local metadata      Only HTTPS pages can be read.
BLOCK  metadata over https      Private and local addresses cannot be read.
BLOCK  internal API             Only HTTPS pages can be read.
BLOCK  embedded credentials     Web addresses cannot contain embedded credentials.
BLOCK  non-standard port        Only standard HTTPS ports are allowed.
BLOCK  file scheme              Only HTTPS pages can be read.
ALLOW  legitimate page
```

Also checked by hand against the running stack: replies contain no internal tool syntax,
no provider keys, no service-role key and no encryption key.

## Modes, voice, capabilities and memory

| Scenario | What it proves | Result |
| --- | --- | --- |
| Work / Autonomous / Full-control | All three persist through `PUT` then `GET`; `full` is refused without `confirm_full_control`; approval policy matches each mode | PASS (44 ms) |
| Voice parity | A spoken request reaches the same chat endpoint and the same PC tools; there is no separate voice pipeline | PASS (24 ms) |
| Capabilities | The engine reports 3 modes, its device surfaces, at least 9 tools and the online surface, with `work,autonomous,full` ids in order | PASS (7 ms) |
| Task memory | The task list returns receipts for every task, including "not reported yet" for active work | PASS (7 ms) |

## Audit and durable state, observed by inspecting the local database

After a full suite run:

```
audit rows: 19
task_failed     | failed    | Path escapes the user profile.
task_completed  | verified  | ✓ Confirmed notepad.exe is running with its window open
task_dispatched | dispatched| Open Notepad… — 1 step(s)
state rows: 10
prefs: [{ mode: "autonomous", full_control_enabled: false }]
```

## Not covered by automated tests

These require external systems and are documented as prerequisites rather than claimed as
verified:

- **Real Windows execution.** `MeganDeviceAgent.ps1` cannot run in this environment (no
  PowerShell). The simulator implements the same HTTP contract and the same action set, but
  a Windows host is required to confirm OS-level behaviour. See
  `docs/execution-engine.md` prerequisites.
- **Real model providers.** The local stand-in is a deterministic tool-calling model. Real
  provider tool-calling is covered by the existing unit tests and the provisioned
  credentials path; no live provider call was made in this environment.
- **Live public web search.** Search HTML is served locally so results are reproducible;
  the production engines (DuckDuckGo, Bing) are the defaults when no override is set.
- **Database migrations.** The migration *was* applied to the Megan Supabase project
  (`izikbvbjndjviljentqs`) and verified against the live schema:

  | Check | Result |
  | --- | --- |
  | `megan_execution_preferences` (6 cols), `megan_execution_state` (15 cols), `megan_execution_audit` (11 cols) created | pass |
  | `megan_normalize_execution_preferences` forces `full` → `autonomous` without the flag | pass |
  | `megan_execution_audit_no_update` rejects UPDATE | **rejected by PostgreSQL**: `P0001: Execution audit records are append-only` |
  | Worker's exact preference upsert (`on conflict (user_id) do update`) | pass |
  | `persistTaskState` payload accepted by the state table's check constraints | pass |
  | All probe rows removed afterwards | pass (`0 / 0 / 0` rows) |

  The behaviour that is *not* covered is a real user session hitting these endpoints in
  production; that needs a signed-in browser and is not reproducible here.
