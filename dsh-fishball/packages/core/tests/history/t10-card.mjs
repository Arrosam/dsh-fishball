/**
 * HT-V2-CARD (ARCHITECTURE.md §2.3: the swap re-checks the rebind blockers right before the rename; §4): core's real
 * question cards, composed as main/index.js does, are the first rebind participant on the T9 rig; an amenity question
 * is projected at a faults-port point. DT-01 (just before the rename): no switch while it is unsettled; once answered a
 * later job ends done. DT-02 (after publication): the rotation ends done and the question is answerable on the successor.
 * DT-01 starts no attempt between the answer and the next boundary's settled turn (enabled false): §2.0 re-arms the
 * retry at any settled attempt, so the answer's own reply or a boundary turn could otherwise rotate while the case takes
 * or drives the manager (a quiesce disposing it mid-turn, a second rotation after the awaited one).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { settleFor, untilOrFail } from 'fishball-test-helpers/wait'
import { DSH } from '../asks/constants.mjs'
import { subject } from '../asks/world.mjs'
import { REQ as RBD } from './b5-fixtures.mjs'
import { PROJECTED, projectQuestions, waitingRows } from './b5-questions.mjs'
import { T9, idOf, plain, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const CARD = Object.freeze({
  logger: 'fishball-history-t10-card', answer: 'fbtest ht-v2-card keep it',
  /** Harness waits only. */
  waitMs: 60000, closeMs: 10000, ok: Object.freeze({ ok: true }), done: Object.freeze(['done']),
  published: Object.freeze(['published', 'done']),
})
export const answerOf = () => [{ cardId: PROJECTED.cardId, answers: [{ id: PROJECTED.question.id, selected: [], custom: CARD.answer }] }]

/** Core's question cards on process p (composed as main/index.js does) as its first, still recording, participant; answers {cards, waiting}. */
export async function managerCards(tc, p) {
  const { questions: mod } = await subject()
  const opened = await mod.openQuestionCards(p.ctx, await importDsh(DSH.storageDomain))
  const waiting = await waitingRows()
  const cards = mod.createQuestionCards({
    table: opened.table, ownsSession: p.manager.ownsSession,
    resolveAgent: (id) => p.manager.resolveAgent(id, () => undefined),
    flush: (log) => p.ctx.sessions.flush(log),
    watchSession: (fn) => p.ctx.on(T9.event.sessionEvent, fn), logger: p.ctx.logger(CARD.logger),
    waiting: () => waiting, managerSessionId: p.manager.sessionId,
  })
  const off = waiting.onChange(cards.providerChanged)
  // A card task a deadlocked case left behind never settles: teardown waits for the queue only so long.
  const settledOr = (promise) => Promise.race([promise, settleFor(CARD.closeMs)])
  tc.after(async () => { off(); await settledOr(cards.close?.()); await settledOr(opened.close?.()) })
  const stand = p.participants[0]
  stand.blockers = (id) => cards.participant.blockers(id)
  stand.rebind = async (change) => { stand.changes.push(plain(change)); await cards.participant.rebind(change) }
  return { cards, waiting }
}

/**
 * A seeded rotation with core's cards whose amenity projects PROJECTED at (point, phase); answers {s, p, cards, amenity,
 * source, jobs}: setting jobs.allow false makes enabled(live) false, so later jobs start no attempt.
 */
async function rotateWithQuestionAt(tc, point, phase) {
  const s = t9Scope(tc)
  const jobs = { allow: true }
  let insert
  const p = await s.open({ coordinator: 'rotation', seed: true, enabled: () => jobs.allow, faults: async (arg) => { if (arg.point === point && arg.phase === phase) insert?.() } })
  const { cards, waiting } = await managerCards(tc, p)
  let amenity
  insert = () => { insert = undefined; amenity = projectQuestions(waiting) }
  tc.after(() => amenity?.off())
  await p.ready().catch(() => {})
  await p.quiet()
  assert.ok(amenity, 'harness: the rotation never reached ' + point + ' ' + phase)
  return { s, p, cards, amenity: () => amenity, source: s.home.seeded.header.id, jobs }
}

/** The owner answers the projected question; resolves once the amenity got the answer (DSH admitted the reply). */
async function answerIt(p, cards, amenity) {
  // The owner answers on the page, whose open activates (attaches) the manager it shows (X1).
  await p.manager.activate()
  assert.deepEqual(plain(await cards.answer(answerOf())), CARD.ok, 'the answer was refused')
  await untilOrFail(() => amenity().answers.length > 0, CARD.waitMs, 'the amenity\'s answer')
  await (p.port.live() ?? await p.manager.activate()).whenIdle()
  assert.deepEqual(amenity().answers.map((a) => [a.cardId, a.questionId, a.custom]), [[PROJECTED.cardId, PROJECTED.question.id, CARD.answer]], 'the amenity did not get the answer exactly once')
}

export function registerCardCases() {
  // ============================================================== DT-01: admitted in the fenced span, before the rename
  /** [row, point, phase]: the last point before the switch, after the fence's blockers() read. */
  const FENCED = [
    ['just before the pointer write', 'pointer', 'before'],
  ]
  for (const [row, point, phase] of FENCED) {
    caseTest('HT-V2-CARD-DT-01', row, 'an amenity question projected to the quiesced manager ' + row + ' (after both blockers() reads): the pointer does not switch while it is unsettled; once answered, a later job rotates to done', CASE, async (tc) => {
      const { s, p, cards, amenity, source, jobs } = await rotateWithQuestionAt(tc, point, phase)
      jobs.allow = false
      const blocked = await s.home.latest()
      // The recorded manager is the durable pointer's session (the id the fence asks blockers() about).
      const recorded = (await s.home.pointer()).sessionId
      assert.ok((await cards.participant.blockers(recorded)).includes(RBD.blocker.questionWaiting), 'harness: the question is not pending for the recorded manager')
      const unsettled = await s.home.latest()
      assert.equal((await s.home.pointer()).sessionId, source, 'the pointer switched while a projected question was unsettled (journal ' + unsettled?.state + ')')
      assert.equal(CARD.published.includes(unsettled?.state), false, 'the generation went past the switch: ' + unsettled?.state)
      assert.ok(await p.exists(source), 'the source was deleted')
      assert.deepEqual(p.participants[1].changes, [], 'a participant was rebound while the question was unsettled')
      assert.equal(idOf(p.port.live() ?? await p.manager.activate()), source, 'the source is not the manager')

      await answerIt(p, cards, amenity)
      assert.deepEqual(await cards.participant.blockers(source), [], 'harness: the answered question still blocks')
      assert.deepEqual([await s.home.latest(), (await s.home.pointer()).sessionId], [blocked, source], 'harness: an attempt ran with jobs disallowed')
      // A later job: the next real boundary (a compaction and a settled turn; §2.3 trigger), the only one allowed to start an attempt.
      await p.boundary(await p.manager.activate(), undefined, { beforeSettle: () => { jobs.allow = true } })
      const done = await s.home.untilAfter((blocked?.generation ?? 1) - 1, CARD.done, CASE.timeout / 2)
      assert.equal((await s.home.pointer()).sessionId, done.successor.sessionId, 'the done generation\'s successor is not chat.json\'s session')
      assert.equal(idOf(p.port.live() ?? await p.manager.activate()), done.successor.sessionId, 'the done generation\'s successor is not the manager')
    })
  }

  // ============================================================== DT-02: admitted after publication
  const PUBLISHED = [
    ['before the participants are rebound (successor reopened)', 'rebind', 'before'],
  ]
  for (const [row, point, phase] of PUBLISHED) {
    caseTest('HT-V2-CARD-DT-02', row, 'an amenity question projected ' + row + ': the rotation ends done and the question is answerable on the successor (listed for it, answered once, in the successor\'s log)', CASE, async (tc) => {
      const { s, p, cards, amenity } = await rotateWithQuestionAt(tc, point, phase)
      const done = await s.home.until(CARD.done, CARD.waitMs)
      const successor = done.successor.sessionId
      assert.equal((await s.home.pointer()).sessionId, successor, 'harness: the pointer is not on the successor')
      assert.equal(idOf(p.port.live() ?? await p.manager.activate()), successor, 'harness: the successor is not the manager')
      assert.deepEqual(cards.list().filter((c) => c.cardId === PROJECTED.cardId).map((c) => c.sessionId), [successor], 'the question is not listed for the successor')
      await answerIt(p, cards, amenity)
      const stored = await p.events(successor)
      assert.ok(stored.some((e) => e.type === T9.event.user && JSON.stringify(e.data).includes(CARD.answer)), 'the answer is not in the successor\'s log')
    })
  }
}
