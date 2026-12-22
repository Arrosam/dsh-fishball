/**
 * DSH's own right sidebar under the scripted Task board page (harness only): the client DSH serves for
 * dsh-client-ui-sidebar-right (and the docking kit it requires), loaded from the DSH version under test and applied as DSH
 * applies it, so `sidebarRight`, `sidebarRightTabs`, the per-session layout store and a body's `useTabInfo` are DSH's code
 * and not a double. What stands in here, and is therefore not proved:
 * - DSH's page around it (the session selection, the layout's active panel, slots, shortcuts, menus, resources);
 * - dsh-client-store, which DSH ships only inside its web shell's bundle: three functions of its public contract;
 * - the drawing: `seat` draws no pane, strip or glow, only the board bodies DSH's tab layout keeps mounted (a visited
 *   keepMounted body stays, hidden, until its tab closes: dsh-client-ui-dockkit TabLayout, SidebarRight TabSlot), and `strip`
 *   only what each tab's chip (a floating panel's header) shows as its title: the page's title entry, else the captured text.
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { createReactShim, fakePrimitives, findAll, jsxRuntime, snapshotStore } from 'fishball-test-helpers/react-shim'
import { TASKBOARD } from './constants.mjs'

const DSH = Object.freeze({
  scope: '@deepseek-ai/', client: path.join('lib', 'client.js'), manifest: 'package.json',
  sidebar: 'dsh-client-ui-sidebar-right', dockkit: 'dsh-client-ui-dockkit', primitives: 'dsh-client-ui-primitives', store: 'dsh-client-store',
  slot: Object.freeze({ seat: 'rightbar.session', body: 'sidebar.right.pane.tab', title: 'sidebar.right.pane.tab.title' }),
  dock: 'dock', float: 'float',
  /** The page type DSH ships beside the board (dsh-client-ui-sidebar-files), so an empty pane gets the guide. */
  other: 'files',
})
/** The harness's marks on what `seat` draws. */
const MARK = Object.freeze({ tab: 'data-fbtest-sidebar-tab', seat: 'fbtest-sidebar-', title: 'data-fbtest-sidebar-title', strip: 'fbtest-sidebar-strip-' })
/** The keyed seats a tab type registers into, and the kind of the page type beside the board (its title is the same text). */
export const TAB_SEAT = Object.freeze({ body: DSH.slot.body, title: DSH.slot.title, other: DSH.other })

const nothing = () => {}
class SilentObserver { observe() {} disconnect() {} }
const notifySubscribers = (listeners) => { for (const fn of [...listeners]) fn() }
/** dsh-client-store's face as this client uses it: an action edits a draft, and a commit that changes nothing is silent. */
function defineStore(spec) {
  return { spec, create() {
    const store = snapshotStore(spec.init())
    const actions = Object.fromEntries(Object.entries(spec.actions).map(([name, act]) => [name, (...args) => {
      const before = store.getSnapshot()
      const draft = { ...before }
      act(draft, ...args)
      if (Object.keys(draft).some((key) => draft[key] !== before[key])) store.set(draft)
    }]))
    return { store, actions, getSnapshot: store.getSnapshot, subscribe: store.subscribe }
  } }
}
/** localStorage over a Map, so a second page (a reload) finds the first one's saved layouts. */
export function savedLayouts() {
  const kept = new Map()
  return {
    get length() { return kept.size }, key: (i) => [...kept.keys()][i] ?? null, getItem: (key) => kept.get(key) ?? null,
    setItem(key, value) { kept.set(key, String(value)) }, removeItem(key) { kept.delete(key) },
  }
}
/** The exports of DSH's served sidebar client, its required modules answered from the same DSH. */
function loadSidebarClient(document, localStorage, page) {
  // DSH's hooks run inside the page's React (`page.React`), which exists only once the page is loaded.
  const own = createReactShim().React
  const React = { ...own, ...Object.fromEntries(Object.keys(own).filter((name) => name.startsWith('use')).map((name) => [name, (...args) => page.React[name](...args)])) }
  const primitives = fakePrimitives(React)
  const modules = new Map(Object.entries({
    react: React, 'react/jsx-runtime': jsxRuntime(React), 'react-dom': { flushSync: (fn) => fn(), createPortal: (node) => node },
    [DSH.scope + DSH.primitives]: primitives, [DSH.scope + DSH.store]: { createSnapshotStore: snapshotStore, notifySubscribers, defineStore },
  }))
  const require = (spec) => {
    const id = spec.replace(/\/client$/, '')
    if (modules.has(id)) return modules.get(id)
    if (!id.startsWith(DSH.scope)) return createRequire(path.join(dshPackageDir(DSH.sidebar), DSH.manifest))(id)
    let factory
    const window = { __ModuleLoader__: { load: (entry) => { factory = entry.factory } } }
    new Function('window', 'document', 'localStorage', 'MutationObserver', fs.readFileSync(path.join(dshPackageDir(id.slice(DSH.scope.length)), DSH.client), 'utf8'))(window, document, localStorage, SilentObserver)
    modules.set(id, factory(require))
    return modules.get(id)
  }
  return require(DSH.scope + DSH.sidebar)
}

/**
 * One page's right sidebar.
 * @param options.storage - savedLayouts() shared by the pages of one browser.
 * @param options.tabsIn - false: a controller without the unpublished `tabsIn`, as ISidebarRight allows.
 */
export function dshSidebar({ storage = savedLayouts(), tabsIn = true } = {}) {
  const element = { style: {}, setAttribute: nothing, append: nothing, appendChild: nothing }
  const document = { activeElement: null, addEventListener: nothing, removeEventListener: nothing, querySelectorAll: () => [], querySelector: () => null, createElement: () => element, head: element }
  const provided = {}
  const slots = new Map()
  const sessionKey = snapshotStore({ key: undefined })
  const panel = snapshotStore({ activePanelId: null })
  const release = () => nothing
  const page = { React: undefined }
  /** A Cordis effect: a disposer, or a generator of them. */
  const run = (fn) => { const made = fn(); if (made && typeof made.next === 'function') for (const step of made) void step; return nothing }
  loadSidebarClient(document, storage, page).apply({
    effect: run,
    locale: { bind: () => (key) => key, register: release },
    sessions: { retain: () => ({ ready: Promise.resolve(), release: nothing }) },
    uiSession: { adapter: { current: sessionKey } },
    layout: { panelInfo: panel, openRightbar: nothing, closeRightbar: nothing },
    resources: { pin: nothing },
    contextMenus: { register: release, active: snapshotStore(undefined) },
    shortcuts: { register: release, runtime: 'web', catalog: snapshotStore([]), closeWindow: async () => {} },
    slots: { inject: (_name, fn) => run(fn), register: (options) => { slots.set(options.name, options); return nothing }, entriesOfSlot: () => [], subscribe: release },
    reflect: { provide: (name, value) => { provided[name] = value; return async () => {} } },
  })
  const { sidebarRight: controller, sidebarRightTabs: tabs } = provided
  tabs.register({ id: DSH.other, kind: DSH.other, priority: 'builtin', title: () => DSH.other, guide: [{ id: DSH.other, order: 1, title: () => DSH.other }] })
  const seatOptions = slots.get(DSH.slot.seat)
  /** Session → its layout store, minted when its seat first renders. */
  const stores = new Map()
  /** Session → its strip of tab titles, for `strip`. */
  const strips = new Map()
  const onScreen = (sid) => controller.mounted.getSnapshot() === sid
  const layoutOf = (sid) => stores.get(sid)?.getSnapshot().bySession[sid]?.layout
  const paneOf = (layout, tabId) => Object.values(layout.nodes).find((node) => node.kind === 'pane' && node.tabs.includes(tabId))
  const displayed = (sid, tabId) => {
    const layout = layoutOf(sid)
    const pane = paneOf(layout, tabId)
    return onScreen(sid) && pane.activeTabId === tabId && (pane.host === DSH.float || layout.expanded)
  }
  const boards = (sid) => Object.values(layoutOf(sid)?.tabs ?? {}).filter((tab) => tab.kind === TASKBOARD.moduleId)
  const boardOf = (sid) => { const [board, ...more] = boards(sid); if (!board || more.length) throw new Error('expected one board in ' + sid + ', found ' + boards(sid).length); return board }
  const own = {
    controller, tabs, layoutOf, boards,
    /** What the page is given as `sidebarRight`. */
    service: tabsIn ? controller : Object.create(controller, { tabsIn: { value: undefined } }),
    /** The selected session changes (a global panel, or no session: undefined). */
    show(sid) {
      if (sid !== undefined) sessionKey.set({ key: sid })
      panel.set({ activePanelId: sid === undefined ? 'fbtest-global-panel' : null })
    },
    flashes: (sid) => controller.flashOf(sid).getSnapshot()?.serial ?? 0,
    /** How often an open settled on each board (DSH counts it in the tab's navigation revision). */
    opens: (sid) => boards(sid).map((tab) => controller.tabDomain.occurrence(sid, tab).navigation.getSnapshot().revision),
    /** Where session `sid`'s boards are: per board its host, whether its pane is the active one, and whether it is displayed. */
    places: (sid) => boards(sid).map(({ id }) => { const layout = layoutOf(sid); const pane = paneOf(layout, id); return { id, pane: pane.id, host: pane.host, displayed: displayed(sid, id) } }),
    expanded: (sid) => Boolean(layoutOf(sid)?.expanded),
    /** The owner's moves in the session on screen, by the calls DSH's own controls make. */
    owner: Object.freeze({
      open: () => controller.openTab(TASKBOARD.moduleId),
      openOther: () => controller.openTab(DSH.other),
      /** The board's pane split, files shown in the new, active half. */
      split(sid) { boardOf(sid); if (!controller.split()) throw new Error('DSH split nothing'); controller.openTab(DSH.other) },
      float(sid) { controller.float(boardOf(sid).id) },
      close(sid) { controller.close(boardOf(sid).id) },
      collapse() { if (!controller.isExpanded()) throw new Error('the column is collapsed already'); controller.toggleExpanded() },
      expand() { if (controller.isExpanded()) throw new Error('the column is expanded already'); controller.toggleExpanded() },
    }),
    /**
     * Render session `sid`'s seat in the tab's page (boardTab), once per session: its store is minted, and each board tab
     * gets a body with DSH's own `useTabInfo` from the first time it is displayed until it closes. The tab's readers then
     * look at this session's displayed board, else its first body.
     */
    seat(tab, sid) {
      const { React, shim } = tab.world
      page.React = React
      if (!stores.has(sid)) {
        const instance = seatOptions.store.create(sid)
        stores.set(sid, instance)
        const { keyedHooks, occurrence } = seatOptions.inject(sid)
        const useStore = (select) => select(React.useSyncExternalStore(instance.subscribe, instance.getSnapshot))
        const useTabNavigation = (id) => { const source = keyedHooks.tabNavigation(id); return React.useSyncExternalStore(source.subscribe, source.getSnapshot) }
        /** DSH's `useTabInfo` for a tab's body or title seat (SidebarRight TabSlot). */
        const useInfoHook = (slot, record, active) => {
          const { signal, tabActions } = occurrence(record)
          return React.useMemo(() => seatOptions.children[slot].inject.hooks.tabInfo({ sessionId: sid }, { shortcuts: [], tabId: record.id, title: slot === DSH.slot.title, fullscreen: false, active, signal, actions: tabActions, useStore, useTabNavigation }), [record.id, active, signal])
        }
        const Body = ({ record, active }) => tab.renderBody(sid, { useTabInfo: useInfoHook(DSH.slot.body, record, active) })
        const Title = ({ record, active }) => {
          const useTabInfo = useInfoHook(DSH.slot.title, record, active)
          const entry = tab.world.entries(DSH.slot.title).find((e) => e.options.key === (tabs.get(record.kind)?.id ?? record.kind))
          return entry ? tab.world.renderEntry(entry, { sessionId: sid, useTabInfo }) : record.title
        }
        strips.set(sid, () => {
          useStore((state) => state)
          React.useSyncExternalStore(controller.mounted.subscribe, controller.mounted.getSnapshot)
          return Object.values(layoutOf(sid)?.tabs ?? {}).map((record) => React.createElement('span', { key: occurrence(record).id, [MARK.title]: record.id }, React.createElement(Title, { record, active: onScreen(sid) })))
        })
        const visited = new Set()
        const Seat = () => {
          useStore((state) => state)
          React.useSyncExternalStore(controller.mounted.subscribe, controller.mounted.getSnapshot)
          React.useEffect(() => { if (onScreen(sid) && !layoutOf(sid)) instance.actions.open(sid) }, [onScreen(sid)])
          for (const { id } of boards(sid)) if (displayed(sid, id)) visited.add(id)
          return React.createElement('div', { hidden: !onScreen(sid) }, boards(sid).filter(({ id }) => visited.has(id)).map((record) => {
            const { id: key } = occurrence(record)
            return React.createElement('div', { key, [MARK.tab]: record.id, hidden: !displayed(sid, record.id) }, React.createElement(Body, { record, active: onScreen(sid) }))
          }))
        }
        shim.mount(MARK.seat + sid, () => React.createElement(Seat))
      } else shim.rerender()
      tab.readFrom(() => {
        const bodies = findAll(shim.treeOf(MARK.seat + sid), (n) => n.props?.[MARK.tab] !== undefined)
        const shown = bodies.find((n) => !n.props.hidden) ?? bodies[0]
        return shown ? [shown] : []
      })
    },
    /** Render the titles of session `sid`'s tabs, whichever pane or floating panel holds them, beside its `seat`. */
    strip(tab, sid) { tab.world.shim.mount(MARK.strip + sid, () => tab.world.React.createElement(strips.get(sid))) },
    /** What `strip` shows: tab id → the title's rendered nodes. */
    titles: (tab, sid) => new Map(findAll(tab.world.shim.treeOf(MARK.strip + sid), (n) => n.props?.[MARK.title] !== undefined).map((n) => [n.props[MARK.title], n.children])),
    /** The lifetime DSH gives a tab record: another `id`, or an aborted `signal`, is another body and title. */
    lifetimes: (sid) => boards(sid).map((record) => { const { id, signal } = controller.tabDomain.occurrence(sid, record); return { id, ended: signal.aborted } }),
  }
  return own
}
