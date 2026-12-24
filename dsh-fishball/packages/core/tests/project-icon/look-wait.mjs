/**
 * MAIN-LOOK-WAIT rows: after a start core does not tell a target DSH a look that may need the drawing before the task board has
 * spoken. Requirements (the connected-look review, finding 5; targets that list `appearance` only):
 * - the look depends on the drawing while the saved icon is the drawing, or the icon or the colour is not validly saved; then
 *   nothing is sent until the board's first word since the start, whatever it is (a drawing, a versioned clear, null), and that
 *   word sends the look at once;
 * - without a word, FIRST_WORD_MS after `fishballInstance` is provided the look without a drawing is sent; a later word updates it;
 * - a board that detaches (null after a drawing or a versioned clear) starts the same wait: attached again with the same drawing
 *   nothing is sent, another drawing or a versioned clear is sent at once, without a board the look without a drawing at its end;
 * - a preset with a valid colour never waits, also when it is saved during the wait;
 * - an older connector and set_access_url never wait; core stopped during the wait leaves nothing behind that acts.
 *
 * Techniques: DT (saved look × first word → waits?, call; shown × event after a detach → call), BVA (the wait's end), ST (start → word | time | save | stop;
 * detached → attached → detached). System level: one real Fishball DSH with a newer and an older fake target; a start of core is core switched off and
 * on in it (world.mjs `coreOff`, `coreOn`); a restart of the whole DSH with a board is ./look.mjs MAIN-LOOK-ST-08.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { CLEAR, DEEPSEEK, FIRST_WORD_MS, FIXTURE, HARNESS, ICON, LOOK, TOOL, atWaitEnd, geometry, legacy, look, stored } from './constants.mjs'
import { hasSent, iconWorld, inWait, lookTarget, notSent, quiet, relisted, sentArgs, target, untilCount, withinWait } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.connectMs * 4 * HARNESS.starts }
/** Every case here starts core first and looks within the wait that begins there. */
const waitCase = (id, row, title, run) => caseTest(id, row, title, T, () => withinWait(run))
const show = (v) => JSON.stringify(v)
const DRAWING = stored('drawing', 'leaf')

let opened
/** The shared world: `office` shows the look, `old` is from before it; both connected once. */
async function open() {
  const w = await iconWorld({ quickAccessUrl: FIXTURE.quickAccessUrl })
  const office = await lookTarget()
  const old = await target(FIXTURE.name.lab)
  for (const t of [office, old]) await w.connect(t)
  await untilCount(old.identityArgs, 1, 'the older target on its first connect')
  return { w, office, old }
}
/**
 * Core started anew with `settings` saved, both targets connected and listed again, no word from a board yet. The calls are
 * counted from the start: `from.office`, `from.old`. `deadline` is the wait's end.
 */
async function started(settings) {
  const { w, office, old } = await (opened ??= open())
  await w.coreOn()
  await w.saveOnly(settings)
  await w.coreOff()
  const both = [office, old]
  const before = both.map((t) => ({ lists: t.lists(), access: t.accessArgs().length }))
  const from = { office: office.identityArgs().length, old: old.identityArgs().length }
  await w.coreOn()
  const deadline = await w.providedAt() + FIRST_WORD_MS
  const connected = () => both.every((t, at) => t.lists() > before[at].lists && t.accessArgs().length > before[at].access)
  assert.ok(await until(connected, HARNESS.connectMs, HARNESS.pollMs), 'a target was not listed and told the quick access URL again')
  inWait(deadline)
  assert.deepEqual(office.accessArgs().at(-1), { [TOOL.accessArgument]: FIXTURE.quickAccessUrl }, 'set_access_url argument')
  return { w, office, old, from, deadline }
}
/** `office` is connected and still got nothing since the start. */
async function held({ office, from, deadline }, why) {
  await quiet(HARNESS.holdMs)
  // A call at the wait's end is right, so only one before it is judged once the wait is over.
  const sent = office.identityAts().slice(from.office)
  if (sent.length === 0 || sent[0] >= deadline - HARNESS.earlyMs) inWait(deadline)
  hasSent(office, from.office, why)
}
/** `office`'s one call since the start came before the wait's end. */
async function atOnce({ office, from, deadline }, args, why) {
  inWait(deadline)
  await sentArgs(office, from.office + 1, args, why)
  assert.ok(office.lastAt() < deadline, why + ': only sent ' + (office.lastAt() - deadline) + ' ms after the wait\'s end')
}
/** `office`'s one call since the start came at the wait's end. */
async function atEnd({ office, from, deadline }, args, why) {
  await sentArgs(office, from.office + 1, args, why)
  const late = office.lastAt() - deadline
  assert.ok(atWaitEnd(late), why + ': sent ' + late + ' ms from the wait\'s end')
}
/** Core started with `settings` and the board's `word` shown to `office` as `args`. */
async function spoken(settings, word, args) {
  const start = await started(settings)
  await start.w.set(word)
  await atOnce(start, args, 'the first word')
  return start
}
/** The board detaches: a start of its own, with its calls counted and its wait ending from here. */
async function detached({ w, office, old }) {
  const away = { w, office, old, from: { office: office.identityArgs().length, old: old.identityArgs().length }, deadline: Date.now() + FIRST_WORD_MS }
  await w.set(null)
  await untilCount(old.identityArgs, away.from.old + 1, 'the older target, detached')
  assert.deepEqual(old.identityArgs().at(-1), legacy(null), 'the older target, detached')
  assert.ok(old.lastAt() < away.deadline, 'the older target waited')
  await held(away, 'detached')
  return away
}

/** [row, saved settings, the board's first word, the call it makes]. ICON.a is mint, ICON.b has no colour, ICON.c is violet. */
const WAITING = Object.freeze([
  ['the drawing chosen, drawn', DRAWING, ICON.a, look('drawing', 'leaf', geometry(ICON.a))],
  ['the drawing chosen, cleared', DRAWING, CLEAR.value, look('fishball', 'leaf', CLEAR.payload)],
  ['the drawing chosen, none', DRAWING, null, look('fishball', 'leaf')],
  ['the drawing chosen, custom colour, none', stored('drawing', '#0AF'), null, look('fishball', '#00aaff')],
  ['nothing saved, drawn', {}, ICON.a, look('drawing', 'mint', geometry(ICON.a))],
  ['nothing saved, none', {}, null, look('fishball', 'magenta')],
  ['brandStyle deepseek, drawn without a colour', DEEPSEEK, ICON.b, look('drawing', LOOK.legacy.hex, geometry(ICON.b))],
  ['no colour saved, drawn', { appearance: { icon: 'chat' } }, ICON.c, look('chat', 'violet')],
  ['no icon saved, drawn', { appearance: { color: 'coral' } }, ICON.a, look('drawing', 'coral', geometry(ICON.a))],
  ['an unknown icon, none', stored('whale', 'blue'), null, look('fishball', 'blue')],
  ['an unknown colour, drawn', stored('rocket', 'red'), ICON.a, look('rocket', 'mint')],
])
const PRESETS = Object.freeze([
  ['a preset colour', stored('rocket', 'violet'), look('rocket', 'violet')],
  ['a custom colour', stored('rocket', '#0AF'), look('rocket', '#00aaff')],
  ['Fishball · Magenta saved', stored('fishball', 'magenta'), look('fishball', 'magenta')],
])
const DRAWN = look('drawing', 'leaf', geometry(ICON.a))
const FISH = look('fishball', 'leaf')
const act = (title, run) => Object.freeze({ title, run })
/** [row, saved settings, the board's word before it detaches, what that showed, what happens during the wait, the call then]. */
const DETACHED = Object.freeze([
  ['no board again', DRAWING, ICON.a, DRAWN, null, { atEnd: FISH }],
  ['no board again, nothing saved', {}, ICON.a, look('drawing', 'mint', geometry(ICON.a)), null, { atEnd: look('fishball', 'magenta') }],
  ['no board again, after a versioned clear', DRAWING, CLEAR.value, look('fishball', 'leaf', CLEAR.payload), null, { atEnd: FISH }],
  ['a tools list', DRAWING, ICON.a, DRAWN, act('a tools list', ({ office }) => relisted(office)), { atEnd: FISH }],
  ['the same drawing again', DRAWING, ICON.a, DRAWN, act('the board attaches with the same drawing', ({ w }) => w.set(structuredClone(ICON.a))), {}],
  ['another drawing', DRAWING, ICON.a, DRAWN, act('the board attaches with another drawing', ({ w }) => w.set(ICON.b)), { atOnce: look('drawing', 'leaf', geometry(ICON.b)) }],
  ['a versioned clear', DRAWING, ICON.a, DRAWN, act('the board attaches with a versioned clear', ({ w }) => w.set(CLEAR.value)), { atOnce: look('fishball', 'leaf', CLEAR.payload) }],
  ['a preset saved', DRAWING, ICON.a, DRAWN, act('Rocket · Violet is saved', ({ w }) => w.choose('rocket', 'violet')), { atOnce: look('rocket', 'violet') }],
  ['under a preset', stored('rocket', 'violet'), ICON.a, look('rocket', 'violet'), null, {}],
  ['core stopped', DRAWING, ICON.a, DRAWN, act('core stops', ({ w }) => w.coreOff()), {}],
])

export function registerLookWaitCases() {
  for (const [row, settings, word, args] of WAITING) {
    waitCase('MAIN-LOOK-WAIT-DT-01', row, 'started with ' + show(settings) + ': connected, the newer target gets nothing (the older one {icon: null} and both the quick access URL at once); the board\'s first word sends ' + show(args.appearance) + ' at once, once', async () => {
      const start = await started(settings)
      await Promise.all([sentArgs(start.old, start.from.old + 1, legacy(null), 'the older target on connect'), held(start, 'before the board spoke')])
      await start.w.set(word)
      await atOnce(start, args, 'the first word')
    })
  }

  for (const [row, settings, args] of PRESETS) {
    waitCase('MAIN-LOOK-WAIT-EP-01', row, 'started with ' + show(settings) + ' and no word from a board: sent on connect, before the wait\'s end; the board\'s null and the wait\'s end then send nothing', async () => {
      const start = await started(settings)
      await atOnce(start, args, 'on connect')
      await start.w.set(null)
      await notSent(start.office, start.from.office + 1, 'null, and the wait\'s end', FIRST_WORD_MS)
    })
  }

  for (const [row, settings, args, drawn] of [
    ['the drawing chosen', DRAWING, look('fishball', 'leaf'), look('drawing', 'leaf', geometry(ICON.a))],
    ['nothing saved', {}, look('fishball', 'magenta'), look('drawing', 'mint', geometry(ICON.a))],
  ]) {
    waitCase('MAIN-LOOK-WAIT-BVA-01', row, 'no board at all: a tools list and the time before ' + FIRST_WORD_MS + ' ms send nothing; then ' + show(args.appearance) + ' without a drawing, once and within ' + HARNESS.lateMs + ' ms; a board that speaks later updates it', async () => {
      const start = await started(settings)
      await relisted(start.office)
      await held(start, 'connected and listed again')
      await atEnd(start, args, 'the wait\'s end')
      await start.w.set(ICON.a)
      await sentArgs(start.office, start.from.office + 2, drawn, 'a late board')
    })
  }

  waitCase('MAIN-LOOK-WAIT-ST-01', 'saved during the wait', 'another colour for the drawing → still nothing; then Rocket · Violet → at once; a drawing and the wait\'s end → nothing more', async () => {
    const start = await started(DRAWING)
    await start.w.choose('drawing', 'coral')
    await held(start, 'the drawing in another colour')
    await start.w.choose('rocket', 'violet')
    await atOnce(start, look('rocket', 'violet'), 'a preset')
    await start.w.set(ICON.a)
    await notSent(start.office, start.from.office + 1, 'a drawing under the preset, and the wait\'s end', FIRST_WORD_MS)
  })

  for (const [row, settings, word, shown, act, after] of DETACHED) {
    waitCase('MAIN-LOOK-WAIT-DT-02', row, 'started with ' + show(settings) + ' and shown ' + show(shown.appearance) + ', then the board detaches (null): the older target gets {icon: null} at once, the newer one nothing' + (act ? '; ' + act.title : '') + ' → ' + (after.atOnce ? show(after.atOnce.appearance) + ' at once, and nothing at the wait\'s end' : after.atEnd ? show(after.atEnd.appearance) + ' ' + FIRST_WORD_MS + ' ms after the detach' : 'nothing, also after ' + FIRST_WORD_MS + ' ms'), async () => {
      const away = await detached(await spoken(settings, word, shown))
      if (act) { await act.run(away); inWait(away.deadline) }
      if (after.atOnce) await atOnce(away, after.atOnce, act.title)
      if (after.atEnd) await atEnd(away, after.atEnd, 'the wait\'s end')
      else await notSent(away.office, away.from.office + (after.atOnce ? 1 : 0), 'after the wait\'s end', FIRST_WORD_MS + HARNESS.lateMs)
    })
  }

  waitCase('MAIN-LOOK-WAIT-ST-02', 'detached twice', 'the board detaches, attaches with the same drawing and detaches again before the first wait\'s end: only the second wait\'s end sends the fish', async () => {
    const away = await detached(await spoken(DRAWING, ICON.a, DRAWN))
    await away.w.set(ICON.a)
    await held(away, 'the same drawing again')
    await atEnd(await detached(away), FISH, 'the second wait\'s end')
  })

  waitCase('MAIN-LOOK-WAIT-ST-03', 'stopped during the wait', 'core stopped during the wait and started again at once: the first wait\'s end sends nothing, only the second one\'s does; stopped again during a wait and left off → nothing at all, and the DSH still answers', async () => {
    const first = await started(DRAWING)
    const second = await started(DRAWING)
    assert.ok(second.deadline > first.deadline, 'core was not started anew')
    const between = first.office.identityAts().slice(first.from.office, second.from.office)
    if (between.length > 0) inWait(first.deadline, between[0])
    await sentArgs(second.office, first.from.office + 1, look('fishball', 'leaf'), 'the second wait\'s end')
    assert.ok(second.office.lastAt() >= second.deadline, 'sent ' + (second.deadline - second.office.lastAt()) + ' ms before the second wait\'s end')
    const { w, office, from, deadline } = await started(DRAWING)
    await w.coreOff()
    inWait(deadline)
    await notSent(office, from.office, 'core is off', FIRST_WORD_MS + HARNESS.lateMs)
    await w.coreOn()
  })
}
