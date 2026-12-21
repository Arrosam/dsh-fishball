// Watch slice A pure validation table tests: validateWatchInput, validateFinishResult, sourceHealthOf.
// Expected values come from the approved design, shared schemas/constants and the slice A interface summary.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateWatchInput, validateFinishResult, sourceHealthOf } from '../../src/watch/validation.js'
import { clone, FIXTURE_MANIFESTS, fixtureLiveToolDefinitions, makeWatchInput, NOW } from './helpers.mjs'

function thrownBy(fn) {
  let thrown
  try { fn() } catch (error) { thrown = error }
  assert.ok(thrown, 'expected a refusal')
  return thrown
}
function expectRefusal(fn, expected, label = '') {
  const error = thrownBy(fn)
  const suffix = label ? ' (' + label + ')' : ''
  assert.equal(error.code, expected.code, 'code' + suffix + ': ' + (error.message ?? String(error)))
  if (expected.field !== undefined) assert.equal(error.field, expected.field, 'field' + suffix)
  if (expected.hintIncludes !== undefined) {
    const hint = String(error.details?.hint ?? error.hint ?? '')
    assert.ok(hint.includes(expected.hintIncludes), 'hint' + suffix + ' should include ' + expected.hintIncludes + ': ' + hint)
  }
  return error
}
function validInput(overrides) { return makeWatchInput(overrides) }
const LIVE_SOURCES = Object.freeze({
  manifests: FIXTURE_MANIFESTS,
  connectedMcpServerKeys: ['watch-fixture'],
  absentSourceKinds: ['slack', 'calendar'],
  tools: fixtureLiveToolDefinitions(),
})
function validate(input, options = {}) {
  return validateWatchInput(input, {
    now: NOW,
    task: { id: 't_self' },
    doc: { tasks: [{ id: 't_self', kind: 'watching', status: 'watching', title: 'self' }] },
    ...LIVE_SOURCES,
    ...options,
  })
}

test('validateWatchInput normalizes a valid schema:2 Watch and trims instruction fields', () => {
  const input = validInput({
    waitFor: '  Wait for Mia  ',
    replyCriteria: '\tA message from Mia  ',
    lookIn: { sources: ['slack:fixture'], guidance: '  Search by topic  ' },
    stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } },
  })
  const out = validate(input)
  assert.equal(out.schema, 2)
  assert.deepEqual(out.schedule, input.schedule)
  assert.equal(out.waitFor, 'Wait for Mia')
  assert.equal(out.replyCriteria, 'A message from Mia')
  assert.deepEqual(out.lookIn, { sources: ['slack:fixture'], guidance: 'Search by topic' })
  assert.deepEqual(out.stop, { whenReplyReceived: true, notAfter: { date: '2026-12-31' } })
  assert.equal('id' in out || 'lifecycle' in out || 'hostSchedule' in out || 'runs' in out, false, 'normalized output has no coordinator-owned fields')
})

test('validateWatchInput requires schema:2 and rejects a legacy arm or mixed legacy/v2 fields', () => {
  for (const [label, mutate, field] of [
    ['schema 1', (w) => { w.schema = 1 }, 'watch.schema'],
    ['missing schema', (w) => { delete w.schema }, 'watch.schema'],
    ['legacy arm mixed with v2', (w) => { w.hookId = 'wh_old'; w.state = 'armed' }, 'watch.hookId'],
    ['legacy arm only', (w) => { delete w.schema; Object.assign(w, { hookId: 'wh_old', state: 'armed' }) }, 'watch.hookId'],
  ]) {
    const input = validInput(); mutate(input)
    expectRefusal(() => validate(input), { code: 'invalid-input', field }, label)
  }
})

test('validateWatchInput rejects missing, blank, wrong-type and over-limit instruction fields', () => {
  for (const field of ['waitFor', 'replyCriteria']) {
    for (const [label, value] of [['missing', undefined], ['blank', '   '], ['number', 42], ['over 4000 code points', 'a'.repeat(4001)]]) {
      const input = validInput()
      if (value === undefined) delete input[field]; else input[field] = value
      expectRefusal(() => validate(input), { code: 'invalid-input', field: 'watch.' + field }, label + ' ' + field)
    }
    const boundary = validInput({ [field]: 'a'.repeat(4000) })
    assert.equal(validate(boundary)[field].length, 4000, field + ' accepts exactly 4000 code points')
    // 4000 astral code points are 16,000 UTF-8 bytes, so the compiled prompt byte cap rejects them (see below).
    expectRefusal(() => validate(validInput({ [field]: '😀'.repeat(4000) })), { code: 'limit-reached', field: 'watch' }, '4000 emoji exceed prompt bytes for ' + field)
  }
  const missingLookIn = validInput(); delete missingLookIn.lookIn
  expectRefusal(() => validate(missingLookIn), { code: 'invalid-input', field: 'watch.lookIn' }, 'missing lookIn')
  expectRefusal(() => validate(validInput({ lookIn: { sources: ['slack:fixture'], guidance: '   ' } })), { code: 'invalid-input', field: 'watch.lookIn.guidance' }, 'blank guidance')
  expectRefusal(() => validate(validInput({ lookIn: { sources: ['slack:fixture'], guidance: 'g'.repeat(4001) } })), { code: 'invalid-input', field: 'watch.lookIn.guidance' }, 'too long guidance')
  const extra = validInput(); extra.coordinatorOwned = true
  expectRefusal(() => validate(extra), { code: 'invalid-input', field: 'watch.coordinatorOwned' }, 'unknown input key')
})

test('validateWatchInput validates source references and connected read-only availability', () => {
  expectRefusal(() => validate(validInput({ lookIn: { sources: [] } })), { code: 'invalid-input', field: 'watch.lookIn.sources' }, 'empty sources')
  expectRefusal(() => validate(validInput({ lookIn: { sources: ['slack:fixture', 'slack:fixture'] } })), { code: 'invalid-input', field: 'watch.lookIn.sources[1]' }, 'duplicate source')
  for (const [label, ref] of [['missing colon', 'slack'], ['empty ref', 'slack:'], ['empty kind', ':workspace'], ['uppercase kind', 'Slack:fixture'], ['space', 'slack:my inbox']]) {
    expectRefusal(() => validate(validInput({ lookIn: { sources: [ref] } })), { code: 'invalid-input', field: 'watch.lookIn.sources[0]' }, label)
  }
  // Live inventory is required: absent tool registrations fail closed even for the configured profile.
  assert.equal(sourceHealthOf('slack:fixture'), 'unavailable')
  assert.equal(sourceHealthOf('slack:fixture', {
    manifests: FIXTURE_MANIFESTS, connectedMcpServerKeys: ['watch-fixture'], absentSourceKinds: ['slack', 'calendar'], tools: fixtureLiveToolDefinitions(),
  }), 'available')
  assert.equal(sourceHealthOf('slack:fixture', {
    manifests: FIXTURE_MANIFESTS, connectedMcpServerKeys: ['watch-fixture'], absentSourceKinds: ['slack', 'calendar'], tools: fixtureLiveToolDefinitions({ omit: ['get_items_content'] }),
  }), 'missing')
  assert.equal(sourceHealthOf('slack:other', { manifests: FIXTURE_MANIFESTS, absentSourceKinds: [] }), 'missing')
  assert.equal(sourceHealthOf('slack:workspace'), 'unavailable')
  assert.equal(sourceHealthOf('calendar:primary'), 'unavailable')
  assert.equal(sourceHealthOf('unknown:thing'), 'unclassified')
  assert.equal(sourceHealthOf('not-a-source'), 'unclassified')
  for (const ref of ['slack:workspace', 'calendar:primary']) {
    const error = expectRefusal(() => validate(validInput({ lookIn: { sources: [ref] } })), { code: 'watch-source-unavailable', field: 'watch.lookIn.sources[0]' }, ref)
    assert.ok(String(error.details?.hint ?? error.message).length > 0, 'source refusal carries an actionable hint')
  }
  assert.equal(validate(validInput({ lookIn: { sources: ['slack:workspace'] } }), { sourceHealth: (id) => (id === 'slack:workspace' ? 'available' : 'unavailable') }).lookIn.sources[0], 'slack:workspace', 'injected source health can make a source available')
})

test('validateWatchInput enforces the 16 KiB compiled prompt cap including the task note', () => {
  const hugeNote = 'note '.repeat(5000)
  const error = expectRefusal(() => validate(validInput(), { task: { id: 't_self', note: hugeNote } }), { code: 'limit-reached', field: 'note', hintIncludes: '16384' }, 'huge owner note')
  assert.ok(error.details?.hint, 'limit refusal has hint')
  const heavyInstructions = validInput({
    waitFor: '😀'.repeat(4000),
    replyCriteria: '😀'.repeat(4000),
    lookIn: { sources: ['slack:fixture'], guidance: '😀'.repeat(4000) },
  })
  expectRefusal(() => validate(heavyInstructions), { code: 'limit-reached', field: 'watch' }, 'multi-byte instructions exceed byte cap')
  const asciiBoundary = validInput({
    waitFor: 'a'.repeat(4000),
    replyCriteria: 'b'.repeat(4000),
    lookIn: { sources: ['slack:fixture'], guidance: 'c'.repeat(4000) },
  })
  assert.equal(validate(asciiBoundary).waitFor.length, 4000, '12,000 ASCII instruction bytes fit with the template under 16 KiB')
})

test('validateWatchInput validates schedule cadence, window and IANA timezone', () => {
  for (const everyMinutes of [15, 30, 60, 120, 180, 240, 360, 720]) {
    const start = '09:00', end = '21:00'
    const diff = 12 * 60
    if (diff % everyMinutes !== 0) continue
    const out = validate(validInput({ schedule: { frequency: { everyMinutes }, window: { start, end }, timeZone: 'Pacific/Auckland' } }))
    assert.equal(out.schedule.frequency.everyMinutes, everyMinutes)
  }
  for (const [label, schedule, field] of [
    ['unsupported cadence 45', { frequency: { everyMinutes: 45 }, window: { start: '09:00', end: '10:00' }, timeZone: 'UTC' }, 'watch.schedule.frequency.everyMinutes'],
    ['cadence zero', { frequency: { everyMinutes: 0 }, window: { start: '09:00', end: '10:00' }, timeZone: 'UTC' }, 'watch.schedule.frequency.everyMinutes'],
    ['non-whole start hour', { frequency: { everyMinutes: 60 }, window: { start: '09:30', end: '10:00' }, timeZone: 'UTC' }, 'watch.schedule.window.start'],
    ['malformed start', { frequency: { everyMinutes: 60 }, window: { start: '9:00', end: '10:00' }, timeZone: 'UTC' }, 'watch.schedule.window.start'],
    ['24:00 end', { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '24:00' }, timeZone: 'UTC' }, 'watch.schedule.window.end'],
    ['start equals end', { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '09:00' }, timeZone: 'UTC' }, 'watch.schedule.window'],
    ['end before start', { frequency: { everyMinutes: 60 }, window: { start: '21:00', end: '09:00' }, timeZone: 'UTC' }, 'watch.schedule.window'],
    ['non-whole-hour window with hourly cadence', { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '10:30' }, timeZone: 'UTC' }, 'watch.schedule.window.end'],
    ['window not divisible by cadence', { frequency: { everyMinutes: 120 }, window: { start: '09:00', end: '10:00' }, timeZone: 'UTC' }, 'watch.schedule.frequency'],
    ['invalid timezone', { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '10:00' }, timeZone: 'Mars/Olympus' }, 'watch.schedule.timeZone'],
    ['blank timezone', { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '10:00' }, timeZone: '   ' }, 'watch.schedule.timeZone'],
  ]) {
    expectRefusal(() => validate(validInput({ schedule })), { code: 'invalid-input', field }, label)
  }
  const utc = validate(validInput({ schedule: { frequency: { everyMinutes: 720 }, window: { start: '00:00', end: '12:00' }, timeZone: 'UTC' } }))
  assert.equal(utc.schedule.timeZone, 'UTC', 'timezone stored as given')
})

test('validateWatchInput stop rules: at least one, whenTaskClosed constraints, inclusive notAfter', () => {
  expectRefusal(() => validate(validInput({ stop: {} })), { code: 'invalid-input', field: 'watch.stop' }, 'no stop condition')
  expectRefusal(() => validate(validInput({ stop: { whenReplyReceived: false } })), { code: 'invalid-input', field: 'watch.stop.whenReplyReceived' }, 'false whenReplyReceived')
  expectRefusal(() => validate(validInput({ stop: { whenReplyReceived: true, unknown: true } })), { code: 'invalid-input', field: 'watch.stop.unknown' }, 'unknown stop key')
  const doc = { tasks: [
    { id: 't_self', kind: 'watching', status: 'watching', title: 'self' },
    { id: 't_work', kind: 'work', status: 'in_progress', title: 'work' },
    { id: 't_done', kind: 'work', status: 'done', title: 'done' },
    { id: 't_dropped', kind: 'work', status: 'dropped', title: 'dropped' },
    { id: 't_watch', kind: 'watching', status: 'watching', title: 'other watch' },
  ] }
  const base = { now: NOW, task: { id: 't_self' }, doc, ...LIVE_SOURCES }
  for (const [label, whenTaskClosed, mode] of [
    ['self', 't_self', 'create'],
    ['missing task', 't_missing', 'create'],
    ['other watching task', 't_watch', 'create'],
    ['closed task on create', 't_done', 'create'],
    ['dropped task on edit', 't_dropped', 'edit'],
    ['closed task with another condition on convert', 't_done', 'convert'],
  ]) {
    const input = validInput({ stop: { whenTaskClosed, ...(mode === 'convert' ? { whenReplyReceived: true } : {}) } })
    expectRefusal(() => validateWatchInput(input, { ...base, mode }), { code: 'invalid-input', field: 'watch.stop.whenTaskClosed' }, label)
  }
  const convertOnly = validateWatchInput(validInput({ stop: { whenTaskClosed: 't_done' } }), { ...base, mode: 'convert' })
  assert.deepEqual(convertOnly.stop, { whenTaskClosed: 't_done' }, 'closed task allowed when it is the only condition being set on conversion')
  const workOpen = validateWatchInput(validInput({ stop: { whenTaskClosed: 't_work' } }), base)
  assert.deepEqual(workOpen.stop, { whenTaskClosed: 't_work' })

  for (const [label, date, now] of [
    ['malformed date', '2026-13-01', NOW],
    ['impossible day', '2026-02-30', NOW],
    ['not a calendar date', '2026-12-31T00:00:00Z', NOW],
    ['yesterday in Auckland', '2026-12-23', NOW],
    ['yesterday in Auckland at local midnight boundary', '2026-12-23', Date.parse('2026-12-23T12:00:00Z')],
  ]) {
    expectRefusal(() => validate(validInput({ stop: { notAfter: { date } } }), { now }), { code: 'invalid-input', field: 'watch.stop.notAfter.date' }, label)
  }
  const today = validate(validInput({ stop: { notAfter: { date: '2026-12-24' } } }), { now: NOW })
  assert.deepEqual(today.stop, { notAfter: { date: '2026-12-24' } }, 'checks on the notAfter local date are allowed (inclusive)')
  const laToday = validate(validInput({
    schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: 'America/Los_Angeles' },
    stop: { notAfter: { date: '2026-12-23' } },
  }), { now: Date.parse('2026-12-24T00:30:00Z') })
  assert.deepEqual(laToday.stop, { notAfter: { date: '2026-12-23' } }, 'today is evaluated in the Watch timezone (UTC-8 at 00:30Z on Dec 24)')
  expectRefusal(() => validate(validInput({ stop: { notAfter: { date: '2026-12-22' } } }), { now: Date.parse('2026-12-24T00:30:00Z'), task: { id: 't_self' }, doc: { tasks: [{ id: 't_self', kind: 'watching', status: 'watching' }] }, ...LIVE_SOURCES }), { code: 'invalid-input', field: 'watch.stop.notAfter.date' }, 'LA day before yesterday')
})

test('validateWatchInput honours fieldPrefix and accepts edit/convert modes', () => {
  const input = validInput(); input.waitFor = ''
  expectRefusal(() => validate(input, { fieldPrefix: 'item', mode: 'edit', watchId: 'w_abc' }), { code: 'invalid-input', field: 'item.waitFor' }, 'custom field prefix')
  const edit = validate(validInput(), { mode: 'edit', watchId: 'w_abc', task: { id: 't_self' }, doc: { tasks: [{ id: 't_self', kind: 'watching', status: 'watching' }] } })
  assert.equal(edit.schema, 2)
  const convert = validate(validInput({ stop: { whenTaskClosed: 't_done' } }), { mode: 'convert', watchId: 'w_abc', task: { id: 't_self' }, doc: { tasks: [{ id: 't_self', kind: 'watching', status: 'watching' }, { id: 't_done', kind: 'work', status: 'done' }] } })
  assert.deepEqual(convert.stop, { whenTaskClosed: 't_done' })
})

test('validateFinishResult normalizes found/none/unavailable and ignores spoofed identity arguments', () => {
  const found = validateFinishResult({
    status: 'found',
    coverage: ['slack:fixture'],
    watchId: 'w_spoof', runId: 'wr_spoof', scheduleId: 'schedule-spoof', occurrenceAt: '1999-01-01T00:00:00.000Z',
    reply: {
      source: 'slack:fixture', conversation: '  Re: venue  ', sender: ' Mia <mia@example.com> ',
      receivedAt: '2026-12-24T08:12:00Z', excerpt: '  Available  ', evidence: ' message-id:<abc> ',
      messageId: 'also-ignored', sessionId: 'ignored-session',
    },
  }, { selectedSources: ['slack:fixture'] })
  assert.deepEqual(found, {
    status: 'found',
    reply: {
      source: 'slack:fixture', conversation: 'Re: venue', sender: 'Mia <mia@example.com>',
      receivedAt: '2026-12-24T08:12:00Z', excerpt: 'Available', evidence: 'message-id:<abc>',
    },
    coverage: ['slack:fixture'],
  })
  const withoutReceivedAt = validateFinishResult({ status: 'found', coverage: ['slack:fixture'], reply: { ...found.reply, receivedAt: undefined } }, { selectedSources: ['slack:fixture'] })
  assert.equal('receivedAt' in withoutReceivedAt.reply, false, 'receivedAt is optional')
  assert.equal(validateFinishResult({ status: 'none', coverage: ['slack:fixture', 'slack:second'] }, { selectedSources: ['slack:fixture', 'slack:second'] }).status, 'none')
  assert.equal(validateFinishResult({ status: 'unavailable', unavailable: ['slack:fixture'], reason: 'tool unavailable' }, { selectedSources: ['slack:fixture'] }).status, 'unavailable')
})

test('validateFinishResult rejects malformed results, missing coverage and sources outside selected', () => {
  const opts = { selectedSources: ['slack:fixture', 'slack:second'] }
  const baseFound = { status: 'found', coverage: ['slack:fixture', 'slack:second'], reply: { source: 'slack:fixture', conversation: 'Re: venue', sender: 'Mia', receivedAt: '2026-12-24T08:12:00Z', excerpt: 'Hello', evidence: 'message-id:<abc>' } }
  for (const [label, result, expected] of [
    ['unknown status', { status: 'maybe' }, { code: 'invalid', field: 'result.status' }],
    ['missing result', undefined, { code: 'invalid' }],
    ['non-selected reply source', { ...baseFound, reply: { ...baseFound.reply, source: 'slack:workspace' } }, { code: 'source-not-selected', field: 'result.reply.source' }],
    ['blank sender', { ...baseFound, reply: { ...baseFound.reply, sender: '   ' } }, { code: 'invalid', field: 'result.reply.sender' }],
    ['blank conversation', { ...baseFound, reply: { ...baseFound.reply, conversation: '' } }, { code: 'invalid', field: 'result.reply.conversation' }],
    ['blank evidence', { ...baseFound, reply: { ...baseFound.reply, evidence: ' ' } }, { code: 'invalid', field: 'result.reply.evidence' }],
    ['excerpt over 1000 code points', { ...baseFound, reply: { ...baseFound.reply, excerpt: 'x'.repeat(1001) } }, { code: 'invalid', field: 'result.reply.excerpt' }],
    ['none with empty coverage', { status: 'none', coverage: [] }, { code: 'invalid' }],
    ['none coverage omits selected source', { status: 'none', coverage: ['slack:fixture'] }, { code: 'coverage-incomplete', field: 'result.coverage' }],
    ['none coverage includes unselected source', { status: 'none', coverage: ['slack:fixture', 'slack:second', 'slack:workspace'] }, { code: 'source-not-selected', field: 'result.coverage' }],
    ['none duplicate coverage', { status: 'none', coverage: ['slack:fixture', 'slack:fixture', 'slack:second'] }, { code: 'invalid', field: 'result.coverage' }],
    ['unavailable source not selected', { status: 'unavailable', unavailable: ['slack:workspace'], reason: 'tool down' }, { code: 'source-not-selected', field: 'result.unavailable' }],
    ['unavailable blank reason', { status: 'unavailable', unavailable: ['slack:fixture'], reason: '   ' }, { code: 'invalid', field: 'result.reason' }],
    ['unavailable empty list', { status: 'unavailable', unavailable: [], reason: 'tool down' }, { code: 'invalid', field: 'result.unavailable' }],
    ['found with bogus source ref', { ...baseFound, reply: { ...baseFound.reply, source: 'slack' } }, { code: 'invalid', field: 'result.reply.source' }],
    ['found with missing coverage', { status: 'found', reply: baseFound.reply }, { code: 'coverage-incomplete', field: 'result.coverage' }],
    ['found coverage omits a selected source', { ...baseFound, coverage: ['slack:fixture'] }, { code: 'coverage-incomplete', field: 'result.coverage' }],
    ['found coverage includes unselected source', { ...baseFound, coverage: ['slack:fixture', 'slack:second', 'slack:workspace'] }, { code: 'source-not-selected', field: 'result.coverage' }],
  ]) {
    expectRefusal(() => validateFinishResult(clone(result), opts), expected, label)
  }
  const maxExcerpt = '😀'.repeat(1000)
  assert.equal(validateFinishResult({ ...baseFound, reply: { ...baseFound.reply, excerpt: maxExcerpt } }, opts).reply.excerpt, maxExcerpt, '1000 astral code points are allowed')
})
