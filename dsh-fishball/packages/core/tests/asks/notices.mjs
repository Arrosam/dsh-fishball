/**
 * Black-box rows for Fishball's "Waiting for you" notifications (the user's requirements of
 * 2026-11-29, Part A, as narrowed by NO-DIRECT-TO-USER part 2, 2026-11-30, R2): a notice (embed-UI
 * notify) is sent only for new Fishball question rows, one per feed change, to the hosted parent or,
 * standalone, to each connected target; no re-notify while a card stays open. A managed session's
 * question, plan review or permission request is never a row, so never a notice.
 * Public signatures only:
 *   createAskNotices({feed, targets, logger}) → {close()}                   (src/asks/notices.js)
 *   createQuestionCards(…).toolFor(sessionId) / withdrawToolFor(sessionId)  (src/asks/questions.js)
 *   ASK_NOTICE                                                              (src/asks/constants.js)
 *   PERSONA_ROLE                                                            (src/persona.js)
 *
 * Level: integration: the real question cards over a real table (world.mjs) as the feed, and a
 * recording target port for the notices (list() of TargetViews, callTool).
 *
 * Techniques:
 * - EP NOTICE-EP-01 / -02: the title partitions (header present / absent);
 * - DT NOTICE-DT-01: destination: parent present / standalone × target state;
 * - BVA NOTICE-BVA-01: rows per ask_user call 1 | 2 | 3 → single title or the count message;
 * - BVA NOTICE-BVA-02: the message at 4000 / 4001 code points (astral characters);
 * - ST NOTICE-ST-01..04: pending at start → not announced; announced → never again (withdrawals,
 *   other cards); removed → a different new row → announced; close() → silent;
 * - ST NOTICE-ST-05 (R3 of the merged send, 2026-11-30; kept from staging): announced → sent → given back (the
 *   steered message discarded from DSH's queue) → announced AGAIN, once; a re-send is no arrival. The live agent is a
 *   stand-in with only the public surface the lead named (steer, inbox, session, ctx.on); the case fires its events;
 * - EP NOTICE-EP-03: a rejecting notify call is only logged;
 * - EP NOTICE-EP-04: ASK_NOTICE and the persona line.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT, WAIT } from './constants.mjs'
import { subject, turns, worldFor } from './world.mjs'
import { SEAM_TARGETS, SOURCE, TARGETS } from '../support/targets-oracle.mjs'

const T = { timeout: WAIT.testMs }
const row = (id, part, title, fn) => test(caseName(id, part, title), T, fn)
const json = (value) => JSON.stringify(value)

/** Every value the oracles read: the requirements' words and this file's fixture data. */
const N = Object.freeze({
  id: Object.freeze({
    ep01: 'NOTICE-EP-01', ep02: 'NOTICE-EP-02', ep03: 'NOTICE-EP-03', ep04: 'NOTICE-EP-04',
    dt01: 'NOTICE-DT-01', bva01: 'NOTICE-BVA-01', bva02: 'NOTICE-BVA-02',
    st01: 'NOTICE-ST-01', st02: 'NOTICE-ST-02', st03: 'NOTICE-ST-03', st04: 'NOTICE-ST-04', st05: 'NOTICE-ST-05',
  }),
  /** The requirements: the connector tool, its model-facing name, the two message forms, the clip. */
  tool: 'embed-ui.notify',
  modelTool: 'embed-ui__notify',
  single: (title) => 'Fishball: ' + title,
  several: (count) => 'Fishball: ' + count + ' questions need your answer',
  separator: ' · ',
  maxChars: 4000,
  ellipsis: '…',
  parentEpoch: 'e-' + 'p'.repeat(16),
  fault: 'fbtest: notify transport fault',
  astral: '\u{1D11E}',
  custom: 'FBTEST-C my own words',
  /** The live agent event a give-back listens to (the lead's public interface, 2026-11-30). */
  discarded: 'agent/inbox/discarded',
})
const OWN = FIXTURE.question

// ------------------------------------------------------------------------------------------------
// The world: the question cards (the feed) and the notices over a recording target port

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

/** One world: the question cards as the feed and createAskNotices over it. `start: false` leaves the notices to `start()`. */
async function noticeWorld(t, { views = [view(SOURCE.a)], start: startNow = true, agent } = {}) {
  const w = await worldFor(t, { agent })
  const mod = await subject()
  const targets = recordingTargets(views)
  const { logger, lines } = recordingLogger()
  let notices
  const world = {
    w, targets, lines,
    start() { notices = mod.notices.createAskNotices({ feed: w.questions, targets, logger }); world.notices = notices; return notices },
    ask: (...qs) => w.ask(...qs),
    withdraw: (cardId, ids) => w.withdraw(cardId, ids),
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
  t.after(async () => { await Promise.resolve(notices?.close()).catch(() => {}) })
  return world
}

/**
 * A live manager agent with only the surface the lead named (2026-11-30): id, steer(message) parks the message in
 * inbox.nextStep (a busy turn), session.snapshotEvents() (nothing admitted), inbox.remove, status, whenIdle, and
 * ctx.on(name, fn) whose listeners the case fires with `emit` (DSH's own events, here driven by the case).
 */
function fakeManager() {
  const listeners = new Map()
  const agent = {
    id: FIXTURE.managerSession, status: 'running',
    inbox: { nextStep: [], nextTurn: [], remove(messageId) { agent.inbox.nextStep = agent.inbox.nextStep.filter((m) => m.id !== messageId) } },
    session: { id: FIXTURE.managerSession, snapshotEvents: () => [] },
    steer(message) { agent.inbox.nextStep.push(message) },
    whenIdle: async () => {},
    ctx: {
      on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name)?.delete(fn) },
    },
    emit(name, ...args) { for (const fn of [...(listeners.get(name) ?? [])]) fn(...args) },
  }
  return agent
}

/** The one notice the requirements give for `message` to `source`. */
const call = (source, message) => ({ source: tupleOf(source), name: N.tool, args: { message, important: true } })
const observed = (calls) => calls.map((c) => ({ source: tupleOf(c.source), name: c.name, args: c.args }))
const sorted = (calls) => calls.map((c) => json(c)).sort()
function assertSent(world, expected, what) {
  assert.deepEqual(sorted(observed(world.sent())), sorted(expected), what + ': ' + json(world.sent()))
}

export function registerAskNoticeCases() {
  // ============================================================== EP-01 / EP-02: titles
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

  // ============================================================== DT-01: destinations
  row(N.id.dt01, 'parent present', "Fishball's own question in a hosted child (a connected remote listed before the parent) → the parent only", async (t) => {
    const world = await noticeWorld(t, { views: [view(SOURCE.a), view(PARENT, { kind: SEAM_TARGETS.kind.parent })] })
    await world.ask(OWN.headed)
    await world.settle(1)
    assertSent(world, [call(PARENT, N.single(OWN.headed.header))], 'parent only')
  })
  row(N.id.dt01, 'standalone, every state', "standalone → one notice to each connected target; none to connecting, failed or not-set targets", async (t) => {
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
  row(N.id.dt01, 'standalone, none connected', 'no connected target → no notice; the row is still listed', async (t) => {
    const world = await noticeWorld(t, { views: [view(SOURCE.a, { state: SEAM_TARGETS.state.failed })] })
    const cardId = await world.ask(OWN.bare)
    await world.settle()
    assert.deepEqual(world.sent(), [])
    assert.ok(world.w.questions.list().some((c) => c.cardId === cardId), 'the row is not listed')
  })

  // ============================================================== BVA-01: one notice per feed change
  for (const [count, qs] of [[1, [OWN.headed]], [2, [OWN.headed, OWN.bare]], [3, [OWN.headed, OWN.bare, OWN.third]]]) {
    row(N.id.bva01, count + ' question(s), two connected targets', 'one ask_user call with ' + count + ' question(s) → exactly one notice per destination: ' + (count === 1 ? 'the single title' : json(N.several(count))), async (t) => {
      const world = await noticeWorld(t, { views: [view(SOURCE.a), view(SOURCE.b)] })
      await world.ask(...qs)
      await world.settle(2)
      const message = count === 1 ? N.single(OWN.headed.header) : N.several(count)
      assertSent(world, [call(SOURCE.a, message), call(SOURCE.b, message)], count + ' rows')
    })
  }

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

  // ============================================================== ST-01..04
  row(N.id.st01, 'pending at start', 'rows already pending when the notices start are not announced; the next new row is, alone', async (t) => {
    const world = await noticeWorld(t, { start: false })
    await world.ask(OWN.headed, OWN.bare)
    world.start()
    await world.settle()
    assert.deepEqual(world.sent(), [], 'pending rows were announced at start')
    await world.ask(OWN.other)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.single(OWN.other.header))], 'only the new row')
  })
  row(N.id.st02, 'withdraw one, then another card', 'after a 3-question notice: withdrawing one question sends nothing; a later 1-question card → its single title only (not a count of 3)', async (t) => {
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
  row(N.id.st02, 'open card, no re-notify', 'an announced card that stays open is not announced again by later feed changes (another card filed, a sibling withdrawn)', async (t) => {
    const world = await noticeWorld(t)
    const first = await world.ask(OWN.headed, OWN.bare)
    await world.settle(1)
    const second = await world.ask(OWN.third)
    await world.settle(2)
    assert.equal((await world.withdraw(second))?.ok, true)
    assert.equal((await world.withdraw(first, [OWN.bare.id]))?.ok, true)
    await world.settle()
    assertSent(world, [call(SOURCE.a, N.several(2)), call(SOURCE.a, N.single(OWN.third.header))], 'one notice per new card')
  })
  row(N.id.st03, 'withdrawn then new', 'a row announced, then withdrawn (panel empty), then a different new question → announced', async (t) => {
    const world = await noticeWorld(t)
    const cardId = await world.ask(OWN.headed)
    await world.settle(1)
    assert.equal((await world.withdraw(cardId))?.ok, true)
    await world.settle()
    assert.deepEqual(world.w.questions.list(), [], 'precondition: the panel is empty')
    await world.ask(OWN.bare)
    await world.settle(2)
    assertSent(world, [call(SOURCE.a, N.single(OWN.headed.header)), call(SOURCE.a, N.single(OWN.bare.question))], 'both announced')
  })
  // ============================================================== ST-05: given back rows are announced again (kept from staging)
  row(N.id.st05, 'given back after a send', "Fishball's 2-question card announced once, answered (one combined message steered to the busy manager), then that message is discarded from DSH's queue -> the rows are back with returnedAnswers and ONE new notice announces them again; a re-send sends no further notice", async (t) => {
    const agent = fakeManager()
    const world = await noticeWorld(t, { agent })
    const cardId = await world.ask(OWN.headed, OWN.bare)
    await world.settle(1)
    assertSent(world, [call(SOURCE.a, N.several(2))], 'the first arrival')
    const answers = [{ id: OWN.headed.id, selected: [OWN.headed.options[0].label] }, { id: OWN.bare.id, selected: [], custom: N.custom }]
    assert.deepEqual(await world.w.questions.answer([{ cardId, answers }]), { ok: true }, 'the combined send is accepted')
    await world.settle()
    assert.equal(agent.inbox.nextStep.length, 1, 'harness: the send was not steered to the manager')
    assert.ok(!world.w.questions.list().some((c) => c.cardId === cardId), 'precondition: the sent rows are off the pile')
    const [message] = agent.inbox.nextStep
    agent.inbox.nextStep = []
    agent.emit(N.discarded, { agent, message: { id: message.id } })
    await world.settle(2)
    const back = world.w.questions.list().find((c) => c.cardId === cardId)
    assert.ok(back, 'the card is not back on the pile: ' + json(world.w.questions.list()))
    assert.deepEqual((back.returnedAnswers ?? []).map(({ returnedAt, ...rest }) => rest).sort((x, y) => x.id.localeCompare(y.id)),
      [...answers].sort((x, y) => x.id.localeCompare(y.id)), 'the card carries the returned answers')
    assertSent(world, [call(SOURCE.a, N.several(2)), call(SOURCE.a, N.several(2))], 'the given-back rows are announced again')
    assert.deepEqual(await world.w.questions.answer([{ cardId, answers }]), { ok: true }, 'the re-send is accepted')
    await world.settle()
    assert.equal(world.sent().length, 2, 'a re-send is not an arrival: ' + json(world.sent()))
  })

  row(N.id.st04, 'closed', 'after close() a new row sends nothing', async (t) => {
    const world = await noticeWorld(t)
    await world.notices.close()
    await world.ask(OWN.headed)
    await world.settle()
    assert.deepEqual(world.sent(), [])
  })

  // ============================================================== EP-03: a failing notify
  row(N.id.ep03, 'callTool rejects', 'a rejecting notify call is logged only: the row is listed, and the next arrival is still announced', async (t) => {
    const world = await noticeWorld(t)
    world.targets.failures = 1
    const before = world.lines.length
    const cardId = await world.ask(OWN.headed)
    await world.settle(1)
    assert.ok(world.w.questions.list().some((c) => c.cardId === cardId), 'the row is not listed after the failed notice')
    assert.ok(world.lines.length > before, 'the failure was not logged')
    await world.ask(OWN.bare)
    await world.settle(2)
    assert.deepEqual(world.sent().map((c) => c.args.message), [N.single(OWN.headed.header), N.single(OWN.bare.question)])
  })

  // ============================================================== EP-04: published vocabulary and persona
  row(N.id.ep04, 'ASK_NOTICE', 'src/asks/constants.js ASK_NOTICE: tool embed-ui.notify, important true, single/several forms, maxChars 4000, ellipsis …', async () => {
    const { ASK_NOTICE } = await importBound(SUBJECT.constants)
    assert.ok(ASK_NOTICE, 'no ASK_NOTICE export')
    assert.deepEqual({
      tool: ASK_NOTICE.tool, important: ASK_NOTICE.important, single: ASK_NOTICE.single('X'), several: ASK_NOTICE.several(3),
      maxChars: ASK_NOTICE.maxChars, ellipsis: ASK_NOTICE.ellipsis,
    }, { tool: N.tool, important: true, single: N.single('X'), several: N.several(3), maxChars: N.maxChars, ellipsis: N.ellipsis })
  })
  row(N.id.ep04, 'persona line', 'PERSONA_ROLE has a line naming the Waiting-for-you panel and the notify tool with "never" (Fishball sends no own notice for new rows)', async () => {
    const { PERSONA_ROLE } = await importBound(SUBJECT.persona)
    const lines = (Array.isArray(PERSONA_ROLE) ? PERSONA_ROLE : [PERSONA_ROLE]).flatMap((line) => String(line).split(/\n+/))
    assert.ok(lines.some((line) => line.includes(N.modelTool) && /\bnever\b/i.test(line) && /waiting for you|panel/i.test(line)),
      'no persona line naming the panel and ' + N.modelTool + ' with "never"')
  })
}
