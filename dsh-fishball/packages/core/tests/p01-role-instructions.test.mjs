/**
 * P01 (提示词对应真实权限 / role instructions match real permissions), fishball-core's package-level
 * black-box wording tests. Written from P01's requirements only; production source is not read.
 *
 * Observation point: the complete request DSH hands the scripted model adapter for main and for board task
 * Sessions (system prompt, dynamic contexts, tool descriptions and parameters, history), captured by
 * ./p01/world.mjs. The real fishball-taskboard row is switched off with the package's usual overlay so
 * core's own instructions and tools are observed alone; taskboard's guide, wake, send-back and task tool
 * wording is covered in fishball-taskboard's P01 tests. Together the two packages cover the role split.
 *
 * Requirement rows:
 * - P01-1: main's request tells it to hand off work by creating a board task with taskboard_add (goal,
 *   criteria, background, explicit status), manage the board and private skills, and keeps native
 *   ask_user_question alongside Fishball cards. It has no local write/command tool and no instruction to
 *   write scripts, run commands or do task work itself. No PTC/run_code, heartbeat_focus or old reminder
 *   guidance; managed-session wording does not contradict task sessions.
 * - P01-2: a task request carries a Fishball task-role section (not main's persona), names only own-card
 *   operations (taskboard_read_own, taskboard_block_own, taskboard_submit_own, taskboard_watch_own,
 *   taskboard_append_own, taskboard_report_own, taskboard_step), own work sessions, read-only private
 *   skills, own schedules, Fishball-card-only asking (no native ask tool), own write/command tools for
 *   its checks, and forbids self-approval or dropping its task. No main-only taskboard tool, no
 *   self-approve/drop option, no old guidance. A's request never contains another task B's marker/id.
 * - P01-3: initial and resumed turns keep the role sections and tool declarations; initial vs after
 *   another task exists vs resumed main/task requests all carry no opposite role section and no obsolete
 *   guidance. (Board facts after remount are covered in fishball-taskboard's P01 tests.)
 * - P01-4: role-specific tool descriptions: private skills main mutates/reloads and tasks only
 *   list/read; own_schedule_* only schedules the calling session created with no stock schedule tools;
 *   task ask_user/ask_user_withdraw descriptions match the task's actual card-only capabilities.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { bootCore } from './support/core-world.mjs'
import {
  assertManagedSessionsWording, assertNoDropOrSelfApproveOffer, assertNoForbiddenGuidance, assertNoMainOnlyTools,
  assertOnlyNegatedMention, hasProtectedStatement, requestText, systemText, toolsByName,
} from './p01/assertions.mjs'

const P01 = Object.freeze({
  extension: path.join(import.meta.dirname, 'p01', 'world.mjs'),
  overlay: Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })]),
  mainOnlyTools: ['taskboard_read', 'taskboard_add', 'taskboard_update', 'taskboard_project', 'taskboard_procedure', 'taskboard_memo', 'taskboard_attach', 'taskboard_detach', 'taskboard_append'],
  noLocalTools: ['write', 'edit', 'apply_patch', 'str_replace_editor', 'bash', 'pwsh', 'run_code'],
  privateWrites: ['private_skill_create', 'private_skill_update', 'private_skill_remove', 'private_skill_reload'],
  taskCallable: ['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own', 'taskboard_step'],
  ownSchedules: ['own_schedule_create', 'own_schedule_list', 'own_schedule_view', 'own_schedule_edit'],
  stockSchedules: ['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit', 'schedule_update', 'schedule_delete'],
  shell: process.platform === 'win32' ? 'pwsh' : 'bash',
  nativeAsk: 'ask_user_question',
  timeout: 300_000,
})
const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 'p01:' + label + ':' + crypto.randomUUID()
const W = {}

before(async () => {
  W.h = await bootCore(undefined, { extension: P01.extension, overlay: P01.overlay })
  W.mainId = (await W.h.call('ensure')).id
  await W.h.call('turn', { sessionId: W.mainId, text: 'p01 main first turn' })
  W.mainFirst = (await W.h.call('p01Requests', { sessionId: W.mainId })).at(-1)
  assert.deepEqual(await W.h.call('s04Port', { kind: 'ok' }), { ok: true }, 'harness: the board stand-in port')
  W.marks = { a: marker('A-brief'), b: marker('B-brief'), aTurn: marker('A-resumed') }
  W.taskA = { taskId: 'p01-a-' + short(), brief: [{ type: 'text', text: 'Fishball task brief for A. Goal: ' + W.marks.a + '. Acceptance criteria: pass. Background: test.' }] }
  W.taskB = { taskId: 'p01-b-' + short(), brief: [{ type: 'text', text: 'Fishball task brief for B. Goal: ' + W.marks.b + '. Acceptance criteria: pass. Background: test.' }] }
  const createdA = await W.h.call('s04Create', { ...W.taskA })
  assert.equal(createdA.outcome.status, 'fulfilled', 'harness: create A: ' + JSON.stringify(createdA))
  W.aId = createdA.outcome.sessionId
  assert.equal((await W.h.call('s04FirstTurn', { sessionId: W.aId })).ended, true, 'harness: A brief turn ended')
  W.aFirst = (await W.h.call('p01Requests', { sessionId: W.aId }))[0]
  const createdB = await W.h.call('s04Create', { ...W.taskB })
  assert.equal(createdB.outcome.status, 'fulfilled', 'harness: create B: ' + JSON.stringify(createdB))
  W.bId = createdB.outcome.sessionId
  assert.equal((await W.h.call('s04FirstTurn', { sessionId: W.bId })).ended, true, 'harness: B brief turn ended')
  W.bFirst = (await W.h.call('p01Requests', { sessionId: W.bId }))[0]
  assert.notEqual(W.bFirst, undefined, 'harness: B first request captured')
  const fromA = await W.h.call('p01RequestCount')
  const turnA = await W.h.call('s04Turn', { sessionId: W.aId, text: 'Owner follow-up: ' + W.marks.aTurn })
  assert.equal(turnA.idle, true, 'harness: A resumed turn ended')
  W.aResumed = await W.h.call('p01Requests', { sessionId: W.aId, from: fromA })
  assert.ok(W.aResumed.length > 0, 'harness: A resumed request captured')
  await W.h.call('turn', { sessionId: W.mainId, text: 'p01 main after tasks' })
  W.mainResumed = (await W.h.call('p01Requests', { sessionId: W.mainId })).at(-1)
})
after(() => W.h?.stop())

const mainTools = () => toolsByName(W.mainFirst)
const taskTools = () => toolsByName(W.aFirst)

test('P01-1 main request: hands off via taskboard_add (goal, criteria, background, status), manages board and private skills, keeps native ask_user_question, and never gets write/command work or obsolete guidance', { timeout: P01.timeout }, () => {
  const system = systemText(W.mainFirst)
  const all = requestText(W.mainFirst)
  const tools = mainTools()
  assert.match(system, /\btaskboard_add\b/, 'main system names taskboard_add')
  for (const part of ['goal', 'criteria', 'background', 'status']) assert.match(system, new RegExp(part, 'i'), 'main system states the task brief field ' + part)
  for (const name of ['taskboard_read', 'taskboard_update', 'taskboard_project', 'taskboard_memo']) assert.match(system, new RegExp('\\b' + name + '\\b'), 'main system names board management tool ' + name)
  assert.match(system, /private[_ ]skills?/i, 'main system names private skills')
  // PS1-WORKER C6 (2026-12-22): main hands work to the task's own session, which a new work task gets automatically.
  assert.match(system, /new work task gets its own task session at once/i, 'main system says a new work task gets its session')
  assert.match(system, /start one with taskboard_task for a task that has none before any engineering work begins, and again when its start failed/i, 'main system starts only a missing or failed one')
  assert.match(system, /taskSessions/i, 'main system names the taskSessions setting')
  assert.match(system, /\bstart no work sessions\b/i, 'main system says main starts no work sessions')
  assert.doesNotMatch(system, /Each task gets its own Fishball task session/i, 'main system no longer promises a task session for every task by default')
  assert.doesNotMatch(system, /Every task gets its own task session/i, 'main system never offers automatic task sessions by default')
  assert.match(system, /wake its owning Project session/i, 'main system states manager-level facts wake the owning Project session')
  assert.match(system, /never you/i, 'main system states non-Default Project facts never wake main')
  assert.ok(Object.hasOwn(tools, P01.nativeAsk), 'main declares native ask_user_question: ' + Object.keys(tools))
  assert.ok(Object.hasOwn(tools, 'ask_user') && Object.hasOwn(tools, 'ask_user_withdraw'), 'main keeps Fishball card tools')
  assert.match(system, /ask_user_question/, 'main system names native ask_user_question alongside Fishball cards')
  assert.match(system, /ask_user(?: card)?|Fishball ask_user card/i, 'main system names Fishball cards too')
  assert.doesNotMatch(system, /only (?:channel|way) to (?:ask|question)|ask_user cards? (?:are|is) your only|no native (?:question|ask)/i, 'main does not claim cards are its only way to ask')
  for (const name of P01.noLocalTools) assert.equal(Object.hasOwn(tools, name), false, 'main declares local write/command tool ' + name)
  assert.deepEqual(Object.keys(tools).filter((name) => name.startsWith('terminal_')), [], 'main declares no terminal tools')
  assert.match(system, /(?:do not|never)[^.\n]{0,200}(?:write scripts|edit files|run local commands)|no local file-writing or command-execution tools/i, 'main is told it has no local write/command work tools')
  assert.doesNotMatch(system, /write to create files|command tool provided by your preset|run checks in the foreground|for your own checks/i, 'main is never offered task write/command checks')
  assert.doesNotMatch(system, /\b(?:bash|pwsh|run_code)\b/i, 'main system never names shell or PTC tools')
  assertManagedSessionsWording(system, 'main system')
  assertNoForbiddenGuidance(all, 'main request')
})

test('P01-2 task request: Fishball task-role section with own-card/work-session/private-read-only/submit/block/watch/write+command guidance, no self-approve or drop option, no native ask tool, no main persona or main-only tools', { timeout: P01.timeout }, () => {
  const system = systemText(W.aFirst)
  const all = requestText(W.aFirst)
  const tools = taskTools()
  assert.match(system, /You are a Fishball task session/i, 'task role section identifies the Fishball task role')
  assert.match(system, /engineering lead of exactly one task\b/i, 'task role leads exactly one task')
  assert.match(system, /\btaskboard_ask_project\b/, 'task system names its Project manager as the address for business decisions')
  assert.doesNotMatch(system, /You are Fishball, the user|Coordinate only/i, 'task role is not main persona')
  assert.doesNotMatch(system, /\bcoding agent\b/i, 'task role is not the generic coding deployment persona')
  for (const name of P01.taskCallable) assert.match(system, new RegExp('\\b' + name + '\\b'), 'task system names own-card operation ' + name)
  assert.match(system, /only (?:the )?work sessions bound to this task|manage only (?:the )?work sessions/i, 'task manages only its own work sessions')
  for (const name of ['session_start', 'session_message', 'session_redirect', 'session_read', 'session_stop', 'session_release']) assert.match(system, new RegExp('\\b' + name + '\\b'), 'task system names its work-session tool ' + name)
  assert.match(system, /taskboard_read_own/, 'task reads only its own card')
  assert.match(system, /private_skill_list[^\n]*private_skill_read|private_skill_list and private_skill_read/i, 'task lists and reads private skills')
  assert.match(system, /read-only|cannot (?:create|change|update|remove|reload)/i, 'task private skills are read-only')
  assert.match(system, /private skill|private_skill/i, 'task prompt discusses private skills')
  assert.match(system, /own_schedule_create[^\n]*own_schedule_list|own_schedule_create, own_schedule_list/i, 'task prompt names its own schedule tools')
  assert.match(system, /schedules this session created|only schedules (?:this|its) session created/i, 'task prompt limits schedules to its own created ones')
  assert.match(system, /ask_user[^\n]*card|Fishball ask_user card/i, 'task asks the owner only with Fishball cards')
  assert.match(system, /no native (?:question|ask)|only (?:way|channel) to ask/i, 'task says it has no native question tool')
  assertOnlyNegatedMention(system, 'ask_user_question', 'task system')
  assert.match(system, /write to create|\bwrite\b[^\n]{0,80}(?:task folder|own checks|files)/i, 'task prompt names its native write tool for its own checks')
  assert.match(system, /(?:bash|pwsh)|command tool/i, 'task prompt names its command tool for its own checks')
  assert.match(system, /own (?:external[- ]state )?checks|check the external state yourself/i, 'task prompt scopes write/command use to its own checks')
  assert.equal(hasProtectedStatement(system, /approv/i), true, 'task prompt says it cannot approve itself / only the owner approves')
  assert.equal(hasProtectedStatement(system, /\b(?:drop|give up|discard|abandon)\b/i), true, 'task prompt says it cannot drop or give up its task')
  assertNoDropOrSelfApproveOffer(all, 'task complete request')
  assert.match(system, /reason[^\n]{0,160}(?:condition|clear)|condition that (?:clears|clears it|lets you continue)/i, 'stopping states the blocking reason and the clearing condition')
  assert.match(system, /taskboard_block_own[^\n]{0,200}userFeedback|userFeedback[^\n]{0,120}taskboard_block_own/i, 'owner decision links ask_user card to taskboard_block_own userFeedback')
  assert.match(system, /cardId[^\n]{0,80}questionId|questionId[^\n]{0,80}cardId/i, 'owner decision names the card and question')
  assert.match(system, /wait[^.\n]{0,80}(?:without polling|no (?:timer|polling)|polling)/i, 'task waits after the linked block')
  // docs/design/simple-watch: the check runs in a session of its own; the task sets the watch, ends its turn and goes on after a find.
  const watchLine = system.split('\n').find((line) => line.includes('taskboard_watch_own {taskId, watch: {prompt, everyMinutes}}'))
  assert.ok(watchLine, 'task prompt says how it sets a watch on what it waits for')
  for (const says of [/end the turn/i, /a new session that knows only that prompt looks for you/i, /not reminded of the task/i, /found something it stops[^\n]*you go on/i, /arm it again with \{taskId, hook\}/]) assert.match(watchLine, says)
  for (const name of ['ask_user', 'ask_user_withdraw']) assert.ok(Object.hasOwn(tools, name), 'task declares Fishball card tool ' + name)
  assert.equal(Object.hasOwn(tools, P01.nativeAsk), false, 'task declares no native ask_user_question')
  for (const name of ['message_user', 'consultant_ask', ...P01.privateWrites, 'edit', 'apply_patch', 'run_code', ...P01.stockSchedules]) assert.equal(Object.hasOwn(tools, name), false, 'task declares forbidden/main-only tool ' + name)
  assert.ok(Object.hasOwn(tools, 'write'), 'task declares native write for its own checks')
  assert.ok(Object.hasOwn(tools, P01.shell), 'task declares its native command tool ' + P01.shell)
  for (const name of ['read', 'read_image']) assert.ok(Object.hasOwn(tools, name), 'task keeps native file read tool ' + name)
  assertNoMainOnlyTools(all, 'task complete request')
  assertNoForbiddenGuidance(all, 'task request')
  assert.ok(Object.hasOwn(tools, 'private_skill_list') && Object.hasOwn(tools, 'private_skill_read'), 'task declares private_skill_list/read')
})

test('P01-3 initial vs resumed requests keep each role: no opposite role section, no obsolete guidance, and A never sees task B marker or id', { timeout: P01.timeout }, () => {
  for (const [label, request] of [['main initial', W.mainFirst], ['main resumed', W.mainResumed], ['task initial', W.aFirst], ['task resumed', W.aResumed.at(-1)]]) {
    assert.ok(request, label + ': request captured')
    assertNoForbiddenGuidance(requestText(request), label)
  }
  const mainResumedSystem = systemText(W.mainResumed)
  assert.match(mainResumedSystem, /You are Fishball, the user|Coordinate only/i, 'resumed main keeps main persona')
  assert.doesNotMatch(mainResumedSystem, /You are a Fishball task session/i, 'resumed main has no task role section')
  assert.match(mainResumedSystem, /\btaskboard_add\b/, 'resumed main keeps taskboard_add handoff guidance')
  assert.equal(Object.hasOwn(toolsByName(W.mainResumed), P01.nativeAsk), true, 'resumed main keeps native ask_user_question')
  for (const name of P01.noLocalTools) assert.equal(Object.hasOwn(toolsByName(W.mainResumed), name), false, 'resumed main declares no ' + name)
  for (const request of W.aResumed) {
    const system = systemText(request)
    const all = requestText(request)
    assert.match(system, /You are a Fishball task session/i, 'resumed task keeps task role section')
    assert.doesNotMatch(system, /You are Fishball, the user|Coordinate only/i, 'resumed task has no main persona')
    for (const name of ['taskboard_read_own', 'taskboard_submit_own', 'taskboard_block_own', 'taskboard_watch_own']) assert.match(system, new RegExp('\\b' + name + '\\b'), 'resumed task keeps ' + name)
    assert.equal(Object.hasOwn(toolsByName(request), P01.nativeAsk), false, 'resumed task keeps no native ask tool')
    assertNoMainOnlyTools(all, 'resumed task complete request')
    assertNoDropOrSelfApproveOffer(all, 'resumed task complete request')
    assert.equal(all.includes(W.marks.b), false, 'resumed task A request contains foreign task B brief marker')
    assert.equal(all.includes(W.taskB.taskId), false, 'resumed task A request contains foreign task B id')
  }
  const bText = requestText(W.bFirst)
  assert.equal(bText.includes(W.marks.a), false, 'task B initial request contains task A brief marker')
  assert.equal(bText.includes(W.taskA.taskId), false, 'task B initial request contains task A id')
  assert.match(systemText(W.bFirst), /You are a Fishball task session/i, 'task B initial request has task role section')
})

test('P01-4 role-specific tool descriptions: ask_user/ask_user_withdraw match task capabilities, private skills split main-write/task-read, own_schedule_* keep both roles creator-only with no stock tools or PTC', { timeout: P01.timeout }, () => {
  const mainToolsMap = mainTools()
  const taskToolsMap = taskTools()
  const mainSystem = systemText(W.mainFirst)
  const taskSystem = systemText(W.aFirst)

  // ask_user / ask_user_withdraw descriptions
  const mainAsk = mainToolsMap.ask_user.description
  const taskAsk = taskToolsMap.ask_user.description
  assert.notEqual(taskAsk, mainAsk, 'task ask_user description is role-specific, not main\'s')
  assert.match(taskAsk, /task session|this task/i, 'task ask_user description names the task session')
  assert.match(taskAsk, /only way to ask|no native (?:question|ask)|no native question tool/i, 'task ask_user description says cards are its only way to ask')
  assert.doesNotMatch(taskAsk, /\bmessage_user\b|\bconsultant_ask\b|embed-ui__notify/i, 'task ask_user description promises main-only channels')
  assert.equal(/ask_user_question/i.test(taskAsk), false, 'task ask_user description refers to native ask_user_question it cannot call')
  assert.match(taskAsk, /answer[^\n]{0,160}(?:this task session|task session|to you)/i, 'task ask_user description returns answers to the task session')
  const mainAskWithdraw = mainToolsMap.ask_user_withdraw.description
  const taskAskWithdraw = taskToolsMap.ask_user_withdraw.description
  assert.match(taskAskWithdraw, /withdraw pending questions[^\n]*own ask_user cards|own ask_user cards/i, 'task ask_user_withdraw description describes withdrawing its own cards')
  assert.doesNotMatch(taskAskWithdraw, /\bask_user_question\b|\bmessage_user\b|\buserApproval\b|\bconsultant_ask\b/i, 'task ask_user_withdraw description promises main-only behaviour')
  assert.doesNotMatch(taskAskWithdraw, /approve|answers? (?:arrive|wake)|notify/i, 'task ask_user_withdraw description promises approval/answer wakes')
  assert.ok(mainAsk.length > 0 && mainAskWithdraw.length > 0, 'main ask tools keep descriptions')

  // private skills: main mutates/reloads, task lists/reads only
  for (const name of ['private_skill_list', 'private_skill_read', 'private_skill_create', 'private_skill_update', 'private_skill_remove', 'private_skill_reload']) {
    assert.ok(Object.hasOwn(mainToolsMap, name), 'main declares ' + name)
  }
  for (const name of P01.privateWrites) {
    assert.equal(Object.hasOwn(taskToolsMap, name), false, 'task does not declare ' + name)
    assert.equal(new RegExp('\\b' + name + '\\b').test(requestText(W.aFirst)), false, 'task request does not name main private-skill write tool ' + name)
  }
  assert.match(mainSystem, /private[_ ]skills?[^\n]*(?:create|update|remove|reload)|(?:create|update|remove|reload)[^\n]*private_skill_/i, 'main prompt says main can create/update/remove/reload private skills')
  assert.match(mainToolsMap.private_skill_list.description, /task sessions can only list and read/i, 'main private_skill_list description tells the task split')
  assert.match(mainToolsMap.private_skill_create.description + ' ' + mainToolsMap.private_skill_update.description, /save|replace|SKILL/i, 'main private skill write descriptions describe mutation')
  assert.match(mainToolsMap.private_skill_reload.description, /refresh|reload|catalog/i, 'main private_skill_reload description describes reload')
  assert.match(taskToolsMap.private_skill_list.description, /list and read|cannot change|read.only/i, 'task private_skill_list description is read-only')
  assert.match(taskToolsMap.private_skill_read.description, /read.only|read one/i, 'task private_skill_read description is read-only')
  assert.doesNotMatch(taskToolsMap.private_skill_list.description + ' ' + taskToolsMap.private_skill_read.description, /\b(?:create|update|remove|reload)\b(?!\s+them|\s+or)[^\n]{0,40}\b(?:skill|them)\b/i, 'task private skill descriptions do not offer writes')
  assert.match(taskSystem, /cannot (?:create|change|update|remove|reload)|read-only for you/i, 'task prompt says private skills are read-only')

  // own_schedule_*: both roles manage only schedules their own session created; no stock schedule tools/PTC
  for (const [role, toolsMap, system] of [['main', mainToolsMap, mainSystem], ['task', taskToolsMap, taskSystem]]) {
    for (const name of P01.ownSchedules) {
      assert.ok(Object.hasOwn(toolsMap, name), role + ' declares ' + name)
      const description = toolsMap[name].description
      assert.match(description, /(?:this session created|schedules this session created|this same session|no other or new session|other sessions are never shown|this session)/i, role + ' ' + name + ' says only schedules created by this session: ' + description)
    }
    assert.match(system, /own_schedule_create[^\n]*own_schedule_list|own_schedule_create, own_schedule_list/i, role + ' prompt names own_schedule_* tools')
    assert.match(system, /only schedules (?:this|their own|its own)?\s*session created|schedules this session created/i, role + ' prompt limits schedules to its own created ones')
    for (const name of P01.stockSchedules) {
      assert.equal(Object.hasOwn(toolsMap, name), false, role + ' declares no stock ' + name)
      assert.equal(new RegExp('\\b' + name + '\\b').test(requestText(role === 'main' ? W.mainFirst : W.aFirst)), false, role + ' request does not name stock ' + name)
    }
    assert.doesNotMatch(system, /\brun_code\b|\bptc\b|programmatic tool call/i, role + ' prompt has no PTC/run_code guidance')
  }
})
