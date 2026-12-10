# Zero-config pairing: "No pairing code was made (no-public-url)", diagnosis and fix plan

Stage 1 (可行性与方案) only. Nothing is fixed here. Base: \`feat/zero-config-pairing\` = \`staging\` = \`00faa76ac\`.

## 1. Symptom

The owner reported this on 2026-12-11. In the main DSH, open Fishball connector settings, then **Access tokens**, then **Pair phone**.
The dialog says *"No pairing code was made (no-public-url)."* No QR appears. The owner restarted DSH before trying again.

## 2. Root cause

**The DSH process that runs the connector's server side is older than the merge.** Its browser side is new. The staging code
has no path that returns \`no-public-url\` from Pair phone.

### 2.1 Where the message comes from

| Piece | Where | What it does |
|---|---|---|
| Dialog text | \`dsh-connector/packages/dsh-connector/client.js:277\` (\`phone.failed\`), rendered at \`client.js:733\` | Shows \`No pairing code was made ({code})\` with the \`code\` from the pair route's answer. Only \`no-endpoint\` has its own words (\`client.js:687\`). |
| Route | \`src/settings-page/routes.js:67-72\` | Passes \`pair()\`'s \`{ok:false, code}\` on as a refusal. |
| **Throw site (old code, still loaded)** | \`src/phone/index.js:106\` at \`cf39f3843\` (M3, the staging tip when the process started): \`if (now.reason !== null) return { ok: false, code: now.reason }\` | M3's Pair phone needed a Public MCP URL. |
| Trigger condition (old code) | same file, \`:79\`: \`reason = !url.set ? READY_REASON.noPublicUrl : …\` (\`'no-public-url'\`, \`src/phone/constants.js:10\`) | The owner has no Public MCP URL set, so \`url.set === false\`. |
| Same logic on staging now | \`src/phone/index.js:88-96\` still computes \`reason\`, but only \`state()\` uses it (\`:197-198\`). The new \`pair()\` (\`:154-175\`) never reads it. | Its only refusals are \`no-endpoint\` and \`operation-failed\`. |

Old servers never showed this message because the old client disabled the button whenever \`phone.ready !== true\`
(\`client.js:752\` at \`862183da2\`). The **new** client (\`client.js:891-893\`, "always available") enables the button and posts to the
route, and the **old** server refuses with \`no-public-url\`. The message only appears with this mix of versions.

### 2.2 Evidence that the server is stale

- The GUI listener \`127.0.0.1:54679\` belongs to **PID 37019** (\`lsof\`). That is the only DSH process with
  \`dsh-connector/packages/dsh-connector\` files open. Its working folder is \`~/.dsh\`, which is the real profile \`web\`.
- \`~/Library/Application Support/DSH/launch-logs/launch-0000000000000000.json\`: the newest run of profile \`web\` started at
  **2026-12-11 02:20:28 NZDT**. The launch log prints \`dsh web: http://127.0.0.1:54679\` for that run, and logs \`(node:37019)\` at 02:27.
  No launch was recorded after it.
- \`staging\` was fast-forwarded to \`00faa76ac\` (zero-config) at **2026-12-11 04:40:32 NZDT** (\`git reflog staging\`). The connector
  files have that mtime.
- The profile loads the connector through \`link:\` to the main checkout (\`~/.dsh/profiles/web/package.json:18\`). So the code on disk is
  current, but Node's ES module cache in PID 37019 still holds the 02:20 server modules. Client bundles are fetched again
  (client-plugin HMR or page reload), so the browser has the new \`client.js\`.

Conclusion: the "restart" the owner did did not replace PID 37019. It may have been a page reload, a plugin reload, or a restart of
another window or instance. Other DSH processes are running: 572, 1052 and 7643, and none of them has the connector loaded.

### 2.3 The next failure, hidden behind this one: \`qrcode\` is not installed

A real restart would **still show no QR**. The message would read *"No pairing code was made (operation-failed)."*

- \`pair()\` loads the QR drawer first (\`src/phone/index.js:157\`, \`src/phone/qr.js:34-38\`, \`import('qrcode')\`).
- \`qrcode@1.5.4\` is declared in \`dsh-connector/packages/dsh-connector/package.json:66\` (added in \`8fa8b91f1\`, 2026-12-09). It is **not
  installed anywhere** that the linked connector resolves from. The connector resolves through its real path, so Node looks in the
  repo root \`node_modules\`, and \`qrcode\` is missing there, in the package folder and in the profile. The root \`package-lock.json\` has
  no \`qrcode\` entry, so \`npm install\` was not run or committed after the dependency was added. The profile's \`link:\` specifier means
  pnpm does not install the linked package's dependencies.
- The test suite hid this. In \`tests/phone/zcp.test.mjs\`, **every** \`pair()\` row (ZCP-PHONE-UC-01 main / A1 / E1 / E2 / "pair opens
  the tunnel") is skipped as "a known environment gap" (\`tests/phone/zcp-subject.mjs:11-13\`). The stage-1 run showed 462 pass and 5 skipped.

### 2.4 The zero-config code itself is sound without a public URL

I checked the root-cause categories you asked about:
- (a) A code path that still needs a public URL in Same Wi-Fi/LAN mode: **no**, not on staging. \`pair()\` → \`codes.issue()\` → \`sync()\`
  → \`link.configure(linkPlan())\` → \`link.endpoints()\`. \`linkPlan()\` (\`src/phone/index.js:130-137\`) needs only the mode, plus a
  tunnel hostname when a credentials file is set.
- (b) The default mode needs a URL: **no**. \`phone.connection\` defaults to \`auto\` (\`src/settings/schema.js:45\`, also
  \`src/phone/index.js:134\`). Auto with no tunnel lists only \`lan@<ip>:<port>\`. The owner's Mac has \`192.168.31.65\`, so it has an endpoint.
- (c) QR generation needs a relay endpoint: **no**. The relay endpoint appears only when \`tunnelHost !== null\`.
- I verified this with \`qrcode@1.5.4\` installed in a temporary folder (\`/tmp/zcp-qr\`) and symlinked into the worktree's package
  \`node_modules\`, then removed. \`tests/phone/zcp.test.mjs\` then gave **466 pass, 0 fail, 1 skip** (E3, which runs only when \`qrcode\` is
  missing). That includes ZCP-PHONE-UC-01 "nothing configured" → \`{ok, payload, svg, endpoints…}\`.

## 3. Fix plan

### F1: Restart the process that actually serves the GUI (owner, no code)

Quit DSH.app fully (⌘Q, or make sure PID 37019 is gone), then start it again. To check it worked: \`launch-logs/launch-*.json\` gets a new \`runs[0].at\`, and
\`lsof -nP -iTCP:<gui port> -sTCP:LISTEN\` shows a new PID. **Do F2 first**, or the dialog will just change to \`operation-failed\`.

### F2: Install \`qrcode\` in the workspace and record it in the lockfile (repo change, one commit)

- At the repo root, run \`npm install\` (no other arguments). This makes npm record \`qrcode@1.5.4\` and its dependencies (\`dijkstrajs\`, \`pngjs\`,
  \`yargs@15\` and its tree) for the \`dsh-agent-connector\` workspace and install them into the root \`node_modules\`. The linked
  connector resolves from there.
- Review the \`package-lock.json\` diff. It must add only \`qrcode\` and its tree. If npm re-resolves other packages, stop and report.
- Commit \`package-lock.json\` alone on a fix branch off \`staging\`.
- Published installs are unaffected: pnpm installs \`qrcode\` as a normal dependency of \`dsh-agent-connector\`.

### F3: Stop the suite from silently skipping Pair phone (tests; needs the owner's decision, see Q2)

After F2, the skipped \`pair()\` rows run in this checkout. Options:
1. Make \`qrcodeMissing()\` a **failure** in the connector package run, while keeping E3 as the only row that simulates a missing
   drawer, with a module stub instead of the environment.
2. Leave it as it is and rely on F2.

Option 1 is recommended: the skip is what let this reach staging. A separate test subagent writes the change, following the repo rules.

### F4 (optional): Make a stale server obvious (client, small)

When the browser's \`client.js\` is newer than the server, the state route has no \`phone.connection\`, which the zero-config server
always sends (\`src/phone/index.js:186\`). The Pair phone dialog could then say "Restart DSH to finish the update" instead of
showing a bare code. This is new behaviour, so the owner has to agree to it (Q3).

### F5 (optional): Log a missing QR drawer at start (server, small)

Keep loading \`qrcode\` lazily, because the design says the connector's start must not fail. At \`createPhone\` time, try to resolve it once
and \`logger.warn\` if it is missing. Then the gap shows in the log before anyone presses the button.

## 4. Modules touched

| Fix | Files |
|---|---|
| F2 | \`package-lock.json\` (root) only |
| F3 | \`dsh-connector/packages/dsh-connector/tests/phone/zcp-subject.mjs\`, \`zcp-phone-cases.mjs\` (test subagent) |
| F4 | \`dsh-connector/packages/dsh-connector/client.js\` (Pair phone dialog, en/zh strings, \`PAIR_FAILURE\` map) |
| F5 | \`dsh-connector/packages/dsh-connector/src/phone/index.js\` or \`qr.js\`, \`src/phone/constants.js\` (LOG text) |

No change to \`link.js\`, \`exchange.js\`, \`tunnel-origin.js\`, settings defaults or the QR v2 format.

## 5. Risks

- **The lockfile diff grows.** A root \`npm install\` may also re-resolve unrelated packages. Mitigation: review the diff, and
  \`npm install --package-lock-only\` first if it is noisy.
- **macOS firewall.** The first LAN listener bind can trigger the "accept incoming connections" prompt for DSH.app. If the owner
  denies it, Same Wi-Fi silently fails on the phone even though a QR is shown.
- **Several DSH instances.** PIDs 572, 1052, 7643 and 37019 are all running. Restarting the wrong one repeats the symptom.
- **Phone side.** The QR is v2 (\`fishball://pair?v=2…\`). The phone app must support v2 and the exchange route; that has not been
  verified in this stage.
- **More stale state after the restart.** Codes issued by the old process are in memory only, so they are lost on restart. That is harmless.

## 6. Open questions for the owner

1. **Q1:** Which restart did you do (page reload, plugin reload, ⌘Q)? PID 37019, started 02:20 NZDT, is still serving
   \`127.0.0.1:54679\`. Is that the "main DSH" you meant?
2. **Q2:** F3: should a missing \`qrcode\` fail the connector test run (recommended), instead of being skipped as an environment gap?
3. **Q3:** F4/F5: do you want the "restart DSH to finish the update" hint and the start-up warning, or only F1 and F2?
4. **Q4:** May I run \`npm install\` at the repo root? It writes \`node_modules\` and \`package-lock.json\` and needs the network.
