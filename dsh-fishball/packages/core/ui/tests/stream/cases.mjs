/**
 * R-FIX-FUI F3 (stream health of the ask cards) and F9 (the ask card's time in the DSH UI language)
 * black-box rows. Component level: fishball-ui's real client and parts in the scripted DSH page
 * (page.mjs), the page's one connection the stand-in for every stream.
 *
 * Techniques (README.md beside this file):
 * - State transition HEALTH-ST-…: live → stale (error, CONNECTING) → live (valid frame);
 *   live → closed (error, CLOSED) → Reconnect → stale → live; remount; unmount;
 * - EP HEALTH-EP-01: frames that do / do not count as valid;
 * - Decision table HEALTH-DT-01: health × UI language → what the ask dock draws;
 * - F9 TIME-DT-01: UI language × runtime default locale → the time text.
 * The strip card's rows (HEALTH-DT-01 strip, HEALTH-ST-01/02/03) were withdrawn by MULTI-3
 * (requirement D: no chat-top strip card); they are retired, not registered.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ASK, askCards, askFrame } from '../support/ask-card.mjs'
import { BAD_FRAMES, CONTROLS_PER_CARD, HEALTH, HEALTH_HOOK, LANGS, LIVE_ENABLED_PER_CARD, NOTICE_TEXT, OPTIONS, TIME } from './constants.mjs'
import { dockPage } from './page.mjs'

const show = (v) => JSON.stringify(v)
/** Bad frame text: a frame whose `cards` is not an array is spelled from the fixture manager. */
const badText = (raw) => (raw === 'cards-not-array' ? JSON.stringify({ ...askFrame([]), cards: 'x' }) : raw)
/** `n` own cards whose question offers OPTIONS (the open row's controls). */
const choiceCards = (n) => askCards(n).map((card) => ({ ...card, questions: card.questions.map((q) => ({ ...q, options: OPTIONS })) }))

/** The page realm's Date and Intl with `forced` as their default locale (F9). */
function forceDefaultLocale(forced) {
  return (sandbox) => {
    const RealDate = Date
    const RealIntl = Intl
    class ForcedDate extends RealDate {
      toLocaleString(locales, options) { return super.toLocaleString(locales ?? forced, options) }
      toLocaleDateString(locales, options) { return super.toLocaleDateString(locales ?? forced, options) }
      toLocaleTimeString(locales, options) { return super.toLocaleTimeString(locales ?? forced, options) }
    }
    const DateTimeFormat = function (locales, options) { return new RealIntl.DateTimeFormat(locales ?? forced, options) }
    DateTimeFormat.supportedLocalesOf = RealIntl.DateTimeFormat.supportedLocalesOf
    sandbox.Date = ForcedDate
    sandbox.Intl = { ...Object.fromEntries(Object.getOwnPropertyNames(RealIntl).map((k) => [k, RealIntl[k]])), DateTimeFormat }
  }
}

export function registerStreamCases() {
  const noticeOf = (p, among) => p.byHook(HEALTH_HOOK.notice, undefined, among)
  const within = (p) => p.within(p.root())
  /** The open question row's controls: its option buttons (not the row's own toggle). */
  const askControls = (p) => {
    const row = p.byHook(ASK.card, undefined, within(p)).find((r) => p.within(r).some((n) => String(n.props[ASK.expanded]) === 'true'))
    const inRow = row ? p.within(row) : []
    return inRow.filter((n) => n.tag === 'button' && n.props[ASK.expanded] === undefined)
  }
  /** Whether a control can be used: neither it nor a fieldset around it is disabled (HTML's disabled fieldset). */
  const usable = (p, control) => control.props.disabled !== true
    && !p.nodes().some((n) => n.tag === 'fieldset' && n.props.disabled === true && p.within(n).includes(control))
  const enabledOf = (p) => askControls(p).filter((n) => usable(p, n))
  async function disclose(p, card) {
    const [root] = p.byHook(ASK.card, card.handle)
    const toggle = p.within(root).find((n) => n.props[ASK.expanded] !== undefined)
    assert.ok(toggle, 'cached card must remain readable through its disclosure')
    if (String(toggle.props[ASK.expanded]) === 'false') await p.press(toggle)
  }

  caseTest('HEALTH-ST-00', 'initial', 'no frame yet and no error: no notice anywhere', async (c) => {
    const p = await dockPage(c)
    assert.deepEqual(p.byHook(HEALTH_HOOK.notice), [])
  })

  for (const lang of LANGS) {
    for (const [health, closed] of [[HEALTH.stale, false], [HEALTH.closed, true]]) {
      caseTest('HEALTH-DT-01', `asks ${health} ${lang}`, `(${lang}) ask cards, error ${closed ? 'CLOSED' : 'reconnecting'} → the ${health} notice in the asks dock, [${HEALTH_HOOK.asksStale}=${health}], the cards still readable, every option disabled${closed ? ', Reconnect' : ''}`, async (c) => {
        const p = await dockPage(c, { lang })
        const cards = choiceCards(2)
        await p.deliverAsks(askFrame(cards))
        for (const card of cards) {
          await disclose(p, card)
          const controls = askControls(p)
          assert.equal(controls.length, CONTROLS_PER_CARD)
          assert.equal(enabledOf(p).length, LIVE_ENABLED_PER_CARD, 'precondition: live controls enabled')
        }
        await p.fail(closed)
        const root = p.root()
        assert.ok(root, 'the asks dock is gone')
        assert.equal(root.props[HEALTH_HOOK.asksStale], health)
        const notices = p.byHook(HEALTH_HOOK.notice, health, within(p))
        assert.equal(notices.length, 1, show(noticeOf(p).map((n) => n.props[HEALTH_HOOK.notice])))
        assert.ok(p.text(notices[0]).includes(NOTICE_TEXT[health][lang]))
        // Each cached card is still readable: opened, its row shows its question.
        for (const card of cards) {
          await disclose(p, card)
          assert.ok(p.text(p.root()).includes(card.questions[0].question), 'a cached card is not readable')
        }
        // A multi-card dock exposes only the expanded card's controls; check each in turn.
        for (const card of cards) {
          await disclose(p, card)
          const controls = askControls(p)
          assert.equal(controls.length, CONTROLS_PER_CARD, `controls ${controls.length}`)
          assert.deepEqual(enabledOf(p).map((n) => n.tag), [], 'enabled while ' + health)
        }
        assert.equal(p.byHook(HEALTH_HOOK.retry, undefined, within(p)).length, closed ? 1 : 0)
      })
    }
  }
  caseTest('HEALTH-ST-04', 'asks recovery', 'asks stale → a fresh valid frame re-enables the open row\'s options; the notice goes', async (c) => {
    const p = await dockPage(c)
    const cards = choiceCards(1)
    await p.deliverAsks(askFrame(cards))
    // A row starts closed (2026-12-09: only the user's press opens a question).
    await disclose(p, cards[0])
    await p.fail(false)
    await p.deliverAsks(askFrame(cards))
    assert.deepEqual(noticeOf(p, within(p)), [])
    assert.equal(askControls(p).length, CONTROLS_PER_CARD)
    assert.equal(enabledOf(p).length, LIVE_ENABLED_PER_CARD)
  })
  caseTest('HEALTH-EP-01', 'invalid ask frames', 'malformed ask payloads preserve the stale notice and leave a cached question locked', async (c) => {
    const p = await dockPage(c)
    const cards = choiceCards(1)
    await p.deliverAsks(askFrame(cards))
    await disclose(p, cards[0])
    await p.fail(false)
    for (const [label, raw] of BAD_FRAMES) {
      await p.deliverAsksRaw(badText(raw))
      assert.equal(p.byHook(HEALTH_HOOK.notice, HEALTH.stale, within(p)).length, 1, label)
      const controls = askControls(p)
      assert.equal(controls.length, CONTROLS_PER_CARD, label)
      assert.deepEqual(enabledOf(p), [], label)
    }
  })
  caseTest('HEALTH-ST-05', 'asks closed → Reconnect → stale → live', 'asks closed → Reconnect: the notice is stale (not closed) until a frame arrives, then gone', async (c) => {
    const p = await dockPage(c)
    const cards = askCards(1)
    await p.deliverAsks(askFrame(cards))
    const old = p.carriers()
    await p.fail(true)
    await p.press(p.byHook(HEALTH_HOOK.retry, undefined, within(p))[0])
    assert.ok(old.every((source) => source.closed))
    assert.equal(p.byHook(HEALTH_HOOK.notice, HEALTH.stale, within(p)).length, 1, show(noticeOf(p).map((n) => n.props[HEALTH_HOOK.notice])))
    assert.equal(p.carriers().length, 1)
    await p.deliverAsks(askFrame(cards))
    assert.deepEqual(noticeOf(p, within(p)), [])
  })
  caseTest('HEALTH-ST-07', 'remount after closed', 'a stream closed, then every card unmounted and mounted again → it reads stale (not closed) until a frame', async (c) => {
    const p = await dockPage(c)
    await p.deliverAsks(askFrame(askCards(1)))
    await p.fail(true)
    await p.unmountDock()
    await p.remount()
    assert.equal(p.carriers().length, 1, 'not reopened on remount')
    assert.equal(p.root()?.props[HEALTH_HOOK.asksStale], HEALTH.stale)
  })
  caseTest('HEALTH-ST-08', 'unmount closes', 'unmounting every card closes every EventSource', async (c) => {
    const p = await dockPage(c)
    await p.deliverAsks(askFrame(askCards(1)))
    const open = p.sources.opened.filter((s) => !s.closed)
    assert.ok(open.length > 0, 'precondition')
    await p.unmountDock()
    assert.deepEqual(open.filter((s) => !s.closed).map((s) => s.url), [])
  })

  for (const lang of LANGS) {
    caseTest('TIME-DT-01', `UI ${lang}`, `UI ${lang}, runtime default ${TIME.forcedDefault[lang]} → the card time is new Date(askedAt).toLocaleString('${TIME.locale[lang]}'), the browser's zone`, async (c) => {
      // The page realm's default locale is forced to the other language: Date and Intl without a
      // locale use it, so only a time written in the UI language passes.
      const forced = TIME.forcedDefault[lang]
      const p = await dockPage(c, { lang, onSandbox: forceDefaultLocale(forced) })
      const [card] = askCards(1)
      await p.deliverAsks(askFrame([card]))
      // The time is part of an opened row; a row starts closed (2026-12-09).
      await disclose(p, card)
      const expected = new Date(card.askedAt).toLocaleString(TIME.locale[lang])
      const wrong = new Date(card.askedAt).toLocaleString(forced)
      assert.notEqual(expected, wrong, 'precondition: the two locales write the time differently')
      const text = p.text(p.root())
      assert.ok(text.includes(expected), `${show(expected)} not in ${show(text)}`)
      assert.equal(text.includes(wrong), false, 'the runtime default locale was used')
    })
  }
}