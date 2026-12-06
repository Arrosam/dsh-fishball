/**
 * The booted DSH worlds of the system rows: a real standalone DSH profile with this package installed, the scripted
 * model, the world ops of ./ext.mjs and, unless `core: false`, the fake core of ./fake-core.mjs. One world per test file;
 * its manager is one real DSH session, so the board's tools run in that agent's own scope. Waits are harness timing only.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, PROJECT, ROUTE, STATUS, STORE, SUBJECT, TARGET, TOOL, TURN_END, WAIT, WAKE_GAP_MS } from './constants.mjs'

const EXTENSION = path.join(import.meta.dirname, 'ext.mjs')
const FAKE_CORE_FILE = path.join(import.meta.dirname, 'fake-core.mjs')
export const json = (value) => JSON.stringify(value)
export const pick = (value, keys) => Object.fromEntries(keys.filter((k) => Object.hasOwn(value ?? {}, k)).map((k) => [k, value[k]]))
const CLOSED = Object.freeze([STATUS.done, STATUS.dropped])
/** C §5: a notice that wakes Fishball (the others are held information). */
export const isWake = (n) => n.wake === true
/** Diagnostics only: which log lines a failure message carries. */
const LOG = Object.freeze({ info: 'info', tail: 8, chars: 400 })

/** bootWorld options: this package (or `packages`), the extension, the fake core unless `core: false`. */
export function worldOptions({ core = true, packages = [SUBJECT.dir], env = {} } = {}) {
  return { packages, extension: EXTENSION, env, overlay: core ? [{ insert: [{ id: FAKE_CORE.row, name: FAKE_CORE_FILE }] }] : [] }
}

/** One world per test file, booted on first use; `after` stops it and removes its home. */
export function sharedWorld(label, options = {}) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const tb = new Taskboard(await bootWorld(home, worldOptions(options)))
    if (options.core !== false) await tb.startManager()
    return tb
  })())
}

/** A connected target of the fake core (test data). */
export const connected = (t) => ({ ...t, state: FAKE_CORE.targetState.connected })
export const failed = (t) => ({ ...t, state: FAKE_CORE.targetState.failed })

export class Taskboard {
  constructor(w) { this.w = w }
  call(op, args) { return this.w.call(op, args) }

  // ---- the manager and other sessions
  async session() { return (await this.w.call('create')).sessionId }
  async startManager(sessionId) {
    this.manager = sessionId ?? await this.session()
    await this.w.call('coreStart', { sessionId: this.manager })
    await this.reset()
  }
  /** Per case: target a connected (b absent), no ui.asks (R6), current-work true, and every switch of release(). */
  async reset() {
    await this.release()
    await this.call('coreTargets', { targets: [connected(TARGET.a)] })
    await this.call('coreCards', { cards: [] })
    await this.call('coreCurrentWork', { value: true })
  }
  /** No notice-started turns, core accepts notices, session ops answer ok, nothing held in flight. */
  async release() {
    await this.call('coreBudget', { turns: 0 })
    await this.call('coreRefuse', { value: false })
    await this.call('coreSessionOpsReset')
    await this.call('coreListHold', { value: false })
    // A case's unused updater answers or held requests never reach the next case.
    await this.call('updaterRelease')
    await this.call('updaterReset')
  }
  /** The remote sessions target `t` lists (`[{sessionId, title, running}]`). */
  sessions(t, sessions) { return this.call('coreSessions', { targetId: t.targetId, sessions }) }

  // ---- tools in an agent's own scope (C §3: the tools never throw)
  async tool(name, args, sessionId = this.manager) {
    const out = await this.w.call('tool', { sessionId, name, args })
    assert.ok(!out.missing, name + ' is not visible in the manager scope')
    assert.ok(!out.threw, name + ' threw instead of returning a refusal: ' + json(out.threw))
    return out.value
  }
  async ok(name, args) {
    const value = await this.tool(name, args)
    if (value?.ok !== true) assert.fail(name + ' succeeds: ' + json(value) + '\nrow log: ' + json(await this.rowProblems()))
    return value
  }
  /** Diagnostics only: the package row's latest warn/error log lines and DSH's hmr lines naming it. */
  async rowProblems() {
    const lines = await this.w.call('logs', {})
    return lines.filter((l) => (l.name === SUBJECT.name && l.type !== LOG.info) || (l.text ?? '').includes(SUBJECT.name + ' (')).slice(-LOG.tail).map((l) => l.name + ' ' + l.type + ': ' + String(l.text).slice(0, LOG.chars))
  }
  /** V3: taskboard_add of one task, into `project` (an ID or exact path) or, when omitted, Default. */
  async addOne(title, extra = {}, project) { return (await this.ok(TOOL.add, { ...(project === undefined ? {} : { project }), tasks: [{ title, ...extra }] })).created[0].id }
  async read(taskIds) { return this.ok(TOOL.read, taskIds === undefined ? {} : { taskIds }) }

  // ---- V3 Projects (taskboard_project)
  project(args) { return this.tool(TOOL.project, args) }
  /** Creates one Project (under `parent`, an ID, or at Home); answers the result's project. */
  async createProject(name, parent) {
    return (await this.ok(TOOL.project, { action: PROJECT.action.create, name, ...(parent === undefined ? {} : { parent_project_id: parent }) })).project
  }
  /** Creates a chain of nested Projects named `names` (under `parent` or Home); answers the created projects, outermost first. */
  async chain(names, parent) {
    const made = []
    for (const name of names) made.push(await this.createProject(name, made.at(-1)?.id ?? parent))
    return made
  }
  /** The list action's entries by id. */
  async projects() { return new Map((await this.ok(TOOL.project, { action: PROJECT.action.list })).projects.map((p) => [p.id, p])) }
  /** taskboard_update of one task's Project (a move). */
  move(id, projectId, extra = {}) { return this.tool(TOOL.update, { id, project_id: projectId, ...extra }) }
  async task(id) { return (await this.read([id])).tasks.find((t) => t.id === id) }
  async attach(taskId, sessionId, target) { return this.ok(TOOL.attach, { taskId, sessionId, ...(target === undefined ? {} : { target }) }) }
  // ---- the stored board (C §2; DSH's JSON storage unit, a harness observation)
  /** The stored board, or null while not written. */
  async storedBoard() {
    const raw = await this.call('storageUnit', { domain: STORE.domain })
    return raw === null ? null : JSON.parse(raw).global
  }
  /** The stored bindings, active and ended (C §2 Binding). */
  async storedBindings() { return (await this.storedBoard())?.bindings ?? [] }
  /** C §2 Binding: waits until the stored binding has ended and answers it (harness timing). */
  async endedBinding(bindingId) {
    let found
    const ok = await until(async () => { found = (await this.storedBindings()).find((b) => b.bindingId === bindingId); return Boolean(found?.endedAt) }, WAIT.untilMs, WAIT.pollMs)
    assert.ok(ok, 'the stored binding ended: ' + json(found))
    return found
  }

  /** Waits until the task matches `predicate` (harness timing); answers it. */
  async taskWhen(id, predicate, label) {
    let last
    const ok = await until(async () => { last = await this.task(id); return predicate(last) }, WAIT.untilMs, WAIT.pollMs)
    assert.ok(ok, (label ?? 'the task reached the expected state') + ': ' + json(last))
    return last
  }

  // ---- manager turns and notices
  /** One owner turn on the manager, then quiet; it first waits out the wake gap, so the stop's wake shows at once. */
  async ownerTurn() { await this.wakeGap(); await this.turnNow() }
  /** One owner turn with no wait for the wake gap (a stop that may fall inside it), then quiet. */
  async turnNow() { await this.w.call('turn', { sessionId: this.manager }); await this.quiet() }
  /** One owner turn, with no wait for the wake gap, whose model request fails (turn/end error: no stop), then quiet. */
  async failedTurn() { await this.call('failNextTurn', { sessionId: this.manager, code: TURN_END.failure }); await this.turnNow() }
  /**
   * PW R3: waits what remains of WAKE_GAP_MS (+ WAIT.gapMarginMs: the gap runs from core's acceptance, a little after the
   * record) since the newest recorded wake, or since `last` (ms; a restarted world has no record of earlier wakes).
   */
  async wakeGap(last) {
    last ??= await this.lastWakeAt()
    const remaining = last + WAKE_GAP_MS + WAIT.gapMarginMs - Date.now()
    if (remaining > 0) await sleep(remaining)
  }
  /** The time (ms) of the newest wake notice the fake core recorded, 0 when none. */
  async lastWakeAt() { return Math.max(0, ...(await this.wakes()).map((n) => n.at)) }
  /** Waits (harness timing) until at least `count` wake notices naming `taskId` exist since `from`; answers them. */
  async wakesUntil(taskId, from, count) {
    let found = []
    await until(async () => { found = await this.wakesOf(taskId, from); return found.length >= count }, WAKE_GAP_MS + WAIT.untilMs, WAIT.pollMs)
    return found
  }
  /** A manager turn left running: its first model request is held (the base op startTurn holdAt 1). */
  async heldTurn() {
    await this.w.call('startTurn', { sessionId: this.manager, holdAt: 1 })
    assert.ok(await until(() => this.w.call('held', { sessionId: this.manager }), WAIT.untilMs, WAIT.pollMs), 'precondition: the manager turn is running')
  }
  /** Runs `fn` while a manager turn is held running (heldTurn), then lets the turn go; answers fn's value. */
  async whileTurnHeld(fn) {
    await this.heldTurn()
    const manager = { sessionId: this.manager }
    try { return await fn() } finally { if (await this.w.call('held', manager)) await this.w.call('release', manager) }
  }
  /** The owner's Stop of a running manager turn: a held turn, then the base op stopTurn (DSH's user cancel reason; it lets the held request go). */
  async ownerStop() {
    await this.heldTurn()
    await this.w.call('stopTurn', { sessionId: this.manager })
    await this.quiet()
  }
  noticeMark() { return this.call('coreNoticeCount') }
  notices(from = 0) { return this.call('coreNotices', { from }) }
  /** The notices from `from` whose text names `taskId`. */
  async noticesOf(taskId, from = 0) { return (await this.notices(from)).filter((n) => String(n.text).includes(taskId)) }
  /** The wake notices from `from` (all, or those naming `taskId`). */
  async wakes(from = 0) { return (await this.notices(from)).filter(isWake) }
  async wakesOf(taskId, from = 0) { return (await this.noticesOf(taskId, from)).filter(isWake) }
  /** The held (wake false) notices from `from` naming `taskId`. */
  async heldOf(taskId, from = 0) { return (await this.noticesOf(taskId, from)).filter((n) => !isWake(n)) }
  /** Waits until the manager is idle and the notice count stays still for WAIT.quietMs. */
  async quiet() {
    let last = null
    let since = Date.now()
    const done = await until(async () => {
      const [status, count, calls] = await Promise.all([this.call('status', { sessionId: this.manager }), this.noticeMark(), this.call('updaterCallCount')])
      const now = json([status, count, calls])
      if (now !== last) { last = now; since = Date.now(); return false }
      return status.status === 'idle' && status.turn === 0 && Date.now() - since >= WAIT.quietMs
    }, WAIT.untilMs * 3, WAIT.pollMs)
    assert.ok(done, 'the manager settled: ' + last)
  }

  // ---- routes (owner)
  get(route) { return this.w.request(route) }
  post(route, body) { return this.w.request(route, { method: ROUTE.post, body }) }
  async board(query = '') {
    const r = await this.get(ROUTE.board + query)
    assert.equal(r.status, ROUTE.status.ok, 'GET board: ' + r.text)
    return r.json
  }

  /**
   * After a case: drops what it left open, then reconnects targets and lifts a pause (harness only). In that order:
   * otherwise a moment of eligible work would wake Fishball, and that wake's gap would delay the next case's owner turn.
   */
  async retire() {
    await this.release()
    const board = await this.read().catch(() => ({ tasks: [] }))
    for (const t of board.tasks.filter((x) => !CLOSED.includes(x.status))) {
      const out = await this.tool(TOOL.update, { id: t.id, status: STATUS.dropped }).catch(() => null)
      if (out?.ok === true) continue
      // A task its status table keeps from dropped with a session attached: detach, then drop.
      for (const s of t.sessions ?? []) await this.tool(TOOL.detach, { taskId: t.id, bindingId: s.bindingId }).catch(() => {})
      await this.tool(TOOL.update, { id: t.id, status: STATUS.dropped }).catch(() => {})
    }
    await this.reset()
    await this.post(ROUTE.settings, { resume: true }).catch(() => {})
    await sleep(WAIT.pollMs)
    await this.quiet().catch(() => {})
  }
}