// Black-box tests for Watch slice B source manifests, live schema pins and finish-result source validation.
// Expectations are derived from docs/design/watch-redesign/{README,CONTRACT,HOST-SPIKE}.md and the
// shared Watch contract modules only.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { WATCH_PROFILE_SOURCES, WATCH_SOURCE_HEALTH, WATCH_SOURCE_KINDS } from '../src/watch/constants.js'
import {
  CONNECTED_GMAIL_PROFILE, GMAIL_ACCOUNT_SCOPED_RAW, GMAIL_PUBLIC_TOOLS, GMAIL_RAW_READ_TOOLS,
  PINNED_GMAIL_DIGESTS, PINNED_GMAIL_SCHEMAS, pinnedGmailDefinitions, schemaDigest,
} from './watch-audit-b-fixtures.mjs'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')

const GMAIL_EXCLUDED_RAW = Object.freeze([
  'send_email', 'forward_email', 'save_to_mailbox', 'save_draft', 'delete_emails', 'set_email_flags',
  'set_email_tags', 'mark_emails_as_read', 'move_emails', 'archive_emails', 'create_mailbox',
  'download_attachment', 'email_command',
])
const GMAIL_EXCLUDED_PUBLIC = Object.freeze(GMAIL_EXCLUDED_RAW.map((raw) => 'mcp__gmail-imap__' + raw))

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

const GMAIL_AVAILABLE = Object.freeze(sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available))
const WORK_AVAILABLE = Object.freeze(sourceEntry('gmail:work', WATCH_SOURCE_HEALTH.available))

/** A second configured Gmail account used to exercise multi-source coverage without inventing Slack/calendar. */
function withWorkManifest() {
  const work = { ...sources.GMAIL_IMAP_MANIFEST, id: 'gmail:work', account: 'work', label: 'Gmail (work)' }
  return [...sources.WATCH_SOURCE_MANIFESTS, work]
}

const FOUND_REPLY = Object.freeze({
  source: 'gmail:personal',
  conversation: 'Subject: Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T08:12:00.000Z',
  excerpt: 'The Harbour Room is available on 14 March; I have placed a hold.',
  evidence: 'message-id:abc123',
})
const FOUND_SINGLE = Object.freeze({ status: 'found', reply: FOUND_REPLY, coverage: Object.freeze(['gmail:personal']) })

test('sources: Gmail manifest is the exact vetted read-only allowlist with pinned 1.17.0 schemas and account guards', () => {
  const { WATCH_SOURCE_MANIFESTS, GMAIL_IMAP_MANIFEST, WATCH_VETTED_READ_ONLY_TOOL_NAMES } = sources
  assert.ok(Array.isArray(WATCH_SOURCE_MANIFESTS), 'WATCH_SOURCE_MANIFESTS is an array')
  assert.equal(Object.isFrozen(WATCH_SOURCE_MANIFESTS), true, 'WATCH_SOURCE_MANIFESTS is frozen')
  assert.ok(WATCH_SOURCE_MANIFESTS.includes(GMAIL_IMAP_MANIFEST), 'manifest array contains GMAIL_IMAP_MANIFEST')

  assert.equal(GMAIL_IMAP_MANIFEST.id, 'gmail:personal')
  assert.equal(GMAIL_IMAP_MANIFEST.kind, WATCH_SOURCE_KINDS.gmail)
  assert.equal(GMAIL_IMAP_MANIFEST.serverKey, 'gmail-imap')
  assert.equal(GMAIL_IMAP_MANIFEST.account, 'personal', 'manifest names the personal account')

  assert.ok(Array.isArray(WATCH_VETTED_READ_ONLY_TOOL_NAMES), 'WATCH_VETTED_READ_ONLY_TOOL_NAMES is an array')
  assert.deepEqual(sorted(WATCH_VETTED_READ_ONLY_TOOL_NAMES), sorted(GMAIL_PUBLIC_TOOLS),
    'vetted public allowlist is exactly the Gmail read-only public names')
  assert.deepEqual(sorted(GMAIL_IMAP_MANIFEST.tools.map((tool) => tool.publicName)), sorted(GMAIL_PUBLIC_TOOLS),
    'manifest declares exactly the vetted Gmail read-only public names')
  assert.deepEqual(sorted(GMAIL_IMAP_MANIFEST.tools.map((tool) => tool.rawName)), sorted(GMAIL_RAW_READ_TOOLS),
    'manifest raw tool names match the pinned mcp-email-server 1.17.0 names exactly')

  for (const tool of GMAIL_IMAP_MANIFEST.tools) {
    assert.equal(schemaDigest(PINNED_GMAIL_SCHEMAS[tool.rawName]), PINNED_GMAIL_DIGESTS[tool.rawName],
      'fixture digest sanity for ' + tool.rawName)
    assert.equal(tool.schemaDigest, PINNED_GMAIL_DIGESTS[tool.rawName],
      'manifest pins the inspected input schema digest for ' + tool.rawName)
    if (GMAIL_ACCOUNT_SCOPED_RAW.includes(tool.rawName)) {
      assert.deepEqual(tool.requiredArguments, { account_name: 'personal' },
        tool.rawName + ' pins account_name=personal')
    } else {
      assert.equal(tool.requiredArguments, undefined, tool.rawName + ' is not account-scoped')
    }
    if (tool.rawName === 'get_emails_content') {
      assert.deepEqual(tool.guardedArguments, { mark_as_read: false }, 'get_emails_content pins mark_as_read=false')
    } else {
      assert.equal(tool.guardedArguments, undefined, tool.rawName + ' has no mutation switch')
    }
  }

  const manifestStrings = collectStrings(GMAIL_IMAP_MANIFEST)
  for (const excluded of [...GMAIL_EXCLUDED_PUBLIC, ...GMAIL_EXCLUDED_RAW]) {
    assert.equal(manifestStrings.has(excluded), false, 'manifest must not name excluded tool ' + excluded)
    assert.equal(WATCH_VETTED_READ_ONLY_TOOL_NAMES.includes(excluded), false, 'allowlist must not include ' + excluded)
  }
  for (const absent of ['slack', 'calendar']) {
    assert.equal(WATCH_PROFILE_SOURCES.absentSourceKinds.includes(absent), true, 'profile marks ' + absent + ' absent')
    for (const name of manifestStrings) {
      assert.equal(name.startsWith('mcp__' + absent), false, 'must not invent a ' + absent + ' MCP tool: ' + name)
    }
    for (const name of WATCH_VETTED_READ_ONLY_TOOL_NAMES) {
      assert.equal(name.startsWith('mcp__' + absent), false, 'must not invent a ' + absent + ' allowlist name: ' + name)
    }
  }
})

test('sources: sourceHealth fails closed without live connected server and schema-verified registered definitions', async () => {
  const { sourceHealth } = sources
  const profile = CONNECTED_GMAIL_PROFILE
  const allDefinitions = pinnedGmailDefinitions()
  const allNames = [...GMAIL_PUBLIC_TOOLS]

  for (const [label, options] of [
    ['no options (no static snapshot default)', undefined],
    ['empty options', {}],
    ['profile only, no registered tools', { profile }],
    ['profile and names but no schemas', { profile, toolNames: allNames }],
    ['tools but no connected server', { tools: allDefinitions }],
  ]) {
    await assertFailClosed(sourceHealth, 'gmail:personal', options, label)
  }
  assert.equal(await sourceHealth('gmail:personal', { profile }), WATCH_SOURCE_HEALTH.unavailable,
    'connected server without live tools is unavailable')
  assert.equal(await sourceHealth('gmail:personal', { tools: allDefinitions }), WATCH_SOURCE_HEALTH.unavailable,
    'registered tools without a connected server are unavailable')

  assert.equal(await sourceHealth('gmail:personal', { profile, tools: allDefinitions }), WATCH_SOURCE_HEALTH.available,
    'connected server plus all pinned schema-verified definitions is available')
  assert.equal(await sourceHealth('gmail:personal', { profile, tools: [...allDefinitions].reverse() }),
    WATCH_SOURCE_HEALTH.available, 'definition order does not matter')
  assert.equal(await sourceHealth('gmail:personal', { profile, toolDefinitions: allDefinitions }),
    WATCH_SOURCE_HEALTH.available, 'toolDefinitions alias is accepted')

  for (const raw of GMAIL_RAW_READ_TOOLS) {
    const publicName = 'mcp__gmail-imap__' + raw
    const present = allDefinitions.filter((definition) => definition.name !== publicName)
    assert.equal(await sourceHealth('gmail:personal', { profile, tools: present }), WATCH_SOURCE_HEALTH.missing,
      'missing manifest tool ' + publicName + ' makes the source missing')
  }
  assert.equal(await sourceHealth('gmail:personal', { profile, tools: [] }), WATCH_SOURCE_HEALTH.missing,
    'zero registered tools is missing, never available')
  assert.equal(await sourceHealth('gmail:personal', { profile, toolNames: [] }), WATCH_SOURCE_HEALTH.missing,
    'empty toolNames is missing')
  const unknownOnly = [{ name: 'mcp__gmail-imap__unknown_tool', parameters: { type: 'object', properties: {} } }]
  assert.equal(await sourceHealth('gmail:personal', { profile, tools: unknownOnly }), WATCH_SOURCE_HEALTH.missing,
    'unlisted tools do not replace missing manifest tools')
  assert.equal(await sourceHealth('gmail:personal', { profile, tools: [...allDefinitions, ...unknownOnly] }),
    WATCH_SOURCE_HEALTH.available, 'extra unlisted tools do not make a complete source unavailable')

  for (const raw of GMAIL_RAW_READ_TOOLS) {
    const publicName = 'mcp__gmail-imap__' + raw
    const tampered = allDefinitions.map((definition) => definition.name === publicName
      ? { ...definition, parameters: { ...structuredClone(definition.parameters), title: 'drifted-' + raw } }
      : definition)
    const health = await assertFailClosed(sourceHealth, 'gmail:personal', { profile, tools: tampered },
      'schema mismatch on ' + raw)
    assert.equal(health, WATCH_SOURCE_HEALTH.unclassified, 'schema mismatch on ' + raw + ' is unclassified')
  }
  const missingSchema = allDefinitions.map((definition, index) => index === 0
    ? { name: definition.name, description: definition.description }
    : definition)
  const noSchemaHealth = await assertFailClosed(sourceHealth, 'gmail:personal', { profile, tools: missingSchema },
    'missing schema verification')
  assert.equal(noSchemaHealth, WATCH_SOURCE_HEALTH.unclassified, 'a tool without parameters cannot be verified')

  for (const state of ['connecting', 'reconnecting', 'failed', 'disabled', 'closed', 'waiting-credentials', 'waiting-authorization']) {
    const disconnected = { connectedMcpServerKeys: [], absentSourceKinds: ['slack', 'calendar'], lastState: state }
    assert.equal(await sourceHealth('gmail:personal', { profile: disconnected, tools: allDefinitions }),
      WATCH_SOURCE_HEALTH.unavailable, 'server not connected (' + state + ') is unavailable')
  }

  for (const id of ['slack:workspace', 'calendar:primary']) {
    assert.equal(await sourceHealth(id), WATCH_SOURCE_HEALTH.unavailable, id + ' is unavailable in the current profile')
    assert.equal(await sourceHealth(id, { profile, tools: [] }), WATCH_SOURCE_HEALTH.unavailable,
      id + ' remains unavailable with live options')
  }
  for (const id of ['gmail:other', 'gmail:unknown-account', 'unknown:source']) {
    await assertFailClosed(sourceHealth, id, { profile, tools: allDefinitions }, id + ' has no manifest')
    await assertFailClosed(sourceHealth, id, undefined, id + ' without live options')
  }
})

test('sources: listWatchSources reports only the real Gmail manifest and fails closed until live tools are verified', async () => {
  const { listWatchSources } = sources
  const listed = await listWatchSources()
  assert.ok(Array.isArray(listed), 'listWatchSources returns an array')
  const ids = listed.map((entry) => entry.id)
  assert.deepEqual(sorted(ids), ['gmail:personal'], 'only the configured Gmail manifest source is listed')
  const gmail = listed.find((entry) => entry.id === 'gmail:personal')
  assert.equal(gmail.kind, WATCH_SOURCE_KINDS.gmail)
  assert.notEqual(gmail.health, WATCH_SOURCE_HEALTH.available, 'default listing fails closed without live inventory')
  assert.equal(ids.includes('slack:workspace'), false, 'Slack source is not invented')
  assert.equal(ids.includes('calendar:primary'), false, 'calendar source is not invented')

  const withTools = await listWatchSources({ profile: CONNECTED_GMAIL_PROFILE, tools: pinnedGmailDefinitions() })
  assert.equal(withTools.find((entry) => entry.id === 'gmail:personal')?.health, WATCH_SOURCE_HEALTH.available)
  const missingOne = await listWatchSources({ profile: CONNECTED_GMAIL_PROFILE, tools: pinnedGmailDefinitions().slice(1) })
  assert.equal(missingOne.find((entry) => entry.id === 'gmail:personal')?.health, WATCH_SOURCE_HEALTH.missing)
})

test('sources: validateFinishResultSources accepts found (with complete coverage), none and unavailable for healthy selected sources', async () => {
  const { validateFinishResultSources } = sources
  const selected = [GMAIL_AVAILABLE]
  const found = await validateFinishResultSources(FOUND_SINGLE, selected)
  assert.equal(found.ok, true, 'found from selected available source: ' + json(found))

  const none = await validateFinishResultSources({ status: 'none', coverage: ['gmail:personal'] }, selected)
  assert.equal(none.ok, true, 'none covering the selected source: ' + json(none))

  const twoNone = await validateFinishResultSources(
    { status: 'none', coverage: ['gmail:work', 'gmail:personal'] },
    [WORK_AVAILABLE, GMAIL_AVAILABLE],
    withWorkManifest(),
  )
  assert.equal(twoNone.ok, true, 'none covering every selected source: ' + json(twoNone))

  const twoFound = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'gmail:work' }, coverage: ['gmail:work', 'gmail:personal'] },
    [WORK_AVAILABLE, GMAIL_AVAILABLE],
    withWorkManifest(),
  )
  assert.equal(twoFound.ok, true, 'found with complete multi-source coverage: ' + json(twoFound))

  const unavailable = await validateFinishResultSources(
    { status: 'unavailable', unavailable: ['gmail:personal'], reason: 'tool unavailable or search incomplete' },
    selected,
  )
  assert.equal(unavailable.ok, true, 'unavailable listing a selected source: ' + json(unavailable))
})

test('sources: validateFinishResultSources requires found coverage of every selected source without duplicates or unselected names', async () => {
  const { validateFinishResultSources } = sources
  const selected = [GMAIL_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const full = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['gmail:personal', 'gmail:work'] },
    selected, manifests,
  )
  assert.equal(full.ok, true, 'full found coverage accepted: ' + json(full))

  const missing = await validateFinishResultSources({ status: 'found', reply: { ...FOUND_REPLY } }, selected, manifests)
  assertRefusal(missing, WATCH_FINISH_REFUSAL.coverageIncomplete, 'found missing coverage field')

  const incomplete = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['gmail:personal'] },
    selected, manifests,
  )
  assertRefusal(incomplete, WATCH_FINISH_REFUSAL.coverageIncomplete, 'found omitting a selected source')

  const emptyCoverage = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: [] }, [GMAIL_AVAILABLE],
  )
  assertRefusal(emptyCoverage, [WATCH_FINISH_REFUSAL.invalid, WATCH_FINISH_REFUSAL.coverageIncomplete], 'found with empty coverage')

  const duplicate = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['gmail:personal', 'gmail:personal'] },
    [GMAIL_AVAILABLE], manifests,
  )
  assertRefusal(duplicate, WATCH_FINISH_REFUSAL.invalid, 'found duplicate coverage')

  const outside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['gmail:personal', 'gmail:work', 'slack:workspace'] },
    selected, manifests,
  )
  assertRefusal(outside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found coverage including unselected source')

  const onlyOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY }, coverage: ['slack:workspace'] }, selected, manifests,
  )
  assertRefusal(onlyOutside, [WATCH_FINISH_REFUSAL.sourceNotSelected, WATCH_FINISH_REFUSAL.coverageIncomplete], 'found coverage naming only unselected source')

  const replyOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:workspace' }, coverage: ['gmail:personal', 'gmail:work'] },
    selected, manifests,
  )
  assertRefusal(replyOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found reply source outside selected')
})

test('sources: validateFinishResultSources refuses found replies outside the selected sources', async () => {
  const { validateFinishResultSources } = sources
  const selected = [GMAIL_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const foundOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:workspace' }, coverage: ['gmail:personal', 'gmail:work'] },
    selected, manifests,
  )
  assertRefusal(foundOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found outside selected')

  const foundUnknown = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'gmail:other' }, coverage: ['gmail:personal', 'gmail:work'] },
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
  const selected = [GMAIL_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const omitted = await validateFinishResultSources({ status: 'none', coverage: ['gmail:personal'] }, selected, manifests)
  assertRefusal(omitted, WATCH_FINISH_REFUSAL.coverageIncomplete, 'none omitting a selected source')

  const empty = await validateFinishResultSources({ status: 'none', coverage: [] }, [GMAIL_AVAILABLE])
  assertRefusal(empty, [WATCH_FINISH_REFUSAL.invalid, WATCH_FINISH_REFUSAL.coverageIncomplete], 'none with empty coverage')

  const outside = await validateFinishResultSources(
    { status: 'none', coverage: ['gmail:personal', 'gmail:work', 'slack:workspace'] },
    selected, manifests,
  )
  assertRefusal(outside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'none including an unselected source')

  const onlyOutside = await validateFinishResultSources({ status: 'none', coverage: ['slack:workspace'] }, selected, manifests)
  assertRefusal(onlyOutside, [WATCH_FINISH_REFUSAL.sourceNotSelected, WATCH_FINISH_REFUSAL.coverageIncomplete], 'none covering none of the selected sources')
})

test('sources: validateFinishResultSources fails closed for any selected source whose health is not available', async () => {
  const { validateFinishResultSources } = sources
  const healthy = sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available)
  const secondHealthy = sourceEntry('gmail:work', WATCH_SOURCE_HEALTH.available)
  const manifests = withWorkManifest()
  const cases = [
    ['missing', WATCH_SOURCE_HEALTH.missing],
    ['unclassified', WATCH_SOURCE_HEALTH.unclassified],
    ['unavailable', WATCH_SOURCE_HEALTH.unavailable],
  ]
  for (const [label, health] of cases) {
    const bad = sourceEntry('gmail:personal', health)
    const none = await validateFinishResultSources(
      { status: 'none', coverage: ['gmail:personal', 'gmail:work'] },
      [bad, secondHealthy],
      manifests,
    )
    assertRefusal(none, 'unavailable', 'none with selected source health ' + label)

    const found = await validateFinishResultSources(
      { status: 'found', reply: { ...FOUND_REPLY, source: 'gmail:personal' }, coverage: ['gmail:personal'] },
      [bad],
    )
    assertRefusal(found, 'unavailable', 'found with selected source health ' + label)

    const unavailable = await validateFinishResultSources(
      { status: 'unavailable', unavailable: ['gmail:personal'], reason: 'search incomplete' },
      [bad],
    )
    assertRefusal(unavailable, 'unavailable', 'unavailable result with selected source health ' + label)
  }

  const onlyHealthySelected = await validateFinishResultSources(
    { status: 'none', coverage: ['gmail:personal'] },
    [healthy, sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.unavailable, false)],
  )
  assert.equal(onlyHealthySelected.ok, true, 'an unselected unhealthy source does not fail the run: ' + json(onlyHealthySelected))
})