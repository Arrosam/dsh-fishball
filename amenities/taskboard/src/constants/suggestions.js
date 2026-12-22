/** Next-step suggestions for an emptied board (docs/design/empty-board-suggestions): their stored phases. */

/** One emptying of the board: `active` while a task is open, then pending → running → one of the three ends. */
const PHASE = Object.freeze({ active: 'active', pending: 'pending', running: 'running', ready: 'ready', none: 'none', failed: 'failed' })

export const SUGGESTION = Object.freeze({
  phase: PHASE,
  phases: Object.freeze(Object.values(PHASE)),
  firstEpoch: 0,
})
