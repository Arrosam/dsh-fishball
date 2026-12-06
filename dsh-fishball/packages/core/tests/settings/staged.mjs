/**
 * Requirement (3), the kit's staged cards: identity (name; id A–Z a–z 0–9 _ - up to 64, empty allowed), wake
 * (quiet window whole ≥ 0, largest batch whole ≥ 1), events (13 types, Wake / Quiet), links (quick access URL:
 * http(s), no credentials) and advanced (client metadata URL: https). Editing marks the card dirty (a dot on the
 * card and on its tab) and shows Discard / Save; Save validates (the phrase under the field, the first invalid
 * field focused) and writes all the card's fields in one mutate, an empty field unset; Discard restores the
 * stored values; leaving a dirty tab asks "Discard changes?".
 *
 * Techniques: ST (edit → dirty → Discard; dirty tab → leave → keep / discard), DT (one Save per card: the ops
 * written), BVA / EP (each rule's invalid partitions and boundaries → phrase, focus, nothing written).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, CORE, EVENTS, MARK, PATH, TAB, WORD } from './constants.mjs'
import { set, settingsPage, show as print, unset } from './page.mjs'

/** A value as titles print it, a long run of one character shortened (the 64-character ids). */
const show = (v) => print(v).replace(/(.)\1{7,}/g, (run, c) => c + '×' + run.length)

const STORED = Object.freeze({
  identity: Object.freeze({ name: 'Old name', id: 'old-id' }),
  quickAccessUrl: 'https://old-links.example/',
  connect: Object.freeze({ clientMetadataUrl: 'https://owner.example/old.json' }),
})
const ID_MAX = 64

/** How each staged card's fields are reached: by label (text fields), by data attribute (wake, events). */
const byLabel = (label) => (page, card) => page.field(card, label)
const byAttr = (mark, value) => (page, card) => page.within(card, (n) => String(n.props[mark]) === value && n.tag === 'input')[0]
const FIELD = Object.freeze({
  name: byLabel(WORD.label.name),
  id: byLabel(WORD.label.id),
  window: byAttr(MARK.wakeSetting, PATH.wakeWindow.at(-1)),
  batch: byAttr(MARK.wakeSetting, PATH.wakeBatch.at(-1)),
  links: byLabel(WORD.label.quickAccessUrl),
  advanced: byLabel(WORD.label.clientMetadataUrl),
})
const CARDS = Object.freeze({
  identity: Object.freeze({ tab: TAB.general, card: CARD.identity }),
  wake: Object.freeze({ tab: TAB.approvals, card: CARD.wake }),
  events: Object.freeze({ tab: TAB.approvals, card: CARD.events }),
  links: Object.freeze({ tab: TAB.connections, card: CARD.links }),
  advanced: Object.freeze({ tab: TAB.connections, card: CARD.advanced }),
})
const FIELD_CARD = Object.freeze({ name: 'identity', id: 'identity', window: 'wake', batch: 'wake', links: 'links', advanced: 'advanced' })

/** Opens the card's tab; answers the card and its typing helper. */
async function openCard(t, which, core = STORED) {
  const { tab, card } = CARDS[which]
  const page = await settingsPage(t, { core }, tab)
  const node = () => page.card(card)
  const type = async (field, text) => page.type(FIELD[field](page, node()), text)
  /** Chooses a class for one event type through its segmented control (staged). */
  const choose = async (type, word) => {
    page.within(node(), (n) => n.props[MARK.wakeClass] === type)[0].props.onChange(word)
    await page.settled()
  }
  const press = async (mark) => page.press(page.control(node(), mark))
  return { page, node, type, choose, press }
}
const sameOps = (actual, expected) => {
  const key = (op) => op.path.join('.')
  assert.deepEqual([...actual].sort((a, b) => key(a).localeCompare(key(b))), [...expected].sort((a, b) => key(a).localeCompare(key(b))))
}

export function registerStagedCases() {
  caseTest('SET4-STG-ST-01', 'edit → Discard', 'editing the name marks the identity card and the General tab with a dot and shows Discard / Save, nothing written; Discard restores the stored name, the dots and the footer go', async (t) => {
    const c = await openCard(t, 'identity')
    const clean = () => [c.page.dotted(c.node()), c.page.dotted(c.page.tab(TAB.general)), Boolean(c.page.control(c.node(), MARK.save)), Boolean(c.page.control(c.node(), MARK.discard))]
    assert.deepEqual(clean(), [false, false, false, false], 'dirty before any edit')
    await c.type('name', 'New name')
    assert.deepEqual(clean(), [true, true, true, true], '[card dot, tab dot, Save, Discard] after the edit')
    assert.deepEqual(c.page.writes(), [])
    await c.press(MARK.discard)
    assert.equal(FIELD.name(c.page, c.node()).props.value, STORED.identity.name)
    assert.deepEqual(clean(), [false, false, false, false], 'still dirty after Discard')
    assert.deepEqual(c.page.writes(), [])
  })

  // One Save per card: all its fields in one mutate; an empty field unset; the card clean with ✓ Saved after.
  const nonDefault = (type) => (EVENTS.defaultOf(type) === EVENTS.class.wake ? EVENTS.class.silent : EVENTS.class.wake)
  for (const [which, edits, ops] of [
    ['identity', [['name', ''], ['id', 'a'.repeat(ID_MAX - 3) + '_B-']], [unset(PATH.name), set(PATH.id, 'a'.repeat(ID_MAX - 3) + '_B-')]],
    ['wake', [['window', '0'], ['batch', '1']], [set(PATH.wakeWindow, 0), set(PATH.wakeBatch, 1)]],
    ['events', [[EVENTS.types[0], nonDefault(EVENTS.types[0])], [EVENTS.silent[0], nonDefault(EVENTS.silent[0])]],
      EVENTS.types.map((type) => set(PATH.wakeClass(type), [EVENTS.types[0], EVENTS.silent[0]].includes(type) ? nonDefault(type) : EVENTS.defaultOf(type)))],
    ['links', [['links', '']], [unset(PATH.quickAccessUrl)]],
    ['advanced', [['advanced', 'https://owner.example/client.json']], [set(PATH.clientMetadataUrl, 'https://owner.example/client.json')]],
  ]) {
    caseTest('SET4-STG-DT-01', which, 'the ' + which + ' card: ' + show(edits) + ' then Save → one mutate of all its fields ' + show(ops) + '; the card is clean and shows ✓ Saved', async (t) => {
      const c = await openCard(t, which)
      for (const [field, value] of edits) await (which === 'events' ? c.choose(field, value) : c.type(field, value))
      await c.press(MARK.save)
      assert.equal(c.page.writes().length, 1, 'writes ' + show(c.page.writes()))
      assert.equal(c.page.writes()[0].ns, CORE.namespace)
      sameOps(c.page.writes()[0].ops, ops)
      assert.equal(c.page.dotted(c.node()), false, 'still dirty after Save')
      assert.ok(c.page.saved(c.node()), 'no ✓ Saved')
    })
  }

  // Each rule's invalid partitions: Save writes nothing, the phrase shows under the field, the first invalid field is focused.
  for (const [part, edits, phrases] of [
    ['id 65 characters', [['id', 'a'.repeat(ID_MAX + 1)]], [WORD.invalid.id]],
    ['id with a space', [['id', 'a b']], [WORD.invalid.id]],
    ['id outside A–Z a–z', [['id', 'é']], [WORD.invalid.id]],
    ['quiet window -1, largest batch 0', [['window', '-1'], ['batch', '0']], [WORD.invalid.n0, WORD.invalid.n1]],
    ['quiet window 1.5', [['window', '1.5']], [WORD.invalid.n0]],
    ['largest batch 2.5', [['batch', '2.5']], [WORD.invalid.n1]],
    ['quick access URL not a URL', [['links', 'links.example/page']], [WORD.invalid.notUrl]],
    ['quick access URL with a user', [['links', 'https://user:secret@links.example/']], [WORD.invalid.noUser]],
    ['client metadata URL over http', [['advanced', 'http://owner.example/client.json']], [WORD.invalid.useHttps]],
  ]) {
    caseTest('SET4-STG-BVA-01', part, show(edits) + ' then Save → nothing written; the phrase(s) ' + show(phrases) + ' under the field(s); the first invalid field focused', async (t) => {
      const which = FIELD_CARD[edits[0][0]]
      const c = await openCard(t, which)
      for (const [field, value] of edits) await c.type(field, value)
      await c.press(MARK.save)
      assert.deepEqual(c.page.writes(), [])
      assert.deepEqual(c.page.phrases(c.node()), phrases)
      assert.deepEqual(c.page.focused(), [FIELD[edits[0][0]](c.page, c.node()).props.id])
    })
  }
  for (const [part, field, value] of [['quick access URL over http with a query', 'links', 'http://links.example/page?x=1'], ['id of 64 characters', 'id', 'Z'.repeat(ID_MAX)]]) {
    caseTest('SET4-STG-BVA-01', part, show(value) + ' is accepted: Save writes it', async (t) => {
      const c = await openCard(t, FIELD_CARD[field])
      await c.type(field, value)
      await c.press(MARK.save)
      assert.equal(c.page.writes().length, 1)
      assert.deepEqual(c.page.phrases(c.node()), [])
    })
  }

  caseTest('SET4-STG-ST-02', 'leave a dirty tab', 'with the identity card dirty, choosing Connections asks "Discard changes?" and stays on General; keeping the edit leaves the draft; choosing again and confirming Discard opens Connections and the draft is gone; nothing written', async (t) => {
    const c = await openCard(t, 'identity')
    await c.type('name', 'Draft name')
    await c.page.selectTab(TAB.connections)
    const dialog = () => c.page.find((n) => n.props.role === 'dialog', c.page.all())[0]
    assert.ok(dialog(), 'no question')
    assert.match(c.page.text([dialog()]), new RegExp(WORD.discardQ.replace('?', '\\?')))
    assert.deepEqual(c.page.activeTab(), [TAB.general])
    const keep = c.page.within(dialog(), (n) => n.tag === 'button' && n.props[MARK.discardConfirm] === undefined && c.page.text([n]).trim() !== '')[0]
    await c.page.press(keep)
    assert.equal(dialog(), undefined, 'the question stayed open')
    assert.equal(FIELD.name(c.page, c.node()).props.value, 'Draft name')
    await c.page.selectTab(TAB.connections)
    await c.page.press(c.page.byAttr(MARK.discardConfirm, undefined, [dialog()])[0])
    assert.deepEqual(c.page.activeTab(), [TAB.connections])
    await c.page.selectTab(TAB.general)
    assert.equal(FIELD.name(c.page, c.page.card(CARD.identity)).props.value, STORED.identity.name)
    assert.deepEqual(c.page.writes(), [])
  })
}
