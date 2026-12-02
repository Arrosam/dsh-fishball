// Real core + its owner SSE/answer routes. The Task Board is a stand-in for the public provider seam.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TOOLS } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { FORM, freeAnswers, freeBatch } from 'fishball-test-helpers/manager-question-cards'
import { sleep, until } from 'fishball-test-helpers/wait'
import { call, cardIdOf, options, withWorld } from './manager/question-cards.mjs'
import { connectorTools } from './support/targets-oracle.mjs'
import { MULTI } from './wire/constants.mjs'
import { multiWorld } from './wire/world.mjs'

const SOURCE = 'fishball-taskboard'
const REVIEW = Object.freeze({
  id: 'review-fbtest-stream', taskId: 'task-fbtest-stream', version: 3, title: 'Reconcile transferred stock',
  review: { id: 'review-fbtest-stream', whatToReview: 'Check the stock ledger', resultSummary: 'The transfer is balanced' },
})

function provider() {
  let rows = []
  const listeners = new Set()
  return {
    register(ctx) {
      const waiting = ctx.get('fishballInstance').waiting
      assert.equal(typeof waiting?.register, 'function', 'core exposes the waiting provider seam')
      return waiting.register(SOURCE, {
        list: () => rows,
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      })
    },
    replace(next) {
      rows = next
      for (const fn of listeners) fn()
    },
  }
}
const NOTICE = Object.freeze({ target: 'FBTEST review notice target', quietMs: 500, waitMs: 10_000, pollMs: 50, timeout: 30_000 })
const NOTIFY_TOOL = Object.freeze({
  name: MULTI.notify, description: 'Show a notice to the user.',
  inputSchema: { type: 'object', required: ['message'], additionalProperties: false, properties: { message: { type: 'string' }, important: { type: 'boolean' } } },
})
const open = multiWorld()
const otherReview = (id, title) => ({ ...REVIEW, id, title, taskId: 'task-' + id, review: { ...REVIEW.review, id } })

const rowsOf = (frame) => frame.rows ?? []
const openCardsOf = (frame) => frame.cards.filter(({ state }) => state === FORM.open).map(({ cardId }) => cardId)

test('Waiting review arrives on owner stream, survives a new subscription, and is independent of question answers', options, async (t) => {
  await withWorld(t, ({ boot }) => boot(async ({ ctx, manager, snapshot, post, answerCards, withAsksStream }) => {
    const reviews = provider()
    const unregister = reviews.register(ctx)
    try {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: freeBatch }))
      await withAsksStream(async (next) => {
        assert.deepEqual(rowsOf(await next()), [])
        reviews.replace([REVIEW])
        const mixed = await next((frame) => rowsOf(frame).length > 0)
        assert.equal(mixed.managerSessionId, manager.id)
        assert.deepEqual(rowsOf(mixed), [{ ...REVIEW, source: SOURCE }])
        assert.deepEqual(openCardsOf(mixed), [cardId], 'a review is not an ask_user card')
        assert.deepEqual(rowsOf(await snapshot()), rowsOf(mixed), 'a reconnected page gets the current review')
        assert.equal((await post({ cards: [{ cardId: REVIEW.id, answers: freeAnswers }] })).ok, false, 'the answer route cannot decide a review')
        assert.equal((await answerCards([{ cardId, answers: freeAnswers }])).ok, true)
        const answered = await next((frame) => openCardsOf(frame).length === 0)
        assert.deepEqual(rowsOf(answered), rowsOf(mixed), 'the question batch does not consume the review')
        reviews.replace([])
        assert.deepEqual(openCardsOf(await next((frame) => rowsOf(frame).length === 0)), [])
      })
    } finally { unregister() }
  }))
})

test('Waiting review notices: one per fresh batch, none for current rows, removals or provider lifecycle', { timeout: NOTICE.timeout }, async (t) => {
  const world = await open()
  t.after(() => world.stop())
  const remote = await world.fake({ name: NOTICE.target, tools: [...connectorTools(TOOLS), NOTIFY_TOOL],
    onTool: (name) => name === MULTI.notify ? { ok: true } : undefined,
  })
  await world.connect(remote)
  await world.h.call('ensure')
  const notices = () => remote.callsOf(MULTI.notify)
  const replace = (rows) => world.h.call('replaceWaitingRows', { rows })
  await world.h.call('registerWaitingRows', { source: SOURCE, initial: [REVIEW] })
  await sleep(NOTICE.quietMs)
  assert.equal(notices().length, 0, 'restoring a pending review is silent')

  const first = otherReview('review-batch-a', 'Review newly transferred orders')
  const second = otherReview('review-batch-b', 'Review newly transferred items')
  await replace([REVIEW, first, second])
  assert.ok(await until(() => notices().length >= 1, NOTICE.waitMs, NOTICE.pollMs), 'two fresh rows produce a panel notice')
  await replace([second, first, { ...REVIEW, version: REVIEW.version + 1 }])
  await replace([second])
  await sleep(NOTICE.quietMs)
  assert.equal(notices().length, 1, 'one notice for the batch; replacement, reorder and removal are silent')

  await replace([second, otherReview('review-next-batch', 'Review new adjustments')])
  assert.ok(await until(() => notices().length >= 2, NOTICE.waitMs, NOTICE.pollMs), 'a later fresh review produces one more notice')
  await world.h.call('disposeWaitingRows')
  await sleep(NOTICE.quietMs)
  assert.equal(notices().length, 2, 'no duplicate and no notice on disposal')
})
