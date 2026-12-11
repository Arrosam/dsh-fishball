# fishball-core tests: asks

Fishball's own question cards (`src/asks/questions.js`), the two owner-only card routes
(`/api/fishball/asks/events`, `/api/fishball/asks/answer`, `src/asks/routes.js`) and the Waiting-for-you
notices (`src/asks/notices.js`). Since NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, final: "Do not allow
cards to go directly to the user … Only Fishball may ask the user.") these are the only cards: the target
permission card store (`src/asks/index.js`, `store.js`), its `ask_user({offer_id})`, its handles, voiding,
reconciliation and turn-end escalation are removed, and with them the F-ASKCARD, MULTI-ASK, RFIX-F12 and
NODIRECT rows that drove them. The use cases and rows are in [USE-CASES.md](<USE-CASES.md>); entry
[../asks.test.mjs](<../asks.test.mjs>).

| file | rows |
|---|---|
| [world.mjs](<world.mjs>) | the store world, `FakeManager` (the live manager stand-in; high-risk.mjs's `AdmittingManager` extends it), the routes over a fake Fetch registry, `frames` (sse-wire's `sseEvents`) |
| [cases.mjs](<cases.mjs>) | ASKQ-UC-01/02, ASKQ-EP-01/02, ASKQ-BVA-01, ASKQ-DT-01, ASKQ-ST-01 (R2) |
| [notices.mjs](<notices.mjs>) | NOTICE-EP-01…04, NOTICE-DT-01, NOTICE-BVA-01/02, NOTICE-ST-01…05 (Part A of 2026-11-29, as narrowed by R2; ST-05: rows given back are announced again, once) |
| [content.mjs](<content.mjs>) (fixtures: [images.mjs](<images.mjs>)) | C1 / C3 (2026-12-10): CARD-EP-01…06, CARD-BVA-01…04, CARD-DT-01/02, CARD-ST-01…05, CARD-PROMPT-EP-01: a card's context, a question's detail, the card's images (formats, list, the GET image route, refusals, caps, image:n references, copies and their deletion on settling), older records, the prompt |
| [composer.mjs](<composer.mjs>) | approach D (the owner, 2026-12-11): answers sent from DSH's composer as one ordinary owner message: CARD-COMPOSER-EP-01…05, -BVA-01…06, -DT-01…05, -ST-01…03, CARD-REFUSED-EP-01 / -ST-01 (the block, a refusal's reason on a given-back answer (D1), the open header, which messages settle — none without a header line (A1), card and question states, projected cards, approvals, the description (A2)); the real-manager rows are ../manager/question-composer.mjs |
| [high-risk.mjs](<high-risk.mjs>) | H3 and B1 (the user, 2026-11-30 / 12-01): HR-SHAPE-EP-01, HR-BIND-EP-01/02, HR-APPROVE-DT-01, HR-APPROVE-BVA-01, HR-GATE-EP-01…03, HR-GATE-DT-01, HR-GATE-ST-01 (with HR-BIND-ST-01), HR-BIND-DT-01, HR-BRIDGE-EP-01: ask_user's approve flag and request binding, what records an approval, the gate on approval_answer / prompt_answer (ON and OFF), give-back, and the real bridge's façade schemas and plugin client |

## How it is observed

[world.mjs](<world.mjs>): the question cards bound to the current DSH (`fishball-test-helpers/bind`) over a
real table (storage-domain on storage-json), owned by a fixed manager session; no live agent, so answers that
need Fishball's agent are the system rows' (../manager/question-cards.mjs). Routes are driven with real
`Request`/`Response` objects over a fake Fetch registry; a recording stand-in service shows what the answer
route passes on and how each answer maps to a status. The notices record their target calls.

The system half of R2 (a polled permission offer or a `permission-escalated` notice never makes a card or a
notice; no escalate at a turn end; no target `ask_user`) is ../wire/permission-handoff.mjs and
../wire/multi.mjs (PERMISSION-NODIRECT-*, MULTI-ASK-SYS-*, MULTI-TOOL-EP-01).
