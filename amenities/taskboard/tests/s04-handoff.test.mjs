/**
 * S04 (异步首条任务简报 / the async first brief), the task board's half: taskboard_add hands every created card to its
 * own task Session through fishballInstance.taskSessions.create({taskId, brief}). Written from the split task's
 * requirements only (black box; src/ was not read).
 *
 * Requirement facts restated:
 * - After the batch is committed (validation and refusals unchanged: an invalid batch creates and hands off nothing),
 *   the board calls create({taskId: card.id, brief}) for EACH created card, independently and concurrently, from the
 *   stored card.
 * - brief = [{type: 'text', text: 'Fishball task <id>: <title>\n\nGoal:\n<goal>\n\nAcceptance criteria:\n<criteria>
 *   \n\nBackground:\n<background>'}], then, only when the card's stored owner words (T05) are non-empty,
 *   {type: 'text', text: TASK_OWNER_LINE} (work-brief.mjs) and the stored owner-word blocks unchanged and in order.
 * - The result keeps {ok, revision, project, created}; each created {id, title, project_id} gains handoff: {ok: true,
 *   taskSessionId} (the id create resolved) or {ok: false, code} (the rejection's .code when a non-empty string, else
 *   'handoff-failed'; no taskSessions.create at all: 'task-session-unavailable'). One failure does not stop the others;
 *   cards stay created either way.
 * - The tool awaits every handoff, never a task's model turn.
 * - (2026-12-18, after review) The returned `revision` is the board's revision after the handoffs' binds (each bind is
 *   its own board write), not the add commit's.
 * - Two cards of one turn: each create gets only its own card's brief; the owner words are the same for both.
 *
 * Assumptions (stated, not read from the code):
 * - "Non-empty owner words" means a non-empty stored array: one whitespace-only text block counts.
 * - A create that throws synchronously is handled as a rejection (same code rule).
 * - The request carries exactly {taskId, brief}.
 * - "Instance without taskSessions.create" covers no member, a member without create, and a non-function create.
 *
 * Level: system. A booted DSH with this package and the system rows' fake core, wrapped by ./s04/fake-core-sessions.mjs
 * so its fishballInstance offers the stand-in taskSessions (scripted answers, held answers; no model turn ever) and,
 * as core does, taskPort.register: for an answer that resolves, the stand-in first binds the card through the board's
 * registered port (bindTaskSession), so the board writes each binding as with the real core.
 * Final review of 1.4.0, Medium 5 (S04-TB-8): DSH passes a model server's tool-call ids on as they are, and a server may use
 * one id for every call. Each logged call is its own request, so every taskboard_add makes its own cards.
 * Techniques: decision table (create's answer → handoff), EP/BVA (owner words: none, one block, whitespace-only,
 * mixed text/image/file blocks; the code: string, empty, absent, non-string, non-Error), state transitions (committed →
 * handoffs in flight → each settles → the tool answers), concurrency (two creates in flight at once).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { TASK_OWNER_LINE } from './work-brief.mjs'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { row } from './system/cases.mjs'
import { DSH, FAKE_CORE, FIXTURE, STATUS, SUBJECT, TOOL, WAIT, unique } from './system/constants.mjs'
import { Taskboard, json, sharedWorld } from './system/world.mjs'
import { S04_CORE } from './s04/fake-core-sessions.mjs'

const S04 = Object.freeze({
  resultKeys: Object.freeze(['created', 'ok', 'project', 'revision']),
  createdKeys: Object.freeze(['handoff', 'id', 'project_id', 'title']),
  requestKeys: Object.freeze(['brief', 'taskId']),
  ownerLabel: TASK_OWNER_LINE,
  code: Object.freeze({ failed: 'handoff-failed', unavailable: 'task-session-unavailable' }),
  /** Harness timing only: how long a pending tool is watched to show it still waits. */
  pendingMs: 1_500,
})
const A = S04_CORE.answer

const text = (value) => ({ type: DSH.textBlock, text: value })
const marker = (label) => 'fbtest-s04 ' + label + ' ' + unique()
/** A valid work item whose title, goal, criteria and background each carry the item's own marker. */
function item(label, extra = {}) {
  const mark = marker(label)
  return { mark, task: { title: FIXTURE.title(mark), status: STATUS.inProgress, goal: 'goal ' + mark + '\nsecond line', criteria: 'criteria ' + mark, background: '背景 ' + mark, ...extra } }
}
const parse = (raw) => { try { return JSON.parse(raw) } catch { return { unparsed: raw } } }

/** The brief the requirement builds from a stored card (`card` as taskboard_read answers it). */
function expectedBrief(card) {
  const head = 'Fishball task ' + card.id + ': ' + card.title + '\n\nGoal:\n' + card.goal + '\n\nAcceptance criteria:\n' + card.criteria + '\n\nBackground:\n' + card.background
  return [text(head), ...(card.ownerWords.length ? [text(S04.ownerLabel), ...card.ownerWords] : [])]
}

/** A booted world whose fake core offers taskSessions of `member` kind (S04_CORE.member). */
function s04World(label, member) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], env: { [S04_CORE.env]: member },
      extension: path.join(import.meta.dirname, 's04', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 's04', 'fake-core-sessions.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const t = new Taskboard(await bootWorld(home, options))
    await t.startManager()
    return t
  })())
}
const world = s04World('tb-s04', S04_CORE.member.create)

/** A case on an S04 world: the stand-in's script cleared and every held answer let go afterwards. */
function s04Row(w, id, part, title, fn) {
  row(w, id, part, title, async (tb) => {
    try { await fn(tb) } finally { await tb.call('s04Script', { entries: [] }); await tb.call('s04Release', {}) }
  })
}

/** The result's shape: exactly {ok, revision, project, created}, each created entry exactly {id, title, project_id, handoff}. */
function assertShape(result, count) {
  assert.equal(result?.ok, true, 'taskboard_add succeeds: ' + json(result))
  assert.deepEqual(Object.keys(result).sort(), [...S04.resultKeys], 'result keys: ' + json(result))
  assert.equal(result.created.length, count, json(result))
  for (const entry of result.created) assert.deepEqual(Object.keys(entry).sort(), [...S04.createdKeys], 'created entry keys: ' + json(entry))
  return result.created
}
/** The returned revision is the board's revision now (after every bind of the handoffs; nothing else writes meanwhile). */
async function assertRevision(tb, result, binds = []) {
  const now = (await tb.read()).revision
  assert.equal(result.revision, now, 'the returned revision is the board\'s after the binds: ' + json({ returned: result.revision, now }))
  for (const bind of binds) if (Number.isInteger(bind?.revision)) assert.ok(result.revision >= bind.revision, 'not older than a bind\'s revision: ' + json(bind))
}
/** Each created card is bound (through the board's port) to its handoff's Session, or to none when the handoff failed. */
async function assertBound(tb, created) {
  for (const entry of created) assert.equal(await tb.call('s04Bound', { taskId: entry.id }), entry.handoff.ok ? entry.handoff.taskSessionId : null, entry.id + ': the board\'s binding')
}

/** The stand-in's create calls since `from`, one per card id; each request exactly {taskId, brief} with the stored card's brief. */
async function assertRequests(tb, from, ids) {
  const calls = await tb.call('s04Calls', { from })
  assert.deepEqual(calls.map((c) => c.request?.taskId).sort(), [...ids].sort(), 'one create per created card: ' + json(calls.map((c) => c.request)))
  const byId = new Map(calls.map((c) => [c.request.taskId, c]))
  for (const id of ids) {
    const call = byId.get(id)
    assert.deepEqual(Object.keys(call.request).sort(), [...S04.requestKeys], id + ': request keys')
    assert.equal(call.argCount, 1, id + ': one argument')
    const card = await tb.task(id)
    assert.ok(card, id + ' reads back')
    assert.deepEqual(call.request.brief, expectedBrief(card), id + ': the brief of the stored card')
  }
  return byId
}
/** One manager turn started by the owner's `content`, in which the model calls taskboard_add once with `args`. */
async function ownerTurnAdding(tb, content, args) {
  const callId = 'fbtest-s04-call-' + unique().replace(/[^a-z0-9]/gi, '')
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, content, scripts: [[{ tool: TOOL.add, id: callId, args }]] })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'the model\'s taskboard_add ran: ' + json(out))
  return parse(result.text)
}

// ================================================================= decision table: create resolves
s04Row(world, 'S04-TB-1', 'resolved, no owner words', 'two cards outside an owner turn: one create each with exactly {taskId, brief}, the brief one header block (without the owner\'s background line), only its own card; handoff {ok: true, taskSessionId} of the id create resolved', async (tb) => {
  const items = [item('one'), item('two')]
  const from = await tb.call('s04CallCount')
  assert.equal(await tb.call('s04Port'), true, 'harness: the board registered its port with the fake core')
  const before = await tb.read()
  const result = await tb.ok(TOOL.add, { tasks: items.map((i) => i.task) })
  const created = assertShape(result, 2)
  const ids = created.map((c) => c.id)
  const calls = await assertRequests(tb, from, ids)
  await assertRevision(tb, result, ids.map((id) => calls.get(id).bind))
  assert.ok(result.revision > before.revision + 1, 'two binds after the commit raised the revision beyond one write: ' + json({ before: before.revision, after: result.revision }))
  for (const [i, entry] of created.entries()) {
    const call = calls.get(entry.id)
    assert.equal(call.request.brief.length, 1, entry.id + ': no owner words, one block')
    assert.deepEqual(entry.handoff, { ok: true, taskSessionId: call.sessionId }, entry.id + ': handoff')
    assert.ok(json(call.request).includes(items[i].mark), entry.id + ': its own card')
    assert.ok(!json(call.request).includes(items[1 - i].mark), entry.id + ': the other card\'s text')
  }
  assert.notEqual(created[0].handoff.taskSessionId, created[1].handoff.taskSessionId, 'each card its own Session')
  assert.deepEqual(ids.map((id) => calls.get(id).bind?.ok), [true, true], 'harness: each card was bound through the board\'s port')
  await assertBound(tb, created)
})

// ================================================================= EP/BVA: owner words
s04Row(world, 'S04-TB-2', 'owner words', 'two cards in one owner turn: each brief is its header, then the owner\'s background line, then the owner\'s blocks unchanged; the owner part is identical for both and the header is each card\'s own', async (tb) => {
  const said = marker('owner said') + '\n  第二行  '
  const items = [item('ow-a'), item('ow-b')]
  const from = await tb.call('s04CallCount')
  const result = await ownerTurnAdding(tb, [text(said)], { tasks: items.map((i) => i.task) })
  const created = assertShape(result, 2)
  const calls = await assertRequests(tb, from, created.map((c) => c.id))
  const briefs = created.map((c) => calls.get(c.id).request.brief)
  for (const [i, brief] of briefs.entries()) {
    assert.deepEqual(brief.slice(1), [text(S04.ownerLabel), text(said)], created[i].id + ': the owner\'s words follow the label')
    assert.ok(brief[0].text.includes(items[i].mark) && !brief[0].text.includes(items[1 - i].mark), created[i].id + ': its own header only')
    assert.equal(created[i].handoff.ok, true, json(created[i].handoff))
  }
  assert.deepEqual(briefs[0].slice(1), briefs[1].slice(1), 'the same owner words for both cards')
})

/** CORE (T04): a card answer with attachments answers text, image and file blocks in order (test data refs). */
const MIXED = Object.freeze([
  text('fbtest s04 see attached\n'),
  { type: 'image', attachment: { attachmentId: 'att-fbtest-s04-image', mediaType: 'image/png', bytes: 68, width: 1, height: 1, name: 'shot.png' } },
  { type: 'file', attachment: { attachmentId: 'att-fbtest-s04-file', name: 'reproduction.txt', bytes: 12 } },
  text('  fbtest s04 trailing  '),
])
const OWNER_WORDS = Object.freeze([
  ['one character', [text('y')]],
  ['whitespace only (a non-empty array)', [text(' \n\t ')]],
  ['text, image, file, text in order', MIXED],
])
s04Row(world, 'S04-TB-3', 'owner-word blocks', 'owner words ' + OWNER_WORDS.map(([l]) => l).join(' / ') + ' follow the owner\'s background line unchanged and in order', async (tb) => {
  for (const [label, blocks] of OWNER_WORDS) {
    await tb.call('coreOwnerInput', { mode: FAKE_CORE.ownerInput.answer, blocks })
    try {
      const from = await tb.call('s04CallCount')
      const created = assertShape(await ownerTurnAdding(tb, [text(marker('turn ' + label))], { tasks: [item(label).task] }), 1)
      const calls = await assertRequests(tb, from, created.map((c) => c.id))
      assert.deepEqual(calls.get(created[0].id).request.brief.slice(1), [text(S04.ownerLabel), ...blocks], label)
    } catch (error) { error.message = label + ': ' + error.message; throw error } finally { await tb.call('coreOwnerInput', {}) }
  }
})

// ================================================================= decision table: create's answer → handoff
const ANSWERS = Object.freeze([
  ['resolves', { kind: A.ok }, null],
  ['rejects with code fbtest-s04-code', { kind: A.reject, code: 'fbtest-s04-code' }, 'fbtest-s04-code'],
  ['rejects with the core code task-session-unbound', { kind: A.reject, code: 'task-session-unbound' }, 'task-session-unbound'],
  ['rejects without a code', { kind: A.reject }, S04.code.failed],
  ['rejects with an empty code', { kind: A.reject, code: '' }, S04.code.failed],
  ['rejects with a non-string code', { kind: A.reject, code: 42 }, S04.code.failed],
  ['rejects with a non-Error value', { kind: A.rejectValue }, S04.code.failed],
  ['throws synchronously with code fbtest-s04-sync', { kind: A.throw, code: 'fbtest-s04-sync' }, 'fbtest-s04-sync'],
])
s04Row(world, 'S04-TB-4', 'create answers', 'one batch, one card per answer (' + ANSWERS.map(([l]) => l).join('; ') + '): each card its own handoff, a non-empty string code passed through, else handoff-failed; every card created and every create called', async (tb) => {
  const items = ANSWERS.map(([label]) => item(label))
  await tb.call('s04Script', { entries: items.map((it, i) => [it.mark, ANSWERS[i][1]]) })
  const from = await tb.call('s04CallCount')
  const result = await tb.ok(TOOL.add, { tasks: items.map((i) => i.task) })
  const created = assertShape(result, ANSWERS.length)
  const calls = await assertRequests(tb, from, created.map((c) => c.id))
  await assertRevision(tb, result, [...calls.values()].map((c) => c.bind))
  for (const [i, [label, , code]] of ANSWERS.entries()) {
    const entry = created[i]
    assert.ok(entry.title.includes(items[i].mark), label + ': created in batch order')
    const expected = code === null ? { ok: true, taskSessionId: calls.get(entry.id).sessionId } : { ok: false, code }
    assert.deepEqual(entry.handoff, expected, label + ': handoff')
    assert.ok(await tb.task(entry.id), label + ': the card stays created')
  }
  await assertBound(tb, created)
})

// ================================================================= state transitions: the tool awaits the handoffs
s04Row(world, 'S04-TB-5', 'awaits handoffs', 'with both creates held: both are in flight at once after the commit (the cards are stored), the tool waits; one released → still waits; both released → it answers each card\'s own handoff', async (tb) => {
  const items = [item('held-a'), item('held-b')]
  await tb.call('s04Script', { entries: [[items[0].mark, { kind: A.ok, hold: true }], [items[1].mark, { kind: A.reject, code: 'fbtest-s04-late', hold: true }]] })
  const from = await tb.call('s04CallCount')
  const before = await tb.read()
  const key = 'held-' + unique()
  await tb.call('s04ToolStart', { key, sessionId: tb.manager, name: TOOL.add, args: { tasks: items.map((i) => i.task) } })
  assert.ok(await until(async () => (await tb.call('s04Held')).length === 2, WAIT.untilMs, WAIT.pollMs), 'both creates are in flight together: ' + json(await tb.call('s04Calls', { from })))
  const stored = (await tb.storedBoard()).tasks.filter((t) => items.some((i) => t.title.includes(i.mark)))
  assert.equal(stored.length, 2, 'the batch was committed before the handoff')
  const committed = (await tb.read()).revision
  assert.ok(committed > before.revision, 'a new revision before the handoff')
  await sleep(S04.pendingMs)
  assert.equal(await tb.call('s04ToolDone', { key }), false, 'the tool waits while both handoffs are held')
  assert.equal(await tb.call('s04Release', { marker: items[0].mark }), 1)
  await sleep(S04.pendingMs)
  assert.equal(await tb.call('s04ToolDone', { key }), false, 'the tool waits for the second handoff')
  assert.equal(await tb.call('s04Release', { marker: items[1].mark }), 1)
  const out = await tb.call('s04ToolSettled', { key })
  assert.ok(!out.missing && !out.threw, json(out))
  const created = assertShape(out.value, 2)
  const calls = await assertRequests(tb, from, created.map((c) => c.id))
  assert.deepEqual(created.map((c) => c.handoff), [{ ok: true, taskSessionId: calls.get(created[0].id).sessionId }, { ok: false, code: 'fbtest-s04-late' }])
  await assertRevision(tb, out.value, [calls.get(created[0].id).bind])
  assert.ok(out.value.revision > committed, 'the returned revision is after the bind, not the commit\'s: ' + json({ committed, returned: out.value.revision }))
  await assertBound(tb, created)
})

// ================================================================= an invalid batch hands off nothing
s04Row(world, 'S04-TB-6', 'invalid batch', 'a batch refused by validation (a missing status at index 1) creates nothing and calls create for none of its cards', async (tb) => {
  const items = [item('valid first'), item('no status', { status: undefined })]
  const before = await tb.read()
  const from = await tb.call('s04CallCount')
  const out = await tb.tool(TOOL.add, { tasks: items.map((i) => JSON.parse(JSON.stringify(i.task))) })
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  assert.equal((await tb.read()).revision, before.revision, 'no revision')
  assert.deepEqual(await tb.call('s04Calls', { from }), [], 'no create for any card of the refused batch')
})

// ================================================================= EP: an instance without taskSessions.create
const NO_CREATE = Object.freeze([
  ['no taskSessions member', sharedWorld('tb-s04-no-member')],
  ['taskSessions without create', s04World('tb-s04-no-create', S04_CORE.member.noCreate)],
  ['create not a function', s04World('tb-s04-not-function', S04_CORE.member.notFunction)],
])
for (const [label, w] of NO_CREATE) {
  row(w, 'S04-TB-7', label, label + ': taskboard_add answers ok and every created card\'s handoff is {ok: false, code: task-session-unavailable}; the cards stay created', async (tb) => {
    const result = await tb.ok(TOOL.add, { tasks: [item('unavailable a').task, item('unavailable b').task] })
    const created = assertShape(result, 2)
    await assertRevision(tb, result)
    for (const entry of created) {
      assert.deepEqual(entry.handoff, { ok: false, code: S04.code.unavailable }, entry.id)
      assert.ok(await tb.task(entry.id), entry.id + ' stays created')
    }
  })
}

// ================================================================= a model server that repeats its tool-call ids
const REPEATED = 'call_0'
row(s04World('tb-s04-journal', S04_CORE.member.journal), 'S04-TB-8', 'repeated call id', 'with a journaling core, one tool-call id for every call (two steps of one turn, then the next turn): three batches, each answered with its own card and Session', async (tb) => {
  const items = [item('repeat step 1'), item('repeat step 2'), item('repeat next turn')]
  const step = (i) => [{ tool: TOOL.add, id: REPEATED, args: { tasks: [items[i].task] } }]
  const turn = async (...scripts) => (await tb.call('scriptedTurn', { sessionId: tb.manager, content: [text(marker('turn'))], scripts })).results
  const results = [...await turn(step(0), step(1)), ...await turn(step(2))]
  assert.deepEqual(results.map((r) => r.callId), [REPEATED, REPEATED, REPEATED], 'harness: DSH logged each call under the server\'s id')
  const created = results.map((r) => assertShape(parse(r.text), 1)[0])
  assert.deepEqual(created.map((c) => c.title), items.map((i) => i.task.title), 'each answer names its own card')
  assert.deepEqual(created.map((c) => c.handoff.ok), [true, true, true])
  assert.equal(new Set(created.map((c) => c.handoff.taskSessionId)).size, 3, 'each card its own Session')
  await assertBound(tb, created)
})
