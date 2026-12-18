/**
 * fishball-page's classic client on inert DSH host ports, for the legacy-transcript rows (fold and PTC
 * projection). DSH owns event replay, group-tree placement, native seats and Markdown: this host only
 * feeds the published conversation Definition and chat-slot surfaces. It boots no Host and parses no
 * real Markdown (a fully bold text becomes <strong>, everything else stays as written).
 *
 * Variants extend it: FoldHost places rendered rows in the transcript DOM, ProjectionHost reads a
 * bubble's Markdown text. Both share startNode (the host's start-match contract) and render.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as settle } from 'node:timers/promises'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { createReactShim } from 'fishball-test-helpers/react-shim'
import { PAGE_CLIENT } from './page-files.mjs'
import { transcriptDom } from './transcript-dom.mjs'

export const LEGACY = Object.freeze({
  origin: 'https://fishball.test/', lang: 'en', encoding: 'utf8', page: 'fishball-page', session: 'manager',
  sessionRoute: '/api/fishball/session', notFound: 404,
  main: 'main.conversation', slotAttr: 'data-slot', slot: 'conversation.chat.node', primitives: '@deepseek-ai/dsh-client-ui-primitives',
  /** Every row's turn is the last legacy turn; every event's seq is before the cutover. */
  turn: 8, step: 1, legacyEndSeq: 20,
  markdownAttr: 'data-fixture-markdown', bold: /^\*\*(.+)\*\*$/,
  /** DSH answers a ConfigForm for every namespace; only the Language form (`locale`) is loaded here. */
  localeForm: 'locale', ready: 'ready', loading: 'loading',
})

const noop = () => {}
const subscribe = () => noop
const LOCALE_SNAPSHOT = Object.freeze({ active: LEGACY.lang, revision: 0, locales: Object.freeze([Object.freeze({ id: LEGACY.lang })]) })
export const tKey = (key) => key

export class LegacyPageHost {
  definitions = new Set()
  /** Chat-slot renderers by key (a Definition's node kind). */
  slots = new Map()

  static async open(t) { return new this(t).mount() }

  constructor(t) {
    this.t = t
    const directReply = { version: 1, sessionId: LEGACY.session, afterSeq: LEGACY.legacyEndSeq, lastLegacyTurn: LEGACY.turn }
    this.browser = createBrowserSandbox({
      lang: LEGACY.lang, baseURI: LEGACY.origin,
      fetch: async (input) => new URL(input?.url ?? input, LEGACY.origin).pathname === LEGACY.sessionRoute
        ? Response.json({ sessionId: LEGACY.session, directReply }) : new Response(null, { status: LEGACY.notFound }),
    })
    this.dom = transcriptDom(this.browser, { lang: LEGACY.lang, mainSlot: LEGACY.main, slotAttr: LEGACY.slotAttr })
    this.shim = createReactShim({ stale: noop })
  }

  async mount() {
    const disposers = []
    this.t.after(() => { for (const dispose of disposers.reverse()) dispose?.(); this.browser.clearTimers() })
    this.browser.run(readFileSync(PAGE_CLIENT, LEGACY.encoding), PAGE_CLIENT)
    const registration = this.browser.registrations.find(({ id }) => id === LEGACY.page)
    assert.ok(registration, 'Fishball page did not register')
    const modules = this.modules()
    registration.factory((name) => modules[name]).apply(this.context(disposers))
    await settle()
    return this
  }

  modules() {
    const { React } = this.shim
    const MarkdownText = ({ text }) => {
      const bold = LEGACY.bold.exec(text)
      return React.createElement('p', { [LEGACY.markdownAttr]: true }, bold ? React.createElement('strong', null, bold[1]) : text)
    }
    return { react: React, [LEGACY.primitives]: { MarkdownText, FISH_LOGO_PATH: '', FISH_LOGO_VIEWBOX: { width: 1, height: 1 } } }
  }

  /** The host ports the page reads; `effect` disposers run at the test's end. */
  context(disposers) {
    return {
      effect: (mount) => disposers.push(mount()),
      // One stable snapshot, as DSH's LocaleRuntime returns until the language changes.
      locale: { bind: () => tKey, subscribe, getLocale: () => LOCALE_SNAPSHOT },
      configForms: { get: (namespace) => {
        const snapshot = namespace === LEGACY.localeForm ? { status: LEGACY.ready, value: { preference: LEGACY.lang } } : { status: LEGACY.loading }
        return { getSnapshot: () => snapshot, subscribe }
      } },
      slots: {
        inject: (_slot, register) => register(),
        register: ({ name, key, inject }, component) => {
          if (name !== LEGACY.slot) return noop
          this.slots.set(key, { component, inject })
          return () => this.slots.delete(key)
        },
      },
      // `userText` is DSH's UserText registry (the page hides a card answer's envelope); no card answers here.
      uiConversation: {
        events: { register: (definition) => { this.definitions.add(definition); return () => this.definitions.delete(definition) } },
        userText: { register: () => noop },
      },
      uiSession: { adapter: { current: { subscribe, getSnapshot: () => ({ key: LEGACY.session }) } } },
      sessions: { list: { subscribe, getSnapshot: () => ({ byId: { [LEGACY.session]: {} } }) } },
      shortcuts: { catalog: { subscribe, getSnapshot: () => [] }, config: { getSnapshot: () => ({ status: 'ready' }) } },
      layout: { selectPanel: noop },
    }
  }

  /** The visible view node `definition` starts for `event` (the host's start-match contract), or null. */
  startNode(definition, event, key) {
    const hit = typeof definition.match === 'function' ? definition.match(event) : definition.match[event.type]?.(event)
    if (hit?.role !== 'start') return null
    const start = { event, role: hit.role, location: { kind: 'step', turn: { turn: LEGACY.turn }, step: { step: LEGACY.step } } }
    const state = definition.start({}, { ...hit, ...start })
    const node = definition.buildViewNode({ ...hit, key: key ?? hit.id, start, state, matches: [start], current: new Map() })
    return node && node.visibility !== 'hidden' ? node : null
  }

  /** The host tree `node`'s chat-slot renderer draws (mounted and unmounted again). */
  render(node) {
    const slot = this.slots.get(node.kind)
    assert.ok(slot, 'Dispatched chat node did not register a renderer')
    const { React } = this.shim
    this.shim.mount(node.key, () => React.createElement(slot.component, { ...slot.inject?.(LEGACY.session), node, t: tKey }))
    try { return this.shim.tree() } finally { this.shim.unmountRoot(node.key) }
  }
}
