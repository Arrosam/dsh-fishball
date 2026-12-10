/**
 * R-FIX-FUI F3 (stream health of the asks views) and F9 (the ask time in the DSH UI language), black-box
 * rows, re-baselined for the question deck (owner-approved design v9, 2026-12-10).
 *
 * Two pages (README.md beside this file):
 * - the scripted DSH page (page.mjs): every fishball-ui `conversation.input.dock` entry mounted for
 *   Fishball's conversation (the closed pile), for the connection's lifecycle rows (ST-00, ST-07, ST-08);
 * - the live Chromium page (../support/deck-live.mjs), for every row about the open deck window, which DSH
 *   renders through the `conversation.composer` chain that the scripted page does not provide.
 *
 * Techniques:
 * - State transition HEALTH-ST-…: live → stale (error, CONNECTING) → live (valid frame);
 *   live → closed (error, CLOSED) → Reconnect → stale → live; unmount / remount of the asks views;
 * - EP HEALTH-EP-01: frames that do / do not count as valid;
 * - Decision table HEALTH-DT-01: health × UI language → what the deck draws and locks;
 * - F9 TIME-DT-01: UI language × runtime default locale → the time text.
 * The strip card's rows (HEALTH-DT-01 strip, HEALTH-ST-01/02/03) were withdrawn by MULTI-3 (requirement D).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { askCards, askFrame } from '../support/ask-card.mjs'
import { BROWSER, deckLive } from '../support/deck-live.mjs'
import { HOOK, deckFrame, free, qCard, single } from '../support/deck-cards.mjs'
import { BAD_FRAMES, HEALTH, HEALTH_HOOK, LANGS, NOTICE_TEXT, TIME } from './constants.mjs'
import { dockPage } from './page.mjs'

const show = (v) => JSON.stringify(v)
/** Bad frame text: a frame whose `cards` is not an array is spelled from the fixture manager. */
const badText = (raw) => (raw === 'cards-not-array' ? JSON.stringify({ ...deckFrame([]), cards: 'x' }) : raw)

/** Page-side source: Date and Intl answer `forced` when no locale is given (F9). */
const forceDefaultLocale = (forced) => 'function () { const f = ' + JSON.stringify(forced) + '; const proto = Date.prototype; for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) { const base = proto[name]; proto[name] = function (locales, options) { return base.call(this, locales ?? f, options) } } const DTF = Intl.DateTimeFormat; const Forced = function (locales, options) { return new DTF(locales ?? f, options) }; Forced.supportedLocalesOf = DTF.supportedLocalesOf; Forced.prototype = DTF.prototype; Intl.DateTimeFormat = Forced }'

/** The deck's locked controls: the front's options and Skip, Send answered, the composer copy and its send button. */
const controlsOf = (s) => ({
  options: s.deck.front.options.map((o) => o.disabled),
  skip: s.deck.front.skip?.disabled ?? null,
  early: s.deck.early?.disabled ?? null,
  composer: s.deck.composer.disabled,
})

export function registerStreamCases() {
  const live = deckLive()
  after(() => live.stop())
  const browserCase = (id, row, title, fn) => caseTest(id, row, title, async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    await fn(t)
  })
  /** An open deck with one answered question in front of an unanswered one (so Send answered shows). */
  const openDeck = async (c, options) => {
    const card = qCard([single('q1', 'FBTEST-H first?', ['Yes', 'No']), single('q2', 'FBTEST-H second?', ['Yes', 'No'])])
    const d = await live.open(c, options)
    await d.deliver(deckFrame([card]))
    await d.openDeck()
    await d.replace('Yes')
    await d.key('Enter')
    return { d, card }
  }

  caseTest('HEALTH-ST-00', 'initial', 'no frame yet and no error: no notice anywhere', async (c) => {
    const p = await dockPage(c)
    assert.deepEqual(p.byHook(HEALTH_HOOK.notice), [])
  })

  for (const lang of LANGS) {
    for (const [health, closed] of [[HEALTH.stale, false], [HEALTH.closed, true]]) {
      browserCase('HEALTH-DT-01', `asks ${health} ${lang}`, `(${lang}) an open deck, error ${closed ? 'CLOSED' : 'reconnecting'} → the ${health} notice in the window, [${HEALTH_HOOK.asksStale}=${health}], the cards still readable, the options, Skip, Send answered and the composer copy locked${closed ? ', Reconnect' : ''}`, async (c) => {
        const { d } = await openDeck(c, { lang })
        const before = await d.state()
        assert.deepEqual(controlsOf(before), { options: [false, false], skip: false, early: false, composer: false }, 'precondition: live controls enabled')
        await d.fail(closed)
        const s = await d.state()
        assert.equal(s.deck.notice, health, show(s.notices))
        const text = await d.run('[...document.querySelectorAll("[data-fishball-deck] [data-fishball-stream-notice]")].map((n) => n.textContent).join(" ")')
        assert.ok(text.includes(NOTICE_TEXT[health][lang]), text)
        assert.ok((await d.run('[...document.querySelectorAll("[' + HEALTH_HOOK.asksStale + ']")].map((n) => n.getAttribute("' + HEALTH_HOOK.asksStale + '"))')).includes(health))
        assert.equal(s.deck.front.question, 'FBTEST-H second?', 'the cached card is readable')
        assert.deepEqual(controlsOf(s), { options: [true, true], skip: true, early: true, composer: true }, 'locked while ' + health)
        assert.equal(await d.run('document.querySelectorAll("[data-fishball-deck] ' + HOOK.retry + '").length'), closed ? 1 : 0)
      })
    }
  }
  browserCase('HEALTH-ST-04', 'asks recovery', 'asks stale → a fresh valid frame unlocks the options, Skip, Send answered and the composer; the notice goes', async (c) => {
    const { d, card } = await openDeck(c)
    await d.fail(false)
    await d.deliver(deckFrame([card]))
    const s = await d.state()
    assert.deepEqual(s.notices, [])
    assert.deepEqual(controlsOf(s), { options: [false, false], skip: false, early: false, composer: false })
  })
  browserCase('HEALTH-EP-01', 'invalid ask frames', 'malformed ask payloads keep the stale notice and the deck locked', async (c) => {
    const { d } = await openDeck(c)
    await d.fail(false)
    for (const [label, raw] of BAD_FRAMES) {
      await d.deliverRaw(badText(raw))
      const s = await d.state()
      assert.equal(s.deck.notice, HEALTH.stale, label)
      assert.deepEqual(controlsOf(s), { options: [true, true], skip: true, early: true, composer: true }, label)
    }
  })
  browserCase('HEALTH-ST-05', 'asks closed → Reconnect → stale → live', 'asks closed → Reconnect: the old stream is closed, one is open, the notice is stale (not closed) until a frame arrives, then gone', async (c) => {
    const { d, card } = await openDeck(c)
    await d.fail(true)
    assert.equal(await d.streams(), 0, 'precondition: closed')
    await d.clickOn('[data-fishball-deck] ' + HOOK.retry)
    const s = await d.state()
    assert.equal(s.deck.notice, HEALTH.stale, show(s.notices))
    assert.equal(await d.streams(), 1)
    await d.deliver(deckFrame([card]))
    assert.deepEqual((await d.state()).notices, [])
  })
  caseTest('HEALTH-ST-07', 'remount after closed', 'a stream closed, then every asks view unmounted and mounted again → it reads stale (not closed) until a frame', async (c) => {
    const p = await dockPage(c)
    await p.deliverAsks(askFrame(askCards(1)))
    await p.fail(true)
    await p.unmountDock()
    await p.remount()
    assert.equal(p.carriers().length, 1, 'not reopened on remount')
    assert.equal(p.root()?.props[HEALTH_HOOK.asksStale], HEALTH.stale)
  })
  caseTest('HEALTH-ST-08', 'unmount closes', 'unmounting every asks view (the closed pile) closes every EventSource', async (c) => {
    const p = await dockPage(c)
    await p.deliverAsks(askFrame(askCards(1)))
    const open = p.sources.opened.filter((s) => !s.closed)
    assert.ok(open.length > 0, 'precondition')
    await p.unmountDock()
    assert.deepEqual(open.filter((s) => !s.closed).map((s) => s.url), [])
  })
  browserCase('HEALTH-ST-09', 'pile or window holds the stream', 'the lead, 2026-12-10: the asks stream follows while the pile OR the window is mounted — dock unmounted with the window open: still subscribed and frames still reach the window; window closed too: no stream; disposing the asks plugin releases it', async (c) => {
    const a = qCard([free('q', 'FBTEST-SUB a?')])
    const b = qCard([free('q', 'FBTEST-SUB b?')])
    const d = await live.open(c)
    await d.deliver(deckFrame([a]))
    await d.openDeck()
    await d.unmountDock()
    assert.equal(await d.streams(), 1, 'the open window keeps the stream')
    await d.deliver(deckFrame([a, b]))
    assert.match((await d.state()).deck.count, /\/ 2$/, 'a frame still reaches the window')
    await d.clickOn('[data-fishball-deck-close]')
    assert.ok(await d.wait('!document.querySelector("[data-fishball-deck]")', 1500), 'close ⌄ closes the window while the pile is unmounted')
    assert.equal(await d.streams(), 0, 'no asks view mounted: no stream')
    await d.mountDock()
    assert.equal(await d.streams(), 1, 'the pile subscribes again')
    const names = await d.disposePlugin('asks')
    assert.ok(names.length > 0, 'precondition: an asks plugin: ' + show(await d.pluginNames()))
    assert.equal(await d.streams(), 0, 'disposing the plugin released the stream')
  })

  for (const lang of LANGS) {
    browserCase('TIME-DT-01', `UI ${lang}`, `UI ${lang}, runtime default ${TIME.forcedDefault[lang]} → the front card's time is new Date(askedAt).toLocaleString('${TIME.locale[lang]}'), the browser's zone`, async (c) => {
      // The page's default locale is forced to the other language: Date and Intl without a locale use it,
      // so only a time written in the UI language passes.
      const forced = TIME.forcedDefault[lang]
      const card = qCard([free('q', 'FBTEST-TIME?')])
      const d = await live.open(c, { lang, beforeLoad: forceDefaultLocale(forced) })
      await d.deliver(deckFrame([card]))
      await d.openDeck()
      const zone = await d.run('Intl.DateTimeFormat().resolvedOptions().timeZone')
      const expected = new Date(card.askedAt).toLocaleString(TIME.locale[lang], { timeZone: zone })
      const wrong = new Date(card.askedAt).toLocaleString(forced, { timeZone: zone })
      assert.notEqual(expected, wrong, 'precondition: the two locales write the time differently')
      const { text } = (await d.state()).deck.front
      assert.ok(text.includes(expected), `${show(expected)} not in ${show(text)}`)
      assert.equal(text.includes(wrong), false, 'the runtime default locale was used')
    })
  }
}
