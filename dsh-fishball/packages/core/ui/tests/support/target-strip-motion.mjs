/**
 * U09 (DESIGN.md §41.4 Q4 row 12, task U09 "target strip"): the sidebar target list of fishball-ui's real client and
 * chunks (unread) in the scripted DSH page (./ui-page.mjs), mounted in DSH's `sidebar.workspaces` slot as the wide list
 * or the rail, on the virtual clock and with the attribute / inline-style logs of ./brand-motion.mjs. Nothing here is an
 * oracle of the motion; it only lets a case see what a browser would show.
 *
 * - Every host element rendered with a ref is an element of the page's DOM (fake-dom `hostRef`, kept per render path);
 *   the shim's commit hook names each rendered node's render path, so a node is matched with its element (if any) and
 *   'inside the target' is 'below its render path'. An attribute or a transform counts when either the rendered prop
 *   or the element carries it (the requirement does not say whether React or the page writes it).
 * - Collapsing or expanding the sidebar is a remount (DSH draws the rail and the list as different subtrees): each mount
 *   is a fresh root key, so a mounted view gets fresh elements, as in a browser (./brand-motion.mjs' reuse limitation
 *   does not arise).
 * - The page's matchMedia answers the reduced-motion preference (`setReducedMotion`), as ./brand-shell.mjs does.
 * - Every request to a target route is recorded in `posts` (core's routes are scripted; none is expected here).
 * Frames come from fishball-ui's real pure frame view (./b-targets.mjs `viewModule`), as core would send them.
 */
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { SCRIPTED } from 'fishball-test-helpers/scripted-page'
import { FIXTURE, SEAM_TARGETS, SIDEBAR, snapshotOf, targetView, viewModule } from './b-targets.mjs'
import { U08, instrument, virtualClock } from './brand-motion.mjs'
import { HEALTH_HOOK } from './page-stream.mjs'
import { uiPage } from './ui-page.mjs'

export const U09 = Object.freeze({
  /** The requirement's hooks (the sidebar target list, unchanged context, and the replacement in progress). */
  hook: Object.freeze({
    view: 'data-fishball-targets', target: 'data-fishball-target', state: 'data-fishball-target-state',
    swapping: 'data-fishball-target-swapping', name: 'data-fishball-target-name', badge: 'data-fishball-target-badge',
    details: 'data-fishball-target-details', url: 'data-fishball-target-url', open: 'data-open',
    stale: 'data-fishball-targets-stale', expanded: 'aria-expanded', controls: 'aria-controls', label: 'aria-label',
    retry: HEALTH_HOOK.retry, stateDot: 'StateDot', primitive: 'data-primitive', tooltip: 'data-fbtest-tooltip',
  }),
  /** The two mounted views: the wide list and the collapsed rail ([data-fishball-targets] values). */
  view: Object.freeze({ list: 'list', rail: 'rail' }),
  state: SEAM_TARGETS.state,
  /** The badge word while the stream is not live (unchanged context). */
  staleWord: Object.freeze({ en: 'Out of date', zh: '已过时' }),
  /** A rail dot's label: `<name> · <badge>`. */
  labelJoin: ' · ',
  lang: Object.freeze({ en: 'en', zh: 'zh' }),
  transform: 'transform',
  /** Core's target routes (none may be requested by a replacement). */
  routes: Object.freeze(Object.values(SIDEBAR.routePath)),
  /** The browser's IANA zone the frames are drawn in (fixture). */
  zone: FIXTURE.zones[0],
  /** Observation budgets of the virtual clock (./brand-motion.mjs): the card spring ends well inside settleMs. */
  clock: U08.clock,
  mountKey: FIXTURE.mountKey + 'u09-',
  reduce: /prefers-reduced-motion:reduce/, noPreference: /prefers-reduced-motion:no-preference/,
})

const H = U09.hook
const spin = () => new Promise((resolve) => setImmediate(resolve))
const has = (node, name) => node.props[name] !== undefined && node.props[name] !== false
const below = (node) => (node ? findAll([node], () => true) : [])

/** One frame from the real view: `rows` are `{i, state, ...TargetView overrides}` in the order given. */
export async function stripFrame(rows, lang = U09.lang.en) {
  const { targetsView } = await viewModule()
  return targetsView(snapshotOf(rows.map(({ i, ...overrides }) => targetView(i, overrides))), lang, U09.zone)
}

/**
 * The sidebar page. Options: `lang`, `reducedMotion` (the preference at load), `wide` (the first mount's view,
 * default the list), `folded` (leave the list as it loads, one line; default opened, as the target cases need it).
 */
export async function stripPage(t, { lang = U09.lang.en, reducedMotion = false, wide = true, folded = false } = {}) {
  const clock = virtualClock()
  const log = { attrs: [], styles: [], focus: [] }
  const posts = []
  let reduced = reducedMotion
  let slotOf = () => undefined
  const answer = (query) => {
    const text = String(query).replace(/\s+/g, '')
    if (U09.reduce.test(text)) return reduced
    if (U09.noPreference.test(text)) return !reduced
    return false
  }
  const p = await uiPage(t, {
    lang, hostRefs: true,
    shimOptions: { commit(_tree, of) { slotOf = of } },
    prepareWorld(w) {
      w.media = answer
      w.html.setAttribute(SIDEBAR.pageMark, '')
      w.fetchOther = async (call) => { posts.push({ path: call.path, method: call.method, body: call.body, at: clock.now }); return { status: SCRIPTED.ok, json: { ok: true } } }
      w.onSandbox = (sandbox) => clock.install(sandbox)
      w.onDocument = (_document, dom) => {
        instrument(dom, log, clock)
        // Focus moves are logged too: a replacement must neither take nor drop focus.
        for (const name of ['focus', 'blur']) {
          const own = dom.Element.prototype[name]
          dom.Element.prototype[name] = function moveFocus(...args) { log.focus.push({ el: this, name, at: clock.now }); return own.apply(this, args) }
        }
      }
    },
  })
  const w = p.world
  const mounts = { n: 0, keys: [], expands: 0 }
  const flush = async () => { await p.settle(); clock.due(); await p.settle() }
  const elementsByPath = () => new Map(w.dom.hosted().map((el) => [el.path, el]))

  /** Mount a fresh view (`wide` true: the list; false: the rail) beside the mounted ones; answers its key. */
  async function mountView(isWide) {
    const key = U09.mountKey + (mounts.n += 1)
    await p.mount(key, SIDEBAR.slot, { wide: isWide, expandSidebar() { mounts.expands += 1 } })
    mounts.keys.push({ key, wide: isWide })
    await flush()
    return key
  }
  async function unmountView(key) { await p.unmount(key); mounts.keys = mounts.keys.filter((m) => m.key !== key); await flush() }
  if (!folded) {
    const key = await mountView(true)
    await p.press(findAll(w.shim.treeOf(key), (n) => n.props?.[SIDEBAR.foldHook] !== undefined)[0])
    await unmountView(key)
  }
  await mountView(wide)

  /** The view the case looks at: the most recently mounted one (or the one named by `key`). */
  const current = () => mounts.keys.at(-1)
  const tree = (key = current()?.key) => (key ? w.shim.treeOf(key) : [])
  const nodes = (key) => findAll(tree(key), () => true)
  const handle = {
    world: w, clock, log, posts, mounts, flush,
    tree, nodes,
    pathOf: (node) => (node ? slotOf(node) : undefined),
    /** The page element a rendered node is (null when it has no ref). */
    elementOf: (node) => (node ? elementsByPath().get(slotOf(node)) ?? null : null),
    /** Whether a rendered node carries an attribute, as a prop or on its element. */
    attr(node, name) {
      if (!node) return false
      if (has(node, name)) return true
      return Boolean(handle.elementOf(node)?.hasAttribute(name))
    },
    /** A rendered node's inline transform, from its element or its style prop ('' for none). */
    transformOf(node) {
      const el = handle.elementOf(node)
      const fromElement = el ? String(el.style.transform ?? '') : ''
      return fromElement !== '' ? fromElement : String(node?.props?.style?.transform ?? '')
    },
    viewRoot: (key) => nodes(key).find((n) => has(n, H.view)),
    viewKind: (key) => handle.viewRoot(key)?.props[H.view],
    /** The [data-fishball-target=id] element of a view (the list's li or the rail's dot button). */
    target: (id, key) => nodes(key).find((n) => n.props[H.target] === id),
    targetIds: (key) => nodes(key).filter((n) => n.props[H.target] !== undefined).map((n) => n.props[H.target]),
    inside: (id, key) => below(handle.target(id, key)),
    foldButton: (key) => nodes(key).find((n) => has(n, SIDEBAR.foldHook)),
    rowButton: (id, key) => handle.inside(id, key).find((n) => n.tag === 'button' && n.props[H.expanded] !== undefined),
    nameNode: (id, key) => handle.inside(id, key).find((n) => has(n, H.name)),
    badgeNode: (id, key) => handle.inside(id, key).find((n) => has(n, H.badge)),
    dot: (id, key) => handle.inside(id, key).find((n) => n.props[H.primitive] === H.stateDot),
    details: (id, key) => nodes(key).filter((n) => n.props[H.details] === id),
    urlText: (id, key) => { const d = handle.details(id, key)[0]; const u = below(d).find((n) => has(n, H.url)); return u ? textOf(u).trim() : undefined },
    text: (node) => (node ? textOf(node).trim() : undefined),
    below,
    /** Every view mounted now: `[{key, wide}]`. */
    views: () => [...mounts.keys],
    mountView, unmountView,
    /** The sidebar collapses (to the rail) or expands (to the list): the mounted view goes, the other one mounts. */
    async setWide(isWide) { const was = current(); if (was) await unmountView(was.key); return mountView(isWide) },
    /** The current view unmounts and the same kind mounts again (a page refresh of the sidebar). */
    async remount() { const was = current(); await unmountView(was.key); return mountView(was.wide) },
    async unmountAll() { for (const m of [...mounts.keys]) await unmountView(m.key) },
    /** Advance the page's time by `ms`, one frame at a time; `onFrame()` sees the page after each frame. */
    async advance(ms, onFrame) {
      const end = clock.now + ms
      while (clock.now < end) {
        clock.frame()
        for (let i = 0; i < U09.clock.spinsPerFrame; i++) await spin()
        clock.due()
        onFrame?.()
      }
      await flush()
    },
    rest: () => handle.advance(U09.clock.settleMs),
    /** The live (not page-closed) page connections' strip view gets `frame`. */
    async deliver(frame) { await p.deliver(SIDEBAR.streamTopic, frame); await flush() },
    /** The page connection errors: stale (the browser retries) or closed (it gave up). */
    async fail(closed) { await p.fail(closed); await flush() },
    /** Press the Reconnect control the view shows (a closed connection). */
    async reconnect() { const retry = nodes().find((n) => has(n, H.retry)); if (!retry) throw new Error('no Reconnect control in the sidebar'); await p.press(retry); await flush() },
    async press(node) { if (!node) throw new Error('nothing to press'); await p.press(node); await flush() },
    async setLang(next) { await p.setLang(next); await flush() },
    async setReducedMotion(value) { reduced = value; w.setMedia(answer); await flush() },
    /** Requests to core's target routes since log position `from`. */
    targetPosts: (from = 0) => posts.slice(from).filter((x) => U09.routes.includes(new URL(x.path, w.base).pathname)),
    /** Every page error: thrown frame / timer callbacks, module errors and failed Cordis fibers. */
    errors: () => [...clock.errors, ...w.errors.map((e) => String(e?.stack ?? e?.message ?? e)), ...w.failedFibers.map((f) => 'failed fiber ' + f)],
    mark: () => ({ attrs: log.attrs.length, styles: log.styles.length, focus: log.focus.length, posts: posts.length }),
  }
  return handle
}
