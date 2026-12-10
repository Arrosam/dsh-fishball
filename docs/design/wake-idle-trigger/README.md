# Persistent wakes fire when Fishball is idle

Status: implemented on `feat/wake-idle-trigger`, waiting for the owner's review.

## The owner's directive (2026-12-10)

> 不应该是回合结束 30s 后这种固定的机制，重新设计，改成只要会话是 idle 状态就发出

The fixed "30 s after the turn ends" rule is replaced. A persistent wake fires as soon as the session is idle.

## Where the old rule came from

The rule lived in one place, `dsh-fishball/packages/shared/idle-wake.js` ([wake-unified](../wake-unified/README.md)):

- `IDLE_WAKE.gapMs = 30_000`, the owner's task board gap from 2026-12-05. It was the default `gapMs` of `createIdleWake`.
- A request was due at `idleDueAt(latestTurnEnd, gapMs)`. `turnEnded(at)` set a `setTimeout` for the rest of the gap, and `turnStarted()` cleared it.
- The task board copied the constant as `SCHEDULE.wakeGapMs` (`amenities/taskboard/src/constants/scheduling.js`). It passed that value to `createIdleWake` and quoted it in two prompt texts ("once you have been idle for 30 s"). Core's undecided-request reminder used the default.
- The heartbeat passed its own `intervalSeconds` setting as `gapMs`.

## The new trigger

`createIdleWake` is still the only implementation. Its rule is now:

- **Idle** has two parts:
  1. No turn is open: a `turnEnded` arrived after the latest `turnStarted`. Both come from the manager session's `turn/start` and `turn/end` events.
  2. The caller's `isIdle()` reads the manager agent's explicit state: `agent.status === 'idle'`.

  Both must hold. DSH appends `turn/end` while the agent still reads `running` and switches it to `idle` just after (dsh-agent-loop `kick()`'s finally), so at `turn/end` the agent never reads idle yet. The wake fires on the zero-delay tick if the idle edge already came, or on the agent's `agent/status` idle edge, which the caller forwards as `poke()`. Both callers that read the agent's status use the shared helpers `agentIdle(agent)` and `onAgentIdle(agentCtx, agent, listener)`, so the idle wiring is not copied. `poke()` does not compare the clock: waiting with no timer pending means the armed timer already fired, so a wall clock set back between `turn/end` and the idle edge cannot stall the wake.
- **No wall-clock wait.** The default `IDLE_WAKE.gapMs` is now `0`. When `turnEnded` or `request` arms a wake, the delay is zero. That zero-delay timer only takes the firing off the caller's event-publication path. If the agent already reads idle, the wake fires on the next tick. Otherwise it fires on the idle edge.
- **Never mid-turn.** `turnStarted()` clears the pending firing, and nothing fires while a turn is open. `still()` is false once a turn has started or the agent no longer reads idle. A caller that awaits something before it notifies checks `still()` again and calls `again()` if it is false. `again()` fires the same wake the next time Fishball is idle.
- **One implementation.** The task board stops, watching-hook fires, Reopen / Send back repeats, the undecided-request reminder and the heartbeat all still go through `createIdleWake`, and none of them has its own timing. The gap is not a different rule. It is an optional input that only the heartbeat passes, and only because its wait is the owner's own setting: warm the provider cache `intervalSeconds` after a turn. Firing a cache-warming heartbeat as soon as Fishball is idle would make it repeat back to back up to `maxConsecutive`.

## Changes by path

| path | before | now |
|---|---|---|
| `fishball-shared/idle-wake` | default gap 30 s | default gap 0: fires when no turn is open and `isIdle()` holds; `poke()` handles the idle edge |
| Task board (stops, watches, Reopen / Send back repeats) | `gapMs: SCHEDULE.wakeGapMs` | default (no gap); `isIdle` and `poke` already read the manager agent's status; `SCHEDULE.wakeGapMs` removed; prompts say "as soon as you are idle after each of your turns" |
| Undecided-request reminder (core) | default 30 s gap, `isIdle` always true | `isIdle: agentIdle(agent)`, and `onAgentIdle` pokes |
| Heartbeat | `gapMs: intervalSeconds` | unchanged (the owner's interval setting) |

## Edge cases

- **The agent still reads running at `turn/end`.** The zero-delay firing finds `isIdle()` false and does nothing. The `agent/status` idle edge then pokes, and the wake fires.
- **A turn starts before the tick.** `turnStarted()` clears the timer. The request stays and fires once Fishball is idle after that turn. The board instead withdraws its stop and the next turn end brings a new one, as before.
- **A turn starts during the caller's asynchronous reads** (the board's refresh, the reminder's connector reads). `still()` is false, and `again()` asks for the wake when Fishball is next idle.
- **Bootstrap or restart while idle.** `turnEnded(lastEnd)` and `request(...)` fire on the next tick.
- **Maintenance (compaction).** The agent's status reads `idle` during maintenance, so a wake can fire then. Core's `followup` queues it, and the turn starts when the maintenance ends, never inside a turn.
- **The board's notify receipt arrives after a very fast wake turn (this was possible before this change).** The board marks a turn open once core accepts a wake. If that wake's turn already ended before the receipt resolved, the board's copy stays open until the next turn. The idle trigger makes this window more frequent because wakes now go right after a turn. Left as an open point.
- **The owner's Stop.** It withdraws the wake as before (`cancel()`). `again()` never revives a withdrawn request.
- **Back-to-back wakes.** The 30 s gap was the only brake on board conditions that come back after every turn. Without it, a board condition that Fishball leaves unresolved wakes it again right after each turn. This is what the owner asked for, and the board's prompts already tell Fishball to resolve a condition (block it with a hook, re-arm a watch) rather than end the turn. If a brake is wanted again, it should be a rule that is not about time, such as a cap on consecutive wakes. That is for the owner to decide.
- **Two wakes in the same idle moment** (the board and the reminder after the same turn). Each checks `still()`. Core's `notify` cannot be withdrawn, so the second one may run straight after the first wake's turn. This open point is unchanged from wake-unified.
