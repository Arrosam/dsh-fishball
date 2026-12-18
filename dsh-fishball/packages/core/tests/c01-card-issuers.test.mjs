/**
 * C01 (卡片独立于主会话存在 / cards exist independently of the main session; DESIGN §41.2 Q1, §41.6 C01, task book
 * C01). Black box, written from the requirements and the C01 interface only (core's src/ was not read for
 * expectations): M = the main (manager) session, A and B = two board tasks' own ordinary Sessions (distinct ids).
 *
 * Requirement facts restated:
 * - Both roles have Fishball's ask_user and ask_user_withdraw: main through its role setup (unchanged); a task Session
 *   through its task role setup, registered through the S02 guard, so the task copies declare a required string
 *   taskId. A task call is checked by the host: taskId must be an own data property, a non-blank string (else
 *   'task-id-required'), and exactly the task the CALLING session is bound to now (else 'task-not-owned': another
 *   task's, unknown, unbound caller, no port). The issuer recorded is the calling session, never an argument.
 * - A stored card records cardId, questions, the issuing sessionId and, for a task card, its taskId (main's: none). It
 *   survives reopening the store (read back through the store's schema). The listed 'version' covers the issuer. A
 *   provider-projected card (amenity question, 'source') never carries a taskId.
 * - The user's pending view (questions.list(), the asks frame's 'cards') lists main's pending cards and every task
 *   card whose issuing session is still bound to that card's taskId; each item names 'sessionId' and, for a task
 *   card, 'taskId'. Clearing/replacing main's session neither withdraws nor hides task cards.
 * - Withdraw: only the caller's own card (same session AND same task binding; main only main's). Otherwise the answer
 *   is the unknown-card refusal {ok:false, code:'unknown-card'}, with no record change and no change notification. A
 *   permitted withdraw answers {ok:true, cardId, withdrawn, answered, skipped, unknown}; one question withdrawn
 *   removes only that question from the list.
 * - No list, tool result or tool error returned to a caller contains another task's question text.
 * - Native ask_user_question is denied in a task scope (declaration and execution); main has both native
 *   ask_user_question and Fishball's ask_user.
 * Out of scope (C02/C03): the deck UI and answer delivery for task cards.
 *
 * Levels: (1) integration: createQuestionCards over a real question table (./c01/store-world.mjs), the task copies
 * from taskToolDefinitions() executed raw with exec.agent.id (the raw copies refuse by throwing / unknown-card);
 * (2) system: a booted DSH with core (./c01/world.mjs), task Sessions made by the board's taskSessions.create (S04: with a brief, once a port is held), a
 * preset board port, DSH's real tool registry and native user-questions service; calls by model step,
 * ctx.tools.execute and the resolved definition.
 *
 * Case table (EP = equivalence partition, BVA = boundary value, DT = decision table, ST = state transition):
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C01-1 | EP/ST | M, A, B each ask_user with the SAME question id, different text; reopen the store | 3 distinct cardIds; list item and stored record: sessionId M/A/B, taskId none/t_A/t_B, the issuer's own text; pairwise different versions; same after reopen |
 * | C01-1 version | EP | A's stored record rewritten with only the issuer changed (session -> B with t_B; taskId -> t_C with A bound to t_C); reopen | listed under the new issuer with a version different from before |
 * | C01-1 projected | EP | a provider-projected card beside M/A cards | projected item carries its source and no taskId; task card carries no source |
 * | C01-1 frame | EP | the asks events route's first frame | frame.cards equals list(), A's card in it with sessionId and taskId |
 * | C01-2 ask | DT/BVA | task ask_user by A with taskId absent, '', ' ', whitespace, 42, null, ' t_A ', t_B, unknown; B with t_A; unbound X with t_A; main's session with t_A; no exec.agent | thrown; no record, no list change, no notification; the error has no other task's text; control A+t_A accepted |
 * | C01-2 issuer | EP | A's ask_user carrying sessionId: B | refused with nothing stored, or stored with sessionId A / taskId t_A |
 * | C01-2 withdraw | DT | A(t_A) on B's card (whole / one question); A(t_B) on B's; A on M's; M on A's (whole / one); B on A's; unbound X(t_A) on A's; A without / blank taskId on its own; baselines: unknown card by A and by M | each {ok:false, code:'unknown-card'}; nothing changed, no notification, no question text in the answer |
 * | C01-3 | EP/ST | A withdraws one question of its own two-question card; reopen; withdraws the rest; M withdraws one of its own | report {ok:true, cardId, withdrawn:[q], answered:[], skipped:[], unknown:[]}; only that question gone; others' cards intact; notified; the last withdraw (no questionIds) reports the remaining question withdrawn and removes the card |
 * | C01-ST bind | ST | A bound -> unbound -> bound again -> bound to t_C -> t_A rebound to session A2 | listed only while A is bound to t_A; withdraw refused unknown-card while not; record unchanged; A2 cannot withdraw A's card |
 * | C01-ST clear | ST | M replaced by M2 (Clear), then reopen | A's and B's cards still listed unchanged; M2 cannot withdraw them; A still can; M2 issues its own card |
 * | C01-READ | BVA/EP | A's stored record with taskId '', ' ', 42, or with a 'source' beside its taskId; reopen | rejected by the store schema: reopen fails 'invalid-record' or the record is gone and not listed |
 * | C01-NOTICE-a | ST | stored open M/A/B cards; restart with no port; notices start; the port registers (bindingsChanged); then new A and M cards | no notice for the stored cards (neither at start nor when they become listed); one notice per new card; main's message as before |
 * | C01-NOTICE-b | ST/BVA | an announced A card; port withdrawn + registered (1, 2 cycles); republish without change; A moved to t_C and back; new B card; another reload | nothing announced again; B's new card announced exactly once |
 * | C01-NOTICE-c | ST | an announced two-question A card, one question withdrawn, then a reload | the open rest is listed again and not announced again |
 * | C01-OPENSTORED | EP/ST | openStored() while bound, unbound, after withdraw; a projected card | each stored own card with an open question as its list item, also unlisted; no projected card; none once withdrawn; only open questions |
 * | C01-SYS-DECL | EP | one plain turn of M, A | M: ask_user, ask_user_withdraw without taskId, and native ask_user_question; A: both card tools with a required string taskId, no ask_user_question |
 * | C01-SYS-1 | EP | M (ctx.tools.execute), A (model step), B (definition) ask_user, same question id | core's ui.asks.list() holds three cards, issuers M / A+t_A / B+t_B, each with its own text |
 * | C01-SYS-2 | DT/BVA | A's ask_user and ask_user_withdraw with taskId absent, '', ' ', 42, own getter, inherited; t_B, unknown; unbound C with t_C; no port | task-id-required / task-not-owned; view unchanged; no other task's text in the error |
 * | C01-SYS-2 foreign | DT | A(t_A) withdraws B's card; M withdraws A's card; A withdraws M's card | {ok:false, code:'unknown-card'}; view unchanged |
 * | C01-SYS-3 | EP | A withdraws one question of its own two-question card by model step | the report; only that question gone from the view |
 * | C01-SYS-ST | ST | the port drops A's binding, then restores it | A's cards leave the view, then return |
 * | C01-SYS-ST-LIVE | ST | a held asks stream while the port is withdrawn, then registered | a later frame drops A's card, a later one shows it again (core calls bindingsChanged) |
 * | C01-SYS-NATIVE | DT | native ask_user_question by A (step, direct; preset, then Agent-local definition); by M | A: undeclared, refused, nothing reaches the service, local handler never runs; M: one pending request owned by M, answered back; M's ask_user still files a card |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { bootCore } from './support/core-world.mjs'
import { projectedCard } from './asks/composer.mjs'
import { ROUTE } from './asks/constants.mjs'
import { frames, request, routesFor } from './asks/world.mjs'
import { cardWorld, json, readableText } from './c01/store-world.mjs'
import { C01 } from './c01/names.mjs'

const T = C01.tools
const S = C01.session
const TK = C01.task
const Q = C01.question
const ARG = C01.argument
const OPTIONS = Object.freeze({ timeout: 120_000 })
const SYSTEM = Object.freeze({ timeout: 300_000 })
const BOUND = Object.freeze({ [S.A]: TK.A, [S.B]: TK.B })
const marker = (label) => 'C01-' + label + '-' + randomUUID()
const question = (id, text) => ({ id, question: text })
/** A card's questions as [id, text] pairs. */
const pairs = (card) => (card?.questions ?? []).map((q) => [q.id, q.question])
const ids = (card) => (card?.questions ?? []).map((q) => q.id)
const sorted = (list) => [...list].sort()
/** A permitted withdraw's report. */
const report = (cardId, withdrawn) => ({ ok: true, cardId, withdrawn, answered: [], skipped: [], unknown: [] })

/** No text in `out` (a caller's outcome) contains any of `texts`. */
function assertNoText(out, texts, where) {
  const readable = readableText(out)
  for (const text of texts) assert.ok(!readable.includes(text), where + ': the caller reads another card\'s question text: ' + readable)
}

/** M, A and B each file one card; answers {w, text, card}. */
async function threeIssuers(t, { second = false } = {}) {
  const w = await cardWorld(t, { bindings: BOUND })
  const text = { M: marker('M'), A: marker('A'), B: marker('B'), A2: marker('A-second'), M2: marker('M-second') }
  const card = {
    M: await w.mainAsk([question(Q.same, text.M), ...(second ? [question(Q.second, text.M2)] : [])]),
    A: await w.taskAsk(S.A, TK.A, [question(Q.same, text.A), ...(second ? [question(Q.second, text.A2)] : [])]),
    B: await w.taskAsk(S.B, TK.B, [question(Q.same, text.B)]),
  }
  return { w, text, card }
}
// ============================================================================ integration: the store

test('C01-1 M, A and B ask with the same question id: three cards, each recording its own issuer and text, also after the store is reopened; versions differ', OPTIONS, async (t) => {
  const { w, text, card } = await threeIssuers(t)
  assert.equal(new Set(Object.values(card)).size, 3, 'three distinct cardIds: ' + json(card))
  const issuer = { M: { sessionId: w.mainId(), taskId: undefined }, A: { sessionId: S.A, taskId: TK.A }, B: { sessionId: S.B, taskId: TK.B } }
  const check = (when) => {
    const versions = new Set()
    for (const label of ['M', 'A', 'B']) {
      const where = when + ' ' + label
      const item = w.listed(card[label])
      assert.ok(item, where + ': listed in the pending view: ' + json(w.list()))
      assert.deepEqual({ sessionId: item.sessionId, taskId: item.taskId }, issuer[label], where + ': the listed issuer')
      assert.deepEqual(pairs(item), [[Q.same, text[label]]], where + ': the listed question is the issuer\'s own')
      const record = w.stored(card[label])?.value
      assert.ok(record, where + ': stored')
      assert.equal(record.cardId, card[label], where)
      assert.deepEqual({ sessionId: record.sessionId, taskId: record.taskId }, issuer[label], where + ': the stored issuer')
      assert.deepEqual(pairs(record), [[Q.same, text[label]]], where + ': the stored question')
      assert.equal(typeof item.version, 'string', where + ': a version')
      versions.add(item.version)
    }
    assert.equal(versions.size, 3, when + ': the three versions differ')
  }
  check('before reopening')
  await w.restart()
  check('after reopening')
})

test('C01-1 version covers the issuer: a stored task card whose issuer alone is rewritten is listed under the new issuer with another version', OPTIONS, async (t) => {
  const w = await cardWorld(t, { bindings: BOUND })
  const cardId = await w.taskAsk(S.A, TK.A, [question(Q.same, marker('A'))])
  const original = w.listed(cardId)
  const { key, value } = w.stored(cardId)
  // Same card, questions and time; only the issuing session (and its task) changes.
  await w.table().put(key, { ...value, sessionId: S.B, taskId: TK.B })
  await w.restart()
  const moved = w.listed(cardId)
  assert.deepEqual({ sessionId: moved?.sessionId, taskId: moved?.taskId }, { sessionId: S.B, taskId: TK.B }, 'listed under B: ' + json(moved))
  assert.deepEqual(pairs(moved), pairs(original))
  assert.notEqual(moved.version, original.version, 'another issuing session gives another version')
  // Only the task binding changes (A, now bound to t_C, issued it under t_C).
  w.bind(S.A, TK.C)
  await w.table().put(key, { ...value, taskId: TK.C })
  await w.restart()
  const retasked = w.listed(cardId)
  assert.deepEqual({ sessionId: retasked?.sessionId, taskId: retasked?.taskId }, { sessionId: S.A, taskId: TK.C }, 'listed under A / t_C: ' + json(retasked))
  assert.notEqual(retasked.version, original.version, 'another task gives another version')
  assert.notEqual(retasked.version, moved.version)
})

test('C01-1 a provider-projected card is distinct from self-issued cards: it carries its source and never a taskId', OPTIONS, async (t) => {
  const w = await cardWorld(t, { bindings: BOUND })
  const own = { M: await w.mainAsk([question(Q.same, marker('M'))]), A: await w.taskAsk(S.A, TK.A, [question(Q.same, marker('A'))]) }
  w.project([projectedCard(C01.projected.cardId, question(Q.same, marker('P')))])
  const projected = w.listed(C01.projected.cardId)
  assert.ok(projected, 'the projected card is listed: ' + json(w.list()))
  assert.equal(projected.source, C01.projected.source)
  assert.equal(projected.taskId, undefined, 'a projected card carries no taskId: ' + json(projected))
  for (const label of ['M', 'A']) assert.equal(w.listed(own[label])?.source, undefined, label + '\'s own card is not a projected one')
  assert.equal(w.listed(own.A)?.taskId, TK.A)
})

test('C01-1 the asks frame\'s cards are the pending view: a task card appears there with its sessionId and taskId', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t)
  const r = await routesFor(w.questions, () => w.mainId())
  const stream = frames(await r.routes.get(ROUTE.events).fetch(request(ROUTE.events, ROUTE.get)))
  t.after(async () => { await stream.cancel(); await r.dispose() })
  const frame = await stream.next()
  assert.deepEqual(JSON.parse(json(frame.cards)), w.list(), 'frame.cards is list()')
  const a = frame.cards.find((c) => c.cardId === card.A)
  assert.deepEqual({ sessionId: a?.sessionId, taskId: a?.taskId }, { sessionId: S.A, taskId: TK.A }, json(frame.cards))
  const b = frame.cards.find((c) => c.cardId === card.B)
  assert.deepEqual({ sessionId: b?.sessionId, taskId: b?.taskId }, { sessionId: S.B, taskId: TK.B })
})

// DT/BVA: who calls the task ask_user copy and with which taskId; every row but A + t_A is refused.
const ASK_REFUSALS = Object.freeze([
  ['A, taskId absent', S.A, {}], ['A, taskId empty', S.A, { [ARG]: '' }], ['A, taskId one space', S.A, { [ARG]: ' ' }],
  ['A, taskId whitespace', S.A, { [ARG]: ' \t\n ' }], ['A, taskId number', S.A, { [ARG]: 42 }], ['A, taskId null', S.A, { [ARG]: null }],
  ['A, its own id padded (never trimmed)', S.A, { [ARG]: ' ' + TK.A + ' ' }], ['A, B\'s task id', S.A, { [ARG]: TK.B }],
  ['A, an unknown task id', S.A, { [ARG]: TK.unknown }], ['B, A\'s task id', S.B, { [ARG]: TK.A }],
  ['an unbound session, A\'s task id', S.X, { [ARG]: TK.A }], ['main\'s session, A\'s task id', 'main', { [ARG]: TK.A }],
  ['no Agent, A\'s task id', null, { [ARG]: TK.A }],
])

test('C01-2 ask: a task copy refuses a missing, blank, non-string or foreign taskId and any caller not bound to it; nothing stored, no notification, no other task\'s text in the error', OPTIONS, async (t) => {
  const { w, text } = await threeIssuers(t)
  for (const [label, caller, args] of ASK_REFUSALS) {
    const own = marker('refused')
    const sessionId = caller === 'main' ? w.mainId() : caller
    const out = await w.unchanged(label, () => w.taskCall(sessionId, T.ask, { ...args, questions: [question(Q.same, own)] }))
    assert.notEqual(out.error, undefined, label + ': ask_user is refused by a throw, got ' + json(out.value))
    assertNoText(out, [text.B, text.A, text.M].filter((x) => sessionId !== S.A || x !== text.A), label)
  }
  // Control: the same call with A's own binding is accepted.
  const cardId = await w.taskAsk(S.A, TK.A, [question(Q.third, marker('control'))])
  assert.equal(w.listed(cardId)?.sessionId, S.A)
})

test('C01-2 issuer: an argument naming another session never becomes the issuer', OPTIONS, async (t) => {
  const w = await cardWorld(t, { bindings: BOUND })
  const before = w.snapshot()
  const out = await w.taskCall(S.A, T.ask, { [ARG]: TK.A, sessionId: S.B, questions: [question(Q.same, marker('claims-B'))] })
  if (out.error !== undefined) return assert.deepEqual(w.snapshot(), before, 'refused: nothing stored')
  const record = w.stored(out.value.cardId)?.value
  assert.deepEqual({ sessionId: record?.sessionId, taskId: record?.taskId }, { sessionId: S.A, taskId: TK.A }, 'the calling session issued it: ' + json(record))
})

test('C01-2 withdraw: a card is withdrawable only by its own issuer; every other caller gets the unknown-card refusal with no record change and no notification', OPTIONS, async (t) => {
  const { w, text, card } = await threeIssuers(t, { second: true })
  const task = (sessionId, args) => () => w.taskCall(sessionId, T.withdraw, args)
  const main = (args) => () => w.mainCall(T.withdraw, args)
  const rows = [
    ['A (t_A) withdraws B\'s card', task(S.A, { [ARG]: TK.A, cardId: card.B })],
    ['A (t_A) withdraws one question of B\'s card', task(S.A, { [ARG]: TK.A, cardId: card.B, questionIds: [Q.same] })],
    ['A claiming t_B withdraws B\'s card', task(S.A, { [ARG]: TK.B, cardId: card.B })],
    ['A (t_A) withdraws M\'s card', task(S.A, { [ARG]: TK.A, cardId: card.M })],
    ['M withdraws A\'s card', main({ cardId: card.A })],
    ['M withdraws one question of A\'s card', main({ cardId: card.A, questionIds: [Q.same] })],
    ['B (t_B) withdraws A\'s card', task(S.B, { [ARG]: TK.B, cardId: card.A })],
    ['B claiming t_A withdraws A\'s card', task(S.B, { [ARG]: TK.A, cardId: card.A })],
    ['an unbound session (t_A) withdraws A\'s card', task(S.X, { [ARG]: TK.A, cardId: card.A })],
    ['no Agent (t_A) withdraws A\'s card', () => w.taskCall(null, T.withdraw, { [ARG]: TK.A, cardId: card.A })],
    ['A without taskId withdraws its own card', task(S.A, { cardId: card.A })],
    ['A with a blank taskId withdraws its own card', task(S.A, { [ARG]: ' ', cardId: card.A })],
    ['baseline: A (t_A) withdraws an unknown card', task(S.A, { [ARG]: TK.A, cardId: C01.unknownCardId })],
    ['baseline: M withdraws an unknown card', main({ cardId: C01.unknownCardId })],
  ]
  for (const [label, call] of rows) {
    const out = await w.unchanged(label, call)
    assert.equal(out.error, undefined, label + ': answered, not thrown: ' + readableText(out))
    assert.deepEqual(out.value, C01.unknownCard, label)
    assertNoText(out, Object.values(text), label)
  }
  for (const label of ['M', 'A', 'B']) assert.ok(w.listed(card[label]), label + '\'s card is still listed')
})

test('C01-3 A withdraws one question of its own two-question card: only that question disappears; the report names it; the rest withdraws the card; main withdraws its own as before', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t, { second: true })
  const others = { M: w.listed(card.M), B: w.listed(card.B) }
  const notes = w.notes()
  const out = await w.taskCall(S.A, T.withdraw, { [ARG]: TK.A, cardId: card.A, questionIds: [Q.same] })
  assert.deepEqual(out.value, report(card.A, [Q.same]), readableText(out))
  assert.deepEqual(ids(w.listed(card.A)), [Q.second], 'only the withdrawn question left the card')
  assert.deepEqual(ids(w.stored(card.A)?.value), [Q.same, Q.second], 'the record keeps its questions (withdrawal is not deletion of the card)')
  assert.ok(w.notes() > notes, 'the change is notified')
  assert.deepEqual({ M: w.listed(card.M), B: w.listed(card.B) }, others, 'M\'s and B\'s cards are unchanged')
  await w.restart()
  assert.deepEqual(ids(w.listed(card.A)), [Q.second], 'still withdrawn after reopening')
  const rest = await w.taskCall(S.A, T.withdraw, { [ARG]: TK.A, cardId: card.A })
  assert.equal(rest.value?.ok, true, readableText(rest))
  assert.ok(rest.value.withdrawn.includes(Q.second), 'the rest is withdrawn: ' + readableText(rest))
  assert.equal(w.listed(card.A), null, 'no pending question left: the card is not listed')
  const mine = await w.mainCall(T.withdraw, { cardId: card.M, questionIds: [Q.second] })
  assert.deepEqual(mine.value, report(card.M, [Q.second]), readableText(mine))
  assert.deepEqual(ids(w.listed(card.M)), [Q.same])
  assert.deepEqual(ids(w.listed(card.B)), [Q.same])
})
test('C01-ST binding: a task card is listed and withdrawable only while its issuing session is bound to its task', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t, { second: true })
  const record = w.stored(card.A).value
  const original = w.listed(card.A)
  const refusedWhile = async (state, sessionId, taskId) => {
    const out = await w.unchanged(state + ': withdraw', () => w.taskCall(sessionId, T.withdraw, { [ARG]: taskId, cardId: card.A, questionIds: [Q.same] }))
    assert.deepEqual(out.value, C01.unknownCard, state + ': ' + readableText(out))
  }
  const hidden = (state) => {
    assert.equal(w.listed(card.A), null, state + ': A\'s card is not listed: ' + json(w.list()))
    assert.ok(w.listed(card.B) && w.listed(card.M), state + ': B\'s and M\'s cards stay listed')
    assert.deepEqual(w.stored(card.A)?.value, record, state + ': A\'s record is unchanged')
  }
  // bound -> unbound
  w.unbind(S.A)
  hidden('A unbound')
  await refusedWhile('A unbound', S.A, TK.A)
  // unbound -> bound again
  w.bind(S.A, TK.A)
  assert.deepEqual(w.listed(card.A), original, 'A bound again: listed as before')
  // bound to another task
  w.bind(S.A, TK.C)
  hidden('A bound to t_C')
  await refusedWhile('A bound to t_C, claiming t_A', S.A, TK.A)
  await refusedWhile('A bound to t_C, with t_C', S.A, TK.C)
  // t_A reassigned to another session A2
  w.bind(S.A2, TK.A)
  hidden('t_A bound to A2')
  await refusedWhile('A2 (t_A) on A\'s card', S.A2, TK.A)
  const fresh = await w.taskAsk(S.A2, TK.A, [question(Q.same, marker('A2'))])
  assert.deepEqual({ sessionId: w.listed(fresh)?.sessionId, taskId: w.listed(fresh)?.taskId }, { sessionId: S.A2, taskId: TK.A }, 'A2 files its own card')
  // back to the original binding
  w.unbind(S.A2)
  w.bind(S.A, TK.A)
  assert.deepEqual(w.listed(card.A), original, 'A bound to t_A again: listed')
  assert.equal(w.listed(fresh), null, 'A2 is no longer bound: its card is not listed')
  const out = await w.taskCall(S.A, T.withdraw, { [ARG]: TK.A, cardId: card.A, questionIds: [Q.same] })
  assert.deepEqual(out.value, report(card.A, [Q.same]), readableText(out))
})

test('C01-ST clear: replacing main\'s session neither withdraws nor hides task cards, also after reopening; the new main cannot withdraw them', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t, { second: true })
  const before = { A: w.listed(card.A), B: w.listed(card.B) }
  w.clearMain(S.M2)
  assert.deepEqual({ A: w.listed(card.A), B: w.listed(card.B) }, before, 'after Clear: A\'s and B\'s cards listed unchanged')
  await w.restart()
  assert.deepEqual({ A: w.listed(card.A), B: w.listed(card.B) }, before, 'after Clear and reopening: unchanged')
  const out = await w.unchanged('M2 withdraws A\'s card', () => w.mainCall(T.withdraw, { cardId: card.A }))
  assert.deepEqual(out.value, C01.unknownCard, readableText(out))
  const own = await w.mainAsk([question(Q.same, marker('M2'))])
  assert.equal(w.listed(own)?.sessionId, S.M2, 'the new main files its own card')
  assert.equal(w.listed(own)?.taskId, undefined)
  const mine = await w.taskCall(S.A, T.withdraw, { [ARG]: TK.A, cardId: card.A, questionIds: [Q.second] })
  assert.deepEqual(mine.value, report(card.A, [Q.second]), 'A still withdraws its own: ' + readableText(mine))
  assert.deepEqual(ids(w.listed(card.A)), [Q.same])
  assert.deepEqual(w.listed(card.B), before.B)
})

// BVA/EP of a stored task record's ownership fields: each is malformed for the store's schema.
const MALFORMED = Object.freeze([
  ['taskId empty', (value) => ({ ...value, taskId: '' })],
  ['taskId one space', (value) => ({ ...value, taskId: ' ' })],
  ['taskId whitespace', (value) => ({ ...value, taskId: ' \t ' })],
  ['taskId a number', (value) => ({ ...value, taskId: 42 })],
  ['both source and taskId', (value) => ({ ...value, source: C01.projected.source })],
])
for (const [label, mutate] of MALFORMED) {
  test('C01-READ a stored task card with ' + label + ' is rejected by the store\'s schema on reopening', OPTIONS, async (t) => {
    const w = await cardWorld(t, { bindings: BOUND })
    const cardId = await w.taskAsk(S.A, TK.A, [question(Q.same, marker('A'))])
    const { key, value } = w.stored(cardId)
    await w.table().put(key, mutate(value))
    let failure = null
    try { await w.restart() } catch (error) { failure = error }
    if (failure) return assert.equal(failure.code, C01.code.invalidRecord, label + ': reopening fails on the invalid record: ' + String(failure?.message ?? failure))
    assert.equal(w.stored(cardId), null, label + ': the malformed record is not read back')
    assert.equal(w.listed(cardId), null, label + ': and not listed')
  })
}
// ============================================================================ integration: the owner's new-question notices
// Rule (the owner): loading persisted rows is not an arrival; a row already announced is never announced again while
// its card stays open. C01 lists a task card only while the port says its session is bound, so a port registering
// late or reloading must not look like an arrival.

const NONE = Object.freeze({})
/** A card with one headed question (its single notice title is the header). */
const headed = (id, label) => ({ id, header: marker(label + '-H'), question: marker(label) })

test('C01-NOTICE-a stored open cards: core starts before the port registers; when the port registers and the task cards become listed nothing is announced; a new task card is then announced once, and a new main card as before', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t)
  // Restart: the stored cards load while no port is held (no session is any task's).
  w.state.bindings = new Map()
  await w.restart()
  assert.equal(w.listed(card.A), null, 'precondition: without a port A\'s card is not listed')
  const notices = await w.startNotices()
  await w.settle()
  assert.deepEqual(notices.sent(), [], 'loading stored rows is not an arrival')
  w.publishBindings(BOUND)
  await w.settle()
  assert.ok(w.listed(card.A) && w.listed(card.B) && w.listed(card.M), 'precondition: after the port registers every stored card is listed')
  assert.deepEqual(notices.sent(), [], 'the port registering is not an arrival of the stored task cards')
  const fresh = headed(Q.third, 'notice-a-A')
  await w.taskAsk(S.A, TK.A, [fresh])
  await w.settle()
  assert.equal(notices.sent().length, 1, 'a new task card is announced exactly once: ' + json(notices.sent()))
  const main = headed(Q.third, 'notice-a-M')
  await w.mainAsk([main])
  await w.settle()
  assert.equal(notices.sent().length, 2, json(notices.sent()))
  assert.equal(notices.sent()[1].message, C01.notice.single(main.header), 'main\'s card is announced as before')
})

test('C01-NOTICE-b board reload: the port withdrawn and registered again (twice), and a republish without change, never announce an already announced open card again; a new card filed while the port is held is announced once', OPTIONS, async (t) => {
  const w = await cardWorld(t, { bindings: BOUND })
  const notices = await w.startNotices()
  const a = await w.taskAsk(S.A, TK.A, [headed(Q.same, 'notice-b-A')])
  await w.settle()
  assert.equal(notices.sent().length, 1, 'A\'s new card is announced: ' + json(notices.sent()))
  const main = headed(Q.same, 'notice-b-M')
  await w.mainAsk([main])
  await w.settle()
  assert.deepEqual(notices.sent().map((n) => n.message).slice(1), [C01.notice.single(main.header)], 'main\'s card is announced as before')
  for (const cycle of [1, 2]) {
    w.publishBindings(NONE)
    await w.settle()
    assert.equal(w.listed(a), null, 'cycle ' + cycle + ': precondition: the port is gone, A\'s card is not listed')
    w.publishBindings(BOUND)
    await w.settle()
    assert.ok(w.listed(a), 'cycle ' + cycle + ': precondition: the port is back, A\'s card is listed')
    assert.equal(notices.sent().length, 2, 'cycle ' + cycle + ': nothing announced again: ' + json(notices.sent()))
  }
  w.publishBindings(BOUND)
  await w.settle()
  assert.equal(notices.sent().length, 2, 'a republish without change announces nothing')
  // A's binding moves away and back: its open card is still not new.
  w.publishBindings({ [S.A]: TK.C, [S.B]: TK.B })
  await w.settle()
  w.publishBindings(BOUND)
  await w.settle()
  assert.equal(notices.sent().length, 2, 'A rebound to its task: nothing announced again')
  await w.taskAsk(S.B, TK.B, [headed(Q.same, 'notice-b-B')])
  await w.settle()
  assert.equal(notices.sent().length, 3, 'B\'s new card is announced exactly once: ' + json(notices.sent()))
  w.publishBindings(NONE)
  w.publishBindings(BOUND)
  await w.settle()
  assert.equal(notices.sent().length, 3, 'nothing more after another reload')
})

test('C01-NOTICE-c an announced task card with one of its questions withdrawn: after a port reload its open rest is listed again but not announced again', OPTIONS, async (t) => {
  const w = await cardWorld(t, { bindings: BOUND })
  const notices = await w.startNotices()
  const a = await w.taskAsk(S.A, TK.A, [headed(Q.same, 'notice-c-A'), headed(Q.second, 'notice-c-A2')])
  await w.settle()
  assert.equal(notices.sent().length, 1, json(notices.sent()))
  assert.deepEqual((await w.taskCall(S.A, T.withdraw, { [ARG]: TK.A, cardId: a, questionIds: [Q.same] })).value, report(a, [Q.same]))
  w.publishBindings(NONE)
  w.publishBindings(BOUND)
  await w.settle()
  assert.deepEqual(ids(w.listed(a)), [Q.second], 'precondition: the open rest is listed again')
  assert.equal(notices.sent().length, 1, 'the open rest of an announced card is not announced again')
})

test('C01-OPENSTORED openStored() answers every stored own card with an open question as its list item, also while not listed; never a projected card; not once withdrawn', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t, { second: true })
  w.project([projectedCard(C01.projected.cardId, question(Q.same, marker('P')))])
  const listed = { M: w.listed(card.M), A: w.listed(card.A), B: w.listed(card.B) }
  const stored = (cardId) => w.openStored().find((c) => c.cardId === cardId) ?? null
  for (const label of ['M', 'A', 'B']) assert.deepEqual(stored(card[label]), listed[label], label + ' bound: as listed')
  assert.equal(stored(C01.projected.cardId), null, 'a projected card is not a stored own card')
  w.publishBindings({ [S.B]: TK.B })
  assert.equal(w.listed(card.A), null, 'precondition: A unbound, not listed')
  assert.deepEqual(stored(card.A), listed.A, 'A unbound: still answered by openStored()')
  w.publishBindings(BOUND)
  assert.equal((await w.taskCall(S.A, T.withdraw, { [ARG]: TK.A, cardId: card.A })).value?.ok, true)
  assert.equal(stored(card.A), null, 'withdrawn: no open question left')
  assert.deepEqual(stored(card.B), listed.B)
  assert.equal((await w.mainCall(T.withdraw, { cardId: card.M, questionIds: [Q.same] })).value?.ok, true)
  assert.deepEqual(ids(stored(card.M)), [Q.second], 'only the open question of main\'s card')
})

// ============================================================================ system: a booted DSH with core

describe('C01 system: a booted DSH with core', () => {
  const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c01', 'world.mjs'), overlay: Object.freeze([C01.boardOff]), portKind: 'full', frameMs: 10_000 })
  const V = C01.via
  const H = {}
  before(async () => {
    H.h = await bootCore(undefined, { extension: SYS.extension, overlay: SYS.overlay })
    H.surface = await H.h.call('surfaceC01')
    H.M = (await H.h.call('ensure')).id
    H.ready = H.surface.taskSessions === 'function' && H.surface.port === 'function'
    if (!H.ready) return
    // S04: create needs a held port (with bindTaskSession) to bind through; the preset bindings below replace this one.
    assert.deepEqual(await bindPort({}), { ok: true }, 'harness: an empty preset port before the task creates')
    for (const label of ['A', 'B', 'C']) {
      const out = await H.h.call('createTask', { taskId: TK[label] })
      assert.equal(out.live, true, 'harness: task ' + label + ' is live: ' + json(out))
      H[label] = out.sessionId
    }
    assert.equal(new Set([H.M, H.A, H.B, H.C]).size, 4, 'harness: four distinct sessions')
    assert.deepEqual(await bindPort(defaultBindings()), { ok: true }, 'harness: the preset port binds t_A -> A and t_B -> B (C stays unbound)')
  })
  after(() => H.h?.stop())

  const defaultBindings = () => ({ [TK.A]: H.A, [TK.B]: H.B })
  async function bindPort(bindings) {
    await H.h.call('portWithdraw')
    return H.h.call('portRegister', { kind: SYS.portKind, bindings })
  }
  function requireWorld() {
    assert.ok(H.ready, 'fishballInstance.taskSessions.create and taskPort.register are offered: ' + json(H.surface))
  }
  const cardCall = (sessionId, via, name, args, argsShape) => H.h.call('cardCall', { sessionId, via, name, args, ...(argsShape ? { argsShape } : {}) })
  /** The user's pending view: the cards of the first frame of core's asks events route (owner cookie). */
  async function cards() {
    const probe = await JsonSseProbe.world(H.h, ROUTE.events)
    try {
      assert.ok(await probe.wait((messages) => messages.length > 0, SYS.frameMs), 'a frame on ' + ROUTE.events)
      return probe.messages[0].cards
    } finally { await probe.close() }
  }
  const byText = (list, text) => list.find((c) => (c.questions ?? []).some((q) => q.question === text)) ?? null
  const byId = (list, cardId) => list.find((c) => c.cardId === cardId) ?? null

  /** An answered (not refused) call's value. */
  function answered(out, where) {
    const at = where + ' [' + out.via + ']: ' + json(out)
    if (out.via === V.definition) {
      assert.equal(out.resolved, true, at + ': DSH resolves the tool')
      assert.equal(out.threw, false, at)
      return out.value
    }
    if (out.via === V.step) assert.equal(out.declared, true, at + ': declared to the model')
    assert.equal(out.isError, false, at)
    return out.value
  }
  /** A refusal with `code`; answers the readable text of it. */
  function refused(out, code, where) {
    const at = where + ' [' + out.via + ']: ' + json(out)
    if (out.via === V.definition) {
      assert.equal(out.resolved, true, at + ': DSH resolves the tool')
      assert.equal(out.threw, true, at + ': refused by a throw')
      assert.equal(out.code, code, at)
    } else {
      assert.equal(out.isError, true, at)
      assert.equal(out.info?.code, code, at + ': error.info.code')
    }
    return json(out)
  }
  /** One ask_user by `sessionId` (a task adds its taskId); answers the listed card holding `text`. */
  async function sysAsk(sessionId, taskId, via, questions) {
    const args = taskId === undefined ? { questions } : { [ARG]: taskId, questions }
    answered(await cardCall(sessionId, via, T.ask, args), 'ask_user by ' + sessionId)
    const card = byText(await cards(), questions[0].question)
    assert.ok(card, 'the card is in the user\'s pending view')
    return card
  }

  const shapeOf = (parameters) => ({ props: Object.keys(parameters?.properties ?? {}), required: parameters?.required ?? [] })

  test('C01-SYS-DECL main declares ask_user, ask_user_withdraw (no taskId) and native ask_user_question; a task declares both card tools with a required string taskId and no ask_user_question', SYSTEM, async () => {
    requireWorld()
    const main = await H.h.call('cardDeclared', { sessionId: H.M })
    const mainNames = main.declared.map((d) => d.name)
    assert.deepEqual(sorted(mainNames), sorted([T.ask, T.withdraw, C01.native]), 'main declares each once: ' + json(mainNames))
    for (const { name, parameters } of main.declared.filter((d) => d.name !== C01.native)) {
      assert.ok(!shapeOf(parameters).props.includes(ARG), 'main\'s ' + name + ' declares no taskId: ' + json(parameters))
    }
    const task = await H.h.call('cardDeclared', { sessionId: H.A })
    const taskNames = task.declared.map((d) => d.name)
    assert.deepEqual(sorted(taskNames), sorted([T.ask, T.withdraw]), 'the task declares both card tools and not ' + C01.native + ': ' + json(taskNames))
    assert.ok(!task.resolved.includes(C01.native), 'the task resolves no ' + C01.native + ': ' + json(task.resolved))
    for (const { name, parameters } of task.declared) {
      const shape = shapeOf(parameters)
      assert.ok(shape.props.includes(ARG) && shape.required.includes(ARG), 'task ' + name + ' requires taskId: ' + json(parameters))
      assert.equal(parameters.properties[ARG].type, 'string', 'task ' + name + ': taskId is a string')
    }
  })

  test('C01-SYS-1 M, A and B file cards with the same question id; core\'s pending view names each issuer and holds its own text', SYSTEM, async () => {
    requireWorld()
    const text = { M: marker('sys-M'), A: marker('sys-A'), B: marker('sys-B') }
    const card = {
      M: await sysAsk(H.M, undefined, V.native, [question(Q.same, text.M)]),
      A: await sysAsk(H.A, TK.A, V.step, [question(Q.same, text.A)]),
      B: await sysAsk(H.B, TK.B, V.definition, [question(Q.same, text.B)]),
    }
    assert.equal(new Set([card.M.cardId, card.A.cardId, card.B.cardId]).size, 3)
    assert.deepEqual({ sessionId: card.M.sessionId, taskId: card.M.taskId }, { sessionId: H.M, taskId: undefined }, json(card.M))
    assert.deepEqual({ sessionId: card.A.sessionId, taskId: card.A.taskId }, { sessionId: H.A, taskId: TK.A }, json(card.A))
    assert.deepEqual({ sessionId: card.B.sessionId, taskId: card.B.taskId }, { sessionId: H.B, taskId: TK.B }, json(card.B))
    for (const label of ['M', 'A', 'B']) assert.deepEqual(pairs(card[label]), [[Q.same, text[label]]], label)
  })

  // DT/BVA through the S02 guard: [label, caller, args beside the tool's own, path, argsShape, code].
  const GUARD_ROWS = () => [
    ['taskId absent', H.A, {}, V.native, undefined, C01.code.required],
    ['taskId empty', H.A, { [ARG]: '' }, V.native, undefined, C01.code.required],
    ['taskId one space', H.A, { [ARG]: ' ' }, V.definition, undefined, C01.code.required],
    ['taskId a number', H.A, { [ARG]: 42 }, V.definition, undefined, C01.code.required],
    ['taskId an own getter of t_A', H.A, {}, V.definition, { kind: C01.argsShape.getter, taskId: TK.A }, C01.code.required],
    ['taskId inherited t_A', H.A, {}, V.definition, { kind: C01.argsShape.inherited, taskId: TK.A }, C01.code.required],
    ['B\'s task id', H.A, { [ARG]: TK.B }, V.native, undefined, C01.code.notOwned],
    ['B\'s task id (model step)', H.A, { [ARG]: TK.B }, V.step, undefined, C01.code.notOwned],
    ['an unknown task id', H.A, { [ARG]: TK.unknown }, V.definition, undefined, C01.code.notOwned],
    ['unbound C with its own set-up id', H.C, { [ARG]: TK.C }, V.native, undefined, C01.code.notOwned],
    ['unbound C with A\'s id', H.C, { [ARG]: TK.A }, V.definition, undefined, C01.code.notOwned],
  ]

  test('C01-SYS-2 the task copies refuse a missing or foreign taskId (task-id-required / task-not-owned); the view is unchanged and no error carries another task\'s text', SYSTEM, async () => {
    requireWorld()
    const secret = { B: marker('sys-B-secret'), A: marker('sys-A-own') }
    const own = await sysAsk(H.A, TK.A, V.native, [question(Q.same, secret.A)])
    await sysAsk(H.B, TK.B, V.native, [question(Q.same, secret.B)])
    const before = await cards()
    for (const [label, caller, args, via, shape, code] of GUARD_ROWS()) {
      const ask = await cardCall(caller, via, T.ask, { ...args, questions: [question(Q.same, marker('refused'))] }, shape)
      assert.ok(!refused(ask, code, 'ask_user ' + label).includes(secret.B), label + ': the error carries B\'s text')
      const withdraw = await cardCall(caller, via, T.withdraw, { ...args, cardId: own.cardId }, shape)
      assert.ok(!refused(withdraw, code, 'ask_user_withdraw ' + label).includes(secret.B), label)
    }
    // No port held: every task call is task-not-owned.
    await H.h.call('portWithdraw')
    try {
      refused(await cardCall(H.A, V.native, T.ask, { [ARG]: TK.A, questions: [question(Q.same, marker('no-port'))] }), C01.code.notOwned, 'ask_user without a port')
      refused(await cardCall(H.A, V.native, T.withdraw, { [ARG]: TK.A, cardId: own.cardId }), C01.code.notOwned, 'ask_user_withdraw without a port')
    } finally { assert.deepEqual(await bindPort(defaultBindings()), { ok: true }) }
    assert.deepEqual(await cards(), before, 'no refused call changed the user\'s pending view')
  })

  test('C01-SYS-2 foreign withdraw: the guard passes but the card is not the caller\'s: unknown-card, view unchanged', SYSTEM, async () => {
    requireWorld()
    const text = { M: marker('sys-fw-M'), A: marker('sys-fw-A'), B: marker('sys-fw-B') }
    const card = {
      M: await sysAsk(H.M, undefined, V.native, [question(Q.same, text.M)]),
      A: await sysAsk(H.A, TK.A, V.native, [question(Q.same, text.A)]),
      B: await sysAsk(H.B, TK.B, V.native, [question(Q.same, text.B)]),
    }
    const before = await cards()
    const rows = [
      ['A (t_A) withdraws B\'s card', H.A, { [ARG]: TK.A, cardId: card.B.cardId }],
      ['A (t_A) withdraws M\'s card', H.A, { [ARG]: TK.A, cardId: card.M.cardId }],
      ['M withdraws A\'s card', H.M, { cardId: card.A.cardId }],
      ['B (t_B) withdraws A\'s card', H.B, { [ARG]: TK.B, cardId: card.A.cardId }],
    ]
    for (const [label, caller, args] of rows) {
      for (const via of [V.native, V.definition]) {
        const out = await cardCall(caller, via, T.withdraw, args)
        const value = answered(out, label)
        assert.deepEqual(value, C01.unknownCard, label + ' [' + via + ']')
        for (const t of Object.values(text)) assert.ok(!json(out).includes(t), label + ': no question text in the answer')
      }
    }
    assert.deepEqual(await cards(), before, 'nothing withdrawn')
  })

  test('C01-SYS-3 A withdraws one question of its own two-question card by a model step: the report names it and only it leaves the view', SYSTEM, async () => {
    requireWorld()
    const card = await sysAsk(H.A, TK.A, V.native, [question(Q.same, marker('sys-3a')), question(Q.second, marker('sys-3b'))])
    const others = (await cards()).filter((c) => c.cardId !== card.cardId)
    const out = await cardCall(H.A, V.step, T.withdraw, { [ARG]: TK.A, cardId: card.cardId, questionIds: [Q.same] })
    assert.deepEqual(answered(out, 'A withdraws one'), report(card.cardId, [Q.same]))
    const after = await cards()
    assert.deepEqual(ids(byId(after, card.cardId)), [Q.second], 'only the withdrawn question left')
    assert.deepEqual(after.filter((c) => c.cardId !== card.cardId), others, 'every other card is unchanged')
  })

  test('C01-SYS-ST the board drops A\'s binding: A\'s cards leave the user\'s view; restored, they return', SYSTEM, async () => {
    requireWorld()
    const card = await sysAsk(H.A, TK.A, V.native, [question(Q.same, marker('sys-st'))])
    const b = await sysAsk(H.B, TK.B, V.native, [question(Q.same, marker('sys-st-b'))])
    try {
      assert.deepEqual(await bindPort({ [TK.B]: H.B }), { ok: true })
      const unbound = await cards()
      assert.equal(byId(unbound, card.cardId), null, 'A unbound: its card is not listed')
      assert.deepEqual(byId(unbound, b.cardId), b, 'B\'s card stays')
      assert.ok(unbound.every((c) => c.sessionId !== H.A), 'no card of A is listed')
    } finally { assert.deepEqual(await bindPort(defaultBindings()), { ok: true }) }
    assert.deepEqual(byId(await cards(), card.cardId), card, 'bound again: listed as before')
  })

  test('C01-SYS-NATIVE native ask_user_question: a task never declares or executes it (preset or Agent-local); main asks natively and still files Fishball cards', SYSTEM, async () => {
    requireWorld()
    const count = async () => (await H.h.call('questions')).length
    const before = await count()
    const attempt = async (label) => {
      for (const via of ['step', 'direct']) {
        const out = await H.h.call('attempt', { sessionId: H.A, via, args: { questions: [question(Q.same, marker(label))] } })
        const where = label + ' (' + via + '): ' + json(out)
        assert.equal(out.settled, true, where + ': never waits for a human')
        assert.equal(out.isError, true, where + ': refused')
        if (via === 'step') assert.ok(!(out.declarations ?? []).some((d) => d.name === C01.native), where + ': not declared')
        assert.equal(await count(), before, where + ': nothing reached the native service')
      }
    }
    await attempt('task-native')
    const local = { key: randomUUID(), description: marker('task-local') }
    assert.deepEqual(await H.h.call('define', { sessionId: H.A, ...local }), { ok: true }, 'harness: an Agent-local ask_user_question on A')
    try { await attempt('task-local') } finally { await H.h.call('undefine', { key: local.key }) }
    assert.deepEqual(await H.h.call('handled'), [], 'the Agent-local handler never ran')
    // Main: one pending native request owned by M, answered back to the caller.
    const asked = question(Q.same, marker('main-native'))
    const callId = await H.h.call('begin', { sessionId: H.M, via: 'direct', args: { questions: [asked] } })
    const list = await H.h.call('waitQuestions', { count: before + 1 })
    const entry = list.at(-1)
    assert.equal(entry?.sessionId, H.M, 'main owns the native request: ' + json(entry))
    const reply = marker('main-native-answer')
    await H.h.call('answer', { index: entry.index, answer: { answers: [{ id: asked.id, selected: [], custom: reply }] } })
    const done = await H.h.call('finish', { callId })
    assert.equal(done.isError, false, json(done))
    assert.ok(String(done.text).includes(reply), 'the answer returns to main: ' + done.text)
    const card = await sysAsk(H.M, undefined, V.native, [question(Q.same, marker('main-card'))])
    assert.equal(card.sessionId, H.M, 'main still files Fishball cards')
  })
  test('C01-SYS-ST-LIVE core publishes binding changes: a held asks stream drops A\'s card when the port is withdrawn and shows it again when the port registers', SYSTEM, async () => {
    requireWorld()
    const card = await sysAsk(H.A, TK.A, V.native, [question(Q.same, marker('sys-live'))])
    const probe = await JsonSseProbe.world(H.h, ROUTE.events)
    try {
      const has = (frame) => frame.cards.some((c) => c.cardId === card.cardId)
      const after = (from, pred) => probe.wait((messages) => messages.slice(from).some(pred), SYS.frameMs)
      assert.ok(await after(0, has), 'the first frame lists A\'s card')
      let mark = probe.messages.length
      await H.h.call('portWithdraw')
      assert.ok(await after(mark, (f) => !has(f)), 'a frame after the port is withdrawn no longer lists A\'s card: ' + json(probe.messages.slice(mark).map((f) => f.cards.length)))
      mark = probe.messages.length
      assert.deepEqual(await H.h.call('portRegister', { kind: SYS.portKind, bindings: defaultBindings() }), { ok: true })
      assert.ok(await after(mark, has), 'a frame after the port registers lists A\'s card again')
    } finally {
      await probe.close()
      await bindPort(defaultBindings())
    }
  })
})
