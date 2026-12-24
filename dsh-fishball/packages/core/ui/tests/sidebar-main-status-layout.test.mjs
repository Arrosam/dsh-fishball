/**
 * The main session's row of the sidebar's Project sessions list with its status and Retry: where the words are, written from
 * the layout requirements L1-L5 alone. Fishball's page runs unread in the shared headless Chromium on DSH's own sidebar frame
 * with DSH's page, theme, sidebar, Button and StateDot sheets (support/tree-page.mjs, `dsh`), and the boxes measured are the
 * drawn ones: each icon and dot, and the line boxes of each text (Range rects), not the elements around them.
 *  L1 at every sidebar width the main icon, its name, the status (dot and word) and Retry (icon and label) never meet, stay
 *     in the list's box and are whole: nothing clipped, no ellipsis, each text on one line.
 *  L2 Retry is on the main row's line (in a 240px drawer, narrower than DSH's own minimum, it may drop to the next one: the
 *     lead, 2026-12-23) at the right end of the list, at least 28px high; Retry, the icon and the name are
 *     what a pointer at their centre reaches.
 *  L3 with words twice as long, also unbroken, still nothing meets or leaves the list; only the name may end in an ellipsis.
 *  L4 "starting" (no Retry): its word whole, nothing meets.
 *  L5 controls: the rail, the row without a status, the Project rows under it.
 *  L6 (the owner, 2026-12-25) the row is named "Everything" and stands above the "Project sessions" heading, taller than a
 *     Project's row with a larger icon, a line between it and the heading; it keeps its place while the Project rows scroll,
 *     in the column, the drawer and the rail, light and dark; the keyboard reaches it before the heading's archive button.
 * Techniques: DT (status x language x width), BVA (DSH's narrowest and widest column), EP (long words, spaced and unbroken).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { BROWSER } from './support/deck-live.mjs'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { GATE_COMMANDS } from './support/status-language-page.mjs'
import { TREE, forest, node, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

/** The requirement's numbers (CSS px). `drawer`: a viewport whose sidebar is DSH's drawer; the others are DSH's column. */
const WIDTH = Object.freeze({ drawer: 240, minimum: 264, standard: 280, maximum: 420 })
const DRAWER_VIEWPORT = 600
const COLUMNS = Object.freeze([WIDTH.minimum, WIDTH.standard, WIDTH.maximum])
const BOX = Object.freeze({ row: 36, mainRow: 44, mainIcon: 26, retryRail: 36, retryMin: 28, near: 1, sub: 0.5 })
const LANGS = Object.freeze(['en', 'zh'])
/** What brings each status of the main row (LITE start options). */
const STARTS = Object.freeze({
  unavailable: Object.freeze({ session: Object.freeze({ code: 'MANAGER_UNAVAILABLE' }) }),
  failed: Object.freeze({ commands: GATE_COMMANDS, faults: Object.freeze({ results: Object.freeze(['write-failed']) }) }),
  pending: Object.freeze({ faults: Object.freeze({ holdConfig: true }) }),
  starting: Object.freeze({ holdSession: true }),
})
const show = (v) => JSON.stringify(v)
const layoutCase = (id, row, title, fn) => caseTest(id, row, title, async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  await fn(t)
})

/** Page-side: the main row's drawn boxes. Each part is a list of {x, y, right, bottom}; `cut` names what clips a text. */
const MEASURE = String(function measure(hooks) {
  const section = document.querySelector('section[' + hooks.list + ']')
  const row = section.querySelector('[' + hooks.kind + '=main]')
  const holder = row.parentElement
  const retry = holder.querySelector('[' + hooks.nav + '=retry]')
  const status = holder.querySelector('[' + hooks.nav + '-status]')
  const name = row.querySelector('.' + hooks.name)
  const box = (r) => ({ x: r.left, y: r.top, right: r.right, bottom: r.bottom })
  const rect = (el) => (el ? box(el.getBoundingClientRect()) : null)
  const clippers = (el) => { const out = []; for (let at = el; at && at !== section.parentElement; at = at.parentElement) { const s = getComputedStyle(at); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') out.push(at) } return out }
  /** The line boxes of every text drawn in `root` (visually hidden text is a 1px box), whole and as clipped. */
  const textsIn = (root) => {
    const out = { whole: [], seen: [], cut: [] }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      const own = el.getBoundingClientRect()
      if (!n.data.trim() || own.width <= 1 || own.height <= 1) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const r of [...range.getClientRects()].map(box)) {
        out.whole.push(r)
        const seen = { ...r }
        for (const at of clippers(el)) {
          const c = at.getBoundingClientRect()
          if (r.x < c.left - 0.5 || r.right > c.right + 0.5 || r.y < c.top - 0.5 || r.bottom > c.bottom + 0.5) out.cut.push({ by: at.className, ellipsis: getComputedStyle(at).textOverflow === 'ellipsis' })
          Object.assign(seen, { x: Math.max(seen.x, c.left), right: Math.min(seen.right, c.right), y: Math.max(seen.y, c.top), bottom: Math.min(seen.bottom, c.bottom) })
        }
        out.seen.push(seen)
      }
    }
    return out
  }
  const part = (root, marks) => { if (!root) return null; const text = textsIn(root); return { marks: [...root.querySelectorAll(marks)].map(rect), ...text, box: rect(root) } }
  /** What a pointer reaches at the centre of `r`: true when it is `el` or in it. */
  const reached = (r, el) => { const at = document.elementFromPoint((r.x + r.right) / 2, (r.y + r.bottom) / 2); return el === at || el.contains(at) }
  const icon = rect(row.querySelector('svg'))
  const nameParts = part(name, 'none')
  return {
    list: rect(section), row: rect(row), kind: status?.getAttribute(hooks.nav + '-status') ?? null,
    icon: { marks: [icon], whole: [], seen: [], cut: [], box: icon }, name: nameParts, status: part(status, '[data-state]'), retry: part(retry, 'svg'),
    nameCut: name ? name.scrollWidth > name.clientWidth : false,
    tree: rect(section.querySelector('[role=treeitem]') ?? section.querySelector('[' + hooks.kind + '=project]')),
    reach: { icon: reached(icon, row), name: nameParts?.seen.length ? reached(nameParts.seen[0], row) : null, retry: retry ? reached(rect(retry), retry) : null },
  }
})
/** Page-side: DSH's sidebar column at `width` px (AppFrame's grid track, or its drawer's own width). */
const RESIZE = String(function resize(width, drawer) {
  const column = document.querySelector('[data-slot=sidebar]').parentElement
  if (drawer) column.style.width = width + 'px'
  else column.parentElement.style.gridTemplateColumns = width + 'px minmax(0px,1fr) minmax(0px,0px)'
  return true
})
/** Page-side: other words for the name, the status and Retry in the drawn row. */
const REWORD = String(function reword(hooks, words) {
  const main = document.querySelector('section[' + hooks.list + '] [' + hooks.kind + '=main]').parentElement
  const put = (root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.parentElement.getBoundingClientRect().width > 1) { n.data = text; return true }
    throw new Error('no text to replace')
  }
  return put(main.querySelector('.' + hooks.name), words.name) && put(main.querySelector('[' + hooks.nav + '-status]'), words.status) && put(main.querySelector('[' + hooks.nav + '=retry]'), words.retry)
})
const onPage = (p, fn, ...args) => p.tab.evaluate('(' + fn + ')(' + args.map(show).join(', ') + ')')

/** A page whose main row shows `status` (null: none), a Project tree under it. */
async function statusPage(t, status, options = {}) {
  const p = await treePage(t, forest([node('a', {}, [node('b')])]), { ...options, dsh: true, awaitMain: status === null, start: STARTS[status] ?? {} })
  // The main icon is an empty seat until its look is known.
  await p.appearance({ icon: 'fishball', color: 'magenta' })
  const kind = async () => (await onPage(p, MEASURE, TREE.hooks)).kind
  assert.ok(await until(async () => (await kind()) === status, TREE.budgetMs), 'precondition: the status is ' + status + ', got ' + await kind())
  await p.settle()
  return p
}
/** Call `check(measured, at)` at every width: the drawer's page, then the column's; `prepare(page)` first. */
async function atEveryWidth(t, status, lang, check, prepare = () => {}) {
  for (const [widths, drawer, options] of [[[WIDTH.drawer], true, { width: DRAWER_VIEWPORT, collapsed: false }], [COLUMNS, false, { collapsed: false }]]) {
    const p = await statusPage(t, status, { lang, ...options })
    await prepare(p)
    for (const width of widths) {
      await onPage(p, RESIZE, width, drawer)
      await p.settle()
      check(await onPage(p, MEASURE, TREE.hooks), { width, at: [status, lang, width].join(' ') })
    }
  }
}
const round = (n) => Math.round(n * 10) / 10
const PARTS = Object.freeze(['icon', 'name', 'status', 'retry'])
const drawn = (part, seen) => [...part.marks, ...(seen ? part.seen : part.whole)]
const middle = (r) => (r.y + r.bottom) / 2
/** What is wrong with the drawn parts: those that meet, leave the list, wrap or are cut. `nameMayEnd` (long words): wrapping, and an ellipsis on the name, are fine. */
function faults(m, { nameMayEnd = false } = {}) {
  const out = []
  const parts = PARTS.filter((name) => m[name]).map((name) => [name, drawn(m[name], name === 'name' && nameMayEnd), m[name]])
  for (const [i, [a, boxesA]] of parts.entries()) for (const [b, boxesB] of parts.slice(i + 1)) for (const x of boxesA) for (const y of boxesB) {
    const [w, h] = [Math.min(x.right, y.right) - Math.max(x.x, y.x), Math.min(x.bottom, y.bottom) - Math.max(x.y, y.y)]
    if (w > BOX.sub && h > BOX.sub) out.push(a + ' and ' + b + ' overlap by ' + round(w) + ' x ' + round(h))
  }
  for (const [name, boxes, part] of parts) {
    if (!boxes.length) out.push(name + ' is not drawn')
    for (const r of boxes) if (r.x < m.list.x - BOX.sub || r.right > m.list.right + BOX.sub || r.y < m.list.y - BOX.sub || r.bottom > m.list.bottom + BOX.sub) out.push(name + ' leaves the list: ' + show([r.x, r.right, m.list.x, m.list.right].map(round)))
    if (!nameMayEnd && new Set(part.whole.map((r) => Math.round(r.y))).size > 1) out.push(name + ' wraps')
    for (const cut of part.cut) if (!(name === 'name' && nameMayEnd && cut.ellipsis)) out.push(name + ' is cut by ' + cut.by)
  }
  if (m.nameCut && !nameMayEnd) out.push('the name is ellipsized')
  const lowest = Math.max(...parts.flatMap(([, boxes, part]) => [...boxes, part.box]).map((r) => r.bottom))
  if (m.tree.y < lowest - BOX.sub) out.push('the Project rows start ' + round(lowest - m.tree.y) + ' above the end of the main row')
  return out
}
/** L2: what is wrong with where Retry is. Only in the narrow drawer may it stand wholly under the row's line instead. */
function placeFaults(m, width) {
  const { box } = m.retry
  const out = []
  const dropped = width === WIDTH.drawer && box.y >= Math.max(m.icon.box.bottom, ...m.name.whole.map((r) => r.bottom)) - BOX.sub
  if (!dropped && Math.abs(middle(box) - middle(m.icon.box)) > BOX.near) out.push('Retry is ' + round(middle(box) - middle(m.icon.box)) + ' off the row\'s line')
  if (Math.abs(box.right - m.list.right) > BOX.near) out.push('Retry ends ' + round(m.list.right - box.right) + ' before the list')
  return out
}
function reachFaults(m) {
  const out = Object.entries(m.reach).filter(([, hit]) => hit === false).map(([name]) => 'a pointer on ' + name + ' reaches something else')
  if (m.retry && m.retry.box.bottom - m.retry.box.y < BOX.retryMin) out.push('Retry is ' + round(m.retry.box.bottom - m.retry.box.y) + ' high')
  return out
}

for (const status of ['unavailable', 'failed', 'pending']) {
  layoutCase('MSL-DT-01', status, 'L1/L2 DT/BVA (' + status + '; en, zh; sidebar ' + Object.values(WIDTH).join(', ') + ' px): icon, name, status and Retry never meet, stay in the list and are whole; Retry on the row\'s line (at ' + WIDTH.drawer + ' it may drop under it) at the right end, at least ' + BOX.retryMin + ' px high; a pointer reaches Retry and the row; the Project rows start below', async (t) => {
    const found = []
    for (const lang of LANGS) {
      await atEveryWidth(t, status, lang, (m, { width, at }) => {
        found.push(...[...faults(m), ...placeFaults(m, width), ...reachFaults(m)].map((fault) => at + ': ' + fault))
      })
    }
    assert.deepEqual(found, [])
  })
}
layoutCase('MSL-DT-02', 'starting', 'L4 DT (starting, no Retry; en, zh; every width): icon, name and status never meet, stay in the list and are whole', async (t) => {
  const found = []
  for (const lang of LANGS) {
    await atEveryWidth(t, 'starting', lang, (m, { at }) => {
      assert.equal(m.retry, null, 'no Retry')
      found.push(...[...faults(m), ...reachFaults(m)].map((fault) => at + ': ' + fault))
    })
  }
  assert.deepEqual(found, [])
})
/** L3: about twice the real words, by language. */
const LONG = Object.freeze({
  'spaced words': Object.freeze({ en: { name: 'Main session of Fishball', status: 'Unavailable right now', retry: 'Retry again' }, zh: { name: '主会话 主会话', status: '不可用 不可用', retry: '重试 重试' } }),
  'unbroken words': Object.freeze({ en: { name: 'Mainsessionmainsessionmain', status: 'Unavailableunavailable', retry: 'Retryretryretry' }, zh: { name: '主会话主会话主会话', status: '不可用不可用不可用', retry: '重试重试重试' } }),
})
for (const [row, words] of Object.entries(LONG)) {
  layoutCase('MSL-EP-01', row, 'L3 EP (unavailable, the name, status word and Retry label about twice as long: ' + row + '; en, zh; every width): nothing meets or leaves the list; only the name may be cut, with an ellipsis', async (t) => {
    const found = []
    for (const lang of LANGS) {
      await atEveryWidth(t, 'unavailable', lang, (m, { at }) => { found.push(...[...faults(m, { nameMayEnd: true }), ...reachFaults(m)].map((fault) => at + ': ' + fault)) }, (p) => onPage(p, REWORD, TREE.hooks, words[lang]))
    }
    assert.deepEqual(found, [])
  })
}
layoutCase('MSL-EP-02', 'control: the rail', 'L5 control (the collapsed sidebar, unavailable): the dot, then Retry\'s ' + BOX.retryRail + ' px square, under the main icon and centred on it, nothing overlapping; the Project icons below', async (t) => {
  const p = await statusPage(t, 'unavailable', { collapsed: true })
  const m = await onPage(p, MEASURE, TREE.hooks)
  const [dot] = m.status.marks
  const centre = (r) => (r.x + r.right) / 2
  assert.deepEqual([round(m.retry.box.right - m.retry.box.x), round(m.retry.box.bottom - m.retry.box.y)], [BOX.retryRail, BOX.retryRail], 'Retry\'s square')
  for (const [name, r] of [['the dot', dot], ['Retry', m.retry.box]]) assert.ok(Math.abs(centre(r) - centre(m.icon.box)) <= BOX.near, name + ' is centred on the icon: ' + show([centre(r), centre(m.icon.box)]))
  const column = [m.icon.box, dot, m.retry.box, m.tree]
  for (const [i, r] of column.slice(1).entries()) assert.ok(r.y >= column[i].bottom - BOX.sub, 'top to bottom: ' + show(column))
  assert.equal(m.reach.retry, true, 'a pointer reaches Retry')
})
layoutCase('MSL-EP-03', 'control: no status', 'L5 control (no status; every width): the main row is as wide as the list and ' + BOX.mainRow + ' px high, its name whole, the Project rows below it', async (t) => {
  const found = []
  await atEveryWidth(t, null, 'en', (m, { at }) => {
    assert.deepEqual([m.status, m.retry], [null, null], 'no status, no Retry')
    if (Math.abs(m.row.x - m.list.x) > BOX.sub || Math.abs(m.row.right - m.list.right) > BOX.sub || round(m.row.bottom - m.row.y) !== BOX.mainRow) found.push(at + ': the row is ' + show([m.row, m.list]))
    found.push(...faults(m).map((fault) => at + ': ' + fault))
  })
  assert.deepEqual(found, [])
})

/** Page-side: the main row, the heading and the Project rows, and the line between them. */
const PLACE = String(function place(hooks) {
  const section = document.querySelector('section[' + hooks.list + ']')
  const row = section.querySelector('[' + hooks.kind + '=main]')
  const list = section.querySelector('ul')
  const head = section.querySelector('button[aria-pressed]')?.parentElement ?? null
  const holder = row.parentElement
  const y = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [r.top, r.bottom] }
  const tile = row.querySelector('svg').parentElement
  const at = row.getBoundingClientRect()
  return {
    name: row.querySelector('.' + hooks.name)?.textContent ?? null, label: row.getAttribute('aria-label'), row: y(row), head: y(head), first: y(list.firstElementChild), list: y(list), section: y(section),
    line: [holder.getBoundingClientRect().bottom, parseFloat(getComputedStyle(holder).borderBottomWidth)], tile: tile.getBoundingClientRect().width,
    scrolled: list.scrollTop, scrolls: list.scrollHeight > list.clientHeight, reached: row.contains(document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2)),
    order: [...section.querySelectorAll('button')].slice(0, 2).map((b) => (b === row ? 'main' : b.getAttribute('aria-pressed') === null ? 'other' : 'archive')),
  }
})
const SCROLL = String(function scroll(hooks) { const list = document.querySelector('section[' + hooks.list + '] ul'); list.scrollTop = list.scrollHeight; return true })
const MANY = 24
const PLACES = Object.freeze({
  column: Object.freeze({ options: Object.freeze({ collapsed: false }), wide: true }),
  drawer: Object.freeze({ options: Object.freeze({ width: DRAWER_VIEWPORT, collapsed: false }), wide: true }),
  rail: Object.freeze({ options: Object.freeze({ collapsed: true }), wide: false }),
})
for (const [where, { options, wide }] of Object.entries(PLACES)) {
  for (const lang of LANGS) {
    layoutCase('MSL-ST-01', where + ', ' + lang, 'L6 ST (' + where + ', ' + MANY + ' Projects, scrolled to the end): "Everything" is first, above the heading and the Project rows, over a line, and does not move', async (t) => {
      const p = await treePage(t, forest(Array.from({ length: MANY }, (_, i) => node('n' + i))), { ...options, lang, dsh: true })
      await p.appearance({ icon: 'fishball', color: 'magenta' })
      await p.settle()
      const before = await onPage(p, PLACE, TREE.hooks)
      assert.ok(before.scrolls, 'precondition: the Project rows scroll')
      assert.match(before.label, /^Everything/, 'accessible name')
      assert.equal(before.name, wide ? 'Everything' : null)
      assert.ok(before.line[1] > 0 && before.row[1] <= before.line[0], 'a line under the row: ' + show(before))
      assert.ok(before.line[0] <= (wide ? before.head : before.first)[0] + BOX.sub, 'above what follows: ' + show(before))
      if (wide) {
        assert.ok(before.head[1] <= before.first[0] + BOX.sub, 'the heading stays over the Project rows')
        assert.deepEqual([round(before.row[1] - before.row[0]), round(before.first[1] - before.first[0]), round(before.tile)], [BOX.mainRow, BOX.row, BOX.mainIcon])
        assert.deepEqual(before.order, ['main', 'archive'], 'the keyboard order')
      }
      await onPage(p, SCROLL, TREE.hooks)
      await p.settle()
      const after = await onPage(p, PLACE, TREE.hooks)
      assert.ok(after.scrolled > 0 && after.first[1] < after.list[0], 'the Project rows went up: ' + show(after))
      assert.deepEqual([after.row, after.head, after.line], [before.row, before.head, before.line], 'the row and the heading stay')
      assert.equal(after.reached, true, 'a pointer still reaches the row')
    })
  }
}
layoutCase('MSL-ST-02', 'no Project yet', 'L6 control (no Project): the row still stands above the heading in the column; the rail draws no line under a row with nothing below', async (t) => {
  const line = String(function line(hooks) { const row = document.querySelector('[' + hooks.kind + '=main]'); return parseFloat(getComputedStyle(row.parentElement).borderBottomWidth) })
  for (const [collapsed, drawn] of [[false, true], [true, false]]) {
    const p = await treePage(t, [], { collapsed, dsh: true })
    await p.settle()
    assert.equal(await onPage(p, line, TREE.hooks) > 0, drawn, collapsed ? 'rail' : 'column')
  }
})
