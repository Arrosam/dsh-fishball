/**
 * Where the focus goes when an appearance Save is answered (lead, 2026-12-23), in a browser (./live-card.mjs), whose own rule
 * is part of it: the pressed Save is disabled while it runs, which drops the focus to the body. The answer then moves it to the
 * status line; an owner who went on to another field meanwhile (Identity's Name) keeps it there.
 *
 * Techniques: DT (moved away or not × saved / refused). The refusal is DSH's own: another setting changed after the Save left.
 */
import assert from 'node:assert/strict'
import { APPEARANCE as A, WORD } from './constants.mjs'
import { liveCase } from './live-card.mjs'

const ANSWERS = Object.freeze([['saved', A.kind.saved, async () => {}], ['refused', A.kind.failed, (live, seconds) => live.changeElsewhere(seconds)]])

export function registerLiveFocusCases() {
  let seconds = 0
  for (const [part, kind, prepare] of ANSWERS) {
    for (const [moved, focus] of [[true, 'name'], [false, 'status']]) {
      liveCase('APPEAR-FOCUS-DT-01', part + ', ' + (moved ? 'moved to Name' : 'not moved'), 'a Save answered late (' + part + ') ' + (moved ? 'leaves the focus in the Name field the owner moved to' : 'moves the focus, dropped by the disabled Save, to the status line'), { icon: 'book', color: 'leaf' }, async (live) => {
        await live.icon('rocket')
        const held = await live.holdSave()
        await live.press(A.mark.save)
        await held.started()
        if (moved) await live.click({ label: WORD.label.name })
        await live.settle()
        assert.equal((await live.state()).focus, moved ? 'name' : 'body', 'while the Save runs')
        await prepare(live, seconds += 1)
        await held.answer()
        await live.until((state) => state.kind === kind, 'the answer')
        await live.settle()
        assert.equal((await live.state()).focus, focus, 'after the answer')
      })
    }
  }
}
