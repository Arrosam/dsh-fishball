/**
 * The page of a new launch that does not simply load (constants.mjs RESTART; USE-CASES.md "A new launch's page that does not
 * load"): its admission is refused for the host name, lost on the network or refused by the child, its frame never reports
 * ready, or the window already holds it when the status names the launch. A *replacement* is the page of any launch but the
 * window's first that has not sent its own frame-ready yet; every other page keeps the rules of a first open.
 * Techniques: decision tables (page × how its admission ends), state transitions (lost → asked again → opened / given up,
 * hidden and shown in between, another launch in between, the order of status and frame-ready), BVA on the number of
 * requests and on each delay (the time limit of a request, the interval before the next one, the frame's deadline).
 * The window under observation is restart-window.mjs.
 */
import assert from 'node:assert/strict'
import { enabled } from './checking-cases.mjs'
import { ADMIT, ATTR, CHILD, EXPECT, FIXTURE, FRAME_READY, HTTP, PAGE_HOST, REFUSAL_TEXT, REMOTE, RESTART, ROUTE, TAG, WINDOW } from './constants.mjs'
import {
  assertAdmits, assertFreshFrame, assertKept, assertNeverReady, assertReady, assertRecovered, assertReplaced, assertShown, assertTag, assertTagThroughout, away,
  en, HOSTED, KINDS, letThrough, missedRestart, olderWindow, openWindow, pressRefresh, refreshOf, restart, rowCase, seenRestart, shownWindow, snapshot, switchLanguage, zh,
} from './restart-window.mjs'
import { byTag, hostWorld, press, textIn, withAttr } from './world.mjs'

const { step, deadlineMs, timeout: NOT_LOADED } = FRAME_READY
const { loading: LOADING, failed: FAILED, pollMs, halfPollMs, requestMs } = RESTART
/** The first request and its retries. */
const ALL_REQUESTS = EXPECT.once + RESTART.retries
const HOSTNAME_REFUSED = ADMIT.refused.hostname

/** How an admission is lost on the network: `lose(net)` every one from now on; each is lost `takesMs` after it was sent. */
const LOSSES = Object.freeze([
  Object.freeze({ part: 'rejected', title: 'rejects', lose: (net) => net.reject(ROUTE.admit), takesMs: 0 }),
  Object.freeze({ part: 'unanswered', title: `is not answered within ${requestMs} ms`, lose: (net) => net.hold(ROUTE.admit), takesMs: requestMs }),
])
const [REJECTED] = LOSSES
const lost = () => new TypeError('fbtest: the connection was lost')

const alerted = (v, text) => withAttr(v.view.tree(), ATTR.role, ATTR.alert).some((node) => textIn(node).includes(text))
const canRefresh = (v) => Boolean(enabled(refreshOf(v)))
/** The body of an admission that opened no page: the alert alone, and Refresh to ask again. */
async function assertNotOpened(v) {
  assert.ok(await v.page.waitFor(() => alerted(v, RESTART.notOpened), RESTART.budgetMs), 'no could-not-be-opened alert: ' + textIn(v.view.tree()))
  assert.deepEqual(byTag(v.view.tree(), TAG.iframe), [], 'an iframe beside the alert')
  assert.ok(canRefresh(v), 'Refresh is not enabled beside the alert')
}
/** Given up: exactly failed, with the alert, and nothing more is asked however long it stays. */
async function assertGivenUp(v, was, requests) {
  await assertTag(v, FAILED, 'once the replacement could not be opened')
  await assertNotOpened(v)
  const given = snapshot(v)
  await v.polls(RESTART.steadyPolls)
  await assertAdmits(v, was, requests, 'after the window gave up')
  await assertTagThroughout(v, given, FAILED, 'after the window gave up')
  assertNeverReady(v, was, 'although no page of the new launch loaded')
}
/** The recovery by the user: Refresh asks once more; the page loads under exactly loading, and is ready with its frame-ready. */
async function assertRefreshRecovers(v, reload = pressRefresh) {
  const was = snapshot(v)
  await reload(v)
  await assertRecovered(v, was)
}
/**
 * The clock stands where the replacement's request number `sent` went out, and it is lost: exactly after `loss.takesMs`, not
 * a millisecond before. Unless it is the last, the next one goes out exactly one interval later; `before()` runs just ahead of it.
 */
async function passLoss(v, was, loss, sent, { last = sent === ALL_REQUESTS, before = () => {} } = {}) {
  await assertAdmits(v, was, sent, `at the time of request ${sent}`)
  if (loss.takesMs > 0) {
    await v.elapse(loss.takesMs - step)
    await assertTagThroughout(v, was, LOADING, `while request ${sent} is unanswered`)
    await v.tick(step)
  }
  await assertAdmits(v, was, sent, `right after request ${sent} was lost`)
  if (last) return
  await v.elapse(pollMs - step)
  await assertAdmits(v, was, sent, `${step} ms before the retry is due`)
  await assertTagThroughout(v, was, LOADING, `after request ${sent} was lost`)
  before()
  await v.tick(step)
  await assertAdmits(v, was, sent + 1, 'when the retry is due')
}
/** Every admission is answered with this refusal; answers what undoes it. */
function refuseAdmissions(v, code) {
  const { service } = v.w.child
  const { admit } = service
  // A failure without a K3 code is the route's own operation-failed.
  service.admit = () => Promise.reject(Object.assign(new Error('fbtest: ' + code), code === ADMIT.refused.notReady ? { code } : {}))
  return () => { service.admit = admit }
}

export function registerRestartRecoveryCases(sdk) {
  // ============================================================ HOST-01: a page name the admission refuses
  const refusedWindow = (t, host = PAGE_HOST.tunnel) => openWindow(t, sdk, { page: { host }, framed: false })
  /** The window of a page opened under another name: the process's state, the address to use, no iframe, and no Refresh (it cannot help). */
  async function assertHostRefused(v, when) {
    assert.ok(await v.page.waitFor(() => withAttr(v.view.tree(), ATTR.hostnameRefused).length === EXPECT.once, RESTART.budgetMs), `no hostname refusal ${when}: ${textIn(v.view.tree())}`)
    assert.ok(textIn(v.view.tree()).includes(REFUSAL_TEXT), 'the refusal names no address')
    assert.deepEqual(byTag(v.view.tree(), TAG.iframe), [], 'an iframe beside the hostname refusal')
    await assertReady(v, when)
    assert.ok(refreshOf(v) && !canRefresh(v), 'Refresh is offered although only another address helps')
  }
  /** The same refusal after `meet(v)`, asked at most `requests` times and left alone from then on. */
  async function assertStillRefused(v, meet, requests = EXPECT.once) {
    const was = await meet(v)
    await assertHostRefused(v, 'after the restart')
    const settled = snapshot(v)
    await v.polls(RESTART.steadyPolls)
    await assertHostRefused(v, 'while the new launch goes on')
    await assertAdmits(v, settled, EXPECT.none, 'beside a settled hostname refusal')
    assert.ok(settled.admits - was.admits <= requests, 'admit requests of the restart: ' + (settled.admits - was.admits))
  }
  const hiddenRestart = (v) => away(v, restart)
  rowCase(sdk, RESTART.id.host, 'no restart', 'a tunnel name, no hosted URL: the 127.0.0.1 text under ready, Refresh disabled; hidden and shown → the same', async (t) => {
    const v = await refusedWindow(t)
    await assertHostRefused(v, 'on the first open')
    await assertStillRefused(v, (view) => away(view), EXPECT.none)
  })
  for (const [part, title, host, meet] of [
    ['hidden restart, tunnel', 'one restart while hidden', PAGE_HOST.tunnel, hiddenRestart],
    ['hidden restart, edge address', 'one restart while hidden', REMOTE.edgeHost, hiddenRestart],
    ['several hidden restarts', `${RESTART.several} restarts in one hidden period`, PAGE_HOST.tunnel, (v) => away(v, (child) => { for (let i = 0; i < RESTART.several; i++) child.restart() })],
    ['restart between two polls', 'a visible page whose polls both say ready', PAGE_HOST.tunnel, missedRestart],
    ['restart seen', 'a visible page that polls each state', PAGE_HOST.tunnel, (v) => seenRestart(v)],
  ]) {
    rowCase(sdk, RESTART.id.host, part, `page name ${host}, ${title} → the 127.0.0.1 text again, exactly ready, no iframe, Refresh disabled; the same after another restart`, async (t) => {
      const v = await refusedWindow(t, host)
      await assertHostRefused(v, 'on the first open')
      await assertStillRefused(v, meet)
      await assertStillRefused(v, meet)
    })
  }
  rowCase(sdk, RESTART.id.host, 'after a lost request', 'the new launch\'s first admission is lost, its retry is answered hostname-refused → the 127.0.0.1 text, exactly ready', async (t) => {
    const v = await refusedWindow(t)
    await assertStillRefused(v, async (view) => {
      REJECTED.lose(view.net)
      const was = await away(view, restart)
      await passLoss(view, was, REJECTED, 1, { before: () => letThrough(view) })
      return was
    }, EXPECT.twice)
  })

  // ============================================================ LOST-01: the replacement's admission lost on the network
  /** A shown window whose child restarts while every admission from then on is lost. */
  async function losingWindow(t, loss, meet = hiddenRestart) {
    const v = await shownWindow(t, sdk)
    loss.lose(v.net)
    return { v, was: await meet(v) }
  }
  for (const loss of LOSSES) {
    for (let losses = 1; losses < ALL_REQUESTS; losses++) {
      rowCase(sdk, RESTART.id.lost, `${loss.part} ×${losses}`, `the replacement's admission ${loss.title}, ${losses} time(s) → asked again ${pollMs} ms after each loss, exactly loading; request ${losses + 1} opens the page, ready with its frame-ready`, async (t) => {
        const { v, was } = await losingWindow(t, loss)
        for (let sent = 1; sent <= losses; sent++) await passLoss(v, was, loss, sent, { before: () => { if (sent === losses) letThrough(v) } })
        await assertReplaced(v, was, losses + 1)
        await assertTagThroughout(v, was, LOADING, 'until the replacement\'s frame-ready')
        await assertShown(v, was, losses + 1)
      })
    }
    rowCase(sdk, RESTART.id.lost, `${loss.part} every time`, `every admission of the replacement ${loss.title} → ${ALL_REQUESTS} requests in all, then exactly failed with the alert; Refresh → loading, then ready`, async (t) => {
      const { v, was } = await losingWindow(t, loss)
      for (let sent = 1; sent <= ALL_REQUESTS; sent++) await passLoss(v, was, loss, sent)
      await assertGivenUp(v, was, ALL_REQUESTS)
      letThrough(v)
      await assertRefreshRecovers(v)
    })
  }
  for (const [part, meet] of [['restart between two polls', missedRestart], ['restart seen', (v) => seenRestart(v)]]) {
    rowCase(sdk, RESTART.id.lost, `rejected ×1, ${part}`, 'the same rule on a page that stayed visible: asked again one interval after the loss', async (t) => {
      const { v, was } = await losingWindow(t, REJECTED, meet)
      // The page itself met the restart at this poll; before it the old launch was rightly ready.
      const found = { ...was, commit: v.commits.length - 1 }
      await passLoss(v, found, REJECTED, 1, { before: () => letThrough(v) })
      await assertRecovered(v, was, EXPECT.twice)
    })
  }
  rowCase(sdk, RESTART.id.lost, 'Refresh lost too', `given up, Refresh → ${ALL_REQUESTS} more requests by the same rule, exactly loading meanwhile, then failed again; the next Refresh recovers`, async (t) => {
    const { v, was } = await losingWindow(t, REJECTED)
    for (let sent = 1; sent <= ALL_REQUESTS; sent++) await passLoss(v, was, REJECTED, sent)
    await assertGivenUp(v, was, ALL_REQUESTS)
    const given = snapshot(v)
    await pressRefresh(v)
    // The first commits after the press may still show the state it was pressed in.
    await assertTag(v, LOADING, 'after Refresh')
    const again = { ...given, commit: v.commits.length }
    for (let sent = 1; sent <= ALL_REQUESTS; sent++) await passLoss(v, again, REJECTED, sent)
    await assertGivenUp(v, again, ALL_REQUESTS)
    letThrough(v)
    await assertRefreshRecovers(v)
  })
  rowCase(sdk, RESTART.id.lost, 'given up, another launch', 'given up on one launch, the child restarts again → the next launch\'s page is opened with no user action', async (t) => {
    const { v, was } = await losingWindow(t, REJECTED)
    for (let sent = 1; sent <= ALL_REQUESTS; sent++) await passLoss(v, was, REJECTED, sent)
    await assertGivenUp(v, was, ALL_REQUESTS)
    letThrough(v)
    const given = snapshot(v)
    await missedRestart(v)
    await assertRecovered(v, given)
  })

  // ============================================================ LOST-02: the replacement's admission answered with a refusal
  for (const code of RESTART.refusals) {
    rowCase(sdk, RESTART.id.refused, code, `the replacement's admission is answered ${code} → final: one request, exactly failed at once with the alert; Refresh → loading, then ready`, async (t) => {
      const v = await shownWindow(t, sdk)
      const undo = refuseAdmissions(v, code)
      const was = await away(v, restart)
      await assertGivenUp(v, was, EXPECT.once)
      undo()
      await assertRefreshRecovers(v)
    })
  }
  rowCase(sdk, RESTART.id.refused, 'after a lost request', 'the first request is lost, its retry is answered with a refusal → final at once: two requests, exactly failed', async (t) => {
    const { v, was } = await losingWindow(t, REJECTED)
    await passLoss(v, was, REJECTED, 1, { before: () => { letThrough(v); refuseAdmissions(v, RESTART.refusals[0]) } })
    await assertGivenUp(v, was, EXPECT.twice)
  })

  // ============================================================ LOST-03: hidden, or another launch, while a lost admission is asked again
  /** Fails the admission in flight, `halfPollMs` after it was sent, so the retry is not due at the same instant as a poll. */
  async function loseBetweenPolls(v) {
    assert.ok(await v.page.waitFor(() => v.net.held.length === EXPECT.once, RESTART.budgetMs), 'the restart asked for no admission')
    await v.tick(halfPollMs)
    v.net.held[0](lost())
    await v.page.settle()
  }
  const HOLDING = Object.freeze({ lose: (net) => net.hold(ROUTE.admit) })
  rowCase(sdk, RESTART.id.lostHidden, 'due while hidden', 'the page hides before the retry is due → nothing asked while hidden; shown → asked again, the page opens, two requests in all', async (t) => {
    const { v, was } = await losingWindow(t, REJECTED)
    await v.tick(halfPollMs)
    await away(v, () => letThrough(v), RESTART.longPolls)
    await v.polls(EXPECT.once)
    await assertRecovered(v, was, EXPECT.twice)
  })
  for (const [part, title, fail] of [['rejects', 'rejects', (v) => { v.net.restore(); v.net.held[0](lost()) }], ['reaches its time limit', `reaches its ${requestMs} ms`, (v) => v.net.restore()]]) {
    rowCase(sdk, RESTART.id.lostHidden, `in flight at the hide, ${part}`, `the admission in flight at the hide ${title} while hidden → nothing asked until the show; then asked again, the page opens`, async (t) => {
      const { v, was } = await losingWindow(t, HOLDING)
      assert.ok(await v.page.waitFor(() => v.net.held.length === EXPECT.once, RESTART.budgetMs), 'the restart asked for no admission')
      await away(v, () => fail(v), RESTART.longPolls)
      await v.polls(EXPECT.once)
      await assertRecovered(v, was, EXPECT.twice)
    })
  }
  rowCase(sdk, RESTART.id.lostHidden, 'in flight at the hide, answered', 'the admission in flight at the hide is answered while hidden → that page is the replacement: one request, ready with its frame-ready', async (t) => {
    const { v, was } = await losingWindow(t, HOLDING)
    assert.ok(await v.page.waitFor(() => v.net.held.length === EXPECT.once, RESTART.budgetMs), 'the restart asked for no admission')
    await away(v, () => letThrough(v))
    await assertRecovered(v, was)
  })
  rowCase(sdk, RESTART.id.lostHidden, 'hidden again and again', `hiding and showing does not earn more requests: ${ALL_REQUESTS} in all, then exactly failed, also after another hide and show`, async (t) => {
    const { v, was } = await losingWindow(t, REJECTED)
    for (let i = 0; i < ALL_REQUESTS; i++) await away(v)
    await v.polls(RESTART.steadyPolls)
    await assertGivenUp(v, was, ALL_REQUESTS)
    await away(v)
    await assertGivenUp(v, was, ALL_REQUESTS)
  })
  rowCase(sdk, RESTART.id.lostHidden, 'another launch while hidden', 'the child restarts again while the retry waits for the show → the last launch\'s page, one request more, and the old retry never fires', async (t) => {
    const { v, was } = await losingWindow(t, REJECTED)
    await v.tick(halfPollMs)
    await away(v, (child) => { letThrough(v); child.restart() })
    await v.polls(EXPECT.once)
    await assertRecovered(v, was, EXPECT.twice)
  })
  rowCase(sdk, RESTART.id.lostHidden, 'another launch between', 'a poll names another launch before the retry is due → its page is asked for at once, and nothing at the old retry\'s time', async (t) => {
    const { v, was } = await losingWindow(t, HOLDING)
    await loseBetweenPolls(v)
    v.net.restore()
    v.w.child.restart()
    await v.tick(pollMs - halfPollMs - step)
    await assertAdmits(v, was, EXPECT.once, 'before a poll names the other launch')
    await v.tick(step)
    await assertAdmits(v, was, EXPECT.twice, 'when a poll names the other launch')
    await v.elapse(pollMs)
    await assertRecovered(v, was, EXPECT.twice)
  })
  rowCase(sdk, RESTART.id.lostHidden, 'another launch between, lost too', `the other launch starts afresh: ${ALL_REQUESTS} requests of its own, each ${pollMs} ms after its own loss, then exactly failed`, async (t) => {
    const { v, was } = await losingWindow(t, HOLDING)
    await loseBetweenPolls(v)
    REJECTED.lose(v.net)
    v.w.child.restart()
    await v.tick(pollMs - halfPollMs)
    const afresh = { ...was, admits: was.admits + EXPECT.once }
    for (let sent = 1; sent <= ALL_REQUESTS; sent++) await passLoss(v, afresh, REJECTED, sent)
    await assertGivenUp(v, afresh, ALL_REQUESTS)
  })
  rowCase(sdk, RESTART.id.lostHidden, 'another launch, the old request in flight', 'a poll names another launch while the old launch\'s admission is unanswered; that one fails later → not asked again', async (t) => {
    const { v, was } = await losingWindow(t, HOLDING)
    assert.ok(await v.page.waitFor(() => v.net.held.length === EXPECT.once, RESTART.budgetMs), 'the restart asked for no admission')
    v.net.restore()
    v.w.child.restart()
    await v.polls(EXPECT.once)
    await assertAdmits(v, was, EXPECT.twice, 'when a poll names the other launch')
    await v.tick(halfPollMs)
    v.net.held[0](lost())
    await v.polls(RESTART.fewPolls)
    await assertRecovered(v, was, EXPECT.twice)
  })
  rowCase(sdk, RESTART.id.lostHidden, 'the child stops between', 'a poll finds the child stopping before the retry is due → nothing asked, its own state; ready again → the new launch\'s page', async (t) => {
    const { v, was } = await losingWindow(t, HOLDING)
    await loseBetweenPolls(v)
    v.net.restore()
    const [stopping] = CHILD.restarting
    v.w.child.set({ state: stopping, code: null })
    await v.polls(RESTART.fewPolls)
    await assertAdmits(v, was, EXPECT.once, 'of a child that is stopping')
    await assertTag(v, stopping, 'while the child stops')
    v.w.child.set(CHILD.ready)
    await v.polls(EXPECT.once)
    await assertRecovered(v, was, EXPECT.twice)
  })

  // ============================================================ LOST-04, LATE-02: a page that is not a replacement keeps the first-open rules
  /** How a page of a launch that was the first, or was already shown, is loaded; `arrange(net)` acts on the network before its admission. */
  const reloads = (prepare, act) => async (t, arrange) => {
    const v = await prepare(t)
    arrange(v.net)
    const was = snapshot(v)
    await act(v)
    return { v, was }
  }
  async function recoveredWindow(t) {
    const v = await shownWindow(t, sdk)
    await assertRecovered(v, await away(v, restart))
    return v
  }
  const OWN_PAGES = [
    ['first open', async (t, arrange, framed) => ({ v: await openWindow(t, sdk, { arrange, framed }), was: { admits: 0, frame: undefined } })],
    ['Refresh', reloads((t) => shownWindow(t, sdk), pressRefresh)],
    // Opened in Chinese, so that the page the switch loads speaks the language the assertions read.
    ['language switch', reloads((t) => shownWindow(t, sdk, { page: { lang: zh } }), switchLanguage)],
    ['Refresh before the first page loaded', reloads((t) => openWindow(t, sdk), pressRefresh)],
    ['Refresh after a recovery', reloads(recoveredWindow, pressRefresh)],
  ]
  for (const [part, load] of OWN_PAGES) {
    for (const loss of LOSSES) {
      rowCase(sdk, RESTART.id.lostFirst, `${part}, ${loss.part}`, `not a replacement, its admission ${loss.title} → one request and no retry, the alert with Refresh, exactly ready as before`, async (t) => {
        const { v, was } = await load(t, loss.lose, false)
        await v.elapse(loss.takesMs)
        await assertNotOpened(v)
        await assertReady(v, 'although the page of the shown launch could not be opened')
        const settled = snapshot(v)
        await v.polls(RESTART.steadyPolls)
        await assertAdmits(v, was, EXPECT.once, 'of a page that is not a replacement')
        await assertTagThroughout(v, settled, CHILD.ready.state, 'while the shown launch goes on')
      })
    }
    rowCase(sdk, RESTART.id.lateFirst, part, `not a replacement, no frame-ready within ${deadlineMs} ms → the recovery at the deadline, one request, exactly ready before and after it`, async (t) => {
      const { v, was } = await load(t, () => {})
      await assertFreshFrame(v, was)
      const settled = snapshot(v)
      await v.elapse(deadlineMs - step)
      assert.ok(!v.again(), 'recovery offered before the deadline')
      await v.tick(step)
      assert.ok(v.again() && alerted(v, NOT_LOADED), 'no recovery at the deadline')
      await assertTagThroughout(v, settled, CHILD.ready.state, 'around the deadline of a page that is not a replacement')
      await assertAdmits(v, was, EXPECT.once, 'of a page that is not a replacement')
    })
  }

  // ============================================================ LATE-01: the replacement is admitted and does not load in time
  const openAgain = (v) => press(v.page, v.again())
  for (const kind of KINDS) {
    for (const [part, reload] of [['Refresh', pressRefresh], ['Open again', openAgain]]) {
      rowCase(sdk, RESTART.id.late, `${part}, ${kind.label}`, `no frame-ready from the replacement within ${deadlineMs} ms → exactly failed with the recovery, Refresh and Open again enabled; ${part} → a new page: loading, then ready`, async (t) => {
        const v = await shownWindow(t, sdk, { kind })
        const was = await away(v, restart)
        await assertReplaced(v, was)
        await v.elapse(deadlineMs - step)
        await assertTagThroughout(v, was, LOADING, `until ${step} ms before the deadline`)
        await v.tick(step)
        await assertTag(v, FAILED, 'at the deadline of the replacement')
        assert.ok(alerted(v, NOT_LOADED) && v.again() && canRefresh(v), 'no explanation with Refresh and Open again: ' + textIn(v.view.tree()))
        const late = snapshot(v)
        await v.polls(RESTART.fewPolls)
        await assertTagThroughout(v, late, FAILED, 'after the deadline of the replacement')
        await assertKept(v, late)
        await assertRefreshRecovers(v, reload)
      })
    }
  }
  rowCase(sdk, RESTART.id.late, 'deadline while hidden', 'the replacement\'s deadline passes while the page is hidden → on show exactly failed with the recovery; its late frame-ready → shown, ready', async (t) => {
    const v = await shownWindow(t, sdk)
    const was = await away(v, restart)
    await assertReplaced(v, was)
    await assertKept(v, await away(v, undefined, RESTART.longPolls))
    assert.ok(await v.page.waitFor(() => v.again() && alerted(v, NOT_LOADED), RESTART.budgetMs), 'no recovery on show')
    await assertTag(v, FAILED, 'on show, after the deadline of the replacement')
    await assertShown(v, was)
  })

  // ============================================================ KEEP-01: the window already holds the new launch's page
  const reads = { hold: (v) => v.net.hold(ROUTE.status), answer: async (v) => { letThrough(v); await v.polls(EXPECT.once) } }
  /** The child restarts and the window cannot know yet: the status answers of a hidden page's show, or of a visible page's next poll, are held. */
  const UNKNOWN_RESTARTS = [
    ['shown after a hidden restart', (v) => away(v, (child) => { child.restart(); reads.hold(v) })],
    ['restart between two polls', async (v) => { const was = snapshot(v); v.w.child.restart(); reads.hold(v); return was }],
  ]
  const RELOADS = [['Refresh', pressRefresh], ['language switch', switchLanguage]]
  for (const [where, meet] of UNKNOWN_RESTARTS) {
    for (const [action, act] of RELOADS) {
      for (const readyFirst of [true, false]) {
        rowCase(sdk, RESTART.id.early, `${action}, ${where}, ${readyFirst ? 'frame-ready' : 'status'} first`, `${where}: ${action} gets the new launch's page before the status names that launch → the same iframe in every commit, one admission; exactly ready once its frame-ready and a fresh status are both in`, async (t) => {
          const v = await shownWindow(t, sdk)
          const was = await meet(v)
          await act(v)
          await assertFreshFrame(v, was)
          await assertAdmits(v, was, EXPECT.once, 'of the user\'s reload')
          const page = snapshot(v)
          if (readyFirst) await v.signal()
          await reads.answer(v)
          await assertKept(v, page)
          if (!readyFirst) {
            await assertTag(v, LOADING, 'while the new launch\'s page loads')
            await v.signal()
          }
          await assertReady(v, 'once the new launch\'s page is loaded and the status is fresh')
          assert.equal(v.hidden(), false, 'the loaded page is concealed')
          const settled = snapshot(v)
          await v.polls(RESTART.steadyPolls)
          await assertKept(v, page)
          await assertTagThroughout(v, settled, CHILD.ready.state, 'while the new launch goes on')
        })
      }
    }
  }
  rowCase(sdk, RESTART.id.early, 'frame-ready before the status, shown', 'the new launch\'s page is loaded and the first status answer after the show is still pending → not ready yet', async (t) => {
    const v = await shownWindow(t, sdk)
    const [[, meet]] = UNKNOWN_RESTARTS
    const was = await meet(v)
    await pressRefresh(v)
    await assertFreshFrame(v, was)
    await v.signal()
    assertNeverReady(v, was, 'before the first status answer after the show')
    await reads.answer(v)
    await assertReady(v, 'once the status is fresh')
  })
  for (const [action, act] of RELOADS) {
    rowCase(sdk, RESTART.id.early, `${action} before the restart`, `${action} got a page of the old launch just before the restart → that page is replaced when the status names the new launch`, async (t) => {
      const v = await shownWindow(t, sdk)
      const first = snapshot(v)
      await act(v)
      await assertFreshFrame(v, first)
      await v.signal()
      await assertRecovered(v, await missedRestart(v))
    })
  }
  rowCase(sdk, RESTART.id.early, 'Refresh in flight across the restart', 'the old launch answered the Refresh, but that answer arrives after the status named the new launch → the new launch\'s page stays', async (t) => {
    const v = await shownWindow(t, sdk)
    const was = snapshot(v)
    v.net.hold(ROUTE.admit)
    await pressRefresh(v)
    assert.ok(await v.page.waitFor(() => v.net.held.length === EXPECT.once, RESTART.budgetMs), 'fixture: no admission in flight')
    v.net.restore()
    v.w.child.restart()
    await v.polls(EXPECT.once)
    await assertReplaced(v, was, EXPECT.twice)
    v.net.held[0]()
    await v.page.settle()
    await assertShown(v, was, EXPECT.twice)
  })

  // ============================================================ KEEP-02: the admission names no launch
  /** However the window tells, it ends on the current launch's page, asks at most `requests` times in all, and stays there. */
  async function assertConverges(v, was, requests) {
    const current = () => v.frame() !== undefined && v.source() !== was.frame && new URL(v.frame().props.src).port === String(v.w.child.port)
    assert.ok(await v.page.waitFor(current, RESTART.budgetMs), `the window does not frame the current launch: ${v.frame()?.props.src}, the child is on port ${v.w.child.port}`)
    await v.signal()
    const page = snapshot(v)
    await v.polls(RESTART.longPolls)
    await assertKept(v, page)
    assert.equal(v.hidden(), false, 'the current launch\'s page is concealed')
    await assertReady(v, 'on the current launch\'s page')
    assert.ok(page.admits - was.admits <= requests, 'admit requests: ' + (page.admits - was.admits))
  }
  rowCase(sdk, RESTART.id.unnamed, 'older locator', 'no generation() at all: Refresh got the new launch\'s page before the next poll → that page stays, one admission', async (t) => {
    const v = await olderWindow(t, sdk)
    const was = snapshot(v)
    v.w.child.restart()
    await pressRefresh(v)
    await assertFreshFrame(v, was)
    await v.polls(EXPECT.once)
    await assertConverges(v, was, EXPECT.once)
  })
  for (const [where, meet] of UNKNOWN_RESTARTS) {
    rowCase(sdk, RESTART.id.unnamed, 'admit answer without the id, ' + where, `${where}: the Refresh's answer cannot name its launch, the status then names the new one → its page, at most one more admission, no loop`, async (t) => {
      const v = await shownWindow(t, sdk)
      const was = await meet(v)
      v.w.child.generationUnknown = true
      await pressRefresh(v)
      await assertFreshFrame(v, was)
      v.w.child.generationUnknown = false
      await reads.answer(v)
      await v.polls(EXPECT.once)
      await assertConverges(v, was, EXPECT.twice)
    })
    rowCase(sdk, RESTART.id.unnamed, 'another launch during the admission, ' + where, `${where}: the child restarts again while it answers the Refresh, so that ticket is of a launch already gone → the last launch's page, one more admission`, async (t) => {
      const v = await shownWindow(t, sdk)
      const was = await meet(v)
      v.w.child.duringAdmit = () => { v.w.child.duringAdmit = undefined; v.w.child.restart() }
      await pressRefresh(v)
      await assertAdmits(v, was, EXPECT.once, 'of the Refresh')
      await reads.answer(v)
      await v.polls(EXPECT.once)
      await assertConverges(v, was, EXPECT.twice)
    })
  }

  // ============================================================ EP-04: POST child/admit names the launch of its ticket
  /** The route's success answer: its keys exactly, and nothing of the child's address or credentials outside the URL. */
  async function admitAnswer(w) {
    const { status, json, text } = await w.request('POST', ROUTE.admit, { view: ADMIT.views[0], lang: en })
    assert.equal(status, HTTP.ok, text)
    assert.deepEqual(Object.keys(json).sort(), [...RESTART.admitKeys].sort(), 'the admit answer\'s keys')
    const { url, ...rest } = json
    assert.equal(url, w.child.admissions.at(-1).url)
    const beside = JSON.stringify(rest)
    assert.deepEqual([String(new URL(url).port), RESTART.urlMark, ADMIT.ticketPrefix, FIXTURE.hostedEntry].filter((secret) => beside.includes(secret)), [], 'the admit answer names the child\'s address or a credential beside its url: ' + beside)
    return json
  }
  const statusGeneration = async (w) => (await w.request('GET', ROUTE.status)).json.generation
  rowCase(sdk, RESTART.id.admitRoute, 'ready', 'a ready child → {ok, url, generation}: the id the status names, another after a restart', async (t) => {
    const w = await hostWorld(t, sdk)
    const seen = []
    for (const samePort of [false, true]) {
      const { ok, generation } = await admitAnswer(w)
      assert.deepEqual([ok, generation], [true, FIXTURE.launch + w.child.launches])
      assert.equal(generation, await statusGeneration(w))
      seen.push(generation)
      w.child.restart({ samePort })
    }
    assert.equal(new Set(seen).size, seen.length, 'a generation came back: ' + JSON.stringify(seen))
  })
  for (const [part, title, options, arrange] of [
    ['launch changed', 'the child restarted while it answered, so the ticket\'s launch is gone', {}, (child) => { child.duringAdmit = () => child.restart() }],
    ['stopped meanwhile', 'the child stopped while it answered', {}, (child) => { child.duringAdmit = () => child.set({ state: CHILD.restarting[0], code: null }) }],
    ['id unknown', 'the locator cannot tell the launch now', {}, (child) => { child.generationUnknown = true }],
    ['older locator', 'a locator without generation()', { child: { generation: WINDOW.absent } }, () => {}],
  ]) {
    rowCase(sdk, RESTART.id.admitRoute, part, `${title} → generation null beside the url`, async (t) => {
      const w = await hostWorld(t, sdk, options)
      arrange(w.child)
      assert.equal((await admitAnswer(w)).generation, null)
    })
  }
  rowCase(sdk, RESTART.id.admitRoute, 'refusals', 'a refused admission answers its code alone, as before: no generation, no url', async (t) => {
    const w = await hostWorld(t, sdk)
    const ask = async (host) => (await w.request('POST', ROUTE.admit, { view: ADMIT.views[0], lang: en }, host)).json
    assert.deepEqual(await ask(PAGE_HOST.tunnel), { ok: false, code: HOSTNAME_REFUSED })
    w.child.set({ state: CHILD.restarting[0], code: null })
    assert.deepEqual(await ask(PAGE_HOST.loopback), { ok: false, code: ADMIT.refused.notReady })
  })
}
