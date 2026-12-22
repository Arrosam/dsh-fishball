// Regressions of the review of 5954a1130 (2026-12-23) on a task's failures and their one notice, written from the required
// behaviour: R3 reminders in vain behind a passing error, N8 notices withdrawn unread, N10a the end of a turn stopped before a
// resume, N11 two steps at once, N13 what the card and the live snapshot show, N15 records of an earlier build; and MUT rows
// for behaviour the review's mutants (mutation/mut-board*.json) changed without a test noticing.
// World: ./ps1-worker/world.mjs; readers: ./ps1-worker/failures.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { tellFailure } from '../src/failures.js'
import { TB2A, evaluateContexts } from './tb2a/world.mjs'
import { CODE, LED, WORKER, failsWith, giveUp, givesUp, led, move, notices, on, reads, reminders, texts, withCode } from './ps1-worker/failures.mjs'
import { P, QUESTION, T1, W1, accepted, clone, failureOf, fixture, json, next, procedureTask, refused, withWords, work, world } from './ps1-worker/world.mjs'

const A = W1.action
const S = TB2A.status
const O = W1.outcome
const LIMIT = 3
const CLIP = 200
const IN_VAIN = /\bremind/i
const inVain = (got) => got.filter((r) => IN_VAIN.test(r.text) && /\b(?:3|three)\b/i.test(r.text))
/** The task is reminded as often as it is, in vain; its manager has not read it. */
async function remindedOut(w, id = T1.own) { for (let i = 0; i <= LIMIT; i += 1) await w.taskTurn(id) }
const report = (w, id = T1.own) => w.own(id, 'taskboard_report_own', { taskId: id, text: next('report') })
const live = async (w, manager) => evaluateContexts(await w.infoOf(manager)).map((c) => c.text).join('\n')

// --------------------------------------------------------------------- R3: in vain, then an error, then a turn

for (const restart of ['none', 'after the error', 'after the completed turn']) {
  test('R3a reminded in vain (unread), then a turn that fails, then one that completes; restart: ' + restart + '. The manager gets one notice that the task was reminded in vain', async (t) => {
    let w = await led(t)
    await remindedOut(w)
    await failsWith(w, CODE)
    if (restart === 'after the error') w = await world(t, { doc: w.doc() })
    await w.taskTurn(T1.own)
    await w.settle(12)
    // Core's queue outlives a restart, this fake's does not: what waited there counts as delivered, by key.
    const waiting = new Map()
    if (restart === 'after the completed turn') {
      for (const r of w.deliverable(w.io.project, (x) => notices(w, P.own, T1.own).includes(x))) waiting.set(r.key, r.summary)
      w = await world(t, { doc: w.doc() })
    }
    for (const r of await reads(w, P.own, T1.own, 3)) waiting.set(r.key, r.text)
    assert.equal(waiting.size, 1, json([...waiting]))
    assert.match([...waiting.values()][0], IN_VAIN)
  })
}

test('R3b the notice of the reminders was read already: after the error and the completed turn nothing more is told', async (t) => {
  const w = await led(t)
  await remindedOut(w)
  assert.equal(inVain(await reads(w, P.own, T1.own, 3)).length, 1, 'precondition: read')
  await failsWith(w, CODE)
  await w.taskTurn(T1.own)
  await w.settle(12)
  assert.deepEqual((await reads(w, P.own, T1.own, 3)).map((r) => r.text), [])
})

for (const [label, progress] of Object.entries({ 'the task\'s own report': report, 'a manager\'s update': (w) => w.manage(P.own, W1.update, { id: T1.own, note: next('note') }), 'a new worker': async (w) => { await w.worker(T1.own, WORKER); return { ok: true } } })) {
  test('R3c ' + label + ' between the error and the completed turn is progress: no notice of reminders in vain', async (t) => {
    const w = await led(t)
    await remindedOut(w)
    await failsWith(w, CODE)
    accepted(await progress(w))
    await w.taskTurn(T1.own)
    await w.settle(12)
    assert.deepEqual(inVain(await reads(w, P.own, T1.own, 2)).map((r) => r.text), [])
  })
}

// -------------------------------------------------------------------------------- N8: withdrawn before it was read

const FAILS = Object.freeze({
  'a give-up': async (w) => (await givesUp(w, T1.own)).reason,
  'an abnormal end': async (w) => { await failsWith(w, CODE); return CODE },
})
/** A world whose card store lets a close go on, or refuses it once the task is marked closing. */
const closeWorld = (t, refuses, during = async () => {}) => {
  let w
  return led(t, { member: (core) => ({
    ...core,
    taskSessions: { ...core.taskSessions, async stopActivity(taskId) { await during(w, taskId); return core.taskSessions.stopActivity(taskId) } },
    taskCards: { ...core.taskCards, withdrawTask: async (taskId) => (refuses ? { ok: false, code: 'fbtest-cards-busy' } : { ok: true, taskId, cards: [] }) },
  }) }).then((made) => { w = made; return made })
}
const drop = (w) => w.manage(P.own, W1.update, { id: T1.own, status: S.dropped })

for (const [label, fail] of Object.entries(FAILS)) {
  test('N8a the unread notice of ' + label + ' withdrawn by a whole close that is then refused is told once; when the close stands it is not', async (t) => {
    const w = await closeWorld(t, true)
    const words = await fail(w)
    assert.equal((await drop(w))?.ok, false, 'precondition: refused')
    await w.settle(12)
    assert.equal(withWords(await reads(w, P.own, T1.own, 3), words).length, 1)
    const other = await closeWorld(t, false)
    const gone = await fail(other)
    accepted(await drop(other))
    await other.settle(12)
    assert.deepEqual(withWords(await reads(other, P.own, T1.own, 3), gone).map((r) => r.text), [])
  })

  test('N8b the notice of ' + label + ' that a stopped turn of the manager took but did not read (settled dismissed) is told again, and read once', async (t) => {
    const w = await led(t)
    const words = await fail(w)
    const [taken] = notices(w, P.own, T1.own)
    taken.handed = 'dismissed'
    await w.io.view().settle(taken, 'dismissed')
    await w.settle(12)
    assert.equal(withWords(await reads(w, P.own, T1.own, 4), words).length, 1)
  })
}

// ---------------------------------------------------------------------------------- N10a: the end of an old turn

test('N10a a manager\'s stop that timed out and was resumed: the end of the turn it stopped is no failure; a turn begun after the resume that fails is', async (t) => {
  const w = await led(t, { member: (core) => ({ ...core, taskSessions: { ...core.taskSessions, stopActivity: async (taskId) => ({ ok: true, taskId, sessionId: null, stopped: false }) } }) })
  const startedAtMs = Date.now()
  await w.settle()
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  await w.taskTurn(T1.own, O.interrupted, undefined, { startedAtMs })
  assert.deepEqual((await reads(w, P.own, T1.own, 3)).map((r) => r.text), [])
  assert.equal(await failureOf(w, T1.own), undefined)
  await failsWith(w, CODE)
  assert.equal((await reads(w, P.own, T1.own, 3)).length, 1)
})

// --------------------------------------------------------------------------------------- N11: two steps at once

test('N11 two parallel steps reminded in vain at the same turn end are one notice that names both', async (t) => {
  const w = await led(t)
  const { id, left, right } = await procedureTask(w)
  await remindedOut(w, id)
  await w.settle(12)
  const got = await reads(w, P.own, id, 3)
  assert.equal(got.length, 1, json(got.map((r) => r.text)))
  for (const step of [left, right]) assert.ok(got[0].text.includes(step), step + ': ' + got[0].text)
})

// ------------------------------------------------------------------------------ N13: the card and the snapshot

for (const [who, manager, id] of [['a Project', P.own, T1.own], ['main', P.default, T1.def]]) {
  test('N13a a task of ' + who + ' reminded in vain has leadFailure {kind unhandled, count 3} on its card and in the manager\'s live snapshot, also after the notice was read and a restart, until progress', async (t) => {
    let w = await led(t)
    assert.equal(await failureOf(w, id, manager), undefined)
    await remindedOut(w, id)
    const shown = async (label) => {
      assert.deepEqual(await failureOf(w, id, manager), { kind: 'unhandled', count: LIMIT }, label)
      // A Project's snapshot lists its cards; main's, which lists none, names the Default tasks nobody leads.
      const listed = manager === P.default ? json({ taskId: id, leadFailure: { kind: 'unhandled', count: LIMIT } }) : '"leadFailure":' + json({ kind: 'unhandled', count: LIMIT })
      assert.ok((await live(w, manager)).includes(listed), label + ': ' + await live(w, manager))
    }
    await shown('unread')
    await reads(w, manager, id, 3)
    await shown('read')
    w = await world(t, { doc: w.doc() })
    await shown('after a restart')
    accepted(await report(w, id))
    assert.equal(await failureOf(w, id, manager), undefined, 'progress')
    assert.doesNotMatch(await live(w, manager), /"kind":"unhandled"/)
  })
}

test('N13a the manager\'s message deals with it: leadFailure is gone', async (t) => {
  const w = await led(t)
  await remindedOut(w)
  assert.equal((await failureOf(w, T1.own))?.kind, 'unhandled', 'precondition')
  accepted(await w.act(P.own, A.message, { taskId: T1.own, text: 'fbtest go on' }))
  assert.equal(await failureOf(w, T1.own), undefined)
})

for (const [label, unit] of [['Latin', 'word '], ['Chinese', '说明原因'], ['emoji', '🙂 ']]) {
  test('N13b (BVA, ' + label + ') a give-up\'s reason of 199 and 200 characters is whole on the card and in the snapshot, one of 201 and 4000 is its first 200 and an ellipsis; the notice has it whole', async (t) => {
    for (const length of [CLIP - 1, CLIP, CLIP + 1, 4000]) {
      const w = await led(t)
      const reason = [...unit.repeat(length)].slice(0, length - 1).join('') + '终'
      accepted(await giveUp(w, T1.own, { reason, progress: 'fbtest progress' }))
      const expected = length <= CLIP ? reason : [...reason].slice(0, CLIP).join('').trimEnd()
      const { reason: card } = await failureOf(w, T1.own)
      const snapshot = await live(w, P.own)
      if (length <= CLIP) assert.deepEqual([card, snapshot.includes(json(reason))], [reason, true], String(length))
      else {
        assert.ok(card.startsWith(expected) && card.endsWith('…') && [...card].length <= CLIP + 1, length + ': ' + card)
        assert.deepEqual([snapshot.includes(json(card)), snapshot.includes(reason)], [true, false], String(length))
      }
      const [notice] = await reads(w, P.own, T1.own)
      assert.ok(notice.text.includes(reason) || notice.text.includes(json(reason)), length + ': the notice is whole')
    }
  })
}

// ------------------------------------------------------------------------------------- N15: an earlier record

test('N15 a failure recorded without a cause by an earlier build, unread when the task moves, reaches the new manager once and never the old one', async (t) => {
  const first = await led(t)
  await failsWith(first, CODE)
  const doc = clone(first.doc())
  const { failed } = doc.wakes[T1.own]
  doc.wakes[T1.own].failed = { noticeId: failed.noticeId, projectId: failed.projectId }
  const w = await world(t, { doc })
  accepted(await move(w, T1.own, P.own, P.sib))
  await w.settle(12)
  assert.equal((await reads(w, P.sib, T1.own, 3)).length, 1)
  assert.deepEqual((await reads(w, P.own, T1.own, 3)).map((r) => r.text), [])
})

// ------------------------------------------------------------------------------------------------ MUT rows

test('MUT-B10 (unit) a failure told while the board is not bound to core\'s queue is kept with the notices of that time, once and whole, beside those already there; the board gets no half new form', () => {
  const doc = { ...fixture({ led: [T1.own] }), facts: undefined, outbox: [{ noticeId: 'fbtest-earlier', taskIds: [T1.own2], wake: false, text: 'fbtest earlier' }] }
  const told = tellFailure(doc, doc.tasks.find((task) => task.id === T1.own), 'fbtest-notice', { cause: 'turn', code: CODE })
  assert.equal(told.facts, undefined)
  assert.deepEqual(told.outbox.map((notice) => notice.noticeId), ['fbtest-earlier', 'fbtest-notice'])
  const [, notice] = told.outbox
  assert.deepEqual([notice.taskIds, notice.wake, notice.projectId, notice.text.includes(CODE)], [[T1.own], true, P.own, true], json(notice))
  assert.deepEqual(doc.outbox.length, 1, 'the given board is not changed')
})

test('MUT-B11 a newer failure replaces an older one core\'s queue has not taken yet: after a restart only the newer is told', async (t) => {
  const first = await led(t)
  first.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest busy'), { code: 'fbtest-busy' }) }
  await failsWith(first, 'FBTEST_OLD')
  await failsWith(first, 'FBTEST_NEW')
  const facts = Object.values(first.doc().facts).filter((fact) => fact.taskIds?.includes(T1.own) && /FBTEST_/.test(json(fact)))
  assert.equal(facts.length, 1, 'one waits in the board: ' + json(facts))
  const w = await world(t, { doc: first.doc() })
  const got = await reads(w, P.own, T1.own, 3)
  assert.deepEqual([got.length, got[0]?.text.includes('FBTEST_NEW')], [1, true])
})

test('MUT-B15 a turn cut by a close, the task then stopped by the owner, the close refused: that is the owner\'s stop, no failure', async (t) => {
  const w = await closeWorld(t, true, async (made, taskId) => { await made.taskTurn(taskId, O.interrupted); await made.taskTurn(taskId, O.stopped) })
  assert.equal((await drop(w))?.ok, false, 'precondition: refused')
  await w.settle(12)
  assert.equal(w.port().taskStanding(T1.own).stopped, true, 'precondition: stopped')
  assert.deepEqual((await reads(w, P.own, T1.own, 3)).map((r) => r.text), [])
})

test('MUT-B16/B21 a follow-up queued before a give-up is not delivered after it, and none is queued at the turn ends that follow', async (t) => {
  const w = await led(t)
  await w.taskTurn(T1.own)
  assert.ok(w.deliverable(w.io.task, (r) => r.delivery.taskId === T1.own && r.wake).length > 0, 'precondition: a follow-up waits')
  accepted(await giveUp(w, T1.own))
  const queued = w.laneOf(T1.own).filter((r) => r.wake).length
  assert.deepEqual((await reminders(w, T1.own, 4)).map((r) => r.text), [])
  assert.equal(w.laneOf(T1.own).filter((r) => r.wake).length, queued, 'nothing new was queued')
})

/** The board restarted over doc with a core that says every task session may be recovered. */
const recovering = (t, doc) => world(t, { doc, member: (core) => ({ ...core, boardQueue: { ...core.boardQueue, open: async () => ({ ...await core.boardQueue.open(), taskRecoverable: () => true }) } }) })
/** The task's session takes its waiting follow-up into a turn. */
async function takesFollowUp(w) {
  const [record] = w.deliverable(w.io.task, (r) => r.delivery.taskId === T1.own && r.wake)
  assert.ok(record, 'precondition: a follow-up waits')
  record.handed = 'admitted'
  await w.io.view().settle(record, 'admitted')
}
for (const read of [false, true]) {
  test('MUT-B17 a task session whose last turn failed gets no recovery nudge at any restart, its notice ' + (read ? 'read' : 'unread') + '; one merely cut by the restart gets one', async (t) => {
    const w = await led(t)
    await w.taskTurn(T1.own)
    await takesFollowUp(w)
    const cut = await recovering(t, w.doc())
    await cut.settle(20)
    assert.equal(cut.laneOf(T1.own).filter((r) => r.wake).length, 1, 'control: cut by the restart')
    await failsWith(w, CODE)
    if (read) assert.equal((await reads(w, P.own, T1.own, 3)).length, 1)
    let { doc } = { doc: w.doc() }
    for (let i = 1; i <= 3; i += 1) {
      const later = await recovering(t, doc)
      await later.settle(20)
      assert.deepEqual(later.laneOf(T1.own).filter((r) => r.wake).map((r) => r.summary), [], 'restart ' + i)
      doc = later.doc()
    }
  })
}

test('MUT-B18 progress ends the incident of reminders in vain: its unread notice is not told', async (t) => {
  const w = await led(t)
  await remindedOut(w)
  await w.worker(T1.own, WORKER)
  await w.settle(12)
  assert.deepEqual((await reads(w, P.own, T1.own, 2)).map((r) => r.text), [])
})

test('MUT-B19 a give-up right after a move commits, before the board\'s move observers run and while core\'s queue is busy, waits in the board for the new manager alone', async (t) => {
  const w = await led(t)
  const info = await w.taskInfoOf(T1.own)
  const { global } = w.domain
  const { set } = global
  const args = texts()
  let gaveUp
  w.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest busy'), { code: 'fbtest-busy' }) }
  global.set = async (doc) => {
    await set(doc)
    if (!gaveUp && doc.tasks.find((x) => x.id === T1.own).project_id === P.sib) gaveUp = w.callProject(info, W1.giveUp, { taskId: T1.own, ...args })
  }
  accepted(await move(w, T1.own, P.own, P.sib))
  accepted(await gaveUp)
  await w.settle(12)
  const later = await world(t, { doc: w.doc() })
  assert.equal(withWords(await reads(later, P.sib, T1.own, 3), args.reason).length, 1)
  assert.deepEqual((await reads(later, P.own, T1.own, 3)).map((r) => r.text), [])
})

for (const [label, arrange] of Object.entries({ 'a working task session': async () => {}, 'a session whose last turn failed': (w) => failsWith(w, CODE) })) {
  test('MUT-B33 a manager\'s start of ' + label + ' the owner stopped is refused TASK_STOPPED_BY_OWNER and changes nothing', async (t) => {
    const w = await led(t)
    await arrange(w)
    await w.taskTurn(T1.own, O.stopped)
    const before = w.frozen()
    refused(await w.act(P.own, A.start, { taskId: T1.own }), W1.code.ownerStopped, 'taskId')
    assert.equal(w.frozen(), before)
  })
}

test('MUT-B37 the task\'s own report alone is progress: ' + LIMIT + ' more reminders follow, and an unread notice of reminders in vain is not told', async (t) => {
  const w = await led(t)
  await remindedOut(w)
  accepted(await report(w))
  await w.settle(12)
  assert.equal((await reminders(w, T1.own, LIMIT + 3)).length, LIMIT)
  assert.equal((await reads(w, P.own, T1.own, 3)).length, 1, 'only that of the new reminders')
})

test('MUT-B38 a failed start that its manager started again with success before reading the notice is told no more', async (t) => {
  const w = await on(t, { doc: fixture({ led: LED }) })
  w.planTaskEnsure(() => ({ reject: 'fbtest-start-code' }))
  const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  await w.settle(12)
  assert.equal(notices(w, P.own, id).length, 1, 'precondition: a notice waits')
  w.planTaskEnsure(() => ({ admitted: true }))
  accepted(await w.act(P.own, A.start, { taskId: id }))
  await w.settle(12)
  assert.deepEqual((await reads(w, P.own, id, 3)).map((r) => r.text), [])
  assert.equal(await failureOf(w, id), undefined)
})

for (const [label, fail] of Object.entries(FAILS)) for (const [who, stop] of [['its manager', (w) => w.act(P.own, A.stop, { taskId: T1.own })], ['the owner', (w) => w.taskTurn(T1.own, O.stopped)]]) {
  test('MUT-B39 while ' + who + ' has stopped the task its card shows the stop, not ' + label, async (t) => {
    const w = await led(t)
    await fail(w)
    assert.ok(await failureOf(w, T1.own), 'precondition')
    await stop(w)
    assert.equal(await failureOf(w, T1.own), undefined)
    assert.doesNotMatch(await live(w, P.own), /"leadFailure"/)
  })
}

test('MUT-B40 the projected question of an escalation is marked direct, a manager\'s own question is not', async (t) => {
  const w = await led(t)
  const { id } = await w.ask(T1.own)
  accepted(await w.act(P.own, A.escalate, { taskId: T1.own, requestId: id, reason: 'fbtest reason', ownerQuestion: QUESTION }))
  assert.deepEqual(w.questions().map((item) => item.direct), [true])
  const other = await led(t)
  accepted(await other.manage(P.own, W1.update, { id: T1.own, status: S.blocked, block: { reason: 'fbtest ask', hook: { kind: 'userFeedback', question: QUESTION } } }))
  assert.deepEqual(other.questions().map((item) => item.direct === true), [false])
})

// ------------------------------------------------------------------------- the review of f08cff6b0 (2026-12-23)

test('BR6 a turn whose start core did not see (startedAtMs null) that ends abnormally after an earlier stop and resume is told once and shown', async (t) => {
  const w = await led(t)
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  await w.settle(12)
  await w.taskTurn(T1.own, O.interrupted, undefined, { ...withCode, startedAtMs: null })
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn', code: CODE })
  assert.equal((await reads(w, P.own, T1.own, 3)).length, 1)
})

/** The manager's turn takes the waiting notice of T1.own but is stopped before it reads it; answers the notice, if one waited. */
async function takenUnread(w, manager = P.own) {
  const [record] = w.deliverable(w.io.project, (r) => notices(w, manager, T1.own).includes(r))
  if (record === undefined) return undefined
  record.handed = 'dismissed'
  await w.io.view().settle(record, 'dismissed')
  // The board tells again at its next own activity: another task's turn ends.
  await w.taskTurn(T1.def)
  await w.settle(12)
  return record
}
const REDELIVERIES = 3
test('MUT-2-B01 a notice its manager never gets to read is told again at most ' + REDELIVERIES + ' times', async (t) => {
  const w = await led(t)
  await failsWith(w, CODE)
  const keys = new Set()
  for (let i = 0; i < REDELIVERIES + 4; i += 1) { const taken = await takenUnread(w); if (taken) keys.add(taken.key) }
  assert.equal(keys.size, 1 + REDELIVERIES)
  assert.deepEqual((await reads(w, P.own, T1.own, 3)).map((r) => r.text), [])
})

test('MUT-2-B11 a move starts that count again: the new manager is told, and told again when it did not read it', async (t) => {
  const w = await led(t)
  await failsWith(w, CODE)
  for (let i = 0; i < REDELIVERIES; i += 1) assert.ok(await takenUnread(w), 'precondition: unread ' + i)
  accepted(await move(w, T1.own, P.own, P.sib))
  await w.settle(12)
  assert.ok(await takenUnread(w, P.sib), 'told to the new manager')
  assert.equal((await reads(w, P.sib, T1.own, 3)).length, 1, 'and again')
})

test('MUT-2-B03 a notice withdrawn by a close is not told again while that close is still going on', async (t) => {
  let during
  const w = await closeWorld(t, false, async (made) => {
    await made.settle(20)
    await made.observe()
    await made.settle(12)
    during = { all: notices(made, P.own, T1.own).length, waiting: made.deliverable(made.io.project, (r) => notices(made, P.own, T1.own).includes(r)).length }
  })
  await failsWith(w, CODE)
  accepted(await drop(w))
  await w.settle(12)
  assert.deepEqual(during, { all: 1, waiting: 0 })
  assert.equal(notices(w, P.own, T1.own).length, 1, 'nor afterwards')
})

for (const [label, act] of Object.entries({ 'its manager\'s message': (w) => w.act(P.own, A.message, { taskId: T1.own, text: next('go on') }), 'its manager\'s start': (w) => w.act(P.own, A.start, { taskId: T1.own }), 'the owner\'s words': async (w) => { await w.ownerSays(T1.own); return { ok: true } } })) {
  test('BR6b reminded in vain, then an error, then ' + label + ': the task was dealt with, so a completed turn brings no notice of the reminders back', async (t) => {
    const w = await led(t)
    await remindedOut(w)
    await failsWith(w, CODE)
    accepted(await act(w), label)
    await w.taskTurn(T1.own)
    await w.settle(12)
    assert.deepEqual(inVain(await reads(w, P.own, T1.own, 1)).map((r) => r.text), [])
    assert.equal(await failureOf(w, T1.own), undefined)
  })
}

test('MUT-2-B15 main\'s live board lists the lead failures of Default\'s tasks only, whatever fails in a Project', async (t) => {
  const w = await led(t)
  await failsWith(w, CODE, T1.def)
  await failsWith(w, CODE, T1.own)
  await failsWith(w, CODE, T1.sib)
  await givesUp(w, T1.own2)
  const snapshot = JSON.parse((await live(w, P.default)).match(/\{"watching".*\}/)[0])
  assert.deepEqual(snapshot.leadFailures, [{ taskId: T1.def, leadFailure: { kind: 'turn', code: CODE } }])
})

test('MUT-2-B16 a failure recorded without a cause by an earlier build is an abnormal turn end: its notice says so, and after a move the card and the new manager\'s notice do too', async (t) => {
  const first = await led(t)
  await failsWith(first, CODE)
  const doc = clone(first.doc())
  doc.wakes[T1.own].failed = { noticeId: doc.wakes[T1.own].failed.noticeId, projectId: P.own }
  const w = await world(t, { doc })
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn' })
  accepted(await move(w, T1.own, P.own, P.sib))
  await w.settle(12)
  assert.deepEqual(await failureOf(w, T1.own, P.sib), { kind: 'turn' })
  assert.equal(w.doc().wakes[T1.own].failed.cause, 'turn', 'the new record has it')
  const [notice] = await reads(w, P.sib, T1.own, 2)
  assert.match(notice.text, /\berror\b|abnormal/i)
  assert.doesNotMatch(notice.text, /undefined/)
})

test('MUT-2-B16b the waiting notice of such a record reads as an abnormal turn end where it is, without a move', async (t) => {
  const first = await led(t)
  // Core's queue did not take it yet, so it waits in the board over the update to this build.
  first.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest busy'), { code: 'fbtest-busy' }) }
  await failsWith(first, CODE)
  const doc = clone(first.doc())
  doc.wakes[T1.own].failed = { noticeId: doc.wakes[T1.own].failed.noticeId, projectId: P.own }
  const w = await world(t, { doc })
  const [notice] = await reads(w, P.own, T1.own, 2)
  assert.ok(notice, 'read')
  assert.match(notice.text, /\berror\b|abnormal/i)
  assert.doesNotMatch(notice.text, /undefined/)
})
