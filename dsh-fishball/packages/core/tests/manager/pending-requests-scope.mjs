/**
 * W04 (未答提醒只给所属任务 / undecided-request reminders go only to the owning task), the reminder's scope at unit level:
 * src/manager/pending-requests.js `watchPendingRequests({..., scope})` with `new RequestScope({ownerOf})` (main) and
 * `new TaskRequestScope({ownerOf, taskId, isBound})` (a task). Black box from the lead's W04 requirements only (the
 * module's body was not read); the world is ./pending-world.mjs and the notice oracles are ./pending-notice.mjs's.
 *
 * Requirements used (only these):
 * - R1: each task Session has its own watcher over its own turn ends, deduped by session + seq; main keeps its own.
 * - R2 (refined by the lead's review, 2026-12-18: one rule with the task answer guard): ownership is decided before
 *   counts, summary and waiting entries. A request is task T's only when ownerOf({targetId, endpointEpoch, sessionId})
 *   answers T's binding AND check({taskId, bindingId, targetId, endpointEpoch, sessionId, requestId: approvalId,
 *   offerId}) answers {ok: true} (the ledger routed that very offer, latest revision, to T under that binding, and it
 *   is neither answered nor settled). Main's: ownerOf null, OR bound to a task but check refuses 'expired' (routed to
 *   main / under an older binding / not in the ledger). check refusing 'already-settled' → nobody; ownerOf throwing →
 *   nobody, with an "owner unknown" warning at most once per code per read. A scope without check refuses 'expired'.
 *   The headline
 *   count, "reminded K×", the set repeat number, the "Already asked and waiting" entries and the "not listed"
 *   sentence cover the scope's own requests only; nothing of its own → no enqueue. ownerOf throwing → listed by
 *   nobody. Another endpoint epoch is another worker. A task calls approvals_list only for sessions whose current
 *   owner is that task (main reads every session's: it may own requests of task-bound workers).
 * - R3: a reminder is keyed '<the watcher's session id>:<turn end seq>'.
 * - R4: after the reads: still bound (isBound), still the latest work turn end, and ownership re-claimed (a worker
 *   re-bound or detached during the read is not reminded to the task); otherwise nothing.
 * - R5: a Stop (outcome stopped) or teardown during the read, or the scope's disposal → the late result is not
 *   enqueued; a turn admitting only notices (the reminder itself) reminds nothing.
 * - R6: a task's "Answer with" call adds taskId and stepId (stepId only when the binding has one); its options are
 *   only "answer" and "no longer wanted" without the "close that task" clause, and no ask_user, ask_user_withdraw or
 *   session_release. Main's answer call ({sessionId, approvalId|questionId, offerId}) and options are unchanged.
 * - R7: RequestScope's ownerOf defaults to () => null: every request is main's, as before.
 * - API: new RequestScope({ownerOf, check, logger}), new TaskRequestScope({ownerOf, check, taskId, isBound, logger});
 *   check(args) → {ok: true, key} | {ok: false, code: 'expired' | 'already-settled'}.
 *
 * Level: unit (in-process; the fake connector plan, ownership table and agent scope of ./pending-world.mjs; the
 * module's real wake text). Several watchers (main, task A, task B) read ONE connector plan and ONE board
 * ownership table, each over its own Session's turns.
 * Techniques: UC (W04-1 / W04-2 / W04-3 acceptance), DT (owner classes × scope, left-out reasons × ownership,
 * options × role × card), EP (step / no step, answer kinds), BVA (0 / 1 / 2 own requests among foreign ones),
 * ST (counters across ownership changes; read in flight → rebind / unbind / newer turn / Stop / teardown / dispose;
 * replays).
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { TOOL } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { deferred, spin } from 'fishball-test-helpers/wait'
import { A as X, B as Y, R, pendRow as row, request, session, worldOf } from './pending-world.mjs'
import { FIX, WN, blockOf, parse, rememberedOf, setCount } from './pending-notice.mjs'

/** Fixture data and the requirements' words for W04. */
export const W4 = Object.freeze({
  role: Object.freeze({ main: 'main', A: 'A', B: 'B' }),
  session: Object.freeze({ main: R.managerSession, A: 'fbtest-w04-task-session-A', B: 'fbtest-w04-task-session-B' }),
  task: Object.freeze({ A: 'fbtest-w04-task-A', B: 'fbtest-w04-task-B', lookalike: 'fbtest-w04-task-A-2' }),
  step: 'fbtest-w04-step-1',
  worker: Object.freeze({
    a1: 'fbtest-w04-worker-a1', a2: 'fbtest-w04-worker-a2', a3: 'fbtest-w04-worker-a3', b: 'fbtest-w04-worker-b', m: 'fbtest-w04-worker-m',
    m2: 'fbtest-w04-worker-m2', unknown: 'fbtest-w04-worker-unknown', oldEpoch: 'fbtest-w04-worker-old-epoch',
    otherTarget: 'fbtest-w04-worker-other-target', lookalike: 'fbtest-w04-worker-lookalike', notRouted: 'fbtest-w04-worker-not-routed',
    olderBinding: 'fbtest-w04-worker-older-binding', settled: 'fbtest-w04-worker-settled', revision: 'fbtest-w04-worker-revision',
  }),
  /** An endpoint epoch of X that is not its current one. */
  oldEpoch: 'e-fbtestw04oldepoch00',
  bindingPrefix: 'fbtest-w04-binding-',
  ownerFault: 'fbtest-w04: the board cannot tell the owner now',
  /** The codes ownerOf's errors carry (the board starting: wake-unavailable; another code for the per-code rule). */
  ownerCode: Object.freeze({ unavailable: 'wake-unavailable', other: 'fbtest-w04-other-code' }),
  /** check's refusal codes (the MCP refusal codes). */
  refusal: Object.freeze({ expired: 'expired', settled: 'already-settled' }),
  ledgerKeyPrefix: 'fbtest-w04-ledger-',
  /** The check arguments, in the order the guard names them. */
  checkKeys: Object.freeze(['taskId', 'bindingId', 'targetId', 'endpointEpoch', 'sessionId', 'requestId', 'offerId']),
  /** A newer revision's offer id of the same request (K1 offer id: '<approvalId>.r<n>'). */
  revision2: (d) => d.approvalId + '.r2',
  cardId: 'fbtest-w04-card-1',
  origin: 'pending-request',
  headlineCount: /^Undecided managed-session requests: (\d+) /,
  keySeparator: ':',
  closeClause: /close (that|the) task/i,
  notWanted: /no longer wanted/i,
  /** R6: a task's options are the answer option and the "no longer wanted" option. */
  taskOptions: 4,
  ids: Object.freeze({ taskId: 'taskId', stepId: 'stepId' }),
  /** Main's answer call names exactly these keys (plus the request id key). */
  mainCallKeys: Object.freeze(['sessionId', 'offerId']),
  minute: 60_000,
})
export const ROLE = W4.role
const titleOf = (worker) => 'FBTEST ' + worker
/** A request of `kind` that has been waiting five minutes at the clock's start (older than any turn of a row). */
export const old = (kind, fields = {}) => request(kind, { at: R.clockStart - 5 * W4.minute, ...fields })
/** One request of `kind` that arrived at the start of the next turn (D1(a)'s at >= turn start). */
export const arrived = (kind) => request(kind, { at: R.clockStart })

/** The connector plan: every worker's session on target X, holding its live requests. */
export function planOf(entries) {
  for (const [worker] of entries) assert.equal(typeof worker, 'string', 'harness: a worker id')
  return { [X.targetId]: { sessions: entries.map(([worker, approvals]) => ({ session: session(worker, titleOf(worker)), approvals })) } }
}
/** The live request list of `worker` in `plan` (mutable: the connector's state). */
export const liveOf = (plan, worker) => plan[X.targetId].sessions.find((s) => s.session.sessionId === worker).approvals

/**
 * The board's work bindings as ownerOf answers them (W03 R1 restated): the ONE active binding of the worker on exactly
 * that target epoch → {taskId, stepId, bindingId}, else null; a worker in `unknown` throws (the board is starting).
 */
export function board() {
  const bindings = []
  const calls = []
  const unknown = new Map()
  /** The ledger's routes: {taskId, bindingId, targetId, endpointEpoch, sessionId, requestId, offerId}. */
  const routes = []
  const settled = new Set()
  const checks = []
  const b = {
    bindings, calls, unknown, routes, settled, checks,
    /** The worker's current active binding on `view` (default X), else undefined. */
    /** The requests main was handed while no task held their worker: they stay main's to answer (events/answers.js heldByMain). */
    mains: new Set(),
    heldByMain: ({ requestId }) => b.mains.has(requestId),
    current: (worker, view = X) => bindings.find((y) => y.active && y.sessionId === worker && y.targetId === view.targetId && y.endpointEpoch === view.endpointEpoch),
    /** The ledger routes each of `requests` (its offerId as given) under the worker's CURRENT binding. */
    route(worker, requests, view = X) {
      const x = b.current(worker, view)
      assert.ok(x, 'harness: route needs a current binding of ' + worker)
      for (const d of requests) routes.push({ taskId: x.taskId, bindingId: x.bindingId, targetId: x.targetId, endpointEpoch: x.endpointEpoch, sessionId: worker, requestId: d.approvalId, offerId: d.offerId })
    },
    /** Bind the worker to `taskId` and route `requests` to it: they are that task's. */
    own(worker, taskId, requests, options) { b.bind(worker, taskId, options); b.route(worker, requests, options?.view) },
    /** The worker's owner cannot be told: ownerOf throws an error with `code`. */
    unknownOwner(worker, code = W4.ownerCode.unavailable) { unknown.set(worker, code) },
    /** The task answer guard (W03 events/answers.js check) restated: that offer routed under that binding, not settled. */
    check(args) {
      checks.push({ ...args })
      const r = routes.find((y) => W4.checkKeys.every((k) => y[k] === args?.[k]))
      if (!r) return { ok: false, code: W4.refusal.expired }
      if (settled.has(r.offerId)) return { ok: false, code: W4.refusal.settled }
      return { ok: true, key: W4.ledgerKeyPrefix + routes.indexOf(r) }
    },
    bind(worker, taskId, { stepId = null, view = X, endpointEpoch = view.endpointEpoch } = {}) {
      const binding = { targetId: view.targetId, endpointEpoch, sessionId: worker, taskId, stepId, bindingId: W4.bindingPrefix + (bindings.length + 1), active: true }
      bindings.push(binding)
      return binding
    },
    detach(worker) { for (const x of bindings) if (x.sessionId === worker) x.active = false },
    /** Detach the worker's bindings, then bind it to `taskId` (null: leave it unbound). */
    rebind(worker, taskId, options) { b.detach(worker); if (taskId !== null) b.bind(worker, taskId, options) },
    ownerOf(args) {
      calls.push({ ...args })
      if (unknown.has(args?.sessionId)) throw Object.assign(new Error(W4.ownerFault), { code: unknown.get(args.sessionId) })
      const x = bindings.find((y) => y.active && y.targetId === args?.targetId && y.endpointEpoch === args?.endpointEpoch && y.sessionId === args?.sessionId)
      return x ? { taskId: x.taskId, stepId: x.stepId, bindingId: x.bindingId } : null
    },
  }
  return b
}

async function waitFor(predicate) {
  const start = performance.now()
  while (!predicate() && performance.now() - start < R.waitMs) await spin()
  return predicate()
}

let mod
/**
 * One watcher of `role` (main, A or B) over `plan` and the board `owners`: the module's real watchPendingRequests on
 * its own world, whose Session id is that role's. The world adds: `facts` (each turn-end fact the watcher received),
 * `replay(fact)` (hands a fact to the watcher again), `holdApprovals()` (holds every approvals_list answer after the
 * connector produced it: the reads are in flight with the data already read; answers release) and `bound` (what
 * isBound() answers for a task).
 */
export async function watcher(role, plan, owners, { views = [X], scope } = {}) {
  mod ??= await importBound(R.entry)
  const w = worldOf(views, plan)
  const sessionId = W4.session[role]
  w.managerSession.id = sessionId
  w.agent.id = sessionId
  w.role = role
  w.sessionId = sessionId
  w.bound = { value: true }
  w.facts = []
  const handlers = []
  const onTurnEnd = (listener) => { handlers.push(listener); return w.onTurnEnd((fact) => { w.facts.push(structuredClone(fact)); listener(fact) }) }
  w.replay = (fact) => { for (const listener of handlers) listener(structuredClone(fact)) }
  const held = { gate: null }
  w.holdApprovals = () => { held.gate = deferred(); return () => { const gate = held.gate; held.gate = null; gate?.resolve() } }
  const targets = {
    list: w.targets.list,
    async callTool(source, name, args) {
      const gate = name === TOOL.approvalsList ? held.gate : null
      const out = await w.targets.callTool(source, name, args)
      if (gate) await gate.promise
      return out
    },
  }
  const ownScope = scope ?? (role === ROLE.main
    ? new mod.RequestScope({ ownerOf: owners.ownerOf, check: owners.check, heldByMain: owners.heldByMain, logger: w.logger })
    : new mod.TaskRequestScope({ ownerOf: owners.ownerOf, check: owners.check, taskId: W4.task[role], isBound: () => w.bound.value, logger: w.logger }))
  mod.watchPendingRequests({
    agentCtx: w.agentCtx, agent: w.agent, targets, onTurnEnd, enqueueWake: w.enqueueWake, logger: w.logger,
    cards: () => w.cards, now: () => w.clock.now, scope: ownScope,
  })
  return w
}

/** What a work turn admits per role: main the owner's message, a task a connector batch (no offer). */
const WORK = Object.freeze({ [ROLE.main]: ['user'], [ROLE.A]: [FIX.batch([{}])], [ROLE.B]: [FIX.batch([{}])] })

/**
 * One turn of `w` admitting `kinds` (default: its role's work), ended with `reason`; then the harness waits.
 * `expect` is how many enqueues the turn adds (0 or 1). Answers {seq, input, notice}.
 */
export async function turn(w, expect, { kinds = WORK[w.role], reason = R.reason.completed, where = '' } = {}) {
  const before = w.notified.length
  const seq = w.turn(kinds, reason)
  await w.settle(before + expect)
  assert.equal(w.notified.length, before + expect, where + ' ' + w.role + ': enqueues after the turn: ' + JSON.stringify(w.notified.slice(before).map((n) => n.summary)))
  const input = expect ? w.notified[before] : undefined
  return { seq, input, notice: input ? parse(input.summary) : undefined }
}
/** The reminder input is an ordinary pending-request wake keyed by the watcher's own session and the turn end seq. */
export function assertInput(w, input, seq) {
  assert.equal(input.origin, W4.origin)
  assert.equal(input.source, R.pluginId)
  assert.equal(input.wake, true)
  assert.equal(input.key, w.sessionId + W4.keySeparator + seq, w.role + ': the key names its own session and the turn end')
}
export const countOf = (notice) => Number(W4.headlineCount.exec(notice.headline)?.[1])
/** Exactly `own` are listed (one item each, headline n = own.length); every id of `foreign` is absent from the text. */
export function assertListedOnly(notice, own, foreign, where) {
  for (const d of foreign) assert.equal(notice.text.includes(d.approvalId), false, where + ': foreign request ' + d.approvalId + ' appears in ' + JSON.stringify(notice.text))
  for (const d of own) assert.ok(blockOf(notice, d), where + ': own request ' + d.approvalId + ' listed in ' + JSON.stringify(notice.text))
  assert.equal(countOf(notice), own.length, where + ': headline count in ' + JSON.stringify(notice.headline))
  assert.equal(notice.items.length, own.length, where + ': one item per own request')
}
/** The sessions whose approvals_list the watcher called. */
const approvalReads = (w) => [...new Set(w.calls.filter((c) => c.name === TOOL.approvalsList).map((c) => c.args?.sessionId))].sort()
/** The JSON object of `d`'s "Answer with:" call. */
function answerCall(notice, d) {
  const line = blockOf(notice, d)?.find((l) => l.includes(WN.answerWith))
  assert.ok(line, 'no Answer-with line for ' + d.approvalId + ' in ' + JSON.stringify(notice.text))
  const call = line.slice(line.indexOf(WN.answerWith) + WN.answerWith.length)
  return JSON.parse(firstObject(call))
}
/** The first balanced JSON object literal in `text` (strings honoured), so text after the call does not matter. */
function firstObject(text) {
  const start = text.indexOf('{')
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i += 1) {
    const c = text[i]
    if (inString) { if (c === '\\') i += 1; else if (c === '"') inString = false; continue }
    if (c === '"') inString = true
    else if (c === '{') depth += 1
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  assert.fail('no JSON object in ' + JSON.stringify(text))
}
/** An open card (questions.list() shape) asking about each of `[worker, d]`. */
export function cardAbout(pairs) {
  return { kind: 'question', handle: W4.cardId, cardId: W4.cardId, sessionId: R.managerSession, askedAt: R.clockStart - 60 * W4.minute, state: 'open',
    questions: pairs.map(([worker, d], i) => ({ id: 'fbtest-w04-q' + i, question: 'FBTEST may it?', about: { sessionId: worker, requestId: d.approvalId } })) }
}

export function registerPendingScopeCases() {
  // ============================================================== W04-1 / W04-2 / W04-3 acceptance (unit)
  row('W04-1', 'UC-01; W04-2 answered', 'A\'s worker raises a request routed to A and carried by A\'s first turn (left out, nothing); A\'s next work turn ends with it undecided → only A gets ONE reminder listing it (headline 1, key A:<seq>); B\'s and main\'s work turns enqueue nothing of it (main lists only its own unowned request, headline 1); once answered in the worker session A\'s next work turn enqueues nothing', async () => {
    const reqA = old('permission')
    const reqM = old('question')
    const plan = planOf([[W4.worker.a1, [reqA]], [W4.worker.b, []], [W4.worker.m, [reqM]]])
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [reqA], { stepId: W4.step })
    owners.own(W4.worker.b, W4.task.B, [])
    const [main, a, b] = [await watcher(ROLE.main, plan, owners), await watcher(ROLE.A, plan, owners), await watcher(ROLE.B, plan, owners)]
    await turn(a, 0, { kinds: [FIX.batch([{ offerId: reqA.offerId }])], where: 'A\'s first turn carried the request' })
    const second = await turn(a, 1, { where: 'A\'s next work turn' })
    assertInput(a, second.input, second.seq)
    assertListedOnly(second.notice, [reqA], [reqM], 'A')
    await turn(b, 0, { where: 'B\'s work turn' })
    const m = await turn(main, 1, { where: 'main\'s work turn' })
    assertInput(main, m.input, m.seq)
    assertListedOnly(m.notice, [reqM], [reqA], 'main')
    liveOf(plan, W4.worker.a1).length = 0
    await turn(a, 0, { where: 'W04-2: answered in the worker session' })
    assert.equal(main.notified.concat(b.notified).some((n) => n.summary.includes(reqA.approvalId)), false, 'main or B was reminded of A\'s request')
  })

  row('W04-3', 'ST-01 replay and self loop', 'task A: a work turn → one reminder; the same turn end fact replayed → nothing more; the fact with a lower seq → nothing; a turn admitting only the reminder notice → nothing; a later work turn → a second reminder with another key', async () => {
    const reqA = old('permission')
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [reqA])
    const a = await watcher(ROLE.A, planOf([[W4.worker.a1, [reqA]]]), owners)
    const first = await turn(a, 1)
    const fact = a.facts.at(-1)
    assert.equal(fact.seq, first.seq, 'harness: the fact of the turn')
    a.replay(fact)
    await a.settle()
    assert.equal(a.notified.length, 1, 'a replay of the same turn end enqueued again')
    a.replay({ ...fact, seq: fact.seq - 1 })
    await a.settle()
    assert.equal(a.notified.length, 1, 'an older turn end enqueued')
    await turn(a, 0, { kinds: [FIX.notice], where: 'the reminder-only turn' })
    const later = await turn(a, 1, { where: 'a later work turn' })
    assertInput(a, later.input, later.seq)
    assert.notEqual(later.input.key, first.input.key)
  })

  // ============================================================== W04-2: who lists what (decision table)
  row('W04-2', 'DT-01 owner × ledger × scope', 'A lists a1 (step) and a2 (routed to A under its current binding); B lists b; main lists m (unbound), old-epoch and other-target (no owner on X\'s current epoch) and not-routed (bound since, but main was handed it first); nobody lists older-binding (routed under a detached binding), revision (the ledger routed r1, the live offer is r2) (AUD-P2-02: check refused expired, never main\'s), unknown (ownerOf throws), settled (check already-settled) or look-alike (task A-2\'s); each headline counts its own only; A and B call approvals_list only for sessions whose current owner they are; check asked with the guard\'s seven fields', async () => {
    const w = W4.worker
    const req = {
      a1: old('permission'), a2: old('question'), b: old('permission'), m: old('plan'), unknown: old('permission'), oldEpoch: old('question'),
      otherTarget: old('permission'), lookalike: old('question'), notRouted: old('permission'), olderBinding: old('question'), settled: old('permission'), revision: old('question'),
    }
    const r1 = { ...req.revision }
    req.revision = { ...req.revision, offerId: W4.revision2(req.revision) }
    const plan = planOf(Object.entries(req).map(([k, d]) => [w[k], [d]]))
    const owners = board()
    owners.own(w.a1, W4.task.A, [req.a1], { stepId: W4.step })
    owners.own(w.a2, W4.task.A, [req.a2])
    owners.own(w.b, W4.task.B, [req.b])
    owners.unknownOwner(w.unknown)
    owners.bind(w.oldEpoch, W4.task.A, { endpointEpoch: W4.oldEpoch })
    owners.bind(w.otherTarget, W4.task.A, { view: Y })
    owners.own(w.lookalike, W4.task.lookalike, [req.lookalike])
    owners.bind(w.notRouted, W4.task.A)
    owners.mains.add(req.notRouted.approvalId)
    owners.own(w.olderBinding, W4.task.A, [req.olderBinding])
    owners.rebind(w.olderBinding, W4.task.A)
    owners.own(w.settled, W4.task.A, [req.settled])
    owners.settled.add(req.settled.offerId)
    owners.own(w.revision, W4.task.A, [r1])
    const own = {
      [ROLE.main]: ['m', 'oldEpoch', 'otherTarget', 'notRouted'],
      [ROLE.A]: ['a1', 'a2'],
      [ROLE.B]: ['b'],
    }
    /** Sessions whose CURRENT owner is the task (the task's approvals reads). */
    const current = { [ROLE.A]: ['a1', 'a2', 'notRouted', 'olderBinding', 'settled', 'revision'], [ROLE.B]: ['b'] }
    for (const role of [ROLE.main, ROLE.A, ROLE.B]) {
      const x = await watcher(role, plan, owners)
      const { seq, input, notice } = await turn(x, 1)
      assertInput(x, input, seq)
      const mine = own[role].map((k) => req[k])
      assertListedOnly(notice, mine, Object.values(req).filter((d) => !mine.includes(d)), role)
      if (current[role]) assert.deepEqual(approvalReads(x), current[role].map((k) => w[k]).sort(), role + ': approvals_list only for sessions it currently owns')
    }
    for (const c of owners.calls) assert.deepEqual([c.targetId, c.endpointEpoch], [X.targetId, X.endpointEpoch], 'ownerOf asked with the session\'s own target epoch: ' + JSON.stringify(c))
    const a1Binding = owners.current(w.a1)
    const a1Check = { taskId: W4.task.A, bindingId: a1Binding.bindingId, targetId: X.targetId, endpointEpoch: X.endpointEpoch, sessionId: w.a1, requestId: req.a1.approvalId, offerId: req.a1.offerId }
    assert.ok(owners.checks.some((c) => W4.checkKeys.every((k) => c[k] === a1Check[k])), 'check asked about a1 with ' + JSON.stringify(a1Check) + '; asked: ' + JSON.stringify(owners.checks))
  })

  row('W04-2', 'DT-05 owner unknown warning', 'one read meets two workers whose ownerOf throws wake-unavailable → one "owner unknown" warning for that read; the next read → one more; two workers throwing two different codes → one warning per code; neither request is listed, the other own request still is', async () => {
    for (const [label, codes] of [['same code', [W4.ownerCode.unavailable, W4.ownerCode.unavailable]], ['two codes', [W4.ownerCode.unavailable, W4.ownerCode.other]]]) {
      const req = { m: old('permission'), u1: old('question'), u2: old('permission') }
      const plan = planOf([[W4.worker.m, [req.m]], [W4.worker.unknown, [req.u1]], [W4.worker.lookalike, [req.u2]]])
      const owners = board()
      owners.unknownOwner(W4.worker.unknown, codes[0])
      owners.unknownOwner(W4.worker.lookalike, codes[1])
      const main = await watcher(ROLE.main, plan, owners)
      const perRead = new Set(codes).size
      for (const read of [1, 2]) {
        const { notice } = await turn(main, 1, { where: label + ' read ' + read })
        assertListedOnly(notice, [req.m], [req.u1, req.u2], label)
        assert.equal(main.warnings.length, perRead * read, label + ': warnings after read ' + read + ': ' + JSON.stringify(main.warnings.map((x) => String(x))))
      }
    }
  })

  // ============================================================== W04-2: how many own requests (BVA)
  for (const [label, role, ownCount] of [['A owns 0', ROLE.A, 0], ['A owns 1', ROLE.A, 1], ['A owns 2', ROLE.A, 2], ['main owns 0', ROLE.main, 0]]) {
    row('W04-2', 'BVA-01 ' + label, `${label} of its own beside B's and (for A) an unowned request → ${ownCount ? 'one reminder, headline ' + ownCount : 'no enqueue at all'}${role === ROLE.A ? '; approvals_list only for its own sessions' : ''}`, async () => {
      const mine = Array.from({ length: ownCount }, () => old('permission'))
      const foreign = { b: old('permission'), m: old('question') }
      const ownWorkers = [W4.worker.a1, W4.worker.a2]
      const entries = [[W4.worker.b, [foreign.b]], ...mine.map((d, i) => [ownWorkers[i], [d]])]
      if (role === ROLE.A) entries.push([W4.worker.m, [foreign.m]])
      const owners = board()
      owners.own(W4.worker.b, W4.task.B, [foreign.b])
      if (role === ROLE.A) mine.forEach((d, i) => owners.own(ownWorkers[i], W4.task.A, [d]))
      const x = await watcher(role, planOf(entries), owners)
      const { notice } = await turn(x, ownCount ? 1 : 0)
      if (ownCount) assertListedOnly(notice, mine, Object.values(foreign), label)
      if (role === ROLE.A) assert.deepEqual(approvalReads(x), ownWorkers.slice(0, ownCount).sort(), label + ': approvals_list only for its own sessions')
    })
  }

  // ============================================================== W04-2: counters per scope over ownership changes (ST)
  row('W04-2', 'ST-01 counters per scope', 'A: {a1} k1 r1 → {a1} k2 r2 (B\'s b and the unowned m around) → x routed to A on a1\'s worker: {a1,x} k1, a1 r3, x r1 → x settled (still live): {a1} k1, a1 r4; main meanwhile: {m} k1 r1 → {m} k2 r2 → b re-bound to A without a new route (check expired; AUD-P2-02: never main\'s): {m} k3 r3 → y, handed to main while a third worker was unbound, that worker then bound to A: {m,y} k1, m r4, y r1; x (settled) is never main\'s', async () => {
    const [a1, b, m, x] = [old('permission'), old('question'), old('plan'), old('question')]
    const plan = planOf([[W4.worker.a1, [a1]], [W4.worker.b, [b]], [W4.worker.m, [m]]])
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [a1])
    owners.own(W4.worker.b, W4.task.B, [b])
    const a = await watcher(ROLE.A, plan, owners)
    const main = await watcher(ROLE.main, plan, owners)
    const step = async (w, k, counts, where) => {
      const { notice } = await turn(w, 1, { where })
      assert.equal(setCount(notice), k, where + ': k in ' + notice.headline)
      assert.equal(countOf(notice), counts.length, where + ': headline count')
      for (const [d, r] of counts) assert.equal(rememberedOf(notice, d), r, where + ': reminded count of ' + d.approvalId)
      return notice
    }
    await step(a, 1, [[a1, 1]], 'A 1')
    await step(main, 1, [[m, 1]], 'main 1')
    await step(a, 2, [[a1, 2]], 'A 2')
    await step(main, 2, [[m, 2]], 'main 2')
    liveOf(plan, W4.worker.a1).push(x)
    owners.route(W4.worker.a1, [x])
    await step(a, 1, [[a1, 3], [x, 1]], 'A 3 (x routed to A)')
    owners.settled.add(x.offerId)
    await step(a, 1, [[a1, 4]], 'A 4 (x settled)')
    owners.rebind(W4.worker.b, W4.task.A)
    await step(main, 3, [[m, 3]], 'main 3 (b bound to A, its offer routed under B\'s old binding)')
    const y = old('permission')
    plan[X.targetId].sessions.push(...planOf([[W4.worker.notRouted, [y]]])[X.targetId].sessions)
    owners.mains.add(y.approvalId)
    owners.bind(W4.worker.notRouted, W4.task.A)
    const n = await step(main, 1, [[m, 4], [y, 1]], 'main 4 (y was handed to main first)')
    for (const d of [x, b]) assert.equal(n.text.includes(d.approvalId), false, 'main lists ' + d.approvalId)
  })

  // ============================================================== W04-2: asked and left-out entries per scope (DT)
  row('W04-2', 'DT-02 already asked per scope', 'one open card asks about a2 (A\'s), b (B\'s) and m (main\'s): A lists a1 only and its Already-asked line names a2, never b or m; main lists m2 only, its line names m, never a2 or b; B (only b, asked) enqueues nothing', async () => {
    const req = { a1: old('permission'), a2: old('question'), b: old('permission'), m: old('question'), m2: old('permission') }
    const plan = planOf(Object.entries(req).map(([k, d]) => [W4.worker[k], [d]]))
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [req.a1])
    owners.own(W4.worker.a2, W4.task.A, [req.a2])
    owners.own(W4.worker.b, W4.task.B, [req.b])
    const card = cardAbout([[W4.worker.a2, req.a2], [W4.worker.b, req.b], [W4.worker.m, req.m]])
    for (const [role, listed, asked, foreign, expect] of [
      [ROLE.A, [req.a1], [req.a2], [req.b, req.m, req.m2], 1],
      [ROLE.main, [req.m2], [req.m], [req.a1, req.a2, req.b], 1],
      [ROLE.B, [], [req.b], [], 0],
    ]) {
      const x = await watcher(role, plan, owners)
      x.cards.push(card)
      const { notice } = await turn(x, expect)
      if (!expect) continue
      assertListedOnly(notice, listed, foreign, role)
      for (const d of asked) assert.ok(notice.already?.includes(d.approvalId), role + ': ' + d.approvalId + ' on its Already-asked line: ' + JSON.stringify(notice.already))
      assert.ok(WN.notListed.test(notice.why), role + ': its own asked request is left out: ' + notice.why)
    }
  })
  const work = () => WORK[ROLE.A]
  const carrying = (d) => [FIX.batch([{ offerId: d.offerId }])]
  for (const [label, subjectOwner, subjectOf, kindsOf, asked, leftOut] of [
    ['B\'s request arrived during the turn', W4.task.B, () => arrived('permission'), work, false, false],
    ['an unowned request carried by the turn\'s batch', null, () => old('permission'), carrying, false, false],
    ['B\'s request asked on an open card', W4.task.B, () => old('question'), work, true, false],
    ['A\'s own second request arrived during the turn', W4.task.A, () => arrived('permission'), work, false, true],
    ['A\'s own second request carried by the turn\'s batch', W4.task.A, () => old('permission'), carrying, false, true],
    ['A\'s own second request asked on an open card', W4.task.A, () => old('question'), work, true, true],
  ]) {
    row('W04-2', 'DT-03 ' + label, `A owns an old request a1; ${label} → A lists a1 only; Why now ${leftOut ? 'says requests were not listed' : 'has no "not listed" sentence and no Already-asked line (the left-out one is not A\'s)'}`, async () => {
      const a1 = old('permission')
      const subject = subjectOf()
      const plan = planOf([[W4.worker.a1, [a1]], [W4.worker.a3, [subject]]])
      const owners = board()
      owners.own(W4.worker.a1, W4.task.A, [a1])
      if (subjectOwner) owners.own(W4.worker.a3, subjectOwner, [subject])
      const a = await watcher(ROLE.A, plan, owners)
      if (asked) a.cards.push(cardAbout([[W4.worker.a3, subject]]))
      const { notice } = await turn(a, 1, { kinds: kindsOf(subject) })
      assert.equal(countOf(notice), 1, label + ': headline counts a1 only')
      assert.equal(notice.items.length, 1)
      assert.ok(blockOf(notice, a1), 'a1 listed')
      assert.equal(Boolean(blockOf(notice, subject)), false, 'the subject is not an item')
      assert.equal(WN.notListed.test(notice.why), leftOut, 'Why now: ' + notice.why)
      if (leftOut && asked) assert.ok(notice.already?.includes(subject.approvalId), 'A\'s own asked request on its Already-asked line')
      else assert.equal(notice.text.includes(subject.approvalId), false, 'the subject appears in ' + JSON.stringify(notice.text))
    })
  }
  row('W04-2', 'DT-04 only foreign remain', 'A\'s only own request arrived during its turn while B\'s and an unowned request are old → A enqueues nothing', async () => {
    const [mine, foreign] = [arrived('permission'), old('permission')]
    const plan = planOf([[W4.worker.a1, [mine]], [W4.worker.b, [foreign]], [W4.worker.m, [old('question')]]])
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [mine])
    owners.own(W4.worker.b, W4.task.B, [foreign])
    await turn(await watcher(ROLE.A, plan, owners), 0)
  })

  // ============================================================== W04-6: the answer call and the options by role
  row('W04-6', 'EP-01 answer call', 'A: a1 (permission, bound with a step) → {sessionId, approvalId, offerId, taskId: A, stepId}; a2 (question, bound without a step) → {sessionId, questionId, offerId, taskId: A}, no stepId; main: a permission and a plan review → exactly {sessionId, approvalId|questionId, offerId}', async () => {
    const req = { a1: old('permission'), a2: old('question'), m: old('permission'), m2: old('plan') }
    const plan = planOf(Object.entries(req).map(([k, d]) => [W4.worker[k], [d]]))
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [req.a1], { stepId: W4.step })
    owners.own(W4.worker.a2, W4.task.A, [req.a2])
    const a = await watcher(ROLE.A, plan, owners)
    const { notice } = await turn(a, 1)
    const expectA = (worker, d, idKey, step) => ({ sessionId: worker, [idKey]: d.approvalId, offerId: d.offerId, [W4.ids.taskId]: W4.task.A, ...(step ? { [W4.ids.stepId]: step } : {}) })
    assert.deepEqual(answerCall(notice, req.a1), expectA(W4.worker.a1, req.a1, WN.idLabel.permission, W4.step))
    assert.deepEqual(answerCall(notice, req.a2), expectA(W4.worker.a2, req.a2, WN.idLabel.question, null))
    const main = await watcher(ROLE.main, plan, owners)
    const mn = (await turn(main, 1)).notice
    assert.deepEqual(answerCall(mn, req.m), { sessionId: W4.worker.m, [WN.idLabel.permission]: req.m.approvalId, offerId: req.m.offerId })
    assert.deepEqual(answerCall(mn, req.m2), { sessionId: W4.worker.m2, [WN.idLabel.plan]: req.m2.approvalId, offerId: req.m2.offerId })
  })
  for (const role of [ROLE.A, ROLE.main]) {
    for (const withCard of [false, true]) {
      const label = role + (withCard ? ', an open card' : ', no card')
      row('W04-6', 'DT-01 options ' + label, role === ROLE.A
        ? `${label}: a permission and a question of A → exactly four options without an open card (answer, ask_user + taskboard_block_own for the owner's decision, "no longer wanted" without the "close that task" clause, leaving it with no timer), plus ask_user_withdraw when A has an open card about it; no session_release or close-the-task clause anywhere in the options`
        : `${label}: main's options unchanged: ${WN.optionsWithoutCard + (withCard ? 1 : 0)} options with ask_user, ${withCard ? 'ask_user_withdraw, ' : ''}session_release and the close-the-task clause`, async () => {
        const [p, q] = [old('permission'), old('question')]
        const owners = board()
        if (role === ROLE.A) { owners.own(W4.worker.a1, W4.task.A, [p]); owners.own(W4.worker.a2, W4.task.A, [q]) }
        const x = await watcher(role, planOf([[W4.worker.a1, [p]], [W4.worker.a2, [q]]]), owners)
        if (withCard) x.cards.push(cardAbout([]))
        const { notice } = await turn(x, 1)
        const { options } = notice
        const any = (test) => options.some(test)
        if (role === ROLE.A) {
          // P01: only the options whose tools a task holds: answer, ask_user + taskboard_block_own, "no longer wanted", leave it.
          assert.equal(options.length, W4.taskOptions + (withCard ? 1 : 0), JSON.stringify(options))
          assert.equal(options.filter((l) => W4.notWanted.test(l)).length, 1, 'the "no longer wanted" option: ' + JSON.stringify(options))
          assert.equal(any((l) => W4.closeClause.test(l)), false, 'a task cannot close a task: ' + JSON.stringify(options))
          assert.ok(any((l) => l.includes(WN.tool.ask) && l.includes('taskboard_block_own')), 'task asks with ask_user and blocks with taskboard_block_own: ' + JSON.stringify(options))
          assert.equal(any((l) => l.includes(WN.tool.withdraw)), withCard, 'task ask_user_withdraw iff its own open card: ' + JSON.stringify(options))
          assert.equal(any((l) => l.includes(WN.tool.release)), false, 'session_release offered to a task: ' + JSON.stringify(options))
        } else {
          assert.equal(options.length, WN.optionsWithoutCard + (withCard ? 1 : 0), JSON.stringify(options))
          assert.ok(any((l) => l.includes(WN.tool.ask)), 'ask_user')
          assert.equal(any((l) => l.includes(WN.tool.withdraw)), withCard, 'ask_user_withdraw iff an open card')
          assert.ok(any((l) => l.includes(WN.tool.release)), 'session_release')
          assert.ok(any((l) => W4.closeClause.test(l)), 'main keeps the close-the-task clause: ' + JSON.stringify(options))
        }
      })
    }
  }

  // ============================================================== W04-4 / W04-5: while the reads are in flight (ST)
  for (const [label, change, listedKeys] of [
    ['nothing changes (control)', () => {}, ['a1', 'a2']],
    ['isBound() turns false (the board names another Session)', (a) => { a.bound.value = false }, []],
    ['a1 re-bound to B', (a, owners) => owners.rebind(W4.worker.a1, W4.task.B), ['a2']],
    ['a1 detached (unowned)', (a, owners) => owners.rebind(W4.worker.a1, null), ['a2']],
    ['a1 re-bound to A under a new binding (its offer routed under the old one)', (a, owners) => owners.rebind(W4.worker.a1, W4.task.A), ['a2']],
    ['a1 settled', (a, owners, req) => owners.settled.add(req.a1.offerId), ['a2']],
    ['a1 and a2 re-bound to B', (a, owners) => { owners.rebind(W4.worker.a1, W4.task.B); owners.rebind(W4.worker.a2, W4.task.B) }, []],
    ['a1\'s owner can no longer be told', (a, owners) => owners.unknownOwner(W4.worker.a1), ['a2']],
    ['a Stop ends a turn', (a) => a.turn(['user'], R.reason.stopped), []],
    ['a teardown ends a turn', (a) => a.turn(['user'], R.reason.disposed), []],
    ['the watcher\'s scope is disposed', (a) => a.dispose(), []],
  ]) {
    row('W04-4', 'ST-01 ' + label, `task A owns a1 and a2; its work turn ends and the approvals reads are in flight; ${label}; the reads return → ${listedKeys.length ? 'one reminder listing ' + listedKeys.join(', ') + ' (headline ' + listedKeys.length + ')' : 'nothing is enqueued'}`, async () => {
      const req = { a1: old('permission'), a2: old('question') }
      const owners = board()
      owners.own(W4.worker.a1, W4.task.A, [req.a1])
      owners.own(W4.worker.a2, W4.task.A, [req.a2])
      const a = await watcher(ROLE.A, planOf([[W4.worker.a1, [req.a1]], [W4.worker.a2, [req.a2]]]), owners)
      const release = a.holdApprovals()
      const seq = a.turn(WORK[ROLE.A])
      assert.ok(await waitFor(() => approvalReads(a).length === 2), 'harness: both approvals reads started: ' + JSON.stringify(a.calls))
      await a.settle()
      assert.equal(a.notified.length, 0, 'enqueued before the reads returned')
      change(a, owners, req)
      release()
      await a.settle(listedKeys.length ? 1 : 0)
      assert.equal(a.notified.length, listedKeys.length ? 1 : 0, JSON.stringify(a.notified.map((n) => n.summary)))
      if (!listedKeys.length) return
      assertInput(a, a.notified[0], seq)
      assertListedOnly(parse(a.notified[0].summary), listedKeys.map((k) => req[k]), Object.keys(req).filter((k) => !listedKeys.includes(k)).map((k) => req[k]), label)
    })
  }
  row('W04-4', 'ST-02 a newer work turn', 'task A: work turn 1 ends and its reads are in flight; work turn 2 ends; the reads return → exactly one reminder, keyed by turn 2\'s end', async () => {
    const d = old('permission')
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [d])
    const a = await watcher(ROLE.A, planOf([[W4.worker.a1, [d]]]), owners)
    const release = a.holdApprovals()
    a.turn(WORK[ROLE.A])
    assert.ok(await waitFor(() => approvalReads(a).length === 1), 'harness: the first read started')
    const second = a.turn(WORK[ROLE.A])
    await a.settle()
    release()
    await a.settle(1)
    assert.equal(a.notified.length, 1, JSON.stringify(a.notified.map((n) => n.key)))
    assertInput(a, a.notified[0], second)
  })
  for (const [label, change] of [
    ['a Stop ends a turn', (w) => w.turn(['user'], R.reason.stopped)],
    ['a teardown ends a turn', (w) => w.turn(['user'], R.reason.disposed)],
    ['the watcher\'s scope is disposed', (w) => w.dispose()],
  ]) {
    row('W04-5', 'ST-01 main: ' + label, `main (RequestScope with ownerOf and check) owns m; its work turn's reads are in flight; ${label} → nothing is enqueued`, async () => {
      const main = await watcher(ROLE.main, planOf([[W4.worker.m, [old('permission')]]]), board())
      const release = main.holdApprovals()
      main.turn(WORK[ROLE.main])
      assert.ok(await waitFor(() => approvalReads(main).length === 1), 'harness: the read started')
      change(main)
      release()
      await main.settle()
      assert.deepEqual(main.notified, [])
    })
  }

  // ============================================================== W04-7: main without a board; scopes without check
  row('W04-7', 'EP-01 default ownerOf', 'new RequestScope() (no ownerOf: every request is main\'s): two workers\' requests → one reminder listing both, main\'s unchanged answer call', async () => {
    mod ??= await importBound(R.entry)
    const [p, q] = [old('permission'), old('question')]
    const main = await watcher(ROLE.main, planOf([[W4.worker.a1, [p]], [W4.worker.b, [q]]]), board(), { scope: new mod.RequestScope() })
    const { seq, input, notice } = await turn(main, 1)
    assertInput(main, input, seq)
    assertListedOnly(notice, [p, q], [], 'main')
    assert.deepEqual(answerCall(notice, p), { sessionId: W4.worker.a1, [WN.idLabel.permission]: p.approvalId, offerId: p.offerId })
  })
  row('W04-7', 'EP-02 default check refuses', 'scopes given ownerOf but no check (the default refuses expired): a request of a worker bound to A → neither A nor main lists it (no enqueue); once main is told it was handed it first, main does', async () => {
    mod ??= await importBound(R.entry)
    const d = old('permission')
    const plan = planOf([[W4.worker.a1, [d]]])
    const owners = board()
    owners.own(W4.worker.a1, W4.task.A, [d])
    const a = await watcher(ROLE.A, plan, owners, { scope: new mod.TaskRequestScope({ ownerOf: owners.ownerOf, taskId: W4.task.A, isBound: () => true }) })
    await turn(a, 0)
    const main = await watcher(ROLE.main, plan, owners, { scope: new mod.RequestScope({ ownerOf: owners.ownerOf }) })
    await turn(main, 0)
    owners.mains.add(d.approvalId)
    const held = await watcher(ROLE.main, plan, owners, { scope: new mod.RequestScope({ ownerOf: owners.ownerOf, heldByMain: owners.heldByMain }) })
    assertListedOnly((await turn(held, 1)).notice, [d], [], 'main')
  })
}
