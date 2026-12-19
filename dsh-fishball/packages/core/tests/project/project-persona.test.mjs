/**
 * PS1 independent tests: src/persona.js PROJECT_PERSONA_ROLE/PROJECT_PERSONA_ROW and
 * manager/persona.js applyProjectPersona (prefix/suffix, runtime context, hidden entries, no first-owner welcome).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (rel) => importBound(path.join(SRC, rel))

let persona, managerPersona
before(async () => {
  persona = await load('persona.js')
  managerPersona = await load('manager/persona.js')
})

function fakeSystemPrompt() {
  const calls = { sections: [], contexts: [], suppress: 0, orders: [] }
  return {
    calls,
    section(entry) { calls.sections.push(entry); return () => {} },
    context(entry) { calls.contexts.push(entry); return () => {} },
    getSectionOrder(name) { calls.orders.push({ kind: 'section', name }); return 'section-order:' + name },
    getContextOrder(name) { calls.orders.push({ kind: 'context', name }); return 'context-order:' + name },
    suppressRuntimeContext() { calls.suppress++ },
  }
}
const sentencesOf = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean)
const denialCue = /cannot|can’t|can't|never|\bnot\b|\bno\b|\bonly\b|unavailable/i

test('PS1 persona exports: PROJECT_PERSONA_ROLE non-empty; PROJECT_PERSONA_ROW is a frozen dsh-persona row with runtime context and no main/task collision', () => {
  assert.equal(typeof persona.PROJECT_PERSONA_ROLE, 'string')
  assert.ok(persona.PROJECT_PERSONA_ROLE.trim().length > 0)
  const row = persona.PROJECT_PERSONA_ROW
  assert.ok(row && typeof row === 'object', 'PROJECT_PERSONA_ROW exists')
  assert.equal(row.name, '@deepseek-ai/dsh-persona')
  assert.equal(row.config.prefix, persona.PROJECT_PERSONA_ROLE)
  assert.equal(row.config.suffix, '')
  assert.equal(row.config.includeRuntimeContext, true, 'runtime context remains included')
  assert.equal(typeof row.id, 'string')
  assert.ok(row.id.length > 0)
  assert.notEqual(row.id, persona.PERSONA_ROW.id)
  assert.notEqual(row.id, persona.TASK_PERSONA_ROW.id)
  assert.notEqual(persona.PROJECT_PERSONA_ROLE, persona.PERSONA_ROLE)
  assert.notEqual(persona.PROJECT_PERSONA_ROLE, persona.TASK_PERSONA_ROLE)
})

test('PS1 PROJECT_PERSONA_ROLE: Project manager, own-Project writes, subtree read-only, owner talk, cards only, no approve/reopen/create/archive, no private skills/schedules, read/read_image only', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  const lower = text.toLowerCase()
  const sentences = sentencesOf(text)
  assert.match(lower, /you are[^.\n]*project[^.\n]*manager|you are[^.\n]*manager[^.\n]*project/, 'states it is the Project manager')
  assert.match(lower, /own[- ]project/, 'names own-Project writes')
  assert.match(lower, /writ/, 'mentions writing within own Project')
  assert.match(lower, /subtree/, 'names its subtree')
  assert.match(lower, /read[- ]only/, 'subtree is read-only')
  assert.match(lower, /owner/, 'names the owner')
  assert.match(lower, /talk|speak|message_user|reply/, 'talks to the owner')
  assert.ok(lower.includes('ask_user'), 'names ask_user')
  assert.ok(lower.includes('ask_user_withdraw'), 'names ask_user_withdraw')
  assert.ok(lower.includes('fishball') && lower.includes('card'), 'names Fishball cards')
  assert.ok(sentences.some((sentence) => sentence.toLowerCase().includes('ask_user') && /\bonly\b/.test(sentence.toLowerCase()) && /card|fishball/.test(sentence.toLowerCase())),
    'asks the owner only via Fishball cards')
  for (const [label, stem] of [['approve', 'approv'], ['reopen', 'reopen'], ['create', 'creat'], ['archive', 'archiv']]) {
    const hit = sentences.some((sentence) => new RegExp('\\b' + stem, 'i').test(sentence)
      && /project|task|review/i.test(sentence) && denialCue.test(sentence))
    assert.ok(hit, 'denies ' + label + ' with a negative sentence')
  }
  assert.ok(sentences.some((sentence) => /skill/i.test(sentence) && denialCue.test(sentence)), 'denies private skills')
  assert.ok(sentences.some((sentence) => /schedule/i.test(sentence) && denialCue.test(sentence)), 'denies own schedules')
  assert.ok(lower.includes('read_image'), 'names read_image')
  assert.match(lower, /\bread\b/, 'names read')
  assert.match(lower, /read[- ]only|only\b[^.\n]*\bread\b|\bread\b[^.\n]*only/, 'file tools are read/read_image only')
})

test('PS1 PROJECT_PERSONA_ROLE CANCEL-IMPL copy: default-off new tasks with opt-in/already-bound exception, refusal-only Project tools, manager facts wake this Project not main, and no stale own-task-session wording', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  assert.match(text, /Automatic task sessions are off by default/i, 'states automatic task sessions are off by default')
  assert.match(text, /taskSessions/i, 'names the taskSessions opt-in setting')
  assert.match(text, /board card only/i, 'states a new task is a board card only by default')
  assert.match(text, /already has a bound (?:task )?Session/i, 'states the already-bound task-session exception')
  assert.match(text, /opt(?:ed)?[ -]?in/i, 'states the opt-in taskSessions exception')
  assert.match(text, /a task that already has a bound Session keeps it|already has a bound Session keeps it/i, 'the already-bound task keeps its Session')
  for (const stale of [
    /Each task is managed through the board and its own task session/i,
    /steer their task sessions/i,
    /A task gets its own brief and session when created/i,
    /Each task gets its own (?:Fishball )?task session/i,
  ]) assert.doesNotMatch(text, stale, 'conflicting early own-task-session wording is gone: ' + stale)
  const refusal = lines.find((line) => line.includes('taskboard_project') && line.includes('taskboard_write_watch_hook'))
  assert.ok(refusal, 'names both refusal-only Project entries (taskboard_project, taskboard_write_watch_hook)')
  assert.match(refusal, /refusal-only/i, 'Project entries are refusal-only: ' + refusal)
  assert.match(refusal, /project-not-allowed/i, 'refusal code is project-not-allowed: ' + refusal)
  const facts = lines.find((line) => /Manager-level facts/i.test(line))
  assert.ok(facts, 'states manager-level fact routing')
  assert.match(facts, /wake this Project session/i, 'manager-level facts wake this Project session: ' + facts)
  assert.match(facts, /main is not woken/i, 'main is not woken for this Project fact: ' + facts)
  assert.match(facts, /bound task session directly/i, 'task-session wakes reach a bound task session directly: ' + facts)
})

test('PS1 applyProjectPersona: mounts project prefix/suffix with runtime context included and hidden entries shadowed; no first-owner welcome context', () => {
  assert.equal(typeof managerPersona.applyProjectPersona, 'function')
  const sp = fakeSystemPrompt()
  managerPersona.applyProjectPersona(sp)
  const hidden = persona.HIDDEN_PROMPT_ENTRIES
  const hiddenSectionNames = new Set(hidden.filter((entry) => entry.section).map((entry) => entry.name))
  const hiddenContextNames = new Set(hidden.filter((entry) => entry.context).map((entry) => entry.name))
  const prefix = sp.calls.sections.find((entry) => entry.text === persona.PROJECT_PERSONA_ROLE)
  assert.ok(prefix, 'project prefix section registered with the project role text')
  const suffix = sp.calls.sections.find((entry) => entry.text === '' && !hiddenSectionNames.has(entry.name))
  assert.ok(suffix, 'project suffix section registered (empty)')
  assert.notEqual(prefix.name, suffix.name)
  assert.equal(sp.calls.suppress, 0, 'runtime context is included (suppressRuntimeContext not called)')
  for (const entry of hidden) {
    if (entry.section) {
      const section = sp.calls.sections.find((item) => item.name === entry.name)
      assert.ok(section, 'hidden section shadowed: ' + entry.name)
      assert.equal(section.text, '', 'hidden section text empty: ' + entry.name)
    }
    if (entry.context) {
      const context = sp.calls.contexts.find((item) => item.name === entry.name)
      assert.ok(context, 'hidden context shadowed: ' + entry.name)
      assert.equal(context.text, '', 'hidden context text empty: ' + entry.name)
    }
  }
  assert.equal(sp.calls.contexts.length, hiddenContextNames.size, 'only hidden contexts registered: no first-owner welcome context')
  for (const context of sp.calls.contexts) assert.ok(hiddenContextNames.has(context.name), 'unexpected context ' + context.name)
  for (const section of sp.calls.sections) assert.ok(section.text !== persona.FIRST_OWNER_CONTEXT && typeof section.text !== 'function', 'no first-owner welcome text')
  for (const context of sp.calls.contexts) assert.ok(context.text !== persona.FIRST_OWNER_CONTEXT && typeof context.text !== 'function', 'no first-owner welcome function')
  const text = JSON.stringify(sp.calls)
  assert.ok(!text.includes('first conversation with the owner'), 'welcome wording absent')
})

test('PS1 applyProjectPersona regression: task persona still mounts task text and no welcome; main persona still mounts main prefix and its welcome', () => {
  const taskSp = fakeSystemPrompt()
  managerPersona.applyTaskPersona(taskSp)
  assert.ok(taskSp.calls.sections.some((entry) => entry.text === persona.TASK_PERSONA_ROLE), 'task prefix')
  const hiddenContextNames = new Set(persona.HIDDEN_PROMPT_ENTRIES.filter((entry) => entry.context).map((entry) => entry.name))
  assert.equal(taskSp.calls.contexts.length, hiddenContextNames.size, 'task has no welcome context')
  assert.equal(taskSp.calls.suppress, 0)
  const mainSp = fakeSystemPrompt()
  managerPersona.applyPersona(mainSp, () => true)
  assert.ok(mainSp.calls.sections.some((entry) => entry.text === persona.PERSONA_ROLE), 'main prefix')
  assert.ok(mainSp.calls.contexts.some((entry) => typeof entry.text === 'function' && entry.text() === persona.FIRST_OWNER_CONTEXT), 'main welcome survives')
})
