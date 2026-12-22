/**
 * The hosted window across restarts of the child: what restart-cases.mjs (the window finds the new launch) and
 * restart-recovery-cases.mjs (the new launch's page is refused, lost, late or already there) share. The window under
 * observation, the restarts it can meet, and the assertions on its frame, its admit requests and its state tag.
 *
 * Observed only at the page's requests, its rendered tree and frames, the status route and the K3 fake. A replaced iframe is
 * told apart by its browsing context (frame-ready-cases.mjs frameRefs): the hosted URL is the same before and after. The
 * page's timers are virtual, so "hidden for long", a deadline and the cadence cost no real time, and waiting for an
 * expectation never lets one come due.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { network, refresh } from './checking-cases.mjs'
import { ATTR, CHILD, EXPECT, REMOTE, RESTART, ROUTE, TAG, TEXT, WINDOW } from './constants.mjs'
import { windowView } from './frame-ready-cases.mjs'
import { attrOf, byTag, hostWorld, press, textIn, withAttr } from './world.mjs'

export const [en, zh] = TEXT.langs
export const rowCase = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: RESTART.testMs }, fn)

/** Where a frame's address comes from: each document costs one admission, or none beside a hosted URL (whose src never changes). */
export const ADMITTED = Object.freeze({
  label: 'one-time admission', hosted: undefined, admits: EXPECT.once,
  src: (w) => w.child.admissions.at(-1).url,
  /** Only an admitted page names the launch it belongs to: by the port of its origin. */
  current: (w, src) => new URL(src).port === String(w.child.port),
})
export const HOSTED = Object.freeze({ label: 'hosted URL', hosted: Object.freeze({ show: true, url: REMOTE.page }), admits: EXPECT.none, src: () => REMOTE.framed(en), current: () => true })
export const KINDS = Object.freeze([ADMITTED, HOSTED])

// --------------------------------------------------------------------------------------------- the window under observation

/** The page's network with holdable replies (checking-cases.mjs), and how many requests of a path were ever in flight together. */
function meteredNetwork() {
  const net = network()
  const open = new Map()
  const peaks = new Map()
  return {
    ...net,
    peak: (path) => peaks.get(path) ?? 0,
    async intercept(path, signal, send) {
      const count = (step) => { open.set(path, (open.get(path) ?? 0) + step); peaks.set(path, Math.max(peaks.get(path) ?? 0, open.get(path))) }
      let ended = false
      // An aborted request leaves the wire at once, whenever the route behind it answers.
      const end = () => { if (!ended) { ended = true; count(-1) } }
      count(1)
      signal?.addEventListener('abort', end, { once: true })
      try { return await net.intercept(path, signal, send) } finally { end() }
    },
  }
}
/** The state tags the window shows (one, or none beside the no-instance hint). */
const tagsOf = (tree) => withAttr(tree, ATTR.embedState).map((node) => attrOf(node, ATTR.embedState))
export const claimsReady = (tree) => tagsOf(tree).includes(CHILD.ready.state)

/**
 * The hosted window with virtual polls; `commits` keeps each commit's iframe elements and state tag.
 * @param options.arrange - `(net)`: the page's network before the window opens.
 */
export async function openWindow(t, sdk, { kind = ADMITTED, child = {}, page = {}, framed, arrange = () => {} } = {}) {
  const net = meteredNetwork()
  arrange(net)
  const commits = []
  const onCommit = (tree, slotOf) => commits.push({ frames: byTag(tree, TAG.iframe).map(slotOf), tags: tagsOf(tree) })
  const w = await hostWorld(t, sdk, { hosted: kind.hosted, child })
  const v = await windowView(t, w, { ...page, interceptFetch: net.intercept, onCommit }, { polls: true, framed })
  const sent = (path) => v.page.requests.filter((r) => r.path === path).length
  // In steps shorter than an interval, with the answers arriving in between, as in a browser: a jump would drop every poll
  // that comes due behind one in flight, and let a timer run before the answer to a request sent well ahead of it.
  const elapse = async (ms) => { for (let left = ms; left > 0; left -= RESTART.halfPollMs) await v.tick(Math.min(left, RESTART.halfPollMs)) }
  const polls = (count) => elapse(count * RESTART.pollMs)
  return { ...v, w, kind, net, commits, sent, elapse, polls, lang: page.lang ?? en }
}
/** The window with its first page shown: that page's own frame-ready message arrived. */
export async function shownWindow(t, sdk, options) {
  const v = await openWindow(t, sdk, options)
  await v.signal()
  assert.equal(v.hidden(), false, 'fixture: the first page is not shown')
  return v
}
/** The page of an older locator is of a launch nobody could name. */
export const olderWindow = (t, sdk) => shownWindow(t, sdk, { child: { generation: WINDOW.absent } })
/** What the window has now, to compare with later: its frame, its requests and the commits so far. */
export const snapshot = (v) => ({ frame: v.source(), src: v.frame()?.props.src, slots: v.commits.at(-1).frames, commit: v.commits.length, admits: v.sent(ROUTE.admit), status: v.sent(ROUTE.status) })
/** One hidden period in which `during(child)` happens; answers the snapshot from before it, its `commit` counting from the show. */
export async function away(v, during = () => {}, polls = RESTART.awayPolls) {
  const was = snapshot(v)
  v.page.setHidden(true)
  await v.page.settle()
  during(v.w.child)
  await v.polls(polls)
  // The browser paints this very tree when it reveals the page, before any code of the show has run.
  assert.ok(!claimsReady(v.view.tree()), 'the hidden window still says ready, so the first paint after the show would')
  assert.deepEqual([v.sent(ROUTE.status), v.sent(ROUTE.admit)], [was.status, was.admits], 'the hidden page sent requests')
  const commit = v.commits.length
  v.page.setHidden(false)
  await v.page.settle()
  return { ...was, commit }
}
export const restart = (child) => child.restart()
/** The network is well again, and the replies held so far arrive. */
export const letThrough = (v) => { v.net.restore(); for (const release of v.net.held) release() }
/** A visible page's polls see each state of one restart; `at(state)` looks at the window between them. Answers the snapshot from before it. */
export async function seenRestart(v, at = () => {}) {
  const was = snapshot(v)
  for (const state of CHILD.restarting) {
    v.w.child.set({ state, code: null })
    await v.polls(EXPECT.once)
    await at(state)
  }
  v.w.child.set(CHILD.ready)
  await v.polls(EXPECT.once)
  return was
}
/** One whole restart between two polls of a visible page: both answers say ready. Answers the snapshot from before it. */
export async function missedRestart(v, options) {
  const was = snapshot(v)
  v.w.child.restart(options)
  await v.polls(EXPECT.once)
  return was
}
/** The user's own ways to load the page again. */
export const refreshOf = (v) => refresh(v.view, v.lang)
export const pressRefresh = (v) => press(v.page, refreshOf(v))
export const switchLanguage = async (v) => { v.lang = v.lang === en ? zh : en; v.page.setLang(v.lang); await v.page.settle() }

// --------------------------------------------------------------------------------------------- shared assertions

/** `count` more admit requests than at `was`, and not one more after everything due now has run. */
export async function assertAdmits(v, was, count, when = '') {
  await v.page.waitFor(() => v.sent(ROUTE.admit) - was.admits >= count, RESTART.budgetMs)
  assert.equal(v.sent(ROUTE.admit) - was.admits, count, 'new admit requests ' + when)
}
/** The window's one state tag says exactly `state`. */
export async function assertTag(v, state, when) {
  await v.page.waitFor(() => tagsOf(v.view.tree())[0] === state, RESTART.budgetMs)
  assert.deepEqual(tagsOf(v.view.tree()), [state], 'the state tag ' + when)
}
export const assertReady = (v, when) => assertTag(v, CHILD.ready.state, when)
/** The tag says `state` now and said so in every commit since `was`: not even one paint claimed anything else. */
export async function assertTagThroughout(v, was, state, when) {
  await assertTag(v, state, when)
  assert.deepEqual([...new Set(v.commits.slice(was.commit).flatMap((c) => c.tags))].filter((tag) => tag !== state), [], `the state tags that some commit showed ${when}`)
}
/** No commit since `was`, nor the page as it is now, says ready. */
export function assertNeverReady(v, was, when) {
  assert.ok(!claimsReady(v.view.tree()) && !v.commits.slice(was.commit).some((c) => c.tags.includes(CHILD.ready.state)), 'the state tag says ready ' + when)
}
/** The very iframe of `was` stayed in the document through every commit, and nothing was admitted. */
export async function assertKept(v, was) {
  assert.equal(v.source(), was.frame, 'the iframe was replaced although its launch still runs')
  assert.ok(v.commits.slice(was.commit).every((c) => JSON.stringify(c.frames) === JSON.stringify(was.slots)), 'a commit unmounted the iframe')
  await assertAdmits(v, was, EXPECT.none, 'beside a kept iframe')
}
/** A fresh iframe, alone in the window, at the address of the launch that is ready now. */
export async function assertFreshFrame(v, was) {
  const fresh = () => byTag(v.view.tree(), TAG.iframe).length === EXPECT.once && v.source() !== undefined && v.source() !== was.frame
  const shows = () => `it frames ${v.frame()?.props.src}, the child is on port ${v.w.child.port} as launch ${v.w.child.launches}; the window: ${textIn(v.view.tree())}`
  assert.ok(await v.page.waitFor(fresh, RESTART.budgetMs), `the stale iframe was not replaced by a fresh one: ${shows()}`)
  assert.equal(v.frame().props.src, v.kind.src(v.w), 'the fresh iframe does not frame the last address')
  assert.ok(v.kind.current(v.w, v.frame().props.src), `the fresh iframe is not the current launch's: ${shows()}`)
}
/** The fresh iframe of a new launch, from exactly `admits` admit requests; concealed until its OWN message. */
export async function assertReplaced(v, was, admits = v.kind.admits) {
  await assertFreshFrame(v, was)
  await assertAdmits(v, was, admits, 'for the replacement')
  assert.ok(v.hidden(), 'the replacement showed before its own frame-ready message')
  await v.signal({ source: was.frame ?? null })
  assert.ok(v.hidden(), "another iframe's message revealed the replacement")
}
/** The replacement reports ready: shown, the tag says exactly so, and both stay while polls go on (no further admission). */
export async function assertShown(v, was, admits = v.kind.admits) {
  await v.signal()
  assert.equal(v.hidden(), false, 'the frame-ready message left the replacement concealed')
  await assertReady(v, 'after the frame-ready message')
  const shown = snapshot(v)
  await v.polls(RESTART.steadyPolls)
  await assertKept(v, shown)
  await assertTagThroughout(v, shown, CHILD.ready.state, 'while the shown launch goes on')
  await assertAdmits(v, was, admits, 'after the replacement was shown')
}
/** Replaced under exactly `loading`, then shown under exactly `ready`. */
export async function assertRecovered(v, was, admits) {
  await assertReplaced(v, was, admits)
  await assertTag(v, RESTART.loading, 'while the replacement loads')
  await assertShown(v, was, admits)
}
