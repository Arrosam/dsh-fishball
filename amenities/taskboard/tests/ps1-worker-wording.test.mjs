// PS1-WORKER B5 (owner-approved model, 2026-12-22): no text a manager reads (guide, tool description, refusal hint, wake
// option) tells it to start, prompt or redirect a work session; it names taskboard_task {action "start"} instead. A task's
// wake options name session_start / session_message and taskboard_ask_project. Checked by tool names and short patterns,
// never whole sentences. Techniques: EP over every manager text source; DT (reader x task led / unled x worker idle / none).
import assert from 'node:assert/strict'
import test from 'node:test'
import { REMOVED_STATUS_HINT, TRANSITION_HINT } from '../src/constants/transitions.js'
import { TB2A, evaluateContexts, guideText } from './tb2a/world.mjs'
import { P, T1, W1, fixture, json, world } from './ps1-worker/world.mjs'

const MANAGERS = Object.freeze([['main', P.default], ['a Project', P.own]])
/** The work-session tools only a task's own session has; session_start may be named as the task session's. */
const TASK_ONLY = /\b(?:watchdog_session_start|session_message|session_redirect)\b/
const START_TOOL = /\bsession_start\b/
const OF_TASK_SESSION = /\btask session\b|\btask's own\b|\bits session_start\b/i
/** An instruction to work on a work session directly. */
const DIRECTS = /(?:^|[.;:→(]\s*|\bthen |\bor |\band )(?:start|open|prompt|redirect|message|brief) (?:a |an |the |its |one |each |every )?(?:new |attached |existing )?work(?:er)?[- ]?sessions?\b/i
const DENIES = /\b(?:no|never|not|cannot|only)\b/i
const MANAGER_START = /taskboard_task\b[^.]{0,30}\baction: ?"start"/
const sentences = (text) => String(text).split(/\n+|(?<=[.!?])\s+/).filter((s) => s.trim())
/** A template or a missing value rendered as text. */
const BROKEN = /\$\{|\bundefined\b|\[object Object\]/
const rendered = (text, label) => { for (const s of sentences(text)) assert.doesNotMatch(s, BROKEN, label) }
function managerSafe(text, label) {
  rendered(text, label)
  for (const s of sentences(text)) {
    assert.ok(!TASK_ONLY.test(s) || DENIES.test(s), label + ' names a task-only tool: ' + s)
    assert.ok(!START_TOOL.test(s) || OF_TASK_SESSION.test(s), label + ' gives the manager session_start: ' + s)
    assert.ok(!DIRECTS.test(s) || DENIES.test(s) || OF_TASK_SESSION.test(s), label + ' directs a work session: ' + s)
  }
}

for (const [label, manager] of MANAGERS) {
  test('PS1W-WORDS-EP-01 the guide, live context and every tool description of ' + label + ' leave work sessions to the task session, and the guide names taskboard_task {action "start"}', async (t) => {
    const w = await world(t, { doc: fixture({ led: [T1.own] }) })
    const info = await w.infoOf(manager)
    const guide = guideText(info)
    managerSafe(guide, 'guide')
    assert.match(guide, MANAGER_START, guide)
    for (const { name, text } of evaluateContexts(info)) managerSafe(text, 'context ' + name)
    for (const [name, tool] of info.tools) managerSafe(tool.description + '\n' + json(tool.parameters), 'tool ' + name)
  })

  test('PS1W-WORDS-DT-01 a wake about ' + label + '\'s task without a session offers taskboard_task {action "start"} and never a work session, with no worker and with an idle one', async (t) => {
    const w = await world(t)
    const id = manager === P.default ? T1.def : T1.own
    const texts = (await w.projectTurn(manager)).filter((r) => r.text.includes(id)).map((r) => r.text)
    await w.worker(id, 'session-fbtest-words-' + id)
    for (let i = 0; i < 2; i += 1) texts.push(...(await w.projectTurn(manager)).filter((r) => r.text.includes(id)).map((r) => r.text))
    assert.ok(texts.length >= 2, 'precondition: the manager is told of its unled task: ' + json(texts))
    for (const text of texts) {
      assert.match(text, MANAGER_START, text)
      managerSafe(text, 'wake')
    }
  })
}

test('PS1W-WORDS-EP-02 every refusal hint of the status rules leaves work sessions to the task session; those that say how to staff a task name taskboard_task {action "start"}', () => {
  const hints = { ...TRANSITION_HINT, ...REMOVED_STATUS_HINT }
  for (const [code, hint] of Object.entries(hints)) managerSafe(hint, code)
  for (const code of ['IN_PROGRESS_VIA_RUNNING_SESSION', 'INITIAL_STATUS_REQUIRED', 'INITIAL_STATUS_NOT_ALLOWED', 'PROCEDURE_INCOMPLETE', 'todo']) assert.match(hints[code], MANAGER_START, code)
})

test('PS1W-WORDS-EP-03 every guide, live context and tool description of main, a Project and a task session renders whole with the taskSessions setting on and off: no template left in it, no undefined', async (t) => {
  for (const taskSessions of [true, false]) {
    const w = await world(t, { doc: fixture({ led: [T1.own] }), taskSessions })
    for (const info of [await w.infoOf(P.default), await w.infoOf(P.own), await w.taskInfoOf(T1.own)]) {
      rendered(guideText(info), 'guide ' + info.identity.role)
      for (const { name, text } of evaluateContexts(info)) rendered(text, info.identity.role + ' context ' + name)
      for (const [name, tool] of info.tools) rendered(tool.description + '\n' + json(tool.parameters), info.identity.role + ' tool ' + name)
    }
  }
})

test('PS1W-WORDS-DT-02 a task session\'s wake offers session_start without a worker, session_message with an idle one, and taskboard_ask_project in both; never taskboard_task', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  const textOf = async () => { await w.taskTurn(T1.own); return (await w.taskTurn(T1.own)).filter((r) => r.wake).map((r) => r.text).join('\n') }
  const none = await textOf()
  await w.worker(T1.own, 'session-fbtest-words-idle')
  const idle = await textOf()
  for (const [text, tool] of [[none, 'session_start'], [idle, 'session_message']]) {
    assert.match(text, new RegExp('\\b' + tool + '\\b'), text)
    rendered(text, 'task wake')
    assert.match(text, /\btaskboard_ask_project\b/, text)
    assert.doesNotMatch(text, /\btaskboard_task\b/, text)
  }
})
