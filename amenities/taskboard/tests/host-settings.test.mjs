import assert from 'node:assert/strict'
import test from 'node:test'
import { contains } from 'fishball-test-helpers/react-shim'
import { loadPage, SCRIPTED } from 'fishball-test-helpers/scripted-page'
import { ROUTE } from './system/constants.mjs'
import { TASKBOARD } from './view/constants.mjs'
import { taskboardWorld } from './view/world.mjs'

const HOST = Object.freeze({
  settings: 'fishball.settings.core-preferences',
  configure: 'fishball.plugins.core-preferences',
  label: 'Task board host address',
  automatic: 'https://automatic.example.test',
  typed: 'https://BOARD.example.test/team',
  canonical: 'https://board.example.test/team',
})

function fieldIn(page, surface) {
  const nodes = page.tree(surface)
  const [input, ...duplicates] = page.byAttr('aria-label', HOST.label, nodes)
  assert.ok(input?.tag === 'input' && duplicates.length === 0, surface + ': one editable address input')
  const [form] = page.find((node) => node.tag === 'form' && contains(node, input), nodes)
  assert.ok(form?.props.onSubmit, surface + ': an address form')
  const [save] = page.byAttr('type', 'submit', [form])
  assert.ok(save, surface + ': a Save button')
  return { input, form, save }
}

test('Task Board host edits round-trip through the owner API and refresh both settings outlets', async (t) => {
  // No live frames: the edited value must come from the owner GET after saving.
  const world = taskboardWorld({ pageStream: { subscribe: () => () => {} } })
  let configured = null
  world.route(ROUTE.board, () => ({ json: { ok: true, tasks: [], memos: [], boardHost: { configured, effective: configured ?? HOST.automatic } } }), { method: SCRIPTED.get })
  world.route(ROUTE.settings, (call) => {
    configured = call.json().boardHost === HOST.typed ? HOST.canonical : null
    return { json: { ok: true } }
  }, { method: ROUTE.post })

  const page = await loadPage(t, world)
  assert.deepEqual(world.errors.map(String), [])
  assert.deepEqual(world.failedFibers, [])
  const surfaces = [HOST.settings, HOST.configure]
  // Core's real hosts are tested separately against these two distinct slot contracts.
  for (const surface of surfaces) {
    const entries = world.entries(surface)
    assert.deepEqual(entries.map(({ options }) => options.id), [TASKBOARD.moduleId], surface)
    await page.mount(surface, () => world.renderEntry(entries[0]))
  }
  assert.ok(world.fetches.some(({ method, path }) => method === SCRIPTED.get && path === ROUTE.board), 'mount reads the owner board')
  const assertBoth = (value, effective) => {
    for (const surface of surfaces) {
      const { input, save } = fieldIn(page, surface)
      assert.equal(input.props.value, value, surface)
      assert.equal(save.props.disabled, true, surface + ': no unsaved edit')
      assert.ok(page.text(page.tree(surface)).includes(effective), surface + ': shows the effective address')
    }
  }

  assertBoth('', HOST.automatic)
  for (const [surface, draft, payload, value, effective] of [
    [HOST.settings, HOST.typed, HOST.typed, HOST.canonical, HOST.canonical],
    [HOST.configure, '', null, '', HOST.automatic],
  ]) {
    const before = world.fetches.length
    await page.edit(fieldIn(page, surface).input, draft)
    assert.equal(world.fetches.length, before, 'editing alone does not write')
    const { input, form, save } = fieldIn(page, surface)
    assert.equal(input.props.value, draft)
    assert.equal(save.props.disabled, false)
    await form.props.onSubmit({ preventDefault() {} })
    await page.settled()
    const requests = world.fetches.slice(before)
    assert.deepEqual(requests.map(({ method, path }) => [method, path]), [
      [ROUTE.post, ROUTE.settings],
      [SCRIPTED.get, ROUTE.board],
    ])
    assert.deepEqual(requests[0].json(), { boardHost: payload })
    assertBoth(value, effective)
  }
  assert.deepEqual(world.mutations, [], 'Task Board host is not stored by core ConfigForms')
})
