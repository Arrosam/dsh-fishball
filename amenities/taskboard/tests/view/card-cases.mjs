/**
 * The board's cards and summary in a Project (TBQ-BVA-01..03, EP-02..05, EP-08..10, DT-01, DT-02, EP-16; tests/USE-CASES.md
 * "View"): counts without a bar, the clean board, no editing, the row's quote button, running and wake lines, Completed,
 * settings. Split from quote-cases.mjs by area (quoting: quote-cases; Drop / Reopen controls: owner-action-cases).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DISCLOSE, FIXTURE, HOOK, MOTION, Q } from './constants.mjs'
import { board, session, task } from './page.mjs'
import { CLOSED_SECTIONS, H, MOCK, P, completedCount, id, legendOf, norm, onBoard, openCompleted, own, ownBy, ownText, rowOf, sectionToggle, segments, show, summary } from './board-readers.mjs'
import { assertCloses, assertOpens, reducedMotion } from './motion-cases.mjs'

export function registerCardCases() {
  // ================================================================ B: the summary header
  /** [label, tasks, expected counts by open status] — BVA on the segment math. */
  const SEGMENT_ROWS = [
    ['the mock 2/1/1/1', MOCK(), { in_progress: 2, blocked: 1, awaiting_review: 1, todo: 1 }],
    ['one status only', [P(1, 'blocked'), P(2, 'blocked')], { blocked: 2 }],
    ['one of each', [P(1, 'todo'), P(2, 'awaiting_review'), P(3, 'blocked'), P(4, 'in_progress')], { in_progress: 1, blocked: 1, awaiting_review: 1, todo: 1 }],
    ['thirds (1 in progress, 2 to do)', [P(1, 'in_progress'), P(2, 'todo'), P(3, 'todo'), P(4, 'done')], { in_progress: 1, todo: 2 }],
    ['a single open task', [P(1, 'todo'), P(2, 'dropped')], { todo: 1 }],
  ]
  for (const [label, tasks, counts] of SEGMENT_ROWS) {
    // Updated, HOME Q1 (the owner, 2026-12-05): the stacked status bar is removed everywhere; the summary keeps the counts.
    caseTest('TBQ-BVA-01', label, '(updated, HOME Q1) the Project summary draws no status bar and no segment; its counts show each nonzero open count with its label, in the fixed order', async (c) => {
      const tab = await onBoard(c, tasks)
      assert.deepEqual([tab.byAttr(H.statusBar).length, segments(tab).length], [0, 0], 'no status bar, no segment')
      const expected = Q.open.filter((s) => (counts[s] ?? 0) > 0)
      const legends = Q.open.map((s) => legendOf(tab, s)).filter(Boolean)
      for (const s of expected) {
        const item = legendOf(tab, s)
        assert.ok(item, 'legend item ' + s)
        assert.ok(norm(textOf(item)).includes(String(counts[s])) && norm(textOf(item)).includes(Q.label[s]), 'legend ' + s + ': ' + show(textOf(item)))
      }
      const order = tab.walk().map((e) => e.node).filter((n) => legends.includes(n)).map((n) => n.props[H.legend])
      assert.deepEqual(order, Q.open.filter((s) => order.includes(s)), 'legend in the fixed order')
      for (const s of Q.closed) assert.equal(legendOf(tab, s), undefined, 'no ' + s + ' legend item')
    })
  }
  for (const [label, tasks] of [['an empty board', []], ['only done and dropped tasks', [P(1, 'done'), P(2, 'dropped')]]]) {
    caseTest('TBQ-EP-02', label, '(updated, HOME Q1) no open task: at Home [data-fishball-board-clean] with the svg fish [data-fishball-fish] and "Well done, board clean"; no status bar or segment', async (c) => {
      const tab = await onBoard(c, tasks, { open: null })
      const clean = tab.byAttr(H.clean)[0]
      assert.ok(clean, 'no [' + H.clean + ']: ' + tab.text().slice(0, 300))
      const fish = tab.byAttr(H.fish)[0]
      assert.ok(fish && fish.tag === HOOK.svg, 'an svg [' + H.fish + ']: ' + show(fish?.tag))
      assert.ok(norm(tab.text()).includes(Q.copy.clean), 'the text "' + Q.copy.clean + '"')
      assert.deepEqual([tab.byAttr(H.statusBar).length, segments(tab).length], [0, 0], 'no status bar, no segment')
    })
  }

  // ================================================================ A: removed
  caseTest('TBQ-EP-03', 'no editing', 'the board screen offers no editing: no input, textarea or select, no [data-fishball-action=edit] and no Edit / Add task / Save / Delete / routine button', async (c) => {
    const tab = await onBoard(c, [...MOCK(), P(8, 'todo', { routine: { maxWakesPerDay: 2 } })])
    assert.deepEqual(tab.all().filter((n) => ['input', 'textarea', 'select'].includes(n.tag)).map((n) => n.tag), [], 'no form field at rest')
    assert.deepEqual(Q.removedActions.filter((a) => tab.action(a).length > 0), [], 'removed actions')
    const forbidden = /^(Edit|Add task|Add subtask|Add memo|Save|Delete task.*|Delete memo|Save routine|Remove routine|Renew( routine)?)$/
    assert.deepEqual(tab.buttons().map((b) => norm(textOf(b)) || String(b.props[HOOK.ariaLabel] ?? '')).filter((t) => forbidden.test(t)), [], 'editing buttons')
  })
  caseTest('TBQ-EP-04', 'removed copy', 'neither "No limit" nor "Waiting: session running" appears, with running sessions and tasks without a routine', async (c) => {
    const tab = await onBoard(c, [P(1, 'in_progress', { sessions: [session(FIXTURE.sessionId(1), { state: 'running' })] }), P(2, 'todo')])
    for (const text of Q.copy.gone) assert.ok(!tab.text().includes(text), 'shows "' + text + '"')
  })

  // ================================================================ C: cards
  caseTest('TBQ-EP-05', 'rows', 'each task row carries data-fishball-task and data-status; its body is one native <button> [data-fishball-quote=id] holding the title and a glyph (svg), with no control inside', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked'), P(2, 'todo', { sessions: [session(FIXTURE.sessionId(2))] }), P(3, 'done')])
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
  caseTest('TBQ-DT-01', 'legacy routine', 'old routine data no longer renders cadence or expiry chips', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo', { routine: { maxWakesPerDay: 2, minIntervalSeconds: 3600 } })])
    assert.deepEqual(ownBy(rowOf(tab, 1), H.limit), [])
  })
  /** [label, session states, running count] — BVA 0/1/2/3; idle and unknown never count. */
  const RUNNING_ROWS = [
    ['none', ['idle', 'unknown'], 0],
    ['one', ['running', 'idle'], 1],
    ['two', ['running', 'running', 'unknown'], 2],
    ['three', ['running', 'running', 'running'], 3],
  ]
  for (const [label, states, count] of RUNNING_ROWS) {
    caseTest('TBQ-BVA-03', label, 'sessions ' + show(states) + ': ' + (count ? '[data-fishball-running] "' + Q.copy.running(count) + '"' : 'no [data-fishball-running]') + '; every session listed with S-<6>, title and a localized state badge', async (c) => {
      const sessions = states.map((state, i) => session(FIXTURE.sessionId(i + 1), { state }))
      const tab = await onBoard(c, [P(1, 'in_progress', { sessions, wake: { state: 'held', reason: 'held' } })])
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
  caseTest('TBQ-EP-08', 'Completed', '(updated, V3) the Done and Dropped sections count the folder\'s own closed tasks and start collapsed', async (c) => {
    const tab = await onBoard(c, [P(1, 'done'), P(2, 'dropped'), P(3, 'done'), P(4, 'todo')])
    assert.equal(completedCount(tab), 3, 'three closed tasks across Done and Dropped')
    for (const status of CLOSED_SECTIONS) assert.equal(String(sectionToggle(tab, status)?.props[H.expanded]), 'false', status + ' starts collapsed')
  })
  // DISCLOSE (change A): a condensed (closed) task's details disclosure. Test data: a done task with a note to disclose.
  for (const reduced of [false, true]) {
    caseTest('TBM-ST-02', reduced ? 'details, reduced motion' : 'details', 'a done row\'s details toggle opens [' + DISCLOSE.hook.details + '] (' + (reduced ? 'shown' : 'wearing ' + MOTION.cls.expand) + ') and closes it: aria-expanded false at once, ' + (reduced ? 'the region removed at once' : 'the region kept wearing ' + MOTION.cls.collapse + ', then removed'), async (c) => {
      const tab = await onBoard(c, [P(1, 'done', { note: 'fbtest details note' })], reduced ? { media: reducedMotion } : {})
      await openCompleted(tab)
      const details = () => ownBy(rowOf(tab, 1), DISCLOSE.hook.details)
      const d = {
        what: 'the done row\'s details',
        control: () => own(rowOf(tab, 1)).find((n) => n.tag === HOOK.button && n.props[DISCLOSE.hook.expanded] !== undefined),
        region: () => [DISCLOSE.hook.details, undefined],
        shown: () => details().length > 0,
        closed: () => details().length === 0,
      }
      assert.ok(d.control() && !d.shown(), 'precondition: a details toggle, closed')
      await assertOpens(tab, d, () => tab.press(d.control(), 'details toggle'), reduced)
      await assertCloses(tab, d, () => tab.press(d.control(), 'details toggle'), reduced)
    })
  }
  caseTest('TBQ-EP-10', 'other session', 'in a session other than the manager\'s the tab shows no board (no task row, no quote button)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo')], { sessionId: FIXTURE.otherSession })
    assert.deepEqual([tab.byAttr(H.task).length, tab.byAttr(H.quote).length], [0, 0])
  })

  // ================================================================ A 4: settings keeps its content
  caseTest('TBQ-EP-16', 'settings', '(updated, V3) settings keeps the model picker and Resume (paused); Enable imported tasks is gone', async (c) => {
    // Updated, DIR: the Settings gear is on Home only.
    const tab = await onBoard(c, [P(1, 'todo')], { open: null }, { paused: { reason: 'owner-stop', at: 1 } })
    await tab.press(tab.action(HOOK.settingsAction)[0], 'gear')
    const screen = tab.byAttr(HOOK.settingsScreen)[0]
    assert.ok(screen, 'settings opened')
    assert.equal(tab.byAttr(HOOK.updaterModel, undefined, [screen]).length, 1, 'model picker')
    const names = tab.buttons([screen]).map((b) => norm(textOf(b)) || String(b.props[HOOK.ariaLabel] ?? ''))
    assert.ok(names.includes('Resume'), 'Resume: ' + show(names))
    assert.ok(!names.includes('Enable imported tasks'), 'no Enable imported tasks: ' + show(names))
  })
}