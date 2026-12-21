// Watch M8 found-coverage, Minor 1 expectedVersion pass-through, Minor 2 shared finish validator
// parity, and Minor 7 read-model lastCheck.state contract tests.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { activeWatch, clone, coordinatorHarness, makeWatchInput } from './watch-slice-a/helpers.mjs'
import { validateFinishResult } from '../src/watch/validation.js'
import { WATCH_FINISH_CONTRACT, WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { WATCH_READ_MODEL_SHAPE } from '../src/watch/read-model.js'
import { WATCH_SOURCE_HEALTH } from '../src/watch/constants.js'
import { CONNECTED_FIXTURE_PROFILE, pinnedFixtureDefinitions } from './watch-audit-b-fixtures.mjs'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')
let finishPlugin
let projectEntries

before(async () => {
  finishPlugin = await importBound(path.join(WATCH_DIR, 'finish-plugin.js'))
  projectEntries = (await importBound(path.join(import.meta.dirname, '..', 'src', 'project-entries.js'))).projectEntries
})

const json = (value) => JSON.stringify(value)
const FIXTURE = await import('../src/watch/fixtures.js').then((module) => module.WATCH_SCHEDULE_MESSAGE_FIXTURES)
const FIXTURE_IDENTITY = Object.freeze({
  scheduleId: FIXTURE.scheduleId,
  occurrenceAt: FIXTURE.occurrenceAt,
  key: JSON.stringify([FIXTURE.scheduleId, FIXTURE.occurrenceAt]),
})

const REPLY = Object.freeze({
  source: 'slack:fixture',
  conversation: 'Subject: Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-24T08:12:00Z',
  excerpt: 'The Harbour Room is available; I have placed a hold.',
  evidence: 'message-id:<venue-1@example.com>',
})

const ONE_SELECTED = Object.freeze(['slack:fixture'])
const TWO_SELECTED = Object.freeze(['slack:fixture', 'slack:second'])
const FOUND_ONE = Object.freeze({ status: 'found', reply: REPLY, coverage: ONE_SELECTED })

function validationOutcome(args, selectedSources = ONE_SELECTED) {
  try {
    return { ok: true, value: validateFinishResult(clone(args), { selectedSources }) }
  } catch (error) {
    return { ok: false, code: error?.code, field: error?.field }
  }
}

function sourceEntry(id, health = WATCH_SOURCE_HEALTH.available, selected = true) {
  return { id, kind: id.split(':')[0], label: id, health, selected }
}

function mountFinishPlugin(selectedIds) {
  const calls = []
  let finishResponse
  const detail = {
    model: 'scheduled', watchId: 'w_fixture', statusChip: 'active', statusReason: 'created', cadence: null, lastCheck: null,
    instructions: null, stopRules: [],
    sources: selectedIds.map((id) => sourceEntry(id)),
    recentChecks: [], legacy: null,
  }
  const port = {
    async inspect(query) { calls.push({ method: 'inspect', query }); return { ok: true, detail } },
    async finish(req) {
      calls.push({ method: 'finish', req })
      if (finishResponse !== undefined) return finishResponse(req)
      return { ok: true, watchId: 'w_fixture', taskId: 't_fixture', runId: 'wr_fixture', identity: req.identity, outcome: req.result.status, stop: null }
    },
  }
  const defs = []
  const ctx = {
    get(name) { return name === 'fishballWatch' ? port : undefined },
    tools: { register(definition) { defs.push(definition); return () => {} } },
  }
  finishPlugin.apply(ctx)
  const events = [FIXTURE.event, FIXTURE.runtimeContextEvent]
  const session = { id: FIXTURE.sessionId, header: { agentPreset: 'fishball-watch', isSeeded: false }, snapshotEvents: () => events }
  const exec = { callId: 'call-finish', rootCallId: 'call-finish', agent: { id: FIXTURE.sessionId, session }, signal: new AbortController().signal }
  return {
    calls,
    finishCalls: () => calls.filter((call) => call.method === 'finish'),
    async invoke(args) {
      try { return { ok: true, value: await defs[0].execute(clone(args), exec) } } catch (error) {
        return { ok: false, thrown: error }
      }
    },
  }
}

function installLiveHealthy(h) {
  const services = {
    mcpManager: { list: () => [{ name: 'watch-fixture', configured: true, status: { state: 'connected', connectedAt: 1 } }] },
    tools: { getAll: () => pinnedFixtureDefinitions() },
  }
  const originalGet = h.ctx.get.bind(h.ctx)
  h.ctx.get = (name) => (Object.hasOwn(services, name) ? services[name] : originalGet(name))
  Object.assign(h.ctx, services)
}

test('M8 validation: found requires complete selected coverage; missing/incomplete/unselected refused, full accepted', () => {
  const full = validationOutcome(FOUND_ONE)
  assert.equal(full.ok, true, 'full found coverage accepted: ' + json(full))
  assert.deepEqual(full.value, { status: 'found', reply: { ...REPLY }, coverage: ['slack:fixture'] })

  for (const [label, args, selected, code] of [
    ['missing coverage field', { status: 'found', reply: REPLY }, ONE_SELECTED, WATCH_FINISH_REFUSAL.coverageIncomplete],
    ['empty coverage', { status: 'found', reply: REPLY, coverage: [] }, ONE_SELECTED, [WATCH_FINISH_REFUSAL.invalid, WATCH_FINISH_REFUSAL.coverageIncomplete]],
    ['incomplete multi-source coverage', { status: 'found', reply: REPLY, coverage: ['slack:fixture'] }, TWO_SELECTED, WATCH_FINISH_REFUSAL.coverageIncomplete],
    ['unselected coverage', { status: 'found', reply: REPLY, coverage: ['slack:fixture', 'slack:workspace'] }, ONE_SELECTED, WATCH_FINISH_REFUSAL.sourceNotSelected],
    ['duplicate coverage', { status: 'found', reply: REPLY, coverage: ['slack:fixture', 'slack:fixture'] }, ONE_SELECTED, WATCH_FINISH_REFUSAL.invalid],
    ['reply source unselected despite full coverage', { status: 'found', reply: { ...REPLY, source: 'slack:workspace' }, coverage: ['slack:fixture'] }, ONE_SELECTED, WATCH_FINISH_REFUSAL.sourceNotSelected],
  ]) {
    const outcome = validationOutcome(args, selected)
    assert.equal(outcome.ok, false, label + ' must be refused: ' + json(outcome))
    if (Array.isArray(code)) assert.ok(code.includes(outcome.code), label + ' refusal code: ' + json(outcome))
    else assert.equal(outcome.code, code, label + ' refusal code')
  }

  const twoFull = validationOutcome({ status: 'found', reply: { ...REPLY, source: 'slack:second' }, coverage: ['slack:second', 'slack:fixture'] }, TWO_SELECTED)
  assert.equal(twoFull.ok, true, 'full two-source coverage accepted: ' + json(twoFull))
})

test('M8 finish-plugin: found coverage follows the same contract and is forwarded to finish when complete', async () => {
  for (const [label, args, selected, code] of [
    ['missing coverage', { status: 'found', reply: REPLY }, ONE_SELECTED, WATCH_FINISH_REFUSAL.coverageIncomplete],
    ['incomplete coverage', { status: 'found', reply: REPLY, coverage: ['slack:fixture'] }, TWO_SELECTED, WATCH_FINISH_REFUSAL.coverageIncomplete],
    ['unselected coverage', { status: 'found', reply: REPLY, coverage: ['slack:fixture', 'slack:workspace'] }, ONE_SELECTED, WATCH_FINISH_REFUSAL.sourceNotSelected],
    ['duplicate coverage', { status: 'found', reply: REPLY, coverage: ['slack:fixture', 'slack:fixture'] }, ONE_SELECTED, WATCH_FINISH_REFUSAL.invalid],
  ]) {
    const fake = mountFinishPlugin(selected)
    const outcome = await fake.invoke(args)
    assert.equal(outcome.ok, true, label + ': plugin returns refusal: ' + String(outcome.value))
    assert.equal(outcome.value?.ok, false, label + ': refused not ack: ' + json(outcome.value))
    assert.equal(outcome.value?.code, code, label + ': plugin refusal code')
    assert.equal(fake.finishCalls().length, 0, label + ': never reaches finish')
    const validation = validationOutcome(args, selected)
    assert.equal(validation.code, outcome.value?.code, label + ': plugin and validation agree')
  }

  const fullFake = mountFinishPlugin(TWO_SELECTED)
  const fullArgs = { status: 'found', reply: { ...REPLY, source: 'slack:second' }, coverage: ['slack:second', 'slack:fixture'] }
  const fullOutcome = await fullFake.invoke(fullArgs)
  assert.equal(fullOutcome.value?.ok, true, 'full coverage reaches finish: ' + json(fullOutcome.value))
  assert.equal(fullFake.finishCalls().length, 1)
  assert.deepEqual(fullFake.finishCalls()[0].req.result, fullArgs, 'normalized found result forwards reply+coverage')
})

test('Minor 2: one shared finish validator gives validation and finish-plugin identical ignored-key and closed-schema behavior', async () => {
  const ignoredTop = Object.fromEntries(WATCH_FINISH_CONTRACT.ignoredArgumentKeys.map((key) => [key, 'spoof-' + key]))
  const args = {
    ...FOUND_ONE,
    ...ignoredTop,
    reply: { ...REPLY, ...Object.fromEntries(WATCH_FINISH_CONTRACT.ignoredArgumentKeys.map((key) => [key, 'reply-spoof-' + key])) },
  }
  const validation = validationOutcome(args)
  assert.equal(validation.ok, true, 'validation accepts ignored id keys: ' + json(validation))
  assert.deepEqual(validation.value, FOUND_ONE, 'validation strips ignored top-level and reply keys')
  const fake = mountFinishPlugin(ONE_SELECTED)
  const plugin = await fake.invoke(args)
  assert.equal(plugin.value?.ok, true, 'plugin accepts ignored id keys: ' + json(plugin.value))
  assert.deepEqual(fake.finishCalls()[0].req.result, validation.value, 'plugin forwards the same stripped result as validation')
  assert.deepEqual(fake.finishCalls()[0].req.result, FOUND_ONE)

  const invalidCases = [
    ['unexpected top-level key', { ...FOUND_ONE, extra: 'not allowed' }],
    ['unexpected reply key', { ...FOUND_ONE, reply: { ...REPLY, extra: 'not allowed' } }],
    ['missing excerpt', { status: 'found', reply: { ...REPLY, excerpt: undefined }, coverage: ONE_SELECTED }],
    ['bad status', { status: 'maybe' }],
  ]
  for (const [label, bad] of invalidCases) {
    const v = validationOutcome(bad)
    assert.equal(v.ok, false, label + ': validation refuses')
    const pluginFake = mountFinishPlugin(ONE_SELECTED)
    const p = await pluginFake.invoke(bad)
    assert.equal(p.value?.ok, false, label + ': plugin refuses: ' + json(p.value))
    assert.equal(p.value?.code, v.code, label + ': same refusal code across entries')
    assert.equal(pluginFake.finishCalls().length, 0, label + ': refused before finish')
  }
})

test('M8 coordinator finish: found requires complete selected coverage; refusals commit no run and full coverage is accepted', async (t) => {
  {
    const h = await coordinatorHarness(t)
    installLiveHealthy(h)
    const a = await activeWatch(h)

    const missing = await h.service.watch.finish(a.request({ status: 'found', reply: REPLY }))
    assert.equal(missing.ok, false, 'found missing coverage refused: ' + json(missing))
    assert.equal(missing.code, WATCH_FINISH_REFUSAL.coverageIncomplete)
    assert.equal(missing.field, 'result.coverage')

    const unselected = await h.service.watch.finish(a.request({ status: 'found', reply: REPLY, coverage: ['slack:fixture', 'slack:workspace'] }))
    assert.equal(unselected.ok, false, 'found unselected coverage refused: ' + json(unselected))
    assert.equal(unselected.code, WATCH_FINISH_REFUSAL.sourceNotSelected)
    assert.equal(unselected.field, 'result.coverage')

    assert.equal(h.watch(a.taskId).runs.length, 0, 'refused found coverage commits no run')
    assert.equal(h.delivered.length, 0, 'refused found coverage notifies nobody')
    assert.equal(h.callsOf('edit').length, 0, 'refused found coverage pauses nothing')

    const accepted = await h.service.watch.finish(a.request(FOUND_ONE))
    assert.equal(accepted.ok, true, 'found with full coverage accepted: ' + json(accepted))
    assert.equal(accepted.outcome, 'found')
    assert.equal(h.watch(a.taskId).runs.length, 1)
    assert.equal(h.watch(a.taskId).lastRun.outcome, 'found')
    assert.equal(h.delivered.length, 1, 'accepted found notifies once')
  }
  {
    const h = await coordinatorHarness(t, {
      coordinatorOptions: {
        sourceHealth: (source) => (TWO_SELECTED.includes(source) ? WATCH_SOURCE_HEALTH.available : WATCH_SOURCE_HEALTH.unavailable),
      },
    })
    installLiveHealthy(h)
    const input = makeWatchInput({ lookIn: { sources: ['slack:fixture', 'slack:second'], guidance: 'Search both sources' } })
    const a = await activeWatch(h, { input })
    const incomplete = await h.service.watch.finish(a.request({ status: 'found', reply: REPLY, coverage: ['slack:fixture'] }))
    assert.equal(incomplete.ok, false, 'incomplete multi-source found coverage refused: ' + json(incomplete))
    assert.equal(incomplete.code, WATCH_FINISH_REFUSAL.coverageIncomplete)
    assert.equal(h.watch(a.taskId).runs.length, 0)
    const complete = await h.service.watch.finish(a.request({ status: 'found', reply: { ...REPLY, source: 'slack:second' }, coverage: ['slack:second', 'slack:fixture'] }))
    assert.equal(complete.ok, true, 'complete two-source coverage accepted: ' + json(complete))
    assert.equal(complete.outcome, 'found')
  }
})

test('Minor 7: read model lastCheck uses state consistently (no runState drift)', async (t) => {
  assert.ok(Array.isArray(WATCH_READ_MODEL_SHAPE.lastCheck), 'lastCheck shape listed')
  assert.ok(WATCH_READ_MODEL_SHAPE.lastCheck.includes('state'), 'shape lastCheck uses state')
  assert.equal(WATCH_READ_MODEL_SHAPE.lastCheck.includes('runState'), false, 'shape lastCheck has no runState')

  const h = await coordinatorHarness(t)
  installLiveHealthy(h)
  const a = await activeWatch(h)
  const ack = await h.service.watch.finish(a.request({ status: 'none', coverage: ['slack:fixture'] }))
  assert.equal(ack.ok, true, 'none finish precondition: ' + json(ack))
  const inspected = await h.service.watch.inspect({ taskId: a.taskId })
  assert.equal(inspected.detail.lastCheck.state, 'succeeded')
  assert.equal(inspected.detail.lastCheck.outcome, 'none')
  assert.equal(Object.hasOwn(inspected.detail.lastCheck, 'runState'), false, 'detail lastCheck has no runState')
  assert.equal(Object.hasOwn(inspected.detail.recentChecks[0], 'runState'), false)
})

test('Minor 1: taskboard_watch_pause/resume accept optional expectedVersion and pass it through', async () => {
  const calls = []
  const service = {
    async watchPause(...args) { calls.push(['pause', clone(args)]); return { ok: true, marker: 'paused' } },
    async watchResume(...args) { calls.push(['resume', clone(args)]); return { ok: true, marker: 'resumed' } },
    async watchConvert(...args) { calls.push(['convert', clone(args)]); return { ok: true, marker: 'converted' } },
  }
  const agent = { id: 'agent-main' }
  const identity = { role: 'main', sessionId: 'main-session' }
  const defs = projectEntries({ service, agent, identity, ownerWords: async () => [] })
  const find = (name) => { const tool = defs.find((entry) => entry.name === name); assert.ok(tool, name + ' mounted'); return tool }
  const pause = find('taskboard_watch_pause')
  const resume = find('taskboard_watch_resume')
  for (const tool of [pause, resume]) {
    const keys = Object.keys(tool.parameters?.properties ?? tool.parameters).sort()
    assert.deepEqual(keys, ['expectedVersion', 'id'], tool.name + ' fields accept expectedVersion')
  }

  const paused = await pause.execute({ id: 't_1', expectedVersion: 5 }, { agent, callId: 'call-pause' })
  assert.equal(paused.ok, true, 'pause with expectedVersion: ' + json(paused))
  assert.deepEqual(calls[0], ['pause', [{ id: 't_1', expectedVersion: 5 }, { role: 'main', projectId: 'p_default' }]],
    'pause passes expectedVersion through with trusted scope')
  const resumed = await resume.execute({ id: 't_2', expectedVersion: 7 }, { agent, callId: 'call-resume' })
  assert.equal(resumed.ok, true, 'resume with expectedVersion: ' + json(resumed))
  assert.deepEqual(calls[1], ['resume', [{ id: 't_2', expectedVersion: 7 }, { role: 'main', projectId: 'p_default' }]],
    'resume passes expectedVersion through with trusted scope')

  const plainPause = await pause.execute({ id: 't_3' }, { agent })
  assert.equal(plainPause.ok, true)
  assert.deepEqual(calls[2], ['pause', [{ id: 't_3' }, { role: 'main', projectId: 'p_default' }]],
    'expectedVersion stays optional')
  const plainResume = await resume.execute({ id: 't_4' }, { agent })
  assert.equal(plainResume.ok, true)
  assert.deepEqual(calls[3], ['resume', [{ id: 't_4' }, { role: 'main', projectId: 'p_default' }]])

  const extra = await pause.execute({ id: 't_5', expectedVersion: 2, surprise: true }, { agent })
  assert.equal(extra.ok, false)
  assert.equal(extra.code, 'invalid-input')
  assert.equal(extra.field, 'surprise')
  assert.equal(calls.length, 4, 'extra key still rejected before service')
})