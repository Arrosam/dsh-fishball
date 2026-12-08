/**
 * SEC-M-1 black-box rows (security review 2026-12-08, requirements `handoff/sec-core.md` "M-1", items 1–5): the
 * manager's mail tool guard survives history rotation through a durable mark record, `plugin:fishball/mail-exposure`.
 *
 * - GUARD rows: mail-guard.js's public API over a fake agent scope (a guard registry that records the guard, a session
 *   whose log is a list), as the guard is installed in production (EP/DT: log holds notice | mark | both | neither,
 *   tool permitted | other, caller the manager | another agent, registry present | absent);
 * - SUCC rows: successorEvents over source logs built with b3-fixtures' SourceLog (ST: no mail / notice shadowed /
 *   notice carried / mark anywhere / mark in the tail; rotation twice; determinism), with DSH's stored-V4 check and
 *   core's verifyContext, verifyOwners and installDirectReplies as the oracles of "rotation is not declined".
 * The requirement's values are restated here, never read from the implementation.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIX, text } from './b1-log.mjs'
import { CORE, moduleOf } from './b2-fixtures.mjs'
import { sharedRegistry } from './b6-fixtures.mjs'
import {
  REQ as SUC, SourceLog, baseOptions, dshSession, directReplies, modelContext, splitTurn, storable, successorModule,
} from './b3-fixtures.mjs'

const REQ = Object.freeze({
  markType: 'plugin:fishball/mail-exposure',
  denial: 'Sensitive tools are disabled in this manager conversation because it contains untrusted mail notices.',
  incompatible: 'Cannot resume this Fishball conversation with mail history: the DSH tool guard is unavailable.',
  permitted: Object.freeze(['mail_triage_get_rules', 'mail_triage_set_rules']),
  denied: Object.freeze(['session_search', 'run_code', 'bash', 'read', 'mail_triage_other', 'message_user', 'a_tool_mounted_later']),
})
const E = SUC.event
const guardModule = () => importBound(path.join(CORE, 'src', 'manager', 'mail-guard.js'))

// ------------------------------------------------------------------ events

const userMessage = (source, seq = 0) => ({ type: 'user/message', seq, time: FIX.t0, data: { id: 'fbtest-m' + seq, role: 'user', content: [text('FBTEST')], source }, surfaceOp: 'append' })
const MAIL_NOTICE = FIX.source.mail
const ORDINARY_NOTICE = FIX.source.notice
const mark = (seq = 0) => ({ type: REQ.markType, seq, time: FIX.t0, data: {}, ignorable: true })
const owner = (seq = 0) => userMessage(FIX.source.owner, seq)

/** A fake agent scope with a guard registry (or none): returns the guard the module registered and the live agent. */
function install({ events, registry = true, snapshotEvents }) {
  const guards = []
  const live = { session: { seq: events.length, snapshotEvents: snapshotEvents ?? ((from = 0, to = events.length) => events.slice(from, to)) } }
  const sections = []
  const agentCtx = {
    get: () => (registry ? { guard: (fn) => guards.push(fn) } : {}),
    systemPrompt: { section: (s) => sections.push(s), getSectionOrder: () => 0 },
  }
  return { agentCtx, live, guards, sections }
}
const verdictOf = (guards, live, name, agent = live) => guards[0]({ agent, name })

export function registerSecMailMarkCases() {
  // ------------------------------------------------------------------ M-1 item 1: the vocabulary
  caseTest('SEC-M-1-EP-01', 'MAIL_EXPOSURE and holdsMailExposure', 'MAIL_EXPOSURE.type is plugin:fishball/mail-exposure; holdsMailExposure is true iff an event is that type or an admitted mail notice (user/message from the mail plugin)', async () => {
    const { MAIL_EXPOSURE, holdsMailExposure } = await guardModule()
    assert.equal(MAIL_EXPOSURE.type, REQ.markType)
    assert.deepEqual({ ...MAIL_EXPOSURE.data }, {})
    const table = [
      ['empty log', [], false],
      ['owner message only', [owner(0)], false],
      ['an ordinary plugin notice', [userMessage(ORDINARY_NOTICE)], false],
      ['a mail notice', [owner(0), userMessage(MAIL_NOTICE, 1)], true],
      ['the mark', [owner(0), mark(1)], true],
      ['the mark alone', [mark(0)], true],
      ['mark and notice', [mark(0), userMessage(MAIL_NOTICE, 1)], true],
      ['a mail-source record that is not a user message', [{ type: 'assistant/message', seq: 0, time: FIX.t0, data: { id: 'x', role: 'assistant', content: [], source: MAIL_NOTICE } }], false],
      ['a similar type', [{ type: REQ.markType + 'x', seq: 0, time: FIX.t0, data: {} }, { type: 'plugin:fishball/mail', seq: 1, time: FIX.t0, data: {} }], false],
    ]
    for (const [name, events, expected] of table) assert.equal(holdsMailExposure(events), expected, name)
  })

  // ------------------------------------------------------------------ M-1 item 2: the guard
  const LOGS = [
    ['mail notice', [owner(0), userMessage(MAIL_NOTICE, 1)], true],
    ['mark only (no notice)', [owner(0), mark(1)], true],
    ['mark and notice', [mark(0), userMessage(MAIL_NOTICE, 1)], true],
    ['mark as the only event', [mark(0)], true],
    ['ordinary notice', [owner(0), userMessage(ORDINARY_NOTICE, 1)], false],
    ['no exposure', [owner(0)], false],
    ['empty log', [], false],
  ]
  for (const [name, events, guarded] of LOGS) {
    caseTest('SEC-M-1-DT-01', `guard: ${name}`, `a session log with ${name} ${guarded ? 'denies every manager tool except mail_triage_get_rules / mail_triage_set_rules, with the mail denial text' : 'denies nothing'}`, async () => {
      const { installManagerMailGuard, hasManagerMailGuard } = await guardModule()
      const { agentCtx, live, guards } = install({ events })
      installManagerMailGuard(agentCtx, live)
      assert.equal(guards.length, 1, 'the guard was not registered')
      assert.equal(hasManagerMailGuard(live), true)
      for (const tool of REQ.denied) assert.equal(verdictOf(guards, live, tool), guarded ? REQ.denial : undefined, tool)
      for (const tool of REQ.permitted) assert.equal(verdictOf(guards, live, tool), undefined, tool + ' is permitted')
      assert.equal(verdictOf(guards, live, 'session_search', {}), undefined, 'another agent\'s call is not this guard\'s')
    })
  }
  caseTest('SEC-M-1-DT-02', 'mark and notice are denied alike', 'the denial for a log holding only the mark is the same text as for a log holding a notice', async () => {
    const { installManagerMailGuard } = await guardModule()
    const answers = []
    for (const events of [[owner(0), mark(1)], [owner(0), userMessage(MAIL_NOTICE, 1)]]) {
      const { agentCtx, live, guards } = install({ events })
      installManagerMailGuard(agentCtx, live)
      answers.push(verdictOf(guards, live, 'bash'))
    }
    assert.equal(answers[0], answers[1])
    assert.equal(answers[0], REQ.denial)
  })
  caseTest('SEC-M-1-ST-01', 'guard turns on when the mark or a notice appears later', 'a guard installed over a clean log denies from the call after an exposure event is appended, for the mark as for a notice', async () => {
    const { installManagerMailGuard } = await guardModule()
    for (const exposure of [mark(1), userMessage(MAIL_NOTICE, 1)]) {
      const events = [owner(0)]
      const { agentCtx, live, guards } = install({ events })
      live.session = { get seq() { return events.length }, snapshotEvents: (from = 0, to = events.length) => events.slice(from, to) }
      installManagerMailGuard(agentCtx, live)
      assert.equal(verdictOf(guards, live, 'bash'), undefined)
      events.push(exposure)
      assert.equal(verdictOf(guards, live, 'bash'), REQ.denial, exposure.type)
      assert.equal(verdictOf(guards, live, 'mail_triage_get_rules'), undefined)
    }
  })
  caseTest('SEC-M-1-DT-03', 'no guard registry', 'without a guard registry a log holding only the mark throws MAIL_GUARD.incompatible; a notice throws it too; a clean log does not throw and registers no guard', async () => {
    const { installManagerMailGuard, hasManagerMailGuard } = await guardModule()
    for (const events of [[owner(0), mark(1)], [mark(0)], [owner(0), userMessage(MAIL_NOTICE, 1)]]) {
      const { agentCtx, live } = install({ events, registry: false })
      assert.throws(() => installManagerMailGuard(agentCtx, live), (e) => e instanceof Error && e.message === REQ.incompatible)
    }
    for (const events of [[owner(0)], [owner(0), userMessage(ORDINARY_NOTICE, 1)]]) {
      const { agentCtx, live } = install({ events, registry: false })
      assert.doesNotThrow(() => installManagerMailGuard(agentCtx, live))
      assert.equal(hasManagerMailGuard(live), false)
    }
  })

  // ------------------------------------------------------------------ M-1 items 3–5: the successor
  const noticeMessage = (b) => b.append(E.user, { id: b.id(), role: 'user', content: [text('FBTEST mail notice')], source: MAIL_NOTICE })
  const markRecord = (b) => b.record(REQ.markType, {})
  const marks = (events) => events.filter((e) => e.type === REQ.markType)
  const indexOfMark = (events) => events.findIndex((e) => e.type === REQ.markType)
  /** Source log by name: the hook puts the exposure into splitTurn's log (turn 2 is compacted away, turn 3 is carried). */
  const SOURCES = [
    ['mail notice compacted away', { before: noticeMessage }, true],
    ['mail notice carried in the tail', { atCut: noticeMessage }, true],
    ['mark in the compacted region', { before: markRecord }, true],
    ['mark in the head, before the first header change', { early: markRecord }, true],
    ['mark in the carried tail (never copied)', { atCut: markRecord }, true],
    ['mark after the last turn (tail)', { tail: markRecord }, true],
    ['marks in both regions and a carried notice', { early: markRecord, atCut: (b) => { markRecord(b); noticeMessage(b) } }, true],
    ['no exposure', {}, false],
    ['ordinary notice only', { before: (b) => b.append(E.user, { id: b.id(), role: 'user', content: [text('ordinary')], source: ORDINARY_NOTICE }) }, false],
  ]
  for (const [name, hooks, exposed] of SOURCES) {
    caseTest('SEC-M-1-ST-02', `successor: ${name}`, `${exposed ? 'the successor has exactly one ignorable mark record (data {}) after the head and before the carried tail' : 'the successor has no mark'}, and DSH, verifyContext, verifyOwners and installDirectReplies accept it`, async () => {
      const source = splitTurn(hooks)
      const options = baseOptions()
      const { successorEvents } = await successorModule()
      const successor = successorEvents(structuredClone(source.events), options)
      const found = marks(successor.events)
      if (!exposed) {
        assert.equal(found.length, 0, 'a mark without any exposure')
      } else {
        assert.equal(found.length, 1, 'marks in the successor: ' + found.length)
        assert.equal(found[0].ignorable, true)
        assert.deepEqual(found[0].data, {})
        assert.equal(found[0].surfaceOp, undefined)
        const at = indexOfMark(successor.events)
        const head = successor.events.findIndex((e) => e.type === E.selection)
        assert.ok(head >= 0 && at > head, 'the mark is not after the head (model selection at ' + head + ', mark at ' + at + ')')
        const firstTail = successor.events.findIndex((e) => e.type === E.turnStart && e.data.turn === SUC.firstCarriedTurn)
        assert.ok(firstTail > at, 'the mark is not before the carried tail (mark ' + at + ', first carried turn at ' + firstTail + ')')
      }
      await storable(successor.events, options.sessionId)
      assert.deepEqual(await modelContext(options.sessionId, successor.events), await modelContext(FIX.session, source.events), 'model context changed')
      const replies = await directReplies(options.sessionId, successor.events)
      assert.equal(replies.error, undefined, replies.error)
      assert.deepEqual(replies.appended, [])
      const origin = { sessionId: FIX.session }
      const covered = (await moduleOf('coverage')).coverage(source.events, undefined, origin)
      assert.ok(covered, 'harness: no covered boundary')
      const verify = await moduleOf('verify')
      assert.deepEqual(JSON.parse(JSON.stringify(await verify.verifyContext(source.events, { id: options.sessionId, events: successor.events }, undefined, await sharedRegistry()))), { ok: true })
      const turns = (await moduleOf('projection')).project(covered.covered, origin)
      const owners = await verify.verifyOwners(source.events, { origin, previous: undefined, turns }, { id: options.sessionId, events: successor.events, seqMap: successor.seqMap })
      assert.equal(owners.ok, true, JSON.stringify(owners))
    })
  }

  caseTest('SEC-M-1-EP-02', 'mark position with pending inbox', 'with a message pending in the inbox at the cut, the mark comes right after the pending-inbox splices and before the carried tail', async () => {
    const b = new SourceLog()
    b.prelude()
    b.cutover({})
    const t1 = b.open('plan the week')
    b.header()
    b.context()
    b.closeMarked('week planned')
    b.open('check the board')
    noticeMessage(b)
    const queued = b.queued('queued while busy')
    b.splice(SUC.inboxTarget.turn, { inserted: [queued] })
    const t2c = b.closeMarked('board checked')
    b.selection({ provider: 'fake', model: 'fake-other-model' })
    b.between([t1.user, t2c.reply])
    b.openQueued(queued)
    b.closeMarked('shed moved')
    const options = baseOptions()
    const { successorEvents } = await successorModule()
    const { events } = successorEvents(structuredClone(b.events), options)
    assert.equal(marks(events).length, 1)
    const at = indexOfMark(events)
    const firstTail = events.findIndex((e) => e.type === E.turnStart && e.data.turn === SUC.firstCarriedTurn)
    // The pending-inbox seeds are the splices of the head (before the carried tail; the tail's own claim of the queued message is later).
    const seeds = events.map((e, i) => (e.type === E.splice && i < firstTail ? i : -1)).filter((i) => i >= 0)
    assert.ok(seeds.length >= 1, 'harness: no pending-inbox splice in the successor head')
    assert.ok(seeds.every((i) => i < at), 'the mark is before a pending-inbox splice: splices ' + seeds + ', mark ' + at)
    assert.ok(at < firstTail, 'the mark is not before the carried tail')
    await storable(events, options.sessionId)
    assert.equal((await directReplies(options.sessionId, events)).error, undefined)
  })

  caseTest('SEC-M-1-ST-03', 'rotation twice', 'the second successor still holds exactly one mark (carried from the first successor\'s head), though the first rotation\'s notice is long gone, and it passes the same acceptance checks', async () => {
    const first = splitTurn({ before: noticeMessage })
    const firstOptions = baseOptions()
    const { successorEvents } = await successorModule()
    const one = successorEvents(structuredClone(first.events), firstOptions)
    assert.equal(marks(one.events).length, 1)
    assert.equal(one.events.some((e) => JSON.stringify(e.data).includes('FBTEST mail notice')), false, 'harness: the notice text was carried')
    const { foldSurface } = await dshSession()
    const s = one.events
    const find = (type, turn) => s.find((x) => x.type === type && (turn === undefined || x.data.turn === turn)).seq
    const b = SourceLog.over(s, foldSurface)
    b.open('review the draft')
    b.closeMarked('draft reviewed')
    b.between([s.find((x) => x.type === E.user && x.data.source?.kind === FIX.source.checkpoint).seq, find(E.assistant, 2)])
    b.open('tidy the folder')
    b.closeMarked('folder tidy')
    const options = { sessionId: SUC.secondId, origin: { sessionId: SUC.successorId, seqMap: one.seqMap }, policies: { ...SUC.manager }, model: { ...SUC.model } }
    const two = successorEvents(structuredClone(b.events), options)
    assert.equal(marks(two.events).length, 1, 'the mark did not survive the second rotation')
    assert.equal(two.events.find((e) => e.type === REQ.markType).ignorable, true)
    await storable(two.events, options.sessionId)
    const replies = await directReplies(options.sessionId, two.events)
    assert.equal(replies.error, undefined, replies.error)
    // A third rotation, from the second successor: still one mark.
    const c = SourceLog.over(two.events, foldSurface)
    c.open('send the summary')
    c.closeMarked('summary sent')
    const third = successorEvents(structuredClone(c.events), { sessionId: 'session-fishball-b3-third', origin: { sessionId: SUC.secondId, seqMap: two.seqMap }, policies: { ...SUC.manager }, model: { ...SUC.model } })
    assert.equal(marks(third.events).length, 1)
  })

  caseTest('SEC-M-1-EP-03', 'deterministic', 'the same frozen log and options give the same events and SeqMap, with and without exposure', async () => {
    const { successorEvents } = await successorModule()
    for (const hooks of [{ before: noticeMessage }, { tail: markRecord }, {}]) {
      const source = splitTurn(hooks)
      const run = () => JSON.stringify(successorEvents(structuredClone(source.events), baseOptions()))
      assert.equal(run(), run())
    }
  })
  caseTest('SEC-M-1-EP-04', 'frozen log is not modified', 'successorEvents does not change the frozen log it is given', async () => {
    const { successorEvents } = await successorModule()
    const source = splitTurn({ before: noticeMessage })
    const before = JSON.stringify(source.events)
    successorEvents(source.events, baseOptions())
    assert.equal(JSON.stringify(source.events), before)
  })
}
