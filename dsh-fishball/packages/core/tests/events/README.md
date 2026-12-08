# fishball-core tests: events

What core does with the events it polls from each target's mailbox: the interception service
(`fishballInstance.events.intercept`, K3 `contracts/events.d.ts`), the acceptance ledger
(`STATE`, `LEDGER` in `contracts/constants.js`), the one wake of the Fishball agent per event, the
presenter retry and give-up, recovery after a crash, MULTI-1's per-target tuples and wake batching
(`WAKE`). The case index with techniques and oracles is [USE-CASES.md](<USE-CASES.md>); entry
[../events.test.mjs](<../events.test.mjs>).

| file | rows |
|---|---|
| [cases.mjs](<cases.mjs>) | EVT-UC-02, EVT-UC-03, EVT-EP-03, EVT-EP-05, EVT-DT-02…04, EVT-ST-02 (incl. the close() rows 5h–5k and the decisions of 2026-11-14) |
| [discard-unit.mjs](<discard-unit.mjs>) | EVT-ST-02 12a stop / error / parent (the claiming turn's end; unit level) |
| [rfix.mjs](<rfix.mjs>) | RFIX-F11-ST-01, RFIX-F14-DT-01 |
| [multi.mjs](<multi.mjs>), [retired.mjs](<retired.mjs>) | MULTI-EVT-EP-01, -DT-01, -ST-01, MULTI-EVT-RETIRED-ST-01 |
| [batch.mjs](<batch.mjs>) | WAKE-EVT-* system rows (the wake batching design of 2026-11-21): one per rule |
| [batch-unit.mjs](<batch-unit.mjs>) | WAKE-EVT-EP-01, -EP-02, -EP-03 (offerId on a batch's event references, 2026-12-08), -DT-01, -BVA-01 window 0, -BVA-02: every value, over core's delivery list (unit level) |
| [turn-observer.mjs](<turn-observer.mjs>) | TURN-OBSERVER |
| [r3-redeliver.mjs](<r3-redeliver.mjs>) | R3-CORE-EVT-REDELIVER-ST-01 (teardown redelivery drops retired epochs; unit level) |
| [r3-silent-backlog.mjs](<r3-silent-backlog.mjs>) | R3-CORE-EVT-SILENT-BVA-01 (150 000 silent events ride along; unit level) |
| [r3-ledger-retention.mjs](<r3-ledger-retention.mjs>) | R3-CORE-LEDGER-RETENTION-ST-01 (prune reads the table only once a record may have expired; unit level) |
| [offer-dedupe.mjs](<offer-dedupe.mjs>) | DUP-OFFER-DT-01, -EP-01, -EP-02, -ST-01, -ST-02 (one request, one wake, 2026-12-08: duplicate and superseded offers; unit level), -UC-01 (system) |
| [handover-wake.mjs](<handover-wake.mjs>) | HANDOVER-WAKE-BVA-01, -ST-01, -DT-01, -EP-01 (one pending busy retry per agent; unit level) |

## How it is observed

One in-process Fishball DSH of the current DSH's real parts ([world.mjs](<world.mjs>): cordis, sessions with
JSONL persistence, storage domain over storage-json, the agent loop, dsh-llm), imported by name through
`fishball-test-helpers/dsh` ([../support/events-dsh.mjs](<../support/events-dsh.mjs>)). Core's
`src/events/` is imported bound to that DSH (`fishball-test-helpers/bind`) and composed with ports in
[subject.mjs](<subject.mjs>). The only fakes: a scripted model that records each request; the target
mailbox (K1 `inbox_poll` / `inbox_ack` shapes from `fishball-test-helpers/connector-contract/mcp-schema`)
over a durable file; interceptor plugins that are real cordis fibers. Oracles are public: durable
`user/message` admissions in the Fishball session log, ack receipts at the mailbox, model requests,
the logger exporter's lines, and the ledger table by its contract name.

Crash rows ([crash.mjs](<crash.mjs>), [retired.mjs](<retired.mjs>)) SIGKILL a real child process holding one world and
reopen the same root in a second one (the child inherits FBTEST_DSH_VERSION). Wake batching runs on an
injected fake clock (`fakeClock`); one row keeps the real clock.

The R3-CORE rows (r3-*.mjs), batch-unit.mjs, discard-unit.mjs, offer-dedupe.mjs (but its system row) and handover-wake.mjs are unit level instead: [unit-fakes.mjs](<unit-fakes.mjs>) composes core's real
ledger and delivery list over a Map-backed KvTable, fake quiet-window timers and a fake agent that plays
DSH's claim, turn-end and idle events.

[constants.mjs](<constants.mjs>) holds every value (K1, K3, DSH vocabulary, fixture data, harness waits). Its
`WAKE_CONTRACT` (with the 0 s window for the pre-batching rows) is also what core's other areas import
when they need the batching option (bridge/world.mjs does).

## Regression rows

EVT-ST-02 5h–5k (close() while an offer is in flight: f1dc747e, 0daf0370, 55cab94a), MULTI-EVT-RETIRED-ST-01
(a721df21) and RFIX-F11 / RFIX-F14 (45e8d398) fail against the commit before each fix and pass now:
see `.runtime/port/port-core-events-failures.md`.

## Merged rows

Rows with the same setup, input and oracle run once; the merged title names every id:
EVT-UC-02 A2 and EVT-EP-03 5 are EVT-ST-02 6; EVT-EP-03 6 is EVT-UC-03 main; EVT-UC-03 A1 is EVT-DT-02 1;
EVT-ST-02 5e / 5f are the EVT-DT-04 7 / 8 crashes (same scenario); MULTI-EVT-DT-01 2 is MULTI-EVT-EP-01 1;
MULTI-EVT-EP-01 3 is MULTI-EVT-DT-01 3. The WAKE-EVT per-type, live-setting, window-0 and max-batch
values and EVT-ST-02 12a error / parent are unit rows; one system row per rule stays (EP-00 no batching
option, EP-02 state, ST-01, BVA-01 real clock, BVA-02 21, DT-02, ST-02, UC-01, 12a stop).

## Not ported

- EVT-UC-02 E4 (inbox removal) and EVT-EP-03 rows 6 (not ready) and 7 (external agent) were `todo`
  placeholders for E2E-CORE, F-WIRE and C-MAILBOX: C-MAILBOX left with the connector (6b7c53bf); the
  not-ready path and the browser removal flow have no planned owner in this repository's tests.
- EVT-ST-02 11 (queued) was withdrawn by WAKE-BATCH item 5; WAKE-EVT-DT-02 'busy, user queued' replaces it.
