# Unreleased

Changes on the development branch after [1.3.1](<1.3.1.md>). Move them into `<version>.md` when a version is
released, and update the links to this file.

## Incompatible changes

- **The connector's two extension services are removed: `dshConnectorSessions` and `dshConnectorToolOverrides`**
  (the owner, 2026-12-22). This breaks every third-party plugin that injects either service. There is no
  replacement.
  - **`dshConnectorSessions`** is gone with all its members: `delegates` (deciding a managed session's permission
    requests before its manager), `rootOf`, `managerOf`, `read`, `stop`, `start` (with `afterManaged`),
    `startInput`, `startOutput` and `startDescription`.
  - **`dshConnectorToolOverrides`** (`apiVersion: 2`) is gone: a plugin can no longer register a tool under a
    built-in tool's name. The built-in tools are always the connector's own. The connector page's **Tool
    overrides** tab and the `overrides` field of its settings state are gone too.
  - **Types:** `host-services/sessions.d.ts` and `host-services/overrides.d.ts`, and their exports.
  - **`dsh-agent-connector/mcp-schema`:** `DELEGATE_OUTCOME`, `SETTLED_BY.delegate`, and the optional `delegate`
    field of a permission offer and of a settlement. Permission requests of a managed session always go to its
    manager.
  - **What an affected plugin sees:** a plugin that waits for a removed service (`ctx.inject([...])`) stays
    pending without an error; one that reads it directly (`ctx.get(...)`) gets `undefined`.
  - **Versions affected:** `dshConnectorSessions` shipped in `dsh-agent-connector` 1.1.0-alpha.1 to 1.3.1,
    `dshConnectorToolOverrides` in 1.2.0-alpha.1 (v1) and 1.3.0 to 1.3.1 (v2). Every later version is without them.
  - **Unchanged:** `dshConnectorTools` (a plugin's own `<namespace>.<name>` tools and events),
    `dshConnectorHandover`, `dshConnectorTokens` and `dshConnectorUi`.

- **A command-prefix grant no longer covers a call that asks for `danger-full-access`.** Such a call is always offered
  again, even when its command matches the prefix. An exact grant is unchanged.

## Changes

- **New tasks get their own task session at once** (`taskSessions` is now on by default). A stored `false` is kept, and
  existing tasks get no session.
- **A task session that failed to start is not retried automatically**, not even by a restart. Its Project session (the
  main chat for a Default task) is told once and decides whether to start it again or ask you.
- **Task sessions lead the work and approve it.** They allow low-risk, reversible requests that serve the task's goal on
  their own. Fishball's main chat and Project sessions can no longer start or direct work sessions. High-risk requests,
  `danger-full-access` always among them, still need your card.
- **Task sessions have their own model and reasoning effort** in Fishball's settings; unset follows the main chat.
- **Watchdog and the Consultant are removed.**

## Upgrade notes

- **After an upgrade from 1.3.1, a model you chose only in Fishball's own setting is no longer used.** Fishball follows the
  default model of the DSH it runs in, which is `deepseek-flash` unless you changed it. To keep your earlier model, open
  Fishball, go to **Settings → Fishball → General** and choose it once under **DSH default model → Model** (in Chinese:
  **设置 → Fishball → 常规**, **DSH 默认模型 → 模型**). Until you choose a model, a Fishball without a DeepSeek key cannot
  run any turn, and the error asks for a DeepSeek key.

- A Project from before Project sessions has none until it is started, on the board or by the main chat; until then its
  workers' events wait. The main chat is told once when something waits.
- A watch armed in 1.3.1 on a task without a session tells that task's Project session (the main chat for a Default task)
  when it fires.
- **You cannot go back to 1.3.1 after this version.** The task board, the card records and the main chat's log are in newer
  formats that 1.3.1 refuses, so neither Fishball nor the task board starts there; the files themselves are not damaged. Back
  up the whole DSH profile and data folder before you upgrade, and restore all of it together to go back.
- Update the connector in each linked DSH too. An older one does not tell Fishball that a session runs with full access, so
  such a session's requests are judged by their call alone.
- Permission requests for computer use now show only in the session that asks, never in Fishball.

- A `dsh-connector-watchdog` you added yourself still loads after the upgrade but does nothing: it has no tools and
  supervises nothing, whatever its **superviseAllStarts** setting says, and it does not say so. Remove it with
  `dsh plugin --profile <profile> remove dsh-connector-watchdog`.
