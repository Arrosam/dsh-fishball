/**
 * W03 world ops (child side of ../w03-board-returns.test.mjs): the W02 ops (../w02/ext.mjs over ../system/ext.mjs; the
 * board's registered task port held by ../w02/fake-core-port.mjs) plus one turn-finished offered to the board's
 * interceptor with a controller whose `release` answer the case sets and whose calls are recorded (the fake core of the
 * system rows always answers false), and direct calls of the registered port's bindTaskSession / workOwner.
 *
 * The offer follows core's events contract (contracts/events.d.ts) as ../system/ext.mjs coreTurnFinished does: each
 * observer on its own macrotask, then the highest-priority live matching interceptor (earliest among equals), else
 * Fishball. Harness only; never the board's behaviour.
 */
import { ops as w02Ops } from '../w02/ext.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

const core = () => globalThis[FAKE_CORE.stateKey]
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))

export const ops = (input) => {
  const base = w02Ops(input)
  const script = { release: true }
  const record = { released: [], accepted: [], commits: [] }
  const portOf = () => core().w02?.port ?? null

  async function offer(event) {
    const s = core()
    const candidates = s.intercepts.filter((r) => { if (!r.live || !r.types.includes(event.type)) return false; try { return r.filter ? r.filter(event) === true : true } catch { return false } })
    candidates.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.order - b.order)
    const winner = candidates[0]
    if (!winner) return { to: FAKE_CORE.fishball }
    const ctl = {
      accept: async () => { record.accepted.push(event.eventId); return true },
      commit: async (send) => { record.commits.push(event.eventId); return send() },
      release: async (released, options) => { record.released.push({ eventId: event.eventId, event: clone(released), options: clone(options) }); return script.release },
    }
    try { await winner.handler(event, ctl) } catch (error) { return { to: FAKE_CORE.fishball, threw: String(error?.message ?? error) } }
    return { to: winner.pluginId }
  }

  return {
    ...base,
    /** What the next releases answer (true: the event went to Fishball; false: fenced). */
    w03ReleaseAnswer({ value }) { script.release = value; return true },
    /** Every ctl.release call: the event it was given, its options; and the accepted / committed event ids. */
    w03Controls: () => clone(record),
    async w03BindTaskSession({ taskId, taskSessionId }) { return portOf().bindTaskSession({ taskId, taskSessionId }) },
    w03TaskSessionIdFor: ({ taskId }) => portOf().taskSessionIdFor(taskId),
    /** port.workOwner(args) as core calls it: whether it exists, whether it answered a promise, and its value. */
    w03WorkOwner({ args }) {
      const port = portOf()
      if (typeof port?.workOwner !== 'function') return { offered: false }
      const out = port.workOwner(args)
      return { offered: true, thenable: typeof out?.then === 'function', value: typeof out?.then === 'function' ? null : clone(out) }
    },
    /** One worker turn-finished (K1 shape, as ../system/ext.mjs builds it) offered with the scripted controller. */
    async w03TurnFinished({ target, sessionId, text, eventId, turnId, sequence }) {
      const s = core()
      const event = {
        source: { targetId: target.targetId, endpointEpoch: target.endpointEpoch, serverName: target.name, name: target.name },
        eventId, mailboxGeneration: FAKE_CORE.mailbox, sequence, type: FAKE_CORE.turnFinished, at: Date.now(),
        sourceSessionId: sessionId, correlationId: null,
        payload: {
          sessionId, outcome: FAKE_CORE.outcome.completed, finalMessage: { text, truncated: false },
          assignment: { id: FAKE_CORE.assignment, purpose: FAKE_CORE.workPurpose },
          turnFinal: { version: 1, turnId, sequence, reason: FAKE_CORE.outcome.completed, message: { text, truncated: false } },
        },
        payloadDigest: FAKE_CORE.digest,
      }
      const original = clone(event)
      const observed = [...s.observers].map((fn) => new Promise((resolve) => setImmediate(() => {
        if (!s.observers.has(fn)) return resolve()
        Promise.resolve().then(() => fn(event)).catch(() => {}).then(resolve)
      })))
      const offered = await offer(event)
      await Promise.all(observed)
      return { ...offered, original }
    },
  }
}
