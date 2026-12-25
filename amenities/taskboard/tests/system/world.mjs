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

export function worldOptions({ core = true, packages = [SUBJECT.dir], env = {}, taskSessions = true, config = { taskSessions }, extension = path.join(import.meta.dirname, 'ext.mjs'), rows = [] } = {}) {
  const overlay = core ? [{ insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'fake-core.mjs') }] }] : []
  // Rows about the automatic task-session split say so explicitly, whatever the default is. A row about the stored
  // config itself passes `config` (null: nothing stored).
  if (config !== null) overlay.push({ id: SUBJECT.name, config })
  // `extension`: a feature's own world ops over ext.mjs; `rows`: its own overlay entries.
  return { packages, extension, env, overlay: [...overlay, ...rows] }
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

  /**
   * A tool in an agent's own scope (C §3: the tools never throw).
   * TB2a authority: the main manager only writes Default-Project tasks and its own procedure scope. A legacy row
   * that calls a main board write on a task/selector of a non-Default Project is routed to that Project's real
   * Project-role session (as the core's Project session would act), so the row keeps testing the board mechanics.
   */
  async tool(name, args, sessionId = this.manager) {
    // TB2a: main's taskboard_project has only create/start; legacy rows that call its removed list/rename/delete
    // actions are answered through the new equivalent surface (read index for list; owner routes for rename/delete).
    if (sessionId === this.manager && name === TOOL.project && args && typeof args === 'object' && ['rename', 'list', 'delete'].includes(args.action)) {
      if (args.action === 'list') {
        const out = await this.w.call('tool', { sessionId: this.manager, name: TOOL.read, args: {} })
        assert.ok(!out.missing && !out.threw, 'main read index for project list: ' + json(out))
        return out.value
      }
      const { action, ...body } = args
      const route = action === 'rename' ? PROJECT.routes.rename : PROJECT.route
      const response = await this.post(route, body)
      return response.json ?? { ok: false, code: 'http-' + response.status }
    }
    let target = sessionId
    if (sessionId === this.manager) {
      const projectId = await this.projectScopeFor(name, args)
      if (projectId) target = await this.projectSession(projectId)
    }
    const out = await this.w.call('tool', { sessionId: target, name, args })
    assert.ok(!out.missing, name + ' is not visible in the manager scope')
    assert.ok(!out.threw, name + ' threw instead of returning a refusal: ' + json(out.threw))
    return out.value
  }
  /** The non-Default owning Project a legacy manager-scope board write belongs to, or null for main itself. */
  async projectScopeFor(name, args) {
    if (!args || typeof args !== 'object') return null
    const writesTask = [TOOL.update, TOOL.append, TOOL.attach, TOOL.detach, TOOL.step].includes(name)
    const needsBoard = writesTask || name === TOOL.add || name === TOOL.procedure
    if (!needsBoard) return null
    const board = await this.storedBoard()
    if (!board) return null
    const pathOf = (project) => {
      const names = []
      for (let p = project; p; p = board.projects.find((x) => x.id === p.parent_project_id)) names.unshift(p.name)
      return names.join(PROJECT.separator)
    }
    const findProject = (value) => typeof value === 'string'
      ? board.projects.find((p) => p.id === value || p.name === value || pathOf(p) === value) ?? null
      : null
    if (writesTask) {
      const taskId = [TOOL.update, TOOL.append].includes(name) ? args.id : args.taskId
      if (typeof taskId !== 'string') return null
      const task = board.tasks.find((t) => t.id === taskId)
      return task && task.project_id !== PROJECT.defaultId ? task.project_id : null
    }
    if (name === TOOL.add) {
      const project = findProject(args.project)
      return project && project.id !== PROJECT.defaultId ? project.id : null
    }
    if (name === TOOL.procedure) {
      if (args.action === 'list' && typeof args.project === 'string') {
        const project = findProject(args.project)
        return project && project.id !== PROJECT.defaultId ? project.id : null
      }
      if (args.action === 'create' && typeof args.project_id === 'string') {
        const project = findProject(args.project_id)
        return project && project.id !== PROJECT.defaultId ? project.id : null
      }
      if ((args.action === 'update' || args.action === 'delete') && typeof args.id === 'string') {
        const procedure = board.procedures.find((item) => item.id === args.id)
        return procedure?.project_id && procedure.project_id !== PROJECT.defaultId ? procedure.project_id : null
      }
    }
    return null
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
  async addOne(title, extra = {}, project) {
    // docs/design/simple-watch: legacy trigger watching cards can no longer be created by taskboard_add; tests of the
    // existing armed legacy engine seed the card as a stored-board fixture instead.
    if (extra.kind === KIND.watching) return this.seedLegacyWatching({ ...extra, title, ...opt('project', project) })
    return (await this.ok(TOOL.add, { ...opt('project', project), tasks: [{ ...WORK_BRIEF, title, status: STATUS.inProgress, ...extra }] })).created[0].id
  }
  /** Seeds one legacy schema-less watching card in the stored board (fixture precondition; no tool creates one). */
  async seedLegacyWatching(fields) {
    const out = await this.call('boardSeedLegacyWatching', fields)
    assert.equal(out?.ok, true, 'precondition: seeded legacy watching card: ' + json(out))
    await until(async () => Boolean(await this.task(out.task.id)), WAIT.untilMs, WAIT.pollMs)
    return out.task.id
  }
  /** v4: a quiet work task: created blocked on a pending time hook (AUTHORED.block; `extra.block` replaces it). */
  addBlocked(title, extra = {}, project) { return this.addOne(title, { status: STATUS.blocked, block: AUTHORED.block, ...extra }, project) }
  /**
   * An armed watching task. Updated, A01 (create the watching task before its trigger): the card (fields `task`: title, note?, procedure?, project?) is created by taskboard_add
   * with kind and status watching (unarmed). Updated, A02: only the card's own task Session may arm it (main's
   * update is refused), so the arm of `output` (default WATCH.armedOutput: a far timer
   * that stays armed; `sourceTaskId`: a taskDone source) is seeded in the stored board (rearmByHook). Answers the
   * seed's result {ok, revision, hook, task} (task: the armed card) and `id`.
   */
  async watchTask(task, { output = WATCH.armedOutput(task.title + ' hook'), sourceTaskId } = {}) {
    const { project, ...fields } = task
    const out = await this.call('boardSeedLegacyWatching', { ...fields, ...opt('project', project), output, ...opt('sourceTaskId', sourceTaskId) })
    assert.equal(out?.ok, true, 'precondition: seeded legacy watching card and arm: ' + json(out))
    await until(async () => Boolean(await this.task(out.task.id)), WAIT.untilMs, WAIT.pollMs)
    return { ...out, id: out.task.id }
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
  /** Whole cards: a read without ids is only an index of the board, so its ids are read in turn. */
  async read(taskIds) { return this.ok(TOOL.read, { taskIds: taskIds ?? (await this.ok(TOOL.read, {})).tasks.map(({ id }) => id) }) }
  /** The card wherever it is: a deletion archives its Projects first, and only `archived: true` reads a card there. */
  async task(id) {
    const [seen] = (await this.read([id])).tasks
    return seen ?? (await this.ok(TOOL.read, { taskIds: [id], archived: true })).tasks[0]
  }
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
  /** PS1/TB2a: a real DSH session with the board's Project-role tools for `projectId`, cached per Project. */
  async projectSession(projectId) {
    this._projectSessions ??= new Map()
    let sessionId = this._projectSessions.get(projectId)
    if (!sessionId) {
      sessionId = await this.session()
      await this.call('coreProjectSession', { sessionId, projectId })
      this._projectSessions.set(projectId, sessionId)
    }
    return sessionId
  }
  /** A Project-role tool call (same assertion shape as tool/ok), never the main manager. */
  async projectTool(projectId, name, args) {
    const out = await this.tool(name, args, await this.projectSession(projectId))
    return out
  }
  async projectOk(projectId, name, args) {
    const value = await this.projectTool(projectId, name, args)
    if (value?.ok !== true) assert.fail(name + ' succeeds in Project ' + projectId + ': ' + json(value) + '\nrow log: ' + json(await this.rowProblems()))
    return value
  }
  /** TB2a: listing Projects is part of main's read-only index; taskboard_project has only create/start. */
  async projects() { return new Map((await this.ok(TOOL.read, {})).projects.map((p) => [p.id, p])) }
  move(id, projectId, extra = {}) { return this.tool(TOOL.update, { id, project_id: projectId, ...extra }) }

  async storedBoard() {
    const raw = await this.call('storageUnit', { domain: STORE.domain })
    return raw === null ? null : JSON.parse(raw).global
  }
  /** The card as the board's file holds it; of an old watch the view shows only what a person needs (its arm and hook ids are not on it). */
  async storedTask(id) { return (await this.storedBoard()).tasks.find((t) => t.id === id) }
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
