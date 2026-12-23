/**
 * U08 (DESIGN.md §41.4 Q4 row 11, task U08 品牌（11）): a live change of the sidebar brand's computed state plays
 * exactly ONE replacement transition on the mark's status light (the question cards' pop spring); loading, remounts,
 * repeats of the same state and reduced motion play none. Black-box: fishball-ui's real client and chunks run unread
 * in the scripted brand page (./support/brand-motion.mjs over ./support/brand-shell.mjs) on a virtual clock; every
 * oracle is the requirement's (the lead's relay of U08, 2026-12-18), never the implementation's.
 *
 * Observation: a replacement is the light [data-fishball-logo-light] GAINING data-fishball-logo-swapping (one
 * addition = one replacement); while it plays the light's inline transform moves, and at its end (or when stopped)
 * the attribute is gone and the transform reads ''. The state is the mark's data-fishball-logo-state, the light's
 * value and DSH StateDot's word. The 'moving' oracle (at least two distinct inline transform values written on the light
 * while it carries the attribute) follows DESIGN.md row 11's chosen design, a JS-driven spring (the ask deck's pop)
 * that writes the light's inline style per frame; a CSS transition would not be seen moving here.
 *
 * Not observable here, by design: the working wag is a CSS animation and CSS does not run in node, so its cycles are
 * untested (the rows read the class on the art span only); and the art span has no ref, so it is not a page element
 * of the scripted DOM and a remount of it (a restarted wag) cannot be seen — U08-2 samples that the class stays on
 * every frame, nothing more.
 *
 * Techniques:
 * - EP / state transition (readiness): the baseline is the first state once the asks topic delivered a valid frame
 *   (or the connection reported non-live health), the strip topic likewise, AND the sessions list phase is 'ready';
 *   every arrival order, placeholder changes before readiness, a strip frame that is not valid, stale or closed
 *   health as readiness;
 * - decision table (live changes): the 12 edges among idle / working / attention / offline, offline by each cause
 *   (connection stale / closed, core off, no manager id) → exactly one replacement each;
 * - EP (no state change): repeats of the same snapshot or frames, counts within attention (BVA 1 → 2, 99 → 100),
 *   precedence holding the state, language, theme, the reduced-motion preference alone → none;
 * - reduced motion at change time (none, end state at once), switched on mid-replacement (stopped at once), off again;
 * - remount (rail ↔ wide, the shell unmounted and mounted again) → no replay; unmount mid-replacement → no later writes;
 * - rapid changes: a newer change stops the playing replacement (attribute removed) and plays its own (exactly two);
 * - only the light moves: the art and the count pill stay still, the pill shown with its count on every frame;
 * - the acceptance cases U08-1, U08-2 and U08-3 as given, and regressions of the button's name, description and
 *   activation (also mid-replacement, en and zh).
 */
import assert from 'node:assert/strict'
import { caseTest as t } from 'fishball-test-helpers/cases'
import { BRAND_FIXTURE as FIXTURE, CARD_STATE, HOOK, LABEL, STATE_DOT, THEME } from './support/brand.mjs'
import { configure } from './support/appearance-brand.mjs'
import { stored } from './main-appearance/constants.mjs'
import { U08, listSnapshot, u08Page } from './support/brand-motion.mjs'

const S = U08.state
const TOPIC = U08.topic
const LANG = U08.lang
const EN = U08.text[LANG.en]
const ZH = U08.text[LANG.zh]
const cards = (n, state = CARD_STATE.open) => Array.from({ length: n }, () => ({ state }))
/** An asks frame naming the manager with `open` open cards (and `settled` settled ones). */
const asks = (open, settled = []) => ({ managerSessionId: FIXTURE.manager, cards: [...cards(open), ...settled.flatMap((state) => cards(1, state))] })
const strip = (on = true, theme = THEME.fishball) => ({ on, brandStyle: theme })
const SETTLED = Object.freeze([CARD_STATE.answered, CARD_STATE.closed, CARD_STATE.voided])
/** The inputs of each live state (after readiness). */
const SETUP = Object.freeze({
  idle: Object.freeze({ running: false, open: 0 }),
  working: Object.freeze({ running: true, open: 0 }),
  attention: Object.freeze({ running: false, open: 1 }),
})

/** All three inputs ready (asks, strip, sessions 'ready'), then the page at rest. */
async function ready(p, { running = false, open = 0, theme = THEME.fishball } = {}) {
  await p.deliver(TOPIC.asks, asks(open))
  await p.deliver(TOPIC.strip, strip(true, theme))
  await p.setSessions(listSnapshot({ running }))
  await p.rest()
}
async function readyPage(c, setup = SETUP.idle, options = {}) {
  const p = await u08Page(c, options)
  await ready(p, setup)
  return p
}

const sample = (p) => ({ at: p.clock.now, swapping: p.swapping(), transform: p.transform(), light: p.lightState(), state: p.markState() })
const show = (v) => JSON.stringify(v)
/** A compact frame trace for failure messages. */
const trace = (frames) => show(frames.filter((f, i) => i === 0 || i === frames.length - 1 || f.swapping !== frames[i - 1].swapping).map((f) => [f.at, f.state, f.swapping ? 'S' : '-', f.transform]))

/** Run `action` and let the page's time pass through any replacement: the additions, the frames and the light's writes. */
async function play(p, action, probe, ms = U08.clock.settleMs) {
  const from = p.mark()
  const frames = []
  const look = () => frames.push({ ...sample(p), ...probe?.(p) })
  await p.step(action)
  look()
  await p.advance(ms, look)
  const writes = p.log.styles.slice(from.styles).filter((w) => w.light && w.prop === U08.prop.transform)
  return { from, frames, adds: p.adds(from.attrs).length, writes }
}

function assertSettled(p, state, why) {
  assert.equal(p.markState(), state, `${why}: mark state`)
  assert.equal(p.lightState(), state, `${why}: light value`)
  assert.equal(p.dot(), U08.dot[state], `${why}: StateDot word`)
  assert.ok(p.light(), `${why}: the light [${U08.light}] is not an element of the page (no DOM element to animate)`)
  assert.equal(p.swapping(), false, `${why}: the light still carries ${U08.swapping}`)
  assert.equal(p.transform(), '', `${why}: the light's inline transform was not cleared`)
  assert.deepEqual(p.errors(), [], `${why}: page errors`)
}

/** Exactly one replacement: the attribute added once, the transform moving while it plays, a clean end in `to`. */
function assertOneReplacement(p, run, to, why) {
  assert.equal(run.adds, 1, `${why}: ${run.adds} replacement(s) (${U08.swapping} additions) ${trace(run.frames)}`)
  assert.ok(run.frames.some((f) => f.swapping), `${why}: the light never carried ${U08.swapping} ${trace(run.frames)}`)
  const moving = new Set(run.writes.map((w) => w.value).filter((v) => v !== ''))
  assert.ok(moving.size >= 2, `${why}: the light's transform did not move during the replacement: ${show([...moving])}`)
  assert.equal(run.frames.at(-1).swapping, false, `${why}: the replacement did not end within ${U08.clock.settleMs}ms ${trace(run.frames)}`)
  assertSettled(p, to, why)
}

/** No replacement: nothing added, the light's transform never displaced, the state `state`. */
function assertNoReplacement(p, run, state, why) {
  assert.equal(run.adds, 0, `${why}: ${run.adds} replacement(s) played ${trace(run.frames)}`)
  assert.deepEqual(run.writes.map((w) => w.value).filter((v) => v !== ''), [], `${why}: the light's transform moved`)
  assertSettled(p, state, why)
}

// ---------------------------------------------------------------------------------------------------------
// Readiness: no replay on load (U08-1 and the baseline rule)
// ---------------------------------------------------------------------------------------------------------

const I = U08.input
const INPUTS = Object.freeze({
  [I.asks]: (p) => p.deliver(TOPIC.asks, asks(0)),
  [I.strip]: (p) => p.deliver(TOPIC.strip, strip()),
  [I.sessions]: (p) => p.setSessions(listSnapshot({ running: true })),
})
const ORDERS = [[TOPIC.asks, TOPIC.strip, 'sessions'], [TOPIC.asks, 'sessions', TOPIC.strip], [TOPIC.strip, TOPIC.asks, 'sessions'], [TOPIC.strip, 'sessions', TOPIC.asks], ['sessions', TOPIC.asks, TOPIC.strip], ['sessions', TOPIC.strip, TOPIC.asks]]
for (const order of ORDERS) {
  t('U08-1', order.join(' → '), `the manager already running at first open, inputs arriving ${order.join(', ')} with time between them → the mark shows working directly, zero replacements; the first live change afterwards plays one`, async (c) => {
    const p = await u08Page(c)
    const from = p.mark()
    for (const input of order) {
      await p.step(() => INPUTS[input](p))
      await p.advance(U08.clock.midMs)
    }
    await p.rest()
    assert.equal(p.adds(from.attrs).length, 0, `loading played ${p.adds(from.attrs).length} replacement(s)`)
    assert.deepEqual(p.log.styles.slice(from.styles).filter((w) => w.light && w.prop === U08.prop.transform && w.value !== '').map((w) => w.value), [], 'the light moved while loading')
    assertSettled(p, S.working, 'after loading')
    assert.ok(p.artClasses().includes(U08.wag.fishball), `working without the wag: ${show(p.artClasses())}`)
    // BVA: the first change after the baseline is live.
    const run = await play(p, () => p.setSessions(listSnapshot({ running: false })))
    assertOneReplacement(p, run, S.idle, 'first change after readiness')
  })
}

t('U08-ST-01', 'placeholders before the list', 'asks and strip live while the sessions list is still pending: a card opens and closes, the connection goes stale and recovers → no replacement; the list ready → none; the next change → one', async (c) => {
  const p = await u08Page(c)
  const from = p.mark()
  await p.deliver(TOPIC.asks, asks(0))
  await p.deliver(TOPIC.strip, strip())
  await p.advance(U08.clock.midMs)
  for (const change of [() => p.deliver(TOPIC.asks, asks(1)), () => p.deliver(TOPIC.asks, asks(0)), () => p.failConnection(false), () => p.deliver(TOPIC.asks, asks(1))]) {
    await p.step(change)
    await p.advance(U08.clock.midMs)
  }
  await p.setSessions(listSnapshot({ running: false }))
  await p.rest()
  assert.equal(p.adds(from.attrs).length, 0, 'a placeholder change before readiness played')
  assertSettled(p, S.attention, 'baseline')
  assert.equal(p.badgeText(), '1')
  const run = await play(p, () => p.deliver(TOPIC.asks, asks(0)))
  assertOneReplacement(p, run, S.idle, 'first change after readiness')
})

t('U08-ST-02', 'placeholders before the frames', 'the sessions list ready first and the manager starting and stopping before any frame → no replacement; frames arrive → none', async (c) => {
  const p = await u08Page(c)
  const from = p.mark()
  for (const running of [false, true, false, true]) {
    await p.setSessions(listSnapshot({ running }))
    await p.advance(U08.clock.midMs)
  }
  await p.deliver(TOPIC.strip, strip())
  await p.advance(U08.clock.midMs)
  await p.deliver(TOPIC.asks, asks(0))
  await p.rest()
  assert.equal(p.adds(from.attrs).length, 0, 'a change before the frames played')
  assertSettled(p, S.working, 'baseline')
})

t('U08-EP-01', 'strip frame not valid', 'asks valid and the list ready but the strip topic sent only a frame that is not a strip frame: not ready, a card opening plays nothing; the first valid strip frame → baseline, none; the card closes → one', async (c) => {
  const p = await u08Page(c)
  const from = p.mark()
  await p.deliver(TOPIC.asks, asks(0))
  await p.deliverRaw(TOPIC.strip, U08.notStrip)
  await p.setSessions(listSnapshot({ running: false }))
  await p.advance(U08.clock.midMs)
  await p.step(() => p.deliver(TOPIC.asks, asks(1)))
  await p.advance(U08.clock.midMs)
  await p.deliver(TOPIC.strip, strip())
  await p.rest()
  assert.equal(p.adds(from.attrs).length, 0, 'a change before the first valid strip frame played')
  assertSettled(p, S.attention, 'baseline')
  const run = await play(p, () => p.deliver(TOPIC.asks, asks(0)))
  assertOneReplacement(p, run, S.idle, 'first change after readiness')
})

for (const [word, closed] of [['stale', false], ['closed', true]]) {
  t('U08-EP-02', `health ${word} as readiness`, `the connection reports ${word} health before any frame and the list is ready: that is readiness, the baseline offline, none; the frames then arrive → idle is a live change, exactly one`, async (c) => {
    const p = await u08Page(c)
    const from = p.mark()
    await p.failConnection(closed)
    await p.setSessions(listSnapshot({ running: false }))
    await p.rest()
    assert.equal(p.adds(from.attrs).length, 0, 'loading played')
    assertSettled(p, S.offline, 'baseline')
    const run = await play(p, async () => { await p.deliver(TOPIC.asks, asks(0)); await p.deliver(TOPIC.strip, strip()) })
    assertOneReplacement(p, run, S.idle, 'offline → idle after readiness')
  })
}

// ---------------------------------------------------------------------------------------------------------
// Live changes: one replacement per change of the computed state (decision table)
// ---------------------------------------------------------------------------------------------------------

const EDGES = [
  { row: 'idle → working', setup: SETUP.idle, from: S.idle, to: S.working, drive: (p) => p.setSessions(listSnapshot({ running: true })) },
  { row: 'working → idle', setup: SETUP.working, from: S.working, to: S.idle, drive: (p) => p.setSessions(listSnapshot({ running: false })) },
  { row: 'idle → attention', setup: SETUP.idle, from: S.idle, to: S.attention, drive: (p) => p.deliver(TOPIC.asks, asks(1)) },
  { row: 'attention → idle (the card answered)', setup: SETUP.attention, from: S.attention, to: S.idle, drive: (p) => p.deliver(TOPIC.asks, asks(0, [CARD_STATE.answered])) },
  { row: 'working → attention', setup: SETUP.working, from: S.working, to: S.attention, drive: (p) => p.deliver(TOPIC.asks, asks(1)) },
  { row: 'attention → working (the last card closed while running)', setup: { running: true, open: 1 }, from: S.attention, to: S.working, drive: (p) => p.deliver(TOPIC.asks, asks(0, [CARD_STATE.closed])) },
  { row: 'idle → offline (connection stale)', setup: SETUP.idle, from: S.idle, to: S.offline, drive: (p) => p.failConnection(false) },
  { row: 'idle → offline (connection closed)', setup: SETUP.idle, from: S.idle, to: S.offline, drive: (p) => p.failConnection(true) },
  { row: 'offline (stale) → idle (a fresh asks frame)', setup: SETUP.idle, prep: (p) => p.failConnection(false), from: S.offline, to: S.idle, drive: (p) => p.deliver(TOPIC.asks, asks(0)) },
  { row: 'working → offline (core off)', setup: SETUP.working, from: S.working, to: S.offline, drive: (p) => p.deliver(TOPIC.strip, strip(false)) },
  { row: 'offline (core off) → working', setup: SETUP.working, prep: (p) => p.deliver(TOPIC.strip, strip(false)), from: S.offline, to: S.working, drive: (p) => p.deliver(TOPIC.strip, strip(true)) },
  { row: 'attention → offline (no manager id)', setup: SETUP.attention, from: S.attention, to: S.offline, drive: (p) => p.deliver(TOPIC.asks, { cards: cards(1) }) },
  { row: 'offline (no manager id) → attention', setup: SETUP.attention, prep: (p) => p.deliver(TOPIC.asks, { cards: [] }), from: S.offline, to: S.attention, drive: (p) => p.deliver(TOPIC.asks, asks(1)) },
  { row: 'working → offline (connection stale)', setup: SETUP.working, from: S.working, to: S.offline, drive: (p) => p.failConnection(false) },
  { row: 'offline (stale) → attention', setup: SETUP.idle, prep: (p) => p.failConnection(false), from: S.offline, to: S.attention, drive: (p) => p.deliver(TOPIC.asks, asks(2)) },
]
for (const edge of EDGES) {
  t('U08-DT-01', edge.row, `after readiness, ${edge.row} → exactly one replacement on the light (the attribute added once, the transform moving, then removed and cleared); the light, state and StateDot end in ${edge.to}`, async (c) => {
    const p = await readyPage(c, edge.setup)
    if (edge.prep) { await p.step(() => edge.prep(p)); await p.rest() }
    assertSettled(p, edge.from, 'precondition')
    const run = await play(p, () => edge.drive(p))
    assertOneReplacement(p, run, edge.to, edge.row)
  })
}

t('U08-ST-03', 'walk', 'one page walks idle → working → attention → working → offline → idle → attention → idle: one replacement per step, each ending clean', async (c) => {
  const p = await readyPage(c)
  const steps = [
    [S.working, () => p.setSessions(listSnapshot({ running: true }))],
    [S.attention, () => p.deliver(TOPIC.asks, asks(1))],
    [S.working, () => p.deliver(TOPIC.asks, asks(0, [CARD_STATE.answered]))],
    [S.offline, () => p.failConnection(false)],
    [S.working, () => p.deliver(TOPIC.asks, asks(0))],
    [S.idle, () => p.setSessions(listSnapshot({ running: false }))],
    [S.attention, () => p.deliver(TOPIC.asks, asks(3))],
    [S.idle, () => p.deliver(TOPIC.asks, asks(0))],
  ]
  for (const [to, drive] of steps) assertOneReplacement(p, await play(p, drive), to, `→ ${to}`)
})

// ---------------------------------------------------------------------------------------------------------
// No state change: no replacement (equivalence partitions, BVA of the count)
// ---------------------------------------------------------------------------------------------------------

const SAME = [
  { row: 'the same sessions snapshot re-published ×3 (equal new objects)', setup: SETUP.working, state: S.working, drive: async (p) => { for (let i = 0; i < 3; i++) await p.setSessions(listSnapshot({ running: true })) } },
  { row: 'the same snapshot object re-published ×3', setup: SETUP.working, state: S.working, drive: async (p) => { const same = listSnapshot({ running: true }); for (let i = 0; i < 3; i++) await p.setSessions(same) } },
  { row: 'another session joins the list', setup: SETUP.idle, state: S.idle, drive: (p) => p.setSessions(listSnapshot({ running: false, others: [U08.otherSession] })) },
  { row: 'the same asks frame re-delivered ×2', setup: SETUP.attention, state: S.attention, drive: async (p) => { await p.deliver(TOPIC.asks, asks(1)); await p.deliver(TOPIC.asks, asks(1)) } },
  { row: 'the same strip frame re-delivered ×2', setup: SETUP.idle, state: S.idle, drive: async (p) => { await p.deliver(TOPIC.strip, strip()); await p.deliver(TOPIC.strip, strip()) } },
  { row: 'open cards 1 → 2 (attention)', setup: SETUP.attention, state: S.attention, badge: '2', drive: (p) => p.deliver(TOPIC.asks, asks(2)) },
  { row: 'open cards 2 → 1 (attention)', setup: { running: false, open: 2 }, state: S.attention, badge: '1', drive: (p) => p.deliver(TOPIC.asks, asks(1)) },
  { row: 'open cards 99 → 100 (badge 99+)', setup: { running: false, open: 99 }, state: S.attention, badge: '99+', drive: (p) => p.deliver(TOPIC.asks, asks(100)) },
  { row: 'settled cards added, none open (idle)', setup: SETUP.idle, state: S.idle, drive: (p) => p.deliver(TOPIC.asks, asks(0, SETTLED)) },
  { row: 'the manager starts running with a card open (attention holds)', setup: SETUP.attention, state: S.attention, drive: (p) => p.setSessions(listSnapshot({ running: true })) },
  { row: 'a card opens while core is off (offline holds)', setup: SETUP.idle, prep: (p) => p.deliver(TOPIC.strip, strip(false)), state: S.offline, drive: (p) => p.deliver(TOPIC.asks, asks(1)) },
  { row: 'the manager starts running while core is off (offline holds)', setup: SETUP.idle, prep: (p) => p.deliver(TOPIC.strip, strip(false)), state: S.offline, drive: (p) => p.setSessions(listSnapshot({ running: true })) },
  { row: 'the connection goes stale while core is off (offline holds)', setup: SETUP.idle, prep: (p) => p.deliver(TOPIC.strip, strip(false)), state: S.offline, drive: (p) => p.failConnection(false) },
  { row: 'UI language en → zh → en', setup: SETUP.working, state: S.working, drive: async (p) => { await p.setLang(LANG.zh); await p.setLang(LANG.en) } },
  { row: 'theme fishball → deepseek → fishball', setup: SETUP.working, state: S.working, drive: async (p) => { await p.deliver(TOPIC.strip, strip(true, THEME.deepseek)); await p.deliver(TOPIC.strip, strip(true, THEME.fishball)) } },
  // Main-session appearance (2026-12-21): core's form changing the icon and colour is not a state change either.
  { row: 'appearance {} → {rocket, violet} → {}', setup: SETUP.working, state: S.working, drive: async (p) => { await configure(p, stored('rocket', 'violet')); await p.flush(); await configure(p, {}); await p.flush() } },
  { row: 'reduced motion on and off, the state unchanged', setup: SETUP.idle, state: S.idle, drive: async (p) => { await p.setReducedMotion(true); await p.setReducedMotion(false) } },
]
for (const same of SAME) {
  t('U08-EP-03', same.row, `after readiness, ${same.row} is not a change of the brand state → no replacement, the state ${same.state} kept`, async (c) => {
    const p = await readyPage(c, same.setup)
    if (same.prep) { await p.step(() => same.prep(p)); await p.rest() }
    assertSettled(p, same.state, 'precondition')
    const run = await play(p, () => same.drive(p))
    assertNoReplacement(p, run, same.state, same.row)
    if (same.badge) assert.equal(p.badgeText(), same.badge, 'badge')
  })
}

t('U08-EP-04', 'zh', 'in zh a live change plays one replacement too; the language switch itself plays none and the description follows the language (工作中 → 等你处理（1）)', async (c) => {
  const p = await readyPage(c, SETUP.working, { lang: LANG.zh })
  assert.equal(p.description(), ZH.working)
  assertNoReplacement(p, await play(p, () => p.setLang(LANG.en)), S.working, 'zh → en')
  assert.equal(p.description(), EN.working)
  assertNoReplacement(p, await play(p, () => p.setLang(LANG.zh)), S.working, 'en → zh')
  assertOneReplacement(p, await play(p, () => p.deliver(TOPIC.asks, asks(1))), S.attention, 'working → attention in zh')
  assert.equal(p.description(), ZH.attention(1))
  assert.equal(p.label(), LABEL.brand, 'accessible name')
})

// ---------------------------------------------------------------------------------------------------------
// The acceptance cases U08-2 and U08-3
// ---------------------------------------------------------------------------------------------------------

t('U08-2', 'idle → working, then repeats', 'idle after readiness → the manager starts running → exactly one replacement (light working, StateDot ongoing, the wag on); the same sessions snapshot re-published several times → still one, the wag never taken off', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  assert.equal(p.artClasses().includes(U08.wag.fishball), false, 'precondition: idle does not wag')
  const run = await play(p, () => p.setSessions(listSnapshot({ running: true })))
  assertOneReplacement(p, run, S.working, 'idle → working')
  const shown = run.frames.filter((f) => f.swapping)
  c.diagnostic(`the replacement carried ${U08.swapping} for ${shown.at(-1).at - shown[0].at + U08.clock.frameMs}ms of virtual time (frames of ${U08.clock.frameMs}ms), ${new Set(run.writes.map((w) => w.value)).size} distinct transform values`)
  assert.equal(p.dot(), U08.dot[S.working])
  assert.equal(p.description(), EN.working)
  assert.ok(p.artClasses().includes(U08.wag.fishball), `no wag while working: ${show(p.artClasses())}`)
  const from = p.mark()
  const wagged = []
  for (let i = 0; i < 4; i++) {
    await p.setSessions(listSnapshot({ running: true }))
    wagged.push(p.artClasses().includes(U08.wag.fishball))
    await p.advance(U08.clock.midMs, () => wagged.push(p.artClasses().includes(U08.wag.fishball)))
  }
  await p.rest()
  assert.equal(p.adds(from.attrs).length, 0, 'a re-published snapshot played a replacement')
  assert.equal(p.adds().length, 1, 'more than one replacement in all')
  assert.ok(wagged.every(Boolean), 'the wag class left the art during the repeats (restarted)')
  assertSettled(p, S.working, 'after the repeats')
})

t('U08-3', 'working → attention → still attention', 'working, then an open card → attention, one replacement, badge 1, Waiting for you (1); then the manager stops running with the card open → attention holds: no replacement, the wag off, count and description unchanged, and the brand button still opens the manager session', async (c) => {
  const p = await readyPage(c, SETUP.working)
  assert.ok(p.artClasses().includes(U08.wag.fishball), 'precondition: working wags')
  const run = await play(p, () => p.deliver(TOPIC.asks, asks(1)))
  assertOneReplacement(p, run, S.attention, 'working → attention')
  assert.equal(p.badgeText(), '1')
  assert.equal(p.description(), EN.attention(1))
  const stop = await play(p, () => p.setSessions(listSnapshot({ running: false })))
  assertNoReplacement(p, stop, S.attention, 'the manager stops with the card open')
  assert.equal(p.adds().length, 1, 'more than one replacement in all')
  assert.equal(p.artClasses().includes(U08.wag.fishball), false, `the wag stayed after the manager stopped: ${show(p.artClasses())}`)
  assert.equal(p.badgeText(), '1', 'count changed')
  assert.equal(p.description(), EN.attention(1), 'description changed')
  assert.equal(p.title(), EN.attention(1), 'title changed')
  assert.equal(p.label(), LABEL.brand, 'accessible name')
  await p.click(p.button())
  assert.deepEqual(p.opens, [FIXTURE.manager], 'activating the brand did not open the manager session')
  assert.equal(p.shell.newSession, 0, "the shell's New Session ran")
})

/** Every rendered node with its parent (for 'hidden by an ancestor' questions). */
function parentsOf(nodes, parent = null, map = new Map()) {
  for (const node of nodes) {
    if (typeof node === 'string' || !node) continue
    map.set(node, parent)
    parentsOf(node.children ?? [], node, map)
  }
  return map
}
const HIDDEN = Object.freeze({ display: 'none', visibility: 'hidden', opacity: '0' })
/** Whether a node (React props) or its page element hides it to the eye. */
const hides = (props = {}, element = null) => {
  const style = props.style ?? {}
  const inline = element?.style
  return props.hidden === true || props.hidden === '' || [style, inline].some((s) => s && (s.display === HIDDEN.display || s.visibility === HIDDEN.visibility || String(s.opacity) === HIDDEN.opacity))
}
const isDrawing = (n) => n.tag === 'svg' || (n.props?.['data-primitive'] !== undefined && n.props['data-primitive'] !== STATE_DOT)
/**
 * One frame of the parts that must NOT move: the badge (count pill) and the art (every mark node holding the drawing,
 * outside the light). Tree props are read; the swapping attribute and an inline transform on them are reported.
 */
function stillParts(p) {
  const mark = p.markRoot()
  const light = p.byHook(U08.light)[0]
  const inLight = new Set(light ? p.descendants(light) : [])
  const art = p.descendants(mark).filter((n) => !inLight.has(n) && p.descendants(n).some(isDrawing) && !p.descendants(n).includes(light))
  const badge = p.byHook(HOOK.badge)[0]
  const parts = [...art, ...(badge ? p.descendants(badge) : [])]
  const moved = parts.filter((n) => n.props[U08.swapping] !== undefined || (n.props.style?.transform ?? '') !== '').map((n) => n.tag)
  const up = parentsOf(p.tree())
  let shown = Boolean(badge)
  for (let at = badge; at && shown; at = up.get(at)) if (hides(at.props)) shown = false
  return { moved, artCount: art.length, badge: badge ? p.text(badge) : undefined, badgeShown: shown }
}

const STILL = [
  { row: 'idle → working (the wag starts)', setup: SETUP.idle, to: S.working, drive: (p) => p.setSessions(listSnapshot({ running: true })) },
  { row: 'working → attention, 1 card (U08-3 path)', setup: SETUP.working, to: S.attention, badge: '1', drive: (p) => p.deliver(TOPIC.asks, asks(1)) },
  { row: 'working → attention, 100 cards (99+)', setup: SETUP.working, to: S.attention, badge: '99+', drive: (p) => p.deliver(TOPIC.asks, asks(100)) },
  { row: 'attention → idle (the badge goes)', setup: SETUP.attention, to: S.idle, drive: (p) => p.deliver(TOPIC.asks, asks(0)) },
]
for (const still of STILL) {
  t('U08-EP-05', still.row, `during the replacement of ${still.row} only the light moves: the art and the count pill carry no swapping attribute and no inline transform on any frame${still.badge ? `; the pill is shown with ${still.badge} on every frame` : ''}`, async (c) => {
    const p = await readyPage(c, still.setup)
    const run = await play(p, () => still.drive(p), stillParts)
    assertOneReplacement(p, run, still.to, still.row)
    const playing = run.frames.filter((f) => f.swapping)
    assert.ok(playing.length > 0, 'no frame of the replacement')
    assert.ok(playing.every((f) => f.artCount > 0), 'no art found in the mark')
    assert.deepEqual(playing.flatMap((f) => f.moved), [], 'the art or the count pill moved')
    // On the page's elements: the swapping attribute only ever on a light, no inline transform on the count pill.
    assert.deepEqual(p.log.attrs.slice(run.from.attrs).filter((r) => r.name === U08.swapping && !r.el.hasAttribute(U08.light) && r.value !== null).map((r) => r.el.tagName), [], 'the swapping attribute on another element')
    assert.deepEqual(p.log.styles.slice(run.from.styles).filter((w) => w.prop === U08.prop.transform && w.value !== '' && w.el.hasAttribute(HOOK.badge)).map((w) => w.value), [], 'the count pill element moved')
    if (still.badge) {
      assert.deepEqual([...new Set(playing.map((f) => f.badge))], [still.badge], 'the count during the replacement')
      assert.ok(playing.every((f) => f.badgeShown), 'the count pill hidden during the replacement')
      const pill = p.world.dom.hosted().find((el) => el.hasAttribute(HOOK.badge))
      if (pill) assert.equal(hides({}, pill), false, 'the count pill element hidden')
    }
  })
}

// ---------------------------------------------------------------------------------------------------------
// Reduced motion
// ---------------------------------------------------------------------------------------------------------

t('U08-RM-01', 'reduce at change time', 'prefers-reduced-motion: reduce when the state changes → no replacement: the end state shows at once (before any frame), no swapping attribute, the transform never moved; no wag while working', async (c) => {
  const p = await readyPage(c, SETUP.idle, { reducedMotion: true })
  const from = p.mark()
  await p.step(() => p.setSessions(listSnapshot({ running: true })))
  assert.equal(p.lightState(), S.working, 'the end state is not shown at once')
  assert.equal(p.swapping(), false, 'swapping under reduced motion')
  const run = await play(p, () => p.deliver(TOPIC.asks, asks(1)))
  assertNoReplacement(p, run, S.attention, 'working → attention under reduce')
  assert.equal(p.adds(from.attrs).length, 0, 'a replacement played under reduced motion')
  assertNoReplacement(p, await play(p, () => p.deliver(TOPIC.asks, asks(0))), S.working, 'attention → working under reduce')
  assert.equal(p.artClasses().includes(U08.wag.fishball), false, 'the wag runs under reduced motion')
})

t('U08-RM-02', 'preference read at change time', 'reduce while a change happens (none), then no-preference again: the switch itself plays none and the next change plays one', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  await p.setReducedMotion(true)
  assertNoReplacement(p, await play(p, () => p.setSessions(listSnapshot({ running: true }))), S.working, 'idle → working under reduce')
  assertNoReplacement(p, await play(p, () => p.setReducedMotion(false)), S.working, 'reduce switched off')
  assert.ok(p.artClasses().includes(U08.wag.fishball), 'no wag once motion is allowed again')
  assertOneReplacement(p, await play(p, () => p.setSessions(listSnapshot({ running: false }))), S.idle, 'working → idle with motion allowed')
})

t('U08-RM-03', 'reduce mid-replacement', 'a replacement playing, the preference switches to reduce → stopped at once (no frame passes): the attribute removed, the inline transform cleared, the end state shown; no later writes', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  await p.step(() => p.deliver(TOPIC.asks, asks(1)))
  await p.advance(U08.clock.midMs)
  assert.equal(p.swapping(), true, 'precondition: the replacement is playing')
  await p.setReducedMotion(true)
  assert.equal(p.swapping(), false, 'the attribute stayed after reduce')
  assert.equal(p.transform(), '', 'the transform stayed after reduce')
  assert.equal(p.lightState(), S.attention)
  const after = p.mark()
  await p.rest()
  assert.deepEqual(p.log.styles.slice(after.styles).filter((w) => w.light && w.value !== '').map((w) => `${w.prop}:${w.value}`), [], 'the stopped replacement wrote on')
  assert.equal(p.adds(after.attrs).length, 0, 'the replacement restarted')
  assertSettled(p, S.attention, 'after the stop')
})

// ---------------------------------------------------------------------------------------------------------
// Remount and unmount
// ---------------------------------------------------------------------------------------------------------

t('U08-ST-04', 'rail and back', 'after readiness the sidebar collapses to the rail and expands again (the mark unmounts and mounts) → no replay either way; the rail mark shows the current state', async (c) => {
  const p = await readyPage(c, SETUP.working)
  assertNoReplacement(p, await play(p, () => p.setCollapsed(true)), S.working, 'wide → rail')
  assertNoReplacement(p, await play(p, () => p.setCollapsed(false)), S.working, 'rail → wide')
  assert.equal(p.adds().length, 0)
})

t('U08-ST-05', 'change in the rail', 'a change while the rail mark is mounted plays one replacement there; expanding afterwards replays nothing', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  await p.setCollapsed(true)
  await p.rest()
  assertOneReplacement(p, await play(p, () => p.setSessions(listSnapshot({ running: true }))), S.working, 'idle → working in the rail')
  const run = await play(p, () => p.setCollapsed(false))
  assert.equal(run.adds, 0, `expanding replayed ${trace(run.frames)}`)
  assert.equal(p.lightState(), S.working)
})

t('U08-ST-06', 'collapse mid-replacement', 'a replacement playing in the wide row, the sidebar collapses → the old mark writes nothing more, the rail mark adopts the current state as its baseline (no replacement, no transform)', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  await p.step(() => p.setSessions(listSnapshot({ running: true })))
  await p.advance(U08.clock.midMs)
  assert.equal(p.swapping(), true, 'precondition: the replacement is playing')
  const wide = p.light()
  const from = p.mark()
  await p.setCollapsed(true)
  await p.rest()
  assert.notEqual(p.light(), wide, 'the rail light is the wide one')
  assert.deepEqual(p.log.styles.slice(from.styles).filter((w) => w.el === wide).map((w) => `${w.prop}:${w.value}`).filter((x) => !x.endsWith(':')), [], 'the unmounted wide light was written after the collapse')
  assert.equal(p.adds(from.attrs).length, 0, 'the rail mark replayed the replacement')
  assertSettled(p, S.working, 'rail')
})

t('U08-ST-07', 'unmount mid-replacement', 'a replacement playing, the brand unmounts (the shell goes) → its frames stop: no later style or attribute write on the light, no page error', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  await p.step(() => p.deliver(TOPIC.asks, asks(1)))
  await p.advance(U08.clock.midMs)
  assert.equal(p.swapping(), true, 'precondition: the replacement is playing')
  const light = p.light()
  await p.unmountPage()
  await p.flush()
  const from = p.mark()
  await p.rest()
  assert.deepEqual(p.log.styles.slice(from.styles).filter((w) => w.el === light).map((w) => `${w.prop}:${w.value}`), [], 'style writes after the unmount')
  assert.deepEqual(p.log.attrs.slice(from.attrs).filter((r) => r.el === light).map((r) => `${r.name}=${r.value}`), [], 'attribute writes after the unmount')
  assert.deepEqual(p.errors(), [], 'page errors after the unmount')
})

t('U08-ST-08', 'shell mounted again', 'after readiness the shell unmounts and mounts again (a fresh mark) → no replay; a change afterwards plays one', async (c) => {
  const p = await readyPage(c, SETUP.attention)
  await p.unmountPage()
  await p.rest()
  const run = await play(p, () => p.remountShell())
  assertNoReplacement(p, run, S.attention, 'mounted again')
  assertOneReplacement(p, await play(p, () => p.deliver(TOPIC.asks, asks(0))), S.idle, 'attention → idle after the remount')
})

// ---------------------------------------------------------------------------------------------------------
// Rapid changes and activation during a replacement
// ---------------------------------------------------------------------------------------------------------

// A newer live change stops the replacement playing at its end state and plays its own (one replacement per live
// change): two live changes are exactly two additions, the first replacement stopped (its attribute removed) before
// the second's attribute is added, and the second moves and ends clean in the latest state.
const SWAP_EVENT = Object.freeze({ on: 'added', off: 'removed', again: 'set while present' })
/** The swapping attribute's changes on the lights since `from`, in order. */
const swapEvents = (p, from) => p.log.attrs.slice(from).filter((r) => r.name === U08.swapping)
  .map((r) => (r.value === null ? SWAP_EVENT.off : r.had ? SWAP_EVENT.again : SWAP_EVENT.on))
for (const [row, drive, to] of [['to a third state', (p) => p.deliver(TOPIC.asks, asks(1)), S.attention], ['back to the first state', (p) => p.setSessions(listSnapshot({ running: false })), S.idle]]) {
  t('U08-ST-09', `rapid ${row}`, `idle → working and, mid-replacement, ${row} → exactly two replacements: the first stopped (attribute removed) before the second's is added; a clean end in ${to}`, async (c) => {
    const p = await readyPage(c, SETUP.idle)
    const from = p.mark()
    await p.step(() => p.setSessions(listSnapshot({ running: true })))
    await p.advance(U08.clock.midMs)
    assert.equal(p.swapping(), true, 'precondition: the first replacement is playing')
    const run = await play(p, () => drive(p))
    const events = swapEvents(p, from.attrs).filter((e) => e !== SWAP_EVENT.again)
    assert.deepEqual(events, [SWAP_EVENT.on, SWAP_EVENT.off, SWAP_EVENT.on, SWAP_EVENT.off], 'the swapping attribute over the two changes')
    assert.equal(p.adds(from.attrs).length, 2, 'two live changes, not two replacements')
    const moving = new Set(run.writes.map((w) => w.value).filter((v) => v !== ''))
    assert.ok(moving.size >= 2, `the second replacement did not move the light: ${show([...moving])}`)
    assertSettled(p, to, 'after the rapid changes')
  })
}
for (const [how, fire] of [['mouse', (p) => p.click(p.button())], ['Enter', (p) => p.pressKey(p.button(), U08.key.enter)], ['Space', (p) => p.pressKey(p.button(), U08.key.space)]]) {
  t('U08-DT-02', `${how} mid-replacement`, `${how} on the brand button while a replacement plays → openSession(manager) once, the shell's New Session never runs, the name stays Fishball; the replacement still ends clean`, async (c) => {
    const p = await readyPage(c, SETUP.idle)
    await p.step(() => p.deliver(TOPIC.asks, asks(1)))
    await p.advance(U08.clock.midMs)
    assert.equal(p.swapping(), true, 'precondition: the replacement is playing')
    const event = await fire(p)
    assert.deepEqual(p.opens, [FIXTURE.manager])
    assert.equal(event.defaultPrevented, true, 'native activation not prevented')
    assert.equal(p.shell.newSession, 0, "the shell's New Session ran")
    assert.equal(p.label(), LABEL.brand)
    assert.equal(p.description(), EN.attention(1))
    await p.rest()
    assert.equal(p.adds().length, 1)
    assertSettled(p, S.attention, 'after the activation')
  })
}

t('U08-DT-03', 'name and description', 'regression: through idle → working → attention → offline with replacements, the name stays exactly Fishball and the description and title are the status text each time', async (c) => {
  const p = await readyPage(c, SETUP.idle)
  const expect = (text) => { assert.equal(p.label(), LABEL.brand, 'accessible name'); assert.equal(p.description(), text, 'aria-description'); assert.equal(p.title(), text, 'title') }
  expect(EN.idle)
  await play(p, () => p.setSessions(listSnapshot({ running: true })))
  expect(EN.working)
  await play(p, () => p.deliver(TOPIC.asks, asks(3)))
  expect(EN.attention(3))
  await play(p, () => p.failConnection(false))
  expect(EN.offline)
  assert.equal(p.badgeText(), undefined, 'offline shows a badge')
  assert.equal(p.adds().length, 3)
})