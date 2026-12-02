import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BUDGET, HOLD_AFTER_TOOL, HOME, LIVE, STOPPED } from './constants.mjs'
import { controlOf, draftStep, markedRows, releaseCases, turnOf, visibleTexts, waitForPage, withPage } from './facts.mjs'

async function startHeld(h, sessionId, turn, final) {
  const scripts = [draftStep(turn.draft), ...(final ? [[final]] : [])]
  await h.call('startTurn', { sessionId, text: turn.owner, scripts, holdAt: HOLD_AFTER_TOOL })
  assert.ok(await until(() => h.call('held', { sessionId }), BUDGET.heldMs, BUDGET.pollMs), 'the second model request never arrived')
}

const ownerVisible = (snap, turn) => visibleTexts(snap, turn.owner).includes(turn.owner)
const settled = (snap, turn) => ownerVisible(snap, turn) && Boolean(controlOf(snap, turnOf(snap, turn.owner)))

async function sampleUntilClosed(tab) {
  const streamingLengths = new Set()
  const untilMs = Date.now() + BUDGET.streamMs
  do {
    const snap = await tab.snapshot()
    if (settled(snap, LIVE)) return streamingLengths.size
    assert.deepEqual(visibleTexts(snap, LIVE.marker), [], 'assistant text was visible during the open turn')
    for (const row of markedRows(snap, LIVE.marker)) {
      if (row.text !== LIVE.draft && row.text !== LIVE.finalText) streamingLengths.add(row.length)
    }
    await sleep(BUDGET.streamPollMs)
  } while (Date.now() < untilMs)
  throw new Error('DSH never showed the closed turn')
}

function assertFinal(snap) {
  const visible = markedRows(snap, LIVE.marker).filter((row) => row.visible)
  assert.deepEqual(visible.map((row) => row.text), [LIVE.finalText], 'expected only one visible copy of the complete final')
  assert.ok(visible[0].html?.includes(LIVE.strongHtml), 'the final did not render as Markdown')
}

export function registerMessagePageCases() {
  const test = releaseCases(HOME.page, (h, id, f) => withPage(h, async (tab) => {
    await startHeld(h, id, LIVE, { text: LIVE.final, deltas: LIVE.deltas, delayMs: LIVE.delayMs })
    f.held = await waitForPage(tab, (s) => ownerVisible(s, LIVE), 'the running turn did not appear')
    assert.equal(await h.call('release', { sessionId: id }), true)
    f.streamingLengths = await sampleUntilClosed(tab)
    assert.equal(await h.call('idle', { sessionId: id }), true)
    f.completed = await waitForPage(tab, (s) => settled(s, LIVE) && visibleTexts(s, LIVE.marker).includes(LIVE.finalText), 'the settled final did not appear')

    await startHeld(h, id, STOPPED)
    f.beforeStop = await waitForPage(tab, (s) => ownerVisible(s, STOPPED), 'the turn to stop did not appear')
    assert.equal(await h.call('stopTurn', { sessionId: id }), true)
    f.stopped = await waitForPage(tab, (s) => settled(s, STOPPED), 'DSH did not show that the stopped turn closed')

    await tab.reload()
    f.reloaded = await waitForPage(tab, (s) => settled(s, STOPPED) && visibleTexts(s, LIVE.marker).includes(LIVE.finalText), 'the two turns did not replay after reload')
  }))

  test('MSG-PAGE-ST-01', 'a tool-calling draft and a streaming reply stay hidden; only the completed Markdown final appears', (f) => {
    assert.deepEqual(visibleTexts(f.held, LIVE.marker), [], 'assistant text was visible between requests')
    assert.ok(f.streamingLengths >= LIVE.minDistinctLengths, 'did not observe the reply growing before completion')
    assertFinal(f.completed)
  })
  test('MSG-PAGE-ST-02', 'owner Stop closes the turn without promoting the draft', (f) => {
    assert.equal(settled(f.beforeStop, STOPPED), false, 'the turn was already closed before Stop')
    for (const snap of [f.beforeStop, f.stopped]) {
      assert.deepEqual(visibleTexts(snap, STOPPED.draft), [], 'the stopped turn exposed its draft')
    }
    assertFinal(f.stopped)
  })
  test('MSG-PAGE-ST-03', 'reload restores the same final and keeps the stopped turn quiet', (f) => {
    assertFinal(f.reloaded)
    assert.deepEqual(visibleTexts(f.reloaded, STOPPED.draft), [], 'reload promoted the stopped draft')
  })
}
