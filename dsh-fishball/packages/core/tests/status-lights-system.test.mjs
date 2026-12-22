/**
 * Sidebar status lights on a real DSH (owner requirements R4-R6, the lead's relay 2026-12-23): what the page's two new
 * sources really say. A booted DSH with core alone and the scripted model; nothing between the case and the values but
 * DSH's session controller (its projections read) and core's asks events route. The fold's own table is
 * session-activity.test.mjs, the page over these values fishball-ui's sidebar-status-lights.test.mjs.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | SL-SYS-FAIL-ST-01 | ST | one session: a successful turn; a turn ending in a terminal model error; a turn the user stops; a restart on the same home, read cold, then live; a successful turn; another restart | fishballReplyFailed false; true; true (a stop is no recovery); true both ways; false; false |
 * | SL-SYS-ASKS-ST-01 | ST | main files a card with a question and a notice; the question is answered; the notice withdrawn; a second card filed and withdrawn | listed open with sessionId = managerSessionId and no taskId, the notice alone marked; only the notice left; gone; listed, then gone |
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { after, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'

const SL = Object.freeze({
  label: 'fbtest-status-lights', extension: path.join(import.meta.dirname, 'status-lights', 'sys-world.mjs'),
  modelError: 'fbtest-status-lights-model-error', key: 'fishballReplyFailed', sequenced: 'sequenced', turnEnd: 'turn/end',
  reason: Object.freeze({ completed: 'completed', error: 'error', aborted: 'aborted' }),
  events: '/api/fishball/asks/events', answer: '/api/fishball/asks/answer',
  tool: Object.freeze({ ask: 'ask_user', withdraw: 'ask_user_withdraw' }),
  frameMs: 20_000, pollMs: 50,
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
const show = (v) => JSON.stringify(v)
const home = newHome(SL.label)
const worlds = []
const boot = async () => { const h = await bootCore(home, { extension: SL.extension }); worlds.push(h); return h }
after(async () => { for (const h of worlds) await h.stop(); removeHome(home, SL.label) })

test('SL-SYS-FAIL-ST-01 fishballReplyFailed on a real DSH: a terminal model error sets it, a user Stop and restarts keep it (read cold and live), the next successful turn clears it', OPTIONS, async () => {
  let h = await boot()
  const { sessionId } = await h.call('create')
  const reasons = async () => (await h.call('logEvents', { sessionId })).filter((e) => e.type === SL.turnEnd).map((e) => e.data?.reason?.kind)
  async function assertRead(expected, live, what) {
    const { live: inMemory, read } = await h.call('projections', { sessionId })
    assert.equal(inMemory, live, what + ': precondition: the session is ' + (live ? 'live' : 'cold'))
    assert.equal(read?.kind, SL.sequenced, what + ': ' + show(read))
    assert.equal(read.values[SL.key], expected, what + ': ' + show(read.values))
  }
  await h.call('turn', { sessionId })
  assert.equal((await reasons()).at(-1), SL.reason.completed, 'harness: a successful turn')
  await assertRead(false, true, 'after a successful turn')

  await h.call('turn', { sessionId, scripts: [[{ fail: SL.modelError }]] })
  assert.equal((await reasons()).at(-1), SL.reason.error, 'harness: the turn ended in an error')
  await assertRead(true, true, 'after a failed turn')

  await h.call('startTurn', { sessionId, holdAt: 1 })
  assert.ok(await until(() => h.call('held', { sessionId }), SL.frameMs, SL.pollMs), 'harness: the next turn is running')
  await assertRead(true, true, 'while the next turn runs')
  await h.call('stopTurn', { sessionId })
  assert.equal((await reasons()).at(-1), SL.reason.aborted, 'harness: the user stopped it')
  await assertRead(true, true, 'after the stop')

  await h.stop()
  h = await boot()
  await assertRead(true, false, 'after a restart, cold')
  await h.call('idle', { sessionId })
  await assertRead(true, true, 'after a restart, opened')
  await h.call('turn', { sessionId })
  assert.equal((await reasons()).at(-1), SL.reason.completed, 'harness: the next turn succeeded')
  await assertRead(false, true, 'after the next successful turn')
  await h.stop()
  h = await boot()
  await assertRead(false, false, 'after another restart, cold')
  await h.stop()
})

test('SL-SYS-ASKS-ST-01 the asks frame on a real DSH: main\u2019s card is listed open under the manager\u2019s session with only its notice marked; an answered question, a withdrawn one and an empty card leave the frame', OPTIONS, async () => {
  const h = await boot()
  const main = (await h.call('ensure')).id
  async function frame() {
    const probe = await JsonSseProbe.world(h, SL.events)
    try {
      assert.ok(await probe.wait((messages) => messages.length > 0, SL.frameMs), 'a frame on ' + SL.events)
      return probe.messages[0]
    } finally { await probe.close() }
  }
  const use = async (tool, args) => {
    const { offered, result } = await h.call('callTool', { sessionId: main, tool, args })
    assert.ok(offered && result && result.isError !== true, 'harness: main calls ' + tool + ': ' + show({ offered, result }))
    return JSON.parse(result.text)
  }
  /** What the page reads of each listed card. */
  const listed = (f) => f.cards.map((c) => ({ cardId: c.cardId, state: c.state, kind: c.kind, sessionId: c.sessionId, taskId: c.taskId, questions: c.questions.map((q) => [q.id, q.notice === true]) }))
  const mine = (cardId, questions) => [{ cardId, state: 'open', kind: 'question', sessionId: main, taskId: undefined, questions }]
  assert.deepEqual(listed(await frame()), [], 'precondition: no card')

  const { cardId } = await use(SL.tool.ask, { questions: [{ id: 'q', question: 'FBTEST which one?' }, { id: 'n', question: 'FBTEST for your information', notice: true }] })
  const filed = await frame()
  assert.equal(filed.managerSessionId, main, 'the frame names the manager')
  assert.deepEqual(listed(filed), mine(cardId, [['q', false], ['n', true]]), 'the filed card')

  const deckId = (filed.decks ?? []).find((d) => d.sessionId === main)?.deckId ?? filed.deckId
  const answered = await h.request(SL.answer, { method: 'POST', body: { sessionId: main, deckId, submissionId: randomUUID(), cards: [{ cardId, version: filed.cards[0].version, answers: [{ id: 'q', selected: [], custom: 'FBTEST this one' }] }] } })
  assert.equal(answered.status, 200, 'harness: the answer is accepted: ' + show(answered))
  assert.deepEqual(listed(await frame()), mine(cardId, [['n', true]]), 'the answered question left, the notice stays')
  await use(SL.tool.withdraw, { cardId })
  assert.deepEqual(listed(await frame()), [], 'nothing left on the card')

  const second = await use(SL.tool.ask, { questions: [{ id: 'q', question: 'FBTEST another?' }] })
  assert.deepEqual(listed(await frame()), mine(second.cardId, [['q', false]]), 'the second card')
  await use(SL.tool.withdraw, { cardId: second.cardId })
  assert.deepEqual(listed(await frame()), [], 'withdrawn')
  await h.stop()
})
