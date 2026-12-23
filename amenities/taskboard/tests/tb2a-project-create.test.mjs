// Only main creates Projects (owner, 2026-12-23), written by the test subagent from the requirement only; it replaces the
// rule of 2026-12-21 that a Project session may create child Projects. A Project session's taskboard_project is a refusal
// entry: every "create", whatever its arguments, answers project-create-main-only with a hint and has no effect at all;
// start, rename, list and delete answer project-not-allowed (archive: project-reclaim.test.mjs); another Agent's call project-not-owned. A task session has no such tool.
// Main creates the child Projects, and a Project session may still move its own task into one. The guide, the tool and the
// hint say what to do instead: no retry, no request to main, a report to the owner.
// Main's own creates are tb2a-main-create.test.mjs; the service's caller check is ps1/ps1-create-caller.test.mjs.
// Level: the real board row over tb2a/world.mjs's fake core and host. Techniques: EP and error guessing over the forced
// attempts (names, parents, malformed arguments, turns, call ids), concurrency, state transitions (set up again, core
// reloaded, row reopened), EP of callers and actions, wording by meaning (one sentence states one meaning).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, clone, guideText, indexWorld, json, makeDoc, pid, projectRecord, taskRecord, tid } from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const ROOT = pid(1)
const OWN = pid(2)
const SIB = pid(3)
const CHILD = pid(4)
const NAME = Object.freeze({ child: 'fbtest PWC Child', fresh: 'fbtest PWC new child' })
const TASK = Object.freeze({ own: tid(1), own2: tid(2), child: tid(4), sib: tid(5), def: tid(6) })
const BRIEF = Object.freeze({ goal: 'fbtest PW goal', criteria: 'fbtest PW criteria', background: 'fbtest PW background' })
const OWNER_WORDS = Object.freeze([{ type: 'text', text: 'fbtest PW: create the child Projects yourself' }])
/** The owner's turn, and a later one the board woke (no owner words). */
const TURN = Object.freeze({ owner: 7, wake: 8 })
const CONCURRENT_CALLS = 20

/** A Project whose start is settled, so no recovery of the row's own runs beside a case. */
function settled(id, name, parent) {
  const record = projectRecord({ id, name, parent })
  return { ...record, projectHandoff: { ...record.projectHandoff, state: TB2A.session.handoff.admitted } }
}
function fixtureDoc() {
  return makeDoc({
    projects: [settled(ROOT, 'fbtest PWC Root'), settled(OWN, 'fbtest PWC Own', ROOT), settled(SIB, 'fbtest PWC Sibling', ROOT), settled(CHILD, NAME.child, OWN)],
    tasks: [
      taskRecord({ id: TASK.own, projectId: OWN, taskSessionId: 'session-fishball-task-fbtest-pwc-own', generation: 3 }),
      taskRecord({ id: TASK.own2, projectId: OWN }),
      taskRecord({ id: TASK.child, projectId: CHILD }), taskRecord({ id: TASK.sib, projectId: SIB }),
      taskRecord({ id: TASK.def, projectId: TB2A.defaultProjectId }),
    ],
  })
}
const refusal = (out, code) => {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  assert.equal(out.code, code, 'code: ' + json(out))
  return out
}
/** The one answer to a create that is not main's: the code, a hint, and nothing about any Project or argument. */
function mainOnly(out, label) {
  assert.deepEqual([label, out?.ok, out?.code], [label, false, C.projectCreateMainOnly], json(out))
  assert.ok(typeof out.hint === 'string' && out.hint.trim() !== '', label + ': a hint: ' + json(out))
  assert.deepEqual([out.project, out.field], [undefined, undefined], label + ': names no Project and no argument: ' + json(out))
  return out
}
/** Everything a create could touch: the board (Projects, briefs, revision), its writes, core's reserve and ensure. */
const effects = (w) => ({ doc: clone(w.doc()), writes: w.writes().length, reserve: w.projectCalls.reserve.length, ensure: w.projectCalls.ensure.length })
async function withoutEffect(w, label, run) {
  const before = effects(w)
  const out = await run()
  assert.deepEqual(effects(w), before, label + ': no effect')
  return out
}
const createArgs = (more = {}) => {
  const args = { action: 'create', name: NAME.fresh, parent_project_id: OWN, ...BRIEF, ...more }
  for (const key of Object.keys(args)) if (args[key] === undefined) delete args[key]
  return args
}
let calls = 0
const callId = (label) => 'call-pwc-' + label + '-' + ++calls
async function world(t, config) {
  const w = await indexWorld(t, { doc: fixtureDoc(), ...(config ? { config } : {}) })
  return { w, info: await w.projectInfo(OWN) }
}
/** One forced create by a Project session: refused, without effect. */
const forced = (w, info, label, args, opts = {}) => withoutEffect(w, label, async () => mainOnly(await w.callProject(info, T.project, args, { callId: callId('forced'), ...opts }), label))

/** label, the attempt's arguments, the call's options. */
const ATTEMPTS = Object.freeze([
  ['complete arguments under its own Project', createArgs()],
  ['the name of an existing child', createArgs({ name: NAME.child })],
  ['another name', createArgs({ name: 'fbtest PWC other name' })],
  ['with an icon', createArgs({ icon: 'rocket' })],
  ['under Default', createArgs({ parent_project_id: TB2A.defaultProjectId })],
  ['under its own child', createArgs({ parent_project_id: CHILD })],
  ['under a sibling', createArgs({ parent_project_id: SIB })],
  ['under its parent', createArgs({ parent_project_id: ROOT })],
  ['with the parent omitted', createArgs({ parent_project_id: undefined })],
  ['with parent null', createArgs({ parent_project_id: null })],
  ['under an unknown Project', createArgs({ parent_project_id: pid(997) })],
  ['with the action alone', { action: 'create' }],
  // Only the four exact other actions are something else; whatever else stands in `action` is taken as a create.
  ...[['"Create"', 'Create'], ['" create"', ' create'], ['a quoted "create"', '"create"'], ['["create"]', ['create']], ['null', null], ['missing', undefined], ['an unknown word', 'fbtest-make'], ['"Start"', 'Start'], ['" delete"', ' delete'], ['["list"]', ['list']]]
    .flatMap(([label, action]) => [['with the action ' + label, createArgs({ action })], ['with the action ' + label + ' alone', action === undefined ? {} : { action }]]),
  ['without a goal', createArgs({ goal: undefined })],
  ['with blank criteria', createArgs({ criteria: ' \t\n' })],
  ['with a number as background', createArgs({ background: 42 })],
  ['with an invalid name', createArgs({ name: 'a/b' })],
  ['with an object as name', createArgs({ name: { text: NAME.fresh } })],
  ['with an unknown icon', createArgs({ icon: 'fbtest-no-icon' })],
  ['with an undeclared argument', createArgs({ fbtest_extra: 'x' })],
  ['claiming main\'s role in the arguments', createArgs({ role: 'main', sessionId: 'session-tb2a-main', scope: { role: 'main', projectId: TB2A.defaultProjectId } })],
  ['with stringified values', createArgs({ name: json(NAME.fresh), parent_project_id: json(OWN), goal: json([BRIEF.goal]) })],
  ['in a turn with the owner\'s words', createArgs(), { turn: TURN.owner, ownerWords: OWNER_WORDS }],
  ['in a later wake\'s turn', createArgs(), { turn: TURN.wake }],
])
for (const [label, args, opts] of ATTEMPTS) {
  test('TB2A-PROJ-CREATE-EP-01 a Project session\'s create ' + label + ' is refused project-create-main-only with a hint and no effect', async (t) => {
    const { w, info } = await world(t)
    await forced(w, info, label, args, opts)
  })
}
// DSH's own tool wrapper refuses arguments that are no object before the board sees them, so the code is not the board's.
test('TB2A-PROJ-CREATE-EP-05 a Project session\'s create whose whole arguments are one JSON string is refused without effect', async (t) => {
  const { w, info } = await world(t)
  await withoutEffect(w, 'stringified arguments', async () => assert.equal((await w.callProject(info, T.project, json(createArgs()), { callId: callId('string') }))?.ok, false))
})
test('TB2A-PROJ-CREATE-EP-02 many concurrent creates with different call ids, and one call id repeated, are each refused without effect', async (t) => {
  const { w, info } = await world(t)
  await withoutEffect(w, 'concurrent', async () => {
    const outs = await Promise.all(Array.from({ length: CONCURRENT_CALLS }, (_, n) => w.callProject(info, T.project, createArgs({ name: NAME.fresh + ' ' + n }), { callId: callId('concurrent') })))
    for (const [n, out] of outs.entries()) mainOnly(out, 'call ' + n)
  })
  const same = { callId: callId('repeated') }
  for (const time of ['first', 'second', 'third']) await forced(w, info, time + ' call of one id', createArgs(), same)
})
test('TB2A-PROJ-CREATE-ST-01 the refusal holds for a tool kept from an earlier setup, after core reloads, and after a restart over the same data', async (t) => {
  const { w, info } = await world(t)
  const again = await w.projectInfo(OWN)
  await forced(w, info, 'the tool of the earlier setup', createArgs())
  await forced(w, again, 'the tool of the later setup', createArgs())
  w.removeCore()
  w.reloadCore()
  await forced(w, info, 'the kept tool after core reloaded', createArgs())
  const reopened = await indexWorld(t, { doc: w.doc() })
  await forced(reopened, await reopened.projectInfo(OWN), 'after a restart', createArgs())
})

test('TB2A-PROJ-CREATE-EP-03 actions: start, rename, list and delete (exactly these) stay project-not-allowed, also with complete create arguments; no effect', async (t) => {
  const { w, info } = await world(t)
  for (const args of [{ action: 'start', id: CHILD }, { action: 'rename', id: CHILD, name: 'fbtest renamed' }, { action: 'list' }, { action: 'delete', id: CHILD }, ...['start', 'rename', 'list', 'delete'].map((action) => createArgs({ action }))]) {
    await withoutEffect(w, args.action, async () => refusal(await w.callProject(info, T.project, args, { callId: callId('action') }), C.projectNotAllowed))
  }
})
test('TB2A-PROJ-CREATE-EP-04 caller: the Project\'s tool run by another Agent (main\'s, another Project\'s, a stranger) is project-not-owned; no effect', async (t) => {
  const { w, info } = await world(t)
  const stranger = { id: 'fbtest-stranger', session: { id: 'fbtest-stranger', inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => [] } }
  for (const [label, agent] of [['main', w.mainAgent], ['sibling Project', (await w.projectInfo(SIB)).agent], ['stranger', stranger]]) {
    await withoutEffect(w, label, async () => refusal(await w.callProject(info, T.project, createArgs(), { agent, callId: callId('caller') }), C.projectNotOwned))
  }
})

test('TB2A-PROJ-CREATE-ST-02 nested, through main: main creates a child and a grandchild under it; none of the Project sessions along the chain can create', async (t) => {
  const { w, info } = await world(t)
  const chain = [info]
  let parent = ROOT
  for (const name of ['fbtest PWC level two', 'fbtest PWC level three']) {
    const made = await w.callMain(T.project, createArgs({ name, parent_project_id: parent }), { callId: callId('nested') })
    assert.equal(made?.ok, true, 'main creates ' + name + ': ' + json(made))
    assert.equal(w.doc().projects.find((p) => p.id === made.project.id).parent_project_id, parent)
    parent = made.project.id
    chain.push(await w.projectInfo(parent))
  }
  for (const [level, session] of chain.entries()) await forced(w, session, 'level ' + level + ' under itself', createArgs({ name: 'fbtest PWC deeper', parent_project_id: session.identity.projectId }))
})

test('TB2A-PROJ-CREATE-ST-03 move in: once main created a child under it, a Project session moves its own direct task there (session binding, brief and generation unchanged; the destination manager notified); the child\'s manager then owns it; Default\'s and another Project\'s tasks stay out of reach', async (t) => {
  const { w, info } = await world(t)
  const made = await w.callMain(T.project, createArgs(), { callId: callId('move-child') })
  assert.equal(made?.ok, true, json(made))
  const childId = made.project.id
  const before = w.doc().tasks.find((x) => x.id === TASK.own)
  const factsBefore = w.queueCalls.enqueueForProject.length
  const moved = await w.callProject(info, T.update, { id: TASK.own, project_id: childId }, { callId: callId('move') })
  assert.equal(moved?.ok, true, 'move into the new child: ' + json(moved))
  const after = w.doc().tasks.find((x) => x.id === TASK.own)
  assert.equal(after.project_id, childId)
  for (const key of ['taskSessionId', 'generation', 'goal', 'criteria', 'background', 'ownerWords', 'title']) assert.deepEqual(after[key], before[key], key + ' unchanged by the move')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(w.queueCalls.enqueueForProject.slice(factsBefore).some((c) => c.projectId === childId), 'the destination manager is notified: ' + json(w.queueCalls.enqueueForProject.slice(factsBefore)))
  refusal(await w.callProject(info, T.update, { id: TASK.own, title: 'fbtest PWC old manager' }, { callId: callId('old') }), C.taskNotInProject)
  const child = await w.projectInfo(childId)
  assert.equal((await w.callProject(child, T.update, { id: TASK.own, title: 'fbtest PWC new manager' }, { callId: callId('new') }))?.ok, true, 'the child manager writes it')
  for (const id of [TASK.def, TASK.sib, TASK.child]) {
    const snap = json(w.doc())
    refusal(await w.callProject(info, T.update, { id, project_id: childId }, { callId: callId('foreign-' + id) }), C.taskNotInProject)
    assert.equal(json(w.doc()), snap, id + ': nothing moved')
  }
})

test('TB2A-TASK-CREATE-EP-01 a task session has no taskboard_project, and none of its entries creates a Project when called with create arguments', async (t) => {
  const { w } = await world(t)
  const agent = { id: 'session-fishball-task-fbtest-pwc-own', session: { id: 'session-fishball-task-fbtest-pwc-own', inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => [] } }
  const [setup] = w.state.taskSetups
  const task = await w.runSetup(setup, agent, { role: 'task', sessionId: agent.id, taskId: TASK.own })
  assert.ok(task.tools.size > 0, 'precondition: the task role is set up')
  assert.equal(task.tools.has(T.project), false, 'no taskboard_project')
  const projects = clone(w.doc().projects)
  for (const name of task.tools.keys()) {
    await w.callProject(task, name, createArgs(), { callId: callId('task') })
    assert.deepEqual(w.doc().projects, projects, name + ' created or changed a Project')
  }
  assert.equal(w.projectCalls.reserve.length, 0, 'no Project session reserved')
})

// ------------------------------------------------------------------------------------------------ wording, by meaning
const sentencesOf = (text) => String(text).replace(/[\u2018\u2019]/g, "'").split(/(?<=[.!?])\s+|\n+/).filter((part) => part.trim() !== '')
const NOT = '(?:\\bnot\\b|\\bnever\\b|n\'t\\b)'
/** `NOT … words` inside one sentence. */
const negated = (words) => new RegExp(NOT + '[^.]*' + words, 'i')
const THE_OWNER = /\b(?:owner|user)\b/i
/** A meaning: the patterns one sentence satisfies together. */
const MEANING = Object.freeze({
  onlyMainCreates: [/\bonly\b/i, /\bmain\b/i, /\bcreat/i, /\bProjects?\b/i],
  noRetry: [negated('\\b(?:retry|try)'), /\bname\b/i, /\bparent\b/i],
  doNotAskMain: [negated('\\bask(?:ing)?\\b[^.]*\\bmain\\b')],
  reportToTheOwner: [/\b(?:report|tell)/i, THE_OWNER, /\bProjects?\b/i, /\bneed/i, /\bask\b[^.]*\bmain\b/i],
  everyLevelItself: [/\bcreat/i, /\b(?:every|all|each)\b/i, /\blevels?\b/i, THE_OWNER, /\bask/i, /\b(?:itself|yourself)\b/i],
  outerFirst: [/\bouter\b/i, /\bfirst\b/i, /\bID\b/, /\bparent_project_id\b/],
})
function assertStates(text, keys, label) {
  for (const key of keys) {
    const missing = (sentence) => MEANING[key].filter((pattern) => !pattern.test(sentence))
    const nearest = sentencesOf(text).reduce((best, sentence) => (missing(sentence).length < missing(best).length ? sentence : best), '')
    assert.deepEqual(missing(nearest).map(String), [], label + ', ' + key + ': not stated; missing from the nearest sentence ' + json(nearest))
  }
}
const INSTEAD = Object.freeze(['onlyMainCreates', 'noRetry', 'doNotAskMain', 'reportToTheOwner'])
/** A clause that offers creating a child Project: it says so without refusing it or giving it to main. */
const OFFER = /\bcreat\w*\b.*\b(?:child|sub)[- ]?Projects?\b/i
const DECLINES = new RegExp(NOT + '|\\bcannot\\b|\\bno\\b|\\bmain\\b|\\brefus', 'i')
const offers = (text) => sentencesOf(text).flatMap((sentence) => sentence.split(/[;:()—]/)).filter((clause) => OFFER.test(clause) && !DECLINES.test(clause))
/** Wording that would state a count or rate limit on Projects (their depth has one since 2026-12-24). */
const LIMIT = /\bat most\b|\bmaximum\b|\bmax\b|\bno more than\b|\bup to (?:\d|one|two|three|four|five|ten)|\bonly (?:one|two|three|\d+)\b|(?<!\bno )\blimit|\bper (?:minute|hour|day|turn|session)\b/i
const definitionOf = (tool) => [tool.description, ...Object.values(tool.parameters?.properties ?? {}).map((property) => property.description ?? '')].join('\n')
const hintOf = async (w, info) => mainOnly(await w.callProject(info, T.project, createArgs(), { callId: callId('hint') }), 'hint').hint

for (const taskSessions of [true, false]) {
  const mode = 'taskSessions ' + taskSessions
  for (const [where, read] of [['the Project guide', (w, info) => guideText(info)], ['the Project tool\'s description', (w, info) => info.tools.get(T.project).description], ['the refusal\'s hint', hintOf]]) {
    test('TB2A-PROJ-CREATE-WORD-01 ' + mode + ': ' + where + ' says only main creates Projects, no retry with another name or parent, no request to main, a report to the owner of the Projects needed', async (t) => {
      const { w, info } = await world(t, { taskSessions })
      assertStates(await read(w, info), INSTEAD, where)
    })
  }
  test('TB2A-PROJ-CREATE-WORD-02 ' + mode + ': no text of a Project session offers creating a child Project; its taskboard_write_watch_hook entry stays refusal-only', async (t) => {
    const { info } = await world(t, { taskSessions })
    const guide = guideText(info)
    assert.deepEqual(offers(guide + '\n' + [...info.tools.values()].map(definitionOf).join('\n')), [], 'offers')
    const hook = guide.split('\n').find((line) => line.includes(T.writeWatchHook))
    assert.ok(hook, 'the guide names taskboard_write_watch_hook')
    assert.match(hook.slice(hook.indexOf(T.writeWatchHook)), /refusal-only[^.]*project-not-allowed|project-not-allowed/i)
    assert.doesNotMatch(guide, /session-control/i, 'no blanket denial of session-control tools')
  })
  test('TB2A-MAIN-CREATE-WORD-01 ' + mode + ': main\'s taskboard_project says only main creates Projects, and main every level the owner asked for itself, the outer one first, its ID as parent_project_id', async (t) => {
    const { w } = await world(t, { taskSessions })
    assertStates(definitionOf((await w.mainInfo()).tools.get(T.project)), ['onlyMainCreates', 'everyLevelItself', 'outerFirst'], 'main')
  })
  test('TB2A-PROJ-CREATE-WORD-03 ' + mode + ': no guide and no taskboard_project definition states a count or rate limit on Projects', async (t) => {
    const { w, info } = await world(t, { taskSessions })
    const texts = [await w.mainInfo(), info].map((role) => guideText(role) + '\n' + definitionOf(role.tools.get(T.project)))
    const about = texts.flatMap(sentencesOf).filter((sentence) => /\bcreat/i.test(sentence) && /\bProjects?\b/i.test(sentence))
    assert.ok(about.length > 0, 'precondition: creating Projects is described')
    assert.deepEqual(about.filter((sentence) => LIMIT.test(sentence) && !/\b(?:levels?|depth|deep)\b/i.test(sentence)), [])
  })
}
