/**
 * MAIN-LOOK rows: the main-session look a target DSH is told. A connector whose `embed-ui.identity.set` lists `appearance`
 * gets `{icon, appearance: {icon, color}}`; any other keeps getting `{icon}` (./offer.mjs). Requirements (F1-F8 of the
 * connected-look work, docs/project-icon.md "Main identity to core and the connector"):
 * - the resolved look, not the setting: the choice and look rules of the main-session appearance over core's saved settings
 *   and main's latest drawing; a preset colour by its key, a custom one as lowercase #rrggbb;
 * - the drawing's geometry (never its own colour) only while the look is the drawing; else `icon` null, or the board's
 *   versioned clear when that was its last word;
 * - sent on connect, on each tools list, on a saved change of appearance or brandStyle and on the board's changes, to every
 *   target; one accepted call per value and connection; calls to one target one after the other, always the latest value; a
 *   refused or failed one again on the next event only; a disconnect or a lost tool forgets what was accepted;
 * - which form a target gets follows its own latest tools list.
 * What is held back until the board has spoken: ./look-wait.mjs; here the board has always spoken, except under a preset.
 *
 * Every save goes through DSH's settings service to the running core row (world.mjs `save`, `choose`), as the settings card's.
 *
 * Techniques: DT (saved appearance × brandStyle × main's drawing → look; listed form × event → call), EP (icon and colour
 * names, hex texts, unusable stored values, answers accepted / refused / failed), BVA (hex of 2 | 3 | 4 | 5 | 6 | 7 | 8 digits),
 * ST (the drawing's life, connections, tool lists, calls in flight, a restart).
 * System level: a real Fishball DSH with core and fake target DSHs (world.mjs, ./wire.mjs).
 */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { corePatch } from '../support/core-world.mjs'
import { SEAM_TARGETS } from '../support/targets-oracle.mjs'
import { PATH, TARGET } from '../settings/constants.mjs'
import { set, unset } from '../settings/page.mjs'
import { CLEAR, DEEPSEEK, FIRST_WORD_MS, FIXTURE, HARNESS, ICON, LOOK, TOOL, geometry, legacy, look, stored } from './constants.mjs'
import { chosen, iconWorld, inWait, lookTarget, notSent, quiet, reconnected, relisted, sentArgs, target, untilCount, withinWait } from './world.mjs'
import { legacyTool, lookTool, nestedTool } from './wire.mjs'

const T = { timeout: HARNESS.boot + HARNESS.connectMs * 8 }
const show = (v) => JSON.stringify(v)
const redrawn = (icon, iconRevision) => ({ ...icon, iconRevision })

/** A world with core's `settings` saved and one connected target that shows the look, which already got `first`. */
async function lookWorld(settings, first, { drawing = null, ...options } = {}) {
  const w = await iconWorld({ settings, ...options })
  await w.set(drawing)
  const office = await lookTarget()
  const view = await w.connect(office)
  await sentArgs(office, 1, first, 'on connect')
  return { w, office, view }
}

// ---- the resolved look: one world for every row
let resolving
/** The shared world with nothing drawn. Each row first shows MARKER, which no row expects: a row that sends nothing fails. */
async function resolver() {
  const { w, office } = await (resolving ??= lookWorld({}, look('fishball', 'magenta')))
  await w.set(null)
  return { w, office }
}
const last = (t) => t.identityArgs().at(-1)
/** Waits until the last call has `args`. */
async function shows(t, args, why) {
  await until(() => isDeepStrictEqual(last(t), args), HARNESS.connectMs, HARNESS.pollMs)
  assert.deepEqual(last(t), args, why)
}
/** The same, and it stays the last call through a quiet interval. */
async function settledOn(t, args, why) {
  await shows(t, args, why)
  await quiet()
  assert.deepEqual(last(t), args, why + ', later')
  assert.deepEqual(t.problems(), [], why + ': calls outside the listed schema')
}
const MARKER = Object.freeze(['wrench', 'slate'])

/** A drawing core may hold but no drawer accepts (its tag is outside the whitelist). */
const UNDRAWABLE = Object.freeze({ ...ICON.a, drawnIcon: Object.freeze({ ...ICON.a.drawnIcon, shapes: Object.freeze([Object.freeze({ tag: 'image', attrs: Object.freeze({ href: 'https://x.example/', fill: 'none', stroke: 'none' }) })]) }) })
/** [row, saved settings, the board's last word, the call]. ICON.a is mint, ICON.b has no colour, ICON.c is violet. */
const RESOLVED = Object.freeze([
  ['nothing saved, no drawing', {}, null, look('fishball', 'magenta')],
  ['nothing saved, a mint drawing', {}, ICON.a, look('drawing', 'mint', geometry(ICON.a))],
  ['nothing saved, a colourless drawing', {}, ICON.b, look('drawing', 'magenta', geometry(ICON.b))],
  ['nothing saved, a cleared drawing', {}, CLEAR.value, look('fishball', 'magenta', CLEAR.payload)],
  ['brandStyle deepseek, no drawing', DEEPSEEK, null, look('fishball', LOOK.legacy.hex)],
  ['brandStyle deepseek, a mint drawing', DEEPSEEK, ICON.a, look('drawing', 'mint', geometry(ICON.a))],
  ['brandStyle deepseek, a colourless drawing', DEEPSEEK, ICON.b, look('drawing', LOOK.legacy.hex, geometry(ICON.b))],
  ['brandStyle fishball, no drawing', { brandStyle: 'fishball' }, null, look('fishball', 'magenta')],
  ['a preset, no drawing', stored('rocket', 'violet'), null, look('rocket', 'violet')],
  ['a preset, a drawing', stored('rocket', 'violet'), ICON.a, look('rocket', 'violet')],
  ['a preset, a cleared drawing', stored('rocket', 'violet'), CLEAR.value, look('rocket', 'violet', CLEAR.payload)],
  ['a preset over brandStyle deepseek and a drawing', { ...DEEPSEEK, ...stored('chat', 'slate') }, ICON.a, look('chat', 'slate')],
  ['the drawing, drawn', stored('drawing', 'leaf'), ICON.a, look('drawing', 'leaf', geometry(ICON.a))],
  ['the drawing, none', stored('drawing', 'leaf'), null, look('fishball', 'leaf')],
  ['the drawing, cleared', stored('drawing', 'leaf'), CLEAR.value, look('fishball', 'leaf', CLEAR.payload)],
  ['the drawing, none, custom colour', stored('drawing', '#0AF'), null, look('fishball', '#00aaff')],
  ['only a colour, a drawing', { appearance: { color: 'coral' } }, ICON.a, look('drawing', 'coral', geometry(ICON.a))],
  ['only an icon, a violet drawing', { appearance: { icon: 'chat' } }, ICON.c, look('chat', 'violet')],
  ['only an icon, brandStyle deepseek', { ...DEEPSEEK, appearance: { icon: 'chat' } }, null, look('chat', LOOK.legacy.hex)],
  ['unknown names, a mint drawing', stored('whale', 'red'), ICON.a, look('drawing', 'mint', geometry(ICON.a))],
  ['names in another case, no drawing', stored('Rocket', 'Blue'), null, look('fishball', 'magenta')],
  ['prototype names, no drawing', stored('constructor', '__proto__'), null, look('fishball', 'magenta')],
  ['a drawing no drawer accepts, chosen', stored('drawing', 'leaf'), UNDRAWABLE, look('fishball', 'leaf')],
])

/** [saved text, the colour sent]: a custom colour is its six lowercase digits, also when it equals a preset; other texts are none. */
const HEX = Object.freeze([
  ['#0AF', '#00aaff'], ['#000', '#000000'], ['#FFFFFF', '#ffffff'], ['#0891B2', '#0891b2'], ['#3974ED', '#3974ed'], ['#ec0a6e', '#ec0a6e'],
  ['#0a', 'magenta'], ['#0AFF', 'magenta'], ['#0AFFF', 'magenta'], ['#0AFFF00', 'magenta'], ['#0AFFF000', 'magenta'], ['0af', 'magenta'], [' #0af', 'magenta'], ['#ggg', 'magenta'], ['var(--x)', 'magenta'],
])

function registerResolvedCases() {
  for (const [row, settings, drawing, expected] of RESOLVED) {
    caseTest('MAIN-LOOK-DT-01', row, 'saved ' + show(settings) + ' → ' + show(expected.appearance) + ' with icon ' + (expected.icon === null ? 'null' : expected.icon.drawnIcon === null ? 'the versioned clear' : 'the drawing\'s geometry'), T, async () => {
      const { w, office } = await resolver()
      await w.choose(...MARKER)
      await shows(office, look(...MARKER), 'before the row')
      await w.saveOnly(settings)
      await w.set(drawing)
      await settledOn(office, expected, row)
    })
  }

  caseTest('MAIN-LOOK-EP-01', 'every preset', 'saving each of the 8 icons with one of the 8 preset colours sends one call each: {icon: null, appearance} with the colour\'s key, never its hex', T, async () => {
    const { w, office } = await resolver()
    await w.choose(...MARKER)
    await shows(office, look(...MARKER), 'before')
    let count = office.identityArgs().length
    for (const [at, color] of Object.keys(LOOK.colors).entries()) {
      await w.choose(LOOK.icons[at], color)
      await sentArgs(office, ++count, look(LOOK.icons[at], color), LOOK.icons[at] + ' · ' + color)
    }
  })

  caseTest('MAIN-LOOK-BVA-01', 'colour texts', 'saved hexes of 3 and 6 digits are sent as lowercase #rrggbb, also the hex of a preset (never its key); texts of 2, 4, 5, 7 or 8 digits, without #, with a space, or no hex are no colour (magenta): ' + HEX.map(([text]) => show(text)).join(', '), T, async () => {
    const { w, office } = await resolver()
    await w.save([unset(PATH.brand)])
    for (const [text, color] of HEX) {
      // Slate in between: two texts that resolve alike would otherwise send nothing.
      await w.choose('flask', 'slate')
      await shows(office, look('flask', 'slate'), 'before ' + show(text))
      const count = office.identityArgs().length
      await w.choose('flask', text)
      await sentArgs(office, count + 1, look('flask', color), show(text))
    }
  })
}

// ---- when it is sent
function registerEventCases() {
  caseTest('MAIN-LOOK-ST-01', 'saves', 'Rocket · Violet saved → sent once on connect, beside set_access_url {url} as before; an equal tools list → nothing; a save of Flag · Coral → once; saves of the name and the wake delay, a save DSH refuses, and the same choice again → nothing, also on the next tools list; #0AF → #00aaff once; #0af and #00AAFF (the same colour) → nothing; brandStyle under a saved colour → nothing; the appearance removed → brandStyle\'s look; brandStyle removed → fishball · magenta', T, async () => {
    const { w, office } = await lookWorld(stored('rocket', 'violet'), look('rocket', 'violet'), { quickAccessUrl: FIXTURE.quickAccessUrl })
    assert.ok(await until(() => office.accessArgs().length > 0, HARNESS.connectMs, HARNESS.pollMs), 'set_access_url was not sent')
    assert.deepEqual(office.accessArgs().at(-1), { [TOOL.accessArgument]: FIXTURE.quickAccessUrl }, 'set_access_url argument')
    await relisted(office)
    await notSent(office, 1, 'a tools list with the value accepted')
    await w.choose('flag', 'coral')
    await sentArgs(office, 2, look('flag', 'coral'), 'saved Flag · Coral')
    await w.save([set(PATH.name, 'Ada')])
    await w.save([set(PATH.wakeWindow, 3)])
    await notSent(office, 2, 'unrelated saves')
    const refused = await w.write([...chosen('book', 'mint'), set(['nowhere'], 1)])
    assert.equal(refused.ok, false, 'DSH took a save with an unknown field')
    await w.choose('flag', 'coral')
    await relisted(office)
    await notSent(office, 2, 'a refused save, the same choice, a tools list')
    await w.choose('flag', '#0AF')
    await sentArgs(office, 3, look('flag', '#00aaff'), 'saved #0AF')
    for (const text of ['#0af', '#00AAFF']) await w.choose('flag', text)
    await notSent(office, 3, 'the same colour in other words')
    await w.save([set(PATH.brand, LOOK.legacy.style)])
    await notSent(office, 3, 'brandStyle under a saved colour')
    await w.save([unset(PATH.appearance)])
    await sentArgs(office, 4, look('fishball', LOOK.legacy.hex), 'the appearance removed')
    await w.save([unset(PATH.brand)])
    await sentArgs(office, 5, look('fishball', 'magenta'), 'brandStyle removed')
  })

  caseTest('MAIN-LOOK-ST-02', 'the drawing chosen', 'the drawing · Leaf saved with no drawing → fishball · leaf on connect; A drawn late → its geometry without its colour; B → B; only B\'s own colour changes → nothing; a versioned clear → fishball · leaf with the clear, once; drawn again → the drawing returns; the board detaches (null) → after the wait fishball · leaf, icon null (./look-wait.mjs); the saved choice stays the drawing', T, async () => {
    const { w, office } = await lookWorld(stored('drawing', 'leaf'), look('fishball', 'leaf'))
    await w.set(ICON.a)
    await sentArgs(office, 2, look('drawing', 'leaf', geometry(ICON.a)), 'drawn after connect')
    await w.set(ICON.b)
    await sentArgs(office, 3, look('drawing', 'leaf', geometry(ICON.b)), 'drawn anew')
    await w.set({ ...ICON.b, iconColor: 'blue' })
    await notSent(office, 3, 'the drawing\'s own colour')
    await w.set(CLEAR.value)
    await sentArgs(office, 4, look('fishball', 'leaf', CLEAR.payload), 'cleared')
    await w.set(structuredClone(CLEAR.value))
    await notSent(office, 4, 'an equal clear')
    const back = redrawn(ICON.c, 6)
    await w.set(back)
    await sentArgs(office, 5, look('drawing', 'leaf', geometry(back)), 'drawn again')
    await w.set(null)
    await sentArgs(office, 6, look('fishball', 'leaf'), 'the board detached')
    assert.deepEqual((await w.saved()).appearance, stored('drawing', 'leaf').appearance, 'the saved choice')
  })

  caseTest('MAIN-LOOK-ST-03', 'a preset over drawings', 'Rocket · Violet with drawing A → icon null; B and C → nothing; a versioned clear → the preset with the clear, kept by the next saved preset; a drawing after it → icon null again; detached → nothing; the drawing then chosen and drawn → its geometry', T, async () => {
    const { w, office } = await lookWorld(stored('rocket', 'violet'), look('rocket', 'violet'), { drawing: ICON.a })
    for (const icon of [ICON.b, ICON.c]) await w.set(icon)
    await notSent(office, 1, 'redrawn under a preset')
    await w.set(CLEAR.value)
    await sentArgs(office, 2, look('rocket', 'violet', CLEAR.payload), 'cleared under a preset')
    await w.choose('flag', 'violet')
    await sentArgs(office, 3, look('flag', 'violet', CLEAR.payload), 'another preset after the clear')
    await w.set(redrawn(ICON.a, 6))
    await sentArgs(office, 4, look('flag', 'violet'), 'drawn after the clear')
    await w.set(null)
    await notSent(office, 4, 'detached under a preset')
    await w.choose('drawing', 'violet')
    await sentArgs(office, 5, look('fishball', 'violet'), 'the drawing chosen without one')
    await w.set(redrawn(ICON.b, 7))
    await sentArgs(office, 6, look('drawing', 'violet', geometry(redrawn(ICON.b, 7))), 'drawn')
  })

  caseTest('MAIN-LOOK-ST-04', 'saves during a call', 'a call to one target in flight, then four more saves: that target gets no second call until the first is answered, then the last value only; another target meanwhile gets every change in order. A value left and returned to during a call → no further call. A drawing among saves during a call → the last state only', T, async () => {
    const w = await iconWorld()
    await w.set(null)
    const office = await lookTarget()
    const lab = await lookTarget(FIXTURE.name.lab)
    for (const t of [office, lab]) { await w.connect(t); await sentArgs(t, 1, look('fishball', 'magenta'), 'on connect') }
    const saves = [['chat', 'coral'], ['folder', 'amber'], ['flag', '#0AF'], ['book', 'mint'], ['wrench', 'slate']]
    const wire = (icon, color) => look(icon, color === '#0AF' ? '#00aaff' : color)

    const first = office.hold()
    await w.choose(...saves[0])
    await untilCount(office.identityArgs, 2, 'the first save reaches the held target')
    for (const save of saves.slice(1)) await w.choose(...save)
    await settledOn(lab, wire(...saves.at(-1)), 'the other target')
    const order = lab.identityArgs().slice(1).map((args) => saves.findIndex((save) => show(wire(...save)) === show(args)))
    assert.deepEqual(order, [...new Set(order)].sort((a, b) => a - b), 'the other target did not get the saves in order: ' + show(lab.identityArgs()))
    await notSent(office, 2, 'while the first call is open')
    assert.deepEqual(office.identityArgs()[1], wire(...saves[0]), 'the held call')
    first.release()
    await sentArgs(office, 3, wire(...saves.at(-1)), 'after the first call was answered')

    const second = office.hold()
    await w.choose('rocket', 'blue')
    await untilCount(office.identityArgs, 4, 'Rocket · Blue reaches the held target')
    await w.choose('chat', 'blue')
    await w.choose('rocket', 'blue')
    second.release()
    await sentArgs(office, 4, look('rocket', 'blue'), 'left and returned to')

    const third = office.hold()
    await w.choose('drawing', 'leaf')
    await untilCount(office.identityArgs, 5, 'the drawing chosen')
    await w.set(ICON.a)
    await w.choose('drawing', 'coral')
    await w.set(ICON.b)
    third.release()
    await sentArgs(office, 6, look('drawing', 'coral', geometry(ICON.b)), 'saves and drawings')
    for (const t of [office, lab]) assert.equal(t.overlapped(), false, 'two calls to one target at once')
  })

  caseTest('MAIN-LOOK-ST-05', 'config file', 'an appearance the owner writes into the config file of the running DSH (Flag · Coral) is sent like a save', T, async () => {
    const { w, office } = await lookWorld({}, look('fishball', 'magenta'))
    await w.h.call('setCorePatch', { config: corePatch(stored('flag', 'coral'))[0].config })
    await settledOn(office, look('flag', 'coral'), 'after the edit')
  })

  caseTest('MAIN-LOOK-EP-02', 'the parent', 'a hosted Fishball tells its parent DSH as well as an added one: on connect, on a save and on a drawing, once each', T, async () => {
    const parent = await lookTarget()
    const w = await iconWorld({ parent: { target: parent, secret: parent.fake.addEntry().secret }, settings: stored('drawing', 'leaf') })
    await w.set(null)
    await w.until(TARGET.parentId, (v) => v.state === SEAM_TARGETS.state.connected, 'the parent connected')
    const lab = await lookTarget(FIXTURE.name.lab)
    await w.connect(lab)
    const both = async (count, args, why) => { for (const [name, t] of [['parent', parent], ['added', lab]]) await sentArgs(t, count, args, why + ', ' + name) }
    await both(1, look('fishball', 'leaf'), 'on connect')
    await w.choose('drawing', 'blue')
    await both(2, look('fishball', 'blue'), 'saved')
    await w.set(ICON.c)
    await both(3, look('drawing', 'blue', geometry(ICON.c)), 'drawn')
  })
}

// ---- refusals, connections, a restart
function registerConnectionCases() {
  // The board's first word after a start, or the end of the wait for it, is one event for every target (lead, 2026-12-23).
  // Which of the two comes next is known only while the wait lasts, so a start that outlasted it is made anew.
  for (const [kind, label, event, happens] of [
    ['refuse', 'refused', 'the end of the wait for a board', async (w, at, deadline) => inWait(deadline, at)],
    ['fail', 'failed', 'the board\'s first word (null)', async (w, at, deadline) => { await w.set(null); if (at < deadline) inWait(deadline) }],
  ]) {
    caseTest('MAIN-LOOK-DT-02', label, 'a call ' + label + ' on connect is made once more at ' + event + ', then not by itself (' + HARNESS.noTimerMs / 1000 + ' s); the next tools list repeats it; a ' + label + ' save followed by another save → the new value; a ' + label + ' save followed by a drawing event → sent again; ' + label + ' with a newer save waiting → the newer one; once accepted, a tools list sends nothing', T, async () => {
      const w = await iconWorld({ settings: stored('rocket', 'violet') })
      const office = await lookTarget()
      await w.connect(office)
      await untilCount(office.identityArgs, 1, 'on the first connect')
      const from = await withinWait(async () => {
        await w.coreOff()
        const before = office.identityArgs().length
        office[kind]()
        await w.coreOn()
        await untilCount(office.identityArgs, before + 1, 'on connect, ' + label)
        await happens(w, office.identityAts()[before], await w.providedAt() + FIRST_WORD_MS)
        return before
      })
      await sentArgs(office, from + 2, look('rocket', 'violet'), event)
      assert.deepEqual(office.identityArgs()[from], look('rocket', 'violet'), 'on connect')
      await notSent(office, from + 2, 'no event', HARNESS.noTimerMs)
      office.accept()
      await relisted(office)
      await sentArgs(office, from + 3, look('rocket', 'violet'), 'the next tools list')

      office[kind]()
      await w.choose('flag', 'coral')
      await sentArgs(office, from + 4, look('flag', 'coral'), 'a save, ' + label)
      office.accept()
      await w.choose('book', 'coral')
      await sentArgs(office, from + 5, look('book', 'coral'), 'the next save')

      office[kind]()
      await w.choose('flask', 'mint')
      await sentArgs(office, from + 6, look('flask', 'mint'), 'another save, ' + label)
      office.accept()
      await w.set(ICON.a)
      await sentArgs(office, from + 7, look('flask', 'mint'), 'the next drawing event')

      office[kind]()
      const held = office.hold()
      await w.choose('chat', 'amber')
      await untilCount(office.identityArgs, from + 8, 'the save in flight')
      office.accept()
      await w.choose('folder', 'amber')
      held.release()
      await sentArgs(office, from + 9, look('folder', 'amber'), 'the save that waited')
      await relisted(office)
      await notSent(office, from + 9, 'a tools list after acceptance')
    })
  }

  caseTest('MAIN-LOOK-ST-06', 'reconnect', 'a reconnect sends the unchanged value again; a call still in flight when the connection is lost does not count for the next one: the value is sent again; a tools list then sends nothing', T, async () => {
    const { w, office, view } = await lookWorld(stored('rocket', 'violet'), look('rocket', 'violet'))
    await reconnected(w, office, view.targetId)
    await sentArgs(office, 2, look('rocket', 'violet'), 'after a reconnect')
    const held = office.hold()
    await w.choose('flag', 'coral')
    await untilCount(office.identityArgs, 3, 'the save in flight')
    await reconnected(w, office, view.targetId)
    held.release()
    await sentArgs(office, 4, look('flag', 'coral'), 'the value of the lost connection')
    await relisted(office)
    await notSent(office, 4, 'a tools list on the new connection')
  })

  caseTest('MAIN-LOOK-ST-07', 'edits while offline', 'saves and drawings while the target is unreachable → only the last state, once, when it is back', T, async () => {
    const { w, office, view } = await lookWorld(stored('rocket', 'violet'), look('rocket', 'violet'))
    await office.fake.drop()
    await w.until(view.targetId, (v) => v.state !== SEAM_TARGETS.state.connected, 'offline')
    await w.choose('flag', 'coral')
    await w.set(ICON.a)
    await w.choose('drawing', '#0AF')
    await w.set(ICON.b)
    await office.fake.restore()
    await w.until(view.targetId, (v) => v.state === SEAM_TARGETS.state.connected, 'connected again')
    await sentArgs(office, 2, look('drawing', '#00aaff', geometry(ICON.b)), 'back online')
  })

  caseTest('MAIN-LOOK-ST-08', 'restart', 'the drawing · #0AF shown with a board that hands the drawing over as it attaches and detaches as the DSH stops: stopping sends nothing; started again on the same home → the drawing · #00aaff once, never the fish', T, async () => {
    const w = await iconWorld({ board: ICON.a })
    const office = await lookTarget()
    await w.connect(office)
    await sentArgs(office, 1, look('drawing', 'mint', geometry(ICON.a)), 'on connect')
    await w.choose('drawing', '#0AF')
    const shown = look('drawing', '#00aaff', geometry(ICON.a))
    await sentArgs(office, 2, shown, 'saved')
    await w.h.stop()
    await notSent(office, 2, 'stopping')
    await iconWorld({ home: w.home, board: ICON.a })
    await sentArgs(office, 3, shown, 'after the restart')
  })
}

// ---- which form a target gets
function registerNegotiationCases() {
  caseTest('MAIN-LOOK-DT-03', 'two targets, old and new', 'each gets its own form, and a save alone sends the old one nothing: Rocket · Blue saved with drawing A → old {icon: A with its colour}, new the preset; a save → new only; the drawing chosen → new only; B → both; a clear → both; brandStyle → neither; none → both', T, async () => {
    const { w, office } = await lookWorld(stored('rocket', 'blue'), look('rocket', 'blue'), { drawing: ICON.a })
    const old = await target(FIXTURE.name.lab)
    await w.connect(old)
    await sentArgs(old, 1, legacy(ICON.a), 'the old one on connect')
    /** [step, act, the old one's call or null, the new one's or null]. */
    const steps = [
      ['a save', () => w.choose('flag', '#3974ED'), null, look('flag', '#3974ed')],
      ['the drawing chosen', () => w.choose('drawing', 'leaf'), null, look('drawing', 'leaf', geometry(ICON.a))],
      ['drawn anew', () => w.set(ICON.b), legacy(ICON.b), look('drawing', 'leaf', geometry(ICON.b))],
      ['cleared', () => w.set(CLEAR.value), legacy(CLEAR.value), look('fishball', 'leaf', CLEAR.payload)],
      ['brandStyle', () => w.save([set(PATH.brand, LOOK.legacy.style)]), null, null],
      ['none', () => w.set(null), legacy(null), look('fishball', 'leaf')],
      ['the appearance removed', () => w.save([unset(PATH.appearance)]), null, look('fishball', LOOK.legacy.hex)],
    ]
    const counts = new Map([[old, 1], [office, 1]])
    for (const [step, act, forOld, forNew] of steps) {
      await act()
      for (const [t, name, args] of [[old, 'old', forOld], [office, 'new', forNew]]) {
        if (args === null) await notSent(t, counts.get(t), step + ', ' + name)
        else { counts.set(t, counts.get(t) + 1); await sentArgs(t, counts.get(t), args, step + ', ' + name) }
      }
    }
  })

  caseTest('MAIN-LOOK-EP-03', 'appearance named elsewhere', 'a connector whose schema names appearance only inside `icon` and in a description has no such argument: it gets {icon} alone, and a save sends it nothing', T, async () => {
    const w = await iconWorld({ settings: stored('rocket', 'violet') })
    await w.set(ICON.a)
    const office = await lookTarget(FIXTURE.name.office, nestedTool)
    await w.connect(office)
    await sentArgs(office, 1, legacy(ICON.a), 'on connect')
    await w.choose('flag', 'coral')
    await notSent(office, 1, 'a save')
  })

  /** The connector announces that it now lists `tool`; core has listed it when this resolves. */
  const relistedWith = async (t, tool) => { t.list(tool); await relisted(t) }

  caseTest('MAIN-LOOK-ST-09', 'tool lists', 'old → new: the look at once; the same list again → nothing; new → old: {icon} with the drawing\'s colour at once; the tool gone → no call, whatever is saved or drawn; back → the current look; gone and back unchanged → sent again', T, async () => {
    const w = await iconWorld({ settings: stored('rocket', 'blue') })
    await w.set(ICON.a)
    const office = await target(FIXTURE.name.office)
    await w.connect(office)
    await sentArgs(office, 1, legacy(ICON.a), 'on connect, old')
    await relistedWith(office, lookTool)
    await sentArgs(office, 2, look('rocket', 'blue'), 'appearance added')
    await relistedWith(office, lookTool)
    await notSent(office, 2, 'the same list')
    await relistedWith(office, legacyTool)
    await sentArgs(office, 3, legacy(ICON.a), 'appearance removed')
    await relistedWith(office, null)
    await w.choose('flag', 'coral')
    await w.set(ICON.b)
    await notSent(office, 3, 'without the tool')
    await relistedWith(office, lookTool)
    await sentArgs(office, 4, look('flag', 'coral'), 'the tool is back')
    await relistedWith(office, null)
    await relistedWith(office, lookTool)
    await sentArgs(office, 5, look('flag', 'coral'), 'gone and back')
  })

  /** [row, the tool listed first, then the lists announced during the call, the held call's arguments, the call after its answer]. */
  const IN_FLIGHT = [
    ['appearance added', legacyTool, [lookTool], legacy(ICON.b), look('flag', 'coral')],
    ['appearance removed', lookTool, [legacyTool], look('flag', 'coral'), legacy(ICON.b)],
    ['the tool gone', lookTool, [null], look('flag', 'coral'), null],
    ['the tool gone and back', lookTool, [null, lookTool], look('flag', 'coral'), look('flag', 'coral')],
  ]
  for (const [row, before, lists, open, after] of IN_FLIGHT) {
    caseTest('MAIN-LOOK-ST-10', row, 'during a call in flight the connector\'s list changes (' + row + '): once the call is answered ' + (after === null ? 'nothing more is sent; when the tool is listed again the value is sent again' : 'the form of the latest list is sent, once'), T, async () => {
      const w = await iconWorld({ settings: stored('rocket', 'violet') })
      const office = await lookTarget(FIXTURE.name.office, before)
      await w.connect(office)
      await untilCount(office.identityArgs, 1, 'on connect')
      await quiet()
      const held = office.hold()
      // The old form follows the board only, the new one here the saved choice only: each has one change to send.
      await (before === legacyTool ? w.set(ICON.b) : w.choose('flag', 'coral'))
      await untilCount(office.identityArgs, 2, 'the call in flight')
      assert.deepEqual(office.identityArgs()[1], open, 'the call in flight')
      await (before === legacyTool ? w.choose('flag', 'coral') : w.set(ICON.b))
      for (const tool of lists) await relistedWith(office, tool)
      held.release()
      if (after !== null) { await sentArgs(office, 3, after, 'after the call was answered'); return }
      await notSent(office, 2, 'the tool is gone')
      await relistedWith(office, lookTool)
      await sentArgs(office, 3, open, 'the tool is back')
    })
  }
}

export function registerLookCases() {
  registerResolvedCases()
  registerEventCases()
  registerConnectionCases()
  registerNegotiationCases()
}
