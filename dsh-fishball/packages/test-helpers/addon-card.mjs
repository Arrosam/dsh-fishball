/**
 * An add-on package's settings card (settings redesign, docs/design/settings-redesign) in the scripted DSH page
 * (./scripted-page): the package's real client.js and the chunks it loads, applied by the current DSH's Cordis.
 * What this file adds, modelled on the public contracts the cards read:
 * - DSH's plugin manager as the 'remote.pluginManager' service (dsh-plugin-manager: listBundles rows carry
 *   {rowId, entryId}, listPlugins entries {entryId, enabled}, setPluginEnabled(entryId, on) answers
 *   {application}); every call is recorded in world.manager.calls, the answer is world.manager.application;
 * - DSH's model catalog (remote.models.catalog) answering world.catalog;
 * - the host page's slot props {registry, hosted, requestRestart} for an add-on slot entry: registry.report
 *   calls are recorded in world.reports, requestRestart() calls counted in world.restarts;
 * - queries over one rendered card: its shown text (outside aria-hidden collapses), fields by their label,
 *   the head switch, segmented controls, checkboxes, the staged footer, phrases and the ✓ Saved tag.
 * No product value lives here: slot names and marks are the design's public contracts (IMPLEMENTATION.md).
 */
import assert from 'node:assert/strict'
import { caseTest } from './cases.mjs'
import { remoteMethod } from './remote-method.mjs'
import { createWorld, loadPage } from './scripted-page.mjs'
import { findAll, textOf, walk } from './react-shim.mjs'

export const ADDON_PAGE = Object.freeze({
  /** The two add-on slots (Settings → Fishball, Plugins → fishball-core) and their entries' slot props. */
  slots: Object.freeze(['fishball.settings.addon', 'fishball.plugins.addon']),
  props: Object.freeze(['registry', 'hosted', 'requestRestart']),
  /** DSH's Configure slot ("<bundle>#<row>" keys), and the retired Settings editor slot. */
  rowSlot: 'plugins.row.config',
  editorSlot: 'fishball.settings.editor',
  rowKey: (bundle, row) => bundle + '#' + row,
  view: Object.freeze({ page: 'page' }),
  /** The settings kit chunk every card package loads. */
  kitChunk: 'client.settings-kit.js',
  pluginManager: 'remote.pluginManager',
  /** setPluginEnabled's ChangeResult.application words. */
  application: Object.freeze({ applied: 'applied', restart: 'restart-required' }),
  /** The page's public marks and DSH's primitives as the scripted page draws them. */
  mark: Object.freeze({ addon: 'data-fishball-addon', save: 'data-settings-save', discard: 'data-settings-discard', primitive: 'data-primitive' }),
  primitive: Object.freeze({ switch: 'Switch', segmented: 'SegmentedControl', checkbox: 'Checkbox' }),
  savedGlyph: '✓',
  alertRole: 'alert',
  statusRole: 'status',
  hidden: Object.freeze([true, 'true']),
  base: 'http://fishball.test/',
  entryPrefix: 'fbtest-entry-',
  mountPrefix: 'fbtest-card-',
  testMs: 60_000,
})

/** DSH's plugin manager face over world.manager (rows: [{rowId, entryId, enabled}]). */
function pluginManager(world) {
  const record = (name, args, value) => { world.manager.calls.push({ name, args }); return { ok: true, value } }
  return {
    listBundles: remoteMethod('listBundles', 1, () => record('listBundles', [], [{ name: world.manager.bundle, rows: world.manager.rows.map(({ rowId, entryId }) => ({ rowId, entryId })) }])),
    listPlugins: remoteMethod('listPlugins', 0, () => record('listPlugins', [], world.manager.rows.map(({ entryId, enabled }) => ({ entryId, enabled })))),
    setPluginEnabled: remoteMethod('setPluginEnabled', 2, (entryId, on) => {
      const row = world.manager.rows.find((r) => r.entryId === entryId)
      if (row) row.enabled = on
      return record('setPluginEnabled', [entryId, on], { application: world.manager.application })
    }),
  }
}

/**
 * One page world for a card package (not loaded yet).
 * @param options.client - {id, file}: the package's client.js.
 * @param options.rows - the plugin rows the plugin manager lists: [{rowId, enabled}] (entry ids are made up).
 * @param options.namespaces - {ns: {value, user?, revision?, writable?}} DSH serves at the start.
 * @param options.catalog - DSH's model catalog value ({groups}).
 * @param options.* - anything createWorld takes.
 */
export function addonWorld({ client, rows = [], namespaces = {}, catalog = { groups: [] }, ...options }) {
  const world = createWorld({
    base: ADDON_PAGE.base, hostRefs: true, ...options, clients: [client],
    remoteModels: { catalog: async () => ({ ok: true, value: world.catalog }) },
    services: { [ADDON_PAGE.pluginManager]: {} },
  })
  world.catalog = catalog
  world.manager = { bundle: client.id, rows: rows.map((r) => ({ entryId: ADDON_PAGE.entryPrefix + r.rowId, ...r })), calls: [], application: ADDON_PAGE.application.applied }
  world.services[ADDON_PAGE.pluginManager] = pluginManager(world)
  // The cards reach the manager as the Cordis service, not as a member of the scripted remote.
  const remote = world.services.remote
  world.services.remote = new Proxy(remote, { get: (target, key, receiver) => (key === 'pluginManager' ? undefined : Reflect.get(target, key, receiver)) })
  world.reports = []
  world.restarts = 0
  for (const [ns, { value, ...rest }] of Object.entries(namespaces)) world.serve(ns, value, rest)
  return world
}

const isHidden = (node) => ADDON_PAGE.hidden.includes(node.props['aria-hidden'])
/** Whether node is shown in the tree 'all': neither it nor an ancestor is aria-hidden (the kit's collapses). */
function shownIn(all, node) {
  const parents = new Map()
  for (const { node: n, parent } of walk(all)) parents.set(n, parent)
  if (!parents.has(node)) return false
  for (let at = node; at; at = parents.get(at)) if (isHidden(at)) return false
  return true
}
/** The text a node shows, skipping aria-hidden subtrees. */
const shownText = (node) => (typeof node === 'string' ? node : isHidden(node) ? '' : (node.children ?? []).map(shownText).join(''))

/** Load the world and add the card handles. */
export async function loadAddonPage(t, world) {
  const page = await loadPage(t, world)
  let mounted = 0
  const registry = { report: (id, dirty, discard) => { world.reports.push({ id, dirty, discard }) } }
  const slotProps = Object.freeze({ registry, hosted: false, requestRestart: () => { world.restarts += 1 } })
  const entry = (slot, key) => world.entries(slot).find((e) => e.options.key === key || e.options.id === key)
  const mount = async (slot, key, props) => {
    const found = entry(slot, key)
    if (!found) throw new Error('no ' + slot + ' entry ' + key)
    const root = ADDON_PAGE.mountPrefix + ++mounted
    await page.mount(root, () => world.renderEntry(found, props))
    return cardView(page, () => world.shim.treeOf(root))
  }
  return Object.assign(page, {
    /** Every live entry this client registered: the add-on slots as [id, order], Configure keys, Settings editors. */
    placements: () => ({
      addons: Object.fromEntries(ADDON_PAGE.slots.map((slot) => [slot, world.entries(slot).map((e) => [e.options.id, e.options.order])])),
      configure: world.entries(ADDON_PAGE.rowSlot).map((e) => e.options.key).sort(),
      editors: world.entries(ADDON_PAGE.editorSlot).map((e) => e.options.id),
    }),
    /** The chunks the client loaded (ModuleLoader registrations with a chunk). */
    chunks: () => world.page.registrations.filter((r) => r.chunk !== undefined).map((r) => r.chunk),
    /** The add-on entry 'id' of 'slot', rendered as the host page does (with the slot props). */
    openAddon: (id, slot = ADDON_PAGE.slots[0]) => mount(slot, id, slotProps),
    /** The Configure page under 'key', rendered as DSH's Plugins page opens it. */
    openConfigure: (key) => mount(ADDON_PAGE.rowSlot, key, { view: ADDON_PAGE.view.page }),
    /** Every settings write, as {ns, ops}. */
    writes: () => world.mutations.map(({ ns, ops }) => ({ ns, ops })),
    /** The latest dirty report per reported id: {id: dirty}. */
    dirty: () => Object.fromEntries(world.reports.map((r) => [r.id, r.dirty])),
    /** The latest discard reported dirty for id. */
    discardOf: (id) => world.reports.findLast((r) => r.id === id && r.dirty)?.discard,
    /** setPluginEnabled calls as [entryId, on]. */
    switched: () => world.manager.calls.filter((c) => c.name === 'setPluginEnabled').map((c) => c.args),
    entryOf: (rowId) => world.manager.rows.find((r) => r.rowId === rowId)?.entryId,
  })
}

/** Queries and actions over one mounted root holding a card ('tree()' its nodes). */
function cardView(page, tree) {
  const within = (predicate, node) => findAll(node ? [node] : tree(), predicate)
  const shown = (node) => shownIn(tree(), node)
  const primitive = (name, node) => within((n) => n.props[ADDON_PAGE.mark.primitive] === name, node).filter(shown)
  const v = {
    tree,
    /** The one card carrying data-fishball-addon = row. */
    card(row) {
      const cards = within((n) => n.props[ADDON_PAGE.mark.addon] === row)
      if (cards.length !== 1) throw new Error('expected one card ' + row + ', found ' + cards.length)
      return cards[0]
    },
    shown,
    shownText: (node) => shownText(node).trim(),
    /** The shown input or select a label names (label htmlFor → id), or undefined. */
    field(label, node) {
      const target = within((n) => n.tag === 'label' && textOf(n).trim() === label && n.props.htmlFor !== undefined, node).filter(shown)[0]?.props.htmlFor
      return target === undefined ? undefined : within((n) => (n.tag === 'input' || n.tag === 'select') && n.props.id === target, node)[0]
    },
    /** The shown text inputs and selects (a card's body controls; switches and checkboxes excluded). */
    controls: (node) => within((n) => (n.tag === 'input' && n.props.type !== 'checkbox') || n.tag === 'select', node).filter(shown),
    /**
     * The switches in the card's head: the element holding its title (the node the card's aria-labelledby names),
     * so a switch inside the body (a field's own) is not the row's switch.
     */
    headSwitches(card) {
      const title = within((n) => n.props.id !== undefined && n.props.id === card.props['aria-labelledby'], card)[0]
      const head = title && [...walk([card])].find((entry) => entry.node === title)?.parent
      return head ? primitive(ADDON_PAGE.primitive.switch, head) : []
    },
    /** The shown segmented control one of whose options is labelled 'label'. */
    segmented: (label, node) => primitive(ADDON_PAGE.primitive.segmented, node).find((n) => n.props.options?.some((o) => o.label === label)),
    /** The checkbox input of the shown DSH Checkbox labelled 'label', or undefined. */
    checkbox: (label, node) => primitive(ADDON_PAGE.primitive.checkbox, node).filter((n) => textOf(n).trim() === label).flatMap((n) => findAll([n], (c) => c.tag === 'input'))[0],
    /** A select's options: [{value, label, disabled}]. */
    options: (select) => findAll([select], (n) => n.tag === 'option').map((o) => ({ value: o.props.value, label: textOf(o), disabled: Boolean(o.props.disabled) })),
    /** The staged footer's shown Save / Discard. */
    saveButton: (node) => within((n) => n.props[ADDON_PAGE.mark.save] !== undefined, node).find(shown),
    discardButton: (node) => within((n) => n.props[ADDON_PAGE.mark.discard] !== undefined, node).find(shown),
    /** The shown phrases (role=alert with text). */
    phrases: (node) => within((n) => n.props.role === ADDON_PAGE.alertRole && textOf(n).trim() !== '', node).filter(shown).map((n) => textOf(n).trim()),
    /** Whether the ✓ Saved tag is shown. */
    saved: (node) => within((n) => n.props.role === ADDON_PAGE.statusRole && textOf(n).includes(ADDON_PAGE.savedGlyph), node).some(shown),
    // ---- actions (each settles the page)
    type: (input, text) => page.edit(input, text),
    async choose(select, value) { select.props.onChange({ target: { value }, currentTarget: { value } }); await page.settled() },
    async toggle(control, on) { control.props.onChange(on); await page.settled() },
    async pick(segmented, label) { segmented.props.onChange(segmented.props.options.find((o) => o.label === label).value); await page.settled() },
    async check(input, on) { input.props.onChange({ target: { checked: on }, currentTarget: { checked: on } }); await page.settled() },
    press: (node) => page.press(node),
    async save(node) { await page.press(v.saveButton(node)) },
  }
  return v
}
/**
 * The cases every add-on card shares (settings redesign requirements 1 and 2, relayed by the lead on 2026-12-06),
 * registered once per package:
 * - EP-01: client.js loads the kit chunk and registers one card, id = row, its order, in each add-on slot, and
 *   nothing in the retired Settings editor slot;
 * - ST-01 (cards with a row switch): row switched off and its namespace not served: both entries stay; the card shows its title, purpose and
 *   an off switch, no body;
 * - EP-02 (per Configure key): the Configure page shows the same card as the add-on slot;
 * - DT-01 (cards with a row switch): the head switch sets the row's plugin entry; a 'restart-required' answer calls requestRestart().
 * @param spec.id - the case id prefix (e.g. 'HB-CARD').
 * @param spec.card - {row, order, configureKeys, title, purpose}.
 * @param spec.open - (t, {served, enabled, configure, ...stored}) → {page, view, card()}.
 * @param spec.stored - what open() serves for EP-02 (a configured card).
 * @param spec.rowSwitch - the card carries its plugin row's switch (default true): ST-01 and DT-01 apply. A card
 *   whose design has no switch passes false.
 */
export function registerAddonCases({ id, card, open, stored = {}, rowSwitch = true }) {
  const test = (suffix, part, title, fn) => caseTest(id + '-' + suffix, part, title, { timeout: ADDON_PAGE.testMs }, fn)
  test('EP-01', 'slots', 'client.js loads ' + ADDON_PAGE.kitChunk + ' and registers one card, id ' + card.row + ' order ' + card.order + ', in each add-on slot and nothing in ' + ADDON_PAGE.editorSlot, async (t) => {
    const { page } = await open(t, stored)
    assert.deepEqual(page.chunks(), [ADDON_PAGE.kitChunk])
    const placements = page.placements()
    assert.deepEqual(placements.addons, Object.fromEntries(ADDON_PAGE.slots.map((slot) => [slot, [[card.row, card.order]]])))
    assert.deepEqual(placements.editors, [])
    assert.deepEqual([page.world.errors, page.world.failedFibers], [[], []])
  })
  if (rowSwitch) test('ST-01', 'row off', 'switched off and not served: both add-on entries stay; the card shows its title, purpose and an off switch, no body', async (t) => {
    const { page, view, card: node } = await open(t, { served: false, enabled: false })
    assert.deepEqual(Object.values(page.placements().addons).map((entries) => entries.length), [1, 1])
    assert.equal(view.shownText(node()), card.title + card.purpose)
    assert.deepEqual(view.headSwitches(node()).map((s) => s.props.checked), [false])
    assert.deepEqual(view.controls(node()), [])
  })
  for (const key of card.configureKeys) {
    test('EP-02', key, 'served: the Configure page under ' + key + ' shows the same card as the add-on slot', async (t) => {
      const addon = await open(t, stored)
      assert.deepEqual(addon.page.placements().configure, [...card.configureKeys].sort())
      const configure = await open(t, { ...stored, configure: key })
      const shape = (c) => ({ text: c.view.shownText(c.card()), values: c.view.controls(c.card()).map((n) => n.props.value), switches: c.view.headSwitches(c.card()).length })
      assert.deepEqual(shape(configure), shape(addon))
    })
  }
  // [row on before, switched to, the manager's answer, requestRestart calls]
  if (rowSwitch) for (const [before, on, application, restarts] of [
    [false, true, ADDON_PAGE.application.restart, 1],
    [true, false, ADDON_PAGE.application.restart, 1],
    [false, true, ADDON_PAGE.application.applied, 0],
  ]) {
    test('DT-01', (before ? 'on' : 'off') + ' → ' + application, 'the head switch sets the row\'s entry to ' + on + '; answer ' + application + ' → requestRestart() ×' + restarts, async (t) => {
      const { page, view, card: node } = await open(t, { ...stored, served: before, enabled: before })
      page.world.manager.application = application
      const [control] = view.headSwitches(node())
      assert.ok(control, 'no head switch')
      await view.toggle(control, on)
      assert.deepEqual(page.switched(), [[page.entryOf(card.row), on]])
      assert.equal(page.world.restarts, restarts)
      assert.deepEqual(view.headSwitches(node()).map((s) => s.props.checked), [on], 'the switch follows')
    })
  }
}
