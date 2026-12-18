/**
 * A01 world ops (child side of ../a01-watch-start.test.mjs): the S04 ops (../s04/ext.mjs: the stand-in
 * taskSessions.create, its recorded calls and the board's port bindings) plus a counter of DSH subagent starts.
 * The counter wraps the host's own subagents service method (startActivation, on the service's class prototype, since
 * ctx.get answers a tracing proxy whose methods are re-bound on each read) and calls through to it unchanged: it
 * observes whether the board starts a subagent, it never answers in its place. Harness only. The wrap is never
 * uninstalled: it lives only in this test file's own child DSH world, which stops with the file.
 */
import { ops as s04Ops } from '../s04/ext.mjs'

export const A01_SPY = Object.freeze({ service: 'subagents', method: 'startActivation', stateKey: Symbol.for('fbtest.a01.subagentStarts') })

const starts = () => (globalThis[A01_SPY.stateKey] ??= { count: 0, owner: null })

/** The prototype that owns the service's method (the class of the service instance), or null. */
function ownerOf(service) {
  for (let proto = service && Object.getPrototypeOf(service); proto; proto = Object.getPrototypeOf(proto)) {
    if (Object.hasOwn(proto, A01_SPY.method)) return proto
  }
  return null
}

export const ops = (input) => {
  const { ctx } = input
  return {
    ...s04Ops(input),
    /** Installs the counter once; answers whether it is in place on the method every subagents call reaches. */
    a01SpySubagents() {
      const state = starts()
      if (state.owner) return state.owner[A01_SPY.method] === state.counted
      const owner = ownerOf(ctx.get(A01_SPY.service))
      const original = owner?.[A01_SPY.method]
      if (typeof original !== 'function') return false
      state.counted = function (...args) { starts().count += 1; return original.apply(this, args) }
      owner[A01_SPY.method] = state.counted
      state.owner = owner
      return owner[A01_SPY.method] === state.counted
    },
    /** How many subagent starts the counter saw so far. */
    a01SubagentStarts: () => starts().count,
  }
}
