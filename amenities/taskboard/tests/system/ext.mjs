/**
 * World ops of the system rows, run inside the DSH child on public state and the fake core's records. The scripted
 * judge: a step-judge request (C §7: a session-less call offering the one step_transition tool, not DSH's compaction or
 * title call) is recorded with its tool schemas, output cap and reasoning effort, and answered with the next scripted
 * answer (default plain text, an invalid output): text, or `{script, tail, finish, hold}` — fake-llm steps (a redoStepId
 * {target: name} becomes that target's request key; a text's {{type:needle}} the id of that source of an empty-board
 * suggestions request), raw chunks put before the usage chunk (their `index` the next
 * block's), a finish kind replacing the script's, held until judgeRelease or the call's abort.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { FakeAdapter, chunksFor } from 'fishball-test-helpers/fake-llm'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CALL_ORIGIN, asForced, tracePoll } from './call-origin.mjs'
import { DSH, FAKE_CORE, STORE, WAIT } from './constants.mjs'
import { seedArm, seedLegacyWatching } from '../watch-seed.mjs'

const { createUserMessage } = await importRuntime('dsh-llm')

const EXT = Object.freeze({
  dshPurposes: Object.freeze(['compaction', 'session-title']), defaultAnswer: 'fbtest no verdict', userRole: 'user', judgeTool: 'step_transition',
  locale: Object.freeze({ ns: 'locale', field: 'preference' }),
  usage: 'usage', finish: 'finish', callPrefix: 'fbtest-tb-call-', rawChars: 70000, userKind: 'user', turnEnd: 'turn/end', userMessage: 'user/message',
  /** DSH's compaction service name (ctx.compaction, agentPresets.serviceFor(agent, name)). */
  compaction: 'compaction',
})
const STORAGE = Object.freeze({ dir: 'storages', ext: '.json' })
/** failSessionRead: each faulted session's own readEvents descriptor before the fault (null: it had none). */
const faultedReads = new WeakMap()
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('') : String(content ?? ''))
const core = () => globalThis[FAKE_CORE.stateKey]
/** A payload member: `given` (null omits it), else `fallback` when defined. */
const optional = (key, given, fallback) => { const value = given === undefined ? fallback : given; return value === null || value === undefined ? {} : { [key]: value } }
/** A redoStepId scripted as {target: name} becomes that target's request key (the request's targets, by name). */
function resolveTargets(steps, user) {
  let targets
  return steps.map((s) => {
    const want = s.args?.redoStepId?.target
    if (want === undefined) return s
    try { targets ??= JSON.parse(user).targets ?? [] } catch { targets = [] }
    return { ...s, args: { ...s.args, redoStepId: targets.find((t) => t.name === want)?.id ?? null } }
  })
}
const SOURCE_SLOT = /\{\{(\w+):([^}]+)\}\}/g
/** Fills each {{type:needle}} of a scripted text with the id of the request's source of that type and title, text or path. */
function withSources(answer, user) {
  const sources = () => { try { return JSON.parse(user).sources ?? [] } catch { return [] } }
  const fill = (text) => text.replace(SOURCE_SLOT, (slot, type, needle) => sources().find((s) => s.type === type && [s.title, s.text, s.path].includes(needle))?.id ?? slot)
  if (typeof answer === 'string') return fill(answer)
  return { ...answer, script: (answer.script ?? []).map((s) => (typeof s.text === 'string' ? { ...s, text: fill(s.text) } : s)) }
}
/** A scripted judge answer's chunks: its tail before the usage chunk, its finish (a kind or a whole reason) replacing the script's. */
function scripted(answer, user) {
  if (typeof answer === 'string') return chunksFor([{ text: answer }])
  const chunks = chunksFor(resolveTargets(answer.script ?? [], user))
  const blocks = (answer.script ?? []).filter((s) => s.fail === undefined).length
  const at = chunks.findIndex((c) => c.type === EXT.usage)
  chunks.splice(at, 0, ...(answer.tail ?? []).map((c) => (Object.hasOwn(c, 'index') ? { ...c, index: blocks } : c)))
  const reason = typeof answer.finish === 'string' ? { kind: answer.finish } : answer.finish
  return reason ? chunks.map((c) => (c.type === EXT.finish ? { ...c, reason } : c)) : chunks
}

/** The event to the highest-priority live interceptor (earliest among equals), else Fishball; answers where it went. */
async function offer(s, event) {
  const { eventId } = event
  const candidates = s.intercepts.filter((r) => { if (!r.live || !r.types.includes(event.type)) return false; try { return r.filter ? r.filter(event) === true : true } catch { return false } })
  candidates.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.order - b.order)
  const winner = candidates[0]
  if (!winner) { s.dispatched.push({ eventId, to: FAKE_CORE.fishball }); return { to: FAKE_CORE.fishball } }
  let accepted = false
  const ctl = { accept: async () => { accepted = true; return true }, commit: async (send) => send(), release: async () => false }
  try { await winner.handler(event, ctl) } catch (error) { s.dispatched.push({ eventId, to: FAKE_CORE.fishball, error: String(error?.message) }); return { to: FAKE_CORE.fishball, threw: true } }
  s.dispatched.push({ eventId, to: winner.pluginId, accepted })
  return { to: winner.pluginId, accepted }
}

export function prepare() { if (process.env[CALL_ORIGIN.env]) tracePoll() }

export const ops = ({ ctx, model, world }) => {
  model.judge ??= { answers: [], calls: [], releases: [] }
  let watchOutput
  const watchCalls = []
  if (!model.judgeWrapped) {
    model.judgeWrapped = true
    const stream = FakeAdapter.prototype.stream
    FakeAdapter.prototype.stream = async function* (options) {
      const outputTool = (options.tools ?? []).find(({ name }) => name === 'structured_output')
      if (watchOutput && outputTool) {
        watchCalls.push({ sessionId: options.sessionId, name: outputTool.name })
        const args = watchOutput
        watchOutput = undefined
        return yield* chunksFor([{ tool: outputTool.name, args }])
      }
      const dsh = EXT.dshPurposes.includes(options.purpose)
      const noSession = options.sessionId === undefined || options.sessionId === null
      const judged = (options.tools ?? []).some(({ name }) => name === EXT.judgeTool)
      if (dsh || !(noSession || judged)) { yield* stream.call(this, options); return }
      const users = (options.messages ?? []).filter((m) => m.role === EXT.userRole)
      const content = users.at(-1)?.content
      const call = {
        at: Date.now(), sessionId: options.sessionId ?? null, purpose: options.purpose ?? null, provider: options.provider ?? null, model: options.model ?? null, aborted: false,
        tools: (options.tools ?? []).map(({ name, description, parameters }) => ({ name, description: description ?? null, parameters: parameters ?? null })),
        maxTokens: options.maxTokens ?? null, reasoningEffort: options.reasoningEffort ?? null,
        user: textOf(content).slice(0, EXT.rawChars), userBlocks: Array.isArray(content) ? content.map((b) => b?.type ?? null) : null,
        system: String(options.system ?? '').slice(0, EXT.rawChars), roles: (options.messages ?? []).map((m) => m.role),
      }
      model.judge.calls.push(call)
      options.signal?.addEventListener?.('abort', () => { call.aborted = true }, { once: true })
      const answer = model.judge.answers.shift() ?? EXT.defaultAnswer
      if (typeof answer === 'object' && answer.hold) {
        await new Promise((resolve) => { model.judge.releases.push(resolve); options.signal?.addEventListener?.('abort', resolve, { once: true }) })
      }
      for (const chunk of scripted(withSources(answer, textOf(content)), textOf(content))) yield chunk
    }
  }
  let callSeq = 0
  /** Seed one stored-board fixture as one revision, then nudge targets so facts/deadlines are evaluated. */
  async function seedStoredBoard(mutate) {
    const domain = ctx.storage.domain.get(STORE.domain)
    const doc = domain.global.get()
    let seeded
    try { seeded = mutate(doc) } catch (error) {
      return { ok: false, code: error?.code ?? String(error?.message), ...(error?.field === undefined ? {} : { field: error.field }) }
    }
    const revision = doc.revision + 1
    await domain.global.set({ ...seeded.doc, revision })
    core().api.targetsChanged()
    return { ok: true, revision, ...seeded.result }
  }
  return {
    fakeWatchOutput({ output }) { watchOutput = output; return true },
    fakeWatchCalls: () => watchCalls,
    /**
     * A02 seeded precondition (../watch-seed.mjs): the stored board's watching card `taskId` armed with a new definition
     * from `output` or the saved `hookId` (`sourceTaskId`: a taskDone source), written straight to the board's open
     * storage domain as one revision (only a card's own task Session may arm it through a tool). The board reads its
     * domain live; a targets notice then makes it evaluate (facts and the next deadline) as after any change.
     * Answers {ok: true, revision, hook, task} or the board's refusal {ok: false, code, field?}.
     */
    async boardSeedArm({ taskId, output, hookId, sourceTaskId }) {
      return seedStoredBoard((doc) => {
        const seeded = seedArm(doc, taskId, { output, hookId, sourceTaskId }, { at: Date.now(), newId: (prefix) => prefix + randomUUID() })
        return { doc: seeded.doc, result: { hook: seeded.hook, task: seeded.task } }
      })
    },
    /** Legacy-fixture precondition: a schema-less watching card in the stored board (new cards are scheduled v2). */
    async boardSeedLegacyWatching({ output, hookId, sourceTaskId, project, ...fields }) {
      return seedStoredBoard((doc) => {
        const newId = (prefix) => prefix + randomUUID()
        const seeded = seedLegacyWatching(doc, fields, { at: Date.now(), newId, ...(project === undefined ? {} : { project }) })
        if (output === undefined && hookId === undefined) return { doc: seeded.doc, result: { task: seeded.task } }
        const armed = seedArm(seeded.doc, seeded.task.id, { output, hookId, sourceTaskId }, { at: Date.now(), newId })
        return { doc: armed.doc, result: { task: armed.task, hook: armed.hook } }
      })
    },
    failNextTurn({ sessionId, code }) { model.queue(sessionId, [{ fail: code }]); return true },
    // ---- the fake core
    async coreStart({ sessionId }) {
      // attach registers the interceptor before awaiting migration, but the manager
      // setup only afterwards. An incompatible host never starts that handshake.
      if (core().intercepts.some((entry) => entry.live)) await until(() => core().setups.length > 0, WAIT.untilMs, WAIT.pollMs)
      core().manager = sessionId
      await core().api.runSetups(await world.agentOf(sessionId))
      return true
    },
    coreTargets({ targets }) { core().targets = targets.map((t) => ({ ...t })); core().api.targetsChanged(); return true },
    coreSessions({ targetId, sessions }) { core().sessions[targetId] = sessions.map((x) => ({ ...x })); core().api.targetsChanged(); return true },
    /** A listing only a fresh read sees (the targets' listeners are told later: coreTargetsNotify), a race stand-in. */
    coreSessionsQuiet({ targetId, sessions }) { core().sessions[targetId] = sessions.map((x) => ({ ...x })); return true },
    coreTargetsNotify() { core().api.targetsChanged(); return true },
    /** `offered`: whether ui.asks exists at all (R6: the real core offers none). */
    coreCards({ cards, offered = false }) { core().cards = cards; core().asksOffered = offered; core().api.cardsChanged(); return true },
    coreRefuse({ value }) { core().refuse = value; return true },
    /** One session's `{session_stop?, session_release?}` answers (FAKE_CORE.opAnswer); `hold` keeps the op in flight. */
    coreSessionOps({ sessionId, answers }) { core().sessionOps[sessionId] = { ...answers }; return true },
    coreSessionOpsReset() { core().sessionOps = {}; for (const release of core().heldOps.splice(0)) release(); return true },
    coreSessionOpsHeld: () => core().heldOps.length,
    coreSessionOpsRelease() { for (const release of core().heldOps.splice(0)) release(); return true },
    /** Holds every sessions_list call in flight (a slow inventory read) while `value`; false lets the held ones go. */
    coreListHold({ value }) { core().listHold = value; if (!value) for (const release of core().heldLists.splice(0)) release(); return true },
    coreListHeld: () => core().heldLists.length,
    /** Every sessions_list call of a connected target fails while `value` is a FAKE_CORE.listFail; false reads again. */
    coreListFail({ value }) { core().listFail = value; return true },
    coreInputs: () => core().inputs,
    dispatchBoard({ sessionId, hold }) {
      if (hold) (model.holdNth ??= new Map()).set(sessionId, { at: 1, seen: 0 })
      core().turnBudget = 1
      core().dispatchBoard()
      return true
    },
    coreBudget({ turns }) { core().turnBudget = turns; return true },
    // ---- the fake core's role setups (FAKE_CORE.taskRolesEnv)
    /** A task Session as core's taskSessions makes it: bound to `taskId` through the board's port, then its task setups run. */
    async coreTaskSession({ sessionId, taskId }) {
      const bound = await core().taskPort?.bindTaskSession({ taskId, taskSessionId: sessionId }) ?? null
      await core().api.runTaskSetups(await world.agentOf(sessionId), taskId)
      return bound
    },
    /** PS1/TB2a: a Project Session's Agent — its project-role setups run with the trusted {role:'project', projectId} identity. */
    async coreProjectSession({ sessionId, projectId }) {
      await until(() => core().projectSetups.length > 0, WAIT.untilMs, WAIT.pollMs)
      await core().api.runProjectSetups(await world.agentOf(sessionId), projectId)
      return true
    },
    /** The main setups on another session with `identity` (null: none at all), as a wrongly routed core would. */
    async coreSetupAs({ sessionId, identity }) { await core().api.runSetupsAs(await world.agentOf(sessionId), identity ?? undefined); return true },
    /** The plugin ids of the task setups, each taskTools.register call's definition name and whether a port is held. */
    /** L02: every boardQueue.enqueueForTask call from `from` on ({taskId, events, receipt}); its count; core refusing it while `value`. */
    coreTaskQueue: ({ from = 0 } = {}) => core().taskQueue.slice(from),
    coreTaskQueueCount: () => core().taskQueue.length,
    coreTaskRefuse({ value }) { core().taskRefuse = value; return true },
    /** PS1: every boardQueue.enqueueForProject call from `from` on ({projectId, events, taskId, receipt}); its count. */
    coreProjectQueue: ({ from = 0 } = {}) => core().projectQueue.slice(from),
    coreProjectQueueCount: () => core().projectQueue.length,
    /** PS1: every boardQueue.withdrawProjectTask call ({projectId, taskId, at}). */
    coreProjectWithdrawals: ({ from = 0 } = {}) => core().projectWithdrawals.slice(from),
    /** L02: the records queued for `taskId`'s lane, each judged by the board's registered view ({current, obsolete, text}). */
    coreTaskLane: ({ taskId }) => core().taskLaneOf?.(taskId) ?? [],
    /**
     * L07 precondition: ensure taskId has a committed taskSessionId through the board's real port (idempotent for an
     * already bound card). Without taskSessionId a fresh one is derived from taskId; answers {ok, taskSessionId}.
     */
    async boardEnsureTaskSession({ taskId, taskSessionId }) {
      const port = core().taskPort ?? core().s04?.port ?? null
      if (!port || typeof port.bindTaskSession !== 'function') return { ok: false, code: 'task-port-unavailable' }
      const current = port.taskSessionIdFor?.(taskId) ?? null
      if (current !== null) return { ok: true, taskSessionId: current }
      const want = taskSessionId ?? ('session-fbtest-l07-' + taskId)
      const out = await port.bindTaskSession({ taskId, taskSessionId: want })
      return out?.ok === true ? { ok: true, taskSessionId: want } : out
    },
    coreTaskRoles: () => ({ taskSetups: core().taskSetups.map((s) => s.pluginId), taskTools: core().taskToolCalls, port: Boolean(core().taskPort) }),
    // ---- the fake core's ownerInputBlocks (FAKE_CORE.ownerInput)
    coreOwnerInput({ mode = FAKE_CORE.ownerInput.contract, blocks = [] } = {}) { core().ownerInput = { mode, blocks }; return true },
    coreOwnerInputCalls: ({ from = 0 } = {}) => core().ownerInputCalls.slice(from),
    coreOwnerInputCount: () => core().ownerInputCalls.length,
    /** Changes every block array the fake already answered in mode answer (a caller that kept a reference would see it). */
    coreOwnerInputMutate({ text }) { for (const answer of core().ownerInputAnswers) { answer.length = 0; answer.push({ type: DSH.textBlock, text }) } return true },
    /** While `value`, the session's readEvents rejects (a host read failure); false restores DSH's own method. */
    async failSessionRead({ sessionId, value }) {
      const { session } = await world.agentOf(sessionId)
      if (value) {
        if (!faultedReads.has(session)) faultedReads.set(session, Object.getOwnPropertyDescriptor(session, 'readEvents') ?? null)
        session.readEvents = () => Promise.reject(new Error(FAKE_CORE.ownerInputThrown))
      } else if (faultedReads.has(session)) {
        const own = faultedReads.get(session)
        faultedReads.delete(session)
        if (own) Object.defineProperty(session, 'readEvents', own)
        else delete session.readEvents
      }
      return typeof session.readEvents === 'function'
    },
    coreCurrentWork({ value }) { core().currentWork = value; return true },
    /** Holds every current-work check in flight while `value`; false lets the held ones answer. */
    coreCurrentWorkHold({ value }) { core().currentWorkHold = value; if (!value) for (const release of core().heldChecks.splice(0)) release(); return true },
    coreCurrentWorkHeld: () => core().heldChecks.length,
    /** PS1: script the fake core's projectSessions plans (queues consumed per call; empty = default ok) and standing overrides. */
    corePs1Script({ ensure = [], archive = [], unarchive = [], standing = {} } = {}) {
      const ps1 = core().ps1
      const clone = (value) => JSON.parse(JSON.stringify(value))
      ps1.ensure = clone(ensure); ps1.archive = clone(archive); ps1.unarchive = clone(unarchive); ps1.standing = clone(standing)
      return true
    },
    /** PS1: every fake core projectSessions call so far, the simulated archived Project-session ids, and held waits. */
    corePs1Calls: () => JSON.parse(JSON.stringify(core().ps1.calls)),
    corePs1Held: () => core().ps1.held.length,
    corePs1Release({ count } = {}) { return core().ps1.release(count) },
    corePs1ArchiveSession({ sessionId }) { core().ps1.archived.add(sessionId); return true },
    corePs1UnarchiveSession({ sessionId }) { core().ps1.archived.delete(sessionId); return true },
    corePs1ArchivedIds: () => [...core().ps1.archived],
    /** PS1 fixture: append a stored Project record (e.g. a legacy one) to the board domain as one revision. */
    async boardSeedProject({ project }) {
      const domain = ctx.storage.domain.get(STORE.domain)
      const doc = domain.global.get()
      const revision = doc.revision + 1
      await domain.global.set({ ...doc, revision, projects: [...doc.projects, JSON.parse(JSON.stringify(project))] })
      core().api.targetsChanged()
      return { ok: true, revision }
    },
    /** These Projects' records as a completed first turn leaves them: no firstTurn. */
    async boardFirstTurnsDone({ ids }) {
      const domain = ctx.storage.domain.get(STORE.domain)
      const doc = domain.global.get()
      const done = ({ firstTurn: _done, ...project }) => project
      await domain.global.set({ ...doc, revision: doc.revision + 1, projects: doc.projects.map((project) => (ids.includes(project.id) ? done(project) : project)) })
      return { ok: true }
    },
    coreNotices: ({ from = 0 } = {}) => core().notices.slice(from),
    coreNoticeCount: () => core().notices.length,
    coreBridgeCalls: ({ from = 0 } = {}) => core().bridgeCalls.slice(from),
    coreBridgeCount: () => core().bridgeCalls.length,
    async promptSections({ sessionId }) { return (await ctx.get('systemPrompt').assemble({ scope: await world.agentOf(sessionId) })).sections.map((s) => ({ name: s.name, text: s.text })) },
    /** The dynamic contexts DSH's prompt registry assembles for the session's scope (name and resolved text). */
    async promptContexts({ sessionId }) { return (await ctx.get('systemPrompt').assemble({ scope: await world.agentOf(sessionId) })).contexts.map((c) => ({ name: c.name, text: c.text })) },
    /**
     * One explicit idle compaction through DSH's compaction seam (the agent's preset engine, else ctx.compaction), as
     * /compact runs it: answers whether an engine exists, whether it compacted (a null result: nothing useful) or its error.
     */
    async compactNow({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      await world.whenIdle(agent)
      const engine = ctx.get('agentPresets')?.serviceFor?.(agent, EXT.compaction) ?? ctx.get(EXT.compaction)
      if (!engine) return { engine: false }
      try { return { engine: true, compacted: (await engine.compactNow(agent, new AbortController().signal)) != null } } catch (error) { return { engine: true, error: world.errorInfo(error) } }
    },
    coreWaitingRows: ({ source }) => core().waitingProviders.get(source)?.list() ?? [],
    /** The registered waiting-provider sources (a removed source is no longer among them). */
    coreWaitingSources: () => [...core().waitingProviders.keys()],
    coreWaitingQuestions: ({ source }) => core().waitingProviders.get(source)?.questions?.list() ?? [],
    /**
     * The owner's DSH Settings → Language preference, written as DSH's settings page writes it (the profile's `locale`
     * entry, field `preference`); null unsets it. Answers the value DSH's settings service reads back.
     */
    async dshLanguage({ preference }) {
      await ctx.settings.mutate(EXT.locale.ns, [preference === null ? { op: 'unset', path: [EXT.locale.field] } : { op: 'set', path: [EXT.locale.field], value: preference }])
      return ctx.settings.describe().find((row) => row.ns === EXT.locale.ns)?.value?.[EXT.locale.field] ?? null
    },
    /** Whether DSH's settings service serves the `locale` entry at all. */
    dshLanguageServed: () => ctx.settings.describe().some((row) => row.ns === EXT.locale.ns),
    // Stands in for core's admission of a free-text question reply.
    coreWaitingAnswer: ({ source, ...answer }) => core().waitingProviders.get(source)?.questions?.onAnswer(answer) ?? null,
    /**
     * The same admission, reporting how onAnswer ended instead of rejecting: { taken: true } when it resolved, else
     * { taken: false, reason, code, message } of what it threw (D2: the refusal's own owner-facing `reason`).
     */
    async coreWaitingAnswerOutcome({ source, ...answer }) {
      try {
        await core().waitingProviders.get(source)?.questions?.onAnswer(answer)
        return { taken: true }
      } catch (error) {
        return { taken: false, reason: error?.reason ?? null, code: error?.code ?? null, message: String(error?.message ?? error) }
      }
    },
    /**
     * Counts a waiting provider's (`kind` waiting) or page topic's (`kind` topic) onChange calls from now on; with
     * `taskId` a topic also records that task of its frame at each call (coreWatchFrames). The board tells its listeners
     * inside each commit, so a frame read there is exactly what that commit wrote (no later commit can interleave).
     */
    coreWatch({ kind, name, taskId }) {
      const s = core()
      const entry = { count: 0, frames: [] }
      ;(s.watches ??= new Map()).get(kind + ':' + name)?.dispose?.()
      const provider = (kind === FAKE_CORE.watch.waiting ? s.waitingProviders : s.topics).get(name)
      const record = () => entry.frames.push(JSON.parse(JSON.stringify(provider.frame(FAKE_CORE.frameUrl)?.board?.tasks?.find((t) => t.id === taskId) ?? null)))
      entry.dispose = provider?.onChange?.(() => { entry.count += 1; if (taskId !== undefined) record() }) ?? null
      s.watches.set(kind + ':' + name, entry)
      return typeof entry.dispose === 'function'
    },
    coreWatchCount: ({ kind, name }) => core().watches?.get(kind + ':' + name)?.count ?? 0,
    coreWatchFrames: ({ kind, name }) => core().watches?.get(kind + ':' + name)?.frames ?? [],
    coreFrame: ({ topic }) => core().topics.get(topic)?.frame?.(FAKE_CORE.frameUrl) ?? null,
    /**
     * One turn-finished (CORE InterceptedEvent): as core's interception.js, each observer starts on its own macrotask
     * (setImmediate; its failure swallowed) and the highest-priority live match (earliest among equals), else Fishball, gets
     * the event without waiting for them. Convenience of the harness, not core's: the op settles only once the started
     * observers have (a step judge's whole round), so a row awaiting it sees that round finished. The turn's own final
     * message is turnFinal.message {text, truncated} (`message` overrides it, null omits it); `finalMessage` overrides the payload's (null omits it); `reason` overrides turnFinal.reason (default the
     * outcome); `observe: false` offers it to the interceptors only (a re-offer after a restart).
     */
    async coreTurnFinished({ target, sessionId, outcome, text, truncated = false, eventId, turnId, sequence, message, finalMessage, reason, observe = true }) {
      const s = core()
      const event = {
        source: { targetId: target.targetId, endpointEpoch: target.endpointEpoch, serverName: target.name, name: target.name },
        eventId, mailboxGeneration: FAKE_CORE.mailbox, sequence, type: FAKE_CORE.turnFinished, at: Date.now(),
        sourceSessionId: sessionId, correlationId: null,
        payload: {
          sessionId, outcome,
          ...optional('finalMessage', finalMessage, text === undefined ? undefined : { text, truncated }),
          ...(outcome === FAKE_CORE.outcome.stopped ? { stop: { kind: EXT.userKind, message: '' } } : {}),
          assignment: { id: FAKE_CORE.assignment, purpose: FAKE_CORE.workPurpose },
          turnFinal: { version: 1, turnId, sequence, reason: reason ?? outcome, ...optional('message', message, text === undefined ? undefined : { text, truncated }) },
        },
        payloadDigest: FAKE_CORE.digest,
      }
      const observed = (observe ? [...s.observers] : []).map((fn) => new Promise((resolve) => setImmediate(() => {
        if (!s.observers.has(fn)) return resolve()
        Promise.resolve().then(() => fn(event)).catch(() => { /* an observer's failure is its own */ }).then(resolve)
      })))
      const offered = await offer(s, event)
      await Promise.all(observed)
      return offered
    },
    // ---- the scripted judge
    judgeAnswers({ answers }) { model.judge.answers.push(...answers); return true },
    judgeCalls: ({ from = 0 } = {}) => model.judge.calls.slice(from),
    judgeCallCount: () => model.judge.calls.length,
    judgeHeld: () => model.judge.releases.length,
    /** Lets the held requests answer: the first `count` (oldest first), else all. */
    judgeRelease({ count } = {}) { for (const release of model.judge.releases.splice(0, count ?? model.judge.releases.length)) release(); return true },
    judgeReset() { model.judge.answers.length = 0; return true },
    // ---- tools in an agent's own scope
    /**
     * `callId`/`rootCallId` (default: a fresh harness id, its own root) let a row stand in for a nested program call
     * (DSH 0.3.0-rc.2 PTC: callId "<outer>:ptc:<n>", rootCallId the model's outer call).
     * `asSessionId`: a forced call, the definition of `sessionId`'s scope executed with that other session's Agent.
     */
    async tool({ sessionId, name, args, callId = EXT.callPrefix + ++callSeq, rootCallId = callId, asSessionId }) {
      const agent = await world.agentOf(sessionId)
      const definition = ctx.tools.get(name, agent)
      if (!definition) return { missing: true }
      const caller = asSessionId === undefined ? agent : await world.agentOf(asSessionId)
      const execute = () => definition.execute(args, { callId, rootCallId, name, arguments: args, agent: caller, signal: new AbortController().signal })
      try { return { value: await (asSessionId === undefined ? execute() : asForced(execute)) } } catch (error) { return { threw: world.errorInfo(error) } }
    },
    async toolDescription({ sessionId, name }) { const d = ctx.tools.get(name, await world.agentOf(sessionId)); return d ? String(d.description ?? '') : null },
    async toolParameters({ sessionId, name }) { return ctx.tools.get(name, await world.agentOf(sessionId))?.parameters ?? null },
    async visibleTools({ sessionId, names }) { const agent = await world.agentOf(sessionId); return Object.fromEntries(names.map((n) => [n, ctx.tools.get(n, agent) !== undefined])) },
    // ---- the manager session
    async status({ sessionId }) { const a = await world.agentOf(sessionId); return { status: a.status, turn: a.inbox.nextTurn.length, step: a.inbox.nextStep.length } },
    /** The session's stored turn ends: the reason's kind and, for a nested reason (aborted), its own kind (`cause`). */
    async turnEnds({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.turnEnd).map((e) => ({ seq: e.seq, kind: e.data.reason?.kind ?? null, cause: e.data.reason?.reason?.kind ?? null })) },
    /** The session log's tool/call events of one call id: {callId, name, turn}. */
    async toolCallsOf({ sessionId, callId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === DSH.toolCall && e.data.callId === callId).map((e) => ({ callId: e.data.callId, name: e.data.name, turn: e.data.turn })) },
    async userTexts({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.userMessage).map((e) => ({ kind: e.data.source?.kind ?? null, text: textOf(e.data.content) })) },
    /**
     * One turn started by a user/message of `content` blocks and `source` (default the owner's typed prompt), its first
     * model requests answered by `scripts`. Answers what the session log stored of it: its turn numbers, each tool/call
     * {callId, name, turn} and each tool/result {callId, isError, text}.
     */
    async scriptedTurn({ sessionId, scripts = [], content, source = { kind: EXT.userKind } }) {
      const agent = await world.agentOf(sessionId)
      await world.whenIdle(agent)
      const from = (await world.logEvents(sessionId)).length
      if (scripts.length) model.queue(sessionId, ...scripts)
      const before = model.requests.length
      agent.steer(createUserMessage({ content, source }))
      await until(() => model.requests.slice(before).some((r) => r.sessionId === sessionId), WAIT.untilMs, WAIT.pollMs)
      await world.whenIdle(agent)
      const events = (await world.logEvents(sessionId)).slice(from)
      const of = (type) => events.filter((e) => e.type === type)
      return {
        turns: of(DSH.turnStart).map((e) => e.data.turn),
        calls: of(DSH.toolCall).map((e) => ({ callId: e.data.callId, name: e.data.name, turn: e.data.turn })),
        results: of(DSH.toolResult).map((e) => ({ callId: e.data.message.toolCallId, isError: e.data.message.isError ?? false, text: textOf(e.data.message.content) })),
      }
    },
    /** The board's DSH JSON storage unit (<home>/storages/<domain>.json), raw text or null. */
    storageStat: ({ domain }) => { const file = path.join(world.home, STORAGE.dir, domain + STORAGE.ext); return fs.existsSync(file) ? { mtimeMs: fs.statSync(file).mtimeMs, raw: fs.readFileSync(file, 'utf8') } : null },
    storageUnit: ({ domain }) => { const file = path.join(world.home, STORAGE.dir, domain + STORAGE.ext); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null },
  }
}
