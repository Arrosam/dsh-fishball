/**
 * Where the board stands around a watch form (docs/design/simple-watch), from the requirements alone, in a real Chromium with the board
 * hosted in the main DSH's iframe (view/live-board.mjs): New watch and Edit show their form in the visible part of the scroll area
 * (under the sticky header, above the lower edge), closing it moves the board by no more than the form's own room, and a live update
 * keeps the reading place: the form being filled in, else the first visible row. Trusted clicks and typing; places are measured on
 * screen once the board's motions have ended. FBTEST_SHOTS=<path prefix> also saves four pictures taken after the press.
 * Techniques: decision table (board x scroll x theme; change x board x form), BVA (short pane, card at either edge), ST (open, scroll, press again, close).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { after } from 'node:test'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, HOME, Q, V3 } from './view/constants.mjs'
import { hostedBoard, stopLiveBoard } from './view/live-board.mjs'
import { promptWatchOf, task } from './view/page.mjs'
import { DEFAULT, release } from './view/project-sessions.mjs'
import { tbuiFrame, tbuiProject } from './view/tbui-page.mjs'

after(stopLiveBoard)
const SAME_PX = 1
const FORM = 'data-fishball-watch-form'
const NEW_FORM = '[' + FORM + '="new"]'
const FIELD = '[data-fishball-field="watchPrompt"]'
const ROUTE = '/api/fishball-taskboard/watch/save'
const action = (name) => '[data-fishball-action="' + name + '"]'
const NEW = action('new-watch')
const row = (n) => '[' + Q.hook.task + '="' + FIXTURE.id(n) + '"]'
const HOOKS = Object.freeze([Q.hook.task, HOME.hook.row, V3.hook.project])
const DRAFT = 'fbtest is the lamp in stock?'
const PROJECTS = Object.freeze([DEFAULT, release, ...Array.from({ length: 24 }, (_, n) => tbuiProject('p_fbtest_' + n, 'fbtest lab ' + n))])
const many = (from, more) => Array.from({ length: 24 }, (_, n) => task(from + n, more))
/** The boards: main's Home at rest (zones, Project tiles), Home listing one status, one Project's cards. `add` is a new task drawn at the top, `row` a task of the list. */
const BOARDS = Object.freeze({
  home: { name: 'Home', sessionId: FIXTURE.manager, tasks: many(1, { status: 'blocked' }), add: task(90, { status: 'awaiting_review', review: { id: 'r_fbtest', whatToReview: 'fbtest', howToVerify: 'fbtest', createdAt: 1 } }) },
  listing: { name: 'Home listing Blocked', sessionId: FIXTURE.manager, tasks: many(1, { status: 'blocked' }), add: task(90, { status: 'blocked' }), press: '[' + HOME.hook.pulse + '="blocked"]' },
  project: { name: 'a Project', sessionId: release.projectSessionId, tasks: many(1, { project: release, status: 'blocked' }), add: task(90, { project: release }) },
})
const frameOf = (tasks, revision = 1, projects = PROJECTS) => ({ ...tbuiFrame(tasks, projects, { revision }), managerSessionId: FIXTURE.manager })
const SCROLL = Object.freeze({ 'not scrolled': 0, 'scrolled to the middle': 0.5, 'scrolled to the end': 1 })
async function open(c, at, { dark, tasks = at.tasks, projects } = {}) {
  const b = await hostedBoard(c, { sessionId: at.sessionId, frame: frameOf(tasks, 1, projects), dark })
  if (at.press) await b.press(at.press)
  await b.read('still')
  return b
}
/** Scrolls to this share of the way to the end. */
async function scroll(b, share) { const { end } = await b.read('pane'); await b.ask('scrollTo', Math.round(end * share)); await b.read('still') }
const pressNew = async (b) => { await b.press(NEW); await b.read('still') }
const range = (box) => (box ? Math.round(box.top) + '..' + Math.round(box.bottom) : 'none')
/** What of form `selector` the owner sees: the whole form, or its heading and its text box when the pane is shorter than it; `said` in numbers. */
async function seen(b, selector, whole = true) {
  const pane = await b.read('pane')
  const [[form], [heading], [box]] = [await b.read('boxes', selector), await b.read('boxes', selector + ' h3'), await b.read('boxes', selector + ' ' + FIELD)]
  assert.ok(form && heading && box, 'the form is drawn')
  const inside = ({ top, bottom }) => top >= pane.top - SAME_PX && bottom <= pane.bottom + SAME_PX
  const must = !whole ? [box] : form.bottom - form.top > pane.bottom - pane.top ? [heading, box] : [form]
  const { onTop } = await b.read('spot', selector + ' ' + FIELD)
  const { focused } = await b.read('textOf', '#board ' + selector + ' ' + FIELD)
  return { inView: must.every(inside), onTop, focused, said: 'visible ' + range(pane) + ' at offset ' + Math.round(pane.offset) + ' of ' + Math.round(pane.end) + '; form ' + range(form) + ', text box ' + range(box) }
}
const assertSeen = ({ said, ...is }, must = { inView: true, onTop: true, focused: true }) => assert.deepEqual(is, { ...is, ...must }, said)
/** The first row (or tile) in view; and where the row named `name` is. */
const rowsOf = (b) => b.read('boxes', HOOKS.map((hook) => '[' + hook + ']').join(','), ...HOOKS)
async function firstRow(b) { const { top, bottom } = await b.read('pane'); return (await rowsOf(b)).find((r) => r.bottom > top + SAME_PX && r.top < bottom) }
const topOf = async (b, name) => (await rowsOf(b)).find((r) => r.name === name)?.top
const skipped = (c) => { if (chromeBinary()) return false; c.skip(BROWSER.skipNoChrome); return true }
const placeCase = (id, part, title, run) => caseTest('SWU-PLACE-' + id, part, title, async (c) => { if (!skipped(c)) await run(c) })

// ================================================================ 1. New watch pressed
const SHORT_PX = 190
/** A pane the form fits in with little else, and the space between it and the first row. */
const LOW_PX = 300
const GAP_PX = 12
const PRESSES = [
  ...['home', 'project'].flatMap((key) => Object.entries(SCROLL).flatMap(([label, share]) => [false, true].map((dark) => ({ key, label, share, dark })))),
  ...['home', 'project'].flatMap((key) => [{ key, label: 'with no task', share: 0, empty: true }, { key, label: 'in a pane shorter than the form', share: 0.5, short: true }]),
]
for (const { key, label, share, dark = false, empty, short } of PRESSES) {
  const at = BOARDS[key]
  placeCase('01', [at.name, label, dark ? 'dark' : 'light'].join(', '), 'New watch pressed on ' + at.name + ' ' + label + ' → its form is in view, on top and takes what is typed', async (c) => {
    const b = await open(c, at, { dark, ...(empty ? { tasks: [], projects: [DEFAULT, release] } : {}) })
    if (short) await b.ask('height', (await b.read('pane')).top + SHORT_PX)
    await scroll(b, share)
    await pressNew(b)
    if (process.env.FBTEST_SHOTS && share === 0.5 && !short) fs.writeFileSync(process.env.FBTEST_SHOTS + key + '-' + (dark ? 'dark' : 'light') + '.png', await b.picture())
    assertSeen(await seen(b, NEW_FORM))
    await b.type(DRAFT)
    assert.equal(await b.read('valueOf', FIELD), DRAFT)
  })
}

// ================================================================ 2. pressed again, 3. closed
/** The form opened, brought into view by the owner, and filled in. */
async function filled(b) {
  await pressNew(b)
  await scroll(b, 0)
  await b.press(FIELD)
  await b.type(DRAFT)
}
for (const at of [BOARDS.home, BOARDS.project]) {
  placeCase('02', at.name, 'New watch pressed again on ' + at.name + ' with the form scrolled out of view → it is in view again with what was typed', async (c) => {
    const b = await open(c, at)
    // Low enough that the form can leave the view on any board.
    await b.ask('height', (await b.read('pane')).top + LOW_PX)
    await filled(b)
    await scroll(b, 1)
    assertSeen(await seen(b, NEW_FORM), { inView: false, onTop: false })
    await pressNew(b)
    const now = await seen(b, NEW_FORM)
    assert.equal(await b.read('valueOf', FIELD), DRAFT)
    assertSeen(now, { inView: true, onTop: true })
  })
  for (const [way, close] of [['Cancel', (b) => b.press(NEW_FORM + ' ' + action('cancel'))], ['a save', async (b) => { await b.press(action('watch-save')); await b.ask('answer', ROUTE, { json: { ok: true, revision: 2 } }) }]]) {
    placeCase('03', at.name + ', ' + way, 'the form closed by ' + way + ' on ' + at.name + ' → it is gone, nothing moved further than its room, and New watch opens an empty one', async (c) => {
      const b = await open(c, at)
      await filled(b)
      const [before, first, [form]] = [await b.read('pane'), await firstRow(b), await b.read('boxes', NEW_FORM)]
      const room = form.bottom - form.top + GAP_PX
      await close(b)
      await b.read('still')
      assert.deepEqual(await b.read('boxes', '[' + FORM + ']'), [])
      const moved = [await topOf(b, first.name) - first.top, (await b.read('pane')).offset - before.offset]
      assert.ok(moved.every((px) => Math.abs(px) <= room + SAME_PX), 'the first row and the offset moved ' + moved + ', the form took ' + room)
      await pressNew(b)
      assert.equal(await b.read('valueOf', FIELD), '')
    })
  }
}

// ================================================================ 4. Edit on a card at an edge of the pane
const WATCHES = many(1, { project: release, status: 'watching', watch: promptWatchOf() })
const EDITED = 12
const EDIT = row(EDITED) + ' ' + action('watch-edit')
/** Where the card stands: how far to scroll, from the boxes of the card and its Edit button and the pane. */
const EDGES = Object.freeze({
  'only its head above the lower edge': ({ edit, pane }) => edit.bottom - pane.bottom + 2,
  'its end at the lower edge': ({ card, pane }) => card.bottom - pane.bottom,
  'its top under the header': ({ edit, pane }) => edit.top - pane.top - 2,
})
for (const [label, by] of Object.entries(EDGES)) {
  placeCase('04', label, 'Edit pressed on a watching card with ' + label + ' → the text box of its form is in view, on top and focused', async (c) => {
    const b = await open(c, BOARDS.project, { tasks: WATCHES })
    const [[card], [edit], pane] = [await b.read('boxes', row(EDITED)), await b.read('boxes', EDIT), await b.read('pane')]
    await b.ask('scrollTo', pane.offset + by({ card, edit, pane }))
    await b.press(EDIT)
    await b.read('still')
    assertSeen(await seen(b, '[' + FORM + '="' + FIXTURE.id(EDITED) + '"]', false))
  })
}

// ================================================================ 5. and 6. live updates
const LONG = 'fbtest a longer note. '.repeat(20)
const change = (tasks, n, more) => tasks.map((t) => (t.id === FIXTURE.id(n) ? { ...t, version: t.version + 1, updatedAt: t.updatedAt + 1, ...more } : t))
/** The live updates: [label, the tasks after it, whether the board `at` gets longer or shorter by it (a Home row keeps its height)]. */
const CHANGES = Object.freeze([
  ['a row added above', ({ tasks, add }) => [add, ...tasks], () => true],
  ['a row above removed', ({ tasks }) => tasks.slice(1), () => true],
  ['a row above changed', ({ tasks }) => change(tasks, 2, { title: 'fbtest renamed', note: LONG }), (at) => at === BOARDS.project],
  ['nothing visible changed', ({ tasks }) => change(tasks, 24, { title: 'fbtest renamed' }), () => false],
])
for (const at of [BOARDS.listing, BOARDS.project]) {
  for (const form of [false, true]) {
    for (const [label, next, longer] of CHANGES) {
      placeCase(form ? '06' : '05', [at.name, label, ...(form ? ['form open out of view'] : [])].join(', '), label + ' on ' + at.name + ' scrolled to the middle' + (form ? ' with the form open out of view' : '') + ' → the first visible row stays where it is', async (c) => {
        const b = await open(c, at)
        if (form) await filled(b)
        await scroll(b, 0.5)
        if (form) assertSeen(await seen(b, NEW_FORM), { inView: false, onTop: false })
        const [before, first] = [await b.read('pane'), await firstRow(b)]
        await b.ask('deliver', frameOf(next(at), 2))
        await b.read('still')
        const now = await b.read('pane')
        if (longer(at)) assert.ok(Math.abs(now.end - before.end) > SAME_PX, 'precondition: the board above the row changed its length')
        else if (label.startsWith('nothing')) assert.equal(now.offset, before.offset, 'it does not scroll')
        const moved = await topOf(b, first.name) - first.top
        assert.ok(Math.abs(moved) <= SAME_PX, first.name + ' moved ' + moved + ' px')
        if (form) assert.equal(await b.read('valueOf', FIELD), DRAFT)
      })
    }
  }
}
for (const at of Object.values(BOARDS)) {
  placeCase('06', at.name + ', form in view', 'a task added at the top of ' + at.name + ' while the owner types in the New watch form → the form stays where it is and keeps the focus and every key', async (c) => {
    const b = await open(c, at)
    await filled(b)
    const [before] = await b.read('boxes', NEW_FORM)
    assertSeen(await seen(b, NEW_FORM))
    await b.ask('deliver', frameOf([at.add, ...at.tasks], 2))
    await b.read('still')
    assert.ok(await topOf(b, at.add.id) !== undefined, 'precondition: the new row is drawn')
    const now = await seen(b, NEW_FORM)
    const [form] = await b.read('boxes', NEW_FORM)
    assert.ok(Math.abs(form.top - before.top) <= SAME_PX, 'the form moved ' + (form.top - before.top) + ' px; ' + now.said)
    assertSeen(now)
    await b.type(' more')
    assert.equal(await b.read('valueOf', FIELD), DRAFT + ' more')
  })
}
