import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { findAll, textOf } from 'dsh-connector-test-helpers/page/react-shim'
import { worldFor } from '../tokens/world.mjs'
import { editTokenLabel } from './cases.mjs'
import { CLIENT, FIXTURE, POLISH, ROUTE, SUBJECT, TOKEN_ACTION } from './constants.mjs'
import { buttonNamed, fieldNamed, fieldsNamed, input, openTokensPage, pressNamed, treeText } from './page.mjs'
import { entryRow, openPolished, stateWith } from './polish-cases.mjs'
import { pageModule } from './subject.mjs'

const OPTION = 'SETTINGS-OPTION-A'
const LABEL = Object.freeze({ shortest: 'X', padded: '  Lab / α <b>x</b>  ' })
const ACCESS = Object.freeze({
  title: 'Quick access URL', empty: 'No quick access URL', field: 'Override URL',
  add: 'Add override', edit: 'Edit override', clear: 'Use Fishball URL',
  publishedBadge: 'Fishball-published', overrideBadge: 'Connector override',
  publishedSource: 'fishball-published', overrideSource: 'connector-override',
  published: 'https://published.example.invalid/board', latest: 'https://latest.example.invalid/board',
  override: 'http://override.example.invalid/board', edited: 'https://edited.example.invalid/board',
})
const STATUS = Object.freeze({ online: 'Connected', offline: 'Not connected' })
const tokenRows = (view, key) => view.find(CLIENT.attr.row, key)
const rowText = (view, key) => textOf(view.one(CLIENT.attr.row, key))
const pairLine = (view, key) => findAll(tokenRows(view, key), (n) => n.props[POLISH.attr.pair] === POLISH.paired)[0]
const byKey = (key, patch) => (item) => item.key === key ? { ...item, ...patch } : item

/** Assert the visible state, including absence of a competing source. */
async function expectAccess(page, view, key, value, badge) {
  await page.until(() => {
    const text = rowText(view, key)
    return text.includes(value ?? ACCESS.empty) && (!badge || text.includes(badge))
  })
  const text = rowText(view, key)
  assert.ok(text.includes(ACCESS.title), text)
  assert.ok(text.includes(value ?? ACCESS.empty), text)
  for (const source of [ACCESS.publishedBadge, ACCESS.overrideBadge]) assert.equal(text.includes(source), source === badge, text)
}

export function registerOptionACases(sdk) {
  caseTest(sdk, OPTION, 'rename ST / identity EP', 'Cancel discards the draft; Save keeps exactly the token label after reload', async (t) => {
    let world = await worldFor(t, sdk)
    const first = await world.registry.create(FIXTURE.labelA)
    const second = await world.registry.create(FIXTURE.labelB)
    await world.save(world.doc.tokens.map(byKey(second.entryKey, { enabled: false })))
    const before = structuredClone(world.doc.tokens)
    const revocationsBefore = [...world.revocations]
    const key = first.entryKey
    const state = stateWith((w) => w.doc.tokens.map((item) => item.key === key
      ? entryRow(item, { paired: true, id: POLISH.pairId, name: POLISH.pairName, connected: true,
        quickAccessUrl: ACCESS.override, quickAccessSource: ACCESS.overrideSource, quickAccessOverride: ACCESS.override })
      : entryRow(item, { paired: true, id: FIXTURE.handKey, connected: false })))
    async function open() {
      const mod = await pageModule(sdk)
      const routes = mod[SUBJECT.routes]({ tokens: world.registry, logger: world.logger, state: () => state(world) })
      const page = await openTokensPage(t, { sdk, world, routes, dshForms: true })
      const view = await page.open(CLIENT.view.page, { ownerForm: false })
      assert.ok(await page.until(() => Boolean(pairLine(view, key))), 'paired state did not render')
      return { page, view }
    }
    let { page, view } = await open()
    const rows = () => tokenRows(view, key)
    const assertIdentity = (label) => {
      const title = textOf(pairLine(view, key))
      const row = rowText(view, key)
      assert.ok(title.includes(STATUS.online) && !title.includes(STATUS.offline), title)
      const labelAt = row.indexOf(label)
      const identityAt = row.indexOf(POLISH.pairName)
      const statusAt = row.indexOf(title)
      assert.ok(identityAt >= 0 && statusAt >= 0 && Math.max(identityAt, statusAt) < labelAt, 'paired identity/status does not head the token group: ' + row)
      const fallback = rowText(view, second.entryKey)
      assert.ok(fallback.includes(FIXTURE.handKey) && fallback.includes(STATUS.offline), fallback)
      assert.deepEqual(tokenRows(view).map((n) => n.props[CLIENT.attr.row]), before.map((item) => item.key))
    }
    assertIdentity(FIXTURE.labelA)
    await expectAccess(page, view, key, ACCESS.override, ACCESS.overrideBadge)
    await editTokenLabel(page, view, key, FIXTURE.renamed)
    pressNamed(rows(), TOKEN_ACTION.cancel)
    await page.settle()
    assert.deepEqual(fieldsNamed(rows(), TOKEN_ACTION.label), [], 'Cancel did not close the label editor')
    assert.ok(!rowText(view, key).includes(FIXTURE.renamed), 'Cancel left the draft visible')
    assert.deepEqual(page.mutations, [], 'Cancel wrote settings')
    assert.deepEqual(world.doc.tokens, before)

    await editTokenLabel(page, view, key, LABEL.padded)
    assert.equal(fieldNamed(rows(), TOKEN_ACTION.label).props.value, LABEL.padded)
    pressNamed(rows(), TOKEN_ACTION.save)
    const expected = before.map(byKey(key, { label: LABEL.padded }))
    assert.ok(await page.until(() => fieldsNamed(rows(), TOKEN_ACTION.label).length === 0
      && world.registry.get(key)?.label === LABEL.padded), 'Save did not finish and persist the raw label')
    assert.deepEqual(world.doc.tokens, expected)
    assert.deepEqual(world.revocations, revocationsBefore, 'rename changed token authorization')
    assert.ok(!page.requests.some((request) => request.method === ROUTE.post), 'rename unexpectedly called a connector route')
    view.close()
    world = await world.restart()
    ;({ page, view } = await open())
    assert.deepEqual(world.doc.tokens, expected)
    assert.equal(world.registry.match(first.value)?.entryKey, key, 'the original token secret no longer works')
    assert.equal(world.registry.match(second.value), undefined, 'rename enabled a neighboring disabled token')
    assert.ok(!treeText(view.tree()).includes(first.value), 'rename revealed the token secret')
    assertIdentity(LABEL.padded)
    await expectAccess(page, view, key, ACCESS.override, ACCESS.overrideBadge)
  })

  caseTest(sdk, OPTION, 'staged list ST / label lower boundary', 'one-character label saves independently; toggle, move and delete remain staged until list Save', async (t) => {
    const { world, page, view } = await openPolished(t, sdk, { labels: POLISH.labels })
    const [first, second, third] = world.doc.tokens
    const row = (item) => tokenRows(view, item.key)
    await editTokenLabel(page, view, first.key, LABEL.shortest)
    pressNamed(row(first), TOKEN_ACTION.save)
    assert.ok(await page.until(() => fieldsNamed(row(first), TOKEN_ACTION.label).length === 0
      && world.registry.get(first.key)?.label === LABEL.shortest), 'one-character label did not save')
    const before = structuredClone(world.doc.tokens)
    const [toggle] = findAll(row(first), (n) => n.props.type === 'checkbox' || n.props.role === 'switch')
    assert.equal(toggle?.props.checked, true, 'missing enabled token toggle')
    toggle.props.onChange(false)
    await page.settle()
    assert.equal(buttonNamed(row(second), TOKEN_ACTION.rename).props.disabled, true, 'rename may flush pending list edits')
    pressNamed(row(first), POLISH.buttons.en.down)
    await page.settle()
    pressNamed(row(third), POLISH.buttons.en.remove)
    await page.settle()
    assert.deepEqual(tokenRows(view).map((n) => n.props[CLIENT.attr.row]), [second.key, first.key])
    assert.deepEqual(world.doc.tokens, before, 'the list changed before its Save')
    pressNamed(view.tree(), TOKEN_ACTION.save)
    const expected = [second, { ...first, label: LABEL.shortest, enabled: false }]
    assert.ok(await page.until(() => world.registry.list().length === expected.length
      && world.registry.get(first.key)?.enabled === false), 'the staged changes did not save')
    assert.deepEqual(world.doc.tokens, expected)
    view.close()
    const again = await page.open()
    assert.deepEqual(tokenRows(again).map((n) => n.props[CLIENT.attr.row]), expected.map((item) => item.key))
  })

  caseTest(sdk, OPTION, 'override ST / source DT', 'add, edit, cancel and clear show the effective URL and source without using the token-list Save', async (t) => {
    const world = await worldFor(t, sdk)
    const { entryKey } = await world.registry.create(FIXTURE.labelA)
    let published = null
    let override = null
    const state = stateWith((w) => w.doc.tokens.map((item) => entryRow(item, {
      paired: true, id: POLISH.pairId, name: POLISH.pairName, connected: true,
      quickAccessUrl: override ?? published,
      quickAccessSource: override ? ACCESS.overrideSource : published ? ACCESS.publishedSource : null,
      quickAccessOverride: override,
    })))
    // Stub only the wiring ports here; the wired suite independently tests URL projection and persistence.
    const mod = await pageModule(sdk)
    const routes = mod[SUBJECT.routes]({ tokens: world.registry, logger: world.logger, state: () => state(world),
      setQuickAccess: async (key, url) => { assert.equal(key, entryKey); override = url; return true } })
    const page = await openTokensPage(t, { sdk, world, routes })
    let view = await page.open()
    const row = () => tokenRows(view, entryKey)
    const expect = (url, badge) => expectAccess(page, view, entryKey, url, badge)
    const requests = () => page.requests.filter(({ method }) => method === ROUTE.post).map(({ url, body }) => [new URL(url).pathname, JSON.parse(body)])
    async function edit(action, draft, result) {
      pressNamed(row(), action)
      await page.settle()
      input(fieldNamed(row(), ACCESS.field), draft)
      await page.settle()
      pressNamed(row(), result)
      assert.ok(await page.until(() => fieldsNamed(row(), ACCESS.field).length === 0), result + ' did not close the override editor')
    }
    await expect(null)
    await edit(ACCESS.add, ACCESS.override, TOKEN_ACTION.cancel)
    await expect(null)
    assert.deepEqual(requests(), [], 'Cancel sent a mutation')
    published = ACCESS.published
    await expect(ACCESS.published, ACCESS.publishedBadge)
    await edit(ACCESS.add, ACCESS.override, TOKEN_ACTION.save)
    await expect(ACCESS.override, ACCESS.overrideBadge)
    published = ACCESS.latest
    // A fresh view must read the stored override via GET state, not keep an optimistic UI draft.
    view.close()
    view = await page.open()
    await expect(ACCESS.override, ACCESS.overrideBadge)
    assert.ok(!rowText(view, entryKey).includes(ACCESS.latest), 'published URL is displayed instead of the active override')
    await edit(ACCESS.edit, ACCESS.edited, TOKEN_ACTION.cancel)
    await expect(ACCESS.override, ACCESS.overrideBadge)
    await edit(ACCESS.edit, ACCESS.edited, TOKEN_ACTION.save)
    await expect(ACCESS.edited, ACCESS.overrideBadge)
    pressNamed(row(), ACCESS.clear)
    await expect(ACCESS.latest, ACCESS.publishedBadge)
    published = null
    await expect(null)
    assert.deepEqual(requests(), [ACCESS.override, ACCESS.edited, null].map((url) => [ROUTE.quickAccess, { entryKey, url }]))
    assert.deepEqual(page.mutations, [], 'override operations changed the host token settings')
  })
}
