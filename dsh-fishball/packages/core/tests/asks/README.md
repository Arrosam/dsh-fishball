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
| [composer.mjs](<composer.mjs>) | the native-composer change (the owner, 2026-12-11, R7): answers only through the answer route's admitted reply; approach D's `[ask:]` messages and every ordinary message settle nothing; a provider's refusal at admission gives the answers back with its reason (not retried), a gone provider keeps the reply; the description and persona: CARD-COMPOSER-DT-01, -DT-05, -EP-04…06, -ST-01/02, CARD-REFUSED-EP-01, -ST-01/02, -DT-02…04; the real-manager rows are ../manager/question-composer.mjs |
| [attachments.mjs](<attachments.mjs>) | the composer's images and files ride with a card answer (the owner's send-back, 2026-12-11, CORE-1…5): ATTACH-SHAPE-EP-01 (attachmentPartsOf: 6 valid / 20 malformed values), ATTACH-ROUTE-DT-01 (the route passes the parts; 20 malformed bodies → 400 through the real cards, nothing admitted / steered / claimed; refusal → status), ATTACH-ROUTE-ST-01 (route → cards chain), ATTACH-ADMIT-BVA-01 / -DT-01 / -EP-01 (createAnswerAttachments: no parts, receipts, image input, AttachmentError, missing services, order), ATTACH-MSG-EP-01 / -BVA-01 (content = [text block as before, …blocks]), ATTACH-CARDS-DT-01 / -DT-02 (refusals and a missing admitAttachments claim nothing), ATTACH-REPEAT-ST-01 (exact repeat ok, other attachments already-settled), ATTACH-CHECK-DT-01 (a projected card's admission check of the blocks), ATTACH-RECOVER-ST-01 (restart while queued: same content, same outcome); composer.mjs's answerWorld is shared |
| [labels.mjs](<labels.mjs>) | Issue 1 (the lead's review fixes, 2026-12-12): LABEL-EP-01 (ask_user refuses labels equal after trimming outer whitespace, naming questions[i].options[j].label; distinct-after-trim labels kept; exact duplicates keep "must be distinct"), LABEL-EP-02 (questionSchema.parse accepts stored colliding labels), LABEL-DT-01 (a card stored by an earlier build with "Proceed" / " Proceed " loads after a restart; which label approves × selected → approvedIds / approvedRequests in the saved record and useApproval; custom "Proceed" never approves) |
| [projected-detail.mjs](<projected-detail.mjs>) | Issue 6 (2026-12-12): REVIEW-BVA-01 (a simulated Task Board final / step review, detail 2000 / 2001 / each field 2000 / astral, roster or none × the option / typed reasons of 1, 500, 501 and 620 code points (multibyte and astral) → answer() ok, no display detail persisted, the provider takes each complete answer), REVIEW-ST-01 (refused → listed again with the full detail → answered), REVIEW-ST-02 (queued → restart → listed in full → admitted), REVIEW-EP-01 (provider cards that could not be persisted are not listed) |
| [reserved-labels.mjs](<reserved-labels.mjs>) | R3-M2 (fix round 3, 2026-12-12): RSV-BVA-01 (ask_user: U+E0FF / U+E11E accepted, U+E100 / U+E11D / U+FFFC refused naming questions[i].options[j].label), RSV-BVA-02 (offerProblems, the same boundaries), RSV-EP-01 (U+E110 inside, U+FFFC first, U+E100 last), RSV-EP-02 (a provider card with such a label not offered), RSV-EP-03 (questionSchema.parse accepts stored records with them) |
| [card-answer-approval.test.mjs](<card-answer-approval.test.mjs>) | an approval needs an explicit click (card-answer defect 1): CLICK-DT-01/02, -EP-01, -BVA-01, -ST-01, CLICK-UPG-ST-01: an approving option without clicked: true → 400 approve-not-clicked, all-or-nothing; the envelope never carries clicked; an answer queued by an earlier build. End to end: ../project/card-answer-route.test.mjs |
| [card-answer-former-main.test.mjs](<card-answer-former-main.test.mjs>) | a file of main's conversation before and after a Clear (card-answer defect 2): FORMER-ST-01. Every other uploading conversation: ../project/card-answer-files.test.mjs |
| [approval-card.test.mjs](<approval-card.test.mjs>), [approval-gate.test.mjs](<approval-gate.test.mjs>) (fixtures: [approval-port.mjs](<approval-port.mjs>)) | the approval card and its gate, unit half: AC-FORM, AC-REASON, AC-ORDINARY, AC-CARD, AC-DUP, AC-STATE, AC-ANSWER, AC-LIVE, AC-REJECT, AC-USE, AC-UPG (the form `{approval: {requestRef, reason}}`, the card core builds, its live check, the reject, one use, earlier builds' records); GATE-* (the assessed risk, the switch, the proof). End to end: [../approval-card-system.test.mjs](<../approval-card-system.test.mjs>); the reminder: [../approval-reminder.test.mjs](<../approval-reminder.test.mjs>) |
| [needs-note-schema.test.mjs](<needs-note-schema.test.mjs>) | ask_user's parameter schema says what needsNote does (R3.1): NOTESCHEMA-EP-01 |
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
