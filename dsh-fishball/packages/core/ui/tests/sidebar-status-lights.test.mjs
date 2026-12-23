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
 * Techniques:
 * - decision tables: the page's lookup of main x the session the asks frame names; all 16 combinations of the four facts (wide en / zh, main, rail); completionFailed x the failed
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
import { FACTS, LIGHT, STATUS, TREE, ago, defaultProject, forest, node, openTree, pid, rowLabel, sameColour, sid, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

const S = TREE.signal
const MAIN = TREE.kind.main
const OLD = 72
const BOLD = 600
const PX = Object.freeze({ epsilon: 0.5, lane: 12 })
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
/** What a wide row must show for its facts: one mark at most, the weight's fact apart, one name for all. */
function expectedRow(facts, label) {
  const light = lightOf(facts)
  return { signal: light, dot: light, marks: light ? 1 : 0, laneHidden: 'true', svg: light === S.error, unread: facts.includes('unread'), label, tip: label, title: null, doubled: [], waiting: null }
}
const seenRow = (r) => r && {
  signal: r.signal, dot: r.lane?.dot ?? null, marks: r.lane?.marks ?? null, laneHidden: r.lane?.hidden ?? null, svg: r.signal === S.error && Boolean(r.lane?.svg),
  unread: r.unread, label: r.label, tip: r.tip, title: r.title, doubled: r.doubled, waiting: r.waiting,
}
/** A rail icon: its corner badge and its seat's hook are the light; no text. */
const expectedIcon = (facts, label) => ({ badge: lightOf(facts), badges: lightOf(facts) ? 1 : 0, seat: lightOf(facts), label, tip: label, title: null, text: '' })
const seenIcon = (r) => r && { badge: r.badge, badges: r.badges, seat: r.seatBadge, label: r.label, tip: r.tip, title: r.title, text: r.text }
const pathOf = (key, lang = 'en') => (key === MAIN ? TREE.copy[lang].main : 'Project ' + key)
/** Each row of rowFacts (row key -> facts; an own path in paths) shows exactly its facts. */
async function assertRows(p, rowFacts, what, { lang = 'en', paths = {}, held = {} } = {}) {
  const rows = await visible(p)
  const keys = Object.keys(rowFacts)
  const label = (k) => rowLabel(paths[k] ?? pathOf(k, lang), { facts: rowFacts[k], held: held[k] }, lang)
  assert.deepEqual(keys.map((k) => [k, seenRow(rows[rowKey(k)])]), keys.map((k) => [k, expectedRow(rowFacts[k], label(k))]), what)
  return rows
}
/** The lit rows (visible), as [row key, light], main first, then in key order. */
async function lit(p, field = 'signal') {
  return (await p.rows()).filter((r) => r[field] !== null || (r.lane?.marks ?? 0) > 0).map((r) => [r.key, r[field]]).sort((a, b) => (a[0] === MAIN ? -1 : b[0] === MAIN ? 1 : a[0].localeCompare(b[0])))
}

// ------------------------------------------------------------------------------------------------ 1. combinations
for (const [lang, via] of [['en', VIA.native], ['zh', VIA.card]]) {
  caseTest('SSL-COMBO-DT-01', lang + ' ' + via, '(' + lang + ', the answer needed ' + (via === VIA.card ? 'by a Fishball card' : 'by DSH') + ') all 16 combinations of replying, failed, needs an answer, unread: the lane (aria-hidden) holds one mark, the first true fact, or none; the row carries the same value; unread alone decides data-fishball-session-unread and the bold name; the aria-label, equal to the tooltip, is the path and every true fact in priority order; no title, no hidden duplicate text; the time stays', async (c) => {
    const keyOf = (i) => 'c' + String(i).padStart(2, '0')
    const ps = forest(COMBOS.map((_f, i) => node(keyOf(i))))
    const p = await page(c, ps, { lang, activity: Object.fromEntries(ps.map((r) => [r.projectSessionId, ago(OLD)])) })
    if (!p) return
    const time = (await p.row(pid(keyOf(0)))).time
    assert.ok(time?.text, 'precondition: a time')
    const rowFacts = Object.fromEntries(COMBOS.map((facts, i) => [keyOf(i), facts]))
    await feeder(p, via).set(rowFacts)
    const rows = await assertRows(p, rowFacts, 'rows', { lang })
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
  caseTest('SSL-COMBO-DT-03', 'rail ' + lang, '(' + lang + ') rail: over all 16 combinations each icon (main and first-level Projects) carries in its corner one badge, the same light by the same priority, or none, and the same aria-label and tooltip; no text and no title', async (c) => {
    const keyOf = (i) => 'c' + String(i).padStart(2, '0')
    const p = await page(c, forest(COMBOS.map((_f, i) => node(keyOf(i)))), { lang, collapsed: true })
    if (!p) return
    const feed = feeder(p, via)
    const rowFacts = Object.fromEntries(COMBOS.map((facts, i) => [keyOf(i), facts]))
    await feed.set(rowFacts)
    let rows = await visible(p)
    assert.equal((await p.describe()).view, TREE.view.rail, 'precondition: the rail')
    assert.deepEqual(Object.keys(rowFacts).map((k) => [k, seenIcon(rows[pid(k)])]), Object.entries(rowFacts).map(([k, f]) => [k, expectedIcon(f, rowLabel(pathOf(k), { facts: f }, lang))]))
    for (const facts of COMBOS) {
      await feed.set({ [MAIN]: facts })
      rows = await visible(p)
      assert.deepEqual(seenIcon(rows[MAIN]), expectedIcon(facts, rowLabel(TREE.copy[lang].main, { facts }, lang)), 'main ' + show(facts))
    }
    await noErrors(p)
  })
}

// ------------------------------------------------------------------------------------------------ 2. priority and change
/** Every ordered pair of two different facts: which arrives first, which second. */
const PAIRS = Object.freeze(FACTS.flatMap((first) => FACTS.filter((f) => f !== first).map((second) => [first, second])))
for (const via of Object.values(VIA)) {
  caseTest('SSL-PRIO-ST-01', via, '(answer ' + via + ') each of the six priority pairs in both arrival orders: the first fact shows its light; when the second arrives the higher one shows; when the higher one clears the lower one shows again', async (c) => {
    const keyOf = ([a, b]) => a + b
    const p = await page(c, forest(PAIRS.map((pair) => node(keyOf(pair)))))
    if (!p) return
    const feed = feeder(p, via)
    const stage = async (what, factsOf) => {
      const rowFacts = Object.fromEntries(PAIRS.map((pair) => [keyOf(pair), factsOf(pair)]))
      await feed.set(rowFacts)
      await assertRows(p, rowFacts, what)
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

caseTest('SSL-COLD-ST-01', 'what the reads find', 'cold sessions light up from their one read: a failed reply below a folded parent is read while hidden and shows when unfolded; a read that ends in an error or needs a migration is asked once, and shows what it returned', async (c) => {
  const p = await page(c, forest([node('par', {}, [node('kid')]), node('hot'), node('err'), node('mig')]), {
    activity: { [sid('par')]: ago(OLD) },
    stored: {
      [sid('kid')]: { values: { [AT]: ago(OLD), [FAILED]: true } }, [sid('hot')]: { values: { [AT]: null, [FAILED]: true } },
      [sid('err')]: { state: TREE.load.error }, [sid('mig')]: { values: { [FAILED]: true }, state: TREE.load.migration },
    },
  })
  if (!p) return
  assert.equal((await p.row(pid('par'))).expanded, 'false', 'precondition: par is folded')
  await assertRows(p, { par: [], hot: ['failed'], err: [], mig: ['failed'] }, 'after the reads')
  await p.click(pid('par'), 'twistie')
  await assertRows(p, { par: [], kid: ['failed'] }, 'unfolded', { paths: { kid: 'Project par/Project kid' } })
  const seen = await p.refreshes()
  for (const k of ['par', 'kid', 'hot', 'err', 'mig']) assert.equal(seen.filter((id) => id === sid(k)).length, 1, k + ' was asked once')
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

// ------------------------------------------------------------------------------------------------ 6. whose light
/** par > kid > deep, beside: sib; the archived arch > archkid; start / fail (no session yet); grp (no session) > grpkid. */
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
  ['a task below a grouping Project', taskCard(pid('grpkid')), 'grpkid'],
  ['a task of the default Project', taskCard(TREE.defaultProject), MAIN],
  ['a task without a Project', taskCard(undefined), MAIN],
  ['a task of a null Project', taskCard(null), MAIN],
  ['a task of an unknown Project', taskCard(pid('nowhere')), MAIN],
  ['a task of an archived Project', taskCard(pid('arch')), MAIN],
  ['a task inside an archived subtree', taskCard(pid('archkid')), MAIN],
  ['a task of a starting Project', taskCard(pid('start')), MAIN],
  ['a task of a Project that failed to start', taskCard(pid('fail')), MAIN],
  ['a task of a Project without a session', taskCard(pid('grp')), MAIN],
  ['a task of a Project with a blank session', taskCard(pid('blank')), MAIN],
  ['a task of a Project in another status', taskCard(pid('stopped')), MAIN],
  ['an archived Project\u2019s own card', ownCard('arch'), MAIN],
  ['the own card of a Project inside an archived subtree', ownCard('archkid'), MAIN],
  ['a starting Project\u2019s own card', ownCard('start'), MAIN],
  ['the own card of a Project\u2019s earlier session', ownCard('kid', { sessionId: 'session-fbtest-earlier' }), MAIN],
])
for (const [label, collapsed] of [['wide', false], ['rail', true]]) {
  caseTest('SSL-ROUTE-DT-01', label, label + ': each card lights exactly one session and no other row, parent, ancestor or viewer: main\u2019s card main; a Project\u2019s own card that Project; a task\u2019s card its Project now; everything without a usable Project row main' + (collapsed ? ' (a deeper Project has no icon: nothing is lit in its place)' : ''), async (c) => {
    const p = await routePage(c, { collapsed })
    if (!p) return
    const seen = []
    const expected = []
    for (const [what, one, target] of ROUTES) {
      await p.asks([one])
      seen.push([what, await lit(p, collapsed ? 'badge' : 'signal')])
      const inRail = target === MAIN || ROUTE_TREE.some((r) => r.id === pid(target) && r.parent_project_id === null)
      expected.push([what, collapsed && !inRail ? [] : [[rowKey(target), S.warning]]])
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

caseTest('SSL-ROUTE-ST-01', 'moves', 'the light follows at once: a task moved to another Project, to the default Project and back; its Project archived (main), its parent archived (main), both restored, its Project\u2019s session replaced; an own card stays with its session until that is no longer the Project\u2019s', async (c) => {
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
  await at('its parent archived', MAIN)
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

caseTest('SSL-ROUTE-ST-03', 'folded target', 'a card of a Project hidden in a folded branch lights no visible row (not its parent, its root nor main) and appears on its own row when unfolded', async (c) => {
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
  caseTest('SSL-FOLD-DT-01', lang, '(' + lang + ') a folded parent shows its own session\u2019s light only; its trailing spinner, count and tone stay as before (native waits, unread and running below); a failed reply or a Fishball card below changes neither them nor the folding, and is not said anywhere on the parent; the name adds the existing hidden-session sentences after the own facts', async (c) => {
    const kidsOf = (row) => node(row.key, {}, [node(row.key + 'k', {}, [node(row.key + 'kg', {}, [node(row.key + 'kgg')])])])
    const each = (pick) => Object.fromEntries(FOLD_ROWS.flatMap((row) => Object.entries(row.kids).filter(([, kid]) => pick(kid) !== undefined).map(([k, kid]) => [sid(row.key + k), pick(kid)])))
    const ps = forest(FOLD_ROWS.map(kidsOf))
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
    const rows = await assertRows(p, facts, 'folded parents', { lang, held: Object.fromEntries(FOLD_ROWS.map((row) => [row.key, row.held ?? {}])) })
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

// ------------------------------------------------------------------------------------------------ 9. rail
caseTest('SSL-RAIL-DT-01', 'no roll-up', 'rail: a session\u2019s facts below an icon (each of the four, and all together) put no badge on it or on main; a grouping icon has none; the icon\u2019s own fact shows whatever is below', async (c) => {
  const below = [...FACTS.map((f) => [f]), [...FACTS]]
  const ps = forest([...below.map((_f, i) => node('r' + i, {}, [node('r' + i + 'k', {}, [node('r' + i + 'kk')])])), node('own', {}, [node('ownk')]), node('g', { projectSessionId: null }, [node('gk')])])
  const p = await page(c, ps, { collapsed: true })
  if (!p) return
  const kids = { ...Object.fromEntries(below.flatMap((facts, i) => [['r' + i + 'k', facts], ['r' + i + 'kk', facts]])), ownk: [...FACTS], gk: [...FACTS] }
  await feeder(p, VIA.card).set({ ...kids, own: ['unread'] })
  const rows = await visible(p)
  assert.ok(rows[pid('g')], 'precondition: the grouping icon is drawn')
  assert.deepEqual(Object.values(rows).filter((r) => r.badge !== null || r.badges > 0 || r.seatBadge !== null).map((r) => [r.key, r.badge]), [[pid('own'), S.done]])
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
  return assert.deepEqual(seenRow(row), expectedRow(facts, rowLabel(TREE.copy.en.main, { facts })), what)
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
    caseTest('SSL-NAME-DT-01', lang + ' ' + label, '(' + lang + ', ' + label + ') the name and tooltip start with project_path, or the name without one; then the state word (Starting, Start failed, Unavailable), then the facts', async (c) => {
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
        path: rowLabel('Root/Branch/Leaf', { facts: ['failed', 'unread'] }, lang), nopath: 'No path', nullpath: 'Null path',
        start: rowLabel('Project start', { state: words.starting }, lang), fail: rowLabel('Project fail', { state: words.failed }, lang),
        gone: rowLabel('Project gone', { state: unavailable, facts: ['unread'] }, lang),
      }
      assert.deepEqual(Object.keys(expected).map((k) => [k, rows[pid(k)].label, rows[pid(k)].tip, rows[pid(k)].title, rows[pid(k)].doubled]), Object.entries(expected).map(([k, text]) => [k, text, text, null, []]))
      await noErrors(p)
    })
  }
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
