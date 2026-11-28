/**
 * The booted DSH worlds of the fishball-taskboard cases: a real standalone DSH 0.2.2-rc.3 web profile
 * (fishball-test-helpers/dsh-world) with this package installed as DSH's native add installs it, the
 * scripted model as DSH's default model, the scripted judge and the extra ops of ./ext.mjs, and, when
 * asked, the fake Fishball core of ./fake-core.mjs. Every board is per session, so one world per test
 * file is shared by its cases and each case works in its own new session.
 *
 * - `sharedWorld(label, options)` boots one world on first use and stops it (and removes its home)
 *   after the file; it answers a `Taskboard` handle.
 * - `taskboardOptions(options)` gives the bootWorld/scenario options (packages, extension, overlay).
 * - `Taskboard` wraps a world handle with the routes, tools and waits the cases use.
 * Waits are harness timing only; an oracle never depends on them.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until, sleep } from 'fishball-test-helpers/wait'
import path from 'node:path'
import { FAKE_CORE, FIXTURE, JUDGE, POST_MEMO_KEYS, POST_TASK_KEYS, ROUTE, SUBJECT, TASK_DEFAULT, WAIT } from './constants.mjs'

const EXTENSION = path.join(import.meta.dirname, 'ext.mjs')
const FAKE_CORE_FILE = path.join(import.meta.dirname, 'fake-core.mjs')
const json = (value) => JSON.stringify(value)
const pick = (value, keys) => Object.fromEntries(keys.filter((k) => Object.hasOwn(value, k)).map((k) => [k, value[k]]))

/** bootWorld options: this package, the extension, the fake core when `core`, more overlay rows. */
export function taskboardOptions({ core = false, overlay = [], packages = true } = {}) {
  return {
    packages: packages ? [SUBJECT.dir] : [],
    extension: EXTENSION,
    overlay: [...(core ? [{ insert: [{ id: FAKE_CORE.row, name: FAKE_CORE_FILE }] }] : []), ...overlay],
  }
}

/** One world per test file, booted on first use; `after` stops it and removes its home. */
export function sharedWorld(label, options) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => { home = newHome(label); return new Taskboard(await bootWorld(home, taskboardOptions(options))) })())
}

const query = (route, sessionId) => route + (sessionId === undefined ? '' : '?' + ROUTE.sessionParam + '=' + encodeURIComponent(sessionId))

/** A POST body item of a task or a memo (DOC §4: complete items). */
export const postTask = (task) => pick(task, POST_TASK_KEYS)
export const postMemo = (memo) => pick(memo, POST_MEMO_KEYS)
/** A new task for a POST body (test data). */
export const newTask = (title, extra = {}) => ({ id: FIXTURE.taskId(), parentId: TASK_DEFAULT.parentId, title, note: TASK_DEFAULT.note, status: TASK_DEFAULT.status, progress: TASK_DEFAULT.progress, ...extra })
export const newMemo = (text) => ({ id: FIXTURE.memoId(), text })

/** The world handle the cases use. */
export class Taskboard {
  constructor(w) { this.w = w }
  call(op, args) { return this.w.call(op, args) }
  request(route, init) { return this.w.request(route, init) }

  // ---- sessions and turns
  async session() { return (await this.w.call('create')).sessionId }
  /** A session whose board holds `tasks` (POST body items) and `memos`, saved by the owner. */
  async seeded(tasks, memos = []) {
    const sessionId = await this.session()
    const saved = await this.save(sessionId, { baseRevision: 0, tasks, memos })
    assert.equal(saved.status, ROUTE.status.ok, 'seed save: ' + json(saved.json))
    return sessionId
  }
  /** Starts one human turn (scripts answer its model requests) and waits until the session settles. */
  async run(sessionId, scripts, text = FIXTURE.humanText(0), timeoutMs = WAIT.settleMs) {
    await this.w.call('startTurn', { sessionId, scripts, text })
    return this.settled(sessionId, timeoutMs)
  }
  /**
   * Waits until the session is idle with an empty inbox and nothing moves for WAIT.quietMs: no new
   * turn end, judge call or judgment. Answers the turn-end kinds.
   */
  async settled(sessionId, timeoutMs = WAIT.settleMs) {
    let last = null
    let stableSince = Date.now()
    const done = await until(async () => {
      const [inbox, ends, calls, view] = await Promise.all([this.w.call('inbox', { sessionId }), this.w.call('turnEnds', { sessionId }), this.w.call('judgeCalls'), this.judge(sessionId)])
      const now = json([inbox, ends.length, calls.length, view.json?.last, view.json?.pause, view.json?.intent])
      if (now !== last) { last = now; stableSince = Date.now(); return false }
      return inbox.status === 'idle' && inbox.turn.length === 0 && inbox.step.length === 0 && Date.now() - stableSince >= WAIT.quietMs
    }, timeoutMs, WAIT.pollMs)
    assert.ok(done, 'the session settled: ' + last)
    return this.w.call('turnEnds', { sessionId })
  }
  /** The user messages of a session's log by source kind. */
  async messages(sessionId, kind) { return (await this.w.call('userMessages', { sessionId })).filter((m) => kind === undefined || m.kind === kind) }
  continuations(sessionId) { return this.messages(sessionId, JUDGE.continuationKind) }

  // ---- the scripted judge
  plan(needle, steps) { return this.w.call('judgePlan', { needle, steps }) }
  calls(needle) { return this.w.call('judgeCalls', needle === undefined ? {} : { needle }) }

  // ---- tools in the session's own agent scope
  /** One tool call; asserts the tool is visible and did not throw (DOC §3: the tools never throw). */
  async tool(sessionId, name, args) {
    const out = await this.w.call('tool', { sessionId, name, args })
    assert.ok(!out.missing, name + ' is not visible in the session\'s scope')
    assert.ok(!out.threw, name + ' threw instead of returning a refusal: ' + json(out.threw))
    return out.value
  }
  async ok(sessionId, name, args) {
    const value = await this.tool(sessionId, name, args)
    assert.equal(value?.ok, true, name + ' succeeds: ' + json(value))
    return value
  }
  async add(sessionId, tasks, parentId) { return (await this.ok(sessionId, 'taskboard_add', parentId === undefined ? { tasks } : { tasks, parentId })).created }

  // ---- routes
  get(route, sessionId) { return this.w.request(query(route, sessionId)) }
  post(route, sessionId, body) { return this.w.request(query(route, sessionId), { method: ROUTE.post, body }) }
  async board(sessionId) {
    const r = await this.get(ROUTE.board, sessionId)
    assert.equal(r.status, ROUTE.status.ok, 'GET board: ' + r.text)
    return r.json
  }
  judge(sessionId) { return this.get(ROUTE.judge, sessionId) }
  async judgeView(sessionId) {
    const r = await this.judge(sessionId)
    assert.equal(r.status, ROUTE.status.ok, 'GET judge: ' + r.text)
    return r.json
  }
  save(sessionId, body) { return this.post(ROUTE.board, sessionId, body) }
  /** A POST whose body is the given text as is (an unparsable body). */
  async rawPost(route, sessionId, body) {
    const res = await fetch(this.w.origin + query(route, sessionId), { method: ROUTE.post, headers: { cookie: this.w.cookie, origin: this.w.origin, [ROUTE.contentType]: ROUTE.json }, body })
    const raw = await res.text()
    let parsed
    try { parsed = JSON.parse(raw) } catch { parsed = undefined }
    return { status: res.status, json: parsed, text: raw }
  }
  /** The owner's save of edit(complete body of the current board). */
  async userSave(sessionId, edit = (b) => b) {
    const before = await this.board(sessionId)
    const body = edit({ baseRevision: before.revision, tasks: before.tasks.map(postTask), memos: before.memos.map(postMemo) })
    return { before, response: await this.save(sessionId, body) }
  }
  settings(sessionId, body) { return this.post(ROUTE.settings, sessionId, body) }
  resume(sessionId) { return this.post(ROUTE.resume, sessionId, {}) }
  review(sessionId, body) { return this.post(ROUTE.review, sessionId, body) }

  /** Opens the SSE route of a session; `close()` when done. */
  async events(sessionId) {
    const controller = new AbortController()
    const response = await fetch(this.w.origin + query(ROUTE.events, sessionId), { headers: { cookie: this.w.cookie, origin: this.w.origin }, signal: controller.signal })
    return frames(response, controller)
  }
}

/** Reads SSE frames from a Response: `next(timeoutMs, event?)` answers {event, body} or undefined. */
export function frames(response, controller) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let pending
  const take = () => {
    const end = buffer.indexOf(ROUTE.sse.frameEnd)
    if (end < 0) return undefined
    const lines = buffer.slice(0, end).split(ROUTE.sse.lineEnd)
    buffer = buffer.slice(end + ROUTE.sse.frameEnd.length)
    const value = (prefix) => lines.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length).trim())
    return { event: value(ROUTE.sse.event)[0] ?? '', data: value(ROUTE.sse.data).join(ROUTE.sse.lineEnd) }
  }
  const read = () => (pending ??= reader.read().then((chunk) => { pending = undefined; return chunk }))
  async function next(timeoutMs = WAIT.frameMs, event) {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const frame = take()
      if (frame !== undefined) {
        if (frame.data !== '' && (event === undefined || frame.event === event)) return { event: frame.event, body: JSON.parse(frame.data) }
        continue
      }
      const left = deadline - Date.now()
      if (left <= 0) return undefined
      const chunk = await Promise.race([read(), sleep(left).then(() => ({ timeout: true }))])
      if (chunk.timeout) continue
      if (chunk.done) return undefined
      buffer += decoder.decode(chunk.value, { stream: true })
    }
  }
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    next,
    close: () => { controller.abort(); return reader.cancel().catch(() => {}) },
  }
}
