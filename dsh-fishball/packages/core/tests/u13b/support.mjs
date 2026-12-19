/**
 * U13b test support: boots core with its declared taskboard dependency (resolved through fishball-test-helpers'
 * workspace catalogue, never a cross-workspace source path), and reads main/task logs, model requests, the wake
 * queue, the stored board and the asks routes through their public surfaces. Only the scripted model and the
 * test home are harnesses; no behaviour under test is mocked.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { bootCore } from '../support/core-world.mjs'
import { packageByName } from 'fishball-test-helpers/packages'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { WAKE_ORIGIN, WAKE_SOURCE, decodeWakeSource } from 'fishball-shared/wake-source'
import { C01 } from '../c01/names.mjs'
import { C05 } from '../c05/names.mjs'

const TASKBOARD = packageByName('fishball-taskboard')
const EXTENSION = path.join(import.meta.dirname, 'world.mjs')
export const U13B = Object.freeze({
  extension: EXTENSION,
  route: Object.freeze({
    events: '/api/fishball/asks/events', answer: '/api/fishball/asks/answer', deckClose: '/api/fishball/asks/deck-close',
    board: '/api/fishball-taskboard/board', post: 'POST', ok: 200,
    closedByAnswer: C05.route.closedByAnswer, closed: C05.route.closed,
  }),
  copy: C05.record,
  native: C05.native,
  wake: Object.freeze({ kind: WAKE_SOURCE.kind, cardAnswer: WAKE_ORIGIN.cardAnswer, deckClose: WAKE_ORIGIN.deckClose, board: WAKE_ORIGIN.board }),
  tools: Object.freeze({ ask: C05.tools.ask, read: 'taskboard_read', add: 'taskboard_add', update: 'taskboard_update', append: 'taskboard_append' }),
  dsh: C05.dsh,
  budget: Object.freeze({ untilMs: 30_000, pollMs: 100, quietMs: 800, frameMs: 10_000, testMs: 180_000 }),
  fixture: Object.freeze({ timeHookMs: 24 * 60 * 60 * 1000, reasonTime: 'u13b fixture wait', reasonDependency: 'u13b fixture dependency' }),
})

export const text = (value) => ({ type: U13B.dsh.text, text: value })
export const marker = (label) => 'u13b:' + label + ':' + randomUUID()
export const count = (value, needle) => String(value ?? '').split(needle).length - 1
export const contentText = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))
export const wakeItems = (event) => decodeWakeSource(event.data)
export const wakeOrigins = (event) => wakeItems(event).map((item) => item.origin)
export const eventText = (event) => contentText((event.data?.message?.content ?? event.data?.content ?? []))
export const turnOfEvent = (log, seq) => {
  const start = log.filter((e) => e.type === U13B.dsh.turnStart && e.seq <= seq).at(-1)
  assert.ok(start, 'turn/start before event #' + seq)
  return start.data.turn
}

/** Asserts no unique marker appears in a value (objects/arrays are serialized whole). */
export function assertNoMarkers(value, markers, where) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value)
  for (const needle of markers) assert.ok(!serialized.includes(needle), where + ': leaked ' + JSON.stringify(needle))
}

/** Boots one isolated DSH world with core and its declared taskboard dependency; registers stop on t.after. */
export async function bootU13b(t) {
  const h = await bootCore(undefined, {
    packages: [{ dir: TASKBOARD.abs, name: TASKBOARD.name, selected: false }],
    extension: EXTENSION,
    overlay: [{ id: TASKBOARD.name, config: { taskSessions: true } }],
    profileConfig: { wake: { quietWindowSeconds: 0 } },
  })
  t.after(() => h.stop())
  const main = (await h.call('ensure')).id
  return { h, main }
}

/** Runs one main tool turn through the scripted model's real tool path and answers the parsed tool result. */
export async function mainTool(h, tool, args) {
  const out = await h.call('managerCall', { tool, args })
  assert.equal(out.result?.isError, false, tool + ' succeeds: ' + JSON.stringify(out.result))
  return JSON.parse(out.result.text)
}

/** A quiet board task with its own bound task Session: blocked on a far time hook, or on another task. */
export async function createQuietTask(h, label, { dependencyOn } = {}) {
  const title = marker('task ' + label)
  const block = dependencyOn
    ? { reason: U13B.fixture.reasonDependency, hook: { kind: 'dependency', taskId: dependencyOn } }
    : { reason: U13B.fixture.reasonTime, hook: { kind: 'time', at: new Date(Date.now() + U13B.fixture.timeHookMs).toISOString() } }
  const added = await mainTool(h, U13B.tools.add, { tasks: [{ title, goal: 'u13b fixture goal', criteria: 'u13b fixture criteria', background: 'u13b fixture background', status: 'blocked', block }] })
  assert.equal(added.ok, true, 'taskboard_add success: ' + JSON.stringify(added))
  const created = added.created[0]
  assert.equal(created.title, title, 'created title')
  assert.equal(created.handoff?.ok, true, 'the task handoff binds its Session: ' + JSON.stringify(created))
  assert.equal(typeof created.handoff.taskSessionId, 'string', 'task Session id')
  await h.call('idle', { sessionId: created.handoff.taskSessionId })
  return { taskId: created.id, sessionId: created.handoff.taskSessionId, title }
}

/** Two consecutive owner direct chat turns in a task Session with unique facts and different reply markers. */
export async function twoDirectChats(h, task, label) {
  const facts = [marker(label + ' fact one'), marker(label + ' fact two')]
  const replies = [marker(label + ' reply one'), marker(label + ' reply two')]
  for (const [index, fact] of facts.entries()) {
    const requests = await h.call('turn', { sessionId: task.sessionId, scripts: [[{ text: replies[index] }]], text: fact })
    assert.ok(requests.some((r) => r.texts.includes(fact)), 'the task model receives direct chat ' + (index + 1))
  }
  return { facts, replies }
}

export async function sessionLog(h, sessionId) { return h.call('logEvents', { sessionId }) }
export async function mainState(h, main) { return h.call('c05Main', { sessionId: main }) }
export async function mainRequestDigests(h, main) { return h.call('requests', { sessionId: main }) }
export async function promptContextsOf(h, main) {
  const contexts = await h.call('promptContexts', { sessionId: main })
  assert.ok(Array.isArray(contexts), 'promptContexts answers an array')
  return contexts
}
export async function recordsOf(h, main) { return h.call('c05Records', { sessionId: main }) }
export async function nativesOf(h, main) { return h.call('c05Natives', { sessionId: main }) }
export async function answerCopiesOf(h, main) {
  const out = await h.call('c05Query', { sessionId: main })
  assert.ok(Array.isArray(out.value), 'answerCopies resolves to an array: ' + JSON.stringify(out))
  return out.value
}
export async function ownerInputOf(h, sessionId, turn) {
  const out = await h.call('c05OwnerInput', { sessionId, turn })
  assert.equal(out.thrown, undefined, 'ownerInputBlocks succeeds: ' + JSON.stringify(out))
  assert.ok(Array.isArray(out.value), 'ownerInputBlocks answers an array: ' + JSON.stringify(out))
  return out.value
}

/** The core wake queue file under the test home: raw JSON text and its parsed state. */
export async function readWakeQueue(h) {
  const files = await Array.fromAsync(fs.glob('**/fishball_core_wake_queue.json', { cwd: h.home }))
  if (files.length === 0) return { raw: '', state: null }
  const raw = await fs.readFile(path.join(h.home, files[0]), 'utf8')
  return { raw, state: JSON.parse(raw).global }
}
/** The task board's stored domain file under the test home, raw JSON text. */
export async function readStoredBoard(h) {
  const files = await Array.fromAsync(fs.glob('**/fishball_task_scopes_v4.json', { cwd: h.home }))
  assert.ok(files.length > 0, 'the task board has a stored domain file')
  return fs.readFile(path.join(h.home, files[0]), 'utf8')
}

export async function fileTaskCard(h, task, questions) {
  const filed = await h.call('cardCall', { sessionId: task.sessionId, via: C01.via.definition, name: U13B.tools.ask, args: { [C01.argument]: task.taskId, questions } })
  assert.equal(filed.threw, false, 'the task files its own card: ' + JSON.stringify(filed))
  assert.equal(typeof filed.value?.cardId, 'string', 'the card tool answers a cardId')
  return filed.value.cardId
}
/** The first asks frame, the task's card and its own round/version. */
export async function cardRound(h, task, cardId) {
  const probe = await JsonSseProbe.world(h, U13B.route.events)
  let frame
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, U13B.budget.frameMs), 'a frame on ' + U13B.route.events)
    frame = probe.messages[0]
  } finally { await probe.close() }
  const card = frame.cards.find((item) => item.cardId === cardId)
  const deck = (frame.decks ?? []).find((item) => item.sessionId === task.sessionId)
  assert.ok(card, 'the frame lists the task card: ' + JSON.stringify(frame.cards))
  assert.deepEqual({ sessionId: card.sessionId, taskId: card.taskId }, { sessionId: task.sessionId, taskId: task.taskId }, 'the card names its task issuer')
  assert.ok(deck?.deckId, 'the task issuer has its own round: ' + JSON.stringify(frame.decks))
  return { card, deckId: deck.deckId, version: card.version }
}
export function submissionOf(task, round, cardId, answers, submissionId = randomUUID()) {
  return { sessionId: task.sessionId, deckId: round.deckId, submissionId, cards: [{ cardId, version: round.version, answers }] }
}
export async function postJson(h, route, body) {
  const response = await h.request(route, { method: U13B.route.post, body })
  return { status: response.status, json: response.json }
}
export const postAnswer = (h, body) => postJson(h, U13B.route.answer, body)
export const closeDeck = (h, sessionId, deckId) => postJson(h, U13B.route.deckClose, { sessionId, deckId })

/** Waits until main's durable log holds a copy record of `question`; answers all such records. */
export async function waitForRecord(h, main, question) {
  let found = []
  assert.ok(await until(async () => {
    found = (await recordsOf(h, main)).filter((record) => record.data?.question === question)
    return found.length > 0
  }, U13B.budget.untilMs, U13B.budget.pollMs), 'a copy record for ' + question + ' appears in main\'s durable log')
  return found
}
/** Waits for a task-lane wake user message matching `predicate`; answers the event. */
export async function waitForWake(h, sessionId, predicate, label) {
  let event
  assert.ok(await until(async () => {
    const log = await sessionLog(h, sessionId)
    event = log.find((e) => e.type === U13B.dsh.userMessage && e.data?.source?.kind === U13B.wake.kind && predicate(e, log))
    return Boolean(event)
  }, U13B.budget.untilMs, U13B.budget.pollMs), label)
  return event
}
/** Main history/queue/dynamic context/records/natives/requests carry none of `markers`. */
export async function assertMainCarriesNone(h, main, markers, where) {
  assertNoMarkers(await sessionLog(h, main), markers, where + ': main history')
  assertNoMarkers((await readWakeQueue(h)).raw, markers, where + ': wake queue')
  assertNoMarkers(await promptContextsOf(h, main), markers, where + ': main dynamic context')
  assertNoMarkers(await mainRequestDigests(h, main), markers, where + ': main model requests')
  assertNoMarkers(await recordsOf(h, main), markers, where + ': main durable copy records')
  assertNoMarkers(await nativesOf(h, main), markers, where + ': main native copy messages')
}
