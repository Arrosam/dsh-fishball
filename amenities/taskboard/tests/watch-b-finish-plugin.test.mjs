// Black-box tests for the preset-scoped watch_finish plugin (slice B).
// Identity is read from the host-rendered schedule user/message in the session event log, never
// from model arguments; selected-source health/coverage is validated through the Host port before
// finish is called; malformed results and port refusals are returned clearly without side effects.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import {
  WATCH_PLUGIN,
  WATCH_TOOL,
  WATCH_SOURCE_HEALTH,
} from '../src/watch/constants.js'
import {
  WATCH_FINISH_CONTRACT,
  WATCH_FINISH_REFUSAL,
} from '../src/watch/finish-contract.js'
import { WATCH_ERROR } from '../src/watch/errors.js'
import { WATCH_SCHEDULE_MESSAGE_FIXTURES } from '../src/watch/fixtures.js'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')
const FIXTURE = WATCH_SCHEDULE_MESSAGE_FIXTURES
const FIXTURE_IDENTITY = Object.freeze({
  scheduleId: FIXTURE.scheduleId,
  occurrenceAt: FIXTURE.occurrenceAt,
  key: JSON.stringify([FIXTURE.scheduleId, FIXTURE.occurrenceAt]),
})

let finishPlugin

before(async () => {
  finishPlugin = await importBound(path.join(WATCH_DIR, 'finish-plugin.js'))
})

const json = (value) => JSON.stringify(value)

const FOUND_BASE = Object.freeze({
  source: 'gmail:personal',
  conversation: 'Subject: Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T08:12:00.000Z',
  excerpt: 'The Harbour Room is available on 14 March; I have placed a hold.',
  evidence: 'message-id:abc123',
})
const FOUND_COVERAGE = Object.freeze(['gmail:personal'])
const FOUND_ARGS = Object.freeze({ status: 'found', reply: FOUND_BASE, coverage: FOUND_COVERAGE })
const NONE_ARGS = Object.freeze({ status: 'none', coverage: Object.freeze(['gmail:personal']) })
const UNAVAILABLE_ARGS = Object.freeze({
  status: 'unavailable',
  unavailable: Object.freeze(['gmail:personal']),
  reason: 'tool unavailable or search incomplete',
})

function scheduleEvent(overrides = {}) {
  const text = overrides.text ?? FIXTURE.text
  const blocks = overrides.blocks ?? [{ type: 'text', text }]
  return {
    type: 'user/message',
    data: {
      id: overrides.id === undefined ? FIXTURE.messageId : overrides.id,
      role: 'user',
      source: overrides.source ?? { kind: 'schedule' },
      content: blocks,
    },
  }
}

function makeExec({
  events = [FIXTURE.event, FIXTURE.runtimeContextEvent],
  sessionId = FIXTURE.sessionId,
  agentId = sessionId,
  signal,
} = {}) {
  const session = {
    id: sessionId,
    header: { agentPreset: 'fishball-watch', isSeeded: false },
    snapshotEvents: () => events,
  }
  return {
    callId: 'call-watch-finish',
    rootCallId: 'call-watch-finish',
    agent: { id: agentId, session },
    signal: signal ?? new AbortController().signal,
  }
}

function sourceEntry(id, health = WATCH_SOURCE_HEALTH.available, selected = true) {
  return { id, kind: id.split(':')[0], label: id, health, selected }
}

function detailFor(sources) {
  return {
    model: 'scheduled',
    watchId: 'w_fixture',
    statusChip: 'active',
    statusReason: 'created',
    cadence: null,
    lastCheck: null,
    instructions: null,
    stopRules: [],
    sources,
    recentChecks: [],
    legacy: null,
  }
}

const DEFAULT_SOURCES = Object.freeze([
  sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available, true),
  sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.available, false),
  sourceEntry('calendar:primary', WATCH_SOURCE_HEALTH.available, false),
])

function makePort(options = {}) {
  const calls = []
  let sources = options.sources ?? DEFAULT_SOURCES
  let inspectResponse = options.inspectResponse
  let finishResponse = options.finishResponse
  const port = {
    async inspect(query) {
      calls.push({ method: 'inspect', query })
      if (typeof inspectResponse === 'function') return inspectResponse(query)
      if (inspectResponse !== undefined) return inspectResponse
      return { ok: true, detail: detailFor(sources) }
    },
    async finish(req) {
      calls.push({ method: 'finish', req })
      if (typeof finishResponse === 'function') return finishResponse(req)
      if (finishResponse !== undefined) return finishResponse
      const outcome = req.result?.status === 'found' ? 'found' : req.result?.status === 'none' ? 'none' : 'error'
      return {
        ok: true, watchId: 'w_fixture', taskId: 't_fixture', runId: 'wr_fixture',
        identity: req.identity, outcome, stop: null,
      }
    },
  }
  return {
    port,
    calls,
    setSources(next) { sources = next },
    setInspectResponse(next) { inspectResponse = next },
    setFinishResponse(next) { finishResponse = next },
    finishCalls() { return calls.filter((call) => call.method === 'finish') },
    inspectCalls() { return calls.filter((call) => call.method === 'inspect') },
  }
}

function mountPlugin(initialPort) {
  const defs = []
  const getNames = []
  const state = { port: initialPort }
  const ctx = {
    get(name) {
      getNames.push(name)
      return name === 'fishballWatch' ? state.port : undefined
    },
    tools: {
      register(definition) {
        defs.push(definition)
        return () => {}
      },
    },
  }
  const disposer = finishPlugin.apply(ctx)
  assert.equal(defs.length, 1, 'apply registers exactly one tool')
  return { tool: defs[0], state, getNames, disposer }
}

async function invoke(tool, args, exec = makeExec()) {
  try {
    return { threw: false, value: await tool.execute(args, exec) }
  } catch (error) {
    return { threw: true, value: error }
  }
}

function assertReturnedRefusal(outcome, code, label) {
  assert.equal(outcome.threw, false, label + ': should return a refusal, not throw: ' + String(outcome.value))
  assert.ok(outcome.value && typeof outcome.value === 'object', label + ': refusal is an object: ' + json(outcome.value))
  assert.equal(outcome.value.ok, false, label + ': refusal ok is false: ' + json(outcome.value))
  assert.equal(outcome.value.code, code, label + ': unexpected refusal code: ' + json(outcome.value))
}

function assertMalformedInvalid(outcome, label) {
  if (outcome.threw) {
    assert.ok(outcome.value instanceof Error, label + ': thrown validation error should be an Error')
    return
  }
  assert.ok(outcome.value && typeof outcome.value === 'object', label + ': result should be an object: ' + json(outcome.value))
  assert.equal(outcome.value.ok, false, label + ': malformed result refuses: ' + json(outcome.value))
  assert.equal(outcome.value.code, WATCH_FINISH_REFUSAL.invalid, label + ': malformed result code invalid: ' + json(outcome.value))
}

test('finish-plugin: module contract exports name/inject/apply and registers one watch_finish tool with variant-covering parameters', () => {
  assert.equal(finishPlugin.name, WATCH_PLUGIN.finish)
  assert.equal(finishPlugin.name, 'fishball-watch-finish')
  assert.ok(Array.isArray(finishPlugin.inject), 'inject is an array')
  assert.ok(finishPlugin.inject.includes('tools'), 'inject includes tools')
  assert.equal(typeof finishPlugin.apply, 'function')

  const { tool } = mountPlugin()
  assert.equal(tool.name, WATCH_TOOL.finish)
  assert.equal(tool.name, 'watch_finish')
  assert.equal(typeof tool.description, 'string')
  assert.ok(tool.description.trim().length > 0, 'description is nonblank')
  assert.equal(typeof tool.execute, 'function')
  assert.equal(tool.parameters?.type, 'object', 'parameters are an object schema')
  const schemaText = JSON.stringify(tool.parameters)
  for (const token of ['status', 'reply', 'coverage', 'unavailable', 'reason', 'found', 'none']) {
    assert.ok(schemaText.includes(token), 'parameters mention ' + token + ': ' + schemaText)
  }
  assert.ok(schemaText.includes('unavailable'), 'parameters mention unavailable variant')
})

test('finish-plugin: valid found, none and unavailable results reach the Host port with the parsed host identity and exec.signal', async () => {
  for (const [label, args, expectedStatus] of [
    ['found', FOUND_ARGS, 'found'],
    ['none', NONE_ARGS, 'none'],
    ['unavailable', UNAVAILABLE_ARGS, 'unavailable'],
  ]) {
    const fake = makePort()
    const { tool } = mountPlugin(fake.port)
    const controller = new AbortController()
    const exec = makeExec({ signal: controller.signal })
    const outcome = await invoke(tool, structuredClone(args), exec)
    assert.equal(outcome.threw, false, label + ': valid result should not throw: ' + String(outcome.value))
    assert.equal(outcome.value?.ok, true, label + ': ack returned: ' + json(outcome.value))
    assert.equal(fake.inspectCalls().length, 1, label + ': selected sources inspected once')
    const inspectQuery = fake.inspectCalls()[0].query
    assert.equal(inspectQuery.scheduleId, FIXTURE.scheduleId, label + ': inspect asks by host scheduleId')
    assert.equal(fake.finishCalls().length, 1, label + ': finish called once')
    const req = fake.finishCalls()[0].req
    assert.deepEqual(req.identity, FIXTURE_IDENTITY, label + ': identity comes from the schedule message')
    assert.equal(req.sessionId, FIXTURE.sessionId, label + ': session id comes from exec.agent.session.id')
    assert.equal(req.messageId, FIXTURE.messageId, label + ': message id comes from the schedule event data.id')
    assert.equal(req.result.status, expectedStatus)
    assert.deepEqual(req.result, structuredClone(args), label + ': validated result forwarded')
    assert.equal(req.signal, controller.signal, label + ': exec.signal forwarded')
    assert.deepEqual(fake.calls.map((call) => call.method), ['inspect', 'finish'], label + ': source validation precedes finish')
  }
})

test('finish-plugin: identity is read from the schedule event despite runtime-context order and a different exec.agent.id', async () => {
  for (const [label, events] of [
    ['schedule then runtime-context', [scheduleEvent(), FIXTURE.runtimeContextEvent]],
    ['runtime-context then schedule', [FIXTURE.runtimeContextEvent, scheduleEvent()]],
  ]) {
    const fake = makePort()
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, structuredClone(NONE_ARGS), makeExec({
      events,
      sessionId: FIXTURE.sessionId,
      agentId: 'agent-wrong-id',
    }))
    assert.equal(outcome.value?.ok, true, label + ': valid schedule event accepted: ' + json(outcome.value))
    const req = fake.finishCalls()[0].req
    assert.equal(req.sessionId, FIXTURE.sessionId, label + ': session id uses session.id, not exec.agent.id')
    assert.equal(req.messageId, FIXTURE.messageId)
    assert.deepEqual(req.identity, FIXTURE_IDENTITY)
  }
})

test('finish-plugin: spoofed model identity arguments are ignored and never forwarded; canonical identity and message/session come from the host event', async () => {
  const fake = makePort()
  const { tool } = mountPlugin(fake.port)
  const args = structuredClone(FOUND_ARGS)
  const spoofed = new Map()
  for (const key of WATCH_FINISH_CONTRACT.ignoredArgumentKeys) {
    const value = 'spoofed-' + key + '-w_evil_schedule-fake'
    spoofed.set(key, value)
    args[key] = value
  }
  const outcome = await invoke(tool, args, makeExec({ agentId: 'agent-spoofed-host' }))
  assert.equal(outcome.threw, false, 'spoofed identity args are accepted and ignored: ' + String(outcome.value))
  assert.equal(outcome.value?.ok, true, 'finish succeeds: ' + json(outcome.value))
  assert.equal(fake.finishCalls().length, 1)
  const req = fake.finishCalls()[0].req
  assert.equal(req.identity.scheduleId, FIXTURE.scheduleId)
  assert.equal(req.identity.occurrenceAt, FIXTURE.occurrenceAt)
  assert.equal(req.identity.key, JSON.stringify([FIXTURE.scheduleId, FIXTURE.occurrenceAt]))
  assert.equal(req.sessionId, FIXTURE.sessionId)
  assert.equal(req.messageId, FIXTURE.messageId)
  assert.deepEqual(req.result, structuredClone(FOUND_ARGS), 'only the validated result is forwarded, without ignored args')
  for (const key of WATCH_FINISH_CONTRACT.ignoredArgumentKeys) {
    assert.equal(Object.hasOwn(req.result, key), false, 'ignored argument ' + key + ' not in result')
  }
  const serialized = JSON.stringify({ identity: req.identity, sessionId: req.sessionId, messageId: req.messageId, result: req.result })
  for (const [key, value] of spoofed) {
    assert.equal(serialized.includes(value), false, 'spoofed value for ' + key + ' is never forwarded')
  }
})

test('finish-plugin: missing, ambiguous, runtime-context-only or malformed schedule messages return a clear invalid refusal with no port call', async () => {
  const cases = [
    ['no events', []],
    ['runtime-context only', [FIXTURE.runtimeContextEvent]],
    ['schedule-looking runtime-context only', [{
      type: 'user/message',
      data: {
        id: 'runtime-only',
        role: 'user',
        source: { kind: 'runtime-context', form: 'snapshot', sections: [] },
        content: [{ type: 'text', text: FIXTURE.text }],
      },
    }]],
    ['two schedule messages', [scheduleEvent(), scheduleEvent({ id: 'second-schedule-message-id' })]],
    ['missing schedule message id', [scheduleEvent({ id: '' })]],
    ['missing message id property', [(() => { const event = scheduleEvent(); delete event.data.id; return event })()]],
    ['invalid batch framing', [scheduleEvent({ text: FIXTURE.invalid.batch })]],
    ['missing occurrence line', [scheduleEvent({ text: FIXTURE.invalid.missingOccurrence })]],
    ['malformed schedule id JSON', [scheduleEvent({ text: FIXTURE.invalid.malformedScheduleId })]],
    ['invalid occurrence date', [scheduleEvent({ text: FIXTURE.invalid.invalidOccurrence })]],
    ['duplicate occurrence line', [scheduleEvent({ text: FIXTURE.invalid.duplicateOccurrence })]],
    ['extra field line', [scheduleEvent({ text: FIXTURE.invalid.extraLine })]],
    ['no text content', [scheduleEvent({ blocks: [] })]],
    ['non-text content only', [scheduleEvent({ blocks: [{ type: 'image', data: 'x' }] })]],
  ]
  const allowedCodes = new Set([
    WATCH_FINISH_REFUSAL.invalid,
    WATCH_ERROR.scheduleMessageMissing,
    WATCH_ERROR.scheduleMessageAmbiguous,
    WATCH_ERROR.scheduleMessageInvalidFormat,
    WATCH_ERROR.scheduleMessageInvalidSource,
    WATCH_ERROR.scheduleMessageInvalidIdentity,
  ])
  for (const [label, events] of cases) {
    const fake = makePort()
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, structuredClone(NONE_ARGS), makeExec({ events }))
    assert.equal(outcome.threw, false, label + ': should return a refusal, not throw: ' + String(outcome.value))
    const value = outcome.value
    assert.ok(value && typeof value === 'object', label + ': refusal is an object: ' + json(value))
    assert.equal(value.ok, false, label + ': refusal ok is false: ' + json(value))
    assert.ok(allowedCodes.has(value.code), label + ': expected clear invalid/schedule-message code, got ' + json(value))
    assert.equal(fake.calls.length, 0, label + ': no port call before a valid schedule identity')
  }
})

test('finish-plugin: absent Host port or missing inspect/finish method returns clear unavailable refusal without throwing', async () => {
  for (const [label, initialPort] of [
    ['ctx.get returns undefined', undefined],
    ['ctx.get returns null', null],
    ['port has no inspect', { async finish() { return { ok: true } } }],
    ['port has no finish', { async inspect() { return { ok: true, detail: detailFor(DEFAULT_SOURCES) } } }],
    ['port.inspect not callable', { inspect: 'nope', async finish() { return { ok: true } } }],
    ['port.finish not callable', { async inspect() { return { ok: true, detail: detailFor(DEFAULT_SOURCES) } }, finish: 42 }],
  ]) {
    const { tool } = mountPlugin(initialPort)
    const outcome = await invoke(tool, structuredClone(NONE_ARGS))
    assert.equal(outcome.threw, false, label + ': should not throw: ' + String(outcome.value))
    assertReturnedRefusal(outcome, 'unavailable', label)
  }
})

test('finish-plugin: the Host port is read from ctx.get on every call, so a later port or service is used', async () => {
  const fake = makePort()
  const { tool, state, getNames } = mountPlugin(undefined)
  const first = await invoke(tool, structuredClone(NONE_ARGS))
  assertReturnedRefusal(first, 'unavailable', 'no port on first call')

  state.port = fake.port
  const second = await invoke(tool, structuredClone(NONE_ARGS))
  assert.equal(second.value?.ok, true, 'port appearing later is used: ' + json(second.value))

  const replacement = makePort()
  state.port = replacement.port
  const third = await invoke(tool, structuredClone(FOUND_ARGS))
  assert.equal(third.value?.ok, true, 'replacement port is used: ' + json(third.value))
  assert.equal(fake.finishCalls().length, 1, 'earlier port is not called again')
  assert.equal(replacement.finishCalls().length, 1, 'new port handles the next call')
  assert.equal(getNames.length >= 3, true, 'ctx.get is consulted per call: ' + json(getNames))
  for (const name of getNames) assert.equal(name, 'fishballWatch')
})

test('finish-plugin: source membership, none coverage and unavailable-list rules use contract refusal codes before finish', async () => {
  const cases = [
    {
      label: 'found reply from unselected available source',
      sources: [sourceEntry('gmail:personal'), sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.available, false)],
      args: { status: 'found', reply: { ...FOUND_BASE, source: 'slack:workspace' }, coverage: ['gmail:personal'] },
      code: WATCH_FINISH_REFUSAL.sourceNotSelected,
    },
    {
      label: 'found reply from source absent from detail',
      sources: [sourceEntry('gmail:personal')],
      args: { status: 'found', reply: { ...FOUND_BASE, source: 'gmail:other' }, coverage: ['gmail:personal'] },
      code: WATCH_FINISH_REFUSAL.sourceNotSelected,
    },
    {
      label: 'none includes an unselected source alongside full coverage',
      sources: [sourceEntry('gmail:personal'), sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.available, false)],
      args: { status: 'none', coverage: ['gmail:personal', 'slack:workspace'] },
      code: WATCH_FINISH_REFUSAL.sourceNotSelected,
    },
    {
      label: 'unavailable lists an unselected source',
      sources: [sourceEntry('gmail:personal')],
      args: { status: 'unavailable', unavailable: ['slack:workspace'], reason: 'search incomplete' },
      code: WATCH_FINISH_REFUSAL.sourceNotSelected,
    },
    {
      label: 'found reply source unselected even when the selected source is unhealthy',
      sources: [sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.missing), sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.available, false)],
      args: { status: 'found', reply: { ...FOUND_BASE, source: 'slack:workspace' }, coverage: ['gmail:personal'] },
      code: WATCH_FINISH_REFUSAL.sourceNotSelected,
    },
  ]
  for (const entry of cases) {
    const fake = makePort({ sources: entry.sources })
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, structuredClone(entry.args))
    assertReturnedRefusal(outcome, entry.code, entry.label)
    assert.equal(fake.inspectCalls().length, 1, entry.label + ': selected sources were inspected')
    assert.equal(fake.finishCalls().length, 0, entry.label + ': finish must not be called')
  }
})

test('finish-plugin: selected-source health is delegated to the coordinator so an error run is recorded instead of a pre-refusal', async () => {
  for (const health of [WATCH_SOURCE_HEALTH.missing, WATCH_SOURCE_HEALTH.unclassified, WATCH_SOURCE_HEALTH.unavailable]) {
    const fake = makePort({
      sources: [sourceEntry('gmail:personal', health, true)],
      finishResponse: {
        ok: true, watchId: 'w_fixture', taskId: 't_fixture', runId: 'wr_fixture',
        identity: { ...FIXTURE_IDENTITY }, outcome: 'error', stop: null,
      },
    })
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, structuredClone(NONE_ARGS))
    assert.equal(outcome.threw, false, 'unhealthy selected source delegates: ' + String(outcome.value))
    assert.equal(outcome.value?.ok, true, 'delegated error outcome is not a pre-refusal: ' + json(outcome.value))
    assert.equal(outcome.value.outcome, 'error', 'coordinator records an error run, not silence')
    assert.equal(fake.inspectCalls().length, 1, 'selected sources consulted for coverage')
    assert.equal(fake.finishCalls().length, 1, 'finish called so the ledger records source_unavailable')
    assert.deepEqual(fake.finishCalls()[0].req.result, structuredClone(NONE_ARGS))
  }

  const twoSelected = makePort({
    sources: [
      sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available, true),
      sourceEntry('calendar:primary', WATCH_SOURCE_HEALTH.missing, true),
    ],
    finishResponse: { ok: true, watchId: 'w_fixture', taskId: 't_fixture', runId: 'wr_fixture', identity: { ...FIXTURE_IDENTITY }, outcome: 'error', stop: null },
  })
  const mounted = mountPlugin(twoSelected.port)
  const outcome = await invoke(mounted.tool, {
    status: 'none',
    coverage: ['gmail:personal', 'calendar:primary'],
  })
  assert.equal(outcome.value?.ok, true, 'one unhealthy selected source among several still delegates: ' + json(outcome.value))
  assert.equal(outcome.value.outcome, 'error')
  assert.equal(twoSelected.finishCalls().length, 1)

  // Shape/source/coverage validation still happens in the plugin even when sources are unhealthy.
  const incomplete = makePort({
    sources: [
      sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available, true),
      sourceEntry('calendar:primary', WATCH_SOURCE_HEALTH.missing, true),
    ],
  })
  const incompleteMount = mountPlugin(incomplete.port)
  const coverageRefusal = await invoke(incompleteMount.tool, {
    status: 'none',
    coverage: ['gmail:personal'],
  })
  assertReturnedRefusal(coverageRefusal, WATCH_FINISH_REFUSAL.coverageIncomplete, 'incomplete coverage still refused')
  assert.equal(incomplete.finishCalls().length, 0, 'coverage refusal precedes finish')

  const healthySelectedUnhealthyUnselected = makePort({
    sources: [
      sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available, true),
      sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.unavailable, false),
    ],
  })
  const okMount = mountPlugin(healthySelectedUnhealthyUnselected.port)
  const valid = await invoke(okMount.tool, structuredClone(NONE_ARGS))
  assert.equal(valid.value?.ok, true, 'unselected unhealthy source does not fail the run: ' + json(valid.value))
  assert.equal(healthySelectedUnhealthyUnselected.finishCalls().length, 1)
})

test('finish-plugin: found requires coverage of every selected source, only selected names, and no duplicates', async () => {
  const TWO_SOURCES = [
    sourceEntry('gmail:personal', WATCH_SOURCE_HEALTH.available, true),
    sourceEntry('gmail:work', WATCH_SOURCE_HEALTH.available, true),
    sourceEntry('slack:workspace', WATCH_SOURCE_HEALTH.available, false),
  ]
  const cases = [
    ['found missing coverage', [sourceEntry('gmail:personal')], { status: 'found', reply: { ...FOUND_BASE } }, WATCH_FINISH_REFUSAL.coverageIncomplete],
    ['found empty coverage', [sourceEntry('gmail:personal')], { status: 'found', reply: { ...FOUND_BASE }, coverage: [] }, [WATCH_FINISH_REFUSAL.invalid, WATCH_FINISH_REFUSAL.coverageIncomplete]],
    ['found incomplete coverage', TWO_SOURCES, { status: 'found', reply: { ...FOUND_BASE }, coverage: ['gmail:personal'] }, WATCH_FINISH_REFUSAL.coverageIncomplete],
    ['found unselected coverage', [sourceEntry('gmail:personal')], { status: 'found', reply: { ...FOUND_BASE }, coverage: ['gmail:personal', 'slack:workspace'] }, WATCH_FINISH_REFUSAL.sourceNotSelected],
    ['found duplicate coverage', [sourceEntry('gmail:personal')], { status: 'found', reply: { ...FOUND_BASE }, coverage: ['gmail:personal', 'gmail:personal'] }, WATCH_FINISH_REFUSAL.invalid],
    ['found reply source unselected with full selected coverage', TWO_SOURCES, { status: 'found', reply: { ...FOUND_BASE, source: 'slack:workspace' }, coverage: ['gmail:personal', 'gmail:work'] }, WATCH_FINISH_REFUSAL.sourceNotSelected],
  ]
  for (const [label, sources, args, code] of cases) {
    const fake = makePort({ sources })
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, structuredClone(args))
    if (Array.isArray(code)) {
      assert.equal(outcome.value?.ok, false, label + ': refused: ' + json(outcome.value))
      assert.ok(code.includes(outcome.value?.code), label + ': unexpected code: ' + json(outcome.value))
    } else {
      assertReturnedRefusal(outcome, code, label)
    }
    assert.equal(fake.finishCalls().length, 0, label + ': no finish before refusal')
  }

  const fullFake = makePort({ sources: TWO_SOURCES })
  const fullMount = mountPlugin(fullFake.port)
  const fullArgs = { status: 'found', reply: { ...FOUND_BASE }, coverage: ['gmail:work', 'gmail:personal'] }
  const full = await invoke(fullMount.tool, structuredClone(fullArgs))
  assert.equal(full.threw, false, 'full coverage accepted: ' + String(full.value))
  assert.equal(full.value?.ok, true, 'full coverage reaches port: ' + json(full.value))
  assert.equal(fullFake.finishCalls().length, 1)
  assert.deepEqual(fullFake.finishCalls()[0].req.result, fullArgs, 'normalized found result forwards coverage')
})

test('finish-plugin: malformed results return an invalid refusal and never reach finish', async () => {
  const tooLongExcerpt = 'x'.repeat(1001)
  const exactLimitExcerpt = 'x'.repeat(1000)
  const malformed = [
    ['bad status', { status: 'maybe' }],
    ['missing status', {}],
    ['null status', { status: null }],
    ['found missing reply', { status: 'found', coverage: ['gmail:personal'] }],
    ['found null reply', { status: 'found', reply: null, coverage: ['gmail:personal'] }],
    ['found reply missing source', { status: 'found', reply: { ...FOUND_BASE, source: undefined }, coverage: ['gmail:personal'] }],
    ['found reply missing conversation', { status: 'found', reply: { ...FOUND_BASE, conversation: undefined }, coverage: ['gmail:personal'] }],
    ['found reply missing sender', { status: 'found', reply: { ...FOUND_BASE, sender: undefined }, coverage: ['gmail:personal'] }],
    ['found reply missing excerpt', { status: 'found', reply: { ...FOUND_BASE, excerpt: undefined }, coverage: ['gmail:personal'] }],
    ['found reply missing evidence', { status: 'found', reply: { ...FOUND_BASE, evidence: undefined }, coverage: ['gmail:personal'] }],
    ['found reply extra non-ignored key', { status: 'found', reply: { ...FOUND_BASE, extra: 'not allowed' }, coverage: ['gmail:personal'] }],
    ['found extra top-level non-ignored key', { status: 'found', reply: { ...FOUND_BASE }, coverage: ['gmail:personal'], extra: 'not allowed' }],
    ['found bad source ref', { status: 'found', reply: { ...FOUND_BASE, source: 'Not A Source' }, coverage: ['gmail:personal'] }],
    ['found uppercase source kind', { status: 'found', reply: { ...FOUND_BASE, source: 'Gmail:personal' }, coverage: ['gmail:personal'] }],
    ['found blank conversation', { status: 'found', reply: { ...FOUND_BASE, conversation: '   ' }, coverage: ['gmail:personal'] }],
    ['found blank sender', { status: 'found', reply: { ...FOUND_BASE, sender: '   ' }, coverage: ['gmail:personal'] }],
    ['found blank excerpt', { status: 'found', reply: { ...FOUND_BASE, excerpt: '   ' }, coverage: ['gmail:personal'] }],
    ['found blank evidence', { status: 'found', reply: { ...FOUND_BASE, evidence: '   ' }, coverage: ['gmail:personal'] }],
    ['found excerpt over limit', { status: 'found', reply: { ...FOUND_BASE, excerpt: tooLongExcerpt }, coverage: ['gmail:personal'] }],
    ['found bad receivedAt', { status: 'found', reply: { ...FOUND_BASE, receivedAt: 'not-a-date' }, coverage: ['gmail:personal'] }],
    ['none missing coverage', { status: 'none' }],
    ['none empty coverage', { status: 'none', coverage: [] }],
    ['none coverage not an array', { status: 'none', coverage: 'gmail:personal' }],
    ['none duplicate coverage', { status: 'none', coverage: ['gmail:personal', 'gmail:personal'] }],
    ['none bad coverage source ref', { status: 'none', coverage: ['gmail:personal', 'not a ref'] }],
    ['none with reply extra field', { status: 'none', coverage: ['gmail:personal'], reply: { ...FOUND_BASE } }],
    ['unavailable missing unavailable list', { status: 'unavailable', reason: 'search incomplete' }],
    ['unavailable empty list', { status: 'unavailable', unavailable: [], reason: 'search incomplete' }],
    ['unavailable duplicate list', { status: 'unavailable', unavailable: ['gmail:personal', 'gmail:personal'], reason: 'search incomplete' }],
    ['unavailable bad ref', { status: 'unavailable', unavailable: ['not a ref'], reason: 'search incomplete' }],
    ['unavailable missing reason', { status: 'unavailable', unavailable: ['gmail:personal'] }],
    ['unavailable blank reason', { status: 'unavailable', unavailable: ['gmail:personal'], reason: '   ' }],
    ['unavailable extra non-ignored key', { status: 'unavailable', unavailable: ['gmail:personal'], reason: 'search incomplete', extra: 'x' }],
  ]
  for (const [label, args] of malformed) {
    const fake = makePort()
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, args)
    assertMalformedInvalid(outcome, label)
    assert.equal(fake.finishCalls().length, 0, label + ': finish must not be called')
  }

  // Boundary: excerpt of exactly the model limit remains valid, and receivedAt is optional.
  const boundaryFake = makePort()
  const boundaryMount = mountPlugin(boundaryFake.port)
  const boundaryArgs = {
    status: 'found',
    reply: { source: 'gmail:personal', conversation: 'Boundary', sender: 'Mia', excerpt: exactLimitExcerpt, evidence: 'message-id:boundary' },
    coverage: ['gmail:personal'],
  }
  const boundary = await invoke(boundaryMount.tool, boundaryArgs)
  assert.equal(boundary.threw, false, 'exactly 1000 chars excerpt is valid: ' + String(boundary.value))
  assert.equal(boundary.value?.ok, true, 'boundary result accepted: ' + json(boundary.value))
  assert.equal(boundaryFake.finishCalls().length, 1)
  assert.equal(boundaryFake.finishCalls()[0].req.result.reply.excerpt.length, 1000)
})

test('finish-plugin: port ack and unknown-watch/paused/stopped/duplicate/receipt-pending refusals are returned clearly', async () => {
  const ack = {
    ok: true, watchId: 'w_ack', taskId: 't_ack', runId: 'wr_ack',
    identity: { ...FIXTURE_IDENTITY }, outcome: 'found', stop: { state: 'stopped', reason: 'reply_received' },
  }
  const ackFake = makePort({ finishResponse: ack })
  const ackMount = mountPlugin(ackFake.port)
  const ackOutcome = await invoke(ackMount.tool, structuredClone(FOUND_ARGS))
  assert.equal(ackOutcome.threw, false, 'ack returns: ' + String(ackOutcome.value))
  assert.equal(ackOutcome.value?.ok, true)
  assert.equal(ackOutcome.value.watchId, 'w_ack')
  assert.equal(ackOutcome.value.taskId, 't_ack')
  assert.equal(ackOutcome.value.runId, 'wr_ack')
  assert.equal(ackOutcome.value.outcome, 'found')
  assert.deepEqual(ackOutcome.value.stop, { state: 'stopped', reason: 'reply_received' })

  const refusalCodes = [
    WATCH_FINISH_REFUSAL.unknownWatch,
    WATCH_FINISH_REFUSAL.paused,
    WATCH_FINISH_REFUSAL.stopped,
    WATCH_FINISH_REFUSAL.duplicate,
    WATCH_FINISH_REFUSAL.receiptPending,
  ]
  for (const code of refusalCodes) {
    const fake = makePort({
      finishResponse: { ok: false, code, retryable: code === WATCH_FINISH_REFUSAL.receiptPending },
    })
    const { tool } = mountPlugin(fake.port)
    const outcome = await invoke(tool, structuredClone(FOUND_ARGS))
    assertReturnedRefusal(outcome, code, 'port finish refusal ' + code)
    if (code === WATCH_FINISH_REFUSAL.receiptPending) {
      assert.equal(outcome.value.retryable, true, 'receipt-pending remains marked retryable')
    }
  }

  const inspectRefusal = makePort({ inspectResponse: { ok: false, code: WATCH_FINISH_REFUSAL.unknownWatch } })
  const inspectMount = mountPlugin(inspectRefusal.port)
  const inspectOutcome = await invoke(inspectMount.tool, structuredClone(NONE_ARGS))
  assertReturnedRefusal(inspectOutcome, WATCH_FINISH_REFUSAL.unknownWatch, 'port inspect unknown-watch refusal')
  assert.equal(inspectRefusal.finishCalls().length, 0, 'finish not called when inspect refuses')
})