# SMART-PROMPT.md

> Original Fishball brief. Product statements below record the brief at the time, not current
> installation or development instructions. See the [monorepo README](../README.md) and
> [Fishball design](DESIGN.md) for current guidance.

## Project (original brief)
- Goal: a general, always-on personal-assistant agent named **Fishball**, built on DSH, that manages the user's daily life and work.
- The project is a from-scratch rebuild. The user rejected the earlier direction and wants the current code deleted. The design/architecture plan lives in `DESIGN.md` (numbered sections, e.g. §4 plugins, §7 capabilities, §7a permissions, §10 button, §16 safety limits, §28).
- The original implementation split Fishball and the connector across repositories. They now live in
  one monorepo with the hosted instance bridge. The public MCP boundary still applies.
- Fishball is a standard DSH plugin. It installs into the profile the user chooses and has no profile of its own. Its session folder is `~/.dsh/fishball/assistant`.
- Once installed, it replaces the DeepSeek Harness logo/brand button in the DSH sidebar with a Fishball icon. Clicking the icon opens the Fishball session.
- Fishball does not fully adopt DSH's global profile. It enables, disables and adds plugins for itself only, never for the whole DSH process. Adding a plugin needs the user's approval through DSH's normal permission escalation request.
- Plugins that feed Fishball must be standard DSH plugins that can be enabled in Fishball only.
- It has exactly one session, which always accepts steer messages: every arriving message steers the current session.
- Other agents/sessions can message Fishball on their own. Fishball can send messages into other sessions, start new sessions, and register hooks that tell it when a session finishes.
- Model: uses DSH's settings. The context window defaults to the default model's size, and the user can set a smaller one.
- Role: an information processing centre that does no work on its own (the user's summary: "processes information, does no work"). Its prompt should state this role explicitly. Its inputs are users, online search, other agent sessions, and hooks from installed plugins.
- Capabilities: no local file writes. Plugin tools that save files are not exposed to Fishball at all. Everything else is allowed, including browser use and computer use through plugins.
- Permissions exception: every permission request from another session always goes to Fishball. Fishball may approve requests only when the user has explicitly allowed it, through messages in the user's chat with Fishball (no settings file, no fixed list). With an allowance, it auto-approves what it judges low-risk and asks the user about high-risk requests. Without one, it asks the user about everything. It asks with its own card, in its own words, and answers the request itself (the user, 2026-11-30: only Fishball asks the user). The low/high-risk rubric lives in its prompt.
- It exposes a hook, so users can write plugins that add hooks to it.

## Vocabulary
- DSH: DeepSeek Harness, the host platform/runtime the agent runs on. It has a global profile, plugins, sessions and hooks.
- Fishball: the name of the assistant agent/plugin and of its session.
- "V1": the earlier Fishball version, which the user uses as the visual reference (e.g. for the logo/icon).
- "connector-fishball plugins": `dsh-connector` and `dsh-fishball`.
- `dsh-agent-connector` and `dsh-connector` are the same plugin.
- "session": a DSH agent session.
- "steer" / "steer message": a message that is injected into Fishball's running session.
- "hook": DSH's mechanism for receiving events or messages, such as when a session finishes. Plugins can add hooks.
- "permission": a permission request raised by a session. Fishball can approve these for other sessions once the user has allowed it.
- "weak constrained by prompt": a constraint enforced softly through the agent's prompt (its instructions), not through a hard-coded mechanism.

## Preferences
- For big changes, the user wants a design/architecture plan to review before any implementation or code deletion.
- The user answers the agent's open questions by quoting each question with the answer after it.
- When an agent's questions are unclear, the user asks for plain-language explanations.
- The user historically tested changes by updating plugins in their local DSH install. Agent-run
  checks use isolated DSH homes instead.
