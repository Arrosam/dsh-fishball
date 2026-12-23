// PS1 service-level harness: the board's real store and service over an in-memory storage domain
// that survives a cold start (s04a/world.mjs openBoard), with the fake core's projectSessions
// boundary double (./fake-project-sessions.mjs) and a mutable main session id. Used for the board
// port contract, brief/ownerWords storage, legacy migration, and restart recovery/delete rows.
import { answer, json } from '../v4-support.mjs'
import { memoryDomain, openBoard } from '../s04a/world.mjs'
import { asMain } from '../main-caller.mjs'
import { projectRecord } from '../tb2a/world.mjs'
import { emptyDoc } from '../../src/store.js'
import { bindProjectRuntime } from '../../src/project-handoff.js'
import { projectSessionsDouble, projectSessionsState, reservedProjectSessionId } from './fake-project-sessions.mjs'

export { json, memoryDomain, reservedProjectSessionId }

/** A fresh in-memory board domain whose stored Projects are Default plus `projects` (legacy fixtures). */
export function domainWithProjects(projects = []) {
  const base = emptyDoc()
  return memoryDomain({ ...base, projects: [...base.projects, ...projects.map((p) => JSON.parse(JSON.stringify(p)))] })
}
export const PS1_MAIN = 'session-fbtest-ps1-main'
export const PS1_BRIEF = Object.freeze({
  goal: 'fbtest PS1 goal: ship the Project session',
  criteria: 'fbtest PS1 criteria: every handoff idempotent',
  background: 'fbtest PS1 background: derived from requirements only',
})
export const PS1_DEFAULTS = Object.freeze({
  icon: 'folder', icons: Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  sessionPrefix: 'session-fishball-project-', briefPrefix: 'fb_project_brief_', defaultProjectId: 'p_default',
  status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
  handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' }),
})

/** One stored Project whose start stands at status+state (lastError only on a recorded failure). */
export function standingRecord({ id, status, state, parent = null }) {
  const requestId = 'fbtest-ps1-standing-' + id
  const record = projectRecord({ id, name: 'fbtest ' + id, parent, status, requestId, sessionId: reservedProjectSessionId(requestId, 0) })
  return { ...record, projectHandoff: { requestId, state, ...(status === PS1_DEFAULTS.status.startFailed ? { lastError: 'fbtest-recorded-' + state } : {}) } }
}

export function ps1FakeCore({ main = PS1_MAIN } = {}) {
  const ps1 = projectSessionsState()
  let mainSessionId = main
  const core = { state: { port: undefined }, ps1 }
  const double = projectSessionsDouble({ getPort: () => core.state.port, plans: ps1, archived: ps1.archived, held: ps1.held })
  core.calls = double.calls
  core.release = double.release
  core.held = ps1.held
  core.taskSessions = Object.freeze({
    async archive(request) { return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, archived: true } },
    async reopen(request) { return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId } },
    withdrawInput: () => 0, restoreInput: () => 0,
  })
  core.taskCards = Object.freeze({ withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) })
  core.instance = Object.freeze({
    manager: Object.freeze({ sessionId: () => mainSessionId }),
    taskSessions: core.taskSessions,
    taskCards: core.taskCards,
    projectSessions: double.projectSessions,
  })
  core.setMain = (sessionId) => { mainSessionId = sessionId; return true }
  return core
}

/** A call whose refusal carries core's own code (`answer` maps codes the board does not know to board-unavailable). */
export async function coreAnswer(call) {
  try { return await call() } catch (error) { return { ok: false, code: error?.code ?? error?.message ?? String(error) } }
}

/** Open one PS1 board over `domain` with `core`; exposes service/project/start/view/port/recovery helpers. */
export async function openPs1(t, { core = ps1FakeCore(), domain = memoryDomain(), clock = { at: 1_000 } } = {}) {
  const board = await openBoard(t, domain, core, clock)
  const { service, store } = board
  // The registered board port carries both task and Project methods; use it directly.
  core.state.port = service.taskPort
  // TB1 keeps service.js frozen: project-service/project-handoff read core through the runtime resolver routes bind.
  bindProjectRuntime({
    core: () => core.instance,
    agents: () => ({ get: () => undefined }),
    archivedIds: () => [...core.ps1.archived],
  })
  const w = {
    ...board, core, domain, service, store,
    port: () => service.taskPort,
    /** As main's tool calls it; a case about another caller uses `service.project` itself. */
    project: (args, options) => answer(() => service.project(args, asMain(core.instance, args, options))),
    start: (args, options) => answer(() => service.project({ action: 'start', ...args }, options)),
    archive: (projectId) => coreAnswer(() => service.archiveProject({ projectId })),
    unarchive: (projectId) => coreAnswer(() => service.unarchiveProject({ projectId })),
    startRoute: (body) => answer(() => service.startProjectRoute(body)),
    create: (name, extra = {}, options) => w.project({ action: 'create', name, ...PS1_BRIEF, ...extra }, options),
    view: () => service.view(),
    entry: (projectId) => service.view().projects.find((project) => project.id === projectId) ?? null,
    stored: (projectId) => store.read().projects.find((project) => project.id === projectId) ?? null,
    storedProjects: () => store.read().projects,
    async recoverProjects() { await service.recoverProjects(); for (let i = 0; i < 10; i += 1) await Promise.resolve(); return true },
    async recoverDeletion() { await service.recoverDeletion(); for (let i = 0; i < 10; i += 1) await Promise.resolve(); return true },
    release: () => core.release(),
    calls: () => core.calls,
  }
  return w
}

/** Hold the board's next writes (as if others were queued before them) until release(). */
export function gateWrites(domain) {
  const store = domain.domain.global
  const set = store.set
  let release
  const gate = { waiting: false, release: () => { store.set = set; release() } }
  const opened = new Promise((resolve) => { release = resolve })
  store.set = async (next) => { gate.waiting = true; await opened; return set(next) }
  return gate
}

/** Deep clone through JSON (test values only). */
export const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
/** The text of a brief block array. */
export const textOf = (blocks) => (Array.isArray(blocks) ? blocks.map((b) => (typeof b?.text === 'string' ? b.text : '')).join('\n') : '')
/** Owner-word blocks appear in the ensure brief blocks unchanged and in order (other blocks may sit between them). */
export function assertOwnerBlocksInOrder(blocks, ownerWords) {
  let from = 0
  for (const word of ownerWords) {
    let found = -1
    for (let i = from; i < blocks.length; i += 1) if (json(blocks[i]) === json(word)) { found = i; break }
    if (found < 0) throw new Error('owner word block present in order: ' + json(word) + ' in ' + json(blocks))
    from = found + 1
  }
}

/** A refusal {ok:false,code,field?} (field checked only when given). */
export function refused(out, code, field) {
  if (out?.ok !== false || out.code !== code) throw new Error('expected refusal ' + code + ': ' + json(out))
  if (field !== undefined && out.field !== field) throw new Error('expected field ' + field + ': ' + json(out))
  return out
}
