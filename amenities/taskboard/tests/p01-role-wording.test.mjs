/**
 * P01 main-facing board guide, dynamic contexts, tool descriptions and wakes (fishball-taskboard system
 * world, real DSH + this package + fake core). Written from P01's requirements only.
 *
 * Rows:
 * - main's guide says to create/hand off tasks via taskboard_add (goal, criteria, background, status),
 *   manage the board, and never offers main a re-arm of a watching task: only the task's own Session
 *   arms/re-arms it with taskboard_watch_own; main's remaining wake options are main-callable.
 * - main's taskboard_add tool and description carry goal/criteria/background/status; management tools
 *   describe that main cannot arm/re-arm; task Sessions see only task-role tasks descriptions with
 *   task-callable operations, never main-only tools or self-approve/drop offers.
 * - guides, contexts, tool descriptions, wakes and requests carry no PTC/run_code/heartbeat_focus or
 *   old Fishball reminder guidance; a task Session carries no board guide/context and no foreign task B
 *   marker/id anywhere in sections, contexts, requests, descriptions or lane text.
 * - P01-3 remount/resume: a real DSH restart over the same home reassembles the guide, contexts and tool
 *   descriptions with the same board facts (armed watch, memo) and the same role wording.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { WORK_BRIEF } from './work-brief.mjs'
import { FAKE_CORE, FIXTURE, KIND, STATUS, SUBJECT, TOOL, TOOLS, WAIT, unique } from './system/constants.mjs'
import { Taskboard, json, sharedWorld, worldOptions } from './system/world.mjs'

const P01 = Object.freeze({
  mainOnlyTools: Object.freeze([TOOL.read, TOOL.add, TOOL.update, TOOL.memo, TOOL.attach, TOOL.detach, TOOL.project, TOOL.projectMessage, TOOL.procedure, TOOL.append, TOOL.task]),
  ownTools: Object.freeze(['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own', 'taskboard_ask_project', 'taskboard_give_up_own', TOOL.step]),
  taskCallable: Object.freeze(['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own', 'taskboard_ask_project', 'taskboard_give_up_own', 'taskboard_step', 'session_start', 'session_message', 'session_read', 'session_stop', 'session_redirect', 'session_release', 'ask_user', 'ask_user_withdraw']),
  guide: 'fishball-taskboard',
  liveContext: 'fishball-taskboard:current-status',
  memoContext: 'fishball-taskboard:memos',
  option: /^\s*[A-Z]\. /,
  forbidden: Object.freeze([/\brun_code\b/i, /\bptc\b|programmatic tool call/i, /\bheartbeat_focus\b|heartbeat focus/i, /\bschedule_(?:create|list|view|edit|update|delete)\b/, /\bset reminders\b|\breminders?\.json\b/i]),
})
const optionLines = (text) => String(text).split('\n').filter((line) => P01.option.test(line))
function assertNoForbidden(text, where) {
  for (const pattern of P01.forbidden) assert.equal(pattern.test(text), false, where + ': obsolete guidance ' + pattern + ': ' + String(text).slice(0, 2000))
}
function assertTaskFacing(text, where) {
  for (const name of P01.mainOnlyTools) assert.equal(new RegExp('\\b' + name + '\\b').test(text), false, where + ': main-only tool ' + name + ' in task-facing text: ' + text)
  for (const line of optionLines(text)) {
    assert.equal(/\b(?:drop|dropped|abandon|give up)\b/i.test(line), false, where + ': drop option offered to task: ' + line)
    assert.equal(/\b(?:approve|accept)\b/i.test(line) && !/(?:only (?:the )?owner|owner|cannot|never)/i.test(line), false, where + ': self-approve option offered: ' + line)
  }
  const named = [...String(text).matchAll(/\btaskboard_[a-z_]+/g)].map((m) => m[0])
  for (const name of named) assert.ok(P01.taskCallable.includes(name), where + ': non-task-callable board operation ' + name + ': ' + text)
  assertNoForbidden(text, where)
}
const world = sharedWorld('tb-p01-role', { env: { [FAKE_CORE.taskRolesEnv]: '1' } })

caseTest('P01-TB-SYS-ROLES', 'main guide, contexts, descriptions and wakes are role-correct; task A sees only own-task wording and no foreign B marker', 'main declares board management tools with taskboard_add fields; the guide tells main to hand off via taskboard_add and that only the task Session arms/re-arms a watch; contexts and the actual request carry board facts; main wake offers no re-arm; task A scope has only own tools, no board guide/context and zero B marker', { timeout: WAIT.testMs * 2 }, async () => {
  const tb = await world()
  const main = tb.manager
  const markWatch = 'p01watchmark-' + unique()
  const markMemo = 'p01memomark-' + unique()
  const markB = 'p01foreignB-' + unique()
  const watching = (await tb.watchTask({ title: 'watching ' + markWatch })).id
  await tb.ok(TOOL.memo, { text: markMemo })
  const a = await tb.addOne(FIXTURE.title('p01 A'))
  const sessA = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId: sessA, taskId: a })
  assert.equal(bound?.ok, true, 'precondition: A bound to its task Session: ' + json(bound))
  const b = await tb.addOne(markB + ' B title', { goal: markB + ' goal', criteria: markB + ' criteria', background: markB + ' background', note: markB + ' note' })
  await tb.quiet()

  // Main guide and contexts.
  const sections = await tb.call('promptSections', { sessionId: main })
  const guideSection = sections.find((section) => section.name === P01.guide)
  assert.ok(guideSection, 'main has the taskboard guide section: ' + json(sections.map((s) => s.name)))
  const guide = guideSection.text
  assert.match(guide, /\btaskboard_add\b/, 'guide tells main to create tasks with taskboard_add')
  for (const part of ['goal', 'criteria', 'background', 'status']) assert.match(guide, new RegExp(part, 'i'), 'guide names brief/status part ' + part)
  for (const name of [TOOL.read, TOOL.add, TOOL.project, TOOL.step, TOOL.attach]) assert.match(guide, new RegExp('\\b' + name + '\\b'), 'guide names board management tool ' + name)
  assert.match(guide, /own task session[^\n]{0,160}arms?|its own task session arms/i, 'guide says only the task\'s own Session arms/re-arms its watch')
  assert.match(guide, /taskboard_watch_own/, 'guide names taskboard_watch_own for the task Session')
  assert.match(guide, /cannot arm or re-?arm|task-not-owned/i, 'guide says main cannot arm/re-arm a watching task')
  assert.equal(/Reacted, keep watching|watch\s*\{\s*hookId|status\s+"watching"\s+with\s+watch/i.test(guide), false, 'guide offers main the retired re-arm actions: ' + guide)
  assertNoForbidden(guide, 'main guide')
  assert.doesNotMatch(guide, /\b(?:bash|pwsh)\b|write (?:a )?script|run (?:a )?(?:local )?command/i, 'guide never gives main shell/write task work')

  const contexts = await tb.call('promptContexts', { sessionId: main })
  const boardContexts = contexts.filter((c) => c.name.startsWith('fishball-taskboard'))
  assert.ok(boardContexts.length > 0, 'main has taskboard contexts: ' + json(contexts.map((c) => c.name)))
  const contextText = boardContexts.map((c) => c.text).join('\n')
  assert.ok(contextText.includes(markWatch), 'live context carries the armed watching task: ' + contextText)
  assertNoForbidden(contextText, 'main contexts')

  // Actual main model request: guide, contexts and tool descriptions in the request.
  const requests = await tb.call('turn', { sessionId: main, text: 'p01 main request' })
  await tb.quiet()
  assert.ok(requests.length > 0, 'a main model request was made')
  const requestAll = requests.map((r) => r.system + '\n' + r.texts).join('\n')
  assert.ok(requestAll.includes('taskboard_add'), 'main request carries the board guide/handoff instruction')
  assert.ok(requestAll.includes(markWatch), 'main request carries the board dynamic contexts')
  assertNoForbidden(requestAll, 'main request')

  // Main tool descriptions and taskboard_add schema fields.
  const addDescription = await tb.call('toolDescription', { sessionId: main, name: TOOL.add })
  for (const part of ['goal', 'acceptance criteria', 'background', 'status']) assert.match(String(addDescription), new RegExp(part, 'i'), 'taskboard_add description names ' + part)
  const addParams = await tb.call('toolParameters', { sessionId: main, name: TOOL.add })
  const addSchema = json(addParams)
  for (const field of ['title', 'goal', 'criteria', 'background', 'status']) {
    assert.ok(addSchema.includes(field), 'taskboard_add schema names field ' + field + ': ' + addSchema)
  }
  // TB2a: main has no taskboard_write_watch_hook; the guide above carries the cannot-arm rule and its update description offers no re-arm.
  {
    const description = await tb.call('toolDescription', { sessionId: main, name: TOOL.update })
    assert.equal(/Reacted, keep watching|watch\s*\{\s*hookId|taskboard_write_watch_hook/i.test(String(description)), false, 'taskboard_update description offers main a re-arm')
    assert.equal(await tb.call('toolDescription', { sessionId: main, name: TOOL.writeWatchHook }), null, 'main no longer has taskboard_write_watch_hook')
    assert.ok(String(await tb.call('toolDescription', { sessionId: main, name: TOOL.projectMessage })).length > 0, 'main has taskboard_project_message')
  }
  for (const name of P01.mainOnlyTools) assert.ok(String(await tb.call('toolDescription', { sessionId: main, name })).length > 0, 'main has ' + name)
  for (const name of P01.ownTools.filter((n) => n !== TOOL.step)) assert.equal(await tb.call('toolDescription', { sessionId: main, name }), null, 'main does not have task tool ' + name)

  // Task A scope: only task-role tools, descriptions and no board context.
  for (const name of P01.ownTools) {
    const description = await tb.call('toolDescription', { sessionId: sessA, name })
    assert.ok(description, 'task A has task tool ' + name)
    assertTaskFacing(description, 'task A tool ' + name)
    assert.equal(description.includes(markB), false, 'task A tool ' + name + ' carries B marker')
  }
  for (const name of P01.mainOnlyTools) {
    const description = await tb.call('toolDescription', { sessionId: sessA, name })
    assert.equal(description, null, 'task A does not have main tool ' + name)
  }
  const visible = await tb.call('visibleTools', { sessionId: sessA, names: TOOLS })
  for (const name of TOOLS) {
    if (name === TOOL.step) continue
    assert.equal(visible[name], false, 'task A scope must not resolve main taskboard tool ' + name)
  }
  const [sectionsA, contextsA] = [await tb.call('promptSections', { sessionId: sessA }), await tb.call('promptContexts', { sessionId: sessA })]
  assert.deepEqual([...sectionsA, ...contextsA].filter((x) => String(x.name).startsWith('fishball-taskboard')).map((x) => x.name), [], 'task A has no board guide or context')
  assert.equal(json([sectionsA, contextsA]).includes(markB), false, 'task A sections/contexts carry foreign B marker')
  const reqA = await tb.call('turn', { sessionId: sessA, text: 'p01 task A turn' })
  assert.equal(json(reqA).includes(markB), false, 'task A model request carries foreign B marker or id')
  const laneA = await tb.call('coreTaskLane', { taskId: a })
  const laneText = laneA.map((r) => r.text).join('\n')
  assert.ok(laneText.length > 0, 'task A lane has its own follow-up text')
  assertTaskFacing(laneText, 'task A lane text')
  assert.equal(laneText.includes(markB), false, 'task A lane text carries foreign B marker')
  assert.equal(JSON.stringify(await tb.task(b)).includes(markB), true, 'precondition: B card holds the marker')

  // Main wake for an unarmed watching task with no own Session: main's remaining options, never a re-arm.
  const w = await tb.seedLegacyWatching({ ...WORK_BRIEF, title: FIXTURE.title('p01 W unarmed') })
  await tb.call('coreTargetsNotify')
  await tb.quiet()
  const wake = (await tb.wakes()).findLast((n) => String(n.text).includes(w))
  assert.ok(wake, 'main receives the unarmed watching task wake: ' + json((await tb.wakes()).map((n) => n.text)))
  const text = String(wake.text)
  const opts = optionLines(text)
  assert.ok(opts.length > 0, 'main wake offers its remaining options: ' + text)
  for (const line of opts) assert.equal(/re-?arm|taskboard_watch_own|taskboard_write_watch_hook|keep watching|watch\s*\{/i.test(line), false, 'main wake option offers main a re-arm: ' + line)
  assert.equal(/\btaskboard_watch_own\b|\btaskboard_read_own\b|\btaskboard_submit_own\b|\btaskboard_block_own\b/.test(text), false, 'main wake mentions task-only tools: ' + text)
  assertNoForbidden(text, 'main wake')
})

// P01-3 remount/resume: two boots over the same home, board facts persisted.
const factsPromise = scenario('tb-p01-remount', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.taskRolesEnv]: '1' } })))
    await tb.startManager()
    f.manager = tb.manager
    f.watchMark = 'p01remountwatch-' + unique()
    f.memoMark = 'p01remountmemo-' + unique()
    await tb.watchTask({ title: 'watching ' + f.watchMark })
    await tb.ok(TOOL.memo, { text: f.memoMark })
    await tb.quiet()
    const sections = await tb.call('promptSections', { sessionId: f.manager })
    const contexts = await tb.call('promptContexts', { sessionId: f.manager })
    f.initial = {
      guide: sections.find((s) => s.name === P01.guide)?.text ?? null,
      contextText: contexts.filter((c) => String(c.name).startsWith('fishball-taskboard')).map((c) => c.text).join('\n'),
      addDescription: await tb.call('toolDescription', { sessionId: f.manager, name: TOOL.add }),
      updateDescription: await tb.call('toolDescription', { sessionId: f.manager, name: TOOL.update }),
      watchDescription: await tb.call('toolDescription', { sessionId: f.manager, name: 'taskboard_watch_own' }),
    }
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.taskRolesEnv]: '1', [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    await tb.quiet()
    const sections = await tb.call('promptSections', { sessionId: f.manager })
    const contexts = await tb.call('promptContexts', { sessionId: f.manager })
    f.resumed = {
      guide: sections.find((s) => s.name === P01.guide)?.text ?? null,
      contextText: contexts.filter((c) => String(c.name).startsWith('fishball-taskboard')).map((c) => c.text).join('\n'),
      addDescription: await tb.call('toolDescription', { sessionId: f.manager, name: TOOL.add }),
      updateDescription: await tb.call('toolDescription', { sessionId: f.manager, name: TOOL.update }),
      watchDescription: await tb.call('toolDescription', { sessionId: f.manager, name: 'taskboard_watch_own' }),
    }
  },
], worldOptions({ env: { [FAKE_CORE.taskRolesEnv]: '1' } }))

test('P01-TB-REMOUNT initial and restarted main requests keep the same role-correct guide, board facts and tool descriptions', { timeout: WAIT.testMs * 4 }, async () => {
  const f = await factsPromise()
  assert.ifError(f.error)
  assert.ok(f.initial.guide && f.resumed.guide, 'guide assembled in both boots')
  assert.equal(f.resumed.guide, f.initial.guide, 'restart keeps the same main guide wording')
  for (const [label, state] of [['initial', f.initial], ['resumed', f.resumed]]) {
    const guide = state.guide
    assert.match(guide, /\btaskboard_add\b/, label + ' guide names taskboard_add')
    assert.match(guide, /taskboard_watch_own/, label + ' guide names the task Session\'s own arm operation')
    assert.match(guide, /cannot arm or re-?arm|task-not-owned/i, label + ' guide says main cannot arm/re-arm')
    assert.equal(/Reacted, keep watching|watch\s*\{\s*hookId/i.test(guide), false, label + ' guide offers main re-arm')
    assert.ok(state.contextText.includes(f.watchMark), label + ' contexts carry the armed watch after remount: ' + state.contextText)
    assert.equal(state.watchDescription, null, label + ' main still has no taskboard_watch_own')
    assert.match(String(state.addDescription), /goal/i, label + ' taskboard_add description keeps goal')
    assert.equal(/Reacted, keep watching|watch\s*\{\s*hookId|taskboard_write_watch_hook/i.test(String(state.updateDescription)), false, label + ' update description offers main no re-arm')
    assertNoForbidden([guide, state.contextText, state.addDescription, state.updateDescription].join('\n'), label + ' assembled prompt')
  }
})
