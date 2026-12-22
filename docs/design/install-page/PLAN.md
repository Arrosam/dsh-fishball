# Install pages: images and a fuller description for the three community listings

Status: research and proposal only (2026-12-13). No source, catalog or npm change is made by this document.
Watchdog (`dsh-connector-watchdog`, C4 and its mentions below) was removed later (the owner, 2026-12-22,
PS1-ADVISOR); the listing texts below that name it are history.

Scope: the three community catalog listings of this monorepo:

| # | Catalog entry (dialog title) | npm package | Category chip | Entry file in awesome-dsh-plugin | Catalog PR |
| --- | --- | --- | --- | --- | --- |
| A | `dsh-fishball` | `dsh-fishball-bundle` | AGI Architecture Exploration (`agi`) | `data/plugins/Arrosam__dsh-fishball.yml` | #21564, merged 2026-12-07 10:36 UTC |
| B | `dsh-fishball#core` | `fishball-core` | AGI Architecture Exploration (`agi`) | `data/plugins/Arrosam__dsh-fishball--dsh-fishball-packages-core.yml` | #21565, merged 2026-12-07 16:16 UTC |
| C | `dsh-fishball#dsh-connector` | `dsh-agent-connector` | Sessions & Messages (`session`) | `data/plugins/Arrosam__dsh-fishball--dsh-connector-packages-dsh-connector.yml` | #21566, merged 2026-12-07 10:36 UTC |

PR state was read from the GitHub search API (read-only): all three are merged. The combined PR #21561 was
closed unmerged and replaced by the three single-file PRs; the first bundle entry #18218
(`Arrosam/dsh-fishball-bundle`, merged 2026-11-26) was later moved to `Arrosam/dsh-fishball`. The live
categories already match the fork's last commit ("bundle, core -> agi; connector -> session").

Sections 1-4 describe the mechanism, which is the same for all three; section 5 is per listing.

The page that started this is the install dialog the owner sees in DSH for the community entry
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

### 2.1 Monorepo entries (B and C)

- The entry URL points into a subdirectory (`/tree/main/dsh-fishball/packages/core`,
  `/tree/main/dsh-connector/packages/dsh-connector`). `probe-screenshots.mjs` reads `screenshots.json`
  **beside that subdirectory's package.json**, at GitHub `HEAD`. Relative paths may not start with `/` or
  contain `..`, so the images must live inside that package directory (for example
  `dsh-fishball/packages/core/assets/screenshots/`) or be absolute `raw.githubusercontent.com` URLs.
- The README fallback reads the subdirectory's `README.md` first, then the root one
  (client.js 4950-4953). Both package READMEs are developer references with no images, so B and C show
  no screenshots today either.
- Package images in a subdirectory do not need to be in the package's npm `files`; the catalog reads
  GitHub, not the tarball.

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

**Version per listing (catalog vs npm on 2026-12-13, about 06:20 UTC).**

| Listing | Catalog `version` | npm `latest` / `alpha` | Why |
| --- | --- | --- | --- |
| A bundle | 1.0.0-alpha.1 | 1.0.0-alpha.1 / 1.2.0-alpha.1 | prereleases went to `alpha`; 1.3.0 not yet on npm at check time |
| B core | 1.0.0-alpha.1 | **1.3.0** (published 06:16 UTC) / 1.2.0-alpha.1 | catalog last probed before the 1.3.0 publish |
| C connector | **none** (`npm: null`, install via `github:Arrosam/dsh-fishball#path:/dsh-connector/packages/dsh-connector`) | **1.3.0** (published 06:06 UTC) / 1.2.0-alpha.1 | `probe-npm.mjs` (lines 117-145) links a package only when the `latest` manifest's `repository` contains `Arrosam/dsh-fishball`. Until today `latest` was 1.0.0-alpha.2, whose repository is the old `Arrosam/dsh-connector`, so the entry stayed unlinked: no version, no downloads, and a GitHub-path install of a monorepo subfolder |

1.3.0 under `latest` fixes all three at the next nightly build: B and C already have it, and A gets it when
the bundle is published. C then gets `npm: dsh-agent-connector`, a version, downloads and an npm install
command with no catalog PR.

**Why v1.0.0-alpha.1 (listing A).** The catalog shows `dist-tags.latest`. On npm today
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
- `fishball-core` (`dsh-fishball/packages/core`): npm `description` is a developer one-liner
  ("Fishball's core plugin, the backend: the Fishball manager session and its preset, ... guard rows ...");
  icon `assets/fishball-core-icon.svg`; README (276 lines) is a code reference and still says
  "Version `1.0.0-alpha.1`" in its header.
- `dsh-agent-connector` (`dsh-connector/packages/dsh-connector`): npm `description` "Exposes this
  DeepSeek Harness to the agents that manage its sessions, over MCP with OAuth: ..."; icon
  `assets/connector-icon.svg`; README (506 lines) has user sections (Install 26, Connect an agent 197,
  Pair a phone 270, Hand over and Take back 343) but no images. It bundles `dsh-connector-adapter`,
  `dsh-connector-watchdog` and `dsh-connector-shared` (`bundleDependencies`); `fishball-core` bundles
  `fishball-heartbeat`, `fishball-taskboard`, `fishball-consultant` and `fishball-shared`.
- Capture lab: `/Volumes/SSD1/DSH-TestLab/fb-env` (skill `.agents/skills/local-test-envs`). Slot
  `integration` runs merged `staging` (parent Web GUI http://127.0.0.1:46100); `dev-1`/`dev-2` take a
  worktree snapshot. Sign in via `fb-env url SLOT` and the admission link in BrowserSkill; never show the
  admission link, tokens or the approval URL in a published image.

## 5. Proposal

### 5.0 How the three relate, and which one a newcomer installs

```
dsh-fishball-bundle (A)            <- install this one on your own DSH
 |- dsh-agent-connector (C)        MCP + OAuth 2.1 endpoint, Hand over / Take back, phone QR,
 |    |- dsh-connector-watchdog     Watchdog, and dsh-connector-adapter
 |    '- dsh-connector-adapter
 '- dsh-instance                   runs a private child DSH and places fishball-core (B) in it
      '- (child) fishball-core (B) the Fishball manager: question cards, Task Board, persona, reminders
```

| You want | Install | Where |
| --- | --- | --- |
| Fishball on the DSH you work in (most people) | **A only** | your DSH. A already contains C and puts B in its child; installing B or C as well creates duplicate plugin rows (root README, "Upgrading?") |
| Other agents (Claude Code, scripts, a phone, another DSH) to drive this DSH, without Fishball | **C only** | the DSH to be driven |
| Fishball in its own separate DSH that manages one or more other DSHs (advanced, Standalone edition) | **B** on a dedicated DSH + **C** on each managed DSH | B's patch switches off that DSH's other agent presets and session-creating rows, so **never install B on the DSH you work in** |

Every proposed description therefore states its role and points to the others by name.

**Can a listing link to the others?** Not as a link. The dialog renders `description` as one plain-text line
(`<p>`, no Markdown), and the entry schema has no "related" or "see also" field (`ENTRY_KEYS`,
`entries.mjs` 166). dshmarket only links a replacement for a deprecated entry (client.js 23347-23358). What
works: (1) name the other listing in the description text ("for ... install dsh-fishball instead"), which
users can search for in the market; (2) a screenshot that shows the A/B/C diagram above; (3) real links in
each README (shown on GitHub, npm, the catalog site page and DSH's Plugins page).

### 5.1 Common rules for all three

- Descriptions: one line, every claim true in 1.3.0, no superlatives (`contributing.md` 114-115). Update
  `zh` together, or omit it so a maintainer translates; never leave an old `zh` beside a new `en`.
- Images: PNG or WebP, **3:2 at 1500 x 1000** (the dialog crops to 220 x 150 cover, the card fits 132 x 88),
  under about 800 KB, English UI, light theme unless noted, subject centred with a 5 % margin. No SVG. At most
  6 show in the dialog, the first 3 on the card. Capture in the lab `integration` slot (staging at 1.3.0) with
  lab data only: no personal sessions, admission links, tokens, approval URLs or real hostnames.
- Icon: a 256 x 256 PNG export of each package's SVG icon, readable at 16 px, plus an `icon:` line in the
  catalog entry (PR).
- A shot may be shared between listings (same file referenced twice, or a copy inside the subdirectory for B
  and C because of the no-`..` rule), but each listing's first image must be its own, so the three cards
  look different.
- README: each listed README gets a short user-facing top block ("What it does for you", install, safety,
  "Which package do I need?" linking the other two) above its existing reference text, plus a Screenshots
  section whose alt texts start "Screenshot:".

### 5.2 Listing A: `dsh-fishball` (`dsh-fishball-bundle`): one install, everything

**Dialog sources.** Entry `Arrosam__dsh-fishball.yml` (name, category, description, future icon); npm
`dsh-fishball-bundle` (version, downloads, scan, install command); screenshots from `/screenshots.json` at
repo root, else root `README.md`.

**Current `description.en`.**
> All-in-one embedded Fishball: one install adds a Fishball child DSH managed by this DSH, an MCP 2026-07-28
> endpoint with OAuth 2.1 for driving this DSH's sessions from other agents, a cross-DSH connector adapter and
> a session watchdog, plus a combined Fishball and Connector settings page.

**Proposed `description.en`.**
> One install sets up Fishball on this DSH: a personal agent in a private child DSH that looks after your other
> sessions, answering or passing on their permission requests, questions and plan reviews and asking you on
> question cards above the composer only when it needs you, with a Task Board, a Watchdog and phone pairing by
> QR code; it includes dsh-agent-connector and fishball-core, so install only this package.

**README (root) top block.** The "At a glance" text: five benefit bullets (fewer interruptions; one place to
answer, question cards colour-coded yellow/blue/red; Task Board; Watchdog; reach it from other agents or a
phone), three install steps (quit DSH and add `dsh-fishball-bundle`; start DSH and click **Fishball** in the
sidebar; pick a model in the first-run wizard and hand over a session), the four safety notes from "Privacy and
safety", and "Which package do I need?". Also fix the stale npm `alpha` badge, the DSH badge
(`0.2.1-rc.5 | 0.2.2-rc.1` vs `engines.dsh >=0.2.2-rc.3 <0.2.3-0`) and the alpha Status line.

**Shots** (`assets/screenshots/`, root `screenshots.json`): the end-to-end user story.

| # | File | Exact state |
| --- | --- | --- |
| A1 | `a1-question-deck.png` | A managed coding session with the deck above the composer: one yellow question with two options and detail, one blue notice (Skip only), one red approval; top card expanded. |
| A2 | `a2-fishball-chat.png` | The Fishball page after a hand-over: a short summary reply ("Answered 2 permission requests in 'refactor-api'; one plan review needs you"), sidebar Fishball entry visible. |
| A3 | `a3-task-board.png` | Task Board v4 home: four counts, one project with two in_progress and one blocked task, Watching section with a Fired chip. |
| A4 | `a4-hand-over.png` | A session menu open on **Hand over**, a second session marked managed with **Take back** available. |
| A5 | `a5-first-run.png` | The first-run wizard on the Fishball model step (slot wiped with `--no-onboarding`, then restored). |
| A6 | `a6-packages.png` | The A/B/C diagram from 5.0 as a clean 3:2 graphic, captioned "dsh-fishball-bundle installs all of this". |
| A7 (optional) | `a7-question-deck-dark.png` | A1 in dark theme; 7th, so the dialog drops it and GitHub and the site keep it. |
| Icon | `assets/fishball-icon-256.png` | from `assets/fishball-icon.svg`. |

**Channel and steps.** (1) Publish 1.3.0 to `latest` (owner). (2) Commit shots, `screenshots.json`, icon PNG
and README block; owner merges to `main`. (3) One PR editing only `Arrosam__dsh-fishball.yml`: `icon:` +
new `description`. (4) Next release: `package.json` `description` set to the same benefit line.

### 5.3 Listing B: `dsh-fishball#core` (`fishball-core`): the Fishball coordinator itself

**Dialog sources.** Entry `Arrosam__dsh-fishball--dsh-fishball-packages-core.yml`; npm `fishball-core` (linked;
catalog still at 1.0.0-alpha.1, npm `latest` already 1.3.0); screenshots from
`dsh-fishball/packages/core/screenshots.json`, else that folder's README, else the root README.

**Current `description.en`.**
> Turns a DSH into Fishball, a personal agent for your other DSH sessions: one long-lived manager session
> reaches each managed DSH only through its dsh-agent-connector MCP endpoint, answers the managed sessions'
> questions, plan reviews and permission requests or asks you on ask_user cards, reports to you with
> message_user on its own Fishball page, and keeps a persona, reminders and private Skills; its patch runs
> Fishball read-only and switches off DSH's other agent presets and session-creating rows.

**Proposed `description.en`.**
> The Fishball coordinator for a dedicated DSH: one long-lived manager session that watches the DSH instances
> you link to it through their dsh-agent-connector, settles their permission requests, questions and plan
> reviews or brings them to you as question cards, and keeps a Task Board, persona, reminders and private
> Skills; it turns the whole DSH into Fishball (other agent presets are switched off), so install it only on a
> DSH set aside for Fishball, and use dsh-fishball for the one-install setup.

**README (`dsh-fishball/packages/core/README.md`) top block.** "What it does for you" (coordinates many DSHs
from one place; question cards; Task Board with work and watching tasks; persona, reminders, private Skills;
reaches managed DSHs only over their public MCP endpoint, never their files); install for Standalone (dedicated
DSH profile, `dsh plugin --profile fishball add fishball-core`, then set **Target** and a `dsht_...` token);
a warning box "Do not install this on the DSH you work in"; "Which package do I need?". Fix the stale
"Version `1.0.0-alpha.1`" header line.

**Shots** (`dsh-fishball/packages/core/assets/screenshots/`, `dsh-fishball/packages/core/screenshots.json`):
the coordinator's own view.

| # | File | Exact state |
| --- | --- | --- |
| B1 | `b1-coordinator-chat.png` | The Fishball page with a message_user report covering two linked DSH targets by name (lab names, for example "laptop" and "build-server"). |
| B2 | `b2-question-deck.png` | Fishball's own deck: one question card from Fishball itself with options, and a Task Board review card. |
| B3 | `b3-task-board.png` | Task Board v4 with two projects, a watching task that has fired, and a blocked task waiting on it. |
| B4 | `b4-targets.png` | Plugins, fishball-core settings: the target list with two DSH targets, both connected (tokens masked). |
| B5 | `b5-persona-reminders.png` | Persona and a reminders view with one repeating reminder and its notice wake. |
| Icon | `dsh-fishball/packages/core/assets/fishball-core-icon-256.png` | from `fishball-core-icon.svg`. |

B4 needs a slot with two targets; the `integration` slot has one hosted target, so capture B4 on a dev slot
that is linked to a second lab DSH, or drop B4 if no second lab target is available (do not use the real DSH).

**Channel and steps.** Version needs nothing (npm `latest` is 1.3.0; next nightly build). Commit shots,
`screenshots.json` and README block inside the package folder; owner merges to `main`. One PR editing only
`Arrosam__dsh-fishball--dsh-fishball-packages-core.yml` (`icon:` + description). Next release:
`package.json` `description` rewritten from the developer one-liner to a user one-liner (it is what npm and DSH's
Plugins page show).

### 5.4 Listing C: `dsh-fishball#dsh-connector` (`dsh-agent-connector`): let other agents and phones drive this DSH

**Dialog sources.** Entry `Arrosam__dsh-fishball--dsh-connector-packages-dsh-connector.yml`; npm not linked
yet (see section 3; it links at the next nightly build now that `latest` is 1.3.0); screenshots from
`dsh-connector/packages/dsh-connector/screenshots.json`, else that folder's README, else the root README.

**Current `description.en`.**
> Lets external agents manage this DSH's sessions over an MCP endpoint (Streamable HTTP, protocol 2026-07-28)
> with its own OAuth 2.1 authorization server: an agent with a token can start sessions, message and read them,
> and answer their permission requests, questions and plan reviews; adds a settings page for per-agent tokens
> and Hand over / Take back controls that pass a session to its managing agent and back.

**Proposed `description.en`.**
> Lets other agents and your phone drive this DSH: any MCP client (Claude Code, your own scripts, another DSH)
> connects with a per-agent token over MCP with OAuth 2.1 to start sessions, read them and answer their
> permission requests, questions and plan reviews; pair a phone by scanning a QR code over a Cloudflare Quick
> Tunnel, hand a session over or take it back from its menu, and let the bundled Watchdog supervise sessions
> with its own model; Fishball itself is in dsh-fishball.

**README (`dsh-connector/packages/dsh-connector/README.md`) top block.** "What it does for you" (connect any
MCP agent with one token; pair a phone by QR; Hand over / Take back; Watchdog approves only in-scope requests;
cross-DSH sign-in through the adapter); install (`dsh plugin --profile web add dsh-agent-connector`, then
**New token**); safety (token shown once, revocable; plain HTTP only on loopback; the tunnel runs only when
chosen; an agent reaches only sessions it started or you handed over); "Which package do I need?".

**Shots** (`dsh-connector/packages/dsh-connector/assets/screenshots/`, its `screenshots.json`): the DSH being
driven, not Fishball.

| # | File | Exact state |
| --- | --- | --- |
| C1 | `c1-phone-pairing.png` | Connector settings after **New token** and **Connect a phone: Tunnel**: the QR shown. Throwaway lab token, revoked right after capture; QR and URL blurred (a live QR is a credential). |
| C2 | `c2-tokens.png` | The Tokens list with three labelled agent tokens (for example "Claude Code", "phone", "Fishball"), values masked. |
| C3 | `c3-hand-over.png` | A session menu with **Hand over** listing two agents; a second session marked managed with **Take back**. |
| C4 | `c4-watchdog.png` | Watchdog settings: model chosen, **Supervise new sessions** on, patrol limits visible. |
| C5 | `c5-approval-page.png` | The OAuth approval page (lab port) asking for a `dsht_...` token for a named client; no real token typed. |
| C6 | `c6-external-agent.png` | An external MCP client (for example a terminal running Claude Code against the lab endpoint) listing this DSH's sessions; lab URLs only. |
| Icon | `dsh-connector/packages/dsh-connector/assets/connector-icon-256.png` | from `connector-icon.svg`. |

**Channel and steps.** Version, downloads and the npm install command need nothing (next nightly build links
npm). Commit shots, `screenshots.json` and README block in the package folder; owner merges to `main`. One PR
editing only `Arrosam__dsh-fishball--dsh-connector-packages-dsh-connector.yml` (`icon:` + description).
Next release: `package.json` `description` set to the same user-facing line.

### 5.5 Order of work (all three)

1. Finish the 1.3.0 publish (core and connector are on `latest`; the bundle is next). Wait one nightly build
   and confirm `plugins.json` shows 1.3.0 for A, B and C and that C has `npm: dsh-agent-connector`.
2. Capture A1-A7, B1-B5, C1-C6 and the three icon PNGs in the lab; commit them with the three
   `screenshots.json` files and the three README top blocks on one branch; owner merges to `main`.
3. After that is on `main`, open **three** catalog PRs, one per entry file (the catalog's one-file rule),
   each with `icon:` and the new description. Expect hours to 3 days each.
4. In the next npm release, align the three `package.json` descriptions with the catalog lines.
