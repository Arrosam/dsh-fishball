/**
 * FIX-UI — an archived Project conversation must leave the approved Project view and return to main.
 * Written from the FIX-UI requirements alone over the existing fishball-page component harness
 * (support/nav-page.mjs: the real classic fishball-page client, the real ShortcutsService over in-memory
 * storage and recording shell services).
 *
 * Required observable behavior:
 * - an approved Project conversation is marked data-fishball-project-view + data-fishball-session (ready)
 *   with the Project's sender presentation attributes;
 * - a live syncProjects board update with record.archived === true for the approved Project, while that
 *   conversation is showing, exits the Project conversation and returns to main through the manager
 *   session: ready + main-view, approved Project target cleared, project presentation attributes gone;
 * - DSH's own archive action (workspace archivedSessionIds archive evidence plus the main-view session
 *   selection cleared, before or without a board sync) ends on main, ready, Project target cleared;
 * - active/non-archived records keep updating live Project name/icon presentation and never navigate.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'

const SERVICE = 'fishballPageView'
const HOOK = Object.freeze({
  ready: 'data-fishball-session', mainView: 'data-fishball-main-view', root: 'data-fishball-page',
  projectView: 'data-fishball-project-view', projectIcon: 'data-fishball-project-icon', senderName: 'data-fishball-sender-name',
})
const MAIN = 'session-fbtest-fixui-main'
const PROJECT = Object.freeze({
  a: Object.freeze({ projectId: 'p_fixui_a', sessionId: 'session-fishball-project-fixui-a', name: 'Alpha', icon: 'rocket' }),
  b: Object.freeze({ projectId: 'p_fixui_b', sessionId: 'session-fishball-project-fixui-b', name: 'Beta', icon: 'flag' }),
  other: Object.freeze({ projectId: 'p_fixui_other', sessionId: 'session-fishball-project-fixui-other', name: 'Other', icon: 'book' }),
})
const LISTED = Object.freeze([MAIN, PROJECT.a.sessionId, PROJECT.b.sessionId, PROJECT.other.sessionId])
const COPY = Object.freeze({
  activeFalse: 'an archived:false Project record is active',
  activeOmitted: 'a Project record without archived is active',
  archivedSync: 'a live archived:true board update',
  dshArchive: 'DSH archive clearing the main-view selection',
  dshArchiveBeforeSync: 'DSH archive clearing the selection before an archived board update',
})

const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
function store(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { value = next; for (const fn of [...listeners]) fn() },
  }
}
function catalog(ids) {
  return {
    ids: [...ids], phase: 'ready', projectionsBySession: {},
    byId: Object.fromEntries(ids.map((id) => [id, { id, displayTitle: id, running: false, blank: false, updatedAt: 0, retainedBy: {} }])),
  }
}
function feed(entries = []) {
  const snapshot = { revision: 1, entries: [...entries], change: { kind: 'append', entries: [] }, hasMore: false }
  return { getSnapshot: () => snapshot, subscribe: () => () => {} }
}
/** Attribute-matching <html> that remembers every attribute and inline style the page sets. */
function capturedHtml(lang) {
  const attributes = new Map()
  const styleProps = new Map()
  const style = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'setProperty') return (name, value) => {
        if (value === null || value === undefined || String(value) === '') styleProps.delete(String(name))
        else styleProps.set(String(name), String(value))
      }
      if (prop === 'removeProperty') return (name) => { const old = styleProps.get(String(name)) ?? ''; styleProps.delete(String(name)); return old }
      if (prop === 'getPropertyValue') return (name) => styleProps.get(String(name)) ?? ''
      if (prop === 'getPropertyPriority') return () => ''
      if (prop === 'cssText') return [...styleProps].map(([name, value]) => name + ': ' + value).join('; ')
      if (typeof prop === 'symbol') return undefined
      return styleProps.get(String(prop)) ?? ''
    },
    set(_target, prop, value) {
      if (prop === 'cssText') {
        styleProps.clear()
        for (const part of String(value).split(';')) {
          const at = part.indexOf(':')
          if (at > 0) styleProps.set(part.slice(0, at).trim(), part.slice(at + 1).trim())
        }
        return true
      }
      if (value === null || value === undefined || String(value) === '') styleProps.delete(String(prop))
      else styleProps.set(String(prop), String(value))
      return true
    },
    has(_target, prop) { return styleProps.has(String(prop)) },
    ownKeys() { return [...styleProps.keys()] },
    getOwnPropertyDescriptor(_target, prop) {
      return styleProps.has(String(prop)) ? { configurable: true, enumerable: true, value: styleProps.get(String(prop)) } : undefined
    },
  })
  return {
    lang, dataset: {}, style,
    getAttributeNames: () => [...attributes.keys()],
    hasAttribute: (name) => attributes.has(name),
    getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
    setAttribute: (name, value) => { attributes.set(String(name), String(value)) },
    removeAttribute: (name) => { attributes.delete(String(name)) },
    toggleAttribute(name, force) {
      const on = force ?? !attributes.has(name)
      if (on) attributes.set(name, '')
      else attributes.delete(name)
      return on
    },
    matches() { return false }, closest() { return null }, contains() { return false }, addEventListener() {}, removeEventListener() {},
  }
}

/**
 * One Fishball page with controllable DSH shell services. uiSession.adapter.current is the displayed
 * session selection; uiWorkspace.openSession records every call and shows the session. DSH's own archive
 * state is exposed as the optional `workspaces` service's list snapshot archivedSessionIds (readable by
 * ctx.get('workspaces') and ctx.workspaces), matching DSH's archive evidence beside the cleared selection.
 */
async function createPage(t) {
  const state = {
    manager: MAIN, opens: [], provided: new Map(), current: store({ key: null }),
    bindings: new Map(LISTED.map((id) => [id, { sessionId: id, eventSource: feed() }])),
    list: store(catalog(LISTED)), workspacesList: store({ archivedSessionIds: [] }), root: null,
  }
  const ui = await navPage(t, {
    prepare(pageArg, ctx) {
      state.root = capturedHtml(pageArg.document.documentElement.lang || 'en')
      pageArg.document.documentElement = state.root
      const baseFetch = pageArg.sandbox.fetch
      pageArg.sandbox.fetch = async (input, init = {}) => {
        const url = new URL(String(input?.url ?? input), pageArg.document.baseURI)
        if (url.pathname === NAV_PAGE.sessionRoute) {
          if (url.searchParams.has('sessionId')) return jsonResponse({ sessionId: url.searchParams.get('sessionId'), directReply: null })
          return jsonResponse({ sessionId: state.manager, directReply: null })
        }
        return baseFetch(input, init)
      }
      ctx.provide = (name, service) => {
        state.provided.set(name, service)
        return () => { if (state.provided.get(name) === service) state.provided.delete(name) }
      }
      ctx.sessions = { list: state.list, binding: (id) => state.bindings.get(id), async archive() {}, async fork() {}, async create() {} }
      ctx.uiSession = { adapter: { current: state.current } }
      ctx.uiWorkspace = {
        openSession(id) { state.opens.push(id); state.current.set({ key: id }); return undefined },
        async archiveSession() {}, async startSession() {}, async forkSession() {},
      }
      ctx.uiConversation.binding = () => undefined
      const workspaces = { list: state.workspacesList }
      ctx.workspaces = workspaces
      ctx.get = (name) => (name === 'workspaces' ? workspaces : ctx[name])
    },
  })
  const view = () => state.provided.get(SERVICE)
  const handle = {
    ui, state, view,
    target: () => { const service = view(); return !service ? null : typeof service.viewTarget === 'function' ? service.viewTarget() : service.viewTarget },
    ready: () => ui.html.hasAttribute(HOOK.ready),
    mainView: () => ui.html.hasAttribute(HOOK.mainView),
    current: () => state.current.getSnapshot()?.key ?? null,
    async openProject(target) {
      const service = view()
      assert.ok(service && typeof service.openProjectSession === 'function', 'fishballPageView.openProjectSession is provided')
      const opened = await service.openProjectSession(target)
      await ui.settle()
      return opened
    },
    async syncProjects(projects) {
      const service = view()
      assert.ok(service && typeof service.syncProjects === 'function', 'fishballPageView.syncProjects is provided')
      await service.syncProjects(projects)
      await ui.settle()
    },
    async show(sessionId) { state.current.set({ key: sessionId }); await ui.settle() },
    async clearSelection(snapshot = { key: null }) { state.current.set(snapshot); await ui.settle() },
    markArchivedInWorkspace(sessionId) {
      const current = state.workspacesList.getSnapshot()
      state.workspacesList.set({ ...current, archivedSessionIds: [...new Set([...current.archivedSessionIds, sessionId])] })
    },
  }
  return handle
}

async function settled(tp) {
  const ok = await until(async () => { await tp.ui.settle(); return tp.current() === MAIN }, 2000, 10)
  assert.ok(ok, 'timed out waiting for the initial main view')
  await tp.ui.settle()
  assert.deepEqual(tp.ui.log.errors, [], 'page errors on mount: ' + JSON.stringify(tp.ui.log.errors))
}
function assertNoErrors(tp, label) {
  assert.deepEqual(tp.ui.log.errors, [], label + ': page errors: ' + JSON.stringify(tp.ui.log.errors))
}
/** The approved Project conversation is showing, ready, marked and carrying its Project sender metadata. */
function assertProjectShown(tp, target, label) {
  assert.equal(tp.current(), target.sessionId, label + ': displayed approved Project session')
  assert.equal(tp.ready(), true, label + ': ready')
  assert.equal(tp.mainView(), false, label + ': not main-view')
  assert.equal(tp.state.root.hasAttribute(HOOK.projectView), true, label + ': marked data-fishball-project-view')
  assert.equal(tp.state.root.getAttribute(HOOK.projectIcon), target.icon, label + ': Project icon presentation attribute')
  assert.equal(tp.state.root.getAttribute(HOOK.senderName), target.name, label + ': Project sender name presentation attribute')
  const recorded = tp.target()
  assert.ok(recorded && typeof recorded === 'object', label + ': approved Project target recorded')
  assert.equal(recorded.projectId, target.projectId, label + ': target projectId')
  assert.equal(recorded.sessionId, target.sessionId, label + ': target sessionId')
  assert.equal(recorded.name, target.name, label + ': target live name')
  assert.equal(recorded.icon, target.icon, label + ': target live icon')
}
/** The page ended on the main Fishball conversation, visibly ready, with Project presentation and target cleared. */
function assertMain(tp, label) {
  assert.equal(tp.current(), MAIN, label + ': displayed main conversation')
  assert.equal(tp.ready(), true, label + ': ready (data-fishball-session)')
  assert.equal(tp.mainView(), true, label + ': main-view marker')
  assert.equal(tp.target(), null, label + ': approved Project target cleared')
  assert.equal(tp.state.root.hasAttribute(HOOK.ready), true, label + ': ready attribute present')
  assert.equal(tp.state.root.hasAttribute(HOOK.projectView), false, label + ': data-fishball-project-view cleared')
  assert.equal(tp.state.root.hasAttribute(HOOK.projectIcon), false, label + ': Project icon presentation attribute cleared')
  assert.equal(tp.state.root.hasAttribute(HOOK.senderName), false, label + ': Project sender metadata cleared')
}
function assertReturnedToMain(tp, opensBefore, label) {
  assertMain(tp, label)
  const added = tp.state.opens.slice(opensBefore.length)
  assert.ok(added.includes(MAIN), label + ': returns to main through uiWorkspace.openSession(main), calls ' + JSON.stringify(added))
  assert.equal(tp.state.opens.at(-1), MAIN, label + ': main is the last opened session')
  assert.ok(!added.includes(PROJECT.a.sessionId), label + ': archived Project session is not reopened')
}

// ============================================================================ active metadata sync
caseTest('FIXUI-PROJECT-ACTIVE-SYNC-01', 'active Project keeps live name/icon sync', 'an approved Project conversation whose live syncProjects record is active (archived:false or omitted) keeps its Project view, readiness and project presentation attributes while updating name/icon live without openSession navigation; an unrelated archived Project record never disturbs the shown Project', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const a = { ...PROJECT.a }
  assert.equal(await tp.openProject(a), true, 'precondition: open Project A')
  assertProjectShown(tp, a, 'initial Project A')
  const opensBefore = [...tp.state.opens]
  await tp.syncProjects([{ id: a.projectId, name: 'Beta', icon: 'flag', projectSessionId: a.sessionId, archived: false }])
  const beta = { ...a, name: 'Beta', icon: 'flag' }
  assertProjectShown(tp, beta, COPY.activeFalse)
  assert.deepEqual(tp.state.opens, opensBefore, COPY.activeFalse + ': no navigation')
  await tp.syncProjects([{ id: a.projectId, name: 'Gamma', icon: 'book', projectSessionId: a.sessionId }])
  const gamma = { ...a, name: 'Gamma', icon: 'book' }
  assertProjectShown(tp, gamma, COPY.activeOmitted)
  assert.deepEqual(tp.state.opens, opensBefore, COPY.activeOmitted + ': no navigation')
  await tp.syncProjects([
    { id: PROJECT.other.projectId, name: PROJECT.other.name, icon: PROJECT.other.icon, projectSessionId: PROJECT.other.sessionId, archived: true },
    { id: a.projectId, name: 'Live', icon: 'wrench', projectSessionId: a.sessionId, archived: false },
  ])
  assertProjectShown(tp, { ...a, name: 'Live', icon: 'wrench' }, 'unrelated archived Project record')
  assert.deepEqual(tp.state.opens, opensBefore, 'unrelated archived Project record: no navigation')
  assertNoErrors(tp, 'active metadata sync')
})

// ============================================================================ path (a): live board archive sync
caseTest('FIXUI-PROJECT-ARCHIVE-SYNC-01', 'live archived:true board update returns to main', 'while the approved Project conversation is showing, syncProjects marks that Project record archived:true (even with a changed name/icon): the page exits the Project conversation, opens main through uiWorkspace.openSession, is ready and main-view with the Project target and presentation attributes cleared, never reopens the archived Project, and a later active record does not resurrect it', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const a = { ...PROJECT.a }
  assert.equal(await tp.openProject(a), true, 'precondition: open Project A')
  assertProjectShown(tp, a, 'Project A showing before archive')
  const opensBefore = [...tp.state.opens]
  await tp.syncProjects([{ id: a.projectId, name: 'Renamed', icon: 'flag', projectSessionId: a.sessionId, archived: true }])
  assertReturnedToMain(tp, opensBefore, COPY.archivedSync)
  await tp.show(a.sessionId)
  assert.equal(tp.ready(), false, 'the archived Project session is not ready if displayed directly')
  assert.equal(tp.mainView(), false, 'the archived Project session is not main-view')
  assert.equal(tp.target(), null, 'the archived Project target stays cleared')
  await tp.show(MAIN)
  assertMain(tp, 'main shown again after archived Project')
  const opens = [...tp.state.opens]
  await tp.syncProjects([{ id: a.projectId, name: a.name, icon: a.icon, projectSessionId: a.sessionId, archived: false }])
  assertMain(tp, 'later active record does not resurrect the Project conversation')
  assert.deepEqual(tp.state.opens, opens, 'later active record: no navigation')
  assertNoErrors(tp, COPY.archivedSync)
})

// ============================================================================ path (b): DSH archive clears selection first
caseTest('FIXUI-PROJECT-DSH-ARCHIVE-01', 'DSH archive clearing the selection returns to main without a board sync', 'with DSH archive evidence in the workspaces archivedSessionIds list and the main-view session selection cleared first (null or missing key snapshot) without any syncProjects board update, the showing approved Project conversation returns to main through uiWorkspace.openSession, ready and main-view with target and Project presentation attributes cleared', async (c) => {
  for (const [label, snapshot] of [['null key selection', { key: null }], ['missing key selection', {}]]) {
    const tp = await createPage(c)
    await settled(tp)
    const a = { ...PROJECT.a }
    assert.equal(await tp.openProject(a), true, label + ': precondition: open Project A')
    assertProjectShown(tp, a, label + ': Project A showing before DSH archive')
    const opensBefore = [...tp.state.opens]
    tp.markArchivedInWorkspace(a.sessionId)
    await tp.clearSelection(snapshot)
    assertReturnedToMain(tp, opensBefore, COPY.dshArchive + ' (' + label + ')')
    assertNoErrors(tp, COPY.dshArchive + ' (' + label + ')')
  }
})

caseTest('FIXUI-PROJECT-DSH-ARCHIVE-BEFORE-SYNC-01', 'DSH archive clears the selection before an archived board update still ends on main', 'DSH archive state lists the Project session as archived and clears the main-view selection first; an archived:true board update arriving afterwards (with no page settle between) still leaves the page on the main conversation, ready and main-view, with target and Project presentation attributes cleared; a repeated archived board frame keeps it calmly on main', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const a = { ...PROJECT.a }
  assert.equal(await tp.openProject(a), true, 'precondition: open Project A')
  assertProjectShown(tp, a, 'Project A showing before DSH archive')
  const opensBefore = [...tp.state.opens]
  tp.markArchivedInWorkspace(a.sessionId)
  tp.state.current.set({ key: null })
  await tp.syncProjects([{ id: a.projectId, name: a.name, icon: a.icon, projectSessionId: a.sessionId, archived: true }])
  assertReturnedToMain(tp, opensBefore, COPY.dshArchiveBeforeSync)
  const opens = [...tp.state.opens]
  await tp.syncProjects([{ id: a.projectId, name: a.name, icon: a.icon, projectSessionId: a.sessionId, archived: true }])
  assertMain(tp, 'repeated archived board frame stays on main')
  assert.deepEqual(tp.state.opens, opens, 'repeated archived board frame: no extra navigation')
  assertNoErrors(tp, COPY.dshArchiveBeforeSync)
})