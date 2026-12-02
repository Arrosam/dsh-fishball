# Task review in Waiting for you

[Mockup](mockup.png) — BrowserSkill captured in the Fishball child of isolated `dev-1`, generation 45, based on `157a9926`. The card and sample question are synthetic; the surrounding chat is the lab UI.

The mockup predates Samuel’s final direction. The implementation uses the existing question-row layout, with a distinct checklist icon and violet background instead of a nested permission card. Reject opens a feedback field and does not decide the review until the owner submits. Both Task Board views show only the compact Awaiting review status; the native task card still quotes into chat.

[Live review and question rows](live-panel.png) · [Live rejection form](live-feedback.png)

> BrowserSkill, isolated `dev-1`, generation 47. The slot ran a snapshot of the review change later committed as `82e0216f` (controller base `9a66a6c7`), DSH `0.2.2-rc.3`, lab model `agnes-2.5-flash`. Synthetic reviews were seeded in the stopped slot’s board store. After restart both reviews appeared alongside a real `ask_user` question. Clicking the native board title inserted a composer quote. Reject opened required feedback; Send back removed its row and moved the task to Todo. Approve removed the other row and moved its task to Done. Neither decision inserted a quote or consumed the question. Native and embedded open-only status bars were checked separately by scripted tests.
