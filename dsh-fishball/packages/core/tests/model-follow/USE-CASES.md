# FOLLOWMODEL + S07: Fishball follows its hosting DSH's default model and effort

Entry: [../task-model-follow.test.mjs](<../task-model-follow.test.mjs>) (30 cases). Written from the requirements
only; core's src/ is a black box.

| file | what |
|---|---|
| [constants.mjs](<constants.mjs>) | test vocabulary: the reasoning provider's catalog (efforts, default effort, slow model), the retired fishball-core.model path kept for the stale-setting seed, world names |
| [effort-llm.mjs](<effort-llm.mjs>) | the observation point: an LLM row over fishball-test-helpers' scripted adapter whose models declare reasoning efforts; records provider, model and reasoningEffort of every conversation request reaching it; unknown models are not routed; optional slow lookups |
| [world.mjs](<world.mjs>) | child ops over S04's task world: board creates keeping handles (dispose; started and settled apart), a gated board port, a steering `agent/turn-stopping` listener, follow-ups, a status/turn-end watch, owner turns, turn ends, DSH's default selection read and changed live (the world rewrites its pinned overlay row and reconciles), the control request (DSH's own prepared call, no effort), log problems |

DSH's default model in this world starts at the seeded `fbs07-deep` / `fbs07-depth-3`, with a stale
`fishball-core.model` value seeded on core's row (the retired setting); it must never take effect.

| row | technique | oracle |
|---|---|---|
| FOLLOW-1 | ST | stale fishball-core.model present before the first start: main's first request and the brief turns of A and B carry DSH's default model and effort |
| FOLLOW-2 | ST (restart) | hard restart on the same home with a new DSH default selection: manager and new task briefs carry the new default (including effort), not the stale setting persisted from before |
| S07-2 | ST (busy × idle) | change DSH's default while A's 4-request turn is held at request 2 and B is idle: all 4 of A's requests old; B no request, no turn end, idle; A no extra turn; next turns of A and B new |
| S07-3 | ST | as S07-2 to a model lacking the set effort: new model with the control effort |
| DT EP-01…07, DT-01…06 | DT / EP / BVA | DSH default effort support: main (polled, live) and an idle task's next turn carry exact advertised effort, or the model with the control effort (omitted / unsupported effort: model kept, effort dropped) |
| rapid live changes | ST | sequential changes, the last one wins on main, an idle task and a new task |
| disposed | ST | after handle.dispose a change: not revived, log unchanged, no request, no error naming it; a live task follows |
| error / cancel | ST | change while a task turn is held, the turn then ends in an error or a Stop: the next turn is new |
| steer at turn close ×4 | ST (listener waits / change mid-turn × listener appended / prepended) | an async `agent/turn-stopping` listener steers the closing turn once: one turn end, every request of that turn (steered step included) old; the next turn new |
| back-to-back ×2 | ST (follow-up queued before / after the change) | a follow-up queued while the held turn runs starts without an idle in between: the current turn's 4 requests old, the queued turn's request new |
| change during creation ×2 | ST (one change / two changes) | the board port's bind is held (Session exists, brief not delivered); DSH default changes are made and live on main; the brief's first request carries the newest default |
