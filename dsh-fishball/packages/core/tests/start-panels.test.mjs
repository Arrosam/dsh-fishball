// Core's patch composed by the real DSH host; the Task board amenity's contribution is scripted. Since
// the owner's decision of 2026-12-05 core's own patch inserts the fishball-taskboard row (core depends
// on and bundles the amenity), so a Fishball DSH always has it; the amenity alone inserts it too.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { DSH_RUNTIME, dshPackageDir, importDsh } from 'fishball-test-helpers/dsh'
import { DSH_PATCH, DshPatchHelper } from 'fishball-test-helpers/dsh-patch'

const PROFILE = 'web'
const CORE = fileURLToPath(new URL('../', import.meta.url))
/** DSH's shipped bundles, composed first by the shared patch helper. */
const patches = new DshPatchHelper({ label: PROFILE })
const HOST_BUNDLES = DSH_PATCH.shipped.map((name) => dshPackageDir(name))
const HOST_ROWS = ['ui-sidebar-right', 'shortcuts', 'ui-shortcuts']
const WORKSPACE = {
  provider: '@deepseek-ai/dsh-client-ui-sidebar-files',
  kind: 'files',
  title: 'Workspace files',
  command: 'workspace.files',
  shortcutProfile: 'web:macos',
}
const BOARD = {
  row: 'fishball-taskboard',
  title: 'Task board',
  guideId: 'board',
  guideOrder: 20,
}

function manifest(dir) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
}

function hostExport(dir, subpath) {
  return join(dir, manifest(dir).exports[subpath].default)
}

const { bundlePatchPaths } = await importDsh('dsh-app-boot')
const { evaluate, isJsExpr } = await importDsh('cordis-plugin-loader')
const coreLayer = (await Promise.all(bundlePatchPaths(CORE, manifest(CORE).dsh.bundle).map(file => patches.load(file)))).flat()

function* activeRows(rows, ctx) {
  for (const row of rows) {
    const { disabled } = row
    if (isJsExpr(disabled) ? evaluate(ctx, disabled.__jsExpr) : disabled) continue
    yield row
    if (row.group && Array.isArray(row.config)) yield* activeRows(row.config, ctx)
  }
}

function applyWorkspaceProvider(ctx) {
  const entry = hostExport(join(DSH_RUNTIME, WORKSPACE.provider), './client')
  // Execute the shipped provider only through registration. Nothing renders, opens files,
  // or connects to a Remote; the host consumes these same tab and command registrations.
  const modules = {
    '@deepseek-ai/dsh-client-store': { defineStore: () => ({}), createSnapshotStore: () => ({}) },
    '@deepseek-ai/dsh-client-ui-primitives/client': {},
    '@deepseek-ai/cordis': {},
    'react/jsx-runtime': {},
    react: { memo: component => component },
  }
  let registration
  runInNewContext(readFileSync(entry, 'utf8'), {
    window: { __ModuleLoader__: { load: value => { registration = value } } },
  }, { filename: entry })
  assert.equal(registration?.id, WORKSPACE.provider)
  registration.factory(name => {
    assert.ok(Object.hasOwn(modules, name), 'Unexpected host client import: ' + name)
    return modules[name]
  }).apply(ctx)
}

async function startContributions({ fishball, boardAlone }) {
  const startedBundles = [...HOST_BUNDLES.map(dir => manifest(dir).name)]
  if (boardAlone) startedBundles.push(BOARD.row)
  if (fishball) startedBundles.push(manifest(CORE).name)
  // The amenity installed on its own: model only its own patch's row and guide entry, not its package or runtime.
  const amenityLayer = boardAlone ? [{ insert: [{ id: BOARD.row, name: BOARD.row }] }] : []
  const rows = [...activeRows(await patches.compose(amenityLayer, ...(fishball ? [coreLayer] : [])), {
    get: key => key === 'profileContext' ? { name: PROFILE, startedBundles } : undefined,
  })]
  for (const id of HOST_ROWS) assert.ok(rows.some(row => row.id === id), 'Expected active host row: ' + id)

  const tabs = new Map()
  const commands = new Map()
  const dictionaries = new Map()
  const noop = () => {}
  const ctx = {
    locale: {
      bind: namespace => key => dictionaries.get(namespace).en[key],
      register: (namespace, locales) => dictionaries.set(namespace, locales),
    },
    shortcuts: { register: command => commands.set(command.id, command) },
    sidebarRightTabs: {
      register: tab => tabs.set(tab.kind, tab),
      entries: () => [...tabs.values()],
    },
    sidebarRight: {},
    remote: {},
    slots: { register: noop, registerFactory: noop, inject: (_slot, register) => register() },
    effect: register => register(),
    inject: (_services, register) => register(ctx),
  }
  for (const row of rows) {
    if (row.name === WORKSPACE.provider) applyWorkspaceProvider(ctx)
    if (row.name === BOARD.row) {
      ctx.sidebarRightTabs.register({
        id: BOARD.row, kind: BOARD.row,
        guide: [{ id: BOARD.guideId, order: BOARD.guideOrder, title: () => BOARD.title }],
      })
    }
  }
  return {
    start: [...tabs.values()].flatMap(tab => tab.guide ?? []).map(entry => entry.title()),
    filesTab: tabs.get(WORKSPACE.kind),
    filesCommand: commands.get(WORKSPACE.command),
  }
}

for (const scenario of [
  { name: 'ordinary DSH', fishball: false, boardAlone: false },
  { name: 'Fishball (core inserts the Task board row)', fishball: true, boardAlone: false },
  { name: 'the Task board amenity installed alone', fishball: false, boardAlone: true },
]) {
  caseTest('START-PANELS-DT-01', scenario.name, 'composes Workspace files and Task board contributions', async (t) => {
    const { start, filesTab, filesCommand } = await startContributions(scenario)
    const workspaceAvailable = !scenario.fishball
    await t.test('Start pane entries', () => {
      assert.equal(start.includes(WORKSPACE.title), workspaceAvailable, WORKSPACE.title)
      assert.equal(start.includes(BOARD.title), scenario.fishball || scenario.boardAlone, BOARD.title)
    })
    await t.test('Workspace files command, palette registration, and keyboard shortcut', () => {
      // DSH dispatches bindings and populates the palette from the same command registration.
      assert.equal(Boolean(filesCommand), workspaceAvailable, WORKSPACE.command)
      if (workspaceAvailable) {
        assert.equal(filesCommand.label(), WORKSPACE.title)
        assert.ok(filesCommand.defaults[WORKSPACE.shortcutProfile], 'No default web shortcut')
      }
    })
    await t.test('Workspace files tab contribution for reopening', () => {
      assert.equal(Boolean(filesTab), workspaceAvailable, WORKSPACE.kind)
    })
  })
}