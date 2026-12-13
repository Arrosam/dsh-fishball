# Install pages: produced assets

Implements [PLAN.md](PLAN.md) (owner-approved, 2026-12-13). Everything below is on branch `feat/install-page-assets`;
nothing is pushed, no catalog PR is open and nothing is published.

**Capture.** Lab slot `dev-1` (`/Volumes/SSD1/DSH-TestLab/fb-env`), reinstalled from this worktree (staging `654c3f905` + the
plan, all packages at 1.3.0), wiped for clean data, model `local / Qwen4-35B-A3B-oQ6e-mtp-max-context`. The second lab DSH for
B1/B4 is the `integration` slot, named `build-server` for the capture and linked to dev-1's Fishball with a throwaway token.
BrowserSkill only (browser instance `9a1850bf`), viewport 1200 x 800 or 1350 x 900 CSS px at a device scale that gives exactly
**1500 x 1000 PNG** (3:2), light theme except A7. Demo content is a made-up `shop-api` project in the lab workspace; DSH names
are lab names (`laptop`, `build-server`); every URL in an image is loopback. No real tokens, emails, hostnames or personal data.

## Listing A: `dsh-fishball` (`dsh-fishball-bundle`)

| File | Purpose |
| --- | --- |
| [`/screenshots.json`](../../../screenshots.json) | Catalog screenshot list, 7 entries, relative paths inside the repo root |
| [`assets/screenshots/a1-question-deck.png`](../../../assets/screenshots/a1-question-deck.png) | A1: the question deck above Fishball's composer, a yellow question (two options with detail) expanded in front of two red approvals and a blue notice |
| [`assets/screenshots/a2-fishball-chat.png`](../../../assets/screenshots/a2-fishball-chat.png) | A2: Fishball's wrap-up after hand-overs: what it handled (tests added, 4/4 passing) and the two things that still need you |
| [`assets/screenshots/a3-task-board.png`](../../../assets/screenshots/a3-task-board.png) | A3: Task Board v4 home: four counts, Needs you, Running, Blocked, three Projects |
| [`assets/screenshots/a4-hand-over.png`](../../../assets/screenshots/a4-hand-over.png) | A4: a session row menu with **Hand over to Fishball / Claude Code**, beside a session managed by Fishball with **Take back** |
| [`assets/screenshots/a5-first-run.png`](../../../assets/screenshots/a5-first-run.png) | A5: the first-run wizard on the Fishball model step (slot wiped with `--no-onboarding`) |
| [`assets/screenshots/a6-packages.png`](../../../assets/screenshots/a6-packages.png) | A6: the A/B/C package diagram of PLAN 5.0, "dsh-fishball-bundle installs all of this" |
| [`assets/screenshots/a7-question-deck-dark.png`](../../../assets/screenshots/a7-question-deck-dark.png) | A7: the deck in dark theme (7th, so the dialog drops it; GitHub and the site keep it) |
| [`assets/fishball-icon-256.png`](../../../assets/fishball-icon-256.png) | 256 x 256 catalog icon: the plain fish, no badge (the bundle is the whole set) |
| [`README.md`](../../../README.md) | New "At a glance" block (5 bullets, 3 install steps, 4 safety notes, "Which package do I need?", Screenshots); npm badge now reads `latest`, DSH badge matches `engines.dsh`, Status no longer says alpha |

## Listing B: `dsh-fishball#core` (`fishball-core`)

| File | Purpose |
| --- | --- |
| [`dsh-fishball/packages/core/screenshots.json`](../../../dsh-fishball/packages/core/screenshots.json) | Catalog screenshot list, 5 entries inside the package folder |
| [`…/core/assets/screenshots/b1-coordinator-chat.png`](../../../dsh-fishball/packages/core/assets/screenshots/b1-coordinator-chat.png) | B1: one report covering two linked DSHs, `laptop-DSH` and `build-server-DSH`, both connected in the side list |
| [`…/core/assets/screenshots/b2-question-deck.png`](../../../dsh-fishball/packages/core/assets/screenshots/b2-question-deck.png) | B2: Fishball's own deck with a red high-risk approval card in front (options with "Approves the high-risk action") and the Task Board beside it |
| [`…/core/assets/screenshots/b3-task-board.png`](../../../dsh-fishball/packages/core/assets/screenshots/b3-task-board.png) | B3: the `shop-api release` Project: In progress, Blocked, and a time watch with the **Fired** chip and its reaction |
| [`…/core/assets/screenshots/b4-targets.png`](../../../dsh-fishball/packages/core/assets/screenshots/b4-targets.png) | B4: fishball-core **Connections**: two DSH targets, both connected (tokens masked) |
| [`…/core/assets/screenshots/b5-persona-reminders.png`](../../../dsh-fishball/packages/core/assets/screenshots/b5-persona-reminders.png) | B5: Fishball confirming the time watch, the weekday 09:00 reminder and the persona note (see "Look at" below) |
| [`…/core/assets/fishball-core-icon-256.png`](../../../dsh-fishball/packages/core/assets/fishball-core-icon-256.png) | 256 x 256 icon: fish with an accent-pink link badge |
| [`dsh-fishball/packages/core/README.md`](../../../dsh-fishball/packages/core/README.md) | User block on top (what it does, Standalone install, "Do not install this on the DSH you work in", "Which package do I need?", Screenshots); version line fixed to 1.3.0; the old text follows under "Reference" |

## Listing C: `dsh-fishball#dsh-connector` (`dsh-agent-connector`)

| File | Purpose |
| --- | --- |
| [`dsh-connector/packages/dsh-connector/screenshots.json`](../../../dsh-connector/packages/dsh-connector/screenshots.json) | Catalog screenshot list, 6 entries inside the package folder |
| [`…/dsh-connector/assets/screenshots/c1-phone-pairing.png`](../../../dsh-connector/packages/dsh-connector/assets/screenshots/c1-phone-pairing.png) | C1: **New token → Connect a phone: Tunnel** with the QR; QR, token and tunnel hostname blurred in the page before capture. The throwaway token was switched off and deleted right after, and the lab tunnel stopped |
| [`…/dsh-connector/assets/screenshots/c2-tokens.png`](../../../dsh-connector/packages/dsh-connector/assets/screenshots/c2-tokens.png) | C2: Access tokens with three agents (Fishball (hosted), Claude Code, Phone), values never shown |
| [`…/dsh-connector/assets/screenshots/c3-hand-over.png`](../../../dsh-connector/packages/dsh-connector/assets/screenshots/c3-hand-over.png) | C3: the header **Handover to…** menu listing Fishball (online) and Claude Code; a second session is marked managed |
| [`…/dsh-connector/assets/screenshots/c4-watchdog.png`](../../../dsh-connector/packages/dsh-connector/assets/screenshots/c4-watchdog.png) | C4: Watchdog: judge model chosen, **Supervise new sessions** on, patrol limits |
| [`…/dsh-connector/assets/screenshots/c5-approval-page.png`](../../../dsh-connector/packages/dsh-connector/assets/screenshots/c5-approval-page.png) | C5: the OAuth approval page on the lab port asking for a token for "Claude Code (unverified)"; nothing typed |
| [`…/dsh-connector/assets/screenshots/c6-external-agent.png`](../../../dsh-connector/packages/dsh-connector/assets/screenshots/c6-external-agent.png) | C6: terminal view of a real run of a small MCP client as agent "Claude Code": tools, start a session, list, read the result |
| [`…/dsh-connector/assets/connector-icon-256.png`](../../../dsh-connector/packages/dsh-connector/assets/connector-icon-256.png) | 256 x 256 icon: fish with a teal wrench badge |
| [`dsh-connector/packages/dsh-connector/README.md`](../../../dsh-connector/packages/dsh-connector/README.md) | User block on top (what it does, install, safety, "Which package do I need?", Screenshots); the old text follows under "Reference" |

## Sources (not shown in any listing)

| File | Purpose |
| --- | --- |
| [`src/fishball-icon-256.svg`](src/fishball-icon-256.svg), [`src/fishball-core-icon-256.svg`](src/fishball-core-icon-256.svg), [`src/connector-icon-256.svg`](src/connector-icon-256.svg) | Icon sources (shared FishMark, full-bleed ink tile, marks inside the 16 px dialog circle); rendered at 256 x 256 |
| [`src/a6-packages.html`](src/a6-packages.html) | A6 diagram source, rendered at 1200 x 800 CSS px, scale 1.25 |
| [`src/c6-terminal.html`](src/c6-terminal.html) | C6 terminal page holding the real transcript |
| [`src/mcp-client.mjs`](src/mcp-client.mjs) | The 50-line MCP client used for C6 (token from the environment, never printed) |

## Proposed one-line catalog descriptions (three PRs, `description.en`; omit `zh` or update it together)

- **A, `Arrosam__dsh-fishball.yml`:** One install sets up Fishball on this DSH: a personal agent in a private child DSH that looks after your other sessions, answering or passing on their permission requests, questions and plan reviews and asking you on question cards above the composer only when it needs you, with a Task Board, a Watchdog and phone pairing by QR code; it includes dsh-agent-connector and fishball-core, so install only this package.
- **B, `Arrosam__dsh-fishball--dsh-fishball-packages-core.yml`:** The Fishball coordinator for a dedicated DSH: one long-lived manager session that watches the DSH instances you link to it through their dsh-agent-connector, settles their permission requests, questions and plan reviews or brings them to you as question cards, and keeps a Task Board, persona, reminders and private Skills; it turns the whole DSH into Fishball (other agent presets are switched off), so install it only on a DSH set aside for Fishball, and use dsh-fishball for the one-install setup.
- **C, `Arrosam__dsh-fishball--dsh-connector-packages-dsh-connector.yml`:** Lets other agents and your phone drive this DSH: any MCP client (Claude Code, your own scripts, another DSH) connects with a per-agent token over MCP with OAuth 2.1 to start sessions, read them and answer their permission requests, questions and plan reviews; pair a phone by scanning a QR code over a Cloudflare Quick Tunnel, hand a session over or take it back from its menu, and let the bundled Watchdog supervise sessions with its own model; Fishball itself is in dsh-fishball.

Each PR also adds `icon: https://raw.githubusercontent.com/Arrosam/dsh-fishball/main/<path of the 256 PNG above>`, once this
branch is on `main`.

## Look at

- **Persona and reminders (B5):** Fishball has no dedicated persona or reminders page, so B5 is Fishball's chat reply confirming
  them (the plan asked for "Persona and a reminders view"). A first attempt was cut off by a Fishball restart and Fishball
  recreated both afterwards, which the reply says.
- **A2 wording:** the plan's example reply ("Answered 2 permission requests…") was not scripted; A2 is Fishball's own wrap-up.
  It mentions a `package.json` edit "turned out unneeded" and an open danger-full-access approval card.
- **A7** shows an earlier deck state than A1 (same cards, different count badge).
- **C6** is a terminal-style rendering of real output, not a screenshot of Claude Code itself.
- The real `npm` registry and catalog are untouched; README links to npm use the bare package pages.
