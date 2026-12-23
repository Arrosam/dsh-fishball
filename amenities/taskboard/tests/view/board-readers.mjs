// Readers shared by the view rows (harness only).
import assert from 'node:assert/strict'
import path from 'node:path'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { matchesSelector } from 'fishball-test-helpers/fake-dom'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { sleep, until } from 'fishball-test-helpers/wait'
import { DISCLOSE, FIXTURE, HARNESS, HOME, HOOK, MOTION, Q, R3, TIP, V3 } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'

export const show = (v) => JSON.stringify(v)
export const id = FIXTURE.id
export const norm = (s) => String(s).replace(/[\s\u00a0]+/g, ' ').trim()
export const truthy = (v) => v === true || v === 'true'
// A boolean attribute that is on (hidden, inert): true, 'true' or present empty.
export const attrOn = (v) => truthy(v) || v === ''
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
export const sectionToggle = (tab, status) => tab.byAttr(V3.hook.sectionToggle, status)[0]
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
  const hidden = (n) => { for (let at = n; at; at = parents.get(at)) if (attrOn(at.props?.hidden)) return true; return false }
  return tab.byAttr(V3.hook.crumb).filter((n) => !hidden(n)).map((n) => n.props[V3.hook.crumb])
}
export const current = (tab) => norm(textOf(findAll(tab.byAttr(V3.hook.breadcrumb), (n) => n.props?.[V3.hook.current] === 'page')[0] ?? { children: [] }))
// The Project summary, its status bar's segments (BAR), its count legend of a status, and a task list's tally line.
export const summary = (tab) => tab.byAttr(HOOK.summary)[0]
export const segments = (tab) => tab.byAttr(Q.hook.segment)
export const legendOf = (tab, status) => tab.byAttr(Q.hook.legend, status)[0]
export const tally = (list) => V3.copy.tally(list.length, list.filter((t) => !V3.closed.includes(t.status)).length)

// ------------------------------------------------------------------------------- quotes and the Quoted tip (TIP, PQ)
// Test data: a pointer click's event members (the tip anchors at its point).
export const POINTER = Object.freeze({ detail: 1, clientX: 150, clientY: 220 })
// The composer's quote of a task or Project: two plain lines, `title` (its line breaks as spaces) and "— <kind> · <id>", and its
// summary (a task's carries the kind as its label, a Project's none: `labelled` false).
export function composerQuote(qid, title, kind, labelled = true) {
  const text = title.replace(/\s*[\r\n\u2028\u2029]+/g, ' ') + '\n— ' + kind + ' · ' + qid
  return { text, summary: { ...(labelled ? { label: kind } : {}), title, detail: qid, body: title } }
}
export const tips = (tab) => tab.byAttr(TIP.hook)
export const tipTexts = (tab) => tips(tab).map((n) => norm(textOf(n)))
// One tip with the expected text and role status; answers it.
export function assertTip(tab, lang = 'en') {
  const [tip, more] = tips(tab)
  assert.ok(tip && !more, 'one tip: ' + show(tipTexts(tab)))
  assert.deepEqual([norm(textOf(tip)), tip.props.role], [TIP.text[lang], TIP.role], show(tip.props))
  return tip
}
// The tip's life from `at` (the activation's time): still there at TIP.presentMs, none by TIP.goneMs.
export async function assertTipLifetime(tab, at) {
  await sleep(Math.max(0, at + TIP.presentMs - Date.now()))
  await tab.settle()
  assertTip(tab)
  await sleep(Math.max(0, at + TIP.goneMs - Date.now()))
  await tab.settle()
  assert.deepEqual(tipTexts(tab), [], 'gone by ' + TIP.goneMs + ' ms')
}

// ------------------------------------------------------------------------------- motion (MOTION, DISCLOSE)
// The scripted page's matchMedia under the owner's "reduce motion" setting.
export const reducedMotion = (query) => MOTION.reduce.pattern.test(String(query))
// Whether class `cls` is worn by a node with `attr` (= value) or inside it: drawn, or on a page element (a page may add a transient class).
export function classOn(tab, attr, value, cls) {
  const sel = '[' + attr + (value === undefined ? '' : '="' + value + '"') + ']'
  const elements = new Set([...tab.world.dom.hosted(), ...tab.world.dom.html.descendants()])
  return tab.byAttr(attr, value).some((n) => findAll([n], (m) => hasClass(m, cls)).length > 0) ||
    [...elements].some((e) => !e.removed && e.classList?.contains(cls) && e.closest?.(sel))
}
// Waits (harness time) until `fn` holds; answers whether it did.
export const soon = (tab, fn) => until(async () => { await tab.settle(); return fn() }, MOTION.settleMs)
/*
 * A disclosure `d` (test's model): { what, control() its aria-expanded toggle, region() the [attr, value] naming its region,
 * shown() its content visible, closed() its settled closed state }. Opening: aria-expanded true, shown, with motion the region
 * wears fb-tb-expand. Closing: aria-expanded false at once; with motion the content stays wearing fb-tb-collapse, then closes;
 * reduced, closed at once and never fb-tb-collapse.
 */
const expandedOf = (d) => String(d.control()?.props[DISCLOSE.hook.expanded])
export async function assertOpens(tab, d, act, reduced) {
  await act()
  assert.deepEqual([expandedOf(d), d.shown()], ['true', true], d.what + ': opened')
  if (!reduced) assert.ok(await soon(tab, () => classOn(tab, ...d.region(), MOTION.cls.expand)), d.what + ': the region opens wearing ' + MOTION.cls.expand)
}
export async function assertCloses(tab, d, act, reduced) {
  await act()
  assert.equal(expandedOf(d), 'false', d.what + ': aria-expanded false at once')
  const collapsing = () => classOn(tab, ...d.region(), MOTION.cls.collapse)
  if (reduced) {
    assert.deepEqual([d.shown(), collapsing(), d.closed()], [false, false, true], d.what + ': closed at once, no ' + MOTION.cls.collapse)
    return
  }
  assert.deepEqual([d.shown(), collapsing()], [true, true], d.what + ': kept for the exit wearing ' + MOTION.cls.collapse)
  assert.ok(await soon(tab, () => !d.shown() && d.closed()), d.what + ': closed after the exit')
}
// Page-side (plain source): per class a probe div in the tab root and per control selector, the computed animations and
// transitions ({kind, name, ms, easing}; none and zero-length left out) and the class probes' running animations; the page's running count.
export const motionProbe = (arg) => {
  const root = document.querySelector('[data-fishball-taskboard]')
  const ms = (v) => (v.trim().endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000)
  const list = (v) => String(v).split(',').map((s) => s.trim())
  const entries = (el) => {
    const s = getComputedStyle(el)
    const at = (l, i) => l[i % l.length]
    const anim = list(s.animationName).map((name, i) => ({ kind: 'animation', name, ms: ms(at(list(s.animationDuration), i)), easing: at(list(s.animationTimingFunction), i) }))
    const tran = list(s.transitionProperty).map((name, i) => ({ kind: 'transition', name, ms: ms(at(list(s.transitionDuration), i)), easing: at(list(s.transitionTimingFunction), i) }))
    return [...anim, ...tran].filter((e) => e.name !== 'none' && e.ms > 0)
  }
  const out = { classes: {}, controls: {} }
  for (const [key, cls] of Object.entries(arg.classes)) {
    const el = document.createElement('div')
    el.className = cls
    el.textContent = 'fbtest motion probe'
    root.appendChild(el)
    out.classes[key] = { entries: entries(el), running: el.getAnimations().map((a) => ({ name: a.animationName ?? a.transitionProperty, ms: a.effect?.getTiming?.().duration })) }
  }
  for (const sel of arg.controls) { const el = document.querySelector(sel); out.controls[sel] = el ? entries(el) : null }
  out.running = document.getAnimations().length
  return out
}
