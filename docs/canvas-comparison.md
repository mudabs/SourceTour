# Canvas comparison

How to draw the same screens every time and compare them with the SourceTour 2.0 design (Canvas). It uses the app's own pages and renderer with invented records. Nothing is stored, generated or paid for, and no keys are needed.

## Run it

You need `bun install` and Google Chrome. Set `CHROME_PATH` if Chrome is not in its usual place. Stop any other `next dev` in this checkout first.

```bash
bun run canvas:states
```

It takes about three minutes and writes to `tmp/canvas-states/` (ignored by git):

- `index.html`: every state side by side. Open it in a browser.
- `<state>.png`: the app.
- `<state>.layout.png`: the app with the diagram hidden.
- `hashes.txt`: one line per state. Two runs of the same code on the same computer give the same file. (Two light states have been seen to differ between runs by one shade in some 160 pixels around the buttons beside the title, which changes a hash but nothing you can see.) Fonts are drawn differently on other systems, so do not compare hashes between computers.

| Option                           | Effect                                                        |
| -------------------------------- | ------------------------------------------------------------- |
| `--canvas <path to Canvas.html>` | Also captures the prototype in the same state, size and theme |
| `--only <pattern>`               | Only the states whose name matches, such as `--only "tour"`   |
| `--show <state>`                 | Opens a Chrome window in that state, to look around by hand   |
| `--out <folder>`                 | Writes somewhere else, for a before and an after              |
| `--port <number>`                | Uses another port than 3210                                   |

`Canvas.html` and the design PNGs are in the download linked from [issue 45](https://github.com/mudabs/SourceTour/issues/45). Keep them, and every capture, out of the repository.

If a run was killed and the next one says the port is in use, stop the leftover `next dev` on port 3210, or pass `--port`.

## States

The public repository is `/canvas-sample/atlas`, the private one `/canvas-sample/vault` and the failing one `/canvas-sample/broken`. All three are invented and open only inside the script's browser. All sizes are CSS pixels at device pixel ratio 1. "Prototype controls" are the `data-c` values to click in `Canvas.html`, in order.

| State              | Size       | Theme | Design PNG           | In the app                               | Prototype controls                     |
| ------------------ | ---------- | ----- | -------------------- | ---------------------------------------- | -------------------------------------- |
| `home`             | 1024 × 710 | dark  | `02-home`            | `/`                                      | `home`                                 |
| `home-light`       | 1024 × 710 | light | `04-home-light`      | `/`                                      | `home`                                 |
| `home-phone`       | 390 × 735  | dark  | `14-home-phone`      | `/`                                      | `home`                                 |
| `map`              | 1024 × 761 | dark  | `01-workspace`       | Public repository                        | None: the sidebar is open              |
| `map-light`        | 1024 × 761 | light | `03-light`           | Public repository                        | None                                   |
| `map-tablet`       | 736 × 755  | dark  | `05-tablet`          | Public repository                        | None: the sidebar is open              |
| `rail`             | 1024 × 722 | dark  | `06-rail`            | Collapse diagrams                        | `toggle`                               |
| `map-phone`        | 390 × 650  | dark  | `08-phone`           | Public repository                        | None                                   |
| `drawer-phone`     | 390 × 780  | dark  | `07-picker`          | Show all diagrams                        | `toggle`                               |
| `chosen-phone`     | 390 × 780  | dark  | None                 | Show all diagrams, Class diagram         | `toggle`, `type-class`                 |
| `section`          | 1024 × 761 | dark  | None                 | Navigator, Order service                 | `navigator`, `jump-1`                  |
| `sections`         | 1024 × 761 | dark  | `09-sections`        | Navigator, Order service, still open     | `navigator`                            |
| `sections-tablet`  | 736 × 755  | light | None                 | Navigator, Order service, still open     | `navigator`                            |
| `sections-phone`   | 390 × 780  | dark  | None                 | Navigator, Order service, opened again   | `navigator`                            |
| `fit`              | 1024 × 761 | dark  | `10-fit`             | Fit map                                  | `fit`                                  |
| `containers`       | 1024 × 761 | dark  | `17-containers`      | C4 containers                            | `type-containers`                      |
| `selected`         | 1024 × 761 | dark  | `12-source`          | Click the Basket part                    | `select-diagram_hook`                  |
| `selected-tablet`  | 736 × 755  | dark  | None                 | Click the Basket part                    | `select-diagram_hook`                  |
| `selected-phone`   | 390 × 780  | dark  | None                 | Click the Basket part                    | `select-diagram_hook`                  |
| `selected-private` | 1024 × 761 | light | None                 | The same part of the private repository  | None                                   |
| `index`            | 1024 × 761 | dark  | `11-index`           | Index                                    | `index`                                |
| `index-phone`      | 390 × 780  | dark  | None                 | Index                                    | `index`                                |
| `tour`             | 1024 × 761 | dark  | `13-tour`            | Take tour, Next                          | `tour`, `next`                         |
| `tour-tablet`      | 736 × 755  | dark  | None                 | Take tour, Next                          | `tour`, `next`                         |
| `tour-phone`       | 390 × 775  | dark  | `15-phone-tour`      | Take tour, Next                          | `tour`, `next`                         |
| `tour-parts-phone` | 390 × 775  | dark  | None                 | Take tour, Next to step 4, about 2 parts | `tour`, `next`                         |
| `tour-missing`     | 1024 × 761 | light | None                 | Take tour, step 5: its part is not drawn | None                                   |
| `story`            | 1024 × 761 | dark  | None                 | Story                                    | None                                   |
| `export`           | 1024 × 761 | dark  | None                 | The Export menu of the map               | None                                   |
| `export-phone`     | 390 × 780  | dark  | None                 | The Export menu of the Sequence          | None                                   |
| `classes`          | 1024 × 761 | dark  | `21-classes`         | Class diagram, 20 types                  | `type-class`                           |
| `classes-light`    | 1024 × 761 | light | `28-classes-light`   | Class diagram, 20 types                  | `type-class`                           |
| `type`             | 1024 × 761 | dark  | None                 | Class diagram, click the Order type      | `type-class`, `select-c0`              |
| `entities-tablet`  | 736 × 755  | light | `29-tablet-entities` | Entity relationships, not made yet       | `type-erd`                             |
| `sequence`         | 1024 × 761 | dark  | `25-sequence`        | Sequence, 4 messages                     | `type-sequence`                        |
| `message`          | 1024 × 761 | dark  | `30-message`         | Sequence, message 2                      | `type-sequence`, `select-m2`           |
| `message-phone`    | 390 × 780  | dark  | None                 | Sequence, message 2                      | `toggle`, `type-sequence`, `select-m2` |
| `stale`            | 1024 × 761 | dark  | None                 | File dependencies made from an older map | None                                   |
| `unavailable`      | 1024 × 761 | dark  | None                 | Entity relationships                     | None                                   |
| `missing`          | 1024 × 761 | dark  | None                 | Activity, not made yet                   | None                                   |
| `making`           | 1024 × 761 | dark  | None                 | Activity, being made                     | None                                   |
| `remaking`         | 1024 × 761 | dark  | None                 | File dependencies, being made again      | None                                   |
| `remaking-phone`   | 390 × 780  | dark  | None                 | File dependencies, being made again      | None                                   |
| `needs-story`      | 1024 × 761 | dark  | None                 | Use cases, the map has no story          | None                                   |
| `making-story`     | 1024 × 761 | dark  | None                 | Use cases, the story being written       | None                                   |
| `stopped`          | 1024 × 761 | dark  | None                 | Activity, stopped                        | None                                   |
| `make-failed`      | 1024 × 761 | light | None                 | Deployment could not be made             | None                                   |
| `failure`          | 1024 × 761 | dark  | None                 | A repository whose generation fails      | None                                   |
| `private`          | 1024 × 761 | dark  | None                 | An invented private repository           | None                                   |

A state that shows a run in progress gets an answer that never comes, and its clock is hidden.

Each state waits for its content, then for the fonts, then until two pictures in a row are identical.

## Review a change

1. On the base branch, run with `--out tmp/before`. On your branch, run with `--out tmp/after`.
2. Compare the two `hashes.txt` files. A changed line is a changed picture. If only the first hash changed, the difference is inside the diagram.
3. Compare the changed states with the design. Judge the page around the diagram from `.layout.png`: header, sidebar, panels, spacing, type and color. The diagram's text and layout come from invented records, so they never match the design PNG. Check only that Mermaid's own look is unchanged.
4. In the pull request, attach the pictures that matter and give a reason for each difference from the design.

**By hand:** `bun run canvas:states --show tour` opens one state in Chrome. Open `Canvas.html` in another window at the same size and click the prototype controls listed above. Without Chrome, compare against the design PNGs in any browser at the listed size.

## Known gaps

Recorded on 2026-12-23 at the `canvas` commit `7bbdf19` and updated with the workspace shell (#57), the grouped sidebar (#58), the phone drawer (#59), the states of a diagram type (#60), the map navigator (#61), the index and selected parts (#62), the guided tour (#63) and the actions of the shown type (#64). The issue that closes a gap should remove its row.

| Area           | Design                          | App today                                                                                                                                                                 |
| -------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Section picker | A menu beside the title         | Under the buttons beside the title, over the drawing                                                                                                                      |
| Title          | Counts for every type           | Counts for the architecture map only                                                                                                                                      |
| Header         | Index and Take tour             | Also Menu. Take tour is there only on the architecture map, once it has a story                                                                                           |
| Actions        | None beside the title           | Story or Details, Info, Export, Regenerate, and Video where it is on. Regenerate remakes the architecture map, also from another type once that is drawn                  |
| Index          | For all types, without a filter | Has a filter. Missing for the five types that store no parts: C4 containers, Deployment, Folder map, File dependencies and Data flow. Their boxes link to files as before |

## Why the records cannot reach the live site

- They are in `scripts/canvas-states/`. Nothing in `src` imports that folder, which a test checks, so no build contains them.
- The app has no test mode. The script's own browser answers the API requests; the app it runs does not know.
- A request without an invented answer is refused and fails the run. Requests to other sites are refused too.
- The script only drives an app it started itself on `localhost`, with every setting from `.env.example` and your `.env` files blank.
