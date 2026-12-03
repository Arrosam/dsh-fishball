import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const EXAMPLES = Object.freeze({
  email: fileURLToPath(new URL('../examples/poll-email.sh', import.meta.url)),
  holiday: fileURLToPath(new URL('../examples/poll-holiday.sh', import.meta.url)),
  deadlineMs: 5_000,
})
const MAIL = Object.freeze({
  from: 'alerts@example.test',
  subject: 'Build ready: [smoke] & review',
  readerFailure: '65',
})
const HOLIDAY = Object.freeze({ zone: 'Pacific/Auckland', date: '12-25' })

function runExample(path, args, options = {}) {
  const result = spawnSync('/bin/bash', [path, ...args], {
    encoding: 'utf8', timeout: EXAMPLES.deadlineMs, ...options,
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  return result
}

function assertMatch(result, matched) {
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { matched })
}

function fakeMailbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'poll-example-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const reader = join(cwd, 'fake unread reader')
  writeFileSync(reader, [
    '#!/bin/sh',
    '[ "$#" -eq 0 ] || exit 64',
    'printf "%s\n" "$FAKE_UNREAD"',
    'exit "$FAKE_EXIT"',
    '',
  ].join('\n'), { mode: 0o700 })
  return (payload, exit = '0') => runExample(EXAMPLES.email, [reader, MAIL.from, MAIL.subject], {
    cwd,
    env: { ...process.env, FAKE_UNREAD: payload, FAKE_EXIT: exit },
  })
}

const unread = (...messages) => JSON.stringify({ messages })
const message = (patch = {}) => ({ from: MAIL.from, subject: MAIL.subject, ...patch })

test('mail example requires both fields to match on the same unread message', async (t) => {
  const read = fakeMailbox(t)
  const cases = [
    ['empty mailbox', unread(), false],
    ['sender and subject on different messages', unread(
      message({ subject: 'Previous build' }), message({ from: 'other@example.test' }),
    ), false],
    ['sender substring', unread(message({ from: 'not-alerts@example.test' })), false],
    ['subject prefix', unread(message({ subject: MAIL.subject + ' (preview)' })), false],
    ['subject case differs', unread(message({ subject: MAIL.subject.toUpperCase() })), false],
    ['sender ASCII case differs on an already-unread match', unread(
      message({ from: 'other@example.test' }), message({ from: MAIL.from.toUpperCase() }),
    ), true],
  ]
  for (const [name, payload, matched] of cases) {
    await t.test(name, () => assertMatch(read(payload), matched))
  }
})

test('mail example rejects a bad read and can match on the next healthy call', async (t) => {
  const read = fakeMailbox(t)
  const good = unread(message())
  for (const [name, payload, exit] of [
    ['reader exits nonzero despite printing a valid match', good, MAIL.readerFailure],
    ['reader sends malformed JSON', '{'],
    ['reader leaves a malformed row after a valid match', unread(message(), { from: MAIL.from })],
  ]) {
    await t.test(name, () => assert.notEqual(read(payload, exit).status, 0))
  }
  assertMatch(read(good), true)
})

test('annual date example uses the supplied local calendar date and does not catch up', async (t) => {
  // In Auckland (UTC+13 in December), the date starts on the preceding UTC day.
  const cases = [
    ['one second before local midnight', '2026-12-24T10:59:59Z', false],
    ['local midnight, still the previous UTC day', '2026-12-24T11:00:00Z', true],
    ['last second of the local date', '2026-12-25T10:59:59Z', true],
    ['local next day, still the same UTC date', '2026-12-25T11:00:00Z', false],
    ['the same local date in another year', '2027-12-24T22:00:00Z', true],
    ['the same local date in another month', '2027-11-24T22:00:00Z', false],
  ]
  for (const [name, now, matched] of cases) {
    await t.test(name, () => assertMatch(runExample(EXAMPLES.holiday, [HOLIDAY.zone, HOLIDAY.date, now]), matched))
  }
})

test('annual date example fails closed without a valid explicit zone and date', async (t) => {
  for (const [name, args] of [
    ['missing date and zone', []],
    ['invalid IANA time zone', ['Not/A_Zone', HOLIDAY.date]],
    ['impossible month/day', [HOLIDAY.zone, '02-30']],
  ]) {
    await t.test(name, () => assert.notEqual(runExample(EXAMPLES.holiday, args).status, 0))
  }
})
