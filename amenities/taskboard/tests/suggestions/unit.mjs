/**
 * The next-steps rows below the host: the board's real store and createSuggestions over an in-memory domain, a scripted
 * model, main's model, DSH's archive and DSH's events, on a mocked clock (`timers`: node:test's mock timers, enabled here).
 * Interface as the lead gave it (2026-12-22): createSuggestions({store, model, mainModel, managerSessionId, language,
 * changed, on, logger}) → {read({sessionId, language}), dispose()}; bindProjectRuntime({archivedIds}) reads the archive.
 */
import { settle } from 'fishball-test-helpers/wait'
import { memoryDomain } from '../s04a/world.mjs'
import { emptyDoc, openStore } from '../../src/store.js'
import { createSuggestions } from '../../src/suggestions.js'
import { bindProjectRuntime } from '../../src/project-handoff.js'
import { MODEL, PROJECT, STATUS } from '../system/constants.mjs'
import { SUG } from './names.mjs'

const MAIN = 'session-fbtest-main'
const START = 1_000_000
/** DSH's workspace registry service, and the event Cordis emits when a service appears or changes. */
export const REGISTRY = Object.freeze({ service: 'workspaceRegistry', event: 'internal/service' })
/** The archive as DSH may serve it: not readable in either way, or the archived session ids. */
export const UNREADABLE = Object.freeze({ missing: () => undefined, throwing: () => { throw new Error('fbtest registry not ready') } })
export const readable = (...ids) => () => ids

export const task = (n, { status = STATUS.done, project = PROJECT.defaultId } = {}) => ({
  id: 't_fbtest_' + n, kind: 'work', project_id: project, title: 'fbtest task ' + n, note: '', status, version: 1, createdAt: n, updatedAt: n,
})
/** A stored Project without a session of its own. */
export const plainProject = (n, parent = null) => ({ id: 'p_fbtest_' + n, name: 'fbtest project ' + n, parent_project_id: parent })
/** A stored Project with its own admitted Project session. */
export const project = (n) => ({
  ...plainProject(n),
  projectSessionId: PROJECT.sessionPrefix + 'fbtest-' + n, projectSessionStatus: PROJECT.status.active,
  projectHandoff: { requestId: 'fbtest-request-' + n, state: PROJECT.handoff.admitted },
  brief: { goal: 'g', criteria: 'c', background: 'b', ownerWords: [], messageId: PROJECT.briefPrefix + 'p_fbtest_' + n, createdAt: 1 },
})

/** The round's own task: the last open one, closed by `empty`. */
export const OWN = task(1, { status: STATUS.inProgress })
export const pickOwn = (title) => ({ title, sourceId: OWN.id })

/**
 * One board with OWN open. `answer()` gives each request's text or promise, `mainModel()` main's route, `archive` one of the
 * readers above. `calls`: every model.complete call [route, request, signal]; `archiveReads`: how often the archive was read.
 */
export async function openUnit(timers, { projects = [], tasks = [], answer = () => '{}', mainModel = () => ({ ...MODEL }), archive = readable() } = {}) {
  timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START })
  const base = emptyDoc()
  const { domain } = memoryDomain({ ...base, projects: [...base.projects, ...projects], tasks: [OWN, ...tasks] })
  // `u.write(next)` may hold one write of the board back (a slow disk): it is durable once the hook settles.
  const save = domain.global.set
  domain.global.set = async (next) => { await u.write?.(next); return save(next) }
  const u = { calls: [], archive, archiveReads: 0, answer, mainModel }
  const store = u.store = await openStore({ storage: { domain: { open: async () => domain } } }, { defineDomain: (spec) => spec })
  bindProjectRuntime({ archivedIds: () => { u.archiveReads += 1; return u.archive() } })
  let listeners = []
  /** Starts the feature on the store, as a host start does. */
  u.start = async () => {
    u.suggestions = createSuggestions({
      store, managerSessionId: () => MAIN, mainModel: () => u.mainModel(), changed: () => {},
      model: { complete: async (...call) => { u.calls.push(call); return u.answer() } },
      language: { read: () => 'en', onChange: () => () => {} },
      on: (event, fn) => { const entry = { event, fn }; listeners.push(entry); return () => { listeners = listeners.filter((l) => l !== entry) } },
      logger: { warn: () => {} },
    })
    await settle()
  }
  u.restart = async () => { u.suggestions.dispose(); await settle(); await u.start() }
  u.pass = async (ms) => { timers.tick(ms); await settle() }
  u.emit = async (event, ...args) => { for (const l of [...listeners]) if (l.event === event) l.fn(...args); await settle() }
  /** Cordis tells that the registry service (or `name`) came or changed. */
  u.announce = (name = REGISTRY.service) => u.emit(REGISTRY.event, name, {})
  u.setTask = async (next) => { await store.change((doc) => ({ doc: { ...doc, tasks: [...doc.tasks.filter((t) => t.id !== next.id), next] } })); await settle() }
  /** Opens OWN again and closes it: one more emptying (the first call only closes it). */
  u.empty = async () => {
    const now = store.read().tasks.find((t) => t.id === OWN.id)
    if (now.status === STATUS.done) await u.setTask({ ...now, status: STATUS.inProgress, version: now.version + 1 })
    await u.setTask({ ...now, status: STATUS.done, version: now.version + 2 })
  }
  u.record = () => store.read().suggestions
  /** The whole board's requests alone: a Project's own request (PNS 2) never cites OWN, a done task of Default. */
  u.boardCalls = () => u.calls.filter(([, { data }]) => data.sources.some((s) => s.id === OWN.id))
  u.read = async () => u.suggestions.read({ sessionId: MAIN, language: 'en' })
  /** One emptied board answered with `text`: the phase and titles the page then reads. */
  u.answered = async (text) => {
    u.answer = () => text
    await u.empty()
    await u.pass(SUG.emptyMs)
    const { phase, items } = await u.read()
    return [phase, items.map((item) => item.title)]
  }
  u.stop = async () => { u.suggestions.dispose(); await store.close(); bindProjectRuntime({}); timers.reset() }
  await u.start()
  return u
}
/** openUnit for one test, stopped after it. */
export async function unitFor(t, options) {
  const u = await openUnit(t.mock.timers, options)
  t.after(() => u.stop())
  return u
}
