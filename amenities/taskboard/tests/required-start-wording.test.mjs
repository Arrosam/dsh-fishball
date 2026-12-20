// TBRS: the required task start in the board's own words (the accepted rule, the lead 2026-12-16; fishball-core
// contracts TASK_START): session_start and watchdog_session_start both require taskId and attach the session they
// start, so Fishball never calls taskboard_attach for a session it just started; taskboard_attach stays for an existing
// session that is not yet on the task. Every text that tells Fishball how to staff work says so: the prompt guide,
// taskboard_attach's description, the refusal hints that name staffing, and the wake options that offer it.
// Black box: expected texts are written out here; the subjects are the guide section registerPrompt registers, the
// tools createTools defines, the TRANSITION_HINT / REMOVED_STATUS_HINT a refusal carries and the entries wakeEntry renders.
// EP: one wake entry per unit kind that offers staffing (task unattended / unlocked / watching; step unstaffed /
// unattended / unlocked); each pinned option, and none of the retired wordings, anywhere.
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

/** The expected wording (the accepted rule; the start tools as Fishball sees them, as core's persona names them). */
const RULE = 'Both session_start and watchdog_session_start require taskId (with stepId for a procedure step) and attach the session they start: never call taskboard_attach for a session you just started. Use taskboard_attach only for an existing session that is not yet on the task.'
const fresh = (args) => 'start a new session with session_start or watchdog_session_start and ' + args + ' (the start attaches it)'
const existing = (args) => 'taskboard_attach an existing session not yet on the task' + (args ? ' ' + args : '')
const OPTION = Object.freeze({
  attach: 'Not finished → ' + fresh('its taskId') + ', or ' + existing() + ', and brief it (a running session keeps it quiet).',
  resume: 'Resume the work → prompt its attached session, ' + fresh('its taskId') + ', or ' + existing() + ' (it returns to in_progress when a session runs).',
  react: 'React now → ' + fresh('its taskId and, on its procedure, its stepId') + ', or ' + existing() + ', and brief it with the reaction.',
  stepAttach: 'Staff it → ' + fresh('its taskId and stepId') + ', or ' + existing('with its stepId') + ", and brief it with the step's redo note, if any.",
  stepRedo: 'The work must be redone → taskboard_step redo with a note instead of done, then ' + fresh('its taskId and stepId') + ' and brief it.',
  // FIX-WAKELOOP M1-R1: the EP-03 unlocked step has no session, so it is offered no prompt (wake-loop-guard WLG-M1-02 pins the prompt with a session).
  stepResume: 'Resume it → ' + fresh('its taskId and stepId') + ', or ' + existing('with its stepId') + '.',
})
const GUIDE = Object.freeze({
  create: 'Create as in_progress only work that should start now: staff it in this turn with ' + fresh('its taskId') + ' or ' + existing() + ', or let its own task session start its work.',
  rule: '- ' + RULE,
  steps: 'Start a new session for each step with its taskId and stepId.',
  unopened: 'stays unopened until a session starts on a first-stage step.',
})
const HINT = Object.freeze({
  create: 'Create a task in_progress only when you staff it in this turn (' + fresh('its taskId') + ', or ' + existing() + '), else blocked',
  inProgress: 'Nobody sets in_progress by hand: ' + fresh('its taskId') + ', ' + existing('and make it run') + ', or prompt an attached one;',
  procedure: 'Change a step instead: staff it (' + fresh('its taskId and stepId') + ', or ' + existing('with its stepId') + '; staffing a first-stage step opens an unopened procedure) or taskboard_step',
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
])
const json = (value) => JSON.stringify(value)
const assertNoRetired = (text, label) => assert.deepEqual(RETIRED.filter((old) => text.includes(old)), [], label + ' keeps a retired wording: ' + text)

/** The guide section as registerPrompt registers it (a fake prompt registry; no context is assembled). */
function guide() {
  const sections = []
  const agentCtx = {
    systemPrompt: { section: ({ text }) => sections.push(text), context: () => {}, getSectionOrder: () => 0 },
    on: () => {}, logger: () => ({ warn: () => {} }),
  }
  // The accepted wording covers the old automatic task-session split: opt in explicitly (default is off).
  registerPrompt(agentCtx, { session: { snapshotEvents: () => [] } }, { read: () => emptyDoc() }, true)
  assert.equal(sections.length, 1, 'one guide section')
  return sections[0]
}

test('TBRS-EP-01: the guide states the rule as its own line, staffs new work and steps by a start with taskId (stepId), and keeps taskboard_attach for an existing session only', () => {
  const text = guide()
  for (const part of Object.values(GUIDE)) assert.ok(text.includes(part), json(part) + ' in the guide: ' + text)
  assert.ok(text.split('\n').includes(GUIDE.rule), 'the rule is one guide line: ' + text)
  assertNoRetired(text, 'the guide')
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
  assert.ok(text.startsWith('Attach a managed session to a direct task of your own Project. ' + RULE + ' '), 'the rule after the first sentence: ' + text)
  for (const kept of ['The host verifies the session is one you manage on that DSH', 'a foreign/missing task or worker is refused before any connector call', 'Attaching never changes status by itself', 'Foreign tasks are refused task-not-in-project']) assert.ok(text.includes(kept), json(kept) + ': ' + text)
  const add = defs.find((def) => def.name === 'taskboard_add')
  assert.ok(json(add?.parameters).includes('a procedure ID available to your Project'), 'taskboard_add\'s tasks field: ' + json(add?.parameters))
  for (const def of defs) assertNoRetired(json([def.description, def.parameters]), def.name)
})

test('TBRS-DT-01: each refusal hint that names staffing says start (it attaches) or attach an existing session; every hint is free of the retired wording', () => {
  const cases = [
    [TRANSITION_CODE.initialRequired, TRANSITION_HINT[TRANSITION_CODE.initialRequired], HINT.create],
    [TRANSITION_CODE.initialNotAllowed, TRANSITION_HINT[TRANSITION_CODE.initialNotAllowed], HINT.create],
    ['todo', REMOVED_STATUS_HINT.todo, HINT.create],
    [TRANSITION_CODE.inProgressViaRunning, TRANSITION_HINT[TRANSITION_CODE.inProgressViaRunning], HINT.inProgress],
    [TRANSITION_CODE.procedureIncomplete, TRANSITION_HINT[TRANSITION_CODE.procedureIncomplete], HINT.procedure],
  ]
  for (const [code, hint, expected] of cases) assert.ok(String(hint).includes(expected), code + ': ' + hint)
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

test('TBRS-EP-03: every wake entry that offers staffing offers a start with taskId (stepId on a step) that attaches the session, or taskboard_attach of an existing session', () => {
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
    for (const option of options) assert.ok(text.includes(option), label + ' offers ' + json(option) + ': ' + text)
    assertNoRetired(text, label)
  }
})
