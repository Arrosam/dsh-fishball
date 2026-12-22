// The owner's rules G1-G8 of 2026-12-23: a task session gives up through taskboard_give_up_own, and whatever leaves a task
// without a working lead is one incident with one notice to its manager. Written from the rules alone; world:
// ./ps1-worker/world.mjs (the real row over a fake core that hands each lane's records at its session's turns).
// Techniques: BVA (texts 1/4000/4001), decision tables (first x second failure; act x dealt with; move x where the notice
// waits), state transitions (failed -> read / moved / stopped / dealt with -> failed again), EP (kinds of secrets and paths).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, guideText } from './tb2a/world.mjs'
import { P, QUESTION, T1, TARGET, W1, accepted, failureOf, fixture, json, next, procedureTask, refused, until, withWords, work, world } from './ps1-worker/world.mjs'

const A = W1.action
const C = W1.code
const S = TB2A.status
const O = W1.outcome
const MAX = 4000
const WORKER = 'session-fbtest-failures-worker'
const CODE = 'QUOTA'
/** Core's code of an abnormal end, as its turn-end fact carries it. */
const withCode = Object.freeze({ errorCode: CODE })
const ROUTE = Object.freeze({ drop: '/api/fishball-taskboard/drop', sendBack: '/api/fishball-taskboard/send-back', reopen: '/api/fishball-taskboard/reopen' })
const REVIEW = Object.freeze({ whatToReview: 'fbtest what', howToVerify: 'fbtest how' })
const FAR = Object.freeze({ reason: 'fbtest waits', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } })
const LED = [T1.own, T1.own2, T1.def, T1.sib]
const led = (t, options = {}) => world(t, { doc: fixture({ led: LED }), ...options })
const on = (t, options = {}) => world(t, { taskSessions: true, ...options })
const texts = () => ({ reason: next('reason'), progress: next('progress') })
const giveUp = (w, taskId, args = texts()) => w.own(taskId, W1.giveUp, { taskId, ...args })
/** The task gives up inside a turn that then completes, as it really does; answers its words. */
async function givesUp(w, taskId, args = texts()) {
  await w.taskTurn(taskId, O.completed, async () => { accepted(await giveUp(w, taskId, args), 'give up') })
  return args
}
/** Waking records about a task that are no ordinary follow-up, move or request: the notices of its failures. */
const ORDINARY = /^(?:move:|exchange:|wake:|unhandled:|\[)/
const notices = (w, manager, taskId) => w.managerLane(manager, taskId).filter((r) => r.wake && !ORDINARY.test(r.key))
/** What a manager reads of them over its next turns. */
async function reads(w, manager, taskId, turns = 2) {
  const got = []
  for (let i = 0; i < turns; i += 1) got.push(...await w.projectTurn(manager))
  return got.filter((r) => r.wake && !ORDINARY.test(r.key) && r.text.includes(taskId))
}
const reminders = async (w, taskId, turns = 3) => {
  const got = []
  for (let i = 0; i < turns; i += 1) got.push(...await w.taskTurn(taskId))
  return got.filter((r) => r.wake)
}
const move = (w, taskId, from, to) => w.manage(from, W1.update, { id: taskId, project_id: to })
async function unchanged(w, label, run) {
  const before = w.frozen()
  const out = await run()
  assert.equal(w.frozen(), before, label + ': nothing changed')
  return out
}

// --------------------------------------------------------------------------------------------- G1: the tool

for (const [who, manager, taskId] of [['a Project', P.own, T1.own], ['Default', P.default, T1.def]]) {
  test('G1a a task of ' + who + ' gives up: the answer is its own card with failure {cause give-up}; its status, sessions, workers and owner\'s cards are untouched, and its manager alone is woken once with id, title, reason and progress', async (t) => {
    const w = await led(t)
    await w.worker(taskId, WORKER, 'running')
    const before = w.task(taskId)
    const bindings = json(w.doc().bindings)
    const args = texts()
    const out = accepted(await giveUp(w, taskId, args))
    assert.equal(out.task?.id, taskId, json(out))
    assert.equal(out.failure?.cause, 'give-up', json(out))
    const after = w.task(taskId)
    assert.deepEqual([after.status, after.block ?? null, after.taskSessionId, json(w.doc().bindings)], [before.status, before.block ?? null, before.taskSessionId, bindings])
    assert.deepEqual([w.questions(), w.io.order, w.io.workers.get(WORKER)], [[], [], 'running'], 'no owner card, nothing stopped')
    const got = await reads(w, manager, taskId)
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
    for (const part of [taskId, before.title, args.reason, args.progress]) assert.ok(got[0].text.includes(part), part + ': ' + got[0].text)
    for (const other of [P.root, P.sib, P.child, P.own, P.default].filter((x) => x !== manager)) assert.deepEqual(notices(w, other, taskId), [], other)
  })
}

test('G1b BVA: reason and progress of 1 and 4000 characters are taken; missing, blank, non-string and 4001 are invalid-input naming the field; an extra field too; nothing changes', async (t) => {
  const w = await led(t)
  accepted(await giveUp(w, T1.own, { reason: 'x', progress: 'y' }))
  accepted(await giveUp(w, T1.own2, { reason: 'word '.repeat(MAX / 5), progress: 'done '.repeat(MAX / 5) }))
  const good = texts()
  for (const field of ['reason', 'progress']) for (const [label, value] of [['missing', undefined], ['empty', ''], ['blank', ' \n '], ['a number', 7], ['4001', 'x'.repeat(MAX + 1)]]) {
    const { [field]: _dropped, ...rest } = good
    refused(await unchanged(w, field + ' ' + label, () => giveUp(w, T1.sib, value === undefined ? rest : { ...good, [field]: value })), C.invalid, field, field + ' ' + label)
  }
  for (const extra of ['status', 'cause', 'projectId']) refused(await unchanged(w, extra, () => giveUp(w, T1.sib, { ...good, [extra]: 'fbtest' })), C.invalid, extra, extra)
})

test('G1c another task\'s id is task-not-owned; a closed task and one being closed are refused; nothing changes; no manager has the tool', async (t) => {
  const gate = Promise.withResolvers()
  const w = await led(t)
  refused(await unchanged(w, 'foreign', () => w.own(T1.own, W1.giveUp, { taskId: T1.own2, ...texts() })), C.notOwned, undefined, 'foreign')
  await w.worker(T1.own, WORKER, 'running')
  w.io.stopPlan.set(WORKER, () => gate.promise)
  const info = await w.taskInfoOf(T1.own)
  const asOwn = () => w.callProject(info, W1.giveUp, { taskId: T1.own, ...texts() })
  const closing = w.manage(P.own, W1.update, { id: T1.own, status: S.dropped })
  await w.settle(12)
  const during = await asOwn()
  assert.equal(during?.ok, false, 'closing: ' + json(during))
  gate.resolve()
  accepted(await closing, 'the close')
  assert.equal((await asOwn())?.ok, false, 'closed')
  assert.deepEqual(notices(w, P.own, T1.own), [])
  for (const manager of [P.default, P.own]) assert.equal((await w.infoOf(manager)).tools.has(W1.giveUp), false)
})

test('G1d the wording gives the order: ask the Project manager first, give up only when that cannot solve it; a manager\'s guide says what to do when a task gives up', async (t) => {
  const w = await led(t)
  const text = (await w.taskInfoOf(T1.own)).tools.get(W1.giveUp).description
  assert.match(text, /\btaskboard_ask_project\b/, text)
  assert.match(text, /\bfirst\b|\bonly (?:when|if|after)\b/i, text)
  for (const manager of [P.own, P.default]) assert.match(guideText(await w.infoOf(manager)), /\bg(?:i|a)ves? up\b|\bgiven up\b|\bgive-up\b/i)
})

// ------------------------------------------------------------------------------- G2: one incident, one notice

const SECOND = Object.freeze({
  'a second give-up': (w) => giveUp(w, T1.own),
  'the turn\'s own abnormal end': (w) => w.taskTurn(T1.own, O.interrupted, undefined, withCode),
  'three more completed turns': async (w) => { for (let i = 0; i < 5; i += 1) await w.taskTurn(T1.own) },
})
for (const [label, second] of Object.entries(SECOND)) for (const read of [false, true]) {
  test('G2a after a give-up its manager has ' + (read ? 'read' : 'not read') + ', ' + label + ' adds no notice', async (t) => {
    const w = await led(t)
    await givesUp(w, T1.own)
    if (read) assert.equal((await reads(w, P.own, T1.own)).length, 1)
    await second(w)
    await w.settle(12)
    assert.equal((await reads(w, P.own, T1.own, 3)).length, read ? 0 : 1)
    assert.equal(new Set(notices(w, P.own, T1.own).map((r) => r.key)).size, 1)
  })
}

/** T1.own's session ends a turn with an error; code undefined: core knew none. */
const failsWith = (w, errorCode, id = T1.own) => w.taskTurn(id, O.interrupted, undefined, errorCode === undefined ? {} : { errorCode })
/** How often manager reads a failure notice of T1.own from now on. */
const told = async (w, manager = P.own) => (await reads(w, manager, T1.own, 3)).length

for (const code of [CODE, undefined]) for (const read of [true, false]) {
  test('G2b the same failure again (' + (code ?? 'no code') + ') is no new notice while nobody tried anew, its first one ' + (read ? 'read' : 'unread') + ': more abnormal turns, a worker\'s events, a restart and a move add none', async (t) => {
    let w = await led(t)
    await w.worker(T1.own, WORKER, 'idle')
    await failsWith(w, code)
    let count = read ? await told(w) : 0
    if (read) assert.equal(count, 1, 'told at first')
    for (let i = 0; i < 2; i += 1) await failsWith(w, code)
    await w.setWorker(WORKER, 'running')
    await w.setWorker(WORKER, 'idle')
    await failsWith(w, code)
    // An unread notice waits in core's durable queue, which this fake loses at a restart: read it first.
    count += await told(w)
    assert.equal(count, 1, 'one in all')
    w = await world(t, { doc: w.doc() })
    await failsWith(w, code)
    assert.equal(await told(w), 0, 'after a restart')
    accepted(await move(w, T1.own, P.own, P.sib))
    await failsWith(w, code)
    assert.deepEqual([await told(w, P.sib), await told(w)], [0, 0], 'after a move')
    assert.deepEqual(await failureOf(w, T1.own, P.sib), { kind: 'turn', ...(code === undefined ? {} : { code }) }, 'still shown')
  })
}

test('G2b the same failure repeated and then moved before it was read reaches the new manager once, however often it repeats there', async (t) => {
  const w = await led(t)
  for (let i = 0; i < 2; i += 1) await failsWith(w, CODE)
  accepted(await move(w, T1.own, P.own, P.sib))
  await failsWith(w, CODE)
  assert.deepEqual([await told(w, P.sib), await told(w)], [1, 0])
})

test('G2e another error code is a new failure: told again after a read notice, and in place of an unread one', async (t) => {
  const w = await led(t)
  await failsWith(w, 'FBTEST_FIRST')
  await failsWith(w, 'FBTEST_SECOND')
  const [newest, ...more] = await reads(w, P.own, T1.own, 3)
  assert.equal(more.length, 0, json(more.map((r) => r.text)))
  assert.deepEqual([newest.text.includes('FBTEST_SECOND'), newest.text.includes('FBTEST_FIRST')], [true, false], newest.text)
  await failsWith(w, 'FBTEST_THIRD')
  assert.equal(withWords(await reads(w, P.own, T1.own, 3), 'FBTEST_THIRD').length, 1)
  await failsWith(w, undefined)
  assert.equal(await told(w), 1, 'from a code to none')
})

test('G2e an abnormal end after the notice of three reminders in vain is another failure, in place of that notice while it is unread', async (t) => {
  const w = await led(t)
  for (let i = 0; i < 4; i += 1) await w.taskTurn(T1.own)
  await failsWith(w, CODE)
  const got = await reads(w, P.own, T1.own, 3)
  assert.deepEqual([got.length, got[0]?.text.includes(CODE)], [1, true])
})

/** What makes the same error a new failure. */
const ANEW = Object.freeze({
  'a completed turn': (w) => w.taskTurn(T1.own),
  'the manager\'s message': (w) => w.act(P.own, A.message, { taskId: T1.own, text: next('again') }),
  'the manager\'s answer': async (w, at) => w.act(P.own, A.answer, { taskId: T1.own, requestId: at.id, text: next('answer') }),
  'the manager\'s start': (w) => w.act(P.own, A.start, { taskId: T1.own }),
  'the manager\'s append': (w) => w.manage(P.own, TB2A.tool.append, { id: T1.own, text: next('addition') }),
  'a manager update of the task': (w) => w.manage(P.own, W1.update, { id: T1.own, note: next('note') }),
  'the owner\'s words in its session': (w) => w.ownerSays(T1.own),
})
for (const [label, anew] of Object.entries(ANEW)) for (const restart of [false, true]) {
  test('G2f after ' + label + (restart ? ' and a restart' : '') + ' the same error is a new failure told once, and repeated again it is not', async (t) => {
    let w = await led(t)
    const at = label.endsWith('answer') ? await w.ask(T1.own) : {}
    await failsWith(w, CODE)
    assert.equal(await told(w), 1, 'precondition: read')
    const out = await anew(w, at)
    if (out && 'ok' in out) accepted(out, label)
    await w.settle(12)
    if (restart) w = await world(t, { doc: w.doc() })
    await failsWith(w, CODE)
    assert.equal(await told(w), 1, 'told anew')
    await failsWith(w, CODE)
    assert.equal(await told(w), 0, 'the repeat')
  })
}

test('G2d a completed turn does not end the incident of three reminders in vain: its unread notice still reaches the manager, once', async (t) => {
  const w = await led(t)
  for (let i = 0; i < 6; i += 1) await w.taskTurn(T1.own)
  assert.equal((await reads(w, P.own, T1.own, 3)).length, 1)
  for (let i = 0; i < 3; i += 1) await w.taskTurn(T1.own)
  assert.equal((await reads(w, P.own, T1.own, 3)).length, 0)
})

test('G2c each kind\'s notice names the task by id and title and says why: core\'s error code of a turn end, of a failed first turn and of a failed start; three reminders', async (t) => {
  const w = await on(t, { doc: fixture({ led: LED }) })
  await w.taskTurn(T1.own, O.interrupted, undefined, withCode)
  for (let i = 0; i < 4; i += 1) await w.taskTurn(T1.own2)
  const first = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id
  await w.taskTurn(first, O.interrupted, undefined, withCode)
  w.planTaskEnsure(() => ({ reject: 'fbtest-start-code' }))
  const failed = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id
  await w.settle(12)
  const got = await w.projectTurn(P.own)
  for (const [taskId, why] of [[T1.own, CODE], [T1.own2, /\b(?:3|three)\b/], [first, CODE], [failed, 'fbtest-start-code']]) {
    const mine = got.filter((r) => r.wake && !ORDINARY.test(r.key) && r.text.includes(taskId))
    assert.equal(mine.length, 1, taskId + ': ' + json(mine.map((r) => r.text)))
    assert.ok(mine[0].text.includes(w.task(taskId).title), mine[0].text)
    if (typeof why === 'string') assert.ok(mine[0].text.includes(why), mine[0].text)
    else assert.match(mine[0].text, why)
  }
})

// ------------------------------------------------------------------------ G3: quiet until it was dealt with

test('G3a after a give-up the task gets no follow-up at its turn ends, nor after a restart, a worker\'s change, its manager\'s reading or a move', async (t) => {
  const w = await led(t)
  await w.worker(T1.own, WORKER, 'idle')
  await givesUp(w, T1.own)
  const quiet = async (world, label) => assert.deepEqual((await reminders(world, T1.own)).map((r) => r.text), [], label)
  await quiet(w, 'turn ends')
  await w.setWorker(WORKER, 'running')
  await w.setWorker(WORKER, 'idle')
  await quiet(w, 'a worker\'s change')
  await reads(w, P.own, T1.own)
  await quiet(w, 'read by its manager')
  const later = await world(t, { doc: w.doc() })
  await quiet(later, 'a restart')
  accepted(await move(later, T1.own, P.own, P.sib))
  await quiet(later, 'a move')
  assert.equal((await failureOf(later, T1.own, P.sib)).kind, 'give-up')
})

const manages = (action, args) => (w) => w.act(P.own, action, { taskId: T1.own, ...args })
/** Every act that deals with a give-up: how it is arranged before it, the act, and whether the task then waits. */
const DEALT = Object.freeze({
  'the manager\'s message': { act: manages(A.message, { text: 'fbtest go on' }) },
  'the manager\'s answer': { before: async (w, at) => { at.id = (await w.ask(T1.own)).id }, act: (w, at) => w.act(P.own, A.answer, { taskId: T1.own, requestId: at.id, text: 'fbtest answer' }) },
  'the manager\'s append': { act: (w) => w.manage(P.own, TB2A.tool.append, { id: T1.own, text: next('addition') }) },
  'the manager\'s start': { act: manages(A.start, {}) },
  'a manager update of the task': { act: (w) => w.manage(P.own, W1.update, { id: T1.own, note: next('note') }) },
  'the owner\'s answer to an escalation': {
    before: async (w, at) => { at.id = (await w.ask(T1.own)).id },
    act: async (w, at) => { accepted(await w.act(P.own, A.escalate, { taskId: T1.own, requestId: at.id, reason: 'fbtest reason', ownerQuestion: QUESTION })); await w.ownerAnswers(); return { ok: true } },
  },
  'the owner\'s words in its session': { act: async (w) => { await w.ownerSays(T1.own); return { ok: true } } },
  'a Send back': {
    before: async (w) => accepted(await w.manage(P.own, W1.update, { id: T1.own, status: S.awaitingReview, review: REVIEW })),
    act: (w) => w.ownerPost(ROUTE.sendBack, { taskId: T1.own, reviewId: w.task(T1.own).review.id, feedback: 'fbtest again' }),
  },
  'a Reopen': {
    act: async (w) => { accepted(await w.manage(P.own, W1.update, { id: T1.own, status: S.dropped })); return w.ownerPost(ROUTE.reopen, { taskId: T1.own, expectedVersion: w.task(T1.own).version, instruction: 'fbtest go on' }) },
  },
  'the task blocking itself': { act: (w) => w.own(T1.own, 'taskboard_block_own', { taskId: T1.own, block: FAR }), waits: true },
  'the task submitting': { act: (w) => w.own(T1.own, 'taskboard_submit_own', { taskId: T1.own, review: REVIEW }), waits: true },
})
for (const [label, { before = async () => {}, act, waits = false }] of Object.entries(DEALT)) {
  test('G3b ' + label + ' deals with a give-up: leadFailure is gone, ' + (waits ? 'the task waits as usual' : 'follow-ups return') + ', and a later give-up is a new incident told once', async (t) => {
    const w = await led(t)
    const at = {}
    await before(w, at)
    await givesUp(w, T1.own)
    await reads(w, P.own, T1.own)
    accepted(await act(w, at), label)
    await w.settle(12)
    assert.equal(await failureOf(w, T1.own), undefined)
    const got = await reminders(w, T1.own)
    if (!waits) assert.ok(got.length > 0, 'the task hears again')
    const args = await givesUp(w, T1.own)
    assert.equal(withWords(await reads(w, P.own, T1.own, 3), args.reason).length, 1, 'a new incident')
  })
}

test('G3b a step the task takes deals with its give-up', async (t) => {
  const w = await led(t)
  const { id, left } = await procedureTask(w)
  await givesUp(w, id)
  assert.equal((await failureOf(w, id)).kind, 'give-up')
  accepted(await w.own(id, W1.step, { taskId: id, stepId: left, action: 'done' }))
  await w.settle(12)
  assert.equal(await failureOf(w, id), undefined)
  assert.ok((await reminders(w, id)).length > 0)
})

// ----------------------------------------------------------------------------- G4: a move before it was read

/** What fails, the task it is, and the words its notice must carry. */
const FAILS = Object.freeze({
  'a give-up': async (w) => { const { reason } = await givesUp(w, T1.own); return { id: T1.own, words: reason } },
  'an abnormal turn end': async (w) => { await w.taskTurn(T1.own, O.interrupted, undefined, withCode); return { id: T1.own, words: CODE } },
  'a failed start': async (w) => { w.planTaskEnsure(() => ({ reject: 'fbtest-start-code' })); const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]; await w.settle(12); return { id, words: 'fbtest-start-code' } },
})
for (const [label, fail] of Object.entries(FAILS)) for (const queued of [true, false]) {
  test('G4a ' + label + ' unread at a move (' + (queued ? 'queued at core' : 'still in the board, published after a restart') + ') reaches the new manager once with its reason, the old one never', async (t) => {
    let w = await on(t, { doc: fixture({ led: LED }) })
    if (!queued) w.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest busy'), { code: 'fbtest-busy' }) }
    const { id, words } = await fail(w)
    assert.equal(notices(w, P.own, id).length, queued ? 1 : 0, 'precondition: where it waits')
    accepted(await move(w, id, P.own, P.sib))
    if (!queued) w = await on(t, { doc: w.doc() })
    const got = await reads(w, P.sib, id, 3)
    assert.equal(withWords(got, words).length, 1, json(got.map((r) => r.text)))
    assert.deepEqual((await reads(w, P.own, id, 3)).map((r) => r.text), [], 'the old manager')
  })
}

for (const [label, fail] of Object.entries(FAILS)) {
  test('G4b ' + label + ' moved A to B and back unread is read once, by A; one its first manager had read is told to nobody again', async (t) => {
    const w = await on(t, { doc: fixture({ led: LED }) })
    const { id, words } = await fail(w)
    accepted(await move(w, id, P.own, P.sib))
    accepted(await move(w, id, P.sib, P.own))
    assert.equal(withWords(await reads(w, P.own, id, 3), words).length, 1)
    assert.deepEqual((await reads(w, P.sib, id, 3)).map((r) => r.text), [])
    accepted(await move(w, id, P.own, P.sib))
    assert.deepEqual((await reads(w, P.sib, id, 3)).map((r) => r.text), [], 'read already')
  })
}

test('G4c a give-up right after a move commits, before the board\'s move observers run, reaches the new manager once and never the old one', async (t) => {
  const w = await led(t)
  const info = await w.taskInfoOf(T1.own)
  const { global } = w.domain
  const { set } = global
  const args = texts()
  let gaveUp
  global.set = async (doc) => {
    await set(doc)
    if (!gaveUp && doc.tasks.find((x) => x.id === T1.own).project_id === P.sib) gaveUp = w.callProject(info, W1.giveUp, { taskId: T1.own, ...args })
  }
  accepted(await move(w, T1.own, P.own, P.sib))
  accepted(await gaveUp, 'give up in the gap')
  await w.settle(12)
  assert.equal(withWords(await reads(w, P.sib, T1.own, 3), args.reason).length, 1)
  assert.deepEqual((await reads(w, P.own, T1.own, 3)).map((r) => r.text), [])
})

// ----------------------------------------------------------------------------------------- G5: no path, no secret

/** Text that must not survive, inside a sentence whose other words must. */
const SECRETS = Object.freeze([
  ['an absolute path', 'see /Users/fbtest/private/report.txt now', ['/Users/fbtest', 'private/report']],
  ['a path in brackets and quotes', 'open ("/etc/fbtest/shadow") now', ['/etc/fbtest', 'fbtest/shadow']],
  ['a path after an equals sign', 'cwd=/Volumes/fbtest/repo now', ['/Volumes/fbtest', 'fbtest/repo']],
  ['a file URL', 'at file:///Users/fbtest/secret.md now', ['Users/fbtest']],
  ['a home path', 'in ~/fbtest/.ssh/id_rsa now', ['~/fbtest', '.ssh']],
  ['a Windows path', 'in C:\\Users\\fbtest\\secret.txt now', ['Users\\fbtest', 'secret.txt']],
  ['a Windows path with slashes', 'in C:/Users/fbtest/secret.txt now', ['Users/fbtest']],
  ['a bearer token', 'sent Authorization: Bearer abcDEF123456fbtest now', ['abcDEF123456fbtest']],
  ['an API key', 'key sk-fbtest0123456789abcdefABCDEF now', ['0123456789abcdef']],
  ['password=', 'with password=hunter2fbtest now', ['hunter2fbtest']],
  ['a JSON password', 'with {"password": "hunter2fbtest"} now', ['hunter2fbtest']],
  ['credentials in a URL', 'at https://fbuser:hunter2fbtest@db.example.com/x now', ['hunter2fbtest']],
])
for (const field of ['reason', 'progress']) {
  test('G5a paths and credentials in a give-up\'s ' + field + ' are on no lane, no card and no stored board, while the words around them are', async (t) => {
    const left = []
    for (const [label, text, gone] of SECRETS) {
      const w = await led(t)
      const marker = next('kept')
      accepted(await giveUp(w, T1.own, { ...texts(), [field]: marker + ' ' + text }), label)
      const notice = (await reads(w, P.own, T1.own)).map((r) => r.text).join('\n')
      assert.ok(notice.includes(marker), label + ': the words stay: ' + notice)
      const everywhere = { notice, lane: json(w.io.project), card: json([await failureOf(w, T1.own), w.task(T1.own)]), board: json(w.doc()) }
      for (const [where, value] of Object.entries(everywhere)) for (const part of gone) if (value.includes(part) || value.includes(json(part).slice(1, -1))) left.push(label + ' in the ' + where + ': ' + part)
    }
    assert.deepEqual(left, [])
  })
}

test('G5b ordinary words, relative names, task ids and the host of a URL stay readable', async (t) => {
  const w = await led(t)
  const kept = ['src/app/index.js', 'and/or', 'README.md', T1.own2, 'api.example.com', '24/7', 'npm run test:changed', '数据库 迁移失败', 'token budget']
  accepted(await giveUp(w, T1.own, { reason: 'fbtest ' + kept.join(' , ') + ' https://api.example.com/v1 ', progress: 'fbtest 2/3 done' }))
  const [notice] = await reads(w, P.own, T1.own)
  for (const part of [...kept, '2/3']) assert.ok(notice.text.includes(part), part + ': ' + notice.text)
})

// ---------------------------------------------------------------- G6: what changed before the notice was read

for (const [label, fail] of Object.entries(FAILS).slice(0, 2)) {
  test('G6a the notice of ' + label + ' read after the owner stopped the task says so and that messages are refused until the owner continues, and advises no message; after a manager\'s own stop it names resume', async (t) => {
    const w = await led(t)
    const { words } = await fail(w)
    await w.taskTurn(T1.own, O.stopped)
    const [notice, ...more] = await reads(w, P.own, T1.own)
    assert.equal(more.length, 0)
    assert.ok(notice.text.includes(words), notice.text)
    assert.match(notice.text, /\bowner\b[^.]*\bstopped\b|\bstopped by the owner\b/i, notice.text)
    assert.match(notice.text, /\brefused\b/i, notice.text)
    assert.doesNotMatch(notice.text, /action: "(?:message|resume)"/, notice.text)
    const other = await led(t)
    await fail(other)
    accepted(await other.act(P.own, A.stop, { taskId: T1.own }))
    const [mine] = await reads(other, P.own, T1.own)
    assert.match(mine.text, /\bresume\b/, mine.text)
  })
}

test('G6b a session that completed a turn before its failure notice was read: its manager is told nothing, and leadFailure is gone; the same end unanswered is told', async (t) => {
  const w = await led(t)
  for (const id of [T1.own, T1.own2]) await w.taskTurn(id, O.interrupted, undefined, withCode)
  await w.taskTurn(T1.own)
  await w.settle(12)
  const got = await w.projectTurn(P.own)
  const about = (id) => got.filter((r) => r.wake && !ORDINARY.test(r.key) && r.text.includes(id)).length
  assert.deepEqual([about(T1.own), about(T1.own2), await failureOf(w, T1.own)], [0, 1, undefined])
})

// ----------------------------------------------------------------------------------------- G7: lost messages

/** One worker turn-finished offered to the board's interceptor as core does, its release refused. */
async function workerReturns(w, text) {
  const payload = { sessionId: WORKER, outcome: 'completed', finalMessage: { text, truncated: false }, assignment: { id: 'fbtest-asg', purpose: 'work' }, turnFinal: { version: 1, turnId: next('turn'), sequence: 1, reason: 'completed', message: { text, truncated: false } } }
  const source = { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, serverName: TARGET.serverName, name: TARGET.name }
  const event = { source, eventId: next('event'), mailboxGeneration: 'fbtest-mailbox', sequence: 1, type: 'turn-finished', at: Date.now(), sourceSessionId: WORKER, correlationId: null, payload, payloadDigest: 'fbtest-digest' }
  const { handler } = w.state.intercepts.filter(({ registration }) => registration.types.includes(event.type) && (registration.filter?.(event) ?? true))[0]
  await handler(event, { accept: async () => true, commit: async (send) => send(), release: async () => false })
  await w.settle(12)
}
for (const queued of [true, false]) {
  test('G7a a worker\'s report of a task without a session, unread by its manager (' + (queued ? 'queued at core' : 'still in the board') + ') when the task moves, reaches the new manager once and wakes nobody; the old one never gets it', async (t) => {
    let w = await world(t)
    await w.worker(T1.own, WORKER, 'idle')
    if (!queued) w.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest busy'), { code: 'fbtest-busy' }) }
    const report = next('worker report')
    await workerReturns(w, report)
    const waiting = w.managerLane(P.own, T1.own).filter((r) => json(r).includes(report))
    assert.equal(waiting.length, queued ? 1 : 0, 'precondition: where it waits')
    accepted(await move(w, T1.own, P.own, P.sib))
    if (!queued) w = await world(t, { doc: w.doc() })
    const over = async (manager) => { const got = []; for (let i = 0; i < 3; i += 1) got.push(...await w.projectTurn(manager)); return withWords(got, report).filter((r) => !ORDINARY.test(r.key)) }
    const got = await over(P.sib)
    assert.deepEqual(got.map((r) => r.wake), [false], json(got.map((r) => r.text)))
    assert.deepEqual((await over(P.own)).map((r) => r.text), [])
  })
}

/** A world whose core cuts the task session's running turn when the board stops it for a close, and whose card store then lets the close go on or refuses it. */
async function cutWorld(t, refuses) {
  let w
  w = await led(t, {
    member: (core) => ({
      ...core,
      taskSessions: { ...core.taskSessions, async stopActivity(taskId) { const out = await core.taskSessions.stopActivity(taskId); await w.taskTurn(taskId, O.interrupted); return out } },
      taskCards: { ...core.taskCards, withdrawTask: async (taskId) => (refuses ? { ok: false, code: 'fbtest-cards-busy' } : { ok: true, taskId, cards: [] }) },
    }),
  })
  return w
}
const CLOSES = Object.freeze({
  'its manager\'s done': (w) => w.manage(P.own, W1.update, { id: T1.own, status: S.done }),
  'its manager\'s drop': (w) => w.manage(P.own, W1.update, { id: T1.own, status: S.dropped }),
  'the owner\'s Drop': (w) => w.ownerPost(ROUTE.drop, { taskId: T1.own, expectedVersion: w.task(T1.own).version }),
})
for (const [label, close] of Object.entries(CLOSES)) {
  test('G7b ' + label + ' cuts the session\'s turn: refused, its manager is told once that the task has no working lead; standing, it is told of no failure', async (t) => {
    const w = await cutWorld(t, true)
    const out = await close(w)
    assert.equal(out?.ok, false, 'precondition: the close is refused: ' + json(out))
    await w.settle(12)
    assert.ok(![S.done, S.dropped].includes(w.task(T1.own).status), 'precondition: still open')
    assert.equal((await reads(w, P.own, T1.own, 3)).length, 1)
    assert.ok(await failureOf(w, T1.own))
    const other = await cutWorld(t, false)
    accepted(await close(other))
    await other.settle(12)
    const got = await reads(other, P.own, T1.own, 3)
    assert.deepEqual(got.filter((r) => /abnormal|cut|gave up|no working lead/i.test(r.text)).map((r) => r.text), [])
  })
}

// ------------------------------------------------------------------------------------------------ G8: leadFailure

test('G8a leadFailure is {kind turn, code} for an abnormal end with core\'s code, {kind turn} without one, {kind start, code} for a failed start and {kind give-up, reason} for a give-up; none once closed', async (t) => {
  const w = await on(t, { doc: fixture({ led: LED }) })
  await w.taskTurn(T1.own, O.interrupted, undefined, withCode)
  await w.taskTurn(T1.own2, O.interrupted)
  const { reason } = await givesUp(w, T1.def)
  w.planTaskEnsure(() => ({ reject: 'fbtest-start-code' }))
  const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  await w.settle(12)
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn', code: CODE })
  assert.deepEqual(await failureOf(w, T1.own2), { kind: 'turn' })
  assert.deepEqual(await failureOf(w, T1.def, P.default), { kind: 'give-up', reason })
  assert.deepEqual(await failureOf(w, id), { kind: 'start', code: 'fbtest-start-code' })
  accepted(await w.manage(P.default, W1.update, { id: T1.def, status: S.done }))
  assert.equal(await failureOf(w, T1.def, P.default), undefined)
})
