/**
 * A01 (create the watching task before its trigger): taskboard_add creates a watching card (kind and status
 * "watching", unarmed, no hook, no subagent) that is handed off to its own task Session like a work card, with a brief
 * that carries the watch's reaction; taskboard_write_watch_hook no longer creates tasks (its `task` argument is
 * refused before any subagent starts) and keeps re-arming by taskId and saving a definition alone. Written from the
 * split task's requirements only (black box; src/ and index.js were not read).
 *
 * Requirement facts restated (R1–R8 of the lead's A01 brief, 2026-12-19):
 * - R1: an add item may be {kind: "watching", status: "watching"} with nonblank goal, criteria, background and a title
 *   of 1–200 characters after trimming; note (no length limit, the reaction) and procedure optional; `project` (ID or
 *   exact path, omitted: Default) as for work; mixed batches; a work item may block on an earlier watching item of the
 *   call with {kind: "dependency", item}.
 * - R2: kind omitted/"work" with status watching → INITIAL_STATUS_NOT_ALLOWED (tasks[i].status); kind watching: status
 *   missing → INITIAL_STATUS_REQUIRED, any other status → INITIAL_STATUS_NOT_ALLOWED (tasks[i].status, allowed
 *   ["watching"]), a block → invalid-input (tasks[i].block); any other kind → invalid-input (tasks[i].kind). One refused
 *   item refuses the batch: revision, tasks and watchHooks unchanged, taskSessions.create never called.
 * - R3: the created card has no watch (no arm, dueAt or hookId); watchHooks unchanged; no subagent started; it counts
 *   toward the open-task cap (limit-reached on 'tasks', nothing written).
 * - R4: after the commit, exactly one taskSessions.create({taskId, brief}) per card; the card is bound to that Session;
 *   created[i] is {id, title, project_id, handoff: {ok: true, taskSessionId}}; taskboard_read shows it without a watch.
 * - R5: a work card's brief is unchanged (S04). A watching card's first block is "Fishball task <id>: <title>", "Goal:",
 *   "Acceptance criteria:", "Background:" and, only for a nonblank note, "Reaction each time its watch fires:\n<note>",
 *   separated by a blank line; the owner's-words blocks follow only when the host stored owner words.
 * - R6: an unknown project → PROJECT_NOT_FOUND, nothing written, created, handed off or started; a retry with a valid
 *   project makes exactly one card, one create call and one binding.
 * - R7: taskboard_write_watch_hook's `task` → invalid-input (field "task") before any subagent starts, nothing written;
 *   taskId (arm an existing watching task) and neither (save only) keep working; sourceTaskId without taskId →
 *   invalid-input (field sourceTaskId).
 * - R8: without the core member taskSessions the card's handoff is {ok: false, code: 'task-session-unavailable'} and the
 *   card stays created.
 *
 * Assumptions (stated, not read from the code):
 * - "No watch" reads as `watch` absent or null on the card.
 * - The stored note is what the brief quotes (a note is stored trimmed, as for work cards), so the expected brief is built
 *   from the card as taskboard_read answers it; nonblank notes here carry no surrounding whitespace.
 * - An invalid kind is tested with status in_progress and a watching status "blocked" without a block, so that no other
 *   rule of the same item applies and the refusal's precedence does not matter.
 *
 * Level: system rows on a booted DSH with this package and the S04 fake core (./s04/fake-core-sessions.mjs: a stand-in
 * taskSessions.create that binds through the board's registered port, no model turn), plus ./a01/ext.mjs, which counts
 * calls of DSH's own subagents.startActivation (calling through, never answering in its place); the scripted
 * structured-output child (fakeWatchCalls) is a second witness. The cap row runs the board's service over its real store
 * (./v4-support.mjs v4World) with a small cap. Techniques: decision table (kind × status × block), EP/BVA (title length,
 * required fields, note blank/one character/long, project selectors, cap-1/cap/cap+1), state transitions (created
 * unarmed → armed by taskId or by a saved hook), whole-batch atomicity.
 *
 * Row ids are A01-R<n> (not the split task's acceptance ids). The acceptance cases of .agents/split-handoff/tasks/A01.md:
 * - A01-1 (a watch with a unique reaction note, its first turn held → the add returned; one unarmed watching card, one
 *   task Session, its first input carries the note): A01-R1, A01-R13 (held create), A01-R2 (the note's partitions).
 * - A01-2 (subagents.startActivation and the definition list recorded from before the add until the first input: zero
 *   calls, no new definition or due time): A01-R1, A01-R13 (checked while the create is held), A01-R2, A01-R3.
 * - A01-3 (an unknown project: no card, Session or definition; the corrected retry makes one binding): A01-R8.
 * Plan step 3 (an unarmed watching card awaits main, and that wake does not overtake the brief): A01-R13.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { after } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { inputs, refusedWith, row } from './system/cases.mjs'
import { AUTHORED, CODE, DSH, FAKE_CORE, FIXTURE, INITIAL, KIND, PROJECT, STATUS, SUBJECT, TOOL, WAIT, WATCH, WATCH_WAKE, unique } from './system/constants.mjs'
import { Taskboard, json, sharedWorld } from './system/world.mjs'
import { S04_CORE } from './s04/fake-core-sessions.mjs'
import { refused, v4World } from './v4-support.mjs'

const A01 = Object.freeze({
  resultKeys: Object.freeze(['created', 'ok', 'project', 'revision']),
  createdKeys: Object.freeze(['handoff', 'id', 'project_id', 'title']),
  requestKeys: Object.freeze(['brief', 'taskId']),
  ownerLabel: "Owner's words:",
  reactionLabel: 'Reaction each time its watch fires:',
  unavailable: 'task-session-unavailable',
  watchingAllowed: Object.freeze([STATUS.watching]),
  titleMax: 200,
  limitReached: 'limit-reached', limitField: 'tasks',
  taskField: 'task', sourceField: 'sourceTaskId',
  /** The tool a refusal's hint names for creating a watching task, and the status word a watching item's hint names. */
  addTool: TOOL.add, watchingWord: 'watching',
  briefFields: Object.freeze(['goal', 'criteria', 'background']),
  instruction: 'fbtest a01 write a watch for the fixture',
})

const text = (value) => ({ type: DSH.textBlock, text: value })
const marker = (label) => 'fbtest-a01 ' + label + ' ' + unique()
/** Test data: a unique title of exactly n characters (ASCII). */
function titleOf(n) {
  const head = 'fbtest a01 ' + unique() + ' '
  return head + 'a'.repeat(n - head.length)
}
/** A valid add item whose brief fields carry its own marker: a watching item (kind and status watching) or a work one. */
function itemOf(base, label, extra) {
  const mark = marker(label)
  const task = { title: FIXTURE.title(mark), ...base, goal: 'goal ' + mark + '\nsecond line', criteria: 'criteria ' + mark, background: '背景 ' + mark, ...extra }
  for (const key of Object.keys(task)) if (task[key] === undefined) delete task[key]
  return { mark, task }
}
const watchItem = (label, extra = {}) => itemOf({ kind: KIND.watching, status: STATUS.watching }, label, extra)
const workItem = (label, extra = {}) => itemOf({ status: STATUS.inProgress }, label, extra)

/** The brief the requirements build from a stored card (`card` as taskboard_read answers it). */
function expectedBrief(card) {
  let head = 'Fishball task ' + card.id + ': ' + card.title + '\n\nGoal:\n' + card.goal + '\n\nAcceptance criteria:\n' + card.criteria + '\n\nBackground:\n' + card.background
  if (card.kind === KIND.watching && String(card.note ?? '').trim() !== '') head += '\n\n' + A01.reactionLabel + '\n' + card.note
  return [text(head), ...(card.ownerWords?.length ? [text(A01.ownerLabel), ...card.ownerWords] : [])]
}

/** A booted world whose fake core offers taskSessions.create (S04), with the subagent counter of ./a01/ext.mjs. */
function a01World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], env: { [S04_CORE.env]: S04_CORE.member.create },
      extension: path.join(import.meta.dirname, 'a01', 'ext.mjs'),
      overlay: [{ insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 's04', 'fake-core-sessions.mjs') }] }],
    }
    const t = new Taskboard(await bootWorld(home, options))
    await t.startManager()
    return t
  })())
}
const world = a01World('tb-a01')

/** A case on the A01 world: the counter installed first; the stand-in's script, held answers and the child's output cleared afterwards. */
function a01Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    assert.equal(await tb.call('a01SpySubagents'), true, 'harness: the counter wraps DSH subagents.startActivation')
    try { await fn(tb) } finally {
      await tb.call('s04Script', { entries: [] })
      await tb.call('s04Release', {})
      await tb.call('fakeWatchOutput', { output: undefined })
    }
  })
}

/** What a refused call must leave unchanged: revision, tasks, saved hooks, create calls, subagent starts and child calls. */
async function observe(tb) {
  const board = await tb.read()
  return {
    revision: board.revision, tasks: board.tasks.map((t) => [t.id, t.version]), hooks: (board.watchHooks ?? []).map((h) => h.id),
    creates: await tb.call('s04CallCount'), starts: await tb.call('a01SubagentStarts'), children: (await tb.call('fakeWatchCalls')).length,
  }
}
async function assertUnchanged(tb, before, label) {
  assert.deepEqual(await observe(tb), before, label + ': no revision, no task, no hook, no create call, no subagent')
}
/** A refused add of `tasks` (into `project` when given): `check(out)`, then nothing written, handed off or started. */
async function refusedAdd(tb, tasks, check, project) {
  const before = await observe(tb)
  const out = await tb.tool(TOOL.add, { ...(project === undefined ? {} : { project }), tasks })
  check(out)
  await assertUnchanged(tb, before, 'refused add')
  return out
}

/** A created watching card as R3 states it: kind and status watching, no watch. */
function assertUnarmed(card, label) {
  assert.deepEqual([card?.kind, card?.status], [KIND.watching, STATUS.watching], label + ': ' + json(card))
  assert.ok(card.watch === undefined || card.watch === null, label + ': no watch, arm, dueAt or hookId: ' + json(card.watch))
}
/** The add answer's shape: exactly {ok, revision, project, created}, each created entry exactly {id, title, project_id, handoff}. */
function assertShape(result, count) {
  assert.equal(result?.ok, true, 'taskboard_add succeeds: ' + json(result))
  assert.deepEqual(Object.keys(result).sort(), [...A01.resultKeys], 'result keys: ' + json(result))
  assert.equal(result.created.length, count, json(result))
  for (const entry of result.created) assert.deepEqual(Object.keys(entry).sort(), [...A01.createdKeys], 'created entry keys: ' + json(entry))
  return result.created
}
/**
 * The handoffs since create call `from`: exactly one create per created card with exactly {taskId, brief}, the brief
 * built from the stored card, handoff {ok: true, taskSessionId} of the Session create resolved, and the card bound to it.
 * Answers the stored cards by id.
 */
async function assertHandedOff(tb, from, created) {
  const calls = await tb.call('s04Calls', { from })
  const ids = created.map((c) => c.id)
  assert.deepEqual(calls.map((c) => c.request?.taskId).sort(), [...ids].sort(), 'one create per created card: ' + json(calls.map((c) => c.request)))
  const cards = new Map()
  for (const entry of created) {
    const call = calls.find((c) => c.request.taskId === entry.id)
    assert.deepEqual(Object.keys(call.request).sort(), [...A01.requestKeys], entry.id + ': request keys')
    assert.equal(call.argCount, 1, entry.id + ': one argument')
    const card = await tb.task(entry.id)
    assert.ok(card, entry.id + ' reads back')
    assert.deepEqual(call.request.brief, expectedBrief(card), entry.id + ': the brief of the stored ' + card.kind + ' card')
    assert.deepEqual(entry.handoff, { ok: true, taskSessionId: call.sessionId }, entry.id + ': handoff')
    assert.equal(await tb.call('s04Bound', { taskId: entry.id }), call.sessionId, entry.id + ': bound to its task Session')
    cards.set(entry.id, { card, brief: call.request.brief })
  }
  return cards
}
/** One manager turn started by the owner's `content`, in which the model calls taskboard_add once with `args`. */
async function ownerTurnAdding(tb, content, args) {
  const callId = 'fbtest-a01-call-' + unique().replace(/[^a-z0-9]/gi, '')
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, content, scripts: [[{ tool: TOOL.add, id: callId, args }]] })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'the model\'s taskboard_add ran: ' + json(out))
  try { return JSON.parse(result.text) } catch { return { unparsed: result.text } }
}
/** taskboard_write_watch_hook with the scripted child answering `output` (undefined: no child output prepared). */
async function writeHook(tb, args, output) {
  await tb.call('fakeWatchOutput', { output })
  return tb.tool(TOOL.writeWatchHook, { instruction: A01.instruction, ...args })
}
/** A precondition: one watching card created by taskboard_add (unarmed); answers its id. */
async function addWatching(tb, label, extra = {}, project) {
  const out = await tb.ok(TOOL.add, { ...(project === undefined ? {} : { project }), tasks: [watchItem(label, extra).task] })
  return out.created[0].id
}

// ================================================================= R3 R4 R5: one watching card, Default Project
a01Row('A01-R1', 'create and hand off', 'one watching item (note given, project omitted) outside an owner turn: created in Default, kind and status watching, no watch; watchHooks unchanged; no subagent start; exactly one create {taskId, brief} whose brief is head, Goal, Acceptance criteria, Background and the reaction; handoff {ok: true, taskSessionId}; bound; created entry {id, title, project_id, handoff}', async (tb) => {
  const it = watchItem('one', { note: 'fbtest react ' + unique() + '\nthen report' })
  const before = await observe(tb)
  const result = await tb.ok(TOOL.add, { tasks: [it.task] })
  const [entry] = assertShape(result, 1)
  assert.deepEqual([entry.title, entry.project_id], [it.task.title, PROJECT.defaultId], json(entry))
  const cards = await assertHandedOff(tb, before.creates, [entry])
  const { card, brief } = cards.get(entry.id)
  assertUnarmed(card, 'read back')
  assert.deepEqual([card.title, card.goal, card.criteria, card.background, card.note, card.project_id], [it.task.title, it.task.goal, it.task.criteria, it.task.background, it.task.note, PROJECT.defaultId], 'the card as given')
  assert.equal(brief.length, 1, 'no owner words outside an owner turn: one block')
  assert.ok(brief[0].text.endsWith('\n\n' + A01.reactionLabel + '\n' + it.task.note), 'the reaction section closes the first block: ' + brief[0].text)
  const after = await observe(tb)
  assert.deepEqual([after.hooks, after.starts, after.children, after.creates], [before.hooks, before.starts, before.children, before.creates + 1], 'no hook saved, no subagent started, one create call')
  assert.equal(result.revision, after.revision, 'the returned revision is the board\'s after the bind')
})

// ================================================================= R5: EP/BVA of the note
const NOTES = Object.freeze([
  ['note omitted', undefined, false],
  ['note empty', '', false],
  ['note blank (spaces, newline, tab)', ' \n\t ', false],
  ['note of one character', 'y', true],
  ['note of 10,000 characters', 'fbtest long reaction ' + 'n'.repeat(10_000 - 'fbtest long reaction '.length - 2) + '\n末', true],
])
a01Row('A01-R2', 'reaction section', 'one batch of watching cards with ' + NOTES.map(([l, , s]) => l + (s ? ' → a reaction section' : ' → none')).join('; ') + '; each create gets only its own card\'s brief', async (tb) => {
  const items = NOTES.map(([label, note]) => watchItem(label, { note }))
  const before = await observe(tb)
  const created = assertShape(await tb.ok(TOOL.add, { tasks: items.map((i) => i.task) }), NOTES.length)
  const cards = await assertHandedOff(tb, before.creates, created)
  await inputs(NOTES.map((row, i) => [...row, i]), async (label, note, section, i) => {
    const { card, brief } = cards.get(created[i].id)
    assertUnarmed(card, label)
    assert.equal(brief[0].text.includes(A01.reactionLabel), section, 'reaction section present: ' + brief[0].text.slice(-200))
    if (section) assert.equal(card.note, note, 'the note is stored as given')
    assert.ok(brief[0].text.includes(items[i].mark) && items.every((other, k) => k === i || !json(brief).includes(other.mark)), 'only its own card')
  })
  const after = await observe(tb)
  assert.deepEqual([after.hooks, after.starts, after.children], [before.hooks, before.starts, before.children], 'no hook, no subagent')
})

// ================================================================= R1 R5: a mixed batch in a Project given by path
a01Row('A01-R3', 'mixed batch', 'one call into a Project given by its exact path: a work card with a note, a watching card with a note, and a work card blocked on {kind: "dependency", item: 1}: three cards in that Project, three creates and bindings; the work briefs have no reaction section (unchanged, despite the note); the dependency is stored as the watching card\'s id; no subagent', async (tb) => {
  const project = await tb.createProject(FIXTURE.name('a01 mixed'))
  const items = [
    workItem('work with note', { note: 'fbtest work note ' + unique() }),
    watchItem('watch in batch', { note: 'fbtest reaction ' + unique() }),
    workItem('waits on the watch', { status: STATUS.blocked, block: { reason: 'fbtest waits for the watch', hook: { kind: 'dependency', item: 1 } } }),
  ]
  const before = await observe(tb)
  const created = assertShape(await tb.ok(TOOL.add, { project: project.project_path, tasks: items.map((i) => i.task) }), 3)
  assert.deepEqual(created.map((c) => c.project_id), [project.id, project.id, project.id], 'all in the Project: ' + json(created))
  const cards = await assertHandedOff(tb, before.creates, created)
  const [work, watch, dependent] = created.map((c) => cards.get(c.id))
  assert.deepEqual([work.card.kind, dependent.card.kind], [KIND.work, KIND.work])
  assertUnarmed(watch.card, 'the watching card')
  for (const [label, entry] of [['work', work], ['dependent', dependent]]) assert.ok(!json(entry.brief).includes(A01.reactionLabel), label + ': a work brief has no reaction section')
  assert.equal(work.card.note, items[0].task.note, 'precondition: the work card has a nonblank note')
  assert.ok(watch.brief[0].text.includes(A01.reactionLabel + '\n' + items[1].task.note), 'the watching brief quotes its reaction')
  assert.deepEqual([dependent.card.status, dependent.card.block?.hook?.kind, dependent.card.block?.hook?.taskId, Object.hasOwn(dependent.card.block?.hook ?? {}, 'item')], [STATUS.blocked, 'dependency', created[1].id, false], 'blocked on the watching card by id: ' + json(dependent.card.block))
  const after = await observe(tb)
  assert.deepEqual([after.hooks, after.starts, after.children], [before.hooks, before.starts, before.children], 'no hook, no subagent')
})

// ================================================================= R5: owner words follow the reaction
a01Row('A01-R4', 'owner words', 'a watching and a work card added in one owner turn: each brief is its own first block (the watching one with its reaction, the work one without), then "Owner\'s words:" and the owner\'s text, the same for both', async (tb) => {
  const said = marker('owner said') + '\n  第二行  '
  const items = [watchItem('owner watch', { note: 'fbtest owner reaction ' + unique() }), workItem('owner work')]
  const from = await tb.call('s04CallCount')
  const created = assertShape(await ownerTurnAdding(tb, [text(said)], { tasks: items.map((i) => i.task) }), 2)
  const cards = await assertHandedOff(tb, from, created)
  const [watch, work] = created.map((c) => cards.get(c.id))
  for (const [label, entry] of [['watching', watch], ['work', work]]) assert.deepEqual(entry.brief.slice(1), [text(A01.ownerLabel), text(said)], label + ': the owner\'s words follow the first block')
  assert.ok(watch.brief[0].text.endsWith(A01.reactionLabel + '\n' + items[0].task.note), 'the reaction ends the watching card\'s first block: ' + watch.brief[0].text)
  assert.ok(!work.brief[0].text.includes(A01.reactionLabel), 'no reaction in the work brief')
})

// ================================================================= R2: decision table kind × status × block
/** [label, item fields replacing the watching item\'s, code, field, allowed (checked when given)]. */
const REFUSALS = Object.freeze([
  ['kind omitted, status watching', { kind: undefined, status: STATUS.watching }, CODE.initialNotAllowed, INITIAL.status(0)],
  ['kind work, status watching', { kind: KIND.work, status: STATUS.watching }, CODE.initialNotAllowed, INITIAL.status(0)],
  ['kind watching, status missing', { status: undefined }, CODE.initialRequired, INITIAL.status(0)],
  ['kind watching, status in_progress', { status: STATUS.inProgress }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status blocked (no block)', { status: STATUS.blocked }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status awaiting_review', { status: STATUS.awaitingReview }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status done', { status: STATUS.done }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status dropped', { status: STATUS.dropped }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status WATCHING (case differs)', { status: 'WATCHING' }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status empty string', { status: '' }, CODE.initialNotAllowed, INITIAL.status(0), A01.watchingAllowed],
  ['kind watching, status watching, a block', { block: AUTHORED.block }, CODE.invalidInput, INITIAL.block(0)],
  ['kind Watching (case differs)', { kind: 'Watching', status: STATUS.inProgress }, CODE.invalidInput, INITIAL.kind(0)],
  ['kind unknown', { kind: 'fbtest-kind', status: STATUS.inProgress }, CODE.invalidInput, INITIAL.kind(0)],
  ['kind empty string', { kind: '', status: STATUS.inProgress }, CODE.invalidInput, INITIAL.kind(0)],
  ['kind a number', { kind: 1, status: STATUS.inProgress }, CODE.invalidInput, INITIAL.kind(0)],
])
a01Row('A01-R5', 'decision table', 'refused whole, nothing written, no create, no subagent: ' + REFUSALS.map(([l, , c, f]) => l + ' → ' + c + ' ' + f).join('; ') + '. Accepted in one call: kind watching + status watching (a watching card), kind work + in_progress, kind omitted + blocked with a block (work cards)', async (tb) => {
  await inputs(REFUSALS, (label, fields, code, field, allowed) => refusedAdd(tb, [watchItem(label, fields).task], (out) => {
    refusedWith(out, code, field)
    if (allowed !== undefined) assert.deepEqual(out.allowed, allowed, 'allowed: ' + json(out))
    // A watching item's initial-status refusal hints at its one initial status.
    if (!Object.hasOwn(fields, 'kind') && [CODE.initialNotAllowed, CODE.initialRequired].includes(code)) assert.ok(String(out.hint ?? '').includes(A01.watchingWord), 'the hint names "watching": ' + json(out))
  }))
  const items = [watchItem('accepted watching'), workItem('accepted work', { kind: KIND.work }), workItem('accepted blocked', { status: STATUS.blocked, block: AUTHORED.block })]
  const before = await observe(tb)
  const created = assertShape(await tb.ok(TOOL.add, { tasks: items.map((i) => i.task) }), 3)
  const cards = await assertHandedOff(tb, before.creates, created)
  const [watch, work, blocked] = created.map((c) => cards.get(c.id).card)
  assertUnarmed(watch, 'kind watching + status watching')
  assert.deepEqual([work.kind, work.status, blocked.kind, blocked.status], [KIND.work, STATUS.inProgress, KIND.work, STATUS.blocked], json([work, blocked]))
})

// ================================================================= R2: whole-batch atomicity
a01Row('A01-R6', 'whole batch', 'one bad item anywhere refuses the whole mixed batch and names its index: a watching item with status in_progress at index 2 (after a valid watching and work item), a watching item with a block at index 1, an unknown kind at index 0 before a valid watching item, a watching item without goal at index 2 after a work item blocked on item 0; nothing written, no create, no subagent', async (tb) => {
  const noGoal = watchItem('no goal').task
  delete noGoal.goal
  await inputs([
    ['status in_progress at 2', [watchItem('b0').task, workItem('b1').task, watchItem('b2', { status: STATUS.inProgress }).task], CODE.initialNotAllowed, INITIAL.status(2)],
    ['block at 1', [watchItem('c0').task, watchItem('c1', { block: AUTHORED.block }).task], CODE.invalidInput, INITIAL.block(1)],
    ['unknown kind at 0', [workItem('d0', { kind: 'fbtest-kind' }).task, watchItem('d1').task], CODE.invalidInput, INITIAL.kind(0)],
    ['no goal at 2', [watchItem('e0').task, workItem('e1', { status: STATUS.blocked, block: { reason: 'fbtest waits', hook: { kind: 'dependency', item: 0 } } }).task, noGoal], CODE.invalidInput],
  ], (label, tasks, code, field) => refusedAdd(tb, tasks, (out) => refusedWith(out, code, field)))
})

// ================================================================= R1: BVA of the title, EP of the required fields
const TITLES = Object.freeze([
  ['1 character', 'x', true],
  ['200 characters', titleOf(A01.titleMax), true],
  ['200 characters inside padding', '  ' + titleOf(A01.titleMax) + ' \n', true],
  ['201 characters', titleOf(A01.titleMax + 1), false],
  ['empty', '', false],
  ['blank', ' \n\t ', false],
  ['missing', undefined, false],
])
const MISSING = Object.freeze([['missing', undefined], ['empty', ''], ['blank', '  \n'], ['null', null], ['a number', 1]])
a01Row('A01-R7', 'fields', 'a watching item\'s title ' + TITLES.map(([l, , ok]) => l + (ok ? ' accepted' : ' invalid-input')).join(', ') + '; each of goal, criteria, background ' + MISSING.map(([l]) => l).join(' / ') + ' is invalid-input; refusals write nothing; a procedure is optional and accepted', async (tb) => {
  await inputs(TITLES, async (label, title, accepted) => {
    const task = watchItem(label, { title }).task
    if (!accepted) { await refusedAdd(tb, [task], (out) => refusedWith(out, CODE.invalidInput)); return }
    const id = (await tb.ok(TOOL.add, { tasks: [task] })).created[0].id
    const card = await tb.task(id)
    assertUnarmed(card, label)
    if (title.trim() === title) assert.equal(card.title, title, 'the title as given')
  })
  for (const field of A01.briefFields) {
    await inputs(MISSING.map(([label, value]) => [field + ' ' + label, value]), (label, value) => refusedAdd(tb, [watchItem(label, { [field]: value }).task], (out) => refusedWith(out, CODE.invalidInput)))
  }
  const procedure = { name: 'fbtest a01 reaction', stages: [{ steps: [{ name: 'R' }] }] }
  const id = (await tb.ok(TOOL.add, { tasks: [watchItem('with procedure', { procedure }).task] })).created[0].id
  const card = await tb.task(id)
  assertUnarmed(card, 'with a procedure')
  assert.deepEqual((card.procedure?.stages ?? []).flatMap((s) => s.steps.map((step) => step.name)), ['R'], 'the procedure is stored: ' + json(card.procedure))
})

// ================================================================= R6: an unknown project, then a retry
a01Row('A01-R8', 'unknown project', 'a watching item into a well-formed unknown Project ID or an unknown path is PROJECT_NOT_FOUND: no card, no create, no hook, no subagent; the retry with a valid Project ID makes exactly one card in it, one create call and one binding', async (tb) => {
  const it = watchItem('project retry', { note: 'fbtest reaction ' + unique() })
  await inputs([['unknown ID', PROJECT.missingId], ['unknown path', FIXTURE.name('a01 nowhere') + PROJECT.separator + FIXTURE.name('child')]], (label, project) => refusedAdd(tb, [it.task], (out) => refusedWith(out, PROJECT.code.notFound), project))
  const project = await tb.createProject(FIXTURE.name('a01 retry'))
  const before = await observe(tb)
  const created = assertShape(await tb.ok(TOOL.add, { project: project.id, tasks: [it.task] }), 1)
  assert.equal(created[0].project_id, project.id, json(created))
  await assertHandedOff(tb, before.creates, created)
  const after = await observe(tb)
  assert.equal(after.creates, before.creates + 1, 'exactly one create call')
  assert.deepEqual((await tb.read()).tasks.filter((t) => t.title === it.task.title).map((t) => [t.id, t.project_id]), [[created[0].id, project.id]], 'exactly one card')
  assert.deepEqual([after.hooks, after.starts], [before.hooks, before.starts], 'no hook, no subagent')
})

// ================================================================= R7: write_watch_hook no longer creates tasks
a01Row('A01-R9', 'write_watch_hook task refused', 'taskboard_write_watch_hook with task {title} / {} / {title, note, procedure} / {title} and sourceTaskId is invalid-input on "task", task with taskId is invalid-input, sourceTaskId without taskId is invalid-input on sourceTaskId, taskId of a work task is TASK_KIND_WATCHING with a hint naming taskboard_add; each before any subagent starts (no start, no child call although an output is ready) and with nothing written', async (tb) => {
  const work = await tb.addOne(FIXTURE.title('a01 source'))
  const watching = await addWatching(tb, 'a01 existing')
  const task = { title: FIXTURE.title('a01 never created') }
  await inputs([
    ['task {title}', { task }, A01.taskField],
    ['task {}', { task: {} }, A01.taskField],
    ['task {title, note, procedure}', { task: { ...task, note: 'fbtest reaction', procedure: { name: 'fbtest p', stages: [{ steps: [{ name: 'R' }] }] } } }, A01.taskField],
    ['task {title} with sourceTaskId', { task, sourceTaskId: work }, A01.taskField],
    ['task with taskId', { task, taskId: watching }, undefined],
    ['sourceTaskId without taskId', { sourceTaskId: work }, A01.sourceField],
    ['taskId of a work task', { taskId: work }, undefined, CODE.taskKindWatching],
  ], async (label, args, field, code = CODE.invalidInput) => {
    const before = await observe(tb)
    const out = await writeHook(tb, args, WATCH.armedOutput('fbtest a01 never used'))
    refusedWith(out, code, field)
    // A01: a watching task is created by taskboard_add, so the kind refusal points there.
    if (code === CODE.taskKindWatching) assert.ok(String(out.hint ?? '').includes(A01.addTool), 'the hint names taskboard_add: ' + json(out))
    await assertUnchanged(tb, before, label)
    assert.equal((await tb.read()).tasks.some((t) => t.title === task.title), false, 'no task created')
  })
  assertUnarmed(await tb.task(watching), 'the existing watching card is untouched')
})

// ================================================================= R7 state transitions: created unarmed → armed
a01Row('A01-R10', 'arm after create', 'a card created by taskboard_add (unarmed) is armed by write_watch_hook {instruction, taskId}: one subagent start and child call, a new saved hook, the arm on that card (state armed, hookId the hook), no new task; neither target saves a definition only (a start, no task changed); taskboard_update {status watching, watch {hookId}} arms a second created card with it; {taskId, sourceTaskId} arms with a taskDone watch on that source', async (tb) => {
  const note = 'fbtest a01 reaction ' + unique()
  const id = await addWatching(tb, 'arm by id', { note })
  let before = await observe(tb)
  const armed = await writeHook(tb, { taskId: id }, WATCH.armedOutput('fbtest a01 arm hook'))
  assert.equal(armed?.ok, true, json(armed))
  let after = await observe(tb)
  assert.deepEqual([after.starts, after.children, after.tasks.length], [before.starts + 1, before.children + 1, before.tasks.length], 'one subagent start and child call (the counter sees a start), no new task')
  assert.ok(armed.hook?.id?.startsWith(WATCH.hookPrefix) && after.hooks.includes(armed.hook.id), 'the hook is saved: ' + json(armed.hook))
  const card = await tb.task(id)
  assert.deepEqual([card.kind, card.status, card.note, card.watch?.state, card.watch?.hookId, card.watch?.id?.startsWith(WATCH.armPrefix)], [KIND.watching, STATUS.watching, note, WATCH.state.armed, armed.hook.id, true], 'armed: ' + json(card))

  before = await observe(tb)
  const saved = await writeHook(tb, {}, WATCH.armedOutput('fbtest a01 saved hook'))
  assert.equal(saved?.ok, true, json(saved))
  assert.equal(saved.task, undefined, 'no task: ' + json(saved))
  after = await observe(tb)
  assert.deepEqual([after.tasks, after.starts, after.hooks.includes(saved.hook.id)], [before.tasks, before.starts + 1, true], 'a definition only')

  const second = await addWatching(tb, 'arm by update')
  before = await observe(tb)
  await tb.ok(TOOL.update, { id: second, status: STATUS.watching, watch: { hookId: saved.hook.id } })
  const byUpdate = await tb.task(second)
  assert.deepEqual([byUpdate.status, byUpdate.watch?.state, byUpdate.watch?.hookId], [STATUS.watching, WATCH.state.armed, saved.hook.id], json(byUpdate.watch))
  assert.equal((await observe(tb)).starts, before.starts, 'arming by a saved hook starts no subagent')

  const source = await tb.addOne(FIXTURE.title('a01 done source'))
  const third = await addWatching(tb, 'arm on done')
  const onDone = await writeHook(tb, { taskId: third, sourceTaskId: source }, WATCH.doneOutput('fbtest a01 done hook'))
  assert.equal(onDone?.ok, true, json(onDone))
  const doneCard = await tb.task(third)
  assert.deepEqual([doneCard.watch?.kind, doneCard.watch?.taskId, doneCard.watch?.state], ['taskDone', source, WATCH.state.armed], json(doneCard.watch))
})

// ================================================================= plan step 3: a new unarmed card awaits main, after its brief
a01Row('A01-R13', 'held handoff, then main', 'with the watching card\'s taskSessions.create held: the card is stored unarmed (no watch, no new hook), its create is in flight with its brief, it is not bound yet, taskboard_add has not returned and no subagent started; released, taskboard_add returns handoff {ok: true, taskSessionId} with the card bound; at main\'s next stop the board wakes main for it with the Why "' + WATCH_WAKE.unarmed + '"', async (tb) => {
  const it = watchItem('held', { note: 'fbtest held reaction ' + unique() })
  await tb.call('s04Script', { entries: [[it.mark, { kind: S04_CORE.answer.ok, hold: true }]] })
  const before = await observe(tb)
  const mark = await tb.noticeMark()
  const key = 'a01-held-' + unique()
  await tb.call('s04ToolStart', { key, sessionId: tb.manager, name: TOOL.add, args: { tasks: [it.task] } })
  assert.ok(await until(async () => (await tb.call('s04Held')).length === 1, WAIT.untilMs, WAIT.pollMs), 'the card\'s create is in flight and held')
  const stored = (await tb.storedBoard()).tasks.filter((t) => t.title === it.task.title)
  assert.equal(stored.length, 1, 'the card was committed before its handoff: ' + json(stored))
  const id = stored[0].id
  const [call] = await tb.call('s04Calls', { from: before.creates })
  assert.deepEqual([call?.request?.taskId, call?.settled], [id, false], 'its create carries its id and has not answered: ' + json(call))
  assert.ok(json(call.request.brief).includes(it.task.note), 'the held brief carries the reaction')
  const held = await observe(tb)
  assert.deepEqual([held.starts, held.children, held.hooks], [before.starts, before.children, before.hooks], 'while held: no subagent start, no child call, no new hook')
  assertUnarmed(await tb.task(id), 'while held')
  assert.equal(await tb.call('s04Bound', { taskId: id }), null, 'not bound before its create answers')
  assert.equal(await tb.call('s04ToolDone', { key }), false, 'taskboard_add waits for the handoff')
  // Whether main may be woken while it is still inside taskboard_add is core's wake driver's to decide (DESIGN §41.3 A01:
  // a board wake reaches main only when it is idle or with a later step's input). This harness's fake core records every
  // queued notice and runs no real main turn around the call, so it cannot show that withholding; the board side may
  // already queue the card's wake at the commit, and that is not asserted either way here.
  assert.equal(await tb.call('s04Release', { marker: it.mark }), 1)
  const out = await tb.call('s04ToolSettled', { key })
  assert.ok(!out.missing && !out.threw, json(out))
  const [entry] = assertShape(out.value, 1)
  const after = await tb.call('s04Calls', { from: before.creates })
  assert.deepEqual([entry.id, entry.handoff], [id, { ok: true, taskSessionId: after[0].sessionId }], 'handoff: ' + json(entry))
  assert.equal(await tb.call('s04Bound', { taskId: id }), after[0].sessionId, 'bound to its task Session')
  assertUnarmed(await tb.task(id), 'after the handoff')
  const stop = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, stop)
  assert.ok(wakes.some((n) => String(n.text).includes(WATCH_WAKE.unarmed)), 'main\'s next stop wakes it for the new unarmed card: ' + json(wakes.map((n) => n.text)))
  assert.ok((await tb.wakesOf(id, mark)).every((n) => String(n.text).includes(WATCH_WAKE.unarmed)), 'every wake naming the card gives the unarmed Why')
  const final = await observe(tb)
  assert.deepEqual([final.starts, final.hooks], [before.starts, before.hooks], 'still no subagent start and no hook')
})

// ================================================================= R8: no taskSessions member
row(sharedWorld('tb-a01-no-sessions'), 'A01-R11', 'no taskSessions', 'without the core member taskSessions, a watching and a work card are created and each handoff is {ok: false, code: task-session-unavailable}; the watching card is unarmed', async (tb) => {
  const items = [watchItem('unavailable watch', { note: 'fbtest reaction' }), workItem('unavailable work')]
  const created = assertShape(await tb.ok(TOOL.add, { tasks: items.map((i) => i.task) }), 2)
  for (const entry of created) assert.deepEqual(entry.handoff, { ok: false, code: A01.unavailable }, entry.id)
  const [watch, work] = await Promise.all(created.map((c) => tb.task(c.id)))
  assertUnarmed(watch, 'the watching card stays created')
  assert.equal(work?.kind, KIND.work, 'the work card stays created')
})

// ================================================================= R3: the open-task cap (the board's service over its real store)
test('A01-R12: open-task cap 2 with one open work task: two watching cards in one call (cap + 1) are limit-reached on tasks; one (exactly the cap) is accepted, unarmed, no hook; then a watching or a work card (cap + 1) is limit-reached; nothing is written by a refusal; dropping the watching card makes room', async (t) => {
  const w = await v4World(t, { limits: { openTasks: 2 } })
  await w.addOne('fbtest a01 cap work')
  const watching = (label) => watchItem(label).task
  const over = async (tasks, label) => {
    const before = w.doc()
    refused(await w.add(tasks), A01.limitReached, A01.limitField)
    assert.equal(w.doc(), before, label + ': nothing written')
  }
  await over([watching('cap a'), watching('cap b')], 'cap + 1 in one call')
  const hooks = w.doc().watchHooks.length
  const out = await w.add([watching('cap c')])
  assert.equal(out?.ok, true, 'exactly the cap: ' + json(out))
  // Publication and admission write asynchronously after an add commit (as v4World.addOne waits).
  await setImmediate()
  const id = out.created[0].id
  assertUnarmed(w.task(id), 'at the cap')
  assert.equal(w.doc().watchHooks.length, hooks, 'no hook saved')
  await over([watching('cap d')], 'a watching card at the cap')
  await over([workItem('cap e').task], 'a work card when a watching card fills the cap')
  await w.ok({ id, status: STATUS.dropped })
  assert.equal((await w.add([watching('cap f')]))?.ok, true, 'room again after the drop')
})
