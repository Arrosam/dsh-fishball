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
/** Creating a Project, as a verb and its object ("create tasks in your own Project" is not it). */
const CREATES_PROJECT = /\bcreat\w*\s+(?:(?:a|an|any|new|child|another|other|more|further|its|your|own|the|such)\s+)*(?:sub-?)?Projects?\b/i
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

// Creating Projects is main's alone (owner, 2026-12-23): CREATE-PERSONA-01/02 check what the persona says about it.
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

// A plain final answer is shown only in a turn the owner's own message or card answer started (docs/design/direct-reply.md):
// after a watch's find it reached nobody (2026-12-25).
test('TOLD-PERSONA-01 Project persona: in every turn the owner did not start, a watch\'s find above all, what they should know goes through message_user; it no longer says to publish with the final reply', () => {
  const sentences = sentencesOf(persona.PROJECT_PERSONA_ROLE)
  const at = sentences.findIndex((s) => /\bevery other turn\b/i.test(s))
  assert.ok(at > 0, 'names the turns the owner did not start')
  assert.match(sentences[at - 1], /\bfinal reply\b.*\bonly\b.*\btheir own message or card answer started\b[^.]*\bsent nothing with message_user\b/i, 'says when a final reply is shown')
  assert.match(sentences[at], /\bonly\b.*\bmessage_user\b/i)
  for (const start of [/\bbrief\b/, /\bmain\b/, /\banother Project\b/, /\bboard\b/]) assert.match(sentences[at], start, 'names the start ' + start)
  assert.match(sentences[at + 1], /\bwatch\b[^.]*\bfound\b/i, 'a watch\'s find is told')
  assert.doesNotMatch(persona.PROJECT_PERSONA_ROLE, /with your final reply/i)
})

// Updated for PROJECT_WORK (owner, 2026-12-21): taskboard_project only reclaims a child for a Project session (owner,
// 2026-12-23: only main creates Projects).
test('PS1 PROJECT_PERSONA_ROLE CANCEL-IMPL copy (updated, PS1-WORKER C6): a new work task gets its session automatically and this Project starts one that is missing or failed, taskboard_project only to reclaim a child, manager facts wake this Project not main, and no stale own-task-session wording', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  assert.match(text, /taskSessions/i, 'names the taskSessions setting')
  assert.match(text, /new work task gets its own task session at once \(the board’s taskSessions setting, on by default\)/i, 'a new work task gets its session automatically')
  assert.match(text, /start one with taskboard_task for a task that has none before any engineering work begins, and again when its start failed/i, 'this Project starts a missing or failed one')
  assert.match(text, /before any engineering work begins/i, 'the task session comes before any engineering')
  for (const stale of [
    /Each task is managed through the board and its own task session/i,
    /steer their task sessions/i,
    /A task gets its own brief and session when created/i,
    /Each task gets its own (?:Fishball )?task session/i,
  ]) assert.doesNotMatch(text, stale, 'conflicting early own-task-session wording is gone: ' + stale)
  const reclaim = lines.find((line) => /only reclaims a finished direct child Project \(only main creates Projects\)/.test(line))
  assert.ok(reclaim?.includes('taskboard_project'), 'taskboard_project only reclaims a child: ' + reclaim)
  const facts = lines.find((line) => /Manager-level facts/i.test(line))
  assert.ok(facts, 'states manager-level fact routing')
  assert.match(facts, /wake this Project session/i, 'manager-level facts wake this Project session: ' + facts)
  assert.match(facts, /main is not woken/i, 'main is not woken for this Project fact: ' + facts)
  assert.match(facts, /a task with a task session receives its own wakes/i, 'task-session wakes reach that task session: ' + facts)
})

// The script watch is gone (owner, 2026-12-23): the board runs no saved script and nobody can author one.
test('no role is told of the script watch: no prompt names taskboard_write_watch_hook, core has no name for it, and the Task prompt offers write and the foreground command tool but no script for its external-state checks', async () => {
  const { BOARD_TOOL } = await load('board-tools.js')
  assert.equal(Object.hasOwn(BOARD_TOOL, 'writeWatchHook'), false, 'BOARD_TOOL.writeWatchHook')
  assert.equal(Object.values(BOARD_TOOL).includes('taskboard_write_watch_hook'), false, 'BOARD_TOOL names it')
  for (const role of ['PERSONA_ROLE', 'TASK_PERSONA_ROLE', 'PROJECT_PERSONA_ROLE']) assert.doesNotMatch(persona[role], /write_watch_hook/, role)
  const task = persona.TASK_PERSONA_ROLE
  const offers = sentencesOf(task).filter((sentence) => /\bscripts?\b/i.test(sentence) && /external[- ]state|\bwatch/i.test(sentence) && !/\b(?:no|not|never|without)\b/i.test(sentence))
  assert.deepEqual(offers, [], 'a script for external-state checks')
  const tools = task.split('\n').find((line) => /\bwrite to create\b/i.test(line)) ?? ''
  assert.match(tools, /\bbash\b/, 'the Task keeps write and the command tool: ' + tools)
  assert.match(tools, /foreground/i, 'in the foreground')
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
// PROJECT_WORK persona rows (owner, 2026-12-21; requirement E), updated for the owner's decision of 2026-12-23: only main
// creates Projects. When a theme gets its own child Project (owner, 2026-12-24) is one rule in both personas; the line on how to create
// one is main's alone; the Project persona names its three worker safety tools, creates no Project and sends that need to the owner.
const PROJECT_WORK_TOOLS = Object.freeze([
  'session_stop', 'session_release', 'sessions_list',
])
const linesOf = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean)
/** The clauses of a persona text: sentences cut at semicolons. */
const clausesOf = (text) => sentencesOf(text).flatMap((sentence) => sentence.split(';')).map((clause) => clause.trim())
/** When a theme gets its own child Project: one rule, each role with its own action, word for word as the board's texts say it (taskboard: project-look-first LOOK-FIRST-EP-09). */
const whenRule = (action) => 'Before you add another task on a theme that already has tasks, check this rule. When a series of tasks belongs to one theme and the owner is still raising tasks on it, give that theme its own child Project: ' + action + '. Otherwise create the task in the current Project and get it done; a single task is not a reason for a new Project, and one final deliverable counts as one task, however long it is or however many parts it has.'
const WHEN = Object.freeze({
  main: whenRule('use one that fits or create it, and move the theme’s open tasks there'),
  project: whenRule('tell the owner which one is needed and why, so that the owner can ask main; keep its tasks here until it exists, then move them there'),
})
/** What a Project session reads directly before the rule, and main nowhere: its Project is already the one for its own theme (word for word as in taskboard: project-look-first LOOK-FIRST-EP-09). */
const OWN_THEME = 'This Project is already the one for its own theme: keep that work here as tasks; the next rule is about a narrower theme inside it.'
/** The rules WHEN replaced: chores stay tasks, themed or long-running work gets a Project; and its own first wording. */
const OLD_RULE = /\bchores?\b|\bthemed\b|long-running|only when none (?:does|fits)|Project is right only|both hold/i
/** The two manager personas, and the count or depth limits neither may state (the owner set none for main). */
const MANAGERS = Object.freeze(['PERSONA_ROLE', 'PROJECT_PERSONA_ROLE'])
const PROJECT_LIMIT = /\b(?:at most|no more than|up to|a maximum of|limit(?:ed)? (?:of|to))\s+[\w-]+\s+(?:levels?|(?:sub-|child |nested )?Projects?)\b|\b(?:maximum|max)\s+(?:depth|nesting)\b/i

/** The one rule for a new Project's tasks, word for word as the board's guides and tools say it (taskboard: project-look-first LOOK-FIRST-EP-08). */
const NEW_PROJECT = 'Put the whole request in its brief, new tasks included: its session starts on it at once, so add no task for it. Tasks that already exist are moved there after the create; name them in the brief as coming, not as work to create.'
/** The placement line: how a new Project is made. */
const isPlacement = (line) => line.includes(NEW_PROJECT)

test('PW-PERSONA-01 placement: each persona states once, word for word, when a theme gets its own child Project, with its own role\'s action and not the other\'s, and what an explicit owner request leads to; main\'s line adds the one rule for a new Project\'s tasks, and root or any other Project as parent', () => {
  const count = (name, text) => persona[name].split(text).length - 1
  assert.deepEqual(MANAGERS.map((name) => [count(name, WHEN.main), count(name, WHEN.project), count(name, OWN_THEME)]), [[1, 0, 0], [0, 1, 1]], 'each persona has its own rule once, and only the Project persona the line on its own theme')
  const lines = linesOf(persona.PERSONA_ROLE).filter(isPlacement)
  assert.equal(lines.length, 1, 'main has one placement line: ' + JSON.stringify(lines))
  for (const [what, text] of [['the rule', WHEN.main], ['an explicit request is followed', 'When the owner asks for a Project, create it unless one already fits.'], ['any parent', 'under root (p_default) or under any other Project']]) assert.ok(lines[0].includes(text), what + ': ' + lines[0])
  assert.ok(persona.PROJECT_PERSONA_ROLE.includes('- ' + OWN_THEME + ' ' + WHEN.project + ' When the owner asks for a sub-Project, say the same.'), 'the line on its own theme opens the rule\'s bullet, and a Project session takes an explicit request to the owner too')
})

test('PW-PERSONA-02 the older rules are gone from both personas: no one-task chores for root\'s direct tasks, no Project for themed or long-running work, no "right only when both hold"', () => {
  for (const name of MANAGERS) assert.deepEqual(linesOf(persona[name]).filter((line) => OLD_RULE.test(line)), [], name)
})

test('PW-PERSONA-03 Project persona: names its three worker safety tools for its own direct tasks and still moves its own direct tasks to another active Project', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  for (const name of PROJECT_WORK_TOOLS) assert.match(text, new RegExp('\\b' + name + '\\b'), 'names ' + name)
  assert.match(text, /direct tasks/i, 'the work sessions belong to its own direct tasks')
  assert.ok(sentencesOf(text).some((s) => /\bmov/i.test(s) && /\btasks?\b/i.test(s) && /\b(?:another|other)\b[^.]*Project/i.test(s) && /\bactive\b/i.test(s)), 'a task can be moved to another active Project')
})

test('PW-PERSONA-04 Project persona: no blanket denial of session tools; the remaining denials (F) stay', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  assert.doesNotMatch(text, /session-control/i, 'no "no session-control tools" wording')
  assert.doesNotMatch(text, /\bno session tools\s*[.,;]/i, 'no blanket denial of session tools')
  assert.doesNotMatch(text, /taskboard_project_message/, 'the coordinator message stays main\'s')
  for (const denied of [/memo/i, /\bwrite\b/i, /ask_user_question/]) assert.match(text, denied, 'still addresses ' + denied)
  assert.ok(sentencesOf(text).some((s) => /memo/i.test(s) && denialCue.test(s)), 'still has no memo tool')
  assert.ok(sentencesOf(text).some((s) => /ask_user_question/.test(s) && denialCue.test(s)), 'still has no native ask_user_question')
})

test('CREATE-PERSONA-01 the Project persona offers creating a Project nowhere: no placement line, no create arguments, and every clause about creating one denies it or gives it to main', () => {
  const text = persona.PROJECT_PERSONA_ROLE
  assert.deepEqual(linesOf(text).filter(isPlacement), [], 'how to create one is main\'s alone')
  assert.doesNotMatch(text, /parent_project_id|action\s*[:=]?\s*["'`“]create/i, 'no create call is described')
  for (const clause of clausesOf(text).filter((item) => CREATES_PROJECT.test(item))) {
    assert.ok(denialCue.test(clause) || /\bmain\b/i.test(clause), 'offers creating a Project: ' + clause)
    assert.doesNotMatch(clause, /\byou (?:may|can|should|could)\s+(?:also\s+)?creat/i, 'offers creating a Project: ' + clause)
  }
})

test('CREATE-PERSONA-02 the Project persona says only main creates Projects, and that a needed sub-Project is told to the owner, who can ask main, never asked of main by the session', () => {
  const sentences = sentencesOf(persona.PROJECT_PERSONA_ROLE)
  assert.ok(sentences.some((s) => /\bonly\b/i.test(s) && /\bmain\b/i.test(s) && /\bcreat/i.test(s) && /Projects?\b/i.test(s)), 'only main creates Projects')
  assert.ok(sentences.some((s) => /sub-?Projects?|child Projects?/i.test(s) && /\b(?:tell|report|say|let)\b[^.]*\bowner\b/i.test(s) && /\bask\w*\b[^.]*\bmain\b/i.test(s)), 'the owner is told which sub-Projects are needed so that the owner can ask main')
  assert.ok(sentences.some((s) => /\b(?:do not|don[’']t|never|not)\b[^.]*\b(?:ask|request|message|tell)\b[^.]*\bmain\b/i.test(s)), 'the session does not ask main itself')
})

test('CREATE-PERSONA-03 neither manager persona states a count or depth limit for Projects', () => {
  for (const name of MANAGERS) assert.doesNotMatch(persona[name], PROJECT_LIMIT, name)
})
