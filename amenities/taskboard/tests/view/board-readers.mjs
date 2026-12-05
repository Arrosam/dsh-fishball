/**
 * The readers and test data the board-card view rows share (card-cases, quote-cases, owner-action-cases, approve-cases,
 * quote-tip-cases): a rendered row's skip without Chromium, the tab on one page-stream frame, a card's own nodes and
 * actions, the Completed sections and a browser-like input. Harness only; every expected value is in ./constants.mjs.
 */
import assert from 'node:assert/strict'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, HOOK, Q, R3 } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'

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
const SECTION_TOGGLE = 'data-fishball-section-toggle'
const CLOSED_SECTIONS = Object.freeze(['done', 'dropped'])
const sectionToggle = (tab, status) => tab.byAttr(SECTION_TOGGLE, status)[0]
const completedCount = (tab) => CLOSED_SECTIONS.reduce((n, status) => {
  const toggle = sectionToggle(tab, status)
  const count = toggle && norm(textOf(toggle)).match(/[（(](\d+)[）)]$/)?.[1]
  return n + Number(count ?? 0)
}, 0)
async function openCompleted(tab) {
  for (const status of CLOSED_SECTIONS) {
    const toggle = sectionToggle(tab, status)
    if (toggle && !truthy(toggle.props[H.expanded])) await tab.press(toggle, status + ' toggle')
  }
}
/**
 * R3-P3: the value a browser leaves in `input` after `text` is pasted (harness model of the HTML standard): a
 * type=text value drops line breaks, and `maxlength` keeps the longest prefix of whole symbols within that many UTF-16
 * code units. A textarea or a field without maxlength keeps the text.
 */
function browserValue(input, text) {
  const value = (input.props.type ?? R3.textInput) === R3.textInput && input.tag === 'input' ? text.replace(R3.lineBreaks, '') : text
  const max = Number(input.props.maxLength ?? input.props.maxlength ?? Infinity)
  let kept = ''
  for (const symbol of value) { if (kept.length + symbol.length > max) break; kept += symbol }
  return kept
}
/** Whether a node shows a label: its aria-label, its text, or its tooltip stand-in. */
const labelled = (node, label) => [node.props[HOOK.ariaLabel], norm(textOf(node)), node.props['data-fbtest-tooltip'], node.props.title].includes(label)
const summary = (tab) => tab.byAttr(HOOK.summary)[0]
const segments = (tab) => tab.byAttr(H.segment)
const legendOf = (tab, status) => tab.byAttr(H.legend, status)[0]

// ------------------------------------------------------------------------------- data
const P = (n, status, more = {}) => task(n, { status, ...more })
/** The mock's board (B example): 2 / 1 / 1 / 1 open; a done and a dropped. */
const MOCK = () => [P(1, 'in_progress'), P(2, 'blocked'), P(3, 'awaiting_review'), P(4, 'in_progress'), P(5, 'todo'), P(6, 'done'), P(7, 'dropped')]

export { CLOSED_SECTIONS, H, MOCK, P, actionIn, completedCount, id, inputOf, labelled, legendOf, norm, onBoard, openCompleted, own, ownBy, ownText, quoteOf, rowOf, sectionToggle, segments, show, summary, tr, truthy, browserValue }
