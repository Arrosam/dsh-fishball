/**
 * PROJECT-ICON, the connector's half (task t_c2c8b057; amenities/taskboard/docs/project-icon.md "Main identity to core
 * and the connector"; host-services/ui.d.ts UiSnapshot.icons, UiIcon and hosted.key). Written from the requirements
 * relayed by the lead (2026-12-20), not from src/ui:
 * - embed-UI contributes `identity.set` (public name embed-ui.identity.set), closed input {icon} (plus, since 2026-12-23,
 *   the optional appearance of appearance.test.mjs; these rows are the calls without it), icon an object or null;
 *   execute(args, call) stores per call.principal.key. A valid icon is {drawnIcon: {viewBox: [x, y, s, s] (square, side
 *   1..512), shapes: 1..64 of {tag ∈ path|circle|rect|line|polyline|polygon, attrs: the tag's geometry + fill and stroke
 *   (currentColor|none, both required) + optional stroke-width, stroke-linecap, stroke-linejoin, fill-rule; values of
 *   digits, +-.eE, space and comma (+ the path letters for d) or the keyword sets}}, iconColor ∈ blue|amber|violet|mint|null,
 *   revision a positive safe integer}; anything else is refused `invalid-icon`, nothing stored, nothing published;
 * - in memory per principal key, each principal independent; a lower revision is refused `stale` (unchanged); an equal
 *   one answers ok and publishes nothing; a higher one replaces and publishes; null clears; a disconnect or the end of
 *   the contribution keeps it; the snapshot carries icons {[principalKey]: {drawnIcon, iconColor, revision}} and the
 *   event stream sends a frame only on a change;
 * - transfer bounds (docs/project-icon.md "Transfer bounds"): each value ≤ 16384 characters; path segments (command
 *   letters) plus polyline/polygon points ≤ 512 over the whole drawing; r width height rx ry stroke-width non-negative;
 * - clearing (docs/project-icon.md "Clearing (versioned)", lead 2026-12-20, audit M2): the icon may also be a versioned
 *   clear {drawnIcon: null, iconColor: null, revision} (iconColor exactly null, revision a safe integer ≥ 1, else
 *   invalid-icon). Per principal: never set → any revision admitted; icon at r → a drawing below r stale, at r a no-op,
 *   above r replaces; a versioned clear c ≤ r is stale, c > r removes the icon and afterwards admits only drawings above c
 *   (a replay of the cleared icon is stale), the same clear again is a no-op, an older clear stale; an unversioned null at
 *   r removes the icon but keeps r admissible (restart recovery), below r stale;
 * - the snapshot's hosted entry states `key`, its paired principal's key, null while unpaired.
 *
 * Techniques: EP and BVA over the icon (ICON-EP-02 valid classes and boundaries, ICON-EP-03 invalid classes); a decision
 * table over the call's revision against the stored one (ICON-DT-01) and over a versioned clear against the stored
 * state (ICON-DT-03); BVA of the drawing-wide segment/point cap and non-negative lengths (ICON-BVA-01); state transitions of one principal's icon with
 * the stream watched (ICON-ST-01), of clearing (ICON-ST-04), of two principals (ICON-ST-02) and across disconnect / contribution end (ICON-ST-03);
 * a decision table of hosted.key (ICON-DT-02); the same tool through the real contribution service (ICON-UC-01).
 * Levels: unit over FakeHandover with a capturing register (cases.mjs `unit`), integration in contribWorld (world.mjs).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { unit, jsonAnswer } from './cases.mjs'
import { FIXTURE, K2, SURFACE, WAIT } from './constants.mjs'
import { row as principalRow } from './fakes.mjs'
import { HOSTED_NAME, pairNamed, quickAccessOf } from './hosted-name-cases.mjs'
import { ICON, INVALID_ICONS, VALID_ICONS, callBy, clearOf, coercible, iconOf, iconsOf, json, noFrame, oneFrame, pathWith, shapeOf, side, stored, streamed, uncoerced, uncoercedColors } from './icon-support.mjs'
import { contribWorld } from './world.mjs'

const T = { timeout: WAIT.testMs }
const TR = { timeout: WAIT.routeTestMs }
const row = (sdk, id, part, title, fn, options = T) => test(caseName(sdk, id, part, title), options, fn)
const { p: P, q: Q } = FIXTURE

/** identity.set({icon}) by `principal` in the unit world. */
const setIcon = (w, principal, icon) => w.tools.byName(ICON.tool).execute({ icon }, callBy(principal))
async function accepted(w, principal, icon) {
  const result = await setIcon(w, principal, icon)
  assert.equal(result?.ok, true, 'refused: ' + json(result))
  return result
}
/** A refusal with `code`, the snapshot unchanged. */
async function refused(w, principal, icon, code) {
  const before = w.snapshot()
  const result = await setIcon(w, principal, icon)
  assert.equal(result?.ok, false, 'not refused: ' + json(result))
  assert.equal(result.code, code)
  assert.deepEqual(w.snapshot(), before, 'a refused identity.set changed the snapshot')
}

export function registerIconCases(sdk) {
  row(sdk, 'ICON-EP-01', 'surface', 'identity.set is contributed beside notify and attention.*: a valid K2 tool, closed input {icon, appearance?} with only icon required; the first snapshot has icons {}', async (t) => {
    const w = await unit(t, sdk)
    const def = w.tools.byName(ICON.tool)
    assert.ok(def, 'identity.set is not contributed: ' + json(w.tools.defs.map((d) => d.name)))
    K2.defineTool(def)
    assert.equal(def.inputSchema.type, SURFACE.schema.object)
    assert.equal(def.inputSchema.additionalProperties, false, 'the input schema is not closed')
    // The optional appearance (2026-12-23) joins icon: appearance.test.mjs.
    assert.deepEqual(Object.keys(def.inputSchema.properties ?? {}).sort(), ['appearance', 'icon'])
    assert.deepEqual(def.inputSchema.required, ['icon'])
    assert.deepEqual(iconsOf(w), {})
  })

  for (const [label, icon] of VALID_ICONS) {
    row(sdk, 'ICON-EP-02', label, label + ' → ok; the snapshot states it under the caller\'s key as {drawnIcon, iconColor, revision}', async (t) => {
      const w = await unit(t, sdk)
      await accepted(w, P, icon)
      assert.deepEqual(iconsOf(w), { [P.key]: stored(icon) })
    })
  }

  for (const [label, icon] of INVALID_ICONS) {
    row(sdk, 'ICON-EP-03', label, label + ' → invalid-icon; nothing stored', async (t) => {
      const w = await unit(t, sdk)
      await refused(w, P, icon, ICON.code.invalid)
      assert.deepEqual(iconsOf(w), {})
    })
  }
  row(sdk, 'ICON-EP-03', 'over a stored icon', 'invalid icons of a higher revision over a stored one → invalid-icon each; the stored icon kept; no frame', async (t) => {
    const w = await unit(t, sdk)
    const kept = iconOf()
    await accepted(w, P, kept)
    const sse = await streamed(w)
    for (const icon of [iconOf({ revision: ICON.revision.second }, side(ICON.side.above)), iconOf({ revision: ICON.revision.second }, pathWith({ style: '1' })), iconOf({ revision: ICON.revision.second, iconColor: 'red' }), iconOf({ revision: ICON.revision.second }, { shapes: [{ tag: 'script', attrs: ICON.paint }] })]) {
      await noFrame(sse, () => refused(w, P, icon, ICON.code.invalid))
    }
    assert.deepEqual(iconsOf(w), { [P.key]: stored(kept) })
  })

  // Nothing is converted before it is checked (lead, 2026-12-23): a value that would only read as a valid one is refused.
  const EACH_WAY = ['sent', 'inProcess']
  const NOT_ONE = [
    ...uncoerced({ revision: ICON.clearing.b }, EACH_WAY),
    ...uncoercedColors(EACH_WAY).flatMap(([label, iconColor]) => [['iconColor as ' + label, iconOf({ iconColor, revision: ICON.clearing.b })], ['a clear\'s iconColor as ' + label, { ...clearOf(ICON.clearing.b), iconColor }]]),
    ...EACH_WAY.flatMap((kind) => coercible[kind](ICON.clearing.b)).map(([label, revision]) => ['a clear\'s revision as ' + label, clearOf(revision)]),
    ['a clear\'s drawnIcon as an empty list', { ...clearOf(ICON.clearing.b), drawnIcon: [] }],
  ]
  row(sdk, 'ICON-EP-04', 'nothing coerced', NOT_ONE.length + ' icons of a higher revision over a stored one, each with one value of another type that converts to a valid one (lists, wrapper objects, toString, numbers for text and text for numbers) → invalid-icon each; the stored icon kept; no frame', async (t) => {
    const w = await unit(t, sdk)
    const kept = iconOf()
    await accepted(w, P, kept)
    const sse = await streamed(w)
    await noFrame(sse, async () => { for (const [label, icon] of NOT_ONE) await t.test(label, () => refused(w, P, icon, ICON.code.invalid)) })
    assert.deepEqual(iconsOf(w), { [P.key]: stored(kept) })
  })

  // ICON-DT-01: the call's revision against the stored one (stored: revision 2, a fixture icon).
  const DT = [
    ['nothing stored, revision 1', null, iconOf(), 'ok', 'replaced'],
    ['lower (1 < 2)', ICON.revision.second, iconOf({ revision: ICON.revision.first }, pathWith({ d: ICON.other })), ICON.code.stale, 'kept'],
    ['equal (2), the same icon', ICON.revision.second, iconOf({ revision: ICON.revision.second }), 'ok', 'kept'],
    ['equal (2), another drawing', ICON.revision.second, iconOf({ revision: ICON.revision.second, iconColor: null }, pathWith({ d: ICON.other })), 'ok', 'kept'],
    ['higher (3 > 2)', ICON.revision.second, iconOf({ revision: ICON.revision.third, iconColor: ICON.colors[3] }, pathWith({ d: ICON.other })), 'ok', 'replaced'],
    ['null over a stored icon', ICON.revision.second, null, 'ok', 'cleared'],
    ['null with nothing stored', null, null, 'ok', 'none'],
  ]
  for (const [label, storedRevision, icon, answer, effect] of DT) {
    const published = effect === 'replaced' || effect === 'cleared'
    row(sdk, 'ICON-DT-01', label, `${label} → ${answer}, the icon ${effect}, ${published ? 'exactly one frame' : 'no frame'}`, async (t) => {
      const w = await unit(t, sdk)
      const before = storedRevision === null ? undefined : iconOf({ revision: storedRevision })
      if (before) await accepted(w, P, before)
      const sse = await streamed(w)
      const act = () => (answer === 'ok' ? accepted(w, P, icon) : refused(w, P, icon, answer))
      if (published) await oneFrame(sse, w, act, label)
      else await noFrame(sse, act)
      const want = { replaced: { [P.key]: icon && stored(icon) }, kept: { [P.key]: before && stored(before) }, cleared: {}, none: {} }[effect]
      assert.deepEqual(iconsOf(w), want)
    })
  }

  row(sdk, 'ICON-ST-01', 'one principal', 'none → set r1 (frame) → r1 again (no frame) → r3 (frame) → r2 stale (no frame) → invalid r4 (no frame) → null (frame, cleared) → null (no frame) → r5 (frame)', async (t) => {
    const w = await unit(t, sdk)
    const sse = await streamed(w)
    const r1 = iconOf()
    await oneFrame(sse, w, () => accepted(w, P, r1), 'r1')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r1) })
    await noFrame(sse, () => accepted(w, P, r1))
    const r3 = iconOf({ revision: ICON.revision.third, iconColor: null }, { shapes: [shapeOf('circle'), shapeOf('rect')] })
    await oneFrame(sse, w, () => accepted(w, P, r3), 'r3')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r3) })
    await noFrame(sse, () => refused(w, P, iconOf({ revision: ICON.revision.second }), ICON.code.stale))
    await noFrame(sse, () => refused(w, P, iconOf({ revision: ICON.revision.third + 1 }, pathWith({ onclick: '1' })), ICON.code.invalid))
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r3) })
    await oneFrame(sse, w, () => accepted(w, P, null), 'null')
    assert.deepEqual(iconsOf(w), {})
    await noFrame(sse, () => accepted(w, P, null))
    const r5 = iconOf({ revision: ICON.revision.later, iconColor: ICON.colors[1] })
    await oneFrame(sse, w, () => accepted(w, P, r5), 'r5 after a clear')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r5) })
  })

  row(sdk, 'ICON-ST-01', 'floor after a clear', 'r3 → null (cleared) → r2 refused stale, still cleared, no frame → r4 accepted (frame) (r3 itself stays admissible: ICON-ST-04 restart recovery)', async (t) => {
    const w = await unit(t, sdk)
    await accepted(w, P, iconOf({ revision: ICON.revision.third }))
    await accepted(w, P, null)
    const sse = await streamed(w)
    await noFrame(sse, () => refused(w, P, iconOf({ revision: ICON.revision.second }), ICON.code.stale))
    assert.deepEqual(iconsOf(w), {})
    const r4 = iconOf({ revision: ICON.revision.third + 1 })
    await oneFrame(sse, w, () => accepted(w, P, r4), 'r4')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r4) })
  })

  // ICON-DT-03: a versioned clear against the stored state (icon A at 7).
  const C = ICON.clearing
  for (const [label, clear, answer] of [
    ['clear below the icon (6 < 7)', C.below, ICON.code.stale],
    ['clear at the icon (7 = 7)', C.a, ICON.code.stale],
    ['clear above the icon (8 > 7)', C.clear, 'ok'],
  ]) {
    row(sdk, 'ICON-DT-03', label, `icon A@7, ${label} → ${answer}; ${answer === 'ok' ? 'the icon removed, exactly one frame' : 'A kept, no frame'}`, async (t) => {
      const w = await unit(t, sdk)
      const a = iconOf({ revision: C.a })
      await accepted(w, P, a)
      const sse = await streamed(w)
      if (answer === 'ok') await oneFrame(sse, w, () => accepted(w, P, clearOf(clear)), label)
      else await noFrame(sse, () => refused(w, P, clearOf(clear), answer))
      assert.deepEqual(iconsOf(w), answer === 'ok' ? {} : { [P.key]: stored(a) })
    })
  }
  for (const revision of [ICON.revision.first, ICON.revision.max]) {
    row(sdk, 'ICON-DT-03', 'nothing stored, clear at ' + revision, `never set → a versioned clear at ${revision} → ok (any revision admitted); no icon stated`, async (t) => {
      const w = await unit(t, sdk)
      await accepted(w, P, clearOf(revision))
      assert.deepEqual(iconsOf(w), {})
    })
  }

  row(sdk, 'ICON-ST-04', 'replay after a versioned clear', 'A@7 → clear@8 (frame, no icon) → replay A@7 stale, no icon, no frame → B@9 ok (frame), B stated', async (t) => {
    const w = await unit(t, sdk)
    const a = iconOf({ revision: C.a })
    await accepted(w, P, a)
    const sse = await streamed(w)
    await oneFrame(sse, w, () => accepted(w, P, clearOf(C.clear)), 'clear@8')
    assert.deepEqual(iconsOf(w), {})
    await noFrame(sse, () => refused(w, P, a, ICON.code.stale))
    assert.deepEqual(iconsOf(w), {}, 'the replayed icon is not shown')
    const b = iconOf({ revision: C.b, iconColor: ICON.colors[3] }, pathWith({ d: ICON.other }))
    await oneFrame(sse, w, () => accepted(w, P, b), 'B@9')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(b) })
  })

  row(sdk, 'ICON-ST-04', 'floor of a versioned clear', 'A@7 → clear@8 → a drawing @7 stale, @8 stale (= c), the same clear@8 again ok without a frame → @9 ok (frame)', async (t) => {
    const w = await unit(t, sdk)
    await accepted(w, P, iconOf({ revision: C.a }))
    await accepted(w, P, clearOf(C.clear))
    const sse = await streamed(w)
    for (const revision of [C.a, C.clear]) await noFrame(sse, () => refused(w, P, iconOf({ revision }, pathWith({ d: ICON.other })), ICON.code.stale))
    await noFrame(sse, () => accepted(w, P, clearOf(C.clear)))
    assert.deepEqual(iconsOf(w), {})
    const next = iconOf({ revision: C.clear + 1 })
    await oneFrame(sse, w, () => accepted(w, P, next), 'c + 1')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(next) })
  })

  row(sdk, 'ICON-ST-04', 'older clear after a newer one', 'A@7 → clear@9 → clear@8 stale (no frame) → a drawing @9 stale → @10 ok', async (t) => {
    const w = await unit(t, sdk)
    await accepted(w, P, iconOf({ revision: C.a }))
    await accepted(w, P, clearOf(C.b))
    const sse = await streamed(w)
    await noFrame(sse, () => refused(w, P, clearOf(C.clear), ICON.code.stale))
    await noFrame(sse, () => refused(w, P, iconOf({ revision: C.b }), ICON.code.stale))
    assert.deepEqual(iconsOf(w), {})
    const next = iconOf({ revision: C.b + 1 })
    await oneFrame(sse, w, () => accepted(w, P, next), 'above the newer clear')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(next) })
  })

  row(sdk, 'ICON-ST-04', 'never set, then a clear', 'clear@8 with nothing stored → ok → a drawing @8 stale → @9 ok', async (t) => {
    const w = await unit(t, sdk)
    await accepted(w, P, clearOf(C.clear))
    await refused(w, P, iconOf({ revision: C.clear }), ICON.code.stale)
    const b = iconOf({ revision: C.b })
    await accepted(w, P, b)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(b) })
  })

  row(sdk, 'ICON-ST-04', 'restart recovery after null', 'A@7 → null (frame, no icon) → a drawing @6 stale (no frame) → replay A@7 ok (frame), A stated again', async (t) => {
    const w = await unit(t, sdk)
    const a = iconOf({ revision: C.a })
    await accepted(w, P, a)
    const sse = await streamed(w)
    await oneFrame(sse, w, () => accepted(w, P, null), 'null')
    assert.deepEqual(iconsOf(w), {})
    await noFrame(sse, () => refused(w, P, iconOf({ revision: C.below }), ICON.code.stale))
    await oneFrame(sse, w, () => accepted(w, P, a), 'replay A@7')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(a) })
  })

  row(sdk, 'ICON-ST-02', 'two principals', 'P sets r5, Q sets r1 (not stale: its own) → both stated; Q\'s stale call and Q\'s null leave P\'s; P\'s null leaves Q\'s', async (t) => {
    const w = await unit(t, sdk)
    const p5 = iconOf({ revision: ICON.revision.later })
    const q1 = iconOf({ iconColor: ICON.colors[2] }, pathWith({ d: ICON.other }))
    await accepted(w, P, p5)
    await accepted(w, Q, q1)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(p5), [Q.key]: stored(q1) })
    const q3 = iconOf({ revision: ICON.revision.third, iconColor: null })
    await accepted(w, Q, q3)
    await refused(w, Q, iconOf({ revision: ICON.revision.second }), ICON.code.stale)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(p5), [Q.key]: stored(q3) })
    await accepted(w, Q, null)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(p5) })
    // After a clear the cleared revision stays the floor (lead, 2026-12-20): Q sets a higher one.
    const q4 = iconOf({ revision: ICON.revision.third + 1 }, pathWith({ d: ICON.other }))
    await accepted(w, Q, q4)
    await accepted(w, P, null)
    assert.deepEqual(iconsOf(w), { [Q.key]: stored(q4) })
  })

  row(sdk, 'ICON-ST-03', 'disconnect and contribution end', 'P online sets an icon → P disconnects (online false) → kept → the contribution ends → kept; the state route states it', async (t) => {
    const w = await unit(t, sdk)
    w.handover.set({ principals: [principalRow(P, { online: true })] })
    const icon = iconOf()
    await accepted(w, P, icon)
    w.handover.patch(P.key, { online: false })
    assert.deepEqual(iconsOf(w), { [P.key]: stored(icon) }, 'a disconnect cleared the icon')
    w.dispose()
    assert.deepEqual(iconsOf(w), { [P.key]: stored(icon) }, 'the end of the contribution cleared the icon')
    const answer = await jsonAnswer(await w.route('state'), SURFACE.status.ok)
    assert.deepEqual(answer.state.icons, { [P.key]: stored(icon) })
  })

  // ICON-DT-02: hosted.key = the current hosted entry's paired principal key, null while unpaired.
  for (const [label, current, pair, want] of [
    ['paired', true, pairNamed({ name: HOSTED_NAME.name }), HOSTED_NAME.principal],
    ['paired, nameless', true, pairNamed({ name: null }), HOSTED_NAME.principal],
    ['unpaired', true, undefined, null],
  ]) {
    row(sdk, 'ICON-DT-02', label, `quick access hostedSidebar() of a ${label} hosted entry states key ${json(want)}`, async () => {
      const quick = await quickAccessOf(sdk, { pair: () => pair, current })
      assert.equal(quick.hostedSidebar().key, want)
    })
  }

  // ICON-UC-01: through the real contribution service (C-EXT), embed-UI a real dsh-connector-ui package.
  const structured = (result) => { assert.ok(result, 'identity.set is unknown to the registry'); return result.structuredContent }
  row(sdk, 'ICON-UC-01', 'main', 'embed-ui.identity.set is listed; a call stores the caller\'s icon (isError false); invalid-icon is an error result with its code; a stale call is refused stale', async (t) => {
    const w = await contribWorld(t, sdk)
    assert.ok(w.names().includes(w.publicName(ICON.tool)), w.publicName(ICON.tool) + ' is not listed: ' + json(w.names()))
    const icon = iconOf({ revision: ICON.revision.second })
    const ok = await w.call(ICON.tool, { icon })
    assert.equal(structured(ok).ok, true, json(ok))
    assert.equal(ok.isError, false)
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
    const bad = await w.call(ICON.tool, { icon: iconOf({ revision: ICON.revision.third }, pathWith({ href: '1' })) })
    assert.equal(structured(bad).ok, false)
    assert.equal(structured(bad).code, ICON.code.invalid)
    assert.equal(bad.isError, true)
    const stale = await w.call(ICON.tool, { icon: iconOf({ revision: ICON.revision.first }) })
    assert.equal(structured(stale).code, ICON.code.stale)
    assert.equal(stale.isError, true)
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
  }, TR)
  for (const [label, args] of [['an extra key', { icon: null, [FIXTURE.extraKey]: true }], ['icon a string', { icon: 'icon' }]]) {
    row(sdk, 'ICON-UC-01', 'closed input: ' + label, `identity.set(${json(args)}) through C-EXT → an error result; nothing stored`, async (t) => {
      const w = await contribWorld(t, sdk)
      const result = await w.call(ICON.tool, args)
      assert.equal(result.isError, true, json(result))
      assert.equal(structured(result).ok, false)
      assert.deepEqual(w.backend.snapshot().icons, {})
    }, TR)
  }
  row(sdk, 'ICON-UC-01', 'embed-UI unloads', 'an icon set through C-EXT survives embed-UI unloading (the contribution ends) and its reload', async (t) => {
    const w = await contribWorld(t, sdk)
    const icon = iconOf()
    assert.equal(structured(await w.call(ICON.tool, { icon })).ok, true)
    await w.disableEmbed()
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
    await w.enableEmbed()
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
  }, TR)
}

forEachVersion((version) => {
  registerIconCases(version)
})
