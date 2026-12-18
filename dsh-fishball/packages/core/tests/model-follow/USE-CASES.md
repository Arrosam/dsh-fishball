# S07: task sessions follow main's model and reasoning effort

Entry: [../task-model-follow.test.mjs](<../task-model-follow.test.mjs>) (41 cases). Written from the split task's
requirements only (DESIGN §41.1 row S07); core's src/ is a black box.

| file | what |
|---|---|
| [constants.mjs](<constants.mjs>) | test vocabulary: the reasoning provider's catalog (efforts, default effort, slow model), core's setting path (K3 FISHBALL_MODEL), world names |
| [effort-llm.mjs](<effort-llm.mjs>) | the observation point: an LLM row over fishball-test-helpers' scripted adapter whose models declare reasoning efforts; records provider, model and reasoningEffort of every conversation request reaching it; unknown models are not routed; optional slow lookups |
| [world.mjs](<world.mjs>) | child ops over S04's task world: board creates keeping handles (dispose; started and settled apart), a gated board port, a steering `agent/turn-stopping` listener, follow-ups, a status/turn-end watch, owner turns with their requests' selections, turn ends, DSH's default selection, the control request (DSH's own prepared call, no effort), overlapping saves, log problems |

DSH's default model in this world is the provider's `fbs07-default` (no reasoning metadata), pinned by the world overlay.

| row | technique | oracle |
|---|---|---|
| S07-1 | ST | setting seeded before the first start (routable, non-default effort): main's first request and the brief-turn requests of A and B carry it |
| S07-2 | ST (busy × idle) | change while A's 4-request turn is held at request 2 and B is idle: all 4 of A's requests old; B no request, no turn end, idle; A no extra turn; next turns of A and B new |
| S07-3 | ST | as S07-2 to a model lacking the effort (not DSH's default): new model with the control effort |
| DT EP-01…08, DT-01…10, BVA-01…07 | DT / EP / BVA | per row from another routable prior: main (polled, live) and an idle task's next turn carry exact / control (model kept, effort dropped) / DSH's default; incomplete shapes: DSH's default when saved, else the prior |
| overlapping saves | ST / concurrency | back-to-back saves with an older slow check (slow→fast, slow→unroutable→fast, fast→slow): the last save wins on main, an idle task and a new task, also after the slow check finished |
| disposed | ST | after handle.dispose a change: not revived, log unchanged, no request, no error naming it; a live task follows |
| error / cancel | ST | change while a task turn is held, the turn then ends in an error or a Stop: the next turn is new |
| steer at turn close ×4 | ST (listener waits during the change / change mid-turn × listener appended / prepended) | an async `agent/turn-stopping` listener steers the closing turn once: one turn end, every request of that turn (the steered step included) old; the next turn new |
| back-to-back ×2 | ST (follow-up queued before / after the change) | a follow-up queued while the held turn runs starts without an idle in between: the current turn's 4 requests old, the queued turn's request new |
| change during creation ×2 | ST (one save / two saves) | the board port's bind is held (Session exists, brief not delivered); saves made and visible on main; the brief's first request carries the newest save |
