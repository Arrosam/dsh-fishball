/**
 * HT-RBD (questions): createQuestionCards(deps).participant (src/asks/questions.js; ARCHITECTURE.md §4 "ask cards"
 * row, §5.1) over a real dsh-storage-domain table, as ../asks/world.mjs builds it, except that the owned manager
 * session is a variable: a rotation hands ownership from change.from to change.to. The live manager is a stand-in
 * whose replies DSH "admits" when the case says so. Observed: the participant, list(), useApproval and the
 * ask_user_withdraw tool of a session. Requirements (the block's interface spec):
 * - blockers(managerId): rebind-card-outbox when a stored card of managerId has a reply not yet admitted;
 *   rebind-card-open when a stored card of managerId is not settled; cards of other sessions never block;
 * - blockers(managerId) also: rebind-question-waiting while an amenity's question projected to the manager (the
 *   waiting rows' questions(), shown when managerSessionId() === managerId and managerId is owned) is still pending,
 *   i.e. not answered, queued or withdrawn; once its reply is queued the stored card gives rebind-card-outbox
 *   (the owner, 2026-12-06);
 * - rebind(change): settled cards of change.from get sessionId change.to (an approval in hand stays usable by
 *   useApproval and ask_user_withdraw from change.to still reports them); unsettled cards and cards of other
 *   sessions are unchanged; idempotent.
 *
 * Techniques: DT (card state × owner → blockers), ST (ask → answered → admitted; rebind once, twice), EP (whose card).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { AGENT, DSH, FIXTURE, WAIT } from '../asks/constants.mjs'
import { FakeManager, subject, turns } from '../asks/world.mjs'
import { dshParts } from '../support/events-dsh.mjs'
import { importBound } from 'fishball-test-helpers/bind'
import { CORE, REQ, changeOf } from './b5-fixtures.mjs'

const t = (id, row, title, fn) => caseTest(id, row, title, { timeout: WAIT.testMs }, fn)
const FROM = FIXTURE.managerSession
const TO = 'fbtest-rbd-successor'
const OTHER = FIXTURE.otherSession
const { cardOpen, cardOutbox, questionWaiting } = REQ.blocker
const AMENITY = 'fbtest-rbd-amenity'
/** One amenity question projected to the manager (contracts/index.d.ts WaitingRowProvider.questions). */
export const PROJECTED = Object.freeze({ cardId: 'fbtest-rbd-projected', askedAt: 1765000000000, question: Object.freeze({ id: 'fbtest-rbd-pq', question: 'FBTEST Keep the draft?' }) })

/**
 * An amenity projecting `cards` onto waiting rows (a provider without questions when null), registered on `waiting`
 * (asks/waiting.js) as main/index.js's amenities do. onAnswer drops the answered card and records the answer;
 * `withdraw(cardId)` drops a card as the amenity would; `off()` unregisters it.
 */
export function projectQuestions(waiting, cards = [PROJECTED]) {
  let list = cards === null ? [] : [...cards]
  const listeners = new Set()
  const changed = () => { for (const fn of [...listeners]) fn() }
  const answers = []
  const questionsOf = cards === null ? undefined : {
    list: () => list,
    async onAnswer(answer) { answers.push(answer); list = list.filter((c) => c.cardId !== answer.cardId); changed() },
  }
  const off = waiting.register(AMENITY, { list: () => [], onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn) }, ...(questionsOf ? { questions: questionsOf } : {}) })
  return { answers, off, withdraw(cardId) { list = list.filter((c) => c.cardId !== cardId); changed() } }
}

/** Fishball's own questions: a plain one, and one approving a request (one approve option). */
const PLAIN = Object.freeze({ id: 'fbtest-rbd-q', question: 'FBTEST Which branch?' })
const PLAIN_2 = Object.freeze({ id: 'fbtest-rbd-q2', question: 'FBTEST Which checks?' })
const REQUEST = Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '1'.repeat(32) })
const APPROVE = Object.freeze({ id: 'fbtest-rbd-approve', question: 'FBTEST Allow the deploy?', request: REQUEST, options: Object.freeze([{ label: 'Approve', approve: true }, { label: 'Decline' }]) })
const free = (q) => ({ id: q.id, selected: [], custom: 'FBTEST answer' })
const approve = { id: APPROVE.id, selected: ['Approve'] }

/** A live agent stand-in of session `id`: `admit(message)` appends a user/message and fires it to the cards' session watchers. */
class AdmittingManager extends FakeManager {
  status = AGENT.status.idle
  constructor(id) {
    super()
    this.id = id
    this.session = { id, snapshotEvents: () => this.admittedEvents() }
  }
  #events = []
  #watchers = new Set()
  admittedEvents() { return this.#events }
  watch(fn) { this.#watchers.add(fn); return () => this.#watchers.delete(fn) }
  async admit(message) {
    // DSH's user/message event carries the admitted message itself.
    const event = { type: AGENT.event.admitted, data: { ...structuredClone(message), role: AGENT.userRole } }
    this.#events.push(event)
    this.inbox.nextStep = this.inbox.nextStep.filter((m) => m.id !== message.id)
    for (const fn of this.#watchers) fn(this.session, event)
    await turns()
  }
}

let parts
/** Core's waiting rows (asks/waiting.js) with no row watcher, as the cards' provider registry. */
export const waitingRows = async () => (await importBound(path.join(CORE, 'src', 'asks', 'waiting.js'))).createWaitingRows({ watchRows: () => () => {} })
/**
 * The cards over a real table; `owned` is the set of sessions the manager owns (FROM and OTHER at first: OTHER
 * stands for a session whose cards are not the rotated manager's); `handOver()` moves ownership FROM → TO.
 */
export async function cardWorld(t) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(FIXTURE.tempPrefix)
  // One live agent per owned session (a card is answered through its own session's agent).
  const agents = new Map([FROM, OTHER].map((id) => [id, new AdmittingManager(id)]))
  const owned = new Set([FROM, OTHER])
  // The manager the page shows (main/index.js passes session.sessionId): FROM until a case changes it.
  let managerId = FROM
  const waiting = await waitingRows()
  const p = await (parts ??= dshParts([DSH.cordis, DSH.storage, DSH.storageDomain, DSH.storageJson]))
  const { questions: mod } = await subject()
  const ctx = new p[DSH.cordis].Context()
  const closers = [() => ctx.fiber.dispose()]
  t.after(async () => { while (closers.length > 0) await closers.pop()(); dirs.removeAll() })
  await ctx.plugin(p[DSH.storage].default).await()
  await ctx.plugin(p[DSH.storageJson], { root: path.join(root, FIXTURE.dirs.domain) }).await()
  await ctx.plugin(p[DSH.storageDomain], { backend: DSH.jsonBackend, routes: {} }).await()
  const opened = await mod.openQuestionCards(ctx, await importDsh(DSH.storageDomain))
  closers.push(() => opened.close())
  const questions = mod.createQuestionCards({
    table: opened.table, ownsSession: (id) => owned.has(id), resolveAgent: async (id) => (owned.has(id) ? agents.get(id) : undefined),
    flush: async () => true, watchSession: (fn) => { const offs = [...agents.values()].map((a) => a.watch(fn)); return () => offs.forEach((off) => off()) }, logger: ctx.logger(FIXTURE.loggerName),
    waiting: () => waiting, managerSessionId: () => managerId,
  })
  closers.push(() => questions.close())
  // As main/index.js wires it: a provider's change reaches the cards.
  closers.push(waiting.onChange(questions.providerChanged))
  const w = {
    root, agents, questions,
    participant: questions.participant,
    blockers: (id = FROM) => questions.participant.blockers(id),
    handOver() { owned.delete(FROM); owned.add(TO) },
    setManager(id) { managerId = id },
    /**
     * An amenity projecting `cards` (a provider without questions when null); onAnswer drops the answered card and
     * records the answer. `withdraw(cardId)` drops a card as the amenity would.
     */
    project(cards = [PROJECTED]) {
      const amenity = projectQuestions(waiting, cards)
      closers.push(amenity.off)
      return amenity
    },
    async ask(sessionId, ...qs) {
      const result = await questions.toolFor(sessionId).execute({ questions: structuredClone(qs) })
      assert.equal(typeof result?.cardId, 'string', 'harness: ask_user filed no card: ' + JSON.stringify(result))
      return result.cardId
    },
    /** Sends `answers` for `cardId` (a card of `sessionId`); DSH admits the reply unless `admit` is false. */
    async reply(cardId, answers, { admit = true, sessionId = FROM } = {}) {
      assert.deepEqual(await questions.answer([{ cardId, answers }]), { ok: true }, 'harness: the send was refused')
      const agent = agents.get(sessionId)
      const message = agent.inbox.nextStep.at(-1)
      assert.ok(message, 'harness: nothing was steered')
      if (admit) await agent.admit(message)
    },
    withdraw: (sessionId, cardId) => questions.withdrawToolFor(sessionId).execute({ cardId }),
    useApproval: (cardId) => questions.useApproval({ cardId, questionId: APPROVE.id }, REQUEST),
    /** Every file of the table's store with its bytes and modification time. */
    files() {
      const dir = path.join(root, FIXTURE.dirs.domain)
      return fs.readdirSync(dir, { recursive: true }).map((name) => path.join(dir, name)).filter((file) => fs.statSync(file).isFile()).sort()
        .map((file) => [file, fs.readFileSync(file, 'utf8'), fs.statSync(file).mtimeMs])
    },
  }
  return w
}
/** A settled card of `sessionId` holding an approval: asked, Approve picked, the reply admitted. */
async function settledApproval(w, sessionId = FROM) {
  const cardId = await w.ask(sessionId, APPROVE)
  await w.reply(cardId, [approve], { sessionId })
  return cardId
}
const sorted = (codes) => [...codes].sort()

export function registerRebindQuestionCases() {
  t('HT-RBD-EP-20', 'shape', 'createQuestionCards(...).participant is {id: questions, blockers, rebind}', async (t) => {
    const { participant } = await cardWorld(t)
    assert.equal(participant?.id, REQ.participant.questions)
    assert.equal(typeof participant.blockers, 'function')
    assert.equal(typeof participant.rebind, 'function')
  })

  // ============================================================== blockers: card state × owner (DT)
  const DT = [
    ['no card', async () => {}, []],
    ['an open card', async (w) => { await w.ask(FROM, PLAIN) }, [cardOpen]],
    ['an open card with one of two questions answered', async (w) => { const c = await w.ask(FROM, PLAIN, PLAIN_2); await w.reply(c, [free(PLAIN)]) }, [cardOpen]],
    ['a card answered and admitted (settled)', async (w) => { const c = await w.ask(FROM, PLAIN); await w.reply(c, [free(PLAIN)]) }, []],
    ['a card withdrawn whole (settled)', async (w) => { const c = await w.ask(FROM, PLAIN); assert.equal((await w.withdraw(FROM, c))?.ok, true) }, []],
    ['an open card of another session', async (w) => { await w.ask(OTHER, PLAIN) }, []],
    ['a reply of another session\'s card not admitted', async (w) => { const c = await w.ask(OTHER, PLAIN); await w.reply(c, [free(PLAIN)], { admit: false, sessionId: OTHER }) }, []],
  ]
  for (const [row, arrange, expected] of DT) {
    t('HT-RBD-DT-20', row, row + ' → blockers(manager) ' + JSON.stringify(expected), async (t) => {
      const w = await cardWorld(t)
      await arrange(w)
      assert.deepEqual(await w.blockers(), expected)
    })
  }
  t('HT-RBD-DT-20', 'a reply not admitted', 'a card whose whole reply is sent but not admitted (outbox) → blockers(manager) holds ' + cardOutbox + ' and nothing but card codes', async (t) => {
    const w = await cardWorld(t)
    const c = await w.ask(FROM, PLAIN)
    await w.reply(c, [free(PLAIN)], { admit: false })
    const codes = await w.blockers()
    assert.ok(codes.includes(cardOutbox), JSON.stringify(codes))
    assert.ok(codes.every((code) => code === cardOutbox || code === cardOpen), JSON.stringify(codes))
  })
  t('HT-RBD-DT-20', 'open + outbox', 'an open card and another card with a reply not admitted → blockers(manager) holds both codes; blockers(other session) []', async (t) => {
    const w = await cardWorld(t)
    await w.ask(FROM, PLAIN)
    const c = await w.ask(FROM, PLAIN_2)
    await w.reply(c, [free(PLAIN_2)], { admit: false })
    assert.deepEqual(sorted(await w.blockers()), sorted([cardOpen, cardOutbox]))
    assert.deepEqual(await w.blockers(OTHER), [])
  })
  t('HT-RBD-ST-20', 'ask → reply → admitted', 'one card: none [] → asked [open] → reply sent, not admitted (outbox) → admitted []', async (t) => {
    const w = await cardWorld(t)
    assert.deepEqual(await w.blockers(), [])
    const c = await w.ask(FROM, PLAIN)
    assert.deepEqual(await w.blockers(), [cardOpen])
    await w.reply(c, [free(PLAIN)], { admit: false })
    assert.ok((await w.blockers()).includes(cardOutbox))
    const agent = w.agents.get(FROM)
    await agent.admit(agent.inbox.nextStep.at(-1))
    assert.deepEqual(await w.blockers(), [])
  })

  // ============================================================== blockers: projected amenity questions (DT, ST)
  const reply = (w, admit) => w.reply(PROJECTED.cardId, [free(PROJECTED.question)], { admit })
  const WAITING = [
    ['pending, shown for the manager', (w) => { w.project() }, FROM, [questionWaiting]],
    ['pending, asked for another owned session', (w) => { w.project() }, OTHER, []],
    // Review P1-8: the fence asks with the recorded manager id while X1 is absent; page visibility does not hide it.
    ['pending, no manager shown (managerSessionId undefined)', (w) => { w.project(); w.setManager(undefined) }, FROM, [questionWaiting]],
    ['pending, the shown manager not owned', (w) => { w.project(); w.handOver() }, FROM, []],
    ['the provider lists no question', (w) => { w.project([]) }, FROM, []],
    ['the provider has no questions member', (w) => { w.project(null) }, FROM, []],
    ['withdrawn by its amenity', async (w) => { w.project().withdraw(PROJECTED.cardId); await turns() }, FROM, []],
    ['answered and admitted', async (w) => { w.project(); await reply(w, true) }, FROM, []],
    ['pending beside an open own card', async (w) => { w.project(); await w.ask(FROM, PLAIN) }, FROM, [cardOpen, questionWaiting]],
  ]
  for (const [row, arrange, managerId, expected] of WAITING) {
    t('HT-RBD-DT-21', row, 'a projected amenity question ' + row + ' → blockers(' + (managerId === FROM ? 'manager' : 'other') + ') ' + JSON.stringify(expected), async (t) => {
      const w = await cardWorld(t)
      await arrange(w)
      assert.deepEqual(sorted(await w.blockers(managerId)), sorted(expected))
    })
  }
  t('HT-RBD-DT-21', 'reply queued', 'a projected question whose reply is queued (not admitted) → no ' + questionWaiting + '; the stored card gives ' + cardOutbox, async (t) => {
    const w = await cardWorld(t)
    w.project()
    await reply(w, false)
    const codes = await w.blockers()
    assert.ok(!codes.includes(questionWaiting), JSON.stringify(codes))
    assert.ok(codes.includes(cardOutbox), JSON.stringify(codes))
  })
  t('HT-RBD-ST-23', 'pending → queued → admitted', 'a projected question: [' + questionWaiting + '] → reply queued: outbox, not waiting → admitted: [] and the amenity got the answer once', async (t) => {
    const w = await cardWorld(t)
    const amenity = w.project()
    assert.deepEqual(await w.blockers(), [questionWaiting])
    await reply(w, false)
    assert.ok(!(await w.blockers()).includes(questionWaiting))
    const agent = w.agents.get(FROM)
    await agent.admit(agent.inbox.nextStep.at(-1))
    assert.deepEqual(await w.blockers(), [])
    assert.deepEqual(amenity.answers.map((a) => [a.cardId, a.questionId]), [[PROJECTED.cardId, PROJECTED.question.id]])
  })

  // ============================================================== rebind (ST, EP)
  t('HT-RBD-ST-21', 'settled card follows', 'a settled card holding an approval: after the hand-over and before rebind, change.to can neither use nor withdraw it; after rebind, useApproval succeeds and ask_user_withdraw from change.to reports it answered', async (t) => {
    const w = await cardWorld(t)
    const cardId = await settledApproval(w)
    w.handOver()
    assert.equal((await w.withdraw(TO, cardId))?.ok === true, false, 'change.to withdrew a card it does not own yet')
    assert.equal((await w.useApproval(cardId))?.ok, false, 'the approval was usable before rebind')
    await w.participant.rebind(changeOf(FROM, TO))
    const report = await w.withdraw(TO, cardId)
    assert.equal(report?.ok, true, JSON.stringify(report))
    assert.deepEqual(report.answered, [APPROVE.id])
    assert.equal((await w.useApproval(cardId))?.ok, true, 'the approval in hand is not usable after rebind')
  })
  t('HT-RBD-ST-21', 'unsettled card stays', 'an open card of change.from is unchanged by rebind: listed with sessionId change.from, blockers(change.from) [open], blockers(change.to) []', async (t) => {
    const w = await cardWorld(t)
    const cardId = await w.ask(FROM, PLAIN)
    await w.participant.rebind(changeOf(FROM, TO))
    assert.deepEqual(w.questions.list().map((c) => [c.cardId, c.sessionId]), [[cardId, FROM]])
    assert.deepEqual(await w.blockers(FROM), [cardOpen])
    assert.deepEqual(await w.blockers(TO), [])
  })
  t('HT-RBD-EP-21', 'another session\'s settled card', 'a settled card of another session is unchanged by rebind(change.from → change.to): change.to cannot withdraw it, its own session still can', async (t) => {
    const w = await cardWorld(t)
    const cardId = await settledApproval(w, OTHER)
    w.handOver()
    await w.participant.rebind(changeOf(FROM, TO))
    assert.equal((await w.withdraw(TO, cardId))?.ok === true, false, 'change.to took another session\'s card')
    assert.deepEqual((await w.withdraw(OTHER, cardId))?.answered, [APPROVE.id])
  })
  t('HT-RBD-ST-22', 'idempotent', 'rebind twice: the second resolves, writes nothing to the table\'s store, and the card stays change.to\'s', async (t) => {
    const w = await cardWorld(t)
    const cardId = await settledApproval(w)
    w.handOver()
    await w.participant.rebind(changeOf(FROM, TO))
    const once = w.files()
    await new Promise((resolve) => setTimeout(resolve, WAIT.quietMs))
    await w.participant.rebind(changeOf(FROM, TO))
    assert.deepEqual(w.files(), once, 'the second rebind wrote the store')
    assert.deepEqual((await w.withdraw(TO, cardId))?.answered, [APPROVE.id])
    assert.deepEqual(await w.blockers(TO), [])
  })
}