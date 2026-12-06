/**
 * The board's cards and summary in a Project (TBQ-*; the lead's requirements of 2026-11-30 A–C, C §4 card; HOME Q1):
 * the summary counts without a bar, the clean board, the read-only board, the row's quote button, running and wake lines,
 * and no board outside the manager's conversation. Quoting is quote-cases; the owner's controls owner-action-cases.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, FIXTURE, HOOK, Q } from './constants.mjs'
import { session } from './page.mjs'
import { P, id, norm, onBoard, openCompleted, ownBy, ownText, rowOf, show } from './board-readers.mjs'

const H = Q.hook
const noBar = (tab) => [tab.byAttr(H.statusBar).length, tab.byAttr(H.segment).length]

export function registerCardCases() {
  caseTest('TBQ-BVA-01', 'summary counts', '(updated, HOME Q1) the Project summary draws no status bar or segment; its counts show each nonzero open count with its label, in the fixed order; no zero or closed status', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo'), P(2, 'in_progress'), P(3, 'awaiting_review'), P(4, 'in_progress'), P(5, 'done'), P(6, 'dropped')])
    const counts = { in_progress: 2, awaiting_review: 1, todo: 1 }
    assert.deepEqual(noBar(tab), [0, 0], 'no status bar, no segment')
    const legends = tab.byAttr(H.legend).filter((n) => [...Q.open, ...Q.closed].includes(n.props[H.legend]))
    assert.deepEqual(legends.map((n) => n.props[H.legend]), Object.keys(counts).sort((a, b) => Q.open.indexOf(a) - Q.open.indexOf(b)), 'the nonzero open statuses, in order')
    for (const n of legends) {
      const [s, text] = [n.props[H.legend], norm(textOf(n))]
      assert.ok(text.includes(String(counts[s])) && text.includes(Q.label[s]), 'legend ' + s + ': ' + show(text))
    }
  })
  for (const [label, tasks] of [['an empty board', []], ['only done and dropped tasks', [P(1, 'done'), P(2, 'dropped')]]]) {
    caseTest('TBQ-EP-02', label, '(updated, HOME Q1) no open task: at Home [data-fishball-board-clean] with the svg fish and "' + Q.copy.clean + '"; no status bar or segment', async (c) => {
      const tab = await onBoard(c, tasks, { open: null })
      assert.ok(tab.byAttr(H.clean)[0], 'no [' + H.clean + ']: ' + tab.text().slice(0, 300))
      assert.equal(tab.byAttr(H.fish)[0]?.tag, HOOK.svg, 'an svg [' + H.fish + ']')
      assert.ok(norm(tab.text()).includes(Q.copy.clean), 'the text "' + Q.copy.clean + '"')
      assert.deepEqual(noBar(tab), [0, 0], 'no status bar, no segment')
    })
  }
  caseTest('TBQ-EP-03', 'read-only', 'A: no input, textarea or select at rest, no removed action, no Edit / Add / Save / Delete / routine button, no "Approve all" or Undo, none of ' + show(Q.copy.gone) + ', no cadence or expiry chip for old routine data', async (c) => {
    const routine = { maxWakesPerDay: 2, minIntervalSeconds: 3600 }
    const tab = await onBoard(c, [P(1, 'in_progress', { sessions: [session(FIXTURE.sessionId(1), { state: 'running' })] }), P(2, 'awaiting_review'), P(3, 'awaiting_review'), P(4, 'todo', { routine })])
    assert.deepEqual(tab.all().filter((n) => ['input', 'textarea', 'select'].includes(n.tag)).map((n) => n.tag), [], 'no form field at rest')
    assert.deepEqual(Q.removedActions.filter((a) => tab.action(a).length > 0), [], 'removed actions')
    const forbidden = /^(Edit|Add task|Add subtask|Add memo|Save|Delete task.*|Delete memo|Save routine|Remove routine|Renew( routine)?)$/
    const buttons = tab.buttons().map((b) => norm(textOf(b)) || String(b.props[HOOK.ariaLabel] ?? ''))
    assert.deepEqual(buttons.filter((t) => forbidden.test(t) || AP.forbidden.test(t)), [], 'editing, bulk or undo buttons')
    for (const text of Q.copy.gone) assert.ok(!tab.text().includes(text), 'shows "' + text + '"')
    assert.deepEqual(ownBy(rowOf(tab, 4), H.limit), [], 'no routine chip')
  })
  caseTest('TBQ-EP-05', 'rows', 'each task row carries data-fishball-task and data-status; its body is one native <button> [data-fishball-quote=id] holding the title and a glyph (svg), with no control inside', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked'), P(2, 'todo', { sessions: [session(FIXTURE.sessionId(2))] }), P(3, 'done')])
    await openCompleted(tab)
    for (const [n, status] of [[1, 'blocked'], [2, 'todo'], [3, 'done']]) {
      assert.equal(rowOf(tab, n)?.props[H.status], status, 'row ' + n + ' data-status')
      const q = tab.byAttr(H.quote, id(n))
      assert.ok(q.length === 1 && q[0].tag === HOOK.button && !['submit', 'reset'].includes(q[0].props.type), 'one native non-form quote button for ' + n)
      assert.ok(norm(textOf(q[0])).includes(FIXTURE.title(n)), 'the title inside: ' + show(textOf(q[0])))
      assert.ok(findAll([q[0]], (x) => x.tag === HOOK.svg).length >= 1, 'a quote glyph inside')
      const inner = findAll(q[0].children ?? [], (x) => ['button', 'input', 'a', 'select', 'textarea'].includes(x.tag) || x.props.role === 'button' || x.props[HOOK.action] !== undefined)
      assert.deepEqual(inner.map((x) => x.tag + ' ' + show(x.props[HOOK.action])), [], 'no control inside the quote button of ' + n)
    }
  })
  /** [label, session states, running count] — BVA 0/1/2 (the plural); idle and unknown never count. */
  for (const [label, states, count] of [['none', ['idle', 'unknown'], 0], ['one', ['running', 'idle'], 1], ['two', ['running', 'running', 'unknown'], 2]]) {
    caseTest('TBQ-BVA-03', label, 'sessions ' + show(states) + ': ' + (count ? '[data-fishball-running] "' + Q.copy.running(count) + '"' : 'no [data-fishball-running]') + '; every session listed with S-<6>, title and a localized state badge', async (c) => {
      const sessions = states.map((state, i) => session(FIXTURE.sessionId(i + 1), { state }))
      const tab = await onBoard(c, [P(1, 'in_progress', { sessions, wake: { state: 'held', reason: 'held' } })])
      const row = rowOf(tab, 1)
      assert.deepEqual(ownBy(row, H.running).map((n) => norm(textOf(n))), count ? [Q.copy.running(count)] : [], 'the running count')
      for (const s of sessions) {
        const line = ownBy(row, H.sessionRow, s.sessionId)[0]
        const text = norm(textOf(line ?? { children: [] }))
        assert.ok(text.includes(Q.copy.shortId(s.sessionId)) && text.includes(s.title), 'short id and title: ' + text)
        const badge = line && ownBy(line, H.sessionState, s.state)[0]
        assert.ok(badge && norm(textOf(badge)).includes(Q.copy.sessionState[s.state]), 'state badge ' + s.state + ': ' + show(badge && textOf(badge)))
      }
    })
  }
  /** [label, wake view, sessions, expected wake text (or null: the element only)] */
  const WAKE_ROWS = [
    ['due', { state: 'due', reason: 'due' }, [], Q.copy.wake.due],
    ['waiting', { state: 'waiting', reason: 'min-interval', nextAt: Date.UTC(2026, 10, 30, 9) }, [], Q.copy.wake.waiting],
    ['unknown', { state: 'unknown', reason: 'unknown' }, [session(FIXTURE.sessionId(1), { state: 'unknown' })], Q.copy.wake.unknown],
    ['paused', { state: 'paused', reason: 'paused' }, [], null],
  ]
  for (const [label, wake, sessions, text] of WAKE_ROWS) {
    caseTest('TBQ-DT-02', label + ', nothing running', 'nothing running and the host\'s wake state ' + wake.state + ': [data-fishball-wake=' + wake.state + ']' + (text ? ' "' + text + '…"' : '') + ', no running count', async (c) => {
      const tab = await onBoard(c, [P(1, 'todo', { sessions, wake })])
      const row = rowOf(tab, 1)
      const line = ownBy(row, H.wake, wake.state)[0]
      assert.ok(line, 'wake line ' + wake.state + ': ' + ownText(row))
      if (text) assert.ok(norm(textOf(line)).includes(text), show(textOf(line)))
      assert.deepEqual(ownBy(row, H.running), [])
    })
  }
  caseTest('TBQ-EP-10', 'other session', 'in a session other than the manager\'s the tab shows no board (no task row, no quote button)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo')], { sessionId: FIXTURE.otherSession })
    assert.deepEqual([tab.byAttr(H.task).length, tab.byAttr(H.quote).length], [0, 0])
  })
}
