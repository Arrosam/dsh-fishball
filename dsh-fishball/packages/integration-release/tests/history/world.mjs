/**
 * The e2e world's parent side: the packages and overlays of each boot and the scenario that runs the
 * whole T9 sequence once per test file (ARCHITECTURE.md §5.4, §8.1 step 5):
 *
 * 1. setup: a DSH world without core writes the T1 fixture as the manager's log (./world-ext.mjs);
 * 2. before: N cold starts with core, the history-trim row opted out (§1.3) so nothing rotates;
 * 3. trim: core with its stock preset; the manager is opened, the rotation runs to 'done', facts;
 * 4. after: N cold starts with core (trim on; the done generation leaves nothing to do, §2.10: everything is kept);
 * 5. search: a cold process; DSH's first content search and the manager's session-query tools.
 *
 * Every boot is its own process (a cold start). The home is a throwaway test home, never a profile.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { E2E } from './constants.mjs'

const require = createRequire(import.meta.url)
/** fishball-core's folder, by name (this package depends on it); fishball-shared through core's own dependency. */
export const CORE_DIR = path.dirname(require.resolve(E2E.pkg.core + '/' + E2E.pkg.manifest))
const SHARED_DIR = path.dirname(createRequire(path.join(CORE_DIR, E2E.pkg.manifest)).resolve(E2E.pkg.shared + '/' + E2E.pkg.manifest))
const PACKAGES = Object.freeze([{ dir: SHARED_DIR, name: E2E.pkg.shared, selected: false }, { dir: CORE_DIR, name: E2E.pkg.core }])
const EXTENSION = path.join(import.meta.dirname, 'world-ext.mjs')
const CORE_ROW = Object.freeze({ id: E2E.row.core, config: E2E.coreConfig })

/**
 * The opt-out overlay: core's own preset row, as DSH parses core's patch, with the history-trim row's
 * config '{ enabled: false }'. DSH patches no row nested in a preset, and a patch's config replaces the
 * whole config, so the preset row is restated whole; its !!js values stay expressions.
 */
async function trimOffRow() {
  const helper = new DshPatchHelper()
  const [preset] = helper.insertedRows(await helper.load(path.join(CORE_DIR, E2E.patchFile))).filter((row) => row.id === E2E.row.preset)
  const plugins = preset.config.plugins.map((row) => (row.id === E2E.row.trim ? { ...row, config: E2E.trimOff } : row))
  if (!plugins.some((row) => row.id === E2E.row.trim)) throw new Error('core\'s preset has no ' + E2E.row.trim + ' row')
  return { id: preset.id, config: { ...preset.config, plugins } }
}

/** The mode of this run: heavy (FBTEST_HEAVY=1) or light. */
export const MODE = process.env[E2E.heavy.env] === E2E.heavy.on ? E2E.modes.heavy : E2E.modes.light

/** N cold starts, each in its own process; the latest journal is read in each (an opted-out run starts none). */
async function coldStarts(boot, overlay) {
  const runs = []
  for (let i = 0; i < MODE.runs; i++) {
    const h = await boot({ packages: PACKAGES, overlay })
    runs.push(await h.call('coldStart', {}, E2E.budget.coldMs))
    await h.stop()
  }
  return runs
}

/** The scenario's facts: {fixture, before, trim, facts, after, search} (or {error} of the first failing step). */
export const e2eFacts = scenario(E2E.homeLabel, [
  async (boot, f) => {
    const h = await boot()
    f.fixture = await h.call('installFixture', { profile: MODE.profile, overrides: MODE.overrides, seed: E2E.seed }, E2E.budget.installMs)
  },
  async (boot, f) => { f.before = await coldStarts(boot, [CORE_ROW, await trimOffRow()]) },
  async (boot, f) => {
    const h = await boot({ packages: PACKAGES, overlay: [CORE_ROW] })
    f.trim = await h.call('trimRun', {}, E2E.budget.trimMs)
    if (f.trim.journal?.state !== E2E.done) throw new Error('the rotation did not reach ' + E2E.done + ': journal ' + JSON.stringify(f.trim.journal && { state: f.trim.journal.state, failure: f.trim.journal.failure }) + ', seen ' + JSON.stringify(Object.keys(f.trim.seen)) + ', history log lines ' + JSON.stringify(f.trim.logs))
    f.facts = await h.call('facts', { oldId: f.fixture.id, oldFile: f.fixture.location.path }, E2E.budget.factsMs)
  },
  async (boot, f) => { f.after = await coldStarts(boot, [CORE_ROW]) },
  async (boot, f) => {
    const h = await boot({ packages: PACKAGES, overlay: [CORE_ROW] })
    f.search = await h.call('searchCheck', { oldId: f.fixture.id, oldFile: f.fixture.location.path }, E2E.budget.searchMs)
  },
], { extension: EXTENSION })
