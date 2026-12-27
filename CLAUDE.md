# SourceTour (web)

A fork of GitDiagram (MIT, Copyright (c) 2024 Ahmed Khaleel); keep his notice in `LICENSE`.

- Next.js app router, React, TypeScript, Tailwind, Bun. Path alias `~` is `src/`.
- `bun run dev` (localhost:3000), `bun run test` (vitest), `bun run check` (lint + typecheck), `bun run build`.
- Branding and links come from `src/lib/site.ts`; the look comes from the tokens and `neo-*` classes in `src/styles/globals.css`.
- Upstream deployment workflows live in `.github/workflows-disabled/`.
- Secrets live in `.env`, never in the repository.

## How we work

### Branches

- SourceTour 2.0 is built on `canvas`. Start each issue on a new branch from the
  latest `origin/canvas`, and open its pull request into `canvas`.
- Never push directly to `canvas` or `main`. `main` is the live site: Vercel
  deploys every push to it. Merge `canvas` into `main` only when the owner
  explicitly approves the release.
- Pass `-R mudabs/SourceTour` to `gh`. This is a fork, so `gh` can pick the
  upstream repository.

### Issues and pull requests

- The issue sets the scope. Ask before going beyond it.
- One pull request per issue. Use `Refs #N` for pull requests into `canvas`, and
  `Closes #N` for pull requests into `main`.
- Keep an issue open until its pull request is merged. Close an epic only after
  its combined work has been reviewed.
- Do not add AI attribution or co-author lines to commits or pull requests.

### Ask the owner first

- Pushing, opening or merging a pull request, and publishing a release
- Any paid generation: give the estimated cost first
- Changes to Vercel, GitHub settings, branch protection or live data
- Commenting on GitHub, except factual progress on SourceTour 2.0 issues

### Safety

- `.env` points at live storage. Never print or commit it, and never write test
  data there. Use a local or fake store in tests.
- Never run code from a repository being analysed.
- Keep private repository names, content and tokens out of issues, pull
  requests, screenshots and test data.

### Quality

- Make the smallest complete change. Add tests for new behaviour, and a test
  that fails without the fix for every bug.
- The Canvas prototype wins over the written brief, unless it breaks function or
  accessibility.
- Diagrams show only what the source supports. Say "source-cited", not "proven".
- Selection, zoom and tour highlights never appear in exported files.
- Report what was not tested, and check the pull request's real GitHub results.

### Workers and reviewers

- For a real issue, use the `worker` agent to build and the `reviewer` agent to
  check. Do small fixes directly.
- Give the reviewer the issue, folder, branch and base, not the worker's
  reasoning.
- Check findings before sending them back. After two rounds without approval,
  ask the owner.
- Run workers at the same time only when their issues touch different files.
