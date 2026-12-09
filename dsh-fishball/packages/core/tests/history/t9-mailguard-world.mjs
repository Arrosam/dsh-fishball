/**
 * HT-MAILGUARD's child side (a dsh-world extension): ../manager/mail-wake-world.mjs's ops plus spiedCall (one tool call
 * in a manager turn, recording every sessionQuery method it executes), compactManager (DSH's compactNow), latestJournal
 * and carries (whether a stored user/message holds a text). Parent side: ./t9-mailguard.mjs.
 *
 * HISTORY-SIZE (owner, 2026-12-09): a compaction switches the manager only while its stored log is larger than
 * historyTrim.thresholdMB (at least 1 MB, default 50 MB); this scenario's logs are a few KB. Before its first compaction
 * compactManager therefore wraps DSH's sessionPersistence.stat once to report every size N.inflateBytes larger (a
 * stand-in for a long-lived manager log); everything else stat answers is DSH's.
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
  /** Added to every reported stored-log size: more than the default threshold (50 MB = 50,000,000 bytes). */
  inflateBytes: 50_000_001,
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
  /** Wraps the current sessionPersistence.stat once: sizeBytes reported N.inflateBytes larger (see the header). */
  function inflateSizes() {
    const persistence = ctx.sessionPersistence
    const stat = persistence.stat
    if (stat[N.wrapped]) return
    const wrapper = async function (...args) {
      const found = await stat.apply(this, args)
      return found?.sizeBytes === undefined ? found : { ...found, sizeBytes: found.sizeBytes + N.inflateBytes }
    }
    wrapper[N.wrapped] = true
    persistence.stat = wrapper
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
      inflateSizes()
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