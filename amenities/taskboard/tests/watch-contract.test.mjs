// Black-box contract tests for the WATCH-CONTRACT slice (fishball-taskboard).
// Expectations are derived from the public WATCH-CONTRACT specification only.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  WATCH_SCHEDULE_MESSAGE,
  WatchContractError,
  parseScheduleMessageText,
  parseScheduleMessageEvent,
  readScheduleMessage,
} from '../src/watch/schedule-message.js'
import { WATCH_SCHEDULE_MESSAGE_FIXTURES } from '../src/watch/fixtures.js'
import {
  canonicalOccurrenceAt,
  watchRunIdentity,
  watchPromptMarker,
  parseWatchPromptMarker,
  matchesWatchReceipt,
  WATCH_RUN_IDENTITY,
  WATCH_ID_PATTERN,
} from '../src/watch/identity.js'
import {
  WATCH_DOMAIN,
  WATCH_PRESET,
  WATCH_TOOL,
  WATCH_HOST_PORT,
  WATCH_PROFILE_SOURCES,
  WATCH_SOURCE_HEALTH,
  WATCH_LIMITS,
  WATCH_CADENCES,
  WATCH_ROUTE,
} from '../src/watch/constants.js'
import { WATCH_FINISH_CONTRACT, WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { WATCH_V2_INPUT_SCHEMA, WATCH_FINISH_RESULT_SCHEMA } from '../src/watch/schemas.js'
import * as readModel from '../src/watch/read-model.js'
import { migrateWatchBoard, attachWatchCoordinator } from '../src/watch/coordinator-hook.js'
import { provideWatchHost } from '../src/watch/host-port.js'
import { registerWatchRoutes } from '../src/watch-routes.js'
import * as toolRootPlugin from '../src/watch/tool-root.js'
import * as finishPlugin from '../src/watch/finish-plugin.js'

const FIXTURE_SCHEDULE_ID = 'schedule-21281e85-bbbc-404f-9d01-32f7cc6cbc9a'
const FIXTURE_OCCURRENCE_AT = '2026-12-19T12:51:54.000Z'
const FIXTURE_PROMPT = 'Spike scheduled Watch check. watch_id=w_spike_fast_marker. Return watch_finish with status none.'
const FIXTURE_IDENTITY = Object.freeze({
  scheduleId: FIXTURE_SCHEDULE_ID,
  occurrenceAt: FIXTURE_OCCURRENCE_AT,
  key: JSON.stringify([FIXTURE_SCHEDULE_ID, FIXTURE_OCCURRENCE_AT]),
})
const CADENCES = [15, 30, 60, 120, 180, 240, 360, 720]

function assertWatchError(fn, code, label = '') {
  let thrown
  try {
    fn()
  } catch (error) {
    thrown = error
  }
  const suffix = label ? ' for ' + label : ''
  assert.ok(thrown, 'expected WatchContractError' + suffix)
  assert.ok(thrown instanceof WatchContractError, 'expected WatchContractError' + suffix + ', got ' + String(thrown))
  assert.equal(thrown.code, code, 'unexpected WatchContractError code' + suffix)
}

function sorted(values) {
  return [...values].sort()
}

function assertRequiredSet(actual, expected, label = '') {
  assert.ok(Array.isArray(actual), 'required must be an array' + (label ? ' for ' + label : ''))
  assert.deepEqual(sorted(actual), sorted(expected), 'unexpected required fields' + (label ? ' for ' + label : ''))
}

function assertRequiredIncludes(actual, expected, label = '') {
  assert.ok(Array.isArray(actual), 'required must be an array' + (label ? ' for ' + label : ''))
  for (const value of expected) {
    assert.ok(actual.includes(value), 'required must include ' + value + (label ? ' for ' + label : ''))
  }
}

function fixtureLines(text = WATCH_SCHEDULE_MESSAGE_FIXTURES.text) {
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
}

const baseLines = fixtureLines()

function lineIndexContaining(key) {
  const index = baseLines.findIndex((line) => line.includes(key))
  assert.ok(index >= 0, 'fixture text must contain line key ' + key)
  return index
}

function lineWithFieldValue(key, rawValue) {
  const original = baseLines[lineIndexContaining(key)]
  const keyIndex = original.indexOf(key)
  const prefix = original.slice(0, keyIndex + key.length)
  const afterKey = original.slice(keyIndex + key.length)
  const separatorMatch = afterKey.match(/^(\s*[:=]\s*)/)
  const separator = separatorMatch ? separatorMatch[1] : ': '
  return prefix + separator + rawValue
}

function textWithLineReplaced(key, rawValue) {
  const lines = [...baseLines]
  lines[lineIndexContaining(key)] = lineWithFieldValue(key, rawValue)
  return lines.join('\n')
}

function textWithoutLine(key) {
  return baseLines.filter((line) => !line.includes(key)).join('\n')
}

function assertParsedFixture(result, messageId) {
  assert.deepEqual(result.format, { name: 'dsh-schedule-reminder-text-lines', version: 1 })
  assert.equal(result.scheduleId, FIXTURE_SCHEDULE_ID)
  assert.equal(result.occurrenceAt, FIXTURE_OCCURRENCE_AT)
  assert.equal(result.reminderPrompt, FIXTURE_PROMPT)
  assert.deepEqual(result.identity, FIXTURE_IDENTITY)
  if (messageId !== undefined) assert.equal(result.messageId, messageId)
}

function fixtureInvalidText(name) {
  const queue = [WATCH_SCHEDULE_MESSAGE_FIXTURES]
  const seen = new Set()
  while (queue.length > 0) {
    const value = queue.shift()
    if (!value || typeof value !== 'object' || seen.has(value)) continue
    seen.add(value)
    if (typeof value[name] === 'string') return value[name]
    for (const child of Object.values(value)) queue.push(child)
  }
  return undefined
}

const fixtureEvent = WATCH_SCHEDULE_MESSAGE_FIXTURES.event
const fixtureMessageId = fixtureEvent?.data?.id

function withTextBlocks(event, blocks) {
  let replaced = false
  function visit(value, seen) {
    if (Array.isArray(value)) {
      if (!replaced && value.some((block) => block && typeof block === 'object' && block.type === 'text')) {
        replaced = true
        return blocks
      }
      return value.map((child) => visit(child, seen))
    }
    if (value && typeof value === 'object') {
      if (seen.has(value)) return value
      seen.add(value)
      const copy = Array.isArray(value) ? [] : {}
      for (const key of Object.keys(value)) copy[key] = visit(value[key], seen)
      return copy
    }
    return value
  }
  const result = visit(event, new Set())
  assert.equal(replaced, true, 'fixture event must contain a text block array')
  return result
}

function collectStringsAndKeys(value, output = new Set(), seen = new Set()) {
  if (typeof value === 'string') {
    output.add(value)
    return output
  }
  if (!value || typeof value !== 'object' || seen.has(value)) return output
  seen.add(value)
  for (const [key, child] of Object.entries(value)) {
    output.add(key)
    collectStringsAndKeys(child, output, seen)
  }
  return output
}

function collectStringLists(root) {
  const lists = []
  const seen = new Set()
  function visit(value, isRoot) {
    if (Array.isArray(value)) {
      if (value.every((item) => typeof item === 'string')) lists.push(value)
      return
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    if (!isRoot) {
      const keys = Object.keys(value)
      if (keys.length > 0) lists.push(keys)
    }
    for (const child of Object.values(value)) visit(child, false)
  }
  visit(root, true)
  return lists
}

function findPropertyWithOwner(schema, name, seen = new Set()) {
  if (!schema || typeof schema !== 'object' || seen.has(schema)) return null
  seen.add(schema)
  if (schema.properties && Object.hasOwn(schema.properties, name)) {
    return { node: schema.properties[name], owner: schema }
  }
  const children = Array.isArray(schema) ? schema : Object.values(schema)
  for (const child of children) {
    if (child && typeof child === 'object') {
      const found = findPropertyWithOwner(child, name, seen)
      if (found) return found
    }
  }
  return null
}

function findPropertyNode(schema, name) {
  return findPropertyWithOwner(schema, name)?.node ?? null
}

function assertNonblankStringSchema(schema, label) {
  assert.equal(schema?.type, 'string', label + ' must be a string schema')
  if (typeof schema.pattern === 'string') {
    const pattern = new RegExp(schema.pattern)
    assert.equal(pattern.test('x'), true, label + ' pattern must accept nonblank text')
    assert.equal(pattern.test('   '), false, label + ' pattern must reject blank text')
  } else {
    assert.ok(Number.isInteger(schema.minLength) && schema.minLength >= 1, label + ' must reject blank text')
  }
}

function assertIsoTimestampSchema(schema, label) {
  assert.equal(schema?.type, 'string', label + ' must be a string schema')
  if (typeof schema.pattern === 'string') {
    const pattern = new RegExp(schema.pattern)
    assert.equal(pattern.test('2026-12-19T12:51:54.000Z'), true, label + ' pattern must accept an ISO timestamp')
    assert.equal(pattern.test('not-a-date'), false, label + ' pattern must reject a non-timestamp')
  } else {
    assert.equal(typeof schema.format, 'string', label + ' must constrain ISO timestamps')
    assert.ok(schema.format.length > 0, label + ' format must be named')
  }
}

// 1. Schedule message parser

test('WATCH_SCHEDULE_MESSAGE declares the reminder text-line format contract', () => {
  const constant = WATCH_SCHEDULE_MESSAGE
  const formatName = typeof constant.format === 'string'
    ? constant.format
    : constant.format?.name ?? constant.formatName
  const formatVersion = constant.version ?? constant.format?.version ?? constant.formatVersion
  assert.equal(formatName, 'dsh-schedule-reminder-text-lines')
  assert.equal(formatVersion, 1)
  const sourceKind = constant.sourceKind ?? constant.source?.kind
  assert.equal(sourceKind, 'schedule')
  const messageType = typeof constant.message === 'string'
    ? constant.message
    : constant.messageType ?? constant.message?.type
  assert.equal(messageType, 'user/message')
  assert.equal(constant.header, '[SCHEDULE REMINDER]')
  assert.equal(constant.framing, 'This is a scheduled message from the user')
  const lines = constant.lineKeys ?? constant.lines
  const lineTokens = new Set()
  if (Array.isArray(lines)) {
    for (const line of lines) if (typeof line === 'string') lineTokens.add(line)
  } else if (lines && typeof lines === 'object') {
    for (const [key, value] of Object.entries(lines)) {
      lineTokens.add(key)
      if (typeof value === 'string') lineTokens.add(value)
    }
  }
  for (const key of ['schedule_id_json', 'occurrence_at', 'reminder_prompt_json']) {
    assert.ok(lineTokens.has(key), 'WATCH_SCHEDULE_MESSAGE must declare line key ' + key)
  }
})

test('parseScheduleMessageText parses the valid host fixture into the canonical identity', () => {
  assert.equal(typeof WATCH_SCHEDULE_MESSAGE_FIXTURES.text, 'string')
  assert.ok(WATCH_SCHEDULE_MESSAGE_FIXTURES.event && typeof WATCH_SCHEDULE_MESSAGE_FIXTURES.event === 'object')
  const parsed = parseScheduleMessageText(WATCH_SCHEDULE_MESSAGE_FIXTURES.text)
  assertParsedFixture(parsed)
})

test('parseScheduleMessageText accepts CRLF, absent trailing newline, and one trailing newline', () => {
  const variants = [
    baseLines.join('\n'),
    baseLines.join('\n') + '\n',
    baseLines.join('\r\n'),
    baseLines.join('\r\n') + '\r\n',
  ]
  for (const text of variants) {
    assertParsedFixture(parseScheduleMessageText(text))
  }
})

test('parseScheduleMessageText rejects malformed framing and line lists as invalid-format', () => {
  const header = WATCH_SCHEDULE_MESSAGE.header
  const framing = WATCH_SCHEDULE_MESSAGE.framing
  const headerIndex = baseLines.indexOf(header)
  const framingIndex = baseLines.indexOf(framing)
  assert.ok(headerIndex >= 0, 'fixture must contain the exact header line')
  assert.ok(framingIndex >= 0, 'fixture must contain the exact framing line')

  const batchLines = [...baseLines]
  batchLines[headerIndex] = '[SCHEDULE REMINDER BATCH]'
  const reordered = [...baseLines]
  const occurrenceIndex = lineIndexContaining('occurrence_at')
  const promptIndex = lineIndexContaining('reminder_prompt_json')
  ;[reordered[occurrenceIndex], reordered[promptIndex]] = [reordered[promptIndex], reordered[occurrenceIndex]]
  const duplicateLines = [...baseLines]
  duplicateLines.push(baseLines[occurrenceIndex])

  const cases = [
    ['batch header', batchLines.join('\n')],
    ['missing header', baseLines.filter((_, i) => i !== headerIndex).join('\n')],
    ['missing framing', baseLines.filter((_, i) => i !== framingIndex).join('\n')],
    ['missing reminder prompt line', textWithoutLine('reminder_prompt_json')],
    ['missing occurrence line', textWithoutLine('occurrence_at')],
    ['extra line', [...baseLines, 'unexpected_extra: value'].join('\n')],
    ['duplicate line', duplicateLines.join('\n')],
    ['reordered field lines', reordered.join('\n')],
    ['malformed reminder_prompt_json', textWithLineReplaced('reminder_prompt_json', '{not valid json')],
    ['reminder_prompt_json not a string', textWithLineReplaced('reminder_prompt_json', '123')],
  ]
  for (const [label, text] of cases) {
    assertWatchError(() => parseScheduleMessageText(text), 'schedule-message-invalid-format', label)
  }
})

test('parseScheduleMessageText rejects malformed schedule id and occurrence values as invalid-identity', () => {
  const cases = [
    ['malformed schedule_id_json', textWithLineReplaced('schedule_id_json', '{not valid json')],
    ['blank schedule_id_json string', textWithLineReplaced('schedule_id_json', JSON.stringify('   '))],
    ['non-string schedule_id_json', textWithLineReplaced('schedule_id_json', '123')],
    ['blank occurrence_at', textWithLineReplaced('occurrence_at', '')],
    ['non-ISO occurrence_at', textWithLineReplaced('occurrence_at', 'not-a-timestamp')],
    ['impossible occurrence_at date', textWithLineReplaced('occurrence_at', '2026-02-30T12:51:54.000Z')],
    ['occurrence_at without timezone', textWithLineReplaced('occurrence_at', '2026-12-19T12:51:54.000')],
    ['date-only occurrence_at', textWithLineReplaced('occurrence_at', '2026-12-19')],
  ]
  for (const [label, text] of cases) {
    assertWatchError(() => parseScheduleMessageText(text), 'schedule-message-invalid-identity', label)
  }
})

test('WATCH_SCHEDULE_MESSAGE_FIXTURES invalid texts are rejected by parseScheduleMessageText', () => {
  const expected = [
    ['batch', 'schedule-message-invalid-format'],
    ['missingOccurrence', 'schedule-message-invalid-format'],
    ['malformedScheduleId', 'schedule-message-invalid-identity'],
    ['invalidOccurrence', 'schedule-message-invalid-identity'],
    ['duplicateOccurrence', 'schedule-message-invalid-format'],
    ['extraLine', 'schedule-message-invalid-format'],
  ]
  for (const [name, code] of expected) {
    const text = fixtureInvalidText(name)
    assert.equal(typeof text, 'string', 'fixture must expose invalid text ' + name)
    assertWatchError(() => parseScheduleMessageText(text), code, name)
  }
})

test('parseScheduleMessageEvent parses the fixture event and attaches data.id as messageId', () => {
  assert.ok(fixtureEvent && typeof fixtureEvent === 'object')
  assert.equal(typeof fixtureMessageId, 'string')
  assert.ok(fixtureMessageId.trim().length > 0)
  assertParsedFixture(parseScheduleMessageEvent(fixtureEvent), fixtureMessageId)
})

test('parseScheduleMessageEvent joins only text blocks with newlines and rejects events without text', () => {
  const chunks = [
    baseLines.slice(0, 2).join('\n'),
    baseLines.slice(2, 4).join('\n'),
    baseLines.slice(4).join('\n'),
  ]
  assert.equal(chunks.join('\n'), baseLines.join('\n'))
  const joined = parseScheduleMessageEvent(withTextBlocks(fixtureEvent, [
    { type: 'text', text: chunks[0] },
    { type: 'image', text: 'ignored image text', assetId: 'ignored' },
    { type: 'text', text: chunks[1] },
    { type: 'json', text: 'ignored json text', value: { ignored: true } },
    { type: 'text', text: chunks[2] },
  ]))
  assertParsedFixture(joined, fixtureMessageId)

  assertWatchError(
    () => parseScheduleMessageEvent(withTextBlocks(fixtureEvent, [])),
    'schedule-message-invalid-format',
    'empty blocks',
  )
  assertWatchError(
    () => parseScheduleMessageEvent(withTextBlocks(fixtureEvent, [{ type: 'image', assetId: 'only-image' }])),
    'schedule-message-invalid-format',
    'non-text blocks only',
  )
})

test('parseScheduleMessageEvent rejects invalid event source and identity fields', () => {
  const wrongType = { ...fixtureEvent, type: 'assistant/message' }
  assertWatchError(() => parseScheduleMessageEvent(wrongType), 'schedule-message-invalid-source', 'wrong event type')

  const wrongSourceKind = {
    ...fixtureEvent,
    data: { ...fixtureEvent.data, source: { ...fixtureEvent.data.source, kind: 'manual' } },
  }
  assertWatchError(() => parseScheduleMessageEvent(wrongSourceKind), 'schedule-message-invalid-source', 'wrong source.kind')

  const noSourceKind = {
    ...fixtureEvent,
    data: { ...fixtureEvent.data, source: { ...fixtureEvent.data.source } },
  }
  delete noSourceKind.data.source.kind
  assertWatchError(() => parseScheduleMessageEvent(noSourceKind), 'schedule-message-invalid-source', 'missing source.kind')

  const noSource = { ...fixtureEvent, data: { ...fixtureEvent.data } }
  delete noSource.data.source
  assertWatchError(() => parseScheduleMessageEvent(noSource), 'schedule-message-invalid-source', 'missing source')

  const noId = { ...fixtureEvent, data: { ...fixtureEvent.data } }
  delete noId.data.id
  assertWatchError(() => parseScheduleMessageEvent(noId), 'schedule-message-invalid-identity', 'missing data.id')

  const blankId = { ...fixtureEvent, data: { ...fixtureEvent.data, id: '' } }
  assertWatchError(() => parseScheduleMessageEvent(blankId), 'schedule-message-invalid-identity', 'empty data.id')

  const whitespaceId = { ...fixtureEvent, data: { ...fixtureEvent.data, id: '   ' } }
  assertWatchError(() => parseScheduleMessageEvent(whitespaceId), 'schedule-message-invalid-identity', 'blank data.id')
})

test('readScheduleMessage returns the single schedule message and ignores other events', () => {
  const runtimeContext = {
    type: 'runtime-context',
    data: {
      id: 'runtime-context-id',
      source: { kind: 'schedule' },
      content: [{ type: 'text', text: WATCH_SCHEDULE_MESSAGE_FIXTURES.text }],
    },
  }
  const otherSource = {
    ...fixtureEvent,
    data: { ...fixtureEvent.data, id: 'other-user-message', source: { kind: 'manual' } },
  }
  const otherType = { ...fixtureEvent, type: 'assistant/message' }
  const parsed = readScheduleMessage([runtimeContext, otherSource, otherType, fixtureEvent])
  assertParsedFixture(parsed, fixtureMessageId)
})

test('readScheduleMessage rejects missing and ambiguous schedule messages', () => {
  const runtimeContext = {
    type: 'runtime-context',
    data: { id: 'ctx', source: { kind: 'schedule' }, content: [{ type: 'text', text: WATCH_SCHEDULE_MESSAGE_FIXTURES.text }] },
  }
  const otherMessage = {
    ...fixtureEvent,
    data: { ...fixtureEvent.data, id: 'other', source: { kind: 'manual' } },
  }
  assertWatchError(() => readScheduleMessage([]), 'schedule-message-missing', 'empty events')
  assertWatchError(() => readScheduleMessage([runtimeContext, otherMessage]), 'schedule-message-missing', 'ignored events only')

  const secondSchedule = {
    ...fixtureEvent,
    data: { ...fixtureEvent.data, id: 'second-schedule-message' },
  }
  assertWatchError(
    () => readScheduleMessage([fixtureEvent, secondSchedule]),
    'schedule-message-ambiguous',
    'two schedule messages',
  )
})

// 2. Identity helpers

test('canonicalOccurrenceAt canonicalizes Z and numeric-offset ISO timestamps to UTC milliseconds Z', () => {
  const valid = [
    ['2026-12-19T12:51:54.000Z', '2026-12-19T12:51:54.000Z'],
    ['2026-12-19T12:51:54Z', '2026-12-19T12:51:54.000Z'],
    ['2026-12-19T13:51:54+01:00', '2026-12-19T12:51:54.000Z'],
    ['2026-12-19T07:51:54-05:00', '2026-12-19T12:51:54.000Z'],
    ['2026-12-19T00:51:54+12:00', '2026-12-18T12:51:54.000Z'],
    ['2026-12-19T23:51:54-02:00', '2026-12-20T01:51:54.000Z'],
    ['2026-12-19T12:51:54.123Z', '2026-12-19T12:51:54.123Z'],
    ['2026-12-19T13:51:54.456+01:00', '2026-12-19T12:51:54.456Z'],
  ]
  for (const [input, expected] of valid) {
    assert.equal(canonicalOccurrenceAt(input), expected, 'canonicalOccurrenceAt(' + input + ')')
  }
})

test('canonicalOccurrenceAt rejects non-strings, blanks, missing timezone, date-only, and impossible dates', () => {
  const invalid = [
    null,
    undefined,
    42,
    new Date('2026-12-19T12:51:54.000Z'),
    '',
    '   ',
    'not-a-date',
    '2026-12-19',
    '2026-12-19T12:51:54.000',
    '2026-12-19T12:51:54',
    '2026-13-01T00:00:00.000Z',
    '2026-02-30T12:00:00.000Z',
    '2026-02-29T12:00:00.000Z',
    '2026-12-19T25:00:00.000Z',
  ]
  for (const input of invalid) {
    assertWatchError(
      () => canonicalOccurrenceAt(input),
      'schedule-message-invalid-identity',
      String(input),
    )
  }
})

test('watchRunIdentity returns a frozen canonical identity whose key is the JSON tuple', () => {
  assert.notEqual(WATCH_RUN_IDENTITY, undefined)
  const identity = watchRunIdentity({
    scheduleId: FIXTURE_SCHEDULE_ID,
    occurrenceAt: '2026-12-19T13:51:54+01:00',
  })
  assert.deepEqual(identity, FIXTURE_IDENTITY)
  assert.equal(identity.key, '["' + FIXTURE_SCHEDULE_ID + '","' + FIXTURE_OCCURRENCE_AT + '"]')
  assert.equal(identity.key, JSON.stringify([FIXTURE_SCHEDULE_ID, FIXTURE_OCCURRENCE_AT]))
  assert.equal(Object.isFrozen(identity), true)

  const invalid = [
    [{ scheduleId: '', occurrenceAt: FIXTURE_OCCURRENCE_AT }, 'empty scheduleId'],
    [{ scheduleId: '   ', occurrenceAt: FIXTURE_OCCURRENCE_AT }, 'blank scheduleId'],
    [{ scheduleId: 123, occurrenceAt: FIXTURE_OCCURRENCE_AT }, 'non-string scheduleId'],
    [{ occurrenceAt: FIXTURE_OCCURRENCE_AT }, 'missing scheduleId'],
    [{ scheduleId: FIXTURE_SCHEDULE_ID, occurrenceAt: 'not-a-date' }, 'invalid occurrenceAt'],
    [{ scheduleId: FIXTURE_SCHEDULE_ID }, 'missing occurrenceAt'],
  ]
  for (const [input, label] of invalid) {
    assertWatchError(
      () => watchRunIdentity(input),
      'schedule-message-invalid-identity',
      label,
    )
  }
})

test('watchPromptMarker and WATCH_ID_PATTERN enforce the exact fishball-watch id marker', () => {
  assert.notEqual(WATCH_ID_PATTERN, undefined)
  const idPattern = new RegExp(WATCH_ID_PATTERN)
  const matchesId = (value) => {
    idPattern.lastIndex = 0
    return idPattern.test(value)
  }
  for (const validId of ['w_a', 'w_spike-fast-marker', 'w_ABC-123']) {
    assert.equal(matchesId(validId), true, 'WATCH_ID_PATTERN should match ' + validId)
    assert.equal(watchPromptMarker(validId), '[fishball-watch] watch_id=' + validId)
  }
  for (const invalidId of ['w_', 'w_bad_id', 'watch_abc', 'x_abc', 'w_abc def', ' W_abc']) {
    assert.equal(matchesId(invalidId), false, 'WATCH_ID_PATTERN should reject ' + invalidId)
    assertWatchError(() => watchPromptMarker(invalidId), 'watch-invalid-id', invalidId)
  }
  for (const invalidId of ['', null, undefined, 123]) {
    assertWatchError(() => watchPromptMarker(invalidId), 'watch-invalid-id', String(invalidId))
  }
})

test('parseWatchPromptMarker accepts only an exact marker on the first line', () => {
  const marker = watchPromptMarker('w_spike-fast-marker')
  assert.equal(parseWatchPromptMarker(marker), 'w_spike-fast-marker')
  assert.equal(parseWatchPromptMarker(marker + '\nOwner note after marker'), 'w_spike-fast-marker')
  assert.equal(parseWatchPromptMarker(marker + '\n' + watchPromptMarker('w_second')), 'w_spike-fast-marker')

  const notParsed = [
    ['absent marker', 'Nothing to see here.'],
    ['empty prompt', ''],
    ['marker on later line', 'Instructions first.\n' + marker],
    ['marker in owner note', 'Owner note: a quoted marker follows.\n' + marker],
    ['leading space', ' ' + marker],
    ['trailing space', marker + ' '],
    ['trailing punctuation', marker + '.'],
    ['leading text on first line', 'prefix ' + marker],
    ['missing id', '[fishball-watch] watch_id='],
    ['malformed id', '[fishball-watch] watch_id=w_bad_id'],
    ['wrong prefix', '[fishball_watch] watch_id=w_spike-fast-marker'],
  ]
  for (const [label, prompt] of notParsed) {
    assert.equal(parseWatchPromptMarker(prompt), null, label)
  }
})

test('matchesWatchReceipt matches only the exact target session, message, and canonical occurrence', () => {
  const context = {
    sessionId: 'session-1',
    messageId: 'message-1',
    occurrenceAt: FIXTURE_OCCURRENCE_AT,
  }
  const receipt = {
    targetSessionId: 'session-1',
    messageId: 'message-1',
    scheduledAt: FIXTURE_OCCURRENCE_AT,
    deliveredAt: '2026-12-19T12:51:55.000Z',
    prompt: 'ignored extra receipt fields',
  }
  assert.equal(matchesWatchReceipt(receipt, context), true)
  assert.equal(matchesWatchReceipt({ ...receipt, scheduledAt: '2026-12-19T12:51:54Z' }, context), true)
  assert.equal(
    matchesWatchReceipt(receipt, { ...context, occurrenceAt: '2026-12-19T13:51:54+01:00' }),
    true,
  )

  const falseCases = [
    ['null receipt', null, context],
    ['undefined receipt', undefined, context],
    ['string receipt', 'receipt', context],
    ['array receipt', [], context],
    ['wrong target session', { ...receipt, targetSessionId: 'session-2' }, context],
    ['wrong message id', { ...receipt, messageId: 'message-2' }, context],
    ['different scheduled instant', { ...receipt, scheduledAt: '2026-12-19T12:51:55.000Z' }, context],
    ['missing target session', { ...receipt, targetSessionId: undefined }, context],
    ['blank target session', { ...receipt, targetSessionId: '' }, context],
    ['missing message id', { ...receipt, messageId: undefined }, context],
    ['blank message id', { ...receipt, messageId: '' }, context],
    ['missing scheduledAt', { ...receipt, scheduledAt: undefined }, context],
    ['blank scheduledAt', { ...receipt, scheduledAt: '   ' }, context],
    ['invalid scheduledAt', { ...receipt, scheduledAt: 'not-a-date' }, context],
    ['date-only scheduledAt', { ...receipt, scheduledAt: '2026-12-19' }, context],
    ['wrong context session', receipt, { ...context, sessionId: 'session-2' }],
    ['wrong context message', receipt, { ...context, messageId: 'message-2' }],
    ['blank context occurrence', receipt, { ...context, occurrenceAt: '' }],
    ['invalid context occurrence', receipt, { ...context, occurrenceAt: 'not-a-date' }],
    ['missing context occurrence', receipt, { ...context, occurrenceAt: undefined }],
  ]
  for (const [label, candidateReceipt, candidateContext] of falseCases) {
    assert.equal(matchesWatchReceipt(candidateReceipt, candidateContext), false, label)
  }
})

// 3. Fixed contract constants

test('constants expose the fixed domain, preset, tool, host port, route, limit, and cadence values', () => {
  assert.deepEqual(WATCH_DOMAIN, {
    name: 'fishball_task_scopes_v4',
    schemaVersion: 2,
    previousVersion: 1,
    compatibleVersions: [1],
    legacyModel: 'legacy',
    scheduledModel: 'scheduled',
  })
  assert.equal(WATCH_PRESET, 'fishball-watch')

  assert.equal(WATCH_TOOL.add, 'taskboard_add')
  assert.equal(WATCH_TOOL.update, 'taskboard_update')
  assert.equal(WATCH_TOOL.pause, 'taskboard_watch_pause')
  assert.equal(WATCH_TOOL.resume, 'taskboard_watch_resume')
  assert.equal(WATCH_TOOL.convert, 'taskboard_watch_convert')
  assert.equal(WATCH_TOOL.finish, 'watch_finish')
  for (const value of Object.values(WATCH_TOOL)) {
    assert.equal(typeof value, 'string')
    assert.ok(value.length > 0)
  }

  assert.deepEqual(WATCH_HOST_PORT, {
    service: 'fishballWatch',
    methods: { finish: 'finish', inspect: 'inspect', reconcile: 'reconcile' },
  })
  assert.equal(WATCH_ROUTE.pause, '/api/fishball-taskboard/watch/pause')
  assert.equal(WATCH_ROUTE.resume, '/api/fishball-taskboard/watch/resume')

  assert.equal(WATCH_LIMITS.instructionChars, 4000)
  assert.equal(WATCH_LIMITS.promptBytes, 16384)
  assert.equal(WATCH_LIMITS.excerptChars, 1000)
  assert.equal(WATCH_LIMITS.recentRuns, 20)
  assert.equal(WATCH_LIMITS.notifiedFingerprints, 100)

  for (const cadence of CADENCES) {
    assert.ok(WATCH_CADENCES.includes(cadence), 'WATCH_CADENCES should include ' + cadence)
  }
  assert.equal(new Set(WATCH_CADENCES).size, WATCH_CADENCES.length, 'WATCH_CADENCES should not repeat values')
})

test('profile sources and source health pin gmail-imap as connected and slack/calendar as absent', () => {
  const lists = collectStringLists(WATCH_PROFILE_SOURCES)
  assert.ok(
    lists.some((list) => list.length === 1 && list[0] === 'gmail-imap'),
    'connected MCP server keys should be exactly gmail-imap: ' + JSON.stringify(WATCH_PROFILE_SOURCES),
  )
  assert.ok(
    lists.some((list) => list.includes('slack') && list.includes('calendar')),
    'absent kinds should include slack and calendar: ' + JSON.stringify(WATCH_PROFILE_SOURCES),
  )

  const health = WATCH_SOURCE_HEALTH
  const tokens = new Set()
  if (Array.isArray(health)) {
    for (const token of health) if (typeof token === 'string') tokens.add(token)
  } else {
    assert.ok(health && typeof health === 'object')
    for (const [key, value] of Object.entries(health)) {
      tokens.add(key)
      if (typeof value === 'string') tokens.add(value)
    }
  }
  for (const state of ['available', 'unavailable', 'unclassified', 'missing']) {
    assert.ok(tokens.has(state), 'WATCH_SOURCE_HEALTH should expose state ' + state)
  }
})

// 4. Finish contract

test('WATCH_FINISH_CONTRACT and WATCH_FINISH_REFUSAL are fixed and frozen', () => {
  const contract = WATCH_FINISH_CONTRACT
  const ignoredKeys = Array.isArray(contract.ignoredArgumentKeys)
    ? contract.ignoredArgumentKeys
    : Object.keys(contract.ignoredArgumentKeys ?? {})
  for (const key of ['watchId', 'runId', 'occurrenceAt', 'scheduleId', 'sessionId', 'messageId']) {
    assert.ok(ignoredKeys.includes(key), 'ignoredArgumentKeys should include ' + key)
  }
  const receiptFields = Array.isArray(contract.receiptFields)
    ? contract.receiptFields
    : Object.keys(contract.receiptFields ?? {})
  for (const field of ['targetSessionId', 'scheduledAt', 'messageId']) {
    assert.ok(receiptFields.includes(field), 'receiptFields should include ' + field)
  }
  assert.equal(contract.sourceKind, 'schedule')
  assert.equal(contract.boundedRetry, true)
  assert.equal(Object.isFrozen(contract), true)
  if (contract.ignoredArgumentKeys && typeof contract.ignoredArgumentKeys === 'object') {
    assert.equal(Object.isFrozen(contract.ignoredArgumentKeys), true)
  }
  if (contract.receiptFields && typeof contract.receiptFields === 'object') {
    assert.equal(Object.isFrozen(contract.receiptFields), true)
  }

  const expectedRefusals = {
    receiptPending: 'receipt-pending',
    unknownWatch: 'unknown-watch',
    paused: 'paused',
    stopped: 'stopped',
    duplicate: 'duplicate',
    invalid: 'invalid',
    sourceNotSelected: 'source-not-selected',
    coverageIncomplete: 'coverage-incomplete',
  }
  for (const [key, value] of Object.entries(expectedRefusals)) {
    assert.equal(WATCH_FINISH_REFUSAL[key], value)
  }
  assert.equal(Object.isFrozen(WATCH_FINISH_REFUSAL), true)
})

// 5. Schemas

test('WATCH_V2_INPUT_SCHEMA has a closed top-level object and rejects coordinator-owned fields', () => {
  const schema = WATCH_V2_INPUT_SCHEMA
  assert.equal(schema.type, 'object')
  assert.equal(schema.additionalProperties, false)
  assertRequiredSet(schema.required, ['schema', 'schedule', 'waitFor', 'lookIn', 'replyCriteria', 'stop'])
  assert.ok(schema.properties && typeof schema.properties === 'object')
  assert.equal(schema.properties.schema?.const, 2)

  for (const field of ['id', 'hostSchedule', 'lifecycle', 'runs', 'notified', 'pending', 'lastRun', 'firstReplyAt', 'model']) {
    assert.equal(Object.hasOwn(schema.properties, field), false, 'input schema must not accept ' + field)
    assert.equal((schema.required ?? []).includes(field), false, 'input schema must not require ' + field)
  }
})

test('WATCH_V2_INPUT_SCHEMA constrains schedule, prompt bounds, lookIn sources, and stop conditions', () => {
  const properties = WATCH_V2_INPUT_SCHEMA.properties

  const schedule = properties.schedule
  assert.equal(schedule?.type, 'object')
  assertRequiredSet(schedule.required, ['frequency', 'window', 'timeZone'], 'schedule')
  const everyMinutes = findPropertyNode(schedule, 'everyMinutes')
  assert.ok(everyMinutes, 'schedule must constrain everyMinutes')
  assert.ok(Array.isArray(everyMinutes.enum), 'everyMinutes must be an enum')
  assert.deepEqual(sorted(everyMinutes.enum), sorted(CADENCES))

  const window = findPropertyNode(schedule, 'window')
  assert.ok(window, 'schedule must constrain window')
  assertRequiredIncludes(window.required, ['start', 'end'], 'window')
  for (const name of ['start', 'end']) {
    const node = window.properties?.[name] ?? findPropertyNode(window, name)
    assert.ok(node, 'window must constrain ' + name)
    assert.equal(node.type, 'string')
    assert.equal(typeof node.pattern, 'string', 'window.' + name + ' must use an HH:MM pattern')
    const pattern = new RegExp(node.pattern)
    for (const valid of ['00:00', '09:00', '12:00', '23:00']) {
      assert.equal(pattern.test(valid), true, 'window.' + name + ' should accept ' + valid)
    }
    for (const invalid of ['9:00', '09:30', '24:00', '23:60', '0900']) {
      assert.equal(pattern.test(invalid), false, 'window.' + name + ' should reject ' + invalid)
    }
  }
  const timeZone = findPropertyNode(schedule, 'timeZone')
  assert.ok(timeZone, 'schedule must constrain timeZone')
  assertNonblankStringSchema(timeZone, 'schedule.timeZone')

  for (const name of ['waitFor', 'replyCriteria']) {
    const node = properties[name]
    assert.equal(node?.type, 'string', name + ' must be a string schema')
    assert.equal(node.maxLength, 4000, name + ' maxLength')
    assertNonblankStringSchema(node, name)
  }

  const lookIn = properties.lookIn
  assert.equal(lookIn?.type, 'object')
  assertRequiredIncludes(lookIn.required, ['sources'], 'lookIn')
  assert.equal((lookIn.required ?? []).includes('guidance'), false, 'lookIn.guidance should be optional')
  const sources = lookIn.properties?.sources
  assert.equal(sources?.type, 'array')
  assert.equal(sources.minItems, 1)
  const sourceItem = Array.isArray(sources.items) ? sources.items[0] : sources.items
  assert.equal(sourceItem?.type, 'string')
  assert.equal(typeof sourceItem.pattern, 'string', 'source refs must be kind:ref patterns')
  const sourcePattern = new RegExp(sourceItem.pattern)
  assert.equal(sourcePattern.test('gmail:inbox'), true, 'source refs should accept kind:ref')
  assert.equal(sourcePattern.test('gmail'), false, 'source refs should reject missing colon')
  assert.equal(sourcePattern.test(':inbox'), false, 'source refs should reject empty kind')
  assert.equal(sourcePattern.test('gmail:'), false, 'source refs should reject empty ref')
  const guidance = lookIn.properties?.guidance
  assert.equal(guidance?.type, 'string')
  assert.equal(guidance.maxLength, 4000)

  const stop = properties.stop
  assert.equal(stop?.type, 'object')
  assert.equal(stop.additionalProperties, false)
  const stopProperties = stop.properties ?? {}
  assert.equal(stopProperties.whenReplyReceived?.const, true)

  const whenTaskClosed = stopProperties.whenTaskClosed
  assert.equal(whenTaskClosed?.type, 'string')
  assert.equal(typeof whenTaskClosed.pattern, 'string', 'whenTaskClosed must use a t_... id pattern')
  const taskPattern = new RegExp(whenTaskClosed.pattern)
  assert.equal(taskPattern.test('t_abc123'), true)
  assert.equal(taskPattern.test('task_abc123'), false)
  assert.equal(taskPattern.test('t_'), false)

  const notAfter = stopProperties.notAfter
  assert.equal(notAfter?.type, 'object')
  const date = notAfter.properties?.date ?? findPropertyNode(notAfter, 'date')
  assert.ok(date, 'stop.notAfter must constrain date')
  assert.equal(date.type, 'string')
  if (typeof date.pattern === 'string') {
    const datePattern = new RegExp(date.pattern)
    assert.equal(datePattern.test('2026-12-31'), true)
    assert.equal(datePattern.test('2026-1-1'), false)
    assert.equal(datePattern.test('2026-12-31T00:00:00Z'), false)
  } else {
    assert.equal(date.format, 'date')
  }

  const alternatives = stop.anyOf ?? stop.oneOf
  if (Array.isArray(alternatives)) {
    const requiredNames = new Set()
    for (const branch of alternatives) {
      for (const name of branch.required ?? []) requiredNames.add(name)
    }
    for (const name of ['whenReplyReceived', 'whenTaskClosed', 'notAfter']) {
      assert.ok(requiredNames.has(name), 'stop.anyOf should allow condition ' + name)
    }
  } else {
    assert.ok((stop.minProperties ?? 0) >= 1, 'stop must require at least one active condition')
  }
})

test('WATCH_FINISH_RESULT_SCHEMA defines closed found, none, and unavailable variants', () => {
  const schema = WATCH_FINISH_RESULT_SCHEMA
  assert.ok(Array.isArray(schema.oneOf), 'finish result schema must be a oneOf',)
  assert.equal(schema.oneOf.length, 3)
  const variants = new Map()
  for (const variant of schema.oneOf) {
    assert.equal(variant.type, 'object')
    assert.equal(variant.additionalProperties, false)
    const status = variant.properties?.status?.const
    assert.ok(['found', 'none', 'unavailable'].includes(status), 'unexpected result status ' + String(status))
    assert.equal(variants.has(status), false, 'duplicate result status ' + status)
    variants.set(status, variant)
    assertRequiredIncludes(variant.required, ['status'], status + ' variant')
  }
  assert.equal(variants.size, 3)

  const found = variants.get('found')
  assertRequiredIncludes(found.required, ['status', 'reply'], 'found')
  const reply = found.properties?.reply
  assert.equal(reply?.type, 'object')
  for (const field of ['source', 'conversation', 'sender', 'excerpt', 'evidence']) {
    assert.ok(reply.required?.includes(field), 'found reply must require ' + field)
    assert.ok(Object.hasOwn(reply.properties ?? {}, field), 'found reply must define ' + field)
  }
  assert.equal(reply.properties.excerpt.maxLength, 1000)
  const receivedAt = findPropertyWithOwner(found, 'receivedAt')
  assert.ok(receivedAt, 'found must define optional receivedAt')
  assert.equal((receivedAt.owner.required ?? []).includes('receivedAt'), false, 'receivedAt must be optional')
  assertIsoTimestampSchema(receivedAt.node, 'receivedAt')

  const none = variants.get('none')
  assertRequiredIncludes(none.required, ['status', 'coverage'], 'none')
  const coverage = none.properties?.coverage
  assert.equal(coverage?.type, 'array')
  assert.equal(coverage.minItems, 1)
  assert.equal(coverage.uniqueItems, true)
  const coverageItem = Array.isArray(coverage.items) ? coverage.items[0] : coverage.items
  assert.equal(coverageItem?.type, 'string')

  const unavailable = variants.get('unavailable')
  assertRequiredIncludes(unavailable.required, ['status', 'unavailable', 'reason'], 'unavailable')
  const unavailableRefs = unavailable.properties?.unavailable
  assert.equal(unavailableRefs?.type, 'array')
  assert.equal(unavailableRefs.minItems, 1)
  assert.equal(unavailableRefs.uniqueItems, true)
  const unavailableItem = Array.isArray(unavailableRefs.items) ? unavailableRefs.items[0] : unavailableRefs.items
  assert.equal(unavailableItem?.type, 'string')
  assertNonblankStringSchema(unavailable.properties?.reason, 'unavailable.reason')
})

// 6. Read-model shape

test('read-model exports status chips, check outcomes, recent-check limit, and optional field shape', () => {
  for (const status of ['active', 'paused', 'stopped', 'legacy']) {
    assert.ok(Object.hasOwn(readModel.WATCH_STATUS_CHIP, status), 'status chip for ' + status)
    assert.notEqual(readModel.WATCH_STATUS_CHIP[status], undefined)
    assert.notEqual(readModel.WATCH_STATUS_CHIP[status], null)
  }
  for (const status of ['starting', 'error']) {
    if (Object.hasOwn(readModel.WATCH_STATUS_CHIP, status)) {
      assert.notEqual(readModel.WATCH_STATUS_CHIP[status], undefined)
    }
  }

  const outcomes = readModel.WATCH_CHECK_OUTCOME
  const outcomeTokens = new Set()
  if (Array.isArray(outcomes)) {
    for (const entry of outcomes) if (typeof entry === 'string') outcomeTokens.add(entry)
  } else {
    assert.ok(outcomes && typeof outcomes === 'object')
    for (const [key, value] of Object.entries(outcomes)) {
      outcomeTokens.add(key)
      if (typeof value === 'string') outcomeTokens.add(value)
    }
  }
  for (const outcome of ['found', 'none', 'error', 'duplicate']) {
    assert.ok(outcomeTokens.has(outcome), 'check outcome ' + outcome)
  }
  assert.equal(readModel.WATCH_RECENT_CHECKS_LIMIT, 20)

  if (readModel.WATCH_READ_MODEL_SHAPE !== undefined) {
    const shape = readModel.WATCH_READ_MODEL_SHAPE
    assert.ok(shape && typeof shape === 'object')
    const summary = shape.summary ?? shape.summaryFields ?? shape.fields?.summary
    const detail = shape.detail ?? shape.detailFields ?? shape.fields?.detail
    assert.ok(summary !== undefined, 'read-model shape must describe summary fields')
    assert.ok(detail !== undefined, 'read-model shape must describe detail fields')
    const summaryTokens = collectStringsAndKeys(summary)
    for (const field of ['model', 'watchId', 'statusChip', 'cadence', 'lastCheck']) {
      assert.ok(summaryTokens.has(field), 'read-model summary shape must cover ' + field)
    }
    const detailTokens = collectStringsAndKeys(detail)
    for (const field of ['instructions', 'stopRules', 'sources', 'recentChecks']) {
      assert.ok(detailTokens.has(field), 'read-model detail shape must cover ' + field)
    }
  }
})

// 7. No-op hooks and plugin stubs

test('coordinator-hook migration and attach stubs are harmless no-ops', async () => {
  const input = Object.freeze({ schemaVersion: 2, watches: Object.freeze([]) })
  assert.equal(await migrateWatchBoard(input), undefined)
  assert.equal(attachWatchCoordinator(input), undefined)
})

test('provideWatchHost returns undefined without calling ctx.provide', () => {
  const calls = []
  const ctx = {
    provide(...args) {
      calls.push(args)
    },
  }
  const input = Object.freeze({})
  assert.equal(provideWatchHost(ctx, input), undefined)
  assert.deepEqual(calls, [])
})

test('registerWatchRoutes registers the two owner POST watch routes and returns a disposer withdrawing both', async () => {
  const registered = []
  const withdrawn = []
  const ctx = {
    connection: {
      fetch: {
        register(entry) {
          registered.push(entry)
          return async () => { withdrawn.push(entry.path) }
        },
      },
    },
  }
  const bound = { watchPause() { return { ok: true } }, watchResume() { return { ok: true } } }
  const dispose = registerWatchRoutes(ctx, { service: () => bound, models: async () => [], onBoard: () => () => {} })
  assert.equal(typeof dispose, 'function')
  assert.deepEqual(registered.map((entry) => entry.path).sort(), [WATCH_ROUTE.pause, WATCH_ROUTE.resume].sort())
  for (const entry of registered) {
    assert.deepEqual(entry.methods, ['POST'])
    assert.equal(entry.requestBody, 'buffered')
    assert.equal(typeof entry.fetch, 'function')
  }
  await dispose()
  assert.deepEqual(withdrawn.sort(), [WATCH_ROUTE.pause, WATCH_ROUTE.resume].sort())
})

for (const [name, plugin] of [['tool-root', toolRootPlugin], ['finish-plugin', finishPlugin]]) {
  test(name + ' is a safe no-op Cordis plugin stub exporting name and apply', () => {
    assert.equal(typeof plugin.name, 'string')
    assert.ok(plugin.name.trim().length > 0)
    assert.equal(typeof plugin.apply, 'function')
    const calls = []
    const ctx = new Proxy({}, {
      get(_target, property) {
        if (property === 'then') return undefined
        return (...args) => {
          calls.push([property, args])
        }
      },
    })
    assert.equal(plugin.apply(ctx), undefined)
    assert.deepEqual(calls, [], name + ' apply must not call context methods')
    assert.equal(plugin.apply({}), undefined)
  })
}
