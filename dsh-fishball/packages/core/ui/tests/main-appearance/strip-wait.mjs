/**
 * MA-STRIP rows: main's look after core's settings answered, while main's own drawing has not come yet (it comes later,
 * in core's `strip` frame). Requirements (the lead's review finding 1, 2026-12-23), black-box, one rule for the sidebar
 * brand (mark and tag shadow) and fishball-page (<html>, main row, main reply avatar):
 * - a valid preset with a valid colour never waits; any other settings depend on the drawing and wait for the first
 *   strip frame, still showing nothing;
 * - that frame ends the wait at once: a valid drawing is the first and only look; null, a versioned clear, an invalid
 *   drawing or no `mainIcon` give the look without one;
 * - so does the page stream closing for good; one that only retries does not; else the wait ends STRIP_WAIT_MS after the
 *   settings were known, and a drawing that comes later still replaces that look;
 * - a shown look is never emptied, the first look never fades in, and leaving while waiting leaves nothing behind.
 * Techniques: DT (settings × what ends the wait), BVA (1 ms before the end, the end), ST (order of the events), EP (brand
 * / page, wide / rail). Every render of the mark and the main row and every write on <html> is recorded; all timers run on a
 * virtual clock (../support/brand-motion.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { MALICIOUS } from '../project-icon/constants.mjs'
import { stripOf } from '../support/appearance-brand.mjs'
import { settingsRead } from '../support/appearance-page.mjs'
import { BRAND_FIXTURE } from '../support/brand.mjs'
import { virtualClock } from '../support/brand-motion.mjs'
import { HEALTH } from '../support/page-stream.mjs'
import { assertBrand } from './brand.mjs'
import { ENDS, WAITING, expectedOf, frameOfLook, waitingBrand } from './brand-unanswered.mjs'
import { DRAWING, HOOK, SCHEMES, STRIP_WAIT_MS, accentOf, stored, tileOf } from './constants.mjs'
import { VARS, assertLook, assertTileAvatar, avatarOf } from './page.mjs'
import { waitingPage } from './unanswered.mjs'
import { DEFAULT, DEPENDENT, DRAWING_VALUE, SAVED, SETTINGS, browserRow } from './waiting.mjs'

const show = (v) => JSON.stringify(v)
const DRAWN_LOOK = Object.freeze({ icon: DRAWING, color: DRAWING_VALUE.iconColor })
/** The versioned clear of main's drawing, as core keeps it (amenities/taskboard/docs/project-icon.md "Clearing (versioned)"). */
const CLEARED = Object.freeze({ drawnIcon: null, iconColor: null, iconRevision: 4 })
const withoutRepeats = (values) => values.filter((value, i) => i === 0 || show(value) !== show(values[i - 1]))

/**
 * One surface on a settings read, driven alike: `strip(value)` one strip frame (undefined: without `mainIcon`), `close()` /
 * `retry()` the page stream closed for good / retrying, `tick(ms)`, `settle()`, `looks(expected, why)`: the look shown now is
 * the last of `expected`, and nothing but nothing and then exactly these was ever rendered or written.
 */
const brand = (rail) => async (c, { read, clock }) => {
  const { p } = await waitingBrand(c, { rail, read, clock })
  await p.deliver('asks', { managerSessionId: BRAND_FIXTURE.manager, cards: [] })
  await p.setSessions({ phase: 'ready', byId: { [BRAND_FIXTURE.manager]: { id: BRAND_FIXTURE.manager, running: false, blank: false } } })
  return {
    p, settle: () => p.settle(),
    strip: (value) => p.deliver('strip', stripOf(value)),
    close: () => p.failConnection(true),
    retry: () => p.failConnection(false),
    async tick(ms) { clock.tick(ms); await p.settle() },
    looks(expected, why) {
      assert.deepEqual(p.frames, [WAITING, ...expected.map(frameOfLook)], why + ': renders')
      if (expected.length === 0) return
      assertBrand(p, expectedOf(expected.at(-1)), why, { rail })
      assert.equal(p.fades.includes(expected[0].icon), false, why + ': the first look fades in')
    },
  }
}
const page = (wide) => async (c, { read, clock }) => {
  const { p } = await waitingPage(c, { wide, read, clock })
  return {
    p, settle: () => p.page.settle(),
    strip: (value) => p.strip(value),
    close: () => p.health(HEALTH.closed),
    retry: () => p.health(HEALTH.stale),
    tick: (ms) => p.tick(ms),
    looks(expected, why) {
      assert.deepEqual(withoutRepeats(p.published(HOOK.mainIcon)), withoutRepeats(expected.map((look) => look.icon)), why + ': icons written on <html>')
      assert.deepEqual(withoutRepeats(p.published(HOOK.vars.theme).map((v) => v.trim().toLowerCase())), withoutRepeats(expected.map((look) => accentOf(look.color))), why + ': colours written on <html>')
      assert.deepEqual(p.rows, withoutRepeats([{ icon: null, svgs: 0 }, ...expected.map((look) => ({ icon: look.icon, svgs: 1 }))]), why + ': the main row\'s renders')
      if (expected.length > 0) assertLook(p, expected.at(-1), why)
      else for (const name of VARS) assert.deepEqual(p.published(name), [], why + ': ' + name + ' was published')
    },
  }
}
const WIDE = Object.freeze([['brand', brand(false)], ['page', page(true)]])
const RAIL = Object.freeze([['brand, rail', brand(true)], ['page, rail', page(false)]])

/** `surface` on a fresh read and clock, its settings unanswered; `answer(act)` makes the read say so. */
async function start(c, surface) {
  const read = settingsRead()
  const clock = virtualClock()
  const s = await surface(c, { read, clock })
  s.looks([], 'the settings are unanswered')
  return Object.assign(s, { read, clock, async answer(act) { act(read); await s.settle() } })
}
/** The same, with nothing saved: waiting for the strip. */
async function startWaiting(c, surface) {
  const s = await start(c, surface)
  await s.answer((read) => read.answer({}))
  s.looks([], 'nothing saved, no strip frame yet')
  return s
}

/** What ends the wait: [label, act, whether main's drawing came with it]. */
const ENDINGS = Object.freeze([
  ['a drawing', (s) => s.strip(DRAWING_VALUE), true],
  ['mainIcon null', (s) => s.strip(null), false],
  ['a frame without mainIcon', (s) => s.strip(undefined), false],
  ['a versioned clear', (s) => s.strip(CLEARED), false],
  ['an invalid drawing', (s) => s.strip(MALICIOUS[0][1]), false],
  ['the stream closing for good', (s) => s.close(), false],
  [STRIP_WAIT_MS + ' ms', async (s) => {
    await s.tick(STRIP_WAIT_MS - 1)
    s.looks([], (STRIP_WAIT_MS - 1) + ' ms')
    await s.tick(1)
  }, false],
])

export function registerStripWaitCases() {
  // ================================================================ DT: the settings × what ends the wait
  for (const [surfaces, settings] of [[WIDE, DEPENDENT], [RAIL, DEPENDENT.slice(0, 1)]]) {
    for (const [where, surface] of surfaces) {
      for (const [saved, known, without, withDrawing] of settings) {
        for (const [ending, act, drawn] of ENDINGS) {
          const look = drawn ? withDrawing : without
          caseTest('MA-STRIP-DT-01', [where, saved, ending].join(', '), '(' + where + ') ' + saved + ': still nothing until ' + ending + ', then at once ' + show(look) + ', the first and only look, without the fade', async (c) => {
            const s = await start(c, surface)
            await s.answer(known)
            s.looks([], 'the settings are known')
            await act(s)
            s.looks([look], ending)
            await s.tick(2 * STRIP_WAIT_MS)
            s.looks([look], 'later')
          })
        }
      }
    }
  }

  for (const [where, surface] of WIDE) {
    const row = (id, label, title, fn) => caseTest(id, [where, label].join(', '), '(' + where + ') ' + title, fn)
    // ================================================================ a look that needs no drawing
    row('MA-STRIP-EP-01', 'a preset with a colour', 'a valid preset and colour saved, no strip frame ever: shown as soon as the settings answer; a drawing later changes nothing', async (c) => {
      const s = await start(c, surface)
      await s.answer((read) => read.answer(SETTINGS))
      s.looks([SAVED], 'answered')
      await s.strip(DRAWING_VALUE)
      await s.tick(2 * STRIP_WAIT_MS)
      s.looks([SAVED], 'a drawing later')
    })

    // ================================================================ BVA: a slow strip
    row('MA-STRIP-BVA-01', 'just in time', 'a drawing ' + (STRIP_WAIT_MS - 1) + ' ms after the settings is the first and only look', async (c) => {
      const s = await startWaiting(c, surface)
      await s.tick(STRIP_WAIT_MS - 1)
      await s.strip(DRAWING_VALUE)
      await s.tick(STRIP_WAIT_MS)
      s.looks([DRAWN_LOOK], 'just in time')
    })
    row('MA-STRIP-BVA-01', 'too late', 'no frame within ' + STRIP_WAIT_MS + ' ms: the default; a drawing that comes later still replaces it', async (c) => {
      const s = await startWaiting(c, surface)
      await s.tick(STRIP_WAIT_MS)
      s.looks([DEFAULT], 'the end of the wait')
      await s.tick(1)
      await s.strip(DRAWING_VALUE)
      s.looks([DEFAULT, DRAWN_LOOK], 'the late drawing')
    })
    row('MA-STRIP-BVA-02', 'slow settings', 'the settings take longer than the whole wait: it begins only when they are known', async (c) => {
      const s = await start(c, surface)
      await s.tick(3 * STRIP_WAIT_MS)
      await s.answer((read) => read.answer({}))
      await s.tick(STRIP_WAIT_MS - 1)
      s.looks([], (STRIP_WAIT_MS - 1) + ' ms after the settings')
      await s.tick(1)
      s.looks([DEFAULT], STRIP_WAIT_MS + ' ms after the settings')
    })

    // ================================================================ ST: the page stream
    row('MA-STRIP-ST-01', 'retrying', 'a stream that only retries, again and again: the wait goes on and ends at ' + STRIP_WAIT_MS + ' ms', async (c) => {
      const s = await startWaiting(c, surface)
      for (let i = 0; i < 3; i++) await s.retry()
      await s.tick(STRIP_WAIT_MS - 1)
      await s.retry()
      s.looks([], 'retrying')
      await s.tick(1)
      s.looks([DEFAULT], 'the end of the wait')
    })
    row('MA-STRIP-ST-01', 'retrying, then a drawing', 'the retry succeeds within the wait: the drawing is the first and only look', async (c) => {
      const s = await startWaiting(c, surface)
      await s.retry()
      await s.tick(STRIP_WAIT_MS / 2)
      await s.strip(DRAWING_VALUE)
      s.looks([DRAWN_LOOK], 'back')
    })
    row('MA-STRIP-ST-01', 'retrying, then closed', 'the retry gives up: the default at once', async (c) => {
      const s = await startWaiting(c, surface)
      await s.retry()
      s.looks([], 'retrying')
      await s.close()
      s.looks([DEFAULT], 'closed')
    })
    row('MA-STRIP-ST-02', 'closed before the settings', 'the stream closed for good before the settings answer: nothing until they do, then the default at once', async (c) => {
      const s = await start(c, surface)
      await s.close()
      s.looks([], 'closed, the settings unanswered')
      await s.answer((read) => read.answer({}))
      s.looks([DEFAULT], 'answered')
    })
    row('MA-STRIP-ST-02', 'retrying before the settings', 'the stream was retrying before the settings answer: the drawing is still waited for', async (c) => {
      const s = await start(c, surface)
      await s.retry()
      await s.answer((read) => read.answer({}))
      s.looks([], 'answered')
      await s.strip(DRAWING_VALUE)
      s.looks([DRAWN_LOOK], 'the drawing')
    })

    // ================================================================ ST: the settings change; a shown look stays
    row('MA-STRIP-ST-03', 'a preset saved while waiting', 'the settings read failed and the strip is waited for; a later read holds a preset: shown at once, never the default', async (c) => {
      const s = await start(c, surface)
      await s.answer((read) => read.fail())
      s.looks([], 'failed')
      await s.answer((read) => read.answer(SETTINGS))
      s.looks([SAVED], 'answered later')
    })
    row('MA-STRIP-ST-04', 'the drawing chosen later', 'a preset shown, no strip frame ever; then nothing saved, then the drawing in leaf, then the drawing comes: each look at once, never nothing again', async (c) => {
      const s = await start(c, surface)
      await s.answer((read) => read.answer(SETTINGS))
      const looks = [SAVED]
      for (const [settings, look] of [[{}, DEFAULT], [stored(DRAWING, 'leaf'), { icon: 'fishball', color: 'leaf' }]]) {
        await s.answer((read) => read.answer(settings))
        looks.push(look)
        s.looks(looks, show(settings))
      }
      await s.strip(DRAWING_VALUE)
      s.looks([...looks, { icon: DRAWING, color: 'leaf' }], 'the drawing')
    })
    row('MA-STRIP-ST-04', 'the stream drops later', 'the drawing shown; the stream retries, closes and the settings load again: always an icon', async (c) => {
      const s = await startWaiting(c, surface)
      await s.strip(DRAWING_VALUE)
      for (const drop of [() => s.retry(), () => s.close(), () => s.answer((read) => read.reload()), () => s.tick(2 * STRIP_WAIT_MS)]) {
        await drop()
        s.looks([DRAWN_LOOK], 'after a drop')
      }
    })
  }

  // ================================================================ the brand mounted again; one rule for both
  caseTest('MA-STRIP-ST-05', 'collapsed while waiting', 'the sidebar collapsed and expanded while the strip is waited for: the wait neither ends nor starts over', async (c) => {
    const s = await startWaiting(c, brand(false))
    for (const rail of [true, false]) { await s.tick(STRIP_WAIT_MS / 4); await s.p.setCollapsed(rail) }
    await s.tick(STRIP_WAIT_MS / 2 - 1)
    s.looks([], (STRIP_WAIT_MS - 1) + ' ms')
    await s.tick(1)
    s.looks([DEFAULT], STRIP_WAIT_MS + ' ms')
  })
  caseTest('MA-STRIP-ST-06', 'one moment', 'the page and the brand on one settings read and one clock: both wait at ' + (STRIP_WAIT_MS - 1) + ' ms, both show the default at ' + STRIP_WAIT_MS + ' ms', async (c) => {
    const [read, clock] = [settingsRead(), virtualClock()]
    const both = [await brand(false)(c, { read, clock }), await page(true)(c, { read, clock })]
    const step = async (act, looks, why) => { act(); for (const s of both) await s.settle(); for (const s of both) s.looks(looks, why) }
    await step(() => read.answer({}), [], 'nothing saved')
    await step(() => clock.tick(STRIP_WAIT_MS - 1), [], 'just before')
    await step(() => clock.tick(1), [DEFAULT], 'the end')
  })

  // ================================================================ leaving while waiting
  const LEAVING = [
    ...ENDS.map(([end, leave]) => ['brand, ' + end, brand(false), leave, (p) => p.live('strip').length]),
    ['page, the page unmounts', page(true), (p) => p.unmount(), (p) => p.stream.count],
  ]
  for (const [label, surface, leave, readers] of LEAVING) {
    caseTest('MA-STRIP-ST-07', label, label + ' while the strip is waited for: no reader of the settings or the stream is left, and neither the time nor the settings show anything', async (c) => {
      const s = await startWaiting(c, surface)
      assert.ok(readers(s.p) > 0, 'the strip is not read')
      await leave(s.p)
      // One listener is the fixture's own: the form deriving from the read.
      assert.deepEqual([s.read.form.listeners, s.read.mirror.listeners, readers(s.p)], [0, 1, 0], 'readers left')
      const left = show([s.p.frames, s.p.rows])
      await s.tick(2 * STRIP_WAIT_MS)
      await s.answer((read) => read.answer(SETTINGS))
      assert.equal(show([s.p.frames, s.p.rows]), left, 'rendered after leaving')
      if (s.p.published) for (const name of [HOOK.mainIcon, ...VARS]) assert.deepEqual(s.p.published(name), [], name + ' published after leaving')
      assert.deepEqual(s.clock.errors, [], 'a timer failed')
    })
  }

  // ================================================================ the reply avatar (Chromium)
  for (const scheme of SCHEMES) {
    browserRow('MA-STRIP-ST-08', scheme, '(Chromium, ' + scheme + ') nothing saved: the main reply avatar paints nothing until the strip frame, then the drawing\'s tile', async (c) => {
      const s = await startWaiting(c, page(true))
      const waiting = await avatarOf(s.p, scheme)
      assert.deepEqual([waiting.backgroundImage, waiting.backgroundColor, waiting.contentSvg], ['none', 'rgba(0, 0, 0, 0)', null], 'painted while waiting: ' + show(waiting))
      await s.strip(DRAWING_VALUE)
      assertTileAvatar(await avatarOf(s.p, scheme), tileOf(DRAWN_LOOK.color)[scheme], '<circle', 'the drawing')
    })
  }
}
