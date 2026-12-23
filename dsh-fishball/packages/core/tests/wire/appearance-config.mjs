/**
 * Main-session appearance (2026-12-21): a stored `appearance` that is malformed never stops core’s startup
 * (core’s Config is loose). System rows on the installed main row through a persisted patch on disk (the
 * home’s cordis.patch.yml), as ./brand-config.mjs does for the legacy logo theme: a cold start with a
 * malformed appearance (a list) answers the status snapshot; live edits between malformed and valid values
 * keep core answering.
 *
 * Saves (lead, 2026-12-22) go through DSH's settings service with the very ops the settings card sends (the card runs in the
 * scripted page, ../settings/appearance.mjs): a preset and a Custom colour read back, also after a restart of the same home (R1);
 * and over a hand-written appearance of the wrong shape the other settings still save, and one appearance save repairs it (R5).
 * The R5 rows share one home: each writes its bad value by hand first, so any row runs alone.
 *
 * Techniques: EP (malformed object / valid preset / valid custom hex; R5: text, number, null, list, object with bad members),
 * ST (cold start → live edits; save → restart; hand edit → other save → restart → appearance save → restart).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { corePatch } from '../support/core-world.mjs'
import { openAppearance } from '../settings/appearance.mjs'
import { APPEARANCE as A, PATH } from '../settings/constants.mjs'
import { set } from '../settings/page.mjs'
import { C } from './constants.mjs'
import { bootWire, wireHome } from './world.mjs'

/** Not an object at all. A list, the one shape the R5 rows cannot cold-start with (see `listed`); they cover the others. */
const MALFORMED = Object.freeze(['x'])
const LIVE = Object.freeze([
  ['malformed members', Object.freeze({ icon: 7, color: Object.freeze(['#0af']) })],
  ['valid preset', Object.freeze({ icon: 'rocket', color: 'violet' })],
  ['malformed hex', Object.freeze({ icon: 'whale', color: '#0891B2FF' })],
  ['valid custom hex', Object.freeze({ icon: 'drawing', color: '#0891B2' })],
])
const T = Object.freeze({ timeout: C.budget.boot + C.budget.call * (LIVE.length + 1) })
const answers = async (h) => (await h.call('snapshot'))?.brand !== undefined

const CHOICE = Object.freeze({ preset: Object.freeze({ icon: 'rocket', color: 'violet' }), custom: Object.freeze({ icon: 'flask', color: '#0891B2' }) })
const BAD = Object.freeze([['text', 'rocket'], ['number', 7], ['null', null], ['list', ['x']], ['object with bad members', { icon: 7, color: ['x'] }]])
/** What DSH stores for `bad` once another setting is saved beside it: dsh-settings projects a list through the object schema to {}. */
const listed = (bad) => (Array.isArray(bad) ? {} : bad)
const RESTARTS = 3
const SAVE = Object.freeze({ timeout: C.budget.boot * RESTARTS + C.budget.call * RESTARTS })

/** The ops the settings card sends when the owner picks `choice` and presses Save. */
async function cardOps(t, { icon, color }) {
  const c = await openAppearance(t)
  await c.pickIcon(icon)
  if (Object.hasOwn(A.colors, color)) await c.pickColor(color)
  else { await c.pickColor(A.custom); await c.typeHex(color) }
  await c.press(A.mark.save)
  const writes = c.writes()
  assert.deepEqual(writes.map((w) => [w.ns, w.ops.length]), [[C.core, 2]], 'one Save of two ops')
  return writes[0].ops
}
/** Save through DSH's settings service, as the page's form does. */
async function save(h, ops) { assert.deepEqual(await h.call('mutate', { ns: C.core, ops }), { ok: true }) }
const valueOf = async (h) => (await h.call('settings', { ns: C.core }))?.value

/** One home whose DSH stops and starts again on it: `now()` is the running one. */
function restartable() {
  let home
  let h
  const start = async () => { h = await bootWire({ home: home ??= wireHome() }); return h }
  return { now: async () => (h && !h.exited ? h : start()), async restart() { await h.stop(); return start() } }
}

/* The snapshot's brand member is answered by core's status service only once core's main row has started. */

export function registerAppearanceConfigCases() {
  caseTest('APPEARANCE-CONFIG-ST-01', 'cold start and live', 'a cold start of a real DSH with a malformed persisted appearance answers the status snapshot; each live edit (malformed or valid) keeps it answering', T, async (t) => {
    const h = await bootWire({ homePatch: corePatch({ appearance: MALFORMED }) })
    t.after(() => h.stop())
    assert.ok(await answers(h), 'no snapshot after the cold start')
    for (const [part, appearance] of LIVE) {
      await h.call('setCorePatch', { config: { appearance } })
      assert.ok(await answers(h), 'no snapshot after ' + part)
    }
  })

  caseTest('APPEARANCE-SAVE-ST-01', 'save → restart', 'in a real DSH the card\'s two ops for Rocket · Violet, then for Flask · #0891B2, are each accepted, read back as saved, and read back again after a restart of the same home', SAVE, async (t) => {
    const dsh = restartable()
    for (const choice of Object.values(CHOICE)) {
      await save(await dsh.now(), await cardOps(t, choice))
      assert.deepEqual((await valueOf(await dsh.now())).appearance, choice, 'after the save')
      assert.deepEqual((await valueOf(await dsh.restart())).appearance, choice, 'after the restart')
    }
    await (await dsh.now()).stop()
  })

  const shared = restartable()
  for (const [part, bad] of BAD) {
    const name = 'Ada ' + part
    caseTest('APPEARANCE-SAVE-DT-01', part, 'a hand-written appearance ' + JSON.stringify(bad) + ' in a real DSH: identity.name still saves and reads back; the restart starts core with the name and the bad value still stored; one appearance save makes it an ordinary object, kept with the name after another restart', SAVE, async (t) => {
      let h = await shared.now()
      await h.call('setCorePatch', { config: { appearance: bad } })
      await save(h, [set(PATH.name, name)])
      assert.equal((await valueOf(h)).identity.name, name, 'after the name save')
      h = await shared.restart()
      assert.ok(await answers(h), 'core did not start with the bad value')
      const stored = (await h.call('settings', { ns: C.core })).user
      assert.deepEqual(stored.appearance, listed(bad), 'the bad value was not what core started with')
      assert.equal((await valueOf(h)).identity.name, name, 'the name after the restart')
      await save(h, await cardOps(t, CHOICE.preset))
      assert.deepEqual((await valueOf(h)).appearance, CHOICE.preset, 'after the appearance save')
      h = await shared.restart()
      const { appearance, identity } = await valueOf(h)
      assert.deepEqual({ appearance, name: identity.name }, { appearance: CHOICE.preset, name }, 'after the second restart')
    })
  }
}