/**
 * PS1-WORKER round 5 (the lead, 2026-12-23) with the real core and the real board (./owner-answer/harness.mjs), black box:
 * - A a request of a worker whose task's Project was never started (a Project of 1.3.1): main hears once that the Project must be
 *   started, never what was asked, and may not answer it; main starts the Project with a brief and the request reaches it;
 * - B a new Project whose first turn fails in a model error is a failed start: main hears it once and a restart runs nothing;
 *   the owner's or main's retry runs the same session on with its brief once in its history; a completed turn makes it active.
 * Techniques: state transitions (never started -> told -> started -> delivered; failed -> restarted -> retried), DT (who retries).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { connected, json, nameOf, offerEvent, requestId, workerTarget, connect } from './ps1-worker/fixture.mjs'
import { BUDGET, board, boot, call, carrying, createProject, history, idle, next, quiet, restart, sleep, taskOf, when } from './owner-answer/harness.mjs'

const OPTIONS = Object.freeze({ timeout: 400_000 })
const START_ROUTE = '/api/fishball-taskboard/project/start'
const CODE = 'QUOTA'
const brief = () => ({ goal: next('goal'), criteria: 'fbtest criteria', background: 'fbtest background' })
let h
let main
let fake
let target
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  fake = await workerTarget('fbtest-project-start')
  target = await connect(h, fake)
}, OPTIONS)
after(async () => { await h?.stop(); await fake?.stop().catch(() => {}) })

const projectOf = async (id) => (await board()).projects.find((project) => project.id === id)
/** The board's "go on" facts a Project session took in. */
const goOns = async (session) => (await h.call('oaTaken', { sessionId: session })).filter((key) => key.startsWith('project-again:'))
const retry = (id) => h.request(START_ROUTE, { method: 'POST', body: { projectId: id } })
/** A new Project whose first turn failed; answers its record. */
async function failing() {
  const name = next('Failing')
  await h.call('oaFailProjects', { code: CODE })
  await call(main, 'taskboard_project', { action: 'create', name, ...brief() })
  const row = await when(async () => { const found = (await board()).projects.find((project) => project.name === name); return found?.projectSessionStatus === 'start-failed' ? found : undefined }, 'start-failed')
  await idle(row.projectSessionId)
  await quiet(main)
  await h.call('oaFailProjects', { code: null })
  return row
}
/** Main's waking messages that name the Project; its live board context is none. */
const heard = async (id) => (await carrying(main, id)).filter((message) => message.wakes.length > 0 && !message.text.includes('Task Board snapshot'))
async function heardOnce(id, where) {
  await when(async () => (await heard(id)).length > 0, where + ': main hears it')
  await sleep(BUDGET.quietMs)
  await idle(main)
  const messages = await heard(id)
  assert.equal(messages.length, 1, where + ': once: ' + json(messages))
  return messages[0].text
}

test('RV5-A-REAL a permission request under a never started Project: main hears once that this Project must be started, without a word of the request; its allow is refused, nothing sent; main starts it with a brief and the request is delivered to the Project\'s session once', OPTIONS, async () => {
  const project = await createProject()
  const { created: [{ id: taskId }] } = await call(project.session, 'taskboard_add', { tasks: [{ title: next('task'), ...brief(), status: 'blocked', block: { reason: 'fbtest', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } } }] })
  const worker = 'fbtest-worker-' + next('w').replace(/\W+/g, '-')
  fake.box.workers.add(worker)
  await call(project.session, 'taskboard_attach', { taskId, sessionId: worker, target: target.targetId })
  await quiet(main, project.session)
  // The Project as 1.3.1 left it: it has no session, brief or start.
  ;({ h, main } = await restart(async (home) => {
    const [file] = await Array.fromAsync(fs.promises.glob('**/fishball_task_scopes_v4.json', { cwd: home }))
    const stored = JSON.parse(fs.readFileSync(path.join(home, file), 'utf8'))
    const document = stored.global?.value ?? stored.global ?? stored.value ?? stored
    const row = document.projects.find((item) => item.id === project.id)
    for (const key of ['projectSessionId', 'projectSessionStatus', 'brief', 'projectHandoff', 'firstTurn', 'startNotice']) delete row[key]
    fs.writeFileSync(path.join(home, file), JSON.stringify(stored))
  }))
  target = await connected(h, target.targetId)
  await quiet(main)
  const [approvalId, words] = [requestId('real'), next('secret wish')]
  fake.enqueue(offerEvent(fake, K1.EVENT_TYPE.permission, { worker, approvalId, prompt: words }))
  const text = await heardOnce(project.id, 'waiting')
  assert.match(text, /\bstart/i, text)
  for (const secret of [approvalId, words, worker]) assert.equal(text.includes(secret), false, 'names no part of the request: ' + text)
  const allow = { sessionId: worker, approvalId, offerId: K1.formatOfferId(approvalId, K1.OFFER_ID.firstRevision), answer: { decision: 'allow', risk: 'low', reason: 'fbtest' } }
  const refused = await h.call('managerCall', { tool: nameOf(target, K1.TOOL.approvalAnswer), args: allow })
  assert.match(refused.result.text, /forbidden/)
  assert.match(refused.result.text, /start that Project first/i)
  assert.deepEqual(fake.callsOf(K1.TOOL.approvalAnswer), [])
  await call(main, 'taskboard_project', { action: 'start', id: project.id, ...brief() })
  const started = await when(async () => { const row = await projectOf(project.id); return row.projectSessionStatus === 'active' ? row : undefined }, 'started')
  await when(async () => (await carrying(started.projectSessionId, approvalId)).length > 0, 'the request reaches the Project')
  await sleep(BUDGET.quietMs)
  assert.equal((await carrying(started.projectSessionId, approvalId)).length, 1, 'once')
  assert.deepEqual(await carrying(main, approvalId), [], 'never main')
  assert.equal((await taskOf(taskId)).project_id, project.id, 'harness: the task stayed there')
})

for (const by of ['the owner', 'main']) test('RV5-B-REAL a new Project whose first turn fails in a model error: start-failed with its code, main told once; a restart runs nothing and tells nothing more; the retry by ' + by + ' runs the same session on, its brief once in its history, and a completed turn makes it active', OPTIONS, async () => {
  const words = brief()
  const name = next('Failing')
  await h.call('oaFailProjects', { code: CODE })
  await call(main, 'taskboard_project', { action: 'create', name, ...words })
  const failed = await when(async () => { const row = (await board()).projects.find((project) => project.name === name); return row?.projectSessionStatus === 'start-failed' ? row : undefined }, 'start-failed')
  assert.equal(failed.projectHandoff.lastError, CODE)
  assert.match(await heardOnce(failed.id, 'failed'), new RegExp(CODE))
  const session = failed.projectSessionId
  await idle(session)
  const before = await history(session)
  assert.equal(before.started, 1, 'one failed turn')
  await quiet(main)
  // The new process answers normally: any turn it started of itself would complete.
  ;({ h, main } = await restart())
  target = await connected(h, target.targetId)
  await quiet(main)
  await sleep(BUDGET.quietMs)
  assert.equal((await history(session)).started, 1, 'the restart runs nothing')
  assert.equal((await projectOf(failed.id)).projectSessionStatus, 'start-failed')
  assert.equal((await heard(failed.id)).length, 1, 'told once, the restart included')
  if (by === 'main') await call(main, 'taskboard_project', { action: 'start', id: failed.id })
  else {
    const out = await h.request(START_ROUTE, { method: 'POST', body: { projectId: failed.id } })
    assert.equal(out.json?.ok, true, json(out.json))
  }
  await when(async () => (await history(session)).started === 2, 'a new turn of the same session')
  await idle(session)
  const row = await when(async () => { const now = await projectOf(failed.id); return now.projectSessionStatus === 'active' ? now : undefined }, 'active')
  assert.equal(row.projectSessionId, session, 'the same session')
  assert.equal(row.projectHandoff.lastError, undefined, 'the error is over')
  await sleep(BUDGET.quietMs)
  const now = await history(session)
  assert.equal(now.started, 2, 'one new turn')
  assert.equal(now.messages.filter((message) => message.text.includes(words.goal)).length, 1, 'the brief is there once: ' + json(now.messages))
  assert.equal((await heard(failed.id)).length, 1, 'main is told nothing more')
  assert.equal((await goOns(session)).length, 1, 'told to go on once, however often core reports its brief as read (MUT P14)')
})

test('RV6-S5-ST three retries fail before DSH takes the message into the history (a model it does not know), then one succeeds: one turn, told to go on once, not once per retry', OPTIONS, async () => {
  const { id, projectSessionId: session } = await failing()
  const good = await h.call('oaModel', { sessionId: session })
  await h.call('oaSelectModel', { sessionId: session, provider: good.provider, model: 'fbtest-no-such-model' })
  for (let i = 0; i < 3; i += 1) {
    await retry(id)
    await sleep(2_500)
    await idle(session)
    await when(async () => (await projectOf(id)).projectSessionStatus === 'start-failed', 'retry ' + i + ' failed')
  }
  assert.deepEqual(await goOns(session), [], 'harness: no retry reached the history')
  const before = await history(session)
  await h.call('oaSelectModel', { sessionId: session, ...good })
  assert.equal((await retry(id)).json?.ok, true)
  await when(async () => (await goOns(session)).length > 0, 'told to go on')
  await sleep(BUDGET.quietMs)
  await idle(session)
  assert.equal((await history(session)).started - before.started, 1, 'one turn')
  assert.equal((await goOns(session)).length, 1, 'once')
  assert.equal((await projectOf(id)).projectSessionStatus, 'active')
})

test('RV6-S5-EP what else waits in that session\'s inbox is not lost: the owner\'s words from between two failed retries are read once after the one that succeeds, and it is told to go on at most once', OPTIONS, async () => {
  const { id, projectSessionId: session } = await failing()
  const good = await h.call('oaModel', { sessionId: session })
  const words = next('the owner says')
  await h.call('oaSelectModel', { sessionId: session, provider: good.provider, model: 'fbtest-no-such-model' })
  for (const act of [() => retry(id), () => h.call('oaOwnerSays', { sessionId: session, text: words }), () => retry(id)]) {
    await act()
    await sleep(2_500)
    await idle(session)
  }
  await h.call('oaSelectModel', { sessionId: session, ...good })
  await retry(id)
  await when(async () => (await carrying(session, words)).length > 0, 'the owner\'s words are read')
  await sleep(BUDGET.quietMs)
  await idle(session)
  assert.equal((await carrying(session, words)).length, 1, 'once')
  assert.ok((await goOns(session)).length <= 1, 'go on at most once')
  assert.equal((await projectOf(id)).projectSessionStatus, 'active')
})

test('RV6-MUT-P08 a retry while the owner\'s own turn runs in that session: that turn completes, so the Project is started and the waiting "go on" is not delivered any more', OPTIONS, async () => {
  const { id, projectSessionId: session } = await failing()
  await h.call('oaOwnerSays', { sessionId: session, text: next('carry on'), hold: true })
  await when(() => h.call('oaHeld', { sessionId: session }), 'the owner\'s turn runs')
  try {
    assert.equal((await retry(id)).json?.ok, true)
    await when(async () => (await h.call('w03Queue')).some((record) => record.key.startsWith('project-again:' + id)), 'the "go on" waits')
    assert.deepEqual(await goOns(session), [], 'harness: not read yet')
  } finally { await h.call('oaRelease', { sessionId: session }) }
  await sleep(BUDGET.quietMs)
  await idle(session)
  assert.deepEqual(await goOns(session), [], 'not delivered')
  assert.equal((await projectOf(id)).projectSessionStatus, 'active')
})

test('RV6-MUT-P12 an ordinary failed start (its first turn never failed, its brief already read) that then succeeds is not told to go on', OPTIONS, async () => {
  const project = await createProject()
  await quiet(main, project.session)
  ;({ h, main } = await restart(async (home) => {
    const [file] = await Array.fromAsync(fs.promises.glob('**/fishball_task_scopes_v4.json', { cwd: home }))
    const stored = JSON.parse(fs.readFileSync(path.join(home, file), 'utf8'))
    const row = (stored.global?.value ?? stored.global ?? stored.value ?? stored).projects.find((item) => item.id === project.id)
    Object.assign(row, { projectSessionStatus: 'start-failed', projectHandoff: { ...row.projectHandoff, state: 'failed', lastError: 'fbtest-start-failed' } })
    fs.writeFileSync(path.join(home, file), JSON.stringify(stored))
  }))
  await quiet(main)
  if ((await projectOf(project.id)).projectSessionStatus === 'start-failed') assert.equal((await retry(project.id)).json?.ok, true)
  await when(async () => (await projectOf(project.id)).projectSessionStatus === 'active', 'started')
  await sleep(BUDGET.quietMs)
  assert.equal((await h.call('w03Queue')).some((record) => record.key.startsWith('project-again:' + project.id)), false, 'no such fact')
  assert.deepEqual(await goOns(project.session), [])
})

/** A new Project in its first turn, which is held; `archive(id, session)` archives it then. Answers {id, session, goal}. */
async function archivedInFirstTurn(archive) {
  const [name, words] = [next('Archived'), brief()]
  // Its session is held while DSH makes it, so its first turn can be held too.
  await h.call('oaCreateRule', { prefix: 'session-fishball-project-', how: 'hold' })
  const creating = h.call('call', { sessionId: main, name: 'taskboard_project', via: 'native', args: { action: 'create', name, ...words } })
  await when(() => h.call('oaCreateHeld'), 'its session is being made')
  const { id, projectSessionId: session } = (await board()).projects.find((project) => project.name === name)
  await h.call('oaHoldNext', { sessionId: session })
  await h.call('oaReleaseCreate')
  await creating
  await when(() => h.call('oaHeld', { sessionId: session }), 'its first turn runs')
  const archiving = archive(id, session)
  // The held answer does not hear DSH's cancel, as a real one would: it is let go, and the turn ends as cancelled.
  await sleep(1_000)
  await h.call('oaRelease', { sessionId: session })
  assert.equal(await archiving, true, 'harness: archived')
  await quiet(main)
  return { id, session, goal: words.goal }
}
const byBoard = async (id) => (await h.request('/api/fishball-taskboard/project/archive', { method: 'POST', body: { projectId: id } })).json?.ok
const byDsh = (_id, session) => h.call('oaNativeArchive', { sessionId: session, archived: true })
const briefsRead = async (session, goal) => (await carrying(session, goal)).filter((message) => !message.text.startsWith('<system-reminder>')).length
const ARCHIVED_CODE = 'project-first-turn-archived'
/** It has failed to start because it was archived, and nothing runs by itself; the owner's Retry start goes on in the same session. */
async function failedThenRetried({ id, session, goal }, where) {
  await when(async () => (await projectOf(id)).projectSessionStatus === 'start-failed', where + ': start-failed: ' + json(await projectOf(id)))
  assert.equal((await projectOf(id)).projectHandoff.lastError, ARCHIVED_CODE, where)
  const { started } = await history(session)
  await sleep(BUDGET.quietMs)
  assert.equal((await history(session)).started, started, where + ': nothing runs by itself')
  assert.equal((await retry(id)).json?.ok, true, where + ': Retry start')
  await when(async () => (await history(session)).started > started, where + ': it runs')
  await idle(session)
  await when(async () => (await projectOf(id)).projectSessionStatus === 'active', where + ': active')
  const row = await projectOf(id)
  assert.deepEqual([row.projectSessionId, row.projectHandoff.lastError], [session, undefined], where + ': the same session, the error over')
  assert.equal(await briefsRead(session, goal), 1, where + ': one brief')
}

test('AF-REAL a Project archived while its first turn ran has failed to start (project-first-turn-archived); unarchived with an instruction, the same session runs, reads the instruction once and has its brief once; the Project is active, main is told nothing', OPTIONS, async () => {
  const { id, session, goal } = await archivedInFirstTurn(byBoard)
  const failed = await projectOf(id)
  assert.deepEqual([failed.projectSessionStatus, failed.projectHandoff.lastError], ['start-failed', ARCHIVED_CODE], 'the archive ended its first turn')
  const instruction = next('go on with')
  const out = await h.request('/api/fishball-taskboard/project/unarchive', { method: 'POST', body: { projectId: id, instruction } })
  assert.equal(out.json?.ok, true, json(out.json))
  await when(async () => (await carrying(session, instruction)).length > 0, 'the instruction is read')
  await sleep(BUDGET.quietMs)
  await idle(session)
  assert.equal((await carrying(session, instruction)).length, 1, 'once')
  assert.equal(await briefsRead(session, goal), 1, 'one brief')
  const row = await projectOf(id)
  assert.deepEqual([row.projectSessionStatus, row.projectSessionId, row.projectHandoff.lastError], ['active', session, undefined])
  assert.deepEqual(await heard(id), [], 'main')
})

test('AF-REAL-DSH a Project archived during its first turn by DSH\'s own archive and unarchived there, past Fishball: it has failed to start (project-first-turn-archived), nothing runs by itself, and Retry start goes on in the same session with one brief', OPTIONS, async () => {
  const project = await archivedInFirstTurn(byDsh)
  assert.equal(await h.call('oaNativeArchive', { sessionId: project.session, archived: false }), false, 'harness: unarchived')
  await failedThenRetried(project, 'by DSH itself')
})

test('AF-REAL-KILL a Project archived during its first turn is unarchived and Fishball is killed after DSH did it, before the board hears: after the restart it has failed to start, nothing runs by itself, and Retry start goes on in the same session with one brief', OPTIONS, async () => {
  const project = await archivedInFirstTurn(byBoard)
  await h.call('oaStickUnarchive')
  void h.request('/api/fishball-taskboard/project/unarchive', { method: 'POST', body: { projectId: project.id } }).catch(() => {})
  await when(() => h.call('oaUnarchiveStuck'), 'DSH has unarchived it')
  ;({ h, main } = await restart(undefined, { kill: true }))
  target = await connected(h, target.targetId)
  await quiet(main)
  await failedThenRetried(project, 'killed')
})
