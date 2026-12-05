/**
 * fishball-shared's `./instance-follower`, the missing-core report (R-FB-06): `reportCoreMissing`
 * writes one line per load when no compatible core is bound at DSH's app ready (at load on a host
 * without `appReady`), and `followCore` binds and reports over the shared v2 host in one call.
 * Same world as the binding cases (world.mjs); the observation is `warn`'s calls. Oracles and their
 * sources: constants.mjs. The id index is ../README.md.
 *
 * - CORE-MISSING-DT-01: the one warning over appReady × core × moment;
 * - FOLLOW-HOST-02: followCore with its default host, compatible vs older core.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { API } from './constants.mjs'
import { assertBound, worldFor } from './world.mjs'

export function registerCoreMissingCases() {
  // ================================================================ CORE-MISSING-DT-01: the one warning
  /**
   * Decision table: [appReady, core at load, steps after load, warnings expected after the steps].
   * Steps: 'ready' fires app ready; 'core' provides a compatible core; 'older' an older one;
   * 'remove' removes it; 'dispose' disposes the row. `atLoad`: warnings right after load.
   */
  const NONE = null
  const READY = Object.freeze({ none: false, live: true, fired: 'fired' })
  const STEP = Object.freeze({
    ready: (w) => w.ready(),
    core: (w) => w.provideCore(API.current),
    older: (w) => w.provideCore(API.older),
    remove: (w) => w.removeCore(),
    dispose: (w) => w.disposeRow(),
  })
  const RULES = [
    [2, 'no appReady, compatible core', READY.none, API.current, 0, [], 0],
    [3, 'no appReady, older core', READY.none, API.older, 1, [], 1],
    [4, 'no appReady, no core, a core arrives later: the line stands, the core is still attached', READY.none, NONE, 1, ['core'], 1],
    [6, 'appReady, a core arriving before ready: no line', READY.live, NONE, 0, ['core', 'ready'], 0],
    [8, 'appReady, core removed before ready: one line at ready', READY.live, API.current, 0, ['remove', 'ready'], 1],
    [10, 'appReady already fired (a row enabled after boot), no core: one line at once', READY.fired, NONE, 1, [], 1],
    [11, 'appReady already fired, compatible core: no line', READY.fired, API.current, 0, [], 0],
    [12, 'appReady, row disposed before ready: no line at ready', READY.live, NONE, 0, ['dispose', 'ready'], 0],
    [13, 'appReady, no core, ready, then core events: still one line per load (HB-EP-02 row 5)', READY.live, NONE, 0, ['ready', 'older', 'remove', 'core', 'remove'], 1],
  ]
  caseTest('CORE-MISSING-DT-01', 'table', 'one fishball-core-missing line per load, at ready (or at load without appReady), only when no compatible core is bound then', async (t) => {
    for (const [row, title, appReady, core, atLoad, steps, expected] of RULES) {
      const what = `row ${row} (${title})`
      const w = await worldFor(t, { apiVersion: API.current, appReady: appReady !== READY.none, report: true })
      if (appReady === READY.fired) await w.ready()
      if (core !== NONE) await w.provideCore(core)
      await w.loadRow()
      assert.equal(w.warnings, atLoad, what + ': warnings at load')
      for (const step of steps) await STEP[step](w)
      assert.equal(w.warnings, expected, what + ': warnings after ' + (steps.join(', ') || 'load'))
      if (steps.at(-1) === 'core') assert.equal(w.binding.attached(), true, what + ': the late core is attached')
    }
  })

  for (const [row, core, attached, warnings] of [['compatible', API.current, true, 0], ['older', API.older, false, 1]]) {
    caseTest('FOLLOW-HOST-02', row, `followCore with the default host, ${row} core at ready: ${attached ? 'attached' : 'not attached'}, ${warnings} warning(s)`, async (t) => {
      const w = await worldFor(t, { appReady: true, viaFollowCore: true })
      const instance = await w.provideCore(core)
      await w.loadRow()
      await w.ready()
      assertBound(w, attached ? instance : null, row)
      assert.equal(w.warnings, warnings, 'warnings after ready')
    })
  }
}
