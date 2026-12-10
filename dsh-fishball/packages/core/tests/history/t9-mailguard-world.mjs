/**
 * HT-MAILGUARD's world, child side (fishball-test-helpers dsh-world `extension`, loaded inside the booted DSH):
 * ../manager/mail-wake-world.mjs's ops (core's world ops and the mail wake policy) plus four, each through a
 * public surface only:
 * - spiedCall: DSH's base callTool (the scripted model calls one tool in a manager turn), with every call of a
 *   method of DSH's `sessionQuery` service recorded meanwhile: what the session-query tool executed;
 * - compactManager: DSH's own compactNow on the idle manager (the preset's compaction service, as heartbeat
 *   reads it);
 * - latestJournal: the highest <home>/fishball/history/<g>/journal.json (ARCHITECTURE.md §2.1, §2.7);
 * - carries: whether a user/message of a session's stored log holds a text.
 * Parent side: ./t9-mailguard.mjs.
 */
import fs from 'node:fs'
import path from 'node:path'
import { ops as mailOps, prepare, ready } from '../manager/mail-wake-world.mjs'

export { prepare, ready }

const N = Object.freeze({
  fishball: 'fishball', history: 'history', journal: 'journal.json', generation: /^\d+$/,
  compaction: 'compaction', userMessage: 'user/message', text: 'text',
  /** Marks a sessionQuery method this module already wraps (the service object can be reached twice). */
  wrapped: Symbol('fbtest-mailguard-spy'),
})

const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined)
/** Every function-valued key of an object and its prototypes (a class service keeps its methods there). */
function methodKeys(target) {
  const keys = new Set()
  for (let o = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const key of Object.getOwnPropertyNames(o)) if (key !== 'constructor' && typeof target[key] === 'function') keys.add(key)
  }
  return [...keys]
}

export function ops(input) {
  const { ctx, world } = input
  const history = path.join(world.home, N.fishball, N.history)
  const executed = []
  /** Wraps the current sessionQuery service's methods once; a wrapper records the method name, then calls through. */
  function spy() {
    const query = ctx.sessionQuery
    for (const key of methodKeys(query)) {
      const method = query[key]
      if (method[N.wrapped]) continue
      const wrapper = function (...args) { executed.push(key); return method.apply(this, args) }
      wrapper[N.wrapped] = true
      query[key] = wrapper
    }
  }
  return {
    ...mailOps(input),
    async spiedCall({ sessionId, tool, args }) {
      spy()
      const from = executed.length
      const call = await world.ops.callTool({ sessionId, tool, args })
      return { ...call, executed: executed.slice(from) }
    },
    async compactManager({ sessionId }) {
      const live = ctx.agents.get(sessionId)
      return Boolean(await ctx.agentPresets.serviceFor(live, N.compaction).compactNow(live, new AbortController().signal))
    },
    latestJournal() {
      if (!fs.existsSync(history)) return null
      const generations = fs.readdirSync(history).filter((name) => N.generation.test(name)).map(Number).sort((a, b) => b - a)
      for (const generation of generations) {
        const journal = readJson(path.join(history, String(generation), N.journal))
        if (journal) return { generation, state: journal.state, failure: journal.failure ?? null }
      }
      return null
    },
    async carries({ sessionId, text }) {
      return (await world.logEvents(sessionId)).some((e) => e.type === N.userMessage && (e.data?.content ?? []).some((b) => b?.type === N.text && b.text.includes(text)))
    },
  }
}