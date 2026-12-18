/**
 * C07 integration world: C02's world (../c02/world.mjs: createQuestionCards over the real storage, question table, wake
 * queue, driver and recipients, with fake Agents and a fake board port read through `taskOf`) plus what a C07 case
 * observes. Nothing of the withdrawal is faked: withdrawTask is the question cards' own (the one taskCards forwards to
 * once the board producer is traced; that check is the system file's).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { C02 } from '../c02/names.mjs'
import { WAKE_ORIGIN, json, openWorld } from '../c02/world.mjs'
import { C07 } from './names.mjs'

export { C02, C07, WAKE_ORIGIN, json }
const S = C02.session
const Q = C02.question
export const marker = (label) => 'c07:' + label + ':' + randomUUID()
export const free = (id, text = marker('question-' + id)) => ({ id, question: text })
export const custom = (id, text) => ({ id, selected: [], custom: text })
/** A skip: an empty selection without custom text (ask-card.d.ts). */
export const skip = (id) => ({ id, selected: [] })

/** One card's expected report: every list sorted (the requirement names the ids per list, not their order). */
export function cardReport(cardId, lists = {}) {
  return { ok: true, cardId, ...Object.fromEntries(C07.lists.map((key) => [key, [...(lists[key] ?? [])].sort()])) }
}
/** A report with its cards sorted by cardId and each id list sorted, so it compares by content. */
export function normalized(report) {
  if (report?.ok !== true || !Array.isArray(report.cards)) return report
  const cards = report.cards.map((card) => ({ ...card, ...Object.fromEntries(C07.lists.filter((key) => Array.isArray(card?.[key])).map((key) => [key, [...card[key]].sort()])) }))
  return { ...report, cards: cards.sort((x, y) => String(x?.cardId).localeCompare(String(y?.cardId))) }
}
/** The expected {ok: true, taskId, cards} with `cards` (cardReport values) in normalized order. */
export const taskReport = (taskId, cards) => normalized({ ok: true, taskId, cards })
export const refused = (code) => ({ ok: false, code })

/**
 * One case's world. Adds:
 * - `withdrawTask(taskId)`: the call, then the harness settle; answers {value} or {threw} (a thrown or rejected call is
 *   a defect: the requirement resolves every answer, refusals included);
 * - `unchanged(label, fn)`: fn changed nothing observable (queue, table, deck, list, Session inputs);
 * - `listedOf(sessionId)`: the card ids the owner's pending view lists for that issuer;
 * - `roundMark` / `assertNoRound`: no card wake and no deck-close marker since a mark, main untouched;
 * - `storedCard(cardId)`: the stored card record (its receipts).
 */
export async function c07World(t, options) {
  const w = await openWorld(t, options)
  async function withdrawTask(taskId) {
    let out
    try { out = { value: await w.questions.withdrawTask(taskId) } } catch (error) { out = { threw: { name: error?.name, code: error?.code, message: String(error?.message ?? error) } } }
    await w.settle()
    return out
  }
  /** The answer of a call that must resolve. */
  async function withdrawn(taskId, label) {
    const out = await withdrawTask(taskId)
    assert.equal(out.threw, undefined, label + ': withdrawTask resolves (never throws): ' + json(out))
    return normalized(out.value)
  }
  async function unchanged(label, fn) {
    const before = w.snapshot()
    const result = await fn()
    await w.settle()
    assert.deepEqual(w.snapshot(), before, label + ': nothing written (queue, table, deck, list, Session inputs unchanged)')
    return result
  }
  /** Durable pending records of `sessionId`'s lane of `origin` (handed ones included). */
  const storedOf = (sessionId, origin) => w.store.read().pending.filter((r) => r.target?.sessionId === sessionId && r.origin === origin)
  /** What a completed round would add for `sessionId`: its card wakes and its deck-close markers, counted now. */
  const roundMark = (sessionId) => ({ wakes: w.cardWakes(sessionId).length, markers: storedOf(sessionId, WAKE_ORIGIN.deckClose).length })
  /** Since `mark` (roundMark), and after the delay window: no card wake handed to `sessionId`, no deck-close marker added; main untouched. */
  async function assertNoRound(sessionId, mark, label) {
    await w.clock.advance(C02.clock.windowMs)
    await w.settle()
    assert.deepEqual(roundMark(sessionId), mark, label + ': no round of ' + sessionId + ' completed (no card wake, no deck-close marker)')
    assertMainUntouched(label)
  }
  function assertMainUntouched(label) {
    const main = w.agent(w.main)
    assert.deepEqual(main.followups, [], label + ': main was handed nothing')
    assert.deepEqual(main.requests.flat(), [], label + ': main admitted nothing')
    assert.deepEqual(w.mainActivations, [], label + ': main was never activated')
  }
  /** The card ids listed for issuer `sessionId` (the owner's pending view). */
  const listedOf = (sessionId) => w.questions.list().filter((card) => card.sessionId === sessionId).map((card) => card.cardId).sort()
  /** The stored card record of `cardId` (deep copy; receipts included), or null. */
  const storedCard = (cardId) => w.entries().find(([, value]) => value?.cardId === cardId && value?.deckId === undefined)?.[1] ?? null
  return Object.assign(w, { withdrawTask, withdrawn, unchanged, storedOf, roundMark, assertNoRound, assertMainUntouched, listedOf, storedCard })
}

/** A, B and M each file cards: A two (two questions, then one), B one (two questions), M one; answers {w, card}. */
export async function threeIssuers(t, options) {
  const w = await c07World(t, options)
  const card = {
    A1: await w.ask(S.A, [free(Q.one), free(Q.two)]),
    A2: await w.ask(S.A, [free(Q.one)]),
    B: await w.ask(S.B, [free(Q.one), free(Q.two)]),
    M: await w.ask(S.M, [free(Q.one)]),
  }
  return { w, card }
}
