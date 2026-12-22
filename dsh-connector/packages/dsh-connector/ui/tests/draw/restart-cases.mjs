/**
 * The hosted window across a restart of the child (constants.mjs RESTART; USE-CASES.md "A restart under an open window"): a
 * new launch normally listens on another port, and a hidden page does not poll, so it can miss the restart altogether.
 * Techniques: state transitions (hidden –restart→ shown, again while the replacement loads, a visible page), EP on the
 * frame's address (one-time admission / hosted URL), the state found on show, the way a status or admission request goes
 * wrong and the age of the locator, BVA on the poll cadence, the frame's deadline and the number of restarts.
 *
 * Observed only at the page's requests, its rendered tree and frames, the status route and the K3 fake. A replaced iframe is
 * told apart by its browsing context (frame-ready-cases.mjs frameRefs): the hosted URL is the same before and after. The
 * page's timers are virtual, so "hidden for long" and the cadence cost no real time.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { assertNotReady } from './cases.mjs'
import { enabled, network, probeFailure, refresh } from './checking-cases.mjs'
import { ADMIT, ATTR, CHILD, EXPECT, FIXTURE, FRAME_READY, HTTP, REMOTE, RESTART, ROUTE, TAG, TEXT, WINDOW } from './constants.mjs'
import { windowView } from './frame-ready-cases.mjs'
import { byTag, hostWorld, press, textIn, withAttr } from './world.mjs'

const [en, zh] = TEXT.langs
const rowCase = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: RESTART.testMs }, fn)

/** Where a frame's address comes from: each document costs one admission, or none beside a hosted URL (whose src never changes). */
const ADMITTED = Object.freeze({ label: 'one-time admission', hosted: undefined, admits: EXPECT.once, src: (w) => w.child.admissions.at(-1).url })
const HOSTED = Object.freeze({ label: 'hosted URL', hosted: Object.freeze({ show: true, url: REMOTE.page }), admits: EXPECT.none, src: () => REMOTE.framed(en) })
const KINDS = Object.freeze([ADMITTED, HOSTED])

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
const claimsReady = (tree) => withAttr(tree, ATTR.embedState, CHILD.ready.state).length > 0

/** The hosted window with virtual polls; `commits` keeps each commit's iframe elements and whether its tag said ready. */
async function openWindow(t, sdk, { kind = ADMITTED, child = {}, page = {}, framed } = {}) {
  const net = meteredNetwork()
  const commits = []
  const onCommit = (tree, slotOf) => commits.push({ frames: byTag(tree, TAG.iframe).map(slotOf), ready: claimsReady(tree) })
  const w = await hostWorld(t, sdk, { hosted: kind.hosted, child })
  const v = await windowView(t, w, { ...page, interceptFetch: net.intercept, onCommit }, { polls: true, framed })
  const sent = (path) => v.page.requests.filter((r) => r.path === path).length
  // One interval at a time, as a browser runs them: a jump would drop every poll that comes due behind one in flight.
  const polls = async (count) => { for (let i = 0; i < count; i++) await v.tick(RESTART.pollMs) }
  return { ...v, w, kind, net, commits, sent, polls }
}
/** The window with its first page shown: that page's own frame-ready message arrived. */
async function shownWindow(t, sdk, options) {
  const v = await openWindow(t, sdk, options)
  await v.signal()
  assert.equal(v.hidden(), false, 'fixture: the first page is not shown')
  return v
}
/** What the window has now, to compare with later: its frame, its requests and the commits so far. */
const snapshot = (v) => ({ frame: v.source(), src: v.frame()?.props.src, slots: v.commits.at(-1).frames, commit: v.commits.length, admits: v.sent(ROUTE.admit), status: v.sent(ROUTE.status) })
/** One hidden period in which `during(child)` happens; answers the snapshot from before it, its `commit` counting from the show. */
async function away(v, during = () => {}, polls = RESTART.awayPolls) {
  const was = snapshot(v)
  v.page.setHidden(true)
  await v.page.settle()
  during(v.w.child)
  await v.polls(polls)
  // The browser paints this very tree when it reveals the page, before any code of the show has run.
  assert.ok(!claimsReady(v.view.tree()), 'the hidden window still says ready, so the first paint after the show would')
  const commit = v.commits.length
  v.page.setHidden(false)
  await v.page.settle()
  return { ...was, commit }
}
const restart = (child) => child.restart()
/** The network is well again, and the replies held so far arrive. */
const letThrough = (v) => { v.net.restore(); for (const release of v.net.held) release() }
/** A visible page's polls see each state of one restart; `at(state)` looks at the window between them. Answers the snapshot from before it. */
async function seenRestart(v, at = () => {}) {
  const was = snapshot(v)
  for (const state of CHILD.restarting) {
    v.w.child.set({ state, code: null })
    await v.polls(EXPECT.once)
    at(state)
  }
  v.w.child.set(CHILD.ready)
  await v.polls(EXPECT.once)
  return was
}
/** One whole restart between two polls of a visible page: both answers say ready. Answers the snapshot from before it. */
async function missedRestart(v, options) {
  const was = snapshot(v)
  v.w.child.restart(options)
  await v.polls(EXPECT.once)
  return was
}
/** The user's own ways to load the page again. */
const pressRefresh = (v) => press(v.page, refresh(v.view, en))
const switchLanguage = (v) => v.page.setLang(zh)

// --------------------------------------------------------------------------------------------- shared assertions

function assertAdmits(v, was, count) {
  assert.equal(v.sent(ROUTE.admit) - was.admits, count, 'new admit requests')
}
/** No commit since `was`, nor the page as it is now, says ready. */
function assertNeverReady(v, was, when) {
  assert.ok(!claimsReady(v.view.tree()) && !v.commits.slice(was.commit).some((c) => c.ready), 'the state tag says ready ' + when)
}
async function assertReady(v, when) {
  assert.ok(await v.page.waitFor(() => claimsReady(v.view.tree()), RESTART.budgetMs), `the state tag does not say ready ${when}: ${textIn(v.view.tree())}`)
}
/** The very iframe of `was` stayed in the document through every commit, and nothing was admitted. */
function assertKept(v, was) {
  assert.equal(v.source(), was.frame, 'the iframe was replaced without a restart')
  assert.ok(v.commits.slice(was.commit).every((c) => JSON.stringify(c.frames) === JSON.stringify(was.slots)), 'a commit unmounted the iframe')
  assertAdmits(v, was, EXPECT.none)
}
/** A fresh iframe, alone in the window, at the address of the launch that is ready now. */
async function assertFreshFrame(v, was) {
  const fresh = () => byTag(v.view.tree(), TAG.iframe).length === EXPECT.once && v.source() !== undefined && v.source() !== was.frame
  assert.ok(await v.page.waitFor(fresh, RESTART.budgetMs), `the stale iframe was not replaced: it frames ${v.frame()?.props.src}, the child is on port ${v.w.child.port} as launch ${v.w.child.launches}`)
  assert.equal(v.frame().props.src, v.kind.src(v.w), 'the fresh iframe does not frame the current address')
}
/** The fresh iframe of a new launch, from exactly the admissions one document costs; concealed until its OWN message. */
async function assertReplaced(v, was) {
  await assertFreshFrame(v, was)
  assertAdmits(v, was, v.kind.admits)
  assert.ok(v.hidden(), 'the replacement showed before its own frame-ready message')
  await v.signal({ source: was.frame })
  assert.ok(v.hidden(), "the replaced iframe's message revealed the replacement")
}
/** The replacement reports ready: shown, the tag says so, and it stays while polls go on (no second admission). */
async function assertShown(v, was) {
  await v.signal()
  assert.equal(v.hidden(), false, 'the frame-ready message left the replacement concealed')
  await assertReady(v, 'after the frame-ready message')
  const shown = snapshot(v)
  await v.polls(RESTART.steadyPolls)
  assertKept(v, shown)
  assertAdmits(v, was, v.kind.admits)
}
async function assertRecovered(v, was) {
  await assertReplaced(v, was)
  await assertShown(v, was)
}

export function registerRestartCases(sdk) {
  // ============================================================ ST-01: the restart a hidden page misses
  for (const kind of KINDS) {
    for (const [part, title, restarts] of [['one restart', 'one full restart', EXPECT.once], ['several restarts', `${RESTART.several} full restarts in one hidden period`, RESTART.several]]) {
      rowCase(sdk, RESTART.id.hidden, `${part}, ${kind.label}`, `shown –hidden, ${title}, shown→ with no user action a fresh iframe at the new launch from ${kind.admits} admit request(s), concealed until its own frame-ready`, async (t) => {
        const v = await shownWindow(t, sdk, { kind })
        await assertRecovered(v, await away(v, (child) => { for (let i = 0; i < restarts; i++) child.restart() }))
      })
    }
    rowCase(sdk, RESTART.id.hidden, `second round, ${kind.label}`, 'recovered once –hidden, another restart, shown→ recovered again, from one more document', async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      await assertRecovered(v, await away(v, restart))
      await assertRecovered(v, await away(v, restart))
    })
  }
  rowCase(sdk, RESTART.id.hidden, 'same port', 'a fixed Fishball port: the restart changes the generation only → a fresh iframe from one new admission', async (t) => {
    const v = await shownWindow(t, sdk)
    await assertRecovered(v, await away(v, (child) => child.restart({ samePort: true })))
  })
  rowCase(sdk, RESTART.id.hidden, 'first page never shown', 'the page hides while its first frame still loads, and the child restarts → that frame is replaced too', async (t) => {
    const v = await openWindow(t, sdk)
    await assertRecovered(v, await away(v, restart))
  })
  rowCase(sdk, RESTART.id.hidden, 'status read in flight', 'the page hides while a status read of the old launch is unanswered → that answer, arriving after the show, does not stand for the new launch', async (t) => {
    const v = await shownWindow(t, sdk)
    v.net.hold(ROUTE.status)
    await v.polls(EXPECT.once)
    assert.equal(v.net.held.length, EXPECT.once, 'fixture: no status read was in flight')
    v.net.restore()
    // No time passes while hidden: the hide itself must end the read, not the read's own time limit.
    const was = await away(v, restart, EXPECT.none)
    assert.equal(v.sent(ROUTE.status) - was.status, EXPECT.once, 'fresh status reads on show')
    for (const release of v.net.held) release()
    await assertRecovered(v, was)
  })

  // ============================================================ ST-02: no restart
  for (const kind of KINDS) {
    rowCase(sdk, RESTART.id.kept, kind.label, 'shown –hidden and shown at once, then hidden for long, no restart→ the same iframe through every commit, no admission; the tag is ready again', async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      for (const polls of [EXPECT.none, RESTART.longPolls]) {
        const was = await away(v, undefined, polls)
        await assertReady(v, 'after a show without a restart')
        await v.polls(RESTART.steadyPolls)
        assertKept(v, was)
        assert.equal(v.hidden(), false, 'the kept page was concealed')
      }
    })
  }

  // ============================================================ TAG-01: shown, the child not checked yet
  for (const kind of KINDS) {
    rowCase(sdk, RESTART.id.checking, `answer pending, ${kind.label}`, 'shown again, the first status answer held → the tag does not say ready, the iframe stays; the answer (no restart) → ready, the same iframe', async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      const was = await away(v, () => v.net.hold(ROUTE.status))
      assert.ok(await v.page.waitFor(() => v.net.held.length > 0, RESTART.budgetMs), 'no status read on show')
      assertNeverReady(v, was, 'before the first status answer after the show')
      assertKept(v, was)
      letThrough(v)
      await assertReady(v, 'after the first fresh status answer')
      assertKept(v, was)
    })
  }
  for (const [mode, title] of [['reject', 'fails'], ['hold', 'never comes']]) {
    rowCase(sdk, RESTART.id.checking, 'unreadable, ' + mode, `shown again, the status answer ${title} → the could-not-check warning, never ready, the iframe stays; status back → ready, the same iframe`, async (t) => {
      const v = await shownWindow(t, sdk)
      const was = await away(v, () => v.net[mode](ROUTE.status))
      const warned = () => probeFailure.test(textIn(v.view.tree()))
      // The product decides how long one read may take; the polls only let that time pass.
      for (let i = 0; i < RESTART.longPolls && !warned(); i++) {
        assertNeverReady(v, was, 'before the first status answer after the show')
        await v.polls(EXPECT.once)
      }
      assert.ok(warned(), 'no could-not-check warning: ' + textIn(v.view.tree()))
      assertNeverReady(v, was, 'while the status is unreadable after the show')
      assertKept(v, was)
      letThrough(v)
      await v.polls(EXPECT.once)
      await assertReady(v, 'once the status is readable again')
      assert.ok(!warned(), 'the warning stayed: ' + textIn(v.view.tree()))
      assertKept(v, was)
    })
  }
  rowCase(sdk, RESTART.id.checking, 'unreadable, then the restart', 'the child restarted while hidden and the first status answer after the show fails → the next answer still replaces the iframe, once; never ready before its frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const was = await away(v, (child) => { child.restart(); v.net.reject(ROUTE.status) })
    v.net.restore()
    await v.polls(EXPECT.once)
    await assertReplaced(v, was)
    assertNeverReady(v, was, 'before the replacement loaded')
    await assertShown(v, was)
  })

  // ============================================================ TAG-02: a restart detected, the replacement not loaded yet
  rowCase(sdk, RESTART.id.replacing, 'admission pending', 'the restart found on show, its admission unanswered → never ready; answered → the replacement, still not ready until its frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    v.net.hold(ROUTE.admit)
    const was = await away(v, restart)
    assertNeverReady(v, was, 'while the replacement is being admitted')
    assert.ok(await v.page.waitFor(() => v.net.held.length > 0, RESTART.budgetMs), 'the restart asked for no admission')
    await v.polls(EXPECT.once)
    assertNeverReady(v, was, 'while the replacement is being admitted')
    letThrough(v)
    await assertReplaced(v, was)
    assertNeverReady(v, was, 'while the replacement loads')
    await assertShown(v, was)
  })
  /** How the replacement's admission goes wrong: `arrange` before the show, undone by its answer. */
  const REFUSALS = [
    ['refused', 'is refused (the child restarted once more in between)', (v) => {
      const { admit } = v.w.child.service
      v.w.child.service.admit = () => Promise.reject(Object.assign(new Error(RESTART.refused), { code: RESTART.refused }))
      return () => { v.w.child.service.admit = admit }
    }],
    ['fails', 'fails on the network', (v) => { v.net.reject(ROUTE.admit); return () => letThrough(v) }],
    ['never answered', 'is never answered', (v) => { v.net.hold(ROUTE.admit); return () => letThrough(v) }],
  ]
  for (const [part, title, arrange] of REFUSALS) {
    rowCase(sdk, RESTART.id.replacing, 'admission ' + part, `the replacement's admission ${title} → never ready; Refresh → a fresh iframe, ready only after its frame-ready`, async (t) => {
      const v = await shownWindow(t, sdk)
      const undo = arrange(v)
      const was = await away(v, restart)
      assertNeverReady(v, was, `although the replacement's admission ${title}`)
      assert.ok(await v.page.waitFor(() => v.sent(ROUTE.admit) > was.admits, RESTART.budgetMs), 'the restart asked for no admission')
      await v.polls(RESTART.steadyPolls)
      assertNeverReady(v, was, `although the replacement's admission ${title}`)
      undo()
      assert.ok(enabled(refresh(v.view, en)), 'Refresh is not offered: ' + textIn(v.view.tree()))
      await pressRefresh(v)
      await assertFreshFrame(v, was)
      assertNeverReady(v, was, 'while the refreshed replacement loads')
      await v.signal()
      await assertReady(v, 'after the frame-ready message')
    })
  }
  for (const kind of KINDS) {
    rowCase(sdk, RESTART.id.replacing, `loading and deadline, ${kind.label}`, `the replacement loads: near-miss messages, ${FRAME_READY.deadlineMs - FRAME_READY.step} ms and the ${FRAME_READY.deadlineMs} ms deadline leave the tag not ready; its late frame-ready → ready`, async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      const was = await away(v, restart)
      await assertReplaced(v, was)
      const { message, deadlineMs, step } = FRAME_READY
      const nearMisses = [{ data: { ...message, version: message.version + step } }, { source: null }]
      // Beside a hosted URL both launches share one origin; an admitted launch has its own, so the old one is a near miss.
      if (kind === ADMITTED) nearMisses.push({ origin: new URL(was.src).origin })
      for (const fields of nearMisses) await v.signal(fields)
      assertNeverReady(v, was, 'after a message that is not the replacement\'s frame-ready')
      await v.polls(deadlineMs / RESTART.pollMs - 1)
      await v.tick(RESTART.pollMs - step)
      assert.ok(!v.again(), 'recovery offered before the deadline')
      assertNeverReady(v, was, 'while the replacement loads')
      await v.tick(step)
      assert.ok(v.again() && textIn(v.view.tree()).includes(FRAME_READY.timeout), 'no recovery at the deadline')
      assertNeverReady(v, was, 'although the replacement did not load in time')
      await assertShown(v, was)
    })
  }
  // Any launch but the window's first needs a frame-ready of its own, however the window met the restart.
  const starting = CHILD.notReady.find((s) => s.state === 'starting')
  // The page of an older locator is of a launch nobody could name; the upgraded locator names only the later ones.
  const olderWindow = (t, sdk) => shownWindow(t, sdk, { child: { generation: WINDOW.absent } })
  const MEETINGS = [
    ['first page never shown', 'the page hid while the first launch\'s frame still loaded', openWindow, (v) => away(v, restart)],
    ['upgraded while hidden', 'the older locator gained generation() with the restart, while the page was hidden', olderWindow, (v) => away(v, (child) => { child.upgrade(); child.restart() })],
    ['upgraded, restart seen', 'the older locator gained generation() and a visible page polled each state of the restart', olderWindow, (v) => { v.w.child.upgrade(); return seenRestart(v) }],
    ['found starting', 'the child was starting on show', shownWindow, async (v) => {
      const was = await away(v, (child) => child.set(starting))
      v.w.child.set(CHILD.ready)
      await v.polls(EXPECT.once)
      return was
    }],
    ['restart seen', 'a visible page polled each state of it', shownWindow, (v) => seenRestart(v)],
    ['restart between two polls', 'a visible page polled before and after it', shownWindow, missedRestart],
  ]
  for (const [part, title, open, meet] of MEETINGS) {
    rowCase(sdk, RESTART.id.replacing, part, `another launch, met because ${title} → its frame loads under a tag that does not say ready; its own frame-ready → ready`, async (t) => {
      const v = await open(t, sdk)
      const was = await meet(v)
      await assertReplaced(v, was)
      assertNeverReady(v, was, 'while the first page of another launch loads')
      await assertShown(v, was)
    })
  }
  rowCase(sdk, RESTART.id.replacing, 'reloaded while it loads', 'Refresh, then a language switch, before the replacement reported ready → each a fresh iframe of the same launch, still not ready until a frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const first = await away(v, restart)
    await assertReplaced(v, first)
    for (const reload of [pressRefresh, switchLanguage]) {
      const was = snapshot(v)
      await reload(v)
      await assertReplaced(v, was)
    }
    assertNeverReady(v, first, 'before any page of the current launch loaded')
    await v.signal()
    await assertReady(v, 'after the frame-ready message')
  })
  rowCase(sdk, RESTART.id.replacing, 'hidden again, no restart', 'the page hides and shows while the replacement loads → the same replacement, still not ready; its frame-ready → ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const first = await away(v, restart)
    await assertReplaced(v, first)
    assertKept(v, await away(v))
    assertNeverReady(v, first, 'while the replacement loads')
    await assertShown(v, first)
  })
  rowCase(sdk, RESTART.id.replacing, 'hidden again, another restart', 'the child restarts again while the replacement loads and the page is hidden → replaced once more; ready only after the last iframe\'s frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const first = await away(v, restart)
    await assertReplaced(v, first)
    const second = await away(v, restart)
    await assertReplaced(v, second)
    assertNeverReady(v, first, 'before a page of the current launch loaded')
    await assertShown(v, second)
  })

  // ============================================================ EP-01: the child found not ready on show
  for (const state of RESTART.foundStates) {
    const found = CHILD.notReady.find((s) => s.state === state)
    rowCase(sdk, RESTART.id.found, state, `the child is ${state} when the page is shown → its state (and code) with the Retry link, no iframe; ready → one new frame`, async (t) => {
      const v = await shownWindow(t, sdk)
      const was = await away(v, (child) => child.set(found))
      await assertNotReady(v.page, v.view, v.w, found)
      assertAdmits(v, was, EXPECT.none)
      v.w.child.set(CHILD.ready)
      await v.polls(EXPECT.once)
      await assertRecovered(v, was)
    })
  }
  rowCase(sdk, RESTART.id.found, 'ready again', 'the page saw the child stop, then hid until it was ready again → one new frame on show', async (t) => {
    const v = await shownWindow(t, sdk)
    const was = snapshot(v)
    v.w.child.set({ state: CHILD.restarting[0], code: null })
    await v.polls(EXPECT.once)
    assert.equal(v.frame(), undefined, 'a frame of a child that is stopping')
    await away(v, restart)
    await assertRecovered(v, was)
  })

  // ============================================================ BVA-01: the requests of a hidden and of a shown page
  rowCase(sdk, RESTART.id.quiet, 'hidden, then the cadence', `hidden for ${2 * RESTART.longPolls} intervals with a restart in between → no status and no admit request; shown → one status read at once, none ${RESTART.pollMs - FRAME_READY.step} ms later, one at ${RESTART.pollMs} ms and at each interval, never two in flight`, async (t) => {
    const v = await shownWindow(t, sdk)
    const was = snapshot(v)
    const reads = () => v.sent(ROUTE.status) - was.status
    v.page.setHidden(true)
    await v.page.settle()
    await v.polls(RESTART.longPolls)
    v.w.child.restart()
    await v.polls(RESTART.longPolls)
    assert.equal(reads(), EXPECT.none, 'status requests of a hidden page')
    assertAdmits(v, was, EXPECT.none)
    v.page.setHidden(false)
    await v.page.settle()
    assert.equal(reads(), EXPECT.once, 'status reads on show')
    await v.tick(RESTART.pollMs - FRAME_READY.step)
    assert.equal(reads(), EXPECT.once, 'status reads before the first interval ended')
    await v.tick(FRAME_READY.step)
    assert.equal(reads(), EXPECT.twice, 'status reads when the first interval ended')
    await v.polls(RESTART.fewPolls)
    assert.equal(reads(), EXPECT.twice + RESTART.fewPolls, 'one status read per interval')
    assert.equal(v.net.peak(ROUTE.status), EXPECT.once, 'status reads in flight together')
  })
  rowCase(sdk, RESTART.id.quiet, 'slow answer', `the first status answer after the show takes ${RESTART.fewPolls} intervals → no second read beside it; the next one after it was answered`, async (t) => {
    const v = await shownWindow(t, sdk)
    const was = await away(v, () => v.net.hold(ROUTE.status))
    await v.polls(RESTART.fewPolls)
    assert.equal(v.sent(ROUTE.status) - was.status, EXPECT.once, 'status reads while the first is unanswered')
    letThrough(v)
    await v.page.settle()
    await v.polls(EXPECT.once)
    assert.equal(v.sent(ROUTE.status) - was.status, EXPECT.twice, 'status reads after the answer')
    assert.equal(v.net.peak(ROUTE.status), EXPECT.once, 'status reads in flight together')
  })
  rowCase(sdk, RESTART.id.quiet, 'opened hidden', 'a window opened in a hidden page asks nothing, however often the child restarts; shown → one status read and the first frame', async (t) => {
    const v = await openWindow(t, sdk, { page: { hidden: true }, framed: false })
    v.w.child.restart()
    await v.polls(RESTART.longPolls)
    assert.deepEqual([v.sent(ROUTE.status), v.sent(ROUTE.admit)], [EXPECT.none, EXPECT.none], 'status and admit requests of a hidden page')
    v.page.setHidden(false)
    assert.ok(await v.page.waitFor(v.frame, RESTART.budgetMs), 'no frame after the first show')
    assert.deepEqual([v.sent(ROUTE.status), v.sent(ROUTE.admit)], [EXPECT.once, EXPECT.once], 'status and admit requests of the first show')
  })

  // ============================================================ ST-03: a page that stays visible
  for (const kind of KINDS) {
    rowCase(sdk, RESTART.id.visible, 'steady, ' + kind.label, `${RESTART.longPolls} polls of one launch → the same iframe and a ready tag in every commit, no admission`, async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      const was = snapshot(v)
      await v.polls(RESTART.longPolls)
      assert.equal(v.sent(ROUTE.status) - was.status, RESTART.longPolls, 'one status read per interval')
      assertKept(v, was)
      assert.ok(claimsReady(v.view.tree()) && v.commits.slice(was.commit).every((c) => c.ready), 'the tag left ready')
    })
    rowCase(sdk, RESTART.id.visible, 'restart between two polls, ' + kind.label, 'no poll saw the child not ready, only the generation differs → replaced at the next poll with no user action', async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      await assertRecovered(v, await missedRestart(v))
    })
  }
  rowCase(sdk, RESTART.id.visible, 'restart between two polls, same port', 'the port and the state are the same at both polls, only the generation differs → replaced from one new admission', async (t) => {
    const v = await shownWindow(t, sdk)
    await assertRecovered(v, await missedRestart(v, { samePort: true }))
  })
  for (const [label, child] of [['current locator', {}], ['older locator', { generation: WINDOW.absent }]]) {
    rowCase(sdk, RESTART.id.visible, 'restart seen, ' + label, 'the polls see each state of the restart → no iframe meanwhile, then one new frame from one admission', async (t) => {
      const v = await shownWindow(t, sdk, { child })
      const was = await seenRestart(v, (state) => {
        assert.equal(withAttr(v.view.tree(), ATTR.embedState, state).length, EXPECT.once, 'no state tag ' + state)
        assert.equal(v.frame(), undefined, 'a frame of a child that is ' + state)
      })
      await assertRecovered(v, was)
    })
  }
  /** Reloads of a healthy window: a fresh frame of the same launch, the tag ready throughout (it loads, nothing is wrong). */
  async function assertReloads(v, actions) {
    for (const act of actions) {
      const was = snapshot(v)
      await act(v)
      await assertReplaced(v, was)
      assert.ok(claimsReady(v.view.tree()) && v.commits.slice(was.commit).every((c) => c.ready), 'the tag left ready while a page of the same launch loads')
      await v.signal()
      assert.equal(v.hidden(), false, 'the reloaded page stayed concealed')
    }
  }
  rowCase(sdk, RESTART.id.visible, 'first open, Refresh, language', 'no restart: the tag is ready while the first frame loads, through a Refresh before it loaded and a language switch after, each one new admission', async (t) => {
    const v = await openWindow(t, sdk)
    assert.ok(v.hidden() && claimsReady(v.view.tree()), 'the tag is not ready while the first frame loads')
    await assertReloads(v, [pressRefresh, switchLanguage])
  })
  rowCase(sdk, RESTART.id.visible, 'opened while starting', 'the window opens on a starting child: its state, no iframe; ready → the first launch\'s frame loads under a ready tag, as on any first open', async (t) => {
    const v = await openWindow(t, sdk, { child: { status: starting }, framed: false })
    assert.ok(await v.page.waitFor(() => withAttr(v.view.tree(), ATTR.embedState, starting.state).length === EXPECT.once, RESTART.budgetMs), 'no state tag starting')
    assert.equal(v.frame(), undefined, 'a frame of a child that is starting')
    v.w.child.set(CHILD.ready)
    await v.polls(EXPECT.once)
    assert.ok(await v.page.waitFor(v.frame, RESTART.budgetMs), 'no frame once the child is ready')
    assert.equal(v.sent(ROUTE.admit), EXPECT.once, 'admit requests of the first open')
    assert.ok(v.hidden() && claimsReady(v.view.tree()) && v.commits.filter((c) => c.frames.length > 0).every((c) => c.ready), 'the tag is not ready while the first frame loads')
    await v.signal()
    assert.equal(v.hidden(), false, 'the first page stayed concealed')
    await assertReady(v, 'after the first page loaded')
  })
  rowCase(sdk, RESTART.id.visible, 'Refresh after a recovery', 'the restart is over once the replacement loaded: Refresh of the current launch keeps the tag ready, as before any restart', async (t) => {
    const v = await shownWindow(t, sdk)
    await assertRecovered(v, await away(v, restart))
    await assertReloads(v, [pressRefresh])
  })

  // ============================================================ EP-02: the launch id is not known
  rowCase(sdk, RESTART.id.older, 'older locator', 'no generation(): a restart while hidden cannot be told → as before: the same iframe, no admission however long it polls, the tag ready again', async (t) => {
    const v = await shownWindow(t, sdk, { child: { generation: WINDOW.absent } })
    const was = await away(v, restart)
    await assertReady(v, 'after the show')
    await v.polls(RESTART.longPolls)
    assertKept(v, was)
    await assertReady(v, 'while the older locator stays ready')
  })
  const hideGeneration = (child) => { child.generationUnknown = true }
  for (const [part, title, begin] of [
    ['null for a while, visible', 'between two polls', (v) => { hideGeneration(v.w.child); return snapshot(v) }],
    ['null for a while, on show', 'on show', (v) => away(v, hideGeneration)],
  ]) {
    rowCase(sdk, RESTART.id.older, part, `the ready child's generation is null ${title}, then the same id again → the same iframe throughout, no admission, the tag ready`, async (t) => {
      const v = await shownWindow(t, sdk)
      const was = await begin(v)
      await v.polls(RESTART.fewPolls)
      v.w.child.generationUnknown = false
      await v.polls(RESTART.fewPolls)
      assertKept(v, was)
      await assertReady(v, 'with the same launch id again')
    })
  }
  rowCase(sdk, RESTART.id.older, 'null, then another id', 'the child restarted while hidden and its generation is null on show, then the new id → replaced once', async (t) => {
    const v = await shownWindow(t, sdk)
    const was = await away(v, (child) => { child.restart(); hideGeneration(child) })
    v.w.child.generationUnknown = false
    await v.polls(EXPECT.once)
    await assertRecovered(v, was)
  })

  // ============================================================ EP-03: GET child/status carries the generation
  /** The route's whole answer: its keys exactly, and no origin, URL, entry key or ticket of the child. */
  async function statusAnswer(w) {
    const { status, json, text } = await w.request('GET', ROUTE.status)
    assert.equal(status, HTTP.ok, text)
    assert.deepEqual(Object.keys(json).sort(), [...RESTART.statusKeys].sort(), 'the status answer\'s keys')
    assert.deepEqual([String(w.child.port), RESTART.urlMark, ADMIT.ticketPrefix, FIXTURE.hostedEntry].filter((secret) => text.includes(secret)), [], 'the status answer names the child\'s address or a credential: ' + text)
    return json
  }
  rowCase(sdk, RESTART.id.route, 'ready', 'a ready child → {ok, status, target, generation}: the locator\'s launch id, the same at each read', async (t) => {
    const w = await hostWorld(t, sdk)
    const answer = await statusAnswer(w)
    assert.deepEqual(answer, { ok: true, status: CHILD.ready, target: CHILD.connectedTarget, generation: FIXTURE.launch + w.child.launches })
    assert.deepEqual(await statusAnswer(w), answer)
  })
  rowCase(sdk, RESTART.id.route, 'not ready', `${CHILD.notReady.map((s) => s.state).join(', ')} → generation null beside the state`, async (t) => {
    const w = await hostWorld(t, sdk)
    for (const { state, code } of CHILD.notReady) {
      w.child.set({ state, code })
      const answer = await statusAnswer(w)
      assert.deepEqual([answer.status, answer.generation], [{ state, code }, null])
    }
  })
  rowCase(sdk, RESTART.id.route, 'restarts', 'a launch on another port, then one on the same port → another generation each time', async (t) => {
    const w = await hostWorld(t, sdk)
    const seen = [(await statusAnswer(w)).generation]
    for (const samePort of [false, true]) {
      w.child.restart({ samePort })
      seen.push((await statusAnswer(w)).generation)
    }
    assert.equal(new Set(seen).size, seen.length, 'a generation came back: ' + JSON.stringify(seen))
  })
  rowCase(sdk, RESTART.id.route, 'older locator', 'a locator without generation() → generation null, the rest as before', async (t) => {
    const w = await hostWorld(t, sdk, { child: { generation: WINDOW.absent } })
    assert.deepEqual(await statusAnswer(w), { ok: true, status: CHILD.ready, target: CHILD.connectedTarget, generation: null })
  })
}
