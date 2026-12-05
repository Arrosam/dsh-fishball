/**
 * The booted DSH world's extension for the fishball-taskboard system rows
 * (fishball-test-helpers/dsh-world): more world ops, run inside the DSH child. Everything they read is
 * public: DSH's tool registry in an agent's own scope, the session log, the scripted model's requests
 * and the fake Fishball core's records (fake-core.mjs, through its global state).
 *
 * The scripted updater. An auto-update request (C §7: "one tool-less request") is told apart from a
 * conversation request as the request that has no session id or offers no tool (every manager turn
 * offers the board's tools) and is not DSH's own compaction or title call. Each such request is recorded
 * and answered with the next scripted answer (default `{"patch":[]}`): a string is the visible text; an
 * object `{script, hold}` is a fake-llm script (so a case can end the reply in tool calls, at max-tokens or
 * with an error) and, with `hold`, is recorded and then kept in flight until `updaterRelease`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { FAKE, FakeAdapter, chunksFor } from 'fishball-test-helpers/fake-llm'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { FAKE_CORE } from './constants.mjs'

const { createUserMessage } = await importRuntime('dsh-llm')
const EXT = Object.freeze({
  dshPurposes: Object.freeze(['compaction', 'session-title']), emptyPatch: '{"patch":[]}', userRole: 'user', textBlock: 'text',
  callPrefix: 'fbtest-tb-call-', rawChars: 20000, userKind: 'user', turnEnd: 'turn/end', userMessage: 'user/message',
})
const STORAGE = Object.freeze({ dir: 'storages', ext: '.json' })
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('') : String(content ?? ''))
const core = () => globalThis[FAKE_CORE.stateKey]

export const ops = ({ ctx, model, world }) => {
  model.updater ??= { answers: [], calls: [], releases: [] }
  let watchOutput
  const watchCalls = []
  if (!model.updaterWrapped) {
    model.updaterWrapped = true
    const stream = FakeAdapter.prototype.stream
    FakeAdapter.prototype.stream = async function* (options) {
      const outputTool = (options.tools ?? []).find(({ name }) => name === 'structured_output')
      if (watchOutput && outputTool) {
        watchCalls.push({ sessionId: options.sessionId, name: outputTool.name })
        const args = watchOutput
        watchOutput = undefined
        yield* chunksFor([{ tool: outputTool.name, args }])
        return
      }
      const dsh = EXT.dshPurposes.includes(options.purpose)
      const noSession = options.sessionId === undefined || options.sessionId === null
      if (dsh || !(noSession || (options.tools ?? []).length === 0)) { yield* stream.call(this, options); return }
      const users = (options.messages ?? []).filter((m) => m.role === EXT.userRole)
      model.updater.calls.push({ at: Date.now(), sessionId: options.sessionId ?? null, purpose: options.purpose ?? null, tools: (options.tools ?? []).length, model: options.model ?? null, user: textOf(users.at(-1)?.content).slice(0, EXT.rawChars), system: String(options.system ?? '').slice(0, EXT.rawChars), roles: (options.messages ?? []).map((m) => m.role) })
      const answer = model.updater.answers.shift() ?? EXT.emptyPatch
      if (typeof answer === 'object' && answer.hold) await new Promise((resolve) => model.updater.releases.push(resolve))
      for (const chunk of chunksFor(typeof answer === 'string' ? [{ text: answer }] : answer.script)) yield chunk
    }
  }
  let callSeq = 0
  const human = (text) => createUserMessage({ content: [{ type: EXT.textBlock, text }], source: { kind: EXT.userKind } })
  return {
    fakeWatchOutput({ output }) { watchOutput = output; return true },
    fakeWatchCalls: () => watchCalls,
    failNextTurn({ sessionId, code }) { model.queue(sessionId, [{ fail: code }]); return true },
    // ---- the fake core
    async coreStart({ sessionId }) {
      const s = core()
      s.manager = sessionId
      await s.api.runSetups(await world.agentOf(sessionId))
      return true
    },
    coreTargets({ targets }) { core().targets = targets.map((t) => ({ ...t })); core().api.targetsChanged(); return true },
    coreSessions({ targetId, sessions }) { core().sessions[targetId] = sessions.map((x) => ({ ...x })); core().api.targetsChanged(); return true },
    /**
     * The listing changes without telling the targets' listeners: only a fresh read (sessions_list, ui.targets.list())
     * sees it. A race stand-in: the board decides before the host's own observation arrives.
     */
    coreSessionsQuiet({ targetId, sessions }) { core().sessions[targetId] = sessions.map((x) => ({ ...x })); return true },
    /** Re-notifies the targets' listeners with the current listing (the observation arriving late). */
    coreTargetsNotify() { core().api.targetsChanged(); return true },
    /** `offered`: whether ui.asks exists at all (R6: the real core offers none). */
    coreCards({ cards, offered = false }) { core().cards = cards; core().asksOffered = offered; core().api.cardsChanged(); return true },
    coreRefuse({ value }) { core().refuse = value; return true },
    /** session_stop / session_release answers for one session: `{session_stop?, session_release?}` of FAKE_CORE.opAnswer. */
    coreSessionOps({ sessionId, answers }) { core().sessionOps[sessionId] = { ...answers }; return true },
    coreSessionOpsReset() { core().sessionOps = {}; for (const release of core().heldOps.splice(0)) release(); return true },
    /** session ops kept in flight by a `hold` answer, and their release (all of them). */
    coreSessionOpsHeld: () => core().heldOps.length,
    coreSessionOpsRelease() { for (const release of core().heldOps.splice(0)) release(); return true },
    /** Holds every sessions_list call in flight (a slow inventory read) while `value`; false lets the held ones go. */
    coreListHold({ value }) {
      const s = core()
      s.listHold = value
      if (!value) for (const release of s.heldLists.splice(0)) release()
      return true
    },
    coreListHeld: () => core().heldLists.length,
    coreBudget({ turns }) { core().turnBudget = turns; return true },
    coreCurrentWork({ value }) { core().currentWork = value; return true },
    /** Harness diagnostics: what the fake core holds (setups, the manager, whether its agent is live). */
    coreDiag: () => { const s = core(); const agent = s.manager ? ctx.get('agents')?.get(s.manager) : undefined; return { manager: s.manager ?? null, setups: s.setups.map((x) => ({ pluginId: x.pluginId, fibers: x.fibers.size })), agentLive: Boolean(agent), agentId: agent?.id ?? null, api: Boolean(s.api), services: Boolean(ctx.get('fishballInstance')) } },
    coreNotices: ({ from = 0 } = {}) => core().notices.slice(from),
    coreNoticeCount: () => core().notices.length,
    coreIntercepts: () => core().intercepts.map((r) => ({ pluginId: r.pluginId, types: r.types, priority: r.priority ?? 0, live: r.live })),
    coreBridgeCalls: ({ from = 0 } = {}) => core().bridgeCalls.slice(from),
    coreBridgeCount: () => core().bridgeCalls.length,
    /** The session's system prompt sections as DSH assembles them for its agent (`[{name, text}]`). */
    async promptSections({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const assembly = await ctx.get('systemPrompt').assemble({ scope: agent })
      return assembly.sections.map((s) => ({ name: s.name, text: s.text }))
    },
    coreWaitingRows: ({ source }) => core().waitingProviders.get(source)?.list() ?? [],
    coreWaitingQuestions: ({ source }) => core().waitingProviders.get(source)?.questions?.list() ?? [],
    // In the fake Core this operation stands in for admission of a free-text question reply.
    coreWaitingAnswer: ({ source, ...answer }) => core().waitingProviders.get(source)?.questions?.onAnswer(answer) ?? null,
    /** Counts a waiting provider's (`kind` waiting) or page topic's (`kind` topic) onChange calls from now on. */
    coreWatch({ kind, name }) {
      const s = core()
      const provider = (kind === FAKE_CORE.watch.waiting ? s.waitingProviders : s.topics).get(name)
      const key = kind + ':' + name
      s.watches ??= new Map()
      s.watches.get(key)?.dispose?.()
      const entry = { count: 0, dispose: null }
      entry.dispose = provider?.onChange?.(() => { entry.count += 1 }) ?? null
      s.watches.set(key, entry)
      return typeof entry.dispose === 'function'
    },
    coreWatchCount: ({ kind, name }) => core().watches?.get(kind + ':' + name)?.count ?? 0,
    coreTopics: () => [...core().topics.keys()],
    coreFrame: ({ topic }) => core().topics.get(topic)?.frame?.(FAKE_CORE.frameUrl) ?? null,
    /**
     * One managed session's turn-finished (CORE InterceptedEvent): every observer sees it, then the live
     * registration with the highest priority (earliest among equals) whose types include it and whose
     * filter returns true gets it, else it is "delivered to Fishball". Answers the disposition.
     */
    async coreTurnFinished({ target, sessionId, outcome, text, truncated = false, eventId, turnId, sequence }) {
      const s = core()
      const event = {
        source: { targetId: target.targetId, endpointEpoch: target.endpointEpoch, serverName: target.name, name: target.name },
        eventId, mailboxGeneration: FAKE_CORE.mailbox, sequence, type: FAKE_CORE.turnFinished, at: Date.now(),
        sourceSessionId: sessionId, correlationId: null,
        payload: {
          sessionId, outcome,
          ...(text === undefined ? {} : { finalMessage: { text, truncated } }),
          ...(outcome === FAKE_CORE.outcome.stopped ? { stop: { kind: EXT.userKind, message: '' } } : {}),
          assignment: { id: FAKE_CORE.assignment, purpose: FAKE_CORE.workPurpose },
          turnFinal: { version: 1, turnId, sequence, reason: outcome },
        },
        payloadDigest: FAKE_CORE.digest,
      }
      for (const fn of [...s.observers]) { try { await fn(event) } catch { /* an observer's failure is its own */ } }
      const candidates = s.intercepts.filter((r) => { if (!r.live || !r.types.includes(event.type)) return false; try { return r.filter ? r.filter(event) === true : true } catch { return false } })
      candidates.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.order - b.order)
      const winner = candidates[0]
      if (!winner) { s.dispatched.push({ eventId, to: FAKE_CORE.fishball }); return { to: FAKE_CORE.fishball } }
      let accepted = false
      const ctl = { accept: async () => { accepted = true; return true }, commit: async (send) => send(), release: async () => false }
      try { await winner.handler(event, ctl) } catch (error) { s.dispatched.push({ eventId, to: FAKE_CORE.fishball, error: String(error?.message) }); return { to: FAKE_CORE.fishball, threw: true } }
      s.dispatched.push({ eventId, to: winner.pluginId, accepted })
      return { to: winner.pluginId, accepted }
    },

    // ---- the scripted updater
    updaterAnswers({ answers }) { model.updater.answers.push(...answers); return true },
    updaterCalls: ({ from = 0 } = {}) => model.updater.calls.slice(from),
    updaterCallCount: () => model.updater.calls.length,
    /** Requests kept in flight by a `hold` answer, and their release (all of them). */
    updaterHeld: () => model.updater.releases.length,
    updaterRelease() { for (const release of model.updater.releases.splice(0)) release(); return true },
    /** Drops answers a previous case left unused, so no case answers with another's script. */
    updaterReset() { model.updater.answers.length = 0; return true },

    // ---- tools in an agent's own scope
    async tool({ sessionId, name, args }) {
      const agent = await world.agentOf(sessionId)
      const definition = ctx.tools.get(name, agent)
      if (!definition) return { missing: true }
      const callId = EXT.callPrefix + ++callSeq
      try {
        return { value: await definition.execute(args, { callId, rootCallId: callId, name, arguments: args, agent, signal: new AbortController().signal }) }
      } catch (error) { return { threw: world.errorInfo(error) } }
    },
    /** NTW: a tool's description as registered in the agent's scope (null when not visible). */
    async toolDescription({ sessionId, name }) { const d = ctx.tools.get(name, await world.agentOf(sessionId)); return d ? String(d.description ?? '') : null },
    async visibleTools({ sessionId, names }) { const agent = await world.agentOf(sessionId); return Object.fromEntries(names.map((n) => [n, ctx.tools.get(n, agent) !== undefined])) },

    // ---- the manager session
    async humanFollowup({ sessionId, text }) { (await world.agentOf(sessionId)).followup(human(text)); return true },
    async status({ sessionId }) { const a = await world.agentOf(sessionId); return { status: a.status, turn: a.inbox.nextTurn.length, step: a.inbox.nextStep.length } },
    /** The session's stored turn ends: the reason's kind and, for a nested reason (aborted), its own kind (`cause`). */
    async turnEnds({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.turnEnd).map((e) => ({ seq: e.seq, kind: e.data.reason?.kind ?? null, cause: e.data.reason?.reason?.kind ?? null })) },
    async userTexts({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.userMessage).map((e) => ({ kind: e.data.source?.kind ?? null, text: textOf(e.data.content) })) },
    modelId: () => FAKE,
    /** The board row's storage files as DSH's JSON storage units (<home>/storages/<domain>.json), raw text or null. */
    storageUnit: ({ domain }) => { const file = path.join(world.home, STORAGE.dir, domain + STORAGE.ext); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null },
  }
}