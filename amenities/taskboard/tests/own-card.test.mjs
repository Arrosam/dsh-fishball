/**
 * B02 "Read only the bound card" (split task B02, DESIGN §41.1 B02; docs/plugins/fishball-taskboard.md Roles, "Own card"):
 * the lead's requirements 1–6 of 2026-12-18. Written from the requirements alone (no product source read); techniques:
 * EP, BVA, decision tables and state transitions, each named on its case. System world: a real DSH with this package and
 * the fake core offering registerSetup (main), registerTaskSetup, taskTools (the S02 guard) and taskPort as real core does.
 *
 * Case matrix (measured input → observation points → expected result):
 * B02-1 (R2, acceptance B02-1; EP valid) A and B with distinct titles, briefs and notes; A's task Session calls
 *   taskboard_read_own {taskId: A} directly and through a model step; B's Session {taskId: B} → {ok: true, task} only,
 *   task deep-equal to main's taskboard_read card of that task with its brief, note, status and card fields; none of
 *   the board shell keys; no B data (marker, id) in A's answer; the board unchanged by the reads.
 * B02-2 (R1, R5 tools) A's declaration → exactly {taskId: string} required; A's scope and its model request → the own
 *   read, (since B03) the own block and (since L02) the own submit only, no taskboard_* management tool; main's scope →
 *   the ten tools, no own tool; every taskTools.register call names one of those three own tools.
 * B02-3 (R3, acceptance B02-2; DT/BVA over taskId × extra key × caller) refused with no record, board revision and
 *   stored board unchanged per call and overall: taskId absent / blank / non-string (incl. whole-board shapes without
 *   taskId) → task-id-required; B's, unknown or near-miss id, B's Session asking for A, main's Agent calling A's tool →
 *   task-not-owned; own taskId + any other key (taskIds [A], [A, B], [], project id/path, id, note, status, role,
 *   asManager, tasks) → invalid-input naming that key.
 * B02-4 (R4) main's taskboard_read: the whole board (every task, memos, projects, counts, shell keys); taskIds [B] →
 *   only B; project A's → only A with scope.
 * B02-5 (R5, acceptance B02-3; ST over turns and a compaction) B's marker in a watching task title, an answered
 *   userFeedback block, B's title/brief/note and a memo: main's guide section and live board context (assembled and
 *   in its request) carry it, and its first request after a compaction carries the memo; A's sections, contexts,
 *   requests (before and after its own compaction), own read and refusals carry zero occurrences of the marker and no
 *   section or context of the board.
 */
import assert from 'node:assert/strict'
import { inputs, row } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, STATUS, TOOL, TOOLS, unique } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'

/** The B02 oracle (requirements 1–6). */
const B02 = Object.freeze({
  tool: 'taskboard_read_own', argument: 'taskId', argumentType: 'string',
  /** B03: the task table's other entry, a task's own tool beside the own read. */
  block: 'taskboard_block_own',
  /** L02: the task table's third entry, the own submit. */
  submit: 'taskboard_submit_own',
  /** A02: the task table's fourth entry, the own watch of a watching task. */
  watch: 'taskboard_watch_own',
  /** B06: the task table's fifth entry, the own ordered requirement addition. */
  append: 'taskboard_append_own',
  /** U12: the task table's report entry, the task's own latest report. */
  report: 'taskboard_report_own',
  /** PS1-WORKER (2026-12-22): the task's request to its manager. */
  ask: 'taskboard_ask_project',
  /** G1 (2026-12-23): the task's give-up. */
  giveUp: 'taskboard_give_up_own',
  /** B07: the task table's sixth entry, the restricted step tool sharing main's taskboard_step name. */
  step: 'taskboard_step',
  code: Object.freeze({ required: 'task-id-required', notOwned: 'task-not-owned', invalidInput: 'invalid-input' }),
  /** R2: the board shell, none of which an own read may answer. */
  shell: Object.freeze(['revision', 'managerSessionId', 'timeZone', 'now', 'paused', 'updater', 'targets', 'unassigned', 'unfinished', 'memos', 'watchHooks', 'defaultProjectId', 'projects', 'procedures', 'home', 'scope', 'tasks']),
  answerKeys: Object.freeze(['ok', 'task']),
  /** R2: the card fields always present (procedure, review, lock and block only when the task has them). */
  cardKeys: Object.freeze(['id', 'title', 'goal', 'criteria', 'background', 'note', 'status', 'version', 'kind', 'project_id', 'project_path', 'sessions', 'allowed', 'wake', 'activity']),
  /** R5: main's guide section and contexts. */
  guideSection: 'fishball-taskboard', liveContext: 'fishball-taskboard:current-status', memoContext: 'fishball-taskboard:memos',
  boardPrefix: 'fishball-taskboard',
  /** R3: keys a record must not carry in a refusal. */
  recordKeys: Object.freeze(['task', 'tasks', 'memos', 'projects']),
})
/** Test data and harness switches only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  /** Every piece of B's data starts with this; A may never see it anywhere. */
  markPrefix: 'fbtestB02mark',
  a: Object.freeze({ goal: 'fbtest b02 A goal', criteria: 'fbtest b02 A criteria', background: 'fbtest b02 A background', note: 'fbtest b02 A progress: half done' }),
  feedbackSource: 'fishball-taskboard:feedback', feedbackOption: 'fbtest b02 yes', feedbackHook: 'userFeedback',
  turnText: 'fbtest b02 turn',
  /** Turns before a compaction, so it has history to compact. */
  turnsBeforeCompaction: 2,
})

const world = sharedWorld('tb-own-card', { env: DATA.worldEnv })
const hasMark = (value) => json(value ?? null).includes(DATA.markPrefix)

/** A task Session as core makes one: a new DSH session bound to `taskId` through the board's port, its task setups run. */
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}

/** B blocked on a userFeedback question that the owner answered with `text` (the block resolved, B still blocked). */
async function answeredFeedback(tb, id, text) {
  const question = { question: text + ' question', options: [{ label: DATA.feedbackOption }] }
  await tb.ok(TOOL.update, { id, status: STATUS.blocked, block: { reason: text + ' reason', hook: { kind: DATA.feedbackHook, question } } })
  const card = (await tb.call('coreWaitingQuestions', { source: DATA.feedbackSource })).find((c) => c.question?.question === question.question)
  assert.ok(card, 'precondition: B\'s question is open')
  await tb.call('coreWaitingAnswer', { source: DATA.feedbackSource, cardId: card.cardId, questionId: card.question.id, selected: [DATA.feedbackOption], custom: text })
  await tb.taskWhen(id, (t) => t.status === STATUS.blocked && Boolean(t.block?.unlockedAt), 'precondition: B\'s feedback block resolved')
}

/**
 * A (in its own Project, with its own brief and note) and B (every field B's marker), a watching task titled with the
 * marker, B's answered feedback block and a memo with the marker; task Sessions of A and B.
 */
async function scene(tb) {
  const mark = DATA.markPrefix + '-' + unique()
  const marks = { title: mark + ' B title', brief: mark + ' B brief', note: mark + ' B note', watch: mark + ' watching', feedback: mark + ' feedback answer', memo: mark + ' memo' }
  const project = await tb.createProject(FIXTURE.name('b02 A project'))
  const titleA = FIXTURE.title('b02 A')
  const a = await tb.addOne(titleA, DATA.a, project.id)
  const b = await tb.addOne(marks.title, { goal: marks.brief, criteria: marks.brief, background: marks.brief, note: marks.note })
  const watching = (await tb.watchTask({ title: marks.watch })).id
  await answeredFeedback(tb, b, marks.feedback)
  const memo = (await tb.ok(TOOL.memo, { text: marks.memo })).memo
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  return { a, b, watching, project, titleA, marks, memo, taskA, taskB }
}

/** taskboard_read_own executed in `sessionId`'s scope (with `as`'s Agent when given): {value} or {threw}. */
async function readOwn(tb, sessionId, args, as) {
  const out = await tb.call('tool', { sessionId, name: B02.tool, args, ...(as === undefined ? {} : { asSessionId: as }) })
  assert.ok(!out.missing, B02.tool + ' is registered in the task Session')
  return out
}
/** What no own read or refusal may change: main's read revision and versions, and the stored board. */
async function boardState(tb) {
  const read = await tb.read()
  return { revision: read.revision, tasks: read.tasks.map(({ id, version, status }) => ({ id, version, status })), stored: json(await tb.storedBoard()) }
}
/** The S02 guard's thrown refusal, or the entry's returned one; either way no record. */
function assertRefused(out, code, field) {
  if (out.threw) {
    assert.equal(out.threw.code, code, 'thrown refusal: ' + json(out.threw))
    return out.threw
  }
  const value = out.value
  assert.deepEqual([value?.ok, value?.code], [false, code], json(value))
  if (field !== undefined) assert.equal(value.field, field, json(value))
  for (const key of B02.recordKeys) assert.ok(!Object.hasOwn(value, key), 'no record in a refusal: ' + json(value))
  return value
}

row(world, 'B02-1', 'own card', 'EP valid: A and B each read their own card: {ok, task} only, the task equal to main\'s card (brief, note, status), no board shell and no other task\'s data; nothing written', async (tb) => {
  const s = await scene(tb)
  const before = await boardState(tb)
  await inputs([['A', s.taskA, s.a], ['B', s.taskB, s.b]], async (label, sessionId, id) => {
    const out = await readOwn(tb, sessionId, { [B02.argument]: id })
    assert.ok(!out.threw, 'not refused: ' + json(out.threw))
    const main = await tb.task(id)
    assert.deepEqual(Object.keys(out.value).sort(), [...B02.answerKeys].sort(), 'only ok and task: ' + json(Object.keys(out.value)))
    assert.equal(out.value.ok, true)
    assert.deepEqual(out.value.task, main, 'the same card main\'s taskboard_read shows')
    for (const key of B02.cardKeys) assert.ok(Object.hasOwn(out.value.task, key), 'card field ' + key + ': ' + json(out.value.task))
    for (const key of B02.shell) assert.ok(!Object.hasOwn(out.value, key), 'no board shell key ' + key)
  })
  const { value } = await readOwn(tb, s.taskA, { [B02.argument]: s.a })
  assert.deepEqual(
    [value.task.id, value.task.title, value.task.goal, value.task.criteria, value.task.background, value.task.note, value.task.status, value.task.project_id],
    [s.a, s.titleA, DATA.a.goal, DATA.a.criteria, DATA.a.background, DATA.a.note, STATUS.inProgress, s.project.id], 'A\'s brief, note and progress')
  assert.ok(!hasMark(value) && !json(value).includes(s.b) && !json(value).includes(s.watching) && !json(value).includes(s.memo?.id ?? s.marks.memo), 'no other task\'s data: ' + json(value))

  // The same read as A's model makes it: the declared tool is offered and its result carries A's card only.
  const called = await tb.call('callTool', { sessionId: s.taskA, tool: B02.tool, args: { [B02.argument]: s.a }, id: 'fbtest-b02-own' })
  assert.equal(called.offered, true, 'A\'s request offers ' + B02.tool)
  assert.equal(called.result?.isError, false, json(called.result))
  assert.ok(called.result.text.includes(s.titleA) && called.result.text.includes(DATA.a.note), 'the model sees A\'s card: ' + called.result.text)
  assert.ok(!called.result.text.includes(DATA.markPrefix) && !called.result.text.includes(s.b), 'and nothing of B: ' + called.result.text)
  assert.deepEqual(await boardState(tb), before, 'reads write nothing')
})

row(world, 'B02-2', 'declaration', 'A\'s Session declares taskboard_read_own {taskId: string, required}, beside B03\'s own block, L02\'s own submit, A02\'s own watch, B06\'s own append, U12\'s own report and B07\'s own step, and no management tool; main keeps the eleven tools and has no own-only tool; taskTools.register is called for the eight own tools only (PS1-WORKER adds the request to its Project)', async (tb) => {
  const s = await scene(tb)
  const params = await tb.call('toolParameters', { sessionId: s.taskA, name: B02.tool })
  assert.deepEqual(Object.keys(params?.properties ?? {}), [B02.argument], 'only taskId: ' + json(params))
  assert.equal(params.properties[B02.argument].type, B02.argumentType)
  assert.deepEqual(params.required, [B02.argument])
  const ownTools = [B02.tool, B02.block, B02.submit, B02.watch, B02.append, B02.report, B02.ask, B02.giveUp, B02.step]
  const names = [...new Set([...TOOLS, ...ownTools])]
  assert.deepEqual(await tb.call('visibleTools', { sessionId: s.taskA, names }), Object.fromEntries(names.map((n) => [n, ownTools.includes(n)])), 'A: the own read, block, submit, (A02) watch, (B06) append, (U12) report and (B07) own step only')
  assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names }), Object.fromEntries(names.map((n) => [n, TOOLS.includes(n)])), 'main: the eleven tools (own append and step included), no own-only tool')
  assert.deepEqual([...new Set((await tb.call('coreTaskRoles')).taskTools)].sort(), [...ownTools].sort(), 'every task tool registration is an own tool')
  const requests = await tb.call('turn', { sessionId: s.taskA, text: DATA.turnText })
  const offered = requests[0]?.tools ?? []
  assert.ok(offered.includes(B02.tool), 'A\'s model request offers the own read: ' + json(offered))
  assert.deepEqual(offered.filter((n) => TOOLS.includes(n)), [B02.step], 'and no management tool (the own step shares main\'s name)')
})

row(world, 'B02-3', 'refusals', 'DT/BVA: missing or blank or non-string taskId (incl. whole-board shapes) → task-id-required; B\'s, unknown or near-miss id, B\'s Session for A, main\'s Agent → task-not-owned; own taskId with any other key → invalid-input naming it; no record, nothing written', async (tb) => {
  const s = await scene(tb)
  const own = { [B02.argument]: s.a }
  const required = [
    ['no arguments', {}], ['null arguments', null], ['empty taskId', { taskId: '' }], ['blank taskId', { taskId: ' ' }], ['tab taskId', { taskId: '\t' }],
    ['null taskId', { taskId: null }], ['number taskId', { taskId: 42 }], ['array taskId', { taskId: [s.a] }], ['record taskId', { taskId: { taskId: s.a } }],
    ['whole board: taskIds [A, B] only', { taskIds: [s.a, s.b] }], ['whole board: project only', { project: s.project.id }], ['main\'s card selector id only', { id: s.a }],
  ].map(([label, args]) => [label, s.taskA, args, undefined, B02.code.required])
  const notOwned = [
    ['B\'s id', s.taskA, { taskId: s.b }], ['B\'s id with taskIds [A, B]', s.taskA, { taskId: s.b, taskIds: [s.a, s.b] }], ['an unknown id', s.taskA, { taskId: FIXTURE.oldId(2) }],
    ['trailing space', s.taskA, { taskId: s.a + ' ' }], ['leading space', s.taskA, { taskId: ' ' + s.a }], ['upper case', s.taskA, { taskId: s.a.toUpperCase() }],
    ['one character short', s.taskA, { taskId: s.a.slice(0, -1) }], ['one character long', s.taskA, { taskId: s.a + '0' }],
    ['B\'s Session asking for A', s.taskB, own],
  ].map(([label, sessionId, args]) => [label, sessionId, args, undefined, B02.code.notOwned])
  const mainAgent = [['main\'s Agent with A\'s id', s.taskA, own, tb.manager, B02.code.notOwned], ['main\'s Agent with B\'s id', s.taskA, { taskId: s.b }, tb.manager, B02.code.notOwned]]
  const extra = [
    ['taskIds', [s.a]], ['taskIds', [s.a, s.b]], ['taskIds', []], ['project', s.project.id], ['project', s.project.project_path],
    ['id', s.a], ['id', s.b], ['note', DATA.a.note], ['status', STATUS.done], ['role', FAKE_CORE.role.main], ['asManager', true], ['tasks', [s.b]],
  ].map(([key, value]) => ['own taskId + ' + key + ' ' + json(value), s.taskA, { ...own, [key]: value }, undefined, B02.code.invalidInput, key])
  const initial = await boardState(tb)
  await inputs([...required, ...notOwned, ...mainAgent, ...extra], async (label, sessionId, args, as, code, field) => {
    const before = await boardState(tb)
    const refusal = assertRefused(await readOwn(tb, sessionId, args, as), code, field)
    assert.ok(!hasMark(refusal), 'no B data in the refusal: ' + json(refusal))
    assert.ok(!json(refusal).includes(s.titleA) && !json(refusal).includes(DATA.a.note), 'no card in the refusal: ' + json(refusal))
    assert.deepEqual(await boardState(tb), before, 'nothing written')
  })
  await tb.quiet()
  assert.deepEqual(await boardState(tb), initial, 'nothing written after all refusals')
})

row(world, 'B02-4', 'main read', 'main\'s taskboard_read is unchanged: the whole board (every task, memos, Projects, counts, shell keys); taskIds [B] → only B; project A\'s → only A with its scope', async (tb) => {
  const s = await scene(tb)
  const whole = await tb.read()
  for (const key of B02.shell.filter((k) => k !== 'scope' && k !== 'procedures')) assert.ok(Object.hasOwn(whole, key), 'shell key ' + key + ': ' + json(Object.keys(whole)))
  for (const id of [s.a, s.b, s.watching]) assert.ok(whole.tasks.some((t) => t.id === id), 'task ' + id)
  assert.ok(whole.memos.some((m) => m.text === s.marks.memo), 'the memo')
  assert.ok(whole.projects.some((p) => p.id === s.project.id), 'A\'s Project')
  assert.equal(whole.tasks.find((t) => t.id === s.b).note, s.marks.note)
  assert.deepEqual((await tb.read([s.b])).tasks.map((t) => t.id), [s.b], 'taskIds filter')
  const scoped = await tb.ok(TOOL.read, { project: s.project.id })
  assert.deepEqual([scoped.tasks.map((t) => t.id), scoped.scope?.project?.id], [[s.a], s.project.id], 'project filter: ' + json(scoped.scope))
})

/** Every text a request carries (system and messages). */
const requestText = (requests) => requests.map((r) => r.system + '\n' + r.texts).join('\n')
/** `turns` turns of `sessionId` (all its requests), then a compaction; answers the requests and the compaction. */
async function turnsThenCompact(tb, sessionId) {
  const requests = []
  for (let i = 0; i < DATA.turnsBeforeCompaction; i += 1) requests.push(...await tb.call('turn', { sessionId, text: DATA.turnText }))
  if (sessionId === tb.manager) await tb.quiet()
  const compaction = await tb.call('compactNow', { sessionId })
  assert.deepEqual([compaction.engine, compaction.compacted], [true, true], 'precondition: a successful compaction: ' + json(compaction))
  return requests
}

row(world, 'B02-5', 'context by role', 'ST: B\'s marker (watching title, answered feedback, B\'s card, memo) reaches main\'s live context and, after a compaction, its memo reminder; A\'s sections, contexts, requests before and after its own compaction, own read and refusals carry none and no board context', async (tb) => {
  const s = await scene(tb)
  const prefixed = (items) => items.filter((x) => x.name.startsWith(B02.boardPrefix)).map((x) => x.name)

  // main: the guide section and the live board context carry the watching task and the feedback answer.
  const mainSections = await tb.call('promptSections', { sessionId: tb.manager })
  assert.ok(mainSections.some((x) => x.name === B02.guideSection), 'main\'s guide: ' + json(mainSections.map((x) => x.name)))
  const live = (await tb.call('promptContexts', { sessionId: tb.manager })).find((x) => x.name === B02.liveContext)
  assert.ok(live, 'main\'s live board context')
  for (const mark of [s.marks.watch, s.marks.feedback]) assert.ok(live.text.includes(mark), 'the live context names ' + mark + ': ' + live.text)
  const mainRequests = await turnsThenCompact(tb, tb.manager)
  for (const mark of [s.marks.watch, s.marks.feedback]) assert.ok(requestText(mainRequests).includes(mark), 'main\'s request carries ' + mark)
  const afterCompaction = await tb.call('turn', { sessionId: tb.manager, text: DATA.turnText })
  await tb.quiet()
  assert.ok(requestText(afterCompaction.slice(0, 1)).includes(s.marks.memo), 'main\'s first request after the compaction carries the memo: ' + requestText(afterCompaction.slice(0, 1)).slice(-2000))

  // A: no board section or context, and the marker nowhere it can see.
  const [sectionsA, contextsA] = [await tb.call('promptSections', { sessionId: s.taskA }), await tb.call('promptContexts', { sessionId: s.taskA })]
  assert.deepEqual([prefixed(sectionsA), prefixed(contextsA)], [[], []], 'A registers no board section or context')
  assert.ok(!hasMark(sectionsA) && !hasMark(contextsA), 'A\'s sections and contexts: no marker')
  const requestsA = await turnsThenCompact(tb, s.taskA)
  requestsA.push(...await tb.call('turn', { sessionId: s.taskA, text: DATA.turnText }))
  const seen = [
    ['requests', requestText(requestsA)],
    ['own read', await readOwn(tb, s.taskA, { taskId: s.a })],
    ['B\'s card refused', await readOwn(tb, s.taskA, { taskId: s.b })],
    ['whole board refused', await readOwn(tb, s.taskA, {})],
    ['taskIds refused', await readOwn(tb, s.taskA, { taskId: s.a, taskIds: [s.a, s.b] })],
    ['contexts after compaction', await tb.call('promptContexts', { sessionId: s.taskA })],
  ]
  assert.deepEqual(seen.filter(([, value]) => hasMark(value)).map(([label]) => label), [], 'A sees no marker')
})
