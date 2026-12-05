/**
 * The model dialog's live core and the strip (old fishball-ui/model-dialog STRIP-SYS-01, STRIP-DT-02,
 * MODEL-ST-03): the strip route's first frame per language, core's per-target Connect route, and core
 * switched off live (HMR) restoring DSH's composer picker.
 *
 * Techniques: EP (en / zh), ST (core on → off by HMR). Level: system.
 */
import assert from 'node:assert/strict'
import { SSE_WIRE } from 'fishball-test-helpers/sse-wire'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { ROWS } from '../patch/constants.mjs'
import { show, timedCase } from '../support/cases.mjs'
import { ROW_STATE, assertRows } from '../support/rows.mjs'
import { SYS } from './constants.mjs'

/**
 * The strip's first frame on a standalone DSH with no target (MULTI-3 B: targetsView's frame): exactly the
 * documented keys, on, no target, a list of notices and a nonempty empty-state text, all unconditionally.
 */
export function assertEmptyStrip(frame) {
  assert.deepEqual(Object.keys(frame ?? {}).sort(), [...SYS.frameKeys].sort())
  assert.equal(frame.on, true, 'the strip is off')
  assert.deepEqual(frame.targets, [])
  assert.ok(Array.isArray(frame.notices), 'notices is not a list')
  assert.equal(typeof frame.empty, 'string')
  assert.notEqual(frame.empty.length, 0, 'no empty text')
}

export function registerModelStripCases(facts) {
  const t = timedCase(SYS.caseMs)
  t('STRIP-SYS-01', SYS.langs.join(' '), `fishball-ui's strip route answers text/event-stream with an immediate frame {${SYS.frameKeys.join(', ')}} in each language; standalone with no target: on, empty list, a nonempty empty text`, async () => {
    const { strip } = await facts('strip')
    for (const lang of SYS.langs) {
      assert.equal(strip[lang]?.error, undefined, lang)
      assert.equal(strip[lang].status, SYS.ok, lang)
      assert.ok(strip[lang].type.includes(SSE_WIRE.accept), lang + ': ' + strip[lang].type)
      assertEmptyStrip(strip[lang].frame)
    }
  })
  t('STRIP-DT-02', 'unknown target', "core's per-target Connect route (SEAM_TARGETS.route.connect) answers an unknown targetId 404 unknown-target; the withdrawn K3a route is gone", async () => {
    const f = await facts('connectUnknown', 'withdrawn')
    assert.equal(f.connectUnknown.status, SEAM_TARGETS.http.notFound, f.connectUnknown.text)
    assert.equal(f.connectUnknown.json?.code, SEAM_TARGETS.refusal.unknownTarget)
    assert.equal(f.withdrawn.status, SEAM_TARGETS.http.notFound, 'the withdrawn route still answers')
  })
  t('MODEL-ST-03', 'core off', 'core switched off live (HMR): its UI component rows stop, the composer picker is back and running, the strip is not served and Connect answers 404 or 503', async () => {
    const { off } = await facts('off')
    assertRows(off.rows, [SYS.modelRow], ROW_STATE.running)
    assertRows(off.rows, [ROWS.coreMissing], ROW_STATE.absent)
    assertRows(off.rows, ROWS.componentIds, ROW_STATE.stopped)
    assert.equal(off.strip, SEAM_TARGETS.http.notFound)
    assert.ok([SEAM_TARGETS.http.notFound, SEAM_TARGETS.http.unavailable].includes(off.connect.status), show(off.connect))
  })
}