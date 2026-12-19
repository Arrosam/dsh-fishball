// B3 re-audit: independent offline verification of the pinned Gmail manifest contract.
// The schema digests are an offline-pinned oracle; no credentials or network are used.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { GMAIL_IMAP_MANIFEST, GMAIL_IMAP_SOURCE } from '../src/watch/sources/gmail-imap.js'
import { mcpPublicToolName, readOnlyArgumentViolation } from '../src/watch/sources/manifest.js'

const SERVER_KEY = 'gmail-imap'
const ACCOUNT = 'personal'
const VETTED_RAW_READ_TOOLS = Object.freeze([
  'list_available_accounts',
  'list_email_tags',
  'list_emails_metadata',
  'get_emails_content',
  'list_mailboxes',
  'list_allowed_recipients',
  'list_allowed_senders',
  'get_attachment_content',
])
const ACCOUNT_SCOPED_RAW = Object.freeze([
  'list_email_tags',
  'list_emails_metadata',
  'get_emails_content',
  'list_mailboxes',
  'get_attachment_content',
])

test('B3 Gmail manifest: pinned raw-name set, derived public names and 64-hex sha256 digests match the vetted read-only contract', () => {
  assert.equal(GMAIL_IMAP_MANIFEST.id, 'gmail:personal')
  assert.equal(GMAIL_IMAP_MANIFEST.kind, 'gmail')
  assert.equal(GMAIL_IMAP_MANIFEST.serverKey, SERVER_KEY)
  assert.equal(GMAIL_IMAP_MANIFEST.account, ACCOUNT)
  assert.equal(GMAIL_IMAP_SOURCE.id, 'gmail:personal')
  assert.equal(GMAIL_IMAP_SOURCE.account, ACCOUNT)
  assert.ok(Array.isArray(GMAIL_IMAP_MANIFEST.tools), 'manifest exposes tools')
  const rawNames = GMAIL_IMAP_MANIFEST.tools.map((tool) => tool.rawName)
  assert.equal(new Set(rawNames).size, rawNames.length, 'raw names are unique')
  assert.deepEqual([...rawNames].sort(), [...VETTED_RAW_READ_TOOLS].sort(), 'pinned raw-name set is exactly the vetted read-only list')
  for (const tool of GMAIL_IMAP_MANIFEST.tools) {
    assert.ok(VETTED_RAW_READ_TOOLS.includes(tool.rawName), 'tool is on the vetted allowlist: ' + tool.rawName)
    assert.equal(tool.readOnly, true, 'tool is read-only: ' + tool.rawName)
    assert.equal(tool.publicName, mcpPublicToolName(SERVER_KEY, tool.rawName), 'publicName derives from mcpPublicToolName: ' + tool.rawName)
    assert.equal(tool.publicName, 'mcp__' + SERVER_KEY + '__' + tool.rawName, 'short vetted names use the direct server-qualified public name: ' + tool.rawName)
    assert.equal(typeof tool.schemaDigest, 'string', 'schemaDigest is a string: ' + tool.rawName)
    assert.match(tool.schemaDigest, /^[a-f0-9]{64}$/, 'schemaDigest is a 64-hex lowercase sha256: ' + tool.rawName)
  }
})

test('B3 Gmail manifest: account-scoped tools require account_name personal and get_emails_content guards mark_as_read false', () => {
  for (const tool of GMAIL_IMAP_MANIFEST.tools) {
    if (ACCOUNT_SCOPED_RAW.includes(tool.rawName)) {
      assert.equal(tool.requiredArguments?.account_name, ACCOUNT, 'account-scoped tool requires personal: ' + tool.rawName)
      assert.equal(readOnlyArgumentViolation(tool, {}), 'account_name', 'missing account_name refused: ' + tool.rawName)
      assert.equal(readOnlyArgumentViolation(tool, { account_name: 'work' }), 'account_name', 'other account refused: ' + tool.rawName)
      assert.equal(readOnlyArgumentViolation(tool, { account_name: ACCOUNT }), undefined, 'personal account allowed: ' + tool.rawName)
    } else {
      assert.equal(tool.requiredArguments?.account_name, undefined, 'non-account-scoped tool does not require account_name: ' + tool.rawName)
      assert.equal(readOnlyArgumentViolation(tool, {}), undefined, 'non-account-scoped tool allows empty arguments: ' + tool.rawName)
    }
  }
  const content = GMAIL_IMAP_MANIFEST.tools.find((tool) => tool.rawName === 'get_emails_content')
  assert.ok(content, 'get_emails_content is present')
  assert.deepEqual(content.guardedArguments, { mark_as_read: false }, 'mark_as_read is guarded to false')
  assert.equal(readOnlyArgumentViolation(content, { account_name: ACCOUNT, mark_as_read: true }), 'mark_as_read', 'mark_as_read true is refused')
  assert.equal(readOnlyArgumentViolation(content, { account_name: ACCOUNT, mark_as_read: false }), undefined, 'mark_as_read false is allowed')
  assert.equal(readOnlyArgumentViolation(content, { account_name: ACCOUNT }), undefined, 'omitted mark_as_read is allowed')
})

test('B3 Gmail manifest: offline-pinned oracle note records that real mcp-email-server 1.17.0 schema digests still need later isolated live-profile verification', () => {
  const note = readFileSync(path.join(import.meta.dirname, 'watch-reaudit-b3-gmail-oracle.note.md'), 'utf8')
  assert.match(note, /offline-pinned/i, 'note marks the digest oracle as offline-pinned')
  assert.match(note, /mcp-email-server 1\.17\.0/i, 'note names the pinned connector version')
  assert.match(note, /live-profile/i, 'note states the later isolated live-profile verification requirement')
  assert.match(note, /no (real )?credentials/i, 'note states no credentials were used')
  assert.match(note, /no network/i, 'note states no network was used')
})
