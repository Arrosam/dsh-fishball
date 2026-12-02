# Direct replies on the Fishball page

These release-only system scenarios exercise [the direct-reply transcript policy](../../../../../docs/design/direct-reply.md) in DSH's real web UI with an isolated profile and a scripted model. They observe the transcript and native DSH controls, not the reply projector's events or state.

| Case | Observable behavior |
|---|---|
| MSG-PAGE-ST-01 | A two-step owner turn shows neither its tool-calling draft nor its streaming terminal prose; completion reveals exactly one full Markdown final. |
| MSG-PAGE-ST-02 | Owner Stop, while the second model request is gated, closes the turn without showing the earlier draft. |
| MSG-PAGE-ST-03 | Reload shows the same final and does not promote the stopped turn's draft. |
| MSG-PAGING-ST-01 | The first window shows the newest contiguous replies. DSH prepends older pages in order without showing drafts or duplicates and keeps the visible scroll anchor within 2 CSS pixels. |

The read-only private skill list tool gives the scripted owner turn a real second model request without changing any user data. Paging uses 40 turns to exceed DSH's initial history window. The driver uses wheel input and DSH's own history control, which may start loading automatically at the history edge. Legacy transcript projection remains covered separately by synthetic tests.
