/**
 * L13 test support: boots core with its declared taskboard dependency through fishball-test-helpers' workspace
 * catalogue, drives the real main tools and owner routes, reads the stored board, the wakes queue and Session logs
 * through public surfaces, and provides semantic guidance assertions (concept groups over sentences/paragraphs,
 * never whole-sentence equality).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { bootCore } from '../support/core-world.mjs'
import { packageByName } from 'fishball-test-helpers/packages'
import { until } from 'fishball-test-helpers/wait'

const TASKBOARD = packageByName('fishball-taskboard')
export const L13 = Object.freeze({
  route: Object.freeze({ approve: '/api/fishball-taskboard/approve', drop: '/api/fishball-taskboard/drop', board: '/api/fishball-taskboard/board', post: 'POST', ok: 200 }),
  tool: Object.freeze({
    read: 'taskboard_read', add: 'taskboard_add', update: 'taskboard_update',
    reportOwn: 'taskboard_report_own', submitOwn: 'taskboard_submit_own',
  }),
  status: Object.freeze({ blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped' }),
  /** The phases of the board's suggestion record that a later write of its own follows. */
  suggesting: Object.freeze(['pending', 'running']),
  /** Keys that would mean a transcript, history or process payload is exposed on the task record. */
  forbiddenKeys: Object.freeze(['transcript', 'transcripts', 'rawTranscript', 'sessionLog', 'sessionTranscript', 'sessionHistory']),
  /** DSH/connector session actions a read must not perform. */
  sessionActions: Object.freeze(['session_stop', 'session_release', 'session_message', 'session_read', 'session_search', 'session_start', 'session_redirect', 'session_event_read', 'session_event_search', 'session_trace']),
  budget: Object.freeze({ untilMs: 30_000, pollMs: 100, quietMs: 600, testMs: 240_000, timeHookMs: 24 * 60 * 60 * 1000 }),
  fixture: Object.freeze({ waitReason: 'L13 fixture wait' }),
})

export const marker = (label) => 'l13:' + label + ':' + randomUUID()
export const count = (value, needle) => String(value ?? '').split(needle).length - 1

/** Boots one isolated DSH world with core and its declared taskboard dependency. */
export function bootL13(home) {
  return bootCore(home, {
    packages: [{ dir: TASKBOARD.abs, name: TASKBOARD.name, selected: false }],
    extension: path.join(import.meta.dirname, 'world.mjs'),
    overlay: [{ id: TASKBOARD.name, config: { taskSessions: true } }],
    profileConfig: { wake: { quietWindowSeconds: 0 } },
  })
}

/** The full text of the durable tool/result event of `callId` in `sessionId`'s Session log. */
export async function fullToolResult(h, sessionId, callId) {
  const events = await h.call('logEvents', { sessionId })
  const event = events.find((e) => e.type === 'tool/result' && e.data?.message?.toolCallId === callId)
  assert.ok(event, 'tool/result event logged for ' + callId + ': ' + JSON.stringify(events.slice(-4)))
  const content = event.data?.message?.content
  return Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? '')
}

/** Runs one main tool turn through the scripted model's real tool path and answers the parsed full logged tool result. */
export async function mainTool(h, tool, args) {
  const callId = 'l13-call-' + randomUUID()
  const out = await h.call('managerCall', { tool, args, id: callId })
  assert.equal(out.result?.isError, false, tool + ' succeeds: ' + JSON.stringify(out.result))
  const main = await h.call('managerId')
  const text = await fullToolResult(h, main, callId)
  try { return JSON.parse(text) } catch (error) {
    assert.fail(tool + ' answered non-JSON tool text (' + error.message + '): ' + JSON.stringify(String(text).slice(0, 500)))
  }
}

export async function mainTurn(h, sessionId, { text, scripts = [] }) {
  return h.call('turn', { sessionId, text, ...(scripts.length ? { scripts } : {}) })
}

/** A quiet task blocked on a far time hook, with its own bound real task Session and its brief turn settled. */
export async function createTask(h, label, title) {
  const added = await mainTool(h, L13.tool.add, {
    tasks: [{
      title, goal: 'L13 goal ' + label, criteria: 'L13 criteria ' + label, background: 'L13 background ' + label,
      status: L13.status.blocked,
      block: { reason: L13.fixture.waitReason, hook: { kind: 'time', at: new Date(Date.now() + L13.budget.timeHookMs).toISOString() } },
    }],
  })
  assert.equal(added.ok, true, 'taskboard_add success: ' + JSON.stringify(added))
  const created = added.created[0]
  assert.equal(created.title, title, 'created title')
  assert.equal(created.handoff?.ok, true, 'the task handoff binds its Session: ' + JSON.stringify(created))
  assert.equal(typeof created.handoff.taskSessionId, 'string', 'task Session id')
  await h.call('idle', { sessionId: created.handoff.taskSessionId })
  return { id: created.id, sessionId: created.handoff.taskSessionId, title }
}

export async function updateTask(h, id, fields) {
  return mainTool(h, L13.tool.update, { id, ...fields })
}

/** One task Session turn whose scripted model makes one tool call (or answers text). */
export async function taskSessionTurn(h, sessionId, { text, tool, args, reply }) {
  const step = tool ? { tool, args } : { text: reply ?? 'l13 reply' }
  return h.call('turn', { sessionId, text, scripts: [[step]] })
}

export async function readTask(h, id) {
  const out = await mainTool(h, L13.tool.read, { taskIds: [id] })
  assert.equal(out.ok, true, 'taskboard_read success: ' + JSON.stringify(out))
  return out.tasks.find((t) => t.id === id)
}

export async function readBoard(h, args = {}) {
  const out = await mainTool(h, L13.tool.read, args)
  assert.equal(out.ok, true, 'taskboard_read success: ' + JSON.stringify(out))
  return out
}

export async function approveTask(h, id) {
  const card = await readTask(h, id)
  const response = await h.request(L13.route.approve, {
    method: L13.route.post,
    body: { taskId: id, expectedVersion: card.version, reviewId: card.review?.id },
  })
  return { response, card }
}

export async function dropTask(h, id) {
  const card = await readTask(h, id)
  return h.request(L13.route.drop, {
    method: L13.route.post,
    body: { taskId: id, expectedVersion: card.version },
  })
}

/** The persisted stored board file under the test home, raw JSON text. */
export async function readStoredBoardRaw(h) {
  const files = await Array.fromAsync(fs.glob('**/fishball_task_scopes_v4.json', { cwd: h.home }))
  assert.ok(files.length > 0, 'the task board has a stored domain file')
  return fs.readFile(path.join(h.home, files[0]), 'utf8')
}

/**
 * The stored board once its next-step suggestions have settled: the board asks for them seconds after its last task closed and stores each
 * step (pending, running, an end), a write of its own that a slow run would otherwise take for one of the reads it checks.
 */
export async function readSettledBoardRaw(h) {
  let raw
  const settled = async () => { raw = await readStoredBoardRaw(h); return !L13.suggesting.includes(parseStoredBoard(raw).suggestions?.phase) }
  assert.ok(await until(settled, L13.budget.untilMs, L13.budget.pollMs), 'harness: the suggestion round settled')
  return raw
}

/** The board document in the persisted storage unit (the unit file wraps it in `global`). */
export function parseStoredBoard(raw) {
  const parsed = JSON.parse(raw)
  return parsed.global ?? parsed
}

/** The core wake queue file under the test home, raw JSON text and parsed state (null: no file yet). */
export async function readWakeQueue(h) {
  const files = await Array.fromAsync(fs.glob('**/fishball_core_wake_queue.json', { cwd: h.home }))
  if (files.length === 0) return { raw: '', state: null }
  const raw = await fs.readFile(path.join(h.home, files[0]), 'utf8')
  return { raw, state: JSON.parse(raw).global }
}

/** Wake queue records by identity (seq/key/target), independent of pending -> terminal settlement. */
export async function queueRecords(h) {
  const { state } = await readWakeQueue(h)
  if (!state) return []
  const view = (record) => ({
    seq: record.seq,
    key: record.key ?? null,
    targetKind: record.target?.kind ?? null,
    targetSessionId: record.target?.sessionId ?? null,
    deliveryTaskId: record.delivery?.taskId ?? null,
  })
  return [...(state.pending ?? []), ...(state.terminal ?? []), ...(state.settled ?? [])].map(view).sort((a, b) => a.seq - b.seq)
}

/** Waits until main is idle and its wake queue/log state is quiet. */
export async function settleMain(h, main) {
  await h.call('idle', { sessionId: main }).catch(() => false)
  let last = null
  let since = Date.now()
  const ok = await until(async () => {
    const [observed, queue] = await Promise.all([h.call('l13Observe', { sessionId: main }), readWakeQueue(h)])
    const now = JSON.stringify([observed, queue.raw])
    if (now !== last) { last = now; since = Date.now(); return false }
    return observed.status === 'idle' && Date.now() - since >= L13.budget.quietMs
  }, L13.budget.untilMs, L13.budget.pollMs)
  assert.ok(ok, 'main settled: ' + last)
}

/** Every key of a value at any depth. */
export function keysDeep(value) {
  const keys = new Set()
  const walk = (v) => {
    if (Array.isArray(v)) { for (const item of v) walk(item); return }
    if (v && typeof v === 'object') { for (const [k, item] of Object.entries(v)) { keys.add(k); walk(item) } }
  }
  walk(value)
  return keys
}

export function assertNoMarkers(value, markers, where) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  for (const needle of markers) assert.ok(!text.includes(needle), where + ': leaked ' + JSON.stringify(needle))
}

export function assertNoTranscriptKeys(value, where) {
  const bad = L13.forbiddenKeys.filter((key) => keysDeep(value).has(key))
  assert.deepEqual(bad, [], where + ': transcript key present in ' + JSON.stringify([...keysDeep(value)]))
}

// ---- semantic guidance assertions -------------------------------------------------------------
const NEG = /\b(?:do not|don't|never|must not|mustn't|should not|shouldn't|may not|cannot|can't|not allowed|not permitted|not available|unavailable|forbidden|prohibited|avoid|refrain|refuse\w*|not\s+(?:to\s+)?(?:call|read|list|search|use|open|unarchive|restore|resume|reopen|message|send|contact|access|obtain|try)|no\s+(?:calls?|need|attempt|access|use|reading|listing|searching|unarchiv\w*|resum\w*|reopen\w*|messag\w*))\b/i
const normalize = (s) => String(s).replace(/\s+/g, ' ').trim()
export const sentencesOf = (text) => String(text).split(/\n+|(?<=[.!?])\s+/).map(normalize).filter(Boolean)
export const paragraphsOf = (text) => String(text).split(/\n\s*\n/).map(normalize).filter(Boolean)

/** Whether some sentence or paragraph of `text` matches every regex in `groups` (and, with negation, a negative marker). */
export function hasPassage(text, groups, { negation = false } = {}) {
  const matches = (passage) => groups.every((re) => re.test(passage)) && (!negation || NEG.test(passage))
  return sentencesOf(text).some(matches) || paragraphsOf(text).some(matches)
}

export function assertPassage(text, groups, label, options) {
  assert.ok(hasPassage(text, groups, options), label + ': no guidance passage combines ' + groups.map(String).join(' + ') + '\n--- main guidance ---\n' + text)
}

export { until }
