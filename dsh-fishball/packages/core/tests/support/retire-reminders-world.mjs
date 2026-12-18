/**
 * Non-invasive real-system tracing extension for F01 black-box verification (dsh-world).
 * Loaded by dsh-world-child.mjs BEFORE runProfile() boots fishball-core/main, so every
 * real filesystem access, timer registration, tool registration, wake source registration,
 * and wake enqueue from startup onward is observed without altering or mocking behavior.
 */
import fs from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire, registerHooks, syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { RETIRE_F01 as F } from './retire-reminders-constants.mjs'

const TRACE = {
  fsAccesses: [],
  fsProbeAccesses: [],
  toolRegistrations: [],
  wakeSources: [],
  enqueuedWakes: [],
  coreTimers: [],
  coreTimersFired: [],
}
globalThis[F.trace.globalKey] = TRACE

const REMINDERS_BASENAME = F.remindersStore.file
const PROBE_BASENAME = F.remindersStore.probeFile
const CORE_SRC_MARKER = F.coreSrcDir
const CORE_SRC_URL = pathToFileURL(F.coreSrcDir).href

function pathStringOf(arg) {
  if (typeof arg === 'string') return arg
  if (arg instanceof URL) {
    try { return fileURLToPath(arg) } catch { return arg.href }
  }
  if (Buffer.isBuffer(arg)) return arg.toString(F.storage.encoding)
  return null
}

function classifyFsPaths(args) {
  const matchedReminders = []
  const matchedProbe = []
  for (const arg of args.slice(0, 2)) {
    const raw = pathStringOf(arg)
    if (!raw) continue
    const base = path.basename(raw)
    if (base === REMINDERS_BASENAME || raw.includes(REMINDERS_BASENAME)) matchedReminders.push(raw)
    if (base === PROBE_BASENAME || raw.includes(PROBE_BASENAME)) matchedProbe.push(raw)
  }
  return { matchedReminders, matchedProbe }
}

function firstRelevantFrame(stack) {
  const lines = String(stack ?? '').split('\n').slice(1)
  return lines.find((line) => !line.includes('retire-reminders-world.mjs'))?.trim() ?? ''
}

function recordFs(api, args) {
  const { matchedReminders, matchedProbe } = classifyFsPaths(args)
  if (!matchedReminders.length && !matchedProbe.length) return
  const entry = {
    api,
    paths: matchedReminders.length ? matchedReminders : matchedProbe,
    at: Date.now(),
    frame: firstRelevantFrame(new Error().stack),
  }
  if (matchedReminders.length) TRACE.fsAccesses.push(entry)
  if (matchedProbe.length) TRACE.fsProbeAccesses.push(entry)
}

function wrapFsFn(label, original) {
  const wrapped = function (...args) {
    recordFs(label, args)
    return original.apply(this, args)
  }
  for (const key of Reflect.ownKeys(original)) {
    if (key === 'length' || key === 'name' || key === 'prototype') continue
    const desc = Object.getOwnPropertyDescriptor(original, key)
    if (!desc) continue
    if (key === 'native' && typeof original.native === 'function') {
      const origNative = original.native
      Object.defineProperty(wrapped, 'native', {
        ...desc,
        value: function (...args) {
          recordFs(label + '.native', args)
          return origNative.apply(this, args)
        },
      })
    } else {
      Object.defineProperty(wrapped, key, desc)
    }
  }
  return wrapped
}

// Wrap both CJS and ESM-synced fs / fs.promises methods before runProfile() loads core.
{
  const req = createRequire(import.meta.url)
  const cjsFs = req('node:fs')
  const cjsFsPromises = req('node:fs/promises')
  for (const name of F.trace.fsMethods) {
    const original = cjsFs[name]
    if (typeof original !== 'function') continue
    cjsFs[name] = wrapFsFn('fs.' + name, original)
  }
  for (const name of F.trace.fsPromiseMethods) {
    const original = cjsFsPromises[name]
    if (typeof original !== 'function') continue
    const wrapped = wrapFsFn('fs.promises.' + name, original)
    cjsFsPromises[name] = wrapped
    if (cjsFs.promises && typeof cjsFs.promises[name] === 'function') cjsFs.promises[name] = wrapped
  }
  syncBuiltinESMExports()
}

function isCoreStack(stack) {
  return stack.includes(CORE_SRC_MARKER) || stack.includes(CORE_SRC_URL)
}

// Observe real timers scheduled or fired from fishball-core/src without altering timing. The retired
// engine's modules are gone, so a timer is judged by when it fires (`at + delay`), not by its file.
let probeCallback
{
  const origSetTimeout = globalThis.setTimeout
  const origSetInterval = globalThis.setInterval
  const wrapTimer = (kind, orig) => function (callback, delay, ...args) {
    const stack = new Error().stack ?? ''
    const probe = callback === probeCallback
    if ((!probe && !isCoreStack(stack)) || typeof callback !== 'function') return orig.call(this, callback, delay, ...args)
    const entry = {
      probe,
      kind,
      delay: typeof delay === 'number' ? delay : 0,
      at: Date.now(),
      frame: firstRelevantFrame(stack),
    }
    TRACE.coreTimers.push(entry)
    return orig.call(this, function (...cbArgs) {
      TRACE.coreTimersFired.push({ ...entry, firedAt: Date.now() })
      return callback.apply(this, cbArgs)
    }, delay, ...args)
  }
  globalThis.setTimeout = wrapTimer(F.timing.timeoutKind, origSetTimeout)
  globalThis.setInterval = wrapTimer(F.timing.intervalKind, origSetInterval)
}

// Observe real tool registrations on DSH's ToolsService with implementation-source attribution.
{
  const { ToolsService } = await importRuntime('dsh-tools')
  const origRegister = ToolsService.prototype.register
  ToolsService.prototype.register = function (tool, ...rest) {
    const stack = new Error().stack ?? ''
    const caller = this?.caller
    TRACE.toolRegistrations.push({
      name: tool?.name ?? null,
      callerName: caller?.plugin?.name ?? caller?.name ?? null,
      fromFishballCore: isCoreStack(stack),
      fromNativeDshSchedule: stack.includes(F.nativeSchedule.packageFragment),
      frame: firstRelevantFrame(stack),
    })
    return origRegister.call(this, tool, ...rest)
  }
}

// Observe real wake driver registerSource calls and queue.enqueue calls without altering behavior.
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context)
    if (loaded.format !== F.trace.hookFormat || !loaded.source) return loaded
    const text = typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source).toString(F.storage.encoding)
    if (url.endsWith(F.trace.driverSuffix) && text.includes(F.trace.driverExportDecl)) {
      const patched = text.replace(F.trace.driverExportDecl, F.trace.driverInternalDecl) +
        '\nexport function createWakeDriver(options) {\n' +
        '  const driver = __fbtestOrigCreateWakeDriver(options)\n' +
        '  const origRegisterSource = driver.registerSource\n' +
        '  return Object.freeze({\n' +
        '    ...driver,\n' +
        '    registerSource(source) {\n' +
        '      globalThis[' + JSON.stringify(F.trace.globalKey) + ']?.wakeSources.push({\n' +
        '        origin: source?.origin ?? null,\n' +
        '        keys: Object.keys(source ?? {}).sort(),\n' +
        '      })\n' +
        '      return origRegisterSource(source)\n' +
        '    },\n' +
        '  })\n' +
        '}\n'
      return { ...loaded, source: patched }
    }
    if (url.endsWith(F.trace.queueSuffix) && text.includes(F.trace.queueExportDecl)) {
      const patched = text.replace(F.trace.queueExportDecl, F.trace.queueInternalDecl) +
        '\nexport function createWakeQueue(options) {\n' +
        '  const queue = __fbtestOrigCreateWakeQueue(options)\n' +
        '  const origEnqueue = queue.enqueue\n' +
        '  return Object.freeze({\n' +
        '    ...queue,\n' +
        '    enqueue(items) {\n' +
        '      const list = Array.isArray(items) ? items : [items]\n' +
        '      for (const item of list) {\n' +
        '        globalThis[' + JSON.stringify(F.trace.globalKey) + ']?.enqueuedWakes.push({\n' +
        '          origin: item?.origin ?? null,\n' +
        '          source: item?.source ?? null,\n' +
        '          key: item?.key ?? null,\n' +
        '          wake: item?.wake ?? null,\n' +
        '          summary: typeof item?.summary === "string" ? item.summary : null,\n' +
        '        })\n' +
        '      }\n' +
        '      return origEnqueue(items)\n' +
        '    },\n' +
        '  })\n' +
        '}\n'
      return { ...loaded, source: patched }
    }
    return loaded
  },
})

// Install observers before the first core imports, including the test extension’s.
const { messageIdOf } = await import('../../src/events/index.js')
const { FIRST_OWNER_CONTEXT, PERSONA_ROLE } = await import('../../src/persona.js')
const { ops: coreOps, prepare: corePrepare, ready } = await import('./core-world-ext.mjs')
export { ready }
export const prepare = corePrepare

export function ops(input) {
  const { ctx, world } = input
  const base = coreOps(input)
  async function stageInbox(sessionId, messages) {
    const { freezeMessage } = await importRuntime('dsh-llm')
    const agent = await world.agentOf(sessionId)
    for (const { id, source, text } of messages) {
      agent.inbox.append(F.legacyConnector.inboxTarget, freezeMessage({
        id, role: F.directReply.userRole, source, content: [{ type: F.directReply.textBlockType, text }],
      }))
    }
    await ctx.sessions.flush(agent.session)
    return [...agent.inbox.nextTurn, ...agent.inbox.nextStep].map((m) => m.id)
  }
  return {
    ...base,
    async traceSnapshot({ sessionId } = {}) {
      const profileHome = ctx.get(F.host.profileService)?.home ?? null
      const remindersPath = profileHome ? path.join(profileHome, F.remindersStore.dir, F.remindersStore.file) : null
      const agent = sessionId ? await world.agentOf(sessionId) : null
      return {
        profileHome,
        remindersPath,
        fsAccesses: [...TRACE.fsAccesses],
        fsProbeAccesses: [...TRACE.fsProbeAccesses],
        toolRegistrations: [...TRACE.toolRegistrations],
        wakeSources: [...TRACE.wakeSources],
        enqueuedWakes: [...TRACE.enqueuedWakes],
        coreTimers: [...TRACE.coreTimers],
        coreTimersFired: [...TRACE.coreTimersFired],
        nativeScheduleServicePresent: Boolean(ctx.get(F.nativeSchedule.serviceName)),
        managerTools: agent ? ctx.tools.getAll(agent).map((t) => t.name).sort() : null,
        globalTools: ctx.tools.getAll().map((t) => t.name).sort(),
      }
    },
    async probeFsTrace({ filePath }) {
      const content = await readFile(filePath, F.storage.encoding)
      await new Promise((resolve) => {
        probeCallback = resolve
        setTimeout(probeCallback, F.timing.pollMs)
      })
      probeCallback = undefined
      return { length: content.length, fsProbeAccesses: [...TRACE.fsProbeAccesses] }
    },
    captureExitTrace() {
      // Snapshot after shutdown, not just before disposal while IPC is still available.
      const file = path.join(ctx.get(F.host.profileService).home, F.trace.exitFile)
      process.once('exit', () => fs.writeFileSync(file, JSON.stringify(TRACE)))
      return file
    },
    async executeManagerTools({ sessionId, calls }) {
      const agent = await world.agentOf(sessionId)
      const signal = new AbortController().signal
      const outcomes = []
      for (const [index, entry] of calls.entries()) {
        const callId = F.forcedCalls.callPrefix + index
        const batch = await agent.ctx.tools.execute({
          calls: [{ type: F.forcedCalls.callType, id: callId, name: entry.name, arguments: JSON.stringify(entry.args ?? {}) }],
          signal,
          agent,
        })
        const result = batch.results[0]?.result
        const text = (result?.content ?? []).filter((b) => b.type === F.directReply.textBlockType).map((b) => b.text).join('')
        outcomes.push({ name: entry.name, isError: Boolean(result?.isError), text })
      }
      return outcomes
    },
    async steerMessage({ sessionId, id, source, text }) {
      const { freezeMessage } = await importRuntime('dsh-llm')
      const agent = await world.agentOf(sessionId)
      const msg = freezeMessage({ id, role: F.directReply.userRole, source, content: [{ type: F.directReply.textBlockType, text }] })
      agent.steer(msg)
      return { id: msg.id }
    },
    async liveInboxIds({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      return [...agent.inbox.nextTurn, ...agent.inbox.nextStep].map((m) => m.id)
    },
    async stageConnectorLegacyCopy({ sessionId, key, eventId, targetId, type, text }) {
      const legacyId = messageIdOf(key)
      const source = { kind: F.legacyConnector.eventKind, events: [{ key, eventId, type, targetId }] }
      const inboxAfterStage = await stageInbox(sessionId, [{ id: legacyId, source, text }])
      return { legacyId, inboxAfterStage }
    },
    /** Leaves never-admitted messages in the durable inbox, as a process stopped before releasing them would. */
    async stagePending({ sessionId, messages }) {
      return stageInbox(sessionId, messages)
    },
    async readWakeQueueFile() {
      const profileHome = ctx.get(F.host.profileService)?.home
      if (!profileHome) return null
      const matches = await Array.fromAsync(fs.promises.glob(F.storage.wakeQueueGlob, { cwd: profileHome }))
      if (!matches.length) return null
      const full = path.join(profileHome, matches[0])
      return { path: full, state: JSON.parse(await readFile(full, F.storage.encoding)) }
    },
    readPersonaExports() {
      return { role: PERSONA_ROLE, firstOwnerContext: FIRST_OWNER_CONTEXT }
    },
  }
}