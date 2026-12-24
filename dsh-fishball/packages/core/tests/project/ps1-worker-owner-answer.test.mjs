// B2 (review #4 of 0a3d34e5b, 2026-12-22): the owner's answer to a question a manager escalated for its task. Black box, from
// the rule alone: through core's real question channel and the real board, the task's session gets the owner's words once and
// waking; its manager (a Project session, or main for a Default task) and main get no record and no turn; also while the
// manager is in a long turn, with other cards open in the same deck, and with the Project archived (task unblocked, card
// gone, the words kept until it is back). A manager's own question (not escalated) still goes to the manager. Whole task and step.
// Level: one booted DSH 0.3 with core and fishball-taskboard, no stand-in between them; the owner answers over core's route.
// Techniques: decision table (manager x unit), state of the manager when the answer arrives, EP (escalated / own question).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { WAKE_CLASS } from 'fishball-shared/wake-source'
import { answerRoute, frame, json } from '../c06/fixture.mjs'
import { BUDGET, board, boot, call, carrying, createProject, createTask, history, idle, next, quiet, sleep, taskOf, when } from './owner-answer/harness.mjs'

const OPTIONS = Object.freeze({ timeout: 240_000 })
const QUESTION = Object.freeze({ question: 'fbtest may it be deleted?', options: [{ label: 'fbtest yes' }, { label: 'fbtest no' }] })

let h
let main
before(async () => { ({ h, main } = await boot()) }, OPTIONS)
after(() => h?.stop())

/** The task asks, its manager escalates; answers the owner's card and the request id. */
async function escalate(manager, task) {
  const text = next('need')
  await call(task.session, 'taskboard_ask_project', { taskId: task.id, question: text, ...(task.stepId ? { stepId: task.stepId } : {}) })
  const { id: requestId } = await when(async () => (await taskOf(task.id)).exchanges?.find((x) => x.text === text), 'the request is kept')
  const question = { ...QUESTION, question: next('owner question') }
  await call(manager, 'taskboard_task', { action: 'escalate', taskId: task.id, requestId, reason: 'fbtest the owner decides', ownerQuestion: question })
  return { requestId, card: await cardOf(question.question) }
}
const cardOf = (question) => when(async () => (await frame(h)).cards.find((c) => c.questions.some((q) => q.question === question)), 'the owner\'s card: ' + question)
const isOpen = async (card) => (await frame(h)).cards.some((c) => c.cardId === card.cardId)
/** The owner answers the one card with their own words, leaving the deck as it is. */
async function ownerAnswers(card, words) {
  const out = await answerRoute(h, { sessionId: card.sessionId, cardId: card.cardId, answers: [{ id: card.questions[0].id, selected: ['fbtest yes'], custom: words }], close: false })
  assert.equal(out.status, 200, 'the answer is taken: ' + json(out.json))
}
const blockOf = async (task) => {
  const stored = await taskOf(task.id)
  return (task.stepId ? stored.procedure.stages.flatMap((s) => s.steps).find((s) => s.id === task.stepId) : stored).block
}
const requestOf = async (task, requestId) => (await taskOf(task.id)).exchanges.find((x) => x.id === requestId)

/**
 * The task waits for something else now, as a task that handled its answer would: this scripted model changes nothing, and
 * a task that is reminded in vain is reported to its manager, which is another rule than the one tested here.
 */
async function waitsNow(task) {
  const block = { reason: 'fbtest waits', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } }
  if (task.stepId) await call(task.session, 'taskboard_step', { taskId: task.id, stepId: task.stepId, action: 'block', block })
  else await call(task.session, 'taskboard_block_own', { taskId: task.id, block })
}

/** The answer is settled as the owner's, and the task's session was given its words in one waking message of their own. */
async function taskHasIt(task, { requestId, card }, words) {
  await when(async () => (await carrying(task.session, words)).length > 0, 'the task gets the owner\'s words')
  const request = await requestOf(task, requestId)
  assert.deepEqual([request.state, request.answer.by], ['answered', 'owner'], json(request))
  const own = (await carrying(task.session, words)).filter((m) => m.text.includes(requestId))
  assert.equal(own.length, 1, 'once: ' + json(own))
  assert.ok(own[0].wakes.some((kind) => kind !== WAKE_CLASS.context), 'a waking record: ' + json(own[0].wakes))
  assert.equal(await isOpen(card), false, 'its card is gone')
  const block = await blockOf(task)
  assert.ok(!block || block.unlockedAt, 'unblocked: ' + json(block))
}
async function nothingNew(sessions, before, words, label) {
  await sleep(BUDGET.quietMs)
  for (const [i, id] of sessions.entries()) {
    const now = await history(id)
    assert.deepEqual((await carrying(id, words)).map((m) => m.text), [], label + ': no record in ' + id)
    assert.equal(now.started, before[i].started, label + ': no turn in ' + id + ': ' + json(now.messages.slice(before[i].messages.length)))
  }
}

for (const [who, isDefault] of [['a Project session', false], ['main, for a Default task', true]]) for (const step of [false, true]) {
  test('B2a the owner\'s answer to a question escalated by ' + who + ' for ' + (step ? 'a step' : 'the whole task') + ' reaches the task\'s session once, waking; the manager and main get no record and no turn', OPTIONS, async () => {
    const manager = isDefault ? main : (await createProject()).session
    const task = await createTask(manager, step)
    const asked = await escalate(manager, task)
    const watched = [...new Set([manager, main])]
    await quiet(...watched)
    const before = await Promise.all(watched.map(history))
    const words = next('OWNER WORDS')
    await ownerAnswers(asked.card, words)
    await taskHasIt(task, asked, words)
    await waitsNow(task)
    await nothingNew(watched, before, words, 'after the answer')
  })
}

test('B2b the manager Project is in a long turn: the task gets the owner\'s words meanwhile, once; the manager gets no record of them after its turn', OPTIONS, async () => {
  const project = await createProject()
  const task = await createTask(project.session)
  const asked = await escalate(project.session, task)
  await quiet(project.session)
  await h.call('startTurn', { sessionId: project.session, holdAt: 1, text: 'fbtest a long turn' })
  await when(() => h.call('oaHeld', { sessionId: project.session }), 'the manager\'s turn is held')
  const words = next('OWNER WORDS')
  try {
    await ownerAnswers(asked.card, words)
    await taskHasIt(task, asked, words)
    assert.equal(await h.call('oaHeld', { sessionId: project.session }), true, 'the manager is still in its turn')
  } finally { await h.call('oaRelease', { sessionId: project.session }) }
  await idle(project.session)
  await sleep(BUDGET.quietMs)
  assert.deepEqual([await carrying(project.session, words), await carrying(main, words)], [[], []])
  assert.equal((await carrying(task.session, words)).filter((m) => m.text.includes(asked.requestId)).length, 1, 'still once')
})

test('B2c other cards stay open in the same deck: the answered question\'s task gets its words at once, the others wait and get their own later', OPTIONS, async () => {
  const project = await createProject()
  const [one, two] = [await createTask(project.session), await createTask(project.session)]
  const [first, second] = [await escalate(project.session, one), await escalate(project.session, two)]
  assert.equal(first.card.sessionId, second.card.sessionId, 'precondition: one deck')
  await quiet(project.session, main)
  const before = await Promise.all([project.session, main].map(history))
  const words = [next('OWNER WORDS'), next('OWNER WORDS')]
  await ownerAnswers(first.card, words[0])
  await taskHasIt(one, first, words[0])
  await waitsNow(one)
  assert.deepEqual([await isOpen(second.card), (await requestOf(two, second.requestId)).state, await carrying(two.session, words[0])], [true, 'escalated', []], 'the other one waits')
  await ownerAnswers(second.card, words[1])
  await taskHasIt(two, second, words[1])
  await waitsNow(two)
  for (const text of words) await nothingNew([project.session, main], before, text, 'both answered')
})

test('B2d the Project was archived in DSH itself while the question stood: the answer unblocks the task and its card is gone; the task\'s session rests until the Project is back, then gets the words once', OPTIONS, async () => {
  const project = await createProject()
  const task = await createTask(project.session)
  const asked = await escalate(project.session, task)
  await quiet(project.session)
  assert.equal(await h.call('oaNativeArchive', { sessionId: project.session, archived: true }), true, 'harness: archived')
  assert.equal(await isOpen(asked.card), true, 'precondition: the card stays answerable')
  const words = next('OWNER WORDS')
  await ownerAnswers(asked.card, words)
  await when(async () => { const block = await blockOf(task); return (!block || block.unlockedAt) && !await isOpen(asked.card) }, 'unblocked, card gone')
  await sleep(BUDGET.quietMs)
  assert.deepEqual(await carrying(task.session, words), [], 'nothing reaches the task meanwhile')
  assert.equal(await h.call('oaNativeArchive', { sessionId: project.session, archived: false }), false, 'harness: unarchived')
  await taskHasIt(task, asked, words)
  assert.deepEqual([await carrying(project.session, words), await carrying(main, words)], [[], []])
})

for (const watching of [false, true]) test('B2f a Project archived in DSH itself: its task\'s running turn is stopped and nothing wakes the task; the Project back, the task' + (watching ? ', whose own watch runs,' : '') + ' is told once to go on', OPTIONS, async () => {
  const project = await createProject()
  const task = await createTask(project.session)
  if (watching) await call(task.session, 'taskboard_watch_own', { taskId: task.id, watch: { prompt: 'fbtest look', everyMinutes: 600 } })
  await quiet(project.session, task.session)
  await h.call('oaOwnerSays', { sessionId: task.session, text: next('long'), hold: true })
  await when(() => h.call('oaHeld', { sessionId: task.session }), 'the task is in a turn')
  await h.call('oaNativeArchive', { sessionId: project.session, archived: true })
  await sleep(1_000)
  // The scripted model answers a cut request only once it is let go.
  await h.call('oaRelease', { sessionId: task.session })
  await when(async () => { const { started, ended } = await history(task.session); return started === ended }, 'its turn ends')
  const { started, ends } = await history(task.session)
  assert.equal(ends.at(-1).kind, 'aborted', 'stopped, not finished: ' + json(ends))
  await sleep(BUDGET.quietMs)
  assert.equal((await history(task.session)).started, started, 'at rest')
  await h.call('oaNativeArchive', { sessionId: project.session, archived: false })
  const told = async () => (await carrying(task.session, 'has restored it')).filter((m) => m.wakes.some((kind) => kind !== WAKE_CLASS.context))
  await when(async () => (await told()).length > 0, 'told to go on')
  await quiet(task.session)
  assert.equal((await told()).length, 1, 'once')
})

for (const step of [false, true]) {
  test('B2e a Project manager\'s own question (a userFeedback block it set, ' + (step ? 'on a step' : 'on the whole task') + ') is still answered to the manager, which is woken with the words; main gets none', OPTIONS, async () => {
    const project = await createProject()
    const task = await createTask(project.session, step)
    const question = { ...QUESTION, question: next('own question') }
    const block = { reason: 'fbtest the manager asks', hook: { kind: 'userFeedback', question } }
    if (step) await call(project.session, 'taskboard_step', { taskId: task.id, stepId: task.stepId, action: 'block', block })
    else await call(project.session, 'taskboard_update', { id: task.id, status: 'blocked', block })
    const card = await cardOf(question.question)
    const words = next('OWNER WORDS')
    await ownerAnswers(card, words)
    await when(async () => (await carrying(project.session, words)).length > 0, 'the manager gets the words')
    assert.ok((await carrying(project.session, words)).some((m) => m.wakes.some((kind) => kind !== WAKE_CLASS.context)), 'woken')
    assert.deepEqual(await carrying(main, words), [])
    await when(async () => { const now = await blockOf(task); return (!now || now.unlockedAt) && !await isOpen(card) }, 'unblocked, card gone')
  })
}
