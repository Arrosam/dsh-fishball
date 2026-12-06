// The shipped poll examples (examples/poll-email.sh, poll-holiday.sh) run with fixture readers and instants.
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
const MAIL = Object.freeze({ from: 'alerts@example.test', subject: 'Build ready: [smoke] & review', readerFailure: '65', cursor: "--mailbox checkpoint [42] & 'token'" })
const HOLIDAY = Object.freeze({ zone: 'Pacific/Auckland', date: '12-25' })

function runExample(path, args, options = {}) {
  const result = spawnSync('/bin/bash', [path, ...args], { encoding: 'utf8', timeout: EXAMPLES.deadlineMs, ...options })
  assert.ok(!result.error && result.signal === null, String(result.error))
  return result
}
function assertMatch(result, matched, name) {
  assert.equal(result.status, 0, name + ': ' + result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { matched }, name)
}
const unread = (...messages) => JSON.stringify({ messages })
const message = (patch = {}) => ({ from: MAIL.from, subject: MAIL.subject, ...patch })

/** A fake mail reader: no argument answers the unread snapshot, `cursor` the cursor, `after <cursor>` the arrivals. */
function fakeMailbox(t, existing = unread()) {
  const cwd = mkdtempSync(join(tmpdir(), 'poll-example-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const [reader, log] = [join(cwd, 'fake mailbox reader'), join(cwd, 'reader calls')]
  writeFileSync(log, '')
  writeFileSync(reader, [
    '#!/bin/sh', 'printf "%s:%s\n" "$#" "$1" >> "$FAKE_LOG"', 'case "$#:$1" in', '  0:) printf "%s\n" "$FAKE_UNREAD" ;;',
    '  1:cursor) printf "%s\n" "$FAKE_CURSOR" ;;', '  2:after) [ "$2" = "$FAKE_CURSOR" ] || exit 64; printf "%s\n" "$FAKE_ARRIVALS" ;;',
    '  *) exit 64 ;;', 'esac', 'exit "$FAKE_EXIT"', '',
  ].join('\n'), { mode: 0o700 })
  const options = ({ unread = existing, arrivals = '', exit = '0' } = {}) => ({ cwd, env: { ...process.env, FAKE_UNREAD: unread, FAKE_ARRIVALS: arrivals, FAKE_CURSOR: MAIL.cursor, FAKE_EXIT: exit, FAKE_LOG: log } })
  const poll = (args, fixture) => runExample(EXAMPLES.email, [reader, MAIL.from, MAIL.subject, ...args], options(fixture))
  return {
    unread: (payload, exit) => poll([], { unread: payload, exit }),
    after: (cursor, arrivals, exit) => poll([cursor], { arrivals, exit }),
    calls: () => readFileSync(log, 'utf8').trimEnd().split('\n'),
    capture: () => runExample(reader, ['cursor'], options()).stdout.trimEnd(),
  }
}

test('mail example: both fields match on the same unread message (sender ASCII case-insensitive, subject exact); a bad read fails', (t) => {
  const { unread: read } = fakeMailbox(t)
  for (const [name, payload, matched] of [
    ['sender and subject on different messages', unread(message({ subject: 'Previous build' }), message({ from: 'other@example.test' })), false],
    ['sender substring', unread(message({ from: 'not-alerts@example.test' })), false],
    ['subject case differs', unread(message({ subject: MAIL.subject.toUpperCase() })), false],
    ['sender ASCII case differs', unread(message({ from: 'other@example.test' }), message({ from: MAIL.from.toUpperCase() })), true],
  ]) assertMatch(read(payload), matched, name)
  for (const [name, payload, exit] of [
    ['reader exits nonzero despite printing a valid match', unread(message()), MAIL.readerFailure],
    ['malformed JSON', '{'],
    ['a malformed row after a valid match', unread(message(), { from: MAIL.from })],
  ]) assert.notEqual(read(payload, exit).status, 0, name)
})

test('strict mail arrival: the captured cursor and only newly delivered messages; empty or unusable cursors fail', (t) => {
  const reader = fakeMailbox(t, unread(message()))
  const cursor = reader.capture()
  assert.equal(cursor, MAIL.cursor)
  // The existing message is visible in unread mode but outside the reader's delta.
  assertMatch(reader.unread(), true, 'unread')
  assertMatch(reader.after(cursor, unread()), false, 'no arrival')
  assertMatch(reader.after(cursor, unread(message({ from: MAIL.from.toUpperCase() }))), true, 'a fresh match')
  assert.deepEqual(reader.calls(), ['1:cursor', '0:', '2:after', '2:after'])
  for (const [name, checkpoint] of [['empty cursor (no unread fallback)', ''], ['cursor the reader rejects', 'unusable checkpoint']]) {
    const result = reader.after(checkpoint, unread(message()))
    assert.ok(result.status !== 0 && result.stdout === '', name)
  }
})

test('annual date example: the supplied local calendar date, no catch-up; fails closed without a valid zone and date', () => {
  // In Auckland (UTC+13 in December) the date starts on the preceding UTC day.
  for (const [name, now, matched] of [
    ['one second before local midnight', '2026-12-24T10:59:59Z', false],
    ['local midnight, still the previous UTC day', '2026-12-24T11:00:00Z', true],
    ['last second of the local date', '2026-12-25T10:59:59Z', true],
    ['local next day, still the same UTC date', '2026-12-25T11:00:00Z', false],
    ['the same local date in another year', '2027-12-24T22:00:00Z', true],
  ]) assertMatch(runExample(EXAMPLES.holiday, [HOLIDAY.zone, HOLIDAY.date, now]), matched, name)
  for (const [name, args] of [['missing date and zone', []], ['invalid IANA time zone', ['Not/A_Zone', HOLIDAY.date]], ['impossible month/day', [HOLIDAY.zone, '02-30']]]) {
    assert.notEqual(runExample(EXAMPLES.holiday, args).status, 0, name)
  }
})
