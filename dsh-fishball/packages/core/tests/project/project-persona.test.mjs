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

// Updated for PROJECT_WORK (owner, 2026-12-21): a Project session may now create a child Project, so 'create' left the
// denied list; renaming, archiving and deleting Projects stay denied (requirement F).
test('PS1 PROJECT_PERSONA_ROLE: Project manager, own-Project writes, subtree read-only, owner talk, cards only, no approve/reopen/rename/archive/delete, no private skills/schedules, read/read_image only', () => {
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
  for (const [label, stem] of [['approve', 'approv'], ['reopen', 'reopen'], ['rename', 'renam'], ['archive', 'archiv'], ['delete', 'delet']]) {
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

// Updated for PROJECT_WORK (owner, 2026-12-21): taskboard_project now only creates a child Project; only
// taskboard_write_watch_hook stays refusal-only (project-not-allowed).
test('PS1 PROJECT_PERSONA_ROLE CANCEL-IMPL copy: default-off new tasks with opt-in/already-bound exception, create-only taskboard_project and refusal-only write_watch_hook, manager facts wake this Project not main, and no stale own-task-session wording', () => {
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
  const hook = lines.find((line) => line.includes('taskboard_write_watch_hook'))
  assert.ok(hook, 'names taskboard_write_watch_hook')
  const hookClause = hook.slice(hook.indexOf('taskboard_write_watch_hook'))
  assert.match(hookClause, /refusal-only/i, 'taskboard_write_watch_hook is refusal-only: ' + hook)
  assert.match(hookClause, /project-not-allowed/i, 'refusal code is project-not-allowed: ' + hook)
  for (const line of lines.filter((l) => /taskboard_project\b/.test(l))) {
    // Its own clause: up to the write_watch_hook clause (or the sentence end).
    const clause = line.slice(line.search(/taskboard_project\b/)).split(/taskboard_write_watch_hook|;|\.\s/)[0]
    assert.doesNotMatch(clause, /refusal-only/i, 'taskboard_project is no longer refusal-only: ' + line)
  }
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

// ---------------------------------------------------------------------------------------------------------------
// PROJECT_WORK persona rows (owner, 2026-12-21; requirement E), written by the test subagent from the requirement:
// main and Project share one work-placement judgement line; main alone keeps its own p_default direct tasks to one-task
// chores; the Project persona names its work-session tools and a create-only taskboard_project, and no longer denies
// creating Projects or session tools.
const PROJECT_WORK_TOOLS = Object.freeze([
  'session_start', 'watchdog_session_start', 'session_message', 'session_redirect', 'session_read', 'session_stop',
  'session_release', 'sessions_list',
])
const linesOf = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean)
/**
 * The work-placement line: a judgement about one-task chores vs themed/long-running work getting a child Project. The lead
 * (2026-12-21) keeps board tool names out of this shared line, since main's persona is also composed without the board
 * plugin (WIRE-SYS "only V3 tool names"); the Project persona names taskboard_project on its own line (PW-PERSONA-03).
 */
const isPlacement = (line) => /child Project/i.test(line) && /one-task chore/i.test(line) && /themed|long-running/i.test(line)

/** The one condition for a child Project, word for word as the board's guide and create tool say it (taskboard: project-look-first LOOK-FIRST-EP-03). */
const CHILD_RULE = 'only for part of your own Project’s work, under your own Project; under root (p_default) only if the owner asks for it in this chat'
/** The one rule for a new Project's tasks, word for word as the board's guides and tools say it (taskboard: project-look-first LOOK-FIRST-EP-08). */
const NEW_PROJECT = 'Put the whole request in its brief, new tasks included: its session starts on it at once, so add no task for it. Tasks that already exist are moved there after the create; name them in the brief as coming, not as work to create.'
/** What both placement lines say: a judgement; a chore stays, larger work goes to a child Project that fits, else a new one with a brief, and its tasks move. */
function assertPlacement(role, text) {
  const lines = linesOf(text).filter(isPlacement)
  assert.equal(lines.length, 1, role + ' has one placement line: ' + JSON.stringify(lines))
  for (const [what, pattern] of [['created', /\bcreat|\bnew one\b/i], ['an existing one first', /exists and fits/], ['who makes and who moves its tasks', { test: (line) => line.includes(NEW_PROJECT) }], ['a judgement', /judge?ment/i]]) assert.ok(pattern.test(lines[0]), role + ', ' + what + ': ' + lines[0])
  return lines[0]
}

test('PW-PERSONA-01 placement (updated 2026-12-24: no longer one shared line): main may hang a new Project under the current node or root; a Project session only for its own work under itself, under root only if the owner asks for it in that chat, and nothing else in its persona offers it root', () => {
  const main = assertPlacement('main', persona.PERSONA_ROLE)
  assert.match(main, /under the current node or under root \(p_default\)/)
  assert.match(main, /not a host rule/i)
  const project = assertPlacement('Project', persona.PROJECT_PERSONA_ROLE)
  assert.ok(project.includes('Create a child Project ' + CHILD_RULE), project)
  assert.doesNotMatch(project, /current node/i)
  assert.match(project, /New work for a child that already exists: add the task here, then move it there\./)
  assert.doesNotMatch(persona.PROJECT_PERSONA_ROLE, /own direct tasks into it/)
  const elsewhere = persona.PROJECT_PERSONA_ROLE.replace(CHILD_RULE, '')
  assert.doesNotMatch(elsewhere, /under root|p_default/i, 'root is offered once, with its condition')
})

test('PW-PERSONA-02 main only: root keeps its own p_default direct tasks to one-task chores; the Project persona does not carry that root rule', () => {
  const rootRule = (line) => /p_default/.test(line) && /direct tasks/i.test(line) && /one-task chore/i.test(line) && !isPlacement(line)
  assert.ok(linesOf(persona.PERSONA_ROLE).some(rootRule), 'main states its own p_default direct tasks stay one-task chores')
  assert.equal(linesOf(persona.PROJECT_PERSONA_ROLE).some(rootRule), false, 'the root rule is main\'s alone')
})

test('PW-PERSONA-03 Project persona: names every work-session tool for its own direct tasks and a create-only taskboard_project (child Project)', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  for (const name of PROJECT_WORK_TOOLS) assert.match(text, new RegExp('\\b' + name + '\\b'), 'names ' + name)
  assert.match(text, /direct tasks/i, 'the work sessions belong to its own direct tasks')
  const projectLine = linesOf(text).find((line) => /taskboard_project\b/.test(line) && /\bonly\b/i.test(line) && /creat/i.test(line))
  assert.ok(projectLine, 'taskboard_project only creates')
  assert.match(projectLine, /child Project/i, 'it creates a child Project: ' + projectLine)
})

test('PW-PERSONA-04 Project persona no longer denies creating Projects or session-control tools; the remaining denials (F) stay', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  for (const sentence of sentencesOf(text)) {
    for (const clause of sentence.split(';')) {
      assert.doesNotMatch(clause, /\b(?:cannot|can’t|can't|never|no)\b[^,]*\bcreat\w*\b[^,]*\bProjects?\b/i, 'no denial of creating Projects: ' + clause)
    }
  }
  assert.doesNotMatch(text, /session-control/i, 'no "no session-control tools" wording')
  assert.doesNotMatch(text, /\bno session tools\s*[.,;]/i, 'no blanket denial of session tools')
  assert.doesNotMatch(text, /taskboard_project_message/, 'the coordinator message stays main\'s')
  for (const denied of [/memo/i, /\bwrite\b/i, /ask_user_question/]) assert.match(text, denied, 'still addresses ' + denied)
  assert.ok(sentencesOf(text).some((s) => /memo/i.test(s) && denialCue.test(s)), 'still has no memo tool')
  assert.ok(sentencesOf(text).some((s) => /ask_user_question/.test(s) && denialCue.test(s)), 'still has no native ask_user_question')
})