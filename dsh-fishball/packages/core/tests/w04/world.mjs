/**
 * W04 world ops (child side of ../w04-reminders.test.mjs): the W03 world (./../w03/world.mjs: board stand-in with
 * workOwner, task Sessions created as the board creates them, the wake queue file watch, admitted wakes per Session)
 * plus one read: how many turns a Session's log started and ended, so the parent can wait for a turn's end before
 * the next event (a reminder is decided at a work turn's end). Observation only.
 */
import { ops as w03Ops } from '../w03/world.mjs'
export { prepare, ready } from '../w03/world.mjs'

const EVENT = Object.freeze({ turnStart: 'turn/start', turnEnd: 'turn/end' })

export function ops(input) {
  return {
    ...w03Ops(input),
    /** {started, ended}: the turn/start and turn/end events in `sessionId`'s log. */
    async w04Turns({ sessionId }) {
      const events = await input.world.logEvents(sessionId)
      return { started: events.filter((e) => e.type === EVENT.turnStart).length, ended: events.filter((e) => e.type === EVENT.turnEnd).length }
    },
  }
}
