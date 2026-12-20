/**
 * HOSTED-NAME (the user, 2026-12-09): the DSH sidebar's hosted Fishball row shows the connected hosted Fishball's
 * name (its Identity "Name", sent by pair / set_name and kept as the pair's name). Backend half, written from the
 * requirement and the contract host-services/ui.d.ts (`UiSnapshot.hosted: {show, url, name} | null`; name the
 * current hosted entry's pair name, null while unpaired or nameless):
 * - quick access (src/ui/quick-access.js createQuickAccess({tokens, pairs, isHosted, currentHosted})) `hostedSidebar()`:
 *   a decision table over the current hosted entry and its pair's name, and a rename (state transition);
 * - the UI backend's snapshot (createUiBackend with a quick access port): `hosted` projected as {show, url, name}.
 * The live rows over a real DSH are ../sidebar/snapshot-cases.mjs SNAP-ST-02.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { INSTANCE, REPO } from 'dsh-connector-test-helpers/legacy'
import { importInstance } from 'dsh-connector-test-helpers/sdk'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { WAIT } from './constants.mjs'
import { unitBackend } from './subject.mjs'

const T = { timeout: WAIT.testMs }
const row = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), T, fn)

export const HOSTED_NAME = Object.freeze({
  quickAccessEntry: path.join(REPO, 'packages', 'dsh-connector', 'src', 'ui', 'quick-access.js'),
  factory: 'createQuickAccess',
  entry: 'fbtest-hosted-name-entry',
  principal: 'fbtest-hosted-name-principal',
  /** The hosted Fishball's Identity "Name" (the requirement's example) and a later rename. */
  name: '鱼丸',
  renamed: 'Navigator',
  /** R2b: a placeholder the connector drew (fixture text in the generator's form; its marker is nameGenerated). */
  generated: 'Calm Otter',
  /** R2c: shown exactly as spelled. */
  cased: 'iFish',
  page: 'https://fishball.example/board',
})

/** createQuickAccess bound to `sdk` over one hosted token entry whose pair is `pair()` (undefined: unpaired). */
export async function quickAccessOf(sdk, { pair, current = true, token = { enabled: true } }) {
  const mod = await importInstance(sdk, path.relative(INSTANCE.dir, HOSTED_NAME.quickAccessEntry))
  assert.equal(typeof mod[HOSTED_NAME.factory], 'function', 'quick-access.js exports no ' + HOSTED_NAME.factory)
  const pairs = {
    pairOf: (key) => (key === HOSTED_NAME.entry ? pair() : undefined),
    byPrincipal: (key) => { const p = pair(); return p?.principalKey === key ? p : undefined },
  }
  return mod[HOSTED_NAME.factory]({
    tokens: { get: (key) => (key === HOSTED_NAME.entry ? token : undefined) },
    pairs,
    isHosted: (key) => key === HOSTED_NAME.entry,
    currentHosted: () => (current ? HOSTED_NAME.entry : undefined),
  })
}
export const pairNamed = (fields) => Object.freeze({ entryKey: HOSTED_NAME.entry, principalKey: HOSTED_NAME.principal, ...fields })
/** The three fields the snapshot states, of a hostedSidebar() answer. */
const stated = (h) => (h === null ? null : { show: h.show, url: h.url, name: h.name })

/** [label, current hosted entry?, its pair (undefined = unpaired), expected {show, url, name} | null]. */
const QUICK_ROWS = Object.freeze([
  ['no hosted entry', false, pairNamed({ name: HOSTED_NAME.name }), null],
  ['paired, named', true, pairNamed({ name: HOSTED_NAME.name }), { show: true, url: null, name: HOSTED_NAME.name }],
  ['paired, chosen name spelled iFish', true, pairNamed({ name: HOSTED_NAME.cased }), { show: true, url: null, name: HOSTED_NAME.cased }],
  ['paired, generated name (nameGenerated)', true, pairNamed({ name: HOSTED_NAME.generated, nameGenerated: true }), { show: true, url: null, name: null }],
  ['paired, name null', true, pairNamed({ name: null }), { show: true, url: null, name: null }],
  ['paired, no name field', true, pairNamed({}), { show: true, url: null, name: null }],
  ['unpaired', true, undefined, { show: true, url: null, name: null }],
])

/** A quick access port that states `hosted` (`undefined` leaves hostedSidebar out). */
const portStating = (hosted) => ({ effective: () => undefined, onChange: () => () => {}, ...(hosted === undefined ? {} : { hostedSidebar: () => hosted }) })
/**
 * [label, what hostedSidebar answers (undefined: no hostedSidebar), the snapshot's hosted ('absent': no key)].
 * Project icon (2026-12-20, host-services/ui.d.ts): hosted also states `key`, its paired principal's key (null while unpaired).
 */
const SNAPSHOT_ROWS = Object.freeze([
  ['named', { hosted: true, show: true, url: null, source: 'local', agentUrl: null, name: HOSTED_NAME.name, key: HOSTED_NAME.principal }, { show: true, url: null, name: HOSTED_NAME.name, key: HOSTED_NAME.principal }],
  ['hidden, with a page URL, named', { show: false, url: HOSTED_NAME.page, name: HOSTED_NAME.name, key: HOSTED_NAME.principal }, { show: false, url: HOSTED_NAME.page, name: HOSTED_NAME.name, key: HOSTED_NAME.principal }],
  ['name null', { show: true, url: null, name: null, key: null }, { show: true, url: null, name: null, key: null }],
  ['no name field', { show: true, url: null, key: null }, { show: true, url: null, name: null, key: null }],
  ['no hosted entry (null)', null, null],
  ['a port without hostedSidebar', undefined, 'absent'],
])

export function registerHostedNameCases(sdk) {
  for (const [label, current, pair, want] of QUICK_ROWS) {
    row(sdk, 'HOSTED-NAME-DT-01', label, 'quick access hostedSidebar(): ' + label + ' → ' + JSON.stringify(want), async () => {
      const quick = await quickAccessOf(sdk, { pair: () => pair, current })
      assert.deepEqual(stated(quick.hostedSidebar()), want)
    })
  }
  row(sdk, 'HOSTED-NAME-ST-01', 'named → renamed → nameless → generated → chosen', 'hostedSidebar() follows the pair\'s name live: 鱼丸 → Navigator (set_name) → null → a generated placeholder (null, R2b) → iFish chosen after it (exactly as spelled)', async () => {
    let pair
    const quick = await quickAccessOf(sdk, { pair: () => pair })
    for (const [fields, want] of [
      [{ name: HOSTED_NAME.name }, HOSTED_NAME.name],
      [{ name: HOSTED_NAME.renamed }, HOSTED_NAME.renamed],
      [{ name: null }, null],
      [{ name: HOSTED_NAME.generated, nameGenerated: true }, null],
      [{ name: HOSTED_NAME.cased }, HOSTED_NAME.cased],
    ]) {
      pair = pairNamed(fields)
      assert.equal(quick.hostedSidebar().name, want, JSON.stringify(fields))
    }
  })
  row(sdk, 'HOSTED-NAME-EP-01', 'hidden entry', 'hostedSidebar() of an entry saved with sidebar false keeps its name with show false', async () => {
    const quick = await quickAccessOf(sdk, { pair: () => pairNamed({ name: HOSTED_NAME.name }), token: { enabled: true, sidebar: false } })
    assert.deepEqual(stated(quick.hostedSidebar()), { show: false, url: null, name: HOSTED_NAME.name })
  })
  for (const [label, hosted, want] of SNAPSHOT_ROWS) {
    row(sdk, 'HOSTED-NAME-DT-02', label, 'the UI snapshot\'s hosted when quick access states ' + label + ' → ' + JSON.stringify(want), async (t) => {
      const { backend } = await unitBackend(t, sdk, { quickAccess: portStating(hosted) })
      const snap = backend.snapshot()
      if (want === 'absent') return assert.equal(Object.hasOwn(snap, 'hosted'), false, 'hosted stated: ' + JSON.stringify(snap.hosted))
      assert.deepEqual(snap.hosted, want)
    })
  }
}
