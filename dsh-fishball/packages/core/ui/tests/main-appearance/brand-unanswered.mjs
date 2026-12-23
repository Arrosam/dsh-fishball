/**
 * MA-BRAND-WAIT rows: the sidebar brand (fishball-ui's real client and chunks in the scripted shell) before core's
 * settings have answered. Requirements (the lead, 2026-12-23), black-box: while DSH's form is 'loading' and its settings
 * read holds neither a view nor an error, the mark shows no icon and none of the icon's hooks, but an empty seat of the
 * tile's size (the `size` prop, else 24px); --fb-brand-accent is 'transparent' on the mark and the name; the status
 * light, the count pill and the words are as ever. The answer's look is the first one rendered, without the fade; a
 * failed read shows the default until a later one answers; nothing that will never answer is waited for; a shown look is
 * never emptied. Every row but DT-02 has its strip frame before the settings, or a look that needs none; the wait for the
 * strip after the settings is strip-wait.mjs's. The page follows the same rule at the same moment (unanswered.mjs has its rows).
 * Techniques: ST (waiting → saved / failed → saved; shown → loading; collapse and expand; unmount), DT (status × answer;
 * settings events × page and brand; settings faces), EP / BVA (wide / rail; the size prop, given and not). Every
 * committed render is recorded, so a look shown for one render only is seen. Boxes and shadows are Chromium's.
 */
import assert from 'node:assert/strict'
import { documentOf, measure } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { measureAccent } from '../brand/motion.mjs'
import { ICON } from '../project-icon/constants.mjs'
import { markNodes, shown, stripOf } from '../support/appearance-brand.mjs'
import { appearancePage, settingsRead } from '../support/appearance-page.mjs'
import { BADGE, HOOK as BRAND, SLOT, STATE_DOT, STATUS, WORDMARK } from '../support/brand.mjs'
import { brandPage } from '../support/brand-shell.mjs'
import { THEME as DSH_THEME } from '../support/contrast.mjs'
import { assertBrand, shadowHas } from './brand.mjs'
import { DRAWING, HOOK, PILL, SIZE, accentOf } from './constants.mjs'
import { assertLook } from './page.mjs'
import { DEFAULT, DRAWN, FACES, FIRST, SAVED, SETTINGS, browserRow, sized } from './waiting.mjs'

const show = (v) => JSON.stringify(v)
const FADE = 'data-fishball-logo-art-fade'
const LIGHT = 'data-fishball-logo-light'
export const VIEWS = Object.freeze([['wide', false], ['rail', true]])
/** What assertBrand and the recorded renders expect of a look ({icon, color}, and a drawing's revision when it is not DRAWN's). */
export const expectedOf = ({ icon, color, revision = DRAWN.revision }) => ({ icon, accent: accentOf(color), revision: icon === DRAWING ? revision : undefined })
/** One render of the brand: the icon hooks on the mark, the tiles and svgs in it (but the light's own StateDot), the accent on the mark and the name. */
const frameOf = ({ icon, accent, revision }) => ({ art: icon ?? null, accent: accent ?? null, revision: revision === undefined ? null : String(revision), tiles: icon ? 1 : 0, svgs: icon ? 1 : 0, vars: [accent ?? 'transparent'] })
export const WAITING = Object.freeze(frameOf({}))
export const frameOfLook = (look) => frameOf(expectedOf(look))

const has = (node, name) => node.props[name] !== undefined && node.props[name] !== false
/** Records every committed render of the mark: the frames without repeats, the icons rendered with the fade and those frames' places. */
function recorder() {
  const frames = []
  const fades = []
  const fadedFrames = new Set()
  function commit(tree) {
    const mark = findAll(tree, (n) => has(n, BRAND.mark))[0]
    if (!mark) return
    const nodes = findAll([mark], () => true)
    const text = (name) => (mark.props[name] === undefined ? null : String(mark.props[name]))
    const accents = [mark, ...findAll(tree, (n) => has(n, BRAND.name))].map((n) => String(n.props.style?.[HOOK.accentVar]).toLowerCase())
    const frame = {
      art: text(HOOK.art), accent: text(HOOK.accent), revision: text(HOOK.revision),
      tiles: nodes.filter((n) => has(n, HOOK.tile)).length, svgs: nodes.filter((n) => n.tag === 'svg' && n.props['data-primitive'] !== STATE_DOT).length, vars: [...new Set(accents)],
    }
    if (show(frame) !== show(frames.at(-1))) frames.push(frame)
    if (nodes.some((n) => has(n, FADE))) { fades.push(frame.art); fadedFrames.add(frames.length - 1) }
  }
  return { frames, fades, fadedFrames, commit }
}

/** The brand page on `face`'s configForms (settingsRead(), or a face of FACES), with its renders recorded, its timers on `clock` when given. */
async function facedBrand(c, face, clock) {
  const { commit, ...recorded } = recorder()
  const p = await brandPage(c, {
    shimOptions: { commit },
    prepareWorld(w) {
      if (clock) w.onSandbox = (sandbox) => clock.install(sandbox)
      const { describe: _served, ...native } = w.services.configForms
      w.services.configForms = { ...native, ...face.forms(native) }
    },
  })
  return Object.assign(p, recorded)
}
/** A brand whose settings read is still unanswered, collapsed to the rail when asked. */
export async function waitingBrand(c, { rail = false, read = settingsRead(), clock } = {}) {
  const p = await facedBrand(c, read, clock)
  if (rail) await p.setCollapsed(true)
  return { read, p }
}
const answer = async (p, act) => { act(); await p.settle() }
function assertWaiting(p, why) {
  assert.ok(p.markRoot(), why + ': the mark is not there')
  assert.deepEqual(p.frames, [WAITING], why + ': renders')
}
/** The brand's status as the owner meets it: everything the waiting leaves alone. */
function statusOf(p) {
  const text = (hook) => { const node = p.byHook(hook)[0]; return node ? p.text(node) : null }
  const light = p.byHook(LIGHT, undefined, markNodes(p))[0]
  return {
    state: p.markRoot().props[BRAND.state], light: light?.props[LIGHT], dot: p.stateDot(p.markRoot())?.props['data-state'],
    pill: text(BRAND.badge), status: text(BRAND.status), name: text(BRAND.name),
    button: ['aria-label', 'aria-description', 'title'].map((name) => p.button().getAttribute(name)),
  }
}

/** The boxes in the brand button, relative to it: the mark, the tile, the light, the pill, the name; and the mark's empty elements. */
const BOXES = String(function boxes(arg) {
  const mark = document.querySelector('[' + arg.mark + ']')
  const from = (mark.closest('button') ?? mark).getBoundingClientRect()
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [r.left - from.left, r.top - from.top, r.width, r.height] }
  const find = (hook) => document.querySelector('[' + hook + ']')
  const painted = (el) => { const s = getComputedStyle(el); return s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || parseFloat(s.borderTopWidth) > 0 }
  const own = [...mark.querySelectorAll('*')].filter((el) => !el.closest('[' + arg.light + '], [' + arg.badge + ']'))
  return {
    around: { mark: box(mark), light: box(find(arg.light)), pill: box(find(arg.badge)), name: box(find(arg.name)) },
    tile: box(find(arg.tile)),
    seats: own.filter((el) => el.childNodes.length === 0 && !painted(el)).map(box),
  }
})
/** DSH's own layout of the brand row and the rail (dsh-client-ui-sidebar SidebarRoot.module.css, 0.3.0-rc.2): the scripted shell has no styles. */
const SHELL_LAYOUT = [
  '[data-shell-brand] { display: inline-flex; align-items: center; min-width: 0; padding: 0; border: none; overflow: hidden }',
  '[data-brand-identity] { display: inline-flex; align-items: center; gap: 5px; min-width: 0; height: 24px }',
  '[data-rail-mark], [data-slot="' + SLOT.mark + '"] { display: inline-flex; flex: none; justify-content: center; align-items: center }',
  '[data-slot="' + SLOT.name + '"] { display: inline-flex; align-items: center; gap: 6px; min-width: 0; height: 24px; font-size: 18px; font-weight: 600; line-height: 24px }',
].join('\n')
const boxesOf = (p, node) => measure(documentOf({ tree: [sized(node)], sheets: [SHELL_LAYOUT, p.styleText()] }), BOXES, { mark: BRAND.mark, light: LIGHT, badge: BRAND.badge, name: BRAND.name, tile: HOOK.tile })
/** Waiting had an empty, unpainted seat where the tile then is, and nothing around it moved. */
function assertSeat(waiting, answered, side, why) {
  assert.equal(waiting.tile, null, why + ': a tile while waiting')
  assert.deepEqual(answered.tile?.slice(2), [side, side], why + ': the tile once answered')
  assert.ok(waiting.seats.some((seat) => show(seat) === show(answered.tile)), why + ': no empty seat at ' + show(answered.tile) + ', only ' + show(waiting.seats))
  assert.deepEqual(waiting.around, answered.around, why + ': something moved')
}

/** How the brand goes away. */
export const ENDS = Object.freeze([
  ['the shell unmounts', (p) => p.unmountPage()],
  ['the part is disposed', (p) => p.unmountBrand()],
  ['the Fishball page closes', (p) => p.setPageMark(false)],
])

export function registerBrandUnansweredCases() {
  // ================================================================ 1. waiting
  for (const [view, rail] of VIEWS) {
    browserRow('MA-BRAND-WAIT-EP-01', view, '(Chromium, ' + view + ') an empty seat the size of the ' + SIZE.tile + 'px tile stands in its place; the mark, light, pill and name keep their boxes when the icon arrives', async (c) => {
      const { read, p } = await waitingBrand(c, { rail })
      await shown(p, { cards: 1 })
      const waiting = await boxesOf(p, p.brandButton())
      assert.deepEqual([waiting.around.light, waiting.around.pill].includes(null), false, 'the light or the pill is missing: ' + show(waiting.around))
      assert.equal(waiting.around.name === null, rail, 'the name: ' + show(waiting.around))
      await answer(p, () => read.answer(SETTINGS))
      assertSeat(waiting, await boxesOf(p, p.brandButton()), SIZE.tile, view)
    })
  }
  for (const size of [undefined, SIZE.tile - 1, SIZE.tile, SIZE.tile + 1, 2 * SIZE.tile]) {
    const side = size ?? SIZE.tile
    browserRow('MA-BRAND-WAIT-BVA-01', 'size ' + size, '(Chromium) a mark given size ' + size + ': the empty seat, then the tile, is ' + side + 'px square', async (c) => {
      const { read, p } = await waitingBrand(c)
      await shown(p)
      await p.ui.mount('fbtest-sized-mark', SLOT.mark, size === undefined ? {} : { size })
      const mark = () => p.ui.byHook(BRAND.mark)[0]
      const waiting = await boxesOf(p, mark())
      await answer(p, () => read.answer(SETTINGS))
      assertSeat(waiting, await boxesOf(p, mark()), side, 'size ' + size)
    })
  }
  const STATES = [
    // [label, status, the pill's text, how the state is reached, open cards]; the status text ends with the pill's count.
    ['connected', STATUS.connected, null, () => {}],
    ['working', STATUS.working, null, (p) => p.setRunning(true)],
    ['one card', STATUS.attention, String(BADGE.first), () => {}, BADGE.first],
    ['a hundred cards', STATUS.attention, BADGE.overText, () => {}, BADGE.over],
    ['offline', STATUS.offline, null, (p) => p.failConnection(true)],
  ]
  for (const [label, status, pill, reach, cards] of STATES) {
    caseTest('MA-BRAND-WAIT-DT-01', label, label + ': the state attribute, light, count pill, status text and name read the same while waiting as once answered; only the icon is missing', async (c) => {
      const { read, p } = await waitingBrand(c)
      await shown(p, { cards })
      await reach(p)
      assertWaiting(p, label)
      const waiting = statusOf(p)
      assert.deepEqual([waiting.state, waiting.dot, waiting.pill, waiting.status], [status.state, status.dot, pill, pill ? status.text + ' (' + pill + ')' : status.text], show(waiting))
      for (const word of [WORDMARK.text, WORDMARK.tag]) assert.ok(waiting.name.includes(word), 'the name: ' + waiting.name)
      await answer(p, () => read.answer(SETTINGS))
      assertBrand(p, expectedOf(SAVED), 'answered')
      assert.deepEqual(statusOf(p), waiting, 'the answer changed the status')
    })
  }
  for (const dsh of DSH_THEME.all()) {
    browserRow('MA-BRAND-WAIT-ST-01', dsh.id, '(Chromium, DSH ' + dsh.id + ') the tag\'s hard shadow has no magenta while waiting, then the saved accent; the count pill is ' + PILL + ' throughout', async (c) => {
      const { read, p } = await waitingBrand(c)
      await shown(p, { cards: 1 })
      const drawn = () => measureAccent(p.brandButton(), p.styleText(), dsh)
      const waiting = await drawn()
      await answer(p, () => read.answer(SETTINGS))
      const answered = await drawn()
      assert.deepEqual([waiting.missing, answered.missing], [undefined, undefined])
      assert.equal(shadowHas(waiting.shadow, accentOf(DEFAULT.color)), false, 'magenta while waiting: ' + waiting.shadow)
      assert.ok(shadowHas(answered.shadow, accentOf(SAVED.color)), 'answered: ' + answered.shadow)
      assert.deepEqual([waiting.fill, answered.fill], [PILL, PILL], 'the count pill')
    })
  }

  // ================================================================ 2. the answer's look is the first one, without the fade
  for (const [view, rail] of VIEWS) {
    for (const [label, drawing, settings, look] of FIRST) {
      caseTest('MA-BRAND-WAIT-ST-02', [view, label].join(', '), '(' + view + ') ' + label + ': nothing until the settings answer, then ' + show(look) + ' is the first and only look rendered, without the fade', async (c) => {
        const { read, p } = await waitingBrand(c, { rail })
        await shown(p, { mainIcon: drawing })
        assertWaiting(p, 'the state is known')
        if (drawing) {
          for (const value of [null, drawing]) await p.deliver('strip', stripOf(value))
          assertWaiting(p, 'the drawing went and came back')
        }
        await answer(p, () => read.answer(settings))
        assertBrand(p, expectedOf(look), 'answered', { rail })
        assert.deepEqual(p.frames, [WAITING, frameOfLook(look)], 'renders')
        assert.deepEqual(p.fades, [], 'renders with the fade')
      })
    }
  }
  caseTest('MA-BRAND-WAIT-ST-03', 'the settings answer first', 'the settings answer before the strip, the cards and the sessions list: the saved look is still the only one, without the fade', async (c) => {
    const { read, p } = await waitingBrand(c)
    await answer(p, () => read.answer(SETTINGS))
    await shown(p)
    assert.deepEqual([p.frames, p.fades], [[WAITING, frameOfLook(SAVED)], []])
  })
  caseTest('MA-BRAND-WAIT-ST-03', 'answered before the brand', 'the settings answered before the brand mounts: its first render has the saved look', async (c) => {
    const read = settingsRead()
    read.answer(SETTINGS)
    const p = await facedBrand(c, read)
    await shown(p)
    assert.deepEqual([p.frames, p.fades], [[frameOfLook(SAVED)], []])
  })
  caseTest('MA-BRAND-WAIT-ST-04', 'a later change', 'nothing saved, a drawing shown by a late answer without the fade; a redrawn one then fades in as ever', async (c) => {
    const { read, p } = await waitingBrand(c)
    await shown(p, { mainIcon: ICON.colored(DRAWN.color, DRAWN.revision) })
    await answer(p, () => read.answer({}))
    assert.deepEqual(p.fades, [], 'the first look faded in')
    await p.deliver('strip', stripOf(ICON.colored('amber', DRAWN.revision + 1)))
    assertBrand(p, { icon: DRAWING, accent: accentOf('amber'), revision: DRAWN.revision + 1 }, 'redrawn')
    assert.ok(p.fades.length > 0, 'the redrawn icon does not fade in')
  })

  // ================================================================ 3. a failed read
  for (const [view, rail] of VIEWS) {
    caseTest('MA-BRAND-WAIT-ST-05', view, '(' + view + ') the read fails (the form stays loading): the default fishball in magenta; a later read replaces it with the saved look', async (c) => {
      const { read, p } = await waitingBrand(c, { rail })
      await shown(p)
      assertWaiting(p, 'before the failure')
      await answer(p, read.fail)
      assert.equal(read.form.getSnapshot().status, 'loading', 'the fixture: DSH leaves the form loading')
      assertBrand(p, expectedOf(DEFAULT), 'failed', { rail })
      await answer(p, () => read.answer(SETTINGS))
      assertBrand(p, expectedOf(SAVED), 'answered later', { rail })
      assert.deepEqual(p.frames, [WAITING, frameOfLook(DEFAULT), frameOfLook(SAVED)], 'renders')
    })
  }

  // ================================================================ 4. nothing to wait for
  for (const [label, make] of FACES) {
    caseTest('MA-BRAND-WAIT-DT-02', label, label + ' → nobody waits for the settings: the default fishball in magenta as soon as the first strip frame says main has no drawing', async (c) => {
      const p = await facedBrand(c, make())
      assertWaiting(p, 'before the strip frame')
      await shown(p)
      assertBrand(p, expectedOf(DEFAULT), label)
      assert.deepEqual(p.frames, [WAITING, frameOfLook(DEFAULT)], 'renders')
    })
  }

  // ================================================================ 5. a shown look stays; mounted again
  const BACK = [
    ['answered, then loading again', (read) => read.answer(SETTINGS), (read) => read.reload()],
    ['answered, then a failed refresh', (read) => read.answer(SETTINGS), (read) => { read.reload(); read.fail() }],
    ['failed, then loading again', (read) => read.fail(), (read) => read.reload()],
  ]
  for (const [label, first, back] of BACK) {
    caseTest('MA-BRAND-WAIT-ST-06', label, label + ': the mark always keeps an icon, also when collapsed to the rail and expanded meanwhile', async (c) => {
      const { read, p } = await waitingBrand(c)
      await shown(p)
      await answer(p, () => first(read))
      const from = p.frames.length
      assert.deepEqual([from, p.frames[0]], [2, WAITING], 'renders until the first look')
      await answer(p, () => back(read))
      for (const rail of [true, false]) await p.setCollapsed(rail)
      assert.deepEqual(p.frames.slice(from).filter((f) => f.art === null || f.svgs !== 1 || f.vars.includes('transparent')), [], 'renders without an icon')
      assert.equal(typeof p.markRoot().props[HOOK.art], 'string', 'the icon is gone')
    })
  }
  caseTest('MA-BRAND-WAIT-ST-07', 'mounted again', 'collapsed and expanded while waiting the seat stays empty; after the answer the rail, the wide row and a mark of another size show the saved look at once, without the fade', async (c) => {
    const { read, p } = await waitingBrand(c)
    await shown(p)
    for (const rail of [true, false]) await p.setCollapsed(rail)
    assertWaiting(p, 'mounted again while waiting')
    await answer(p, () => read.answer(SETTINGS))
    for (const rail of [true, false]) { await p.setCollapsed(rail); assertBrand(p, expectedOf(SAVED), rail ? 'rail' : 'wide', { rail }) }
    await p.unmountPage()
    await p.ui.mount('fbtest-sized-mark', SLOT.mark, { size: 2 * SIZE.tile })
    assert.equal(p.ui.byHook(HOOK.art, SAVED.icon).length, 1, 'the mark of another size')
    assert.deepEqual([p.frames, p.fades], [[WAITING, frameOfLook(SAVED)], []], 'renders')
  })

  // ================================================================ 6. one rule with the page; nothing left behind
  const EVENTS = [
    ['a saved look', (read) => read.answer(SETTINGS), SAVED],
    ['nothing saved', (read) => read.answer({}), DEFAULT],
    ['a section the form cannot decode', (read) => read.answer(null), DEFAULT],
    ['no core namespace', (read) => read.unserved(), DEFAULT],
    ['a failure', (read) => read.fail(), DEFAULT],
  ]
  for (const [label, act, look] of EVENTS) {
    caseTest('MA-BRAND-WAIT-DT-03', label, 'the page and the brand on one read: both wait, then ' + label + ' ends it for both with ' + show(look), async (c) => {
      const { read, p: brand } = await waitingBrand(c)
      const p = await appearancePage(c, { forms: read.forms, mainIcon: null })
      await shown(brand)
      assertWaiting(brand, 'the brand')
      assert.equal(p.html.getAttribute(HOOK.mainIcon), null, 'the page does not wait')
      act(read)
      await Promise.all([brand.settle(), p.page.settle()])
      assertBrand(brand, expectedOf(look), 'the brand')
      assertLook(p, look, 'the page')
    })
  }
  const BEFORE = [['waiting', () => {}], ['answered', (read) => read.answer(SETTINGS)], ['failed', (read) => read.fail()]]
  for (const [end, leave] of ENDS) {
    for (const [state, reach] of BEFORE) {
      caseTest('MA-BRAND-WAIT-ST-08', [state, end].join(', '), state + ', then ' + end + ': no listener of the brand is left on the form or the read, and a late answer renders nothing and breaks nothing', async (c) => {
        const { read, p } = await waitingBrand(c)
        await shown(p)
        assert.ok(read.form.listeners > 0 && read.mirror.listeners > 1, 'the brand does not follow the form and the read')
        await answer(p, () => reach(read))
        await leave(p)
        // One listener is the fixture's own: the form deriving from the read.
        assert.deepEqual([read.form.listeners, read.mirror.listeners], [0, 1], 'listeners left')
        const renders = p.frames.length
        await answer(p, () => read.answer(SETTINGS))
        assert.deepEqual([p.frames.length, p.world.staleUpdates, p.world.errors, p.world.failedFibers], [renders, 0, [], []], 'after the late answer')
      })
    }
  }
}
