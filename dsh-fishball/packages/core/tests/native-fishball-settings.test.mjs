// Package-level coverage: real core client and DSH form logic, scripted shell and settings Host.
import assert from 'node:assert/strict'
import test from 'node:test'
import { textOf } from 'fishball-test-helpers/react-shim'
import { CATALOG, CORE, DSH, FIELDS, FIXTURE, MARK } from './settings/constants.mjs'
import { coreWorld, loadCorePage } from './settings/page.mjs'

const SECTION = 'settings.section'
const LABEL = 'Fishball'
const MANAGER_SERVICE = 'remote.pluginManager'
const BUNDLE_INVENTORY = [{ name: CORE.bundle, installed: true, availability: 'available' }]
const DETAILS = 'Plugin details'
const TASKBOARD_HOST = /task\s*board host (?:address|url)/i
const PLUGINS_FALLBACK = /\b(?:open|go to|use) (?:the )?Plugins\b|\b(?:edit|configure)\b[^.!?]*\bin Plugins\b/i
const FIELD = FIELDS.metadata
const STORED = { connect: { clientMetadataUrl: FIXTURE.storedMetadataUrl } }
const LEGACY_EDIT = 'https://owner.test/edited-in-plugins/client.json'

async function openSettings(t, { navigation = true } = {}) {
  const world = coreWorld({
    core: STORED,
    navigation,
    remoteSession: { async modelCatalog() { return { ok: true, value: CATALOG.mixed } } },
    services: { [MANAGER_SERVICE]: {
      async listBundles() { return { ok: true, value: BUNDLE_INVENTORY } },
    } },
  })
  // This fixture keeps composition fixed; rc.3 describes its namespaces as a list of rows.
  const configForms = world.services.configForms
  const directory = {
    status: DSH.status.ready,
    view: { namespaces: [...world.namespaces].map(([ns, state]) => ({ ns, ...state })), writable: true, hasDocument: true },
    error: null,
  }
  const describe = { ...configForms.describe(), getSnapshot: () => directory }
  configForms.describe = () => describe
  // The harness's generic proxy supplies a refusal for unknown Remote namespaces. Let Cordis
  // resolve this real namespace service instead, as it does for the scripted remote.session.
  const remote = world.services.remote
  world.services.remote = new Proxy(remote, {
    get(target, key, receiver) {
      return key === 'pluginManager' ? undefined : Reflect.get(target, key, receiver)
    },
  })
  // Supply the renderer's public child outlet at the existing scripted-page boundary.
  const renderEntry = world.renderEntry
  world.renderEntry = (entry, props) => {
    const children = entry.options.children
    if (!children) return renderEntry(entry, props)
    return renderEntry(entry, {
      renderSlot(name, owner, { only, entryKey, fallback = null } = {}) {
        assert.ok(Object.hasOwn(children, name), 'native renderer requires a declared child slot')
        const entries = world.entries(name)
          .filter(({ options }) => (only === undefined || options.id === only) && (entryKey === undefined || options.key === entryKey))
          .sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
        return entries.length ? entries.map((child) => world.renderEntry(child, owner)) : fallback
      },
      ...props,
    })
  }
  const page = await loadCorePage(t, world)
  assert.deepEqual(world.errors, [])
  assert.deepEqual(world.failedFibers, [])
  const entries = world.entries(SECTION).filter(({ options }) =>
    (typeof options.label === 'function' ? options.label() : options.label) === LABEL)
  assert.equal(entries.length, 1, 'the native Settings navigation lists Fishball once')
  let closed = 0
  const open = () => page.mount(SECTION, () => world.renderEntry(entries[0], { close: () => { closed += 1 } }))
  await open()
  return { page, open, tree: () => page.tree(SECTION), closed: () => closed }
}

function metadataInput(page, nodes) {
  const fields = page.byAttr(MARK.field, FIELD.name, nodes)
  assert.equal(fields.length, 1, 'the existing metadata setting is present exactly once')
  const [input] = page.find((node) => node.tag === 'input', fields)
  assert.ok(input && !input.props.disabled && !input.props.readOnly, 'metadata is editable here, not just linked from here')
  return input
}

async function stageAndSave(page, tree, value) {
  const before = page.world.mutations.length
  await page.edit(metadataInput(page, tree()), value)
  assert.equal(page.world.mutations.length, before, 'an unsaved draft does not write')
  const save = page.saveButton(tree())
  assert.ok(save && !save.props.disabled, 'the existing form can save the change')
  await page.press(save)
}

function pluginDetails(page, tree) {
  return page.find((node) =>
    (node.tag === 'button' || node.tag === 'a') && (node.props['aria-label'] ?? textOf(node).trim()) === DETAILS, tree())
}

test('Settings → Fishball opens the existing core controls, not a fallback page or Taskboard editor', async (t) => {
  const { page, tree } = await openSettings(t)
  assert.equal(metadataInput(page, tree()).props.value, FIXTURE.storedMetadataUrl)
  assert.doesNotMatch(page.text(tree()), TASKBOARD_HOST)
  assert.doesNotMatch(page.text(tree()), PLUGINS_FALLBACK)
  assert.deepEqual(page.world.mutations, [], 'opening Settings does not write configuration')
})

test('committed changes round-trip between Settings → Fishball and Plugins without a new settings namespace', async (t) => {
  const { page, tree, open } = await openSettings(t)
  await stageAndSave(page, tree, FIXTURE.metadataUrl)
  await page.unmount(SECTION)
  await page.open()
  assert.equal(metadataInput(page, page.tree()).props.value, FIXTURE.metadataUrl)

  await stageAndSave(page, () => page.tree(), LEGACY_EDIT)
  await page.close()
  await open()
  assert.equal(metadataInput(page, tree()).props.value, LEGACY_EDIT)
  assert.deepEqual(page.world.mutations, [FIXTURE.metadataUrl, LEGACY_EDIT].map((value, index) => ({
    ns: CORE.namespace,
    expectedRevision: FIXTURE.revision + index,
    ops: [{ op: DSH.op.set, path: FIELD.path, value }],
  })), 'only the original revisioned setting is written')
})

test('Plugin details closes Settings and opens the containing core bundle', async (t) => {
  const { page, tree, closed } = await openSettings(t)
  const details = pluginDetails(page, tree)
  assert.equal(details.length, 1)
  await page.press(details[0])
  assert.equal(closed(), 1)
  assert.deepEqual(page.world.openBundle, [CORE.bundle])
})

test('Fishball remains editable when Plugins navigation is unavailable', async (t) => {
  const { page, tree } = await openSettings(t, { navigation: false })
  assert.equal(pluginDetails(page, tree).length, 0)
  assert.equal(metadataInput(page, tree()).props.value, FIXTURE.storedMetadataUrl)
})
