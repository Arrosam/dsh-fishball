/**
 * The booted DSH world of the system rows: a real DSH profile with this package, the scripted model, ./ext.mjs and,
 * unless `core: false`, the fake core of ./fake-core.mjs. One world per test file; the manager is one real DSH session.
 * Waits are harness timing only.
 */
import assert from 'node:assert/strict'
import { WORK_BRIEF } from '../work-brief.mjs'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { AUTHORED, FAKE_CORE, KIND, PROJECT, ROUTE, STATUS, STORE, SUBJECT, TARGET, TOOL, TURN_END, WAIT, WATCH } from './constants.mjs'

export const json = (value) => JSON.stringify(value)
export const pick = (value, keys) => Object.fromEntries(keys.filter((k) => Object.hasOwn(value ?? {}, k)).map((k) => [k, value[k]]))
const CLOSED = Object.freeze([STATUS.done, STATUS.dropped])
/** C §5: a notice that wakes Fishball (the others are held information). */
export const isWake = (n) => n.wake === true
/** Diagnostics only: which log lines a failure message carries. */
const LOG = Object.freeze({ info: 'info', tail: 8, chars: 400 })
const opt = (key, value) => (value === undefined ? {} : { [key]: value })

export function worldOptions({ core = true, packages = [SUBJECT.dir], env = {} } = {}) {
  const overlay = core ? [{ insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'fake-core.mjs') }] }] : []
  return { packages, extension: path.join(import.meta.dirname, 'ext.mjs'), env, overlay }
}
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
export const connected = (t) => ({ ...t, state: FAKE_CORE.targetState.connected })
export const failed = (t) => ({ ...t, state: FAKE_CORE.targetState.failed })

export class Taskboard {
  constructor(w) { this.w = w }
  call(op, args) { return this.w.call(op, args) }
  async session() { return (await this.w.call('create')).sessionId }
  async startManager(sessionId) {
    this.manager = sessionId ?? await this.session()
    await this.w.call('coreStart', { sessionId: this.manager })
    await this.reset()
  }
  /** Per case: target a connected (b absent), no ui.asks (R6), current-work true, and release(). */
  async reset() {
    await this.release()
    await this.call('coreTargets', { targets: [connected(TARGET.a)] })
    await this.call('coreCards', { cards: [] })
    await this.call('coreCurrentWork', { value: true })
  }
  /** No notice-started turns, notices accepted, session ops ok, nothing held, no judge answer left for the next case. */
  async release() {
    for (const [op, args] of [['coreBudget', { turns: 0 }], ['coreRefuse', { value: false }], ['coreSessionOpsReset'], ['coreListHold', { value: false }], ['coreListFail', { value: false }], ['coreCurrentWorkHold', { value: false }], ['judgeRelease'], ['judgeReset']]) await this.call(op, args)
  }
  sessions(t, sessions) { return this.call('coreSessions', { targetId: t.targetId, sessions }) }

  /** A tool in an agent's own scope (C §3: the tools never throw). */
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
  /**
   * taskboard_add of one task into `project` (an ID or exact path; omitted: Default). v4: a status is required; this
   * helper sends in_progress (work started now, which wakes Fishball while no session runs) unless `extra.status` is given.
   */
  async addOne(title, extra = {}, project) { return (await this.ok(TOOL.add, { ...opt('project', project), tasks: [{ ...WORK_BRIEF, title, status: STATUS.inProgress, ...extra }] })).created[0].id }
  /** v4: a quiet work task: created blocked on a pending time hook (AUTHORED.block; `extra.block` replaces it). */
  addBlocked(title, extra = {}, project) { return this.addOne(title, { status: STATUS.blocked, block: AUTHORED.block, ...extra }, project) }
  /**
   * An armed watching task. Updated, A01 (create the watching task before its trigger): taskboard_write_watch_hook no
   * longer creates tasks, so the card (fields `task`: title, note?, procedure?, project?) is created by taskboard_add
   * with kind and status watching (unarmed). Updated, A02: only the card's own task Session may arm it (main's
   * write_watch_hook {taskId} and update are refused), so the arm of `output` (default WATCH.armedOutput: a far timer
   * that stays armed; `sourceTaskId`: a taskDone source) is seeded in the stored board (rearmByHook). Answers the
   * seed's result {ok, revision, hook, task} (task: the armed card) and `id`.
   */
  async watchTask(task, { output = WATCH.armedOutput(task.title + ' hook'), sourceTaskId } = {}) {
    const { project, ...fields } = task
    const added = await this.ok(TOOL.add, { ...opt('project', project), tasks: [{ ...WORK_BRIEF, ...fields, kind: KIND.watching, status: STATUS.watching }] })
    const id = added.created[0].id
    const out = await this.rearmByHook(id, { output, sourceTaskId })
    return { ...out, id }
  }
  /**
   * v4: the watching task `taskId` re-armed with a new hook from `output`, or with the saved `hookId`. Updated, A02:
   * seeded in the stored board (ext boardSeedArm, ../watch-seed.mjs), a precondition only; the arming rule itself is
   * a02-watch-own's.
   */
  async rearmByHook(taskId, { output = WATCH.armedOutput('rearm hook ' + taskId), hookId, sourceTaskId } = {}) {
    const out = await this.call('boardSeedArm', { taskId, ...(hookId === undefined ? { output } : { hookId }), ...opt('sourceTaskId', sourceTaskId) })
    assert.equal(out?.ok, true, 'precondition: the seeded arm: ' + json(out))
    return out
  }
  /**
   * v4: a watching task (fields `task`) whose taskDone watch fires: a new in_progress source task is marked done, and
   * the watch reads fired. Answers {id, source, hook, task} (task: the fired watching task).
   */
  async firedWatchTask(task) {
    const source = await this.addOne(task.title + ' source')
    const made = await this.watchTask(task, { output: WATCH.doneOutput(task.title + ' hook'), sourceTaskId: source })
    await this.ok(TOOL.update, { id: source, status: STATUS.done })
    const fired = await this.taskWhen(made.id, (t) => t.watch?.state === WATCH.state.fired, 'the watch fired on its source\'s done')
    return { id: made.id, source, hook: made.hook, task: fired }
  }
  async read(taskIds) { return this.ok(TOOL.read, opt('taskIds', taskIds)) }
  async task(id) { return (await this.read([id])).tasks.find((t) => t.id === id) }
  async attach(taskId, sessionId, target) { return this.ok(TOOL.attach, { taskId, sessionId, ...opt('target', target) }) }
  project(args) { return this.tool(TOOL.project, args) }
  /** PS1: a valid Project brief (required nonblank goal/criteria/background; test data). */
  async createProject(name, parent, extra = {}) {
    return (await this.ok(TOOL.project, {
      action: PROJECT.action.create, name, ...opt('parent_project_id', parent),
      goal: 'fbtest project goal', criteria: 'fbtest project criteria', background: 'fbtest project background', ...extra,
    })).project
  }
  async chain(names, parent) {
    const made = []
    for (const name of names) made.push(await this.createProject(name, made.at(-1)?.id ?? parent))
    return made
  }
  async projects() { return new Map((await this.ok(TOOL.project, { action: PROJECT.action.list })).projects.map((p) => [p.id, p])) }
  move(id, projectId, extra = {}) { return this.tool(TOOL.update, { id, project_id: projectId, ...extra }) }

  async storedBoard() {
    const raw = await this.call('storageUnit', { domain: STORE.domain })
    return raw === null ? null : JSON.parse(raw).global
  }
  async storedBindings() { return (await this.storedBoard())?.bindings ?? [] }
  async endedBinding(bindingId) {
    let found
    const ok = await until(async () => { found = (await this.storedBindings()).find((b) => b.bindingId === bindingId); return Boolean(found?.endedAt) }, WAIT.untilMs, WAIT.pollMs)
    assert.ok(ok, 'the stored binding ended: ' + json(found))
    return found
  }
  async taskWhen(id, predicate, label) {
    let last
    const ok = await until(async () => { last = await this.task(id); return predicate(last) }, WAIT.untilMs, WAIT.pollMs)
    assert.ok(ok, (label ?? 'the task reached the expected state') + ': ' + json(last))
    return last
  }

  /**
   * One owner turn and its stop's wake. The wake idle trigger (the owner, 2026-12-10): a completed turn end is a stop,
   * evaluated as soon as Fishball is idle after it (no fixed wait), so turnNow's quiet spell already covers its wake.
   */
  async ownerTurn() { await this.turnNow() }
  /**
   * One owner turn, then quiet (its stop's wake, if any, has come by then). Records when it was asked (`startedAt`, a
   * lower bound of its end) and when it had ended (`endedAt`, an upper bound).
   */
  async turnNow() {
    this.startedAt = Date.now()
    await this.w.call('turn', { sessionId: this.manager })
    this.endedAt = Date.now()
    await this.quiet()
  }
  /** A turn whose model request fails (turn/end error: no stop), then quiet. */
  async failedTurn() { await this.call('failNextTurn', { sessionId: this.manager, code: TURN_END.failure }); await this.turnNow() }
  async lastWakeAt() { return Math.max(0, ...(await this.wakes()).map((n) => n.at)) }
  async wakesUntil(taskId, from, count) {
    let found = []
    await until(async () => { found = await this.wakesOf(taskId, from); return found.length >= count }, WAIT.untilMs, WAIT.pollMs)
    return found
  }
  // Observe DSH user/message, not the queue's preview of each eligible record.
  async boardInput({ hold = false } = {}) {
    const from = (await this.call('coreInputs')).length
    const sessionId = this.manager
    await this.call('dispatchBoard', { sessionId, hold })
    if (hold) assert.ok(await until(() => this.call('held', { sessionId }), WAIT.untilMs, WAIT.pollMs), 'board turn reached the model')
    else await this.quiet()
    const inputs = (await this.call('coreInputs')).slice(from)
    assert.equal(inputs.length, 1, 'one coordinator input: ' + json(inputs))
    return inputs[0]
  }
  async heldTurn() {
    await this.w.call('startTurn', { sessionId: this.manager, holdAt: 1 })
    assert.ok(await until(() => this.w.call('held', { sessionId: this.manager }), WAIT.untilMs, WAIT.pollMs), 'precondition: the manager turn is running')
  }
  async whileTurnHeld(fn) {
    await this.heldTurn()
    const manager = { sessionId: this.manager }
    try { return await fn() } finally {
      if (await this.w.call('held', manager)) await this.w.call('release', manager)
      this.endedAt = Date.now()
    }
  }
  async ownerStop() {
    await this.heldTurn()
    await this.w.call('stopTurn', { sessionId: this.manager })
    this.endedAt = Date.now()
    await this.quiet()
  }
  noticeMark() { return this.call('coreNoticeCount') }
  notices(from = 0) { return this.call('coreNotices', { from }) }
  async noticesOf(taskId, from = 0) { return (await this.notices(from)).filter((n) => String(n.text).includes(taskId)) }
  async wakes(from = 0) { return (await this.notices(from)).filter(isWake) }
  /** Each array passed to enqueueWake is one atomic follow-up, with one live block per task. */
  async wakeBatches(from) {
    const groups = Map.groupBy(await this.wakes(from), (n) => n.batch ?? n)
    return Array.from(groups.values(), (items) => ({
      ...items[0], items, text: items.map((n) => n.text).join(FAKE_CORE.separator),
    }))
  }
  async wakesOf(taskId, from = 0) { return (await this.noticesOf(taskId, from)).filter(isWake) }
  async heldOf(taskId, from = 0) { return (await this.noticesOf(taskId, from)).filter((n) => !isWake(n)) }
  /** Waits until the manager is idle and nothing (notices, judge calls) changes for WAIT.quietMs. */
  async quiet() {
    let last = null
    let since = Date.now()
    const done = await until(async () => {
      const [status, count, calls] = await Promise.all([this.call('status', { sessionId: this.manager }), this.noticeMark(), this.call('judgeCallCount')])
      const now = json([status, count, calls])
      if (now !== last) { last = now; since = Date.now(); return false }
      return status.status === 'idle' && status.turn === 0 && Date.now() - since >= WAIT.quietMs
    }, WAIT.untilMs * 3, WAIT.pollMs)
    assert.ok(done, 'the manager settled: ' + last)
  }

  get(route) { return this.w.request(route) }
  post(route, body) { return this.w.request(route, { method: ROUTE.post, body }) }
  async board(query = '') {
    const r = await this.get(ROUTE.board + query)
    assert.equal(r.status, ROUTE.status.ok, 'GET board: ' + r.text)
    return r.json
  }
  /**
   * After a case: drops what it left open, then reconnects targets and lifts a pause. In that order: otherwise a moment
   * of eligible work would wake Fishball, and that wake's gap would delay the next case's owner turn.
   */
  async retire() {
    await this.release()
    for (const t of (await this.read().catch(() => ({ tasks: [] }))).tasks.filter((x) => !CLOSED.includes(x.status))) {
      if ((await this.tool(TOOL.update, { id: t.id, status: STATUS.dropped }).catch(() => null))?.ok === true) continue
      // A status the table keeps from dropped while a session is attached: detach, then drop.
      for (const s of t.sessions ?? []) await this.tool(TOOL.detach, { taskId: t.id, bindingId: s.bindingId }).catch(() => {})
      await this.tool(TOOL.update, { id: t.id, status: STATUS.dropped }).catch(() => {})
    }
    await this.reset()
    await this.post(ROUTE.settings, { resume: true }).catch(() => {})
    await sleep(WAIT.pollMs)
    await this.quiet().catch(() => {})
  }
}
