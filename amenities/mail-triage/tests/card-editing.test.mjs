// Requirements 2 and 5 (settings redesign): the mail triage card, one staged card saved through the owner route.
// Mode Off / Shadow / Live; the triage model from the route's catalog ('Model not set' while unset); the excerpt
// consent appears once a new model is picked and is required to save it; the wake consent appears with Live and is
// required for Live; poll 15–600 s; digest time HH:MM; time zone. Client checks that fail send nothing; the route's
// refusals are shown; edits report dirty to the host's registry.
// Techniques: EP (tag), ST (consent visibility; dirty → discard), DT (client checks; saves → POST body; refusals),
// BVA (poll 14/15/600/601, digest 23:59/24:00/12:60).
import assert from 'node:assert/strict'
import { CARD, MODEL, ROUTE, SAVED, WITH_MODEL, cardCase, openCard, show } from './support/card.mjs'

const type = (name, text) => async (c) => c.view.type(c.field(name), text)
const check = (which) => async (c) => c.view.check(c[which](), true)
const pickModel = async (c) => c.model(0)
const live = async (c) => c.mode('live')

cardCase('MT-CARD-EP-01', 'model tag', 'the card head says "' + CARD.modelNotSet + '" while no triage model is saved, and not once one is', async (t) => {
  assert.equal((await openCard(t)).tagged(), true, 'unset')
  assert.equal((await openCard(t, { saved: WITH_MODEL })).tagged(), false, 'saved')
})

cardCase('MT-CARD-ST-01', 'consents', 'no consent shown at first; picking a model shows the excerpt consent; Live shows the wake consent; Shadow hides it again', async (t) => {
  const c = await openCard(t)
  const shown = () => [Boolean(c.excerpt()), Boolean(c.wake())]
  assert.deepEqual(shown(), [false, false], 'at first')
  await pickModel(c)
  assert.deepEqual(shown(), [true, false], 'a model picked')
  assert.equal(c.excerpt().props.checked, false, 'a new model is not consented')
  await live(c)
  assert.deepEqual(shown(), [true, true], 'Live')
  await c.mode('shadow')
  assert.deepEqual(shown(), [true, false], 'Shadow again')
})

// [part, saved, edits]: each client check that fails sends nothing and shows its phrase.
for (const [part, saved, edits] of [
  ['new model without excerpt consent', SAVED, [pickModel]],
  ['Live without wake consent', WITH_MODEL, [live]],
  ['poll ' + (CARD.poll.min - 1), SAVED, [type('poll', String(CARD.poll.min - 1))]],
  ['poll ' + (CARD.poll.max + 1), SAVED, [type('poll', String(CARD.poll.max + 1))]],
  ['poll 1.5', SAVED, [type('poll', '1.5')]],
  ['digest 24:00', SAVED, [type('digest', '24:00')]],
  ['digest 12:60', SAVED, [type('digest', '12:60')]],
  ['digest empty', SAVED, [type('digest', '')]],
]) {
  cardCase('MT-CARD-DT-01', part, part + ' then Save → nothing sent, a phrase in the card', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    await c.view.save(c.card())
    assert.deepEqual(c.server.posts, [])
    assert.equal(c.view.phrases(c.card()).length, 1, show(c.view.phrases(c.card())))
  })
}

// [part, saved, edits, the changes the one POST carries over the full saved settings]
for (const [part, saved, edits, changes] of [
  ['new model with excerpt consent', SAVED, [pickModel, check('excerpt')], { route: MODEL[0].route, excerptConsent: true }],
  ['Live with wake consent', WITH_MODEL, [live, check('wake')], { mode: 'live', wakeConsent: true }],
  ['mode Off', WITH_MODEL, [async (c) => c.mode('off')], { mode: 'off' }],
  ['poll ' + CARD.poll.min, SAVED, [type('poll', String(CARD.poll.min))], { pollIntervalSeconds: CARD.poll.min }],
  ['poll ' + CARD.poll.max, SAVED, [type('poll', String(CARD.poll.max))], { pollIntervalSeconds: CARD.poll.max }],
  ['digest 23:59 in UTC', SAVED, [type('digest', '23:59'), async (c) => c.view.choose(c.field('zone'), 'UTC')], { digestTime: '23:59', timeZone: 'UTC' }],
]) {
  cardCase('MT-CARD-DT-02', part, part + ' then Save → one POST of the full settings with the saved revision and ' + show(changes) + '; clean, ✓ Saved', async (t) => {
    const c = await openCard(t, { saved })
    for (const edit of edits) await edit(c)
    await c.view.save(c.card())
    assert.deepEqual(c.server.posts, [{ ...saved, ...changes }])
    assert.deepEqual([c.view.saved(c.card()), c.view.saveButton(c.card()), c.view.phrases(c.card())], [true, undefined, []])
    assert.equal(c.tagged(), !c.server.settings.route, 'the model tag follows the saved model')
  })
}

// [code, saved, edits passing the client checks]: the route refuses → its phrase shows, the card stays dirty.
for (const [code, saved, edits] of [
  [ROUTE.code.excerpt, SAVED, [pickModel, check('excerpt')]],
  [ROUTE.code.wake, WITH_MODEL, [live, check('wake')]],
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
    assert.equal(c.view.phrases(c.card()).length, 1, show(c.view.phrases(c.card())))
    assert.deepEqual([c.view.saved(c.card()), Boolean(c.view.saveButton(c.card()))], [false, true])
  })
}

cardCase('MT-CARD-ST-02', 'dirty → discard', 'an edit reports dirty to the registry (nothing sent); the card\'s Discard and the registry\'s discard each restore the saved value and report clean', async (t) => {
  const c = await openCard(t)
  for (const discard of [() => c.view.press(c.view.discardButton(c.card())), async () => { c.page.discardOf(Object.keys(c.page.dirty())[0])(); await c.page.settled() }]) {
    await type('poll', '45')(c)
    const ids = Object.keys(c.page.dirty())
    assert.equal(ids.length, 1, 'one reporting card')
    assert.deepEqual([c.page.dirty()[ids[0]], Boolean(c.view.saveButton(c.card()))], [true, true])
    await discard()
    assert.deepEqual([c.field('poll').props.value, c.page.dirty()[ids[0]], Boolean(c.view.saveButton(c.card()))], [String(SAVED.pollIntervalSeconds), false, false])
  }
  assert.deepEqual(c.server.posts, [])
})
