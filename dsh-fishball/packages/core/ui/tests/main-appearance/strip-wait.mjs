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
 * - a frame whose `mainIconBoard` is 'awaited' or 'absent' (constants.mjs BOARD) says nothing about the drawing: awaited
 *   goes on waiting, absent (Fishball off too) ends the wait, neither takes a shown drawing away; only the board's own word
 *   does, or a frame without the field (an older core) or with an unknown word;
 * - a shown look is never emptied, the first look never fades in, and leaving while waiting leaves nothing behind.
 * Techniques: DT (settings × what ends the wait), BVA (1 ms before the end, the end), ST (order of the events), EP (brand
 * / page, wide / rail). Every render of the mark and the main row and every write on <html> is recorded; all timers run on a
 * virtual clock (../support/brand-motion.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ICON, MALICIOUS } from '../project-icon/constants.mjs'
import { stripOf } from '../support/appearance-brand.mjs'
import { settingsRead } from '../support/appearance-page.mjs'
import { BRAND_FIXTURE } from '../support/brand.mjs'
import { virtualClock } from '../support/brand-motion.mjs'
import { HEALTH } from '../support/page-stream.mjs'
import { assertBrand } from './brand.mjs'
import { ENDS, WAITING, expectedOf, frameOfLook, waitingBrand } from './brand-unanswered.mjs'
import { BOARD, BOARD_WAIT_MS, DRAWING, HOOK, SCHEMES, STRIP_WAIT_MS, accentOf, stored, tileOf } from './constants.mjs'
import { VARS, assertLook, assertTileAvatar, avatarOf } from './page.mjs'
import { waitingPage } from './unanswered.mjs'
import { DEFAULT, DEPENDENT, DRAWING_VALUE, SAVED, SETTINGS, browserRow } from './waiting.mjs'

const show = (v) => JSON.stringify(v)
const DRAWN_LOOK = Object.freeze({ icon: DRAWING, color: DRAWING_VALUE.iconColor })
/** The versioned clear of main's drawing, as core keeps it (amenities/taskboard/docs/project-icon.md "Clearing (versioned)"). */
const CLEARED = Object.freeze({ drawnIcon: null, iconColor: null, iconRevision: 4 })
const withoutRepeats = (values) => values.filter((value, i) => i === 0 || show(value) !== show(values[i - 1]))

/**
 * One surface on a settings read, driven alike: `strip(value, fields)` one strip frame (undefined: without `mainIcon`),
 * `writes()` how much it rendered and wrote so far (an unchanged look adds nothing), `close()` /
 * `retry()` the page stream closed for good / retrying, `tick(ms)`, `settle()`, `looks(expected, why)`: the look shown now is
 * the last of `expected`, and nothing but nothing and then exactly these was ever rendered or written.
 */
const brand = (rail) => async (c, { read, clock }) => {
  const { p } = await waitingBrand(c, { rail, read, clock })
  await p.deliver('asks', { managerSessionId: BRAND_FIXTURE.manager, cards: [] })
  await p.setSessions({ phase: 'ready', byId: { [BRAND_FIXTURE.manager]: { id: BRAND_FIXTURE.manager, running: false, blank: false } } })
  return {
    p, settle: () => p.settle(),
    strip: (value, fields) => p.deliver('strip', stripOf(value, fields)),
    writes: () => p.frames.length + p.fades.length,
    close: () => p.failConnection(true),
    retry: () => p.failConnection(false),
    async tick(ms) { clock.tick(ms); await p.settle() },
    looks(expected, why) {
      assert.deepEqual(p.frames, [WAITING, ...expected.map(frameOfLook)], why + ': renders')
      if (expected.length === 0) return
      assertBrand(p, expectedOf(expected.at(-1)), why, { rail })
      // Frame 0 is the empty seat, frame 1 the first look.
      assert.equal(p.fadedFrames.has(1), false, why + ': the first look fades in')
    },
  }
}
const page = (wide) => async (c, { read, clock }) => {
  const { p } = await waitingPage(c, { wide, read, clock })
  return {
    p, settle: () => p.page.settle(),
    strip: (value, fields) => p.strip(value, fields),
    writes: () => p.writeCount() + p.rows.length,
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

/** One strip frame with the board's word (undefined: an older core's), and core's frame while Fishball is off. */
const says = (word, value = null) => (s) => s.strip(value, word === undefined ? {} : { [BOARD.field]: word })
const off = (s) => s.strip(null, { on: false, [BOARD.field]: BOARD.absent })
/** A word no core sends today. */
const UNKNOWN_WORD = 'fbtest-resting'
const REDRAWN = ICON.colored('amber', 2)

/** What ends the wait once a frame said the board is awaited: [label, act, whether main's drawing came with it]. */
const BOARD_ENDINGS = Object.freeze([
  ['spoken, a drawing', says(BOARD.spoken, DRAWING_VALUE), true],
  ['spoken, null', says(BOARD.spoken), false],
  ['spoken, a versioned clear', says(BOARD.spoken, CLEARED), false],
  ['absent', says(BOARD.absent), false],
  ['Fishball off', off, false],
  ['an unknown word with null', says(UNKNOWN_WORD), false],
  [STRIP_WAIT_MS + ' ms of awaited', async (s) => {
    await s.tick(STRIP_WAIT_MS / 2)
    await says(BOARD.awaited)(s)
    await s.tick(STRIP_WAIT_MS / 2 - 1)
    s.looks([], (STRIP_WAIT_MS - 1) + ' ms')
    await s.tick(1)
  }, false],
])
/** What a page showing main's drawing may meet without the board saying anything new: [label, [step, act][]]. */
const STEP = Object.freeze({
  awaited: ['awaited', says(BOARD.awaited)],
  absent: ['absent', says(BOARD.absent)],
  off: ['off', off],
  retrying: ['the stream retrying', (s) => s.retry()],
  time: [BOARD_WAIT_MS + ' ms', (s) => s.tick(BOARD_WAIT_MS)],
  same: ['the same drawing spoken', says(BOARD.spoken, DRAWING_VALUE)],
})
const QUIET = Object.freeze([
  ['a quick restart', [STEP.retrying, STEP.awaited, STEP.same]],
  ['a restart, the board 5 s late', [STEP.retrying, STEP.awaited, STEP.time, STEP.absent, STEP.time, STEP.same]],
  ['a restart, the board never back', [STEP.retrying, STEP.awaited, STEP.time, STEP.absent, STEP.time]],
  ['the board detached', [STEP.awaited, STEP.awaited, STEP.time, STEP.absent]],
  ['Fishball switched off and on', [STEP.off, STEP.time, STEP.awaited, STEP.time, STEP.absent]],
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

  // ================================================================ the board's word: a drawing not known yet is not "no drawing"
  /** Every surface with each of its settings: wide with `settings`, the rail with the first. */
  const eachDependent = (settings, register) => {
    for (const [surfaces, rows] of [[WIDE, settings], [RAIL, settings.slice(0, 1)]]) {
      for (const [where, surface] of surfaces) for (const [saved, known, without, withDrawing] of rows) register({ where, surface, saved, known, without, withDrawing })
    }
  }
  eachDependent([DEPENDENT[0], DEPENDENT[3], DEPENDENT[4]], ({ where, surface, saved, known, without, withDrawing }) => {
    for (const [ending, act, drawn] of BOARD_ENDINGS) {
      const look = drawn ? withDrawing : without
      caseTest('MA-STRIP-DT-02', [where, saved, ending].join(', '), '(' + where + ') ' + saved + ', loaded while the board is awaited: still nothing until ' + ending + ', then at once ' + show(look) + ', the first and only look', async (c) => {
        const s = await start(c, surface)
        await s.answer(known)
        await says(BOARD.awaited)(s)
        s.looks([], 'awaited')
        await act(s)
        s.looks([look], ending)
        await s.tick(BOARD_WAIT_MS)
        s.looks([look], 'later')
      })
    }
  })
  eachDependent([DEPENDENT[0], DEPENDENT[3]], ({ where, surface, saved, known, without, withDrawing }) => {
    for (const [label, steps] of QUIET) {
      caseTest('MA-STRIP-ST-09', [where, saved, label].join(', '), '(' + where + ') ' + saved + ', the drawing shown; ' + label + ' (' + steps.map(([step]) => step).join(' → ') + ') changes and writes nothing; a new drawing spoken replaces it, null spoken takes it away', async (c) => {
        const s = await start(c, surface)
        await s.answer(known)
        await says(BOARD.spoken, DRAWING_VALUE)(s)
        s.looks([withDrawing], 'the drawing')
        const writes = s.writes()
        for (const [step, act] of steps) {
          await act(s)
          s.looks([withDrawing], step)
          assert.equal(s.writes(), writes, step + ': rendered or written again')
        }
        // Nothing saved takes the drawing's own colour; a saved colour stays.
        const redrawn = { icon: DRAWING, color: withDrawing.color === DRAWN_LOOK.color ? REDRAWN.iconColor : withDrawing.color, revision: REDRAWN.iconRevision }
        await says(BOARD.spoken, REDRAWN)(s)
        s.looks([withDrawing, redrawn], 'a new drawing spoken')
        await says(BOARD.spoken)(s)
        s.looks([withDrawing, redrawn, without], 'null spoken')
      })
    }
  })
  for (const [where, surface] of [...WIDE, ...RAIL]) {
    const row = (id, label, title, fn) => caseTest(id, [where, label].join(', '), '(' + where + ') ' + title, fn)
    row('MA-STRIP-ST-10', 'awaited before the settings', 'the board is awaited, then nothing saved: still nothing until it speaks', async (c) => {
      const s = await start(c, surface)
      await says(BOARD.awaited)(s)
      await s.answer((read) => read.answer({}))
      s.looks([], 'answered')
      await says(BOARD.spoken, DRAWING_VALUE)(s)
      s.looks([DRAWN_LOOK], 'spoken')
    })
    row('MA-STRIP-ST-10', 'absent before the settings', 'no board, then nothing saved: the default at once', async (c) => {
      const s = await start(c, surface)
      await says(BOARD.absent)(s)
      s.looks([], 'the settings are unanswered')
      await s.answer((read) => read.answer({}))
      s.looks([DEFAULT], 'answered')
    })
    row('MA-STRIP-ST-10', 'the drawing before the settings', 'the drawing spoken, then the board awaited and absent, then nothing saved: the drawing is the first and only look', async (c) => {
      const s = await start(c, surface)
      for (const act of [says(BOARD.spoken, DRAWING_VALUE), says(BOARD.awaited), says(BOARD.absent)]) await act(s)
      await s.answer((read) => read.answer({}))
      s.looks([DRAWN_LOOK], 'answered')
    })
    row('MA-STRIP-ST-11', 'the board late', 'the default after ' + STRIP_WAIT_MS + ' ms of awaited; absent and off change nothing; the drawing spoken later replaces it', async (c) => {
      const s = await startWaiting(c, surface)
      await says(BOARD.awaited)(s)
      await s.tick(STRIP_WAIT_MS)
      s.looks([DEFAULT], 'the end of the wait')
      for (const act of [says(BOARD.awaited), says(BOARD.absent), off, says(BOARD.absent)]) await act(s)
      s.looks([DEFAULT], 'nothing told')
      await says(BOARD.spoken, DRAWING_VALUE)(s)
      s.looks([DEFAULT, DRAWN_LOOK], 'spoken')
    })
    for (const [label, word] of [['an older core', undefined], ['an unknown word', UNKNOWN_WORD]]) {
      row('MA-STRIP-EP-02', label, label + ': its frame counts as spoken: null ends the wait, a drawing shows, null takes it away again', async (c) => {
        const s = await startWaiting(c, surface)
        await says(word)(s)
        s.looks([DEFAULT], 'null')
        await says(word, DRAWING_VALUE)(s)
        s.looks([DEFAULT, DRAWN_LOOK], 'a drawing')
        await says(word)(s)
        s.looks([DEFAULT, DRAWN_LOOK, DEFAULT], 'null again')
      })
    }
    row('MA-STRIP-EP-03', 'a preset', 'a valid preset saved while the board is awaited: shown at once, and no word of the board changes it', async (c) => {
      const s = await start(c, surface)
      await says(BOARD.awaited)(s)
      await s.answer((read) => read.answer(SETTINGS))
      s.looks([SAVED], 'answered')
      for (const act of [says(BOARD.spoken, DRAWING_VALUE), says(BOARD.awaited), says(BOARD.absent), off, says(BOARD.spoken), says(BOARD.spoken, REDRAWN)]) await act(s)
      await s.tick(BOARD_WAIT_MS)
      s.looks([SAVED], 'every word')
    })
  }
  caseTest('MA-STRIP-ST-12', 'collapsed during a restart', 'the brand shows the drawing, the board is awaited, the sidebar is collapsed and expanded: the drawing in every render', async (c) => {
    const s = await startWaiting(c, brand(false))
    await says(BOARD.spoken, DRAWING_VALUE)(s)
    await says(BOARD.awaited)(s)
    for (const rail of [true, false]) await s.p.setCollapsed(rail)
    s.looks([DRAWN_LOOK], 'mounted again')
  })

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
