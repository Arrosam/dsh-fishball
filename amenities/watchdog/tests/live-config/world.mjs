/**
 * The watchdog live-config world: the real row (amenities/watchdog/index.js, bound to
 * the SDK under test) mounted as one loader row on the SDK's real cordis + cordis-plugin-loader, so a
 * settings change is `loader.update(id, {config})` exactly as DSH's settings service commits it.
 * The root carries the services the implementer relayed as the row's surface: `sessionController`
 * (required, unread), `profileContext` (a temp home: briefs.json lives under it), and fake
 * `dshConnectorSessions` (a session the fixture principal manages, an empty bounded read that is
 * recorded, a Stop that is recorded; with `start`, session_start's members and a recorded start)
 * and `dshConnectorTools` (records the registered tools).
 * Time is node:test MockTimers on setTimeout and Date (the row uses the global timers); real time
 * passes only in `settle`, which spins on setImmediate.
 * A patrol is observed as one `sessions.read` call: the patrol reads the session's new messages
 * with `{maxMessages: readMaxMessages, maxBytes: readMaxBytes}`, and with none it judges nothing.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { INSTANCE } from 'dsh-connector-test-helpers/legacy'
import { importInstance, importSdk } from 'dsh-connector-test-helpers/sdk'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, SDK, TIME, WAIT, WATCHDOG } from './constants.mjs'

export const caseTest = (sdk, id, row, title, fn) => test(caseName(sdk, id, row, title), { timeout: WAIT.testMs }, fn)
export const rowModule = (sdk) => importInstance(sdk, path.relative(INSTANCE.dir, WATCHDOG.entry))

const spin = () => new Promise((resolve) => setImmediate(resolve))
async function settle(ctx) {
  for (let i = 0; i < WAIT.settleRounds; i++) await spin()
  if (ctx?.registry) {
    const fibers = [...ctx.registry.values()].flatMap((rt) => [...(rt.fibers ?? [])])
    await Promise.allSettled(fibers.map((f) => f.await?.()))
    for (let i = 0; i < WAIT.settleRounds; i++) await spin()
  }
}

/** A stored brief in briefs.json's relayed shape. */
export const storedBrief = (sessionId, { paused = false } = {}) => ({
  sessionId, principalKey: FIXTURE.principal.key, purpose: FIXTURE.purpose, scope: '', paused, watermark: 0, sideSessionId: null, briefedAt: TIME.epochMs,
})

/**
 * The start-capable members of the fake dshConnectorSessions (`start` option: true, or `{omit, refuse}`
 * to leave members out as an older connector does, or to refuse every start with FIXTURE.startRefusal).
 * The start records its input in `starts` and, unless refused, awaits afterManaged(FIXTURE.session, true)
 * before answering, as the connector's start does.
 */
function startMembers(start, starts) {
  if (!start) return {}
  const { omit = [], refuse = false } = start === true ? {} : start
  const members = {
    ...FIXTURE.start,
    async start(input) {
      starts.push({ principalKey: input.principalKey, args: input.args })
      if (refuse) return FIXTURE.startRefusal
      await input.afterManaged?.(FIXTURE.session, true)
      return { ok: true, sessionId: FIXTURE.session, managed: true, running: true }
    },
  }
  for (const name of omit) delete members[name]
  return members
}

/**
 * Opens a world. `briefs`: records written to briefs.json before the row starts (a restart with
 * stored briefs). `overrides`: `{apiVersion, refuse}` provides a fake `dshConnectorToolOverrides`
 * whose `register(definition)` records it in `w.overrides.live` until its disposer runs (`all` keeps
 * every one), or with `refuse` throws an error with that code; absent, the service is not provided.
 * `start`: see startMembers. `tools`: false leaves dshConnectorTools out; `{apiVersion}` provides it with that version.
 */
export async function watchdogWorld(t, sdk, { config = {}, briefs, overrides, start, tools: withTools = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: TIME.epochMs })
  const root = await realpath(os.tmpdir())
  const home = await mkdtemp(path.join(root, FIXTURE.tempPrefix))
  if (briefs !== undefined) {
    const dir = path.join(home, WATCHDOG.store.dir)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, WATCHDOG.store.file), JSON.stringify({ version: WATCHDOG.store.version, briefs }))
  }
  const [{ Context }, { Loader }, mod] = await Promise.all([importSdk(sdk, SDK.cordis), importSdk(sdk, SDK.loader), rowModule(sdk)])
  const ctx = new Context()
  const logs = []
  ctx.logger.exporter({ levels: { default: 3 }, export: (m) => logs.push({ name: m.name, type: m.type, text: m.args.map(String).join(' ') }) })
  await ctx.plugin(Loader)
  const reads = []
  const stops = []
  const tools = new Map()
  const delegates = new Set()
  const starts = []
  ctx.provide(WATCHDOG.inject, {})
  ctx.provide(WATCHDOG.services.profile, { name: 'fbtest', home, dir: home, cwd: home })
  ctx.provide(WATCHDOG.services.sessions, {
    apiVersion: WATCHDOG.services.apiVersion,
    delegates: { register(d) { delegates.add(d); return () => delegates.delete(d) } },
    rootOf: (id) => id,
    managerOf: () => FIXTURE.principal.key,
    async read(input) { reads.push({ ...input, at: Date.now() }); return { messages: [], truncated: false } },
    async stop(input) { stops.push(input) },
    ...startMembers(start, starts),
  })
  if (withTools) ctx.provide(WATCHDOG.services.tools, {
    apiVersion: withTools.apiVersion ?? WATCHDOG.services.apiVersion,
    register(def) { tools.set(def.name, def); return () => { if (tools.get(def.name) === def) tools.delete(def.name) } },
    emit: async () => ({ ok: true, eventId: 'fbtest-event' }),
    mine: () => [...tools.keys()].map((name) => ({ name, publicName: WATCHDOG.name + '.' + name, state: 'active' })),
  })
  const overrideLog = { all: [], live: new Set() }
  if (overrides !== undefined) {
    ctx.provide(WATCHDOG.services.overrides, {
      apiVersion: overrides.apiVersion,
      register(def) {
        if (overrides.refuse) throw Object.assign(new Error(overrides.refuse), { code: overrides.refuse })
        overrideLog.all.push(def); overrideLog.live.add(def); return () => overrideLog.live.delete(def)
      },
    })
  }
  ctx.loader.builtins[WATCHDOG.name] = mod
  const id = await ctx.loader.create({ name: SDK.builtinPrefix + WATCHDOG.name, config })
  await ctx.loader.await().catch(() => {})
  await settle(ctx)
  t.after(async () => {
    await ctx.fiber.dispose()
    const target = await realpath(home)
    assert.ok(path.basename(target).startsWith(FIXTURE.tempPrefix) && path.dirname(target) === root, 'refusing to remove ' + target)
    await rm(target, { recursive: true, force: true })
  })
  const fiber = () => ctx.loader.resolve(id)?.fiber
  /** A contributed definition's execute as the connector runs it for the fixture principal. */
  async function run(def, args) {
    const result = await def.execute(args, { principal: FIXTURE.principal, protocolVersion: FIXTURE.protocolVersion, signal: new AbortController().signal })
    await settle(ctx)
    return result
  }
  const w = {
    mod, ctx, logs, reads, stops, starts, tools, delegates, home, fiber, overrides: overrideLog,
    active: () => fiber()?.state === SDK.fiberActive,
    async configure(next) {
      await ctx.loader.update(id, { config: next }).catch(() => {})
      await ctx.loader.await().catch(() => {})
      await settle(ctx)
    },
    async tick(ms) { t.mock.timers.tick(ms); await settle(ctx) },
    /** One of Watchdog's tools as the connector would run it for the fixture principal. */
    async call(name, args) {
      const def = tools.get(name)
      assert.ok(def, 'no tool ' + name + ' registered: ' + [...tools.keys()])
      return run(def, args)
    },
    /** The one live registration through dshConnectorToolOverrides, called as the connector would. */
    async shadow(args) {
      const live = [...overrideLog.live]
      assert.equal(live.length, 1, 'live registrations: ' + live.length)
      return run(live[0], args)
    },
    /** The patrols (reads) of one session since `from` (an index into reads). */
    patrolsOf: (sessionId, from = 0) => reads.slice(from).filter((r) => r.sessionId === sessionId),
  }
  return w
}
