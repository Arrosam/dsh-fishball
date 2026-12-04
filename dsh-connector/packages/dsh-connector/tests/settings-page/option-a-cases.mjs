import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { findAll, textOf } from 'dsh-connector-test-helpers/page/react-shim'
import { worldFor } from '../tokens/world.mjs'
import { CLIENT, FIXTURE, POLISH, ROUTE, SUBJECT, TOKEN_ACTION } from './constants.mjs'
import { buttonNamed, buttonsNamed, fieldNamed, fieldsNamed, input, openTokenEditor, openTokensPage, pressNamed, treeText } from './page.mjs'
import { entryRow, openPolished, stateWith } from './polish-cases.mjs'
import { pageModule } from './subject.mjs'

const OPTION = 'SETTINGS-OPTION-A'
const LABEL = Object.freeze({ shortest: 'X', padded: '  Lab / α <b>x</b>  ' })
const ACCESS = Object.freeze({
  badge: Object.freeze({ published: 'Fishball', override: 'Override', none: 'None' }),
  source: Object.freeze({ published: 'fishball-published', override: 'connector-override' }),
  published: 'https://published.example.invalid/board', latest: 'https://latest.example.invalid/board',
  override: 'http://override.example.invalid/board', edited: 'https://edited.example.invalid/board',
  urlPattern: /https?:\/\//,
})
const STATUS = Object.freeze({ online: 'Connected', offline: 'Not connected', unpaired: 'Not paired' })
const FIELDS = [TOKEN_ACTION.label, TOKEN_ACTION.override]
const EDITOR_ACTIONS = [TOKEN_ACTION.save, TOKEN_ACTION.cancel, TOKEN_ACTION.clear]
const row = (view, key) => [view.one(CLIENT.attr.row, key)]
const rowKeys = (view) => view.find(CLIENT.attr.row).map((n) => n.props[CLIENT.attr.row])
const rowText = (view, key) => textOf(row(view, key)[0])
const pairLine = (view, key) => findAll(row(view, key), (n) => n.props[POLISH.attr.pair] !== undefined)[0]
const byKey = (key, patch) => (item) => item.key === key ? { ...item, ...patch } : item

function assertCompact(view, key) {
  const nodes = row(view, key)
  assert.ok(buttonNamed(nodes, TOKEN_ACTION.edit))
  for (const name of FIELDS) assert.deepEqual(fieldsNamed(nodes, name), [], name + ' is visible in a compact entry')
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'textarea' || n.props[CLIENT.primitiveAttr] === POLISH.input
    || (n.tag === 'input' && !['checkbox', 'radio'].includes(n.props.type))), [], 'compact entry contains an editing field')
  for (const name of EDITOR_ACTIONS) assert.deepEqual(buttonsNamed(nodes, name), [], name + ' is visible in a compact entry')
}

function assertAccess(view, key, url, badge) {
  const text = rowText(view, key)
  if (url === null) assert.doesNotMatch(text, ACCESS.urlPattern)
  else assert.ok(text.includes(url), 'effective URL is missing: ' + text)
  for (const source of Object.values(ACCESS.badge)) {
    const shown = findAll(row(view, key), (n) => textOf(n).trim() === source).length > 0
    assert.equal(shown, source === badge, 'unexpected source in ' + text)
  }
}

/** Script the public state and override persistence ports; wired tests own real URL projection and storage. */
function accessState(item, { published = null, override = null, ...pair } = {}) {
  return entryRow(item, { ...pair,
    quickAccessPublishedUrl: published,
    quickAccessOverride: override,
    quickAccessUrl: override ?? published,
    quickAccessSource: override ? ACCESS.source.override : published ? ACCESS.source.published : null,
  })
}

export function registerOptionACases(sdk) {
  caseTest(sdk, OPTION, 'compact EP / source DT', 'default rows show label, pair identity/status and only the effective URL and source, with list controls but no editor', async (t) => {
    const pairs = [
      { paired: true, id: POLISH.pairId, name: POLISH.pairName, connected: true, published: ACCESS.published },
      { paired: true, id: FIXTURE.handKey, connected: false, published: ACCESS.published, override: ACCESS.override },
      {},
    ]
    const state = stateWith((w) => w.doc.tokens.map((item, i) => accessState(item, pairs[i])))
    const { world, page, view } = await openPolished(t, sdk, { labels: POLISH.labels, state })
    await page.until(() => view.find(POLISH.attr.pair, POLISH.paired).length === 2)
    const decisions = [
      [POLISH.pairName, STATUS.online, ACCESS.published, ACCESS.badge.published],
      [FIXTURE.handKey, STATUS.offline, ACCESS.override, ACCESS.badge.override],
      [null, STATUS.unpaired, null, ACCESS.badge.none],
    ]
    for (const [i, { key, label }] of world.doc.tokens.entries()) {
      const [agent, status, url, source] = decisions[i]
      assertCompact(view, key)
      const text = rowText(view, key)
      assert.ok(text.includes(label), text)
      if (agent) assert.ok(text.includes(agent), text)
      const pair = pairLine(view, key)
      assert.ok(pair && textOf(pair).includes(status), text)
      if (status === STATUS.online) assert.ok(!text.includes(STATUS.offline), text)
      assertAccess(view, key, url, source)
    }
    assert.ok(!rowText(view, world.doc.tokens[1].key).includes(ACCESS.published), 'override row still displays the Fishball publication')
    assert.ok(view.one(CLIENT.attr.newLabel))
    assert.ok(view.one(CLIENT.attr.newToken))
    assert.deepEqual(page.mutations, [], 'opening compact rows changed settings')

    // Disconnected and unpaired tokens can still be renamed but cannot write an override.
    for (const { key } of world.doc.tokens.slice(1)) {
      await openTokenEditor(page, view, key)
      const nodes = row(view, key)
      assert.ok(!fieldNamed(nodes, TOKEN_ACTION.label).props.disabled)
      assert.equal(fieldNamed(nodes, TOKEN_ACTION.override).props.disabled, true)
      assert.equal(buttonNamed(nodes, TOKEN_ACTION.clear).props.disabled, true)
      pressNamed(nodes, TOKEN_ACTION.cancel)
      await page.settle()
      assertCompact(view, key)
    }
    assert.ok(!page.requests.some(({ method }) => method === ROUTE.post), 'opening or cancelling an ineligible editor submitted a write')
  })

  caseTest(sdk, OPTION, 'editor ST / URL empty boundary', 'one in-place editor: Cancel discards both drafts, Save persists both, and an empty override follows Fishball', async (t) => {
    let world = await worldFor(t, sdk)
    const first = await world.registry.create(FIXTURE.labelA)
    const second = await world.registry.create(FIXTURE.labelB)
    await world.save(world.doc.tokens.map(byKey(second.entryKey, { enabled: false })))
    const before = structuredClone(world.doc.tokens)
    const revocationsBefore = [...world.revocations]
    const key = first.entryKey
    let published = ACCESS.published
    let override = null
    const state = stateWith((w) => w.doc.tokens.map((item) => item.key === key
      ? accessState(item, { paired: true, id: POLISH.pairId, name: POLISH.pairName, connected: true, published, override })
      : accessState(item)))
    const overrideWrites = []
    async function open() {
      const mod = await pageModule(sdk)
      const routes = mod[SUBJECT.routes]({ tokens: world.registry, logger: world.logger, state: () => state(world),
        setQuickAccess: async (entryKey, url) => { overrideWrites.push([entryKey, url]); if (entryKey !== key) return false; override = url; return true } })
      const page = await openTokensPage(t, { sdk, world, routes, dshForms: true })
      const view = await page.open(CLIENT.view.page, { ownerForm: false })
      await page.until(() => view.find(POLISH.attr.pair, POLISH.paired).length === 1)
      return { page, view }
    }
    let { page, view } = await open()
    const nodes = () => row(view, key)
    const field = (name) => fieldNamed(nodes(), name)
    const closed = () => FIELDS.every((name) => fieldsNamed(nodes(), name).length === 0)
    async function edit(label, url) {
      await openTokenEditor(page, view, key)
      assert.deepEqual(rowKeys(view), before.map((item) => item.key), 'the editor replaced or moved a token row')
      assertCompact(view, second.entryKey)
      assert.deepEqual(FIELDS.map((name) => fieldsNamed(view.tree(), name).length), [1, 1], 'editor rendered outside its token row')
      assert.equal(field(TOKEN_ACTION.label).props.value, label)
      assert.equal(field(TOKEN_ACTION.override).props.value, url ?? '', 'the effective Fishball URL became an actual override draft')
      if (published) {
        assert.ok([field(TOKEN_ACTION.override).props.placeholder, rowText(view, key)].some((text) => text?.includes(published)),
          'the published URL is missing from the override placeholder/hint')
      }
    }
    async function type(name, value) {
      input(field(name), value)
      await page.settle()
      assert.equal(field(name).props.value, value)
    }
    async function finish(action) {
      pressNamed(nodes(), action)
      await page.until(closed)
      assertCompact(view, key)
    }
    async function clearDraft() {
      pressNamed(nodes(), TOKEN_ACTION.clear)
      await page.settle()
      assert.equal(field(TOKEN_ACTION.override).props.value, '')
    }

    assertAccess(view, key, ACCESS.published, ACCESS.badge.published)
    await edit(FIXTURE.labelA, null)
    await type(TOKEN_ACTION.label, FIXTURE.renamed)
    await type(TOKEN_ACTION.override, ACCESS.edited)
    await finish(TOKEN_ACTION.cancel)
    assert.ok(!rowText(view, key).includes(FIXTURE.renamed))
    assert.ok(!rowText(view, key).includes(ACCESS.edited))
    assertAccess(view, key, ACCESS.published, ACCESS.badge.published)
    assert.deepEqual(page.mutations, [], 'Cancel wrote host settings')
    assert.deepEqual(overrideWrites, [], 'Cancel wrote an override')
    assert.deepEqual(world.doc.tokens, before)

    await edit(FIXTURE.labelA, null)
    await type(TOKEN_ACTION.label, LABEL.padded)
    await type(TOKEN_ACTION.override, ACCESS.override)
    await finish(TOKEN_ACTION.save)
    await page.until(() => rowText(view, key).includes(ACCESS.override))
    const expected = before.map(byKey(key, { label: LABEL.padded }))
    assert.deepEqual(world.doc.tokens, expected)
    assert.deepEqual(world.revocations, revocationsBefore, 'the edit changed token authorization')
    assertAccess(view, key, ACCESS.override, ACCESS.badge.override)
    assert.ok(rowText(view, key).includes(LABEL.padded), 'the saved label is not shown after collapse')

    // Remount after restarting the label store, with a changed Fishball publication behind the override.
    published = ACCESS.latest
    view.close()
    world = await world.restart()
    ;({ page, view } = await open())
    assertCompact(view, key)
    assertAccess(view, key, ACCESS.override, ACCESS.badge.override)
    assert.ok(!rowText(view, key).includes(ACCESS.latest), 'the newer publication supplanted the stored override')
    assert.ok(rowText(view, key).includes(LABEL.padded))
    assert.equal(world.registry.get(key)?.label, LABEL.padded)
    assert.equal(world.registry.match(first.value)?.entryKey, key, 'the original token no longer authenticates')
    assert.equal(world.registry.match(second.value), undefined, 'editing enabled a neighboring disabled token')
    assert.ok(!treeText(view.tree()).includes(first.value), 'editing revealed the token secret')

    await edit(LABEL.padded, ACCESS.override)
    await clearDraft()
    assert.deepEqual(overrideWrites, [[key, ACCESS.override]], 'Use Fishball URL persisted before Save')
    await finish(TOKEN_ACTION.cancel)
    assertAccess(view, key, ACCESS.override, ACCESS.badge.override)

    await edit(LABEL.padded, ACCESS.override)
    await type(TOKEN_ACTION.override, '')
    await finish(TOKEN_ACTION.save)
    await page.until(() => rowText(view, key).includes(ACCESS.latest))
    assertAccess(view, key, ACCESS.latest, ACCESS.badge.published)
    assert.deepEqual(overrideWrites, [[key, ACCESS.override], [key, null]], 'a manually emptied override did not persist as a clear')
    assert.deepEqual(world.doc.tokens, expected, 'a URL-only save changed the token settings')

    await edit(LABEL.padded, null)
    await type(TOKEN_ACTION.override, ACCESS.edited)
    await finish(TOKEN_ACTION.save)
    await page.until(() => rowText(view, key).includes(ACCESS.edited))
    assertAccess(view, key, ACCESS.edited, ACCESS.badge.override)
    await edit(LABEL.padded, ACCESS.edited)
    await clearDraft()
    await finish(TOKEN_ACTION.save)
    await page.until(() => rowText(view, key).includes(ACCESS.latest))
    assertAccess(view, key, ACCESS.latest, ACCESS.badge.published)
    assert.deepEqual(overrideWrites, [ACCESS.override, null, ACCESS.edited, null].map((url) => [key, url]))
    published = null
    view.close()
    view = await page.open(CLIENT.view.page, { ownerForm: false })
    await page.until(() => view.find(POLISH.attr.pair, POLISH.paired).length === 1)
    assertAccess(view, key, null, ACCESS.badge.none)
  })

  caseTest(sdk, OPTION, 'staged list ST / label lower boundary', 'a one-character label saves independently; enable, move and delete remain staged until list Save', async (t) => {
    const { world, page, view } = await openPolished(t, sdk, { labels: POLISH.labels })
    const [first, second, third] = world.doc.tokens
    const nodes = (item) => row(view, item.key)
    await openTokenEditor(page, view, first.key)
    input(fieldNamed(nodes(first), TOKEN_ACTION.label), LABEL.shortest)
    await page.settle()
    pressNamed(nodes(first), TOKEN_ACTION.save)
    await page.until(() => fieldsNamed(nodes(first), TOKEN_ACTION.label).length === 0 && world.registry.get(first.key)?.label === LABEL.shortest)
    assertCompact(view, first.key)
    const before = structuredClone(world.doc.tokens)
    const [toggle] = findAll(nodes(first), (n) => n.props.type === 'checkbox' || n.props.role === 'switch')
    assert.equal(toggle?.props.checked, true, 'missing enabled token toggle')
    toggle.props.onChange(false)
    await page.settle()
    pressNamed(nodes(first), POLISH.buttons.en.down)
    await page.settle()
    pressNamed(nodes(third), POLISH.buttons.en.remove)
    await page.settle()
    assert.deepEqual(rowKeys(view), [second.key, first.key])
    assert.deepEqual(world.doc.tokens, before, 'the list changed before its Save')
    pressNamed(view.tree(), TOKEN_ACTION.save)
    const expected = [second, { ...first, label: LABEL.shortest, enabled: false }]
    await page.until(() => world.registry.list().length === expected.length && world.registry.get(first.key)?.enabled === false)
    assert.deepEqual(world.doc.tokens, expected)
    view.close()
    const again = await page.open()
    assert.deepEqual(rowKeys(again), expected.map((item) => item.key))
  })
}
