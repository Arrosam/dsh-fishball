import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  cursor: "--mailbox checkpoint [42] & 'token'",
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

function fakeMailbox(t, existing = unread()) {
  const cwd = mkdtempSync(join(tmpdir(), 'poll-example-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const reader = join(cwd, 'fake mailbox reader')
  const log = join(cwd, 'reader calls')
  writeFileSync(log, '')
  writeFileSync(reader, [
    '#!/bin/sh',
    'printf "%s:%s\n" "$#" "$1" >> "$FAKE_LOG"',
    'case "$#:$1" in',
    '  0:) printf "%s\n" "$FAKE_UNREAD" ;;',
    '  1:cursor) printf "%s\n" "$FAKE_CURSOR" ;;',
    '  2:after)',
    '    [ "$2" = "$FAKE_CURSOR" ] || exit 64',
    '    printf "%s\n" "$FAKE_ARRIVALS" ;;',
    '  *) exit 64 ;;',
    'esac',
    'exit "$FAKE_EXIT"',
    '',
  ].join('\n'), { mode: 0o700 })
  const options = ({ unread = existing, arrivals = '', exit = '0' } = {}) => ({
    cwd,
    env: { ...process.env, FAKE_UNREAD: unread, FAKE_ARRIVALS: arrivals, FAKE_CURSOR: MAIL.cursor, FAKE_EXIT: exit, FAKE_LOG: log },
  })
  const poll = (args, fixture) => runExample(EXAMPLES.email, [reader, MAIL.from, MAIL.subject, ...args], options(fixture))
  return {
    unread: (payload, exit) => poll([], { unread: payload, exit }),
    after: (cursor, arrivals, exit) => poll([cursor], { arrivals, exit }),
    calls: () => readFileSync(log, 'utf8').trimEnd().split('\n'),
    capture: () => {
      const baseline = runExample(reader, ['cursor'], options())
      assert.equal(baseline.status, 0, baseline.stderr)
      return baseline.stdout.trimEnd()
    },
  }
}

const unread = (...messages) => JSON.stringify({ messages })
const message = (patch = {}) => ({ from: MAIL.from, subject: MAIL.subject, ...patch })

test('mail example requires both fields to match on the same unread message', async (t) => {
  const { unread: read } = fakeMailbox(t)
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
  const { unread: read } = fakeMailbox(t)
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

test('strict mail arrival uses the captured cursor and only newly delivered messages', (t) => {
  const oldUnread = unread(message())
  const reader = fakeMailbox(t, oldUnread)
  const cursor = reader.capture()
  assert.equal(cursor, MAIL.cursor)
  // The exact same existing message is visible in unread mode, but is outside the reader's delta.
  assertMatch(reader.unread(), true)
  assertMatch(reader.after(cursor, unread()), false)
  assertMatch(reader.after(cursor, unread(
    message({ from: 'not-' + MAIL.from }),
    message({ from: 'other@example.test' }),
    message({ subject: MAIL.subject.toUpperCase() }),
    message({ subject: MAIL.subject + ' (preview)' }),
  )), false)
  // This fresh match is not in the fake's unread snapshot; sender case does not prevent delivery.
  assertMatch(reader.after(cursor, unread(message({ from: MAIL.from.toUpperCase() }))), true)
  assert.deepEqual(reader.calls(), ['1:cursor', '0:', '2:after', '2:after', '2:after'])
})

test('strict mail arrival refuses empty or unusable cursors and incomplete reads', async (t) => {
  const good = unread(message())
  const reader = fakeMailbox(t, good)
  const cursor = reader.capture()
  const cases = [
    ['empty cursor, not a request for unread fallback', '', good],
    ['expired or wrong-mailbox cursor rejected by reader', 'unusable checkpoint', good],
    ['reader exits nonzero after printing a positive delta', cursor, good, MAIL.readerFailure],
    ['reader supplies malformed delta JSON', cursor, '{'],
    ['reader supplies an invalid row after an exact match', cursor, unread(message(), { from: MAIL.from })],
  ]
  for (const [name, checkpoint, payload, exit] of cases) {
    await t.test(name, () => {
      const result = reader.after(checkpoint, payload, exit)
      assert.notEqual(result.status, 0)
      assert.equal(result.stdout, '')
    })
  }
  assertMatch(reader.after(cursor, good), true)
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
