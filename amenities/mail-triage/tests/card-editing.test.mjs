// The mail triage card after the "one switch" change (PLAN.md S10, ARCHITECTURE.md §8, the owner's answers). Techniques: EP
// (languages, head states), ST (prefill → Save; dirty → discard), DT (client checks and route refusals; saves → POST body),
// BVA (timeout 4/5/25535/25536, digest 23:59/24:00/12:60). PUSH: no "Check every" row; the no-IDLE watch word.
import assert from 'node:assert/strict'
import { CARD, MODEL, ON, ROUTE, SAVED, WITH_MODEL, cardCase, openCard, show } from './support/card.mjs'

const SEGMENTED = 'SegmentedControl'
const CHECKBOX = 'Checkbox'
const STATE = CARD.state
const type = (name, text) => async (c) => c.view.type(c.field(name), text)
const pickModel = async (c) => c.model(0)
const enable = (on) => async (c) => c.enable(on)

for (const lang of ['en', 'zh']) {
  const labels = CARD.label[lang]
  cardCase('TS-16', lang, 'rows in order ' + Object.values(labels).join(', ') + '; one ' + labels.enabled + ' switch; no Mode control or consent checkbox; no (i) on ' +
    CARD.untipped.map((name) => labels[name]).join(', ') + '; the timeout row shows s and placeholder 120', async (t) => {
    const c = await openCard(t, { saved: ON, lang })
    assert.deepEqual(c.rowLabels(), Object.values(labels))
    assert.equal(c.enabledSwitch()?.props.checked, true, 'one switch in the ' + labels.enabled + ' row, showing the saved ON')
    assert.deepEqual([c.primitives(SEGMENTED), c.primitives(CHECKBOX)], [[], []], 'no Mode control and no consent checkbox')
    assert.deepEqual(c.tips().filter((label) => CARD.untipped.some((name) => labels[name] === label)), [])
    const timeout = c.field('timeout')
    assert.deepEqual([timeout.props.value, timeout.props.placeholder, c.unitOf(timeout)], [String(ON.modelTimeoutSeconds), CARD.timeout.placeholder, CARD.timeout.unit])
    assert.ok(!c.view.shownText(c.card()).includes(CARD.retired[lang]), 'PUSH: no "' + CARD.retired[lang] + '" row')
    const page = await openCard(t, { saved: ON, lang, status: { watch: 'no-idle' }, configure: CARD.configureKeys[0] })
    assert.ok(page.view.tree().some((root) => page.view.shownText(root).includes(CARD.noIdle[lang])), 'PUSH: the Inbox watch fact says ' + CARD.noIdle[lang])
  })
}

// TS-18 / MT-CARD-EP-01 / MT-CARD-EP-03: [part, saved, status changes, routeAvailable, head and Monitoring state]; "Model not set"
// is tagged exactly while no model is saved; the Configure page has no Advanced card (quiet hours, always-wake senders).
for (const [part, saved, status, routeAvailable, expected] of [
  ['saved OFF, no model', SAVED, {}, false, STATE.off],
  ['saved OFF', WITH_MODEL, {}, true, STATE.off],
  ['ON and healthy (model ready)', ON, {}, true, STATE.running],
  ['ON and healthy (model idle)', ON, { model: 'idle' }, true, STATE.running],
  ['ON, not configured', ON, { configured: false, account: null, watch: 'idle' }, true, STATE.holding],
  ['ON, route unavailable', ON, {}, false, STATE.holding],
  ['ON, model held', ON, { model: 'model-unavailable' }, true, STATE.holding],
]) {
  cardCase('TS-18', part, part + ' → head and Monitoring say ' + expected.text + ' (' + expected.dot + ')' + (saved.route ? '' : ', tagged "' + CARD.modelNotSet + '"'), async (t) => {
    const card = await openCard(t, { saved, status, routeAvailable })
    assert.deepEqual([card.head(), card.tagged()], [expected, !saved.route], 'the card head')
    const page = await openCard(t, { saved, status, routeAvailable, configure: CARD.configureKeys[0] })
    assert.deepEqual([page.head(), page.monitoring()], [expected, expected], 'the Configure page head and the Status card\'s first fact, Monitoring')
    const text = page.view.tree().map((root) => page.view.shownText(root)).join('\n')
    assert.deepEqual(CARD.advanced.filter((word) => text.includes(word)), [], 'no Advanced card')
  })
}

// [id, part, saved, edits, the route's refusal (none: a client check fails and nothing is sent), the phrase shown (or any one)]
for (const [id, part, saved, edits, refusal, phrase] of [
  ['TS-17', 'switch on with model —', SAVED, [enable(true)], null, CARD.modelRequired],
  ...[CARD.timeout.min - 1, CARD.timeout.max + 1, '5.5'].map((text) => ['TT-18', 'timeout ' + text, ON, [type('timeout', String(text))], null, CARD.range(CARD.timeout.min, CARD.timeout.max)]),
  ...['24:00', '12:60', ''].map((text) => ['MT-CARD-DT-01', 'digest ' + (text || 'empty'), SAVED, [type('digest', text)], null]),
  ['MT-CARD-DT-03', ROUTE.code.route, SAVED, [enable(true), pickModel], ROUTE.code.route, CARD.modelUnavailable],
  ...[ROUTE.code.invalid, ROUTE.code.conflict].map((code) => ['MT-CARD-DT-03', code, SAVED, [type('digest', '08:15')], code]),
]) {
  cardCase(id, part, part + ' then Save → ' + (refusal ? 'the route refuses ' + refusal : 'nothing sent') + '; ' + (phrase ? '"' + phrase + '"' : 'one phrase') + ' in the card, no ✓ Saved, the draft kept', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    // A conflict is another writer's save in between; the other refusals are the route's own.
    if (refusal === ROUTE.code.conflict) c.server.settings = { ...c.server.settings, revision: c.server.settings.revision + 1 }
    else c.server.refuse = refusal
    await c.view.save(c.card())
    const phrases = c.view.phrases(c.card())
    assert.deepEqual([c.server.posts.length, phrase ? phrases : phrases.length], [refusal ? 1 : 0, phrase ? [phrase] : 1], show(phrases))
    assert.deepEqual([c.view.saved(c.card()), Boolean(c.view.saveButton(c.card()))], [false, true])
    if (id === 'TT-18') assert.deepEqual(c.focused(), [c.field('timeout').props.id], 'the timeout field is focused')
  })
}

// [id, part, saved, edits, the changes the one POST carries over the full saved settings]
for (const [id, part, saved, edits, changes] of [
  ['TS-19', 'switch on with a model', SAVED, [enable(true), pickModel], { enabled: true, route: MODEL[0].route }],
  ['TS-19', 'switch off', ON, [enable(false)], { enabled: false }],
  ...[300, CARD.timeout.min, CARD.timeout.max].map((seconds) => ['TT-19', 'timeout ' + seconds, ON, [type('timeout', String(seconds))], { modelTimeoutSeconds: seconds }]),
  ['MT-CARD-DT-02', 'digest 23:59 in UTC', SAVED, [type('digest', '23:59'), async (c) => c.view.choose(c.field('zone'), 'UTC')], { digestTime: '23:59', timeZone: 'UTC' }],
]) {
  cardCase(id, part, part + ' then Save → one POST of exactly the seven keys with the saved revision and ' + show(changes) + '; clean, ✓ Saved', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    await c.view.save(c.card())
    assert.deepEqual(c.server.posts, [{ ...saved, ...changes }])
    assert.deepEqual([c.view.saved(c.card()), c.view.saveButton(c.card()), c.view.phrases(c.card())], [true, undefined, []])
    assert.equal(c.tagged(), !c.server.settings.route, 'the model tag follows the saved model')
  })
}

cardCase('MT-CARD-ST-03', 'zone prefill', 'no saved time zone: the field shows the browser\'s zone, the card is not dirty; the next Save sends it', async (t) => {
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const saved = { ...ON, timeZone: null }
  const c = await openCard(t, { saved })
  assert.equal(c.field('zone').props.value, browserZone)
  assert.deepEqual([Object.values(c.page.dirty()).some(Boolean), Boolean(c.view.saveButton(c.card()))], [false, false], 'the prefill alone is not an edit')
  await type('digest', '08:15')(c)
  await c.view.save(c.card())
  assert.deepEqual(c.server.posts, [{ ...saved, digestTime: '08:15', timeZone: browserZone }])
})

for (const [id, name, key, saved, text] of [['MT-CARD-ST-02', 'digest', 'digestTime', SAVED, '08:15'], ['TT-19', 'timeout', 'modelTimeoutSeconds', ON, '45']]) {
  cardCase(id, 'dirty → discard (' + name + ')', 'an edit reports dirty to the registry (nothing sent); the card\'s Discard and the registry\'s discard each restore the saved value and report clean', async (t) => {
    const c = await openCard(t, { saved })
    for (const discard of [() => c.view.press(c.view.discardButton(c.card())), async () => { c.page.discardOf(Object.keys(c.page.dirty())[0])(); await c.page.settled() }]) {
      await type(name, text)(c)
      const ids = Object.keys(c.page.dirty())
      assert.deepEqual([ids.length, c.page.dirty()[ids[0]], Boolean(c.view.saveButton(c.card()))], [1, true, true], 'one reporting card, dirty')
      await discard()
      assert.deepEqual([c.field(name).props.value, c.page.dirty()[ids[0]], Boolean(c.view.saveButton(c.card()))], [String(saved[key]), false, false])
    }
    assert.deepEqual(c.server.posts, [])
  })
}
