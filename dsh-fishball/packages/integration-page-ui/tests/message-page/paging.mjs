import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { HOME, PAGING, READ_ONLY_TOOL } from './constants.mjs'
import { PagingTab } from '../support/page.mjs'
import { draftStep, releaseCases, visibleTexts, waitForPage, withPage } from './facts.mjs'

const finals = Array.from({ length: PAGING.turns }, (_, i) => PAGING.final(i))
const anchorOf = (v) => v.messages.find((m) => m.visible && m.y >= 0 && m.y + m.height <= v.clientHeight)

/** DSH may page automatically when the wheel reaches the history edge, or wait for a click. */
async function pageOnce(tab) {
  let viewport = await tab.viewport()
  const count = viewport.messages.length
  const grown = (v) => v.messages.length > count
  let before = viewport
  let shift = 0
  let wheelSteps = 0
  const start = Date.now()
  let arrivedAt
  let click
  while (Date.now() - start < PAGING.arriveMs) {
    if (grown(viewport)) {
      arrivedAt ??= Date.now()
      const anchor = anchorOf(before)
      assert.ok(anchor, 'no final reply was fully on screen before the prepend')
      // When DSH paged inside a wheel step, discount that step’s own scroll, not the prepend.
      const expectedY = anchor.y + shift
      const row = viewport.messages.find((m) => m.text === anchor.text)
      assert.ok(row, 'the anchor reply disappeared: ' + anchor.text)
      assert.ok(Math.abs(row.y - expectedY) <= PAGING.anchorTolerancePx,
        'anchor ' + anchor.text + ' moved from ' + expectedY + 'px to ' + row.y + 'px')
      if (Date.now() - arrivedAt >= PAGING.settleMs) return viewport
    } else {
      before = viewport
      // Only “Load earlier” is actionable, even if DSH leaves the button enabled while busy.
      if (viewport.older?.disabled === false) {
        if (viewport.scrollTop > 0 && wheelSteps < PAGING.wheelSteps) {
          wheelSteps++
          const step = await tab.wheelUp()
          viewport = await tab.viewport()
          if (grown(viewport)) shift = step
          continue
        }
        // DSH may begin automatic work while the click is being aimed. Wait for the prepend
        // even if the manual control vanished, instead of retrying the click.
        if (viewport.scrollTop <= 0 && click === undefined) click = await tab.clickLoadOlder()
      }
    }
    await sleep(PAGING.sampleMs)
    viewport = await tab.viewport()
  }
  throw new Error('the older page did not arrive and settle' + (typeof click === 'string' ? ': ' + click : ''))
}

function assertWindow(snap, viewport) {
  const count = viewport.messages.length
  assert.ok(count > 0, 'the window has no replies')
  assert.deepEqual(visibleTexts(snap, PAGING.prefix), finals.slice(-count), 'expected a contiguous window of finals, without drafts or duplicates')
}

export function registerPagingCases() {
  const test = releaseCases(HOME.paging, async (h, id, f) => {
    for (const [i, final] of finals.entries()) {
      const requests = await h.call('turn', { sessionId: id, text: PAGING.owner(i), scripts: [draftStep(PAGING.draft(i)), [{ text: final }]] })
      assert.equal(requests.length, 2, 'history turn did not run both scripted steps: ' + final)
      assert.ok(requests[0].tools.includes(READ_ONLY_TOOL.tool), 'the read-only fixture tool was not offered')
    }
    await withPage(h, async (tab) => {
      const initial = await waitForPage(tab, (s) => visibleTexts(s, PAGING.prefix).includes(finals.at(-1)), 'the newest final did not appear')
      let viewport = await tab.viewport()
      assert.ok(viewport.messages.length < finals.length, 'expected a partial history window')
      assertWindow(initial, viewport)

      // The action is also absent during automatic work, not just at the start of history.
      for (let p = 0; p < PAGING.maxPages && viewport.messages.length < finals.length; p++) {
        viewport = await pageOnce(tab)
        assertWindow(await tab.snapshot(), viewport)
      }
      f.loaded = viewport.messages.map((m) => m.text)
      f.older = viewport.older
      f.reachedTop = await tab.scrollToTop()
    }, PagingTab)
  })

  test('MSG-PAGING-ST-01', 'older pages prepend only the ordered final replies and preserve the visible scroll anchor', (f) => {
    assert.deepEqual(f.loaded, finals, 'not all replies were recovered')
    assert.equal(f.older, null, 'DSH still offers more history')
    assert.equal(f.reachedTop, true, 'the wheel could not reach the top of the finished history')
  })
}
