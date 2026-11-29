/**
 * fishball-taskboard board cases (USE-CASES.md beside this file), on one booted DSH world shared by
 * the file (world.mjs) with the fake Fishball core: every case works in its own new session, so the
 * cases are independent. Written from the requirements (constants.mjs names each source); no
 * implementation file was read.
 *
 * Areas: the package surface; the board rules and limits kept from the old design, now on each
 * session's own board (tools in the agent's own scope, the owner routes with ?session=); completion
 * only through review; per-session isolation; the owner routes' session handling; the SSE stream;
 * the Fishball manager's user-edit message and page-stream topic.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { DSH_VERSION, VERSIONS_DIR } from 'fishball-test-helpers/dsh'
import { importBound } from 'fishball-test-helpers/bind'
import {
  AGENT_WRITTEN, AWAITING_MENTION, BOARD_KEYS, CODE, CREATED_KEYS, ENCODED, FAKE_CORE, FIELD, FIXTURE, ID, JUDGE_VIEW, LIMIT, MEMO_KEYS, NOT_A_STATUS, NOTICE, READ_KEYS, REVIEW,
  REVISION, ROUTE, SAVE_KEYS, SESSION_ID, STATUS, SUBJECT, TAKEOVER, TASK_DEFAULT, TASK_KEYS, TOOL, TOOLS, UNFINISHED, UNKNOWN_KEY, WAIT,
} from './constants.mjs'
import { assertAwaiting, assertInvariant, assertReview, byId, byTitle, json, pick, refused, refusedAwaiting, row, sortedKeys, text, unchanged } from './oracle.mjs'
import { newMemo, newTask, postMemo, postTask, sharedWorld } from './world.mjs'

const world = sharedWorld('tb-board', { core: true })
const ascii = (n) => text(n, FIXTURE.ascii)
const chain = (levels, n = 0) => ({ title: FIXTURE.title(n), ...(levels > 1 ? { subtasks: [chain(levels - 1, n + 1)] } : {}) })
const edited = (tasks, id, change) => tasks.map((t) => (t.id === id ? { ...t, ...change } : t))
const without = (item, key) => { const copy = { ...item }; delete copy[key]; return copy }

/** A session with a goal and two subtasks and one memo, made by its own agent's tools. */
async function seeded(tb) {
  const sessionId = await tb.session()
  await tb.add(sessionId, [{ title: FIXTURE.goal, subtasks: [{ title: FIXTURE.flights }, { title: FIXTURE.hotel }] }])
  await tb.ok(sessionId, TOOL.memo, { text: FIXTURE.passport })
  return sessionId
}

export function registerBoardCases() {
  registerSurface()
  registerToolCases()
  registerLimitCases()
  registerReviewCases()
  registerRouteCases()
  registerIsolationCases()
  registerNoticeCases()
}

// ================================================================================ surface
function registerSurface() {
  row('TB-EP-12', 1, 'the row module exports name fishball-taskboard, inject storage + storageDomain + connection + agents, and apply', async () => {
    const mod = await importBound(SUBJECT.entry)
    assert.equal(mod.name, SUBJECT.name)
    const inject = Array.isArray(mod.inject) ? mod.inject : Object.keys(mod.inject ?? {})
    assert.deepEqual([...inject].sort(), SUBJECT.inject)
    assert.equal(typeof mod.apply, 'function')
  })
  row('TB-EP-12', 2, 'its own cordis.patch.yml inserts the row by package name and disables goal-round-driver and ui-goal; the manifest has dsh.client web and exports ./client', () => {
    const yaml = createRequire(path.join(VERSIONS_DIR, DSH_VERSION, 'package.json'))('yaml')
    const ops = yaml.parse(fs.readFileSync(SUBJECT.patch, SUBJECT.encoding))
    const rows = ops.flatMap((op) => [op, ...Object.values(op).filter(Array.isArray).flat()])
    const found = rows.filter((r) => r?.id === SUBJECT.patchRow.id)
    assert.equal(found.length, 1, 'one row ' + SUBJECT.patchRow.id)
    assert.equal(found[0].name, SUBJECT.patchRow.name)
    for (const native of TAKEOVER.disabledRows) {
      const hit = rows.filter((r) => r?.id === native.id)
      assert.equal(hit.length, 1, 'one patch entry for ' + native.id)
      assert.deepEqual([hit[0].name, hit[0].disabled], [native.name, true], native.id + ' disabled under its package name')
    }
    const manifest = JSON.parse(fs.readFileSync(SUBJECT.manifest, SUBJECT.encoding))
    assert.equal(manifest.name, SUBJECT.name)
    assert.equal(manifest.dsh?.client?.platform, SUBJECT.clientPlatform)
    assert.ok(Object.hasOwn(manifest.exports ?? {}, SUBJECT.clientExport))
  })
}

// ================================================================================ tools
function registerToolCases() {
  row('TB-UC-01', 'main', 'in a session the agent creates a goal, breaks it into subtasks, updates status and progress and reads its own board', async () => {
    const tb = await world()
    const s = await tb.session()
    const empty = await tb.ok(s, TOOL.read, {})
    assert.deepEqual(sortedKeys(empty), READ_KEYS)
    assert.deepEqual([empty.revision, empty.tasks, empty.memos, empty.unfinished, empty.reviews], [REVISION.initial, [], [], 0, []])
    const [goal] = await tb.add(s, [{ title: FIXTURE.goal }])
    assert.deepEqual(sortedKeys(goal), CREATED_KEYS)
    assert.match(goal.id, ID.task)
    const subs = await tb.add(s, [{ title: FIXTURE.flights }, { title: FIXTURE.hotel, note: FIXTURE.note }], goal.id)
    assert.deepEqual(subs.map((x) => [x.title, x.parentId]), [[FIXTURE.flights, goal.id], [FIXTURE.hotel, goal.id]])
    const updated = await tb.ok(s, TOOL.update, { id: subs[0].id, status: STATUS.inProgress, progress: FIXTURE.progressMid })
    assert.deepEqual(pick(updated.task, ['id', 'status', 'progress']), { id: subs[0].id, status: STATUS.inProgress, progress: FIXTURE.progressMid })
    const board = await tb.ok(s, TOOL.read, {})
    assert.equal(board.revision, REVISION.initial + 3 * REVISION.step)
    for (const task of board.tasks) assert.deepEqual(sortedKeys(task), TASK_KEYS)
    assert.deepEqual(pick(byTitle(board, FIXTURE.hotel), ['status', 'progress', 'note', 'parentId']), { status: TASK_DEFAULT.status, progress: TASK_DEFAULT.progress, note: FIXTURE.note, parentId: goal.id })
    assert.equal(board.unfinished, 3)
    const view = await tb.board(s)
    assert.deepEqual(sortedKeys(view), BOARD_KEYS)
    assert.equal(view.sessionId, s)
    assert.deepEqual(pick(view, ['revision', 'tasks', 'memos', 'unfinished', 'reviews']), pick(board, ['revision', 'tasks', 'memos', 'unfinished', 'reviews']), 'GET board is the tool\'s board')
  })
  row('TB-EP-01', 'scope', 'all five board tools are visible in a new session\'s own agent scope', async () => {
    const tb = await world()
    const s = await tb.session()
    assert.deepEqual(await tb.call('visibleTools', { sessionId: s, names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, true])))
  })
  for (const status of AGENT_WRITTEN) {
    row('TB-EP-02', status, 'taskboard_update to ' + status + ' is written; unfinished counts it ' + (UNFINISHED.includes(status) ? 'in' : 'out'), async () => {
      const tb = await world()
      const s = await tb.session()
      const [task] = await tb.add(s, [{ title: FIXTURE.goal, status: status === STATUS.todo ? STATUS.blocked : STATUS.todo }])
      const result = await tb.ok(s, TOOL.update, { id: task.id, status })
      assert.equal(result.task.status, status)
      assert.equal((await tb.ok(s, TOOL.read, {})).unfinished, UNFINISHED.includes(status) ? 1 : 0)
    })
  }
  // AR 5: a status the board does not name, and awaiting_review (never the agent's to set), are refused alike.
  for (const [label, status] of [['a status the board does not name', NOT_A_STATUS], ['awaiting_review (AR 5: only filing a review sets it)', STATUS.awaitingReview]]) {
    row('TB-EP-02', status === NOT_A_STATUS ? 'invalid' : status, label + ' is refused invalid-input (update: status; add: tasks[0].status; nested: tasks[0].subtasks[0].status; under a parentId: tasks[0].status); nothing changes', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[0].id
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id, status })), CODE.invalidInput, FIELD.status)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), status }] })), CODE.invalidInput, FIELD.nested([0], FIELD.status))
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), subtasks: [{ title: FIXTURE.title(2), status }] }] })), CODE.invalidInput, FIELD.nested([0, 0], FIELD.status))
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), status }], parentId: id })), CODE.invalidInput, FIELD.nested([0], FIELD.status))
    })
  }
  row('TB-AR-EP-01', 'descriptions', 'taskboard_read, _add, _update and _resolve_review each describe awaiting_review; read names it among the unfinished', async () => {
    const tb = await world()
    const s = await tb.session()
    const descriptions = await tb.call('toolDescriptions', { sessionId: s, names: [TOOL.read, TOOL.add, TOOL.update, TOOL.resolveReview] })
    for (const [name, description] of Object.entries(descriptions)) assert.match(String(description), AWAITING_MENTION, name + ': ' + description)
    for (const status of UNFINISHED) assert.ok(String(descriptions[TOOL.read]).includes(status), 'taskboard_read names ' + status + ' as unfinished: ' + descriptions[TOOL.read])
  })
  const unknownRows = [
    [1, 'taskboard_update', (tb, s, id) => tb.tool(s, TOOL.update, { id, title: FIXTURE.renamed, [UNKNOWN_KEY]: FIXTURE.ascii }), UNKNOWN_KEY],
    [2, 'taskboard_add item', (tb, s) => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), [UNKNOWN_KEY]: FIXTURE.ascii }] }), FIELD.nested([0], UNKNOWN_KEY)],
    [3, 'taskboard_add nested subtask', (tb, s) => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), subtasks: [{ title: FIXTURE.title(2), [UNKNOWN_KEY]: FIXTURE.ascii }] }] }), FIELD.nested([0, 0], UNKNOWN_KEY)],
    [4, 'taskboard_add top level', (tb, s) => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1) }], [UNKNOWN_KEY]: FIXTURE.ascii }), UNKNOWN_KEY],
    [5, 'taskboard_memo', (tb, s) => tb.tool(s, TOOL.memo, { text: FIXTURE.visa, [UNKNOWN_KEY]: FIXTURE.ascii }), UNKNOWN_KEY],
    [6, 'taskboard_add item naming another session (the board is the caller\'s own)', (tb, s) => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), sessionId: SESSION_ID.unknown() }] }), FIELD.nested([0], 'sessionId')],
    [7, 'taskboard_update with delete (the model cannot delete a task)', (tb, s, id) => tb.tool(s, TOOL.update, { id, delete: true }), FIELD.delete],
  ]
  for (const [part, label, call, field] of unknownRows) {
    row('TB-EP-03', part, label + ' with an unknown key: invalid-input, field ' + field + '; nothing changes', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[0].id
      refused(await unchanged(tb, s, () => call(tb, s, id)), CODE.invalidInput, field)
    })
  }
  row('TB-EP-04', 1, 'unknown id for update or memo: not-found, field id; unknown parentId for add: not-found, field parentId', async () => {
    const tb = await world()
    const s = await seeded(tb)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id: FIXTURE.taskId(), status: STATUS.blocked })), CODE.notFound, FIELD.id)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1) }], parentId: FIXTURE.taskId() })), CODE.notFound, FIELD.parentId)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { id: FIXTURE.memoId(), text: FIXTURE.visa })), CODE.notFound, FIELD.id)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { id: FIXTURE.memoId(), delete: true })), CODE.notFound, FIELD.id)
  })
  const FIRST_ID = Symbol('first task id')
  const shapeRows = [
    [3, 'taskboard_add with tasks a string: field tasks', TOOL.add, { tasks: FIXTURE.notAnObject }, FIELD.tasks],
    [4, 'taskboard_add with no tasks key: field tasks', TOOL.add, {}, FIELD.tasks],
    [5, 'taskboard_update with no id: field id', TOOL.update, { status: STATUS.blocked }, FIELD.id],
    [6, 'taskboard_update naming no field: field title|note|status|progress', TOOL.update, FIRST_ID, FIELD.updateNone],
    [7, 'taskboard_memo add with no text: field text', TOOL.memo, {}, FIELD.text],
  ]
  for (const [part, label, name, args, field] of shapeRows) {
    row('TB-EP-05', part, label + ': invalid-input; nothing changes', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const real = args === FIRST_ID ? { id: (await tb.board(s)).tasks[0].id } : args
      refused(await unchanged(tb, s, () => tb.tool(s, name, real)), CODE.invalidInput, field)
    })
  }
  registerEncodedTasks()
  row('TB-EP-06', 1, 'padded title, note and memo are stored trimmed; a blank title or memo is refused', async () => {
    const tb = await world()
    const s = await tb.session()
    const [task] = await tb.add(s, [{ title: FIXTURE.pad(FIXTURE.goal), note: FIXTURE.pad(FIXTURE.note) }])
    const memo = (await tb.ok(s, TOOL.memo, { text: FIXTURE.pad(FIXTURE.passport) })).memo
    const board = await tb.board(s)
    assert.deepEqual(pick(board.tasks[0], ['id', 'title', 'note']), { id: task.id, title: FIXTURE.goal, note: FIXTURE.note })
    assert.deepEqual(pick(board.memos[0], ['id', 'text']), { id: memo.id, text: FIXTURE.passport })
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.blank }] })), CODE.invalidInput, FIELD.nested([0], FIELD.title))
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id: task.id, title: FIXTURE.blank })), CODE.invalidInput, FIELD.title)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { text: FIXTURE.blank })), CODE.invalidInput, FIELD.text)
  })
  const MEMO = Object.freeze({ add: Symbol('add'), replace: Symbol('replace'), delete: Symbol('delete') })
  const memoForms = [
    [1, 'no id and a text: add', () => ({ text: FIXTURE.visa }), MEMO.add],
    [2, 'id + text: replace the text', (id) => ({ id, text: FIXTURE.visa }), MEMO.replace],
    [3, 'id + delete: true: delete', (id) => ({ id, delete: true }), MEMO.delete],
    [4, 'id alone: invalid-input, field text', (id) => ({ id }), FIELD.text],
    [5, 'id + text + delete: true: invalid-input, field delete', (id) => ({ id, text: FIXTURE.visa, delete: true }), FIELD.delete],
    [6, 'delete: true without id: invalid-input, field delete', () => ({ delete: true }), FIELD.delete],
    [7, 'id + delete: false: invalid-input, field delete', (id) => ({ id, delete: false }), FIELD.delete],
  ]
  for (const [part, label, args, outcome] of memoForms) {
    row('TB-DT-04', part, 'taskboard_memo with ' + label, async () => {
      const tb = await world()
      const s = await seeded(tb)
      const before = await tb.board(s)
      const id = before.memos[0].id
      if (!Object.values(MEMO).includes(outcome)) { refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, args(id))), CODE.invalidInput, outcome); return }
      const result = await tb.ok(s, TOOL.memo, args(id))
      assert.equal(result.revision, before.revision + REVISION.step)
      const memos = (await tb.board(s)).memos
      if (outcome === MEMO.delete) { assert.deepEqual([result.deleted, memos], [id, []]); return }
      assert.deepEqual(sortedKeys(result.memo), MEMO_KEYS)
      assert.equal(result.memo.text, FIXTURE.visa)
      assert.deepEqual(memos.map((m) => m.text), outcome === MEMO.add ? [FIXTURE.passport, FIXTURE.visa] : [FIXTURE.visa])
    })
  }
  const atomicRows = [
    [1, 'a deep subtask with progress 101', { tasks: [{ title: FIXTURE.goal, subtasks: [{ title: FIXTURE.flights }, { title: FIXTURE.hotel, progress: LIMIT.progress.max + 1 }] }] }, CODE.invalidInput, FIELD.nested([0, 1], FIELD.progress)],
    [2, 'the second top-level item with an empty title', { tasks: [{ title: FIXTURE.goal }, { title: '' }] }, CODE.invalidInput, FIELD.nested([1], FIELD.title)],
    [3, 'a valid first item and a second over the depth', { tasks: [{ title: FIXTURE.goal }, chain(LIMIT.depth + 1)] }, CODE.limitReached, FIELD.depth],
    [4, 'no items (tasks: [])', { tasks: [] }, CODE.invalidInput, FIELD.tasks],
  ]
  for (const [part, label, args, code, field] of atomicRows) {
    row('TB-DT-05', part, 'taskboard_add with ' + label + ': ' + code + ' ' + field + '; nothing created', async () => {
      const tb = await world()
      const s = await seeded(tb)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, args)), code, field)
    })
  }
  row('TB-DT-05', 5, 'a valid nested call is one write: created depth-first in item order, appended at the end', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const before = await tb.board(s)
    const leaf = (n) => ({ title: FIXTURE.title(n) })
    const result = await tb.ok(s, TOOL.add, { tasks: [{ ...leaf(1), subtasks: [{ ...leaf(2), subtasks: [leaf(3)] }, leaf(4)] }, leaf(5)] })
    assert.equal(result.revision, before.revision + REVISION.step)
    assert.deepEqual(result.created.map((c) => c.title), [1, 2, 3, 4, 5].map(FIXTURE.title))
    const [a, b] = result.created
    assert.deepEqual(result.created.map((x) => x.parentId), [null, a.id, b.id, a.id, null])
    assert.deepEqual((await tb.board(s)).tasks.map((x) => x.id), [...before.tasks.map((x) => x.id), ...result.created.map((x) => x.id)])
  })
  row('TB-ST-02', 1, 'a no-op update keeps the revision; a refusal keeps it; a change adds 1', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const board = await tb.board(s)
    const task = board.tasks[0]
    for (const args of [{ id: task.id, status: task.status }, { id: task.id, progress: task.progress }, { id: task.id, title: task.title, note: task.note }, { id: task.id, title: FIXTURE.pad(task.title) }]) {
      assert.equal((await tb.ok(s, TOOL.update, args)).revision, board.revision, 'no-op ' + json(args))
    }
    assert.deepEqual(await tb.board(s), board)
    refused(await tb.tool(s, TOOL.update, { id: task.id, progress: LIMIT.progress.max + 1 }), CODE.invalidInput, FIELD.progress)
    assert.equal((await tb.ok(s, TOOL.update, { id: task.id, status: STATUS.blocked })).revision, board.revision + REVISION.step)
  })
}

// ================================================================================ JSON-encoded tasks (the lead's E2E finding)
/**
 * taskboard_add's `tasks` given as a string. One that JSON-encodes an array is decoded and treated exactly
 * like the array: the same board, the same created entries, the same reviews, the same refusals. One that
 * encodes an object or a number, is not JSON, or is empty is refused invalid-input, field tasks.
 */
function registerEncodedTasks() {
  /** What a call leaves behind, without the random ids: created entries, tasks and reviews by title. */
  async function outcome(tb, s, args) {
    const value = await tb.tool(s, TOOL.add, args)
    const board = await tb.board(s)
    const titleOf = (id) => board.tasks.find((t) => t.id === id)?.title ?? null
    return {
      ok: value?.ok, code: value?.code ?? null, field: value?.field ?? null,
      created: (value?.created ?? []).map((c) => [c.title, titleOf(c.parentId)]),
      reviewRequested: (value?.reviewRequested ?? []).map(titleOf),
      tasks: board.tasks.map((t) => [t.title, titleOf(t.parentId), t.status, t.progress, t.note]),
      reviews: board.reviews.map((r) => [titleOf(r.taskId), r.proposedBy, r.suggestion]),
      revision: board.revision,
    }
  }
  /** The same call as an array and as its JSON string, each in a fresh session: the outcomes are equal. */
  async function same(tb, tasks, extra = {}) {
    const asArray = await outcome(tb, await tb.session(), { tasks, ...extra })
    const asString = await outcome(tb, await tb.session(), { tasks: JSON.stringify(tasks), ...extra })
    assert.deepEqual(asString, asArray, 'the encoded string is treated exactly like the array')
    return asString
  }
  row('TB-EP-13', 'valid array', 'tasks as a string encoding a valid array: accepted, the same result as the array', async () => {
    const tb = await world()
    const out = await same(tb, [{ title: FIXTURE.goal, note: FIXTURE.note }, { title: FIXTURE.flights, status: STATUS.inProgress, progress: FIXTURE.progressMid }])
    assert.equal(out.ok, true)
    assert.deepEqual(out.created, [[FIXTURE.goal, null], [FIXTURE.flights, null]])
    assert.equal(out.revision, REVISION.initial + REVISION.step)
  })
  row('TB-EP-13', 'nested', 'a string encoding nested subtasks: created depth-first under their parents, as the array', async () => {
    const tb = await world()
    const out = await same(tb, [{ title: FIXTURE.goal, subtasks: [{ title: FIXTURE.flights, subtasks: [{ title: FIXTURE.title(3) }] }, { title: FIXTURE.hotel }] }])
    assert.equal(out.ok, true)
    assert.deepEqual(out.created, [[FIXTURE.goal, null], [FIXTURE.flights, FIXTURE.goal], [FIXTURE.title(3), FIXTURE.flights], [FIXTURE.hotel, FIXTURE.goal]])
  })
  row('TB-EP-13', 'done item', 'a done item inside the encoded string still becomes a review (proposedBy tool); the task is created awaiting_review at progress 0 (AR 2)', async () => {
    const tb = await world()
    const out = await same(tb, [{ title: FIXTURE.goal, subtasks: [{ title: FIXTURE.flights, status: STATUS.done }] }])
    assert.deepEqual(out.reviewRequested, [FIXTURE.flights])
    assert.deepEqual(out.reviews, [[FIXTURE.flights, REVIEW.by.tool, { status: STATUS.done }]])
    assert.deepEqual(out.tasks.find((t) => t[0] === FIXTURE.flights).slice(2, 4), [STATUS.awaitingReview, TASK_DEFAULT.progress])
  })
  row('TB-EP-13', 'with parentId', 'a string encoding an array under a parentId: added under that parent, as the array', async () => {
    const tb = await world()
    for (const encode of [false, true]) {
      const s = await tb.session()
      const [goal] = await tb.add(s, [{ title: FIXTURE.goal }])
      const tasks = [{ title: FIXTURE.flights }]
      const value = await tb.ok(s, TOOL.add, { tasks: encode ? JSON.stringify(tasks) : tasks, parentId: goal.id })
      assert.deepEqual(value.created.map((c) => [c.title, c.parentId]), [[FIXTURE.flights, goal.id]], encode ? 'encoded' : 'array')
    }
  })
  row('TB-EP-13', 'invalid item', 'a string encoding an array with an invalid item is refused as the array is (invalid-input, tasks[0].progress); nothing created', async () => {
    const tb = await world()
    const out = await same(tb, [{ title: FIXTURE.goal, progress: LIMIT.progress.max + 1 }])
    assert.deepEqual([out.ok, out.code, out.field], [false, CODE.invalidInput, FIELD.nested([0], FIELD.progress)])
    assert.deepEqual(out.tasks, [])
  })
  row('TB-EP-13', 'empty array', 'a string encoding [] is refused as [] is (invalid-input, field tasks)', async () => {
    const tb = await world()
    const out = await same(tb, [])
    assert.deepEqual([out.ok, out.code, out.field], [false, CODE.invalidInput, FIELD.tasks])
  })
  // ---- every argument JSON-encoded (the lab model's E2E habit): decoded only into the field's own kind
  row('TB-EP-13', 'subtasks encoded inside a decoded item', 'tasks encoded, and an item\'s subtasks encoded again inside it: decoded, the same result as the plain arrays', async () => {
    const tb = await world()
    const plain = [{ title: FIXTURE.goal, subtasks: [{ title: FIXTURE.flights }, { title: FIXTURE.hotel }] }]
    const encoded = JSON.stringify([{ title: FIXTURE.goal, subtasks: JSON.stringify([{ title: FIXTURE.flights }, { title: FIXTURE.hotel }]) }])
    const asArray = await outcome(tb, await tb.session(), { tasks: plain })
    const asString = await outcome(tb, await tb.session(), { tasks: encoded })
    assert.deepEqual(asString, asArray)
    assert.deepEqual(asString.created, [[FIXTURE.goal, null], [FIXTURE.flights, FIXTURE.goal], [FIXTURE.hotel, FIXTURE.goal]])
  })
  row('TB-EP-13', 'subtasks encoded in a plain item', 'a plain tasks array whose item carries subtasks as an encoded array: decoded', async () => {
    const tb = await world()
    const out = await outcome(tb, await tb.session(), { tasks: [{ title: FIXTURE.goal, subtasks: JSON.stringify([{ title: FIXTURE.flights }]) }] })
    assert.equal(out.ok, true)
    assert.deepEqual(out.created, [[FIXTURE.goal, null], [FIXTURE.flights, FIXTURE.goal]])
  })
  for (const [label, value] of [['an object', ENCODED.object], ['not JSON', ENCODED.notJson]]) {
    row('TB-EP-13', 'subtasks ' + label, 'an item\'s subtasks as a string that is ' + label + ': invalid-input, field tasks[0].subtasks; nothing created', async () => {
      const tb = await world()
      const s = await seeded(tb)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.goal, subtasks: value }] })), CODE.invalidInput, FIELD.nested([0], ENCODED.subtasksKey))
    })
  }
  // progress: a string encoding an integer is that integer; anything else is refused, field progress.
  for (const [label, value, written] of [['"50"', ENCODED.progress.integer, ENCODED.progress.integerValue], ['"0"', ENCODED.progress.zero, LIMIT.progress.min]]) {
    row('TB-EP-13', 'progress ' + label, 'progress as the string ' + label + ' is the integer ' + written + ' for update, add and a nested add', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[1].id
      assert.equal((await tb.ok(s, TOOL.update, { id, progress: value })).task.progress, written)
      const { created } = await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), progress: value, subtasks: [{ title: FIXTURE.title(2), progress: value }] }] })
      const board = await tb.board(s)
      for (const c of created) assert.equal(board.tasks.find((t) => t.id === c.id).progress, written, c.title)
    })
  }
  for (const [label, value] of [['"50%"', ENCODED.progress.percent], ['"0.5"', ENCODED.progress.fraction], ['"abc"', ENCODED.progress.word], ['"101"', ENCODED.progress.over], ['"-1"', ENCODED.progress.negative]]) {
    row('TB-EP-13', 'progress ' + label, 'progress as the string ' + label + ': invalid-input, field progress (update) / tasks[0].progress (add); nothing changes', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[1].id
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id, progress: value })), CODE.invalidInput, FIELD.progress)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), progress: value }] })), CODE.invalidInput, FIELD.nested([0], FIELD.progress))
    })
  }
  row('TB-EP-13', 'progress "100"', 'progress as the string "100" still becomes a completion review (AR 2: awaiting_review; update keeps the old progress; add starts at 0)', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const task = (await tb.board(s)).tasks[1]
    const updated = await tb.ok(s, TOOL.update, { id: task.id, progress: ENCODED.progress.full })
    assert.deepEqual(updated.reviewRequested, [task.id])
    const added = await tb.ok(s, TOOL.add, { tasks: JSON.stringify([{ title: FIXTURE.title(1), progress: ENCODED.progress.full }]) })
    assert.deepEqual(added.reviewRequested, [added.created[0].id])
    const board = await tb.board(s)
    assertAwaiting(board, task.id, REVIEW.by.tool, { progress: LIMIT.progress.max }, task.progress)
    assertAwaiting(board, added.created[0].id, REVIEW.by.tool, { progress: LIMIT.progress.max }, TASK_DEFAULT.progress)
  })
  // delete: a string encoding a boolean is that boolean.
  row('TB-EP-13', 'delete "true"', 'taskboard_memo with delete as the string "true": the memo is deleted', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const id = (await tb.board(s)).memos[0].id
    const result = await tb.ok(s, TOOL.memo, { id, delete: ENCODED.deleteTrue })
    assert.equal(result.deleted, id)
    assert.deepEqual((await tb.board(s)).memos, [])
  })
  for (const [label, value] of [['"false"', ENCODED.deleteFalse], ['"yes"', ENCODED.deleteWord]]) {
    row('TB-EP-13', 'delete ' + label, 'taskboard_memo with delete as the string ' + label + ': invalid-input, field delete (as delete: false is); nothing changes', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).memos[0].id
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { id, delete: value })), CODE.invalidInput, FIELD.delete)
    })
  }
  // Text fields are never decoded.
  row('TB-EP-13', 'text fields', 'title, note and memo text that look like JSON stay the literal text (add, update, memo)', async () => {
    const tb = await world()
    const s = await tb.session()
    const [task] = await tb.add(s, [{ title: ENCODED.text.number, note: ENCODED.text.array }])
    let board = await tb.board(s)
    assert.deepEqual(pick(board.tasks[0], ['title', 'note']), { title: ENCODED.text.number, note: ENCODED.text.array })
    await tb.ok(s, TOOL.update, { id: task.id, title: ENCODED.text.quoted, note: ENCODED.text.bool })
    const { memo } = await tb.ok(s, TOOL.memo, { text: ENCODED.text.number })
    board = await tb.board(s)
    assert.deepEqual(pick(board.tasks[0], ['title', 'note']), { title: ENCODED.text.quoted, note: ENCODED.text.bool })
    assert.equal(board.memos.find((m) => m.id === memo.id).text, ENCODED.text.number)
    await tb.ok(s, TOOL.memo, { id: memo.id, text: ENCODED.text.quoted })
    assert.equal((await tb.board(s)).memos.find((m) => m.id === memo.id).text, ENCODED.text.quoted)
  })
  row('TB-EP-13', 'id and parentId', 'an id or parentId given JSON-quoted is not decoded: it names no task, so it is refused (field id / parentId); nothing changes', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const board = await tb.board(s)
    const quoted = JSON.stringify(board.tasks[0].id)
    const update = await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id: quoted, status: STATUS.blocked }))
    assert.deepEqual([update?.ok, update?.field], [false, FIELD.id], json(update))
    const add = await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1) }], parentId: quoted }))
    assert.deepEqual([add?.ok, add?.field], [false, FIELD.parentId], json(add))
    const memo = await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { id: JSON.stringify(board.memos[0].id), text: FIXTURE.visa }))
    assert.deepEqual([memo?.ok, memo?.field], [false, FIELD.id], json(memo))
  })
  for (const [label, value] of [['an object', ENCODED.object], ['a number', ENCODED.number], ['not JSON', ENCODED.notJson], ['empty', ENCODED.empty]]) {
    row('TB-EP-13', 'string ' + label, 'tasks as a string that is ' + label + ': invalid-input, field tasks; nothing changes', async () => {
      const tb = await world()
      const s = await seeded(tb)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: value })), CODE.invalidInput, FIELD.tasks)
    })
  }
}

// ================================================================================ limits (BVA)
function registerLimitCases() {
  const lengthRows = (bound) => [
    ['0', ascii(0), bound.min <= 0], ['1', ascii(1), true], ['max ' + bound.max, ascii(bound.max), true], ['max + 1', ascii(bound.max + 1), false],
    ['max astral code points', text(bound.max, FIXTURE.astral), true], ['max + 1 astral code points', text(bound.max + 1, FIXTURE.astral), false],
    ['max padded (checked after trimming)', FIXTURE.pad(ascii(bound.max)), true],
  ]
  lengthRows(LIMIT.title).forEach(([what, value, accepted], index) => {
    row('TB-BVA-01', index + 1, 'title ' + what + ': ' + (accepted ? 'accepted by add and update' : 'invalid-input'), async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[0].id
      if (accepted) { await tb.ok(s, TOOL.add, { tasks: [{ title: value }] }); await tb.ok(s, TOOL.update, { id, title: value }); return }
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: value }] })), CODE.invalidInput, FIELD.nested([0], FIELD.title))
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id, title: value })), CODE.invalidInput, FIELD.title)
    })
  })
  const countRows = (bound) => [['0', 0, bound.min <= 0], ['1', 1, true], ['max ' + bound.max, bound.max, true], ['max + 1', bound.max + 1, false]]
  countRows(LIMIT.note).forEach(([what, n, accepted], index) => {
    row('TB-BVA-02', index + 1, 'note ' + what + ' code points: ' + (accepted ? 'accepted' : 'invalid-input'), async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[0].id
      if (accepted) { await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), note: ascii(n) }] }); assert.equal((await tb.ok(s, TOOL.update, { id, note: ascii(n) })).task.note, ascii(n)); return }
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), note: ascii(n) }] })), CODE.invalidInput, FIELD.nested([0], FIELD.note))
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id, note: ascii(n) })), CODE.invalidInput, FIELD.note)
    })
  })
  countRows(LIMIT.memo).forEach(([what, n, accepted], index) => {
    row('TB-BVA-03', index + 1, 'memo text ' + what + ' code points: ' + (accepted ? 'accepted (add and replace)' : 'invalid-input field text'), async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).memos[0].id
      if (accepted) { await tb.ok(s, TOOL.memo, { text: ascii(n) }); assert.equal((await tb.ok(s, TOOL.memo, { id, text: ascii(n) })).memo.text, ascii(n)); return }
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { text: ascii(n) })), CODE.invalidInput, FIELD.text)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { id, text: ascii(n) })), CODE.invalidInput, FIELD.text)
    })
  })
  // 100 is a valid value that files a review (SPEC 3); -1, 101, 1.5 and "50" are invalid.
  // "50" (a string) is decoded to 50 by the tools since the lead's E2E rule (TB-EP-13); the POST body still refuses it (TB-EP-07).
  const progressRows = [['-1', LIMIT.progress.min - 1, false], ['0', LIMIT.progress.min, true], ['99', LIMIT.progress.max - 1, true], ['101', LIMIT.progress.max + 1, false], ['1.5', FIXTURE.fraction, false], ['"50" (a string encoding an integer)', FIXTURE.numericString, true]]
  progressRows.forEach(([what, value, accepted], index) => {
    row('TB-BVA-04', index + 1, 'progress ' + what + ': ' + (accepted ? 'written' : 'invalid-input progress / tasks[0].progress'), async () => {
      const tb = await world()
      const s = await seeded(tb)
      const id = (await tb.board(s)).tasks[1].id
      if (accepted) {
        const written = typeof value === 'string' ? JSON.parse(value) : value
        assert.equal((await tb.ok(s, TOOL.update, { id, progress: value })).task.progress, written)
        await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), progress: value }] })
        assert.equal((await tb.board(s)).tasks.at(-1).progress, written)
        return
      }
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id, progress: value })), CODE.invalidInput, FIELD.progress)
      refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1), progress: value }] })), CODE.invalidInput, FIELD.nested([0], FIELD.progress))
    })
  })
  row('TB-BVA-05', 1, 'taskboard_add of a chain of depth 5 is accepted; depth 6 is limit-reached, field depth', async () => {
    const tb = await world()
    const s = await tb.session()
    assert.equal((await tb.add(s, [chain(LIMIT.depth)])).length, LIMIT.depth)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [chain(LIMIT.depth + 1)] })), CODE.limitReached, FIELD.depth)
  })
  row('TB-BVA-05', 2, 'under a depth-4 task: two levels refused, one accepted; under a depth-5 task: refused', async () => {
    const tb = await world()
    const s = await tb.session()
    const deepest = (await tb.add(s, [chain(LIMIT.depth - 1)])).at(-1).id
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [chain(2)], parentId: deepest })), CODE.limitReached, FIELD.depth)
    const [fifth] = await tb.add(s, [{ title: FIXTURE.title(LIMIT.depth) }], deepest)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(LIMIT.depth + 1) }], parentId: fifth.id })), CODE.limitReached, FIELD.depth)
  })
  row('TB-BVA-05', 3, 'POST with a chain of depth 6 is 400 limit-reached, field depth; depth 5 is accepted', async () => {
    const tb = await world()
    const s = await tb.session()
    const tasks = []
    for (let level = 0; level <= LIMIT.depth; level += 1) tasks.push(newTask(FIXTURE.title(level), { parentId: tasks.at(-1)?.id ?? null }))
    const over = await unchanged(tb, s, () => tb.save(s, { baseRevision: REVISION.initial, tasks, memos: [] }))
    assert.equal(over.status, ROUTE.status.badRequest)
    refused(over.json, CODE.limitReached, FIELD.depth)
    assert.equal((await tb.save(s, { baseRevision: REVISION.initial, tasks: tasks.slice(0, LIMIT.depth), memos: [] })).status, ROUTE.status.ok)
  })
  row('TB-BVA-06', 1, 'tasks: 499 then 1 = 500 accepted; the 501st is limit-reached, field tasks', async () => {
    const tb = await world()
    const s = await tb.session()
    await tb.add(s, Array.from({ length: LIMIT.tasks - 1 }, (_, i) => ({ title: FIXTURE.title(i) })))
    await tb.add(s, [{ title: FIXTURE.title(LIMIT.tasks) }])
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(LIMIT.tasks + 1) }] })), CODE.limitReached, FIELD.tasks)
    assert.equal((await tb.board(s)).tasks.length, LIMIT.tasks)
  })
  row('TB-BVA-06', 2, 'POST of 501 tasks is 400 limit-reached, field tasks; 500 is accepted', async () => {
    const tb = await world()
    const s = await tb.session()
    const tasks = Array.from({ length: LIMIT.tasks + 1 }, (_, i) => newTask(FIXTURE.title(i)))
    const over = await unchanged(tb, s, () => tb.save(s, { baseRevision: REVISION.initial, tasks, memos: [] }))
    assert.equal(over.status, ROUTE.status.badRequest)
    refused(over.json, CODE.limitReached, FIELD.tasks)
    assert.equal((await tb.save(s, { baseRevision: REVISION.initial, tasks: tasks.slice(0, LIMIT.tasks), memos: [] })).status, ROUTE.status.ok)
  })
  row('TB-BVA-07', 1, 'memos: POST of 201 refused (field memos); 199 then a tool add = 200; the 201st add is limit-reached', async () => {
    const tb = await world()
    const s = await tb.session()
    const memos = Array.from({ length: LIMIT.memos + 1 }, (_, i) => newMemo(FIXTURE.title(i)))
    const over = await unchanged(tb, s, () => tb.save(s, { baseRevision: REVISION.initial, tasks: [], memos }))
    assert.equal(over.status, ROUTE.status.badRequest)
    refused(over.json, CODE.limitReached, FIELD.memos)
    assert.equal((await tb.save(s, { baseRevision: REVISION.initial, tasks: [], memos: memos.slice(0, LIMIT.memos - 1) })).status, ROUTE.status.ok)
    await tb.ok(s, TOOL.memo, { text: FIXTURE.visa })
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.memo, { text: FIXTURE.passport })), CODE.limitReached, FIELD.memos)
  })
}

// ================================================================================ completion reviews (SPEC 3, AR 2–5, 7, 8)
/**
 * AR (the awaiting-review change): filing a completion review moves its task to awaiting_review in the
 * same commit, progress left as it was; only the owner's confirm makes it done; a reject or withdraw
 * returns it to the status and progress it had right before filing (revision + 1). A review exists
 * exactly when its task is awaiting_review (checked after every step).
 */
function registerReviewCases() {
  /** The task the review rows file on: in_progress at a mid progress, so "left as it was" is observable. */
  const BEFORE = Object.freeze({ status: STATUS.inProgress, progress: FIXTURE.progressMid })
  const suggestions = [
    ['status done', { status: STATUS.done }, { status: STATUS.done }],
    ['progress 100', { progress: LIMIT.progress.max }, { progress: LIMIT.progress.max }],
    ['status done and progress 100', { status: STATUS.done, progress: LIMIT.progress.max }, { status: STATUS.done, progress: LIMIT.progress.max }],
  ]
  /** A seeded session whose second task is BEFORE, with that task. */
  async function working(tb, before = BEFORE) {
    const s = await seeded(tb)
    const id = (await tb.board(s)).tasks[1].id
    await tb.ok(s, TOOL.update, { id, ...before })
    return { s, task: byId(await tb.board(s), id) }
  }
  for (const [label, fields, suggestion] of suggestions) {
    row('TB-REV-DT-01', 'update ' + label, 'taskboard_update with ' + label + ' and a note on an in_progress 30% task: one commit (revision + 1); the note is written; the task is awaiting_review at 30%; reviewRequested [id]; the returned task shows awaiting_review; one review proposedBy tool', async () => {
      const tb = await world()
      const { s, task } = await working(tb)
      const before = await tb.board(s)
      const result = await tb.ok(s, TOOL.update, { id: task.id, note: FIXTURE.note, ...fields })
      assert.deepEqual(result.reviewRequested, [task.id])
      const after = await tb.board(s)
      assert.deepEqual([result.revision, after.revision], [before.revision + REVISION.step, before.revision + REVISION.step], 'one revision bump, and the result names it')
      assert.deepEqual(pick(result.task, ['id', 'status', 'progress', 'note']), { id: task.id, status: STATUS.awaitingReview, progress: task.progress, note: FIXTURE.note })
      assert.equal(byId(after, task.id).note, FIXTURE.note)
      assertAwaiting(after, task.id, REVIEW.by.tool, suggestion, task.progress)
      assertInvariant(after)
      const read = await tb.ok(s, TOOL.read, {})
      assert.deepEqual(read.reviews, after.reviews, 'taskboard_read lists the same reviews')
      assert.equal(read.tasks.find((t) => t.id === task.id).status, STATUS.awaitingReview)
    })
    row('TB-REV-DT-01', 'add ' + label, 'taskboard_add with ' + label + ': one commit; the task is created with its title and note, awaiting_review at progress 0 (its non-completion default), and a review is filed', async () => {
      const tb = await world()
      const s = await tb.session()
      const result = await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.goal, note: FIXTURE.note, ...fields }] })
      const [created] = result.created
      assert.deepEqual(result.reviewRequested, [created.id])
      const board = await tb.board(s)
      assert.deepEqual([result.revision, board.revision], [REVISION.initial + REVISION.step, REVISION.initial + REVISION.step])
      assert.deepEqual(pick(board.tasks[0], ['title', 'note']), { title: FIXTURE.goal, note: FIXTURE.note })
      assertAwaiting(board, created.id, REVIEW.by.tool, suggestion, TASK_DEFAULT.progress)
      assertInvariant(board)
    })
  }
  row('TB-REV-DT-01', 'add done at a progress', 'taskboard_add {status: done, progress 30}: the task starts at its non-completion fields (progress 30) and is awaiting_review', async () => {
    const tb = await world()
    const s = await tb.session()
    const [created] = (await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.goal, status: STATUS.done, progress: FIXTURE.progressMid }] })).created
    const board = await tb.board(s)
    assert.deepEqual(pick(byId(board, created.id), ['status', 'progress']), { status: STATUS.awaitingReview, progress: FIXTURE.progressMid })
    assertInvariant(board)
  })
  row('TB-REV-DT-01', 'nested', 'a nested subtask added done: only that subtask is awaiting_review with a review; its parent is written as given', async () => {
    const tb = await world()
    const s = await tb.session()
    const result = await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.goal, status: STATUS.inProgress, subtasks: [{ title: FIXTURE.flights, status: STATUS.done }] }] })
    const [goal, flights] = result.created
    assert.deepEqual(result.reviewRequested, [flights.id])
    const board = await tb.board(s)
    assert.deepEqual(board.tasks.map((t) => [t.title, t.status]), [[FIXTURE.goal, STATUS.inProgress], [FIXTURE.flights, STATUS.awaitingReview]])
    assert.equal(board.reviews.length, 1)
    assertAwaiting(board, flights.id, REVIEW.by.tool, { status: STATUS.done }, TASK_DEFAULT.progress)
    assert.equal(byId(board, goal.id).status, STATUS.inProgress)
  })
  row('TB-REV-BVA-01', 1, 'progress 99 is written with no review; 100 makes the task awaiting_review and keeps 99', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const id = (await tb.board(s)).tasks[0].id
    const at99 = await tb.ok(s, TOOL.update, { id, progress: LIMIT.progress.max - 1 })
    assert.ok(!at99.reviewRequested?.length, 'no review at 99: ' + json(at99))
    assert.equal(at99.task.status, TASK_DEFAULT.status, 'no awaiting_review at 99')
    assert.equal((await tb.board(s)).reviews.length, 0)
    await tb.ok(s, TOOL.update, { id, progress: LIMIT.progress.max })
    assertAwaiting(await tb.board(s), id, REVIEW.by.tool, { progress: LIMIT.progress.max }, LIMIT.progress.max - 1)
  })
  row('TB-AR-EP-02', 'unfinished', 'an awaiting_review task is unfinished: taskboard_read and GET board count it; after the owner confirms it is not', async () => {
    const tb = await world()
    const s = await tb.session()
    const [created] = (await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.goal, status: STATUS.done }] })).created
    assert.deepEqual([(await tb.ok(s, TOOL.read, {})).unfinished, (await tb.board(s)).unfinished], [1, 1])
    const board = await tb.board(s)
    assert.equal((await tb.review(s, resolveArgs(board.reviews[0], board, REVIEW.decision.confirm))).status, ROUTE.status.ok)
    assert.equal(byId(await tb.board(s), created.id).status, STATUS.done)
    assert.deepEqual([(await tb.ok(s, TOOL.read, {})).unfinished, (await tb.board(s)).unfinished], [0, 0])
  })
  /** A task filed for review from `before` (taskboard_update with `fields`): the session, the task as it was, the board and its review. */
  async function reviewed(tb, before = BEFORE, fields = { status: STATUS.done }) {
    const { s, task } = await working(tb, before)
    await tb.ok(s, TOOL.update, { id: task.id, ...fields })
    const board = await tb.board(s)
    return { s, task, board, review: board.reviews[0] }
  }
  const resolveArgs = (review, board, decision) => ({ reviewId: review.reviewId, expectedReviewVersion: review.reviewVersion, baseRevision: board.revision, decision })

  // ---- AR 5: an awaiting_review task is not the agent's to change
  const lockedUpdates = [
    ['title', { title: FIXTURE.renamed }], ['note', { note: FIXTURE.note }], ['progress + 1', { progress: FIXTURE.progressMid + 1 }],
    ['status in_progress', { status: STATUS.inProgress }], ['status todo', { status: STATUS.todo }], ['status blocked', { status: STATUS.blocked }], ['status dropped', { status: STATUS.dropped }],
    ['status done again', { status: STATUS.done }], ['progress 100 again', { progress: LIMIT.progress.max }], ['its own fields unchanged (status/progress as they are)', { progress: FIXTURE.progressMid }],
  ]
  for (const [label, fields] of lockedUpdates) {
    row('TB-AR-DT-01', label, 'taskboard_update of an awaiting_review task (' + label + '): refused awaiting-review, field id; nothing changes, the review stays', async () => {
      const tb = await world()
      const { s, task } = await reviewed(tb)
      refusedAwaiting(await unchanged(tb, s, () => tb.tool(s, TOOL.update, { id: task.id, ...fields })))
      assertInvariant(await tb.board(s))
    })
  }
  row('TB-AR-DT-01', 'subtask', 'taskboard_add of a subtask under an awaiting_review task is allowed; the parent stays awaiting_review with its review', async () => {
    const tb = await world()
    const { s, task, review } = await reviewed(tb)
    const [child] = await tb.add(s, [{ title: FIXTURE.title(1) }], task.id)
    const board = await tb.board(s)
    assert.equal(child.parentId, task.id)
    assert.equal(byId(board, child.id).status, TASK_DEFAULT.status)
    assert.equal(assertAwaiting(board, task.id, REVIEW.by.tool, { status: STATUS.done }, task.progress).reviewId, review.reviewId)
  })

  // ---- AR 3, 4: resolving
  row('TB-REV-DT-02', 'model confirm', 'taskboard_resolve_review confirm by the model is refused self-review; nothing changes, the task stays awaiting_review', async () => {
    const tb = await world()
    const { s, task, board, review } = await reviewed(tb)
    refused(await unchanged(tb, s, () => tb.tool(s, TOOL.resolveReview, resolveArgs(review, board, REVIEW.decision.confirm))), CODE.selfReview)
    assert.equal(byId(await tb.board(s), task.id).status, STATUS.awaitingReview)
  })
  // Reject returns the task to exactly where it was before filing, for every open status it may have had.
  const priors = [
    ['in_progress 30%', BEFORE], ['todo 0%', { status: STATUS.todo, progress: TASK_DEFAULT.progress }], ['blocked 80%', { status: STATUS.blocked, progress: FIXTURE.progressLate }],
  ]
  const rejecters = [
    ['the agent (taskboard_resolve_review)', async (tb, s, args) => { const r = await tb.ok(s, TOOL.resolveReview, args); assert.equal(r.reviewId, args.reviewId); return r.revision }],
    ['the owner (POST review)', async (tb, s, args) => { const r = await tb.review(s, args); assert.equal(r.status, ROUTE.status.ok, r.text); return r.json?.revision }],
  ]
  for (const [priorLabel, prior] of priors) {
    for (const [who, reject] of rejecters) {
      row('TB-REV-ST-02', who + ' from ' + priorLabel, 'a reject by ' + who + ' of a review filed from ' + priorLabel + ': the review is removed and the task is ' + priorLabel + ' again; revision + 1', async () => {
        const tb = await world()
        const { s, task, board, review } = await reviewed(tb, prior)
        const revision = await reject(tb, s, resolveArgs(review, board, REVIEW.decision.reject))
        const after = await tb.board(s)
        assert.deepEqual(after.reviews, [])
        assert.deepEqual(pick(byId(after, task.id), ['status', 'progress', 'title', 'note']), pick(task, ['status', 'progress', 'title', 'note']))
        assert.equal(after.revision, board.revision + REVISION.step)
        if (revision !== undefined) assert.equal(revision, after.revision, 'the answer names the new revision')
        assertInvariant(after)
      })
    }
  }
  row('TB-REV-ST-02', 'added', 'a reject of a review filed by taskboard_add returns the task to its non-completion fields (todo 0%)', async () => {
    const tb = await world()
    const s = await tb.session()
    const [created] = (await tb.ok(s, TOOL.add, { tasks: [{ title: FIXTURE.goal, status: STATUS.done }] })).created
    const board = await tb.board(s)
    await tb.ok(s, TOOL.resolveReview, resolveArgs(board.reviews[0], board, REVIEW.decision.reject))
    const after = await tb.board(s)
    assert.deepEqual(pick(byId(after, created.id), ['status', 'progress']), { status: TASK_DEFAULT.status, progress: TASK_DEFAULT.progress })
    assert.deepEqual(after.reviews, [])
  })
  row('TB-REV-ST-02', 'after a reject', 'after a reject the agent may update the task again and file a new review', async () => {
    const tb = await world()
    const { s, task, board, review } = await reviewed(tb)
    await tb.ok(s, TOOL.resolveReview, resolveArgs(review, board, REVIEW.decision.reject))
    assert.equal((await tb.ok(s, TOOL.update, { id: task.id, progress: FIXTURE.progressLate })).task.progress, FIXTURE.progressLate)
    await tb.ok(s, TOOL.update, { id: task.id, status: STATUS.done })
    assertAwaiting(await tb.board(s), task.id, REVIEW.by.tool, { status: STATUS.done }, FIXTURE.progressLate)
  })
  // Confirm: done; progress 100 only when the suggestion had progress 100.
  for (const [label, fields, progress] of [['status done', { status: STATUS.done }, FIXTURE.progressMid], ['progress 100', { progress: LIMIT.progress.max }, LIMIT.progress.max], ['status done and progress 100', { status: STATUS.done, progress: LIMIT.progress.max }, LIMIT.progress.max]]) {
    row('TB-REV-DT-02', 'owner confirm ' + label, 'POST review confirm by the owner of a review suggesting ' + label + ' (filed at 30%): the task is done at ' + progress + '%; the review is cleared; revision + 1', async () => {
      const tb = await world()
      const { s, task, board, review } = await reviewed(tb, BEFORE, fields)
      const r = await tb.review(s, resolveArgs(review, board, REVIEW.decision.confirm))
      assert.equal(r.status, ROUTE.status.ok, r.text)
      const after = await tb.board(s)
      assert.deepEqual(pick(byId(after, task.id), ['status', 'progress']), { status: STATUS.done, progress })
      assert.deepEqual(after.reviews, [])
      assert.equal(after.revision, board.revision + REVISION.step)
    })
  }
  // AR 3: confirm is refused 409 stale (nothing applied) on a wrong reviewVersion or baseRevision.
  const staleRows = [
    ['an old baseRevision (another task changed)', async (tb, s, board) => { await tb.ok(s, TOOL.update, { id: board.tasks[2].id, status: STATUS.blocked }) }, (review, board) => resolveArgs(review, board, REVIEW.decision.confirm)],
    ['baseRevision + 1', async () => {}, (review, board) => ({ ...resolveArgs(review, board, REVIEW.decision.confirm), baseRevision: board.revision + REVISION.step })],
    ['reviewVersion + 1', async () => {}, (review, board) => ({ ...resolveArgs(review, board, REVIEW.decision.confirm), expectedReviewVersion: review.reviewVersion + 1 })],
  ]
  for (const [label, between, args] of staleRows) {
    row('TB-REV-ST-01', label, 'POST review confirm with ' + label + ' is 409 stale; nothing applied, the task stays awaiting_review', async () => {
      const tb = await world()
      const { s, board, review } = await reviewed(tb)
      await between(tb, s, board)
      const r = await unchanged(tb, s, () => tb.review(s, args(review, board)))
      assert.equal(r.status, ROUTE.status.conflict, r.text)
      assert.equal(r.json?.code, CODE.stale)
    })
  }
  // AR 3 names "no longer awaiting_review" as stale; by AR 2's invariant that task's review is gone too, so the
  // route may equally answer the unchanged unknown-review refusal (AR 11). Either way nothing is applied.
  row('TB-REV-ST-01', 'no longer awaiting', 'the owner\'s save moved the task to in_progress (its review dropped): a confirm of that review with the current baseRevision is refused (409 stale or 404 not-found reviewId); nothing applied', async () => {
    const tb = await world()
    const { s, task, review } = await reviewed(tb)
    await tb.userSave(s, (b) => ({ ...b, tasks: edited(b.tasks, task.id, { status: STATUS.inProgress }) }))
    const current = await tb.board(s)
    const r = await unchanged(tb, s, () => tb.review(s, resolveArgs(review, current, REVIEW.decision.confirm)))
    const refusals = [[ROUTE.status.conflict, CODE.stale], [ROUTE.status.notFound, CODE.notFound]]
    assert.ok(refusals.some(([status, code]) => r.status === status && r.json?.code === code), 'refused: ' + r.status + ' ' + r.text)
    assert.equal(byId(current, task.id).status, STATUS.inProgress)
  })
  // AR 8: the owner's save of an awaiting_review task, and of awaiting_review on any other task.
  const saves = [
    ['deletes the task', (b, id) => ({ ...b, tasks: b.tasks.filter((t) => t.id !== id) }), false, null],
    ['moves it to dropped', (b, id) => ({ ...b, tasks: edited(b.tasks, id, { status: STATUS.dropped }) }), false, STATUS.dropped],
    ['moves it to done', (b, id) => ({ ...b, tasks: edited(b.tasks, id, { status: STATUS.done }) }), false, STATUS.done],
    ['moves it to in_progress', (b, id) => ({ ...b, tasks: edited(b.tasks, id, { status: STATUS.inProgress }) }), false, STATUS.inProgress],
    ['moves it to todo', (b, id) => ({ ...b, tasks: edited(b.tasks, id, { status: STATUS.todo }) }), false, STATUS.todo],
    ['moves it to blocked', (b, id) => ({ ...b, tasks: edited(b.tasks, id, { status: STATUS.blocked }) }), false, STATUS.blocked],
    ['keeps it awaiting_review, title and note edited', (b, id) => ({ ...b, tasks: edited(b.tasks, id, { title: FIXTURE.renamed, note: FIXTURE.note }) }), true, STATUS.awaitingReview],
    ['changes another task only (control)', (b, id) => ({ ...b, tasks: b.tasks.map((t) => (t.id === id ? t : { ...t, note: FIXTURE.note })) }), true, STATUS.awaitingReview],
  ]
  for (const [label, edit, kept, status] of saves) {
    row('TB-REV-DT-03', label, 'an owner save that ' + label + ': saved; the review is ' + (kept ? 'kept and still confirmable' : 'dropped'), async () => {
      const tb = await world()
      const { s, task } = await reviewed(tb)
      const { response } = await tb.userSave(s, (b) => edit(b, task.id))
      assert.equal(response.status, ROUTE.status.ok, response.text)
      const after = await tb.board(s)
      assert.equal(byId(after, task.id)?.status ?? null, status)
      assert.equal(after.reviews.filter((r) => r.taskId === task.id).length, kept ? 1 : 0, json(after.reviews))
      assert.equal((await tb.ok(s, TOOL.read, {})).reviews.length, kept ? 1 : 0, 'taskboard_read agrees')
      assertInvariant(after)
      if (!kept) return
      const r = await tb.review(s, resolveArgs(after.reviews[0], after, REVIEW.decision.confirm))
      assert.equal(r.status, ROUTE.status.ok, 'still confirmable: ' + r.text)
      assert.equal(byId(await tb.board(s), task.id).status, STATUS.done)
    })
  }
  const promote = [
    ['an existing todo task', (b) => { const index = b.tasks.findIndex((t) => t.status === STATUS.todo); return { index, body: { ...b, tasks: edited(b.tasks, b.tasks[index].id, { status: STATUS.awaitingReview }) } } }],
    ['a new task', (b) => ({ index: b.tasks.length, body: { ...b, tasks: [...b.tasks, newTask(FIXTURE.title(1), { status: STATUS.awaitingReview })] } })],
  ]
  for (const [label, make] of promote) {
    row('TB-AR-DT-02', label, 'an owner save setting awaiting_review on ' + label + ' (not awaiting before): 400 invalid-input, field tasks[<index>].status; nothing saved', async () => {
      const tb = await world()
      const { s } = await reviewed(tb)
      const before = await tb.board(s)
      const { index, body } = make({ baseRevision: before.revision, tasks: before.tasks.map(postTask), memos: before.memos.map(postMemo) })
      const r = await unchanged(tb, s, () => tb.save(s, body))
      assert.equal(r.status, ROUTE.status.badRequest, r.text)
      refused(r.json, CODE.invalidInput, FIELD.item(FIELD.tasks, index, FIELD.status))
    })
  }
}

// ================================================================================ routes (SPEC 4)
function registerRouteCases() {
  const routes = [
    [ROUTE.get, ROUTE.board], [ROUTE.post, ROUTE.board], [ROUTE.get, ROUTE.judge], [ROUTE.post, ROUTE.settings], [ROUTE.post, ROUTE.resume], [ROUTE.post, ROUTE.review], [ROUTE.get, ROUTE.events],
  ]
  const request = (tb, method, route, sessionId) => {
    const url = route + (sessionId === null ? '' : '?' + ROUTE.sessionParam + '=' + sessionId)
    return method === ROUTE.get && route === ROUTE.events
      ? fetch(tb.w.origin + url, { headers: { cookie: tb.w.cookie, origin: tb.w.origin } }).then(async (res) => ({ status: res.status, json: res.status === ROUTE.status.ok ? (res.body.cancel(), undefined) : await res.json().catch(() => undefined) }))
      : tb.request(url, method === ROUTE.post ? { method, body: {} } : {})
  }
  for (const [method, route] of routes) {
    row('TB-ROUTE-EP-01', method + ' ' + route, 'a missing or malformed session id answers 400 invalid-input; a well-formed unknown one answers 404 no-session', async () => {
      const tb = await world()
      for (const bad of [null, ...SESSION_ID.malformed]) {
        const r = await request(tb, method, route, bad)
        assert.equal(r.status, ROUTE.status.badRequest, 'session ' + bad + ': ' + json(r.json))
        assert.equal(r.json?.code, CODE.invalidInput)
      }
      const r = await request(tb, method, route, SESSION_ID.unknown())
      assert.equal(r.status, ROUTE.status.notFound, json(r.json))
      assert.equal(r.json?.code, CODE.noSession)
    })
  }
  const NO_FIELD = null
  const postRows = [
    ['unparsable JSON', () => FIXTURE.unparsable, CODE.invalidInput, NO_FIELD],
    ['baseRevision missing', (b) => without(b, FIELD.baseRevision), CODE.invalidInput, FIELD.baseRevision],
    ['baseRevision a string', (b) => ({ ...b, baseRevision: String(b.baseRevision) }), CODE.invalidInput, FIELD.baseRevision],
    ['baseRevision a fraction', (b) => ({ ...b, baseRevision: b.baseRevision + FIXTURE.fraction }), CODE.invalidInput, FIELD.baseRevision],
    ['tasks not an array', (b) => ({ ...b, tasks: FIXTURE.notAnObject }), CODE.invalidInput, FIELD.tasks],
    ['memos not an array', (b) => ({ ...b, memos: FIXTURE.notAnObject }), CODE.invalidInput, FIELD.memos],
    ['an unknown top-level key', (b) => ({ ...b, [UNKNOWN_KEY]: FIXTURE.ascii }), CODE.invalidInput, UNKNOWN_KEY],
    ['a task with an unknown key', (b) => ({ ...b, tasks: edited(b.tasks, b.tasks[0].id, { [UNKNOWN_KEY]: FIXTURE.ascii }) }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, UNKNOWN_KEY)],
    ['a task without note', (b) => ({ ...b, tasks: [without(b.tasks[0], FIELD.note), ...b.tasks.slice(1)] }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, FIELD.note)],
    ['a task without parentId', (b) => ({ ...b, tasks: [without(b.tasks[0], FIELD.parentId), ...b.tasks.slice(1)] }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, FIELD.parentId)],
    ['a task progress "50"', (b) => ({ ...b, tasks: edited(b.tasks, b.tasks[0].id, { progress: FIXTURE.numericString }) }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, FIELD.progress)],
    ['a task progress 101', (b) => ({ ...b, tasks: edited(b.tasks, b.tasks[0].id, { progress: LIMIT.progress.max + 1 }) }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, FIELD.progress)],
    ['a task status the board does not name', (b) => ({ ...b, tasks: edited(b.tasks, b.tasks[0].id, { status: NOT_A_STATUS }) }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, FIELD.status)],
    ['a blank task title', (b) => ({ ...b, tasks: edited(b.tasks, b.tasks[0].id, { title: FIXTURE.blank }) }), CODE.invalidInput, FIELD.item(FIELD.tasks, 0, FIELD.title)],
    ['a new task with a malformed id', (b) => ({ ...b, tasks: [b.tasks[0], { ...newTask(FIXTURE.title(1)), id: FIXTURE.malformedTaskId }] }), CODE.invalidInput, FIELD.item(FIELD.tasks, 1, FIELD.id)],
    ['a duplicate task id', (b) => ({ ...b, tasks: [b.tasks[0], { ...newTask(FIXTURE.title(1)), id: b.tasks[0].id }] }), CODE.invalidInput, FIELD.item(FIELD.tasks, 1, FIELD.id)],
    ['a parentId naming no task of the body', (b) => ({ ...b, tasks: [b.tasks[0], newTask(FIXTURE.title(1), { parentId: FIXTURE.taskId() })] }), CODE.invalidInput, FIELD.item(FIELD.tasks, 1, FIELD.parentId)],
    ['a parentId cycle', (b) => { const x = newTask(FIXTURE.title(1)); const y = newTask(FIXTURE.title(2), { parentId: x.id }); return { ...b, tasks: [b.tasks[0], { ...x, parentId: y.id }, y] } }, CODE.invalidInput, FIELD.anyParentId],
    ['a new memo with a malformed id', (b) => ({ ...b, memos: [...b.memos, { id: FIXTURE.malformedMemoId, text: FIXTURE.visa }] }), CODE.invalidInput, FIELD.item(FIELD.memos, 1, FIELD.id)],
    ['a blank memo text', (b) => ({ ...b, memos: [{ ...b.memos[0], text: FIXTURE.blank }] }), CODE.invalidInput, FIELD.item(FIELD.memos, 0, FIELD.text)],
  ]
  postRows.forEach(([label, edit, code, field], index) => {
    row('TB-EP-07', index + 1, 'POST with ' + label + ': 400 ' + code + (field === NO_FIELD ? ' with no field' : ', field ' + field) + '; unchanged', async () => {
      const tb = await world()
      const s = await seeded(tb)
      const before = await tb.board(s)
      const body = edit({ baseRevision: before.revision, tasks: before.tasks.map(postTask), memos: before.memos.map(postMemo) })
      const r = await unchanged(tb, s, () => (typeof body === 'string' ? tb.rawPost(ROUTE.board, s, body) : tb.save(s, body)))
      assert.equal(r.status, ROUTE.status.badRequest, json(r.json))
      refused(r.json, code, field === NO_FIELD ? undefined : field)
      if (field === NO_FIELD) assert.equal(r.json.field, undefined)
    })
  })
  const baseRows = [['current', (r) => r, true], ['current - 1', (r) => r - 1, false], ['current + 1', (r) => r + 1, false], ['-1', () => -1, false]]
  baseRows.forEach(([what, baseOf, fresh], index) => {
    row('TB-BVA-11', index + 1, 'baseRevision ' + what + ': ' + (fresh ? '200 {ok, revision, changed, notified}, committed at current + 1' : '409 stale with the current revision; unchanged'), async () => {
      const tb = await world()
      const s = await seeded(tb)
      const board = await tb.board(s)
      const body = { baseRevision: baseOf(board.revision), tasks: [...board.tasks.map(postTask), newTask(FIXTURE.title(1))], memos: board.memos.map(postMemo) }
      if (fresh) {
        const r = await tb.save(s, body)
        assert.equal(r.status, ROUTE.status.ok, r.text)
        assert.deepEqual(sortedKeys(r.json), SAVE_KEYS)
        assert.deepEqual([r.json.revision, r.json.changed, r.json.notified], [board.revision + REVISION.step, true, false])
        return
      }
      const r = await unchanged(tb, s, () => tb.save(s, body))
      assert.equal(r.status, ROUTE.status.conflict)
      assert.deepEqual(pick(r.json, ['ok', 'code', 'revision']), { ok: false, code: CODE.stale, revision: board.revision })
    })
  })
  row('TB-ST-03', 1, 'a draft at r; the agent commits r+1; the draft\'s save is 409 stale (r+1); after a reload it commits r+2', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const draft = await tb.board(s)
    await tb.ok(s, TOOL.update, { id: draft.tasks[0].id, status: STATUS.inProgress })
    const body = (b) => ({ baseRevision: b.revision, tasks: b.tasks.map(postTask), memos: [...b.memos.map(postMemo), newMemo(FIXTURE.visa)] })
    const stale = await unchanged(tb, s, () => tb.save(s, body(draft)))
    assert.deepEqual([stale.status, stale.json?.code, stale.json?.revision], [ROUTE.status.conflict, CODE.stale, draft.revision + REVISION.step])
    const ok = await tb.save(s, body(await tb.board(s)))
    assert.equal(ok.json?.revision, draft.revision + 2 * REVISION.step)
  })
  row('TB-DT-02', 'equal body', 'an equal body (also after trimming, or with other client times) commits nothing: changed false, notified false', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const board = await tb.board(s)
    for (const edit of [(t) => t, (t) => ({ ...t, title: FIXTURE.pad(t.title) }), (t) => ({ ...t, createdAt: FIXTURE.clientTime, updatedAt: FIXTURE.clientTime })]) {
      const r = await tb.save(s, { baseRevision: board.revision, tasks: board.tasks.map((t) => edit(postTask(t))), memos: board.memos.map(postMemo) })
      assert.deepEqual([r.status, r.json?.changed, r.json?.notified, r.json?.revision], [ROUTE.status.ok, false, false, board.revision])
    }
    assert.deepEqual(await tb.board(s), board)
  })
  row('TB-ST-05', 1, 'events?session=: the first frame is the GET body; a tool change and a save each send one; a judge settings change sends an event: judge frame {sessionId, version}', async () => {
    const tb = await world()
    const s = await seeded(tb)
    const stream = await tb.events(s)
    try {
      assert.equal(stream.status, ROUTE.status.ok)
      const first = await stream.next(WAIT.frameMs, '')
      assert.deepEqual(first?.body, await tb.board(s), 'one frame at once, equal to GET')
      await tb.ok(s, TOOL.update, { id: first.body.tasks[0].id, status: STATUS.blocked })
      const second = await stream.next(WAIT.frameMs, '')
      assert.deepEqual(second?.body, await tb.board(s))
      await tb.userSave(s, (b) => ({ ...b, memos: [...b.memos, newMemo(FIXTURE.visa)] }))
      const third = await stream.next(WAIT.frameMs, '')
      assert.equal(third?.body.revision, second.body.revision + REVISION.step)
      assert.equal((await tb.settings(s, { enabled: false })).status, ROUTE.status.ok)
      const judge = await stream.next(WAIT.frameMs, ROUTE.judgeEvent)
      assert.ok(judge, 'an event: judge frame after a settings change')
      assert.deepEqual(sortedKeys(judge.body), ['sessionId', 'version'])
      assert.equal(judge.body.sessionId, s)
      assert.equal(typeof judge.body.version, 'number')
    } finally { await stream.close() }
  })
}

// ================================================================================ isolation (SPEC 2)
function registerIsolationCases() {
  row('TB-ISO-EP-01', 'two sessions', 'what one session\'s agent writes is invisible to another session: its tools, GET and judge view stay empty/defaults', async () => {
    const tb = await world()
    const a = await seeded(tb)
    const b = await tb.session()
    const readB = await tb.ok(b, TOOL.read, {})
    assert.deepEqual([readB.revision, readB.tasks, readB.memos, readB.reviews], [REVISION.initial, [], [], []])
    const viewB = await tb.board(b)
    assert.deepEqual([viewB.sessionId, viewB.tasks, viewB.memos], [b, [], []])
    const idA = (await tb.board(a)).tasks[0].id
    refused(await tb.tool(b, TOOL.update, { id: idA, status: STATUS.blocked }), CODE.notFound, FIELD.id)
    assert.equal((await tb.board(a)).tasks[0].status, STATUS.todo, 'A unchanged by B')
    assert.equal((await tb.settings(a, { enabled: false })).status, ROUTE.status.ok)
    assert.equal((await tb.judgeView(b)).session.enabled, true, 'B\'s switch is its own')
    assert.equal((await tb.judgeView(a)).session.enabled, false)
  })
  row('TB-ISO-EP-01', 'save', 'an owner save to one session never touches another; a stale check uses that session\'s own revision', async () => {
    const tb = await world()
    const a = await seeded(tb)
    const b = await tb.session()
    const r = await tb.save(b, { baseRevision: REVISION.initial, tasks: [newTask(FIXTURE.visa)], memos: [] })
    assert.equal(r.status, ROUTE.status.ok, r.text)
    assert.ok(!(await tb.board(a)).tasks.some((t) => t.title === FIXTURE.visa))
  })
  row('TB-ISO-EP-01', 'events', 'a session\'s event stream sends no frame for another session\'s change', async () => {
    const tb = await world()
    const a = await seeded(tb)
    const b = await tb.session()
    const stream = await tb.events(b)
    try {
      assert.ok(await stream.next(WAIT.frameMs, ''), 'B\'s first frame')
      await tb.ok(a, TOOL.update, { id: (await tb.board(a)).tasks[0].id, status: STATUS.blocked })
      assert.equal(await stream.next(WAIT.quietMs, ''), undefined, 'no frame for A\'s change')
    } finally { await stream.close() }
  })
  row('TB-ISO-ST-01', 'fork', 'a fork of a session with tasks is another session with an empty board and the tools; its writes stay on its own board', async () => {
    const tb = await world()
    const a = await tb.session()
    await tb.add(a, [{ title: FIXTURE.goal }])
    await tb.run(a, [[{ text: FIXTURE.marker() }]])
    const { sessionId: f } = await tb.call('fork', { sessionId: a })
    assert.notEqual(f, a)
    const board = await tb.board(f)
    assert.deepEqual([board.tasks, board.memos, board.reviews], [[], [], []], 'the fork\'s board is empty')
    await tb.add(f, [{ title: FIXTURE.visa }])
    assert.deepEqual((await tb.board(a)).tasks.map((t) => t.title), [FIXTURE.goal], 'the parent board is unchanged')
    assert.deepEqual((await tb.board(f)).tasks.map((t) => t.title), [FIXTURE.visa])
  })
}

// ================================================================================ Fishball manager (DOC §5, SPEC 16)
function registerNoticeCases() {
  /** A manager session with core's fake bound: the goal + 2 subtasks + memo board. */
  async function manager(tb) {
    const s = await seeded(tb)
    await tb.call('coreSet', { manager: s, notify: FAKE_CORE.notify.queued })
    return s
  }
  const count = async (tb) => (await tb.call('coreNotices')).length
  async function assertNotice(tb, before, revision, lines) {
    const notices = await tb.call('coreNotices')
    assert.equal(notices.length, before + 1, 'exactly one notify: ' + json(notices.slice(before)))
    const notice = notices.at(-1)
    assert.deepEqual([notice.pluginId, notice.wake], [NOTICE.pluginId, NOTICE.wake])
    assert.match(String(notice.dedupeKey), NOTICE.dedupeKey)
    assert.equal(notice.text, NOTICE.text(revision, lines))
  }
  const wakeRows = [
    ['the manager, notify queued', true, FAKE_CORE.notify.queued, true],
    ['the manager, notify held', true, FAKE_CORE.notify.held, true],
    ['the manager, notify refuses', true, FAKE_CORE.notify.reject, false],
    ['a session that is not the manager', false, FAKE_CORE.notify.queued, false],
  ]
  for (const [label, isManager, mode, notified] of wakeRows) {
    row('TB-DT-02', label, 'a changing save of ' + label + ': changed true, notified ' + notified + '; the save stands' + (isManager ? '' : '; nobody is told'), async () => {
      const tb = await world()
      const s = isManager ? await manager(tb) : await seeded(tb)
      if (!isManager) await tb.call('coreSet', { manager: await tb.session() })
      await tb.call('coreSet', { notify: mode })
      const before = await count(tb)
      const { before: board, response } = await tb.userSave(s, (b) => ({ ...b, tasks: edited(b.tasks, b.tasks[0].id, { status: STATUS.blocked }) }))
      assert.deepEqual([response.status, response.json?.changed, response.json?.notified], [ROUTE.status.ok, true, notified])
      assert.equal((await tb.board(s)).tasks[0].status, STATUS.blocked)
      assert.equal(await count(tb), before + (isManager ? 1 : 0))
      assert.equal(response.json.revision, board.revision + REVISION.step)
      await tb.call('coreSet', { notify: FAKE_CORE.notify.queued })
    })
  }
  row('TB-UC-02', 'main', 'the manager\'s save that deletes, changes and adds tasks and adds a memo wakes Fishball once with the DOC §5 text', async () => {
    const tb = await world()
    const s = await tb.session()
    await tb.call('coreSet', { manager: s, notify: FAKE_CORE.notify.queued })
    const [goal] = await tb.add(s, [{ title: FIXTURE.goal }])
    await tb.add(s, [{ title: FIXTURE.oldIdea, subtasks: [{ title: FIXTURE.title(1) }, { title: FIXTURE.title(2) }] }])
    const before = await tb.board(s)
    const old = byTitle(before, FIXTURE.oldIdea)
    const n = await count(tb)
    const flights = newTask(FIXTURE.flights, { parentId: goal.id })
    const r = await tb.save(s, {
      baseRevision: before.revision,
      tasks: [...edited(before.tasks.map(postTask), goal.id, { status: STATUS.inProgress, progress: FIXTURE.progressMid }).filter((x) => x.id !== old.id && x.parentId !== old.id), flights],
      memos: [newMemo(FIXTURE.passport)],
    })
    assert.deepEqual([r.status, r.json?.changed, r.json?.notified], [ROUTE.status.ok, true, true])
    await assertNotice(tb, n, before.revision + REVISION.step, [
      NOTICE.deletedTask(FIXTURE.oldIdea, 2),
      NOTICE.changedTask(FIXTURE.goal, [NOTICE.part.status(STATUS.todo, STATUS.inProgress), NOTICE.part.progress(TASK_DEFAULT.progress, FIXTURE.progressMid)]),
      NOTICE.addedTask(FIXTURE.flights, FIXTURE.goal),
      NOTICE.addedMemo(FIXTURE.passport),
    ])
  })
  const lineRows = [
    ['add a top-level task', (b) => ({ ...b, tasks: [...b.tasks, newTask(FIXTURE.title(1))] }), () => [NOTICE.addedTask(FIXTURE.title(1))]],
    ['add a subtask', (b, ids) => ({ ...b, tasks: [...b.tasks, newTask(FIXTURE.title(1), { parentId: ids.goal })] }), () => [NOTICE.addedTask(FIXTURE.title(1), FIXTURE.goal)]],
    ['change a title', (b, ids) => ({ ...b, tasks: edited(b.tasks, ids.goal, { title: FIXTURE.renamed }) }), () => [NOTICE.changedTask(FIXTURE.goal, [NOTICE.part.title(FIXTURE.goal, FIXTURE.renamed)])]],
    ['change a note', (b, ids) => ({ ...b, tasks: edited(b.tasks, ids.flights, { note: FIXTURE.note }) }), () => [NOTICE.changedTask(FIXTURE.flights, [NOTICE.part.note(TASK_DEFAULT.note, FIXTURE.note)])]],
    ['every part at once', (b, ids) => ({ ...b, tasks: edited(b.tasks, ids.hotel, { title: FIXTURE.renamed, note: FIXTURE.note, status: STATUS.done, progress: LIMIT.progress.max, parentId: null }) }),
      () => [NOTICE.changedTask(FIXTURE.hotel, [NOTICE.part.title(FIXTURE.hotel, FIXTURE.renamed), NOTICE.part.note(TASK_DEFAULT.note, FIXTURE.note), NOTICE.part.status(STATUS.todo, STATUS.done), NOTICE.part.progress(TASK_DEFAULT.progress, LIMIT.progress.max), NOTICE.part.movedTop])]],
    ['move under a renamed task', (b, ids) => ({ ...b, tasks: edited(edited(b.tasks, ids.hotel, { parentId: ids.flights }), ids.flights, { title: FIXTURE.renamed }) }),
      () => [NOTICE.changedTask(FIXTURE.flights, [NOTICE.part.title(FIXTURE.flights, FIXTURE.renamed)]), NOTICE.changedTask(FIXTURE.hotel, [NOTICE.part.movedUnder(FIXTURE.renamed)])]],
    ['reorder the tasks only', (b) => ({ ...b, tasks: [b.tasks[0], b.tasks[2], b.tasks[1]] }), () => [NOTICE.reorderedTasks]],
    ['delete a memo', (b) => ({ ...b, memos: [] }), () => [NOTICE.deletedMemo(FIXTURE.passport)]],
    ['change a memo', (b) => ({ ...b, memos: [{ ...b.memos[0], text: FIXTURE.visa }] }), () => [NOTICE.changedMemo(FIXTURE.passport, FIXTURE.visa)]],
  ]
  lineRows.forEach(([label, edit, lines], index) => {
    row('TB-DT-03', index + 1, 'the manager saves: ' + label + '; the notice lists exactly that', async () => {
      const tb = await world()
      const s = await manager(tb)
      const board = await tb.board(s)
      const ids = { goal: byTitle(board, FIXTURE.goal).id, flights: byTitle(board, FIXTURE.flights).id, hotel: byTitle(board, FIXTURE.hotel).id }
      const n = await count(tb)
      const { response } = await tb.userSave(s, (b) => edit(b, ids))
      assert.equal(response.json?.changed, true, response.text)
      await assertNotice(tb, n, response.json.revision, lines())
    })
  })
  const quoteRows = [[NOTICE.quoteCut - 1, FIXTURE.ascii], [NOTICE.quoteCut, FIXTURE.ascii], [NOTICE.quoteCut + 1, FIXTURE.ascii], [NOTICE.quoteCut + 1, FIXTURE.astral]]
  quoteRows.forEach(([n, ch], index) => {
    row('TB-BVA-08', index + 1, 'a ' + n + '-code-point title (' + (ch === FIXTURE.astral ? 'astral' : 'ascii') + ') is ' + (n > NOTICE.quoteCut ? 'cut to 160 + …' : 'not cut'), async () => {
      const tb = await world()
      const s = await tb.session()
      await tb.call('coreSet', { manager: s })
      const title = text(n, ch)
      const before = await count(tb)
      const { response } = await tb.userSave(s, (b) => ({ ...b, tasks: [newTask(title)] }))
      await assertNotice(tb, before, response.json.revision, [NOTICE.addedTask(title)])
    })
  })
  for (const [index, n] of [NOTICE.maxLines - 1, NOTICE.maxLines, NOTICE.maxLines + 1, NOTICE.maxLines + 2].entries()) {
    row('TB-BVA-09', index + 1, n + ' change lines: ' + (n > NOTICE.maxLines ? '40 then the "and N more" line' : 'all shown'), async () => {
      const tb = await world()
      const s = await tb.session()
      await tb.call('coreSet', { manager: s })
      const tasks = Array.from({ length: n }, (_, i) => newTask(FIXTURE.title(i)))
      const before = await count(tb)
      const { response } = await tb.userSave(s, (b) => ({ ...b, tasks }))
      await assertNotice(tb, before, response.json.revision, tasks.map((x) => NOTICE.addedTask(x.title)))
    })
  }
  const leaf = (n) => ({ title: FIXTURE.title(n) })
  for (const [n, subtasks] of [[0, undefined], [1, [leaf(1)]], [2, [{ ...leaf(1), subtasks: [leaf(2)] }]], [3, [{ ...leaf(1), subtasks: [leaf(2)] }, leaf(3)]]]) {
    row('TB-BVA-10', n + 1, 'the manager deletes a task with ' + n + ' descendant(s): ' + NOTICE.deletedTask(FIXTURE.oldIdea, n), async () => {
      const tb = await world()
      const s = await tb.session()
      await tb.call('coreSet', { manager: s })
      await tb.add(s, [{ title: FIXTURE.goal }, { title: FIXTURE.oldIdea, ...(subtasks ? { subtasks } : {}) }])
      const before = await count(tb)
      const { response } = await tb.userSave(s, (b) => ({ ...b, tasks: [b.tasks[0]] }))
      await assertNotice(tb, before, response.json.revision, [NOTICE.deletedTask(FIXTURE.oldIdea, n)])
    })
  }
  row('TB-FB-EP-01', 'page stream', 'core\'s page-stream topic fishball-taskboard carries the manager\'s board view: {sessionId, board, judgeVersion}', async () => {
    const tb = await world()
    const s = await manager(tb)
    assert.ok((await tb.call('coreTopics')).includes(FAKE_CORE.topic), 'the topic is registered')
    const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
    assert.deepEqual(sortedKeys(frame), FAKE_CORE.frameKeys)
    assert.equal(frame.sessionId, s)
    const view = await tb.board(s)
    assert.deepEqual(pick(frame.board, ['revision', 'tasks', 'memos', 'unfinished']), pick(view, ['revision', 'tasks', 'memos', 'unfinished']))
    assert.equal(frame.judgeVersion, view.judgeVersion)
  })
  row('TB-FB-EP-01', 'judge view', 'GET judge of a fresh session: every member, defaults on, follow, automatic with both gates met, no pause, stall 0/3, no intent, no last', async () => {
    const tb = await world()
    const s = await tb.session()
    const view = await tb.judgeView(s)
    assert.deepEqual(sortedKeys(view), JUDGE_VIEW.keys)
    assert.equal(view.sessionId, s)
    assert.deepEqual(view.global, { enabled: true })
    assert.deepEqual(view.session, { enabled: true, route: JUDGE_VIEW.follow })
    assert.ok(view.models.length > 0)
    for (const m of view.models) assert.deepEqual(sortedKeys(m), JUDGE_VIEW.modelKeys)
    assert.equal(view.mode, JUDGE_VIEW.mode.automatic)
    assert.deepEqual(sortedKeys(view.gates), JUDGE_VIEW.gates)
    for (const gate of JUDGE_VIEW.gates) assert.deepEqual(view.gates[gate], { ok: true, missing: [] })
    assert.deepEqual([view.pause, view.stall, view.intent, view.last], [null, { count: 0, limit: JUDGE_VIEW.stallLimit }, null, null])
  })
}