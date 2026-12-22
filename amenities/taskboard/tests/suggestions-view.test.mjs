// Empty-board next steps on Home (the lead's requirements of 2026-12-22, SUG 界面): where the section shows, its texts, the
// two suggestion buttons, quoting one after a fresh read, and its rendered look. Equivalence classes, a decision table of the
// places, state transitions of a press; the rendered rows skip without Chromium.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred } from 'fishball-test-helpers/wait'
import { WCAG, contrast, meets, parseColour } from 'fishball-test-helpers/wcag'
import { SUG, SUG_VIEW } from './suggestions/names.mjs'
import { BOUND, FIXTURE, HOME, HOOK, Q, THEME, V3 } from './view/constants.mjs'
import { board, boardTab, inChromium, quoteSpy, task, themed, throwingQuoteSpy } from './view/page.mjs'
import { P, assertTip, norm, pulseOf, show, tips, tr, zoneOf } from './view/board-readers.mjs'
import { tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { accessibleName } from './view/tbui-readers.mjs'

const { phase: PHASE, kind: KIND } = SUG
const LANGS = Object.freeze(['en', 'zh'])
/** Test data: one suggestion of each kind of source, as the route lists them. */
const LONG = 'fbtest a long suggestion title that has to wrap on a narrow board 需要换行的很长的建议标题 '.repeat(2).trim().slice(0, 120)
const ITEM = Object.freeze({
  task: Object.freeze({ index: 0, title: 'fbtest check the result', source: Object.freeze({ kind: KIND.task, id: 't_fbtest_source', name: 'fbtest Alpha' }) }),
  memo: Object.freeze({ index: 1, title: LONG, source: Object.freeze({ kind: KIND.memo, id: 'm_fbtest_source' }) }),
  project: Object.freeze({ index: 1, title: 'fbtest look at Beta', source: Object.freeze({ kind: KIND.project, id: 'p_fbtest_source', name: 'fbtest Beta' }) }),
})
const reply = (phase, items = [], epoch = 3) => ({ status: 200, json: { ok: true, epoch, phase, items } })
const READY = reply(PHASE.ready, [ITEM.task, ITEM.memo])

const section = (tab) => zoneOf(tab, SUG_VIEW.zone)
const buttonsOf = (tab) => tab.byAttr(SUG_VIEW.hook)
const titlesShown = (tab) => buttonsOf(tab).map((b) => [ITEM.task, ITEM.memo, ITEM.project].find((item) => norm(textOf(b)).includes(norm(item.title)))?.title)
const reads = (tab, from = 0) => tab.fetches().slice(from).filter((call) => call.path === SUG.route)
/** The tab on `frame` (default: main's Home on an empty board); `tab.next` is what the route answers from now on. */
async function home(c, { next = READY, frame = board([]), open = null, ...options } = {}) {
  const tab = await boardTab(c, { open, ...options })
  tab.next = next
  tab.answer(SUG.route, (call) => (typeof tab.next === 'function' ? tab.next(call) : tab.next))
  await tab.deliver(frame)
  return tab
}
/** A composer that records every member the page calls on it; only insertQuote answers. */
function composerSpy() {
  const spy = quoteSpy()
  const { insertQuote } = spy.actions
  spy.others = []
  spy.actions = new Proxy({ insertQuote }, { get: (target, name) => target[name] ?? ((...args) => { spy.others.push([String(name), args]) }) })
  return spy
}
const refusedLine = (tab) => [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm).includes(norm(Q.copy.quoteRefused))
function assertRefused(tab, titles, label) {
  assert.deepEqual([tab.quotes.calls, refusedLine(tab), tips(tab).length, titlesShown(tab)], [[], true, 0, titles], label)
}

after(stopBrowser)
for (const lang of LANGS) {
  caseTest('TBNS-V-EP-01', 'texts ' + lang, 'on an emptied Home the section "' + SUG_VIEW.title[lang] + '" sits below the numerals and right before Projects; loading, failed and none are one role=status line and no button; ready is no such line; active, and a read not answered yet, show no section', async (c) => {
    const tab = await home(c, { lang, next: reply(PHASE.active) })
    assert.equal(section(tab), undefined, 'active')
    for (const [phase, copy] of Object.entries(SUG_VIEW.status)) {
      tab.next = reply(phase)
      await tab.deliver(board([]))
      assert.ok(norm(textOf(section(tab))).includes(SUG_VIEW.title[lang]), phase + ': ' + textOf(section(tab)))
      const lines = findAll([section(tab)], (n) => n.props?.role === Q.role.status).map((n) => norm(textOf(n)))
      assert.deepEqual([lines, tab.buttons([section(tab)]).length], [[copy[lang]], 0], phase)
      assert.equal(norm(textOf(section(tab))).replace(/ /g, ''), (SUG_VIEW.title[lang] + copy[lang]).replace(/ /g, ''), 'the heading and the line, no explanation')
    }
    tab.next = READY
    await tab.deliver(board([]))
    for (const copy of Object.values(SUG_VIEW.status)) assert.ok(!tab.text().includes(copy[lang]), 'ready shows no ' + copy[lang])
    const order = tab.byAttr(HOME.hook.zone).map((n) => n.props[HOME.hook.zone])
    assert.deepEqual(order.slice(0, 2), [SUG_VIEW.zone, HOME.zone.projects])
    const pending = deferred()
    const early = await home(c, { lang, next: () => pending.promise })
    assert.equal(section(early), undefined, 'no answer yet')
    pending.resolve(READY)
    await early.settle()
    assert.equal(buttonsOf(early).length, 2)
  })
  caseTest('TBNS-V-UC-01', 'suggestions ' + lang, 'each suggestion is one native button [' + SUG_VIEW.hook + '=index] holding its source label (the Project\'s name, "' + SUG_VIEW.memo[lang] + '" for a memo), its whole title and then the quote icon', async (c) => {
    const tab = await home(c, { lang })
    assert.deepEqual(buttonsOf(tab).map((b) => [b.tag, String(b.props[SUG_VIEW.hook]), ['submit', 'reset'].includes(b.props.type)]), [[HOOK.button, '0', false], [HOOK.button, '1', false]])
    for (const [i, label, title] of [[0, ITEM.task.source.name, ITEM.task.title], [1, SUG_VIEW.memo[lang], ITEM.memo.title]]) {
      const button = buttonsOf(tab)[i]
      const nodes = findAll([button], () => true)
      const at = (test) => nodes.findIndex((n) => n !== button && test(n))
      const order = [at((n) => norm(textOf(n)) === label), at((n) => norm(textOf(n)) === norm(title)), at((n) => n.tag === HOOK.svg)]
      assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], 'label, title, icon: ' + show(order) + ' ' + textOf(button))
    }
    tab.next = reply(PHASE.ready, [ITEM.task, ITEM.project])
    await tab.deliver(board([]))
    assert.deepEqual(titlesShown(tab), [ITEM.task.title, ITEM.project.title])
    assert.ok(norm(textOf(buttonsOf(tab)[1])).includes(ITEM.project.source.name))
  })
}
caseTest('TBNS-V-UC-02', 'the read', 'main\'s empty Home reads the route with its session id and the page\'s language; another frame of the same revision reads it again and shows the newer answer; a language switch reads with the new language', async (c) => {
  const tab = await home(c, { next: reply(PHASE.loading), lang: 'zh' })
  const query = () => Object.fromEntries(new URL(reads(tab).at(-1).url).searchParams)
  assert.deepEqual([reads(tab).at(-1).method, query()], ['GET', { sessionId: FIXTURE.manager, lang: 'zh' }])
  tab.next = READY
  await tab.deliver(board([]))
  assert.deepEqual(titlesShown(tab), [ITEM.task.title, ITEM.memo.title])
  tab.world.setLang('en')
  await tab.settle()
  assert.equal(query().lang, 'en')
})

caseTest('TBNS-V-DT-01', 'places', 'the section shows on main\'s Default Home only while all four numerals read 0 (archived Projects\' open tasks and closed tasks do not count): not beside one open task of any status, in a listed status, on a Project page, in a Project session or in another conversation, though the route would answer', async (c) => {
  for (const status of HOME.pulse) assert.equal(section(await home(c, { frame: board([P(1, status)]) })), undefined, status)
  assert.ok(section(await home(c, { frame: board([P(1, 'done'), P(2, 'dropped')]) })), 'closed tasks only')
  const archived = tbuiProject('p_fbtest_archived', 'fbtest archived', { archived: true })
  assert.ok(section(await home(c, { frame: tbuiFrame([task(1, { project: archived })], [archived]) })), 'open work only in an archived Project')
  const listed = await home(c, { frame: board([P(1, 'in_progress')]) })
  await listed.press(pulseOf(listed, 'in_progress'), 'numeral')
  await listed.deliver(board([]))
  assert.equal(section(listed), undefined, 'a listed status')
  await listed.press(pulseOf(listed, 'in_progress'), 'numeral again')
  assert.ok(section(listed), 'released')
  const page = await home(c, { open: V3.defaultId })
  assert.equal(section(page), undefined, 'the Default Project\'s page')
  await page.goHome()
  assert.ok(section(page), 'back on Home')
  const own = tbuiProject('p_fbtest_own', 'fbtest own')
  for (const [label, sessionId] of [['a Project session', own.projectSessionId], ['another conversation', FIXTURE.otherSession]]) {
    const tab = await home(c, { sessionId, frame: tbuiFrame([], [own]) })
    assert.deepEqual([section(tab), reads(tab).length], [undefined, 0], label)
  }
})
caseTest('TBNS-V-ST-01', 'work appears', 'a frame with an open task removes the section at once; the next emptied frame shows the new answer, never the old one while it is read', async (c) => {
  const tab = await home(c)
  await tab.deliver(board([P(1, 'in_progress')]))
  assert.equal(section(tab), undefined)
  const pending = deferred()
  tab.next = () => pending.promise
  await tab.deliver(board([]))
  assert.deepEqual(titlesShown(tab), [])
  pending.resolve(reply(PHASE.ready, [ITEM.project], 4))
  await tab.settle()
  assert.deepEqual(titlesShown(tab), [ITEM.project.title])
})

for (const lang of LANGS) {
  caseTest('TBNS-V-EP-04', 'accessible name ' + lang, 'a suggestion\'s accessible name says its source and "' + SUG_VIEW.quote[lang]('{title}') + '"; drawn are only the source, the title and the quote icon', async (c) => {
    const tab = await home(c, { lang })
    for (const [i, label, title] of [[0, ITEM.task.source.name, ITEM.task.title], [1, SUG_VIEW.memo[lang], ITEM.memo.title]]) {
      const name = accessibleName(tab, buttonsOf(tab)[i])
      const quote = norm(SUG_VIEW.quote[lang](title))
      assert.ok(name.includes(quote) && name.replace(quote, '').includes(label), name)
      assert.equal(norm(textOf(buttonsOf(tab)[i])).replace(/ /g, ''), norm(label + title).replace(/ /g, ''))
      assert.equal(findAll([buttonsOf(tab)[i]], (n) => n.tag === HOOK.svg).length, 1)
    }
  })
}
for (const lang of LANGS) {
  caseTest('TBNS-V-ST-02', 'quote ' + lang, 'a press reads the route again, then calls insertQuote once with the JSON {suggestion, source} and the summary {title, detail: source label, label "' + SUG_VIEW.title[lang] + '"}, and nothing else of the composer; the "Quoted" tip shows, the suggestions stay; no preview, no confirmation', async (c) => {
    const quotes = composerSpy()
    const tab = await home(c, { lang, quotes })
    for (const [i, item, detail] of [[0, ITEM.task, ITEM.task.source.name], [1, ITEM.memo, SUG_VIEW.memo[lang]]]) {
      const from = tab.fetches().length
      await tab.press(buttonsOf(tab)[i], 'suggestion ' + i)
      assert.deepEqual(tab.fetches().slice(from).map((f) => [f.method, f.path]), [['GET', SUG.route]], 'one fresh read')
      assert.equal(quotes.calls.length, i + 1)
      const { text, summary } = quotes.calls[i]
      assert.deepEqual(JSON.parse(text), { suggestion: item.title, source: item.source })
      assert.deepEqual([summary.title, summary.detail, summary.label], [item.title, detail, SUG_VIEW.title[lang]])
      assertTip(tab, lang)
      assert.deepEqual([titlesShown(tab), quotes.others], [[ITEM.task.title, ITEM.memo.title], []])
    }
  })
}
const both = [ITEM.task.title, ITEM.memo.title]
/** [label, the fresh answer, titles shown afterwards] of a press on the first suggestion that must not quote. */
const REFUSALS = Object.freeze([
  ['the item is gone', reply(PHASE.ready, [ITEM.memo]), [ITEM.memo.title]],
  // At the pressed index, so only the round tells it apart.
  ['another round', reply(PHASE.ready, [{ ...ITEM.project, index: ITEM.task.index }], 4), [ITEM.project.title]],
  ['nothing left', reply(PHASE.none), []],
  ['a refused read', { status: 409, json: { ok: false, code: SUG.notManager } }, both],
  ['a server error', { status: 503, json: { ok: false, code: 'board-unavailable' } }, both],
  ['a network failure', 'reject', both],
])
caseTest('TBNS-V-DT-02', 'not verified', 'a press whose fresh read says ' + REFUSALS.map(([l]) => l).join(' / ') + ' inserts nothing and shows "' + Q.copy.quoteRefused + '"; the suggestions stay, or follow the newer answer', async (c) => {
  for (const [label, next, titles] of REFUSALS) {
    const tab = await home(c)
    tab.next = next
    await tab.press(buttonsOf(tab)[0], 'suggestion')
    assertRefused(tab, titles, label)
  }
})
for (const [label, quotes] of [['insertQuote false', quoteSpy(false)], ['insertQuote throws', throwingQuoteSpy()], ['no inputActions', null]]) {
  caseTest('TBNS-V-EP-02', label, 'a composer that takes no quote (' + label + '): "' + Q.copy.quoteRefused + '", no tip, the suggestions stay', async (c) => {
    const tab = await home(c, { quotes })
    await tab.press(buttonsOf(tab)[0], 'suggestion')
    if (quotes) assert.equal(quotes.calls.length, 1, 'asked once')
    assert.deepEqual([refusedLine(tab), tips(tab).length, titlesShown(tab)], [true, 0, both])
  })
}
caseTest('TBNS-V-ST-03', 'while it is checked', 'pressing again (the same or the other suggestion) while the fresh read is out inserts one quote; when open work appears before the read answers, none', async (c) => {
  const checked = async (between) => {
    const tab = await home(c)
    const pending = deferred()
    tab.next = () => pending.promise
    await tab.press(buttonsOf(tab)[0], 'suggestion')
    await between(tab)
    pending.resolve(READY)
    await tab.settle()
    return tab.quotes.calls.map((q) => JSON.parse(q.text).suggestion)
  }
  assert.deepEqual(await checked(async (tab) => { for (const i of [0, 1]) await tab.press(buttonsOf(tab)[i], 'suggestion again') }), [ITEM.task.title])
  assert.deepEqual(await checked((tab) => tab.deliver(board([P(1, 'blocked')]))), [])
})

// ---------------------------------------------------------------- rendered
const FIRST = '[' + SUG_VIEW.hook + '="0"]'
const SECOND = '[' + SUG_VIEW.hook + '="1"]'
/** Page-side (plain source): what hover and focus may or may not change on the first suggestion, and the text colours. */
const LOOK = (arg) => {
  const button = document.querySelector(arg.button)
  const s = getComputedStyle(button)
  const pick = (names) => Object.fromEntries(names.map((name) => [name, s.getPropertyValue(name)]))
  const title = [...button.querySelectorAll('*')].filter((el) => el.textContent.trim() === arg.title).at(-1)
  let backdrop = button
  while (backdrop && ['transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(backdrop).backgroundColor)) backdrop = backdrop.parentElement
  return {
    image: s.backgroundImage, ring: pick(['outline-style', 'outline-width', 'box-shadow']),
    still: pick(['border-top-style', 'border-top-width', 'border-top-color', 'border-bottom-width', 'border-left-width', 'outline-style', 'box-shadow', 'background-color', 'border-top-left-radius', 'width', 'height']),
    pseudo: ['::before', '::after'].map((p) => getComputedStyle(button, p).content), count: button.querySelectorAll('*').length,
    color: getComputedStyle(title).color, background: backdrop ? getComputedStyle(backdrop).backgroundColor : null,
  }
}
for (const theme of Object.values(THEME)) {
  tr('TBNS-V-EP-03', 'hover and focus, ' + theme.id, 'rendered: hover only layers the main theme colour at 30% as background-image (no border, outline, shadow, pseudo-element, size or background-color change); keyboard focus draws a ring; the title reads at 4.5:1 in this theme', async (c) => {
    const tab = await home(c)
    const arg = { button: FIRST, title: ITEM.task.title }
    const [rest, hover, focus] = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
      const looks = [await page.evaluate(LOOK, arg)]
      for (const states of [['hover'], ['focus', 'focus-visible']]) { await page.forcePseudo(FIRST, states); looks.push(await page.evaluate(LOOK, arg)) }
      return looks
    })
    assert.equal(rest.image, 'none')
    const tints = [...hover.image.matchAll(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/g)].map((m) => m.slice(1).map(Number))
    const seed = parseColour('#EC0A6E')
    assert.equal(tints.length, 2, 'two equal stops: ' + hover.image)
    for (const tint of tints) [seed.r, seed.g, seed.b, 0.3].forEach((want, i) => assert.ok(Math.abs(tint[i] - want) < 0.01, hover.image))
    assert.deepEqual([hover.still, hover.pseudo, hover.count], [rest.still, rest.pseudo, rest.count])
    const ringed = (focus.ring['outline-style'] !== 'none' && parseFloat(focus.ring['outline-width']) > 0) || focus.ring['box-shadow'] !== 'none'
    assert.ok(ringed && show(focus.ring) !== show(rest.ring), 'a focus ring: ' + show([rest.ring, focus.ring]))
    assert.ok(meets(contrast(parseColour(rest.color), parseColour(rest.background)), WCAG.text), show([rest.color, rest.background]))
  })
}
for (const width of BOUND.widths) {
  tr('TBNS-V-BVA-01', width + ' px', 'rendered at ' + width + ' px: a ' + SUG.titleMax + '-character title wraps whole inside its button (no clipping, ellipsis or clamp) and the board has no horizontal overflow', async (c) => {
    const tab = await home(c)
    const read = await inChromium(tab, { theme: THEME.light, width }, (page) => page.evaluate((arg) => {
      const button = document.querySelector(arg.button)
      const root = document.querySelector(arg.root)
      const chain = [button, ...button.querySelectorAll('*')]
      const range = document.createRange()
      range.selectNodeContents(button)
      const box = button.getBoundingClientRect()
      const text = [...range.getClientRects()]
      return {
        overflow: root.scrollWidth - root.clientWidth, right: root.getBoundingClientRect().right - box.right,
        clipped: chain.filter((el) => !(el instanceof SVGElement) && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) && getComputedStyle(el).overflow !== 'visible').length,
        cut: chain.filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' || getComputedStyle(el).webkitLineClamp !== 'none').length,
        outside: text.filter((r) => r.right > box.right + 1 || r.bottom > box.bottom + 1).length, lines: new Set(text.map((r) => Math.round(r.top))).size,
      }
    }, { button: SECOND, root: '[' + HOOK.root + ']' }))
    assert.deepEqual([read.overflow <= 0, read.right >= 0, read.clipped, read.cut, read.outside, read.lines > 1], [true, true, 0, 0, 0, true], show(read))
  })
}
