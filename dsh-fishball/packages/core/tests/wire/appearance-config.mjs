/**
 * Main-session appearance (2026-12-21): a stored `appearance` that is malformed never stops core’s startup
 * (core’s Config is loose). System rows on the installed main row through a persisted patch on disk (the
 * home’s cordis.patch.yml), as ./brand-config.mjs does for the legacy logo theme: a cold start with a
 * malformed appearance (a string) answers the status snapshot; live edits between malformed and valid values
 * keep core answering.
 *
 * Techniques: EP (malformed object / valid preset / valid custom hex), ST (cold start → live edits).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { corePatch } from '../support/core-world.mjs'
import { C } from './constants.mjs'
import { bootWire } from './world.mjs'

/** Not an object at all: the partition a nested object schema is least likely to tolerate. */
const MALFORMED = 'rocket'
const LIVE = Object.freeze([
  ['malformed members', Object.freeze({ icon: 7, color: Object.freeze(['#0af']) })],
  ['valid preset', Object.freeze({ icon: 'rocket', color: 'violet' })],
  ['malformed hex', Object.freeze({ icon: 'whale', color: '#0891B2FF' })],
  ['valid custom hex', Object.freeze({ icon: 'drawing', color: '#0891B2' })],
])
const T = Object.freeze({ timeout: C.budget.boot + C.budget.call * (LIVE.length + 1) })
const answers = async (h) => (await h.call('snapshot'))?.brand !== undefined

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
}