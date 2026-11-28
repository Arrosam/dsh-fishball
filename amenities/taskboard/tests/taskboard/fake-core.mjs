/**
 * A stand-in for fishball-core's `fishballInstance` (apiVersion 2), loaded as a DSH row of the booted
 * world (overlay insert, its name this file). It provides only the members the taskboard's Fishball
 * requirements name: the manager session (`manager.sessionId()`, `ui.managerSessionId()`), core's
 * X10 notice path `manager.notify` (recorded; answers or refuses as the case sets), the page stream's
 * topic registry `page.register(topic, provider)` (recorded), and the open question cards
 * `ui.asks.list()` / `onChange`. Its state is one global object the world extension (ext.mjs) reads
 * and sets. Shapes come from fishball-core's published contracts (contracts/index.d.ts, ui.d.ts,
 * ask-card.d.ts and the README's question cards).
 */
import { EXT, FAKE_CORE } from './constants.mjs'

const state = (globalThis[EXT.coreState] ??= { manager: undefined, notifyMode: FAKE_CORE.notify.queued, notices: [], topics: new Map(), cards: [], cardListeners: new Set() })

export const name = FAKE_CORE.row

export function apply(ctx) {
  const asks = Object.freeze({
    list: () => state.cards,
    onChange(fn) { state.cardListeners.add(fn); return () => state.cardListeners.delete(fn) },
    async answer() { return { ok: false, code: FAKE_CORE.refused } },
  })
  ctx.provide(FAKE_CORE.service, Object.freeze({
    apiVersion: FAKE_CORE.apiVersion,
    manager: Object.freeze({
      sessionId: () => state.manager,
      registerSetup: () => () => {},
      async notify(input) {
        state.notices.push(structuredClone(input))
        if (state.notifyMode === FAKE_CORE.notify.reject) throw Object.assign(new Error(FAKE_CORE.refused), { code: FAKE_CORE.refused })
        return { status: state.notifyMode }
      },
    }),
    page: Object.freeze({
      register(topic, provider) {
        state.topics.set(topic, provider)
        return () => { if (state.topics.get(topic) === provider) state.topics.delete(topic) }
      },
    }),
    ui: Object.freeze({ managerSessionId: () => state.manager, asks }),
  }))
}
