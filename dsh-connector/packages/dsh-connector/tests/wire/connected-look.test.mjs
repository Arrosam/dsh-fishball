/**
 * The connected look over a REAL DSH (docs/design/connected-look; lead, 2026-12-23; the requirement is restated in
 * ../ui/appearance.test.mjs). Nothing is doubled between the caller and what the browser reads: a DSH process of the
 * version under test with the shipped bundle (the connector and embed-UI rows of its own cordis.patch.yml), token
 * entries made on the owner's route, the stock MCP client over HTTP and OAuth, the real tools/list and tools/call of
 * embed-ui.identity.set, and the owner's state route and event stream.
 * | Row | Technique | Expected |
 * |---|---|---|
 * | LOOK-WIRE-UC-01 | UC | the listing a Fishball detects the capability from: closed, icon required, appearance an optional object |
 * | LOOK-WIRE-ST-01 | ST | preset → custom hex → drawing → recoloured → cleared → redrawn → an older Fishball's {icon} → null: state route and stream agree, one frame each, none for a no-op |
 * | LOOK-WIRE-EP-01 | EP | every malformed look, payload mismatch, non-object, unknown argument and stale call: an error result with its code, nothing changed, no frame |
 * | LOOK-WIRE-EP-02 | EP | no value of another type is converted before it is checked |
 * | LOOK-WIRE-BVA-01 | BVA | the largest drawing the whitelist allows travels with a look |
 * | LOOK-WIRE-ST-02 | ST | two principals, one renamed to the other's freed name: each its own look; offline and a disabled entry keep it; deleting the entry drops it at once, and a new pairing of the same client starts without a revision floor |
 * | LOOK-WIRE-ST-03 | ST | one Fishball on two DSHs: independent; restarting one empties it alone and admits an older revision |
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { call, connect, okCall, saveTokens } from 'dsh-connector-test-helpers/connector-world/steps'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { sleep } from 'dsh-connector-test-helpers/wait'
import { stream } from '../interactions/multi-agent-cases.mjs'
import { agent, entryOf, eventually, setEnabled, snapshot, tokensOf } from '../sidebar/steps.mjs'
import { K1 } from '../sidebar/constants.mjs'
import { INVALID_COLOR_VALUES, INVALID_ICON_KEYS, INVALID_SHAPES, LOOK, MISMATCHES, NOT_OBJECTS, drawingAt, drawn, lookOf, preset, uncoercedDrawings, uncoercedLooks } from '../ui/appearance-support.mjs'
import { WAIT } from '../ui/constants.mjs'
import { ICON, VALID_ICONS, clearOf, iconOf, json, pathWith } from '../ui/icon-support.mjs'

const SCENARIO = Object.freeze({ one: 'look-one', other: 'look-other' })
const R = ICON.clearing
const PER_CLIENT = 40
const OTHER = pathWith({ d: ICON.other })
const send = (a, args) => call(a.client, LOOK.publicTool, args)
const stateOf = async (w) => { const { icons, appearances } = await snapshot(w); return { icons, appearances } }
/** The snapshot's two maps for [agent, look | null, icon | null] rows. */
const mapsOf = (rows) => ({
  icons: Object.fromEntries(rows.filter(([, , icon]) => icon).map(([a, , icon]) => [a.key, icon])),
  appearances: Object.fromEntries(rows.filter(([, look]) => look).map(([a, look]) => [a.key, look])),
})
const pick = ({ icons, appearances }) => ({ icons, appearances })

/** Runs `act` and returns the stream frames it caused, after a quiet moment (`wait` for the last one when one is due). */
async function framesOf(s, act, due) {
  const before = s.all().length
  await act()
  if (due) assert.ok(await eventually(() => s.all().length > before), 'no stream frame')
  await sleep(WAIT.quietMs)
  return s.all().slice(before)
}
/** One accepted call: exactly `frames` frames, both maps right in the frame and on the state route. */
async function accepts(w, s, a, args, want, what, frames = 1) {
  const seen = await framesOf(s, async () => { const answer = await send(a, args); assert.equal(answer.ok, true, what + ': ' + json(answer)) }, frames > 0)
  assert.deepEqual(seen.map(pick), Array.from({ length: frames }, () => mapsOf(want)), what + ': the stream')
  assert.deepEqual(await stateOf(w), mapsOf(want), what + ': the state route')
}
/** Refused calls ([label, arguments]) with one of `codes`: nothing changes, no frame. */
async function refuses(w, s, a, list, codes) {
  const before = await stateOf(w)
  const seen = await framesOf(s, async () => {
    for (const [label, args] of list) {
      const answer = await send(a, args)
      assert.equal(answer.ok, false, label + ' was accepted: ' + json(args))
      assert.ok(codes.includes(answer.code), label + ': ' + json(answer))
    }
  }, false)
  assert.deepEqual(seen, [], 'a refused call published')
  assert.deepEqual(await stateOf(w), before, 'a refused call changed the state')
}
/** The scenario's DSH with no token entry, so with no look either (every principal of an earlier row unpaired). */
async function emptyWorld(sdk, name = SCENARIO.one) {
  const w = await scenario(sdk, name)
  assert.equal((await saveTokens(w, [])).ok, true)
  assert.ok(await eventually(async () => json(await stateOf(w)) === json(mapsOf([]))), 'an unpaired principal kept its look: ' + json(await stateOf(w)))
  return w
}

forEachVersion((sdk) => {
  row(sdk, 'LOOK-WIRE-UC-01', 'listing', 'tools/list of a paired client lists ' + LOOK.publicTool + ' with a closed input schema: icon required, appearance optional and an object (never null)', async (t) => {
    const w = await emptyWorld(sdk)
    const { client } = await agent(t, w)
    const { tools } = await client.listTools()
    const listed = tools.filter((tool) => tool.name === LOOK.publicTool)
    assert.equal(listed.length, 1, json(tools.map((tool) => tool.name)))
    const { inputSchema } = listed[0]
    assert.equal(inputSchema.type, 'object')
    assert.equal(inputSchema.additionalProperties, false, 'the input is not closed')
    assert.deepEqual(Object.keys(inputSchema.properties).sort(), ['appearance', 'icon'])
    assert.deepEqual(inputSchema.required, ['icon'])
    assert.equal(inputSchema.properties.appearance.type, 'object', json(inputSchema.properties.appearance))
  })

  row(sdk, 'LOOK-WIRE-ST-01', 'one Fishball', 'rocket violet → again (no frame) → #0891B2 kept lowercase → a drawing → recoloured at its revision → fishball with the versioned clear → redrawn → {icon} of an older Fishball at the same revision → {icon: null}', async (t) => {
    const w = await emptyWorld(sdk)
    const a = await agent(t, w, { listen: true })
    const s = await stream(t, w)
    assert.ok(await eventually(() => s.all().length > 0), 'no first frame')
    await sleep(WAIT.quietMs)
    const first = drawn('violet', R.a), redrawn = drawn(LOOK.black, R.b, OTHER), older = iconOf({ revision: R.b }, OTHER)
    for (const [what, args, look, icon, frames] of [
      ['a preset', preset('rocket', 'violet'), lookOf('rocket', 'violet'), null],
      ['the same preset', preset('rocket', 'violet'), lookOf('rocket', 'violet'), null, 0],
      ['a custom hex', preset('rocket', '#0891B2'), lookOf('rocket', LOOK.custom), null],
      ['a drawing', first, first.appearance, first.icon],
      ['recoloured, equal revision', drawn('coral', R.a), lookOf(LOOK.drawing, 'coral'), first.icon],
      ['cleared on the board', preset('fishball', 'coral', R.clear), lookOf('fishball', 'coral'), null],
      ['another colour with the same clear', preset('fishball', 'mint', R.clear), lookOf('fishball', 'mint'), null],
      ['redrawn', redrawn, redrawn.appearance, redrawn.icon],
      ['an older Fishball, equal revision', { icon: older }, null, older],
      ['an older Fishball again', { icon: older }, null, older, 0],
      ['an older Fishball clears', { icon: null }, null, null],
    ]) await accepts(w, s, a, args, [[a, look, icon]], what, frames)
  })

  row(sdk, 'LOOK-WIRE-EP-01', 'malformed and stale', 'over a cached drawing look: unknown icons and colours, wrong shapes and payloads, non-object looks, unknown arguments and stale calls each answer an error with their code; nothing changes', async (t) => {
    const w = await emptyWorld(sdk)
    const a = await agent(t, w, { listen: true })
    assert.equal((await send(a, drawn('coral', R.a))).ok, true)
    const s = await stream(t, w)
    assert.ok(await eventually(() => s.all().length > 0), 'no first frame')
    await sleep(WAIT.quietMs)
    await refuses(w, s, a, [
      ...INVALID_ICON_KEYS.map(([label, icon]) => ['icon ' + label, { icon: null, appearance: lookOf(icon, 'violet') }]),
      ...INVALID_COLOR_VALUES.map(([label, color]) => ['color ' + label, preset('rocket', color)]),
      ...INVALID_SHAPES.map(([label, appearance]) => [label, { icon: null, appearance }]),
      ...MISMATCHES,
    ], [LOOK.invalid])
    await refuses(w, s, a, [
      ...NOT_OBJECTS.map(([label, appearance]) => ['appearance ' + label, { icon: null, appearance }]),
      ['another argument', { ...preset('rocket', 'violet'), principalKey: a.key }],
      ['no icon', { appearance: lookOf('rocket', 'violet') }],
    ], [LOOK.invalid, ICON.code.invalidArguments])
    await refuses(w, s, a, [
      ['an invalid drawing', { icon: { ...drawingAt(R.b), revision: 0 }, appearance: lookOf(LOOK.drawing, 'coral') }],
      ['a script in a drawing', { icon: drawingAt(R.b, { shapes: [{ tag: 'script', attrs: ICON.paint }] }), appearance: lookOf(LOOK.drawing, 'coral') }],
    ], [ICON.code.invalid])
    await refuses(w, s, a, [
      ['an older drawing', drawn('mint', R.below)],
      ['a clear at the drawing\'s revision', preset('rocket', 'mint', R.a)],
      ['an older Fishball\'s older drawing', { icon: iconOf({ revision: R.below }) }],
    ], [ICON.code.stale])
  })

  row(sdk, 'LOOK-WIRE-EP-02', 'nothing coerced', 'over a cached drawing look: every checked value sent as another type that converts to a valid one, in a look\'s icon and colour, its drawing, and an older Fishball\'s drawing, is refused with its code; nothing changes', async (t) => {
    const w = await emptyWorld(sdk)
    const s = await stream(t, w)
    const drawings = uncoercedDrawings(R.b)
    for (const [code, list] of [[LOOK.invalid, uncoercedLooks()], [ICON.code.invalid, drawings], [ICON.code.invalid, drawings.map(([label, { icon }]) => ['an older Fishball\'s ' + label, { icon }])]]) {
      // A Fishball of its own per batch: one client's requests are limited per minute.
      for (let from = 0; from < list.length; from += PER_CLIENT) {
        const a = await agent(t, w, { listen: true })
        assert.equal((await send(a, drawn('coral', R.a))).ok, true)
        await sleep(WAIT.quietMs)
        await refuses(w, s, a, list.slice(from, from + PER_CLIENT), [code])
      }
    }
  })

  row(sdk, 'LOOK-WIRE-BVA-01', 'largest drawings', 'each upper-bound drawing of the whitelist (64 shapes, 512 points, a value of 16384 characters, the largest side and revision) travels with a look unchanged', async (t) => {
    const w = await emptyWorld(sdk)
    const largest = VALID_ICONS.filter(([label]) => label.includes('upper bound'))
    assert.ok(largest.length > 0, 'harness: no upper bound drawing')
    for (const [label, icon] of largest) {
      const a = await agent(t, w)
      const args = { icon: { ...icon, iconColor: null }, appearance: lookOf(LOOK.drawing, LOOK.white) }
      assert.equal((await send(a, args)).ok, true, label)
      const now = await stateOf(w)
      assert.deepEqual([now.icons[a.key], now.appearances[a.key]], [args.icon, args.appearance], label)
    }
  })

  row(sdk, 'LOOK-WIRE-ST-02', 'two Fishballs', 'A draws and B picks a preset → B\'s stale and older-Fishball calls leave A → A goes offline and its entry is disabled: kept → A\'s entry deleted: look and drawing gone, B kept → B takes A\'s name: still B\'s look → A\'s client pairs a new entry: no look, and an older revision is admitted', async (t) => {
    const w = await emptyWorld(sdk)
    const names = Object.freeze({ a: 'Look A', b: 'Look B' })
    const [a, b] = [await agent(t, w, { listen: true, name: names.a }), await agent(t, w, { listen: true, name: names.b })]
    assert.notEqual(a.key, b.key)
    const drawing = drawn('violet', R.b), look = lookOf('flask', LOOK.white)
    assert.equal((await send(a, drawing)).ok, true)
    assert.equal((await send(b, { icon: null })).ok, true)
    assert.equal((await send(b, preset('flask', LOOK.white, R.a))).ok, true)
    assert.equal((await send(b, drawn('mint', R.a))).code, ICON.code.stale)
    const both = mapsOf([[a, drawing.appearance, drawing.icon], [b, look, null]])
    assert.deepEqual(await stateOf(w), both)
    await a.client.close()
    assert.ok(await eventually(async () => (await entryOf(w, a.entryKey))?.connected === false), 'harness: A did not go offline')
    assert.deepEqual(await stateOf(w), both, 'offline')
    await setEnabled(w, a.entryKey, false)
    assert.ok(await eventually(async () => (await entryOf(w, a.entryKey))?.enabled === false), 'harness: A was not disabled')
    assert.deepEqual(await stateOf(w), both, 'disabled')
    const s = await stream(t, w)
    assert.equal((await saveTokens(w, (await tokensOf(w)).filter((item) => item.key !== a.entryKey))).ok, true)
    const alone = mapsOf([[b, look, null]])
    assert.ok(await eventually(async () => json(await stateOf(w)) === json(alone)), 'deleted: ' + json(await stateOf(w)))
    await s.seen((frame) => json(pick(frame)) === json(alone), 'A\'s look gone')
    await okCall(b.client, K1.TOOL.setName, { name: names.a })
    assert.deepEqual(await stateOf(w), alone, 'renamed to A\'s name')
    const again = await agent(t, w, { id: a.id, name: names.b })
    assert.deepEqual(await stateOf(w), alone, 'a new pairing inherits nothing')
    const older = drawn('coral', R.a)
    assert.equal((await send(again, older)).ok, true, 'the deleted pairing left its revision floor')
    assert.deepEqual(await stateOf(w), mapsOf([[b, look, null], [again, older.appearance, older.icon]]))
  })

  row(sdk, 'LOOK-WIRE-ST-03', 'two DSHs and a restart', 'one Fishball (one client id) sends a drawing to two DSHs and then a preset to the second only: each states its own; the second restarts: empty, the first unchanged; reconnected, the second admits an older drawing', async (t) => {
    const [one, other] = [await emptyWorld(sdk), await emptyWorld(sdk, SCENARIO.other)]
    const a = await agent(t, one)
    const b = await agent(t, other, { id: a.id })
    const drawing = drawn('leaf', R.b)
    for (const link of [a, b]) assert.equal((await send(link, drawing)).ok, true)
    assert.equal((await send(b, preset('wrench', 'slate', R.b + 1))).ok, true)
    const first = mapsOf([[a, drawing.appearance, drawing.icon]])
    assert.deepEqual(await stateOf(one), first)
    assert.deepEqual(await stateOf(other), mapsOf([[b, lookOf('wrench', 'slate'), null]]))
    await b.client.close()
    await other.restart()
    assert.deepEqual(await stateOf(other), mapsOf([]), 'after the restart')
    assert.deepEqual(await stateOf(one), first, 'the first DSH')
    const back = { ...b, client: await connect(t, other, b) }
    const older = drawn('leaf', R.a)
    assert.equal((await send(back, older)).ok, true, 'a revision floor outlived the restart')
    assert.deepEqual(await stateOf(other), mapsOf([[b, older.appearance, older.icon]]))
    assert.equal((await send(back, { icon: clearOf(R.clear) })).ok, true)
    assert.deepEqual([await stateOf(other), await stateOf(one)], [mapsOf([]), first])
  })
})
