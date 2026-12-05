/**
 * Quoting a card into the composer (TBQ-ST-02, ST-03, EP-09; tests/USE-CASES.md "View"; TIP): insertQuote's text and
 * summary, keyboard activation of the native quote button, the refusals' line and no tip. The tip itself is
 * quote-tip-cases.mjs; the cards are card-cases.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, Q, TIP } from './constants.mjs'
import { board, quoteSpy, task } from './page.mjs'
import { H, P, id, norm, onBoard, openCompleted, own, quoteOf, show, summary } from './board-readers.mjs'

export function registerQuoteCases() {
  // ================================================================ D: quoting
  // Updated, TIP (the owner, 2026-12-05): a successful quote shows the brief "Quoted" tip instead of an outcome line
  // (view/quote-tip-cases.mjs holds the tip's own rows).
  caseTest('TBQ-ST-02', 'insert true', '(updated, TIP) pressing a quote calls insertQuote once with the JSON {id, title} and the Task summary; no outcome line ("Quoted task: <title>" is gone), the "Quoted" tip instead; no request, no navigation; again → a second call', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', { title: FIXTURE.hostileTitle }), P(2, 'todo')])
    const fetches = tab.fetches().length
    const text = JSON.stringify({ id: id(1), title: FIXTURE.hostileTitle })
    await tab.press(quoteOf(tab, 1), 'quote 1')
    assert.deepEqual(tab.quotes.calls, [{ text, summary: { label: Q.copy.taskLabel.en, title: FIXTURE.hostileTitle, detail: id(1), body: text } }])
    assert.deepEqual(JSON.parse(tab.quotes.calls[0].text), { id: id(1), title: FIXTURE.hostileTitle }, 'proper JSON')
    assert.ok(!tab.lines(Q.role.status).some((l) => norm(l).startsWith(norm(Q.copy.quoted('')))), 'no outcome line: ' + show(tab.lines(Q.role.status)))
    assert.deepEqual(tab.byAttr(TIP.hook).map((n) => norm(textOf(n))), [TIP.text.en], 'the tip')
    assert.equal(tab.fetches().length, fetches, 'no request: ' + show(tab.fetches().slice(fetches).map((f) => f.method + ' ' + f.path)))
    assert.ok(summary(tab) && quoteOf(tab, 1), 'still the same Project screen (DIR: a Project has Back and no gear)')
    await tab.press(quoteOf(tab, 1), 'quote 1 again')
    await tab.press(quoteOf(tab, 2), 'quote 2')
    assert.deepEqual(tab.quotes.calls.map((x) => JSON.parse(x.text).id), [id(1), id(1), id(2)], 'one call per press, in click order')
    assert.equal(tab.fetches().length, fetches, 'still no request')
  })
  caseTest('TBQ-ST-02', 'closed task', 'a closed task in Completed is quotable too', async (c) => {
    const tab = await onBoard(c, [P(1, 'dropped')])
    await openCompleted(tab)
    await tab.press(quoteOf(tab, 1), 'quote closed')
    assert.deepEqual(tab.quotes.calls.map((x) => x.text), [JSON.stringify({ id: id(1), title: FIXTURE.title(1) })])
  })
  caseTest('TBQ-ST-02', 'keyboard', 'Enter or Space on the quote button adds at most one quote each (the native button\'s own activation; no second handler)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo')])
    await tab.key(quoteOf(tab, 1), Q.key.enter)
    assert.ok(tab.quotes.calls.length <= 1, 'Enter: ' + tab.quotes.calls.length)
    const before = tab.quotes.calls.length
    await tab.key(quoteOf(tab, 1), ' ')
    assert.ok(tab.quotes.calls.length - before <= 1, 'Space')
  })
  caseTest('TBQ-EP-09', 'zh', 'with DSH in Chinese the summary label is 任务', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo')], { lang: 'zh' })
    await tab.press(quoteOf(tab, 1), 'quote')
    assert.equal(tab.quotes.calls[0]?.summary?.label, Q.copy.taskLabel.zh, show(tab.quotes.calls))
  })
  /** TIP: an insertQuote that throws (test data), a refusal like false. */
  const throwingSpy = () => { const spy = quoteSpy(); spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push({ text, summary }); throw new Error('fbtest composer refused') } }); return spy }
  for (const [label, quotes] of [['insert false', quoteSpy(false)], ['insert throws', throwingSpy()], ['no inputActions', null]]) {
    caseTest('TBQ-ST-03', label, '(updated, TIP) ' + label + ': "' + Q.copy.quoteRefused + '" (status or alert) and no "Quoted" tip; no request, the board unchanged', async (c) => {
      const tab = await onBoard(c, [P(1, 'todo'), P(2, 'blocked')], { quotes })
      const rows = () => show(tab.byAttr(H.task).map((r) => [r.props[H.task], r.props[H.status]]))
      const [before, fetches] = [rows(), tab.fetches().length]
      await tab.press(quoteOf(tab, 1), 'quote')
      if (quotes) assert.equal(quotes.calls.length, 1, 'insertQuote was asked once')
      const lines = [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
      assert.ok(lines.includes(norm(Q.copy.quoteRefused)), show(lines))
      assert.ok(!lines.some((l) => l.startsWith('Quoted task')), 'no success line')
      assert.deepEqual(tab.byAttr(TIP.hook), [], 'no tip for a refused quote')
      assert.deepEqual([rows(), tab.fetches().length], [before, fetches])
    })
  }
}
