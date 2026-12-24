# SourceTour

Turn a GitHub repository into an interactive architecture diagram. Paste a repository URL; SourceTour reads its file tree, README and sampled source, and draws the main parts and how they connect. Click a part to open its code.

SourceTour is based on [GitDiagram](https://github.com/ahmedkhaleel2004/gitdiagram) by Ahmed Khaleel, used under the MIT License. See [LICENSE](LICENSE).

It continues an earlier project of mine (a deterministic, evidence-first documentation tool), whose code, issues and history are now at [mudabs/RepoDocs-Plan](https://github.com/mudabs/RepoDocs-Plan).

## Features

- **Architecture diagrams** of public repositories, with an explanation of the system.
- **Twelve more diagram types**, each made when you ask for it (see [Diagram types](#diagram-types)).
- **Jump to the code**: each component links to its file or directory.
- **Private repositories** with your own GitHub token.
- **Export** as PNG or Mermaid source.
- Optional explainer videos and an MCP server for AI agents (off until configured).

## Diagram types

The architecture map is made first, with AI. The other types are made on request from the page of a repository that has a map, then stored. A type whose inputs a repository lacks says it is not available.

| Type                 | Drawn from                                               | AI                                                      |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| Folder map           | The file tree                                            | No                                                      |
| File dependencies    | Import lines in the files SourceTour read                | No                                                      |
| C4 containers        | The architecture map                                     | No further use                                          |
| Deployment           | Deployment files, such as Docker Compose, Workers and CI | No                                                      |
| Entity relationships | Prisma schemas and SQL; ORM model files                  | Only for ORM model files                                |
| Class diagram        | Type and model files, and the files the map cites        | Only for languages other than TypeScript and JavaScript |
| State machine        | XState machines; otherwise enums, reducers and stores    | Only without XState machines                            |
| C4 context           | README, manifests, source and deployment files           | Yes                                                     |
| Data flow            | The map's connections and the files they cite            | Yes                                                     |
| Sequence             | The map's story and the files the map cites              | Yes                                                     |
| Activity             | The map and the files it cites                           | Yes                                                     |
| Use cases            | README, routes, pages and commands                       | Yes                                                     |

To link straight to a view, add `#tour`, `#map` or a type's id to the page address, such as `/ollama/ollama#tour` or `/mudabs/proctor#class`. The ids are in `src/features/diagram/kinds.ts`. A link only opens what is stored. It never starts a generation: if nothing is stored, the page says so and offers a button.

What to know when reading them:

- Repository code is read, never run.
- AI is asked to cite a file for each part it writes. Depending on the type, a part without a valid citation is left out, or drawn dashed and marked. A citation shows which file the AI pointed to, not that the file supports the claim.
- Each type reads and draws a limited number of files and parts. The class diagram, for example, reads at most 25 files, those that look like type or model files and then source files the map cites, and draws at most 20 types.
- A diagram belongs to the map it was made from. After the map is regenerated, it is marked out of date.

How they are made and stored is described in [docs/architecture.md](docs/architecture.md).

## Run locally

Requires [Bun](https://bun.sh/) 1.3.14+, Node.js 22 or 24, an OpenAI API key, Cloudflare R2 and Upstash Redis. See the [setup guide](docs/dev-setup.md).

```bash
bun install
cp .env.example .env   # fill in the keys; never commit .env
bun run dev            # http://localhost:3000
```

SourceTour settings in `.env`:

- `NEXT_PUBLIC_SITE_URL`: where the site is served (default `http://localhost:3000`).
- `NEXT_PUBLIC_GITHUB_REPO_URL`: the source repository linked from the header.
- `NEXT_PUBLIC_CONTACT_EMAIL`: the address shown on the support, privacy and terms pages.

## Before going public

- Write your own terms and privacy policy (`src/app/terms`, `src/app/privacy`); the current text is inherited.
- Review the inherited long-form pages (compare, guides, reports), which describe GitDiagram.
- Upstream deployment workflows are kept in `.github/workflows-disabled/` and do not run. CI (`.github/workflows/ci.yml`) runs on every push and pull request.
