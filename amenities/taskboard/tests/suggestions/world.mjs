/** Shared steps of the next-steps system rows (SUG in ./names.mjs): the world, one emptied board, its request and answer. */
import assert from 'node:assert/strict'
import path from 'node:path'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, FIXTURE, MODEL, PROJECT, STATUS, TOOL, WAIT } from '../system/constants.mjs'
import { row } from '../system/cases.mjs'
import { Taskboard, json, worldOptions } from '../system/world.mjs'
import { SUG, SUG_WAIT } from './names.mjs'

/** worldOptions / sharedWorld options of these rows: their ops and the extra providers. */
export const SUG_WORLD = Object.freeze({
  extension: path.join(import.meta.dirname, 'ext.mjs'),
  rows: Object.freeze([{ insert: [{ id: 'fbtest-named-llm', name: path.join(import.meta.dirname, 'named-llm.mjs') }] }]),
})
/** One boot of a scenario; with `manager` the same main session again (its Agent live unless `inactive`). */
export async function bootBoard(boot, { manager, inactive = false, rows = [], env: more = {} } = {}) {
  const env = { ...more, ...(manager === undefined ? {} : { [FAKE_CORE.managerEnv]: manager }) }
  const tb = new Taskboard(await boot(worldOptions({ ...SUG_WORLD, env, rows: [...SUG_WORLD.rows, ...rows] })))
  if (inactive) tb.manager = manager
  else await tb.startManager(manager)
  return tb
}
export const selectModel = (tb, selection) => tb.call('sugSelectModel', { sessionId: tb.manager, selection })
/** One case; afterwards main's model is the default again and no memo is left. */
export function suggestRow(world, id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await fn(tb) } finally {
      await selectModel(tb, MODEL)
      for (const memo of (await tb.read()).memos) await tb.ok(TOOL.memo, { id: memo.id, delete: true })
    }
  })
}

export const stored = async (tb) => (await tb.storedBoard())?.suggestions
export const epochOf = async (tb) => (await stored(tb))?.epoch ?? 0
/** The owner page's read. `lang` null: a read that reports no language. */
export function getSuggestions(tb, { lang = 'en', sessionId = tb.manager } = {}) {
  const query = new URLSearchParams({ ...(sessionId === null ? {} : { sessionId }), ...(lang === null ? {} : { lang }) })
  return tb.get(SUG.route + '?' + query)
}
export async function shown(tb, options) {
  const r = await getSuggestions(tb, options)
  assert.deepEqual([r.status, r.json?.ok, typeof r.json?.epoch, Array.isArray(r.json?.items)], [200, true, 'number', true], r.text)
  if (r.json.phase !== SUG.phase.ready) assert.deepEqual(r.json.items, [], 'items only when ready: ' + r.text)
  return r.json
}
export const titlesOf = (view) => view.items.map((item) => item.title)

/** The stored record once `predicate` holds. */
export async function storedWhen(tb, predicate, label, waitMs = WAIT.untilMs) {
  let last
  const ok = await until(async () => { last = await stored(tb); return last !== undefined && predicate(last) }, waitMs, WAIT.pollMs)
  assert.ok(ok, label + ': ' + json(last))
  return last
}
/** Round `epoch` settled (ready, none or failed), stored and, a moment after its write, read by the page's route. */
export async function settled(tb, epoch, waitMs) {
  const record = await storedWhen(tb, (s) => s.epoch === epoch && SUG.stored.settled.includes(s.phase), 'round ' + epoch + ' settled', waitMs)
  assert.ok(await until(async () => (await shown(tb, { lang: null })).phase !== SUG.phase.loading, WAIT.untilMs, WAIT.pollMs), 'the route answers the settled round')
  return record
}
export const callCount = (tb) => tb.call('judgeCallCount')
export const callsFrom = (tb, from) => tb.call('judgeCalls', { from })
export async function callsWhen(tb, from, count) {
  await until(async () => (await callCount(tb)) >= from + count, WAIT.untilMs, WAIT.pollMs)
  const calls = await callsFrom(tb, from)
  assert.equal(calls.length, count, count + ' request(s): ' + json(calls.map((c) => [c.at, c.user.slice(0, 120)])))
  return calls
}
/** The whole board's requests among `calls`: a Project's own request (PNS 2) never cites a done task of Default. */
export const ofBoard = (calls) => calls.filter((call) => sourcesOf(call).some((s) => s.type === SUG.source.task && s.project === PROJECT.defaultName))
/** Project `id`'s own round settled in the stored board: its request is over, so the next scripted answer is not its. */
export async function projectSettled(tb, id) {
  const phase = async () => (await tb.storedBoard())?.projectSuggestions?.[id]?.phase
  assert.ok(await until(async () => SUG.stored.settled.includes(await phase()), WAIT.untilMs, WAIT.pollMs), 'Project ' + id + ' settled: ' + (await phase()))
}
/** Past the time any due request would have come, still `count` since `from`. */
export async function stillCalls(tb, from, count, why) {
  await sleep(SUG.emptyMs + SUG_WAIT.slackMs / 2)
  assert.equal((await callCount(tb)) - from, count, why)
}

/** A new open task {id, title}: from here no earlier round is live, so requests can be counted. */
export async function openTask(tb, label, extra, project) {
  const title = FIXTURE.title(label)
  return { id: await tb.addOne(title, extra, project), title }
}
export const close = (tb, id, status = STATUS.done) => tb.ok(TOOL.update, { id, status })
export const memo = async (tb, text) => (await tb.ok(TOOL.memo, { text })).memo
/** The id slot of a source in a scripted answer (../system/ext.mjs withSources). */
export const slot = (type, needle) => '{{' + type + ':' + needle + '}}'
export const taskSlot = (task) => slot(SUG.source.task, task.title)
export const pickOf = (title, sourceId, more = {}) => ({ title, sourceId, ...more })
export const answerOf = (...suggestions) => JSON.stringify({ suggestions })
/** One suggestion citing the round's own done task. */
export const oneOf = (title) => (task) => answerOf(pickOf(title, taskSlot(task)))
/** The request's JSON user text. */
export const sourcesOf = (call) => JSON.parse(call.user).sources
export const bytesOf = (call) => Buffer.byteLength(call.system) + Buffer.byteLength(call.user)

/**
 * One whole round: a task opened (`round.task`), then closed as the last open one, `answer` (or answer(task)) scripted.
 * Answers the task, the settled record and every request made for the round.
 */
export async function round(tb, answer, { label = 'round', status } = {}) {
  const task = await openTask(tb, label)
  const before = await epochOf(tb)
  await tb.call('judgeReset')
  await tb.call('judgeAnswers', { answers: [typeof answer === 'function' ? answer(task) : answer] })
  const from = await callCount(tb)
  await close(tb, task.id, status)
  const record = await settled(tb, before + 1)
  return { task, record, from, calls: await callsFrom(tb, from) }
}
/** A round whose request is held in flight: {task, epoch, from}; `tb.call('judgeRelease')` lets it answer. */
export async function heldRound(tb, answer, label = 'held') {
  const task = await openTask(tb, label)
  const epoch = await epochOf(tb) + 1
  await tb.call('judgeReset')
  await tb.call('judgeAnswers', { answers: [{ script: [{ text: typeof answer === 'function' ? answer(task) : answer }], hold: true }] })
  const from = await callCount(tb)
  await close(tb, task.id)
  await callsWhen(tb, from, 1)
  return { task, epoch, from }
}
