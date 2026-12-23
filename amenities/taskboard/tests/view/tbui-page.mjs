// TBUI view fixtures and page-service doubles (harness only; frames follow the PS1 board view contract).
import { findAll } from 'fishball-test-helpers/react-shim'
import { boardTab, pathOf, project, task } from './page.mjs'
import { FIXTURE, V3 } from './constants.mjs'
import { TBUI } from './tbui-constants.mjs'

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

/** A TBUI fixture Project: base project plus the PS1 view fields board/project entries carry. */
export function tbuiProject(id, name, { parent = null, icon = TBUI.defaultIcon, status = 'active', running = false, archived = false, legacy = false, isDefault = false, sessionId, startError } = {}) {
  const base = project(id, name, parent)
  const projectSessionId = isDefault || legacy ? null : (sessionId === undefined ? 'session-fishball-project-' + id : sessionId)
  return Object.freeze({ ...base, icon, projectSessionStatus: legacy ? null : status, running, archived, projectSessionId, ...(startError === undefined ? {} : { startError }) })
}

export const TBUI_DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true })

const within = (outer, inner) => { for (let at = inner; at; at = at.parent) if (at.id === outer.id) return true; return false }

/** One board frame with full Project entries (icon, binding, status, archived, running) and direct/subtree tallies. */
export function tbuiFrame(tasks, projects, { revision = 1, ...extra } = {}) {
  const all = projects.some((p) => p.id === TBUI.defaultId) ? projects : [TBUI_DEFAULT, ...projects]
  const byId = new Map(all.map((p) => [p.id, p]))
  const tally = (keep) => Object.fromEntries(V3.order.map((s) => [s, tasks.filter((t) => t.status === s && keep(t)).length]))
  const entries = all.map((p) => ({
    id: p.id, name: p.name, parent_project_id: p.parent?.id ?? null, project_path: pathOf(p),
    icon: p.icon ?? TBUI.defaultIcon,
    projectSessionId: p.projectSessionId ?? null,
    projectSessionStatus: p.projectSessionStatus ?? null,
    ...(p.startError === undefined ? {} : { startError: p.startError }),
    archived: Boolean(p.archived), running: Boolean(p.running),
    direct: tally((t) => t.project_id === p.id),
    subtree: tally((t) => within(p, byId.get(t.project_id))),
  }))
  const home = Object.fromEntries(V3.order.map((s) => [s, tasks.filter((t) => t.status === s).length]))
  return { ok: true, revision, timeZone: FIXTURE.timeZone, paused: null, targets: [], tasks, memos: [], updater: { model: null }, defaultProjectId: TBUI.defaultId, projects: entries, home, procedures: [], ...extra }
}

/**
 * An open task in `p` (test data). A legacy root Project has no Project session and its Home tile enters nothing
 * (taskboard-project-entry), so on main its page opens only from a task row's Project path: fixtures that need a
 * legacy Project page carry one of these.
 */
export const openTaskIn = (n, p) => task(n, { project: p, status: 'in_progress' })

/** Mount the task board tab (Home or a Project page). */
export function tbuiTab(c, options = {}) {
  return boardTab(c, options)
}

/**
 * Install fishball-page's public view service (CUI2) for the tab. Records every openProjectSession target, every
 * syncProjects argument and every back() (its return to main). The board asks it to open a verified Project
 * session, to sync live Projects and (the Default tile on main's Home) to return to main.
 */
export function installPageView(tab, { openResult = true, throwOpen = false } = {}) {
  const state = { openCalls: [], syncCalls: [], backCalls: 0, openResult, throwOpen }
  const service = {
    back() {
      state.backCalls += 1
    },
    openProjectSession(target) {
      state.openCalls.push(clone(target))
      if (state.throwOpen) throw new Error('fbtest page view refused')
      return typeof state.openResult === 'function' ? state.openResult(target) : state.openResult
    },
    syncProjects(projects) {
      state.syncCalls.push(clone(projects))
      return true
    },
  }
  tab.world.services[TBUI.pageService] = service
  tab.world.root.provide(TBUI.pageService, service)
  return state
}

/**
 * Mount the task board's conversation-header checklist entry for `sessionId` (as DSH mounts it per conversation),
 * under its own root key; `buttons()` reads what it draws, `unmount()` removes it.
 */
export function mountHeaderEntry(tab, sessionId, key = 'tbui-header-' + sessionId) {
  const entry = tab.world.entries(TBUI.header.slot).find((e) => e.options.id === TBUI.header.id || e.options.key === TBUI.header.id)
  if (!entry) throw new Error('the task board registers no ' + TBUI.header.slot + ' entry ' + TBUI.header.id)
  tab.world.shim.mount(key, () => tab.world.renderEntry(entry, { sessionId }))
  return {
    sessionId,
    buttons: () => findAll(tab.world.shim.treeOf(key) ?? [], (n) => n.tag === 'button'),
    unmount: () => tab.world.shim.unmountRoot(key),
  }
}

/** A route answer {status, json} carrying the canonical refusal code. */
export const refused = (code, status = TBUI.http.conflict, extra = {}) => ({ status, json: { ok: false, code, ...extra } })
export const okJson = (body) => ({ status: TBUI.http.ok, json: { ok: true, revision: 2, ...body } })

/** Fetch calls recorded since `from` for one pathname. */
export function callsTo(tab, path, from = 0) {
  return tab.fetches().slice(from).filter((call) => call.path === path)
}
/** One call's method and JSON body. */
export function callShape(call) {
  return { method: call.method, path: call.path, body: call.json() }
}
/** The last board frame's Project entry for `id`. */
export function entryFrom(tab, id) {
  return (tab.view?.projects ?? []).find((p) => p.id === id)
}
/** Replace one Project entry in the last delivered frame (returns a new frame). */
export function patchedFrame(tab, id, patch, revision = (tab.view?.revision ?? 1) + 1) {
  const projects = tab.view.projects.map((p) => (p.id === id ? { ...p, ...patch } : p))
  return { ...tab.view, revision, projects }
}
