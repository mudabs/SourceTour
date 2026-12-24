# Release checklist

How to check one SourceTour release: the same commit passed CI, is deployed on Vercel, and works for a visitor. Tagging and publishing are separate steps that come after it.

Vercel deploys every push to `main`, also when CI fails. So the candidate is the newest commit on `main`: do not merge anything until the record is finished, or start again with the new commit.

## Steps

1. **Pick the candidate** and note its full SHA:

   ```bash
   git fetch origin && git rev-parse origin/main
   ```

2. **Build it from a clean checkout**, with Node 22 (`engines.node`) and Bun 1.3.14:

   ```bash
   git clone https://github.com/mudabs/SourceTour.git release-check && cd release-check
   git checkout --detach <SHA>
   bun ci
   bun run build
   git status --short   # prints nothing
   ```

   CI does the same on Linux and also runs lint, types, formatting, Knip, the audit, the tests and the container build. Its run is the evidence for those.

3. **Run the smoke test** against the public address, once CI has finished:

   ```bash
   bun run release:smoke https://sourcetour.vercel.app <SHA>
   ```

   It checks that the SHA is the newest on `main`, that its CI run and Vercel deployment succeeded, `/api/healthz`, and the stored `ollama/ollama` map as a page and as Markdown. It only reads, and uses no model quota. It exits 1 when a check fails.

4. **Confirm what the address serves.** In Vercel, open the project's current production deployment and compare its commit and id with the smoke test's. The test cannot see a deployment that was promoted or rolled back by hand.

5. **Look at the map.** In a private browser window, open <https://sourcetour.vercel.app/ollama/ollama>. The map must draw. Click a component: the panel above the map explains it, and **Open the code** there must open its file in `ollama/ollama` on GitHub. Do not use a repository without a stored map, which could start a generation. Then click the three cards on the home page: each must open a finished map, tour or class diagram, not a button to make one. Press nothing on those pages.

6. **Write the record** in `docs/releases/<date>-<short SHA>.md`, from the template below.

## Result

Give each check one result:

- **Pass:** seen to work for this SHA.
- **Fail:** it was run and did not work. Say what happened.
- **Blocked:** it could not be run or confirmed. Say what is missing.

The release is **verified** only when every check passes. With any failure it is **failed**, and otherwise with anything blocked it is **blocked**. Write the failed or blocked check down before trying again; a fix is a new commit, so it needs a new record.

## Record template

```markdown
# Release check: <short SHA>

| Item              | Value                         |
| ----------------- | ----------------------------- |
| Result            | Verified, failed or blocked   |
| Commit            | <full SHA>                    |
| CI run            | <URL>                         |
| Vercel deployment | <id>                          |
| Public address    | https://sourcetour.vercel.app |
| Date              | <YYYY-MM-DD>                  |

| Check                          | Result | Detail                          |
| ------------------------------ | ------ | ------------------------------- |
| Clean build                    |        | <system, Node and Bun versions> |
| <the smoke test's rows>        |        |                                 |
| Address serves this deployment |        |                                 |
| Map draws in a private window  |        |                                 |
| Component link opens its file  |        |                                 |

## Known limitations

- <what this release does not do, or what was not checked>
```
