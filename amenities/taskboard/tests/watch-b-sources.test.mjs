// Black-box tests for Watch slice B source manifests, live schema pins and finish-result source validation.
// Expectations are derived from docs/design/watch-redesign/{README,CONTRACT,HOST-SPIKE}.md and the
// shared Watch contract modules only.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { checkSource } from '../src/watch/validation.js'
import { WATCH_PROFILE_SOURCES, WATCH_SOURCE_HEALTH, WATCH_SOURCE_KINDS } from '../src/watch/constants.js'
import {
  CONNECTED_FIXTURE_PROFILE, FIXTURE_ACCOUNT_SCOPED_RAW, FIXTURE_PUBLIC_TOOLS, FIXTURE_RAW_READ_TOOLS,
  PINNED_FIXTURE_DIGESTS, PINNED_FIXTURE_SCHEMAS, pinnedFixtureDefinitions, schemaDigest,
} from './watch-audit-b-fixtures.mjs'
import {
  FIXTURE_ACCOUNT_ARGUMENTS, FIXTURE_GUARDED_ARGUMENTS, FIXTURE_GUARDED_TOOL, FIXTURE_MANIFEST, FIXTURE_MANIFESTS,
  FIXTURE_SOURCE, TWO_FIXTURE_MANIFESTS,
} from './watch-source-fixture.mjs'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')

const FIXTURE_EXCLUDED_RAW = Object.freeze([
  'send_item', 'forward_item', 'save_to_folder', 'save_draft', 'delete_items', 'set_item_flags',
  'set_item_tags', 'mark_items_seen', 'move_items', 'archive_items', 'create_folder',
  'download_attachment', 'raw_command',
])
const FIXTURE_EXCLUDED_PUBLIC = Object.freeze(FIXTURE_EXCLUDED_RAW.map((raw) => 'mcp__watch-fixture__' + raw))

let sources

before(async () => {
  sources = await importBound(path.join(WATCH_DIR, 'sources', 'index.js'))
})

const sorted = (values) => [...values].sort()
const json = (value) => JSON.stringify(value)

function collectStrings(value, output = new Set(), seen = new Set()) {
  if (typeof value === 'string') {
    output.add(value)
    return output
  }
  if (!value || typeof value !== 'object' || seen.has(value)) return output
  seen.add(value)
  for (const child of Object.values(value)) collectStrings(child, output, seen)
  return output
}

function sourceEntry(id, health = WATCH_SOURCE_HEALTH.available, selected = true) {
  const kind = id.split(':')[0]
  return { id, kind, label: id, health, selected }
}

function assertRefusal(result, code, label) {
  assert.ok(result && typeof result === 'object', label + ': expected a refusal object, got ' + json(result))
  assert.equal(result.ok, false, label + ': refusal ok must be false: ' + json(result))
  if (Array.isArray(code)) {
    assert.ok(code.includes(result.code), label + ': unexpected refusal code: ' + json(result))
  } else {
    assert.equal(result.code, code, label + ': unexpected refusal code: ' + json(result))
  }
}

async function assertFailClosed(sourceHealth, ref, options, label) {
  const health = await sourceHealth(ref, options)
  assert.notEqual(health, WATCH_SOURCE_HEALTH.available, label + ': must fail closed')
  assert.ok(Object.values(WATCH_SOURCE_HEALTH).includes(health), label + ': known health state, got ' + json(health))
  return health
}

const FIXTURE_AVAILABLE = Object.freeze(sourceEntry('slack:fixture', WATCH_SOURCE_HEALTH.available))
const WORK_AVAILABLE = Object.freeze(sourceEntry('slack:second', WATCH_SOURCE_HEALTH.available))

/** A second account of the fixture connector, used to exercise multi-source coverage. */
const withWorkManifest = () => TWO_FIXTURE_MANIFESTS

/** Source health against the injected fixture manifest; the package ships no source manifest. */
const fixtureHealth = (ref, options) => sources.sourceHealth(ref, { manifests: FIXTURE_MANIFESTS, ...(options ?? {}) })

const FOUND_REPLY = Object.freeze({
  source: 'slack:fixture',
  conversation: 'Subject: Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T08:12:00.000Z',
  excerpt: 'The Harbour Room is available on 14 March; I have placed a hold.',
  evidence: 'message-id:abc123',
})
const FOUND_SINGLE = Object.freeze({ status: 'found', reply: FOUND_REPLY, coverage: Object.freeze(['slack:fixture']) })

test('sources: the package ships no source manifest, so an unknown-kind ref is unclassified and refused and no read-only tool is vetted', () => {
  const { WATCH_SOURCE_MANIFESTS, WATCH_VETTED_READ_ONLY_TOOL_NAMES, sourceHealth, listWatchSources, vettedReadOnlyToolEntries } = sources
  const UNKNOWN = Object.freeze({ kind: 'unlisted', ref: 'unlisted:personal', serverKey: 'unlisted-server' })
  assert.ok(Array.isArray(WATCH_SOURCE_MANIFESTS), 'WATCH_SOURCE_MANIFESTS is an array')
  assert.equal(Object.isFrozen(WATCH_SOURCE_MANIFESTS), true, 'WATCH_SOURCE_MANIFESTS is frozen')
  assert.deepEqual(WATCH_SOURCE_MANIFESTS, [], 'no default source manifest')
  assert.deepEqual(WATCH_VETTED_READ_ONLY_TOOL_NAMES, [], 'no default vetted read-only tool')
  assert.deepEqual(vettedReadOnlyToolEntries(), [], 'no default vetted tool entry')
  assert.deepEqual(listWatchSources({ profile: CONNECTED_FIXTURE_PROFILE, tools: pinnedFixtureDefinitions() }), [],
    'the default listing has no source even with a connected server and its tools')
  assert.equal(Object.hasOwn(WATCH_SOURCE_KINDS, UNKNOWN.kind), false, 'the unknown kind is no Watch source kind')
  for (const options of [undefined, { profile: { connectedMcpServerKeys: [UNKNOWN.serverKey] }, tools: [] }]) {
    assert.equal(sourceHealth(UNKNOWN.ref, options), WATCH_SOURCE_HEALTH.unclassified, 'the unknown ref is unclassified')
  }
  assert.throws(() => checkSource(UNKNOWN.ref, 'watch.lookIn.sources[0]'),
    (error) => error?.code === 'watch-source-unavailable' && error.details?.health === WATCH_SOURCE_HEALTH.unclassified,
    'the unknown ref is refused as a Watch source')
})

test('sources: a fixture manifest is the exact vetted read-only allowlist with pinned schemas, account and switch guards', () => {
  const { vettedReadOnlyToolEntries } = sources
  assert.equal(FIXTURE_MANIFEST.id, FIXTURE_SOURCE.id)
  assert.equal(FIXTURE_MANIFEST.kind, WATCH_SOURCE_KINDS.slack)
  assert.equal(FIXTURE_MANIFEST.serverKey, 'watch-fixture')
  assert.equal(FIXTURE_MANIFEST.account, FIXTURE_SOURCE.account, 'manifest names its account')

  const vetted = vettedReadOnlyToolEntries(FIXTURE_MANIFESTS).map((tool) => tool.publicName)
  assert.deepEqual(sorted(vetted), sorted(FIXTURE_PUBLIC_TOOLS), 'vetted public allowlist is exactly the fixture read-only public names')
  assert.deepEqual(sorted(FIXTURE_MANIFEST.tools.map((tool) => tool.publicName)), sorted(FIXTURE_PUBLIC_TOOLS),
    'manifest declares exactly the vetted fixture read-only public names')
  assert.deepEqual(sorted(FIXTURE_MANIFEST.tools.map((tool) => tool.rawName)), sorted(FIXTURE_RAW_READ_TOOLS),
    'manifest raw tool names match the fixture names exactly')

  for (const tool of FIXTURE_MANIFEST.tools) {
    assert.equal(schemaDigest(PINNED_FIXTURE_SCHEMAS[tool.rawName]), PINNED_FIXTURE_DIGESTS[tool.rawName],
      'independent digest oracle agrees for ' + tool.rawName)
    assert.equal(tool.schemaDigest, PINNED_FIXTURE_DIGESTS[tool.rawName],
      'manifest pins the input schema digest for ' + tool.rawName)
    if (FIXTURE_ACCOUNT_SCOPED_RAW.includes(tool.rawName)) {
      assert.deepEqual(tool.requiredArguments, FIXTURE_ACCOUNT_ARGUMENTS, tool.rawName + ' pins its account argument')
    } else {
      assert.equal(tool.requiredArguments, undefined, tool.rawName + ' is not account-scoped')
    }
    if (tool.rawName === FIXTURE_GUARDED_TOOL) {
      assert.deepEqual(tool.guardedArguments, FIXTURE_GUARDED_ARGUMENTS, FIXTURE_GUARDED_TOOL + ' pins its read-like switch')
    } else {
      assert.equal(tool.guardedArguments, undefined, tool.rawName + ' has no mutation switch')
    }
  }

  const manifestStrings = collectStrings(FIXTURE_MANIFEST)
  for (const excluded of [...FIXTURE_EXCLUDED_PUBLIC, ...FIXTURE_EXCLUDED_RAW]) {
    assert.equal(manifestStrings.has(excluded), false, 'manifest must not name excluded tool ' + excluded)
    assert.equal(vetted.includes(excluded), false, 'allowlist must not include ' + excluded)
  }
  for (const absent of ['slack', 'calendar']) {
    assert.equal(WATCH_PROFILE_SOURCES.absentSourceKinds.includes(absent), true, 'profile marks ' + absent + ' absent')
  }
})

test('sources: sourceHealth fails closed without live connected server and schema-verified registered definitions', async () => {
  const sourceHealth = fixtureHealth
  const profile = CONNECTED_FIXTURE_PROFILE
  const allDefinitions = pinnedFixtureDefinitions()
  const allNames = [...FIXTURE_PUBLIC_TOOLS]

  for (const [label, options] of [
    ['no options (no static snapshot default)', undefined],
    ['empty options', {}],
    ['profile only, no registered tools', { profile }],
    ['profile and names but no schemas', { profile, toolNames: allNames }],
    ['tools but no connected server', { tools: allDefinitions }],
  ]) {
    await assertFailClosed(sourceHealth, 'slack:fixture', options, label)
  }
  assert.equal(await sourceHealth('slack:fixture', { profile }), WATCH_SOURCE_HEALTH.unavailable,
    'connected server without live tools is unavailable')
  assert.equal(await sourceHealth('slack:fixture', { tools: allDefinitions }), WATCH_SOURCE_HEALTH.unavailable,
    'registered tools without a connected server are unavailable')

  assert.equal(await sourceHealth('slack:fixture', { profile, tools: allDefinitions }), WATCH_SOURCE_HEALTH.available,
    'connected server plus all pinned schema-verified definitions is available')
  assert.equal(await sourceHealth('slack:fixture', { profile, tools: [...allDefinitions].reverse() }),
    WATCH_SOURCE_HEALTH.available, 'definition order does not matter')
  assert.equal(await sourceHealth('slack:fixture', { profile, toolDefinitions: allDefinitions }),
    WATCH_SOURCE_HEALTH.available, 'toolDefinitions alias is accepted')

  for (const raw of FIXTURE_RAW_READ_TOOLS) {
    const publicName = 'mcp__watch-fixture__' + raw
    const present = allDefinitions.filter((definition) => definition.name !== publicName)
    assert.equal(await sourceHealth('slack:fixture', { profile, tools: present }), WATCH_SOURCE_HEALTH.missing,
      'missing manifest tool ' + publicName + ' makes the source missing')
  }
  assert.equal(await sourceHealth('slack:fixture', { profile, tools: [] }), WATCH_SOURCE_HEALTH.missing,
    'zero registered tools is missing, never available')
  assert.equal(await sourceHealth('slack:fixture', { profile, toolNames: [] }), WATCH_SOURCE_HEALTH.missing,
    'empty toolNames is missing')
  const unknownOnly = [{ name: 'mcp__watch-fixture__unknown_tool', parameters: { type: 'object', properties: {} } }]
  assert.equal(await sourceHealth('slack:fixture', { profile, tools: unknownOnly }), WATCH_SOURCE_HEALTH.missing,
    'unlisted tools do not replace missing manifest tools')
  assert.equal(await sourceHealth('slack:fixture', { profile, tools: [...allDefinitions, ...unknownOnly] }),
    WATCH_SOURCE_HEALTH.available, 'extra unlisted tools do not make a complete source unavailable')

  for (const raw of FIXTURE_RAW_READ_TOOLS) {
    const publicName = 'mcp__watch-fixture__' + raw
    const tampered = allDefinitions.map((definition) => definition.name === publicName
      ? { ...definition, parameters: { ...structuredClone(definition.parameters), title: 'drifted-' + raw } }
      : definition)
    const health = await assertFailClosed(sourceHealth, 'slack:fixture', { profile, tools: tampered },
      'schema mismatch on ' + raw)
    assert.equal(health, WATCH_SOURCE_HEALTH.unclassified, 'schema mismatch on ' + raw + ' is unclassified')
  }
  const missingSchema = allDefinitions.map((definition, index) => index === 0
    ? { name: definition.name, description: definition.description }
    : definition)
  const noSchemaHealth = await assertFailClosed(sourceHealth, 'slack:fixture', { profile, tools: missingSchema },
    'missing schema verification')
  assert.equal(noSchemaHealth, WATCH_SOURCE_HEALTH.unclassified, 'a tool without parameters cannot be verified')

  for (const state of ['connecting', 'reconnecting', 'failed', 'disabled', 'closed', 'waiting-credentials', 'waiting-authorization']) {
    const disconnected = { connectedMcpServerKeys: [], absentSourceKinds: ['slack', 'calendar'], lastState: state }
    assert.equal(await sourceHealth('slack:fixture', { profile: disconnected, tools: allDefinitions }),
      WATCH_SOURCE_HEALTH.unavailable, 'server not connected (' + state + ') is unavailable')
  }

  for (const id of ['slack:workspace', 'calendar:primary']) {
    assert.equal(await sourceHealth(id), WATCH_SOURCE_HEALTH.unavailable, id + ' is unavailable in the current profile')
    assert.equal(await sourceHealth(id, { profile, tools: [] }), WATCH_SOURCE_HEALTH.unavailable,
      id + ' remains unavailable with live options')
  }
  for (const id of ['slack:other', 'slack:unknown-account', 'unknown:source']) {
    await assertFailClosed(sourceHealth, id, { profile, tools: allDefinitions }, id + ' has no manifest')
    await assertFailClosed(sourceHealth, id, undefined, id + ' without live options')
  }
})

test('sources: listWatchSources reports only the given manifests and fails closed until live tools are verified', async () => {
  const { listWatchSources } = sources
  const listed = await listWatchSources({ manifests: FIXTURE_MANIFESTS })
  assert.ok(Array.isArray(listed), 'listWatchSources returns an array')
  const ids = listed.map((entry) => entry.id)
  assert.deepEqual(sorted(ids), [FIXTURE_SOURCE.id], 'only the given manifest source is listed')
  const fixture = listed.find((entry) => entry.id === FIXTURE_SOURCE.id)
  assert.equal(fixture.kind, WATCH_SOURCE_KINDS.slack)
  assert.notEqual(fixture.health, WATCH_SOURCE_HEALTH.available, 'listing fails closed without live inventory')
  assert.equal(ids.includes('slack:workspace'), false, 'Slack source is not invented')
  assert.equal(ids.includes('calendar:primary'), false, 'calendar source is not invented')

  const withTools = await listWatchSources({ manifests: FIXTURE_MANIFESTS, profile: CONNECTED_FIXTURE_PROFILE, tools: pinnedFixtureDefinitions() })
  assert.equal(withTools.find((entry) => entry.id === FIXTURE_SOURCE.id)?.health, WATCH_SOURCE_HEALTH.available)
  const missingOne = await listWatchSources({ manifests: FIXTURE_MANIFESTS, profile: CONNECTED_FIXTURE_PROFILE, tools: pinnedFixtureDefinitions().slice(1) })
  assert.equal(missingOne.find((entry) => entry.id === FIXTURE_SOURCE.id)?.health, WATCH_SOURCE_HEALTH.missing)
})

test('sources: validateFinishResultSources accepts found (with complete coverage), none and unavailable for healthy selected sources', async () => {
  const { validateFinishResultSources } = sources
  const selected = [FIXTURE_AVAILABLE]
  const found = await validateFinishResultSources(FOUND_SINGLE, selected)
  assert.equal(found.ok, true, 'found from selected available source: ' + json(found))

  const none = await validateFinishResultSources({ status: 'none', coverage: ['slack:fixture'] }, selected)
  assert.equal(none.ok, true, 'none covering the selected source: ' + json(none))

  const twoNone = await validateFinishResultSources(
    { status: 'none', coverage: ['slack:second', 'slack:fixture'] },
    [WORK_AVAILABLE, FIXTURE_AVAILABLE],
    withWorkManifest(),
  )
  assert.equal(twoNone.ok, true, 'none covering every selected source: ' + json(twoNone))

  const twoFound = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:second' }, coverage: ['slack:second', 'slack:fixture'] },
    [WORK_AVAILABLE, FIXTURE_AVAILABLE],
    withWorkManifest(),
  )
  assert.equal(twoFound.ok, true, 'found with complete multi-source coverage: ' + json(twoFound))

  const unavailable = await validateFinishResultSources(
    { status: 'unavailable', unavailable: ['slack:fixture'], reason: 'tool unavailable or search incomplete' },
    selected,
  )
  assert.equal(unavailable.ok, true, 'unavailable listing a selected source: ' + json(unavailable))
})

test('sources: validateFinishResultSources requires found coverage of every selected source without duplicates or unselected names', async () => {
  const { validateFinishResultSources } = sources
  const selected = [FIXTURE_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const full = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['slack:fixture', 'slack:second'] },
    selected, manifests,
  )
  assert.equal(full.ok, true, 'full found coverage accepted: ' + json(full))

  const missing = await validateFinishResultSources({ status: 'found', reply: { ...FOUND_REPLY } }, selected, manifests)
  assertRefusal(missing, WATCH_FINISH_REFUSAL.coverageIncomplete, 'found missing coverage field')

  const incomplete = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['slack:fixture'] },
    selected, manifests,
  )
  assertRefusal(incomplete, WATCH_FINISH_REFUSAL.coverageIncomplete, 'found omitting a selected source')

  const emptyCoverage = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: [] }, [FIXTURE_AVAILABLE],
  )
  assertRefusal(emptyCoverage, [WATCH_FINISH_REFUSAL.invalid, WATCH_FINISH_REFUSAL.coverageIncomplete], 'found with empty coverage')

  const duplicate = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['slack:fixture', 'slack:fixture'] },
    [FIXTURE_AVAILABLE], manifests,
  )
  assertRefusal(duplicate, WATCH_FINISH_REFUSAL.invalid, 'found duplicate coverage')

  const outside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['slack:fixture', 'slack:second', 'slack:workspace'] },
    selected, manifests,
  )
  assertRefusal(outside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found coverage including unselected source')

  const onlyOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['slack:workspace'] }, selected, manifests,
  )
  assertRefusal(onlyOutside, [WATCH_FINISH_REFUSAL.sourceNotSelected, WATCH_FINISH_REFUSAL.coverageIncomplete], 'found coverage naming only unselected source')

  const replyOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:workspace' }, coverage: ['slack:fixture', 'slack:second'] },
    selected, manifests,
  )
  assertRefusal(replyOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found reply source outside selected')
})

test('sources: validateFinishResultSources refuses found replies outside the selected sources', async () => {
  const { validateFinishResultSources } = sources
  const selected = [FIXTURE_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const foundOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:workspace' }, coverage: ['slack:fixture', 'slack:second'] },
    selected, manifests,
  )
  assertRefusal(foundOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found outside selected')

  const foundUnknown = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:other' }, coverage: ['slack:fixture', 'slack:second'] },
    selected, manifests,
  )
  assertRefusal(foundUnknown, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found for unselected account')

  const unavailableOutside = await validateFinishResultSources(
    { status: 'unavailable', unavailable: ['slack:workspace'], reason: 'search incomplete' },
    selected, manifests,
  )
  assertRefusal(unavailableOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'unavailable outside selected')
})

test('sources: validateFinishResultSources requires complete none coverage without unselected sources', async () => {
  const { validateFinishResultSources } = sources
  const selected = [FIXTURE_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const omitted = await validateFinishResultSources({ status: 'none', coverage: ['slack:fixture'] }, selected, manifests)
  assertRefusal(omitted, WATCH_FINISH_REFUSAL.coverageIncomplete, 'none omitting a selected source')

  const empty = await validateFinishResultSources({ status: 'none', coverage: [] }, [FIXTURE_AVAILABLE])
  assertRefusal(empty, [WATCH_FINISH_REFUSAL.invalid, WATCH_FINISH_REFUSAL.coverageIncomplete], 'none with empty coverage')

  const outside = await validateFinishResultSources(
    { status: 'none', coverage: ['slack:fixture', 'slack:second', 'slack:workspace'] },
    selected, manifests,
  )
  assertRefusal(outside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'none including an unselected source')

  const onlyOutside = await validateFinishResultSources({ status: 'none', coverage: ['slack:workspace'] }, selected, manifests)
  assertRefusal(onlyOutside, [WATCH_FINISH_REFUSAL.sourceNotSelected, WATCH_FINISH_REFUSAL.coverageIncomplete], 'none covering none of the selected sources')
})

test('sources: validateFinishResultSources fails closed for any selected source whose health is not available', async () => {
  const { validateFinishResultSources } = sources
  const healthy = sourceEntry('slack:fixture', WATCH_SOURCE_HEALTH.available)
  const secondHealthy = sourceEntry('slack:second', WATCH_SOURCE_HEALTH.available)
  const manifests = withWorkManifest()
  const cases = [
    ['missing', WATCH_SOURCE_HEALTH.missing],
    ['unclassified', WATCH_SOURCE_HEALTH.unclassified],
    ['unavailable', WATCH_SOURCE_HEALTH.unavailable],
  ]
  for (const [label, health] of cases) {
    const bad = sourceEntry('slack:fixture', health)
    const none = await validateFinishResultSources(
      { status: 'none', coverage: ['slack:fixture', 'slack:second'] },
      [bad, secondHealthy],
      manifests,
    )
    assertRefusal(none, 'unavailable', 'none with selected source health ' + label)

    const found = await validateFinishResultSources(
      { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:fixture' }, coverage: ['slack:fixture'] },
      [bad],
    )
    assertRefusal(found, 'unavailable', 'found with selected source health ' + label)

    const unavailable = await validateFinishResultSources(
      { status: 'unavailable', unavailable: ['slack:fixture'], reason: 'search incomplete' },
      [bad],
    )
    assertRefusal(unavailable, 'unavailable', 'unavailable result with selected source health ' + label)
  }

  const onlyHealthySelected = await validateFinishResultSources(
    { status: 'none', coverage: ['slack:fixture'] },
    [healthy, sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.unavailable, false)],
  )
  assert.equal(onlyHealthySelected.ok, true, 'an unselected unhealthy source does not fail the run: ' + json(onlyHealthySelected))
})

// Live round, 2026-12-24: the words told owners and sessions to use a scheduled Watch although no source ships.
test('while no watch source ships, no notice, guide, tool or wake option suggests a new watching task; each says what to do instead', async () => {
  const { WATCH_SOURCE_MANIFESTS } = await import('../src/watch/sources/index.js')
  assert.deepEqual(WATCH_SOURCE_MANIFESTS, [], 'a source ships now: change constants/watch-sources.js and this row with it')
  const { NO_WATCH_SOURCE } = await import('../src/constants/watch-sources.js')
  const { SCRIPT_WATCH } = await import('../src/constants/script-watch.js')
  const { checkSource } = await import('../src/watch/validation.js')
  const card = SCRIPT_WATCH.text.card({ id: 't_1', title: 'fbtest', project_id: 'p' }, { title: 'fbtest watch' }, [])
  for (const [name, text] of Object.entries({ card, rule: SCRIPT_WATCH.rule })) assert.doesNotMatch(text, /scheduled watch|connected source|convert/i, name)
  for (const text of [card, NO_WATCH_SOURCE.rule, NO_WATCH_SOURCE.hint]) assert.match(text, /"time" hook[\s\S]*plugin/, text)
  assert.throws(() => checkSource('slack:workspace', 'watch.lookIn.sources'), (error) => error.code === 'watch-source-unavailable' && JSON.stringify({ ...error }).includes('ships no watch source'))
  const read = async (file) => (await import('node:fs/promises')).readFile(new URL('../src/' + file, import.meta.url), 'utf8')
  for (const file of ['prompt.js', 'project-prompt.js', 'project-tools.js', 'board.js', 'watch/watch-tools.js', 'constants/transitions.js']) assert.match(await read(file), /NO_WATCH_SOURCE\.(rule|hint)/, file)
})
