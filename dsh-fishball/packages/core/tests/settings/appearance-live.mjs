/**
 * The appearance card's stand-in icon with a browser's own input (./live-card.mjs; lead, 2026-12-23): Session drawing is saved
 * and main has none, so Fishball is shown checked. Choosing it needs a click on, or Space over, a radio that is already
 * checked, for which browsers send no change (and Chromium, for Space, no click). The scripted rows (APPEAR-STANDIN-* in
 * ./appearance.mjs) count the edits; these prove the gestures arrive.
 *
 * Techniques: ST (missing drawing → click / Space → Save; Save in flight → click and Space).
 */
import assert from 'node:assert/strict'
import { APPEARANCE as A } from './constants.mjs'
import { liveCase } from './live-card.mjs'

const SAVED = Object.freeze({ icon: A.drawing, color: 'leaf' })
const shown = ({ icon, color, kind, save, discard }) => ({ icon, color, kind, save, discard })

export function registerLiveStandInCases() {
  for (const [part, choose] of [['mouse click', (live) => live.icon('fishball')], ['Space', (live) => live.space('fishball')]]) {
    liveCase('APPEAR-LIVE-ST-01', part, 'Session drawing · Leaf saved, no drawing: ' + part + ' on the checked Fishball makes it the unsaved choice; Save stores Fishball · Leaf', SAVED, async (live) => {
      const { kind, ...before } = shown(await live.state())
      assert.deepEqual(before, { icon: ['fishball'], color: ['leaf'], save: false, discard: false }, 'before, ' + kind)
      await choose(live)
      await live.settle()
      assert.deepEqual(shown(await live.state()), { icon: ['fishball'], color: ['leaf'], kind: A.kind.dirty, save: true, discard: true }, 'after the ' + part)
      await live.press(A.mark.save)
      await live.until((state) => state.kind === A.kind.saved, 'not saved')
      assert.deepEqual(await live.stored(), { icon: 'fishball', color: 'leaf' })
    })
  }
  liveCase('APPEAR-LIVE-ST-02', 'Save in flight', 'the drawing missing and Blue being saved: a click and Space on Fishball do nothing; Session drawing · Blue is stored', SAVED, async (live) => {
    await live.color('blue')
    const held = await live.holdSave()
    await live.press(A.mark.save)
    await held.started()
    const saving = shown(await live.state())
    await live.icon('fishball')
    await live.space('fishball')
    await live.settle()
    assert.deepEqual(shown(await live.state()), saving, 'while saving')
    await held.answer()
    await live.until((state) => state.kind === A.kind.saved, 'not saved')
    assert.deepEqual(await live.stored(), { icon: A.drawing, color: 'blue' })
    assert.deepEqual(shown(await live.state()), { icon: ['fishball'], color: ['blue'], kind: A.kind.saved, save: false, discard: false })
  })
}
