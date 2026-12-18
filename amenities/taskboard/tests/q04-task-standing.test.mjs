/**
 * Q04 (交接时复核身份和资格 / re-check identity and eligibility at wake hand-over; DESIGN §41), the board's half: the
 * task port's taskStanding(taskId). Written from the split task's requirements only (src/ is a black box).
 *
 * Requirement facts restated:
 * - taskStanding is a synchronous read that writes nothing. An unknown task id answers null. Otherwise
 *   {taskSessionId: string|null, generation: number, open: boolean, closing?: boolean}:
 *   - taskSessionId: the card's committed task Session (null while the card is unbound);
 *   - generation: the card's own `generation` field when present, else 1 (a later task's reopen increments it);
 *   - open: false while the card is done or dropped, and also while a whole-task close is in flight or has closed it:
 *     L00 (2026-12-19) makes the whole-task close journal (doc.closing, step not true) a closing marker, so a journal
 *     naming this task marks it not open even while its status is still open. A step close (step true) never marks the
 *     whole task closing, and another task's journal leaves this task open.
 *
 * Techniques: EP over statuses of both kinds and over task ids; the close journal is L00 input (none, a whole close of
 * this task or another task, a step close: only a whole close marks its task not open); BVA on the generation (absent, 1, a preset value); state
 * transitions of a card (created -> bound -> closed). Level: unit, over the board's real store and service
 * (./v4-support.mjs v4World); preset board state comes from the service, or from a document edit reloaded through the
 * strict reader (test data).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { KIND, STATUS, json, v4World } from './v4-support.mjs'

const SESSION = Object.freeze({ a: 'session-fbtest-q04-a', b: 'session-fbtest-q04-b' })
const GENERATION = Object.freeze({ absent: 1, preset: 3, later: 9 })
const UNKNOWN = Object.freeze(['t_00000000-0000-4000-8000-0000000000ff', '', '   ', undefined, null, 42, {}])

const standing = (w, taskId) => w.service.taskPort.taskStanding(taskId)
/** The answer's three fields only (extra bookkeeping never fails a row). */
const viewOf = (answer) => (answer === null ? null : { taskSessionId: answer?.taskSessionId, generation: answer?.generation, open: answer?.open })

async function bound(w, title, sessionId) {
  const id = await w.addOne(title)
  if (sessionId !== undefined) {
    const out = await w.service.taskPort.bindTaskSession({ taskId: id, taskSessionId: sessionId })
    assert.equal(out?.ok, true, 'precondition: bind ' + json(out))
  }
  return id
}
/** The same board reopened through the strict reader after `edit(doc)` (test data). */
async function reloaded(t, w, edit) {
  const doc = JSON.parse(json(w.doc()))
  edit(doc)
  return v4World(t, { doc })
}
const taskIn = (doc, id) => doc.tasks.find((task) => task.id === id)

test('Q04-TS1 taskStanding: unknown or non-id task ids answer null', async (t) => {
  const w = await v4World(t)
  await bound(w, 'fbtest q04 known', SESSION.a)
  for (const taskId of UNKNOWN) assert.equal(standing(w, taskId), null, 'taskStanding(' + json(taskId) + ')')
})

test('Q04-TS2 taskStanding of open cards: the committed Session (null while unbound), generation 1 without the field, open true', async (t) => {
  const w = await v4World(t)
  const a = await bound(w, 'fbtest q04 bound', SESSION.a)
  const u = await bound(w, 'fbtest q04 unbound')
  assert.deepEqual(viewOf(standing(w, a)), { taskSessionId: SESSION.a, generation: GENERATION.absent, open: true })
  assert.deepEqual(viewOf(standing(w, u)), { taskSessionId: null, generation: GENERATION.absent, open: true })
  assert.equal(w.service.taskPort.taskSessionIdFor(a), standing(w, a).taskSessionId, 'the same binding taskSessionIdFor answers')
})

test('Q04-TS3 generation: the card\'s own field when present (per card), else 1', async (t) => {
  const first = await v4World(t)
  const a = await bound(first, 'fbtest q04 gen a', SESSION.a)
  const b = await bound(first, 'fbtest q04 gen b', SESSION.b)
  const c = await bound(first, 'fbtest q04 gen c')
  const w = await reloaded(t, first, (doc) => { taskIn(doc, a).generation = GENERATION.preset; taskIn(doc, c).generation = GENERATION.later })
  assert.deepEqual(viewOf(standing(w, a)), { taskSessionId: SESSION.a, generation: GENERATION.preset, open: true })
  assert.deepEqual(viewOf(standing(w, b)), { taskSessionId: SESSION.b, generation: GENERATION.absent, open: true }, 'a card without the field')
  assert.deepEqual(viewOf(standing(w, c)), { taskSessionId: null, generation: GENERATION.later, open: true })
  const g = await reloaded(t, first, (doc) => { taskIn(doc, a).generation = 1 })
  assert.equal(standing(g, a).generation, 1, 'an explicit first generation')
})

test('Q04-TS4 open by status (EP over both kinds): done and dropped are closed, every other status is open; a closed card keeps its Session', async (t) => {
  const first = await v4World(t)
  const ids = {}
  for (const status of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]) ids[status] = await bound(first, 'fbtest q04 ' + status, 'session-fbtest-q04-' + status)
  const watching = { open: await bound(first, 'fbtest q04 watching', 'session-fbtest-q04-w'), dropped: await bound(first, 'fbtest q04 watching dropped', 'session-fbtest-q04-wd') }
  const w = await reloaded(t, first, (doc) => {
    for (const [status, id] of Object.entries(ids)) taskIn(doc, id).status = status
    Object.assign(taskIn(doc, watching.open), { kind: KIND.watching, status: STATUS.watching })
    Object.assign(taskIn(doc, watching.dropped), { kind: KIND.watching, status: STATUS.dropped })
  })
  const closed = new Set([STATUS.done, STATUS.dropped])
  for (const [status, id] of Object.entries(ids)) {
    assert.deepEqual(viewOf(standing(w, id)), { taskSessionId: 'session-fbtest-q04-' + status, generation: GENERATION.absent, open: !closed.has(status) }, 'work ' + status)
  }
  assert.equal(standing(w, watching.open).open, true, 'watching')
  assert.equal(standing(w, watching.dropped).open, false, 'watching dropped')
})

test('Q04-TS5 L00: a whole-task close journal marks its task not open (closing), a step close leaves it open, another task\'s journal changes nothing', async (t) => {
  const first = await v4World(t)
  const a = await bound(first, 'fbtest q04 closing a', SESSION.a)
  const b = await bound(first, 'fbtest q04 closing b', SESSION.b)
  const journal = (taskId, extra) => ({ taskId, overtaken: false, sessions: [], ...extra })
  const rows = [
    { row: 'no journal', closing: null, aOpen: true, bOpen: true },
    { row: 'whole close of A (step false)', closing: journal(a, { step: false }), aOpen: false, bOpen: true },
    { row: 'whole close of A (step field absent)', closing: journal(a, {}), aOpen: false, bOpen: true },
    { row: 'step close of A (step true)', closing: journal(a, { step: true }), aOpen: true, bOpen: true },
    { row: 'whole close of B', closing: journal(b, { step: false }), aOpen: true, bOpen: false },
  ]
  for (const { row, closing, aOpen, bOpen } of rows) {
    const open = await reloaded(t, first, (doc) => { doc.closing = closing })
    assert.deepEqual(viewOf(standing(open, a)), { taskSessionId: SESSION.a, generation: GENERATION.absent, open: aOpen }, row + ': A in progress')
    assert.deepEqual(viewOf(standing(open, b)), { taskSessionId: SESSION.b, generation: GENERATION.absent, open: bOpen }, row + ': B in progress')
    const done = await reloaded(t, first, (doc) => { doc.closing = closing; taskIn(doc, a).status = STATUS.done })
    assert.equal(standing(done, a).open, false, row + ': A done')
    assert.equal(standing(done, b).open, bOpen, row + ': B still in progress')
  }
})

test('Q04-TS6 taskStanding is a synchronous read: no promise, no commit, no revision change, the same document', async (t) => {
  const w = await v4World(t)
  const a = await bound(w, 'fbtest q04 read', SESSION.a)
  const before = { doc: w.doc(), commits: w.commits.length, text: json(w.doc()) }
  for (const taskId of [a, UNKNOWN[0]]) {
    const answer = standing(w, taskId)
    assert.ok(!(answer instanceof Promise) && typeof answer?.then !== 'function', 'synchronous answer for ' + taskId)
  }
  await w.tick()
  assert.equal(w.doc(), before.doc, 'the same document')
  assert.equal(json(w.doc()), before.text)
  assert.equal(w.commits.length, before.commits, 'no commit')
})

test('Q04-TS7 state transitions of a card: created (unbound) -> bound -> done; the port answers the board as it is at each call', async (t) => {
  const w = await v4World(t)
  const a = await w.addOne('fbtest q04 transitions')
  assert.deepEqual(viewOf(standing(w, a)), { taskSessionId: null, generation: GENERATION.absent, open: true }, 'created')
  const out = await w.service.taskPort.bindTaskSession({ taskId: a, taskSessionId: SESSION.a })
  assert.equal(out?.ok, true, json(out))
  assert.deepEqual(viewOf(standing(w, a)), { taskSessionId: SESSION.a, generation: GENERATION.absent, open: true }, 'bound')
  await w.ok({ id: a, status: STATUS.done })
  assert.deepEqual(viewOf(standing(w, a)), { taskSessionId: SESSION.a, generation: GENERATION.absent, open: false }, 'done')
})
