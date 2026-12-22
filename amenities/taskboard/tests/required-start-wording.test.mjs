// TBRS: how a task gets staffed, in the board's own words (PS1-WORKER, the owner, 2026-12-22): a task's own session is its
// engineering lead, the only role that starts and directs work sessions; its manager (main for Default Project, a Project
// session for its own) starts that session with taskboard_task {action "start"} and never starts or prompts a work session.
// taskboard_attach stays, for handing over a session that already exists. Every text that says how to staff work says so:
// the prompt guide, taskboard_attach's description, the refusal hints that name staffing, and the wake options.
// Black box: the expected call and the retired wordings are written out here; the subjects are the guide section
// registerPrompt registers, the tools createTools / projectEntries define, the TRANSITION_HINT / REMOVED_STATUS_HINT a
// refusal carries and the entries wakeEntry renders.
// EP: one wake entry per unit kind that offers staffing (task unattended / unlocked / watching; step unstaffed /
// unattended / unlocked); each names the task session's start, and none of the retired wordings, anywhere.
import assert from 'node:assert/strict'
import { WORK_BRIEF } from './work-brief.mjs'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { addTasks } from '../src/board.js'
import { REMOVED_STATUS_HINT, TRANSITION_CODE, TRANSITION_HINT } from '../src/constants/transitions.js'
import { currentSteps, runOf } from '../src/procedures.js'
import { registerPrompt } from '../src/prompt.js'
import { emptyDoc } from '../src/store.js'
import { wakeEntry } from '../src/wake.js'
import { saveWatch } from '../src/watches.js'
import { START, WATCH, addArmedWatching, ids } from './unit/scheduler.mjs'

// tools.js and project-entries.js read DSH's defineTool, so they are imported bound to the current DSH.
const { createTools } = await importBound(path.join(import.meta.dirname, '..', 'src', 'tools.js'))
const { projectEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'project-entries.js'))

/** What a manager calls to staff a task. */
const LEAD = 'taskboard_task {action: "start", taskId}'
/** What an existing session is attached for. */
const HAND_OVER = /\btaskboard_attach\b[^.]*\bexisting session\b[^.]*\bnot yet on (?:the|a) task\b/
/** The wake option that staffs each unit, by its label. */
const OPTION = Object.freeze({
  attach: 'Not finished → ', resume: 'Resume the work → ', react: 'React now → ', stepAttach: 'Staff it → ', stepRedo: 'The work must be redone → ', stepResume: 'Resume it → ',
})
/** The retired wordings that sent Fishball to taskboard_attach for any (so also a just-started) session. */
const RETIRED = Object.freeze([
  'attach a session with taskboard_attach',
  'Attach a new session to each step',
  'until you attach to a first-stage step',
  'taskboard_attach a new managed session',
  'then attach a new session',
  'or attach one with taskboard_attach',
  'attach a session to this task and make it run',
  '(attach a session)',
  'Change a step instead with taskboard_attach',
  // PS1-WORKER: the wordings that had a manager start, brief or prompt a work session.
  'watchdog_session_start', 'start a new session', 'Start a new session', 'the start attaches it', 'or prompt an attached one', 'prompt its session', 'prompt its attached session',
])
const json = (value) => JSON.stringify(value)
const assertNoRetired = (text, label) => assert.deepEqual(RETIRED.filter((old) => text.includes(old)), [], label + ' keeps a retired wording: ' + text)

/** The guide section as registerPrompt registers it (a fake prompt registry; no context is assembled). */
function guide(taskSessions) {
  const sections = []
  const agentCtx = {
    systemPrompt: { section: ({ text }) => sections.push(text), context: () => {}, getSectionOrder: () => 0 },
    on: () => {}, logger: () => ({ warn: () => {} }),
  }
  registerPrompt(agentCtx, { session: { snapshotEvents: () => [] } }, { read: () => emptyDoc() }, taskSessions)
  assert.equal(sections.length, 1, 'one guide section')
  return sections[0]
}

test('TBRS-EP-01: the guide has a task staffed by its task session (taskboard_task start), says only that session starts work sessions and the reader has no tool to, and keeps taskboard_attach for handing over an existing session', () => {
  for (const taskSessions of [true, false]) {
    const text = guide(taskSessions)
    const line = text.split('\n').find((l) => l.includes(LEAD) && HAND_OVER.test(l))
    assert.ok(line, 'one guide line carries the rule: ' + text)
    assert.match(line, /\bonly it starts\b[^.]*\bwork sessions\b/, line)
    assert.match(line, /\bno tool to start\b[^.]*\bwork session\b/, line)
    assertNoRetired(text, 'the guide')
  }
})

test('TBRS-EP-02: taskboard_attach\'s description carries the rule; its other rules stay', () => {
  // TB2a: main's coordinator tools are createTools; the own-Project manager tools (add/update/attach/...) come from projectEntries pinned to Default.
  const defs = [
    ...createTools({ service: {}, isManager: () => true, notManager: {} }),
    ...projectEntries({ service: {}, agent: {}, identity: { role: 'main', sessionId: 'fbtest-main' }, ownerWords: () => [] }),
  ]
  const attach = defs.find((def) => def.name === 'taskboard_attach')
  assert.ok(attach, 'taskboard_attach is defined: ' + json(defs.map((def) => def.name)))
  const text = String(attach.description)
  assert.ok(/^Hand an existing managed session over to a direct task of your own Project\b/.test(text) && text.includes(LEAD) && HAND_OVER.test(text), 'a hand-over to an own direct task, with the rule: ' + text)
  for (const kept of ['The host verifies the session is one you manage on that DSH', 'a foreign/missing task or worker is refused before any connector call', 'Attaching never changes status by itself', 'Foreign tasks are refused task-not-in-project']) assert.ok(text.includes(kept), json(kept) + ': ' + text)
  const add = defs.find((def) => def.name === 'taskboard_add')
  assert.ok(json(add?.parameters).includes('a procedure ID available to your Project'), 'taskboard_add\'s tasks field: ' + json(add?.parameters))
  for (const def of defs) assertNoRetired(json([def.description, def.parameters]), def.name)
})

test('TBRS-DT-01: each refusal hint that names staffing names the task session\'s start; every hint is free of the retired wording', () => {
  const cases = [
    [TRANSITION_CODE.initialRequired, TRANSITION_HINT[TRANSITION_CODE.initialRequired], 'Create a task in_progress only when you staff it in this turn'],
    [TRANSITION_CODE.initialNotAllowed, TRANSITION_HINT[TRANSITION_CODE.initialNotAllowed], 'Create a task in_progress only when you staff it in this turn'],
    ['todo', REMOVED_STATUS_HINT.todo, 'Create a task in_progress only when you staff it in this turn'],
    [TRANSITION_CODE.inProgressViaRunning, TRANSITION_HINT[TRANSITION_CODE.inProgressViaRunning], 'Nobody sets in_progress by hand'],
    [TRANSITION_CODE.procedureIncomplete, TRANSITION_HINT[TRANSITION_CODE.procedureIncomplete], 'Change a step instead: staff it'],
  ]
  for (const [code, hint, start] of cases) assert.ok(String(hint).includes(start) && String(hint).includes(LEAD), code + ': ' + hint)
  for (const [code, hint] of [...Object.entries(TRANSITION_HINT), ...Object.entries(REMOVED_STATUS_HINT)]) assertNoRetired(hint, code)
})

/** Board fixtures (test data) built with the board's own operations, no session anywhere. */
const TIME_BLOCK = Object.freeze({ reason: 'fbtest wait', hook: { kind: 'time', at: START + 60_000 } })
const unlocked = (unit) => ({ ...unit, status: 'blocked', block: { ...TIME_BLOCK, unlockedAt: START, resolution: { kind: 'time' } } })
function board() {
  const newId = ids()
  const added = addTasks(emptyDoc(), { tasks: [
    { ...WORK_BRIEF, title: 'fbtest unattended', status: 'in_progress' },
    { ...WORK_BRIEF, title: 'fbtest waits', status: 'blocked', block: TIME_BLOCK },
    { ...WORK_BRIEF, title: 'fbtest procedure', status: 'in_progress', procedure: { name: 'fbtest proc', stages: [{ steps: [{ name: 'A' }] }] } },
  ] }, START, newId)
  const saved = saveWatch(added.doc, WATCH, { at: START, newId })
  const watched = addArmedWatching(saved.doc, { title: 'fbtest watcher' }, saved.hook, START, newId)
  const byId = (id) => watched.doc.tasks.find((task) => task.id === id)
  const [work, waiting, procedure] = added.created.map(({ id }) => byId(id))
  return { work, waiting, procedure, step: currentSteps(procedure.procedure)[0], watcher: byId(watched.task.id) }
}

test('TBRS-EP-03: every wake entry that offers staffing offers the start of its task session, on that option', () => {
  const b = board()
  const entry = (task, step) => wakeEntry({ task, sessions: [], ...(step ? { step } : {}) })
  const cases = [
    ['an unattended in_progress task', entry(b.work), [OPTION.attach]],
    ['an unlocked blocked task', entry(unlocked(b.waiting)), [OPTION.resume]],
    ['a watching task with no session', entry(b.watcher), [OPTION.react]],
    ['a step no session worked on', entry(b.procedure, b.step), [OPTION.stepAttach]],
    ['a step whose session left', entry(b.procedure, { ...b.step, staffedRun: runOf(b.step) }), [OPTION.stepAttach, OPTION.stepRedo]],
    ['an unlocked step', entry(b.procedure, unlocked(b.step)), [OPTION.stepResume]],
  ]
  for (const [label, text, options] of cases) {
    for (const option of options) assert.ok(text.split('\n').some((line) => line.includes(option) && line.includes(LEAD)), label + ' offers ' + json(option) + ' with ' + LEAD + ': ' + text)
    assertNoRetired(text, label)
  }
})
