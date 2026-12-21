// Isolated host-capability proof for the scheduled fresh-session Watch design.
// Boots DSH 0.3.0-rc.2 in-process on a throwaway DSH_HOME with a scripted model.
// No real profile, credentials, network, main DSH or Fishball instance is touched.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const RUNTIME = process.env.WATCH_SPIKE_RUNTIME ?? path.join(os.homedir(), 'Library/Application Support/DSH/data/versions/0.3.0-rc.2/node_modules')
const HERE = import.meta.dirname
const ALLOWED = ['watch_finish', 'mcp__docs__search_documents', 'mcp__docs__read_document', 'mcp__slack__search_messages', 'mcp__calendar__list_events']
const DENIED = ['mcp__docs__share_document', 'mcp__docs__delete_document', 'mcp__slack__post_message', 'write', 'edit', 'bash', 'subagent', 'message_user', 'schedule_create', 'taskboard_read', 'ask_user_question']
const PROVIDER = 'watch-spike'
const MODEL = 'spike-model'
const P = 'watch-spike'
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-spike-'))
const ws = path.join(home, 'workspace')
fs.mkdirSync(ws, { recursive: true })
process.env.DSH_HOME = home
process.env.DSH_TELEMETRY_DISABLED = '1'
process.env.WATCH_SPIKE_RUNTIME = RUNTIME
process.env.WATCH_SPIKE_ALLOWLIST = ALLOWED.join(',')

const until = async (predicate, timeoutMs = 15000, stepMs = 25) => {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) { if (await predicate()) return true; await sleep(stepMs) }
  return Boolean(await predicate())
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const load = (spec) => import(pathToFileURL(path.join(RUNTIME, spec)).href)
const redact = (value) => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'string' ? item.replaceAll(home, '<tmp-home>') : item))
const result = { runtime: RUNTIME.replace(os.homedir(), '~'), startedAt: new Date().toISOString(), checks: {}, errors: [] }
let ctx
let shutdown
let exitCode = 0
try {
  const { runProfile, initializeProfileFromDefault } = await load('@deepseek-ai/dsh/lib/profile-boot.js')
  const { loadLayeredEnv } = await load('@deepseek-ai/dsh-app-boot/lib/index.js')
  initializeProfileFromDefault('watchspike', 'web', home)
  const overlay = path.join(home, 'watch-spike.patch.yml')
  fs.writeFileSync(overlay, JSON.stringify([
    { id: 'agent-default-model', config: { provider: PROVIDER, model: MODEL } },
    { insert: [
      { id: 'watch-spike-llm', name: path.join(HERE, 'fake-llm.mjs') },
      { id: 'preset-fishball-watch', name: '@deepseek-ai/dsh-agent-preset', config: {
        id: 'fishball-watch', name: 'Fishball Watch', description: 'Spike-only fresh-session Watch preset.', order: 920,
        plugins: [{ id: 'watch-spike-preset-tools', name: path.join(HERE, 'watch-preset.mjs') }],
      } },
    ] },
  ], null, 2))
  const booted = await runProfile({ environment: loadLayeredEnv('dsh'), profile: 'watchspike', patchFiles: [overlay], args: ['--no-open', '--port', '0'] })
  ctx = booted.ctx
  shutdown = booted.shutdown
  if (!await until(() => ctx.get('schedule') !== undefined && ctx.get('sessionController') !== undefined && ctx.get('agentPresets') !== undefined, 20000)) {
    throw new Error('host services did not become ready')
  }
  result.checks.boot = {
    schedule: ctx.get('schedule')?.constructor?.name ?? null,
    sessionController: ctx.get('sessionController')?.constructor?.name ?? null,
    presets: (await ctx.agentPresets.list()).map((preset) => ({ id: preset.id, broken: preset.broken ?? null })),
  }

  const toolCalls = []
  const fakeTool = (name, tag = 'global') => ({
    name, description: 'Spike stand-in for ' + name,
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute() { toolCalls.push({ name, tag }); return tag + ':' + name },
  })
  for (const name of ALLOWED.filter((n) => n !== 'watch_finish')) ctx.tools.register(fakeTool(name, 'mcp-allowed'))
  for (const name of DENIED) ctx.tools.register(fakeTool(name, 'global-denied'))
  ctx.tools.register(fakeTool('watch_finish', 'global-decoy'))

  const schedule = ctx.get('schedule')
  const changed = []
  let trackedId = null
  ctx.on('schedule/changed', () => {
    const entry = { at: Date.now(), trackedId }
    changed.push(entry)
    if (trackedId !== null) {
      void schedule.view({ id: trackedId }).then((view) => {
        entry.afterEvent = { status: view.status ?? null, hasLastDelivery: view.lastDelivery !== undefined, targetSessionId: view.lastDelivery?.targetSessionId ?? null, scheduledAt: view.scheduledAt ?? null }
      }).catch((error) => { entry.viewError = String(error?.message ?? error) })
    }
  })

  // 1. Validate the design-shaped daily-window RRULE and UNTIL, then remove it before it can fire.
  const tz = 'Pacific/Auckland'
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const pick = (type) => parts.find((part) => part.type === type)?.value
  const localDate = new Date(Date.UTC(Number(pick('year')), Number(pick('month')) - 1, Number(pick('day')) + 2))
  const y = localDate.getUTCFullYear(), m = String(localDate.getUTCMonth() + 1).padStart(2, '0'), d = String(localDate.getUTCDate()).padStart(2, '0')
  const basic = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const offsetAt = (utcMs, zone) => {
    const fp = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(utcMs))
    const get = (type) => Number(fp.find((part) => part.type === type)?.value)
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - utcMs
  }
  const localToUtc = (year, month, day, hour, minute, second, zone) => {
    const guess = Date.UTC(year, month - 1, day, hour, minute, second)
    return new Date(guess - offsetAt(guess, zone))
  }
  const untilUtc = localToUtc(Number(y), Number(m), Number(d), 23, 59, 59, tz)
  const designRrule = `DTSTART;TZID=${tz}:${y}${m}${d}T090000\nRRULE:FREQ=DAILY;BYHOUR=9,10,11,12,13,14,15,16,17,18,19,20;BYMINUTE=0;UNTIL=${basic(untilUtc)}`
  const designEntry = await schedule.create({
    title: 'Watch design cadence validation',
    prompt: 'Spike probe: validate design cadence (watch_id=w_spike_design).',
    timing: { kind: 'rrule', rrule: designRrule },
    target: { kind: 'new', create: { cwd: ws, agentPreset: 'fishball-watch' } },
  })
  const designDeleted = await schedule.edit({ id: designEntry.id, action: 'delete' })
  result.checks.designCadence = {
    rrule: designEntry.rrule, scheduledAt: designEntry.scheduledAt, status: designEntry.status,
    target: designEntry.target, involvedSessionIds: designEntry.involvedSessionIds,
    hasLastDelivery: designEntry.lastDelivery !== undefined, deleted: designDeleted.deleted === true,
  }

  // 2. Check whether schedule.create validates a non-empty but nonexistent preset.
  const unknownEntry = await schedule.create({
    title: 'Watch missing preset probe',
    prompt: 'Spike probe: missing preset.',
    timing: { kind: 'rrule', rrule: `DTSTART:${basic(new Date(Date.now() + 86_400_000))}\nRRULE:FREQ=DAILY;COUNT=1` },
    target: { kind: 'new', create: { cwd: ws, agentPreset: 'preset-that-does-not-exist' } },
  })
  const unknownDeleted = await schedule.edit({ id: unknownEntry.id, action: 'delete' })
  let emptyPresetError = null
  try { await schedule.create({ title: 'empty preset', prompt: 'probe', timing: { kind: 'rrule', rrule: `DTSTART:${basic(new Date(Date.now() + 86_400_000))}\nRRULE:FREQ=DAILY;COUNT=1` }, target: { kind: 'new', create: { agentPreset: '' } } }) } catch (error) { emptyPresetError = { code: error?.code ?? null, message: error?.message ?? String(error) } }
  result.checks.presetValidation = {
    unknownPresetAcceptedAtCreate: unknownEntry.status === 'active',
    unknownTarget: unknownEntry.target, unknownDeleted: unknownDeleted.deleted === true,
    emptyPresetRejected: emptyPresetError,
  }

  // 3. Fast real timed delivery to a fresh fishball-watch session.
  globalThis.__watchSpikeResult = undefined
  globalThis.__watchSpikeModel ??= { requests: [], steps: new Map() }
  globalThis.__watchSpikeModel.requests.length = 0
  globalThis.__watchSpikeModel.steps.clear()
  const due = new Date(Date.now() + 4000)
  const marker = 'watch_id=w_spike_fast_marker'
  const prompt = `Spike scheduled Watch check. ${marker}. Return watch_finish with status none.`
  const created = await schedule.create({
    title: 'Watch spike fresh session',
    prompt,
    timing: { kind: 'rrule', rrule: `DTSTART:${basic(due)}\nRRULE:FREQ=DAILY;COUNT=1` },
    target: { kind: 'new', create: { cwd: ws, agentPreset: 'fishball-watch' } },
  })
  trackedId = created.id
  result.checks.created = {
    keys: Object.keys(created).sort(), id: created.id, kind: created.kind, title: created.title, prompt: created.prompt,
    rrule: created.rrule, scheduledAt: created.scheduledAt, status: created.status, target: created.target,
    involvedSessionIds: created.involvedSessionIds, hasLastDelivery: created.lastDelivery !== undefined,
  }
  const gotResult = await until(() => globalThis.__watchSpikeResult !== undefined, 20000)
  const gotReceipt = await until(() => {
    return schedule.view({ id: created.id }).then((view) => view.lastDelivery !== undefined)
  }, 10000)
  if (!gotResult) throw new Error('watch_finish was not called')
  if (!gotReceipt) throw new Error('delivery receipt was not written')
  const toolResult = globalThis.__watchSpikeResult
  const sessionId = toolResult.sessionId
  const agent = ctx.agents.get(sessionId) ?? (await ctx.get('sessionController').agents.resolveAgent(sessionId)).agent
  await until(() => agent.status === 'idle', 10000)
  const view = await schedule.view({ id: created.id })
  const history = await schedule.history({ id: created.id, limit: 10 })
  const events = agent.session.snapshotEvents()
  const userMessages = events.filter((event) => event.type === 'user/message').map((event) => ({ source: event.data.source, text: event.data.content.filter((block) => block.type === 'text').map((block) => block.text).join('') }))
  const toolResults = events.filter((event) => event.type === 'tool/result').map((event) => ({ type: event.type, keys: Object.keys(event.data), callId: event.data.message?.toolCallId ?? event.data.callId ?? null, text: event.data.message?.content?.filter((block) => block.type === 'text').map((block) => block.text).join('') ?? null, isError: event.data.message?.isError ?? event.data.error != null }))
  const requests = globalThis.__watchSpikeModel.requests.filter((request) => request.sessionId === sessionId && request.purpose === null)
  result.checks.delivered = {
    dueAt: due.toISOString(),
    scheduleChangedEvents: changed.length,
    scheduleChangedSnapshots: changed.map((entry) => ({ trackedId: entry.trackedId, afterEvent: entry.afterEvent ?? null, viewError: entry.viewError ?? null })),
    view: { id: view.id, status: view.status, scheduledAt: view.scheduledAt, target: view.target, involvedSessionIds: view.involvedSessionIds, lastDelivery: view.lastDelivery ?? null },
    history,
    session: {
      id: sessionId, header: agent.session.header, eventTypes: events.map((event) => event.type),
      userMessages, toolResults, requests,
    },
    watchFinish: toolResult,
    fakeToolCalls: toolCalls,
    requestTools: requests.map((request) => request.toolNames),
  }
  result.checks.assumptions = {
    allowedOnlyAtModel: requests.length > 0 && requests.every((request) => request.toolNames.slice().sort().join(',') === ALLOWED.slice().sort().join(',')),
    deniedToolBlocked: !toolCalls.some((call) => call.name === 'mcp__docs__share_document'),
    presetWatchFinishShadowsDecoy: !toolCalls.some((call) => call.tag === 'global-decoy' && call.name === 'watch_finish'),
    sessionInReceipt: view.lastDelivery?.targetSessionId === sessionId,
    occurrenceMatchesReceipt: toolResult.occurrenceAt === view.lastDelivery?.scheduledAt,
    scheduleIdMatches: toolResult.scheduleId === created.id && toolResult.prompt === prompt,
    spoofedArgsIgnoredForIdentity: toolResult.argsSeen.watchId === 'spoofed-watch' && toolResult.argsSeen.occurrenceAt === '1999-01-01T00:00:00.000Z' && toolResult.occurrenceAt === view.lastDelivery?.scheduledAt,
    freshSession: agent.session.header.agentPreset === 'fishball-watch' && agent.session.header.isSeeded === false && agent.session.header.parentSession === undefined && agent.session.header.delegationDepth === undefined && userMessages.filter((message) => message.source?.kind === 'schedule').length === 1 && userMessages.every((message) => ['schedule', 'runtime-context'].includes(message.source?.kind)),
    scheduleServiceVisibleFromPresetTool: toolResult.hasScheduleService === true && toolResult.scheduleApi === true,
  }
} catch (error) {
  result.errors.push({ name: error?.name ?? null, code: error?.code ?? null, message: error?.message ?? String(error), stack: String(error?.stack ?? '').split('\n').slice(0, 8).join('\n') })
  exitCode = 1
} finally {
  result.finishedAt = new Date().toISOString()
  const output = redact(result)
  const evidencePath = process.env.WATCH_SPIKE_EVIDENCE ?? path.join(HERE, 'evidence.json')
  fs.writeFileSync(evidencePath, JSON.stringify(output, null, 2) + '\n')
  console.log(JSON.stringify(output, null, 2))
  try {
    if (typeof shutdown === 'function') await Promise.race([shutdown(), sleep(3000)])
    else if (typeof shutdown?.shutdown === 'function') await Promise.race([shutdown.shutdown(), sleep(3000)])
  } catch (error) { console.error('shutdown:', error?.message ?? error) }
  if (process.env.WATCH_SPIKE_KEEP === '1') console.error('kept temp home:', home)
  else fs.rmSync(home, { recursive: true, force: true })
  process.exit(exitCode)
}
