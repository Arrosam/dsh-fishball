# Connector override as name shadowing: Stage 1 UI design

> **Removed (the owner, 2026-12-22):** the feature this document designs is gone from the connector, and so is its
> only consumer, `dsh-connector-watchdog` ([release note](<../../releases/unreleased.md>)). Kept as history.

Status: **UI design only** (stage 1 of the feature-dev flow, next to [PLAN.md](<PLAN.md>)). Nothing here is implemented.
Base: branch `design/override-name-shadowing` at `1ec0ea07` (staging `994da392`).
Scope: the connector settings page's **Tool overrides** tab (PLAN M2) and the **Watchdog** tab's "Supervise new sessions" row (PLAN M3's visible part).
Mockup: [ui-mockup.html](<ui-mockup.html>) (clickable, self-contained, open it in a browser) and the screenshots in §5.

## 0. Decisions at a glance

| # | Decision | Follows |
|---|---|---|
| D1 | The **Tool overrides tab stays** (same id `overrides`, same label "Tool overrides" / "工具覆盖") and becomes **read-only**. It lists, per built-in tool name that has at least one plugin registration, which tool is exposed and which are shadowed. | PLAN Q6 (recommended), Q10 (make interception visible) |
| D2 | Removed from the tab: the per-row **switch**, the **Mode** tag and its (i), the card's purpose line. The `disabledOverrides` setting has no UI. | PLAN Q1, Q6 |
| D3 | Built-in tools nobody shadows are **not listed** (no 20-row "Built in · Active" filler). No tool shadowed → "No overrides". | owner convention: data only |
| D4 | The Watchdog card keeps its label **"Supervise new sessions"**, its switch and its staged Save. Only the switch's **(i) tip** changes: it now says agents' `session_start` *is* Watchdog's, instead of "sessions … are supervised". | PLAN mechanism 2, Q9 |
| D5 | No new screen, dialog, drill-down or link. Hence no new back/close button and no new transition. | owner convention |

## 1. Today (994da392), for the diff

- **Tool overrides tab** (`client.js` `OverridesTab`): tab purpose "Plugins that hook the connector's built-in tools. Switch one off to skip it."; one card "Tool overrides" with purpose "Each plugin hook on a connector tool, with its own switch."; one `kit.Item` per override `<namespace>:<tool>`: name = tool (mono), sub = plugin, end = Mode tag (Wrap / Replace) + (i), state (Active / Shadowed / Off), switch (saves `disabledOverrides` at once).
- **Watchdog tab** (`client.amenities.js` `WatchdogCard`): card "Watchdog"; rows Judge model, "Supervise new sessions" (switch, staged, Save/Discard footer), tip `t.cn.wd.superviseAll`.

## 2. Tool overrides tab under shadowing

### 2.1 Layout (one card, groups of rows)

```
[Access tokens] [Sidebar] [Watchdog] [Tool overrides] [Advanced] [About]      ← SettingsPage tabs, unchanged
Plugin tools registered under a built-in tool's name. Only the last registered is exposed.   ← tab purpose (changed)
┌ Tool overrides ─────────────────────────────────────────────┐              ← card title; purpose line removed
│ session_start                                               │              ← group header: built-in name, mono
│   acme-session-tools                          ● Active      │              ← newest visible registration
│   0.3.1                                                     │
│   dsh-connector-watchdog                      ● Shadowed    │  (dim)       ← older registration
│   1.2.0                                                     │
│   Built in                                    ● Shadowed    │  (dim)       ← the connector's own tool, always last
│   dsh-connector                                             │
│ ─────────────────────────────────────────────────────────── │
│ approval_answer                          (next group, same shape)          │
└─────────────────────────────────────────────────────────────┘
```

- **Groups**: one per K1 core tool name with ≥ 1 shadow registration (live, or quarantined, §2.2), in K1 `tools/list` order (the order the caller sees). `pair` never appears: it is not shadowable (PLAN Q3).
- **Rows in a group**: the plugin registrations **newest first** (the registry's sequence number, PLAN Q2), then the **Built in** row last. So the reading order is the resolution order: the first row in a non-fault state is the exposed one.
- **Row** = `kit.Item`: `name` = plugin package name (Built in row: the word "Built in"); `sub` = plugin version, mono (Built in row: `dsh-connector`); `end` = `kit.StateLine`; `dim` for every row that is not exposed. No switch, no tag, no (i).
- **Exactly one row per group is Active.**

### 2.2 Row states

| State | When | StateLine tone | Word EN / ZH | dim |
|---|---|---|---|---|
| Active | the exposed tool of the name (newest visible shadow; the built-in when no shadow is visible) | ok | Active / 生效 (existing `w.active`) | no |
| Shadowed | visible, but a newer visible shadow exists; or the built-in while any shadow is visible | idle | Shadowed / 被遮蔽 (existing `overrideState.shadowed`) | yes |
| Quarantined | the registration exists but C-EXT quarantined its plugin (PLAN §2.1 fallback) | bad | Quarantined / 已隔离 (**new**) | yes |

A disposed registration (toggle off, plugin unloaded) leaves the list. When the last shadow of a name leaves, the group leaves. "Off" (`disabledOverrides`) no longer exists (D2).

### 2.3 Data (state route `overrides`, replaces today's flat rows)

```js
overrides: [                       // only names with ≥ 1 shadow registration, K1 tools/list order
  { tool: 'session_start',
    rows: [                        // newest first; the built-in last
      { plugin: 'acme-session-tools',     version: '0.3.1', state: 'active' },
      { plugin: 'dsh-connector-watchdog', version: '1.2.0', state: 'shadowed' },
      { builtIn: true,                                      state: 'shadowed' },
    ] },
]
```

`state` ∈ `active | shadowed | quarantined` (src/overrides `OVERRIDE_STATE` rewritten; `disabled` and `mode` removed). The page re-reads it with the existing state poll (`client.js` "How often the page re-reads the connector's read-only state"), so flipping Watchdog's toggle shows here on the next poll; no push, no animation.

### 2.4 Copy changes (`client.settings-kit.js`, `client.js` local dictionary)

| Key | EN | ZH | Change |
|---|---|---|---|
| `l.cn.overrides` | Tool overrides | 工具覆盖 | unchanged |
| `p.cn.overrides` | Plugin tools registered under a built-in tool's name. Only the last registered is exposed. | 以内置工具同名注册的插件工具。只暴露最后注册的一个。 | changed |
| `l.cn.card.overrides` | Tool overrides | 工具覆盖 | unchanged |
| `p.cn.card.overrides` | — | — | **removed** (repeated the tab purpose) |
| `l.cn.ov.mode`, `t.cn.ov.mode` | — | — | **removed** |
| `overrideMode.wrap`, `overrideMode.replace` | — | — | **removed** |
| `overrideState.shadowed` | Shadowed | 被遮蔽 | unchanged |
| `overrideState.quarantined` | Quarantined | 已隔离 | **new** |
| `w.builtIn` | Built in | 内置 | reused |
| `w.active` | Active | 生效 | reused |
| `w.noOverrides` | No overrides | 没有覆盖 | unchanged |

All new/changed strings are proposals for the owner to approve (AGENTS: no model-written UI text without approval).

### 2.5 What goes away in code (M2)

`OverridesTab`'s `useImmediate`, `toggle`, `off`, `kit.Switch`, the Mode `KitTag` + `InfoTip`; `SETTING_PATH.disabledOverrides`; `OVERRIDE.modeKey`/`disabled`; `DATA.override` stays as the group's hook (value = tool name). The card has no `saved` tag any more (nothing is written from this tab).

## 3. Watchdog tab: "Supervise new sessions"

- Label, switch, default (on), staged Save/Discard footer and the field `superviseAllStarts`: **unchanged** (PLAN Q9).
- Card purpose "The judge model, and which sessions Watchdog supervises." / "判断模型，以及 Watchdog 监督哪些会话。": unchanged; still true.
- **Tip `t.cn.wd.superviseAll` changes**, because what the switch controls is now "whose session_start agents get", not "a brief after start":

| | EN | ZH |
|---|---|---|
| today | On: sessions an agent starts with the connector's session_start and manages are supervised, with title and message as purpose. Handed-over sessions and sessions started in DSH are not. Default on. | 开启：agent 通过 connector 的 session_start 启动并管理的会话受监督，以标题和消息为目的；移交的会话和在 DSH 中启动的会话不受监督。默认开启。 |
| **proposed** | On: agents' session_start is Watchdog's. It starts the session as the built-in one does and supervises it, with title and message as purpose. Handed-over sessions and sessions started in DSH are not supervised. Default on. | 开启：agent 使用的 session_start 是 Watchdog 的。它像内置的一样启动会话，并以标题和消息为目的监督该会话；移交的会话和在 DSH 中启动的会话不受监督。默认开启。 |

  It deliberately does not say "shadow" or "override": the owner sees that word in the Tool overrides tab, which is where the exposure state lives.
- **No status on the Watchdog card** (whether Watchdog's `session_start` is actually the exposed one). The switch shows the setting; the Tool overrides tab shows the truth (another plugin newer than Watchdog, or quarantine). Putting a second copy of that state on the card would also need the connector's state route inside the amenities card (`members.Watchdog` reads only its member form today). See UI-Q3.
- Tests that pin the tip text (`tests/support/settings-constants.mjs` `superviseAllTip`, `tests/amenities-settings/watchdog-card.test.mjs`) change with it (M5 test subagent, from this text).

## 4. Owner conventions checklist

| Convention | How this design meets it |
|---|---|
| Only titles / data / necessary labels | Tab purpose is one line stating the rule that orders the data; the card purpose line, the Mode tag and its (i) are removed; rows are name, version, state. Unshadowed built-ins are not listed. |
| Back/close at the opener's position | No new screen, dialog or popover is introduced; nothing to close. The tab is reached by the existing tab bar. |
| Simple transitions | None added: list updates on the existing state poll; the switch keeps the kit's own transition. |

## 5. Mockup and screenshots

[ui-mockup.html](<ui-mockup.html>) imitates the kit's SettingsPage / Card / Item / StateLine / Switch with plain CSS (layout-accurate, not pixel-accurate). The dashed red **Mockup scenario** bar is *not* part of the design; it simulates connector state. Clickable: tabs; Watchdog switch → Save/Discard → the Tool overrides tab follows the saved value. Query parameters preset a state: `tab=overrides|watchdog`, `supervise=off`, `other=1`, `quar=1`, `lang=zh`, `tip=1`.

1. Default: Watchdog's toggle on, Watchdog's `session_start` exposed, built-in shadowed.
   ![Tool overrides, Watchdog exposed](<shot-1-overrides-watchdog.png>)
2. A second plugin registered `session_start` after Watchdog: it is exposed; Watchdog's and the built-in are shadowed.
   ![Tool overrides, two plugins](<shot-2-overrides-two-plugins.png>)
3. Watchdog's shadow quarantined: the built-in is exposed again.
   ![Tool overrides, quarantined](<shot-3-overrides-quarantined.png>)
4. Watchdog's toggle off (saved), no other shadow: empty state.
   ![Tool overrides, empty](<shot-4-overrides-empty.png>)
5. Watchdog tab with the proposed tip open.
   ![Watchdog tip](<shot-5-watchdog-tip.png>)
6. ZH copy of state 2.
   ![Tool overrides, ZH](<shot-6-overrides-zh.png>)

## 6. Open questions for the owner

- **UI-Q1 (= PLAN Q6).** Read-only list (this design) or keep a per-row switch? If kept: the switch sits at the row's end after the StateLine, saves `disabledOverrides` at once as today, ids `<namespace>:<tool>` so old choices carry over; a switched-off row shows "Off" / "关闭" (idle, dim) and is never exposed. The Built in row has no switch.
- **UI-Q2.** Approve the wording in §2.4 (tab purpose, "Quarantined" / "已隔离") and §3 (tip).
- **UI-Q3.** Should the Watchdog card show anything when the toggle is on but Watchdog's `session_start` is not the exposed one (shadowed by a newer plugin, or quarantined)? This design: no, the Tool overrides tab is the single place.
- **UI-Q4.** Keep the tab name "Tool overrides" / "工具覆盖" (the owner's term "override"), or rename (e.g. "Shadowed tools")? This design keeps it: same tab id, same place, no new word.
- **UI-Q5 (for M3).** Does Watchdog register its shadow while the judge model is unset (Watchdog "off")? It decides whether state 1 or state 4 shows on a fresh install with the toggle at its default on. Not a UI choice; listed because the tab makes it visible.

## 7. Hand-off to stage 2 / development

- M2 implements §2 (client.js `OverridesTab`, copy in client.settings-kit.js, state shape in `src/settings-page/constants.js` and `src/wire/index.js` `settingsState`).
- M3 changes only the tip text of §3 in client.settings-kit.js (EN/ZH) besides its Watchdog work.
- M4/M5 test subagents test from §2.2–§2.4 and §3 (states, ordering, empty state, no switches, tip text).
