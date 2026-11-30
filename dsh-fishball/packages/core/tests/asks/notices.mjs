/**
 * Black-box rows for Fishball's "Waiting for you" notifications (the user's requirements of
 * 2026-11-29, Part A): whenever a NEW row needing the user's answer appears in the panel, core
 * pushes one embed-UI notice per arrival batch and destination, through the target's link:
 * targets.callTool(source, 'embed-ui.notify', {message, important: true}).
 * The implementation (src/asks/notices.js, the diff of src/asks/index.js) was not read; only the
 * public signatures the task names are used:
 *   createAskNotices({feed, targets, logger}) → {batch(task), close()}      (src/asks/notices.js)
 *   createAsks({targets, table, logger, batch})                             (src/asks/index.js)
 *   createQuestionCards(…).toolFor(sessionId) / withdrawToolFor(sessionId)  (src/asks/questions.js)
 *   cardFeed(asks.service, questions)                                      (src/asks/questions.js)
 *   ASK_NOTICE                                                              (src/asks/constants.js)
 *   PERSONA_ROLE                                                            (src/persona.js)
 *
 * Level: integration. The real ask-card store (world.mjs: a real dsh-storage-domain table, one fake
 * link per target, polled K1 pages through take(page, source), handedToUser / escalatePending), the
 * real question-card store over its own real table, the real cardFeed over both, and a recording
 * target port for the notices (list() of TargetViews, callTool).
 *
 * Techniques:
 * - EP NOTICE-EP-01: the row kinds (Fishball's own question, managed question, plan review,
 *   permission filed by ask_user, permission escalated by the connector's notice) → one notice each;
 * - EP NOTICE-EP-02: the title partitions (header present / absent; sessionTitle present / empty);
 * - DT NOTICE-DT-01: destination: row owner (target / Fishball) × targets (parent present / standalone)
 *   × target state (connected / connecting / failed / not-set);
 * - BVA NOTICE-BVA-01: rows per arrival batch 1 | 2 | 3 → single title or the count message;
 * - BVA NOTICE-BVA-02: the message at 4000 / 4001 code points (astral characters, so code points and
 *   UTF-16 units differ);
 * - DT NOTICE-DT-02: what one arrival batch is (one ask_user call, one polled page, one
 *   escalatePending, one handedToUser of a multi-question card) and what is not (two pages);
 * - ST NOTICE-ST-01..04: pending at start → not announced; announced → never again (answers,
 *   withdrawals, other cards); removed → a different new row → announced; replays never re-announce;
 *   close() → silent;
 * - ST NOTICE-ST-05 (R3, 2026-11-30): announced → sent → given back (the steered message discarded from DSH's
 *   queue) → announced AGAIN, once; a re-send is no arrival. The live agent is a stand-in with only the public
 *   surface the lead named (steer, inbox, session, ctx.on); its events are fired by the case;
 * - EP NOTICE-EP-03: a rejecting notify call is only logged;
 * - EP NOTICE-EP-04: ASK_NOTICE and the persona line.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { caseName } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { until } from 'fishball-test-helpers/wait'
import { ASK_TOOL, DSH, EVENT_TYPE, FIXTURE, SUBJECT, WAIT } from './constants.mjs'
import { askEvent, noticeOf, offerOf, replayOf, turns, worldFor } from './world.mjs'
import { SEAM_TARGETS, SOURCE, TARGETS, askHandle } from '../support/targets-oracle.mjs'

const T = { timeout: WAIT.testMs }
const row = (id, part, title, fn) => test(caseName(id, part, title), T, fn)
const json = (value) => JSON.stringify(value)
const srcFile = (...parts) => path.join(SUBJECT.packageDir, 'src', ...parts)

/** Every value the oracles read: the requirements' words and this file's fixture data. */
const N = Object.freeze({
  id: Object.freeze({
    ep01: 'NOTICE-EP-01', ep02: 'NOTICE-EP-02', ep03: 'NOTICE-EP-03', ep04: 'NOTICE-EP-04',
    dt01: 'NOTICE-DT-01', dt02: 'NOTICE-DT-02', bva01: 'NOTICE-BVA-01', bva02: 'NOTICE-BVA-02',
    st01: 'NOTICE-ST-01', st02: 'NOTICE-ST-02', st03: 'NOTICE-ST-03', st04: 'NOTICE-ST-04', st05: 'NOTICE-ST-05',
  }),
  /** The live agent events a give-back listens to (the lead's public interface, 2026-11-30). */
  discarded: 'agent/inbox/discarded',
  /** The requirements: the connector tool, its model-facing name, the two message forms, the clip. */
  tool: 'embed-ui.notify',
  modelTool: 'embed-ui__notify',
  single: (title) => 'Fishball: ' + title,
  several: (count) => 'Fishball: ' + count + ' questions need your answer',
  separator: ' · ',
  maxChars: 4000,
  ellipsis: '…',
  escalated: 'permission-escalated',
  oldText: 'A permission request needs your decision in Fishball.',
  /** Fixture: Fishball's manager session, the parent view's epoch, a fault, an astral character. */
  manager: FIXTURE.managerSession,
  parentEpoch: 'e-' + 'p'.repeat(16),
  fault: 'fbtest: notify transport fault',
  astral: '\u{1D11E}',
  custom: 'FBTEST-C my own words',
  loggerName: 'fbtest-ask-notices',
  modules: Object.freeze({ notices: srcFile('asks', 'notices.js'), questions: srcFile('asks', 'questions.js'), constants: srcFile('asks', 'constants.js'), persona: srcFile('persona.js') }),
})

/** Fishball's own questions (ask_user {questions}) and a managed session's descriptor questions. */
const OWN = Object.freeze({
  headed: Object.freeze({ id: 'fbtest-own-1', header: 'FBTEST-H Release target', question: 'FBTEST Which branch gets the build?', options: [{ label: 'Preview' }, { label: 'Stable' }] }),
  bare: Object.freeze({ id: 'fbtest-own-2', question: 'FBTEST Which checks should run?' }),
  third: Object.freeze({ id: 'fbtest-own-3', header: 'FBTEST-H Report', question: 'FBTEST What name goes on the report?' }),
  other: Object.freeze({ id: 'fbtest-own-4', header: 'FBTEST-H Later', question: 'FBTEST A later question?' }),
})
const MQ = Object.freeze({
  headed: Object.freeze({ id: 'fbtest-mq-1', header: 'FBTEST-H Deploy', question: 'FBTEST Deploy to staging?', options: [{ label: 'FBTEST-Yes' }, { label: 'FBTEST-No' }] }),
  bare: Object.freeze({ id: 'fbtest-mq-2', question: 'FBTEST Anything else?' }),
  third: Object.freeze({ id: 'fbtest-mq-3', question: 'FBTEST Which colours?', options: [{ label: 'FBTEST-Red' }, { label: 'FBTEST-Blue' }], multiSelect: true }),
  plan: Object.freeze({ id: 'fbtest-mq-plan', question: 'FBTEST Approve this plan?', detail: 'FBTEST-PLAN 1. migrate', intent: Object.freeze({ kind: 'plan-review', approve: 'FBTEST-Approve' }) }),
})

// ------------------------------------------------------------------------------------------------
// The world: the ask store, the question store, the feed, the notices over a recording target port

const view = (source, { kind = SEAM_TARGETS.kind.remote, state = SEAM_TARGETS.state.connected } = {}) => ({
  targetId: source.targetId, endpointEpoch: source.endpointEpoch, name: source.name, serverName: source.serverName, kind, state,
})
const PARENT = Object.freeze({ targetId: TARGETS.parentId, endpointEpoch: N.parentEpoch, serverName: 'Parent-DSH', name: 'Parent-DSH' })
const tupleOf = (s) => ({ targetId: s?.targetId, endpointEpoch: s?.endpointEpoch })

/** A target port for the notices: list() answers `views`; callTool records, and rejects `failures` times. */
function recordingTargets(views) {
  const port = {
    calls: [],
    failures: 0,
    list: () => ({ version: SEAM_TARGETS.snapshotVersion, targets: views.map((v) => ({ ...v })) }),
    async callTool(source, name, args) {
      port.calls.push({ source: structuredClone(source), name, args: structuredClone(args) })
      if (port.failures > 0) { port.failures -= 1; throw new Error(N.fault) }
      return { ok: true }
    },
  }
  return port
}

/** A logger recording every call of any level. */
function recordingLogger() {
  const lines = []
  const logger = new Proxy({}, { get: (_t, level) => (typeof level === 'symbol' ? undefined : (...args) => { lines.push({ level, args }) }) })
  return { logger, lines }
}

let modules
const subject = async () => (modules ??= {
  notices: await importBound(N.modules.notices),
  questions: await importBound(N.modules.questions),
})

/**
 * One world: createAsks (world.mjs) with a `batch` that routes to the notices once they exist (as
 * core's main row wires it), createQuestionCards over its own table, cardFeed over both, and
 * createAskNotices over the feed. `start: false` leaves the notices to `start()` (a later core start).
 */
async function noticeWorld(t, { sources = [SOURCE.a], views = sources.map((s) => view(s)), start: startNow = true, agent } = {}) {
  let notices
  const w = await worldFor(t, { sources, batch: (task) => (notices === undefined ? task() : notices.batch(task)) })
  const mod = await subject()
  const opened = await mod.questions.openQuestionCards(w.ctx, await importDsh(DSH.storageDomain))
  const questions = mod.questions.createQuestionCards({
    table: opened.table, ownsSession: (id) => id === N.manager, resolveAgent: async (id) => (id === N.manager ? agent : undefined),
    flush: async () => true, watchSession: () => () => {}, logger: w.ctx.logger(N.loggerName),
  })
  const feed = mod.questions.cardFeed(w.service, questions)
  const targets = recordingTargets(views)
  const { logger, lines } = recordingLogger()
  const world = {
    w, questions, feed, targets, lines,
    start() { notices = mod.notices.createAskNotices({ feed, targets, logger }); world.notices = notices; return notices },
    /** Fishball's own ask_user call; answers its cardId. */
    async ask(...qs) {
      const result = await questions.toolFor(N.manager).execute({ questions: structuredClone(qs) })
      assert.equal(typeof result?.cardId, 'string', 'ask_user filed no card: ' + json(result))
      return result.cardId
    },
    withdraw: (cardId, questionIds) => questions.withdrawToolFor(N.manager).execute(questionIds === undefined ? { cardId } : { cardId, questionIds }),
    /** The notify calls so far. */
    sent: () => targets.calls.filter((c) => c.name === N.tool),
    /** Waits (harness only) until at least `count` notify calls were made, then for a quiet spell. */
    async settle(count = 0) {
      if (count > 0) await until(() => world.sent().length >= count, WAIT.settleMs, WAIT.pollMs)
      await turns()
      await sleep(WAIT.quietMs)
      await turns()
    },
  }
  if (startNow) world.start()
  // Registered after world.mjs's cleanup, so it runs first (node:test runs t.after hooks in reverse).
  t.after(async () => {
    await Promise.resolve(notices?.close()).catch(() => {})
    await Promise.resolve(questions.close()).catch(() => {})
    await Promise.resolve(opened.close()).catch(() => {})
  })
  return world
}

/** The one notice the requirements give for `message` to `source`. */
const call = (source, message) => ({ source: tupleOf(source), name: N.tool, args: { message, important: true } })
const observed = (calls) => calls.map((c) => ({ source: tupleOf(c.source), name: c.name, args: c.args }))
/** Order-free comparison: destinations of one batch may be served in any order. */
const sorted = (calls) => calls.map((c) => json(c)).sort()
function assertSent(world, expected, what) {
  assert.deepEqual(sorted(observed(world.sent())), sorted(expected), what + ': ' + json(world.sent()))
}

// Target rows
const managedEvent = (questions, options = {}) => askEvent({ ...options, type: EVENT_TYPE.question, extra: { questions: structuredClone(questions) } })
const planEvent = (options = {}) => askEvent({ ...options, type: EVENT_TYPE.planReview, extra: { questions: [structuredClone(MQ.plan)] } })
const permissionEvent = (options = {}) => askEvent({ ...options, type: EVENT_TYPE.permission, extra: { autoEscalatePermissions: true } })
const callOf = (event) => ({ sessionId: event.sourceSessionId, offerId: event.payload.offerId, questionId: event.payload.approvalId })
/** "<sessionTitle or sessionId> · <header, or question text>" of a target row ('' title → sessionTitle null). */
const sessionOf = (event) => (event.payload.title === '' ? event.sourceSessionId : event.payload.title)
const targetTitle = (event, shown) => sessionOf(event) + N.separator + shown
const handleOf = (event, source = SOURCE.a) => askHandle(source, event.payload.approvalId)
async function handOver(world, event, source = SOURCE.a) {
  await world.w.asks.handedToUser(source, { ...callOf(event), toUser: true })
  await turns()
}
const isListed = (world, event, source = SOURCE.a) => world.feed.list().some((c) => c.handle === handleOf(event, source))

/**
 * A live manager agent with only the surface the lead named (2026-11-30): id, steer(message) parks the message in
 * inbox.nextStep (a busy turn), session.snapshotEvents() (nothing admitted), inbox.remove, status, whenIdle, and
 * ctx.on(name, fn) whose listeners the case fires with `emit` (DSH's own events, here driven by the case).
 */
function fakeManager() {
  const listeners = new Map()
  const agent = {
    id: N.manager, status: 'running',
    inbox: { nextStep: [], nextTurn: [], remove(messageId) { agent.inbox.nextStep = agent.inbox.nextStep.filter((m) => m.id !== messageId) } },
    session: { snapshotEvents: () => [] },
    steer(message) { agent.inbox.nextStep.push(message) },
    whenIdle: async () => {},
    ctx: {
      on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name)?.delete(fn) },
    },
    emit(name, ...args) { for (const fn of [...(listeners.get(name) ?? [])]) fn(...args) },
  }
  return agent
}

// ------------------------------------------------------------------------------------------------

export function registerAskNoticeCases() {
  // ============================================================== EP-01 / EP-02: row kinds and titles
  row(N.id.ep01, 'own question, header', "Fishball's own ask_user with one headed question → one notice \"Fishball: <header>\", important, to the connected target", async (t) => {
    const world = await noticeWorld(t)
    await world.ask(OWN.headed)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(OWN.headed.header))], 'own headed question')
  })
  row(N.id.ep02, 'own question, no header', "Fishball's own question without a header → \"Fishball: <question text>\"", async (t) => {
    const world = await noticeWorld(t)
    await world.ask(OWN.bare)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(OWN.bare.question))], 'own bare question')
  })
  for (const [label, questions, shown, options] of [
    ['header, session titled', [MQ.headed], MQ.headed.header, {}],
    ['no header, session titled', [MQ.bare], MQ.bare.question, {}],
    ['header, session title empty → session id', [MQ.headed], MQ.headed.header, { title: '' }],
  ]) {
    row(N.id.ep02, 'managed question, ' + label, 'a managed question handed to the user (handedToUser) → one notice "Fishball: <session> · <header or question>" to its own target; the poll alone sends none', async (t) => {
      const world = await noticeWorld(t)
      const event = managedEvent(questions, options)
      await world.w.poll(event)
      await world.settle()
      assert.deepEqual(world.sent(), [], 'a polled, unfiled question was announced')
      await handOver(world, event)
      await world.settle(1)
      assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, shown)))], label)
    })
  }
  row(N.id.ep01, 'plan review', 'a plan review handed to the user → one important notice "Fishball: <session> · <its question>" to its target', async (t) => {
    const world = await noticeWorld(t)
    const event = planEvent()
    await world.w.poll(event)
    await handOver(world, event)
    await world.settle(1)
    const sent = world.sent()
    assert.equal(sent.length, 1, json(sent))
    assert.deepEqual({ source: tupleOf(sent[0].source), important: sent[0].args.important }, { source: tupleOf(SOURCE.a), important: true })
    // Which text stands for a plan review's one row (its descriptor prompt or its one question) is
    // not fixed by the requirements; either is accepted, behind the session's title.
    const accepted = [event.payload.prompt, MQ.plan.question].map((shown) => N.single(targetTitle(event, shown)))
    assert.ok(accepted.includes(sent[0].args.message), 'plan review message: ' + json(sent[0].args.message))
  })
  row(N.id.ep01, 'permission filed by ask_user({offer_id})', 'a permission filed by the legacy target ask_user → one notice "Fishball: <session> · <card.question>" to that target (not the old fixed text)', async (t) => {
    const world = await noticeWorld(t)
    const event = permissionEvent()
    assert.equal((await world.w.file(event))?.ok, true, 'the permission was not filed')
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, event.payload.prompt)))], 'filed permission')
    assert.ok(!world.sent().some((c) => c.args.message === N.oldText), 'the old fixed message was sent')
  })
  row(N.id.ep01, 'permission escalated by notice', "the connector's permission-escalated notice for an opted-in permission → one notice \"Fishball: <session> · <card.question>\" to that target; the offer's receipt alone sends none", async (t) => {
    const world = await noticeWorld(t)
    const event = permissionEvent()
    await world.w.poll(event)
    await world.settle()
    assert.deepEqual(world.sent(), [], 'receipt of a permission is not an arrival in the panel')
    await world.w.poll(noticeOf(event, N.escalated))
    await world.settle(1)
    assert.ok(isListed(world, event), 'precondition: the escalation filed the card')
    assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, event.payload.prompt)))], 'escalated permission')
  })

  // ============================================================== DT-01: destinations
  row(N.id.dt01, 'target row × two targets', "a permission of target B → B's own source epoch only, never A", async (t) => {
    const world = await noticeWorld(t, { sources: [SOURCE.a, SOURCE.b] })
    const event = permissionEvent()
    await world.w.pollFrom(SOURCE.b, event)
    assert.equal((await world.w.tools.get(SOURCE.b).execute({ [ASK_TOOL.arg]: offerOf(event) }))?.ok, true, "B's ask_user did not file")
    await world.settle(1)
    assertSent(world, [call(SOURCE.b, N.single(targetTitle(event, event.payload.prompt)))], 'B only')
  })
  row(N.id.dt01, 'target row × parent present', 'a managed question of a remote target in a hosted child → that target, not the parent', async (t) => {
    const world = await noticeWorld(t, { views: [view(PARENT, { kind: SEAM_TARGETS.kind.parent }), view(SOURCE.a)] })
    const event = managedEvent([MQ.headed])
    await world.w.poll(event)
    await handOver(world, event)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, MQ.headed.header)))], 'its own target')
  })
  row(N.id.dt01, 'own question × parent present', "Fishball's own question in a hosted child (a connected remote listed before the parent) → the parent only", async (t) => {
    const world = await noticeWorld(t, { views: [view(SOURCE.a), view(PARENT, { kind: SEAM_TARGETS.kind.parent })] })
    await world.ask(OWN.headed)
    await world.settle(1)
    assertSent(world, [call(PARENT, N.single(OWN.headed.header))], 'parent only')
  })
  row(N.id.dt01, 'own question × standalone, every state', "Fishball's own question standalone → one notice to each connected target; none to connecting, failed or not-set targets", async (t) => {
    const s = (letter) => ({ targetId: 't-' + letter.repeat(16), endpointEpoch: 'e-' + letter.repeat(16), name: 'FBTEST-' + letter, serverName: 'FBTEST-' + letter })
    const views = [
      view(SOURCE.a), view(SOURCE.b),
      view(s('c'), { state: SEAM_TARGETS.state.connecting }), view(s('d'), { state: SEAM_TARGETS.state.failed }), view(s('e'), { state: SEAM_TARGETS.state.notSet }),
    ]
    const world = await noticeWorld(t, { views })
    await world.ask(OWN.bare)
    await world.settle(2)
    assertSent(world, [call(SOURCE.a, N.single(OWN.bare.question)), call(SOURCE.b, N.single(OWN.bare.question))], 'connected targets only')
  })
  row(N.id.dt01, 'own question × standalone, none connected', "Fishball's own question with no connected target → no notice; the row is still listed", async (t) => {
    const world = await noticeWorld(t, { views: [view(SOURCE.a, { state: SEAM_TARGETS.state.failed })] })
    const cardId = await world.ask(OWN.bare)
    await world.settle()
    assert.deepEqual(world.sent(), [])
    assert.ok(world.feed.list().some((c) => c.cardId === cardId), 'the row is not listed')
  })

  // ============================================================== BVA-01 / DT-02: one notice per arrival batch
  for (const [count, qs] of [[1, [OWN.headed]], [2, [OWN.headed, OWN.bare]], [3, [OWN.headed, OWN.bare, OWN.third]]]) {
    row(N.id.bva01, 'own ask_user, ' + count + ' question(s), two connected targets', 'one ask_user call with ' + count + ' question(s) → exactly one notice per destination: ' + (count === 1 ? 'the single title' : json(N.several(count))), async (t) => {
      const world = await noticeWorld(t, { sources: [SOURCE.a, SOURCE.b] })
      await world.ask(...qs)
      await world.settle(2)
      const message = count === 1 ? N.single(OWN.headed.header) : N.several(count)
      assertSent(world, [call(SOURCE.a, message), call(SOURCE.b, message)], count + ' rows')
    })
  }
  row(N.id.dt02, 'handedToUser, two-question card', 'one managed card with two questions handed to the user → one notice "Fishball: 2 questions need your answer"', async (t) => {
    const world = await noticeWorld(t)
    const event = managedEvent([MQ.headed, MQ.bare])
    await world.w.poll(event)
    await handOver(world, event)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.several(2))], 'two rows of one card')
  })
  row(N.id.dt02, 'one turn end, several offers', 'one escalatePending over a 1-question card, a 2-question card and a plan review → ONE notice "Fishball: 4 questions need your answer"', async (t) => {
    const world = await noticeWorld(t)
    const one = managedEvent([MQ.headed])
    const two = managedEvent([MQ.bare, MQ.third])
    const plan = planEvent()
    await world.w.poll(one, two, plan)
    await world.w.asks.escalatePending([one, two, plan].map((e) => ({ source: SOURCE.a, eventId: e.eventId })))
    await world.settle(1)
    assert.ok([one, two, plan].every((e) => isListed(world, e)), 'precondition: the turn end filed all three: ' + json(world.feed.list()))
    assertSent(world, [call(SOURCE.a, N.several(4))], 'one turn end')
  })
  row(N.id.dt02, 'one turn end, one offer', 'one escalatePending over a single 1-question card → the single title', async (t) => {
    const world = await noticeWorld(t)
    const event = managedEvent([MQ.bare])
    await world.w.poll(event)
    await world.w.asks.escalatePending([{ source: SOURCE.a, eventId: event.eventId }])
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, MQ.bare.question)))], 'one row')
  })
  row(N.id.dt02, 'one polled page, two escalations', 'one polled page carrying two permission-escalated notices → ONE notice "Fishball: 2 questions need your answer"', async (t) => {
    const world = await noticeWorld(t)
    const first = permissionEvent()
    const second = permissionEvent()
    await world.w.poll(first, second)
    await world.w.poll(noticeOf(first, N.escalated), noticeOf(second, N.escalated))
    await world.settle(1)
    assert.ok(isListed(world, first) && isListed(world, second), 'precondition: both escalations filed: ' + json(world.feed.list()))
    assertSent(world, [call(SOURCE.a, N.several(2))], 'one page')
  })
  row(N.id.dt02, 'one polled page, offer and its escalation', 'one page carrying a permission and its escalation notice → one single-title notice', async (t) => {
    const world = await noticeWorld(t)
    const event = permissionEvent()
    await world.w.poll(event, noticeOf(event, N.escalated))
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, event.payload.prompt)))], 'one row')
  })
  row(N.id.dt02, 'two separate pages', 'two escalations on two separate polled pages → two single-title notices', async (t) => {
    const world = await noticeWorld(t)
    const first = permissionEvent()
    const second = permissionEvent()
    await world.w.poll(first, second)
    await world.w.poll(noticeOf(first, N.escalated))
    await world.settle(1)
    await world.w.poll(noticeOf(second, N.escalated))
    await world.settle(2)
    assertSent(world, [first, second].map((e) => call(SOURCE.a, N.single(targetTitle(e, e.payload.prompt)))), 'two pages')
  })

  // ============================================================== BVA-02: the clip at 4000 code points
  for (const [label, total, clipped] of [['4000 code points', N.maxChars, false], ['4001 code points', N.maxChars + 1, true]]) {
    row(N.id.bva02, label, 'a message of ' + label + ' (astral characters) → ' + (clipped ? 'clipped to 4000 code points ending in …, a prefix of the full text, well formed' : 'sent whole'), async (t) => {
      const world = await noticeWorld(t)
      const header = N.astral.repeat(total - [...N.single('')].length)
      await world.ask({ ...OWN.bare, header })
      await world.settle(1)
      const sent = world.sent()
      assert.equal(sent.length, 1, json(sent.map((c) => c.args.message?.length)))
      const { message, important } = sent[0].args
      const full = N.single(header)
      assert.equal(important, true)
      assert.equal([...message].length, N.maxChars, 'length in code points')
      assert.ok(message.isWellFormed(), 'the clip split a surrogate pair')
      if (!clipped) assert.equal(message, full)
      else {
        assert.ok(message.endsWith(N.ellipsis), 'a clipped message ends with …')
        assert.ok(full.startsWith(message.slice(0, -N.ellipsis.length)), 'the clipped message is not a prefix of the full one')
      }
    })
  }

  // ============================================================== ST-01: pending at start
  row(N.id.st01, 'pending at start', 'rows already pending when the notices start (own, managed, permission) are not announced; the next new row is, alone', async (t) => {
    const world = await noticeWorld(t, { start: false })
    await world.ask(OWN.headed, OWN.bare)
    const managed = managedEvent([MQ.headed])
    await world.w.poll(managed)
    await handOver(world, managed)
    assert.equal((await world.w.file(permissionEvent()))?.ok, true)
    world.start()
    await world.settle()
    assert.deepEqual(world.sent(), [], 'pending rows were announced at start')
    await world.ask(OWN.other)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(OWN.other.header))], 'only the new row')
  })

  // ============================================================== ST-02: announced rows are never announced again
  row(N.id.st02, 'own card: withdraw one, then another card', 'after a 3-question notice: withdrawing one question sends nothing; a later 1-question card → its single title only (not a count of 3)', async (t) => {
    const world = await noticeWorld(t)
    const cardId = await world.ask(OWN.headed, OWN.bare, OWN.third)
    await world.settle(1)
    assert.equal((await world.withdraw(cardId, [OWN.bare.id]))?.ok, true)
    await world.settle()
    assertSent(world, [call(SOURCE.a, N.several(3))], 'after the withdrawal')
    await world.ask(OWN.other)
    await world.settle(2)
    assertSent(world, [call(SOURCE.a, N.several(3)), call(SOURCE.a, N.single(OWN.other.header))], 'after the next card')
  })
  row(N.id.st02, 'managed card: one answer collected', 'a 3-question managed card announced once; collecting one row answer (the card changes) sends nothing more', async (t) => {
    const world = await noticeWorld(t)
    const event = managedEvent([MQ.headed, MQ.bare, MQ.third])
    await world.w.poll(event)
    await handOver(world, event)
    await world.settle(1)
    assert.deepEqual(await world.w.service.answer(handleOf(event), { answers: [{ id: MQ.bare.id, selected: [], custom: N.custom }] }), { ok: true })
    await world.settle()
    assertSent(world, [call(SOURCE.a, N.several(3))], 'one notice in all')
  })
  row(N.id.st02, 'another card beside an announced one', 'an announced own row stays announced when a permission is filed beside it: only the permission is announced', async (t) => {
    const world = await noticeWorld(t)
    await world.ask(OWN.headed)
    await world.settle(1)
    const permission = permissionEvent()
    assert.equal((await world.w.file(permission))?.ok, true)
    await world.settle(2)
    assertSent(world, [call(SOURCE.a, N.single(OWN.headed.header)), call(SOURCE.a, N.single(targetTitle(permission, permission.payload.prompt)))], 'two notices')
  })

  // ============================================================== ST-03: removed, then a different new row
  row(N.id.st03, 'withdrawn then new', 'a row announced, then withdrawn (panel empty), then a different new question → announced', async (t) => {
    const world = await noticeWorld(t)
    const cardId = await world.ask(OWN.headed)
    await world.settle(1)
    assert.equal((await world.withdraw(cardId))?.ok, true)
    await world.settle()
    assert.deepEqual(world.feed.list(), [], 'precondition: the panel is empty')
    await world.ask(OWN.bare)
    await world.settle(2)
    assertSent(world, [call(SOURCE.a, N.single(OWN.headed.header)), call(SOURCE.a, N.single(OWN.bare.question))], 'both announced')
  })
  row(N.id.st03, 'answered then new', 'a permission announced, answered (leaves the panel), then another permission → announced', async (t) => {
    const world = await noticeWorld(t)
    const first = permissionEvent()
    assert.equal((await world.w.file(first))?.ok, true)
    await world.settle(1)
    assert.deepEqual(await world.w.service.answer(handleOf(first), { choice: 'reject' }), { ok: true })
    const second = permissionEvent()
    assert.equal((await world.w.file(second))?.ok, true)
    await world.settle(2)
    assertSent(world, [first, second].map((e) => call(SOURCE.a, N.single(targetTitle(e, e.payload.prompt)))), 'both announced')
  })

  // ============================================================== ST-05: given back rows are announced again (R3, 2026-11-30)
  row(N.id.st05, 'given back after a send', "R3: Fishball's 2-question card announced once, answered (one combined message steered to the busy manager), then that message is discarded from DSH's queue -> the rows are back with returnedAnswers and ONE new notice announces them again; a re-send sends no further notice", async (t) => {
    const agent = fakeManager()
    const world = await noticeWorld(t, { agent })
    const cardId = await world.ask(OWN.headed, OWN.bare)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.several(2))], 'the first arrival')
    const answers = [{ id: OWN.headed.id, selected: [OWN.headed.options[0].label] }, { id: OWN.bare.id, selected: [], custom: N.custom }]
    assert.deepEqual(await world.feed.answerQuestion([{ cardId, answers }]), { ok: true }, 'the combined send is accepted')
    await world.settle()
    assert.equal(agent.inbox.nextStep.length, 1, 'harness: the send was not steered to the manager')
    assert.ok(!world.feed.list().some((c) => c.cardId === cardId), 'precondition: the sent rows are off the pile')
    const [message] = agent.inbox.nextStep
    agent.inbox.nextStep = []
    agent.emit(N.discarded, { agent, message: { id: message.id } })
    await world.settle(2)
    const back = world.feed.list().find((c) => c.cardId === cardId)
    assert.ok(back, 'the card is not back on the pile: ' + json(world.feed.list()))
    assert.deepEqual((back.returnedAnswers ?? []).map(({ returnedAt, ...rest }) => rest).sort((x, y) => x.id.localeCompare(y.id)),
      [...answers].sort((x, y) => x.id.localeCompare(y.id)), 'the card carries the returned answers')
    assertSent(world, [call(SOURCE.a, N.several(2)), call(SOURCE.a, N.several(2))], 'the given-back rows are announced again')
    assert.deepEqual(await world.feed.answerQuestion([{ cardId, answers }]), { ok: true }, 'the re-send is accepted')
    await world.settle()
    assert.equal(world.sent().length, 2, 'a re-send is not an arrival: ' + json(world.sent()))
  })

  // ============================================================== ST-04: replays and close
  row(N.id.st04, 'escalation replayed', 'the same permission-escalated notice delivered again, and the legacy ask_user for the already filed card, never send a second notice', async (t) => {
    const world = await noticeWorld(t)
    const event = permissionEvent()
    const escalation = noticeOf(event, N.escalated)
    await world.w.poll(event)
    await world.w.poll(escalation)
    await world.settle(1)
    await world.w.poll(replayOf(escalation))
    assert.equal((await world.w.tool.execute({ [ASK_TOOL.arg]: offerOf(event) }))?.ok, true, 'ask_user did not answer the filed card')
    await world.settle()
    assertSent(world, [call(SOURCE.a, N.single(targetTitle(event, event.payload.prompt)))], 'one notice')
  })
  row(N.id.st04, 'closed', 'after close() a new row sends nothing', async (t) => {
    const world = await noticeWorld(t)
    await world.notices.close()
    await world.ask(OWN.headed)
    await world.settle()
    assert.deepEqual(world.sent(), [])
  })

  // ============================================================== EP-03: a failing notify
  row(N.id.ep03, 'callTool rejects, own row', 'a rejecting notify call is logged only: ask_user still answers its cardId, the row is listed, and the next arrival is still announced', async (t) => {
    const world = await noticeWorld(t)
    world.targets.failures = 1
    const before = world.lines.length
    const cardId = await world.ask(OWN.headed)
    await world.settle(1)
    assert.ok(world.feed.list().some((c) => c.cardId === cardId), 'the row is not listed after the failed notice')
    assert.ok(world.lines.length > before, 'the failure was not logged')
    await world.ask(OWN.bare)
    await world.settle(2)
    assert.deepEqual(world.sent().map((c) => c.args.message), [N.single(OWN.headed.header), N.single(OWN.bare.question)])
  })
  row(N.id.ep03, 'callTool rejects, target row', 'a rejecting notify for an escalated permission leaves the card filed and answerable', async (t) => {
    const world = await noticeWorld(t)
    world.targets.failures = 1
    const event = permissionEvent()
    await world.w.poll(event, noticeOf(event, N.escalated))
    await world.settle(1)
    assert.ok(isListed(world, event), 'the card is not listed')
    assert.deepEqual(await world.w.service.answer(handleOf(event), { choice: 'reject' }), { ok: true })
  })

  // ============================================================== EP-04: published vocabulary and persona
  row(N.id.ep04, 'ASK_NOTICE', 'src/asks/constants.js ASK_NOTICE: tool embed-ui.notify, important true, single/several forms, separator " · ", maxChars 4000, ellipsis …', async () => {
    const { ASK_NOTICE } = await importBound(N.modules.constants)
    assert.ok(ASK_NOTICE, 'no ASK_NOTICE export')
    assert.deepEqual({
      tool: ASK_NOTICE.tool, important: ASK_NOTICE.important, single: ASK_NOTICE.single('X'), several: ASK_NOTICE.several(3),
      titleSeparator: ASK_NOTICE.titleSeparator, maxChars: ASK_NOTICE.maxChars, ellipsis: ASK_NOTICE.ellipsis,
    }, { tool: N.tool, important: true, single: N.single('X'), several: N.several(3), titleSeparator: N.separator, maxChars: N.maxChars, ellipsis: N.ellipsis })
  })
  row(N.id.ep04, 'persona line', 'PERSONA_ROLE has a line naming the Waiting-for-you panel and the notify tool with "never" (Fishball sends no own notice for new rows)', async () => {
    const { PERSONA_ROLE } = await importBound(N.modules.persona)
    const lines = (Array.isArray(PERSONA_ROLE) ? PERSONA_ROLE : [PERSONA_ROLE]).flatMap((line) => String(line).split(/\n+/))
    assert.ok(lines.some((line) => line.includes(N.modelTool) && /\bnever\b/i.test(line) && /waiting for you|panel/i.test(line)),
      'no persona line naming the panel and ' + N.modelTool + ' with "never"')
  })
}
