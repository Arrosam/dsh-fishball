# Install page: images and a fuller description

Status: research and proposal only (2026-12-13). No source, catalog or npm change is made by this document.

The page in question is the install dialog the owner sees in DSH for the community entry
`dsh-fishball` ("Install dsh-fishball?", Arrosam, v1.0.0-alpha.1, 1.3k downloads, 6 stars, 2026-11-27,
chip "AGI Architecture Exploration", "What it does: 1 found, 1 less common among scanned plugins",
"Install command", footer "Community third-party plugin. Build scripts do not run by default.").

## 1. Where the dialog comes from

### 1.1 The dialog is the **dshmarket** plugin, not DSH's built-in Discover

- Installed copy: `~/.dsh/profiles/web/node_modules/dshmarket` (npm `dshmarket` 1.84.1,
  repo [dsh-market/dsh-market](https://github.com/dsh-market/dsh-market)).
- Strings: `client/client.js` has `capabilityTitle: "What it does"`,
  `capabilityCountUncommon: "{0} found, {1} less common among scanned plugins"` (around byte 56 400),
  `confirmWarn: "Community third-party plugin. Build scripts do not run by default."` and
  `cmdDetails: "Install command"`.
- Dialog component: `client/client.js` lines 23206-23365 (the `confirming !== null && Modal` block).
  In order it renders:
  | Dialog part | Source field | Line |
  | --- | --- | --- |
  | Title "Install <name>?" | catalog `name` (`pluginName(name, npm)`) | 23211 |
  | Avatar tile (16 px circle) | catalog `icon`, else the owner's GitHub avatar (`OwnerAvatar`, 8582-8622) | 23231-23236 |
  | Owner, version, downloads, stars, date | catalog `owner`, `version`, `downloads`, `stars`, `added` | 23237-23258 |
  | Category chip | catalog `category` (`agi` = "AGI Architecture Exploration") | 23272-23275 |
  | Description paragraph | catalog `description[lang]` else `description.en`, plain text in one `<p>` | 23278-23284 |
  | **Screenshot strip** | `ScreenshotStrip` (8631-8660): catalog `screenshots`, else images scraped from the README | 23285-23288 |
  | "What it does" | catalog `capabilities` / `capabilityRedLines` (the catalog's static scan of the npm tarball) | 23291 |
  | Install command | catalog `install` | 23293-23317 |
  | Footer | fixed string `confirmWarn` | 23362-23365 |
- The README itself is **never rendered** in this dialog. It is used only (a) as a link
  (`repoUrl + "#readme"`, line 22105) and (b) as the fallback source of screenshots (section 2).

### 1.2 The data is the public awesome-dsh-plugin catalog, built nightly

- dshmarket reads `https://awesome-dsh-plugin.com/plugins.json` (`lib/regions.js:84`, used at 107/127;
  China routes read the npm mirror package `dsh-plugin-catalog`, line 101). The server keeps a catalog
  snapshot for 10 minutes (`lib/routes.js:78`); the site sends `cache-control: max-age=600`.
- The live entry (fetched 2026-12-13, `plugins.json`, 15 523 entries):

  ```json
  { "name": "dsh-fishball", "owner": "Arrosam", "url": "https://github.com/Arrosam/dsh-fishball",
    "category": "agi", "description": { "en": "All-in-one embedded Fishball: ...", "zh": "..." },
    "npm": "dsh-fishball-bundle", "version": "1.0.0-alpha.1", "stars": 6, "downloads": 1272,
    "capabilities": ["host-runtime"], "capabilityRedLines": [],
    "install": "dsh plugin --profile web add dsh-fishball-bundle", "added": "2026-11-27" }
  ```

  No `icon` and no `screenshots` key is present.
- Where each field is produced, in [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)
  (local checkout `.agents/worktrees/awesome-dsh-plugin`):
  | Field | Producer |
  | --- | --- |
  | `name`, `category`, `description.en/zh`, optional `icon` | hand-written entry `data/plugins/Arrosam__dsh-fishball.yml` (lines 1-10), changed only by a PR |
  | `npm`, `version` | `scripts/probe-npm.mjs`: the npm package linked to the repo, `version` = registry `dist-tags.latest` (lines 16, 131) |
  | `downloads`, `stars`, `added` | `probe-downloads.mjs` (npm + npmmirror, last 30 days), `probe-stars.mjs`, `data/added-dates.json` |
  | `capabilities` ("What it does") | `probe-capabilities.mjs`, a static scan of the published tarball |
  | `screenshots` | `probe-screenshots.mjs`: `screenshots.json` in **our** repo beside the package.json the entry URL points at, at GitHub `HEAD` |
  | detail page README (site only) | `probe-readmes.mjs` into `readmes.json` (truncated to 48 KB), rendered on https://awesome-dsh-plugin.com/p/Arrosam/dsh-fishball/ |
- Build cadence: `.github/workflows/build-site.yml` cron `23 2 * * *` (02:23 UTC, often delayed by hours);
  the scheduled run is the only one with `PROBE_ALL`. `probe-screenshots.mjs` runs on every build.
- Not used by the dialog: our `package.json` `description` and `keywords`, the `dsh` field, the
  `icon` field of `package.json` (`./assets/fishball-icon.svg`), the README text, and GitHub topics.
  The npm `description` is shown by npm and by DSH's own **Plugins** page (`listBundles` one-liner).

### 1.3 Naming

There is **no npm package called `dsh-fishball`** (registry 404). "dsh-fishball" is the catalog entry
name, taken from the GitHub repo. The installed package is `dsh-fishball-bundle` (root `package.json`
line 2). The two sibling entries `dsh-fishball#core` (npm `fishball-core`) and `dsh-fishball#dsh-connector`
(no npm link, GitHub install) are separate catalog rows.

## 2. Images and rich text: supported today vs not

| Item | Supported today in the dshmarket dialog? | Format and limits (evidence) |
| --- | --- | --- |
| **Screenshots** (author-declared) | **Yes** | `screenshots.json` at repo root on the default branch: an array of paths (or `{"screenshots": [...]}`), 1-8 entries, relative paths stay inside the plugin dir; absolute URLs must be https on `raw.githubusercontent.com`, `user-images.githubusercontent.com`, `camo.githubusercontent.com` or `github.com` (`contributing.md` 232-261, `probe-screenshots.mjs`). The client shows at most **6** (`MAX_SCREENSHOTS`, client.js 4628), **drops SVG** (4639, 4665), loads thumbnails via images.weserv.nl at 300 px height (`thumbUrl`, 4707) into **220 x 150 px, object-fit: cover** tiles (CSS `_shot`), and opens the original in a lightbox. The first 3 also show on the catalog card (132 x 88 px, contain; `CARD_SHOT_LIMIT`, 8759). No byte cap in the client; keep each file small. |
| **Screenshots** (README fallback) | **Yes, automatic**, but we get none | When no curated list exists, the client fetches `raw.githubusercontent.com/Arrosam/dsh-fishball/HEAD/README.md` and ranks its images (`extractReadmeImageCandidates`, 4812-4843). Our README has only the SVG logo (SVG dropped) and shields.io badges (host not allowlisted, and "badge"/"logo" words score -120/-140). So the strip is empty today. |
| **Icon / tile** | **Yes** (catalog field) | `icon:` in the catalog YAML, GitHub-hosted raster only (`png/jpg/jpeg/webp`), checked by `scripts/lib/entries.mjs` 116-131; drawn as a 16 px circle in the dialog and about 96 px on cards (`contributing.md` 226-230). Our `package.json` icon is SVG and is not read by the catalog. |
| **Description** | **Yes, one line** | `description.en` must be a single line (`entries.mjs` 221), accurate, "no superlatives or marketing" (`contributing.md` 114-115). Rendered as plain text (`white-space: pre-wrap`, 13 px); no Markdown, links or bullets. No length cap in the gate. |
| **Long rich text / README** | **No** in the dshmarket dialog | Only a "README" link. It **is** rendered on the catalog website detail page (`readmes.json`, 48 KB), on GitHub and on npm. |
| **Banner / video** | **No** | No such field in the entry schema (`ENTRY_KEYS`: url, name, category, description, icon, tarball, file; `entries.mjs` 166). A GIF works as a screenshot (served as an animated WebP thumbnail). |
| DSH built-in **Plugins** page (after install) | Yes, separate surface | Renders the package's `locale/<lang>.json` `meta.detail` Markdown, else the package README, with relative images inside the **published package** (PNG/JPEG/GIF/WebP/AVIF/SVG, 5 MB per image, 1 MB per document; `@deepseek-ai/dsh-plugin-manager` README 100-112, `dsh-plugin-detail` README "Images"). Our `files` list ships no images except the SVG icon. |

## 3. Update path

| Change | Where | Review | Time to show in the dialog |
| --- | --- | --- | --- |
| Screenshots | `screenshots.json` + image files in **Arrosam/dsh-fishball on the default branch `main`** | None (our repo) | Next catalog build (nightly 02:23 UTC, can slip hours) + up to 10 min market cache |
| README images (fallback + GitHub + site page) | `README.md` on `main` | None | README fallback is read live when the dialog opens; site page after the next nightly README probe |
| Icon | add `icon: https://raw.githubusercontent.com/Arrosam/dsh-fishball/main/assets/fishball-icon-256.png` to `data/plugins/Arrosam__dsh-fishball.yml` | **PR** to awesome-dsh-plugin, maintainer review | after merge + next build |
| Description text | `description.en` (and `zh`, which a maintainer may add) in the same YAML | **PR**, maintainer checks every claim against the code | after merge + next build |
| Version shown | npm `dist-tags.latest` of `dsh-fishball-bundle` | None | next nightly `PROBE_ALL` build |
| npm description / DSH Plugins page README | root `package.json` `description`, `README.md`, `files` | None | only with a new npm release |

**GitHub default branch matters.** `HEAD` on GitHub is `main` (`git ls-remote --symref origin HEAD`),
which is at `6e36825c7` with package version `1.1.0-alpha.1`. `staging` is not read by the catalog or
by dshmarket. Screenshots and README changes take effect only once they are on `main` (the owner's merge).

**Review latency (measured).** The owner's catalog PRs merged in 40 min (#7683), 17 h (#7803), 13 h
(#8217), 46 min (#14152), 3 days (#18218, the first bundle entry), 1.7 h (#21564, #21566) and 7.4 h
(#21565). Plan for same day to 3 days. Rules: one entry file per PR, change only our own entry,
do not regenerate the READMEs, and expect claims to be checked against the code.

**Why v1.0.0-alpha.1.** The catalog shows `dist-tags.latest`. On npm today
`latest = 1.0.0-alpha.1` and `alpha = 1.2.0-alpha.1` (versions 0.0.0-stage, 1.0.0-alpha.1..3,
1.1.0-alpha.1, 1.2.0-alpha.1): 1.0.0-alpha.2 onward were published under the `alpha` tag, so
`latest` never moved. 1.3.0 is a non-prerelease, root `package.json` has `publishConfig.tag: "latest"`
(line 12) and `docs/releases/1.3.0.md` says publish.yml puts it on `latest`. After the 1.3.0
publish, the next nightly build shows v1.3.0 and the install command
`dsh plugin --profile web add dsh-fishball-bundle` resolves to 1.3.0. Downloads and the capability
scan refresh with it (the scan is incremental per release).

## 4. Current monorepo metadata

- Root package `dsh-fishball-bundle` 1.3.0 (`package.json`): `description` line 4 ("All-in-one Fishball
  embedded edition for DeepSeek Harness (DSH): bundles ..."), `icon: ./assets/fishball-icon.svg` line 5,
  `files` lines 23-34 (no screenshots), no `keywords`, no `homepage`. None of these feed the dialog; the
  description feeds npm and the DSH Plugins row. The npm registry still shows the older description.
- `README.md` (274 lines; `README.zh-CN.md` 236): sections Why Fishball (32), Features (54),
  Choose an edition (71), Quick start (81), Standalone (136), How it works (171), MCP + OAuth (202),
  Privacy and safety (246), Status (255). Images: SVG logo and shields.io badges only. Stale details to
  fix with the same pass: the npm badge reads the `alpha` tag, the DSH badge says
  `0.2.1-rc.5 | 0.2.2-rc.1` while `engines.dsh` is `>=0.2.2-rc.3 <0.2.3-0`, and Status still says alpha.
- Assets: `assets/fishball-icon.svg` only; component SVG icons under `amenities/*/assets`. No
  `screenshots.json`, no `docs/screenshots`. 99 PNGs are tracked, all design mockups under
  `docs/design/*` (e.g. `connector-mcp-qr/mockup/screens`, `taskboard-home/screens`); they show
  mockups or older designs and should not be reused as product screenshots.
- Capture lab: `/Volumes/SSD1/DSH-TestLab/fb-env` (skill `.agents/skills/local-test-envs`). Slot
  `integration` runs merged `staging` (parent Web GUI http://127.0.0.1:46100); `dev-1`/`dev-2` take a
  worktree snapshot. Sign in via `fb-env url SLOT` and the admission link in BrowserSkill; never show the
  admission link, tokens or the approval URL in a published image.

## 5. Proposal

### 5.1 Catalog description (PR to awesome-dsh-plugin, one line, factual)

> Adds Fishball, a personal agent that runs in a private child DSH on this machine and looks after your
> other DSH sessions: hand a session over from its menu and Fishball answers or passes on its permission
> requests, questions and plan reviews, asking you on question cards above the composer only when it needs
> you; it tracks work on a Task Board, can supervise sessions with a Watchdog model, and exposes this DSH's
> sessions to other agents over MCP with OAuth 2.1, including phone pairing by QR code.

Every claim maps to shipped 1.3.0 code (README Features table; `docs/releases/1.3.0.md` Highlights).
Send it in the same PR as the icon. The `zh` line should be updated in step (a maintainer adds it if
omitted; the old `zh` must not be left describing the old text).

### 5.2 README "At a glance" block (our repo, top of README, also shown on the catalog site page)

**What Fishball does for you**

- **Fewer interruptions.** Hand a session to Fishball; it answers routine permission requests, questions
  and plan reviews, and brings only the ones that need you.
- **One place to answer.** Questions, notices and approvals arrive as a deck of cards above DSH's composer.
  Questions are yellow, notices blue, approvals red.
- **Work you can see.** The Task Board keeps tasks in projects, with the sessions working on them; you
  approve, send back or reopen.
- **A second pair of eyes.** Watchdog checks a session against its goal with its own model and approves
  only what is in scope.
- **Reach it from anywhere.** Other agents (Claude Code, scripts, another DSH) or your phone connect over
  MCP with OAuth 2.1; pair a phone by QR code.

**Install (3 steps)**

1. Quit DSH, then install `dsh-fishball-bundle` (Plugins, or
   `dsh plugin --profile web add dsh-fishball-bundle`). Requires DSH 0.2.2-rc.3 to 0.2.2.x.
2. Start DSH and click **Fishball** in the sidebar.
3. Pick Fishball's model in the first-run wizard (optionally a Watchdog model), then hand over a session.

**Safety notes**

- Runs locally in a child DSH; your data stays on this machine unless you connect a remote target.
- Fishball does not edit your project files; it reads and passes on information.
- Agents reach only sessions they started or you handed over; take a session back at any time.
- Plain HTTP is accepted only on loopback; tokens are shown once. Phone pairing uses a Cloudflare Quick
  Tunnel only when you choose it.

Then a **Screenshots** section embedding the same files as `screenshots.json` with alt text that
starts "Screenshot:" (so the README fallback and the site page both pick them up).

### 5.3 Shot list

Format for all: PNG (or WebP), **3:2, 1500 x 1000** (the dialog crops to 220 x 150 cover, the card fits
132 x 88), light theme unless noted, under about 800 KB, English UI, centred subject with 5 % margin so the
crop keeps it. No SVG. Path `assets/screenshots/NN-name.png`. Capture in the `integration` slot from
`staging` at 1.3.0 with lab data only (no personal sessions, tokens, admission links or real hostnames).
Order = `screenshots.json` order; 1-3 appear on the catalog card, 1-6 in the dialog.

| # | File | Exact state to capture |
| --- | --- | --- |
| 1 | `01-question-deck.png` | A managed coding session open with the deck above the composer holding three cards: one yellow question with two options and per-question detail, one blue notice (Skip only), one red approval. The top card expanded. |
| 2 | `02-fishball-chat.png` | The Fishball page: a short handled-for-you summary reply after a hand-over (for example "Answered 2 permission requests in 'refactor-api'; one plan review needs you"), sidebar Fishball entry visible. |
| 3 | `03-task-board.png` | Task Board v4 home: four counts, one project with two in_progress tasks and one blocked task, the Watching section with one watching task showing the Fired chip. |
| 4 | `04-hand-over.png` | A DSH session's menu open with **Hand over** highlighted, and a second session marked as managed with **Take back** available. |
| 5 | `05-watchdog.png` | Plugins, Fishball, Components, Watchdog settings: model chosen, **Supervise new sessions** on, patrol limits visible. |
| 6 | `06-phone-pairing.png` | Connector tab after **New token** and **Connect a phone: Tunnel**, QR shown. Use a throwaway lab token, revoke it right after capture, and blur the QR and URL (a live QR is a credential). |
| 7 (optional, dark) | `07-question-deck-dark.png` | Shot 1 in dark theme; listed 7th so the dialog's 6-image cap drops it while GitHub and the site still show it. |
| Icon | `assets/fishball-icon-256.png` | 256 x 256 raster export of `assets/fishball-icon.svg`, square, transparent or solid background, readable at 16 px. |

`screenshots.json` (repo root, beside the root `package.json`, since the entry URL is the repo root):

```json
{ "screenshots": [
  "assets/screenshots/01-question-deck.png", "assets/screenshots/02-fishball-chat.png",
  "assets/screenshots/03-task-board.png", "assets/screenshots/04-hand-over.png",
  "assets/screenshots/05-watchdog.png", "assets/screenshots/06-phone-pairing.png",
  "assets/screenshots/07-question-deck-dark.png" ] }
```

### 5.4 Channel per item

| Item | Channel | Needs |
| --- | --- | --- |
| Shots 1-7, `screenshots.json` | our repo, merged to `main` | owner merge to `main` |
| Shot embeds, "At a glance", install, safety, badge fixes | `README.md` (+ `README.zh-CN.md`) on `main` | owner merge to `main` |
| Icon PNG file | our repo on `main` | owner merge to `main` (the PR below links to it) |
| `icon:` + new `description.en` (+ `zh`) | one PR to awesome-dsh-plugin, file `data/plugins/Arrosam__dsh-fishball.yml` only | maintainer review (hours to 3 days) |
| Version v1.3.0 in the dialog | npm publish of 1.3.0 under `latest` (owner) | nothing else |
| npm page and DSH Plugins page text | `package.json` `description` (benefit-led one-liner), optional `keywords`, `homepage`; images in the Plugins page README need the PNGs in `files` (adds package size; optional) | next npm release (1.3.1 or later) |

### 5.5 Order of work

1. Publish 1.3.0 (already planned): fixes the version in the dialog with no other change.
2. Capture shots 1-7 and the icon PNG in the lab; commit them with `screenshots.json` and the README block on
   a branch; owner merges to `main`. Images appear in the dialog after the next nightly build.
3. Open the catalog PR (icon + description) after step 2 is on `main`, so the icon URL resolves when the
   maintainer checks it.
4. Fold the `package.json` description into the next release.
