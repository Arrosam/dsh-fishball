import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BUDGET, HOLD_AFTER_TOOL, HOME, LIVE, SENT, STOPPED } from './constants.mjs'
import { controlOf, draftStep, markedRows, releaseCases, turnOf, visibleRows, visibleTexts, waitForPage, withPage } from './facts.mjs'

async function startHeld(h, sessionId, turn, final) {
  const scripts = [draftStep(turn.draft), ...(final ? [[final]] : [])]
  await h.call('startTurn', { sessionId, text: turn.owner, scripts, holdAt: HOLD_AFTER_TOOL })
  assert.ok(await until(() => h.call('held', { sessionId }), BUDGET.heldMs, BUDGET.pollMs), 'the second model request never arrived')
}

const ownerVisible = (snap, turn) => visibleTexts(snap, turn.owner).length > 0
const settled = (snap, turn) => ownerVisible(snap, turn) && Boolean(controlOf(snap, turnOf(snap, turn.owner)))
const sentVisible = (snap) => settled(snap, SENT) && visibleTexts(snap, SENT.marker).length > 0

/** Polls the closing turn: the distinct lengths its hidden reply reached (proof that it streamed). */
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

/** One visible copy of `text`, drawn as Markdown (its bold word), and nothing else under `marker`. */
function assertOnlyReply(snap, marker, text, bold, why) {
  const visible = visibleRows(snap, marker)
  assert.deepEqual(visible.map((row) => row.text), [text], why + ': expected exactly one visible copy')
  assert.ok(visible[0].strong.includes(bold), why + ': not drawn as Markdown')
  return visible[0]
}
const assertFinal = (snap) => assertOnlyReply(snap, LIVE.marker, LIVE.finalText, LIVE.bold, 'the completed final')
function assertSent(snap, phase) {
  assert.ok(assertOnlyReply(snap, SENT.marker, SENT.messageText, SENT.bold, phase + ' send').bubble, phase + ': the send is not a Fishball bubble')
  assert.deepEqual(visibleTexts(snap, SENT.after), [], phase + ': the ordinary final also showed beside the delivered send')
}

/**
 * What the frame probe saw painted of `turn`'s assistant text while DSH had not closed it. `seenOpen`:
 * the probe must also have seen the turn open with a reply seat (its draft), so it cannot pass blind.
 */
function openTurnText(f, turn, { seenOpen = true } = {}) {
  assert.ok(f.probe?.frames > 0, 'the frame probe never ran')
  assert.equal(f.probe.error, null, 'the frame probe failed')
  if (seenOpen) assert.ok(f.probe.open.includes(turn), 'the frame probe never saw turn ' + turn + ' open with a reply seat')
  return f.probe.seen.filter((seen) => seen.turn === turn).map((seen) => seen.text)
}

export function registerMessagePageCases() {
  const test = releaseCases(HOME.page, (h, id, f) => withPage(h, async (tab) => {
    await tab.startProbe()
    await startHeld(h, id, LIVE, { text: LIVE.final, deltas: LIVE.deltas, delayMs: LIVE.delayMs })
    f.held = await waitForPage(tab, (s) => ownerVisible(s, LIVE), 'the running turn did not appear')
    assert.equal(await h.call('release', { sessionId: id }), true)
    f.streamingLengths = await sampleUntilClosed(tab)
    assert.equal(await h.call('idle', { sessionId: id }), true)
    f.completed = await waitForPage(tab, (s) => settled(s, LIVE) && visibleTexts(s, LIVE.marker).includes(LIVE.finalText), 'the settled final did not appear')

    f.sendRequests = await h.call('turn', { sessionId: id, text: SENT.owner, scripts: [[{ tool: SENT.tool, args: { message: SENT.message } }], [{ text: SENT.after }]] })
    f.sent = await waitForPage(tab, sentVisible, 'the delivered send did not appear')

    await startHeld(h, id, STOPPED)
    f.beforeStop = await waitForPage(tab, (s) => ownerVisible(s, STOPPED), 'the turn to stop did not appear')
    assert.equal(await h.call('stopTurn', { sessionId: id }), true)
    f.stopped = await waitForPage(tab, (s) => settled(s, STOPPED), 'DSH did not show that the stopped turn closed')
    f.probe = await tab.stopProbe()
    f.turns = { live: turnOf(f.completed, LIVE.owner), sent: turnOf(f.sent, SENT.owner), stopped: turnOf(f.stopped, STOPPED.owner) }

    await tab.reloadForReplay()
    f.reloaded = await waitForPage(tab, (s) => settled(s, STOPPED) && sentVisible(s) && visibleTexts(s, LIVE.marker).includes(LIVE.finalText), 'the turns did not replay after reload')
  }))

  test('MSG-PAGE-ST-01', 'a tool-calling draft and a streaming reply stay hidden; only the completed Markdown final appears', (f) => {
    assert.deepEqual(visibleTexts(f.held, LIVE.marker), [], 'assistant text was visible between requests')
    assert.deepEqual(openTurnText(f, f.turns.live), [], 'assistant text was painted while the turn was open')
    assert.ok(f.streamingLengths >= LIVE.minDistinctLengths, 'did not observe the reply growing before completion')
    assertFinal(f.completed)
  })
  test('MSG-PAGE-ST-02', 'owner Stop closes the turn without promoting the draft', (f) => {
    assert.equal(settled(f.beforeStop, STOPPED), false, 'the turn was already closed before Stop')
    assert.deepEqual(openTurnText(f, f.turns.stopped), [], 'the stopped turn painted its draft while open')
    for (const snap of [f.beforeStop, f.stopped]) assert.deepEqual(visibleTexts(snap, STOPPED.draft), [], 'the stopped turn exposed its draft')
    assertFinal(f.stopped)
  })
  test('MSG-PAGE-ST-03', 'reload (a new document) restores the same final and keeps the stopped turn quiet', (f) => {
    assertFinal(f.reloaded)
    assert.deepEqual(visibleTexts(f.reloaded, STOPPED.draft), [], 'reload promoted the stopped draft')
  })
  test('MSG-PAGE-ST-04', 'a delivered send is the turn\'s one visible reply, live and after reload; its ordinary final stays hidden', (f) => {
    assert.equal(f.sendRequests.length, 2, 'the send turn did not run both scripted steps')
    assert.ok(f.sendRequests[0].tools.includes(SENT.tool), 'the manager was not offered ' + SENT.tool)
    // The send turn runs unheld, so it may close before a frame sees its seat.
    assert.deepEqual(openTurnText(f, f.turns.sent, { seenOpen: false }), [], 'the send turn painted assistant text while open')
    assertSent(f.sent, 'live')
    assertSent(f.reloaded, 'replay')
  })
}
