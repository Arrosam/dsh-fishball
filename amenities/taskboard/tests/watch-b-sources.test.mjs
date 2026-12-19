// Black-box tests for Watch slice B source manifests and finish-result source validation.
// Expectations are derived from docs/design/watch-redesign/{README,CONTRACT,HOST-SPIKE}.md and the
// shared Watch contract modules only.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { WATCH_PROFILE_SOURCES, WATCH_SOURCE_HEALTH, WATCH_SOURCE_KINDS } from '../src/watch/constants.js'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')

const GMAIL_RAW_READ_TOOLS = Object.freeze([
  'list_available_accounts',
  'list_email_tags',
  'list_emails_metadata',
  'get_emails_content',
  'list_allowed_recipients',
  'list_allowed_senders',
  'list_mailboxes',
  'get_attachment_content',
])
const GMAIL_PUBLIC_TOOLS = Object.freeze(GMAIL_RAW_READ_TOOLS.map((raw) => 'mcp__gmail-imap__' + raw))
const GMAIL_EXCLUDED_RAW = Object.freeze([
  'send_email',
  'forward_email',
  'save_to_mailbox',
  'save_draft',
  'delete_emails',
  'set_email_flags',
  'set_email_tags',
  'mark_emails_as_read',
  'move_emails',
  'archive_emails',
  'create_mailbox',
  'download_attachment',
  'email_command',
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

/** Derive the manifest's exact public MCP tool names without depending on one property spelling. */
function manifestPublicNames(manifest) {
  const strings = collectStrings(manifest)
  const names = new Set([...strings].filter((value) => value.startsWith('mcp__')))
  if (names.size === 0) {
    const serverKey = manifest.serverKey ?? manifest.server
    if (typeof serverKey === 'string') {
      for (const raw of [...GMAIL_RAW_READ_TOOLS, ...GMAIL_EXCLUDED_RAW]) {
        if (strings.has(raw)) names.add('mcp__' + serverKey + '__' + raw)
      }
    }
  }
  return names
}

function sourceEntry(id, health = WATCH_SOURCE_HEALTH.available, selected = true) {
  const kind = id.split(':')[0]
  return { id, kind, label: id, health, selected }
}

function assertRefusal(result, code, label) {
  assert.ok(result && typeof result === 'object', label + ': expected a refusal object, got ' + json(result))
  assert.equal(result.ok, false, label + ': refusal ok must be false: ' + json(result))
  assert.equal(result.code, code, label + ': unexpected refusal code: ' + json(result))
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

test('sources: Gmail manifest is the exact vetted read-only public allowlist; mutations and absent sources are not invented', () => {
  const { WATCH_SOURCE_MANIFESTS, GMAIL_IMAP_MANIFEST, WATCH_VETTED_READ_ONLY_TOOL_NAMES } = sources
  assert.ok(Array.isArray(WATCH_SOURCE_MANIFESTS), 'WATCH_SOURCE_MANIFESTS is an array')
  assert.equal(Object.isFrozen(WATCH_SOURCE_MANIFESTS), true, 'WATCH_SOURCE_MANIFESTS is frozen')
  assert.ok(WATCH_SOURCE_MANIFESTS.length >= 1, 'at least the Gmail manifest is present')
  assert.ok(WATCH_SOURCE_MANIFESTS.includes(GMAIL_IMAP_MANIFEST), 'manifest array contains GMAIL_IMAP_MANIFEST')

  assert.equal(GMAIL_IMAP_MANIFEST.id, 'gmail:personal')
  assert.equal(GMAIL_IMAP_MANIFEST.kind, WATCH_SOURCE_KINDS.gmail)
  assert.equal(GMAIL_IMAP_MANIFEST.serverKey, 'gmail-imap')
  assert.equal(
    GMAIL_IMAP_MANIFEST.account ?? GMAIL_IMAP_MANIFEST.accountId ?? GMAIL_IMAP_MANIFEST.ref ?? 'personal',
    'personal',
    'manifest names the personal account',
  )

  assert.ok(Array.isArray(WATCH_VETTED_READ_ONLY_TOOL_NAMES), 'WATCH_VETTED_READ_ONLY_TOOL_NAMES is an array')
  assert.deepEqual(
    sorted(WATCH_VETTED_READ_ONLY_TOOL_NAMES),
    sorted(GMAIL_PUBLIC_TOOLS),
    'vetted public allowlist is exactly the Gmail read-only public names',
  )
  assert.deepEqual(
    sorted(manifestPublicNames(GMAIL_IMAP_MANIFEST)),
    sorted(GMAIL_PUBLIC_TOOLS),
    'manifest declares exactly the vetted Gmail read-only public names',
  )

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

test('sources: sourceHealth requires every vetted manifest tool and fails closed for absent or unclassified sources', async () => {
  const { sourceHealth } = sources
  const all = [...GMAIL_PUBLIC_TOOLS]

  assert.equal(await sourceHealth('gmail:personal'), WATCH_SOURCE_HEALTH.available, 'no options defaults to available')
  assert.equal(await sourceHealth('gmail:personal', {}), WATCH_SOURCE_HEALTH.available, 'no toolNames defaults to available')
  assert.equal(await sourceHealth('gmail:personal', { toolNames: all }), WATCH_SOURCE_HEALTH.available, 'all manifest tools present')
  assert.equal(
    await sourceHealth('gmail:personal', { toolNames: [...all].reverse() }),
    WATCH_SOURCE_HEALTH.available,
    'toolNames order does not matter',
  )

  for (const missing of GMAIL_PUBLIC_TOOLS) {
    const present = all.filter((name) => name !== missing)
    assert.equal(
      await sourceHealth('gmail:personal', { toolNames: present }),
      WATCH_SOURCE_HEALTH.missing,
      'missing manifest tool ' + missing + ' makes the source missing',
    )
  }
  assert.equal(await sourceHealth('gmail:personal', { toolNames: [] }), WATCH_SOURCE_HEALTH.missing, 'empty toolNames is missing')
  assert.equal(
    await sourceHealth('gmail:personal', { toolNames: ['mcp__gmail-imap__unknown_tool'] }),
    WATCH_SOURCE_HEALTH.missing,
    'unlisted tools do not replace a missing manifest tool',
  )
  assert.equal(
    await sourceHealth('gmail:personal', { toolNames: [...all, 'mcp__gmail-imap__send_email'] }),
    WATCH_SOURCE_HEALTH.available,
    'extra unlisted tools do not make a complete source unavailable; the root still hides them',
  )

  for (const id of ['slack:workspace', 'calendar:primary']) {
    assert.equal(await sourceHealth(id), WATCH_SOURCE_HEALTH.unavailable, id + ' is unavailable in the current profile')
    assert.equal(
      await sourceHealth(id, { toolNames: [] }),
      WATCH_SOURCE_HEALTH.unavailable,
      id + ' remains unavailable with toolNames',
    )
  }
  for (const id of ['gmail:other', 'gmail:unknown-account', 'unknown:source']) {
    assert.notEqual(
      await sourceHealth(id),
      WATCH_SOURCE_HEALTH.available,
      id + ' has no manifest and must not be available',
    )
  }
})

test('sources: listWatchSources lists only the connected Gmail source and never invents Slack or calendar sources', async () => {
  const { listWatchSources } = sources
  const listed = await listWatchSources()
  assert.ok(Array.isArray(listed), 'listWatchSources returns an array')
  const ids = listed.map((entry) => entry.id)
  assert.deepEqual(sorted(ids), ['gmail:personal'], 'only the configured Gmail manifest source is listed')
  const gmail = listed.find((entry) => entry.id === 'gmail:personal')
  assert.equal(gmail.kind, WATCH_SOURCE_KINDS.gmail)
  assert.equal(gmail.health, WATCH_SOURCE_HEALTH.available)
  assert.equal(ids.includes('slack:workspace'), false, 'Slack source is not invented')
  assert.equal(ids.includes('calendar:primary'), false, 'calendar source is not invented')

  const withTools = await listWatchSources({ toolNames: [...GMAIL_PUBLIC_TOOLS] })
  assert.equal(withTools.find((entry) => entry.id === 'gmail:personal')?.health, WATCH_SOURCE_HEALTH.available)
  const missingOne = await listWatchSources({ toolNames: GMAIL_PUBLIC_TOOLS.slice(1) })
  assert.equal(missingOne.find((entry) => entry.id === 'gmail:personal')?.health, WATCH_SOURCE_HEALTH.missing)
})

test('sources: validateFinishResultSources accepts found, none and unavailable results whose sources are selected and healthy', async () => {
  const { validateFinishResultSources } = sources
  const selected = [GMAIL_AVAILABLE]
  const found = await validateFinishResultSources({ status: 'found', reply: { ...FOUND_REPLY } }, selected)
  assert.equal(found.ok, true, 'found from selected available source: ' + json(found))

  const none = await validateFinishResultSources({ status: 'none', coverage: ['gmail:personal'] }, selected)
  assert.equal(none.ok, true, 'none covering the selected source: ' + json(none))

  const twoNone = await validateFinishResultSources(
    { status: 'none', coverage: ['gmail:work', 'gmail:personal'] },
    [WORK_AVAILABLE, GMAIL_AVAILABLE],
    withWorkManifest(),
  )
  assert.equal(twoNone.ok, true, 'none covering every selected source: ' + json(twoNone))

  const unavailable = await validateFinishResultSources(
    { status: 'unavailable', unavailable: ['gmail:personal'], reason: 'tool unavailable or search incomplete' },
    selected,
  )
  assert.equal(unavailable.ok, true, 'unavailable listing a selected source: ' + json(unavailable))
})

test('sources: validateFinishResultSources refuses found replies and unavailable lists outside the selected sources', async () => {
  const { validateFinishResultSources } = sources
  const selected = [GMAIL_AVAILABLE, WORK_AVAILABLE]
  const manifests = withWorkManifest()

  const foundOutside = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'slack:workspace' } },
    selected,
    manifests,
  )
  assertRefusal(foundOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found outside selected')

  const foundUnknown = await validateFinishResultSources(
    { status: 'found', reply: { ...FOUND_REPLY, source: 'gmail:other' } },
    selected,
    manifests,
  )
  assertRefusal(foundUnknown, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found for unselected account')

  const unavailableOutside = await validateFinishResultSources(
    { status: 'unavailable', unavailable: ['slack:workspace'], reason: 'search incomplete' },
    selected,
    manifests,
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
  assertRefusal(empty, WATCH_FINISH_REFUSAL.coverageIncomplete, 'none with empty coverage')

  const outside = await validateFinishResultSources(
    { status: 'none', coverage: ['gmail:personal', 'gmail:work', 'slack:workspace'] },
    selected,
    manifests,
  )
  assertRefusal(outside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'none including an unselected source')

  const onlyOutside = await validateFinishResultSources({ status: 'none', coverage: ['slack:workspace'] }, selected, manifests)
  assertRefusal(onlyOutside, WATCH_FINISH_REFUSAL.sourceNotSelected, 'none covering none of the selected sources')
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
      { status: 'found', reply: { ...FOUND_REPLY, source: 'gmail:personal' } },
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
