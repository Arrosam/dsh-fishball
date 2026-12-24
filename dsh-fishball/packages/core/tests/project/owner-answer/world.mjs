/**
 * Child side of ../ps1-worker-owner-answer.test.mjs: a booted DSH with the real core and the real fishball-taskboard row (no
 * stand-in port is registered). On the W03 world's ops (tool calls through DSH, session logs) it adds readers of what a
 * session was given and of the stored board, and the release of a held model turn.
 */
import fs from 'node:fs'
import path from 'node:path'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { ops as w03Ops } from '../../w03/world.mjs'

/** This process's clock, loaded before DSH and core: `oaClock` moves what they read as now ahead; timers are untouched. */
const clock = { aheadMs: 0 }
const realNow = Date.now.bind(Date)
Date.now = () => realNow() + clock.aheadMs

export { prepare, ready } from '../../w03/world.mjs'

const PROJECT_PREFIX = 'session-fishball-project-'
/** In the home: {hold, fail, always}: session ids whose next request waits, or fails; `always`: the code every request of every session fails with. */
export const NEXT_TURNS = 'fbtest-next-turns.json'
export const BOARD_FILE = '**/fishball_task_scopes_v4.json'
const textOf = (content) => (Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : '')

export function ops(input) {
  const { ctx, world, model } = input
  // What the next turns do, left by the parent while the host was down: a turn a restart cut runs on before the parent can say it.
  const planned = path.join(ctx.profileContext.home, NEXT_TURNS)
  /** While set, every model request of a session whose id starts with `failingPrefix` (a Project's unless said) fails with this code. */
  let projectFailure = null
  let failingPrefix = PROJECT_PREFIX
  if (fs.existsSync(planned)) {
    const { hold = [], fail = [], always } = JSON.parse(fs.readFileSync(planned, 'utf8'))
    fs.unlinkSync(planned)
    for (const sessionId of hold) (model.holdNth ??= new Map()).set(sessionId, { at: 1, seen: 0 })
    for (const sessionId of fail) model.queue(sessionId, [{ fail: 'QUOTA' }])
    if (always !== undefined) { projectFailure = always; failingPrefix = '' }
  }
  let stuck = false
  const respond = model.respond.bind(model)
  /** What a session that does nothing about its task does in each turn, by its id: other words every time, or only reads (`reads`: the calls). */
  const idling = new Map()
  let said = 0
  function idle(options) {
    const way = idling.get(options.sessionId)
    if (way === undefined) return undefined
    said += 1
    if (way.reads === undefined) return [{ text: 'fbtest answer no. ' + said + ' ' + crypto.randomUUID() }]
    way.at = ((way.at ?? -1) + 1) % (way.reads.length + 1)
    return way.at < way.reads.length ? [way.reads[way.at]] : [{ text: 'fbtest looked again' }]
  }
  /** Sessions, by an id prefix, whose answers take a while: the last text of each turn comes after the next of `ms` (in turn, over and over). */
  const slow = new Map()
  function slowed(options, script) {
    const at = [...slow.keys()].filter((prefix) => String(options.sessionId).startsWith(prefix)).toSorted((a, b) => b.length - a.length)[0]
    if (at === undefined || script.at(-1)?.text === undefined) return script
    const { ms, turns } = slow.get(at)
    const turn = turns.get(options.sessionId) ?? 0
    turns.set(options.sessionId, turn + 1)
    return script.with(-1, { ...script.at(-1), delayMs: ms[turn % ms.length] })
  }
  model.respond = (options) => slowed(options, projectFailure !== null && String(options.sessionId).startsWith(failingPrefix) ? [{ fail: projectFailure }] : idle(options) ?? respond(options))
  /**
   * DSH's making and opening of sessions, watched: `opened` lists each one that came up. `rule` {prefix, times, how} meets the next
   * creations of a session with that id prefix: `create` fails before DSH makes anything, `brief` fails when the brief is handed
   * over (the session is bound by then), `hold` waits for `oaReleaseCreate`.
   */
  const opened = []
  let rule = { times: 0 }
  let held
  let watching = false
  function watchOpens() {
    if (watching) return
    watching = true
    const { agents } = ctx
    for (const method of ['create', 'resume']) {
      const original = agents[method]
      agents[method] = async function watched(...args) {
        const id = String(args[0]?.sessionId ?? args[0]?.resumeSessionId ?? '')
        const how = method === 'create' && rule.times > 0 && id.startsWith(rule.prefix) ? rule.how : undefined
        if (how !== undefined) rule.times -= 1
        if (how === 'create') throw Object.assign(new Error('fbtest: no session now'), { code: 'fbtest-create-failed' })
        if (how === 'hold') { held = Promise.withResolvers(); await held.promise }
        const handle = await original.apply(this, args)
        opened.push({ method, sessionId: id })
        if (how === 'brief') {
          const { agent } = handle
          const followup = agent.followup.bind(agent)
          agent.followup = () => { agent.followup = followup; throw new Error('fbtest: the brief cannot be handed over') }
        }
        return handle
      }
    }
  }
  const entryOf = (id) => [...ctx.loader.entries()].find((entry) => entry.options?.id === id)
  return {
    ...w03Ops(input),
    /** The profile's patch of one row rewritten on disk, and DSH reconciles it, as an edited patch file or a row update does. */
    async oaPatch({ id, config }) {
      const home = path.join(fs.realpathSync(process.env.DSH_HOME), 'cordis.patch.yml')
      const rows = fs.existsSync(home) && fs.readFileSync(home, 'utf8').trim() !== '' ? JSON.parse(fs.readFileSync(home, 'utf8')) : []
      fs.writeFileSync(home, JSON.stringify([...rows.filter((row) => row.id !== id), { id, config }]))
      const { loadProfileDirectory, readProfilePatches, reconcileProfilePatches } = await importRuntime('dsh-app-boot')
      const { Context } = await importRuntime('cordis')
      const { profileContext: at } = ctx
      await reconcileProfilePatches(ctx[Context.root], readProfilePatches('dsh', at, loadProfileDirectory('dsh', at.dir, at.installAnchor)), 'dsh', [id])
      return true
    },
    /** The row's plugin is unloaded and applied again, as DSH's plugin reload does. */
    async oaReload({ id }) { await entryOf(id).fiber.restart(); return true },
    oaWatchOpens() { watchOpens(); return true },
    oaOpened: () => [...opened],
    oaCreateRule({ prefix, how, times = 1 }) { watchOpens(); rule = { prefix, how, times }; return true },
    oaCreateHeld: () => held !== undefined,
    oaReleaseCreate() { held?.resolve(); held = undefined; return true },
    /** The stored board document; null while it is being written. */
    async oaBoard() {
      const { home } = ctx.profileContext
      const [file] = await Array.fromAsync(fs.promises.glob(BOARD_FILE, { cwd: home }))
      try { return JSON.parse(fs.readFileSync(path.join(home, file), 'utf8')) } catch { return null }
    },
    /** What a session was given: its turn counts and every user message {text, wakes} (wakes: classes of the queue records in it). */
    async oaHistory({ sessionId }) {
      const events = await world.logEvents(sessionId)
      return {
        started: events.filter((e) => e.type === 'turn/start').length, ended: events.filter((e) => e.type === 'turn/end').length,
        live: ctx.agents.get(sessionId)?.status ?? null,
        ends: events.filter((e) => e.type === 'turn/end').map((e) => ({ kind: e.data?.reason?.kind ?? null, code: e.data?.reason?.error?.code ?? null })),
        messages: events.filter((e) => e.type === 'user/message').map((e) => ({ text: textOf(e.data?.content), wakes: decodeWakeSource(e.data).map((item) => item.class) })),
      }
    },
    /** `sessionId` idles from now on; `reads` [{tool, args}]: only those calls each turn, else different words each turn. */
    oaIdles({ sessionId, reads }) { idling.set(sessionId, { reads }); return true },
    /** The turns of each session whose id starts with `prefix` take `ms` from now on ([] ends it). */
    oaSlow({ prefix, ms }) { if (ms.length === 0) slow.delete(prefix); else slow.set(prefix, { ms, turns: new Map() }); return true },
    oaFailProjects({ code, prefix = PROJECT_PREFIX }) { projectFailure = code; failingPrefix = prefix; return true },
    /** The owner's own words in a session, as DSH's page sends them: DSH opens a session that is not live. `hold`: its next request waits. */
    async oaOwnerSays({ sessionId, text, hold = false }) {
      if (hold) (model.holdNth ??= new Map()).set(sessionId, { at: 1, seen: 0 })
      await ctx.sessionController.prompt({ sessionId, requestId: crypto.randomUUID(), mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
      return true
    },
    /** The owner presses Stop on the session's running turn. */
    oaStop({ sessionId }) { ctx.agents.get(sessionId).cancel({ kind: 'user' }); return true },
    /** The session's next model request waits (oaHeld, oaRelease). */
    oaHoldNext({ sessionId }) { (model.holdNth ??= new Map()).set(sessionId, { at: 1, seen: 0 }); return true },
    oaModel({ sessionId }) { return JSON.parse(JSON.stringify(ctx.agents.get(sessionId).model.current())) },
    oaSelectModel({ sessionId, ...selection }) { ctx.agents.get(sessionId).model.select(selection); return true },
    /** The queue keys of the board facts a session took in, one per telling. */
    async oaTaken({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === 'user/message').flatMap((e) => decodeWakeSource(e.data).map((item) => item.key)) },
    /** DSH's own archive of a session, past Fishball; answers whether it is archived. */
    async oaNativeArchive({ sessionId, archived }) {
      const registry = ctx.workspaceRegistry
      if (archived) await registry.archiveSession(sessionId, { stopActivity: true })
      else await registry.unarchiveSession(sessionId)
      return registry.archivedSessionIds.includes(sessionId)
    },
    /** The next unarchive takes effect in DSH, but whoever asked never hears of it; `oaUnarchiveStuck` answers whether that happened. */
    oaStickUnarchive() {
      const registry = ctx.workspaceRegistry
      const original = registry.unarchiveSession
      registry.unarchiveSession = async function (...args) { await original.apply(this, args); stuck = true; await new Promise(() => {}) }
      return true
    },
    oaUnarchiveStuck: () => stuck,
    oaClock({ aheadMs }) { clock.aheadMs = aheadMs; return true },
    oaHeld: ({ sessionId }) => typeof model.holds?.get(sessionId) === 'function',
    oaRelease({ sessionId }) { const resolve = model.holds?.get(sessionId); model.holds?.delete(sessionId); resolve?.(); return typeof resolve === 'function' },
  }
}
