# Reviving the old Fishball app as the phone manager: research report

Date: 2026-12-08. Status: research only. No product code.
This follows `REPORT.md` (packaging families A–D) in this folder. The design draft it touches is
`docs/design/mobile-app/README.md` on branch `design/mobile-app`.

**Owner decisions this report builds on (2026-12-08, latest first):**

1. **Revive and reuse the old Fishball app** (`org.areel.fishball`, Kotlin/Compose). This overrides the earlier
   D2 answer ("goes private, a new project replaces it").
2. **The phone is the manager and the computer is the worker.**
   - The phone runs the coordinating agent and is the device that is online 24 hours a day.
   - The computer's DSH runs the sessions.
   - The phone reaches it over the network ("the Fishball network").
3. **What the app gets:**
   - pairing by scanning a QR code that the computer's `dsh-connector` shows;
   - fewer features than the desktop;
   - its own model configuration.
4. The owner accepts one more piece of software to maintain.

**Method.**

- I read the old app's repository, `/Volumes/SSD1/GitHub/fishball` @ `f4a887d`.
- I read this repository's connector and Fishball code and docs:
  - the `dsh-connector` README and `mcp-schema/tools.js`;
  - the `fishball-core` README and `package.json`;
  - the `design/mobile-app` and `design/fb-token-stable` design docs.
- For the Group D appendix, I read projects that run DSH on the phone. Shallow clones are in `/tmp/mobres-d`
  (not committed); some projects I read through their raw READMEs.
- Nothing was built or run on a phone.

---

## 0. Decisions in brief

1. **The source is ours and usable.**
   - Repo: <https://github.com/Arrosam/fishball>, cloned at `/Volumes/SSD1/GitHub/fishball`; 43 commits, last on
     2026-09-01. The GitHub API returns it to an unauthenticated request, so it is **still public**. D2's "make it
     private" never happened.
   - Kotlin/Compose, `:core` (pure JVM) + `:app`; about 9.2k lines.
   - **It has never been built on this machine:** no `build/` outputs. `libs.versions.toml` says "chosen without a
     build to verify them".
   - `keystore.properties` is absent here, so **where the release signing key is must be confirmed** (§1.3).
2. **Keep the app's shell. Replace the search agent with a connector client and a small manager loop.**
   - The old "DSH rejected, wrong runtime shape" verdict was about embedding DSH inside the app. It doesn't apply:
     DSH stays on the computer, and the app only talks to its connector.
   - The old stack choice, **Koog** (MCP client and multi-provider LLM, Kotlin-native), is the right engine for the
     new manager.
3. **Connection = the connector's existing MCP API over a new public https hostname.**
   - The connector already offers sessions, approvals, questions, models, workspaces and the event mailbox.
   - Its **machine-client sign-in** fits an app exactly: OAuth client credentials with the `dsht_` token as the
     secret, then `pair`.
   - Its "refuse any request with an `Origin` header" rule rules out a PWA or WebView client, but not a native one.
   - **New on the computer side:** a tunnel hostname such as `dsh.areel.org` routed to the main DSH's
     `/api/agent/*`, plus `--trusted-host`. Today `fb.areel.org` routes only to the hosted Fishball child's web
     page.
4. **QR pairing is a new connector feature.**
   - **v1:** a QR in the existing show-once dialog for a new token, plus a new **Public MCP URL** setting.
     The QR encodes `{mcp URL, token, DSH name}`.
   - **v2:** one-time pairing tickets, so the QR no longer carries the long-lived token.
5. **Model configuration:**
   - The app owns **the manager's model**: provider, model, key and effort, stored on the phone.
   - It chooses **worker models per session** through `models_list` and `session_start({model, reasoningEffort})`,
     which already exist.
   - It never writes the computer's DSH config.
6. **Phone feature set:**
   - In: chat with the manager; list, read and start sessions; message, redirect, stop and release them; answer
     approvals and questions; grants; notifications; reminders; photo attachments.
   - Out: task board, consultant, heartbeat, history machinery, plugin and settings management, several targets.
7. **iOS:**
   - The revived app is Android-only. iOS cannot keep a manager running in the background in any case.
   - iOS gets the already planned **Home Screen PWA of the desktop Fishball** with Web Push, as a client.
   - A native iOS port (Swift, or Kotlin Multiplatform with a SwiftUI shell) would only be a remote control. Defer it.
8. **24-hour behaviour on Android:**
   - optional foreground service + battery exemption;
   - **the computer wakes the phone with an FCM high-priority data message**, then the phone drains the connector
     mailbox, which holds every offer without a timer.
   - Holding a connection open with the screen off needs a wakelock (dsh-tether's evidence) and is the fallback, not
     the plan.

---

## 1. What the old app is today

### 1.1 Product and code

- **Product:** "An Android search agent that will not guess."
  - It searches a private SearXNG (`search.areel.org`) and grades each source.
  - It cuts quotes out of retrieved pages and verifies them character by character.
  - It refuses to answer without sources.
  - Its memory runs on the device: knowledge, user facts, conversation log, each with TTLs.
  - UI in Chinese, portrait only. Spec in `docs/03-product-spec.md` §1–§25.
- **Model access:** `fishball-pro` / `fishball-flash`, plus embedding and reranker models, through the owner's
  **Hydrogen** proxy in Anthropic message format (`core/llm/HydrogenClient.kt`, 665 lines).
  - `Backend.setModel()` already switches models and compacts the conversation.
  - `signIn(key)` discovers which models the key may use.
  - The key is kept in plain `SharedPreferences`.

| Module / folder | Lines | Keep? |
|---|---|---|
| `app/…/ui/theme/Theme.kt`, `ui/Components.kt` (960), `Surfaces.kt`, `Bounce.kt`, `Favicons.kt` | about 1.7k | **Keep**: the areel.org design system |
| `app/…/ui/ChatScreen.kt`, `ChatViewModel.kt` | about 580 | **Adapt**: becomes manager chat |
| `app/…/ui/SettingsScreen.kt`, `KeyGate.kt` | about 650 | **Adapt**: model settings and pairing |
| `app/…/data/Updates.kt`, `ui/UpdateSheet.kt` | about 410 | **Keep as is**: self-update from `UPDATE_MANIFEST_URL` (`https://areel.org/fishball/latest.json`) |
| `app/…/data/Backend.kt` | 201 | **Rewrite**: becomes the app's composition root |
| `app/…/ui/MemoryScreen.kt` | 256 | Drop, or keep for the manager's small memory |
| `core/llm/Llm.kt`, `HydrogenClient.kt` | about 820 | **Keep** Llm as an interface; Hydrogen becomes one provider (or is replaced by Koog providers) |
| `core/agent/Conversation.kt` (1.1k), `TurnEngine.kt`, `Tools.kt` | about 1.5k | **Replace** with the manager loop (Koog) |
| `core/trust`, `quote`, `answer`, `search`, `copy`, `text`, `session` | about 2.5k | **Remove**: tag the last search build `archive/search-agent-0.2a` first |
| `core/memory/*` | about 760 | Optional reuse for manager memory |

### 1.2 Build setup

- Gradle Kotlin DSL with a version catalog:
  - AGP 8.7.3, Kotlin 2.1.0, Compose BOM 2024.12.01;
  - Ktor 3.0.3 (OkHttp engine), kotlinx-serialization 1.7.3;
  - Koog 1.2.0 declared but **commented out**; DataStore planned.
- SDK levels: compileSdk/targetSdk 35, minSdk 26, JVM 17. `versionCode 2`, `versionName 0.2a`.
- Release builds are minified with R8. Signing reads `keystore.properties` (not in git); without it the build is
  unsigned.
- Manifest permissions: `INTERNET`, `ACCESS_NETWORK_STATE` and `REQUEST_INSTALL_PACKAGES` (self-update through a
  `FileProvider`). `allowBackup=false`. Portrait only.
- The toolchain is already on this Mac: an Android SDK in `/Volumes/SSD1/Android` and AVD `fishball-pixel` from
  the P0 spikes. The first job is a Gradle sync with version bumps to a current AGP and Kotlin.

### 1.3 Open facts to confirm

- **Where is the release keystore?** Installed copies only update in place with the same key. If it is lost, the
  revived app needs a new `versionCode` line and users must reinstall.
- Do any installs exist beyond the owner's phone? Is `areel.org/fishball/latest.json` live? It returned a 301 to a
  plain request.
- Should the GitHub repository stay public now that it is revived? This repository is public too.

---

## 2. What to add and change

### 2.1 Target architecture (Android)

```
:app  (Compose)
  ui/        Chat (manager) · Sessions · Session detail · Cards (approvals/questions) · Pair · Settings · Update
  service/   ManagerService (optional foreground) · FcmReceiver · ReminderAlarms
  data/      Backend → composition root; Keystore-backed secrets; DataStore prefs
:core (pure JVM/Kotlin)
  connector/ McpLink (Ktor + Koog MCP client), OAuth client-credentials, pairing, mailbox drain
  manager/   Koog agent: tools = connector tools + ask_user + reminders; autonomy policy
  model/     provider registry (DeepSeek / OpenAI-compatible / Anthropic / Hydrogen), model catalog cache
  memory/    (reused, optional) small manager memory
```

### 2.2 Feature work

| Area | What to build | Uses |
|---|---|---|
| **DSH connection layer** | `McpLink`: Streamable HTTP MCP (revision `2026-07-28`). Client credentials at `<origin>/api/agent/oauth/token`: client id = a stable device agent id, secret = token, `resource` = MCP URL. Then `pair` once. Request a new token every hour (no refresh token). The 429 rate limit means back off. Send no `Origin` header | Connector README, "Connect an agent" |
| **Pairing** | Scan the QR with CameraX + ML Kit barcode, or ZXing. Show a confirmation card (DSH name, host), then pair. Keep the token in Android Keystore-encrypted storage | §3 |
| **Session viewing** | `sessions_list` (managed only: id, title, workspace, running/waiting, subagents) and `session_read` (last 12 messages / 12 KB by default) | Connector tools |
| **Starting work** | `workspaces_list`, `models_list` and `presets_list` feed a "New task" sheet; then `session_start({folder, title, message, model, reasoningEffort, preset})` | Connector tools |
| **Messaging** | `session_message`, `session_redirect`, `session_stop` and `session_release`; photos through `attachment_put` | Connector tools |
| **Permission approval** | `approvals_list` and `prompts_list` feed cards. `approval_answer` (allow/grant/reject + a required `reason` + a `risk` on allow and grant) and `question_answer`. Grants via `grants_list` and `grant_revoke` | Connector routing rules |
| **Events** | While open: `subscriptions/listen` on `dsh-agent://events`. On wake: `inbox_poll` → handle → `inbox_ack` | Mailbox |
| **Notifications** | Android channels for **decision**, **done** and **reminder**, the same categories as the mobile-app design §5. `POST_NOTIFICATIONS` on Android 13+. Tapping opens the card or session | New |
| **Wake-up** | FCM data message "events waiting" → a short job that drains the mailbox and runs the manager turn | New computer-side sender (§2.3) |
| **Manager loop** | Koog agent. Tools: the connector's tools, `ask_user` (becomes a card + notification), reminders. Autonomy policy (§5) | New; replaces `Conversation.kt` |
| **Model configuration** | §4 | New, reusing the `setModel` idea |
| **Keep-alive (optional)** | Foreground service (`specialUse`), a battery-exemption request, a ROM guidance page | deepseek-harness-android's vendor table as the source |

### 2.3 Computer-side work (this repository)

1. **Public route to the main DSH's connector.**
   - A Cloudflare tunnel hostname (for example `dsh.areel.org`) with ingress only for `/api/agent/*` and
     `/.well-known/oauth-*`.
   - Add the hostname to DSH's `--trusted-host`.
   - Recommended: put **Cloudflare Access with a service token** in front. The app sends `CF-Access-Client-Id` and
     `CF-Access-Client-Secret` headers, so scanners never reach the OAuth endpoint.
   - Leave `fb.areel.org` unchanged: it is the cookie-and-owner-token edge for the web page.
2. **Connector: Public MCP URL setting + QR** (§3).
3. **FCM sender.**
   - A small plugin, or a connector contribution, that sends a data-only high-priority FCM message when a paired
     agent marked "mobile" gets a mailbox event. The message carries no content, only "you have new events".
   - Single owner, so the owner's own Firebase service-account key on the computer is fine.
   - The sender follows the P0 `webpush.mjs` approach: `node:crypto` ES256/RS256 JWT, no SDK.
4. **(Later) One-time pairing tickets** (§3.3) and an optional `session_set_model` tool (§4).

---

## 3. QR pairing with `dsh-connector`

### 3.1 Today

- No QR anywhere: I checked every local branch.
- **Settings → Tokens → New token** shows the `dsht_…` value **once**, with **Copy**.
- The agent then signs in:
  - machine clients use client credentials, then `pair`;
  - browser clients use PKCE with a hosted CIMD on the approval page, port 47615.
- One token serves one agent; the first `pair` keeps it. Off or Delete revokes it, and its sessions return to the
  user.
- The per-token **Override URL** is the Fishball *page* link. It is not the MCP endpoint.

### 3.2 v1: QR of the new token (small change)

- **New setting: Public MCP URL** (https; empty = no QR, the dialog says why). The connector checks that the host
  is in DSH's trusted hosts.
- **In the show-once dialog,** beside **Copy**, a QR of:

  ```
  fishball-pair:1?mcp=https%3A%2F%2Fdsh.areel.org%2Fapi%2Fagent%2Fmcp&token=dsht_…&name=<DSH name>[&cfid=…&cfsecret=…]
  ```

  Version prefix `1`. The `cf*` fields appear only when an Access service token is configured. They could also be
  entered once in the app instead of being placed in the QR.
- **QR encoder:** the `qrcode` npm package (as dsh-mobile uses) or a hand-written encoder. The repository has no
  build step and favours zero-dependency code (D10), so this is a dependency decision for the owner.
- **The app after scanning:**
  1. Parse the payload and check `https` and the version.
  2. Show "Pair with <name> at <host>?".
  3. Generate a device agent id (for example `fbm-<random>`, kept for life).
  4. Request a client-credentials token, which is pair-only at first.
  5. Call `pair({name: "Fishball Mobile"})`. From then on the id's access tokens have full power.
  6. Store the token encrypted with Keystore.
  7. Call `sessions_list` to prove the link.
- **Risk:** the QR *is* the full-power token. A photo of the screen is a stolen credential.
  - It is shown only in the one-time dialog, with a "don't screenshot" note.
  - Revocation is the existing Off/Delete.

### 3.3 v2: one-time pairing ticket (medium change, recommended before calling it done)

- **Pair phone** creates a ticket that expires in 5–10 minutes. The QR carries `mcp` and `ticket`.
- The app redeems the ticket once at a new endpoint (for example `POST /api/agent/oauth/pair-ticket`, rate-limited,
  no `Origin`). The connector mints a fresh token bound to the app's agent id and creates its token entry
  ("Fishball Mobile – <device>").
- The QR then leaks nothing reusable. This matches dsh-mobile's one-time code + expiry + device credential +
  revocation.
- It is a connector feature with its own black-box tests, schema rows and README section.

### 3.4 Compared with what we have

| | `fb.areel.org` owner-token link | dsh-mobile QR | Proposed connector QR |
|---|---|---|---|
| Signs in | A browser into the Fishball **web page** (cookie) | Its own gateway (cookie + device credential) | A native **agent** into the **connector API** (bearer) |
| Credential in the code | Long-lived owner token | One-time code | v1 long-lived token; v2 one-time ticket |
| Transport | Cloudflare tunnel → nginx → follower → child | LAN CA pin / tunnels | Cloudflare tunnel → main DSH (new hostname) |

These are different doors. The phone app uses the connector QR. The PWA (iOS) keeps the owner-token link.

---

## 4. Model configuration in the app

**Cleanest approach: the app owns its manager's model, and picks worker models per session. It never edits the
computer's DSH configuration.**

| What | Mechanism | Status |
|---|---|---|
| **Manager model** (the agent running on the phone) | Settings → Model: provider (DeepSeek, OpenAI-compatible base URL, Anthropic, Hydrogen), API key (Keystore), model id from the provider's model list, reasoning effort. Switching keeps the old app's rule: **switch + compact the conversation as one action** (`Backend.setModel`) | New; the old code is the pattern |
| **Default worker model** | Settings → Workers: a default `provider/model` + effort picked from the computer's live `models_list` (cached; refreshed on open). It is a phone preference, sent on every `session_start` | Connector API **exists** |
| **Per-task override** | The "New task" sheet shows the same list | Exists |
| **A running session's model** | No connector tool. Add `session_set_model` only if wanted | Gap (optional) |
| **The computer's providers and keys** | Stay in DSH on the computer | Deliberately out of scope: writing them would give the phone more power than "manager" and needs an API the connector doesn't have |
| **Desktop Fishball child's model** | `fishball-core` `model` setting | Untouched |

Why not write the DSH config:

- the connector has no such API;
- adding one would widen what a stolen token can do;
- DSH's live catalog already reflects whatever the owner configured on the computer.

---

## 5. Phone = fewer features

| In (v1) | Out (desktop only) |
|---|---|
| Chat with the manager | Task board / Projects |
| Sessions list and read | Consultant (second opinions) |
| New task (workspace, model, preset) | Heartbeat (cache warming is meaningless for a phone loop) |
| Message / redirect / stop / release | History rotation and archive machinery |
| Approval and question cards; answers | Plugins, amenities, connector, Watchdog and instance settings |
| Grants list / revoke | Skills authoring, persona editor (a fixed persona in v1) |
| Notifications (decision / done / reminder) | Several DSH targets (v1 pairs one computer; more later through the same QR flow) |
| Reminders | |
| Photo attachments in, attachment viewing | |

**Default autonomy of the phone manager:**

- Auto-answer only questions it can answer from the session's own goal.
- Auto-allow only `risk: low`. Standing grants must be low risk anyway (`grant-needs-low-risk`).
- Everything else becomes a card plus a notification.
- `dsh-connector-watchdog` on the computer keeps approving in-scope requests while the phone sleeps.

**Two managers.**

- The phone app pairs as **its own connector agent**. The desktop Fishball child is a different agent.
- Each sees only the sessions it manages.
- The connector's **Hand over to…** menu already lists every paired agent, so the owner chooses per session.
- Recommended: keep both, so the desktop Fishball is still there for desk work. The owner may retire the child later.

**What happens while the computer is off.** The workers live on the computer, so the phone manager can chat, plan,
keep reminders and queue intentions, but no session can run. The UI must show "computer unreachable — queued".

---

## 6. iOS vs Android

- **Android** is the revived app: everything in §2.
- **iOS:**
  - The old app is Android-only: Compose and Android APIs.
  - **iOS cannot host the manager:**
    - no indefinite background execution;
    - silent pushes are throttled to about 30 s;
    - Background App Refresh is opportunistic;
    - continued-processing tasks need visible, user-started work.
  - So on iOS the phone can only be a remote control.
  - **Decision:** iOS uses the planned **Home Screen PWA of `fb.areel.org`** with Web Push. This is the
    `design/mobile-app` P0–P2 plan, already proven in the simulator. It talks to the **desktop** Fishball.
- **If a native iOS app is wanted later:**
  - The cheapest route is to make `:core` **Kotlin Multiplatform**: Koog and Ktor support iOS. Then add a thin
    SwiftUI shell, with APNs for notifications through the owner's Apple Developer account.
  - It stays a client: no background manager.
  - Keep `:core` free of Android APIs from day one, as the old app already does ("pure JVM"). That keeps the option
    open at no cost.

---

## 7. Maintenance: what "one more piece of software" means

- **A second agent implementation.** The phone manager is Kotlin/Koog, not `fishball-core`. Behaviour (prompts,
  autonomy rules, card semantics) has to be kept in step by hand.
  - Mitigation: one written contract for "manager behaviour", shared by both (a new section in DESIGN.md).
- **Connector API compatibility.** The app depends on the MCP schema (`mcp-schema/`) and the revision
  `2026-07-28`. Each connector release needs an app check.
  - Mitigation: generate or check Kotlin DTOs against `mcp-schema/schema.js`, plus a contract test that runs the
    app's `:core` against a real connector in an isolated test home.
- **Android platform churn:**
  - yearly targetSdk bumps (Play and sideload installers warn on old targets);
  - foreground-service type rules;
  - notification permission;
  - vendor ROM background policies (the guidance page needs updates).
- **Release and signing:**
  - keystore custody;
  - `versionCode` discipline;
  - the `latest.json` update manifest on areel.org;
  - signed APK hosting (GitHub Releases or areel.org).
  - The repository's npm-release rules don't cover an APK, so write a short release runbook in the app repository.
- **Dependencies:** Koog (1.x, with a stability promise), Ktor, Compose BOM, CameraX/ML Kit, and the FCM client
  (Play services; it fails on devices without them, so offer UnifiedPush as a fallback only if needed).
- **Computer-side additions:**
  - the connector QR/ticket feature;
  - the FCM sender;
  - the tunnel hostname and Access policy.
  - They live in this monorepo, follow its process (black-box tests by a separate subagent, review, local commit),
    and ship with connector releases.
- **Security surface:**
  - a public route to a full-power manager API;
  - tokens on a phone;
  - QR leaks.
  - Each is mitigated above (Access service token, Keystore, one-time tickets, revocation). They still need a
    security review before going live.

---

## 8. Plan

| Step | Content | Proves |
|---|---|---|
| R0 | Find the keystore; tag `archive/search-agent-0.2a` in the old repository; Gradle sync and bump AGP/Kotlin; build and run on `fishball-pixel` | The revived app builds and self-updates |
| R1 | Tunnel hostname + `--trusted-host` + Access service token; `curl` client credentials → `pair` → `sessions_list` from outside | The Fishball network is reachable |
| R2 | Strip the search `:core`; `McpLink` + manual token entry; sessions list, read, message; approval and question cards | A useful client before any agent |
| R3 | Connector **Public MCP URL** + QR v1; scanner in the app | Pairing UX |
| R4 | Model settings (manager + default worker); Koog manager loop; autonomy policy; reminders | Phone = manager |
| R5 | FCM sender + wake/drain; optional foreground service; ROM guidance; overnight test on a real phone | "Online 24 h" |
| R6 | One-time pairing tickets; optional `session_set_model`; security review | Hardening |

**Design records to update once the owner confirms:**

- `docs/design/mobile-app/README.md`: D2 is now "revive"; D3's native step becomes this native client; and the
  two-managers choice.
- `dsh-fishball/DESIGN.md`: a new section "Phone manager".

---

## 9. Questions for the owner

| # | Question | Suggested |
|---|---|---|
| Q1 | Where is the `org.areel.fishball` release keystore? | Needed for in-place updates |
| Q2 | Tag the search agent and continue in the same repository (`Arrosam/fishball`), public as now? | Yes, same repository, tag first |
| Q3 | Public hostname for the connector (`dsh.areel.org`?) with Cloudflare Access service tokens? | Yes |
| Q4 | QR v1 with the raw token now, tickets later, or tickets only? | v1 now, tickets in R6 |
| Q5 | Wake channel: FCM with your own Firebase project, or UnifiedPush/ntfy? | FCM |
| Q6 | Keep the desktop Fishball child next to the phone manager and choose per session? | Yes |
| Q7 | Manager autonomy default: low-risk auto-allow + goal-based question answers? | Yes |
| Q8 | QR encoder: the `qrcode` dependency or hand-written? | Dependency decision, like D10 |
| Q9 | Manager model providers in v1: DeepSeek + OpenAI-compatible + Hydrogen? | Yes; Anthropic through Koog later |

---

## Appendix A. Group D: projects that run DSH on the phone itself

Kept as evidence for why the phone runs a small Kotlin manager rather than DSH plus `fishball-core`.
`fishball-core` is about 24k lines and needs about 16 `@deepseek-ai/dsh-*` peer packages, so running it means
shipping a whole DSH runtime.

| Project | Platform | How DSH runs | Background (own claims) |
|---|---|---|---|
| DSHBox (wsk-build, v1.6.0) | Android 10+ arm64 | PRoot + Debian; Node and DSH layers downloaded at first run; shims for `link()` (refused on Android data partitions) and lock writes; `node-pty` prebuilt | Foreground service + a keep-alive settings page |
| deepseek-harness-android (dphmoblie) | Android 8+ arm64 | Capacitor UI + Kotlin supervisor + Ubuntu 24.04 PRoot in the APK; `dsh web` on loopback | "Does not promise to never be killed"; a seven-vendor ROM table; documents Android 15 refusing `execve` from app data |
| dsh-mobile-apk (kelai141) | Android 8+ | Termux snapshot in a 150–160 MB APK | "Drains more battery than an average app" |
| DSH-Android (jackwener) | Android | Node 24 as `libnode.so` via JNI in a foreground-service process | **The engine stops 5 min after a task by default to save power**; "resident" is opt-in |
| dsh-Go (ccch1mneyyy) | Android; iOS in development | Flutter + Ubuntu/Node/DSH under PRoot | Vendor battery deep links |
| dsh-tether (zexadev) | Android arm64 | Node 24 + DSH in a 100 MB APK | Node "survives 30 seconds in the background"; needed a **wakelock** to keep connections with the screen off; "iOS forbids child processes" |
| dsh-ios (everettjf) | iOS 16+ | iSH-ARM64 emulator, jitless Node | "Performance is still quite limited … no further releases" |
| fish-pocket (imsai-sh) | iOS 17+ | nodejs-mobile in-process; "processes" as threads | Continues briefly in the background (Live Activity); not indefinite |
| deepseek-harness-ios (liulingfei-1) | iOS 18+ | Not DSH: a Swift reimplementation | — |

**Lessons:**

- DSH on Android works, at the cost of a Linux userland that breaks with each Android release.
- Every project ends at foreground service + battery exemption + ROM guidance.
- No project keeps Node alive on iOS.
- A small Kotlin process that wakes on FCM is far lighter than any of these.

---

## Sources

**Old app:** `/Volumes/SSD1/GitHub/fishball` @ `f4a887d`:

- `README.md`, `docs/00-stack-selection.md`;
- `gradle/libs.versions.toml`, `settings.gradle.kts`, `app/build.gradle.kts`;
- `app/src/main/AndroidManifest.xml`, `app/…/data/Backend.kt`, `app/…/data/Updates.kt`;
- `wc -l` of all `.kt` sources;
- GitHub API for <https://github.com/Arrosam/fishball>.

**This repository:**

- `dsh-connector/packages/dsh-connector/README.md` (What it serves, Tokens, Connect an agent, Plain http only on
  loopback, Session routing, MCP tools);
- `dsh-connector/packages/dsh-connector/mcp-schema/tools.js`;
- `dsh-fishball/packages/core/README.md` and `package.json`;
- root `README.md` (editions);
- `docs/design/mobile-app/README.md` @ `design/mobile-app`;
- `docs/design/fb-token-stable/README.md` @ `design/fb-token-stable`.

**Group D:**

- [DSHBox](https://github.com/WSK-build/DSHBox)
- [deepseek-harness-android](https://github.com/dphmoblie/deepseek-harness-android) (`docs/design/后台保持与恢复.md`,
  `docs/项目状态.md`)
- [dsh-mobile-apk](https://github.com/kelai141/dsh-mobile-apk)
- [DSH-Android](https://github.com/jackwener/DSH-Android)
- [dsh-Go](https://github.com/ccch1mneyyy/dsh-Go)
- [dsh-tether](https://github.com/zexadev/dsh-tether) (`README.md`, `CHANGELOG.md`)
- [dsh-ios](https://github.com/everettjf/dsh-ios)
- [fish-pocket](https://github.com/imsai-sh/fish-pocket)
- [deepseek-harness-ios](https://github.com/liulingfei-1/deepseek-harness-ios)

**Also found, not read:** DSH-APP/DSHA, Soodok/Deepseek-Harness-Local-Android,
guzhou079-arch/deepseek-harness-android, Vengisk/deepseek-harness-termux. By their descriptions, all are PRoot or
Termux runtimes for Android.
