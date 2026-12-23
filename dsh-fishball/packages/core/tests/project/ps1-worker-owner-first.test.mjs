/**
 * RV6-F1 (the live run of c2168c123), the real core and the real board, black box: after a restart the owner is the first to
 * speak in a session, so DSH itself opens it, not Fishball. A task that is then dropped, or whose review is accepted, reopens
 * under the same session, live, with the instruction once and its brief once; so does an archived Project when it is
 * unarchived. RV6-F4, core's half: a card a task session filed carries its Project (Default too) to the page.
 * (A turn that still runs at the reopen, and a session that is not the task's: ../l08-reopen-task-session.test.mjs.)
 * Techniques: state transitions (idle -> restarted -> spoken to -> closed -> reopened), DT (how it was closed).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { frame } from '../c06/fixture.mjs'
import { json } from './ps1-worker/fixture.mjs'
import { BUDGET, boot, call, carrying, createProject, createTask, history, idle, next, quiet, restart, sleep, taskOf, when } from './owner-answer/harness.mjs'

const OPTIONS = Object.freeze({ timeout: 400_000 })
const ROUTE = '/api/fishball-taskboard/'
let h
let main
let tasks
let project
before(async () => {
  ({ h, main } = await boot())
  project = await createProject()
  tasks = { dropped: await createTask(main), accepted: await createTask(main), ofProject: await createTask(project.session) }
  await quiet(main, project.session, ...Object.values(tasks).map((task) => task.session))
}, OPTIONS)
after(() => h?.stop())

const post = async (route, body) => { const out = await h.request(ROUTE + route, { method: 'POST', body }); assert.equal(out.json?.ok, true, route + ': ' + json(out.json)); return out.json }
/** The messages of a session's history that are its brief (the live board context is none). */
const briefs = async (sessionId) => (await carrying(sessionId, 'fbtest criteria')).filter((message) => !message.text.startsWith('<system-reminder>'))
/** The owner speaks first in a session Fishball has not opened since the restart; it answers. */
async function spokenFirst(sessionId) {
  const { live, started } = await history(sessionId)
  assert.equal(live, null, 'precondition: not open since the restart')
  const words = next('owner first')
  await h.call('oaOwnerSays', { sessionId, text: words })
  await when(async () => (await history(sessionId)).started > started, 'DSH opens it')
  await idle(sessionId)
  assert.equal((await carrying(sessionId, words)).length, 1)
}
async function runsAgain(sessionId, instruction, where) {
  await when(async () => (await carrying(sessionId, instruction)).length > 0, where + ': the instruction is read')
  await idle(sessionId)
  await sleep(BUDGET.quietMs)
  // A follow-up of the board on an unattended task quotes the instruction that still stands; it is not handed over again.
  const given = (await carrying(sessionId, instruction)).filter((message) => !message.text.includes('needs your follow-up'))
  assert.equal(given.length, 1, where + ': one instruction')
  assert.equal((await briefs(sessionId)).length, 1, where + ': one brief')
  assert.notEqual((await history(sessionId)).live, null, where + ': live')
}

test('RV6-F4-CORE a card filed by a task session, of a Project\'s task and of a Default one, reaches the page with its task and that Project', OPTIONS, async () => {
  for (const [task, projectId] of [[tasks.ofProject, project.id], [tasks.dropped, 'p_default']]) {
    const filed = await call(task.session, 'ask_user', { taskId: task.id, context: 'fbtest context', questions: [{ id: 'q1', question: next('which one'), options: [{ label: 'One' }, { label: 'Two' }] }] })
    const card = (await frame(h)).cards.find((item) => item.sessionId === task.session)
    assert.ok(card, 'on the page: ' + json(filed))
    assert.deepEqual([card.taskId, card.projectId], [task.id, projectId], json(card))
  }
  for (const { session } of [tasks.ofProject, tasks.dropped]) await idle(session)
  await quiet(main, project.session)
})

test('RV6-F1-ST after a restart the owner speaks first in a task\'s session; the task is dropped, or its review is accepted; reopened with an instruction: the same session runs on, one instruction, one brief', OPTIONS, async () => {
  ;({ h, main } = await restart())
  for (const [how, task] of [['dropped', tasks.dropped], ['accepted', tasks.accepted]]) {
    await spokenFirst(task.session)
    if (how === 'accepted') {
      await call(task.session, 'taskboard_submit_own', { taskId: task.id, review: { whatToReview: 'fbtest what', howToVerify: 'fbtest how' } })
      const submitted = await taskOf(task.id)
      await post('approve', { taskId: task.id, expectedVersion: submitted.version, reviewId: submitted.review.id })
    } else await post('drop', { taskId: task.id, expectedVersion: (await taskOf(task.id)).version })
    const closed = await when(async () => { const now = await taskOf(task.id); return ['dropped', 'done'].includes(now.status) ? now : undefined }, how)
    const instruction = next('go on with')
    await post('reopen', { taskId: task.id, expectedVersion: closed.version, instruction })
    const reopened = await taskOf(task.id)
    assert.deepEqual([reopened.status, reopened.taskSessionId], ['in_progress', task.session], how)
    await runsAgain(task.session, instruction, how)
  }
})

test('RV6-F1-PROJECT after a restart the owner speaks first in a Project\'s session; archived, then unarchived with an instruction: the same session runs on, one instruction, one brief', OPTIONS, async () => {
  ;({ h, main } = await restart())
  await spokenFirst(project.session)
  // By DSH itself: the board refuses to archive a Project whose task is open.
  assert.equal(await h.call('oaNativeArchive', { sessionId: project.session, archived: true }), true, 'harness: archived')
  const instruction = next('back to')
  await post('project/unarchive', { projectId: project.id, instruction })
  await runsAgain(project.session, instruction, 'unarchived')
})
