# Architecture

[← README](../README.md)

## Stack

- **Application:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS, and Radix UI
- **Generation API:** same-origin Next.js Route Handlers
- **Storage:** Cloudflare R2 for diagram artifacts
- **Coordination:** Upstash Redis for quota accounting, cancellation, locks, and short-lived failure state
- **AI:** OpenAI, OpenRouter or Meta through `AI_PROVIDER`
- **Analytics:** PostHog
- **Deployment:** Cloudflare Workers through OpenNext (four Workers from one build), with Cloudflare Containers for MP4 renders; an offline Railway/Docker recipe is retained for disaster recovery

There is no separate FastAPI implementation, Postgres database, or Neon runtime.

The same application also serves feature-flagged explainer videos (`/api/video/*`, the `/[username]/[repo]/video` watch page and the `/videos` gallery; Claude/GPT scripts and scenes, OpenRouter narration, MP4s rendered with headless Chromium and ffmpeg) and the operator dashboard at `/admin`, fed by a separate Cloudflare Worker for live presence (`workers/presence`). See the "Explainer videos" and "Operator dashboard" sections of [CLAUDE.md](../CLAUDE.md) for how they work.

## Production architecture

The Workers serve both the UI and the generation endpoints:

- `/api/generate/cost` estimates a run after bounded GitHub ingestion, same-origin and rate limited.
- `/api/generate/stream` streams Server-Sent Events for explanation and graph progress.
- `/api/generate/cancel` records authenticated, same-origin cancellation signals.
- `/api/diagram-state` reads and writes the persisted result contract.
- `/api/diagram-kind` makes or returns one diagram type other than the architecture map (`src/server/diagram-kinds`), with the same rate limits as the story.
- `/api/healthz` provides a lightweight deployment health check.

Long-running generation uses a 300-second route budget with a shorter application deadline so quota reconciliation and persistence still have time to finish. Requests use explicit upstream deadlines, retries, structured logs, heartbeats, and distributed cancellation rather than process-local state.

The default managed OpenAI pipeline uses one GPT-6 Luna request at low reasoning to produce a source-grounded graph and short streamed overview. The model returns a compact graph without redundant descriptions or type captions. Graphs are validated and compiled deterministically; additional Luna calls are reserved for structural repairs at medium reasoning or one recovery after an 18-second slow request. The slow connection is cancelled before its replacement starts; its unavailable partial usage is included as an estimated cost. Managed GPT-6 Luna and GPT-5.6 requests explicitly use Fast mode (`service_tier: "priority"`); estimates include its premium, and final costs use the model and tier actually served. User-supplied keys retain standard service and their configured model. Explicit model overrides and OpenRouter retain the two-stage pipeline. Output token estimates reserve quota but do not cap provider output.

The same Next.js application also builds into a minimal, non-root standalone Docker image: the render containers run it, and it could run on Railway. No Railway service, source connection, or Railway domain is kept live. The checked-in `Dockerfile` and `railway.json` are a cold recovery recipe that can recreate the full application later without reviving a second backend implementation. See [deployment-failover.md](deployment-failover.md).

## How generation works

1. GitDiagram fetches the repository's default branch, recursive tree, and README through the GitHub API. When GitHub returns a partial (truncated) tree for a very large repository, the listing is kept and top-level folders it left out are read one level deep, so big repositories still get a diagram; the model only sees a bounded excerpt of the tree either way. An oversized README is rejected before model work begins.
2. GitDiagram fetches bounded, integrity-checked source excerpts. Selection favors substantive runtime modules, distributes excerpts across long files, and preserves import bindings for sampled calls.
3. One managed Luna request streams a short architecture overview followed by a strict graph: groups, nodes, edges, shapes, labels, and repository paths. Explicit model overrides and user-supplied keys retain the separate explanation/graph flow.
4. The server validates identifiers, graph connectivity, limits, and every linked path against the actual repository. Invalid output is retried with focused feedback.
5. A deterministic compiler converts the validated AST to Mermaid with total text escaping and GitHub-only links.
6. The browser sanitizes the source, renders Mermaid with `securityLevel: "antiscript"` and `htmlLabels: false`, sanitizes the resulting SVG with DOMPurify, and enforces the GitHub-only link allowlist again. Mermaid's `strict` mode is not usable because it disables the `click` directives that make nodes link to GitHub, so the allowlist enforcement carries that weight.
7. Successful artifacts and terminal audit state are persisted so later visits can reopen the diagram without another model call.

Diagram types that need files the map's reader skips or ranks low (schemas and migrations, deployment config, type declarations, state code) use a separate reader, `src/server/generate/targeted-files.ts`. It picks files by path from the tree within a per-kind file and byte budget, before anything is fetched, never picks secrets, reads them with the same safeguards (no redirects, bounded size, blob hash check, no credentials sent to the CDN) and reports what it skipped. For the class diagram it also takes the source files the map cites, after the files that match and smallest first, with what the same budget has left; tests, samples and files named or placed as generated code are left out. It does not change what the map reads.

The full Mermaid parser remains in the test suite as a compiler contract test. It is deliberately not loaded into the production generation function, keeping the server bundle small without weakening diagram validation or browser safety.

## State

- **Successful public generations:** R2 object keyed by repository
- **Successful private generations:** separate R2 namespace derived with a server-side secret
- **Other diagram types:** one R2 object per repository and type at `kind/v1/<type>/` beside the map's own key, in the map's bucket and namespace. Each records the map's `generatedAt`, so a regenerated map marks it stale. A saved copy with a label Mermaid would read as a directive or comment counts as not made, so the page offers to make that one diagram again. A type whose inputs the repository lacks is reported as not available and is not stored. Besides its Mermaid source and summary, a record keeps the repository files each element comes from and, for types that have more to say (the entity-relationship diagram's tables), capped plain-text details per element, which the page shows when the element is selected in the diagram or in the list beside it. A type may read the map's story (the sequence diagram starts from its guided tour). Only a story made for the current map counts; without one the request stops before the rate limit, GitHub or the model, and the page offers to make or remake the story and then the type. A stored copy of the type is served without reading the story. The state machine diagram parses XState machines from their syntax tree (`xstate-parser.ts`, with `@babel/parser`; the code is never run) and counts what other code or files set instead of guessing it. Only when there is no such machine does one model call read a set of states from the enums, reducers and stores the state reader found, and each state and transition must cite a file sent to it that names it. The class diagram works the same way for each file the type reader found, by name or because the map cites it: TypeScript and JavaScript are parsed (`type-parser.ts`), and a name is tied to a declaration only through the same file, its import and re-exports, or a global declaration, never by name alone. Files in other languages go to one model call only when a line in them declares a type, those that declare the most first, up to 150,000 characters; each type, field and relation must cite a file sent to it that names it. It draws at most 20 types, the most referred to first, each with a type it relates to, and says how many it left out. Types without relations only fill places left over, and types that have only a name come last.
- **Complimentary quota and active cancellation tokens:** Upstash Redis
- **Terminal failures without a saved artifact:** short-lived Upstash state
- **Concurrent writes:** distributed lock plus newest-session-wins persistence
