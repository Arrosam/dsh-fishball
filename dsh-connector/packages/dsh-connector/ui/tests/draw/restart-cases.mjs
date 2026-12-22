/**
 * The hosted window finds a restart of the child (constants.mjs RESTART; USE-CASES.md "A restart under an open window"): a
 * new launch normally listens on another port, and a hidden page does not poll, so it can miss the restart altogether.
 * Techniques: state transitions (hidden –restart→ shown, again while the replacement loads, a visible page), EP on the
 * frame's address (one-time admission / hosted URL), the state found on show, the way a status request goes wrong and the
 * age of the locator, BVA on the poll cadence, the frame's deadline and the number of restarts. What goes wrong with the
 * new launch's page is restart-recovery-cases.mjs; the window, its restarts and the assertions are restart-window.mjs.
 */
import assert from 'node:assert/strict'
import { assertNotReady } from './cases.mjs'
import { probeFailure } from './checking-cases.mjs'
import { ADMIT, CHILD, EXPECT, FIXTURE, FRAME_READY, HTTP, RESTART, ROUTE, WINDOW } from './constants.mjs'
import {
  ADMITTED, assertAdmits, assertKept, assertNeverReady, assertReady, assertRecovered, assertReplaced, assertShown, assertTag, assertTagThroughout, away,
  KINDS, letThrough, missedRestart, olderWindow, openWindow, pressRefresh, restart, rowCase, seenRestart, shownWindow, snapshot, switchLanguage,
} from './restart-window.mjs'
import { hostWorld, textIn } from './world.mjs'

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
        const kept = snapshot(v)
        await v.polls(RESTART.steadyPolls)
        await assertKept(v, was)
        await assertTagThroughout(v, kept, CHILD.ready.state, 'while the kept page goes on')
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
      await assertTag(v, RESTART.loading, 'before the first status answer after the show')
      await assertKept(v, was)
      letThrough(v)
      await assertReady(v, 'after the first fresh status answer')
      await assertKept(v, was)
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
      await assertTag(v, RESTART.unknown, 'while the status is unreadable after the show')
      await assertKept(v, was)
      letThrough(v)
      await v.polls(EXPECT.once)
      await assertReady(v, 'once the status is readable again')
      assert.ok(!warned(), 'the warning stayed: ' + textIn(v.view.tree()))
      await assertKept(v, was)
    })
  }
  rowCase(sdk, RESTART.id.checking, 'unreadable, then the restart', 'the child restarted while hidden and the first status answer after the show fails → the next answer still replaces the iframe, once; never ready before its frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const was = await away(v, (child) => { child.restart(); v.net.reject(ROUTE.status) })
    v.net.restore()
    await v.polls(EXPECT.once)
    await assertReplaced(v, was)
    assertNeverReady(v, was, 'before the replacement loaded')
    await assertTag(v, RESTART.loading, 'while the replacement loads')
    await assertShown(v, was)
  })

  // ============================================================ TAG-02: a restart detected, the replacement not loaded yet
  rowCase(sdk, RESTART.id.replacing, 'admission pending', 'the restart found on show, its admission unanswered → never ready; answered → the replacement, still not ready until its frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    v.net.hold(ROUTE.admit)
    const was = await away(v, restart)
    assert.ok(await v.page.waitFor(() => v.net.held.length > 0, RESTART.budgetMs), 'the restart asked for no admission')
    await v.polls(EXPECT.once)
    await assertTagThroughout(v, was, RESTART.loading, 'while the replacement is being admitted')
    letThrough(v)
    await assertReplaced(v, was)
    await assertTagThroughout(v, was, RESTART.loading, 'while the replacement loads')
    await assertShown(v, was)
  })
  for (const kind of KINDS) {
    rowCase(sdk, RESTART.id.replacing, `loading and deadline, ${kind.label}`, `the replacement loads: near-miss messages, ${FRAME_READY.deadlineMs - FRAME_READY.step} ms leave the tag at loading; the ${FRAME_READY.deadlineMs} ms deadline → failed with the recovery; its late frame-ready → shown, ready`, async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      const was = await away(v, restart)
      await assertReplaced(v, was)
      const { message, deadlineMs, step } = FRAME_READY
      const nearMisses = [{ data: { ...message, version: message.version + step } }, { source: null }]
      // Beside a hosted URL both launches share one origin; an admitted launch has its own, so the old one is a near miss.
      if (kind === ADMITTED) nearMisses.push({ origin: new URL(was.src).origin })
      for (const fields of nearMisses) await v.signal(fields)
      await assertTagThroughout(v, was, RESTART.loading, 'after a message that is not the replacement\'s frame-ready')
      await v.elapse(deadlineMs - step)
      assert.ok(!v.again(), 'recovery offered before the deadline')
      await assertTagThroughout(v, was, RESTART.loading, 'while the replacement loads')
      await v.tick(step)
      assert.ok(v.again() && textIn(v.view.tree()).includes(FRAME_READY.timeout), 'no recovery at the deadline')
      assertNeverReady(v, was, 'although the replacement did not load in time')
      await assertTag(v, RESTART.failed, 'at the deadline of the replacement')
      await assertShown(v, was)
    })
  }
  // Any launch but the window's first needs a frame-ready of its own, however the window met the restart.
  const starting = CHILD.notReady.find((s) => s.state === 'starting')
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
      await assertTag(v, RESTART.loading, 'while the first page of another launch loads')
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
    await assertTagThroughout(v, first, RESTART.loading, 'before any page of the current launch loaded')
    await v.signal()
    await assertReady(v, 'after the frame-ready message')
  })
  rowCase(sdk, RESTART.id.replacing, 'hidden again, no restart', 'the page hides and shows while the replacement loads → the same replacement, still not ready; its frame-ready → ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const first = await away(v, restart)
    await assertReplaced(v, first)
    await assertKept(v, await away(v))
    await assertTagThroughout(v, first, RESTART.loading, 'while the replacement loads')
    await assertShown(v, first)
  })
  rowCase(sdk, RESTART.id.replacing, 'hidden again, another restart', 'the child restarts again while the replacement loads and the page is hidden → replaced once more; ready only after the last iframe\'s frame-ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const first = await away(v, restart)
    await assertReplaced(v, first)
    const second = await away(v, restart)
    await assertReplaced(v, second)
    await assertTagThroughout(v, first, RESTART.loading, 'before a page of the current launch loaded')
    await assertShown(v, second)
  })

  // ============================================================ EP-01: the child found not ready on show
  for (const state of RESTART.foundStates) {
    const found = CHILD.notReady.find((s) => s.state === state)
    rowCase(sdk, RESTART.id.found, state, `the child is ${state} when the page is shown → its state (and code) with the Retry link, no iframe; ready → one new frame`, async (t) => {
      const v = await shownWindow(t, sdk)
      const was = await away(v, (child) => child.set(found))
      await assertNotReady(v.page, v.view, v.w, found)
      await assertTag(v, state, 'on show')
      await assertAdmits(v, was, EXPECT.none)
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
    await assertAdmits(v, was, EXPECT.none)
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
    await assertTag(v, RESTART.loading, 'while the page of the launch found on show loads')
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
    await assertReady(v, 'after the slow answer')
  })
  rowCase(sdk, RESTART.id.quiet, 'opened hidden', 'a window opened in a hidden page asks nothing, however often the child restarts; shown → one status read and the first frame', async (t) => {
    const v = await openWindow(t, sdk, { page: { hidden: true }, framed: false })
    v.w.child.restart()
    await v.polls(RESTART.longPolls)
    assert.deepEqual([v.sent(ROUTE.status), v.sent(ROUTE.admit)], [EXPECT.none, EXPECT.none], 'status and admit requests of a hidden page')
    v.page.setHidden(false)
    assert.ok(await v.page.waitFor(v.frame, RESTART.budgetMs), 'no frame after the first show')
    assert.deepEqual([v.sent(ROUTE.status), v.sent(ROUTE.admit)], [EXPECT.once, EXPECT.once], 'status and admit requests of the first show')
    await assertReady(v, 'while the first page of the window loads')
  })

  // ============================================================ ST-03: a page that stays visible
  for (const kind of KINDS) {
    rowCase(sdk, RESTART.id.visible, 'steady, ' + kind.label, `${RESTART.longPolls} polls of one launch → the same iframe and a ready tag in every commit, no admission`, async (t) => {
      const v = await shownWindow(t, sdk, { kind })
      const was = snapshot(v)
      await v.polls(RESTART.longPolls)
      assert.equal(v.sent(ROUTE.status) - was.status, RESTART.longPolls, 'one status read per interval')
      await assertKept(v, was)
      await assertTagThroughout(v, was, CHILD.ready.state, 'under a steady launch')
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
      const was = await seenRestart(v, async (state) => {
        await assertTag(v, state, 'while the child is ' + state)
        assert.equal(v.frame(), undefined, 'a frame of a child that is ' + state)
      })
      // Whether the tag waits for the frame-ready is decided for a launch with an id only, and TAG-02 checks it there.
      await assertReplaced(v, was)
      await assertShown(v, was)
    })
  }
  /** Reloads of a healthy window: a fresh frame of the same launch, the tag ready throughout (it loads, nothing is wrong). */
  async function assertReloads(v, actions) {
    for (const act of actions) {
      const was = snapshot(v)
      await act(v)
      await assertReplaced(v, was)
      await assertTagThroughout(v, was, CHILD.ready.state, 'while a page of the same launch loads')
      await v.signal()
      assert.equal(v.hidden(), false, 'the reloaded page stayed concealed')
      await assertReady(v, 'after the reloaded page loaded')
    }
  }
  rowCase(sdk, RESTART.id.visible, 'first open, Refresh, language', 'no restart: the tag is ready while the first frame loads, through a Refresh before it loaded and a language switch after, each one new admission', async (t) => {
    const v = await openWindow(t, sdk)
    assert.ok(v.hidden(), 'the first frame showed before its frame-ready')
    await assertReady(v, 'while the first frame loads')
    await assertReloads(v, [pressRefresh, switchLanguage])
  })
  rowCase(sdk, RESTART.id.visible, 'opened while starting', 'the window opens on a starting child: its state, no iframe; ready → the first launch\'s frame loads under a ready tag, as on any first open', async (t) => {
    const v = await openWindow(t, sdk, { child: { status: starting }, framed: false })
    await assertTag(v, starting.state, 'over a starting child')
    assert.equal(v.frame(), undefined, 'a frame of a child that is starting')
    v.w.child.set(CHILD.ready)
    await v.polls(EXPECT.once)
    assert.ok(await v.page.waitFor(v.frame, RESTART.budgetMs), 'no frame once the child is ready')
    assert.equal(v.sent(ROUTE.admit), EXPECT.once, 'admit requests of the first open')
    assert.ok(v.hidden(), 'the first frame showed before its frame-ready')
    await assertTagThroughout(v, { commit: v.commits.findIndex((c) => c.frames.length > 0) }, CHILD.ready.state, 'while the first frame loads')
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
    const v = await olderWindow(t, sdk)
    const was = await away(v, restart)
    await assertReady(v, 'after the show')
    await v.polls(RESTART.longPolls)
    await assertKept(v, was)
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
      await assertKept(v, was)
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
