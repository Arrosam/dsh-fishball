# Mail triage settings — real DSH evidence

Captured with BrowserSkill in a hosted Fishball child on DSH 0.2.2-rc.3, using synthetic provider metadata and mail-ledger state in disposable /tmp homes. No real mailbox, provider request or wake was exercised. The native Plugins panel scrolls separately from the document, so these are viewport captures, not stitched images.

| Capture | Comparison with the approved mockup at `2c71366b` |
| --- | --- |
| [Default Shadow](01-default-shadow.png) | Matches the Status / Monitoring card hierarchy. Monitoring defaults to Shadow at 30 seconds; Status shows effective Off until a mailbox is configured. Account and Inbox are read-only; no credential picker. |
| [External disclosure blocked](03-external-disclosure-blocked.png) | The provider/model draft, saved label, required checkbox, disabled Save and available Discard correspond to mockup 03. The independent wake-header checkbox remains visible. Digest has an explicit owner time zone. |
| [Saved route unavailable](04-saved-model-unavailable.png) | The real API reports the stale route separately from the watch state and displays real held, overdue, manual-review and unconfirmed counts. The picker retained the same route as “saved, unavailable” with no fallback. |
| [Advanced and Review](05-advanced-and-review.png) | Advanced folds as in mockup 05, but quiet hours and always-wake senders are read-only: the pilot has no enforcement or verified sender identities for them. Review shows batch metadata without mail headers. |

The real row uses the native DSH header, icon, theme and controls. The captures use the child's dark theme; the approved mockup uses light. Mockup 02's on-device route is not represented as trusted: rc.3 cannot attest a stock route, so every selected route uses the external/unverified disclosure. The pilot has no Mailboxes section.

Browser checks covered the default form, route selection, Save blocked before excerpt consent, independent consent toggles, held counts and expandable Review. The browser Save attempt was interrupted when its fixture stopped. A separate real rc.3 owner HTTP POST and subsequent GET confirmed that the route and revision persisted (owner HTTP 200; anonymous GET 401).
