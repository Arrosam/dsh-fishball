import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { HOME, PAGING, READ_ONLY_TOOL } from './constants.mjs'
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
  for (let i = 0; i < PAGING.wheelSteps && !grown(viewport) && !viewport.older?.disabled; i++) {
    if (viewport.scrollTop <= 0) {
      assert.equal(await tab.clickLoadOlder(), true, 'could not click DSH’s history control')
      break
    }
    const step = await tab.wheelUp()
    viewport = await tab.viewport()
    if (grown(viewport)) shift = step
    else before = viewport
  }
  const anchor = anchorOf(before)
  assert.ok(anchor, 'no final reply was fully on screen before the prepend')
  // When DSH paged inside a wheel step, discount that step’s own scroll, not the prepend.
  const expectedY = anchor.y + shift
  const start = Date.now()
  let arrivedAt
  while (Date.now() - start < PAGING.arriveMs) {
    if (grown(viewport)) {
      arrivedAt ??= Date.now()
      const row = viewport.messages.find((m) => m.text === anchor.text)
      assert.ok(row, 'the anchor reply disappeared: ' + anchor.text)
      assert.ok(Math.abs(row.y - expectedY) <= PAGING.anchorTolerancePx,
        'anchor ' + anchor.text + ' moved from ' + expectedY + 'px to ' + row.y + 'px')
      if (Date.now() - arrivedAt >= PAGING.settleMs) return viewport
    }
    await sleep(PAGING.sampleMs)
    viewport = await tab.viewport()
  }
  throw new Error('the older page did not arrive and settle')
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
      assert.ok(viewport.messages.length < finals.length && viewport.older, 'expected a partial history window with more history available')
      assertWindow(initial, viewport)

      for (let p = 0; p < PAGING.maxPages && viewport.older; p++) {
        viewport = await pageOnce(tab)
        assertWindow(await tab.snapshot(), viewport)
      }
      f.loaded = viewport.messages.map((m) => m.text)
      f.older = viewport.older
      f.reachedTop = await tab.scrollToTop()
    })
  })

  test('MSG-PAGING-ST-01', 'older pages prepend only the ordered final replies and preserve the visible scroll anchor', (f) => {
    assert.deepEqual(f.loaded, finals, 'not all replies were recovered')
    assert.equal(f.older, null, 'DSH still offers more history')
    assert.equal(f.reachedTop, true, 'the wheel could not reach the top of the finished history')
  })
}
