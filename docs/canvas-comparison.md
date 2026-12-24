# Canvas comparison

How to draw the same screens every time and compare them with the SourceTour 2.0 design (Canvas). It uses the app's own pages and renderer with invented records. Nothing is stored, generated or paid for, and no keys are needed.

## Run it

You need `bun install` and Google Chrome. Set `CHROME_PATH` if Chrome is not in its usual place. Stop any other `next dev` in this checkout first.

```bash
bun run canvas:states
```

It takes about two minutes and writes to `tmp/canvas-states/` (ignored by git):

- `index.html`: every state side by side. Open it in a browser.
- `<state>.png`: the app.
- `<state>.layout.png`: the app with the diagram hidden.
- `hashes.txt`: one line per state. Two runs of the same code on the same computer give the same file. Fonts are drawn differently on other systems, so do not compare hashes between computers.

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

| State             | Size       | Theme | Design PNG         | In the app                               | Prototype controls           |
| ----------------- | ---------- | ----- | ------------------ | ---------------------------------------- | ---------------------------- |
| `home`            | 1024 × 710 | dark  | `02-home`          | `/`                                      | `home`                       |
| `home-light`      | 1024 × 710 | light | `04-home-light`    | `/`                                      | `home`                       |
| `home-phone`      | 390 × 735  | dark  | `14-home-phone`    | `/`                                      | `home`                       |
| `map`             | 1024 × 761 | dark  | `01-workspace`     | Public repository                        | None: the sidebar is open    |
| `map-light`       | 1024 × 761 | light | `03-light`         | Public repository                        | None                         |
| `map-tablet`      | 736 × 755  | dark  | `05-tablet`        | Public repository                        | None: the sidebar is open    |
| `map-phone`       | 390 × 650  | dark  | `08-phone`         | Public repository                        | None                         |
| `drawer-phone`    | 390 × 780  | dark  | `07-picker`        | Public repository                        | `toggle`                     |
| `selected`        | 1024 × 761 | dark  | `12-source`        | Click the Basket part                    | `select-diagram_hook`        |
| `selected-tablet` | 736 × 755  | dark  | None               | Click the Basket part                    | `select-diagram_hook`        |
| `selected-phone`  | 390 × 780  | dark  | None               | Click the Basket part                    | `select-diagram_hook`        |
| `tour`            | 1024 × 761 | dark  | `13-tour`          | Start the tour, Next                     | `tour`, `next`               |
| `tour-tablet`     | 736 × 755  | dark  | None               | Start the tour, Next                     | `tour`, `next`               |
| `tour-phone`      | 390 × 775  | dark  | `15-phone-tour`    | Start the tour, Next                     | `tour`, `next`               |
| `classes`         | 1024 × 761 | dark  | `21-classes`       | Class diagram, 20 types                  | `type-class`                 |
| `classes-light`   | 1024 × 761 | light | `28-classes-light` | Class diagram, 20 types                  | `type-class`                 |
| `sequence`        | 1024 × 761 | dark  | `25-sequence`      | Sequence, 4 messages                     | `type-sequence`              |
| `message`         | 1024 × 761 | dark  | `30-message`       | Sequence, message 2                      | `type-sequence`, `select-m2` |
| `stale`           | 1024 × 761 | dark  | None               | File dependencies made from an older map | None                         |
| `unavailable`     | 1024 × 761 | dark  | None               | Entity relationships                     | None                         |
| `failure`         | 1024 × 761 | dark  | None               | A repository whose generation fails      | None                         |
| `private`         | 1024 × 761 | dark  | None               | An invented private repository           | None                         |

Each state waits for its content, then for the fonts, then until two pictures in a row are identical.

## Review a change

1. On the base branch, run with `--out tmp/before`. On your branch, run with `--out tmp/after`.
2. Compare the two `hashes.txt` files. A changed line is a changed picture. If only the first hash changed, the difference is inside the diagram.
3. Compare the changed states with the design. Judge the page around the diagram from `.layout.png`: header, sidebar, panels, spacing, type and color. The diagram's text and layout come from invented records, so they never match the design PNG. Check only that Mermaid's own look is unchanged.
4. In the pull request, attach the pictures that matter and give a reason for each difference from the design.

**By hand:** `bun run canvas:states --show tour` opens one state in Chrome. Open `Canvas.html` in another window at the same size and click the prototype controls listed above. Without Chrome, compare against the design PNGs in any browser at the listed size.

## Known gaps

Recorded on 2026-12-23 at the `canvas` commit `7bbdf19`, before any of these pictures counts as accepted. The issue that closes a gap should remove its row.

| Area                     | Design                                             | App today                                                                                                          |
| ------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Home                     | Three example cards below the entry form           | Rows of example and recent repositories below the entry form                                                       |
| Diagram list             | Grouped sidebar at 1024 and 736 px, open or folded | Rows of buttons above the diagram                                                                                  |
| Phone diagram list       | Drawer                                             | Full-width buttons that push the diagram off the first screen. `drawer-phone` shows this                           |
| Workspace                | Diagram fills the screen under the header          | Page scrolls: toolbar, buttons, story card, then the diagram                                                       |
| Diagram controls         | Zoom, Fit map and Focus always at the bottom       | Zoom has to be switched on. No Focus                                                                               |
| Title and section picker | Diagram name, counts and a section menu            | None                                                                                                               |
| Selected part            | Outlined, with a panel at the bottom               | The others are dimmed, with a panel above the diagram. The page scrolls to the panel, so the header is out of view |
| Tour                     | Panel at the bottom, End tour in the header        | Step inside the story card. The part it describes can be off screen                                                |
| Sequence message         | Numbered buttons and a highlighted message         | A list under the diagram. The message is not highlighted                                                           |
| Header                   | Index and Take tour                                | Menu. Index and Take tour are not built                                                                            |

## Why the records cannot reach the live site

- They are in `scripts/canvas-states/`. Nothing in `src` imports that folder, which a test checks, so no build contains them.
- The app has no test mode. The script's own browser answers the API requests; the app it runs does not know.
- A request without an invented answer is refused and fails the run. Requests to other sites are refused too.
- The script only drives an app it started itself on `localhost`, with every setting from `.env.example` and your `.env` files blank.
