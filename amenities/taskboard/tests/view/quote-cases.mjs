/**
 * The read-only Task board tab (TBQ-*; tests/USE-CASES.md "View: the read-only board, quotes, Drop and
 * Reopen"), from the lead's requirements of 2026-11-30 (A–F, with the lead's answers of the same day:
 * the outcome / error lines and their English copy, a failed session's alert) and C §4 alone. page.mjs
 * says how the tab is drawn; the tab gets an inputActions spy (quoteSpy) as DSH's session slot gives it.
 * Techniques: EP (statuses, session states, shared vs not, refusals), BVA (segment widths and the
 * rounding of the average, running counts 0/1/2/3, interval spans), DT (routine gates → chip; running ×
 * wake state → lines), ST (quote insert true / false and again; the inline Drop and Reopen
 * confirmations open → cancel → open → confirm).
 */
import assert from 'node:assert/strict'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { createDom } from 'fishball-test-helpers/fake-dom'
import { BOUND, FIXTURE, GLYPH, HOOK, Q, THEME } from './constants.mjs'
import { board, boardTab, inChromium, quoteSpy, session, task } from './page.mjs'

const show = (v) => JSON.stringify(v)
const H = Q.hook
const id = FIXTURE.id
const norm = (s) => String(s).replace(/[\s\u00a0]+/g, ' ').trim()
const truthy = (v) => v === true || v === 'true'
/** A rendered row: skipped, saying so, where no Chromium exists. */
const tr = (cid, rowName, title, fn) => caseTest(cid, rowName, title, async (c) => {
  if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return }
  await fn(c)
})

// ------------------------------------------------------------------------------- readers
/** The tab with `tasks` delivered on the page stream; options as boardTab. */
async function onBoard(c, tasks, options = {}, extra = {}) {
  const tab = await boardTab(c, options)
  await tab.deliver({ ...board(tasks), ...extra })
  return tab
}
const rowOf = (tab, n) => tab.byAttr(H.task, id(n))[0]
/** A row's own nodes: its subtree without nested task rows. */
function own(row) {
  const out = []
  const visit = (node) => { out.push(node); for (const ch of node.children ?? []) if (typeof ch !== 'string' && ch.props?.[H.task] === undefined) visit(ch) }
  visit(row)
  return out
}
function ownText(row) {
  const text = (node) => (typeof node === 'string' ? node : node.props?.[H.task] !== undefined && node !== row ? '' : (node.children ?? []).map(text).join(''))
  return text(row)
}
const ownBy = (row, name, value) => own(row).filter((n) => n.props?.[name] !== undefined && n.props[name] !== false && (value === undefined || String(n.props[name]) === String(value)))
const quoteOf = (tab, n) => tab.byAttr(H.quote, id(n))[0]
const actionIn = (row, name) => ownBy(row, HOOK.action, name)
/** The Reopen line's one-line input of row `n`, while open. */
const inputOf = (tab, n) => ownBy(rowOf(tab, n), H.reopenInput)[0]
/** The "Completed (n)" toggle, or undefined. */
const SECTION = 'data-fishball-section-toggle'
const sectionToggle = (tab, status) => tab.byAttr(SECTION, status)[0]
async function openCompleted(tab) {
  for (const status of Q.closed) {
    const toggle = sectionToggle(tab, status)
    if (toggle && !truthy(toggle.props[H.expanded])) await tab.press(toggle, status + ' section')
  }
}
/** Whether a node shows a label: its aria-label, its text, or its tooltip stand-in. */
const labelled = (node, label) => [node.props[HOOK.ariaLabel], norm(textOf(node)), node.props['data-fbtest-tooltip'], node.props.title].includes(label)
const summary = (tab) => tab.byAttr(HOOK.summary)[0]
const segments = (tab) => tab.byAttr(H.segment)
const percentOf = (node) => {
  const w = node.props.style?.width
  assert.ok(typeof w === 'string' && w.trim().endsWith('%'), 'segment ' + node.props[H.segment] + ' width is a percentage: ' + show(w))
  return parseFloat(w)
}
const legendOf = (tab, status) => tab.byAttr(H.legend, status)[0]
const meter = (tab) => tab.byAttr(H.average)[0]
const parentOf = (tab, node) => tab.walk().find((e) => e.node === node)?.parent

// A title click starts on its text and bubbles through the button to the card. Calling only
// onClick on the button would miss both duplicate quotes and failures on the card's plain parts.
async function clickRendered(tab, target) {
  const dom = createDom()
  const paths = new Map()
  for (const [index, { node, parent }] of tab.walk().entries()) {
    const path = (paths.get(parent) ?? 'board') + '/' + index
    paths.set(node, path)
    const { ref, onClick, onClickCapture, ...attributes } = node.props
    dom.hostRef(path, node.tag, attributes)
    const element = dom.elementAt(path, node.tag)
    if (onClickCapture) element.addEventListener('click', onClickCapture, true)
    if (onClick) element.addEventListener('click', onClick)
  }
  assert.ok(paths.has(target), 'click target is rendered')
  dom.elementAt(paths.get(target), target.tag).click()
  await tab.settle()
}

const CLICK = Object.freeze({
  chip: 'data-fishball-status',
  statuses: Object.freeze([...Q.open, 'watching', ...Q.closed]),
  review: Object.freeze({ id: 'review-quote', whatToReview: 'Check the quote interaction', resultSummary: 'Review ready' }),
})

// ------------------------------------------------------------------------------- data
const P = (n, status, progress, more = {}) => task(n, { status, progress, ...more })
/** The mock's board (B example): 2 / 1 / 1 / 1 open with progress 60, 25, 90, 25, 0; a done and a dropped at 100. */
const MOCK = () => [P(1, 'in_progress', 60), P(2, 'blocked', 25), P(3, 'awaiting_review', 90), P(4, 'in_progress', 25), P(5, 'todo', 0), P(6, 'done', 100), P(7, 'dropped', 100)]

export function registerQuoteCases() {
  // ================================================================ B: the summary header
  /** [label, tasks, expected counts by open status] — BVA on the segment math. */
  const SEGMENT_ROWS = [
    ['the mock 2/1/1/1', MOCK(), { in_progress: 2, blocked: 1, awaiting_review: 1, todo: 1 }],
    ['one status only', [P(1, 'blocked', 10), P(2, 'blocked', 20)], { blocked: 2 }],
    ['one of each', [P(1, 'todo', 0), P(2, 'awaiting_review', 0), P(3, 'blocked', 0), P(4, 'in_progress', 0)], { in_progress: 1, blocked: 1, awaiting_review: 1, todo: 1 }],
    ['thirds (1 in progress, 2 to do)', [P(1, 'in_progress', 0), P(2, 'todo', 0), P(3, 'todo', 0), P(4, 'done', 0)], { in_progress: 1, todo: 2 }],
    ['a single open task', [P(1, 'todo', 0), P(2, 'dropped', 0)], { todo: 1 }],
  ]
  for (const [label, tasks, counts] of SEGMENT_ROWS) {
    caseTest('TBQ-BVA-01', label, 'the status bar: one segment per occupied status, in the fixed order, data-count = n, width n/total as a percentage, widths summing to 100%; the legend shows each nonzero count with its label', async (c) => {
      const tab = await onBoard(c, tasks)
      assert.equal(tab.byAttr(H.statusBar).length, 1, 'one status bar: ' + tab.text().slice(0, 300))
      const allCounts = { ...counts }
      for (const status of Q.closed) {
        const n = tasks.filter((task) => task.status === status).length
        if (n) allCounts[status] = n
      }
      const total = tasks.length
      const expected = ['awaiting_review', 'in_progress', 'blocked', 'watching', 'todo', ...Q.closed].filter((s) => allCounts[s] > 0)
      const segs = segments(tab)
      assert.deepEqual(segs.map((s) => s.props[H.segment]), expected, 'segments in the fixed order, only nonzero')
      for (const s of segs) {
        const n = allCounts[s.props[H.segment]]
        assert.equal(String(s.props[H.count]), String(n), s.props[H.segment] + ' data-count')
        assert.ok(Math.abs(percentOf(s) - (100 * n) / total) <= Q.widthSumTolerance, s.props[H.segment] + ' width ' + percentOf(s) + ' vs ' + (100 * n) / total)
        assert.ok(contains(tab.byAttr(H.statusBar)[0], s), 'the segment is inside the bar')
      }
      assert.ok(Math.abs(segs.reduce((a, s) => a + percentOf(s), 0) - 100) <= Q.widthSumTolerance, 'widths sum to 100%')
      const legends = Q.open.map((s) => legendOf(tab, s)).filter(Boolean)
      for (const s of expected.filter((status) => Q.open.includes(status))) {
        const item = legendOf(tab, s)
        assert.ok(item, 'legend item ' + s)
        assert.ok(norm(textOf(item)).includes(String(counts[s])) && norm(textOf(item)).includes(Q.label[s]), 'legend ' + s + ': ' + show(textOf(item)))
      }
      const order = tab.walk().map((e) => e.node).filter((n) => legends.includes(n)).map((n) => n.props[H.legend])
      assert.deepEqual(order, expected.filter((s) => order.includes(s)), 'legend in the fixed order')
    })
  }
  /** [label, open progress values, expected aria-valuenow] — BVA on Math.round of the mean. */
  const AVERAGE_ROWS = [
    ['the mock 60/25/90/25/0', null, 40],
    ['0 and 1 → 0.5 rounds up', [0, 1], 1],
    ['0, 0, 1 → 0.33 rounds down', [0, 0, 1], 0],
    ['49 and 50 → 49.5', [49, 50], 50],
    ['a single 100', [100], 100],
    ['a single new task (0)', [0], 0],
  ]
  for (const [label, values, expected] of AVERAGE_ROWS) {
    caseTest('TBQ-BVA-02', label, 'the average of the open tasks\' progress (closed ones excluded, a new task\'s 0 counted): role meter, aria-valuenow = Math.round(mean) = ' + expected + ', text "' + expected + '%"', async (c) => {
      const tasks = values === null ? MOCK() : [...values.map((p, i) => P(i + 1, Q.open[i % Q.open.length], p)), P(90, 'done', 100), P(91, 'dropped', 100)]
      const tab = await onBoard(c, tasks)
      const m = meter(tab)
      assert.ok(m, 'no [' + H.average + ']')
      assert.equal(m.props.role, Q.role.meter)
      assert.equal(String(m.props[H.valueNow]), String(expected), 'aria-valuenow')
      const near = norm(textOf(m)) + ' ' + norm(textOf(parentOf(tab, m) ?? m))
      assert.ok(near.includes(expected + '%'), 'the meter shows "' + expected + '%": ' + show(near))
    })
  }
  caseTest('TBQ-EP-01', 'parents and children', 'an open parent and its open children each count once in the counts and the average', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', 30), P(2, 'todo', 0, { parent: 1 }), P(3, 'in_progress', 90, { parent: 1 })])
    assert.deepEqual(segments(tab).map((s) => [s.props[H.segment], String(s.props[H.count])]), [['in_progress', '1'], ['blocked', '1'], ['todo', '1']])
    assert.equal(String(meter(tab).props[H.valueNow]), '40')
  })
  for (const [label, tasks] of [['an empty board', []]]) {
    caseTest('TBQ-EP-02', label, 'no open task: [data-fishball-board-clean] with the svg fish [data-fishball-fish] and "Well done, board clean"; no average meter; no open-status segment', async (c) => {
      const tab = await onBoard(c, tasks)
      const clean = tab.byAttr(H.clean)[0]
      assert.ok(clean, 'no [' + H.clean + ']: ' + tab.text().slice(0, 300))
      const fish = tab.byAttr(H.fish)[0]
      assert.ok(fish && fish.tag === HOOK.svg, 'an svg [' + H.fish + ']: ' + show(fish?.tag))
      assert.ok(norm(tab.text()).includes(Q.copy.clean), 'the text "' + Q.copy.clean + '"')
      assert.equal(meter(tab), undefined, 'no average meter')
      assert.deepEqual(segments(tab).filter((s) => Q.open.includes(s.props[H.segment])).map((s) => s.props[H.segment]), [], 'no open segment')
      assert.ok(tab.byAttr(H.statusBar).length <= 1, 'at most one (full, done-coloured) bar')
    })
  }

  // ================================================================ A: removed
  caseTest('TBQ-EP-03', 'no editing', 'the board screen offers no editing: no input, textarea or select, no [data-fishball-action=edit] and no Edit / Add task / Save / Delete / routine button', async (c) => {
    const tab = await onBoard(c, [...MOCK(), P(8, 'todo', 0, {})])
    assert.deepEqual(tab.all().filter((n) => ['input', 'textarea', 'select'].includes(n.tag)).map((n) => n.tag), [], 'no form field at rest')
    assert.deepEqual(Q.removedActions.filter((a) => tab.action(a).length > 0), [], 'removed actions')
    const forbidden = /^(Edit|Add task|Add subtask|Add memo|Save|Delete task.*|Delete memo|Save routine|Remove routine|Renew( routine)?)$/
    assert.deepEqual(tab.buttons().map((b) => norm(textOf(b)) || String(b.props[HOOK.ariaLabel] ?? '')).filter((t) => forbidden.test(t)), [], 'editing buttons')
  })
  caseTest('TBQ-EP-04', 'removed copy', 'neither "No limit" nor "Waiting: session running" appears, with running sessions and tasks without a routine', async (c) => {
    const tab = await onBoard(c, [P(1, 'in_progress', 10, { sessions: [session(FIXTURE.sessionId(1), { state: 'running' })] }), P(2, 'todo', 0)])
    for (const text of Q.copy.gone) assert.ok(!tab.text().includes(text), 'shows "' + text + '"')
  })

  // ================================================================ C: cards
  caseTest('TBQ-EP-05', 'rows', 'each task row carries data-fishball-task and data-status; its body is one native <button> [data-fishball-quote=id] holding the title and a glyph (svg), with no control inside', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', 10), P(2, 'todo', 0, { parent: 1, sessions: [session(FIXTURE.sessionId(2))] }), P(3, 'done', 100)])
    await openCompleted(tab)
    for (const [n, status] of [[1, 'blocked'], [2, 'todo'], [3, 'done']]) {
      const row = rowOf(tab, n)
      assert.ok(row, 'row ' + n)
      assert.equal(row.props[H.status], status, 'row ' + n + ' data-status')
      const q = tab.byAttr(H.quote, id(n))
      assert.equal(q.length, 1, 'one quote button for task ' + n)
      assert.equal(q[0].tag, HOOK.button, 'a native button')
      assert.ok(!['submit', 'reset'].includes(q[0].props.type), 'not a form button: ' + q[0].props.type)
      assert.ok(norm(textOf(q[0])).includes(FIXTURE.title(n)), 'the title inside: ' + show(textOf(q[0])))
      assert.ok(findAll([q[0]], (x) => x.tag === HOOK.svg).length >= 1, 'a quote glyph inside')
      const inner = findAll(q[0].children ?? [], (x) => ['button', 'input', 'a', 'select', 'textarea'].includes(x.tag) || x.props.role === 'button' || x.props[HOOK.action] !== undefined)
      assert.deepEqual(inner.map((x) => x.tag + ' ' + show(x.props[HOOK.action])), [], 'no control inside the quote button of ' + n)
    }
  })
  const RUNNING_ROWS = [
    ['none', ['idle', 'unknown'], 0],
    ['one', ['running', 'idle'], 1],
    ['two', ['running', 'running', 'unknown'], 2],
    ['three', ['running', 'running', 'running'], 3],
  ]
  for (const [label, states, count] of RUNNING_ROWS) {
    caseTest('TBQ-BVA-03', label, 'sessions ' + show(states) + ': ' + (count ? '[data-fishball-running] "' + Q.copy.running(count) + '"' : 'no [data-fishball-running]') + '; every session listed with S-<6>, title and a localized state badge', async (c) => {
      const sessions = states.map((state, i) => session(FIXTURE.sessionId(i + 1), { state }))
      const tab = await onBoard(c, [P(1, 'in_progress', 10, { sessions, wake: { state: 'held', reason: 'held' } })])
      const row = rowOf(tab, 1)
      const running = ownBy(row, H.running)
      if (count === 0) assert.deepEqual(running, [], 'no running count')
      else { assert.equal(running.length, 1); assert.equal(norm(textOf(running[0])), Q.copy.running(count)) }
      for (const s of sessions) {
        const line = ownBy(row, H.sessionRow, s.sessionId)[0]
        assert.ok(line, 'session row ' + s.sessionId)
        const text = norm(textOf(line))
        assert.ok(text.includes(Q.copy.shortId(s.sessionId)) && text.includes(s.title), 'short id and title: ' + text)
        const badge = ownBy(line, H.sessionState, s.state)[0]
        assert.ok(badge, 'state badge ' + s.state)
        assert.ok(norm(textOf(badge)).includes(Q.copy.sessionState[s.state]), 'badge text: ' + show(textOf(badge)))
        assert.deepEqual(ownBy(line, H.shared), [], 'not shared')
      }
    })
  }
  caseTest('TBQ-EP-07', 'progress', 'open tasks show their progress percentage; a closed one does not', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', 37), P(2, 'todo', 12), P(3, 'done', 73), P(4, 'dropped', 64)])
    await openCompleted(tab)
    for (const [n, p] of [[1, 37], [2, 12]]) assert.ok(norm(ownText(rowOf(tab, n))).includes(p + '%'), 'task ' + n + ' shows ' + p + '%')
    for (const [n, p] of [[3, 73], [4, 64]]) assert.ok(!norm(ownText(rowOf(tab, n))).includes(p + '%'), 'closed task ' + n + ' shows ' + p + '%')
  })
  // ================================================================ D: quoting
  caseTest('TBQ-ST-02', 'insert true', 'pressing a quote calls insertQuote once with the JSON {id, title} and the Task summary; "Quoted task: <title>" (role status); no request, no navigation; again → a second call', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', 10, { title: FIXTURE.hostileTitle }), P(2, 'todo', 0)])
    const fetches = tab.fetches().length
    const text = JSON.stringify({ id: id(1), title: FIXTURE.hostileTitle })
    await tab.press(quoteOf(tab, 1), 'quote 1')
    assert.deepEqual(tab.quotes.calls, [{ text, summary: { label: Q.copy.taskLabel.en, title: FIXTURE.hostileTitle, detail: id(1), body: text } }])
    assert.deepEqual(JSON.parse(tab.quotes.calls[0].text), { id: id(1), title: FIXTURE.hostileTitle }, 'proper JSON')
    assert.ok(tab.lines(Q.role.status).some((l) => norm(l) === norm(Q.copy.quoted(FIXTURE.hostileTitle))), 'status line: ' + show(tab.lines(Q.role.status)))
    assert.equal(tab.fetches().length, fetches, 'no request: ' + show(tab.fetches().slice(fetches).map((f) => f.method + ' ' + f.path)))
    assert.ok(summary(tab) && tab.action(HOOK.settingsAction).length === 1 && tab.action(HOOK.backAction).length === 0, 'still the board screen')
    await tab.press(quoteOf(tab, 1), 'quote 1 again')
    await tab.press(quoteOf(tab, 2), 'quote 2')
    assert.deepEqual(tab.quotes.calls.map((x) => JSON.parse(x.text).id), [id(1), id(1), id(2)], 'one call per press, in click order')
    assert.equal(tab.fetches().length, fetches, 'still no request')
  })
  for (const [index, status] of CLICK.statuses.entries()) {
    caseTest('TBQ-ST-02', status + ' card clicks', 'title text and plain status chip each add one native quote without a write', async (c) => {
      const n = index + 1
      const fixture = task(n, { status, review: status === 'awaiting_review' ? CLICK.review : undefined })
      const { id: taskId, title } = fixture
      const tab = await onBoard(c, [fixture])
      await openCompleted(tab)
      const fetches = tab.fetches().length
      const text = JSON.stringify({ id: taskId, title })
      const expected = { text, summary: { label: Q.copy.taskLabel.en, title, detail: taskId, body: text } }
      const targets = {
        title: () => findAll(quoteOf(tab, n).children, (node) => node.children.includes(title))[0],
        chip: () => ownBy(rowOf(tab, n), CLICK.chip, status)[0],
      }
      assert.deepEqual(tab.quotes.calls, [], 'loading the card does not quote')
      for (const [label, locate] of Object.entries(targets)) {
        const target = locate()
        assert.ok(target, label + ' click target')
        const before = tab.quotes.calls.length
        await clickRendered(tab, target)
        assert.deepEqual(tab.quotes.calls.slice(before), [expected], label + ' inserts exactly one native quote')
        assert.deepEqual(tab.fetches().slice(fetches), [], label + ' does not request a write')
        assert.deepEqual(tab.world.remoteOther, [], label + ' does not call a host action')
        assert.equal(rowOf(tab, n)?.props[H.status], status, label + ' leaves the card status unchanged')
      }
    })
  }
  caseTest('TBQ-ST-02', 'closed task', 'a closed task in Completed is quotable too', async (c) => {
    const tab = await onBoard(c, [P(1, 'dropped', 0)])
    await openCompleted(tab)
    await tab.press(quoteOf(tab, 1), 'quote closed')
    assert.deepEqual(tab.quotes.calls.map((x) => x.text), [JSON.stringify({ id: id(1), title: FIXTURE.title(1) })])
  })
  caseTest('TBQ-ST-02', 'keyboard', 'Enter or Space on the quote button adds at most one quote each (the native button\'s own activation; no second handler)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo', 0)])
    await tab.key(quoteOf(tab, 1), Q.key.enter)
    assert.ok(tab.quotes.calls.length <= 1, 'Enter: ' + tab.quotes.calls.length)
    const before = tab.quotes.calls.length
    await tab.key(quoteOf(tab, 1), ' ')
    assert.ok(tab.quotes.calls.length - before <= 1, 'Space')
  })
  caseTest('TBQ-EP-09', 'zh', 'with DSH in Chinese the summary label is 任务', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo', 0)], { lang: 'zh' })
    await tab.press(quoteOf(tab, 1), 'quote')
    assert.equal(tab.quotes.calls[0]?.summary?.label, Q.copy.taskLabel.zh, show(tab.quotes.calls))
  })
  for (const [label, quotes] of [['insert false', quoteSpy(false)], ['no inputActions', null]]) {
    caseTest('TBQ-ST-03', label, label + ': "' + Q.copy.quoteRefused + '" (status or alert); no request, the board unchanged', async (c) => {
      const tab = await onBoard(c, [P(1, 'todo', 0), P(2, 'blocked', 5)], { quotes })
      const rows = () => show(tab.byAttr(H.task).map((r) => [r.props[H.task], r.props[H.status]]))
      const [before, fetches] = [rows(), tab.fetches().length]
      await tab.press(quoteOf(tab, 1), 'quote')
      if (quotes) assert.equal(quotes.calls.length, 1, 'insertQuote was asked once')
      const lines = [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
      assert.ok(lines.includes(norm(Q.copy.quoteRefused)), show(lines))
      assert.ok(!lines.some((l) => l.startsWith('Quoted task')), 'no success line')
      assert.deepEqual([rows(), tab.fetches().length], [before, fetches])
    })
  }
  caseTest('TBQ-EP-10', 'other session', 'in a session other than the manager\'s the tab shows no board (no task row, no quote button)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo', 0)], { sessionId: FIXTURE.otherSession })
    assert.deepEqual([tab.byAttr(H.task).length, tab.byAttr(H.quote).length], [0, 0])
  })

  // ================================================================ E: Drop (UI)
  const dropRoute = (tab, answer) => { const bodies = []; tab.answer(Q.route.drop, (call) => { bodies.push(call); return answer(call) }); return bodies }
  const dropOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.drop)
  caseTest('TBQ-EP-11', 'drop buttons', 'each open card has one [data-fishball-action=drop] "Drop task" outside the quote button; closed rows have none', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo', 0), P(2, 'in_progress', 0), P(3, 'blocked', 0), P(4, 'awaiting_review', 0), P(5, 'done', 0), P(6, 'dropped', 0)])
    await openCompleted(tab)
    for (const n of [1, 2, 3, 4]) {
      const [b, more] = dropOf(tab, n)
      assert.ok(b && !more && b.tag === HOOK.button, 'one drop button on ' + n)
      assert.ok(labelled(b, Q.copy.dropLabel), 'labelled "' + Q.copy.dropLabel + '": ' + show(b.props[HOOK.ariaLabel]))
      assert.ok(!contains(quoteOf(tab, n), b), 'not inside the quote button')
    }
    for (const n of [5, 6]) assert.deepEqual(dropOf(tab, n), [], 'no drop on closed ' + n)
  })
  caseTest('TBQ-ST-04', 'open → cancel → open → confirm', 'Drop shows [data-fishball-confirm=drop] with confirm-drop and a cancel in the drop button\'s place; Cancel restores it with no request; Drop again → Confirm POSTs {taskId, expectedVersion} once; the answer\'s board shows the card in Completed and "Task dropped" (status)', async (c) => {
    const t1 = P(1, 'blocked', 20, { version: 7 })
    const tab = await onBoard(c, [t1, P(2, 'todo', 0)])
    const bodies = dropRoute(tab, () => ({ status: 200, json: { ok: true, revision: 9, task: { ...t1, status: 'dropped', version: 8 }, sessions: [] } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    const row = () => rowOf(tab, 1)
    assert.equal(ownBy(row(), H.confirm, 'drop').length, 1, 'inline confirmation')
    assert.equal(actionIn(row(), Q.action.confirmDrop).length, 1, 'confirm-drop')
    assert.deepEqual([dropOf(tab, 1).length, actionIn(row(), Q.action.cancel).length], [0, 1], 'cancel replaces drop')
    await tab.press(actionIn(row(), Q.action.cancel)[0], 'cancel')
    assert.deepEqual([dropOf(tab, 1).length, ownBy(row(), H.confirm).length, bodies.length], [1, 0, 0], 'cancelled, no request')
    await tab.press(dropOf(tab, 1)[0], 'drop again')
    await tab.press(actionIn(row(), Q.action.confirmDrop)[0], 'confirm')
    assert.equal(bodies.length, 1, 'one POST')
    assert.deepEqual([bodies[0].method, bodies[0].json()], [Q.route.post, { taskId: id(1), expectedVersion: 7 }])
    await tab.deliver(board([{ ...t1, status: 'dropped', version: 8 }, P(2, 'todo', 0)]))
    assert.ok(sectionToggle(tab, 'dropped') && rowOf(tab, 1)?.props[H.status] !== 'blocked', 'the card moved into Completed')
    assert.ok(tab.lines(Q.role.status).some((l) => l.includes('Task dropped')), 'outcome line: ' + show([tab.lines(Q.role.status), tab.lines(Q.role.alert)]))
  })
  caseTest('TBQ-ST-04', 'Escape', 'Escape pressed in Drop\'s inline confirmation (on its confirm button, bubbling) cancels it: the drop button is back, no request (the lead\'s review, 2026-11-30)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo', 0)])
    const bodies = dropRoute(tab, () => ({ status: 500, json: { ok: false } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    await tab.keyBubbling(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], Q.key.escape)
    assert.deepEqual([dropOf(tab, 1).length, ownBy(rowOf(tab, 1), H.confirm).length, bodies.length], [1, 0, 0])
  })
  caseTest('TBQ-EP-12', 'failed sessions', 'a drop answer with sessions that could not be stopped: an alert line naming each such session by S-<6>', async (c) => {
    const [a, b, ok] = [FIXTURE.sessionId(1), FIXTURE.sessionId(2), FIXTURE.sessionId(3)]
    const t1 = P(1, 'in_progress', 0, { sessions: [session(a), session(b), session(ok)] })
    const tab = await onBoard(c, [t1])
    dropRoute(tab, () => ({ status: 200, json: { ok: true, revision: 2, task: { ...t1, status: 'dropped', sessions: [] }, sessions: [a, b, ok].map((s, i) => ({ bindingId: 'b-' + s, sessionId: s, targetId: FIXTURE.targetId, outcome: i < 2 ? 'failed' : 'released' })) } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], 'confirm')
    const alert = tab.lines(Q.role.alert).find((l) => l.includes(Q.copy.shortId(a)))
    assert.ok(alert && alert.includes(Q.copy.shortId(b)), 'alert naming both: ' + show(tab.lines(Q.role.alert)))
    assert.ok(!alert.includes(Q.copy.shortId(ok)), 'not the released one')
  })
  for (const [label, status, code] of [['stale', 409, 'stale'], ['not allowed', 409, 'STATUS_TRANSITION_NOT_ALLOWED'], ['unavailable', 503, 'board-unavailable']]) {
    caseTest('TBQ-EP-13', label, 'a drop refused ' + status + ' ' + code + ' shows a non-empty error line (role alert)' + (code === 'stale' ? ' with the stale copy' : ''), async (c) => {
      const tab = await onBoard(c, [P(1, 'todo', 0)])
      dropRoute(tab, () => ({ status, json: { ok: false, code } }))
      await tab.press(dropOf(tab, 1)[0], 'drop')
      await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], 'confirm')
      const alerts = tab.lines(Q.role.alert)
      assert.ok(alerts.length >= 1, 'an error line')
      if (code === 'stale') assert.ok(alerts.some((l) => norm(l).includes('the board changed meanwhile')), show(alerts))
      assert.ok(!tab.lines(Q.role.status).some((l) => l.includes('Task dropped')), 'no success line')
    })
  }

  // ================================================================ F: Reopen (UI)
  const reopenRoute = (tab, answer) => { const bodies = []; tab.answer(Q.route.reopen, (call) => { bodies.push(call); return answer(call) }); return bodies }
  const reopenOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.reopen)
  const reopened = (t) => () => ({ status: 200, json: { ok: true, revision: 3, task: { ...t, status: 'todo', version: t.version + 1 } } })
  caseTest('TBQ-EP-14', 'reopen buttons', 'each closed row in Completed has one [data-fishball-action=reopen] "Reopen task"; open cards have none', async (c) => {
    const tab = await onBoard(c, [P(1, 'done', 0), P(2, 'dropped', 0), P(3, 'todo', 0), P(4, 'blocked', 0)])
    await openCompleted(tab)
    for (const n of [1, 2]) {
      const [b, more] = reopenOf(tab, n)
      assert.ok(b && !more && b.tag === HOOK.button && labelled(b, Q.copy.reopenLabel), 'reopen on ' + n + ': ' + show(b?.props[HOOK.ariaLabel]))
      assert.ok(!contains(quoteOf(tab, n), b), 'not inside the quote button')
    }
    for (const n of [3, 4]) assert.deepEqual(reopenOf(tab, n), [])
  })
  caseTest('TBQ-ST-05', 'open → cancel → open → confirm', 'Reopen shows the one-line input (a placeholder) and confirm-reopen, a cancel in its place; Cancel closes it with no request; again, type, Confirm POSTs {taskId, expectedVersion, instruction} once; "Task reopened" (status)', async (c) => {
    const t1 = P(1, 'done', 100, { version: 4 })
    const tab = await onBoard(c, [t1])
    const bodies = reopenRoute(tab, reopened(t1))
    await openCompleted(tab)
    await tab.press(reopenOf(tab, 1)[0], 'reopen')
    const input = inputOf(tab, 1)
    assert.ok(input && input.tag === 'input', 'a one-line <input>: ' + show(input?.tag))
    assert.equal(input.props[H.placeholder], Q.copy.reopenPlaceholder, 'the placeholder')
    assert.deepEqual([actionIn(rowOf(tab, 1), Q.action.confirmReopen).length, reopenOf(tab, 1).length, actionIn(rowOf(tab, 1), Q.action.cancel).length], [1, 0, 1])
    await tab.press(actionIn(rowOf(tab, 1), Q.action.cancel)[0], 'cancel')
    assert.deepEqual([inputOf(tab, 1), reopenOf(tab, 1).length, bodies.length], [undefined, 1, 0])
    await tab.press(reopenOf(tab, 1)[0], 'reopen again')
    await tab.type(inputOf(tab, 1), Q.copy.instruction)
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmReopen)[0], 'confirm')
    assert.equal(bodies.length, 1)
    assert.deepEqual([bodies[0].method, bodies[0].json()], [Q.route.post, { taskId: id(1), expectedVersion: 4, instruction: Q.copy.instruction }])
    await tab.deliver(board([{ ...t1, status: 'todo', version: 5 }]))
    assert.ok(tab.lines(Q.role.status).some((l) => l.includes('Task reopened')), 'outcome line: ' + show([tab.lines(Q.role.status), tab.lines(Q.role.alert)]))
  })
  // B (the user, 2026-11-30): changed from "Enter in the empty input confirms": the instruction is required, so a
  // blank line disables confirm-reopen and Enter sends nothing; one character enables it and Enter confirms.
  const confirmReopenOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.confirmReopen)[0]
  for (const [label, value] of Q.copy.blank) {
    caseTest('TBQ-ST-05', 'Enter, ' + label, 'with the line ' + label + ' confirm-reopen is disabled and Enter sends no request; typing an instruction enables it and Enter POSTs it once', async (c) => {
      const t1 = P(1, 'dropped', 0)
      const tab = await onBoard(c, [t1])
      const bodies = reopenRoute(tab, reopened(t1))
      await openCompleted(tab)
      await tab.press(reopenOf(tab, 1)[0], 'reopen')
      if (value !== '') await tab.type(inputOf(tab, 1), value)
      assert.ok(truthy(confirmReopenOf(tab, 1)?.props.disabled), 'confirm disabled while blank: ' + show(confirmReopenOf(tab, 1)?.props.disabled))
      await tab.keyBubbling(inputOf(tab, 1), Q.key.enter)
      assert.equal(bodies.length, 0, 'Enter on a blank line sends nothing')
      await tab.type(inputOf(tab, 1), Q.copy.instruction)
      assert.ok(!truthy(confirmReopenOf(tab, 1)?.props.disabled), 'confirm enabled with an instruction')
      await tab.keyBubbling(inputOf(tab, 1), Q.key.enter)
      assert.equal(bodies.length, 1, 'Enter confirms')
      assert.deepEqual(bodies[0].json(), { taskId: id(1), expectedVersion: 1, instruction: Q.copy.instruction })
    })
  }
  caseTest('TBQ-ST-05', 'Escape', 'Escape in the input closes it without a request; the reopen button is back', async (c) => {
    const tab = await onBoard(c, [P(1, 'done', 0)])
    const bodies = reopenRoute(tab, reopened(P(1, 'done', 0)))
    await openCompleted(tab)
    await tab.press(reopenOf(tab, 1)[0], 'reopen')
    await tab.type(inputOf(tab, 1), 'fbtest never sent')
    await tab.keyBubbling(inputOf(tab, 1), Q.key.escape)
    assert.deepEqual([inputOf(tab, 1), reopenOf(tab, 1).length, bodies.length], [undefined, 1, 0])
  })
  // Updated, ST31: Reopen no longer refuses SESSIONS_STILL_RUNNING (a closed task has no sessions); the 409 row is
  // STATUS_TRANSITION_NOT_ALLOWED (an open task, C §3.1 Reopen).
  for (const [label, status, code] of [['stale', 409, 'stale'], ['not allowed', 409, 'STATUS_TRANSITION_NOT_ALLOWED'], ['bad instruction', 400, 'invalid-input']]) {
    caseTest('TBQ-EP-15', label, 'a reopen refused ' + status + ' ' + code + ' shows a non-empty error line (role alert)', async (c) => {
      const tab = await onBoard(c, [P(1, 'done', 0)])
      reopenRoute(tab, () => ({ status, json: { ok: false, code, ...(status === 400 ? { field: 'instruction' } : {}) } }))
      await openCompleted(tab)
      await tab.press(reopenOf(tab, 1)[0], 'reopen')
      await tab.type(inputOf(tab, 1), Q.copy.instruction)
      await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmReopen)[0], 'confirm')
      assert.ok(tab.lines(Q.role.alert).length >= 1, 'an error line: ' + show(tab.lines(Q.role.status)))
      assert.ok(!tab.lines(Q.role.status).some((l) => l.includes('Task reopened')), 'no success line')
    })
  }

  // ================================================================ R: the Reopen glyph (EP over the rows, ST, BVA)
  // GLYPH (the user, 2026-11-30, design B): Reopen draws the mirrored Refresh glyph inside an aria-hidden wrapper;
  // Drop keeps the Archive tray; Cancel keeps Close; the Unarchive tray is gone. Test reading: "mirrored" = the product
  // of the horizontal scales (transform, scale) from the glyph up to its button is negative, rendered.
  const glyphsIn = (nodes) => findAll(nodes, (n) => n.tag === HOOK.svg && String(n.props[STAND_IN.primitive] ?? '').startsWith(GLYPH.prefix))
  const glyphNames = (node) => glyphsIn([node]).map((n) => n.props[STAND_IN.primitive])
  /** Board-wide: no Unarchive glyph, and every Refresh glyph sits in a reopen button (never in Drop, Approve, Cancel…). */
  function assertBoardGlyphs(tab) {
    const all = glyphsIn(tab.tree())
    const name = (n) => n.props[STAND_IN.primitive]
    assert.deepEqual(all.filter((n) => name(n) === GLYPH.retired).length, 0, 'no ' + GLYPH.retired + ' on the board')
    const reopens = tab.action(Q.action.reopen)
    const stray = all.filter((n) => name(n) === GLYPH.reopen && !reopens.some((b) => contains(b, n)))
    assert.deepEqual(stray.length, 0, GLYPH.reopen + ' outside a reopen button')
  }
  /** Row `n`'s reopen button: one, aria-label and hover tooltip "Reopen task", exactly the Refresh glyph, inside an aria-hidden wrapper. */
  async function assertReopenGlyph(tab, n) {
    const [b, more] = reopenOf(tab, n)
    assert.ok(b && !more && b.tag === HOOK.button, 'one reopen button on ' + n)
    assert.equal(b.props[HOOK.ariaLabel], Q.copy.reopenLabel, 'accessible name')
    assert.deepEqual(glyphNames(b), [GLYPH.reopen], 'its glyph')
    const parents = new Map(tab.walk().map(({ node, parent }) => [node, parent]))
    let hidden = false
    for (let at = parents.get(glyphsIn([b])[0]); at && at !== b; at = parents.get(at)) hidden ||= truthy(at.props['aria-hidden'])
    assert.ok(hidden, 'the glyph sits inside an aria-hidden wrapper within the button')
    await tab.hover(b)
    const tips = tab.all().filter((x) => x.props.role === HOOK.tooltipRole).map((x) => norm(textOf(x)))
    assert.ok(tips.includes(Q.copy.reopenLabel), 'tooltip on hover: ' + show(tips))
  }
  /** [label, tasks, whether task 1 sits in Completed] — task 1 is closed and offers Reopen. */
  const REOPEN_GLYPH_ROWS = [
    ['done row', [P(1, 'done', 100), P(2, 'todo', 0)], true],
    ['dropped row', [P(1, 'dropped', 0), P(2, 'in_progress', 10)], true],
    ['closed parent with an open child', [P(1, 'done', 100), P(2, 'todo', 0, { parent: 1 })], true],
  ]
  for (const [label, tasks, grouped] of REOPEN_GLYPH_ROWS) {
    caseTest('TBRI-EP-01', label, 'the ' + label + '\'s Reopen ("' + Q.copy.reopenLabel + '", name and tooltip) draws only ' + GLYPH.reopen + ', inside an aria-hidden wrapper; no ' + GLYPH.retired + ' anywhere on the board', async (c) => {
      const tab = await onBoard(c, tasks)
      if (grouped) await openCompleted(tab)
      await assertReopenGlyph(tab, 1)
      assertBoardGlyphs(tab)
    })
  }
  for (const [label, status] of [['open card', 'in_progress'], ['awaiting-review card', 'awaiting_review']]) {
    caseTest('TBRI-EP-02', label, 'the ' + label + '\'s Drop ("' + Q.copy.dropLabel + '") keeps ' + GLYPH.drop + ' and no ' + GLYPH.reopen + '; no Refresh or Unarchive glyph elsewhere on the card', async (c) => {
      const tab = await onBoard(c, [P(1, status, 50)])
      const [b] = dropOf(tab, 1)
      assert.ok(b && labelled(b, Q.copy.dropLabel), 'the drop button')
      assert.deepEqual(glyphNames(b), [GLYPH.drop], 'its glyph')
      assertBoardGlyphs(tab)
    })
  }
  caseTest('TBRI-ST-01', 'reopen → cancel → reopen', 'pressing Reopen turns the slot into Cancel drawing ' + GLYPH.cancel + ' (no Refresh glyph left in the row); Cancel brings back Reopen with ' + GLYPH.reopen, async (c) => {
    const tab = await onBoard(c, [P(1, 'done', 100)])
    await openCompleted(tab)
    await tab.press(reopenOf(tab, 1)[0], 'reopen')
    const [cancel] = actionIn(rowOf(tab, 1), Q.action.cancel)
    assert.ok(cancel, 'cancel in the slot')
    assert.deepEqual(glyphNames(cancel), [GLYPH.cancel], 'cancel glyph')
    assert.deepEqual(glyphsIn([rowOf(tab, 1)]).filter((n) => n.props[STAND_IN.primitive] === GLYPH.reopen).length, 0, 'no Refresh glyph while open')
    await tab.press(cancel, 'cancel')
    assert.deepEqual(glyphNames(reopenOf(tab, 1)[0]), [GLYPH.reopen], 'Reopen is back with its glyph')
    assertBoardGlyphs(tab)
  })
  /** Page-side probe (plain source): the glyph's box in row `task`'s reopen button and the sign of its horizontal scale. */
  const glyphProbe = (arg) => {
    const b = document.querySelector('[data-fishball-task="' + arg.task + '"] [data-fishball-action="' + arg.action + '"]')
    const svg = b?.querySelector(arg.svg)
    if (!svg) return null
    let sign = 1
    for (let el = svg; el && el !== b.parentElement; el = el.parentElement) {
      const s = getComputedStyle(el)
      if (s.transform && s.transform !== 'none') sign *= Math.sign(new DOMMatrixReadOnly(s.transform).a)
      if (s.scale && s.scale !== 'none') sign *= Math.sign(parseFloat(s.scale))
    }
    const r = svg.getBoundingClientRect()
    return { width: r.width, height: r.height, mirrored: sign < 0 }
  }
  tr('TBRI-BVA-01', BOUND.tabPx + ' px', 'rendered (light, ' + BOUND.tabPx + ' px): the done row\'s Reopen glyph is ' + GLYPH.px + ' × ' + GLYPH.px + ' px (±' + BOUND.samePx + ') and mirrored horizontally', async (c) => {
    const tab = await onBoard(c, [P(1, 'done', 100)])
    await openCompleted(tab)
    const svg = HOOK.svg + '[' + STAND_IN.primitive + '="' + GLYPH.reopen + '"]'
    const drawn = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(glyphProbe, { task: id(1), action: Q.action.reopen, svg }))
    assert.ok(drawn, 'the Refresh glyph is drawn in the reopen button')
    assert.ok(Math.abs(drawn.width - GLYPH.px) <= BOUND.samePx && Math.abs(drawn.height - GLYPH.px) <= BOUND.samePx, 'size: ' + show(drawn))
    assert.ok(drawn.mirrored, 'mirrored horizontally: ' + show(drawn))
  })

  // ================================================================ A 4: settings keeps its content
  caseTest('TBQ-EP-16', 'settings', 'settings keeps the model picker, Resume (paused) and Enable imported tasks (the board view\'s imported.held > 0, as the host computes it)', async (c) => {
    const held = { ...P(1, 'todo', 0), hold: true }
    const tab = await onBoard(c, [held], {}, { paused: { reason: 'owner-stop', at: 1 }, imported: { source: 'fbtest', sourceRevision: 1, fingerprint: 'fbtest', at: 1, held: 1 } })
    await tab.press(tab.action(HOOK.settingsAction)[0], 'gear')
    const screen = tab.byAttr(HOOK.settingsScreen)[0]
    assert.ok(screen, 'settings opened')
    assert.equal(tab.byAttr(HOOK.updaterModel, undefined, [screen]).length, 1, 'model picker')
    const names = tab.buttons([screen]).map((b) => norm(textOf(b)) || String(b.props[HOOK.ariaLabel] ?? ''))
    assert.ok(names.includes('Resume'), 'Resume: ' + show(names))
    assert.ok(names.includes('Enable imported tasks'), 'Enable imported tasks: ' + show(names))
  })

  // ================================================================ E/F: the way back sits where the control was (rendered)
  const boxProbe = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }
  const sameBox = (a, b) => ['left', 'top', 'width', 'height'].filter((k) => Math.abs(a[k] - b[k]) > BOUND.samePx).map((k) => k + ' ' + a[k] + ' vs ' + b[k])
  const sel = (action) => '[' + HOOK.action + '="' + action + '"]'
  for (const width of BOUND.widths) {
    for (const [label, tasks, opener, before, needsGroup] of [
      ['drop', [P(1, 'blocked', 20)], Q.action.drop, Q.action.drop, false],
      ['reopen', [P(1, 'done', 100)], Q.action.reopen, Q.action.reopen, true],
    ]) {
      tr('TBQ-BVA-04', label + ' ' + width + ' px', 'at a ' + width + ' px tab the cancel button of the inline ' + label + ' confirmation has the ' + label + ' button\'s box (±' + BOUND.samePx + ' px)', async (c) => {
        const tab = await onBoard(c, tasks)
        if (needsGroup) await openCompleted(tab)
        const at = await inChromium(tab, { theme: THEME.light, width }, (page) => page.evaluate(boxProbe, sel(before)))
        await tab.press(actionIn(rowOf(tab, 1), opener)[0], label)
        const cancel = await inChromium(tab, { theme: THEME.light, width }, (page) => page.evaluate(boxProbe, sel(Q.action.cancel)))
        assert.ok(at && cancel, 'drawn: ' + show([at, cancel]))
        assert.deepEqual(sameBox(cancel, at), [], label + ' ' + show(at) + ' cancel ' + show(cancel))
      })
    }
  }
}
