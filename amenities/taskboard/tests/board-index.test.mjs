// taskboard_read without taskIds answers an index: the id, title, status and Project of every task in its reach, so a board
// of 90 cards reaches the model whole (DSH cuts the middle out of a longer tool result); a task's details come by its id
// (the owner, 2026-12-25). Black box, from the requirements only: what a manager's tool call returns and its own words;
// world: ./ps1-worker/world.mjs.
// Techniques: EP (main and a Project session; whole board, Project selector, ids), BVA (90 cards against DSH's limit).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, taskRecord, tid } from './tb2a/world.mjs'
import { P, T1, W1, accepted, fixture, json, world } from './ps1-worker/world.mjs'

const S = TB2A.status
/** DSH's own rule for a tool result (dsh-base maxInlineTokens; dsh-token-meter: four characters a token). */
const DSH_INLINE = Object.freeze({ tokens: 12_500, charsPerToken: 4 })
const CARDS = 90
const LONG = Object.freeze({ goal: 'fbtest long goal ', criteria: 'fbtest long criteria ', background: 'fbtest long background ', note: 'fbtest long note ' })
const FIRST = 100
const managers = [['main', P.default], ['a Project session', P.own]]
const read = async (w, manager, args = {}) => accepted(await w.manage(manager, W1.read, args), 'taskboard_read')

/** `count` cards of `project` as his boards have them: a title of 24 characters and about 600 characters of brief. */
const cards = (count, project) => Array.from({ length: count }, (_, i) => taskRecord({
  id: tid(FIRST + i), projectId: project, title: '给设置页的第 ' + String(i + 1).padStart(3, '0') + ' 个部分换新的样式和说明', status: i % 3 === 0 ? S.done : S.blocked,
  ...(i % 3 === 0 ? { closedAt: 1 } : { block: { id: 'block:fbtest-' + i, reason: 'fbtest later', createdAt: 1, hook: { kind: 'time', at: Date.now() + 86_400_000 } } }),
  ...Object.fromEntries(Object.entries(LONG).map(([field, words]) => [field, words.repeat(8)])),
}))

for (const [label, manager] of managers) {
  test('IDX-BVA-01 ' + label + ' reads a board of ' + CARDS + ' cards: every card\'s id, title and status is in the answer, which DSH hands to the model uncut', async (t) => {
    const seeded = cards(CARDS, manager)
    const w = await world(t, { doc: fixture({ tasks: seeded }) })
    const answer = await read(w, manager)
    const shown = new Map(answer.tasks.map((task) => [task.id, task]))
    for (const { id, title, status } of seeded) assert.deepEqual([shown.get(id)?.title, shown.get(id)?.status], [title, status], id)
    const tokens = Math.ceil(json(answer).length / DSH_INLINE.charsPerToken)
    assert.ok(tokens <= DSH_INLINE.tokens, 'about ' + tokens + ' tokens by DSH\'s count')
  })

  test('IDX-EP-01 ' + label + ': a card in the index is its id, title, status and Project and nothing of its brief; by its id it comes whole', async (t) => {
    const [card] = cards(1, manager)
    const w = await world(t, { doc: fixture({ tasks: [card] }) })
    const whole = await read(w, manager)
    assert.deepEqual(whole.tasks.find((task) => task.id === card.id), { id: card.id, title: card.title, status: card.status, project_id: manager })
    for (const words of Object.values(LONG)) assert.ok(!json(whole).includes(words), 'not in the index: ' + words)
    const [task, ...more] = (await read(w, manager, { taskIds: [card.id] })).tasks
    assert.equal(more.length, 0)
    for (const field of Object.keys(LONG)) assert.equal(task[field], card[field], field)
    for (const field of ['version', 'allowed', 'activity', 'sessions']) assert.ok(Object.hasOwn(task, field), field)
  })

  test('IDX-EP-02 ' + label + ': the tool says that details come by reading a task by its id', async (t) => {
    const w = await world(t)
    const { description, parameters } = (await w.infoOf(manager)).tools.get(W1.read)
    assert.match(description, /\bindex\b[^.]*\bid, title, status\b/)
    assert.match(description, /details\b[^.]*\btaskIds\b/)
    assert.match(json(parameters), /omit for the index/)
  })
}

test('IDX-EP-03 main reads one Project by its selector: the index of that Project\'s direct tasks', async (t) => {
  const w = await world(t)
  const { tasks } = await read(w, P.default, { project: P.sib })
  const { title, status } = w.task(T1.sib)
  assert.deepEqual(tasks, [{ id: T1.sib, title, status, project_id: P.sib }])
})

test('IDX-EP-04 a task whose own session stopped abnormally says so in the index', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  await w.taskTurn(T1.own, W1.outcome.interrupted)
  const [entry] = (await read(w, P.own)).tasks.filter((task) => task.id === T1.own)
  const [whole] = (await read(w, P.own, { taskIds: [T1.own] })).tasks
  assert.ok(whole.leadFailure, 'precondition')
  assert.deepEqual(entry.leadFailure, whole.leadFailure)
})
