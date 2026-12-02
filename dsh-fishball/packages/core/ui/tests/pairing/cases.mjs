/**
 * R-FIX-FUI F1 black-box rows: the pairing view model (R-ID-07, R-ID-10, R-NAME-03, R-NAME-08).
 * README.md beside this file lists every row with its technique. Levels:
 * - unit: the pure view model `pairingView(view, lang, timeZone)` against the oracle written out from
 *   the specified copy (subject.mjs `expectedView`);
 * - integration (one row): fishball-ui's real Node row in a real Cordis root of the current DSH
 *   registers no pairing route since MULTI-3.
 * The pairing dock card and its two routes were withdrawn by MULTI-3 (requirement D): pairing is
 * shown and posted per target from the sidebar details (TGT-SB-ST-05, TGT-SB-DT-03); their rows are
 * retired, not registered.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CHOICE, ID_PREFIX, NAME_CODE, PAIRING_FIXTURE, STATE, coreView, nameIssueOf, warningOf } from '../support/pairing.mjs'
import { FIXTURE, ROUTE, VIEW } from './constants.mjs'
import { deepFrozen, expectedView, lastSeenText, plain, rowWorld, viewModule } from './subject.mjs'

const show = (v) => JSON.stringify(v)
/** The requirement's fields, plus the review's `needsConfirm` per choice (true only for continue in warn-match). */
const withConfirmFlags = (expected) => ({ ...expected, choices: expected.choices.map((c) => ({ ...c, needsConfirm: expected.state === STATE.warnMatch && c.choice === CHOICE.continue })) })
/** The view without `key` (compared separately: it only has to change with core's view). */
const bodyOf = (v) => { const { key, ...rest } = plain(v); return rest }

export function registerPairingCases() {
  const t = caseTest
  const zone = FIXTURE.zones[0]

  const states = [STATE.warnMatch, STATE.warnMismatch, STATE.needToken, STATE.needId, STATE.idMismatch, STATE.unpaired, STATE.paired]
  t('PAIR-DT-01', 'state and copy', 'each pairing state has its required lines and consent choices, localized and immutable', async () => {
    const { pairingView, TEXT } = await viewModule()
    for (const lang of VIEW.langs) for (const state of states) {
      const input = coreView(state)
      const drawn = pairingView(input, lang, zone)
      assert.deepEqual(bodyOf(drawn), withConfirmFlags(expectedView(TEXT, input, lang, zone)), state + ' ' + lang)
      assert.ok(deepFrozen(drawn), state)
      assert.deepEqual(Object.keys(bodyOf(drawn)).sort(), [...VIEW.keys].sort(), state)
    }
  })
  t('PAIR-EP-02', 'fallback copy', 'unknown and omitted language use English', async () => {
    const { pairingView, TEXT } = await viewModule()
    const input = coreView(STATE.warnMatch)
    const expected = withConfirmFlags(expectedView(TEXT, input, 'en', zone))
    assert.deepEqual(bodyOf(pairingView(input, FIXTURE.otherLangs[0], zone)), expected)
    assert.deepEqual(bodyOf(pairingView(input, undefined, zone)), expected)
  })
  t('PAIR-BVA-01', 'never and epoch', 'a missing time says never seen; epoch is a real localized time, including for an ID-only pair', async () => {
    const { pairingView, TEXT } = await viewModule()
    const never = coreView(STATE.warnMatch, { warning: warningOf({ lastSeenAt: null }) })
    assert.ok(pairingView(never, 'en', zone).lines[0].text.includes(TEXT.en.neverSeen))
    const epoch = coreView(STATE.warnMismatch, { warning: warningOf({ idMatches: false, lastSeenAt: 0, nameless: true }) })
    const [line] = pairingView(epoch, 'zh', zone).lines
    assert.ok(line.text.includes(ID_PREFIX + PAIRING_FIXTURE.boundId))
    assert.ok(line.text.includes(lastSeenText(TEXT, 'zh', 0, zone)))
  })
  t('PAIR-EP-03', 'zones', 'two IANA zones give different times; an invalid zone falls back without throwing', async () => {
    const { pairingView, TEXT } = await viewModule()
    const input = coreView(STATE.warnMatch)
    const draw = (tz) => pairingView(input, 'en', tz).lines[0].text
    const texts = FIXTURE.zones.map(draw)
    FIXTURE.zones.forEach((tz, i) => assert.ok(texts[i].includes(lastSeenText(TEXT, 'en', PAIRING_FIXTURE.lastSeenAt, tz)), tz))
    assert.notEqual(texts[0], texts[1])
    assert.ok(draw(FIXTURE.badZones[0]).includes(lastSeenText(TEXT, 'en', PAIRING_FIXTURE.lastSeenAt, undefined)))
  })
  t('PAIR-DT-02', 'name refusal beside state', 'each refusal kind adds its own localized line without replacing a pairing warning or its consent choices', async () => {
    const { pairingView, TEXT } = await viewModule()
    const rows = [
      [STATE.warnMatch, NAME_CODE.taken, false, 'en'],
      [STATE.needId, NAME_CODE.taken, true, 'zh'],
      [STATE.paired, NAME_CODE.invalid, false, 'zh'],
      [STATE.unpaired, NAME_CODE.invalid, true, 'en'],
    ]
    for (const [state, code, nameless, lang] of rows) {
      const view = coreView(state, { nameIssue: nameIssueOf(code, { nameless }) })
      const drawn = pairingView(view, lang, zone)
      assert.deepEqual(bodyOf(drawn), withConfirmFlags(expectedView(TEXT, view, lang, zone)), state + ' ' + code)
      assert.equal(drawn.lines.at(-1).kind, code)
    }
  })
  t('PAIR-BVA-02', 'core absent', 'view undefined (core absent) → no lines, no choices, no confirm', async () => {
    const { pairingView, TEXT } = await viewModule()
    for (const lang of VIEW.langs) {
      const v = pairingView(undefined, lang, zone)
      assert.deepEqual([v.lines, v.choices, v.confirm, v.title, v.failed], [[], [], null, TEXT[lang].title, TEXT[lang].chooseFailed])
    }
  })
  t('PAIR-EP-05', 'key', 'key is a string; it is the same for equal views and differs when state, warning or nameIssue changes', async () => {
    const { pairingView } = await viewModule()
    const k = (view) => pairingView(view, 'en', zone).key
    const base = coreView(STATE.warnMatch)
    assert.equal(typeof k(base), 'string')
    assert.equal(k(base), k(coreView(STATE.warnMatch)))
    assert.notEqual(k(base), k(coreView(STATE.warnMismatch)), 'state')
    assert.notEqual(k(base), k(coreView(STATE.warnMatch, { warning: warningOf({ boundId: PAIRING_FIXTURE.otherBoundId }) })), 'warning')
    assert.notEqual(k(base), k(coreView(STATE.warnMatch, { nameIssue: nameIssueOf(NAME_CODE.taken) })), 'nameIssue')
  })

  t('PAIR-INT-00', 'routes removed', `fishball-ui's row registers neither ${ROUTE.stream} nor ${ROUTE.choose}`, async (c) => {
    const row = await rowWorld(c)
    assert.deepEqual(row.routes.map((r) => r.path).filter((at) => at === ROUTE.stream || at === ROUTE.choose), [])
  })
}
