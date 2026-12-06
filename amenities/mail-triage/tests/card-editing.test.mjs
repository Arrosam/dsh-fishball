// The mail triage card after the "one switch" change (PLAN.md S10, ARCHITECTURE.md §8, the owner's answers):
// rows Enabled (switch), Triage model, Model timeout (s, placeholder 120, 5–25535), Mailbox, Check every, Digest time
// (+ Daily digest), Time zone; no Mode control, no consent, no (i) on Enabled / Triage model / Model timeout / Time
// zone. Head: Off (idle) / Running (ok) / Holding (warn); Save POSTs exactly the eight keys; an empty time zone is
// prefilled with the browser's. Client checks that fail send nothing; the route's refusals are shown.
// Techniques: EP (languages, head states), ST (prefill → Save; dirty → discard), DT (client checks; saves → POST
// body; refusals), BVA (timeout 4/5/25535/25536, poll 14/15/600/601, digest 23:59/24:00/12:60).
import assert from 'node:assert/strict'
import { CARD, MODEL, ON, ROUTE, SAVED, WITH_MODEL, cardCase, openCard, show } from './support/card.mjs'

const SEGMENTED = 'SegmentedControl'
const CHECKBOX = 'Checkbox'
const STATE = CARD.state
const type = (name, text) => async (c) => c.view.type(c.field(name), text)
const pickModel = async (c) => c.model(0)
const enable = (on) => async (c) => c.enable(on)

cardCase('MT-CARD-EP-01', 'model tag', 'the card head says "' + CARD.modelNotSet + '" while no triage model is saved, and not once one is', async (t) => {
  assert.equal((await openCard(t)).tagged(), true, 'unset')
  assert.equal((await openCard(t, { saved: WITH_MODEL })).tagged(), false, 'saved')
})

for (const lang of ['en', 'zh']) {
  const labels = CARD.label[lang]
  cardCase('TS-16', lang, 'rows in order ' + Object.values(labels).join(', ') + '; one ' + labels.enabled + ' switch; no Mode control or consent checkbox; no (i) on ' +
    CARD.untipped.map((name) => labels[name]).join(', ') + '; the timeout row shows s and placeholder 120', async (t) => {
    const c = await openCard(t, { saved: ON, lang })
    assert.deepEqual(c.rowLabels(), Object.values(labels))
    const toggle = c.rowSwitch()
    assert.ok(toggle, 'one switch in the ' + labels.enabled + ' row')
    assert.equal(toggle.props.checked, true, 'it shows the saved ON')
    assert.deepEqual([c.primitives(SEGMENTED), c.primitives(CHECKBOX)], [[], []], 'no Mode control and no consent checkbox')
    assert.deepEqual(c.tips().filter((label) => CARD.untipped.some((name) => labels[name] === label)), [])
    const timeout = c.field('timeout')
    assert.deepEqual([timeout.props.value, timeout.props.placeholder, c.unitOf(timeout)], [String(ON.modelTimeoutSeconds), CARD.timeout.placeholder, CARD.timeout.unit])
  })
}

// TS-18: [part, saved, status changes, routeAvailable, expected head and Monitoring state]
for (const [part, saved, status, routeAvailable, expected] of [
  ['saved OFF', WITH_MODEL, {}, true, STATE.off],
  ['ON and healthy (model ready)', ON, {}, true, STATE.running],
  ['ON and healthy (model idle)', ON, { model: 'idle' }, true, STATE.running],
  ['ON, not configured', ON, { configured: false, account: null, watch: 'idle' }, true, STATE.holding],
  ['ON, route unavailable', ON, {}, false, STATE.holding],
  ['ON, model held', ON, { model: 'model-unavailable' }, true, STATE.holding],
]) {
  cardCase('TS-18', part, part + ' → head and Monitoring say ' + expected.text + ' (' + expected.dot + ')', async (t) => {
    assert.deepEqual((await openCard(t, { saved, status, routeAvailable })).head(), expected, 'the card head')
    const page = await openCard(t, { saved, status, routeAvailable, configure: CARD.configureKeys[0] })
    assert.deepEqual(page.head(), expected, 'the Configure page card head')
    assert.deepEqual(page.monitoring(), expected, 'the Status card\'s first fact, Monitoring')
  })
}

// [id, part, saved, edits, the phrase shown]: each client check that fails sends nothing.
for (const [id, part, saved, edits, phrase] of [
  ['TS-17', 'switch on with model —', SAVED, [enable(true)], CARD.modelRequired],
  ...[CARD.timeout.min - 1, CARD.timeout.max + 1, '5.5'].map((text) => ['TT-18', 'timeout ' + text, ON, [type('timeout', String(text))], CARD.range(CARD.timeout.min, CARD.timeout.max)]),
  ...[CARD.poll.min - 1, CARD.poll.max + 1, '1.5'].map((text) => ['MT-CARD-DT-01', 'poll ' + text, SAVED, [type('poll', String(text))]]),
  ...['24:00', '12:60', ''].map((text) => ['MT-CARD-DT-01', 'digest ' + (text || 'empty'), SAVED, [type('digest', text)]]),
]) {
  cardCase(id, part, part + ' then Save → nothing sent, ' + (phrase ? '"' + phrase + '"' : 'one phrase') + ' in the card', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    await c.view.save(c.card())
    assert.deepEqual(c.server.posts, [])
    const phrases = c.view.phrases(c.card())
    if (phrase) assert.deepEqual(phrases, [phrase])
    else assert.equal(phrases.length, 1, show(phrases))
    if (id === 'TT-18') assert.deepEqual(c.focused(), [c.field('timeout').props.id], 'the timeout field is focused')
  })
}

// [id, part, saved, edits, the changes the one POST carries over the full saved settings]
for (const [id, part, saved, edits, changes] of [
  ['TS-19', 'switch on with a model', SAVED, [enable(true), pickModel], { enabled: true, route: MODEL[0].route }],
  ['TS-19', 'switch off', ON, [enable(false)], { enabled: false }],
  ['TT-19', 'timeout 300', ON, [type('timeout', '300')], { modelTimeoutSeconds: 300 }],
  ['TT-19', 'timeout ' + CARD.timeout.min, ON, [type('timeout', String(CARD.timeout.min))], { modelTimeoutSeconds: CARD.timeout.min }],
  ['TT-19', 'timeout ' + CARD.timeout.max, ON, [type('timeout', String(CARD.timeout.max))], { modelTimeoutSeconds: CARD.timeout.max }],
  ['MT-CARD-DT-02', 'poll ' + CARD.poll.min, SAVED, [type('poll', String(CARD.poll.min))], { pollIntervalSeconds: CARD.poll.min }],
  ['MT-CARD-DT-02', 'poll ' + CARD.poll.max, SAVED, [type('poll', String(CARD.poll.max))], { pollIntervalSeconds: CARD.poll.max }],
  ['MT-CARD-DT-02', 'digest 23:59 in UTC', SAVED, [type('digest', '23:59'), async (c) => c.view.choose(c.field('zone'), 'UTC')], { digestTime: '23:59', timeZone: 'UTC' }],
]) {
  cardCase(id, part, part + ' then Save → one POST of exactly the eight keys with the saved revision and ' + show(changes) + '; clean, ✓ Saved', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    await c.view.save(c.card())
    assert.deepEqual(c.server.posts, [{ ...saved, ...changes }])
    assert.deepEqual([c.view.saved(c.card()), c.view.saveButton(c.card()), c.view.phrases(c.card())], [true, undefined, []])
    assert.equal(c.tagged(), !c.server.settings.route, 'the model tag follows the saved model')
  })
}

// [code, saved, edits passing the client checks, the phrase]: the route refuses → its phrase shows, the card stays dirty.
for (const [code, saved, edits, phrase] of [
  [ROUTE.code.route, SAVED, [enable(true), pickModel], CARD.modelUnavailable],
  [ROUTE.code.invalid, SAVED, [type('poll', '45')]],
  [ROUTE.code.conflict, SAVED, [type('poll', '45')]],
]) {
  cardCase('MT-CARD-DT-03', code, 'the route answers ' + code + ' → one POST, its phrase shown, no ✓ Saved, the draft kept', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    // A conflict is another writer's save in between; the other refusals are the route's own.
    if (code === ROUTE.code.conflict) c.server.settings = { ...c.server.settings, revision: c.server.settings.revision + 1 }
    else c.server.refuse = code
    await c.view.save(c.card())
    assert.equal(c.server.posts.length, 1)
    const phrases = c.view.phrases(c.card())
    if (phrase) assert.deepEqual(phrases, [phrase])
    else assert.equal(phrases.length, 1, show(phrases))
    assert.deepEqual([c.view.saved(c.card()), Boolean(c.view.saveButton(c.card()))], [false, true])
  })
}

cardCase('MT-CARD-ST-03', 'zone prefill', 'no saved time zone: the field shows the browser\'s zone, the card is not dirty; the next Save sends it', async (t) => {
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const saved = { ...ON, timeZone: null }
  const c = await openCard(t, { saved })
  assert.equal(c.field('zone').props.value, browserZone)
  assert.deepEqual([Object.values(c.page.dirty()).some(Boolean), Boolean(c.view.saveButton(c.card()))], [false, false], 'the prefill alone is not an edit')
  await type('poll', '45')(c)
  await c.view.save(c.card())
  assert.deepEqual(c.server.posts, [{ ...saved, pollIntervalSeconds: 45, timeZone: browserZone }])
})

for (const [id, name, key, saved] of [['MT-CARD-ST-02', 'poll', 'pollIntervalSeconds', SAVED], ['TT-19', 'timeout', 'modelTimeoutSeconds', ON]]) {
  cardCase(id, 'dirty → discard (' + name + ')', 'an edit reports dirty to the registry (nothing sent); the card\'s Discard and the registry\'s discard each restore the saved value and report clean', async (t) => {
    const c = await openCard(t, { saved })
    const value = String(saved[key])
    for (const discard of [() => c.view.press(c.view.discardButton(c.card())), async () => { c.page.discardOf(Object.keys(c.page.dirty())[0])(); await c.page.settled() }]) {
      await type(name, '45')(c)
      const ids = Object.keys(c.page.dirty())
      assert.equal(ids.length, 1, 'one reporting card')
      assert.deepEqual([c.page.dirty()[ids[0]], Boolean(c.view.saveButton(c.card()))], [true, true])
      await discard()
      assert.deepEqual([c.field(name).props.value, c.page.dirty()[ids[0]], Boolean(c.view.saveButton(c.card()))], [value, false, false])
    }
    assert.deepEqual(c.server.posts, [])
  })
}
cardCase('MT-CARD-EP-03', 'no Advanced', 'the Configure page no longer shows the read-only Advanced card (quiet hours, always-wake senders)', async (t) => {
  const c = await openCard(t, { saved: ON, configure: CARD.configureKeys[0] })
  const text = c.view.tree().map((root) => c.view.shownText(root)).join('\n')
  assert.ok(text.includes(CARD.monitoring), 'the Status card is shown')
  assert.deepEqual(CARD.advanced.filter((word) => text.includes(word)), [])
})
