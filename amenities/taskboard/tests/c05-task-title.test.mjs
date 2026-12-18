/**
 * C05 (写入主会话持久问答, DESIGN §41.2 Q8), the board's half (R6): the task port's taskTitle(taskId), which core reads at a
 * task round's close to title main's silent Q&A copy. Written from the split task's requirements only (src/ is a black box).
 *
 * Requirement facts restated:
 * - taskTitle(taskId) answers the card's current title, and null for an unknown id. (Whether it answers synchronously is
 *   not required, so each answer is awaited.)
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C05-TT1 | EP (unknown / non-id inputs) | ids no card has, '', blanks, undefined, null, a number, an object | null |
 * | C05-TT2 | EP (several cards), BVA (title length 1 and 200, Q2's limit) | three cards | each its own title |
 * | C05-TT3 | ST (created -> bound -> renamed -> done -> dropped) | one card through its life | always its current title (a closed card is still a known id) |
 * | C05-TT4 | EP (read only) | answers for a known and an unknown id | no commit, the same document |
 *
 * Level: unit, over the board's real store and service (./v4-support.mjs v4World), as Q04's taskStanding rows.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { STATUS, json, v4World } from './v4-support.mjs'

const SESSION = 'session-fbtest-c05-title'
/** Q2: titles are kept at 200 characters (test data at both ends of the allowed range). */
const TITLE = Object.freeze({ min: 'x', max: 't'.repeat(200), plain: 'fbtest c05 title' })
const UNKNOWN = Object.freeze(['t_00000000-0000-4000-8000-0000000000ff', '', '   ', undefined, null, 42, {}])

const title = async (w, taskId) => w.service.taskPort.taskTitle(taskId)

test('C05-TT0 the task port offers taskTitle', async (t) => {
  const w = await v4World(t)
  assert.equal(typeof w.service.taskPort.taskTitle, 'function')
})

test('C05-TT1 taskTitle of an unknown or non-id task id is null', async (t) => {
  const w = await v4World(t)
  await w.addOne(TITLE.plain)
  for (const taskId of UNKNOWN) assert.equal(await title(w, taskId), null, 'taskTitle(' + json(taskId) + ')')
})

test('C05-TT2 each card answers its own title, at both ends of the title length', async (t) => {
  const w = await v4World(t)
  const ids = {}
  for (const [key, value] of Object.entries(TITLE)) ids[key] = await w.addOne(value)
  for (const [key, value] of Object.entries(TITLE)) assert.equal(await title(w, ids[key]), value, key)
})

test('C05-TT3 the current title through a card\'s life: created, bound, renamed, done, dropped', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest c05 first')
  assert.equal(await title(w, id), 'fbtest c05 first', 'created')
  const out = await w.service.taskPort.bindTaskSession({ taskId: id, taskSessionId: SESSION })
  assert.equal(out?.ok, true, 'precondition: bind ' + json(out))
  assert.equal(await title(w, id), 'fbtest c05 first', 'bound')
  await w.ok({ id, title: 'fbtest c05 renamed' })
  assert.equal(await title(w, id), 'fbtest c05 renamed', 'renamed')
  await w.ok({ id, status: STATUS.done })
  assert.equal(await title(w, id), 'fbtest c05 renamed', 'done')
  await w.ok({ id, status: STATUS.dropped })
  assert.equal(await title(w, id), 'fbtest c05 renamed', 'dropped')
})

test('C05-TT4 taskTitle only reads: no commit, the same document', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne(TITLE.plain)
  const before = { doc: w.doc(), commits: w.commits.length, text: json(w.doc()) }
  for (const taskId of [id, UNKNOWN[0]]) await title(w, taskId)
  await w.tick()
  assert.equal(w.doc(), before.doc, 'the same document')
  assert.equal(json(w.doc()), before.text)
  assert.equal(w.commits.length, before.commits, 'no commit')
})
