# F05 — native schedule delivery in a Fishball child

DSH `0.3.0-rc.2`, baseline `c29e964c1`, service change `1d363717b`. Use throwaway
homes outside Git trees and the SDK installation. All times below are UTC on 2026-12-17.

## F05-1 · Child composition and cold start — pass

Call `composedProfile` with a fresh main home and installed CLI manifest at each revision.
Apply its overlay with DSH `composeEntries`. Compare IDs, providers (normalizing the
temporary root) and enabled states, including nested groups. Both had 252 rows. Only
`schedule` (`@deepseek-ai/dsh-schedule`) changed, from disabled to enabled. The stock DSH composition
already supplies the row, `session-controller` and the required persistence providers.

Cold-start a hosted child with `createNativeRuntime`. The independent probe found live
`schedule`, `sessionController` and `sessionPersistence` services. The plugin inventory
showed `ui-schedule` disabled, no nested `dsh-instance`, and an enabled `dsh-instance-child`
hosting bridge. No global schedule or nested instance entry appeared in the client module
registry. Neither Fishball preset loaded the unrestricted native schedule tools. This was
a registration check, not a browser walkthrough.

## F05-2 and F05-3 · Busy delivery and isolation — pass

Create two blank ordinary sessions. Hold the first local model response to A, then call
`schedule.create(request, A)` with a one-shot delay of four seconds, A as the existing
session target and a unique prompt marker. Use the real clock, scheduler and session store.
Compare both inboxes, turn events, histories and captured requests before and after release.

- A: `session-5ca67726-b95f-489f-b655-5dfd22d4b7c1`; B: `session-52d5dabf-d485-4808-b729-0210fa49920d`.
- Schedule: `schedule-796181e9-f89c-4e5e-9322-bc9c25480db4`; marker: `F05-b4beea18-1630-4dee-87e6-d8e438de947e`.
- Persisted message: `e8af1c54-18f6-4492-add1-311a5065f0aa`.

| Time | Observation |
| --- | --- |
| 11:48:17.009 | A’s first request held; no marker. |
| 11:48:19.543 | Both inboxes empty. |
| 11:48:21.315 → 11:48:21.336 | Due → receipt in `storages/schedule.json` targeting A. |
| 11:48:21.473 | A running, one turn and request. Only `nextTurn` grew (0 → 1, source `schedule`, matching message and marker); `nextStep` stayed empty. |
| 11:48:21.656 | Release A. Turn 1 ended at 11:48:21.662 before turn 2 began at 11:48:21.664. |
| 11:48:21.797 | A’s second request contained the same message and marker once. |
| 11:48:21.866 | A idle with empty inbox after turn 2 completed at 11:48:21.804. |
| 11:48:32.387 | After 10521 ms idle, no replay; final schedule state `ended`. B still had zero inbox writes, history, requests and turns. |

The receipt proves enqueue, not execution. The second request is separate evidence.
