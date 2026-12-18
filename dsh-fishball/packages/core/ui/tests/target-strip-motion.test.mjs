/**
 * U09 (DESIGN.md §41.4 Q4 row 12, task U09 "target strip"): a live change of a target's state in the sidebar target
 * list replaces that target's label once (the ask deck's drop-in spring on the label parts) and never changes the
 * selection, the focus or sends anything; loading, remounts, repeats, other fields, language, a stale stream that
 * comes back with the same state and reduced motion play none. Black-box: fishball-ui's real client and chunks run
 * unread in the scripted sidebar (./support/target-strip-motion.mjs) on a virtual clock; frames come from the real
 * pure frame view as core would send them. Every oracle is the requirement's (the lead's relay of U09, 2026-12-18).
 *
 * Observation: a replacement is [data-fishball-target=<id>] (the list's li, the rail's dot button) GAINING
 * data-fishball-target-swapping (one addition = one replacement; counted from the element's attribute log and from
 * the rendered prop sampled every frame, whichever saw more); while it plays some element inside that target has a
 * non-empty inline transform taking at least two values (it moves), and at its end the attribute is gone and every
 * transform reads ''. "Inside" is "below the target's render path".
 *
 * Techniques:
 * - decision table: from × to over the four states (16 rows incl. identical) in the list and in the rail;
 *   reorder × whose state changed (none / the open one / the other one / both);
 * - EP (no change of state): identical frames re-sent, an equal new frame, other fields (name, url, lines, sessions,
 *   control, pairing), language en → zh → en, initial load, a target newly added;
 * - state transitions: live → stale / closed → live with the same / a different state (the stale placeholder never
 *   the baseline), remount and zoom (rail ↔ list, a refresh), each mounted view's own baseline, a newer change mid-
 *   replacement (BVA: before the first frame, mid-way, just after the end), the stream going stale / closed mid-
 *   replacement (stopped at once at its end state; the lead's review addition, 2026-12-18), reduced motion (at change
 *   time, switched on mid-replacement, off again), unmount mid-replacement, a rail dot pressed mid-replacement;
 * - BVA of the list size (1 target, 3 targets with the last one changing);
 * - acceptance cases U09-1, U09-2, U09-3 as given.
 */
import assert from 'node:assert/strict'
import { caseTest as t } from 'fishball-test-helpers/cases'
import { STATE as PAIR_STATE, coreView } from './support/pairing.mjs'
import { FIXTURE } from './support/b-targets.mjs'
import { U09, stripFrame, stripPage } from './support/target-strip-motion.mjs'

const H = U09.hook
const S = U09.state
const STATES = Object.freeze(Object.values(S))
const { en: EN, zh: ZH } = U09.lang
const [A, B, C] = FIXTURE.ids
const show = (v) => JSON.stringify(v)
/** Test data: other fields of a target that change while its state does not. */
const FIX = Object.freeze({
  renamed: 'Office-DSH-renamed',
  movedUrl: 'https://fbtest-target-moved.example.test/api/agent/mcp',
  lineKind: 'token-refused',
  session: Object.freeze({ sessionId: 'fbtest-u09-session', title: 'Task U09' }),
  control: Object.freeze({ cancel: 'cancel' }),
})
const SWAP = Object.freeze({ on: 'added', off: 'removed' })

/** A frame from per-index states (order lists indexes in the order sent; extra[i] more TargetView fields). */
const frameOf = (states, { lang = EN, order, extra = {} } = {}) => {
  const rows = states.map((state, i) => ({ i, state, ...(extra[i] ?? {}) }))
  return stripFrame(order ? order.map((i) => rows[i]) : rows, lang)
}
/** A page showing states live (the baseline), at rest. */
async function livePage(c, states, options = {}) {
  const p = await stripPage(c, options)
  await p.deliver(await frameOf(states, options))
  await p.rest()
  return p
}
const key = (p) => p.views().at(-1).key

// ---------------------------------------------------------------------------------------------------------
// Observation of one run
// ---------------------------------------------------------------------------------------------------------

const valueOf = (p, node, name) => (node?.props[name] !== undefined && node.props[name] !== false ? String(node.props[name]) : p.elementOf(node)?.getAttribute(name) ?? null)
const holds = (p, node, name) => valueOf(p, node, name) !== null

/** One look at every mounted view: per target its swapping flag, path, moving nodes and which parts move. */
function sample(p) {
  const views = {}
  for (const { key: k } of p.views()) {
    const kind = p.viewKind(k)
    const targets = {}
    const inTargets = new Set()
    for (const id of p.targetIds(k)) {
      const node = p.target(id, k)
      const inside = p.inside(id, k)
      for (const n of inside) inTargets.add(n)
      const moving = inside.filter((n) => p.transformOf(n) !== '')
      const moves = (part) => Boolean(part) && moving.some((m) => m !== node && p.below(m).includes(part))
      const row = p.rowButton(id, k)
      const name = p.nameNode(id, k)
      const details = p.details(id, k)
      // What must stay still: the target element itself, the row button, the name (and anything holding it), the details.
      const wrong = moving.filter((m) => m === node || m === row || (name && p.below(m).includes(name)) || details.some((d) => p.below(d).includes(m) || p.below(m).includes(d)))
      targets[id] = {
        swapping: p.attr(node, H.swapping), path: p.pathOf(node), values: moving.map((m) => p.transformOf(m)),
        dotMoves: moves(p.dot(id, k)), badgeMoves: moves(p.badgeNode(id, k)), wrong: wrong.map((m) => m.tag + (m.props.className ? '.' + m.props.className : '')),
      }
    }
    const outside = p.nodes(k).filter((n) => !inTargets.has(n) && p.transformOf(n) !== '').map((n) => n.tag)
    views[k] = { kind, targets, outside }
  }
  return { at: p.clock.now, views }
}

/** Run action and let the page's time pass through any replacement, looking after the action and every frame. */
async function play(p, action, ms = U09.clock.settleMs) {
  const from = p.mark()
  const frames = [sample(p)]
  const look = () => frames.push(sample(p))
  await action()
  await p.flush()
  look()
  await p.advance(ms, look)
  return { from, frames }
}

const within = (path, roots) => [...roots].some((r) => path === r || path?.startsWith(r + '/'))
const pathsOf = (run, k, id) => new Set(run.frames.map((f) => f.views[k]?.targets[id]?.path).filter(Boolean))
/** Replacements of id in view k: the attribute's additions on its element, or rising edges of the sampled flag. */
function plays(p, run, k, id) {
  const paths = pathsOf(run, k, id)
  const adds = p.log.attrs.slice(run.from.attrs).filter((r) => r.name === H.swapping && r.value !== null && !r.had && within(r.el.path, paths)).length
  let edges = 0
  let was = run.frames[0].views[k]?.targets[id]?.swapping ?? false
  for (const f of run.frames.slice(1)) { const now = f.views[k]?.targets[id]?.swapping ?? false; if (now && !was) edges += 1; was = now }
  return Math.max(adds, edges)
}
/** Distinct non-empty transforms inside id in view k (written on its elements or sampled). */
function moves(p, run, k, id) {
  const paths = pathsOf(run, k, id)
  const written = p.log.styles.slice(run.from.styles).filter((w) => w.prop === U09.transform && w.value !== '' && within(w.el.path, paths)).map((w) => w.value)
  return new Set([...written, ...run.frames.flatMap((f) => f.views[k]?.targets[id]?.values ?? [])])
}
/** A compact trace for failure messages. */
const trace = (run, k, id) => show(run.frames.filter((f, i, all) => i === 0 || i === all.length - 1 || f.views[k]?.targets[id]?.swapping !== all[i - 1].views[k]?.targets[id]?.swapping).map((f) => [f.at, f.views[k]?.targets[id]?.swapping ? 'S' : '-', f.views[k]?.targets[id]?.values]))
const short = (id) => id.slice(0, 3) + '…' + id.slice(-2)

/**
 * Exactly the replacements expect names ({[viewKey]: {[targetId]: count}}; every other target of every mounted
 * view: none), each moving only its label parts, all ending clean.
 */
function assertPlays(p, run, expect, why) {
  const last = run.frames.at(-1)
  for (const [k, view] of Object.entries(last.views)) {
    const want = expect[k] ?? {}
    for (const id of Object.keys(view.targets)) {
      const n = want[id] ?? 0
      const label = why + ' [' + view.kind + ' ' + short(id) + ']'
      assert.equal(plays(p, run, k, id), n, label + ': replacement count ' + trace(run, k, id))
      const moved = moves(p, run, k, id)
      if (n === 0) {
        assert.deepEqual([...moved], [], label + ': moved without a replacement')
        continue
      }
      assert.ok(moved.size >= 2, label + ': the label did not move during the replacement: ' + show([...moved]))
      const playing = run.frames.map((f) => f.views[k]?.targets[id]).filter((x) => x?.swapping)
      assert.deepEqual([...new Set(playing.flatMap((x) => x.wrong))], [], label + ': moved a part that must stay still (the target element, the row button, the name or the details)')
      assert.ok(playing.some((x) => x.dotMoves), label + ': the state dot never moved')
      if (view.kind === U09.view.list) assert.ok(playing.some((x) => x.badgeMoves), label + ': the badge never moved')
    }
    for (const f of run.frames) assert.deepEqual(f.views[k]?.outside ?? [], [], why + ': something outside the targets moved')
  }
  // Writes on elements of no mounted target (e.g. an unmounted view) are motion too.
  const live = new Set(Object.entries(last.views).flatMap(([k, view]) => Object.keys(view.targets).flatMap((id) => [...pathsOf(run, k, id)])))
  const stray = p.log.styles.slice(run.from.styles).filter((w) => w.prop === U09.transform && w.value !== '' && !within(w.el.path, live))
  assert.deepEqual(stray.map((w) => w.el.path), [], why + ': a transform written outside the mounted targets')
  assertClean(p, why)
}
/** Nothing plays now: no swapping attribute and no inline transform anywhere in the mounted views; no page error. */
function assertClean(p, why) {
  const now = sample(p)
  for (const view of Object.values(now.views)) {
    for (const [id, x] of Object.entries(view.targets)) {
      assert.equal(x.swapping, false, why + ': ' + short(id) + ' still carries ' + H.swapping)
      assert.deepEqual(x.values, [], why + ': ' + short(id) + ' kept an inline transform')
    }
    assert.deepEqual(view.outside, [], why + ': a transform left outside the targets')
  }
  assert.deepEqual(p.errors(), [], why + ': page errors')
}
const one = (p, id, n = 1) => ({ [key(p)]: { [id]: n } })
const NONE = Object.freeze({})

/** What every mounted view shows for frame: order, badges or rail labels, the state hook; the stale words when not live. */
function assertShown(p, frame, { live = true, lang = EN } = {}, why = 'shown') {
  for (const { key: k } of p.views()) {
    const kind = p.viewKind(k)
    assert.deepEqual(p.targetIds(k), frame.targets.map((x) => x.targetId), why + ': ' + kind + ' order')
    for (const x of frame.targets) {
      const node = p.target(x.targetId, k)
      const word = live ? x.badge : U09.staleWord[lang]
      if (kind === U09.view.list) {
        assert.equal(p.text(p.badgeNode(x.targetId, k)), word, why + ': list badge of ' + short(x.targetId))
        assert.equal(valueOf(p, node, H.state), live ? x.state : null, why + ': ' + H.state + ' of ' + short(x.targetId))
      } else {
        const label = (x.name ?? x.placeholder) + U09.labelJoin + word
        assert.equal(valueOf(p, node, H.label), label, why + ': rail aria-label of ' + short(x.targetId))
        assert.equal(node.props[H.tooltip], label, why + ': rail tooltip of ' + short(x.targetId))
      }
    }
    if (kind === U09.view.list) assert.equal(holds(p, p.viewRoot(k), H.stale), !live, why + ': ' + H.stale)
  }
}

/** The open target: data-open, aria-expanded, its details naming it with its URL; every other target closed. */
function assertOpen(p, frame, id, why) {
  const k = key(p)
  for (const x of frame.targets) {
    const open = x.targetId === id
    assert.equal(holds(p, p.target(x.targetId, k), H.open), open, why + ': data-open on ' + short(x.targetId))
    assert.equal(String(p.rowButton(x.targetId, k)?.props[H.expanded]), String(open), why + ': aria-expanded of ' + short(x.targetId))
    assert.equal(p.details(x.targetId, k).length, open ? 1 : 0, why + ': details of ' + short(x.targetId))
    if (open) assert.equal(p.urlText(x.targetId, k), x.url, why + ': the open details show another address')
  }
}
/** The target elements and row buttons by render path and page element (the same DOM node iff both unchanged). */
const identity = (p) => Object.fromEntries(p.targetIds(key(p)).map((id) => {
  const node = p.target(id, key(p))
  const row = p.rowButton(id, key(p))
  return [id, { path: p.pathOf(node), el: p.elementOf(node), row: p.pathOf(row), rowEl: p.elementOf(row) }]
}))
function assertSameNodes(before, after, ids, why) {
  for (const id of ids) {
    assert.equal(after[id].path, before[id].path, why + ': ' + short(id) + ' was rebuilt (another render place)')
    assert.equal(after[id].el, before[id].el, why + ': ' + short(id) + ' is another page element')
    assert.equal(after[id].row, before[id].row, why + ': ' + short(id) + "'s row button was rebuilt")
    assert.equal(after[id].rowEl, before[id].rowEl, why + ': ' + short(id) + "'s row button is another page element")
  }
}
/** No focus moved and no target route requested since from. */
function assertQuiet(p, from, why) {
  assert.deepEqual(p.log.focus.slice(from.focus).map((f) => f.name + ' ' + f.el.path), [], why + ': focus moved')
  assert.deepEqual(p.targetPosts(from.posts).map((x) => x.path), [], why + ': a target route was requested')
}
/** Focus node's page element as the owner would (null when it is not an element of the page). */
function focusOn(p, node) {
  const el = p.elementOf(node)
  el?.focus()
  return el
}

// ---------------------------------------------------------------------------------------------------------
// Acceptance cases
// ---------------------------------------------------------------------------------------------------------

t('U09-1', 'open target changes', 'A open (focus on its row), A connecting → connected → exactly one replacement on A, none on B; A still open with its address, focus kept, same nodes, zero POSTs', async (c) => {
  const p = await livePage(c, [S.connecting, S.connected])
  const f0 = await frameOf([S.connecting, S.connected])
  await p.press(p.rowButton(A, key(p)))
  assertOpen(p, f0, A, 'precondition')
  const focused = focusOn(p, p.rowButton(A, key(p)))
  const before = identity(p)
  const f1 = await frameOf([S.connected, S.connected])
  const run = await play(p, () => p.deliver(f1))
  assertPlays(p, run, one(p, A), 'connecting → connected')
  assertOpen(p, f1, A, 'after')
  assertSameNodes(before, identity(p), [A, B], 'after')
  assertQuiet(p, run.from, 'after')
  if (focused) assert.equal(focused.focused, true, "focus left A's row button")
  assertShown(p, f1)
  c.diagnostic('the row button is ' + (focused ? '' : 'not ') + 'a page element: focus checked as ' + (focused ? 'kept on it' : 'no focus() / blur() call'))
})

t('U09-2', 'reorder, the other changes', "A open; B's state changes and the frame swaps A and B → exactly one replacement, on B; A not replaced, not collapsed, the same li node", async (c) => {
  const p = await livePage(c, [S.connected, S.connecting])
  await p.press(p.rowButton(A, key(p)))
  const before = identity(p)
  const f1 = await frameOf([S.connected, S.connected], { order: [1, 0] })
  const run = await play(p, () => p.deliver(f1))
  assertPlays(p, run, one(p, B), 'B changes, order swapped')
  assert.deepEqual(p.targetIds(key(p)), [B, A], 'the new order is shown')
  assertOpen(p, f1, A, 'after')
  assertSameNodes(before, identity(p), [A, B], 'after')
  assertQuiet(p, run.from, 'after')
  assertShown(p, f1)
})

t('U09-3', 'repeats, rail, refresh', 'the same frame ×3, collapse to the rail, expand, a refresh (fresh mount) and a reconnect with the same states → no replacement at any point; labels and badges are the current state throughout; a real change afterwards plays one', async (c) => {
  const states = [S.connected, S.failed, S.notSet]
  const p = await livePage(c, states)
  const f = await frameOf(states)
  const steps = [
    ['the same frame ×3', async () => { for (let i = 0; i < 3; i++) await p.deliver(f) }],
    ['collapse to the rail', () => p.setWide(false)],
    ['the same frame in the rail', () => p.deliver(f)],
    ['expand', () => p.setWide(true)],
    ['refresh (fresh mount)', () => p.remount()],
    ['reconnect (closed, Reconnect, the same frame)', async () => { await p.fail(true); await p.reconnect(); await p.deliver(f) }],
  ]
  for (const [why, action] of steps) {
    const run = await play(p, action)
    assertPlays(p, run, NONE, why)
    assertShown(p, f, {}, why)
  }
  const f1 = await frameOf([S.connected, S.connecting, S.notSet])
  assertPlays(p, await play(p, () => p.deliver(f1)), one(p, B), 'a real change after all that')
})

// ---------------------------------------------------------------------------------------------------------
// Decision table: from × to over the four states, in the list and in the rail
// ---------------------------------------------------------------------------------------------------------

const VIEWS = Object.freeze([[true, U09.view.list], [false, U09.view.rail]])
for (const [wide, view] of VIEWS) {
  for (const from of STATES) {
    for (const to of STATES) {
      const n = from === to ? 0 : 1
      t('U09-DT-01', view + ' ' + from + ' → ' + to, '(' + view + ') A ' + from + ' → ' + to + ' with B connected beside it → ' + n + ' replacement(s) on A, none on B; the ' + (wide ? 'badge and state hook' : 'dot label') + ' show ' + to, async (c) => {
        const p = await livePage(c, [from, S.connected], { wide })
        assert.equal(p.viewKind(key(p)), view, 'precondition: the view')
        const f1 = await frameOf([to, S.connected])
        const run = await play(p, () => p.deliver(f1))
        assertPlays(p, run, one(p, A, n), from + ' → ' + to)
        assertShown(p, f1)
      })
    }
  }
}

// Reorder × whose state changed (A is the open one).
const REORDER = [
  { row: 'no reorder, nothing changes', order: [0, 1], to: [S.connected, S.connecting], plays: [] },
  { row: 'reorder, nothing changes', order: [1, 0], to: [S.connected, S.connecting], plays: [] },
  { row: 'no reorder, A changes', order: [0, 1], to: [S.failed, S.connecting], plays: [A] },
  { row: 'reorder, A changes', order: [1, 0], to: [S.failed, S.connecting], plays: [A] },
  { row: 'no reorder, B changes', order: [0, 1], to: [S.connected, S.notSet], plays: [B] },
  { row: 'reorder, both change', order: [1, 0], to: [S.failed, S.notSet], plays: [A, B] },
]
for (const row of REORDER) {
  t('U09-DT-02', row.row, 'A open; ' + row.row + ' → replacements on ' + (row.plays.length ? row.plays.map(short).join(', ') : 'none') + ' only; A stays open on the same node, nothing posted', async (c) => {
    const p = await livePage(c, [S.connected, S.connecting])
    await p.press(p.rowButton(A, key(p)))
    const before = identity(p)
    const f1 = await frameOf(row.to, { order: row.order })
    const run = await play(p, () => p.deliver(f1))
    assertPlays(p, run, { [key(p)]: Object.fromEntries(row.plays.map((id) => [id, 1])) }, row.row)
    assertOpen(p, f1, A, row.row)
    assertSameNodes(before, identity(p), [A, B], row.row)
    assertQuiet(p, run.from, row.row)
    assertShown(p, f1)
  })
}

// ---------------------------------------------------------------------------------------------------------
// No state change: no replacement (equivalence partitions)
// ---------------------------------------------------------------------------------------------------------

const SAME = [
  { row: 'the same frame object ×3', drive: async (p, f) => { for (let i = 0; i < 3; i++) await p.deliver(f) } },
  { row: 'an equal new frame', drive: async (p) => p.deliver(await frameOf([S.connecting, S.connected])) },
  { row: 'name', extra: { 0: { name: FIX.renamed } } },
  { row: 'url', extra: { 0: { url: FIX.movedUrl } } },
  { row: 'lines (another reason)', extra: { 0: { line: { kind: FIX.lineKind, code: null } } } },
  { row: 'control', extra: { 0: { control: FIX.control.cancel } } },
  { row: 'pairing', extra: { 0: { pairing: coreView(PAIR_STATE.warnMatch) } } },
  { row: 'sessions (B starts one)', extra: { 1: { runningSessions: [FIX.session] } } },
]
for (const same of SAME) {
  t('U09-EP-01', same.row, 'A connecting and B connected, then ' + same.row + (same.extra ? ' changes, the states unchanged' : '') + ' → no replacement', async (c) => {
    const states = [S.connecting, S.connected]
    const p = await livePage(c, states)
    const f = await frameOf(states)
    const next = same.extra ? await frameOf(states, { extra: same.extra }) : f
    const run = await play(p, () => (same.drive ? same.drive(p, f) : p.deliver(next)))
    assertPlays(p, run, NONE, same.row)
    assertShown(p, next)
  })
}

for (const [wide, view] of VIEWS) {
  t('U09-EP-02', 'language ' + view, '(' + view + ') UI language en → zh → en with the same states (each language frame) → no replacement; the ' + (wide ? 'badges' : 'dot labels') + ' read each language words', async (c) => {
    const states = [S.connecting, S.failed]
    const p = await livePage(c, states, { wide })
    for (const lang of [ZH, EN]) {
      const f = await frameOf(states, { lang })
      const run = await play(p, async () => { await p.setLang(lang); await p.deliver(f) })
      assertPlays(p, run, NONE, 'language ' + lang)
      assertShown(p, f, { lang }, 'language ' + lang)
    }
  })
}

t('U09-EP-03', 'zh change', 'in zh a live change plays one replacement too, and the badge reads the zh word', async (c) => {
  const p = await livePage(c, [S.notSet, S.connected], { lang: ZH })
  const f1 = await frameOf([S.connecting, S.connected], { lang: ZH })
  assertPlays(p, await play(p, () => p.deliver(f1)), one(p, A), 'not-set → connecting in zh')
  assertShown(p, f1, { lang: ZH })
})

for (const [wide, view] of VIEWS) {
  t('U09-EP-04', 'load ' + view, '(' + view + ') the first frame (all four states) is the baseline → no replacement; nor when the connection was stale before it', async (c) => {
    const p = await stripPage(c, { wide })
    const f = await frameOf(STATES)
    assertPlays(p, await play(p, () => p.deliver(f)), NONE, 'first frame')
    assertShown(p, f)
    const q = await stripPage(c, { wide })
    assertPlays(q, await play(q, async () => { await q.fail(false); await q.deliver(f) }), NONE, 'stale, then the first frame')
    assertShown(q, f)
  })
}

t('U09-EP-05', 'target added', 'a target newly added to the list (in any state) is a baseline → no replacement; its first change afterwards plays one', async (c) => {
  const p = await livePage(c, [S.connected])
  const f1 = await frameOf([S.connected, S.failed, S.connecting])
  assertPlays(p, await play(p, () => p.deliver(f1)), NONE, 'B and C added')
  assertShown(p, f1)
  const f2 = await frameOf([S.connected, S.failed, S.connected])
  assertPlays(p, await play(p, () => p.deliver(f2)), one(p, C), 'the first change of C')
})

const SIZES = [
  { row: 'one target', states: [S.connected], to: [S.failed], id: A },
  { row: 'three, the last changes', states: [S.connected, S.connected, S.connecting], to: [S.connected, S.connected, S.connected], id: C },
]
for (const size of SIZES) {
  t('U09-BVA-01', size.row, 'a list of ' + size.states.length + ': ' + short(size.id) + ' changes → exactly one replacement there, nothing else moves', async (c) => {
    const p = await livePage(c, size.states)
    const f1 = await frameOf(size.to)
    assertPlays(p, await play(p, () => p.deliver(f1)), one(p, size.id), size.row)
    assertShown(p, f1)
  })
}

// ---------------------------------------------------------------------------------------------------------
// Stream health: the stale placeholder is never a state, nor the baseline
// ---------------------------------------------------------------------------------------------------------

const HEALTHS = Object.freeze([['stale', false], ['closed', true]])
for (const [health, closed] of HEALTHS) {
  const back = async (p, f) => { if (closed) await p.reconnect(); await p.deliver(f) }
  // The rail draws no Reconnect control: a closed connection is reopened from the list, so the rail rows are stale only.
  for (const [wide, view] of VIEWS.filter(([wide]) => wide || !closed)) {
    t('U09-ST-01', health + ' same ' + view, '(' + view + ') live, the connection ' + health + ' (stale words, no replacement), live again with the same states → no replacement', async (c) => {
      const states = [S.connected, S.connecting]
      const p = await livePage(c, states, { wide })
      const f = await frameOf(states)
      assertPlays(p, await play(p, () => p.fail(closed)), NONE, 'goes ' + health)
      assertShown(p, f, { live: false }, health)
      assertPlays(p, await play(p, () => back(p, f)), NONE, 'live again, the same states')
      assertShown(p, f, {}, 'live again')
    })
    t('U09-ST-02', health + ' different ' + view, '(' + view + ') live (A connected), ' + health + ', live again with A failed → exactly one replacement on A; ' + health + ' and live again with A still failed → none', async (c) => {
      const p = await livePage(c, [S.connected, S.connecting], { wide })
      await p.fail(closed)
      await p.rest()
      const f1 = await frameOf([S.failed, S.connecting])
      assertPlays(p, await play(p, () => back(p, f1)), one(p, A), 'back with A changed')
      assertShown(p, f1)
      await p.fail(closed)
      await p.rest()
      assertPlays(p, await play(p, () => back(p, f1)), NONE, 'back again, A unchanged')
    })
  }
}

t('U09-ST-03', 'change and back across a loss', 'live A connected, a live change to failed (one), stale, live with A connected again → one more (the last LIVE state was failed)', async (c) => {
  const p = await livePage(c, [S.connected])
  assertPlays(p, await play(p, async () => p.deliver(await frameOf([S.failed]))), one(p, A), 'connected → failed')
  await p.fail(false)
  await p.rest()
  const f = await frameOf([S.connected])
  assertPlays(p, await play(p, () => p.deliver(f)), one(p, A), 'failed → (stale) → connected')
  assertShown(p, f)
})

// ---------------------------------------------------------------------------------------------------------
// Remount and zoom
// ---------------------------------------------------------------------------------------------------------

t('U09-ST-04', 'list ↔ rail', 'the list collapses to the rail and expands again → no replay; a change in the rail plays one on the dot; expanding afterwards replays nothing', async (c) => {
  const p = await livePage(c, [S.connecting, S.connected])
  assertPlays(p, await play(p, () => p.setWide(false)), NONE, 'list → rail')
  const f1 = await frameOf([S.connected, S.connected])
  assertPlays(p, await play(p, () => p.deliver(f1)), one(p, A), 'a change in the rail')
  assertPlays(p, await play(p, () => p.setWide(true)), NONE, 'rail → list after the change')
  assertShown(p, f1)
})

/** A page whose replacement of A (connecting → connected) is playing midMs in. */
async function midReplacement(c, options = {}) {
  const p = await livePage(c, [S.connecting], options)
  const f1 = await frameOf([S.connected])
  await p.deliver(f1)
  await p.advance(U09.clock.midMs)
  assert.equal(p.attr(p.target(A, key(p)), H.swapping), true, 'precondition: the replacement is playing')
  return { p, f1 }
}
/** Writes (non-empty styles, any attribute) on the elements of view root k since from. */
const writesUnder = (p, from, k) => {
  const prefix = 'root:' + k + ':'
  return [
    ...p.log.styles.slice(from.styles).filter((w) => w.el.path?.startsWith(prefix) && w.value !== '').map((w) => w.prop + ':' + w.value),
    ...p.log.attrs.slice(from.attrs).filter((r) => r.el.path?.startsWith(prefix)).map((r) => r.name + '=' + r.value),
  ]
}

t('U09-ST-05', 'collapse mid-replacement', 'a replacement playing in the list, the sidebar collapses → the rail adopts the current state (no replacement), the unmounted list writes nothing more', async (c) => {
  const { p, f1 } = await midReplacement(c)
  const old = key(p)
  const run = await play(p, () => p.setWide(false))
  assertPlays(p, run, NONE, 'collapsed mid-replacement')
  assert.deepEqual(writesUnder(p, run.from, old).filter((x) => !x.startsWith(H.swapping + '=null')), [], 'the unmounted list was written after the collapse')
  assertShown(p, f1)
})

t('U09-ST-06', 'refresh after a change', 'a change plays in the list; a refresh (fresh mount) shows the new state without playing', async (c) => {
  const p = await livePage(c, [S.failed])
  const f1 = await frameOf([S.connecting])
  await play(p, () => p.deliver(f1))
  assertPlays(p, await play(p, () => p.remount()), NONE, 'refresh')
  assertShown(p, f1)
})

t('U09-ST-07', 'own baselines', 'the list and the rail mounted together: a change plays exactly one replacement in each; a view mounted after the change adopts it', async (c) => {
  const p = await livePage(c, [S.connected, S.connecting])
  const list = key(p)
  const rail = await p.mountView(false)
  await p.rest()
  const f1 = await frameOf([S.connected, S.failed])
  const run = await play(p, () => p.deliver(f1))
  assertPlays(p, run, { [list]: { [B]: 1 }, [rail]: { [B]: 1 } }, 'both views')
  assertPlays(p, await play(p, () => p.mountView(true)), NONE, 'a third view mounted after the change')
  assertShown(p, f1)
})

t('U09-ST-08', 'unmount mid-replacement', 'a replacement playing, the list unmounts → no later attribute or style write on its elements, no page error', async (c) => {
  const { p } = await midReplacement(c)
  const k = key(p)
  await p.unmountAll()
  const from = p.mark()
  await p.rest()
  assert.deepEqual(writesUnder(p, from, k), [], 'writes after the unmount')
  assert.deepEqual(p.errors(), [], 'page errors')
})

for (const [health, closed] of HEALTHS) {
  for (const [wide, view] of VIEWS) {
    t('U09-ST-15', health + ' mid-replacement ' + view, '(' + view + ') a replacement playing, the connection goes ' + health + ' → stopped at once (no frame passes): attribute removed, transform cleared, the stale words shown; nothing plays later', async (c) => {
      const { p, f1 } = await midReplacement(c, { wide })
      await p.fail(closed)
      assertClean(p, 'right after the loss')
      assertShown(p, f1, { live: false }, 'right after the loss')
      const after = p.mark()
      await p.rest()
      assert.deepEqual(p.log.styles.slice(after.styles).filter((w) => w.prop === U09.transform && w.value !== '').map((w) => w.value), [], 'moved after the loss')
      assert.deepEqual(swapEvents(p, after.attrs, A), [], 'a replacement started while not live')
      // The rail has no Reconnect control (see U09-ST-01): there the stop is the row.
      if (closed && !wide) return
      if (closed) await p.reconnect()
      assertPlays(p, await play(p, () => p.deliver(f1)), NONE, 'live again with the same state')
      assertShown(p, f1)
    })
  }
}

// ---------------------------------------------------------------------------------------------------------
// Rapid changes (BVA of when the newer change arrives)
// ---------------------------------------------------------------------------------------------------------

/** The swapping attribute's additions and removals on id's elements since from, in order. */
function swapEvents(p, from, id) {
  return p.log.attrs.slice(from).filter((r) => r.name === H.swapping && r.el.getAttribute(H.target) === id && (r.value === null || !r.had)).map((r) => (r.value === null ? SWAP.off : SWAP.on))
}
const NEWER = [
  { row: 'before the first frame', wait: 0, to: S.failed },
  { row: 'mid-way, to a third state', wait: U09.clock.midMs, to: S.failed },
  { row: 'mid-way, back to the first state', wait: U09.clock.midMs, to: S.connecting },
]
for (const newer of NEWER) {
  t('U09-ST-09', newer.row, 'A connecting → connected and, ' + newer.row + ', → ' + newer.to + ' → exactly two replacements on A, the first stopped (attribute removed) before the second starts; a clean end in ' + newer.to, async (c) => {
    const p = await livePage(c, [S.connecting, S.connected])
    const from = p.mark()
    await p.deliver(await frameOf([S.connected, S.connected]))
    await p.advance(newer.wait)
    assert.equal(p.attr(p.target(A, key(p)), H.swapping), true, 'precondition: the first replacement is playing')
    const f2 = await frameOf([newer.to, S.connected])
    const run = await play(p, () => p.deliver(f2))
    if (p.elementOf(p.target(A, key(p)))) assert.deepEqual(swapEvents(p, from.attrs, A), [SWAP.on, SWAP.off, SWAP.on, SWAP.off], 'the swapping attribute over the two changes')
    assertPlays(p, run, one(p, A), 'the newer change plays exactly one more')
    assertShown(p, f2)
  })
}
t('U09-ST-09', 'just after the end', 'a change, its replacement ended, then the next change → one more (two in all, never overlapping)', async (c) => {
  const p = await livePage(c, [S.connecting])
  assertPlays(p, await play(p, async () => p.deliver(await frameOf([S.connected]))), one(p, A), 'first')
  assertPlays(p, await play(p, async () => p.deliver(await frameOf([S.failed]))), one(p, A), 'second')
})
t('U09-ST-10', 'repeat mid-replacement', 'a replacement playing and the same frame re-sent → it is not restarted (one in all) and ends clean', async (c) => {
  const p = await livePage(c, [S.connecting])
  const from = p.mark()
  const f1 = await frameOf([S.connected])
  await p.deliver(f1)
  await p.advance(U09.clock.midMs)
  await p.deliver(f1)
  await p.rest()
  assert.deepEqual(swapEvents(p, from.attrs, A), [SWAP.on, SWAP.off], 'restarted by a repeat')
  assertClean(p, 'after')
})
t('U09-ST-11', 'other target mid-replacement', "A's replacement playing, B's state changes → B plays its own once; A's is not replayed; both end clean", async (c) => {
  const p = await livePage(c, [S.connecting, S.connected])
  const f1 = await frameOf([S.connected, S.connected])
  const f2 = await frameOf([S.connected, S.failed])
  const run = await play(p, async () => { await p.deliver(f1); await p.advance(U09.clock.midMs); await p.deliver(f2) })
  assert.equal(swapEvents(p, run.from.attrs, A).filter((e) => e === SWAP.on).length, 1, 'A replayed')
  assertPlays(p, run, { [key(p)]: { [A]: 1, [B]: 1 } }, "A's change, then B's mid-way")
  assertShown(p, f2)
})

// ---------------------------------------------------------------------------------------------------------
// Reduced motion
// ---------------------------------------------------------------------------------------------------------

for (const [wide, view] of VIEWS) {
  t('U09-RM-01', 'reduce at change time ' + view, '(' + view + ') prefers-reduced-motion: reduce → a change shows its end state at once (before any frame), no swapping attribute, no transform', async (c) => {
    const p = await livePage(c, [S.connecting, S.connected], { wide, reducedMotion: true })
    const f1 = await frameOf([S.connected, S.connected])
    const run = await play(p, () => p.deliver(f1))
    assert.equal(run.frames[1].views[key(p)].targets[A].swapping, false, 'swapping under reduced motion')
    assertPlays(p, run, NONE, 'under reduce')
    assertShown(p, f1)
  })
}
t('U09-RM-02', 'reduce mid-replacement', 'a replacement playing, the preference switches to reduce → stopped at once at its end state (attribute removed, transform cleared), no later writes', async (c) => {
  const { p, f1 } = await midReplacement(c)
  await p.setReducedMotion(true)
  assertClean(p, 'right after reduce')
  assertShown(p, f1)
  const after = p.mark()
  await p.rest()
  assert.deepEqual(p.log.styles.slice(after.styles).filter((w) => w.value !== '').map((w) => w.prop + ':' + w.value), [], 'the stopped replacement wrote on')
  assert.deepEqual(swapEvents(p, after.attrs, A), [], 'the replacement restarted')
})
t('U09-RM-03', 'reduce off again', 'reduce while a change happens (none), the preference back to no-preference (none) → the next change plays one', async (c) => {
  const p = await livePage(c, [S.connecting])
  await p.setReducedMotion(true)
  assertPlays(p, await play(p, async () => p.deliver(await frameOf([S.connected]))), NONE, 'under reduce')
  assertPlays(p, await play(p, () => p.setReducedMotion(false)), NONE, 'reduce off')
  assertPlays(p, await play(p, async () => p.deliver(await frameOf([S.failed]))), one(p, A), 'motion allowed again')
})

// ---------------------------------------------------------------------------------------------------------
// Selection, focus and controls
// ---------------------------------------------------------------------------------------------------------

t('U09-ST-12', 'rail focus', "in the rail, focus on A's dot, A changes → one replacement on that dot, the same dot element keeps focus, nothing posted, the sidebar not expanded", async (c) => {
  const p = await livePage(c, [S.failed, S.connected], { wide: false })
  const dot = focusOn(p, p.target(A, key(p)))
  assert.ok(dot, "precondition: A's rail dot is an element of the page")
  const expands = p.mounts.expands
  const f1 = await frameOf([S.connecting, S.connected])
  const run = await play(p, () => p.deliver(f1))
  assertPlays(p, run, one(p, A), 'failed → connecting in the rail')
  assert.equal(p.elementOf(p.target(A, key(p))), dot, 'the dot was rebuilt')
  assert.equal(dot.focused, true, 'focus left the dot')
  assertQuiet(p, run.from, 'rail')
  assert.equal(p.mounts.expands, expands, 'the replacement expanded the sidebar')
  assertShown(p, f1)
})

t('U09-ST-13', 'rail press mid-replacement', "in the rail A's replacement playing, B's dot pressed → the sidebar expands once and the list shows B open (not A), without replaying", async (c) => {
  const p = await livePage(c, [S.connecting, S.connected], { wide: false })
  const f1 = await frameOf([S.connected, S.connected])
  await p.deliver(f1)
  await p.advance(U09.clock.midMs)
  await p.press(p.target(B, key(p)))
  assert.equal(p.mounts.expands, 1, 'expandSidebar calls')
  const run = await play(p, () => p.setWide(true))
  assertPlays(p, run, NONE, 'expanded')
  assertOpen(p, f1, B, 'after expanding')
  assertShown(p, f1)
})

t('U09-ST-14', 'open state kept', 'A open and B closed; A changes, then B changes → each one replacement; A open, B closed, only the open row has details throughout', async (c) => {
  const p = await livePage(c, [S.connected, S.connected])
  await p.press(p.rowButton(A, key(p)))
  const fA = await frameOf([S.failed, S.connected])
  assertPlays(p, await play(p, () => p.deliver(fA)), one(p, A), 'A changes')
  assertOpen(p, fA, A, 'after A')
  const fB = await frameOf([S.failed, S.notSet])
  assertPlays(p, await play(p, () => p.deliver(fB)), one(p, B), 'B changes')
  assertOpen(p, fB, A, 'after B')
})
