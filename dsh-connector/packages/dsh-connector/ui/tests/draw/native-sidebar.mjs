import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clientId } from 'dsh-test-support/client-graph'
import { createBrowserSandbox } from 'dsh-connector-test-helpers/page/browser-sandbox'
import { sdkFile } from 'dsh-connector-test-helpers/sdk'
import { byTag } from './world.mjs'
import { SLOT } from './constants.mjs'

const NATIVE = Object.freeze({ id: '@deepseek-ai/dsh-client-ui-sidebar', bundle: 'lib/client.js',
  react: 'react', jsx: 'react/jsx-runtime', primitives: '@deepseek-ai/dsh-client-ui-primitives/client',
  store: '@deepseek-ai/dsh-client-store', slots: '@deepseek-ai/dsh-client-ui-slots/client',
  sidebar: 'sidebar', icon: 'sidebar.panel.icon', root: 'native-sidebar', plugins: 'plugins', width: 192 })

/** Use the host's shipped sidebar, not a replica of its button markup or click handler. */
export async function mountNativeSidebar(t, sdk, page, referenceLabel) {
  const { React } = page.shim
  const browser = createBrowserSandbox({ lang: 'en', baseURI: page.baseURI })
  browser.sandbox.process = { env: {} }
  const reference = { options: { id: NATIVE.plugins, label: referenceLabel },
    Component: ({ size }) => React.createElement('svg', { width: size, height: size }) }
  const items = () => [...page.entries(SLOT.fish), reference]
  const read = (snapshot) => ({ getSnapshot: () => snapshot, subscribe: () => () => {} })
  const jsx = (type, props, key) => React.createElement(type, { ...props, key })
  const modules = {
    [NATIVE.react]: React,
    [NATIVE.jsx]: { jsx, jsxs: jsx },
    [NATIVE.primitives]: { Tooltip: ({ children }) => children, FishLogo: () => null,
      IconPanelLeftOutlineRegular: () => null, useModalLayer() {}, isDarwinDesktop: () => false },
    [NATIVE.store]: { createSnapshotStore(snapshot) { return { ...read(snapshot), getSnapshot: () => snapshot, set(next) { snapshot = next } } } },
    [NATIVE.slots]: { resolveSlotLabel: (label) => typeof label === 'function' ? label() : label },
  }
  const file = sdkFile(sdk, NATIVE.id, NATIVE.bundle)
  browser.run(readFileSync(file, 'utf8'), file)
  const [bundle] = browser.registrations
  // DSH 0.3 bundles require platform modules through their `/client` entry; the shared alias rule maps it.
  const { apply } = bundle.factory((spec) => {
    const name = clientId(spec, modules)
    assert.ok(Object.hasOwn(modules, name), 'scripted native sidebar requires ' + name)
    return modules[name]
  })
  const registered = new Map()
  const register = (options, Component) => { registered.set(options.name, { options, Component }); return () => {} }
  const subscriptions = []
  apply({ effect: (start) => start(), get: () => undefined, layout: page.layout,
    locale: { register: () => () => {}, subscribe: () => () => {} },
    shortcuts: { catalog: read([]) }, slots: { register, registerFactory: register,
      entriesOfSlot: (name) => name === SLOT.fish ? items() : [],
      subscribe: (name, listener) => { if (name === SLOT.fish) subscriptions.push(listener); return () => {} },
      inject: (_name, start) => { const result = start(); if (result?.next) [...result] },
    } })
  const renderSlot = (name, props, { only, fallback } = {}) => {
    const entry = name === SLOT.fish && items().find(({ options }) => options.id === only)
    return entry ? React.createElement(entry.Component, props) : fallback
  }
  const { Component, options } = registered.get(NATIVE.sidebar)
  const face = options.inject()
  const useSnapshot = (store) => (select) => select(store.getSnapshot())
  page.shim.mount(NATIVE.root, () => React.createElement(Component, {
    ...face, t: (key) => key, width: NATIVE.width, collapsed: false, drawer: false,
    useRemoteAccess: () => false, usePanelInfo: useSnapshot(page.layout.panelInfo),
    usePanels: useSnapshot(face.hooks.panels), useShortcuts: useSnapshot(face.hooks.shortcuts),
    useEntryPins: useSnapshot(face.hooks.entryPins), useEntryActions: useSnapshot(face.hooks.entryActions),
    renderSlot, renderFactorySlot: (name, props) => React.createElement(registered.get(name).Component, { ...props, renderSlot }),
  }))
  t.after(() => browser.clearTimers())
  await page.settle()
  return {
    async sync() { subscriptions.forEach((listener) => listener()); page.shim.rerender(); await page.settle() },
    buttons(label) {
      const navigation = byTag(page.shim.treeOf(NATIVE.root), 'nav')
      return byTag(navigation, 'button').filter((button) => label === undefined || button.props['aria-label'] === label)
    },
    wrapper(button) { return byTag(page.shim.treeOf(NATIVE.root), 'div').find(({ children }) => children.includes(button)) },
  }
}
