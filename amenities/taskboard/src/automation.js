/**
 * The turn-end automation of one DSH (goal-continuation.md): at every eligible turn end of a live,
 * root, non-forked session, one tool-less judge request that both patches that session's board and
 * decides whether to wake the same session with one whitelisted continuation.
 *
 * Fail-closed: anything this module cannot prove skips (no call) or rejects (no write, no wake),
 * and never retries. Every pause is latched in the row and cleared only by an explicit human
 * resume, which waits for the next normal turn end (nothing is replayed).
 *
 * Human first (the launch gate): a human message must never be lost, duplicated or pre-empted by
 * a continuation. The fences, all on the host's public events (see deliver for the policy by
 * arrival time):
 * 1. Before queueing: the session must be idle with both queues empty and no human input since the
 *    judged turn ended; the continuation is a next-turn followup behind anything queued.
 * 2. Queued: a human message inserted while the continuation waits removes it by its own id
 *    (`inbox.remove`), never clearing anyone else's input.
 * 3. Claimed: in `agent/pre-step` the continuation is kept only while its reservation is valid
 *    and nothing human is claimed or queued; otherwise it is stripped from the step and every other
 *    claimed message runs as it would have. Right before the request admits input (the always-empty
 *    required context, evaluated in `refreshContext` after `prepareRequest`), a human message
 *    that arrived meanwhile stops the step (`keepInbox`): the continuation is never written, the
 *    step's other input is handed back in order, and the driver is woken for the queue.
 * 4. Idle: an agent that goes idle with input still queued is woken (no input is stranded).
 * 5. Unload: the row withdraws its queued continuation and markers, stops a step that carries one,
 *    and aborts an in-flight judgment, so nothing of the board's reaches history after it leaves.
 *    A queued continuation that outlived a crash is stripped at its claim (no reservation).
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { HOST, LOG, NAMESPACE, FENCE_CONTEXT } from './constants.js'
import {
  CONTINUATION_SOURCE, DECISION, INTENT, JUDGE_LIMIT, PAUSE, RECEIPT, ROUTE_FOLLOW, WHY,
} from './judge-constants.js'
import { STORE } from './constants.js'
import { isActionable, withRevision } from './board.js'

const aborted = (signal) => new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
import { judgeInput, parseResponse, validateResponse } from './judge-protocol.js'
import { assessProgress, raiseHighWater } from './progress.js'
import { fileReviews, pruneReviews, REVIEW_BY } from './reviews.js'
import { isQuotaFailure, readTurn, waitsOnHuman } from './turns.js'
import { modelRoute } from './judge-model.js'

const isHuman = (message) => HOST.humanSources.includes(message?.source?.kind)
const isContinuation = (message) => message?.source?.kind === CONTINUATION_SOURCE
const queued = (agent) => [...agent.inbox.nextTurn, ...agent.inbox.nextStep]

/**
 * @param options.ctx - the row's context.
 * @param options.store - the per-session store.
 * @param options.model - the judge model port (judge-model.js).
 * @param options.gates - `() => {goal:{ok,missing}, humanFirst:{ok,missing}}` (takeover.js).
 * @param options.waitsElsewhere - `(sessionId) => boolean`: an extra host wait (Fishball cards).
 * @param options.now - epoch milliseconds.
 */
export function createAutomation({ ctx, store, model, gates, waitsElsewhere = () => false, now = Date.now }) {
  const log = ctx.logger(NAMESPACE)
  const agentsOf = () => ctx.get(HOST.agents)
  /** Per live agent: the turn being read, tool writes this turn, the live continuation. */
  const live = new WeakMap()
  const listeners = new Set()
  let version = 0
  const changed = (sessionId) => { version += 1; for (const fn of listeners) { try { fn(sessionId, version) } catch { /* a page listener never fails */ } } }

  const stateOf = (agent) => {
    let state = live.get(agent)
    if (!state) {
      // humanSeq counts every human message inserted into this agent's inbox; a judgment captures it
      // at its turn end, and any change before dispatch means a human spoke inside the chain.
      state = { turnStartSeq: undefined, startBoard: undefined, startHigh: {}, touched: new Set(), attempt: undefined, judging: undefined, humanSeq: 0, markers: new Set() }
      live.set(agent, state)
    }
    return state
  }
  /** The live root agent of a session, if this is still it. */
  const current = (agent) => agentsOf()?.get(agent?.id) === agent ? agent : undefined
  const automatic = () => { const g = gates(); return g.goal.ok && g.humanFirst.ok }
  const enabledFor = (sessionId) => store.settings().enabled && store.row(sessionId).control.enabled
  /** Aborts every in-flight judgment when the row unloads. */
  const lifetime = new AbortController()
  /** The global switch's generation: turning it off and on again is not the old permission. */
  let globalGeneration = 0
  /** The permission a judgment or continuation was granted under; any change revokes it. */
  const permit = (sessionId) => ({ generation: store.row(sessionId).control.generation, global: globalGeneration })
  const stillPermitted = (agent, granted) => !lifetime.signal.aborted && current(agent) !== undefined && automatic() &&
    enabledFor(agent.session.id) && !store.row(agent.session.id).control.pause &&
    store.row(agent.session.id).control.generation === granted.generation && globalGeneration === granted.global
  const markReceipt = (row, turnKey, state) => row.receipts.map((receipt) => receipt.turnKey === turnKey ? { ...receipt, state } : receipt)
  /** A latched pause with the generation bump that revokes everything in flight. */
  const paused = (c, reason, at) => c.pause ? c : { ...c, pause: { reason, at }, generation: c.generation + 1, intent: null }

  /** Commit a control change; `bump` invalidates every in-flight judgment and continuation. */
  function control(sessionId, fn, { bump = false } = {}) {
    return store.change(sessionId, (row) => {
      const next = fn(row.control, row)
      if (next === row.control) return {}
      return { row: { ...row, control: bump ? { ...next, generation: row.control.generation + 1, intent: null } : next } }
    }).then((result) => { changed(sessionId); return result })
  }
  const latch = (sessionId, reason) => control(sessionId, (c) => paused(c, reason, now())).catch(() => {})
  const record = (sessionId, last) => control(sessionId, (c) => ({ ...c, last: { ...last, at: now() } })).catch(() => {})

  /** Revoke a continuation that has not reached the request (its own id only). */
  function revoke(agent, reason) {
    const state = stateOf(agent)
    const attempt = state.attempt
    if (attempt === undefined) return
    attempt.revoked = true
    if (attempt.phase === INTENT.queued) {
      try { agent.inbox.remove(attempt.message.id) } catch { /* the step fence still rejects it */ }
      state.attempt = undefined
    }
    void latch(agent.session.id, reason)
  }

  // ---- reading a turn ----
  function onSessionEvent(session, event) {
    const agent = current(agentsOf()?.get(session.id))
    if (!agent || agent.session !== session) return
    const state = stateOf(agent)
    if (event.type === HOST.turnStart) {
      // The committed board and high-water marks at the turn's start; a judgment of the previous
      // turn still in flight cannot commit into this turn (one judgment per session at a time).
      const row = store.row(session.id)
      state.turnStartSeq = event.seq
      state.startBoard = row.board
      state.startHigh = row.control.highWater
      state.touched = new Set()
      return
    }
    if (event.type === HOST.userMessage && state.attempt && event.data.id === state.attempt.message.id) {
      // Admitted: from here a human message joins this turn in order like any input; the fence
      // only guards the claim-to-admission window.
      state.attempt.phase = INTENT.admitted
      void control(session.id, (c) => c.intent ? { ...c, intent: null } : c).catch(() => {})
      return
    }
    if (event.type === HOST.turnEnd) {
      const start = state.turnStartSeq
      state.turnStartSeq = undefined
      const attempt = state.attempt
      if (attempt && attempt.phase !== INTENT.queued) state.attempt = undefined
      void onTurnEnd(agent, state, start, event).catch((error) => log.warn(LOG.judgeFailed, session.id, error?.code ?? error?.message))
    }
  }

  /** Whether one turn end may be judged; returns a skip reason, or undefined. */
  function skipReason(agent, start, end) {
    const { session } = agent
    if (!automatic()) return WHY.manual
    if (!store.settings().enabled) return WHY.off
    if (!store.row(session.id).control.enabled) return WHY.sessionOff
    if (store.row(session.id).control.pause) return WHY.paused
    if (session.header.origin === HOST.subagentOrigin) return WHY.subagent
    if (start === undefined || start < session.inheritedEventCount || end.seq < session.inheritedEventCount) return WHY.inherited
    if (!store.canWrite()) return WHY.storageUnavailable
    return undefined
  }

  async function onTurnEnd(agent, state, start, end) {
    const sessionId = agent.session.id
    // What this turn did, captured before any await: the next turn may start meanwhile.
    const own = { touched: new Set(state.touched), startBoard: state.startBoard, startHigh: state.startHigh, humanSeq: state.humanSeq }
    const turnKey = sessionId + ':' + start + '-' + end.seq
    const why = skipReason(agent, start, end)
    if (why === WHY.manual || why === WHY.off || why === WHY.sessionOff || why === WHY.subagent || why === WHY.inherited) return
    if (why) return record(sessionId, { outcome: RECEIPT.skipped, reason: why })
    if (store.row(sessionId).receipts.some((receipt) => receipt.turnKey === turnKey)) return
    // One judgment per session at a time: a turn that ends while one is in flight is not judged.
    if (state.judging) return record(sessionId, { outcome: RECEIPT.skipped, reason: WHY.busy })
    // The turn's own events, from its turn/start through its turn/end.
    // oxlint-disable-next-line -- the deprecated synchronous range read is the only bounded reader on rc.3
    const events = agent.session.snapshotEvents(start, end.seq + 1)
    const turn = readTurn(events)
    const reason = end.data.reason
    // Stop conditions latch before anything is sent.
    // A human stop latches; the fence's own cancel, a parent stop and disposal are not this turn's end.
    if (reason?.kind === HOST.aborted) return reason.reason?.kind === HOST.humanCancel ? latch(sessionId, PAUSE.interrupt) : undefined
    // A rejected step made no model call (the board's own empty step, another plugin's reject).
    if (reason?.kind === HOST.blocked) return
    if (reason?.kind === HOST.error) return latch(sessionId, isQuotaFailure(reason) ? PAUSE.quota : PAUSE.error)
    if (!turn.completed || turn.finalText === undefined) return record(sessionId, { outcome: RECEIPT.skipped, reason: WHY.noFinal })
    // oxlint-disable-next-line -- the deprecated synchronous read is the only one on rc.3
    if (waitsOnHuman(agent.session.ownEvents()) || waitsElsewhere(sessionId)) return latch(sessionId, PAUSE.waiting)
    // Queued input means another turn starts right away: that turn's end is the one to judge.
    if (queued(agent).length > 0) return record(sessionId, { outcome: RECEIPT.skipped, reason: WHY.busy })
    const settings = store.row(sessionId).control
    const route = settings.route === ROUTE_FOLLOW ? turn.route : settings.route
    if (!modelRoute(route)) return record(sessionId, { outcome: RECEIPT.skipped, reason: WHY.routeUnknown })
    // In flight from here, synchronously: a human message from now on is seen (onInserted).
    const granted = permit(sessionId)
    const ticket = { granted }
    state.judging = ticket
    try {
      // Reserve the turn's one receipt durably before any byte leaves (no second call after a restart).
      const { after: reserved } = await store.change(sessionId, (row) => {
        if (row.receipts.some((receipt) => receipt.turnKey === turnKey)) return {}
        const receipts = [...row.receipts, { turnKey, state: RECEIPT.reserved, at: now() }].slice(-STORE.receipts)
        return { row: { ...row, receipts } }
      })
      const mine = reserved.receipts.at(-1)
      if (mine?.turnKey !== turnKey || mine.state !== RECEIPT.reserved) return
      const base = reserved.board
      let send
      try { send = await model.prepare(route, judgeInput({ turnKey, board: base, finalText: turn.finalText }), lifetime.signal) }
      catch (error) { return settle(agent, turnKey, { outcome: RECEIPT.skipped, reason: error?.code ?? WHY.modelUnavailable, route }) }
      // The commit point of sending (goal-continuation.md 三个提交点): re-checked synchronously right
      // before the bytes leave; a human message, a switch or a route change since then wins.
      if (!stillPermitted(agent, granted) || state.humanSeq !== own.humanSeq || state.judging !== ticket) {
        return settle(agent, turnKey, { outcome: RECEIPT.skipped, reason: WHY.superseded, route }, state.humanSeq !== own.humanSeq ? PAUSE.human : undefined)
      }
      let text
      try { text = await send() }
      catch (error) {
        const field = typeof error?.field === 'string' ? { field: error.field } : {}
        if (error?.field) log.warn(LOG.judgeFailed, sessionId, (error.code ?? WHY.modelFailed) + ' at ' + error.field)
        return settle(agent, turnKey, { outcome: RECEIPT.rejected, reason: error?.code ?? WHY.modelFailed, ...field, route }, error?.code === WHY.rateLimited ? PAUSE.quota : undefined)
      }
      // A human message after this turn's end (while the judge ran): the human wins, nothing applies.
      if (state.humanSeq !== own.humanSeq) return settle(agent, turnKey, { outcome: RECEIPT.rejected, reason: WHY.superseded, route }, PAUSE.human)
      // Every await point re-checks the same instance, permission and switches.
      if (!stillPermitted(agent, granted)) return settle(agent, turnKey, { outcome: RECEIPT.rejected, reason: WHY.superseded, route })
      let plan
      try {
        plan = validateResponse(parseResponse(text), { turnKey, board: base, finalText: turn.finalText, receipts: new Map(turn.receipts.map((id) => [id, id])) })
      } catch (error) {
        // The failing field's path only (never the response text): enough to see why, nothing sent back.
        log.warn(LOG.judgeFailed, sessionId, WHY.invalidOutput + (error?.field ? ' at ' + error.field : ''))
        return settle(agent, turnKey, { outcome: RECEIPT.rejected, reason: WHY.invalidOutput, ...(typeof error?.field === 'string' ? { field: error.field } : {}), route })
      }
      await accept(agent, own, { turnKey, base, granted, plan, turn, route })
    } finally { if (state.judging === ticket) state.judging = undefined }
  }

  /** Record a rejection or skip on the reserved receipt; optionally latch a pause. */
  async function settle(agent, turnKey, last, pause) {
    const sessionId = agent.session.id
    const at = now()
    await store.change(sessionId, (row) => {
      const withLast = { ...row.control, last: { ...last, at } }
      return { row: { ...row, receipts: markReceipt(row, turnKey, last.outcome), control: pause ? paused(withLast, pause, at) : withLast } }
    }).catch(() => {})
    changed(sessionId)
  }

  /** Commit an accepted judgment: patch, reviews, progress count, decision, intent — one write. */
  async function accept(agent, own, { turnKey, base, granted, plan, turn, route }) {
    const sessionId = agent.session.id
    const at = now()
    let wake
    try {
      await store.change(sessionId, (row) => {
        // The commit point of the result: the same revision and permission, decided in this queue.
        if (row.board.revision !== base.revision || !stillPermitted(agent, granted) || stateOf(agent).humanSeq !== own.humanSeq) {
          return { row: { ...row, receipts: markReceipt(row, turnKey, RECEIPT.rejected),
            control: { ...row.control, last: { outcome: RECEIPT.rejected, reason: WHY.stale, route, at } } } }
        }
        const tasks = row.board.tasks.map((task) => plan.writes.has(task.id) ? { ...task, ...plan.writes.get(task.id), updatedAt: at } : task)
        const written = plan.writes.size > 0 ? { ...row.board, tasks } : row.board
        // The patch and its reviews (each reviewed task to awaiting_review) are one revision.
        const filed = fileReviews(row.reviews, written, plan.reviews, { by: REVIEW_BY.judge, at, key: turnKey })
        const board = withRevision(row.board, filed.board)
        const reviews = pruneReviews(filed.reviews, board)
        const startBoard = own.startBoard ?? base
        const touched = new Set([...own.touched, ...plan.writes.keys()])
        const progress = assessProgress({ startBoard, touched, board, highWater: own.startHigh ?? row.control.highWater, receipts: turn.receipts, credited: row.control.credited })
        const stall = progress.progressed ? 0 : row.control.stall + 1
        let pause = null
        if (plan.waitHuman) pause = { reason: PAUSE.waitHuman, at }
        else if (stall >= JUDGE_LIMIT.stallLimit) pause = { reason: PAUSE.stall, at }
        const continuing = plan.decision === DECISION.continue && pause === null
        const intent = continuing ? { state: INTENT.pending, taskId: plan.targetTaskId, text: plan.continuationText, revision: board.revision, turnKey } : null
        wake = continuing ? intent : undefined
        return {
          row: {
            ...row, board, reviews,
            receipts: markReceipt(row, turnKey, RECEIPT.accepted),
            control: { ...row.control, stall, highWater: raiseHighWater(row.control.highWater, board), credited: progress.credited.slice(-STORE.receipts), pause, intent,
              last: { outcome: RECEIPT.accepted, reason: WHY.accepted, decision: plan.decision, woke: false, route, at } },
          },
        }
      })
    } catch { return }
    changed(sessionId)
    if (wake) await deliver(agent, wake, granted, own.humanSeq)
  }

  /**
   * Queue the continuation only when nothing else waits; the fences guard it from here on.
   * What happens to a human message, by when it arrives (the user's launch gate 2):
   * - before the judged turn ended: it is in the inbox, so that turn end is skipped (busy) and the
   *   human's own turn end is the next judgment;
   * - after the turn end, up to this dispatch (judge in flight, accepting, waiting for idle): it is
   *   left exactly where DSH queued it, nothing is queued after it, and the board latches 'human';
   * - after dispatch: fences 2 and 3 (onInserted, preStep, fence) withdraw or strip the
   *   continuation, so the human message runs first and once.
   * The board never drops, moves or delays a human message.
   */
  async function deliver(agent, intent, granted, humanSeq) {
    const sessionId = agent.session.id
    const state = stateOf(agent)
    // The turn's driver goes idle just after its turn/end; a fast judgment may land before that.
    if (agent.status !== HOST.idle) await agent.whenIdle()
    // The agent's own delegation must settle first (goal-continuation.md 主会话准入), as native.
    const subagents = ctx.get(HOST.subagents)
    if (typeof subagents?.waitForTreeWork === 'function') {
      await Promise.race([subagents.waitForTreeWork(agent).catch(() => false), aborted(lifetime.signal)])
    }
    const row = store.row(sessionId)
    const human = state.humanSeq !== humanSeq || queued(agent).some(isHuman)
    if (human || !stillPermitted(agent, granted) || agent.status !== HOST.idle || queued(agent).length > 0 ||
        row.board.revision !== intent.revision) {
      if (human) void latch(sessionId, PAUSE.human)
      void control(sessionId, (c) => ({ ...c, intent: null, last: c.last && { ...c.last, woke: false } })).catch(() => {})
      return
    }
    const message = createUserMessage({
      content: [{ type: HOST.textBlock, text: intent.text + '\n' + intent.taskId }],
      source: { kind: CONTINUATION_SOURCE, taskId: intent.taskId, turnKey: intent.turnKey },
    })
    state.attempt = { message, intent, granted, phase: INTENT.queued, revoked: false }
    try { agent.followup(message) } catch {
      state.attempt = undefined
      void latch(sessionId, PAUSE.deliveryUnknown)
      return
    }
    // A human message inserted re-entrantly during the followup itself: withdraw ours by its id.
    if (state.humanSeq !== humanSeq) {
      try { agent.inbox.remove(message.id) } catch { /* the step fence strips it */ }
      if (state.attempt?.message.id === message.id) state.attempt = undefined
      void latch(sessionId, PAUSE.human)
      return
    }
    void control(sessionId, (c) => ({ ...c, intent: { ...c.intent, state: INTENT.queued }, last: c.last && { ...c.last, woke: true } })).catch(() => {})
  }

  /** Whether the continuation in `messages` is still the one this module reserved, unrevoked. */
  function validAttempt(agent, message) {
    const state = stateOf(agent)
    const attempt = state.attempt
    const row = store.row(agent.session.id)
    return attempt !== undefined && attempt.message.id === message.id && !attempt.revoked && stillPermitted(agent, attempt.granted) &&
      row.board.revision === attempt.intent.revision && isActionable(row.board.tasks.find((task) => task.id === attempt.intent.taskId) ?? {})
  }

  /**
   * Stop this step before its input is written and make sure what is queued still runs. The loop
   * latches a wake only for input sent after an abort (dsh-agent-loop agent.ts send/wakeDriver),
   * and a human message queued before it would otherwise wait for the next wake. So after the
   * abort (keepInbox: nobody's input is touched) one empty marker of this module's own is sent with
   * wakeup: the loop starts the next turn, which claims the queue in its order; the marker itself is
   * never admitted (preStep strips it, or removes it while still queued).
   */
  function stopStep(agent, unadmitted = []) {
    // Claimed input of this step that the loop will not write once aborted: back to next-step, in
    // order, under its own ids (it never reached history, so this is no duplicate).
    for (const message of unadmitted.toReversed()) {
      if (queued(agent).some((candidate) => candidate.id === message.id)) continue
      try { agent.inbox.prepend(HOST.nextStepTarget, message) } catch { log.warn(LOG.redeliverFailed, agent.session.id) }
    }
    agent.cancel({ kind: HOST.hookCancel, reason: FENCE_CONTEXT.cancelReason }, { keepInbox: true })
    wake(agent)
  }

  /** Drop this module's own wake markers: strip claimed ones, withdraw ones still queued. */
  function dropMarkers(agent, state, messages) {
    for (const id of state.markers) {
      if (messages.some((message) => message.id === id)) { state.markers.delete(id); continue }
      try { if (agent.inbox.remove(id)) state.markers.delete(id) } catch { /* stripped when claimed */ }
    }
  }

  /**
   * The claimed step. A continuation is kept only while its reservation is live and valid and no
   * human message is in the same batch; otherwise it, and any marker, is stripped from the step and
   * every other claimed message runs as it would have (nothing handed back, reordered or dropped).
   * A step left with nothing but the runtime context opens no model call.
   */
  async function preStep({ agent, messages, signal }, next) {
    const state = stateOf(agent)
    const ours = (message) => isContinuation(message)
    if (!messages.some(ours)) { dropMarkers(agent, state, messages); return next() }
    dropMarkers(agent, state, messages)
    const decision = await next()
    if (signal.aborted || decision.kind === HOST.rejectStep) return decision
    const own = decision.messages.find((message) => ours(message) && message.id === state.attempt?.message.id)
    const others = decision.messages.filter((message) => !ours(message) && message.source?.kind !== HOST.runtimeContextSource)
    if (own && validAttempt(agent, own) && !messages.some(isHuman) && !queued(agent).some(isHuman) &&
        decision.messages.filter(ours).length === 1) {
      state.attempt.phase = INTENT.dispatched
      state.attempt.others = others
      return decision
    }
    if (own) { state.attempt.revoked = true; state.attempt = undefined }
    // A human message queued meanwhile goes first: stop this step and hand its input back behind it.
    if (others.length > 0 && queued(agent).some(isHuman)) { stopStep(agent, others); return { ...decision, messages: [] } }
    if (others.length > 0) return { ...decision, messages: decision.messages.filter((message) => !ours(message)) }
    // Nothing of anyone else's in this step: reject it, so no outer pre-step hook can refill it
    // into a paid model call with no input. The driver goes idle (a 'blocked' turn); fence 4 wakes
    // it for anything queued meanwhile.
    return { kind: HOST.rejectStep }
  }

  /**
   * The last fence, evaluated by refreshContext after prepareRequest and before the step's input
   * is written: a human message that arrived meanwhile stops the step, so the continuation never
   * reaches history and the human message is claimed by the next turn.
   */
  function fence(agent, { signal }) {
    agent = current(agent)
    const attempt = agent && live.get(agent)?.attempt
    if (!agent || attempt?.phase !== INTENT.dispatched || !signal || signal.aborted) return FENCE_CONTEXT.text
    if (queued(agent).some(isHuman) || attempt.revoked) {
      attempt.revoked = true
      live.get(agent).attempt = undefined
      stopStep(agent, attempt.others ?? [])
    }
    return FENCE_CONTEXT.text
  }

  function onInserted({ agent, message }) {
    if (isContinuation(message)) return
    const state = stateOf(agent)
    if (isHuman(message)) {
      state.humanSeq += 1
      if (state.attempt) revoke(agent, PAUSE.human)
      else if (state.judging) {
        state.judging = undefined
        void latch(agent.session.id, PAUSE.human)
      }
    }
  }

  function onStatus({ agent, status }) {
    if (status !== HOST.idle) return
    const state = stateOf(agent)
    // A continuation still queued at idle can no longer run (the loop claims pending input before
    // it goes idle, so this is an aborted claim): withdraw it, never strand others.
    if (state.attempt?.phase === INTENT.queued) {
      try { agent.inbox.remove(state.attempt.message.id) } catch { /* fence 3 still rejects it */ }
      state.attempt = undefined
    }
    // Fence 4: an emptied first step returns the driver to idle without claiming what was queued in
    // the meantime (agent.ts turn: step 0 with no messages); wake it, so no input is stranded.
    if (queued(agent).some((message) => !isContinuation(message))) wake(agent)
  }

  /** Start the driver for what is queued: one empty marker of this module's own, sent with wakeup. */
  function wake(agent) {
    const state = stateOf(agent)
    const marker = createUserMessage({ content: [{ type: HOST.textBlock, text: FENCE_CONTEXT.text }], source: { kind: CONTINUATION_SOURCE, marker: true } })
    state.markers.add(marker.id)
    try { agent.send(marker, HOST.nextTurn, true) } catch { state.markers.delete(marker.id); log.warn(LOG.redeliverFailed, agent.session.id) }
  }

  /** Explicit human resume: clear the latch; the next normal turn end is the next judgment. */
  const resume = (sessionId) => control(sessionId, (c) => ({ ...c, pause: null, stall: 0 }), { bump: true })
  const setSession = (sessionId, enabled) => control(sessionId, (c) => ({ ...c, enabled }), { bump: true })
  const setRoute = (sessionId, route) => control(sessionId, (c) => ({ ...c, route }), { bump: true })
  const setGlobal = (enabled) => {
    globalGeneration += 1
    return store.change(undefined, (row, global) => ({ global: { ...global, enabled } })).then(() => changed(undefined))
  }
  /** A tool write of this turn (progress.js counts only the current turn's own writes). */
  const toolWrote = (sessionId, taskIds) => {
    const agent = agentsOf()?.get(sessionId)
    if (agent) for (const id of taskIds) stateOf(agent).touched.add(id)
  }

  /**
   * A session attached (row start, or a new agent): a judgment or continuation left in flight by an
   * earlier process has an unknown outcome, so it latches 'delivery-unknown' (host-contract.md §一,
   * 重启): never judged again, never re-sent. A stale continuation still queued is withdrawn.
   */
  async function reconcile(agent) {
    const sessionId = agent.session.id
    if (!store.hasRow(sessionId)) return
    const row = store.row(sessionId)
    const inFlight = row.receipts.some((receipt) => receipt.state === RECEIPT.reserved) || row.control.intent !== null
    for (const message of queued(agent).filter(isContinuation)) { try { agent.inbox.remove(message.id) } catch { /* stripped at its claim */ } }
    if (!inFlight) return
    await store.change(sessionId, (current) => ({
      row: { ...current, receipts: current.receipts.map((receipt) => receipt.state === RECEIPT.reserved ? { ...receipt, state: RECEIPT.rejected } : receipt),
        control: paused({ ...current.control, intent: null }, PAUSE.deliveryUnknown, now()) },
    })).catch(() => {})
    changed(sessionId)
  }

  /** The row unloads: nothing of the board's may reach history after it (fence 5). */
  async function dispose() {
    lifetime.abort()
    const waits = []
    for (const agent of agentsOf()?.list() ?? []) {
      const state = live.get(agent)
      if (!state) continue
      for (const id of [state.attempt?.message.id, ...state.markers]) { if (id) try { agent.inbox.remove(id) } catch { /* already claimed */ } }
      if (state.attempt?.phase === INTENT.dispatched) {
        stopStep(agent, state.attempt.others ?? [])
        // The marker this sends is withdrawn again: the row is leaving.
        for (const id of state.markers) try { agent.inbox.remove(id) } catch { /* already claimed */ }
        waits.push(agent.whenIdle())
      }
      state.attempt = undefined
      state.judging = undefined
    }
    await Promise.allSettled(waits)
  }

  return Object.freeze({
    onSessionEvent, preStep, fence, onInserted, onStatus, resume, setSession, setRoute, setGlobal, toolWrote, reconcile, dispose, changed,
    version: () => version,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    automatic,
  })
}