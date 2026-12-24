/**
 * Sidebar status lights (owner requirements R1-R12 as the lead relayed them, 2026-12-23; background
 * docs/design/sidebar-status-lights/PLAN.md): one light per session row, replying > failed > needs an answer > unread,
 * of the row's own session only, with every true fact in the row's accessible name and tooltip. Black-box rows over
 * ./support/tree-page.mjs (the real fishball-page client in LITE's Chromium on DSH's real sidebar frame);
 * fishball-page/client.js is not read. Facts come from where the requirement says: running and unread from DSH's status
 * table, failed from the fishballReplyFailed projection in the sessions list, an answer needed from the status table's
 * pendingInteraction or from a card of the page stream's 'asks' topic. The projection itself is fishball-core's
 * session-activity.test.mjs, and on a real DSH its status-lights-system.test.mjs.
 *
 * R13 (the lead's relay, 2026-12-23): while the page's own lookup of main fails or has not answered, main's lights,
 * weight, name, cold read and card routing follow the session named by the last asks frame that named one (after a
 * DSH restart core lists main's cards but names no main, and the lookup answers with no session); the lookup wins once
 * it answers with one.
 *
 * R14-R17 (the owner's side, relayed 2026-12-23; they override R8 and R10 in part): a folded row repeats a hidden failed
 * reply and a hidden waiting question left of its unchanged spinner and count, a rail icon without an own light shows its
 * descendants' highest, and both name the child Projects concerned. The slot stays the session's own.
 *
 * The owner (2026-12-23): a session that waits on DSH's own request is not replying, though DSH says it runs
 * (SSL-WAIT-*; the combinations and priorities with a native request show it as shownOf says).
 *
 * Whatever its status, a shown Project with a session has its stored facts read once (R18, SSL-COLD-DT-02 / ST-02).
 *
 * The code review's changes (2026-12-23): the name and tooltip also say the time the row shows (SSL-TIME-*),
 * with every Project name isolated and child names quoted (SSL-BIDI-*; support/tree-page.mjs rowLabel builds them all).
 *
 * Techniques:
 * - decision tables: a rail icon's own facts x its descendants' (against staging's roll-up too); who counts as a child;
 *   the page's lookup of main x the session the asks frame names; all 16 combinations of the four facts (wide en / zh, main, rail); completionFailed x the failed
 *   projection x unread; which cards count; every routing row of a card with "no other row is lit"; which sessions get
 *   a cold projection read; what a folded parent shows of its hidden sessions; the shape of each light;
 * - state transitions: each priority pair in both arrival orders; all 20 directed changes among the five displays; the
 *   four facts cleared in all 24 orders; a failed reply over open, run, stop and recovery; cards 0-1-2-1-0; a card's
 *   questions one by one; moves, archive and restore; the asks frame before the board; replaced, refused and stale
 *   frames; remount, reload and two windows; main's lookup failing and recovering;
 * - EP: malformed projection values, malformed frames, card sources, state words in the accessible name;
 * - BVA: the lane's 12 px slot, empty and lit, main and levels 1-5; 0 / 1 / 2 cards.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { FACTS, FACT_WORDS, LIGHT, childSentence, STATUS, TREE, ago, defaultProject, forest, hexChannels, node, openTree, pid, rowLabel, sameColour, sid, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

const S = TREE.signal
const MAIN = TREE.kind.main
const OLD = 72
const BOLD = 600
/** Sizes in CSS px: the tolerance, the slot, and the least a whole mark measures (the design's square is 10). */
const PX = Object.freeze({ epsilon: 0.5, lane: 12, mark: 10 })
const LANGS = Object.freeze(['en', 'zh'])
const show = (v) => JSON.stringify(v)
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]))
const visible = async (p) => byKey(await p.rows())
/** The first true fact in priority order, as the light it shows (null: none). */
const lightOf = (facts) => LIGHT[FACTS.find((f) => facts.includes(f))] ?? null
/** All 16 subsets of the four facts. */
const COMBOS = Object.freeze(Array.from({ length: 2 ** FACTS.length }, (_x, bits) => FACTS.filter((_f, i) => bits & (1 << i))))
const sessionOf = (key) => (key === MAIN ? TREE.main : sid(key))
const rowKey = (key) => (key === MAIN ? MAIN : pid(key))

async function ready(c, p) {
  if (!p) c.skip('no Chromium on this machine')
  return p
}
const page = async (c, projects, options) => ready(c, await treePage(c, projects, options))
const noErrors = async (p) => assert.deepEqual(await p.errors(), [], 'page errors')

// ------------------------------------------------------------------------------------------------ cards
let made = 0
/** One open Fishball question card of the asks frame, over an ordinary one-question card. */
function card(overrides = {}) {
  made += 1
  return { cardId: 'fbtest-light-card-' + made, version: 'v1', state: 'open', kind: 'question', sessionId: TREE.main, askedAt: 1_766_000_000_000 + made, questions: [{ id: 'q1', question: 'FBTEST question?' }], ...overrides }
}
/** The card a session files itself: main's, or a Project's own (its session and its Project). */
const ownCard = (key, overrides = {}) => card({ ...(key === MAIN ? {} : { sessionId: sid(key), projectId: pid(key) }), ...overrides })
const TASK_SESSION = 'session-fishball-task-fbtest-lights'
/** A task's card: its own task session, and the Project the task is in now. */
const taskCard = (projectId, overrides = {}) => card({ sessionId: TASK_SESSION, taskId: 't_fbtest_lights', ...(projectId === undefined ? {} : { projectId }), ...overrides })
const notice = (id) => ({ id, question: 'FBTEST for your information', notice: true })
const question = (id, extra = {}) => ({ id, question: 'FBTEST ' + id + '?', ...extra })

// ------------------------------------------------------------------------------------------------ facts
/** How the "needs an answer" fact reaches the page: DSH's own pending interaction, or a Fishball card. */
const VIA = Object.freeze({ native: 'native', card: 'card' })
/**
 * The facts a row shows for what a feeder feeds it: DSH keeps a session's turn running while its own request waits, and
 * such a session is waiting, not replying (owner, 2026-12-23, SSL-WAIT-*). A Fishball card takes nothing away.
 */
const shownOf = (facts, via) => (via === VIA.native && facts.includes('answer') ? facts.filter((f) => f !== 'running') : facts)
/**
 * Feeds a page's facts by row key; set(patch) sends only the feeds that changed, so a case can order their arrival.
 * An empty fact list says so in every feed (a present false), which is what a session that has settled reads as.
 */
function feeder(p, via = VIA.native) {
  const facts = {}
  const sent = { status: {}, failed: {}, cards: [] }
  const cardFor = new Map()
  const changed = (now, before) => Object.fromEntries(Object.entries(now).filter(([k, v]) => show(v) !== show(before[k])))
  return {
    facts,
    /** Other members of the asks frames from now on (e.g. no manager's name). */
    frame: {},
    async set(patch) {
      Object.assign(facts, patch)
      const rows = Object.entries(facts)
      const status = Object.fromEntries(rows.map(([k, f]) => [sessionOf(k), { running: f.includes('running'), unread: f.includes('unread'), ...(via === VIA.native && f.includes('answer') ? { pending: TREE.pending.question } : {}) }]))
      const failed = Object.fromEntries(rows.map(([k, f]) => [sessionOf(k), f.includes('failed')]))
      const cards = via === VIA.card ? rows.filter(([, f]) => f.includes('answer')).map(([k]) => { if (!cardFor.has(k)) cardFor.set(k, ownCard(k)); return cardFor.get(k) }) : []
      const next = [changed(status, sent.status), changed(failed, sent.failed)]
      if (Object.keys(next[0]).length) await p.status(next[0])
      if (Object.keys(next[1]).length) await p.failed(next[1])
      if (show(cards) !== show(sent.cards)) await p.asks(cards, this.frame)
      Object.assign(sent, { status, failed, cards })
    },
  }
}

// ------------------------------------------------------------------------------------------------ expectations
/** What a wide row must show for its facts: one mark at most, the lights it repeats, the weight's fact apart, one name for all. */
function expectedRow(facts, label, repeated = []) {
  const light = lightOf(facts)
  return { signal: light, dot: light, marks: light ? 1 : 0, laneHidden: 'true', svg: light === S.error, repeated: repeated.map((r) => ({ light: r, dot: r, svg: r === S.error })), unread: facts.includes('unread'), label, tip: label, title: null, doubled: [], waiting: null }
}
const seenRow = (r) => r && {
  signal: r.signal, dot: r.lane?.dot ?? null, marks: r.lane?.marks ?? null, laneHidden: r.lane?.hidden ?? null, svg: r.signal === S.error && Boolean(r.lane?.svg), repeated: r.heldLights.map((l) => ({ ...l, svg: l.light === S.error && l.svg })),
  unread: r.unread, label: r.label, tip: r.tip, title: r.title, doubled: r.doubled, waiting: r.waiting,
}
/** A rail icon: its corner badge and its seat's hook are its own light, else its children's highest; its signal is its own; no text. */
const expectedIcon = (facts, label, kids = []) => { const badge = lightOf(facts) ?? lightOf(kids); return { signal: lightOf(facts), badge, badges: badge ? 1 : 0, seat: badge, label, tip: label, title: null, text: '' } }
const seenIcon = (r) => r && { signal: r.signal, badge: r.badge, badges: r.badges, seat: r.seatBadge, label: r.label, tip: r.tip, title: r.title, text: r.text }
const pathOf = (key, lang = 'en') => (key === MAIN ? TREE.copy[lang].main : 'Project ' + key)
/** The facts a folded row repeats for its hidden sessions. */
const REPEATED = Object.freeze(['failed', 'answer'])
const childName = (key) => 'Project ' + key
/** `facts` {row key: facts} of child Projects in board order -> {fact: [their names]}. */
const kidsOf = (facts, wanted = FACTS) => Object.fromEntries(wanted.map((f) => [f, Object.keys(facts).filter((k) => facts[k].includes(f)).map(childName)]))
/** The time a row shows (also when a narrow list hides it), or null; its text is SSL-TIME's and the time cases' own. */
const timeIn = (row) => row?.time?.text ?? null
/**
 * Each row of rowFacts (row key -> facts; an own path in paths) shows exactly its facts; `kids` {row key: {hidden
 * child's key: facts}} what a folded row hides, `held` {row key: {count, running}} its trailing summary.
 */
async function assertRows(p, rowFacts, what, { lang = 'en', paths = {}, held = {}, kids = {} } = {}) {
  const rows = await visible(p)
  const keys = Object.keys(rowFacts)
  const hidden = (k) => kidsOf(kids[k] ?? {}, REPEATED)
  const label = (k) => rowLabel(paths[k] ?? pathOf(k, lang), { time: timeIn(rows[rowKey(k)]), facts: rowFacts[k], kids: hidden(k), held: held[k] }, lang)
  assert.deepEqual(keys.map((k) => [k, seenRow(rows[rowKey(k)])]), keys.map((k) => [k, expectedRow(rowFacts[k], label(k), REPEATED.filter((f) => hidden(k)[f].length).map((f) => LIGHT[f]))]), what)
  return rows
}
/** The lit rows (visible), as [row key, light], main first, then in key order. */
async function lit(p, field = 'signal') {
  return (await p.rows()).filter((r) => r[field] !== null || (r.lane?.marks ?? 0) > 0).map((r) => [r.key, r[field]]).sort((a, b) => (a[0] === MAIN ? -1 : b[0] === MAIN ? 1 : a[0].localeCompare(b[0])))
}

// ------------------------------------------------------------------------------------------------ 1. combinations
for (const [lang, via] of [['en', VIA.native], ['zh', VIA.card]]) {
  caseTest('SSL-COMBO-DT-01', lang + ' ' + via, '(' + lang + ', the answer needed ' + (via === VIA.card ? 'by a Fishball card' : 'by DSH') + ') all 16 combinations of replying, failed, needs an answer, unread: the lane (aria-hidden) holds one mark, the first true fact, or none; the row carries the same value; unread alone decides data-fishball-session-unread and the bold name; the aria-label, equal to the tooltip, is the path and every true fact in priority order; no title, no hidden duplicate text; the time stays' + (via === VIA.native ? '; with DSH\u2019s own request open the session is not replying, whatever DSH says of its turn (changed 2026-12-23, the owner: it was)' : ''), async (c) => {
    const keyOf = (i) => 'c' + String(i).padStart(2, '0')
    const ps = forest(COMBOS.map((_f, i) => node(keyOf(i))))
    const p = await page(c, ps, { lang, activity: Object.fromEntries(ps.map((r) => [r.projectSessionId, ago(OLD)])) })
    if (!p) return
    const time = (await p.row(pid(keyOf(0)))).time
    assert.ok(time?.text, 'precondition: a time')
    const rowFacts = Object.fromEntries(COMBOS.map((facts, i) => [keyOf(i), facts]))
    await feeder(p, via).set(rowFacts)
    const rows = await assertRows(p, Object.fromEntries(Object.entries(rowFacts).map(([k, f]) => [k, shownOf(f, via)])), 'rows', { lang })
    assert.deepEqual(COMBOS.map((_f, i) => rows[pid(keyOf(i))].nameWeight >= BOLD), COMBOS.map((f) => f.includes('unread')), 'bold follows unread alone')
    for (const i of COMBOS.keys()) assert.deepEqual(rows[pid(keyOf(i))].time, time, show(COMBOS[i]) + ' keeps its time')
    assert.deepEqual(seenRow(rows[MAIN]), expectedRow([], TREE.copy[lang].main), 'main, with no fact of its own, stays dark')
    await noErrors(p)
  })
}

caseTest('SSL-COMBO-DT-02', 'main', 'the main row over all 16 combinations of its own session\u2019s facts (cards filed by main): the same light, hook, label and tooltip rules as a Project row; no Project row is lit', async (c) => {
  const p = await page(c, forest([node('a')]))
  if (!p) return
  const feed = feeder(p, VIA.card)
  for (const facts of COMBOS) {
    await feed.set({ [MAIN]: facts })
    await assertRows(p, { [MAIN]: facts, a: [] }, show(facts))
  }
  await noErrors(p)
})

for (const [lang, via] of [['en', VIA.card], ['zh', VIA.native]]) {
  caseTest('SSL-COMBO-DT-03', 'rail ' + lang, '(' + lang + ') rail: over all 16 combinations each icon (main and first-level Projects) carries in its corner one badge, the same light by the same priority, or none, and the same aria-label and tooltip; no text and no title' + (via === VIA.native ? '; with DSH\u2019s own request open the session is not replying (changed 2026-12-23, the owner: it was)' : ''), async (c) => {
    const keyOf = (i) => 'c' + String(i).padStart(2, '0')
    const p = await page(c, forest(COMBOS.map((_f, i) => node(keyOf(i)))), { lang, collapsed: true })
    if (!p) return
    const feed = feeder(p, via)
    const rowFacts = Object.fromEntries(COMBOS.map((facts, i) => [keyOf(i), facts]))
    await feed.set(rowFacts)
    let rows = await visible(p)
    assert.equal((await p.describe()).view, TREE.view.rail, 'precondition: the rail')
    assert.deepEqual(Object.keys(rowFacts).map((k) => [k, seenIcon(rows[pid(k)])]), Object.entries(rowFacts).map(([k, f]) => [k, expectedIcon(shownOf(f, via), rowLabel(pathOf(k), { facts: shownOf(f, via) }, lang))]))
    for (const facts of COMBOS) {
      await feed.set({ [MAIN]: facts })
      rows = await visible(p)
      assert.deepEqual(seenIcon(rows[MAIN]), expectedIcon(shownOf(facts, via), rowLabel(TREE.copy[lang].main, { facts: shownOf(facts, via) }, lang)), 'main ' + show(facts))
    }
    await noErrors(p)
  })
}

// ------------------------------------------------------------------------------------------------ 2. priority and change
/** Every ordered pair of two different facts: which arrives first, which second. */
const PAIRS = Object.freeze(FACTS.flatMap((first) => FACTS.filter((f) => f !== first).map((second) => [first, second])))
for (const via of Object.values(VIA)) {
  caseTest('SSL-PRIO-ST-01', via, '(answer ' + via + ') each of the six priority pairs in both arrival orders: the first fact shows its light; when the second arrives the higher one shows; when the higher one clears the lower one shows again' + (via === VIA.native ? '; a native request on a running session replaces the spinner in either order (changed 2026-12-23, the owner: the spinner was the higher one)' : ''), async (c) => {
    const keyOf = ([a, b]) => a + b
    const p = await page(c, forest(PAIRS.map((pair) => node(keyOf(pair)))))
    if (!p) return
    const feed = feeder(p, via)
    const stage = async (what, factsOf) => {
      const rowFacts = Object.fromEntries(PAIRS.map((pair) => [keyOf(pair), factsOf(pair)]))
      await feed.set(rowFacts)
      await assertRows(p, Object.fromEntries(Object.entries(rowFacts).map(([k, f]) => [k, shownOf(f, via)])), what)
    }
    await stage('the first fact', ([first]) => [first])
    await stage('both facts', (pair) => pair)
    await stage('the higher one cleared', (pair) => pair.filter((f) => f !== FACTS.find((x) => pair.includes(x))))
    await noErrors(p)
  })
}

/** The five displays, and a walk that takes all 20 directed changes among them (moving on to the next start repeats one). */
const DISPLAYS = Object.freeze([[], ...FACTS.map((f) => [f])])
const WALK = Object.freeze([0, ...DISPLAYS.keys()].flatMap((i, at) => (at === 0 ? [DISPLAYS[0]] : [...DISPLAYS.slice(i + 1).flatMap((to) => [to, DISPLAYS[i]]), ...(DISPLAYS[i + 1] ? [DISPLAYS[i + 1]] : [])])))
/** The walk's changes without repeats. */
const CHANGES = new Set(WALK.slice(1).map((to, i) => show([WALK[i], to])))
caseTest('SSL-CHANGE-ST-01', '20 changes', 'a row and main, side by side, over all 20 directed changes among nothing, spinner, red, yellow and green: each shows exactly the new display, main one change behind', async (c) => {
  assert.equal(CHANGES.size, DISPLAYS.length * (DISPLAYS.length - 1), 'harness: the walk takes every directed change')
  const p = await page(c, forest([node('a')]))
  if (!p) return
  const feed = feeder(p, VIA.card)
  let before = []
  for (const facts of WALK) {
    await feed.set({ a: facts, [MAIN]: before })
    await assertRows(p, { a: facts, [MAIN]: before }, show(before) + ' -> ' + show(facts))
    before = facts
  }
  await noErrors(p)
})

const permutations = (list) => (list.length <= 1 ? [list] : list.flatMap((x) => permutations(list.filter((y) => y !== x)).map((rest) => [x, ...rest])))
caseTest('SSL-CHANGE-ST-02', 'cleared one by one', 'four facts at once, then cleared one by one in each of the 24 orders: the light is always the first one left; a masked fact clearing changes only the label; spinner -> red -> yellow -> green -> nothing is one of them', async (c) => {
  const orders = permutations(FACTS)
  const keyOf = (order) => order.map((f) => f[0]).join('')
  const p = await page(c, forest(orders.map((o) => node(keyOf(o)))))
  if (!p) return
  const feed = feeder(p, VIA.card)
  for (let cleared = 0; cleared <= FACTS.length; cleared += 1) {
    const rowFacts = Object.fromEntries(orders.map((o) => [keyOf(o), FACTS.filter((f) => !o.slice(0, cleared).includes(f))]))
    await feed.set(rowFacts)
    await assertRows(p, rowFacts, cleared + ' cleared')
  }
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ 3. red
/** completionFailed (DSH's status) x unread x the projection -> the light and the facts of the name. */
const FAILED_ROWS = Object.freeze([
  ['cfunread', { unread: true, failed: true }, undefined, ['unread']],
  ['cfunreadfalse', { unread: true, failed: true }, false, ['unread']],
  ['cfread', { failed: true }, undefined, []],
  ['read', {}, true, ['failed']],
  ['unread', { unread: true }, true, ['failed', 'unread']],
  ['both', { unread: true, failed: true }, true, ['failed', 'unread']],
  ['nostatus', null, true, ['failed']],
  ...[['string', 'true'], ['one', 1], ['null', null], ['object', {}], ['list', [true]], ['false', false], ['absent', undefined]].map(([k, v]) => ['v' + k, {}, v, []]),
])
caseTest('SSL-FAIL-DT-01', 'whose failure', 'the red light is the session\u2019s fishballReplyFailed projection, strictly true, also when nothing is unread; DSH\u2019s completionFailed decides nothing (an unread failure without the projection is an ordinary unread); absent, false and malformed values are not failed', async (c) => {
  const p = await page(c, forest(FAILED_ROWS.map(([k]) => node(k))), {
    status: Object.fromEntries(FAILED_ROWS.filter(([, st]) => st).map(([k, st]) => [sid(k), st])),
    failed: Object.fromEntries(FAILED_ROWS.map(([k, , v]) => [sid(k), v])),
  })
  if (!p) return
  await assertRows(p, Object.fromEntries(FAILED_ROWS.map(([k, , , facts]) => [k, facts])), 'rows')
  await noErrors(p)
})

caseTest('SSL-FAIL-ST-01', 'open, retry, stop, recover', 'a failed reply shows in the open session and stays when it is read; replying masks it; a stop reveals it again (red until the next successful reply clears it); the weight never follows it', async (c) => {
  const p = await page(c, forest([node('a'), node('b')]))
  if (!p) return
  const feed = feeder(p)
  await p.click(pid('a'))
  assert.equal(await p.current(), sid('a'), 'precondition: a is open')
  for (const [what, facts] of [
    ['failed while open', ['failed']], ['away and unread', ['failed', 'unread']], ['read', ['failed']], ['retrying', ['running', 'failed']],
    ['stopped', ['failed']], ['retrying again', ['running', 'failed']], ['succeeded', []],
  ]) {
    await feed.set({ a: facts })
    const rows = await assertRows(p, { a: facts, b: [], [MAIN]: [] }, what)
    assert.equal(rows[pid('a')].current, 'true', what + ': still the open row')
  }
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ 4. cold sessions
const { activityKey: AT, failedKey: FAILED } = TREE
/** What the sessions list already holds of a session -> whether the page asks DSH once for the rest. */
const COLD_ROWS = Object.freeze([
  ['noentry', undefined, true],
  ['idleempty', { values: {} }, true],
  ['nostate', { values: {}, state: null }, true],
  ['nostatetime', { values: { [AT]: 5 }, state: null }, true],
  ['idletime', { values: { [AT]: 5 } }, true],
  ['idlenulltime', { values: { [AT]: null } }, true],
  ['idlefalse', { values: { [FAILED]: false } }, true],
  ['idletrue', { values: { [FAILED]: true } }, true],
  ['bothfalse', { values: { [AT]: 5, [FAILED]: false } }, false],
  ['bothtrue', { values: { [AT]: 5, [FAILED]: true } }, false],
  ['bothnull', { values: { [AT]: null, [FAILED]: false } }, false],
  ['loading', { values: {}, state: TREE.load.loading }, false],
  ['ready', { values: { [AT]: 5 }, state: TREE.load.ready }, false],
  ['readyempty', { values: {}, state: TREE.load.ready }, false],
  ['error', { values: {}, state: TREE.load.error }, false],
  ['migration', { values: { [FAILED]: false }, state: TREE.load.migration }, false],
])
caseTest('SSL-COLD-DT-01', 'which sessions are read', 'the page calls ctx.sessions.refreshProjections once for a session whose read has not started (no entry, no state, idle) and that lacks either fishballLastMessageAt or fishballReplyFailed; a present null time or false failure is known; a read that runs, is ready, failed or needs a migration is not asked again; later updates ask nothing more', async (c) => {
  const p = await page(c, forest(COLD_ROWS.map(([k]) => node(k))), { projections: Object.fromEntries(COLD_ROWS.filter(([, entry]) => entry).map(([k, entry]) => [sid(k), entry])) })
  if (!p) return
  const expected = [...COLD_ROWS.map(([k, , asked]) => [k, asked ? 1 : 0]), [MAIN, 1]]
  const counts = async () => { const seen = await p.refreshes(); return expected.map(([k]) => [k, seen.filter((id) => id === sessionOf(k)).length]) }
  assert.deepEqual(await counts(), expected, 'reads asked')
  await p.status({ [sid('noentry')]: STATUS.running })
  await p.deliver(forest(COLD_ROWS.map(([k]) => node(k, { icon: 'flag' }))))
  await p.activity({ [sid('bothfalse')]: ago(1) })
  await p.toggleSidebar()
  assert.deepEqual(await counts(), expected, 'reads asked after updates and a remount')
  await noErrors(p)
})

caseTest('SSL-COLD-ST-01', 'what the reads find', 'cold sessions light up from their one read: a failed reply below a folded parent is read while hidden, shows on the parent (changed for R14, 2026-12-23: it showed nowhere) and on its own row when unfolded; a read that ends in an error or needs a migration is asked once, and shows what it returned', async (c) => {
  const p = await page(c, forest([node('par', {}, [node('kid')]), node('hot'), node('err'), node('mig')]), {
    activity: { [sid('par')]: ago(OLD) },
    stored: {
      [sid('kid')]: { values: { [AT]: ago(OLD), [FAILED]: true } }, [sid('hot')]: { values: { [AT]: null, [FAILED]: true } },
      [sid('err')]: { state: TREE.load.error }, [sid('mig')]: { values: { [FAILED]: true }, state: TREE.load.migration },
    },
  })
  if (!p) return
  assert.equal((await p.row(pid('par'))).expanded, 'false', 'precondition: par is folded')
  await assertRows(p, { par: [], hot: ['failed'], err: [], mig: ['failed'] }, 'after the reads', { kids: { par: { kid: ['failed'] } } })
  await p.click(pid('par'), 'twistie')
  await assertRows(p, { par: [], kid: ['failed'] }, 'unfolded', { paths: { kid: 'Project par/Project kid' } })
  const seen = await p.refreshes()
  for (const k of ['par', 'kid', 'hot', 'err', 'mig']) assert.equal(seen.filter((id) => id === sid(k)).length, 1, k + ' was asked once')
  await noErrors(p)
})

const { active: ACTIVE, starting: STARTING, failed: START_FAILED } = TREE.projectStatus
/**
 * Each kind of Project below a folded parent -> whether the page reads its session's stored facts (R18), with what that
 * read finds. DSH's session list brings each session's saved values; LISTED says which rows it already has some for.
 */
const READ_ROWS = Object.freeze([
  ['active', { projectSessionStatus: ACTIVE }, true], ['starting', { projectSessionStatus: STARTING }, true], ['startfailed', { projectSessionStatus: START_FAILED }, true],
  ['enderror', { projectSessionStatus: START_FAILED }, true, { state: TREE.load.error }], ['endmigration', { projectSessionStatus: START_FAILED }, true, { state: TREE.load.migration }],
  ['carried', { projectSessionStatus: START_FAILED }, false],
  ['unknown', { projectSessionStatus: 'stopped' }, false], ['nostatus', { projectSessionStatus: null }, false], ['archived', { archived: true }, false],
  ['archivedfailed', { archived: true, projectSessionStatus: START_FAILED }, false], ['belowarchived', { projectSessionStatus: START_FAILED }, true, undefined, 'archivedabove'],
])
/** Saved values without fishballReplyFailed (saved before that projection existed), and with both; the other rows have no entry. */
const LISTED = Object.freeze({ active: { values: { [AT]: 5 } }, starting: { values: { [AT]: 5 } }, startfailed: { values: { [AT]: 5 } }, carried: { values: { [AT]: 5, [FAILED]: true } } })
caseTest('SSL-COLD-DT-02', 'which Projects are read', 'every shown Project whose session\u2019s saved values in DSH\u2019s list lack fishballReplyFailed (an idle entry without the key, or no entry) is read exactly once, whatever its status (active, starting, start-failed), hidden below a folded parent too; one whose saved values already have it is not read and shows it; one below an archived Project too (changed by the owner, 2026-12-24: it is shown); not read either: one of another status or none, archived, or without a session id; no later list, status, cards or board change and no remount asks again, whether the read ended ready, in an error or needing a migration', async (c) => {
  const under = Object.groupBy(READ_ROWS, ([, , , , above]) => above ?? 'par')
  const nodes = (rows) => rows.map(([k, fields]) => node(k, fields))
  const ps = forest([node('par', {}, [...nodes(under.par), node('nosession', { projectSessionId: null }), node('blank', { projectSessionId: '  ', projectSessionStatus: START_FAILED }), node('archivedabove', { archived: true }, nodes(under.archivedabove))]), node('top', { projectSessionStatus: START_FAILED })])
  const p = await page(c, ps, { projections: Object.fromEntries(Object.entries(LISTED).map(([k, entry]) => [sid(k), entry])), stored: Object.fromEntries(READ_ROWS.filter(([, , , found]) => found).map(([k, , , found]) => [sid(k), found])) })
  if (!p) return
  const expected = [TREE.main, sid('par'), sid('top'), ...READ_ROWS.filter(([, , read]) => read).map(([k]) => sid(k))].sort()
  const reads = async () => (await p.refreshes()).sort()
  assert.equal((await p.row(pid('par'))).expanded, 'false', 'precondition: the parent is folded')
  assert.deepEqual(await reads(), expected, 'one read each')
  await assertRows(p, { par: [] }, 'the saved failure', { kids: { par: { carried: ['failed'] } } })
  await p.status(Object.fromEntries(['startfailed', 'enderror', 'active'].map((k) => [sid(k), STATUS.unread])))
  await p.running({ [sid('starting')]: true })
  await p.activity({ [sid('active')]: ago(1) })
  await p.asks([ownCard('active'), taskCard(pid('startfailed'))])
  await p.deliver(ps.map((r) => ({ ...r, icon: 'flag' })))
  await p.toggleSidebar()
  await p.toggleSidebar()
  assert.deepEqual(await reads(), expected, 'nothing read again')
  await noErrors(p)
})

caseTest('SSL-COLD-ST-02', 'a failure the list does not carry', 'a start-failed Project\u2019s failed reply that only its log knows (its saved values in the list have a time but no fishballReplyFailed, as when it failed before that projection existed) lights its folded parent\u2019s red mark and its parent\u2019s rail icon, and their names, once the one read answers; its own row says so without a light, and its cards are main\u2019s', async (c) => {
  const ps = forest([node('par', {}, [node('kid', { projectSessionStatus: START_FAILED })])])
  const p = await page(c, ps, { projections: { [sid('kid')]: { values: { [AT]: 5 } } }, stored: { [sid('kid')]: { values: { [AT]: 5, [FAILED]: true } } } })
  if (!p) return
  const kids = { kid: ['failed'] }
  await assertRows(p, { par: [], [MAIN]: [] }, 'the read answered', { kids: { par: kids } })
  await p.toggleSidebar()
  assert.deepEqual(seenIcon(await p.row(pid('par'))), expectedIcon([], rowLabel(pathOf('par'), { kids: kidsOf(kids) }), ['failed']), 'the rail icon')
  await p.toggleSidebar()
  await p.asks([taskCard(pid('kid'))])
  await assertRows(p, { par: [], [MAIN]: ['answer'] }, 'its card', { kids: { par: kids } })
  await unfold(p, 'par')
  const kid = await p.row(pid('kid'))
  assert.deepEqual([kid.signal, kid.lane, kid.state], [null, null, START_FAILED], 'its own row')
  assert.equal((await p.refreshes()).filter((id) => id === sid('kid')).length, 1, 'read once')
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ 5. yellow
/** One card of a Project's own session -> whether it needs an answer. */
const CARD_ROWS = Object.freeze([
  ['question', {}, true],
  ['options', { questions: [question('q', { options: [{ label: 'A' }, { label: 'B' }] })] }, true],
  ['skippable', { questions: [question('q', { skippable: true })] }, true],
  ['approval', { source: 'fbtest-approvals', requiresAnswer: true, questions: [question('q', { options: [{ label: 'Approve' }, { label: 'Reject' }], choiceRequired: true })] }, true],
  ['review', { source: 'fishball-taskboard:review', requiresAnswer: true }, true],
  ['feedback', { source: 'fishball-taskboard:feedback', requiresAnswer: true }, true],
  ['twoquestions', { questions: [question('q1'), question('q2')] }, true],
  ['noticefirst', { questions: [notice('n'), question('q')] }, true],
  ['noticelast', { questions: [question('q'), notice('n')] }, true],
  ['noticefalse', { questions: [question('q', { notice: false })] }, true],
  ['noticeonly', { questions: [notice('n')] }, false],
  ['twonotices', { questions: [notice('n1'), notice('n2')] }, false],
  ['noquestions', { questions: [] }, false],
  ['closed', { state: 'closed' }, false],
  ['answered', { state: 'answered' }, false],
  ['otherkind', { kind: 'notice' }, false],
])
caseTest('SSL-CARD-DT-01', 'which cards count', 'a card needs an answer when it is open, a question card and lists at least one question that is not a notice, whatever its source (question, options, skippable, approval, step review, feedback); notices alone, no question left, another state or kind do not count', async (c) => {
  const p = await page(c, forest(CARD_ROWS.map(([k]) => node(k))), { cards: CARD_ROWS.map(([k, overrides]) => ownCard(k, overrides)) })
  if (!p) return
  await assertRows(p, { ...Object.fromEntries(CARD_ROWS.map(([k, , counts]) => [k, counts ? ['answer'] : []])), [MAIN]: [] }, 'rows')
  await noErrors(p)
})

caseTest('SSL-CARD-EP-01', 'rows are not cards', 'the frame\u2019s information rows and Project names light nothing, alone or beside a card', async (c) => {
  const p = await page(c, forest([node('a'), node('b')]))
  if (!p) return
  const extra = {
    rows: [{ id: 'r1', source: 'fbtest-amenity', title: 'FBTEST row', sessionId: sid('a'), projectId: pid('a'), state: 'open', kind: 'question', questions: [question('q')] }, { id: 'r2', source: 'fbtest-amenity', title: 'FBTEST main row', sessionId: TREE.main }],
    projects: { [pid('a')]: { name: 'Project a' } },
  }
  await p.asks([], extra)
  assert.deepEqual(await lit(p), [], 'rows alone')
  await p.asks([ownCard('b')], extra)
  assert.deepEqual(await lit(p), [[pid('b'), S.warning]], 'beside a card')
})

caseTest('SSL-CARD-ST-01', '0-1-2-1-0', 'cards of one session: none -> one -> two -> one -> none lights it with exactly one mark and one word while any is left; DSH\u2019s own waiting on the same session joins them without a second mark and holds the light until both are gone', async (c) => {
  const p = await page(c, forest([node('a'), node('b')]))
  if (!p) return
  const [one, two] = [ownCard('a'), taskCard(pid('a'))]
  for (const [what, cards, facts] of [['none', [], []], ['one', [one], ['answer']], ['two', [one, two], ['answer']], ['one left', [two], ['answer']], ['none left', [], []]]) {
    await p.asks(cards)
    await assertRows(p, { a: facts, b: [], [MAIN]: [] }, what)
  }
  await p.asks([one])
  for (const kind of Object.values(TREE.pending)) {
    await p.status({ [sid('a')]: STATUS.waiting(kind) })
    await assertRows(p, { a: ['answer'], b: [] }, 'card and ' + kind)
  }
  await p.asks([])
  await assertRows(p, { a: ['answer'] }, 'DSH still waits')
  await p.status({ [sid('a')]: STATUS.idle })
  await assertRows(p, { a: [] }, 'both gone')
  await noErrors(p)
})

caseTest('SSL-CARD-ST-02', 'questions of one card', 'a card with a notice and two questions keeps its session lit until its last question is answered or withdrawn (the frame no longer lists it); the notice left alone lights nothing; a returned question lights it again', async (c) => {
  const p = await page(c, forest([node('a')]))
  if (!p) return
  const id = { cardId: 'fbtest-light-mixed' }
  for (const [what, questions, facts] of [
    ['notice and two questions', [notice('n'), question('q1'), question('q2')], ['answer']], ['one answered', [notice('n'), question('q2')], ['answer']],
    ['both gone', [notice('n')], []], ['one returned', [notice('n'), question('q1')], ['answer']],
  ]) {
    await p.asks([ownCard('a', { ...id, questions })])
    await assertRows(p, { a: facts, [MAIN]: [] }, what)
  }
  await p.asks([])
  await assertRows(p, { a: [], [MAIN]: [] }, 'the card closed')
})

// ------------------------------------------------------------------------------------------------ 5b. DSH's own request is no reply
/** What DSH says of one session as its turn asks the owner and goes on -> the facts it shows. */
const WAITING_TURN = (kind) => [
  ['replying', { running: true }, ['running']], ['asks', { running: true, pending: kind }, ['answer']], ['answered, replying again', { running: true }, ['running']],
  ['asks again, an older reply unread', { running: true, pending: kind, unread: true }, ['answer', 'unread']], ['answered', { running: true, unread: true }, ['running', 'unread']],
  ['done', { unread: true }, ['unread']], ['read', {}, []],
]
for (const [place, collapsed] of [['wide', false], ['rail', true], ['folded', false]]) {
  caseTest('SSL-WAIT-ST-01', place, ({ wide: 'main and a Project row', rail: 'main\u2019s and a Project\u2019s icon, and an icon with the session below it', folded: 'a folded parent of the session' })[place] + ': while DSH\u2019s own request (question, approval, plan-review) is open the session needs an answer and is not replying, though DSH says it runs: yellow, no spinner, not said to reply' + (place === 'folded' ? ', the existing count kept, no trailing spinner and no running sentence unless another hidden session really replies' : '') + '; answered it replies again, then it is done; after a failed reply red comes first and the name says both', async (c) => {
    const ps = forest([node('a'), node('p', {}, [node('k'), node('j')])])
    const p = await page(c, ps, { collapsed, activity: quiet(ps) })
    if (!p) return
    const sessions = [TREE.main, sid('a'), sid('k')]
    const says = async (what, facts, other = []) => {
      const kids = { k: facts, j: other }
      if (collapsed) {
        const rows = await visible(p)
        assert.deepEqual([MAIN, 'a'].map((k) => seenIcon(rows[rowKey(k)])), [MAIN, 'a'].map((k) => expectedIcon(facts, rowLabel(pathOf(k), { facts }))), what)
        assert.deepEqual(seenIcon(rows[pid('p')]), expectedIcon([], rowLabel(pathOf('p'), { kids: kidsOf(kids) }), [...facts, ...other]), what + ', below')
        return
      }
      if (place === 'folded') await fold(p, 'p')
      const asks = facts.includes('answer') || facts.includes('unread')
      const held = { count: asks ? '1' : undefined, running: facts.includes('running') || other.includes('running') }
      const rows = await assertRows(p, { [MAIN]: facts, a: facts, ...(place === 'folded' ? { p: [] } : {}) }, what, place === 'folded' ? { kids: { p: kids }, held: { p: held } } : {})
      if (place !== 'folded') return
      const h = rows[pid('p')].held
      assert.deepEqual([h?.running ?? false, h?.count ?? null], [held.running, held.count ?? null], what + ': the trailing spinner and count')
    }
    for (const kind of Object.values(TREE.pending)) {
      for (const [what, status, facts] of WAITING_TURN(kind)) {
        await p.status(Object.fromEntries(sessions.map((id) => [id, status])))
        await says(kind + ', ' + what, facts)
      }
      await p.failed(Object.fromEntries(sessions.map((id) => [id, true])))
      await p.status({ ...Object.fromEntries(sessions.map((id) => [id, { running: true, pending: kind }])), [sid('j')]: STATUS.running })
      await says(kind + ', after a failure, another really replying', ['failed', 'answer'], ['running'])
      await p.failed(Object.fromEntries(sessions.map((id) => [id, false])))
      await p.status({ ...Object.fromEntries(sessions.map((id) => [id, STATUS.idle])), [sid('j')]: STATUS.idle })
    }
    await noErrors(p)
  })
}

caseTest('SSL-WAIT-DT-01', 'what still replies', 'a running session keeps its spinner with a pending interaction of another kind, and with a Fishball card (which ranks below it); a request ends the reply also when the running state comes from the sessions list; with both a request and a card it waits', async (c) => {
  const rows = [
    ['other', { running: true, pending: 'permission' }, false, false, ['running']], ['card', { running: true }, false, true, ['running', 'answer']],
    ['listed', { running: 'unknown', pending: TREE.pending.approval }, true, false, ['answer']], ['listedonly', STATUS.unknown, true, false, ['running']],
    ['both', { running: true, pending: TREE.pending.question }, false, true, ['answer']], ['othercard', { running: true, pending: 'permission' }, false, true, ['running', 'answer']],
  ]
  const p = await page(c, forest(rows.map(([k]) => node(k))), {
    status: Object.fromEntries(rows.map(([k, status]) => [sid(k), status])), running: Object.fromEntries(rows.map(([k, , listed]) => [sid(k), listed])),
    cards: rows.filter(([, , , asked]) => asked).map(([k]) => ownCard(k)),
  })
  if (!p) return
  await assertRows(p, Object.fromEntries(rows.map(([k, , , , facts]) => [k, facts])), 'rows')
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ 6. whose light
/** par > kid > deep, beside: sib; the archived arch > archkid; start / fail (no session yet); grp (no session) > grpkid.
 *  archkid hangs from the first level: its parent is archived. */
const ROUTE_TREE = Object.freeze([defaultProject(), ...forest([
  node('par', {}, [node('kid', {}, [node('deep')])]), node('sib'), node('arch', { archived: true }, [node('archkid')]),
  node('start', { projectSessionStatus: TREE.projectStatus.starting }), node('fail', { projectSessionStatus: TREE.projectStatus.failed }),
  node('grp', { projectSessionId: null }, [node('grpkid')]), node('blank', { projectSessionId: '  ' }), node('stopped', { projectSessionStatus: 'stopped' }),
])])
const routePage = (c, options = {}) => page(c, ROUTE_TREE, { ...options, activity: { [sid('deep')]: ago(1), [sid('grpkid')]: ago(1) } })
/** One card alone -> the one row it lights. */
const ROUTES = Object.freeze([
  ['main\u2019s card', ownCard(MAIN), MAIN],
  ['a Project\u2019s own card', ownCard('kid'), 'kid'],
  ['a Project\u2019s own card, first level', ownCard('par'), 'par'],
  ['a Project\u2019s own card, third level', ownCard('deep'), 'deep'],
  ['a task\u2019s card', taskCard(pid('kid')), 'kid'],
  ['a task\u2019s card, first level', taskCard(pid('sib')), 'sib'],
  ['a task\u2019s review', taskCard(pid('par'), { source: 'fishball-taskboard:review', requiresAnswer: true }), 'par'],
  ['a task below a Project without a session', taskCard(pid('grpkid')), 'grpkid'],
  ['a task of the default Project', taskCard(TREE.defaultProject), MAIN],
  ['a task without a Project', taskCard(undefined), MAIN],
  ['a task of a null Project', taskCard(null), MAIN],
  ['a task of an unknown Project', taskCard(pid('nowhere')), MAIN],
  ['a task of an archived Project', taskCard(pid('arch')), MAIN],
  ['a task of a Project below an archived one', taskCard(pid('archkid')), 'archkid'],
  ['a task of a starting Project', taskCard(pid('start')), MAIN],
  ['a task of a Project that failed to start', taskCard(pid('fail')), MAIN],
  ['a task of a Project without a session', taskCard(pid('grp')), MAIN],
  ['a task of a Project with a blank session', taskCard(pid('blank')), MAIN],
  ['a task of a Project in another status', taskCard(pid('stopped')), MAIN],
  ['an archived Project\u2019s own card', ownCard('arch'), MAIN],
  ['the own card of a Project below an archived one', ownCard('archkid'), 'archkid'],
  ['a starting Project\u2019s own card', ownCard('start'), MAIN],
  ['the own card of a Project\u2019s earlier session', ownCard('kid', { sessionId: 'session-fbtest-earlier' }), MAIN],
])
/** The first-level Project above a target of ROUTES (main: itself). */
const rootOf = (key) => ({ kid: 'par', deep: 'par', grpkid: 'grp' })[key] ?? key
for (const [label, collapsed] of [['wide', false], ['rail', true]]) {
  caseTest('SSL-ROUTE-DT-01', label, label + ': each card lights exactly one session and no other row, parent, ancestor or viewer: main\u2019s card main; a Project\u2019s own card that Project; a task\u2019s card its Project now; everything without a Project session shown main' + (collapsed ? ' (a deeper Project has no icon: its first-level one shows the light for it, changed for R15, 2026-12-23: nothing did)' : ''), async (c) => {
    const p = await routePage(c, { collapsed })
    if (!p) return
    const seen = []
    const expected = []
    for (const [what, one, target] of ROUTES) {
      await p.asks([one])
      seen.push([what, await lit(p, collapsed ? 'badge' : 'signal')])
      expected.push([what, [[rowKey(collapsed ? rootOf(target) : target), S.warning]]])
    }
    assert.deepEqual(seen, expected)
    await noErrors(p)
  })
}

caseTest('SSL-ROUTE-DT-02', 'together', 'all those cards in one frame light the union of their sessions, each once (main with one mark for its many cards), and nothing else; an empty frame clears them all', async (c) => {
  const p = await routePage(c)
  if (!p) return
  await p.asks(ROUTES.map(([, one]) => one))
  const targets = [...new Set(ROUTES.map(([, , target]) => rowKey(target)))].filter((k) => k !== MAIN).sort((a, b) => a.localeCompare(b))
  assert.deepEqual(await lit(p), [MAIN, ...targets].map((k) => [k, S.warning]))
  assert.equal((await p.row(MAIN)).lane.marks, 1, 'one mark on main')
  assert.equal((await p.row(MAIN)).label, rowLabel(TREE.copy.en.main, { facts: ['answer'] }), 'one word on main')
  await p.asks([])
  assert.deepEqual(await lit(p), [])
})

caseTest('SSL-ROUTE-ST-01', 'moves', 'the light follows at once: a task moved to another Project, to the default Project and back; its Project archived (main) and restored, its parent archived (its own row still, changed by the owner, 2026-12-24) and restored, its Project\u2019s session replaced; an own card stays with its session until that is no longer the Project\u2019s. The page only, over frames given here: that core resends the cards on a move is fishball-core\u2019s PS1-W10-LIVE-MOVE-01', async (c) => {
  const p = await routePage(c)
  if (!p) return
  const boardWith = (key, fields) => ROUTE_TREE.map((r) => (r.id === pid(key) ? { ...r, ...fields } : r))
  const task = (projectId) => taskCard(projectId, { cardId: 'fbtest-light-moving' })
  const at = async (what, key) => assert.deepEqual(await lit(p), [[rowKey(key), S.warning]], what)
  await p.asks([task(pid('kid'))])
  await at('in kid', 'kid')
  await p.asks([task(pid('sib'))])
  await at('moved to sib', 'sib')
  await p.asks([task(TREE.defaultProject)])
  await at('moved to the default Project', MAIN)
  await p.asks([task(pid('kid'))])
  await at('moved back', 'kid')
  await p.deliver(boardWith('kid', { archived: true }))
  await at('kid archived', MAIN)
  await p.deliver(ROUTE_TREE)
  await at('kid restored', 'kid')
  await p.deliver(boardWith('par', { archived: true }))
  await at('its parent archived', 'kid')
  await p.deliver(boardWith('kid', { projectSessionStatus: TREE.projectStatus.starting }))
  await at('kid starting', MAIN)
  await p.deliver(boardWith('kid', { projectSessionId: sid('kidnew') }))
  await at('kid has another session', 'kid')
  await p.asks([ownCard('kid')])
  await at('the earlier session\u2019s own card', MAIN)
  await p.deliver(ROUTE_TREE)
  await at('that session is kid\u2019s again', 'kid')
  await noErrors(p)
})

caseTest('SSL-ROUTE-ST-02', 'not the viewer', 'the shown session decides nothing: a card of kid lights kid alone while main, kid, its parent or a sibling is open', async (c) => {
  const p = await routePage(c)
  if (!p) return
  await p.asks([taskCard(pid('kid'))])
  for (const open of ['par', 'sib', 'kid', MAIN]) {
    await p.click(rowKey(open))
    assert.equal(await p.current(), sessionOf(open), 'precondition: ' + open + ' open')
    assert.deepEqual(await lit(p), [[pid('kid'), S.warning]], open + ' open')
  }
})

caseTest('SSL-ROUTE-ST-03', 'folded target', 'a card of a Project hidden in a folded branch lights no visible row\u2019s own slot (not its parent\u2019s, its root\u2019s nor main\u2019s; the root repeats it apart, SSL-HIDE-*) and appears on its own row when unfolded', async (c) => {
  const p = await routePage(c)
  if (!p) return
  await p.asks([ownCard('deep'), taskCard(pid('kid'))])
  await p.click(pid('par'), 'twistie')
  assert.deepEqual(await lit(p), [], 'folded')
  await p.click(pid('par'), 'twistie')
  assert.deepEqual(await lit(p), [[pid('deep'), S.warning], [pid('kid'), S.warning]], 'unfolded')
})

for (const [label, collapsed] of [['wide', false], ['rail', true]]) {
  caseTest('SSL-ROUTE-ST-04', label, label + ': an asks frame before the board\u2019s first Projects frame lights main for main\u2019s own card only; other cards light nothing (not main either) until the Projects arrive, then their own rows', async (c) => {
    const p = await ready(c, await openTree(c, { collapsed }))
    if (!p) return
    const field = collapsed ? 'badge' : 'signal'
    await p.listed([TREE.main, sid('a')])
    const cards = [ownCard('a'), taskCard(pid('a')), taskCard(TREE.defaultProject), taskCard(undefined)]
    await p.asks(cards.slice(0, 3))
    assert.deepEqual(await lit(p, field), [], 'no Projects yet')
    await p.asks([...cards, ownCard(MAIN)])
    assert.deepEqual(await lit(p, field), [[MAIN, S.warning]], 'main\u2019s own card')
    await p.asks(cards.slice(0, 2))
    assert.deepEqual(await lit(p, field), [], 'main\u2019s card gone')
    await p.deliver([defaultProject(), ...forest([node('a')])])
    assert.deepEqual(await lit(p, field), [[pid('a'), S.warning]], 'the Projects arrived')
    await p.asks(cards)
    assert.deepEqual(await lit(p, field), [[MAIN, S.warning], [pid('a'), S.warning]], 'the default Project\u2019s cards are main\u2019s now')
    await noErrors(p)
  })
}

// ------------------------------------------------------------------------------------------------ 7. the asks frames
caseTest('SSL-FRAME-ST-01', 'replaced, refused, stale', 'each valid frame replaces the whole set; a frame without a cards list is refused (false) and the last good one stays; a stale or closed stream keeps it; the next valid frame applies', async (c) => {
  const p = await page(c, forest([node('a'), node('b')]))
  if (!p) return
  assert.deepEqual(await p.topics(), [TREE.service.asks, TREE.service.topic].sort(), 'the page follows the board and the cards')
  const accepted = await p.asks([ownCard('a')])
  assert.ok(accepted.length > 0 && !accepted.includes(false), 'a valid frame is accepted: ' + show(accepted))
  assert.deepEqual(await lit(p), [[pid('a'), S.warning]])
  for (const [what, frame] of [['null', null], ['a string', 'x'], ['a list', [ownCard('b')]], ['no cards', { managerSessionId: TREE.main }], ['cards null', { managerSessionId: TREE.main, cards: null }], ['cards an object', { managerSessionId: TREE.main, cards: { a: ownCard('b') } }], ['cards a string', { managerSessionId: TREE.main, cards: 'x' }]]) {
    const answers = await p.send(TREE.service.asks, frame)
    assert.deepEqual([...new Set(answers)], [false], what + ' is refused')
    assert.deepEqual(await lit(p), [[pid('a'), S.warning]], what + ' keeps the last good frame')
  }
  for (const word of [TREE.health.stale, TREE.health.closed]) {
    await p.health(word)
    assert.deepEqual(await lit(p), [[pid('a'), S.warning]], word + ' keeps the light')
  }
  await p.asks([ownCard('b')])
  assert.deepEqual(await lit(p), [[pid('b'), S.warning]], 'the next frame replaces the set')
  await p.asks([])
  assert.deepEqual(await lit(p), [], 'an empty frame clears it')
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ 8. folded parents
/** A folded parent's hidden sessions -> its trailing summary (the existing rule) and the sentences of its name. */
const FOLD_ROWS = Object.freeze([
  Object.freeze({ key: 'ffail', kids: { k: { failed: true } }, held: null }),
  Object.freeze({ key: 'fcard', kids: { k: { card: true } }, held: null }),
  Object.freeze({ key: 'fboth', kids: { k: { failed: true, card: true }, kg: { failed: true } }, held: null }),
  Object.freeze({ key: 'funread', kids: { k: { failed: true, card: true, status: STATUS.unread } }, held: { running: false, count: '1', state: S.done } }),
  Object.freeze({ key: 'fdshfail', kids: { k: { status: STATUS.failed } }, held: { running: false, count: '1', state: S.error } }),
  Object.freeze({ key: 'fwait', kids: { k: { card: true, status: STATUS.waiting() }, kg: { card: true } }, held: { running: false, count: '1', state: S.warning } }),
  Object.freeze({ key: 'frun', kids: { k: { failed: true, status: STATUS.running } }, held: { running: true, count: null, state: null } }),
  Object.freeze({ key: 'fall', own: ['failed', 'answer'], kids: { k: { status: STATUS.running }, kg: { status: STATUS.unread }, kgg: { status: STATUS.waiting() } }, held: { running: true, count: '2', state: S.warning } }),
])
for (const lang of LANGS) {
  caseTest('SSL-FOLD-DT-01', lang, '(' + lang + ') a folded parent shows its own session\u2019s light only; its trailing spinner, count and tone stay as before (native waits, unread and running below); a failed reply or a waiting question below changes neither them nor the folding, but is repeated beside them and named before the existing hidden-session sentences (changed for R14 / R16, 2026-12-23: it was not said anywhere on the parent); running, unread and DSH\u2019s completionFailed below are not repeated', async (c) => {
    const branchOf = (row) => node(row.key, {}, [node(row.key + 'k', {}, [node(row.key + 'kg', {}, [node(row.key + 'kgg')])])])
    const each = (pick) => Object.fromEntries(FOLD_ROWS.flatMap((row) => Object.entries(row.kids).filter(([, kid]) => pick(kid) !== undefined).map(([k, kid]) => [sid(row.key + k), pick(kid)])))
    const ps = forest(FOLD_ROWS.map(branchOf))
    const withOwn = FOLD_ROWS.filter((row) => row.own)
    const p = await page(c, ps, {
      lang, activity: Object.fromEntries(ps.map((r) => [r.projectSessionId, ago(OLD)])),
      status: each((kid) => kid.status), failed: { ...each((kid) => kid.failed), ...Object.fromEntries(withOwn.map((row) => [sid(row.key), row.own.includes('failed')])) },
      cards: [...FOLD_ROWS.flatMap((row) => Object.entries(row.kids).filter(([, kid]) => kid.card).map(([k]) => ownCard(row.key + k))), ...withOwn.map((row) => taskCard(pid(row.key)))],
    })
    if (!p) return
    const auto = await visible(p)
    assert.deepEqual(FOLD_ROWS.map((row) => [row.key, auto[pid(row.key)].expanded]), FOLD_ROWS.map((row) => [row.key, String(row.held !== null)]), 'only the existing facts below open a branch')
    for (const row of FOLD_ROWS.filter((r) => r.held)) await p.click(pid(row.key), 'twistie')
    const facts = Object.fromEntries(FOLD_ROWS.map((row) => [row.key, row.own ?? []]))
    const hiddenFacts = ({ failed, card: asked, status }) => [...(failed ? ['failed'] : []), ...(asked || status?.pending ? ['answer'] : [])]
    const kids = Object.fromEntries(FOLD_ROWS.map((row) => [row.key, Object.fromEntries(Object.entries(row.kids).map(([k, kid]) => [row.key + k, hiddenFacts(kid)]))]))
    const rows = await assertRows(p, facts, 'folded parents', { lang, kids, held: Object.fromEntries(FOLD_ROWS.map((row) => [row.key, row.held ?? {}])) })
    assert.deepEqual(FOLD_ROWS.map((row) => { const h = rows[pid(row.key)].held; return [row.key, rows[pid(row.key)].expanded, h && { running: h.running, count: h.count, state: h.state }] }), FOLD_ROWS.map((row) => [row.key, 'false', row.held]), 'trailing parts')
    assert.deepEqual(seenRow(rows[MAIN]), expectedRow([], TREE.copy[lang].main), 'main')
    await p.click(pid('fall'), 'twistie')
    await assertRows(p, { fall: ['failed', 'answer'] }, 'unfolded: its own facts only', { lang })
    await noErrors(p)
  })
}

caseTest('SSL-FOLD-ST-01', 'no reorder', 'a failed reply, a card and their end reorder no siblings and open no branch', async (c) => {
  const p = await page(c, forest([node('a'), node('b'), node('p', {}, [node('k')])]), { activity: { [sid('a')]: ago(OLD), [sid('b')]: ago(OLD + 1), [sid('p')]: ago(OLD + 2), [sid('k')]: ago(OLD + 3) } })
  if (!p) return
  const order = [pid('a'), pid('b'), pid('p')]
  assert.deepEqual(await p.order(), order, 'precondition')
  const feed = feeder(p, VIA.card)
  for (const facts of [['failed'], ['failed', 'answer'], ['answer'], []]) {
    await feed.set({ b: facts, k: facts })
    assert.deepEqual(await p.order(), order, show(facts))
  }
})

/** Folds each row of `keys` that is open. */
async function fold(p, ...keys) {
  for (const k of keys) if ((await p.row(pid(k))).expanded === 'true') await p.click(pid(k), 'twistie')
}
const unfold = (p, key) => p.click(pid(key), 'twistie')
const quiet = (records) => Object.fromEntries(records.map((r) => [r.projectSessionId, ago(OLD)]).filter(([id]) => typeof id === 'string'))
/** The sentences of a row's name about its child Projects. */
const childSentences = (row) => row.label.split(' \u00b7 ').filter((s) => /^(Child Project|\u5b50\u9879\u76ee)/.test(s))

// ------------------------------------------------------------------------------------------------ 8b. what a folded row repeats (R14, R16)
for (const lang of LANGS) {
  caseTest('SSL-HIDE-BVA-01', lang, '(' + lang + ') 1, 2, 3, 4 and 5 hidden children in one state: one mark whatever their number; the name lists them all up to three, then three and how many more (en) or how many in all (zh)', async (c) => {
    const counts = [1, 2, 3, 4, 5]
    const kidKeys = (prefix, n) => Array.from({ length: n }, (_x, i) => prefix + n + '_' + (i + 1))
    const ps = forest([...counts.map((n) => node('f' + n, {}, kidKeys('f', n).map((k) => node(k)))), ...counts.map((n) => node('w' + n, {}, kidKeys('w', n).map((k) => node(k))))])
    const p = await page(c, ps, { lang, activity: quiet(ps) })
    if (!p) return
    const facts = Object.fromEntries(counts.flatMap((n) => [...kidKeys('f', n).map((k) => [k, ['failed']]), ...kidKeys('w', n).map((k) => [k, ['answer']])]))
    await feeder(p, VIA.card).set(facts)
    const parents = counts.flatMap((n) => ['f' + n, 'w' + n])
    await assertRows(p, Object.fromEntries(parents.map((k) => [k, []])), 'folded', { lang, kids: Object.fromEntries(parents.map((k) => [k, Object.fromEntries(kidKeys(k[0], Number(k.slice(1))).map((kid) => [kid, facts[kid]]))])) })
    const words = { en: ['Child Projects “\u2068Project f3_1\u2069”, “\u2068Project f3_2\u2069”, “\u2068Project f3_3\u2069”: Reply failed', 'Child Projects “\u2068Project f4_1\u2069”, “\u2068Project f4_2\u2069”, “\u2068Project f4_3\u2069” and 1 more: Reply failed'], zh: ['子项目「\u2068Project f3_1\u2069」、「\u2068Project f3_2\u2069」、「\u2068Project f3_3\u2069」：回复失败', '子项目「\u2068Project f4_1\u2069」、「\u2068Project f4_2\u2069」、「\u2068Project f4_3\u2069」等 4 个：回复失败'] }[lang]
    const rows = await visible(p)
    assert.deepEqual(['f3', 'f4'].map((k) => childSentences(rows[pid(k)])), words.map((w) => [w]), 'the requirement\u2019s own words at three and four')
    await noErrors(p)
  })
}

caseTest('SSL-HIDE-EP-01', 'board order', 'the names come in the board\u2019s order, depth first, not in the sidebar\u2019s newest-first order nor in the order the frame lists parents and children', async (c) => {
  const tree = forest([node('p', {}, [node('a', {}, [node('a1'), node('a2')]), node('b', {}, [node('b1')])])])
  const order = ['b1', 'p', 'a2', 'a', 'b', 'a1']
  const ps = order.map((k) => tree.find((r) => r.id === pid(k)))
  const p = await page(c, ps, { activity: { ...quiet(ps), [sid('b')]: ago(OLD - 20), [sid('a1')]: ago(OLD - 10) } })
  if (!p) return
  const facts = Object.fromEntries(['a', 'a2', 'a1', 'b', 'b1'].map((k) => [k, ['failed']]))
  await feeder(p).set(facts)
  await assertRows(p, { p: [] }, 'folded', { kids: { p: facts } })
})

/** r > m > l, and beside m its sibling s. */
const NEST = Object.freeze({ r: [], m: ['answer'], l: ['failed', 'answer'], s: ['failed'] })
caseTest('SSL-HIDE-ST-01', 'nested folds', 'only the visible folded ancestor repeats a hidden state: folded at the root it shows there alone; unfolding the root moves it to the next folded row and to the rows themselves; unfolding that one leaves each light on its own row; folding back reverses it', async (c) => {
  const ps = forest([node('r', {}, [node('m', {}, [node('l')]), node('s')]), node('o')])
  const p = await page(c, ps, { activity: quiet(ps) })
  if (!p) return
  await feeder(p, VIA.card).set(NEST)
  const paths = { m: 'Project r/Project m', l: 'Project r/Project m/Project l', s: 'Project r/Project s' }
  const { m, l, s } = NEST
  const atRoot = () => assertRows(p, { r: [], o: [], [MAIN]: [] }, 'folded at the root', { kids: { r: { m, l, s } } })
  const atMiddle = () => assertRows(p, { r: [], m, s, o: [], [MAIN]: [] }, 'folded at the middle', { paths, kids: { m: { l } } })
  const rows = await atRoot()
  assert.equal(rows[pid('m')], undefined, 'precondition: m is hidden')
  await unfold(p, 'r')
  assert.equal((await atMiddle())[pid('l')], undefined, 'precondition: l is hidden')
  await unfold(p, 'm')
  await assertRows(p, { r: [], m, l, s, o: [], [MAIN]: [] }, 'nothing folded', { paths })
  await fold(p, 'm')
  await atMiddle()
  await fold(p, 'r')
  await atRoot()
  await noErrors(p)
})

caseTest('SSL-HIDE-ST-02', 'cleared while folded', 'each repeated mark goes at once when its last hidden cause does (a reply succeeds, a card is answered, a native request ends, a card moves elsewhere, the child is archived or moved away) and comes back with a new one, the other mark untouched', async (c) => {
  const ps = forest([node('p', {}, [node('k1'), node('k2')]), node('o')])
  const p = await page(c, ps, { activity: quiet(ps) })
  if (!p) return
  const feed = feeder(p, VIA.card)
  const shows = (what, kids, o = []) => assertRows(p, { p: [], o }, what, { kids: { p: kids } })
  for (const [what, k1, k2] of [['both failed, one asks', ['failed', 'answer'], ['failed']], ['one recovers', ['answer'], ['failed']], ['the other too', ['answer'], []], ['answered', [], []], ['failed again', [], ['failed']], ['asks again', ['answer'], ['failed']]]) {
    await feed.set({ k1, k2 })
    await shows(what, { k1, k2 })
  }
  await p.asks([taskCard(pid('k2'))])
  await shows('the card is k2\u2019s now', { k2: ['failed', 'answer'] })
  await p.asks([taskCard(pid('o'))])
  await shows('the card left the branch', { k2: ['failed'] }, ['answer'])
  await p.deliver(ps.map((r) => (r.id === pid('k2') ? { ...r, archived: true } : r)))
  await shows('k2 archived', {}, ['answer'])
  await p.deliver(ps.map((r) => (r.id === pid('k2') ? { ...r, parent_project_id: pid('o') } : r)))
  await assertRows(p, { p: [], o: ['answer'] }, 'k2 moved below o', { kids: { o: { k2: ['failed'] } } })
  await noErrors(p)
})

caseTest('SSL-HIDE-ST-03', 'native request', 'DSH\u2019s own request below a folded row (each kind) is repeated as needs an answer once, with a card of the same session too, and goes with the last of them; the existing count stands beside it', async (c) => {
  const ps = forest([node('p', {}, [node('k')])])
  const p = await page(c, ps, { activity: quiet(ps), status: { [sid('k')]: STATUS.waiting() } })
  if (!p) return
  await fold(p, 'p')
  for (const kind of Object.values(TREE.pending)) {
    await p.status({ [sid('k')]: STATUS.waiting(kind) })
    await assertRows(p, { p: [] }, kind, { kids: { p: { k: ['answer'] } }, held: { p: { count: '1' } } })
  }
  await p.asks([ownCard('k')])
  await assertRows(p, { p: [] }, 'and a card', { kids: { p: { k: ['answer'] } }, held: { p: { count: '1' } } })
  await p.status({ [sid('k')]: STATUS.idle })
  await assertRows(p, { p: [] }, 'the card alone', { kids: { p: { k: ['answer'] } } })
  await p.asks([])
  await assertRows(p, { p: [] }, 'neither')
})

/** Folded rows with a state word, and one without a session: each hides one failed and one asking child. */
for (const lang of LANGS) {
  caseTest('SSL-HIDE-DT-01', lang, '(' + lang + ') a folded row with a state word (Unavailable, Start failed, Starting) and a folded row without a session repeat them too: red then yellow before the word, no spinner or count beside a state word; named after the word', async (c) => {
    const words = { ...TREE.copy[lang], gone: { en: 'Unavailable', zh: '不可用' }[lang] }
    const S_ = TREE.projectStatus
    const states = { start: [{ projectSessionStatus: S_.starting }, words.starting], fail: [{ projectSessionStatus: S_.failed }, words.failed], gone: [{}, words.gone], grp: [{ projectSessionId: null }, undefined] }
    const ps = forest(Object.entries(states).map(([k, [fields]]) => node(k, fields, [node(k + 'f'), node(k + 'w')])))
    const p = await page(c, ps, { lang, activity: quiet(ps), listed: [TREE.main, ...ps.map((r) => r.projectSessionId).filter((id) => id && id !== sid('gone'))] })
    if (!p) return
    await feeder(p, VIA.card).set(Object.fromEntries(Object.keys(states).flatMap((k) => [[k + 'f', ['failed']], [k + 'w', ['answer']]])))
    await p.click(pid('gone'))
    await fold(p, ...Object.keys(states))
    const rows = await visible(p)
    const g = await p.call('geometry', Object.keys(states).map(pid))
    for (const [k, [, word]] of Object.entries(states)) {
      const row = rows[pid(k)]
      const label = rowLabel('Project ' + k, { state: word, time: timeIn(row), kids: { failed: [childName(k + 'f')], answer: [childName(k + 'w')] } }, lang)
      assert.deepEqual({ lights: row.heldLights.map((l) => [l.light, l.dot]), held: row.held, label: row.label, tip: row.tip }, { lights: [[S.error, S.error], [S.warning, S.warning]], held: null, label, tip: label }, k)
      const [red, yellow] = g[pid(k)].heldLights
      assert.ok(red.right <= yellow.x + PX.epsilon, k + ': red before yellow')
      if (word === undefined) continue
      const shown = g[pid(k)].words.find((w) => w.text === word)
      assert.ok(shown, k + ': the word is shown: ' + show(g[pid(k)].words))
      assert.ok(yellow.right <= shown.rect.x + PX.epsilon, k + ': the marks stand before the word: ' + show([yellow, shown.rect]))
    }
    await noErrors(p)
  })
}

/** Who counts as a hidden child: the child's record fields, and whether its failed reply is repeated. */
const WHO_ROWS = Object.freeze([
  ['active', {}, true], ['starting', { projectSessionStatus: TREE.projectStatus.starting }, true], ['startfailed', { projectSessionStatus: TREE.projectStatus.failed }, true],
  ['nosession', { projectSessionId: null }, false], ['otherstatus', { projectSessionStatus: 'stopped' }, false], ['archived', { archived: true }, false], ['archivedabove', { archived: true }, true, 'below'],
  ['belownone', { projectSessionId: null }, true, 'below'], ['belowfailed', { projectSessionStatus: TREE.projectStatus.failed }, true, 'below'], ['unavailable', {}, true],
])
for (const [label, collapsed] of [['folded', false], ['rail', true]]) {
  caseTest('SSL-HIDE-DT-02', label, label + ': a failed reply counts for the row above when its Project is shown and has a session: active, starting, failed to start (changed 2026-12-23, the code review: it did not count), marked Unavailable by a refused open, below a Project without a session, a start-failed or an archived one (changed by the owner, 2026-12-24: the last did not count); not archived, without a session nor of another status', async (c) => {
    // Every parent also has a plain child, so each has something to fold; x is the child, y the one below it.
    const ps = forest(WHO_ROWS.map(([k, fields]) => node(k, {}, [node(k + 'x', fields, [node(k + 'y')]), node(k + 'z')])))
    const p = await page(c, ps, { activity: quiet(ps), listed: [TREE.main, ...ps.map((r) => r.projectSessionId).filter((id) => id && id !== sid('unavailablex'))] })
    if (!p) return
    const culprit = ([k, , , below]) => k + (below ? 'y' : 'x')
    await p.failed(Object.fromEntries(WHO_ROWS.map((row) => [sid(culprit(row)), true])))
    await unfold(p, 'unavailable')
    await p.click(pid('unavailablex'))
    assert.equal((await p.row(pid('unavailablex'))).state, 'unavailable', 'precondition: the open was refused')
    await fold(p, ...WHO_ROWS.map(([k]) => k))
    if (collapsed) await p.toggleSidebar()
    const rows = await visible(p)
    const seen = WHO_ROWS.map(([k]) => { const r = rows[pid(k)]; return [k, collapsed ? r.badge : r.heldLights.map((l) => l.light).join() || null, childSentences(r)] })
    assert.deepEqual(seen, WHO_ROWS.map((row) => [row[0], row[2] ? S.error : null, row[2] ? [childSentence.en([childName(culprit(row))], FACT_WORDS.en.failed)] : []]))
    await noErrors(p)
  })
}

caseTest('SSL-HIDE-DT-03', 'one session per card', 'a card lights one session\u2019s light, repeated by the one folded row above it: a task\u2019s card of a starting child or of one that failed to start is main\u2019s and is repeated nowhere', async (c) => {
  const ps = forest([node('p', {}, [node('k', { projectSessionStatus: TREE.projectStatus.starting }), node('f', { projectSessionStatus: TREE.projectStatus.failed }), node('j')]), node('o', {}, [node('ok')])])
  const p = await page(c, ps, { activity: quiet(ps) })
  if (!p) return
  for (const [key, what] of [['k', 'the starting child\u2019s'], ['f', 'the one\u2019s that failed to start']]) {
    for (const one of [taskCard(pid(key)), ownCard(key)]) {
      await p.asks([one])
      await assertRows(p, { [MAIN]: ['answer'], p: [], o: [] }, what)
    }
  }
  await p.asks([taskCard(pid('j'))])
  await assertRows(p, { [MAIN]: [], p: [], o: [] }, 'the active child\u2019s', { kids: { p: { j: ['answer'] } } })
})

// ------------------------------------------------------------------------------------------------ 8c. where the marks stand
const LONG = 'A Project name long enough to be cut in every sidebar width there is'
/** One folded parent per trailing part the marks may stand beside, with its hidden sessions' statuses. */
const PLACE_ROWS = Object.freeze([['time', {}], ['spin', { k1: STATUS.running }], ['count', { k1: STATUS.unread }], ['both', { k1: STATUS.running, k2: STATUS.unread }]])
async function placePage(c, width) {
  const ps = forest([...PLACE_ROWS.map(([k]) => node(k, { name: LONG }, [node(k + 'k1'), node(k + 'k2')])), node('leaf', { name: LONG })])
  const p = await page(c, ps, { activity: quiet(ps), status: Object.fromEntries(PLACE_ROWS.flatMap(([k, st]) => Object.entries(st).map(([kid, one]) => [sid(k + kid), one]))) })
  if (!p) return null
  await fold(p, ...PLACE_ROWS.map(([k]) => k))
  assert.ok(Math.abs(await p.call('setTreeWidth', width) - width) < 0.01, 'precondition: the list\u2019s width')
  return p
}
const placed = async (p) => { await p.tick(); return p.call('geometry', PLACE_ROWS.map(([k]) => pid(k))) }
/** The hidden sessions' failures and cards, in each combination a folded row can repeat. */
const REPEATS = Object.freeze([['red', ['failed']], ['yellow', ['answer']], ['red and yellow', ['failed', 'answer']]])
const repeat = async (p, facts) => {
  await p.failed(Object.fromEntries(PLACE_ROWS.map(([k]) => [sid(k + 'k2'), facts.includes('failed')])))
  await p.asks(facts.includes('answer') ? PLACE_ROWS.map(([k]) => ownCard(k + 'k2')) : [])
}
const TRAILING = Object.freeze(['time', 'held', 'heldRun', 'heldCount'])
const sameBox = (x, y) => (x === null || y === null ? x === y : ['x', 'y', 'w', 'h'].every((side) => Math.abs(x[side] - y[side]) <= PX.epsilon))

/** A list wide enough for the marks and the time side by side (above 260px). */
const ROOMY = 280
caseTest('SSL-PLACE-ST-01', 'nothing moves', 'in a list with room for the time beside them (above 260px), showing red, yellow or both on a folded row (beside the time alone, a spinner, a count, both) moves and resizes none of the time, the spinner and the count, whose markup stays the same; the marks stand left of all of them in one line, red first, inside the row; only the name gives up the room; without them everything is as it was', async (c) => {
  const p = await placePage(c, ROOMY)
  if (!p) return
  const before = await placed(p)
  const markup = async () => { const rows = await visible(p); return PLACE_ROWS.map(([k]) => [k, rows[pid(k)].held?.markup ?? null, rows[pid(k)].time]) }
  const heldBefore = await markup()
  assert.deepEqual(PLACE_ROWS.map(([k]) => TRAILING.map((t) => before[pid(k)][t] !== null)), [[true, false, false, false], [true, true, true, false], [true, true, false, true], [true, true, true, true]], 'precondition: the trailing parts')
  for (const [what, facts] of REPEATS) {
    await repeat(p, facts)
    const now = await placed(p)
    for (const [k] of PLACE_ROWS) {
      const [was, is] = [before[pid(k)], now[pid(k)]]
      for (const t of TRAILING) assert.ok(sameBox(was[t], is[t]), what + ', ' + k + ': the ' + t + ' moved: ' + show([was[t], is[t]]))
      assert.equal(is.heldLights.length, facts.length, what + ', ' + k + ': marks')
      const line = [is.name, ...is.heldLights, is.held ?? is.time]
      for (let i = 1; i < line.length; i += 1) assert.ok(line[i - 1].right <= line[i].x + PX.epsilon, what + ', ' + k + ': part ' + i + ' overlaps the one before: ' + show(line))
      for (const m of is.heldLights) {
        assert.ok(m.w > 0 && Math.abs(m.y + m.h / 2 - (is.time.y + is.time.h / 2)) <= 2 * PX.epsilon + 0.5, what + ', ' + k + ': on the time\u2019s line: ' + show([m, is.time]))
      }
      assert.ok(is.name.w < was.name.w && is.name.w > 0, what + ', ' + k + ': the name gives the room: ' + was.name.w + ' -> ' + is.name.w)
      assert.ok(sameBox(was.row, is.row) && sameBox(was.lane, is.lane) && sameBox(was.icon, is.icon), what + ', ' + k + ': the row, slot or icon moved')
    }
    assert.deepEqual(await markup(), heldBefore, what + ': the summary\u2019s markup and the time')
  }
  await repeat(p, [])
  const after_ = await placed(p)
  for (const [k] of PLACE_ROWS) for (const part of [...TRAILING, 'name']) assert.ok(sameBox(before[pid(k)][part], after_[pid(k)][part]), k + ': the ' + part + ' is back')
  await noErrors(p)
})

/**
 * List width -> whether a row still shows its time, by what stands beside it: a spinner or count (`held`), repeated
 * marks (`marks`). At 260px it goes beside marks (the code review, 2026-12-23), at 230px beside a spinner or count, at
 * 200px on every row (the existing rules).
 */
const WIDTHS = Object.freeze([
  [261, () => true], [260, ({ marks }) => !marks], [231, ({ marks }) => !marks], [230, ({ held, marks }) => !held && !marks], [201, ({ held, marks }) => !held && !marks], [200, () => false],
])
for (const [width, shows] of WIDTHS) {
  caseTest('SSL-PLACE-BVA-01', width + 'px', 'a list ' + width + 'px wide: a row that repeats hidden lights gives up its time from 260px down (changed 2026-12-23, the code review: only beside a spinner or count, or at 200px); every other row by the existing rules, from 230px with a spinner or count, from 200px always, an own light changing nothing; the time stays in the name; the marks stay whole inside the row, overlapping nothing, and move nothing while the time stays', async (c) => {
    const p = await placePage(c, width)
    if (!p) return
    const held = (k) => k !== 'time'
    const times = (g) => PLACE_ROWS.map(([k]) => [k, (g[pid(k)].time?.w ?? 0) > 0])
    const before = await placed(p)
    assert.deepEqual(times(before), PLACE_ROWS.map(([k]) => [k, shows({ held: held(k), marks: false })]), 'without marks')
    await p.failed({ [sid('leaf')]: true })
    for (const [what, facts] of REPEATS) {
      await repeat(p, facts)
      const now = await placed(p)
      assert.deepEqual(times(now), PLACE_ROWS.map(([k]) => [k, shows({ held: held(k), marks: true })]), what)
      const leaf = (await p.call('geometry', [pid('leaf')]))[pid('leaf')]
      assert.equal((leaf.time?.w ?? 0) > 0, shows({ held: false, marks: false }), what + ': a row with an own light only')
      const rows = await visible(p)
      for (const [k] of PLACE_ROWS) {
        const [was, g] = [before[pid(k)], now[pid(k)]]
        assert.equal(g.heldLights.length, facts.length, what + ', ' + k + ': marks')
        assert.ok(timeIn(rows[pid(k)]) !== null && rows[pid(k)].label.startsWith(rowLabel(LONG, { time: timeIn(rows[pid(k)]) })), what + ', ' + k + ': the name says the time: ' + rows[pid(k)].label)
        if ((was.time?.w ?? 0) > 0 === (g.time?.w ?? 0) > 0) for (const t of TRAILING) assert.ok((was[t]?.w ?? 0) === 0 ? (g[t]?.w ?? 0) === 0 : sameBox(was[t], g[t]), what + ', ' + k + ': the ' + t + ' moved')
        const line = [g.icon, ...g.heldLights, ...[g.heldRun, g.heldCount, g.time].filter((r) => (r?.w ?? 0) > 0)]
        for (let i = 1; i < line.length; i += 1) assert.ok(line[i - 1].right <= line[i].x + PX.epsilon, what + ', ' + k + ': part ' + i + ' overlaps the one before: ' + show(line))
        assert.ok(line.at(-1).right <= g.row.right + PX.epsilon, what + ', ' + k + ': inside the row')
        for (const m of g.heldLights) assert.ok(m.w >= PX.mark && m.h >= PX.mark, what + ', ' + k + ': the mark is whole: ' + show(m))
      }
    }
    await noErrors(p)
  })
}

for (const [fact, light] of [['failed', S.error], ['answer', S.warning]]) {
  caseTest('SSL-PLACE-EP-01', fact, 'the repeated ' + fact + ' mark is drawn as in the slot: the same size, shape and colours, light and dark', async (c) => {
    const ps = forest([node('own'), node('p', {}, [node('k')])])
    const p = await page(c, ps, { activity: quiet(ps) })
    if (!p) return
    await feeder(p, VIA.card).set({ own: [fact], k: [fact] })
    for (const dark of [false, true]) {
      await p.call('darkTheme', dark)
      const [slot, repeated] = [await p.mark(pid('own')), await p.mark(pid('p'), light)]
      assert.ok(slot && repeated, 'both are drawn')
      assert.deepEqual({ outer: repeated.outer, inner: repeated.inner, centre: repeated.centre }, { outer: slot.outer, inner: slot.inner, centre: slot.centre }, 'shape: ' + show({ slot, repeated }))
      assert.ok(Math.abs(slot.w - repeated.w) <= PX.epsilon && Math.abs(slot.h - repeated.h) <= PX.epsilon, 'size: ' + show({ slot, repeated }))
      assert.ok(sameColour(slot.colour, repeated.colour, 3), 'colour: ' + show({ slot, repeated }))
    }
  })
}

// ------------------------------------------------------------------------------------------------ 9. rail (R15, R16)
/** Own facts (none, or one of the four) x every combination below. */
const RAIL_COMBOS = Object.freeze([[], ...FACTS.map((f) => [f])].flatMap((own, i) => COMBOS.map((below, j) => Object.freeze({ key: 'r' + i + '_' + String(j).padStart(2, '0'), own, below }))))
/**
 * Staging's badge before the lights: the most urgent of the whole branch by DSH's own facts (waiting, then unread, then
 * running); its red was an unread failure, which is the failed reply now.
 */
const stagingState = (facts) => ['answer', 'failed', 'unread', 'running'].find((f) => facts.includes(f)) ?? null
for (const [lang, via] of [['en', VIA.card], ['zh', VIA.native]]) {
  caseTest('SSL-RAIL-DT-01', lang, '(' + lang + ') rail: own light (none or each of the four) x all 16 combinations below: the badge is the own light, else the highest below (changed for R15, 2026-12-23: nothing below showed); data-fishball-session-signal is the own light only; the name says the own facts, then each of the four states below with the child\u2019s name, also when the own light is the one shown; whatever staging\u2019s roll-up showed is still the badge or in the name' + (via === VIA.native ? '; a session below that waits on DSH\u2019s own request is not replying (changed 2026-12-23, the owner: it was)' : ''), async (c) => {
    const ps = forest(RAIL_COMBOS.map(({ key }) => node(key, {}, [node(key + 'x', {}, [node(key + 'k')])])))
    const p = await page(c, ps, { lang, collapsed: true, activity: quiet(ps) })
    if (!p) return
    await feeder(p, via).set(Object.fromEntries(RAIL_COMBOS.flatMap(({ key, own, below }) => [[key, own], [key + 'k', below]])))
    const rows = await visible(p)
    const labelOf = ({ key, own, below }) => rowLabel(pathOf(key), { facts: own, kids: kidsOf({ [key + 'k']: shownOf(below, via) }) }, lang)
    assert.deepEqual(RAIL_COMBOS.map(({ key }) => [key, seenIcon(rows[pid(key)])]), RAIL_COMBOS.map((row) => [row.key, expectedIcon(row.own, labelOf(row), shownOf(row.below, via))]))
    for (const { key, own, below } of RAIL_COMBOS) {
      const was = stagingState([...own, ...below])
      if (was === null) continue
      const row = rows[pid(key)]
      assert.ok(row.badge !== null, key + ': staging showed a badge')
      assert.ok(row.badge === LIGHT[was] || row.label.includes(FACT_WORDS[lang][was]), key + ': staging showed ' + was + ', now ' + row.badge + ', ' + row.label)
    }
    assert.deepEqual(seenIcon(rows[MAIN]), expectedIcon([], TREE.copy[lang].main), 'main: its own only')
    await noErrors(p)
  })
}

caseTest('SSL-RAIL-DT-02', 'icons without a running session', 'rail: the icon of a Project without a session, starting or failed to start shows the highest light below it and names it, without a signal of its own; main shows its own only, and none for its Projects', async (c) => {
  const kinds = { grp: [{ projectSessionId: null }], start: [{ projectSessionStatus: TREE.projectStatus.starting }, TREE.copy.en.starting], fail: [{ projectSessionStatus: TREE.projectStatus.failed }, TREE.copy.en.failed] }
  const below = [...FACTS.map((f) => [f]), [...FACTS]]
  const icons = Object.entries(kinds).flatMap(([k, [fields, state]]) => below.map((facts, i) => ({ key: k + i, fields, state, facts })))
  const ps = [defaultProject(), ...forest([...icons.map(({ key, fields }) => node(key, fields, [node(key + 'k')])), node('dflt', { parent_project_id: TREE.defaultProject })])]
  const p = await page(c, ps, { collapsed: true, activity: quiet(ps) })
  if (!p) return
  const feed = feeder(p, VIA.card)
  await feed.set({ ...Object.fromEntries(icons.map(({ key, facts }) => [key + 'k', facts])), dflt: [...FACTS] })
  const rows = await visible(p)
  const labelOf = ({ key, state, facts }) => rowLabel(pathOf(key), { state, kids: kidsOf({ [key + 'k']: facts }) })
  assert.deepEqual(icons.map(({ key }) => [key, seenIcon(rows[pid(key)])]), icons.map((one) => [one.key, expectedIcon([], labelOf(one), one.facts)]))
  assert.deepEqual(seenIcon(rows[MAIN]), expectedIcon([], TREE.copy.en.main), 'main')
  await feed.set({ [MAIN]: ['unread'] })
  assert.deepEqual(seenIcon((await visible(p))[MAIN]), expectedIcon(['unread'], rowLabel(TREE.copy.en.main, { facts: ['unread'] })), 'main, own')
  await noErrors(p)
})

caseTest('SSL-RAIL-ST-01', 'own and below, live', 'rail: the badge steps down through what is below (running, failed, needs an answer, unread, nothing) as each clears on several descendants, an own light takes over and gives back; the names list every child in board order; the wide list then shows only failed and needs an answer on the folded row', async (c) => {
  const ps = forest([node('p', {}, [node('k1', {}, [node('k11')]), node('k2'), node('k3')])])
  const p = await page(c, ps, { collapsed: true, activity: quiet(ps) })
  if (!p) return
  const feed = feeder(p, VIA.card)
  const all = { k1: ['running', 'failed'], k11: ['failed', 'answer'], k2: ['failed', 'answer', 'unread'], k3: ['failed', 'unread'] }
  const icon = async (what, own, kids) => assert.deepEqual(seenIcon(await p.row(pid('p'))), expectedIcon(own, rowLabel(pathOf('p'), { facts: own, kids: kidsOf(kids) }), Object.values(kids).flat()), what)
  for (let cleared = 0; cleared <= FACTS.length; cleared += 1) {
    const kids = Object.fromEntries(Object.entries(all).map(([k, facts]) => [k, facts.filter((f) => FACTS.indexOf(f) >= cleared)]))
    await feed.set({ p: [], ...kids })
    await icon(cleared + ' cleared', [], kids)
    await feed.set({ p: ['unread'] })
    await icon(cleared + ' cleared, own unread', ['unread'], kids)
  }
  await feed.set({ p: [], ...all })
  await p.toggleSidebar()
  await fold(p, 'p')
  await assertRows(p, { p: [] }, 'the wide list', { kids: { p: all }, held: { p: { count: '2', running: true } } })
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ 10. remount, reload, two windows
/** One session per display, and one with everything. */
const SCENE = Object.freeze({ [MAIN]: ['failed'], none: [], run: ['running'], fail: ['failed'], ask: ['answer'], unread: ['unread'], all: [...FACTS] })
const SCENE_TREE = forest(Object.keys(SCENE).filter((k) => k !== MAIN).map((k) => node(k)))
async function assertScene(p, scene, what) {
  if ((await p.describe()).view === TREE.view.list) return assertRows(p, scene, what)
  const rows = await visible(p)
  return assert.deepEqual(Object.keys(scene).map((k) => [k, seenIcon(rows[rowKey(k)])]), Object.entries(scene).map(([k, f]) => [k, expectedIcon(f, rowLabel(pathOf(k), { facts: f }))]), what)
}
caseTest('SSL-MOUNT-ST-01', 'rail and back', 'remounting the list (wide -> rail -> wide) shows the same lights at once; changes made while the rail is drawn are there when the list comes back', async (c) => {
  const p = await page(c, SCENE_TREE)
  if (!p) return
  const feed = feeder(p, VIA.card)
  await feed.set(SCENE)
  await assertScene(p, SCENE, 'wide')
  await p.toggleSidebar()
  assert.equal((await p.describe()).view, TREE.view.rail, 'precondition: the rail')
  await assertScene(p, SCENE, 'rail')
  const changed = { ...SCENE, none: ['answer'], ask: [], all: ['failed', 'unread'], [MAIN]: ['answer'] }
  await feed.set(changed)
  await assertScene(p, changed, 'rail, changed')
  await p.toggleSidebar()
  await assertScene(p, changed, 'wide again')
  await noErrors(p)
})

for (const [label, boardFirst] of [['board first', true], ['asks first', false]]) {
  caseTest('SSL-LOAD-ST-01', label, 'a reload (' + label + '): the first frames show each session\u2019s light: DSH\u2019s status and the failed projection are read from their first snapshots, the cards from the first asks frame', async (c) => {
    const p = await ready(c, await openTree(c))
    if (!p) return
    const sessions = (fact) => Object.keys(SCENE).filter((k) => SCENE[k].includes(fact)).map(sessionOf)
    await p.listed([TREE.main, ...SCENE_TREE.map((r) => r.projectSessionId)])
    await p.status(Object.fromEntries(Object.entries(SCENE).map(([k, f]) => [sessionOf(k), { running: f.includes('running'), unread: f.includes('unread') }])))
    await p.failed(Object.fromEntries(sessions('failed').map((id) => [id, true])))
    const frames = [() => p.deliver(SCENE_TREE), () => p.asks(Object.keys(SCENE).filter((k) => SCENE[k].includes('answer')).map((k) => ownCard(k)))]
    for (const send of boardFirst ? frames : frames.reverse()) await send()
    await assertScene(p, SCENE, 'after the first frames')
    await noErrors(p)
  })
}

caseTest('SSL-WIN-ST-01', 'two windows', 'two windows fed the same facts show the same lights, one wide and one as the rail, while one of them opens a session, reads it, or is reloaded', async (c) => {
  const one = await page(c, SCENE_TREE)
  if (!one) return
  let two = await page(c, SCENE_TREE, { collapsed: true })
  const feeds = [feeder(one, VIA.card), feeder(two, VIA.card)]
  const both = async (patch) => { for (const f of feeds) await f.set(patch) }
  const same = async (what) => { await assertScene(one, { ...SCENE, ...feeds[0].facts }, 'window one, ' + what); await assertScene(two, { ...SCENE, ...feeds[0].facts }, 'window two, ' + what) }
  await both(SCENE)
  await same('start')
  await one.click(pid('all'))
  await same('one opens a session')
  await both({ all: ['running', 'failed', 'answer'], unread: [] })
  await same('read in one')
  await both({ all: ['failed'], ask: [] })
  await same('answered and stopped')
  two = await page(c, SCENE_TREE, { collapsed: true, keepStorage: true })
  feeds[1] = feeder(two, VIA.card)
  await feeds[1].set({ ...feeds[0].facts })
  await same('two reloaded')
})

// ------------------------------------------------------------------------------------------------ 11. main while its lookup fails (R13)
const OTHER = 'session-fbtest-other-main'
const LOOKUP = TREE.lookup
/** Main's facts, and another session's: whichever the row shows says whose they are. */
const MAIN_FACTS = Object.freeze(['failed', 'unread'])
const OTHER_FACTS = Object.freeze(['answer'])
/** The page's first asks frame's name for the main session (undefined: no frame at all). */
const NAMES = Object.freeze({ main: { managerSessionId: TREE.main }, other: { managerSessionId: OTHER }, 'no frame': undefined, 'no name': { managerSessionId: undefined }, 'null name': { managerSessionId: null }, 'blank name': { managerSessionId: '' } })
/** The page's lookup of main x the frame's name -> whose facts the main row shows. */
const MAIN_ROWS = Object.freeze([
  ...Object.keys(NAMES).map((name) => [LOOKUP.ok, name, MAIN_FACTS]),
  ...[LOOKUP.none, LOOKUP.refused, LOOKUP.unreachable, LOOKUP.held].flatMap((lookup) => Object.keys(NAMES).map((name) => [lookup, name, { main: MAIN_FACTS, other: OTHER_FACTS }[name] ?? []])),
])
/** The main row: its light, hooks, weight's fact, name and tooltip. */
async function assertMain(p, facts, what) {
  const row = await p.row(MAIN)
  if ((await p.describe()).view === TREE.view.rail) return assert.deepEqual(seenIcon(row), expectedIcon(facts, rowLabel(TREE.copy.en.main, { facts })), what)
  return assert.deepEqual(seenRow(row), expectedRow(facts, rowLabel(TREE.copy.en.main, { time: timeIn(row), facts })), what)
}
/** A page (row a is as old as main) whose lookup of main answers `lookup` from its start, with both sessions' facts known. */
async function mainPage(c, lookup, options = {}) {
  return page(c, forest([node('a')]), {
    ...options, lookup, listed: [TREE.main, OTHER, sid('a')], activity: { [TREE.main]: ago(OLD), [sid('a')]: ago(OLD), [OTHER]: ago(OLD * 2) },
    status: { [TREE.main]: STATUS.unread, [OTHER]: STATUS.waiting() }, failed: { [TREE.main]: true, [OTHER]: false },
  })
}
for (const lookup of [LOOKUP.ok, LOOKUP.none, LOOKUP.refused, LOOKUP.unreachable, LOOKUP.held]) {
  caseTest('SSL-MAIN-DT-01', lookup, 'the page\u2019s own lookup of main ' + ({ ok: 'answered', none: 'answered with no session', refused: 'refused (503)', unreachable: 'unreachable', held: 'not answered yet' })[lookup] + ' x the session the asks frame names (main, another one, no frame, no usable name): ' + (lookup === LOOKUP.ok ? 'the lookup\u2019s session decides the main row' : 'the frame\u2019s session decides light, weight, name and tooltip; when no frame ever named one there is no light') + '; the frame changes neither aria-current nor what is opened', async (c) => {
    for (const [, name, facts] of MAIN_ROWS.filter(([word]) => word === lookup)) {
      const p = await mainPage(c, lookup)
      if (!p) return
      assert.equal(await p.mainStatus(), { ok: null, none: 'unavailable', refused: 'unavailable', unreachable: 'unavailable', held: 'starting' }[lookup], 'precondition: the row state')
      const before = [(await p.row(MAIN)).current, await p.opens(), await p.current()]
      if (NAMES[name] !== undefined) assert.ok(!(await p.asks([], NAMES[name])).includes(false), name + ': the frame is taken')
      await assertMain(p, facts, lookup + ' x ' + name)
      assert.deepEqual([(await p.row(MAIN)).current, await p.opens(), await p.current()], before, lookup + ' x ' + name + ': the shown session')
      await noErrors(p)
    }
  })
}
caseTest('SSL-MAIN-DT-02', 'time', 'a state word stands in place of main\u2019s last-message time (as before the lights) while the lookup finds no session, is refused, unreachable or not answered, whether a frame names main, no longer names it or names another one; the time returns on recovery', async (c) => {
  const seen = []
  const expected = []
  for (const lookup of [LOOKUP.none, LOOKUP.refused, LOOKUP.unreachable, LOOKUP.held]) {
    const p = await mainPage(c, lookup)
    if (!p) return
    const note = async (what, time) => { seen.push([lookup, what, (await p.row(MAIN)).time?.text ?? null]); expected.push([lookup, what, time]) }
    await note('no frame', null)
    for (const name of ['main', 'null name', 'other']) {
      await p.asks([], NAMES[name])
      await note(name, null)
    }
    await p.lookup(LOOKUP.ok)
    // Row a's last message is as old as main's.
    await note('recovered', (await p.row(pid('a'))).time.text)
  }
  assert.deepEqual(seen, expected)
})

for (const [label, collapsed] of [['wide', false], ['rail', true]]) {
  caseTest('SSL-MAIN-ST-01', label, label + ', a page left open across a DSH restart: main keeps its lights when the page\u2019s lookup of it starts failing and then finds no session, follows every change of its facts (each alone, all four, none) meanwhile, while the frames still name it and, still listing its cards, once they no longer do, also after a refused frame and a lost stream, and shows the same once the lookup answers again', async (c) => {
    const p = await page(c, forest([node('a')]), { collapsed, activity: { [TREE.main]: ago(OLD), [sid('a')]: ago(OLD) } })
    if (!p) return
    const feed = feeder(p, VIA.card)
    const shows = async (facts, what) => { await assertMain(p, facts, what); assert.equal((await p.row(pid('a')))[collapsed ? 'badge' : 'signal'], null, what + ': a stays dark') }
    await feed.set({ [MAIN]: ['failed', 'answer'] })
    await shows(['failed', 'answer'], 'healthy')
    await p.lookup(LOOKUP.refused)
    await shows(['failed', 'answer'], 'the lookup fails')
    for (const [lookup, name] of [[LOOKUP.refused, 'main'], [LOOKUP.none, 'null name'], [LOOKUP.none, 'no name']]) {
      await p.lookup(lookup)
      feed.frame = NAMES[name]
      for (const facts of [...FACTS.map((f) => [f]), [], [...FACTS]]) {
        await feed.set({ [MAIN]: facts })
        await shows(facts, lookup + ', ' + name + ', ' + show(facts))
      }
    }
    assert.deepEqual([...new Set(await p.send(TREE.service.asks, { managerSessionId: OTHER }))], [false], 'precondition: a refused frame')
    await p.health(TREE.health.stale)
    await shows([...FACTS], 'refused and stale')
    await p.lookup(LOOKUP.ok)
    await shows([...FACTS], 'recovered')
    await feed.set({ [MAIN]: ['unread'] })
    await shows(['unread'], 'recovered, changed')
    await noErrors(p)
  })
}

caseTest('SSL-MAIN-ST-02', 'no name, then recovered', 'without an asks frame main goes dark when its lookup fails, and lights again once the lookup answers', async (c) => {
  const p = await mainPage(c, LOOKUP.ok)
  if (!p) return
  await assertMain(p, MAIN_FACTS, 'healthy')
  await p.lookup(LOOKUP.refused)
  await assertMain(p, [], 'the lookup fails')
  await p.lookup(LOOKUP.ok)
  await assertMain(p, MAIN_FACTS, 'recovered')
})

caseTest('SSL-MAIN-ST-03', 'the lookup wins', 'while the lookup fails the row shows the session the frame names; once it answers with another one, that one\u2019s', async (c) => {
  const p = await mainPage(c, LOOKUP.refused)
  if (!p) return
  await p.asks([], NAMES.other)
  await assertMain(p, OTHER_FACTS, 'the frame\u2019s')
  await p.lookup(LOOKUP.ok)
  await assertMain(p, MAIN_FACTS, 'the lookup\u2019s')
})

caseTest('SSL-MAIN-ST-04', 'cold read and opening', 'while the lookup fails, a cold main named by the frame is read once and shows what the read finds, also after the recovery; a frame that names none keeps it without another read; pressing the main row never opens the session only the frame names', async (c) => {
  const p = await page(c, forest([node('a')]), { lookup: LOOKUP.refused, listed: [TREE.main, OTHER, sid('a')], stored: { [TREE.main]: { values: { [AT]: null, [FAILED]: true } } } })
  if (!p) return
  const reads = async (id) => (await p.refreshes()).filter((x) => x === id).length
  assert.equal(await reads(TREE.main), 0, 'no name yet: main is not read')
  await p.asks([])
  await assertMain(p, ['failed'], 'read')
  await p.asks([], NAMES['null name'])
  await assertMain(p, ['failed'], 'no longer named')
  assert.equal(await reads(TREE.main), 1, 'read once')
  await p.asks([], NAMES.other)
  await p.click(MAIN)
  assert.ok(!(await p.opens()).includes(OTHER), 'the frame\u2019s session was opened')
  await p.asks([])
  await p.lookup(LOOKUP.ok)
  await assertMain(p, ['failed'], 'recovered')
  assert.equal(await reads(TREE.main), 1, 'not read again')
  await noErrors(p)
})

for (const [label, collapsed] of [['wide', false], ['rail', true]]) {
  caseTest('SSL-MAIN-ST-05', label, label + ', frames after a restart name no main: main\u2019s own card and every card without a usable Project row still light main, a Project\u2019s its own row; so it stays over a remount (rail and wide) and later frames; a frame naming another main session replaces it at once and is kept in turn', async (c) => {
    const p = await routePage(c, { collapsed, lookup: LOOKUP.none })
    if (!p) return
    const nameless = NAMES['null name']
    const shows = async (keys, what) => assert.deepEqual(await lit(p, (await p.describe()).view === TREE.view.rail ? 'badge' : 'signal'), keys.map((k) => [rowKey(k), S.warning]), what)
    const mains = [['main\u2019s own card', ownCard(MAIN)], ['the default Project\u2019s', taskCard(TREE.defaultProject)], ['no Project', taskCard(undefined)], ['an archived one\u2019s', taskCard(pid('arch'))], ['a starting one\u2019s', ownCard('start')]]
    await p.asks([ownCard(MAIN)], nameless)
    await shows([], 'no frame ever named main')
    await p.asks([])
    await shows([], 'named, no card')
    for (const [what, one] of mains) {
      await p.asks([one], nameless)
      await shows([MAIN], what)
    }
    await p.asks([ownCard('par'), taskCard(pid('sib'))], nameless)
    await shows(['par', 'sib'], 'Projects\u2019 cards')
    await p.asks([ownCard(MAIN), taskCard(pid('sib'))], nameless)
    for (const what of ['before a remount', 'remounted', 'remounted back']) {
      await shows([MAIN, 'sib'], what)
      await p.toggleSidebar()
    }
    await p.asks([], nameless)
    await shows([], 'no card left')
    await p.status({ [OTHER]: STATUS.waiting() })
    await p.asks([], NAMES.other)
    await shows([MAIN], 'another main session is named: its own waiting')
    await p.asks([card({ sessionId: OTHER })], nameless)
    await p.status({ [OTHER]: STATUS.idle })
    await shows([MAIN], 'its card, no longer named')
    await noErrors(p)
  })
}

caseTest('SSL-MAIN-ST-06', 'only the lookup knows', 'while no frame ever named main but the page\u2019s lookup answers with it, main\u2019s own card and a card without a usable Project row light main', async (c) => {
  const p = await routePage(c)
  if (!p) return
  for (const [what, one] of [['main\u2019s own card', ownCard(MAIN)], ['the default Project\u2019s', taskCard(TREE.defaultProject)]]) {
    await p.asks([one], NAMES['null name'])
    assert.deepEqual(await lit(p), [[MAIN, S.warning]], what)
  }
})

// ------------------------------------------------------------------------------------------------ 12. name and tooltip
for (const lang of LANGS) {
  for (const [label, collapsed] of [['wide', false], ['rail', true]]) {
    caseTest('SSL-NAME-DT-01', lang + ' ' + label, '(' + lang + ', ' + label + ') the name and tooltip start with project_path, or the name without one; then the state word (Starting, Start failed, Unavailable; else the time, SSL-TIME-DT-01), then the facts', async (c) => {
      const words = TREE.copy[lang]
      const unavailable = { en: 'Unavailable', zh: '不可用' }[lang]
      const ps = forest([
        node('path', { name: 'Leaf', project_path: 'Root/Branch/Leaf' }), node('nopath', { name: 'No path', project_path: undefined }), node('nullpath', { name: 'Null path', project_path: null }),
        node('start', { projectSessionStatus: TREE.projectStatus.starting }), node('fail', { projectSessionStatus: TREE.projectStatus.failed }), node('gone'),
      ])
      const p = await page(c, ps, { lang, collapsed, listed: [TREE.main, sid('path'), sid('nopath'), sid('nullpath')] })
      if (!p) return
      await feeder(p).set({ path: ['failed', 'unread'], gone: ['unread'] })
      await p.click(pid('gone'), collapsed ? 'row' : 'name')
      const rows = await visible(p)
      assert.equal(rows[pid('gone')].state, 'unavailable', 'precondition: gone could not be opened')
      const expected = {
        path: rowLabel('Root/Branch/Leaf', { facts: ['failed', 'unread'] }, lang), nopath: rowLabel('No path'), nullpath: rowLabel('Null path'),
        start: rowLabel('Project start', { state: words.starting }, lang), fail: rowLabel('Project fail', { state: words.failed }, lang),
        gone: rowLabel('Project gone', { state: unavailable, facts: ['unread'] }, lang),
      }
      assert.deepEqual(Object.keys(expected).map((k) => [k, rows[pid(k)].label, rows[pid(k)].tip, rows[pid(k)].title, rows[pid(k)].doubled]), Object.entries(expected).map(([k, text]) => [k, text, text, null, []]))
      await noErrors(p)
    })
  }
}

/** Project names that could turn the text around them, and what of each stays inside its isolate. */
const BIDI = Object.freeze([
  ['rtl', '\u05e4\u05e8\u05d5\u05d9\u05e7\u05d8 1', '\u05e4\u05e8\u05d5\u05d9\u05e7\u05d8 1'], ['override', 'a\u202egnp.exe', 'a\u202egnp.exe'], ['marks', '\u200fb\u202a\u202c\u200e', '\u200fb\u202a\u202c\u200e'],
  ['pop', 'c\u2069 \u00b7 Unread', 'c \u00b7 Unread'], ['isolates', '\u2066d\u2067e\u2068f\u2069g', 'defg'],
])
const wrap = (text) => '\u2068' + text + '\u2069'
for (const [lang, collapsed] of [['en', false], ['zh', false], ['en', true]]) {
  caseTest('SSL-BIDI-DT-01', lang + (collapsed ? ' rail' : ' wide'), '(' + lang + (collapsed ? ', rail' : '') + ') right-to-left, override and isolate characters in names: each name of the row\u2019s own path and each child\u2019s stands alone between U+2068 and U+2069 (a child\u2019s inside its quotes), rid of its own U+2066 to U+2069 and of nothing else; the visible name is the record\u2019s, untouched; main\u2019s label is not isolated', async (c) => {
    const ps = forest([...BIDI.map(([k, name]) => node(k, { name }, [node(k + 'k', { name: 'kid ' + name })])), node('plain', { name: 'Alpha' }, [node('plaink', { name: 'Beta' }, [node('plainkk', { name: 'Gamma' })])])])
    const p = await page(c, ps, { lang, collapsed })
    if (!p) return
    await feeder(p).set({ [MAIN]: ['unread'], ...Object.fromEntries(BIDI.map(([k]) => [k + 'k', ['failed']])), plaink: ['failed'], plainkk: ['failed'] })
    const says = { en: { one: (a) => ' \u00b7 Child Project \u201c' + a + '\u201d: Reply failed', two: (a, b) => ' \u00b7 Child Projects \u201c' + a + '\u201d, \u201c' + b + '\u201d: Reply failed', main: 'Main session \u00b7 Unread' }, zh: { one: (a) => ' \u00b7 \u5b50\u9879\u76ee\u300c' + a + '\u300d\uff1a\u56de\u590d\u5931\u8d25', two: (a, b) => ' \u00b7 \u5b50\u9879\u76ee\u300c' + a + '\u300d\u3001\u300c' + b + '\u300d\uff1a\u56de\u590d\u5931\u8d25', main: '\u4e3b\u4f1a\u8bdd \u00b7 \u672a\u8bfb' } }[lang]
    let rows = await visible(p)
    const labels = (keys) => keys.map((k) => [k, rows[rowKey(k)].label, rows[rowKey(k)].tip])
    const twice = (pairs) => pairs.map(([k, text]) => [k, text, text])
    assert.deepEqual(labels([MAIN, ...BIDI.map(([k]) => k), 'plain']), twice([[MAIN, says.main], ...BIDI.map(([k, , kept]) => [k, wrap(kept) + says.one(wrap('kid ' + kept))]), ['plain', wrap('Alpha') + says.two(wrap('Beta'), wrap('Gamma'))]]))
    if (collapsed) return
    for (const k of [...BIDI.map(([key]) => key), 'plain', 'plaink']) await unfold(p, k)
    rows = await visible(p)
    const failed = ' \u00b7 ' + FACT_WORDS[lang].failed
    assert.deepEqual(labels([...BIDI.map(([k]) => k + 'k'), 'plainkk']), twice([...BIDI.map(([k, , kept]) => [k + 'k', wrap(kept) + '/' + wrap('kid ' + kept) + failed]), ['plainkk', [wrap('Alpha'), wrap('Beta'), wrap('Gamma')].join('/') + failed]]), 'each name of the path')
    assert.deepEqual(BIDI.flatMap(([k]) => [rows[pid(k)].name, rows[pid(k + 'k')].name]), BIDI.flatMap(([, name]) => [name, 'kid ' + name]), 'the visible names')
    await noErrors(p)
  })
}

caseTest('SSL-TIP-DT-01', 'delays', 'DSH\u2019s Tooltip of every row of the wide list (main, a Project, one inside another, one without a session, a starting and a failed one) waits 500 ms for the pointer and for keyboard focus; a rail icon\u2019s has no delay, also after the list was wide, and the list\u2019s has it again after the rail', async (c) => {
  const ps = forest([node('a', {}, [node('a1')]), node('g', { projectSessionId: null }, [node('g1')]), node('start', { projectSessionStatus: TREE.projectStatus.starting }), node('fail', { projectSessionStatus: TREE.projectStatus.failed })])
  const p = await page(c, ps, { activity: { ...quiet(ps), [sid('a1')]: ago(1), [sid('g1')]: ago(1) } })
  if (!p) return
  const delays = async (keys, value, what) => {
    const rows = await visible(p)
    assert.deepEqual(keys.map((k) => [k, rows[rowKey(k)]?.tip !== null, rows[rowKey(k)]?.tipDelays]), keys.map((k) => [k, true, [value, value]]), what)
  }
  const [wide, rail] = [[MAIN, 'a', 'a1', 'g', 'g1', 'start', 'fail'], [MAIN, 'a', 'g', 'start', 'fail']]
  await delays(wide, '500', 'wide')
  await p.toggleSidebar()
  await delays(rail, null, 'rail')
  await p.toggleSidebar()
  await delays(wide, '500', 'wide again')
})

/** Which rows of the time tree show whose time: own, the branch's (inherited while unfolded), or none. */
for (const lang of LANGS) {
  caseTest('SSL-TIME-DT-01', lang, '(' + lang + ') the name and tooltip say the time the row shows right after the path, once: a row\u2019s own, the newest below it on an unfolded parent (inherited) and on a folded one, main\u2019s; none without a time; the state word alone on a row that has one; it stays when a narrow list hides the time and follows a new message; a rail icon, which shows none, says none', async (c) => {
    const S_ = TREE.projectStatus
    const ps = forest([node('own'), node('none'), node('open', {}, [node('openk')]), node('shut', {}, [node('shutk')]), node('start', { projectSessionStatus: S_.starting }), node('fail', { projectSessionStatus: S_.failed })])
    const DAY = 24
    const p = await page(c, ps, { lang, activity: { [TREE.main]: ago(3 * DAY), [sid('own')]: ago(DAY), [sid('open')]: ago(5 * DAY), [sid('openk')]: ago(0.01), [sid('shut')]: ago(5 * DAY), [sid('shutk')]: ago(4 * DAY), [sid('start')]: ago(DAY), [sid('fail')]: ago(DAY) } })
    if (!p) return
    const paths = { openk: 'Project open/Project openk' }
    await feeder(p).set({ [MAIN]: ['unread'], own: ['failed', 'unread'], none: ['unread'], open: ['failed'] })
    const yesterday = { en: 'Yesterday', zh: '昨天' }[lang]
    const states = { start: TREE.copy[lang].starting, fail: TREE.copy[lang].failed }
    const facts = { [MAIN]: ['unread'], own: ['failed', 'unread'], none: ['unread'], open: ['failed'], openk: [], shut: [] }
    const says = async (what) => {
      const rows = await assertRows(p, facts, what, { lang, paths })
      for (const [k, state] of Object.entries(states)) assert.deepEqual([rows[pid(k)].label, rows[pid(k)].tip, rows[pid(k)].time], [rowLabel(pathOf(k), { state }, lang), rowLabel(pathOf(k), { state }, lang), null], what + ': ' + k)
      return rows
    }
    const rows = await says('wide')
    const time = Object.fromEntries(Object.keys(facts).map((k) => [k, timeIn(rows[rowKey(k)])]))
    assert.deepEqual([time.none, time.own], [null, yesterday], 'none, and yesterday\u2019s word')
    assert.deepEqual([rows[pid('open')].expanded, rows[pid('open')].time.kind, time.open], ['true', TREE.inherited, time.openk], 'the unfolded parent\u2019s is inherited')
    assert.deepEqual([rows[pid('shut')].expanded, typeof time.shut, typeof time[MAIN]], ['false', 'string', 'string'], 'the folded parent\u2019s and main\u2019s')
    await p.call('setTreeWidth', 200)
    await says('narrow')
    const g = (await p.call('geometry', [pid('own')]))[pid('own')]
    assert.equal(g.time?.w ?? 0, 0, 'precondition: the narrow list hides the time')
    await p.activity({ [sid('none')]: ago(DAY) })
    assert.equal(timeIn(await p.row(pid('none'))), yesterday, 'precondition: a first message')
    await says('a new message')
    await p.toggleSidebar()
    const icons = await visible(p)
    for (const k of [MAIN, 'own', 'none', 'open']) assert.deepEqual([icons[rowKey(k)].label, icons[rowKey(k)].tip], Array(2).fill(rowLabel(pathOf(k, lang), { facts: facts[k] }, lang)), 'rail: ' + k)
    await noErrors(p)
  })
}

caseTest('SSL-NAME-EP-01', 'nothing else is said', 'with every light on, the list\u2019s visible text is its title, main\u2019s label, names and times only: no legend, no status word', async (c) => {
  const p = await page(c, SCENE_TREE, { activity: Object.fromEntries(SCENE_TREE.map((r) => [r.projectSessionId, ago(1)])) })
  if (!p) return
  await feeder(p, VIA.card).set(SCENE)
  const extra = (await p.call('texts')).filter((t) => !(t.inName || t.inTime || [TREE.copy.en.list, TREE.copy.en.main].includes(t.text)))
  assert.deepEqual(extra.map((t) => t.text), [])
})

// ------------------------------------------------------------------------------------------------ 13. the slot and its shapes
caseTest('SSL-LANE-BVA-01', 'one slot', 'the lane is 12 px wide at one x for main and levels 1 to 5, empty or lit by any light; a starting or start-failed row has none', async (c) => {
  const levels = ['s1', 's2', 's3', 's4', 's5']
  const ps = forest([node('s1', {}, [node('s2', {}, [node('s3', {}, [node('s4', {}, [node('s5')])])])]), node('start', { projectSessionStatus: TREE.projectStatus.starting }), node('fail', { projectSessionStatus: TREE.projectStatus.failed })])
  const p = await page(c, ps, { activity: { [sid('s5')]: ago(1) } })
  if (!p) return
  const keys = [MAIN, ...levels]
  const feed = feeder(p)
  const lanes = async () => { const g = await p.call('geometry', keys.map(rowKey)); return keys.map((k) => g[rowKey(k)].lane) }
  const empty = await lanes()
  for (const [i, lane] of empty.entries()) {
    assert.ok(Math.abs(lane.w - PX.lane) <= PX.epsilon, keys[i] + ' lane width ' + lane.w)
    assert.ok(Math.abs(lane.x - empty[0].x) <= PX.epsilon, keys[i] + ' lane x ' + lane.x + ', main ' + empty[0].x)
  }
  for (const fact of FACTS) {
    await feed.set(Object.fromEntries(keys.map((k) => [k, [fact]])))
    for (const [i, lane] of (await lanes()).entries()) for (const side of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(lane[side] - empty[i][side]) <= PX.epsilon, keys[i] + ' ' + fact + ' moved the lane: ' + show([empty[i], lane]))
  }
  const rows = await visible(p)
  for (const k of ['start', 'fail']) assert.deepEqual([rows[pid(k)].lane, rows[pid(k)].signal], [null, null], k + ' has no lane')
})

/** The approved design's marks: which corner points are painted (12% / 20% in from the mark's box), and the ink. */
const SHAPES = Object.freeze([
  ['failed', 'a rounded square', { outer: true, inner: true }, { light: '#B51C36', dark: '#FF858E' }],
  ['answer', 'a diamond', { outer: false, inner: false }, { light: '#FFCD32', dark: '#FFD455' }],
  ['unread', 'a circle', { outer: false, inner: true }, { light: '#006F40', dark: '#4DDF99' }],
])
/** A CSS ink as a computed colour (a probe's own background would be forced with the rest). */
const inkOf = (hex) => 'rgb(' + hexChannels(hex).join(', ') + ')'
caseTest('SSL-FORCED-DT-01', 'forced colours', 'under the system\u2019s own colours (forced-colors: active) the failed, waiting and unread marks keep their inks and shapes in the slot, repeated on a folded row and on a rail icon, in the light and dark themes; the replying ring stays visible in the slot and on the icon', async (c) => {
  const ps = forest([...FACTS.map((f) => node('own' + f)), ...REPEATED.map((f) => node('p' + f, {}, [node('k' + f)]))])
  const p = await page(c, ps, { activity: quiet(ps) })
  if (!p) return
  await feeder(p, VIA.card).set({ ...Object.fromEntries(FACTS.map((f) => ['own' + f, [f]])), ...Object.fromEntries(REPEATED.map((f) => ['k' + f, [f]])) })
  await p.forcedColors(true)
  assert.equal(await p.tab.evaluate("matchMedia('(forced-colors: active)').matches"), true, 'precondition: forced colours')
  /** One mark by its key and place, against the design. */
  const drawn = async (key, place, [fact, shape, corners, inks]) => {
    for (const [theme, ink] of Object.entries(inks)) {
      await p.call('darkTheme', theme === 'dark')
      const m = await p.mark(pid(key), place)
      const what = fact + ' ' + (place ?? 'slot') + ' ' + theme
      assert.ok(m, what + ': drawn')
      assert.deepEqual({ outer: m.outer, inner: m.inner }, { outer: Array(4).fill(corners.outer), inner: Array(4).fill(corners.inner) }, what + ': ' + shape + ': ' + show(m))
      assert.ok(sameColour(m.colour, inkOf(ink), 3), what + ': ink ' + m.colour + ', expected ' + ink)
    }
  }
  const ring = async (place) => {
    for (const dark of [false, true]) {
      await p.call('darkTheme', dark)
      const m = await p.mark(pid('ownrunning'), place)
      assert.ok(m && m.w >= PX.mark - 1 && m.h >= PX.mark - 1 && !m.centre, 'the ring, ' + (place ?? 'slot') + (dark ? ' dark' : ' light') + ': ' + show(m))
    }
  }
  await ring()
  for (const row of SHAPES) await drawn('own' + row[0], undefined, row)
  for (const row of SHAPES.filter(([f]) => REPEATED.includes(f))) await drawn('p' + row[0], LIGHT[row[0]], row)
  await p.toggleSidebar()
  await ring('badge')
  for (const row of SHAPES) await drawn('own' + row[0], 'badge', row)
  for (const row of SHAPES.filter(([f]) => REPEATED.includes(f))) await drawn('p' + row[0], 'badge', row)
  await noErrors(p)
})
for (const [fact, shape, corners, inks] of SHAPES) {
  caseTest('SSL-SHAPE-DT-01', fact, fact + ' is drawn as ' + shape + ' (told apart without its colour), whole and centred inside the 12 px slot, in the design\u2019s ink in the light and dark themes', async (c) => {
    const p = await page(c, forest([node('a')]))
    if (!p) return
    await feeder(p).set({ a: [fact] })
    for (const [theme, ink] of Object.entries(inks)) {
      await p.call('darkTheme', theme === 'dark')
      const lane = (await p.call('geometry', [pid('a')]))[pid('a')].lane
      const m = await p.mark(pid('a'))
      assert.ok(m, theme + ': something is drawn')
      assert.deepEqual({ outer: m.outer, inner: m.inner }, { outer: Array(4).fill(corners.outer), inner: Array(4).fill(corners.inner) }, theme + ': corners of ' + shape + ': ' + show(m))
      assert.ok(Math.abs(m.w - m.h) <= 2 * PX.epsilon, theme + ': as wide as high: ' + show(m))
      assert.ok(m.x >= -PX.epsilon && m.x + m.w <= lane.w + PX.epsilon, theme + ': inside the slot: ' + show(m))
      assert.ok(Math.abs(m.x + m.w / 2 - lane.w / 2) <= 2 * PX.epsilon, theme + ': centred: ' + show({ m, lane }))
      assert.ok(sameColour(m.colour, await p.call('colour', ink), 3), theme + ': ink ' + m.colour + ', expected ' + ink)
    }
  })
}
