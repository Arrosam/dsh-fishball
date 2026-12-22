/**
 * P01 task-facing board wording, taskboard package level (lane world: the real board row over a fake
 * core with task Sessions, lanes and task scopes, no DSH). Written from P01's requirements only.
 *
 * Rows:
 * - follow-up for an unattended task with its own Session: own-card/task-callable operations only
 *   (taskboard_submit_own, taskboard_block_own, taskboard_read_own, session_start, ask_user), never
 *   main-only tools (taskboard_update, taskboard_add, taskboard_write_watch_hook, taskboard_read ...)
 *   and never an option to drop/approve itself.
 * - send-back fact to the task: taskboard_submit_own and the owner's reason; no main-only tool/drop.
 * - owner-stop notice: task-callable advice (ask_user / block), no main-only tool/drop.
 * - fired watch notice: check external state itself and re-arm with taskboard_watch_own (or report
 *   with taskboard_report_own), never main-only arm/update/drop wording.
 * - remounted/restarted row: task tool descriptions and lane records stay task-role wording, no main-only
 *   tools or drop/self-approve promises; foreign task B marker never appears in A's rendered text.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { laneWorld, settle } from './task-lane/world.mjs'
import { STATUS, json } from './v4-support.mjs'
import { TOOL } from './system/constants.mjs'

const P01 = Object.freeze({
  mainOnly: Object.freeze(['taskboard_read', 'taskboard_add', 'taskboard_update', 'taskboard_project', 'taskboard_procedure', 'taskboard_memo', 'taskboard_attach', 'taskboard_detach', 'taskboard_write_watch_hook', 'taskboard_append']),
  taskTools: Object.freeze(['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own', 'taskboard_ask_project', 'taskboard_give_up_own', 'taskboard_step']),
  taskWord: 'fbtestP01taskmark',
  option: /^\s*[A-Z]\. /,
  forbidden: Object.freeze([/\brun_code\b/i, /\bptc\b|programmatic tool call/i, /\bheartbeat_focus\b/i, /\bset reminders\b/i]),
})
const optionLines = (text) => String(text).split('\n').filter((line) => P01.option.test(line))
function assertTaskWording(text, where, required = []) {
  assert.ok(String(text).trim().length > 0, where + ': rendered text is non-empty')
  for (const name of P01.mainOnly) assert.equal(new RegExp('\\b' + name + '\\b').test(text), false, where + ': main-only tool ' + name + ' offered to task: ' + text)
  assert.equal(/\bstatus\s*[:=]?\s*["']?dropped\b|\bchoose\s+["']?dropped\b|\bno longer wanted\b[^\n]*dropped/i.test(text), false, where + ': offers dropping the task: ' + text)
  for (const line of optionLines(text)) {
    assert.equal(/\b(?:drop|dropped|abandon|give up|discard)\b/i.test(line), false, where + ': option offers dropping: ' + line)
    assert.equal(/\b(?:approve|accept)\b/i.test(line) && !/(?:only (?:the )?owner|owner|cannot|never)/i.test(line), false, where + ': option offers self-approval: ' + line)
    assert.equal(/\b(?:release|session_release)\b/i.test(line), false, where + ': option offers main-only release: ' + line)
  }
  for (const pattern of P01.forbidden) assert.equal(pattern.test(text), false, where + ': obsolete guidance ' + pattern + ': ' + text)
  for (const name of required) assert.ok(String(text).includes(name), where + ': task-callable operation ' + name + ' missing: ' + text)
  // Every taskboard_* tool named is task-callable; ask_user is the card channel; session_start/stop are work tools.
  const named = [...String(text).matchAll(/\btaskboard_[a-z_]+/g)].map((m) => m[0])
  for (const name of named) assert.ok(P01.taskTools.includes(name), where + ': names non-task-callable board tool ' + name + ': ' + text)
  const calls = [...String(text).matchAll(/\b(?:session_release|session_redirect|message_user|taskboard_project|taskboard_memo)\b/g)].map((m) => m[0])
  assert.deepEqual(calls, [], where + ': names main-only call ' + json(calls) + ': ' + text)
}
const newest = (w, id) => w.laneOf(id).at(-1)

test('P01-TB-LANE follow-up, send-back, owner-stop and fired-watch texts to a task use task-callable operations only and offer no main-only tool or drop option', { timeout: 60_000 }, async (t) => {
  const w = await laneWorld(t)

  // Follow-up: an in_progress task with its own Session and no work session attached.
  const a = await w.add('follow')
  const follow = newest(w, a)
  assert.equal(follow.wake, true, 'precondition: follow-up wake on A\'s lane')
  const followText = w.present(follow)
  assertTaskWording(followText, 'follow-up', ['taskboard_submit_own', 'taskboard_block_own', 'taskboard_read_own', 'session_start'])

  // Send back: owner returns A's awaiting_review card with an explicit reason.
  await w.ok(TOOL.update, { id: a, status: STATUS.awaitingReview, review: { whatToReview: 'check', howToVerify: 'verify' } })
  const review = (await w.card(a)).review
  const feedback = 'p01 owner reason ' + Date.now()
  const sent = await w.request('POST', '/api/fishball-taskboard/send-back', { taskId: a, reviewId: review.id, feedback })
  assert.equal(sent?.ok, true, 'precondition: Send back accepted: ' + json(sent))
  const sendBack = w.laneOf(a).findLast((r) => String(r.key).startsWith('owner:'))
  assert.ok(sendBack, 'precondition: send-back fact on A\'s lane: ' + json(w.laneOf(a).map((r) => r.key)))
  const sendText = w.present(sendBack)
  assertTaskWording(sendText, 'send-back', ['taskboard_submit_own'])
  assert.ok(sendText.includes(feedback), 'send-back quotes the owner\'s reason: ' + sendText)

  // Owner stop: the owner manually stops A's own Session turn.
  const b = await w.add('stop')
  await w.taskTurn(b, { outcome: 'stopped' })
  const stop = w.laneOf(b).findLast((r) => r.wake === false)
  assert.ok(stop, 'precondition: the non-waking owner-stop notice on B\'s lane: ' + json(w.laneOf(b).map((r) => [r.key, r.wake])))
  const stopText = w.present(stop)
  assert.match(stopText, /stop/i, 'owner-stop notice tells the task its turn was stopped: ' + stopText)
  assertTaskWording(stopText, 'owner-stop')
  assert.ok(/\bask_user\b|\btaskboard_block_own\b|\bsession_start\b/.test(stopText), 'owner-stop notice tells the task a task-callable next step: ' + stopText)

  // Fired watch: its own Session arms it with taskboard_watch_own; the fire notice reaches that Session.
  const watch = await w.add('watch', { kind: 'watching', status: STATUS.watching })
  const watchSession = w.core.sessionOf(watch)
  const armed = await w.tool('taskboard_watch_own', { taskId: watch, hook: { title: 'p01 probe watch', kind: 'timer', delayMs: 1000 } }, watchSession)
  assert.equal(armed?.ok, true, 'precondition: armed own watch: ' + json(armed))
  await w.advance(1000)
  await settle()
  const fire = w.laneOf(watch).findLast((r) => String(r.key).startsWith('watch:'))
  assert.ok(fire, 'precondition: fired-watch notice on own lane: ' + json(w.laneOf(watch).map((r) => r.key)))
  const fireText = w.present(fire)
  assertTaskWording(fireText, 'fired-watch', ['taskboard_watch_own'])
  assert.match(fireText, /external state|check/i, 'fired-watch notice says to check the external state: ' + fireText)
  assert.match(fireText, /re-?arm[^\n]*taskboard_watch_own|taskboard_watch_own[^\n]*re-?arm/i, 'fired-watch notice says to re-arm with taskboard_watch_own: ' + fireText)
})

test('P01-TB-LANE-REMOUNT task tool descriptions and rendered lane wording keep task-role wording across a board row restart/remount; foreign task B marker never reaches task A text', { timeout: 60_000 }, async (t) => {
  const w = await laneWorld(t)
  const markB = P01.taskWord + '-' + crypto.randomUUID()
  const a = await w.add('A')
  const b = await w.add('B', { title: P01.taskWord + ' B ' + markB, note: markB + ' note' })
  const sessA = w.core.sessionOf(a)
  const textOfOwnTool = (sessionId, name) => w.core.toolOf(sessionId, name)?.definition.description ?? ''
  const before = Object.fromEntries(P01.taskTools.map((name) => [name, textOfOwnTool(sessA, name)]))
  for (const name of P01.taskTools) {
    const description = before[name]
    assert.ok(description.length > 0, 'task scope declares ' + name)
    assertTaskWording(description, 'task tool ' + name)
    assert.equal(description.includes(markB), false, 'task A tool ' + name + ' carries B marker')
    const taskboardNames = [...description.matchAll(/\btaskboard_[a-z_]+/g)].map((m) => m[0])
    for (const named of taskboardNames) assert.ok(P01.taskTools.includes(named), 'task tool ' + name + ' names non-task-callable ' + named)
  }
  assert.equal(new RegExp('taskboard_submit_own|only the owner', 'i').test(before.taskboard_submit_own), true, 'taskboard_submit_own description says only the owner approves')
  assert.equal(/cannot (?:drop|approve)|cannot drop or approve/i.test(before.taskboard_block_own), true, 'taskboard_block_own forbids self-drop/self-approval')
  const laneTextA = w.laneOf(a).map((r) => w.present(r)).join('\n')
  assertTaskWording(laneTextA, 'task A lane before restart')
  assert.equal(laneTextA.includes(markB), false, 'task A lane text carries foreign task B marker')

  // Restart the row over the same store and then republish the core instance (remount).
  await w.restart()
  await w.reattach()
  for (const name of P01.taskTools) {
    const description = textOfOwnTool(sessA, name)
    assert.equal(description, before[name], 'remounted task tool ' + name + ' keeps task-role description')
    assertTaskWording(description, 'remounted task tool ' + name)
  }
  const afterRestart = w.laneOf(a).map((r) => w.present(r)).join('\n')
  assertTaskWording(afterRestart, 'task A lane after restart')
  assert.equal(afterRestart.includes(markB), false, 'task A lane text after restart carries foreign task B marker')
  const cardB = await w.card(b)
  assert.equal(cardB.title.includes(markB), true, 'precondition: B\'s foreign card exists')
})

test('P01-TB-GROUP-MAIN grouped main wake on two session-bound task owner notices keeps main-only head/tail and options', { timeout: 60_000 }, async (t) => {
  const w = await laneWorld(t)
  const presentBatch = (batch) => batch.flatMap((record) => w.core.view.present(record, batch)).map((part) => part.text).join('\n')
  // Two session-bound tasks approved by the owner: two information-only owner notices on main's lane.
  const c = await w.add('approve C')
  const d = await w.add('approve D')
  for (const id of [c, d]) {
    await w.ok(TOOL.update, { id, status: STATUS.awaitingReview, review: { whatToReview: 'check', howToVerify: 'verify' } })
    const task = await w.card(id)
    const r = await w.request('POST', '/api/fishball-taskboard/approve', { taskId: id, expectedVersion: task.version, reviewId: task.review.id })
    assert.equal(r?.ok, true, 'precondition: owner approves ' + id + ': ' + json(r))
  }
  const approvals = w.core.main.records.filter((record) => String(record.key).startsWith('owner:review:'))
  assert.equal(approvals.length, 2, 'two owner approval notices on main\'s lane: ' + json(w.core.main.records.map((r) => r.key)))
  const approvalTexts = approvals.map((record) => presentBatch([record]))
  const approvalText = presentBatch(approvals)
  assert.equal(approvalTexts.every((text) => /Review approved|approved|acceptance/i.test(text) && /information only/i.test(text)), true, 'each approval renders as a standalone completion fact: ' + json(approvalTexts))
  assert.match(approvalText, /approved|acceptance/i, 'approval notice text: ' + approvalText)
  assert.equal(/^Task board: \d+ tasks? needs? your follow-up\./m.test(approvalText), false, 'L04 approval completion facts are standalone, with no grouped main head: ' + approvalText)
  assert.equal(/Call taskboard_read/.test(approvalText), false, 'L04 approval completion facts carry no taskboard_read closing: ' + approvalText)
  assert.equal(/Call taskboard_read_own|taskboard_submit_own|taskboard_block_own|taskboard_watch_own|taskboard_update|session_start|Options:/.test(approvalText), false, 'approval completion facts carry no task role text or options: ' + approvalText)

  // Two session-bound tasks dropped then reopened by the owner: two waking owner instruction records on main's lane.
  const a = await w.add('reopen A')
  const b = await w.add('reopen B')
  for (const id of [a, b]) {
    const task = await w.card(id)
    const dropped = await w.request('POST', '/api/fishball-taskboard/drop', { taskId: id, expectedVersion: task.version })
    assert.equal(dropped?.ok, true, 'precondition: owner drops ' + id + ': ' + json(dropped))
    const closed = await w.card(id)
    const reopened = await w.request('POST', '/api/fishball-taskboard/reopen', { taskId: id, expectedVersion: closed.version, instruction: 'reopen ' + id })
    assert.equal(reopened?.ok, true, 'precondition: owner reopens ' + id + ': ' + json(reopened))
  }
  const reopenRecords = w.core.main.records.filter((record) => record.payloadRef?.instruction === true)
  assert.equal(reopenRecords.length, 2, 'two owner reopen instruction notices: ' + json(w.core.main.records.map((r) => [r.key, r.wake, r.payloadRef])))
  assert.equal(reopenRecords.every((record) => record.wake === true && record.payloadRef?.instruction === true), true, 'two waking reopen notices: ' + json(reopenRecords.map((r) => r.key)))
  const grouped = presentBatch(reopenRecords)
  assert.ok(grouped.startsWith('Task board: 2 tasks need your follow-up.\n'), 'grouped main wake uses the main head: ' + grouped.slice(0, 300))
  assert.match(grouped, /Call taskboard_read for the whole board\./, 'grouped main wake uses main\'s tail: ' + grouped.slice(-500))
  assert.match(grouped, /for an in_progress task choose blocked with a hook/, 'grouped main wake uses main\'s quiet advice: ' + grouped.slice(-500))
  assert.equal(/Call taskboard_read_own|taskboard_submit_own|taskboard_block_own|taskboard_watch_own|start a work session with session_start and your taskId/.test(grouped), false, 'grouped main wake never leaks task-only head/tail or options: ' + grouped)
  assert.match(grouped, /taskboard_update/, 'main entry offers main\'s taskboard_update option: ' + grouped)
  assert.match(grouped, /taskboard_task \{action: "start", taskId\}/, 'main entry offers its task session\'s start: ' + grouped)
  assert.doesNotMatch(grouped, /\bsession_start\b|\bsession_message\b/, 'main entry offers no work-session tool: ' + grouped)
})
