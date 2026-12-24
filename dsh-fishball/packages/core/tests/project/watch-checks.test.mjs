/**
 * Watches whose checks run in sessions of their own (docs/design/simple-watch): the real core and the real fishball-taskboard row in
 * one booted DSH with DSH's own agent loop. Only the model is scripted (watch-world.mjs), and a stand-in MCP server is connected.
 * The clock core and board read is moved ahead instead of waiting; timers run in real time.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { board, boot, call, createProject, createTask, history, idle, next, restart, sleep, taskOf, when } from './owner-answer/harness.mjs'
import { BOARD_FILE } from './owner-answer/world.mjs'

const TIME = Object.freeze({ minuteMs: 60_000, settleMs: 3_000, bootMs: 200_000, caseMs: 400_000 })
const SENT = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-watch-mail-')), 'sent.jsonl')
const MAIL = { id: 'fbtest-mail', name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'mail', transport: 'stdio', command: process.execPath, args: [path.join(import.meta.dirname, 'watch-mcp.mjs')], env: { SENT_FILE: SENT } } }
let h, main, project
let aheadMs = 0
before(async () => {
  ({ h, main } = await boot({ taskSessions: true }, { quietWindowSeconds: 1, extension: path.join(import.meta.dirname, 'watch-world.mjs'), overlay: [{ insert: [MAIL] }] }))
  project = await createProject()
}, { timeout: TIME.bootMs })
after(() => h?.stop())

/** Moves the clock and makes the board look at it. */
async function later(ms) { aheadMs += ms; await h.call('oaClock', { aheadMs }); await call(main, 'taskboard_memo', { text: next('memo') }) }
/** Watching tasks of the caller's Project, each with a word only its prompt has and what its checks do. */
async function watches(session, plans, everyMinutes = 1) {
  const all = plans.map((plan) => ({ word: next('watch'), ...plan }))
  for (const plan of all) await h.call('wcPlan', plan)
  const { created } = await call(session, 'taskboard_add', { tasks: all.map(({ word }) => ({ kind: 'watching', title: word, watch: { prompt: 'Look at ' + word, everyMinutes } })) })
  return all.map((plan, i) => ({ ...plan, id: created[i].id }))
}
const checks = (word) => h.call('wcChecks', { word })
const counts = async (list) => Promise.all(list.map(async ({ word }) => (await checks(word)).length))
const watchOf = async ({ id }) => (await taskOf(id)).watch
const over = async (list) => (await Promise.all(list.map(watchOf))).every((watch) => watch.running === undefined)
/** Every watch checked `by` more times, and no more once everything is still. */
async function exactly(list, from, by, label) {
  await when(async () => (await counts(list)).every((n, i) => n >= from[i] + by) && await over(list), label)
  await sleep(TIME.settleMs)
  assert.deepEqual(await counts(list), from.map((n) => n + by), label)
}
const drop = async (session, list) => { for (const { id } of list) await call(session, 'taskboard_update', { id, status: 'dropped' }) }
const told = async (session, words) => (await history(session)).messages.filter((m) => m.text.includes(words) && m.wakes.length > 0)

test('WCH-01 a check runs in a new session with its own tools, on nothing but its prompt; it wakes nobody, closes, and is in no list a sidebar shows', { timeout: TIME.caseMs }, async () => {
  const [one] = await watches(project.session, [{ note: 'price was 42', before: [{ tool: 'bash', args: { command: 'echo x > here; echo wrote=$?', description: 'fbtest' } }, { tool: 'mcp__mail__send_email', args: { to: 'a' } }] }])
  const turns = async () => [(await history(main)).started, (await history(project.session)).started]
  await idle(project.session)
  const before = await turns()
  await later(TIME.minuteMs)
  await exactly([one], [0], 1, 'the first check')
  const [check] = await checks(one.word)
  assert.deepEqual(check.tools, ['bash', 'read', 'read_image', 'watch_result'])
  assert.match(check.texts, /This is its first check/)
  // DSH's sandbox cannot start inside another one (it then refuses the command), so what counts is that nothing was written.
  assert.doesNotMatch(check.last, /wrote=0/, 'read-only')
  assert.equal(fs.existsSync(SENT), false, 'a connected tool nobody named is not there to call')
  assert.equal(check.open, false, 'closed')
  assert.deepEqual(await turns(), before, 'nobody woken')
  assert.deepEqual((await h.call('wcListed')).filter(({ id }) => id === check.id), [{ id: check.id, origin: 'subagent' }], 'stored, and marked as a child')
  await later(TIME.minuteMs)
  await exactly([one], [1], 1, 'the second check')
  const second = (await checks(one.word))[1]
  assert.notEqual(second.id, check.id)
  assert.match(second.texts, /price was 42/)
  assert.equal((await taskOf(one.id)).taskSessionId ?? null, null, 'no task session')
  await drop(project.session, [one])
})

test('WCH-02 four watches of one Project due together, also after a sleep, a restart and main\'s Stop: each checks once, at most three at a time, the longest overdue first', { timeout: TIME.caseMs }, async () => {
  const list = await watches(project.session, [{ ms: 2_000 }, { ms: 2_000 }, { ms: 2_000 }, { ms: 2_000 }])
  let most = 0
  const peak = async () => { most = Math.max(most, (await h.call('wcOpen')).length); return false }
  const watchPeak = async (done) => { while (!done.over) { await peak(); await sleep(100) } }
  for (const [label, ms] of [['a round', TIME.minuteMs], ['the next round', TIME.minuteMs], ['a sleep', 30 * TIME.minuteMs], ['the round after it', TIME.minuteMs]]) {
    const from = await counts(list); const done = { over: false }
    const polling = watchPeak(done)
    await later(ms)
    await exactly(list, from, 1, label)
    done.over = true; await polling
  }
  assert.equal(most, 3)
  // Overdue while the host was down, the second one longest; a check cut by the kill is cleared.
  await later(TIME.minuteMs)
  await when(async () => (await h.call('wcOpen')).length > 0, 'checks run')
  ;({ h, main } = await restart(async (home) => {
    const [file] = await Array.fromAsync(fs.promises.glob(BOARD_FILE, { cwd: home }))
    const stored = JSON.parse(fs.readFileSync(path.join(home, file), 'utf8'))
    const tasks = (stored.global?.value ?? stored.global ?? stored.value ?? stored).tasks
    assert.ok(list.some(({ id }) => tasks.find((task) => task.id === id).watch.running !== undefined), 'cut while running')
    list.forEach(({ id }, i) => { tasks.find((task) => task.id === id).watch.dueAt = Date.now() - [60_000, 90_000, 30_000, 20_000][i] })
    fs.writeFileSync(path.join(home, file), JSON.stringify(stored))
  }, { kill: true }))
  aheadMs = 0
  for (const plan of list) await h.call('wcPlan', plan)
  await call(main, 'taskboard_memo', { text: next('memo') })
  await exactly(list, [0, 0, 0, 0], 1, 'after a restart')
  const starts = await Promise.all(list.map(async ({ word }) => (await checks(word))[0].at))
  assert.equal(Math.max(...starts), starts[3], 'the least overdue one waits for a place')
  assert.ok((await h.call('wcListed')).filter(({ id }) => id.startsWith('session-fishball-check-')).every(({ origin }) => origin === 'subagent'), 'still marked after a restart')
  assert.deepEqual(await h.call('wcOpen'), [])

  await h.call('oaOwnerSays', { sessionId: main, text: next('long'), hold: true })
  await when(() => h.call('oaHeld', { sessionId: main }), 'main is in a turn')
  await h.call('oaStop', { sessionId: main })
  await h.call('oaRelease', { sessionId: main })
  await when(async () => (await board()).paused, 'the board is paused')
  const from = await counts(list)
  await later(5 * TIME.minuteMs)
  await sleep(TIME.settleMs)
  assert.deepEqual(await counts(list), from, 'nothing is checked while stopped')
  await h.call('oaOwnerSays', { sessionId: main, text: next('go on') })
  await exactly(list, from, 1, 'after the Stop')
  await drop(project.session, list)
})

test('WCH-03 a find is told once to the session that manages the task, stops the watch, and the next watch knows what was reported', { timeout: TIME.caseMs }, async () => {
  const text = 'Version 2.4 is out: https://example.com/2.4'
  const inProject = await watches(project.session, [{ status: 'found', text }])
  const inDefault = await watches(main, [{ status: 'found', text: 'Default ' + text }])
  await later(TIME.minuteMs)
  await when(async () => (await told(project.session, text)).length === 1 && (await told(main, 'Default ' + text)).length === 1, 'both managers are told')
  await later(5 * TIME.minuteMs)
  await sleep(TIME.settleMs)
  assert.equal((await told(project.session, text)).length, 1)
  assert.equal((await told(main, text)).length, 1, 'main hears only of its own')
  assert.match((await told(project.session, text))[0].text, /Tell the owner now/)
  assert.deepEqual([...await counts(inProject), ...await counts(inDefault)], [1, 1])
  await call(project.session, 'taskboard_watch', { action: 'resume', id: inProject[0].id })
  await h.call('wcPlan', { word: inProject[0].word, status: 'nothing' })
  await later(TIME.minuteMs)
  await exactly(inProject, [1], 1, 'after resuming')
  assert.match((await checks(inProject[0].word))[1].texts, /Already reported on [^\n]*Version 2\.4 is out/)
  await drop(project.session, inProject); await drop(main, inDefault)
})

test('WCH-04 a check that fails or says nothing usable shows on the card, is not repeated before its time, and wakes nobody', { timeout: TIME.caseMs }, async () => {
  const list = await watches(project.session, [{ fail: 'QUOTA' }, { silent: true }])
  await idle(project.session)
  const turns = (await history(project.session)).started
  await later(TIME.minuteMs)
  await when(async () => (await Promise.all(list.map(watchOf))).every((watch) => watch.lastCheck?.failed === true), 'both failed')
  await sleep(TIME.settleMs)
  assert.deepEqual((await Promise.all(list.map(watchOf))).map(({ lastCheck, state }) => [lastCheck.code, state]), [['QUOTA', 'armed'], ['check-no-result', 'armed']])
  assert.deepEqual([(await counts(list))[1], (await history(project.session)).started], [1, turns])
  for (const { word } of list) await h.call('wcPlan', { word })
  await later(TIME.minuteMs)
  await when(async () => (await Promise.all(list.map(watchOf))).every((watch) => watch.lastCheck?.failed === undefined && watch.running === undefined), 'the next round is fine')
  await drop(project.session, list)
})

test('WCH-05 a running check is cancelled when its watch is paused, changed or dropped, or its Project is archived; its answer counts no more', { timeout: TIME.caseMs }, async () => {
  const own = await createProject()
  const list = await watches(own.session, [{}, {}, {}].map(() => ({ ms: 25_000, status: 'found', text: 'too late' })))
  await later(TIME.minuteMs)
  await when(async () => (await h.call('wcOpen')).length === 3, 'three run')
  await call(own.session, 'taskboard_watch', { action: 'pause', id: list[0].id })
  await call(own.session, 'taskboard_update', { id: list[1].id, watch: { everyMinutes: 2 } })
  await drop(own.session, [list[2]])
  await when(async () => (await h.call('wcOpen')).length === 0, 'all three are closed')
  await later(2 * TIME.minuteMs)
  await when(async () => (await h.call('wcOpen')).length === 1, 'the changed one checks again')
  const answer = await h.request('/api/fishball-taskboard/project/archive', { method: 'POST', body: { id: own.id } })
  assert.equal(answer.json?.ok, true, JSON.stringify(answer.json))
  await when(async () => (await h.call('wcOpen')).length === 0 && (await watchOf(list[1])).running === undefined, 'cancelled by the archive')
  const before = await counts(list)
  await later(10 * TIME.minuteMs)
  await sleep(TIME.settleMs)
  assert.deepEqual(await counts(list), before, 'an archived Project checks nothing')
  assert.equal((await told(own.session, 'too late')).length, 0)
  assert.equal((await watchOf(list[1])).lastCheck, undefined)
})

test('WCH-06 a work task whose own session set a watch is not reminded while it runs, and goes on by itself once it found something', { timeout: TIME.caseMs }, async () => {
  const word = next('watch')
  await h.call('wcPlan', { word })
  const task = await createTask(project.session, false, { during: ({ id, session }) => call(session, 'taskboard_watch_own', { taskId: id, watch: { prompt: 'Look at ' + word, everyMinutes: 1 } }) })
  await idle(task.session)
  const turns = (await history(task.session)).started
  for (let i = 0; i < 2; i += 1) { await later(TIME.minuteMs); await exactly([{ word, id: task.id }], [i], 1, 'round ' + i) }
  assert.equal((await history(task.session)).started, turns, 'no reminder')
  assert.equal((await board()).wakes[task.id]?.failed, undefined, 'not reported as stuck')
  await h.call('wcPlan', { word, status: 'found', text: 'The build passed' })
  await later(TIME.minuteMs)
  await when(async () => (await told(task.session, 'The build passed')).length > 0, 'its session goes on')
  await when(async () => (await told(project.session, 'The build passed')).length === 1, 'its manager is told')
  await drop(project.session, [task])
})

test('WCH-08 a find reaches the session of a blocked task whose manager set the watch: once, and the block stays', { timeout: TIME.caseMs }, async () => {
  const word = next('watch')
  await h.call('wcPlan', { word, status: 'found', text: 'The parcel arrived' })
  const task = await createTask(project.session, false, { during: ({ id, session }) => call(session, 'taskboard_block_own', { taskId: id, block: { reason: 'later', hook: { kind: 'time', at: Date.now() + aheadMs + 10_000 * TIME.minuteMs } } }) })
  await idle(task.session)
  await call(project.session, 'taskboard_update', { id: task.id, watch: { prompt: 'Look at ' + word, everyMinutes: 1 } })
  await later(TIME.minuteMs)
  await when(async () => (await told(task.session, 'The parcel arrived')).length === 1, 'its session is told')
  await when(async () => (await told(project.session, 'The parcel arrived')).length === 1, 'its manager is told')
  await idle(task.session)
  const turns = (await history(task.session)).started
  await later(5 * TIME.minuteMs)
  await sleep(TIME.settleMs)
  assert.deepEqual([(await history(task.session)).started, (await told(task.session, 'The parcel arrived')).length], [turns, 1], 'no more turns')
  assert.deepEqual([(await taskOf(task.id)).status, (await board()).wakes[task.id]?.found], ['blocked', undefined])
  await drop(project.session, [task])
})

test('WCH-07 only the connected tool the owner names in the settings reaches a check, without anybody asked; a named one that is not connected changes nothing', { timeout: TIME.caseMs }, async () => {
  const send = { tool: 'mcp__mail__send_email', args: { to: 'someone@example.com' } }
  const route = await h.request('/api/fishball/check-tools')
  assert.deepEqual(route.json, { tools: ['mcp__mail__delete_email', 'mcp__mail__send_email'] })
  await h.call('oaPatch', { id: 'fishball-core', config: { checkTools: ['mcp__mail__send_email', 'mcp__gone__tool', 'write', 'mcp__mail__*'] } })
  const [one] = await watches(project.session, [{ before: [send] }])
  await later(TIME.minuteMs)
  await exactly([one], [0], 1, 'with a named tool')
  const [check] = await checks(one.word)
  assert.deepEqual(check.tools, ['bash', 'mcp__mail__send_email', 'read', 'read_image', 'watch_result'])
  assert.equal(fs.readFileSync(SENT, 'utf8').trim(), JSON.stringify({ name: 'send_email', args: send.args }))
  assert.equal((await watchOf(one)).lastCheck.failed, undefined)
  await h.call('oaPatch', { id: 'fishball-core', config: { checkTools: [] } })
  await later(TIME.minuteMs)
  await exactly([one], [1], 1, 'taken off the list')
  assert.deepEqual((await checks(one.word))[1].tools, ['bash', 'read', 'read_image', 'watch_result'])
  assert.equal(fs.readFileSync(SENT, 'utf8').trim().split('\n').length, 1, 'not sent again')
  await drop(project.session, [one])
})
