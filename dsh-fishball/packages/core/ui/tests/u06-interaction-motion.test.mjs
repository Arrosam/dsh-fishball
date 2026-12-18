/**
 * U06 (DESIGN.md §41.4 row 10, owner decisions D1–D4 and D3a of 2026-12-18): preserve interaction during motion.
 * Black-box rows over the real fishball-page client (./support/u06-page.mjs): live Fishball bubbles enter once each
 * while the owner types and scrolls; Fishball never writes a scroll position, never touches the composer and never
 * replays; a replaced window of the same Session and event source keeps every shown reply, re-reads the session
 * route once and drops stale lookups; another Session or event source clears the old direct-reply boundary.
 * Techniques: state transitions (live / away / back, replace / re-read / answer), boundary values (the next
 * fragment arriving in the same frame, one frame later, mid-entrance or at rest; refresh after 0, 1, n-1 or n
 * fragments), decision tables (lookup answer order and body), equivalence partitions (sends vs direct replies).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { U06, boundaryOf, entranceStarts, journal, openU06 } from './support/u06-page.mjs'

const C = Object.freeze({
  history: 'An earlier send from the finished turn.',
  direct: 'An earlier **direct reply** of the manager.',
  laterDirect: 'A later direct reply after the re-read.',
  otherDirect: 'A direct reply in the other Session.',
  fragment: (n) => 'Fragment ' + n + ' of the running turn.',
  away: (n) => 'Send ' + n + ' while the owner looked elsewhere.',
  draft: Object.freeze(['Plea', 'se also che', 'ck the logs']),
  turn: Object.freeze({ history: 1, direct: 2, running: 3, later: 4 }),
  /** Where the owner scrolls up to (above DSH's bottom; viewport.contentHeight - viewport.height is the bottom). */
  scrolledTop: 1200,
  /** Arrival gaps of the next fragment after the previous one (BVA around one entrance). */
  gap: Object.freeze({ sameFrame: 0, oneFrame: U06.clock.frameMs, midEntrance: U06.clock.frameMs * 4, atRest: U06.clock.settleMs }),
  fragments: 5,
  refreshTotal: 4,
  attempt: 'u06-attempt-1',
  animated: Object.freeze(['opacity', 'transform']),
})

const startsOf = (bubble) => entranceStarts(bubble.writes).length
const atRest = ({ el }) => U06.rest.opacity.includes(el.style.opacity ?? '') && U06.rest.transform.includes(el.style.transform ?? '')
/** Text -> entrance starts of the mounted chat's bubbles. */
const startsByText = (h) => Object.fromEntries(h.shown().map((bubble) => [bubble.text, startsOf(bubble)]))
const expectStarts = (texts, starts) => Object.fromEntries(texts.map((text) => [text, starts(text)]))

async function opened(t, options) {
  const h = await openU06(t, options)
  assert.deepEqual(h.page.log.errors, [], 'the real page mounts')
  assert.equal(h.protected(), true, 'precondition: the page reaches a protected gate over the manager conversation')
  return h
}

function assertNoPageWrites(h, when) {
  assert.deepEqual(h.changes(), [], when + ': the page wrote no scroll position, composer, selection, focus or window state')
}

/** The owner's composer: the same element in DSH's seat, with the draft, the caret at its end and the focus. */
function assertComposer(h, draft, when) {
  const { composer, seat, selection } = h.shell
  assert.equal(composer.parentElement, seat, when + ': the composer element is still the one in DSH\'s seat')
  assert.equal(composer.textContent, draft, when + ': the draft is intact')
  assert.deepEqual([selection.anchorNode, selection.anchorOffset, selection.focusOffset], [composer, draft.length, draft.length], when + ': the caret is where the owner left it')
  assert.equal(h.activeElement(), composer, when + ': the composer keeps the focus')
}

/** Owner typing that the page lets through (no typing key cancelled). */
function typer(h) {
  const state = { draft: '' }
  return {
    type(text) { assert.deepEqual(h.owner.type(text), [], 'the page cancels none of the owner\'s typing keys'); state.draft += text },
    get draft() { return state.draft },
  }
}

/** Fresh frames and timers since `mark` that are still pending. */
const pendingSince = (h, mark) => ({ frames: h.pendingFrames(), timers: h.clock.timersMade.filter(({ seq }) => seq > mark).filter(({ id }) => h.pendingTimer(id)).length })

// ---------------------------------------------------------------------------------------------------------------

test('U06-1 fragments stream while the owner types and scrolls up: each enters once, in order; no scroll, composer or replay writes', async (t) => {
  const j = journal()
  const h = await opened(t, { sources: { [U06.manager]: j.sendTurn(C.turn.history, [C.history]) } })
  h.mountChat()
  await h.settle()
  const source = h.sourceOf(U06.manager)
  const owner = typer(h)
  const expected = [C.history]
  const arrive = (n) => {
    source.append(j.send(C.turn.running, C.fragment(n)))
    expected.push(C.fragment(n))
    assert.deepEqual(h.texts(), expected, 'fragment ' + n + ': the bubble list is exactly the history and fragments 1..' + n + ' in order')
    assert.deepEqual(startsByText(h), expectStarts(expected, (text) => (text === C.history ? 0 : 1)), 'fragment ' + n + ': each live fragment has entered exactly once, history never')
  }

  source.append(j.start(C.turn.running))
  owner.type(C.draft[0])
  arrive(1)
  h.advance(C.gap.sameFrame)
  arrive(2) // the previous fragment has not drawn a frame yet
  h.owner.scrollUp(C.scrolledTop)
  h.advance(C.gap.oneFrame)
  arrive(3)
  owner.type(C.draft[1])
  h.advance(C.gap.midEntrance)
  arrive(4)
  // A streamed assistant attempt settles mid-entrance: no new bubble, and re-renders restart nothing.
  source.settleAssistant(C.attempt)
  h.advance(C.gap.oneFrame)
  assert.deepEqual(startsByText(h), expectStarts(expected, (text) => (text === C.history ? 0 : 1)), 'a settle-assistant re-render restarts no entrance')
  h.advance(C.gap.atRest)
  arrive(5)
  owner.type(C.draft[2])
  source.append(j.end(C.turn.running))
  await h.rest()

  const bubbles = h.shown()
  assert.deepEqual(bubbles.map(({ text }) => text), [C.history, ...Array.from({ length: C.fragments }, (_v, i) => C.fragment(i + 1))], 'no fragment is missing or duplicated')
  assert.equal(new Set(bubbles.map(({ key }) => key)).size, bubbles.length, 'every bubble has its own key')
  const order = bubbles.slice(1).map((bubble) => entranceStarts(bubble.writes)[0])
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the fragments entered in arrival order')
  for (const bubble of bubbles) {
    assert.equal(atRest(bubble), true, bubble.text + ' ends at rest')
    assert.deepEqual([...new Set(bubble.writes.map(({ prop }) => prop))].filter((prop) => !C.animated.includes(prop)), [], bubble.text + ': the entrance writes only inline opacity / transform')
    for (const inner of bubble.inner) assert.deepEqual(entranceStarts(inner.writes), [], bubble.text + ': only the outer bubble animates')
  }
  assert.equal(h.shell.scroller.scrollTop, C.scrolledTop, 'the conversation stays where the owner scrolled')
  assert.equal(h.shell.chat.hasAttribute(U06.shell.followingTail), false, 'DSH\'s bottom-follow stays off after the owner scrolled up')
  assertComposer(h, owner.draft, 'after the stream')
  assertNoPageWrites(h, 'during the stream')
})

// U06-2: the owner leaves the conversation and returns, with a draft; DSH alone follows the bottom.
const AWAY = Object.freeze([
  Object.freeze({ id: 'another Session', leave: (h) => h.viewSession(U06.other), back: (h) => h.viewSession(U06.manager), visit: (h) => h.mountChat(U06.other) }),
  Object.freeze({ id: 'a panel, a send appended meanwhile', leave: (h) => h.selectPanel(U06.panel), back: (h) => h.selectPanel(null), whileAway: 'append' }),
  Object.freeze({ id: 'a panel, DSH replaying its buffered window on return', leave: (h) => h.selectPanel(U06.panel), back: (h) => h.selectPanel(null), whileAway: 'replace' }),
])

for (const away of AWAY) {
  test('U06-2 native auto-follow, then away to ' + away.id + ' and back with a draft: no replay, no scroll or composer writes', async (t) => {
    const j = journal()
    const h = await opened(t, { sources: { [U06.manager]: [...j.sendTurn(C.turn.history, [C.history]), ...j.directTurn(C.turn.direct, C.direct)] } })
    h.mountChat()
    await h.settle()
    const source = h.sourceOf(U06.manager)
    const owner = typer(h)
    const bottom = h.shell.scroller.scrollTop
    owner.type(C.draft[0])
    source.append(j.start(C.turn.running), j.send(C.turn.running, C.fragment(1)))
    await h.rest()
    const before = [C.history, C.direct, C.fragment(1)]
    assert.deepEqual(startsByText(h), expectStarts(before, (text) => (text === C.fragment(1) ? 1 : 0)), 'precondition: one live entrance')

    h.unmountChat()
    await away.leave(h)
    if (away.visit) { away.visit(h); await h.settle(); h.unmountChat() }
    const existing = [...before]
    const send = away.whileAway && j.send(C.turn.running, C.away(1))
    if (away.whileAway === 'append') source.append(send)
    await away.back(h)
    // DSH hands the returning view the window it buffered meanwhile, on the same event source object.
    if (away.whileAway === 'replace') source.replace([...source.getSnapshot().entries, send])
    if (send) existing.push(C.away(1))
    h.mountChat()
    await h.rest()
    assert.deepEqual(h.texts(), existing, 'the conversation shows everything that existed on return')
    assert.deepEqual(startsByText(h), expectStarts(existing, () => 0), 'nothing that existed before the return replays its entrance')
    assert.equal(h.shell.scroller.scrollTop, bottom, 'only DSH moves the scroll position (it stays where DSH left it)')
    assert.equal(h.shell.chat.hasAttribute(U06.shell.followingTail), true, 'DSH\'s bottom-follow is untouched')
    assertComposer(h, owner.draft, 'after the return')
    assertNoPageWrites(h, 'across leaving and returning')

    source.append(j.send(C.turn.running, C.fragment(2)))
    assert.equal(startsByText(h)[C.fragment(2)], 1, 'a bubble appended after the return enters once')
    await h.rest()
    assert.deepEqual(startsByText(h), expectStarts([...existing, C.fragment(2)], (text) => (text === C.fragment(2) ? 1 : 0)), 'and nothing else moves')
    assertNoPageWrites(h, 'after the return')
  })
}

// U06-3: refresh mid-output after k of n fragments (BVA: none, one, all but one, all).
for (const k of [0, 1, C.refreshTotal - 1, C.refreshTotal]) {
  test('U06-3 refresh mid-output with ' + k + ' of ' + C.refreshTotal + ' fragments in history: history enters never, later fragments once each', async (t) => {
    const j = journal()
    const all = Array.from({ length: C.refreshTotal }, (_v, i) => C.fragment(i + 1))
    const history = [j.start(C.turn.running), ...all.slice(0, k).map((text) => j.send(C.turn.running, text))]
    const h = await opened(t, { sources: { [U06.manager]: history } })
    h.mountChat()
    await h.rest()
    assert.deepEqual(h.texts(), all.slice(0, k), 'the fresh page shows fragments 1..k')
    for (const bubble of h.shown()) assert.deepEqual(bubble.writes, [], bubble.text + ' is shown at its end state with no entrance')
    for (const text of all.slice(k)) {
      h.sourceOf(U06.manager).append(j.send(C.turn.running, text))
      h.advance(C.gap.midEntrance)
    }
    h.sourceOf(U06.manager).append(j.end(C.turn.running))
    await h.rest()
    assert.deepEqual(h.texts(), all, 'the final bubble list is exactly fragments 1..n')
    assert.deepEqual(startsByText(h), expectStarts(all, (text) => (all.indexOf(text) < k ? 0 : 1)), 'fragments k+1..n enter once each, 1..k never')
    assert.equal(h.shown().every(atRest), true, 'every bubble ends at rest')
    assertNoPageWrites(h, 'across the refresh')
  })
}

/** A manager conversation with sends and a direct reply shown, and a live send entering. */
async function replacedWindow(t) {
  const j = journal()
  const h = await opened(t, { sources: { [U06.manager]: [...j.sendTurn(C.turn.history, [C.history, C.fragment(0)]), ...j.directTurn(C.turn.direct, C.direct)] } })
  h.mountChat()
  await h.settle()
  const source = h.sourceOf(U06.manager)
  source.append(j.start(C.turn.running), j.send(C.turn.running, C.fragment(1)))
  h.advance(C.gap.oneFrame) // fragment 1 is mid-entrance when the window is replaced
  const shown = [C.history, C.fragment(0), C.direct, C.fragment(1)]
  assert.deepEqual(h.texts(), shown, 'precondition: sends and the direct reply are shown')
  const starts = expectStarts(shown, (text) => (text === C.fragment(1) ? 1 : 0))
  /** Every shown reply is on screen, was mounted once and never unmounted, and none replayed. */
  const continuous = (when) => {
    assert.deepEqual(h.texts(), shown, when + ': every reply already shown stays shown')
    for (const text of shown) assert.deepEqual(h.markdownOf(text), { mounts: 1, unmounts: 0 }, when + ': ' + text + ' never left the screen')
    assert.deepEqual(startsByText(h), starts, when + ': no reply replays its entrance')
  }
  /** DSH replaces the window on the same event source object with the same entries. */
  const replace = async (when) => {
    source.replace(source.getSnapshot().entries)
    continuous(when + ', synchronously')
    await h.settle()
    continuous(when + ', while the re-read is pending')
  }
  return { h, j, source, shown, starts, continuous, replace }
}

const FRESH = { sessionId: U06.manager, directReply: boundaryOf(U06.manager) }
/** Bound on lookup rounds while answering everything pending (a page that never stops looking up fails). */
const MAX_ROUNDS = 4

/** Answer every held lookup, including ones issued in reply, oldest first unless `pick` chooses; `body(call)` answers each. */
async function drain(h, body, pick = (pending) => pending[0]) {
  for (let round = 0; h.pending().length > 0; round += 1) {
    assert.ok(round < MAX_ROUNDS, 'the page settles on one lookup answer')
    const call = pick(h.pending())
    await h.answer(call, body(call))
  }
}
// Decision table for a lookup issued before the latest replacement (stale) and the one for the new window (fresh).
const STALE = Object.freeze([
  Object.freeze({ id: 'another Session with no boundary, answered first', body: () => ({ sessionId: U06.other, directReply: null }), staleFirst: true }),
  Object.freeze({ id: 'a later cutoff that would hide the direct reply, answered last when possible', body: (lastSeq) => ({ sessionId: U06.manager, directReply: boundaryOf(U06.manager, lastSeq, C.turn.later) }), staleFirst: false }),
])

for (const stale of STALE) {
  test('U06-3 D3 same Session, same source replaced twice; stale lookup (' + stale.id + ') dropped; replies stay continuously; no replay', async (t) => {
    const { h, j, source, shown, continuous, replace } = await replacedWindow(t)
    h.lookup.hold = true
    const gets = h.gets()
    await replace('first replacement')
    assert.equal(h.gets(), gets + 1, 'the first replacement re-reads the session route once')
    const issuedBefore = h.gets()
    await replace('second replacement, with the first re-read still in flight')
    const isStale = (call) => h.lookup.calls.indexOf(call) < issuedBefore
    // Whichever order the answers can arrive in (a page may hold its next re-read until the in-flight one answers).
    const pick = (pending) => pending.find((call) => isStale(call) === stale.staleFirst) ?? pending[0]
    await drain(h, (call) => (isStale(call) ? stale.body(j.lastSeq()) : FRESH), (pending) => {
      continuous('before answering a lookup')
      return pick(pending)
    })
    continuous('after every answer')
    assert.equal(h.gets() - issuedBefore, 1, 'the second replacement is re-read exactly once')
    h.lookup.hold = false
    assert.equal(h.page.log.opens.filter((id) => id === U06.other).length, 0, 'the stale answer never moved the page to another Session')
    source.append(j.send(C.turn.running, C.fragment(2)))
    source.append(j.end(C.turn.running))
    await h.rest()
    assert.deepEqual(h.texts(), [...shown, C.fragment(2)], 'the conversation is complete after the re-read')
    assert.deepEqual(startsByText(h), expectStarts([...shown, C.fragment(2)], (text) => (text === C.fragment(1) || text === C.fragment(2) ? 1 : 0)), 'only live appends entered, once each')
    assert.equal(h.shown().every(atRest), true, 'every bubble ends at rest')
    assertNoPageWrites(h, 'across the replacement')
  })
}

test('U06-3 D3a a same-Session re-read answering a null boundary keeps the known one; later direct replies still show and enter once', async (t) => {
  const { h, j, source, shown, continuous, replace } = await replacedWindow(t)
  h.lookup.hold = true
  const gets = h.gets()
  await replace('replacement')
  assert.equal(h.gets(), gets + 1, 'the replacement re-reads the session route once')
  await drain(h, () => ({ sessionId: U06.manager, directReply: null }))
  continuous('after the null answer for the same Session')
  h.lookup.hold = false
  source.append(j.end(C.turn.running), ...j.directTurn(C.turn.later, C.laterDirect))
  assert.deepEqual(h.texts(), [...shown, C.laterDirect], 'a later direct reply is classified with the kept boundary')
  assert.equal(startsByText(h)[C.laterDirect], 1, 'and enters once')
  await h.rest()
  assert.deepEqual(startsByText(h), expectStarts([...shown, C.laterDirect], (text) => (text === C.fragment(1) || text === C.laterDirect ? 1 : 0)), 'nothing replayed')
  assertNoPageWrites(h, 'across the null re-read')
})

test('U06-3 D4 the manager moves to another Session: a null answer does not inherit the old boundary; its direct reply waits for its own', async (t) => {
  const j = journal()
  const k = journal()
  const h = await opened(t, { sources: { [U06.manager]: j.directTurn(C.turn.direct, C.direct), [U06.other]: k.directTurn(C.turn.direct, C.otherDirect) } })
  h.mountChat()
  await h.settle()
  assert.deepEqual(h.texts(), [C.direct], 'precondition: the manager\'s direct reply is shown')
  h.lookup.hold = true
  h.sourceOf(U06.manager).replace(h.sourceOf(U06.manager).getSnapshot().entries)
  await h.settle()
  assert.equal(h.pending().length > 0, true, 'the replacement re-reads the session route')
  const answered = new Set(h.pending())
  for (const call of answered) await h.answer(call, { sessionId: U06.other, directReply: null })
  h.unmountChat()
  await h.viewSession(U06.other)
  h.mountChat(U06.other)
  await h.settle()
  assert.equal(h.texts().includes(C.otherDirect), false, 'the other Session\'s direct reply is not shown with the old Session\'s boundary')
  h.sourceOf(U06.other).replace(h.sourceOf(U06.other).getSnapshot().entries)
  await h.settle()
  assert.equal(h.texts().includes(C.otherDirect), false, 'nor while its own lookup is pending')
  assert.equal(h.pending().length > 0, true, 'the new manager is looked up')
  await drain(h, () => ({ sessionId: U06.other, directReply: boundaryOf(U06.other) }))
  assert.deepEqual(h.texts(), [C.otherDirect], 'its own boundary shows its direct reply')
})

test('U06-3 D4 a new event source object for the manager clears the boundary until the new source\'s lookup answers', async (t) => {
  const j = journal()
  const h = await opened(t, { sources: { [U06.manager]: [...j.sendTurn(C.turn.history, [C.history]), ...j.directTurn(C.turn.direct, C.direct)] } })
  h.mountChat()
  await h.settle()
  assert.deepEqual(h.texts(), [C.history, C.direct], 'precondition: the direct reply is shown')
  h.lookup.hold = true
  const gets = h.gets()
  h.rebind(U06.manager)
  h.unmountChat()
  await h.viewSession(U06.manager) // DSH republishes the Session list and view for the new binding generation
  h.mountChat()
  await h.settle()
  assert.equal(h.texts().includes(C.direct), false, 'the new source does not show a direct reply under the old source\'s boundary')
  assert.equal(h.gets() > gets && h.pending().length > 0, true, 'the new source is looked up')
  await drain(h, () => FRESH)
  assert.deepEqual(h.texts(), [C.history, C.direct], 'its own lookup shows the direct reply again')
})

// Lifecycle: an entrance cut short by its bubble or the page going away leaves nothing running.
const CUT = Object.freeze([
  Object.freeze({ id: 'the bubble unmounts', cut: async (h) => { h.unmountChat() } }),
  Object.freeze({ id: 'the page is disposed', cut: async (h) => { await h.page.unmount(); h.rerender() } }),
])

for (const { id, cut } of CUT) {
  test('U06-L mid-entrance ' + id + ': pending frames and timers are cancelled, no style write afterwards', async (t) => {
    const j = journal()
    const h = await opened(t, { sources: { [U06.manager]: [j.start(C.turn.running)] } })
    h.mountChat()
    await h.settle()
    const mark = h.seq()
    h.sourceOf(U06.manager).append(j.send(C.turn.running, C.fragment(1)))
    h.advance(C.gap.oneFrame)
    const [bubble] = h.shown()
    assert.equal(startsOf(bubble), 1, 'precondition: the entrance is running')
    await cut(h)
    const writes = bubble.writes.length
    assert.deepEqual(pendingSince(h, mark), { frames: 0, timers: 0 }, 'no frame or timer of the entrance is left pending')
    h.advance(C.gap.atRest)
    await h.settle()
    assert.equal(bubble.writes.length, writes, 'no style write after ' + id)
    assertNoPageWrites(h, 'around the cut')
  })
}

test('U06-R reduced motion: live fragments and a replacement show at their end state with no entrance', async (t) => {
  const j = journal()
  const h = await opened(t, { reduced: true, sources: { [U06.manager]: j.sendTurn(C.turn.history, [C.history]) } })
  h.mountChat()
  await h.settle()
  const owner = typer(h)
  const frames = h.clock.rafsScheduled
  const source = h.sourceOf(U06.manager)
  source.append(j.start(C.turn.running))
  owner.type(C.draft[0])
  for (const n of [1, 2, 3]) {
    source.append(j.send(C.turn.running, C.fragment(n)))
    const bubble = h.shown().at(-1)
    assert.equal(bubble.text, C.fragment(n))
    assert.equal(atRest(bubble), true, 'fragment ' + n + ' is at its end state immediately')
    assert.equal(startsOf(bubble), 0, 'fragment ' + n + ' has no entrance')
  }
  source.replace(source.getSnapshot().entries)
  await h.rest()
  const expected = [C.history, C.fragment(1), C.fragment(2), C.fragment(3)]
  assert.deepEqual(h.texts(), expected)
  assert.deepEqual(startsByText(h), expectStarts(expected, () => 0), 'nothing enters in reduced motion')
  assert.equal(h.clock.rafsScheduled, frames, 'no animation frame is requested')
  assertComposer(h, owner.draft, 'in reduced motion')
  assertNoPageWrites(h, 'in reduced motion')
})