/**
 * MARKS-RUN: the managed row's fish follows DSH's own row dot (the lead's relay of the user's
 * request, 2026-11-29). In DSH's session sidebar the managed session's fish sits in the row's
 * trailing seat while DSH's own dot holds the leading cell. The fish flips (row state "running",
 * the svg carries dshc-flip) exactly while that dot is DSH's spinning 'ongoing' one, and holds still
 * (row state "idle", no dshc-flip) otherwise.
 *
 * DSH's rule (dsh-client-ui-workspace 0.2.2-rc.3 Rows.tsx sessionStatuses + tree.ts runningChildCount),
 * over the trailing seat's two standard hooks: `statuses = useSessionStatus` (Map id → {running?,
 * pendingInteraction?: {kind}, completionUnread}) and `list = useSessions` ({byId, projectionsBySession}).
 *   runs(id) = (statuses.get(id)?.running ?? list.byId[id]?.running) === true
 *   pending kind of the row in {approval, plan-review, question} → warning dot, never spinning;
 *   otherwise spinning ⇔ runs(row) ∨ ∃ c ∈ list.projectionsBySession[row].values.subagentCatalog: runs(c.id).
 * Direct children only (a grandchild does not count), another pending kind does not block, a
 * finished-unviewed session with nothing running is 'done' (still). Expected values come from that
 * rule; no implementation was read.
 *
 * Cases (technique → rows):
 * | Id | Technique | Rows |
 * |---|---|---|
 * | MARKS-RUN DT rules 1–27 | Decision table (own run × source × children × pending × unviewed) + EP + BVA | flipping or still, one fish in the trailing seat |
 * | MARKS-RUN ST #1 | State transition | root + child running (flip) → root ended, child running (flip: the reported bug) → child ended (still) |
 * | MARKS-RUN ST #2 | State transition | child running (flip) → approval pending (still) → approval answered (flip) |
 * | MARKS-RUN ST #3 | State transition | idle (still) → a subagent starts (flip) → a second starts, the first ends (flip) → both ended, turn unviewed (still) |
 * | MARKS-RUN EP seat | EP (regression) | leading seat mounted → the fish is there, none in the trailing seat; unmanaged session → no fish |
 * | MARKS-RUN EP motion | EP (reduced motion) | prefers-reduced-motion: reduce → the running fish keeps dshc-flip (stilling is CSS-only) |
 *
 * Level: integration, the U-DRAW world (packages/dsh-connector/ui/tests/draw/world.mjs) with
 * subscribable fakes of DSH's two slot hooks.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { online, world } from '../../ui/tests/draw/cases.mjs'
import { attrOf, byTag, sessionProps, subtreeOf } from '../../ui/tests/draw/world.mjs'
import { ATTR, EXPECT, FIXTURE, MARKS, RUNNING as R, SLOT, TAG, WAIT } from './constants.mjs'

const P = FIXTURE
const ROW = P.sessions.s1
const { childA: A, childB: B, grandchild: G, stranger: X } = R.sessions
const K = R.pending
const FLIP = Object.freeze({ running: MARKS.rowState.running, idle: MARKS.rowState.idle })
const run = (sdk, part, title, fn) => test(caseName(sdk, R.id, part, title), { timeout: WAIT.testMs }, fn)

// ------------------------------------------------------------------------------------ DSH's state
/** One entry of DSH's status Map. Omitted members stay absent (the ?? fallback reads absence). */
const status = ({ running, pending, unread = false } = {}) => ({
  ...(running === undefined ? {} : { running }), ...(pending === undefined ? {} : { pendingInteraction: { kind: pending } }), completionUnread: unread,
})
/** A summary of DSH's sessions list; a subagent carries its origin and parent. */
const summary = (id, running, parentId) => ({ id, ...(running === undefined ? {} : { running }), ...(parentId === undefined ? {} : { origin: R.subagentOrigin, parentId }) })
/**
 * One sidebar state: `statuses` {id: status fields}, `byId` {id: running | undefined}, `catalogs`
 * {id: [childId]} (the session's subagentCatalog projection), `noCatalog` [id] (a projection
 * without the subagentCatalog value), `gone` [id] (no summary in the list). Every other fixture
 * session is listed.
 */
function sidebar({ statuses = {}, byId = {}, catalogs = { [ROW]: [] }, noCatalog = [], gone = [] } = {}) {
  const parents = { [A]: ROW, [B]: ROW, [G]: A }
  const ids = [ROW, A, B, G, X].filter((id) => !gone.includes(id))
  const list = {
    byId: Object.fromEntries(ids.map((id) => [id, summary(id, byId[id], parents[id])])),
    projectionsBySession: {
      ...Object.fromEntries(Object.entries(catalogs).map(([id, children]) => [id, { values: { subagentCatalog: children.map((c) => ({ id: c })) } }])),
      ...Object.fromEntries(noCatalog.map((id) => [id, { values: {} }])),
    },
  }
  return { statuses: new Map(Object.entries(statuses).map(([id, s]) => [id, status(s)])), list }
}

/**
 * DSH's two standard slot hooks over one changeable sidebar state, as the renderer binds them:
 * `use<Name>(selector)` reads the store through the page's React (useSyncExternalStore), so a
 * set() re-renders the mounted seat. Returns {props, set(state)}.
 */
function hooks(page, state) {
  let now = state
  const listeners = new Set()
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
  const hook = (pick) => (select = (v) => v) => select(page.shim.React.useSyncExternalStore(subscribe, () => pick(now)))
  return {
    props: { useSessionStatus: hook((s) => s.statuses), useSessions: hook((s) => s.list) },
    set(next) { now = next; for (const fn of [...listeners]) fn() },
  }
}

// ------------------------------------------------------------------------------------ the fish
const classesOf = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
/** The row's fish marks in the view. */
const fishIn = (view) => subtreeOf({ props: {}, children: view.tree() }).filter((n) => typeof n !== 'string' && n.props?.[ATTR.managedRow] !== undefined && String(n.props[ATTR.managedRow]) === ROW)
/** How one fish looks: its row state and whether its svg flips. */
const lookOf = (mark) => ({ state: attrOf(mark, ATTR.rowState), flips: byTag([mark], TAG.svg).some((svg) => classesOf(svg).includes(MARKS.flip)) })
const looks = (flipping) => ({ state: flipping ? FLIP.running : FLIP.idle, flips: flipping })
/** Waits until the view holds exactly one fish looking as `flipping` says, then asserts it (count, svg, state, class). */
async function assertFish(page, view, flipping, what) {
  const want = looks(flipping)
  await page.waitFor(() => { const m = fishIn(view); return m.length === EXPECT.once && JSON.stringify(lookOf(m[0])) === JSON.stringify(want) })
  const marks = fishIn(view)
  assert.equal(marks.length, EXPECT.once, what + ': fish in the trailing seat: ' + marks.length)
  assert.equal(byTag([marks[0]], TAG.svg).length, EXPECT.once, what + ': the fish has no single svg')
  assert.deepEqual(lookOf(marks[0]), want, what)
}

/** A managed ROW, its trailing seat mounted (DSH's dot holds the leading cell) over `state`. */
async function trailingRow(t, sdk, state, page = {}) {
  const x = await world(t, sdk, { principals: [online(P.navigator)], managed: [[ROW, P.navigator]], page })
  const h = hooks(x.page, state)
  const view = await x.page.mount(SLOT.rowTrailing, { ...sessionProps(ROW), ...h.props })
  return { ...x, h, view }
}

// ------------------------------------------------------------------------------------ DT
const own = (fields) => ({ statuses: { [ROW]: fields } })
const kids = (children, statuses, extra = {}) => ({ catalogs: { [ROW]: children }, statuses, ...extra })
/** [rule, label, state, flipping]. */
const RULES = Object.freeze([
  [1, 'nothing runs, no catalog', sidebar(own({ running: false })), false],
  [2, 'the root runs (status map)', sidebar(own({ running: true })), true],
  [3, 'the root runs (sessions list only, no status entry)', sidebar({ byId: { [ROW]: true } }), true],
  [4, 'status running false wins over the list\'s true (?? keeps false)', sidebar({ statuses: { [ROW]: { running: false } }, byId: { [ROW]: true } }), false],
  [5, 'status entry without running falls back to the list\'s true', sidebar({ statuses: { [ROW]: {} }, byId: { [ROW]: true } }), true],
  [6, 'running is truthy but not true (=== true)', sidebar(own({ running: R.truthyNotTrue })), false],
  [7, 'root idle, one direct child runs (the reported bug)', sidebar(kids([A], { [ROW]: { running: false }, [A]: { running: true } })), true],
  [8, 'root idle, the child runs per the sessions list only', sidebar(kids([A], { [ROW]: { running: false } }, { byId: { [A]: true } })), true],
  [9, 'root idle, two direct children run', sidebar(kids([A, B], { [ROW]: { running: false }, [A]: { running: true }, [B]: { running: true } })), true],
  [10, 'root idle, children mixed: A idle, B runs', sidebar(kids([A, B], { [ROW]: { running: false }, [A]: { running: false }, [B]: { running: true } })), true],
  [11, 'root idle, every child idle', sidebar(kids([A, B], { [ROW]: { running: false }, [A]: { running: false }, [B]: { running: false } })), false],
  [12, 'root idle, the catalogued child is gone (no status, no summary)', sidebar(kids([A], { [ROW]: { running: false } }, { gone: [A] })), false],
  [13, 'root idle, only a grandchild runs (direct children only)', sidebar({ catalogs: { [ROW]: [A], [A]: [G] }, statuses: { [ROW]: { running: false }, [A]: { running: false }, [G]: { running: true } } }), false],
  [14, 'root idle, a session outside the catalog runs', sidebar(kids([A], { [ROW]: { running: false }, [A]: { running: false }, [X]: { running: true } })), false],
  [15, 'root idle, empty catalog', sidebar(kids([], { [ROW]: { running: false }, [A]: { running: true } })), false],
  [16, 'root idle, a projection without subagentCatalog', sidebar({ catalogs: {}, noCatalog: [ROW], statuses: { [ROW]: { running: false }, [A]: { running: true } } }), false],
  [17, 'root and child both run', sidebar(kids([A], { [ROW]: { running: true }, [A]: { running: true } })), true],
  ...[K.approval, K.planReview, K.question].flatMap((kind, i) => [
    [18 + 2 * i, `pending ${kind} while the root runs (warning dot)`, sidebar(own({ running: true, pending: kind })), false],
    [19 + 2 * i, `pending ${kind} while a child runs (warning dot)`, sidebar(kids([A], { [ROW]: { running: false, pending: kind }, [A]: { running: true } })), false],
  ]),
  [24, `pending ${K.other} while a child runs (no warning dot)`, sidebar(kids([A], { [ROW]: { running: false, pending: K.other }, [A]: { running: true } })), true],
  [25, `pending ${K.other}, nothing runs`, sidebar(own({ running: false, pending: K.other })), false],
  [26, 'finished turn not viewed, nothing runs (done)', sidebar(own({ running: false, unread: true })), false],
  [27, 'finished turn not viewed, a child runs', sidebar(kids([A], { [ROW]: { running: false, unread: true }, [A]: { running: true } })), true],
])

export function registerRunningMarksCases(sdk) {
  for (const [rule, label, state, flipping] of RULES) {
    run(sdk, 'DT rule ' + rule, `${label} → one fish in the trailing seat, ${flipping ? 'flipping (running, dshc-flip)' : 'still (idle, no dshc-flip)'}`, async (t) => {
      const { page, view } = await trailingRow(t, sdk, state)
      await assertFish(page, view, flipping, label)
    })
  }

  // ---------------------------------------------------------------------------------- ST
  run(sdk, 'ST #1', 'root + child run (flip) → root\'s turn ends, child still runs (flip: the reported bug) → child ends (still)', async (t) => {
    const both = sidebar(kids([A], { [ROW]: { running: true }, [A]: { running: true } }))
    const { page, view, h } = await trailingRow(t, sdk, both)
    await assertFish(page, view, true, 'root and child running')
    h.set(sidebar(kids([A], { [ROW]: { running: false }, [A]: { running: true } })))
    await assertFish(page, view, true, 'root ended, child running')
    h.set(sidebar(kids([A], { [ROW]: { running: false }, [A]: { running: false } })))
    await assertFish(page, view, false, 'child ended')
  })
  run(sdk, 'ST #2', 'child runs (flip) → an approval is pending (still) → it is answered, the child still runs (flip)', async (t) => {
    const busy = (pending) => sidebar(kids([A], { [ROW]: { running: false, pending }, [A]: { running: true } }))
    const { page, view, h } = await trailingRow(t, sdk, busy())
    await assertFish(page, view, true, 'child running')
    h.set(busy(K.approval))
    await assertFish(page, view, false, 'approval pending while the child runs')
    h.set(busy())
    await assertFish(page, view, true, 'approval answered')
  })
  run(sdk, 'ST #3', 'idle (still) → a subagent starts (flip) → a second starts and the first ends (flip) → both end, turn unviewed (still)', async (t) => {
    const at = (a, b, unread = false) => sidebar(kids([A, B], { [ROW]: { running: false, unread }, [A]: { running: a }, [B]: { running: b } }))
    const { page, view, h } = await trailingRow(t, sdk, sidebar(own({ running: false })))
    await assertFish(page, view, false, 'idle')
    h.set(at(true, false))
    await assertFish(page, view, true, 'A running')
    h.set(at(false, true))
    await assertFish(page, view, true, 'A ended, B running')
    h.set(at(false, false, true))
    await assertFish(page, view, false, 'both ended, unviewed')
  })

  // ---------------------------------------------------------------------------------- EP: regressions
  run(sdk, 'EP seat', 'with both hooks: the leading seat mounted (DSH\'s idle row) → one still fish there and none in the trailing seat; unmounted → one fish in the trailing seat', async (t) => {
    const { page, view, h } = await trailingRow(t, sdk, sidebar(own({ running: false })))
    const lead = await page.mount(SLOT.rowLeading, { ...sessionProps(ROW), ...h.props })
    assert.ok(await page.waitFor(() => fishIn(lead).length === EXPECT.once && fishIn(view).length === EXPECT.none), 'leading seat mounted: not one fish there and none trailing')
    assert.deepEqual(lookOf(fishIn(lead)[0]), looks(false), 'the leading fish of an idle row')
    await lead.unmount()
    await assertFish(page, view, false, 'leading seat unmounted')
  })
  run(sdk, 'EP unmanaged', 'an unmanaged session whose child runs → no fish in its trailing seat', async (t) => {
    const { page } = await world(t, sdk, { principals: [online(P.navigator)], managed: [] })
    const h = hooks(page, sidebar(kids([A], { [ROW]: { running: false }, [A]: { running: true } })))
    const view = await page.mount(SLOT.rowTrailing, { ...sessionProps(ROW), ...h.props })
    await page.waitFor(() => fishIn(view).length > EXPECT.none, WAIT.quietMs)
    assert.deepEqual(fishIn(view), [], 'an unmanaged row drew the fish')
  })
  run(sdk, 'EP motion', 'the page prefers reduced motion → a running row\'s fish still carries dshc-flip (holding it still is CSS-only)', async (t) => {
    const reduce = (sandbox) => {
      const matchMedia = (query) => ({ matches: String(query).includes(R.reducedMotion), media: String(query), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
      for (const target of [sandbox.sandbox, sandbox.window]) target.matchMedia = matchMedia
    }
    const { page, view } = await trailingRow(t, sdk, sidebar(kids([A], { [ROW]: { running: false }, [A]: { running: true } })), { prepare: reduce })
    await assertFish(page, view, true, 'reduced motion, child running')
  })
}
