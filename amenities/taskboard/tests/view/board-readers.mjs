// Readers shared by the view rows (harness only).
import path from 'node:path'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { matchesSelector } from 'fishball-test-helpers/fake-dom'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, HARNESS, HOME, HOOK, Q, R3, V3 } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'

export const show = (v) => JSON.stringify(v)
export const id = FIXTURE.id
export const norm = (s) => String(s).replace(/[\s\u00a0]+/g, ' ').trim()
export const truthy = (v) => v === true || v === 'true'
export const hasClass = (node, name) => String(node?.props?.className ?? '').split(/\s+/).includes(name)
export const P = (n, status, more = {}) => task(n, { status, ...more })
export const tr = (cid, rowName, title, fn) => caseTest(cid, rowName, title, async (c) => {
  if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return }
  await fn(c)
})
export const evidence = (name) => (process.env[HARNESS.evidenceEnv] ? path.join(process.env[HARNESS.evidenceEnv], name) : null)
export const parentsOf = (tab) => new Map(tab.walk().map(({ node, parent }) => [node, parent]))
export async function onBoard(c, tasks, options = {}, extra = {}) {
  const tab = await boardTab(c, options)
  await tab.deliver({ ...board(tasks), ...extra })
  return tab
}
export const rowOf = (tab, n) => tab.byAttr(Q.hook.task, id(n))[0]
const nested = (node, row) => node !== row && node.props?.[Q.hook.task] !== undefined
export function ownBy(row, name, value) {
  const out = []
  const visit = (node) => { out.push(node); for (const ch of node.children ?? []) if (typeof ch !== 'string' && !nested(ch, row)) visit(ch) }
  visit(row)
  return out.filter((n) => n.props?.[name] !== undefined && n.props[name] !== false && (value === undefined || String(n.props[name]) === String(value)))
}
export function ownText(row) {
  const text = (node) => (typeof node === 'string' ? node : nested(node, row) ? '' : (node.children ?? []).map(text).join(''))
  return text(row)
}
export const quoteOf = (tab, n) => tab.byAttr(Q.hook.quote, id(n))[0]
export const actionIn = (row, name) => ownBy(row, HOOK.action, name)
export const inputOf = (tab, n) => ownBy(rowOf(tab, n), Q.hook.reopenInput)[0]
export const labelled = (node, label) => [node.props[HOOK.ariaLabel], norm(textOf(node)), node.props['data-fbtest-tooltip'], node.props.title].includes(label)
const sectionToggle = (tab, status) => tab.byAttr(V3.hook.sectionToggle, status)[0]
export const completedCount = (tab) => V3.closed.reduce((n, status) => {
  const toggle = sectionToggle(tab, status)
  return n + Number((toggle && norm(textOf(toggle)).match(/[（(](\d+)[）)]$/)?.[1]) ?? 0)
}, 0)
export async function openCompleted(tab) {
  for (const status of V3.closed) {
    const toggle = sectionToggle(tab, status)
    if (toggle && !truthy(toggle.props[V3.hook.expanded])) await tab.press(toggle, status + ' toggle')
  }
}
// R3-P3 harness model of the HTML standard: a type=text value drops line breaks; maxlength keeps whole symbols within that many UTF-16 units.
export function browserValue(input, text) {
  const value = (input.props.type ?? R3.textInput) === R3.textInput && input.tag === 'input' ? text.replace(R3.lineBreaks, '') : text
  const max = Number(input.props.maxLength ?? input.props.maxlength ?? Infinity)
  let kept = ''
  for (const symbol of value) { if (kept.length + symbol.length > max) break; kept += symbol }
  return kept
}
// A click bubbling through the ancestors' onClick, its target an element over the drawn tree (closest / matches) so a card's click guard sees it.
export async function clickBubbling(tab, node, extra = {}, rect = { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }) {
  const parents = parentsOf(tab)
  const attr = (n, k) => { const v = n.props?.[k === 'class' ? 'className' : k]; return v === undefined || v === false || v === null ? null : String(v) }
  const asElement = (n) => ({
    localName: n.tag, tagName: String(n.tag).toUpperCase(),
    getAttribute: (k) => attr(n, k), hasAttribute: (k) => attr(n, k) !== null,
    classList: { contains: (c) => hasClass(n, c) },
    matches: (sel) => matchesSelector(asElement(n), sel),
    closest(sel) { for (let at = n; at; at = parents.get(at)) if (typeof at !== 'string' && matchesSelector(asElement(at), sel)) return asElement(at); return null },
    getBoundingClientRect: () => ({ ...rect }),
  })
  let stopped = false
  const target = asElement(node)
  for (let at = node; at && !stopped; at = parents.get(at)) {
    at.props?.onClick?.({ button: 0, ...extra, target, currentTarget: asElement(at), nativeEvent: { target, ...extra }, preventDefault() {}, stopPropagation() { stopped = true } })
  }
  await tab.settle()
}
export const pulseOf = (tab, status) => tab.byAttr(HOME.hook.pulse, status)[0]
export function pulseCount(tab, status) {
  const strong = findAll([pulseOf(tab, status)].filter(Boolean), (n) => n.tag === HOME.hook.strong)[0]
  return strong ? Number(textOf(strong).trim()) : undefined
}
export const pulseCounts = (tab) => Object.fromEntries(HOME.pulse.map((s) => [s, pulseCount(tab, s)]))
export const openCounts = (tasks) => Object.fromEntries(HOME.pulse.map((s) => [s, tasks.filter((t) => t.status === s).length]))
export const zoneOf = (tab, name) => tab.byAttr(HOME.hook.zone, name)[0]
export const tilesOf = (tab) => { const z = zoneOf(tab, HOME.zone.projects); return z ? tab.byAttr(V3.hook.project, undefined, [z]) : [] }
export const tileIds = (tab) => tilesOf(tab).map((n) => n.props[V3.hook.project])
// The breadcrumb jumps the owner can see: one inside a hidden element (the closed "…" list) does not count.
export function crumbs(tab) {
  const parents = parentsOf(tab)
  const hidden = (n) => { for (let at = n; at; at = parents.get(at)) if (truthy(at.props?.hidden) || at.props?.hidden === '') return true; return false }
  return tab.byAttr(V3.hook.crumb).filter((n) => !hidden(n)).map((n) => n.props[V3.hook.crumb])
}
export const current = (tab) => norm(textOf(findAll(tab.byAttr(V3.hook.breadcrumb), (n) => n.props?.[V3.hook.current] === 'page')[0] ?? { children: [] }))
