/**
 * S04 world ops (child side of ../s04-handoff.test.mjs): the system rows' ops (../system/ext.mjs) plus the stand-in
 * taskSessions.create of ./fake-core-sessions.mjs (its script, its recorded calls, its held answers) and a board tool
 * started in the background, so a case can see whether taskboard_add is still waiting for a handoff.
 */
import { ops as systemOps } from '../system/ext.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

const s04 = () => globalThis[FAKE_CORE.stateKey].s04

export const ops = (input) => {
  const base = systemOps(input)
  const running = new Map()
  return {
    ...base,
    /** The script: [[marker, {kind, code?, hold?}], ...]; replaces the previous one. */
    s04Script({ entries = [] }) { s04().script = entries; return true },
    s04Calls: ({ from = 0 } = {}) => s04().calls.slice(from),
    s04CallCount: () => s04().calls.length,
    s04Held: () => s04().holds.map((h) => h.marker),
    /** Whether the board registered its port, and the session it binds `taskId` to (taskSessionIdFor; null: none). */
    s04Port: () => Boolean(s04().port),
    s04Bound: ({ taskId }) => s04().port?.taskSessionIdFor?.(taskId) ?? null,
    /** Lets the held answers of `marker` go (all of them without one); answers how many. */
    s04Release({ marker } = {}) {
      const go = s04().holds.filter((h) => marker === undefined || h.marker === marker)
      s04().holds = s04().holds.filter((h) => !go.includes(h))
      for (const h of go) h.resolve()
      return go.length
    },
    /** A board tool in the agent's scope started under `key` (as ../system/ext.mjs tool runs it). */
    s04ToolStart({ key, ...args }) {
      const entry = { done: false }
      entry.run = base.tool(args).then((out) => { entry.done = true; return out })
      running.set(key, entry)
      return true
    },
    s04ToolDone: ({ key }) => running.get(key)?.done ?? null,
    async s04ToolSettled({ key }) { const out = await running.get(key).run; running.delete(key); return out },
  }
}
