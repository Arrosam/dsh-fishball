/**
 * DSH's real UserText evaluation (dsh-client-ui-conversation, the current DSH's client bundle, unread
 * beyond its public names): the bundle's own `apply(ctx)` builds `UiConversation` (whose `userText`
 * is DSH's UserTextRegistry), registers DSH's own rules (session references, whitespace collapse and
 * trim), then offers the `conversation.user.text` Factory whose `createUserTextEvaluator` the chat's
 * user bubble uses. This harness lets apply run until that Factory is registered and stops it there
 * (the rest is the composer and views, which these rows do not need). Fakes: the cordis Service base
 * (records the instance), DSH's store notifier, fishball-test-helpers' React shim / JSX runtime /
 * react-dom and fake primitives, an inert slots module, and the current DSH's own zod; none of them
 * takes part in text evaluation (the rules and the evaluator are the bundle's).
 */
import fs from 'node:fs'
import path from 'node:path'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { createRequire } from 'node:module'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { createReactShim, fakePrimitives, jsxRuntime, reactDomModules } from 'fishball-test-helpers/react-shim'

export const USER_TEXT_SDK = Object.freeze({
  module: '@deepseek-ai/dsh-client-ui-conversation',
  bundle: path.join('@deepseek-ai', 'dsh-client-ui-conversation', 'lib', 'client.js'),
  cordis: '@deepseek-ai/cordis',
  zod: 'zod',
  modules: Object.freeze({ react: 'react', jsx: 'react/jsx-runtime', primitives: '@deepseek-ai/dsh-client-ui-primitives' }),
  store: '@deepseek-ai/dsh-client-store',
  factory: 'conversation.user.text',
  baseURI: 'http://fishball-child.test/',
  /** DSH's own rule ids the bubble evaluates beside a plugin's (session references, whitespace). */
  dshRules: Object.freeze(['session', 'text.collapse-whitespace', 'text.trim-whitespace']),
  textId: 'text',
})

/** A callable, constructible, indexable stand-in: every member, call and construction is another one. */
function inert() {
  const target = function () {}
  const proxy = new Proxy(target, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : key === Symbol.iterator ? function* () {} : proxy),
    apply: () => proxy,
    construct: () => proxy,
  })
  return proxy
}

/**
 * Returns the SDK exports and its live UserText registry, plus evaluate and display helpers.
 *   `registry` is DSH's UserTextRegistry with DSH's own rules registered; register a page's rule on it.
 */
export function realUserText() {
  const page = createBrowserSandbox({ lang: 'en', baseURI: USER_TEXT_SDK.baseURI })
  const file = path.join(DSH_RUNTIME, USER_TEXT_SDK.bundle)
  page.run(fs.readFileSync(file, 'utf8'), file)
  const entry = page.registrations.find((r) => r.id === USER_TEXT_SDK.module)
  if (!entry) throw new Error('the current DSH has no ' + USER_TEXT_SDK.module + ' client bundle')
  const services = []
  class Service { static tracker = Symbol('cordis.tracker'); constructor(ctx) { this.ctx = ctx; services.push(this) } }
  const store = {
    notifySubscribers: (listeners) => { for (const fn of [...listeners]) fn() },
    createSnapshotStore: (value) => ({ getSnapshot: () => value, subscribe: () => () => {}, set(next) { value = next } }),
  }
  const { React } = createReactShim()
  // DSH's own zod, resolved from the installed runtime (the bundle builds its settings schema with it).
  const zod = createRequire(path.join(DSH_RUNTIME, USER_TEXT_SDK.bundle))(USER_TEXT_SDK.zod)
  const platform = {
    [USER_TEXT_SDK.cordis]: { Service }, [USER_TEXT_SDK.store]: store, [USER_TEXT_SDK.zod]: zod,
    [USER_TEXT_SDK.modules.react]: React, [USER_TEXT_SDK.modules.jsx]: jsxRuntime(React),
    [USER_TEXT_SDK.modules.primitives]: fakePrimitives(React), ...reactDomModules(),
  }
  const exportsOf = entry.factory((name) => (name in platform ? platform[name] : inert()))
  const stop = new Error('fbtest: stop after the user-text Factory')
  let factory
  const effects = []
  const ctx = new Proxy({
    effect(fn) { const out = fn(); effects.push(out); return () => { if (typeof out === 'function') out() } },
    get: () => undefined,
    sessions: inert(),
    slots: new Proxy({
      registerFactory(options) { if (options?.name === USER_TEXT_SDK.factory) factory = options },
      inject() { if (factory) throw stop },
    }, { get: (t, key) => t[key] ?? inert() }),
  }, { get: (t, key) => t[key] ?? inert() })
  // Since 0.3.0 the client apply receives the plugin's client config, its volatile fields as observable
  // snapshots (dsh-client-ui-conversation src/types.ts). The only one, the upload concurrency, is
  // unset here: DSH's own absent-value fallback applies, and text evaluation never reads it.
  const config = { maxConcurrentFileUploads: store.createSnapshotStore(undefined) }
  try { exportsOf.apply(ctx, config) } catch (error) { if (error !== stop) throw error }
  const conversation = services.find((s) => s.userText)
  if (!conversation || !factory) throw new Error('DSH\'s conversation apply did not offer its user-text registry and Factory')
  const registry = conversation.userText
  const evaluate = (text, facts = {}) => factory.inject().createUserTextEvaluator()({ text, facts })
  const display = (text, facts) => evaluate(text, facts).map((node) => (node.id === USER_TEXT_SDK.textId ? node.data.display ?? node.data.text : text.slice(node.start, node.end))).join('')
  return { sdk: exportsOf, registry, evaluate, display, rules: () => registry.entries?.() ?? [] }
}
