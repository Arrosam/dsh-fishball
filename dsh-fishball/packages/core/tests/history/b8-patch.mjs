/**
 * HT-PAT: core's patch and manifest for history trim (docs/design/history-trim/ARCHITECTURE.md §1.2, §1.3, §5.1,
 * §8.2; block B8). Black box: cordis.patch.yml is read only through fishball-test-helpers/dsh-patch
 * (DshPatchHelper: parsed by the current DSH's dsh-app-boot, composed after DSH's shipped bundles, a !!js
 * value resolved by DSH's own loader against a profileContext), package.json only through its parsed fields.
 * DSH's shipped session-query-sqlite config is read from dsh-base at run time, so a later DSH's keys are
 * restated by the same oracle.
 *
 * Techniques: EP (rows present, once, in place; manifest fields), DT (the tool row's disabled per started
 * bundles; the session-query row per shipped key), BVA (bundle names next to the experimental one).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')

/** The patch and manifest as the requirements state them; never read from the implementation. */
const REQ = Object.freeze({
  patch: path.join(CORE, 'cordis.patch.yml'),
  manifest: Object.freeze({ file: path.join(CORE, 'package.json'), encoding: 'utf8' }),
  /** Q1: DSH content search on, profile-wide; every other shipped key restated unchanged. */
  search: Object.freeze({ id: 'session-query-sqlite', override: Object.freeze({ openAt: 'first-search' }) }),
  preset: 'preset-fishball',
  tool: Object.freeze({ id: 'tool-session-query', name: '@deepseek-ai/dsh-tool-session-query', offWith: '@deepseek-ai/dsh-experimental-session-search' }),
  history: Object.freeze({ id: 'history-trim', name: 'fishball-core/history-trim', config: Object.freeze({}) }),
  /** The history row sits after this group row. */
  after: 'compaction',
  /** The preset's other rows, which stay. */
  kept: Object.freeze(['tool-fs', 'tool-ask-user', 'compaction']),
  exports: Object.freeze({
    historyTrim: Object.freeze(['./history-trim', './src/history/row.js']),
    /** Unchanged: the value before B8. */
    main: Object.freeze(['./main', './src/main/index.js']),
  }),
  peer: Object.freeze(['@deepseek-ai/dsh-session-format-v3-to-v4', '*']),
})
const OTHER_BUNDLES = Object.freeze(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'fishball-core'])

const patches = new DshPatchHelper()
const coreLayer = () => patches.load(REQ.patch)
const manifest = () => JSON.parse(fs.readFileSync(REQ.manifest.file, REQ.manifest.encoding))
/** The single row with id in rows. */
function only(rows, id) {
  const found = patches.findRows(rows, id)
  assert.equal(found.length, 1, id + ' rows: ' + found.length)
  return found[0]
}
/** The fishball preset's plugins as DSH composes core's patch after its shipped bundles. */
async function presetPlugins() {
  const plugins = only(await patches.compose(await coreLayer()), REQ.preset).config?.plugins
  assert.ok(Array.isArray(plugins), REQ.preset + ' has no plugins list')
  return plugins
}
/** The shipped session-query config with the requirement's override. */
async function expectedSearchConfig() {
  const shipped = only(await patches.compose(), REQ.search.id).config
  assert.ok(shipped && typeof shipped === 'object', 'DSH ships no ' + REQ.search.id + ' config')
  return { ...shipped, ...REQ.search.override }
}
const contextWith = (bundles) => (bundles === null ? null : patches.profileContextOf(bundles))
/** DT: profileContext → the tool row's disabled. */
const TOOL_DISABLED = Object.freeze([
  ['no profileContext', null, false],
  ['profileContext without startedBundles', { overlays: [] }, false],
  ['no started bundles', [], false],
  ['other bundles only', OTHER_BUNDLES, false],
  ['experimental bundle alone', [REQ.tool.offWith], true],
  ['experimental bundle among others', [...OTHER_BUNDLES, REQ.tool.offWith], true],
  // BVA: names next to the experimental bundle's are other bundles.
  ['unscoped experimental name', [REQ.tool.offWith.split('/')[1]], false],
  ['suffixed experimental name', [REQ.tool.offWith + '-ui'], false],
])

export function registerPatchCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  // ============================================================== session-query-sqlite (EP, DT)
  t('HT-PAT-EP-01', 'search row', 'core\'s patch overrides ' + REQ.search.id + ' once, as a top-level (non-insert) row', async () => {
    const layer = await coreLayer()
    assert.equal(layer.filter((op) => op?.id === REQ.search.id).length, 1)
    assert.deepEqual(patches.insertedRows(layer).filter((row) => row?.id === REQ.search.id), [], 'inserted, not overridden')
  })
  t('HT-PAT-DT-01', 'search config', 'the override restates every key DSH ships with the same value, except openAt first-search, and adds none', async () => {
    const own = (await coreLayer()).find((op) => op?.id === REQ.search.id)?.config
    assert.deepEqual(own, await expectedSearchConfig())
  })
  t('HT-PAT-DT-01', 'composed', 'DSH composes ' + REQ.search.id + ' with the shipped config and openAt first-search', async () => {
    assert.deepEqual(only(await patches.compose(await coreLayer()), REQ.search.id).config, await expectedSearchConfig())
  })

  // ============================================================== the preset rows (EP)
  t('HT-PAT-EP-02', 'tool row', REQ.tool.id + ' is a row of ' + REQ.preset + ' plugins, once, named ' + REQ.tool.name, async () => {
    const plugins = await presetPlugins()
    assert.equal(only(plugins, REQ.tool.id).name, REQ.tool.name)
    assert.ok(plugins.some((row) => row?.id === REQ.tool.id), 'not directly in the plugins list')
  })
  t('HT-PAT-EP-03', 'history row', REQ.history.id + ' is a row of ' + REQ.preset + ' plugins, once, named ' + REQ.history.name + ' with config {}', async () => {
    const plugins = await presetPlugins()
    const row = only(plugins, REQ.history.id)
    assert.ok(plugins.includes(row), 'not directly in the plugins list')
    assert.equal(row.name, REQ.history.name)
    assert.deepEqual(row.config, REQ.history.config)
  })
  t('HT-PAT-EP-04', 'order', REQ.history.id + ' comes after the ' + REQ.after + ' group row', async () => {
    const ids = (await presetPlugins()).map((row) => row?.id)
    assert.ok(ids.includes(REQ.after), 'no ' + REQ.after + ' row')
    assert.ok(ids.indexOf(REQ.history.id) > ids.indexOf(REQ.after), 'order: ' + ids.join(', '))
  })
  t('HT-PAT-EP-05', 'kept rows', 'the preset keeps ' + REQ.kept.join(', '), async () => {
    const ids = (await presetPlugins()).map((row) => row?.id)
    for (const id of REQ.kept) assert.ok(ids.includes(id), id + ' missing: ' + ids.join(', '))
  })
  for (const [row, bundles] of [['no profileContext', null], ['experimental bundle started', [...OTHER_BUNDLES, REQ.tool.offWith]]]) {
    t('HT-PAT-EP-06', row, REQ.history.id + ' is not disabled (' + row + ')', async () => {
      assert.ok(!(await patches.resolve(only(await presetPlugins(), REQ.history.id).disabled, contextWith(bundles))))
    })
  }

  // ============================================================== the tool row's disabled (DT, BVA)
  for (const [row, bundles, disabled] of TOOL_DISABLED) {
    t('HT-PAT-DT-02', row, REQ.tool.id + ' disabled resolves ' + disabled + ' (' + row + ')', async () => {
      const value = only(await presetPlugins(), REQ.tool.id).disabled
      const context = Array.isArray(bundles) ? contextWith(bundles) : bundles
      assert.equal(await patches.resolve(value, context), disabled)
    })
  }

  // ============================================================== package.json (EP)
  t('HT-PAT-EP-07', 'export', 'package.json exports ' + REQ.exports.historyTrim.join(' -> ') + ' and the file exists', () => {
    const [subpath, target] = REQ.exports.historyTrim
    assert.equal(manifest().exports?.[subpath], target)
    assert.ok(fs.existsSync(path.join(CORE, target)), target + ' does not exist')
  })
  t('HT-PAT-EP-08', 'main export', 'package.json keeps ' + REQ.exports.main.join(' -> '), () => {
    const [subpath, target] = REQ.exports.main
    assert.equal(manifest().exports?.[subpath], target)
  })
  t('HT-PAT-EP-09', 'peer', 'package.json peers ' + REQ.peer.join(' ') + ' (a host package)', () => {
    const [name, range] = REQ.peer
    assert.equal(manifest().peerDependencies?.[name], range)
  })
}
