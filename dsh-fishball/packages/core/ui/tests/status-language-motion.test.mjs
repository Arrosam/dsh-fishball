// U05 (DESIGN.md §41.4 rows 7 and 9, task U05 状态和语言切换): live status and page-language substitutions play
// one card-spring transition each; repeats, restoration, remounts and reduced motion play none.
// Black-box: fishball-page runs unread in Chromium (./support/status-language-page.mjs); oracles come from the
// requirements, never from the implementation.
//
// Techniques:
// - Decision table (row 7): status before × after (none, starting, pending, failed, unavailable) → status float-in,
//   departure layer, nothing;
// - State transition: none → pending → failed → failed (repeat) → … → none; rail remount; refresh;
// - EP / BVA (row 9): page language of the active locale (zh… → Chinese, anything else → English): en → zh, zh → en,
//   en → ja, ja → zh, zh → zh-TW (both Chinese), zh-TW → en; same-language notifications (catalog and dictionary
//   registrations, setLocale of the active one); restoration (late form, admission continuation, ready form);
// - reduced motion and rapid successive changes (cancellation; clean end state);
// - load-time settling (owner decision 2026-12-18): EP over how a load settles (none / failed / unavailable, fast
//   or held), refresh, remount during loading → nothing; one genuine change afterwards → once.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { BROWSER, chromeBinary, keyFor } from 'fishball-test-helpers/browser'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { GATE_COMMANDS, U05, changes, intervals, openU05 } from './support/status-language-page.mjs'

const browser = { skip: chromeBinary() ? false : BROWSER.skipNoChrome }
after(stopFrameEnvironment)
const { en: EN, zh: ZH } = U05.text
const KINDS = U05.kinds
const CONTROL = U05.controls

/** Real host-side causes (DSH services, LITE's fault seams on the public shortcut face); never the page's motion. */
const DRIVE = Object.freeze({
  /** Someone resets the protected binding to DSH's default: the gate's re-protection edit is then held (pending). */
  unprotect: `__lite.facade.hold(), __lite.externalEdit(${JSON.stringify(U05.command)}, ${JSON.stringify(U05.nativeBinding)})`,
  /** The held protection edit answers write-failed (failed). */
  fail: `__lite.facade.inject([${JSON.stringify(U05.writeFailed)}]), __lite.facade.releaseEdit(), true`,
  /** Every held edit goes through (protected). */
  protect: '__lite.facade.stopHolding(), true',
  /** The same signals again: shortcut catalog/config notification, sessions list notification, window focus. */
  repeat: '__lite.facade.notify(), __lite.notifyList(), __lite.focusWindow(), true',
  setLocale: (id) => `u05.locale.setLocale(${JSON.stringify(id)}), true`,
  /** A language registered at runtime (a catalog notification that keeps the active language). */
  addLanguage: (id, label, fallback) => `u05.locale.addLanguage(${JSON.stringify({ id, label, fallback })}), true`,
  /** A dictionary registration (a locale notification that keeps the active language). */
  dictionary: `u05.locale.register('fbtest.u05', { en: { probe: 'probe' }, zh: { probe: '探针' } }), true`,
  toggleSidebar: '__lite.toggleHost(), true',
})
const STARTS = Object.freeze({
  protected: Object.freeze({ commands: GATE_COMMANDS }),
  pending: Object.freeze({ commands: GATE_COMMANDS, faults: Object.freeze({ holdEdits: true }) }),
})
const ENTER = { ...keyFor('Enter'), text: '\r' }
const SPACE = { ...keyFor('Space'), text: ' ' }
const TAB = keyFor('Tab')

/** A compact trace for failure messages. */
const trace = (frames) => JSON.stringify(frames.filter((f, i) => i === 0 || i === frames.length - 1 || f.moving || f.departures)
  .map((f) => [f.kind, f.footer ? 'F' : '', f.status ? 'S' : '', f.launcher ? 'L' : '', f.fishball ? 'B' : '', f.departures].join(':')))
const counts = (frames) => ({ footer: intervals(frames, 'footer'), status: intervals(frames, 'status'), launcher: intervals(frames, 'launcher'),
  departure: intervals(frames.map((f) => ({ d: f.departures > 0 })), 'd') })
const assertCounts = (frames, expected, why) => assert.deepEqual(counts(frames), expected, `${why}: ${trace(frames)}`)
const langOf = (value) => (Object.values(ZH).includes(value) && !Object.values(EN).includes(value) ? 'zh' : Object.values(EN).includes(value) && !Object.values(ZH).includes(value) ? 'en' : 'both')

/** The end state is clean: no departure layer left, no inline motion style left, nothing deviating. */
async function assertClean(live, why) {
  const end = await live.now()
  assert.equal(end.departures, 0, `${why}: a departure layer was left behind`)
  assert.ok(!end.footer && !end.status && !end.launcher && !end.fishball, `${why}: a part still deviates ${JSON.stringify(end)}`)
  assert.deepEqual(await live.evaluate('u05.inlineLeft()'), [], `${why}: inline motion styles left`)
  return end
}
/** Open, wait for `ready(snapshot)`, let the startup motion settle and mark the baseline. */
async function opened(t, options, ready, what) {
  const live = await openU05(t, options)
  await live.reach(ready, what)
  await live.collect()
  await live.mark()
  return live
}
const isProtected = (s) => s.fishballId !== null && s.kind === null
const isKind = (kind) => (s) => s.kind === kind
/** A page whose status is held at failed (pending, then the held edit fails), settled and marked. */
async function failedPage(t, options = {}) {
  const live = await opened(t, { ...options, start: STARTS.pending }, isKind(KINDS.pending), 'pending')
  await live.evaluate(DRIVE.fail)
  await live.reach(isKind(KINDS.failed), 'failed')
  await live.collect()
  await live.mark()
  return live
}
const text = (lang, kind) => U05.text[lang][kind]
/**
 * A genuine pending after the load settled protected (a later binding reset; the owner decision of 2026-12-18 makes
 * a load's own pending → outcome load-time settling, which plays nothing), settled and marked.
 */
async function livePending(t, options = {}) {
  const live = await opened(t, { ...options, start: STARTS.protected }, isProtected, 'protected')
  await live.evaluate(DRIVE.unprotect)
  await live.reach(isKind(KINDS.pending), 'pending after the load')
  await live.collect()
  await live.mark()
  return live
}

// ---------------------------------------------------------------------------------------------------------
// Row 7: status transitions
// ---------------------------------------------------------------------------------------------------------

test('U05 row 7 DT: none → pending floats the status and Retry in once; no departure, Settings still', browser, async (t) => {
  const live = await opened(t, { start: STARTS.protected }, isProtected, 'protected')
  await live.evaluate(DRIVE.unprotect)
  const frames = await live.collect()
  const end = frames.at(-1)
  assert.equal(end.kind, KINDS.pending)
  assert.equal(end.statusText, EN.pending)
  assert.equal(end.retryLabel, EN.retry)
  assertCounts(frames, { footer: 0, status: 1, launcher: 0, departure: 0 }, 'one float-in of the new status')
  await assertClean(live, 'none → pending')
})

test('U05 row 7 DT: unavailable (Retry by pointer) → none leaves one departure over the old footprint', browser, async (t) => {
  // DSH shows another session; opening the manager is rejected once (session unavailable).
  const live = await opened(t, { start: { ...STARTS.protected, openFails: 1, restoredSession: U05.other } }, isKind(KINDS.unavailable), 'unavailable')
  await assertClean(live, 'unavailable')
  const footprint = await live.evaluate('u05.statusRect()')
  await live.tab.click(...await live.evaluate(`u05.centre(${JSON.stringify(CONTROL.retry)})`))
  const back = await live.collect()
  assert.equal(back.at(-1).kind, null, `Retry did not recover: ${trace(back)}`)
  assert.equal((await live.evaluate('u05.activations')).length, 1, 'the pointer press reached Retry once')
  assertDeparture(await live.evaluate('u05.departures()'), back, footprint)
  await assertClean(live, 'unavailable → none')
})

/**
 * One departure (one uninterrupted interval: the departing parts may each have their layer, e.g. the status and
 * Retry): every layer aria-hidden, inert and without pointer events, one of them over the old status footprint,
 * all gone after the motion.
 */
function assertDeparture(layers, frames, footprint) {
  assert.ok(layers.length >= 1, `no departure layer ${trace(frames)}`)
  for (const layer of layers) assert.deepEqual({ hidden: layer.hidden, inert: layer.inert, pointer: layer.pointer }, { hidden: 'true', inert: true, pointer: 'none' }, `departure layer takes events or reaches the accessibility tree: ${JSON.stringify(layer)}`)
  const e = U05.pointEpsilon
  const over = ({ rect }) => { const [cx, cy] = [rect.x + rect.w / 2, rect.y + rect.h / 2]; return cx >= footprint.x - e && cx <= footprint.x + footprint.w + e && cy >= footprint.y - e && cy <= footprint.y + footprint.h + e }
  assert.ok(layers.some(over), `no departure over the old status ${JSON.stringify(footprint)}: ${JSON.stringify(layers.map((l) => l.rect))}`)
  assertCounts(frames, { ...counts(frames), status: 0, departure: 1 }, 'one departure and nothing floating in')
  assert.equal(frames.at(-1).departures, 0, 'departure layer not removed after the motion')
}

test('U05 row 7 DT: pending → none (protected) recedes once through a departure layer', browser, async (t) => {
  const live = await livePending(t)
  const footprint = await live.evaluate('u05.statusRect()')
  await live.evaluate(DRIVE.protect)
  const frames = await live.collect()
  assert.equal(frames.at(-1).kind, null, 'protected: no status')
  assert.equal(frames.at(-1).retryId, null, 'protected: no Retry')
  assertDeparture(await live.evaluate('u05.departures()'), frames, footprint)
  assert.equal(intervals(frames, 'launcher'), 0, 'Settings moved on a status change')
  await assertClean(live, 'pending → none')
})

test('U05-2: pending → failed, then the same failed signals repeat → one replacement, same status node, Retry by keyboard', browser, async (t) => {
  const live = await livePending(t)
  const before = await live.now()
  await live.evaluate(DRIVE.fail)
  const replaced = await live.collect()
  const end = replaced.at(-1)
  assert.equal(end.kind, KINDS.failed)
  assert.equal(end.statusText, EN.failed)
  assertCounts(replaced, { footer: 0, status: 1, launcher: 0, departure: replaced.some((f) => f.departures) ? 1 : 0 }, 'one replacement transition')
  // No duplicate announcement: the live region is the same node, its text changed once, never two at a time.
  assert.ok(replaced.every((f) => f.statusId === before.statusId), `role=status element recreated: ${JSON.stringify(replaced.map((f) => f.statusId))}`)
  assert.equal(changes([before, ...replaced], (f) => f.statusText), 1, `status text changes ${JSON.stringify([...new Set(replaced.map((f) => f.statusText))])}`)
  assert.ok(replaced.every((f) => f.liveStatuses === 1), 'more than one announced status at a time')
  await assertClean(live, 'pending → failed')

  await live.evaluate(DRIVE.repeat)
  await live.evaluate(DRIVE.repeat)
  const repeated = await live.collect()
  assertCounts(repeated, { footer: 0, status: 0, launcher: 0, departure: 0 }, 'a repeated failed signal played something')
  assert.ok(repeated.every((f) => f.kind === KINDS.failed && f.statusId === before.statusId && f.statusText === EN.failed), 'repeat changed the status')

  // Keyboard after the transition: Tab from the Fishball button reaches Retry; Enter triggers it once.
  assert.equal(await live.evaluate(`u05.focus(${JSON.stringify(CONTROL.fishball)})`), true)
  await live.tab.press(TAB)
  assert.equal((await live.now()).focus, end.retryId, 'Tab did not reach Retry')
  const edits = await live.evaluate('__lite.log.edits.length')
  await live.tab.press(ENTER)
  await live.reach((s) => s.kind !== KINDS.failed, 'Retry to start another protection attempt')
  assert.equal((await live.evaluate('u05.activations')).length, 1, 'Enter activated Retry once')
  assert.equal(await live.evaluate('__lite.log.edits.length'), edits + 1, 'Retry started one protection attempt')
})

test('U05-2 keyboard: Retry stays Tab-focusable and Enter/Space-activatable during the replacement transition', browser, async (t) => {
  const live = await livePending(t)
  await live.evaluate(DRIVE.fail)
  await live.reach(isKind(KINDS.failed), 'failed')
  assert.equal(await live.evaluate(`u05.focus(${JSON.stringify(CONTROL.fishball)})`), true)
  await live.tab.press(TAB)
  const focused = await live.now()
  assert.equal(focused.focus, focused.retryId, 'Tab did not reach Retry during the transition')
  await live.tab.press(SPACE)
  const presses = await live.evaluate('u05.keydowns.filter((k) => k.on === "retry")')
  if (!presses.at(-1)?.moving) t.diagnostic('the transition had already ended before the key press (a loaded machine): keyboard checked after it')
  assert.equal((await live.evaluate('u05.activations')).length, 1, 'Space during the transition activated Retry once')
  await live.collect()
  await assertClean(live, 'after Retry')
})

test('U05 row 7 ST: a departure never intercepts Retry; a rapid none ↔ some ends clean', browser, async (t) => {
  const live = await livePending(t)
  // pending → none (a departure starts) → pending again at once, while the departure may still play.
  await live.evaluate(DRIVE.protect)
  await live.reach((s) => s.departures > 0, 'the departure playing')
  await live.evaluate(DRIVE.unprotect)
  const back = await live.reach(isKind(KINDS.pending), 'pending again')
  const overlap = back.departures > 0
  if (overlap) {
    await live.tab.click(...await live.evaluate(`u05.centre(${JSON.stringify(CONTROL.retry)})`))
    assert.equal((await live.evaluate('u05.activations')).length, 1, 'a press on Retry during the departure did not reach Retry')
  }
  const frames = await live.collect()
  const both = frames.filter((f) => f.retryHit !== null)
  assert.ok(both.every((f) => f.retryHit), 'a departure layer covered Retry from the pointer')
  if (!overlap && !both.length) t.diagnostic('no frame showed a departure layer beside Retry (the departure was cancelled or ended first): interception checked only where they coexist, in every row')
  assert.equal(frames.at(-1).kind, KINDS.pending)
  assert.ok(frames.every((f) => f.conversation === frames[0].conversation), 'the conversation was remounted')
  await assertClean(live, 'rapid pending → none → pending')
})

test('U05 row 7 ST: remount (collapse to the rail and back) replays nothing; the rail keeps the text in the live region and tooltip', browser, async (t) => {
  const live = await failedPage(t)
  for (const step of ['rail', 'column']) {
    await live.mark()
    await live.evaluate(DRIVE.toggleSidebar)
    const frames = await live.collect()
    assertCounts(frames, { footer: 0, status: 0, launcher: 0, departure: 0 }, `remount into the ${step} replayed a transition`)
    const end = frames.at(-1)
    assert.equal(end.kind, KINDS.failed)
    assert.equal(end.statusText, EN.failed, `${step}: the status text left the live region`)
    assert.equal(end.statusTooltip, EN.failed, `${step}: the tooltip label is not the status text`)
    await assertClean(live, step)
  }
})

// ---------------------------------------------------------------------------------------------------------
// Row 9: page-language transitions
// ---------------------------------------------------------------------------------------------------------

/** One live locale change from a settled page: the frames and the end snapshot. */
async function change(live, expression) {
  await live.mark()
  await live.evaluate(expression)
  const frames = await live.collect()
  return { frames, end: frames.at(-1) }
}

// EP over the active locale id (zh… → Chinese copy, anything else → English) and same-language notifications.
const LANGUAGE_STEPS = Object.freeze([
  { row: 'en → zh (user choice)', drive: DRIVE.setLocale('zh'), copy: 'zh', moves: 1 },
  { row: 'zh → zh (setLocale of the active language)', drive: DRIVE.setLocale('zh'), copy: 'zh', moves: 0 },
  { row: 'catalog registration (zh-TW, falls back to zh)', drive: DRIVE.addLanguage('zh-TW', '繁體中文', 'zh'), copy: 'zh', moves: 0 },
  { row: 'zh → zh-TW (both Chinese)', drive: DRIVE.setLocale('zh-TW'), copy: 'zh', moves: 0 },
  { row: 'dictionary registration', drive: DRIVE.dictionary, copy: 'zh', moves: 0 },
  { row: 'zh-TW → en', drive: DRIVE.setLocale('en'), copy: 'en', moves: 1 },
  { row: 'en → ja (English copy kept)', drive: DRIVE.setLocale('ja'), copy: 'en', moves: 0 },
  { row: 'ja → es (English copy kept)', drive: DRIVE.setLocale('es'), copy: 'en', moves: 0 },
  { row: 'es → zh', drive: DRIVE.setLocale('zh'), copy: 'zh', moves: 1 },
  { row: 'zh → en', drive: DRIVE.setLocale('en'), copy: 'en', moves: 1 },
])

for (const [state, options] of [['protected', { start: STARTS.protected }], ['pending held', { start: STARTS.pending }]]) {
  test(`U05 row 9 EP/BVA (${state}): only a change of the page language animates the footer entry and Settings, once each`, browser, async (t) => {
    const ready = state === 'protected' ? isProtected : isKind(KINDS.pending)
    const live = await opened(t, { ...options, saved: 'en' }, ready, state)
    for (const step of LANGUAGE_STEPS) {
      const { frames, end } = await change(live, step.drive)
      assertCounts(frames, { footer: step.moves, status: 0, launcher: step.moves, departure: 0 }, step.row)
      assert.equal(end.launcherLabel, U05.text[step.copy].settings, `${step.row}: Settings label`)
      assert.equal(end.fishballLabel, U05.text[step.copy].back, `${step.row}: Fishball label`)
      if (state !== 'protected') {
        assert.equal(end.statusText, text(step.copy, KINDS.pending), `${step.row}: status text`)
        assert.equal(end.retryLabel, U05.text[step.copy].retry, `${step.row}: Retry label`)
        assert.ok(frames.every((f) => f.statusId === end.statusId), `${step.row}: the status element was recreated`)
      }
      await assertClean(live, step.row)
    }
  })
}

// U05-1 EP over restoration: DSH starts with the browser language and adopts the saved preference when the locale
// form's first value arrives (late here, after the page settled); Fishball's admission continuation is applied once
// that form is ready. All of it is loading: zero language transitions, and the same after a refresh.
const RESTORATIONS = Object.freeze([
  { row: 'saved zh, form late, protected', browser: ['en'], saved: 'zh', lateForm: true, start: STARTS.protected, ready: isProtected },
  { row: 'saved zh, form late, status pending', browser: ['en'], saved: 'zh', lateForm: true, start: STARTS.pending, ready: isKind(KINDS.pending), kind: KINDS.pending },
  { row: 'saved zh, form late, still starting', browser: ['en'], saved: 'zh', lateForm: true, start: { ...STARTS.protected, holdSession: true }, ready: isKind(KINDS.starting), kind: KINDS.starting },
  { row: 'saved zh, form ready at start', browser: ['en'], saved: 'zh', lateForm: false, start: STARTS.protected, ready: isProtected },
  { row: 'admission #lang=zh, saved en, form late', browser: ['en'], saved: 'en', lateForm: true, hash: '#lang=zh', start: STARTS.protected, ready: isProtected },
  { row: 'admission #lang=zh, no saved preference, form ready', browser: ['en'], saved: null, lateForm: false, hash: '#lang=zh', start: STARTS.protected, ready: isProtected },
])
for (const r of RESTORATIONS) {
  test(`U05-1 EP: restoring Chinese plays no language transition (${r.row}); refresh gives the same`, browser, async (t) => {
    for (const load of ['first load', 'refresh']) {
      const live = await opened(t, { browser: r.browser, saved: r.saved, lateForm: r.lateForm, hash: r.hash, start: r.start }, r.ready, r.row)
      if (r.lateForm) await live.evaluate('u05.loadForm(), true')
      const restored = await live.reach((s) => s.launcherLabel === ZH.settings, `${load}: Chinese shown`)
      const frames = await live.collect()
      assertCounts(frames, { footer: 0, status: 0, launcher: 0, departure: 0 }, `${load}: restoration animated`)
      assert.equal(restored.fishballLabel, ZH.back)
      if (r.kind) {
        assert.equal(frames.at(-1).statusText, text('zh', r.kind), `${load}: status text`)
        assert.ok(frames.every((f) => f.statusId === frames[0].statusId), `${load}: the status element was recreated`)
      }
      await assertClean(live, `${load} ${r.row}`)
      if (load === 'first load') {
        // After the form is ready, a user's actual choice animates once: restoration moved the baseline only.
        const { frames: chosen, end } = await change(live, DRIVE.setLocale('en'))
        assertCounts(chosen, { footer: 1, status: 0, launcher: 1, departure: 0 }, 'user choice after restoration')
        assert.equal(end.launcherLabel, EN.settings)
      }
    }
  })
}

// U05-3 EP: wide column and rail × the control that holds focus.
for (const collapsed of [false, true]) {
  for (const focus of [CONTROL.retry, CONTROL.fishball]) {
    test(`U05-3: failed held, switch to English (${collapsed ? 'rail' : 'column'}, focus on ${focus}) → texts update together once, no status transition, focus kept`, browser, async (t) => {
      const live = await failedPage(t, { saved: 'zh', collapsed })
      const before = await live.now()
      assert.equal(before.statusText, ZH.failed, 'precondition: Chinese failed status')
      assert.equal(await live.evaluate(`u05.focus(${JSON.stringify(focus)})`), true)
      const held = (await live.now()).focus
      const { frames, end } = await change(live, DRIVE.setLocale('en'))
      assertCounts(frames, { footer: 1, status: 0, launcher: 1, departure: 0 }, 'one language transition, no status transition')
      assert.deepEqual({ status: end.statusText, tooltip: end.statusTooltip, retry: end.retryLabel, retryTooltip: end.retryTooltip },
        { status: EN.failed, tooltip: EN.failed, retry: EN.retry, retryTooltip: EN.retry })
      assert.equal(end.kind, KINDS.failed)
      assert.ok(frames.every((f) => f.statusId === before.statusId && f.retryId === before.retryId), 'the status or Retry element was replaced')
      assert.equal(changes([before, ...frames], (f) => f.statusText), 1, 'status text changed more than once (re-announced)')
      // Together: no frame shows the status, its tooltip and Retry in different languages.
      for (const f of frames) {
        const langs = new Set([f.statusText, f.statusTooltip, f.retryLabel].map(langOf).filter((l) => l !== 'both'))
        assert.ok(langs.size === 1, `mixed languages in one frame: ${JSON.stringify([f.statusText, f.statusTooltip, f.retryLabel])}`)
      }
      assert.ok(frames.every((f) => f.focus === held), 'focus left the control that held it')
      await assertClean(live, 'zh → en with failed held')
      if (focus === CONTROL.retry) {
        await live.tab.press(ENTER)
        assert.equal((await live.evaluate('u05.activations')).length, 1, 'Enter on the kept Retry did not activate it once')
      }
    })
  }
}

test('U05 row 9 ST: rapid zh → en → zh ends clean in Chinese without remounting the conversation', browser, async (t) => {
  const live = await failedPage(t, { saved: 'en' })
  const before = await live.now()
  await live.evaluate(`${DRIVE.setLocale('zh')}, new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
  await live.evaluate(DRIVE.setLocale('en'))
  await live.evaluate(DRIVE.setLocale('zh'))
  const frames = await live.collect()
  const end = await assertClean(live, 'rapid language changes')
  assert.equal(end.statusText, ZH.failed)
  assert.equal(end.launcherLabel, ZH.settings)
  assert.equal(intervals(frames, 'status'), 0, 'rapid language changes played a status transition')
  assert.equal(frames.some((f) => f.departures), false, 'rapid language changes left a departure layer')
  assert.ok(frames.every((f) => f.conversation === before.conversation && f.statusId === before.statusId), 'conversation or status remounted')
})

// ---------------------------------------------------------------------------------------------------------
// Reduced motion: no transition at all, the final state at once
// ---------------------------------------------------------------------------------------------------------

test('U05 reduced motion: status none → pending → none and en ↔ zh play nothing; final state immediately', browser, async (t) => {
  const live = await opened(t, { motion: U05.motion.reduced, saved: 'en', start: STARTS.protected }, isProtected, 'protected')
  const steps = [
    { row: 'none → pending', drive: DRIVE.unprotect, done: isKind(KINDS.pending) },
    { row: 'pending → none', drive: DRIVE.protect, done: isProtected },
    { row: 'en → zh', drive: DRIVE.setLocale('zh'), done: (s) => s.launcherLabel === ZH.settings },
    { row: 'zh → en', drive: DRIVE.setLocale('en'), done: (s) => s.launcherLabel === EN.settings },
  ]
  for (const step of steps) {
    const { frames } = await change(live, step.drive)
    assert.ok(step.done(frames.at(-1)), `${step.row}: end state not reached`)
    assert.ok(frames.every((f) => !f.footer && !f.status && !f.launcher && !f.fishball && f.departures === 0), `${step.row}: motion under reduced motion ${trace(frames)}`)
    // Immediately: once the new state shows, every frame shows it whole.
    const first = frames.findIndex(step.done)
    assert.ok(first >= 0 && frames.slice(first).every(step.done), `${step.row}: state flickered`)
    await assertClean(live, step.row)
  }
})

// ---------------------------------------------------------------------------------------------------------
// Load-time settling (owner decision, 2026-12-18): a load or refresh is not a live change. The statuses passed
// through while loading (starting, pending, the first selection) and the initial outcome (none, failed, or
// unavailable with Retry) play nothing in any frame until settled; only genuine changes after it animate, once each.
// ---------------------------------------------------------------------------------------------------------

const DRIVE_LOAD = Object.freeze({ releaseSession: '__lite.releaseSession(), true', hold: '__lite.facade.hold(), true' })
const still = (f) => !f.footer && !f.status && !f.launcher && !f.fishball && f.departures === 0
const isUnavailable = (s) => s.kind === KINDS.unavailable && s.retryId !== null
const kindsOf = (frames) => [...new Set(frames.map((f) => f.kind))]

/** Load a page, drive its loading with `steps`, and assert every frame from load to settled is still. */
async function quietLoad(t, options, steps, why) {
  const live = await openU05(t, options)
  await steps(live)
  const frames = await live.collect()
  assert.deepEqual(frames.filter((f) => !still(f)).length, 0, `${why}: load-time motion ${trace(frames)}`)
  assert.ok(frames.every((f) => f.liveStatuses <= 1), `${why}: more than one announced status`)
  await live.mark()
  return { live, frames }
}
const reachAll = (...predicates) => async (live) => { for (const [predicate, what] of predicates) await live.reach(predicate, what) }

/** Genuine changes after the initial outcome (d): one per outcome, each expected to animate exactly once. */
const AFTER = Object.freeze({
  none: async (live) => {
    await live.evaluate(DRIVE.unprotect)
    const frames = await live.collect()
    assert.equal(frames.at(-1).kind, KINDS.pending)
    assertCounts(frames, { footer: 0, status: 1, launcher: 0, departure: 0 }, 'a later binding reset floats in once')
  },
  failed: async (live) => {
    await live.evaluate(DRIVE_LOAD.hold)
    await live.tab.click(...await live.evaluate(`u05.centre(${JSON.stringify(CONTROL.retry)})`))
    const frames = await live.collect()
    assert.equal(frames.at(-1).kind, KINDS.pending, `Retry did not start another attempt ${trace(frames)}`)
    assertCounts(frames, { footer: 0, status: 1, launcher: 0, departure: frames.some((f) => f.departures) ? 1 : 0 }, 'Retry after a failed load replaces the status once')
  },
  unavailable: async (live) => {
    const footprint = await live.evaluate('u05.statusRect()')
    await live.tab.click(...await live.evaluate(`u05.centre(${JSON.stringify(CONTROL.retry)})`))
    const frames = await live.collect()
    assert.equal(frames.at(-1).kind, null, `Retry did not recover ${trace(frames)}`)
    assertDeparture(await live.evaluate('u05.departures()'), frames, footprint)
  },
})

// EP over how a load settles; each row's held steps make the passage statuses observable (`passes`).
const LOADS = Object.freeze([
  { row: 'normal load (starting → pending → none)', options: { start: STARTS.protected }, steps: reachAll([isProtected, 'protected']), outcome: 'none', passes: [] },
  { row: 'slow lookup and protection (starting → pending → none, each held)', options: { start: { ...STARTS.pending, holdSession: true } },
    steps: async (live) => {
      await live.reach(isKind(KINDS.starting), 'starting')
      await live.evaluate(DRIVE_LOAD.releaseSession)
      await live.reach(isKind(KINDS.pending), 'pending')
      await live.evaluate(DRIVE.protect)
      await live.reach(isProtected, 'protected')
    }, outcome: 'none', passes: [KINDS.starting, KINDS.pending] },
  { row: 'protection fails during load (pending → failed)', options: { start: { ...STARTS.protected, faults: { results: [U05.writeFailed] } } },
    steps: reachAll([isKind(KINDS.failed), 'failed']), outcome: 'failed', passes: [] },
  { row: 'slow protection then fails (pending held → failed)', options: { start: STARTS.pending },
    steps: async (live) => {
      await live.reach(isKind(KINDS.pending), 'pending')
      await live.evaluate(DRIVE.fail)
      await live.reach(isKind(KINDS.failed), 'failed')
    }, outcome: 'failed', passes: [KINDS.pending] },
  { row: 'first selection rejected (unavailable + Retry)', options: { start: { ...STARTS.protected, openFails: 1, restoredSession: U05.other } },
    steps: reachAll([isUnavailable, 'unavailable with Retry']), outcome: 'unavailable', passes: [] },
  { row: 'first lookup refused (unavailable + Retry)', options: { sessionFailures: 1, start: STARTS.protected },
    steps: reachAll([isUnavailable, 'unavailable with Retry']), outcome: 'unavailable', passes: [] },
])
for (const r of LOADS) {
  test(`U05 load EP: ${r.row} plays nothing on load and on refresh; then one genuine change animates once`, browser, async (t) => {
    for (const load of ['load', 'refresh']) {
      const { live, frames } = await quietLoad(t, r.options, r.steps, `${load}: ${r.row}`)
      for (const kind of r.passes) assert.ok(kindsOf(frames).includes(kind), `precondition: ${kind} not shown during the ${load} (${JSON.stringify(frames.filter((f, i) => f.kind !== frames[i - 1]?.kind).map((f) => [f.kind, Math.round(f.t)]))}, ${frames.length} frames ${Math.round(frames[0].t)}..${Math.round(frames.at(-1).t)})`)
      const end = frames.at(-1)
      assert.equal(end.kind, r.outcome === 'none' ? null : KINDS[r.outcome], `${load}: initial outcome`)
      if (r.outcome !== 'none') assert.equal(end.retryLabel, EN.retry, `${load}: Retry with the outcome`)
      await assertClean(live, `${load}: ${r.row}`)
      if (load === 'load') {
        await AFTER[r.outcome](live)
        await assertClean(live, `after the genuine change: ${r.row}`)
      }
    }
  })
}

test('U05 load ST: a remount (column → rail while starting, rail → column while pending) during loading plays nothing', browser, async (t) => {
  const { live, frames } = await quietLoad(t, { start: { ...STARTS.pending, holdSession: true } }, async (live) => {
    await live.reach(isKind(KINDS.starting), 'starting')
    await live.evaluate(DRIVE.toggleSidebar)
    await live.evaluate(DRIVE_LOAD.releaseSession)
    await live.reach(isKind(KINDS.pending), 'pending')
    await live.evaluate(DRIVE.toggleSidebar)
    await live.evaluate(DRIVE.protect)
    await live.reach(isProtected, 'protected')
  }, 'remounts during loading')
  for (const kind of [KINDS.starting, KINDS.pending]) assert.ok(kindsOf(frames).includes(kind), `precondition: ${kind} not shown`)
  assert.ok(new Set(frames.map((f) => f.fishballId)).size >= 3, 'precondition: the footer was not remounted twice')
  await assertClean(live, 'after remounts during loading')
  await AFTER.none(live)
})