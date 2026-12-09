/**
 * Sidebar (README.md "Sidebar"). Techniques: EP (paired agents only, in token order), a decision table of each
 * row's URL · source word (override, agent (the hosted entry's offer too), local default, not set), BVA of the order buttons (first,
 * middle, last) and a state transition of a move (one list write), a decision table of Show in sidebar (on → off
 * writes sidebar false; off → on removes it), the offline row (dimmed, switch still saves), and the Edit drawer's
 * state transitions (Display name → the item's displayName, never its label; Override URL → the quick-access route;
 * invalid and refused URLs; the hosted agent's offered Quick access URL under "From Fishball" and "Override wins";
 * never "Exposed URL"). Display name (owner bug report, 2026-12-09): EP of the drawer's starting value (saved
 * displayName or empty, never the label) and a decision table of Save (saved none / a name × typed empty, blank,
 * the same, another, the label, padded with spaces) → one write of only that item's displayName (trimmed), its
 * removal, or no write.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { listWrites, withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'

const S = WORLD.source
const URL_OF = Object.freeze({ offered: 'https://fishball.example/?token=fbtest-token', agent: 'https://agent.example/board', override: 'https://override.example/' })
const item = (key, label, extra = {}) => ({ label, enabled: true, key, ...extra })
/** Five tokens: four paired (one hosted, one offline) and an unused one between them. */
const LIST = Object.freeze([item('fbtest-host', 'Fishball'), item('fbtest-nav', 'Navigator'), item('fbtest-spare', 'Spare'), item('fbtest-laptop', 'Laptop'), item('fbtest-board', 'Board')])
const PAIRS = Object.freeze({
  'fbtest-host': { id: 'host', connected: true, hosted: true, url: URL_OF.offered, source: S.agent, agentUrl: URL_OF.offered },
  'fbtest-nav': { id: 'nav', connected: true, url: URL_OF.agent, source: S.agent, agentUrl: URL_OF.agent },
  'fbtest-laptop': { id: 'laptop', connected: false },
  'fbtest-board': { id: 'board', connected: true, url: URL_OF.override, source: S.override, override: URL_OF.override, agentUrl: URL_OF.agent },
})
const PAIRED = Object.freeze(['fbtest-host', 'fbtest-nav', 'fbtest-laptop', 'fbtest-board'])
const labelOf = (key) => LIST.find((i) => i.key === key).label
/** Display names (fixture values): a saved one, another, and blanks (empty, whitespace only). */
const NAME = Object.freeze({ saved: 'Scout', other: 'Pilot', empty: '', blank: '   ', pad: (name) => '  ' + name + '  ' })
/** LIST with the item of `key` changed by `change`. */
const listWith = (key, change, list = LIST) => list.map((i) => (i.key === key ? change({ ...i }) : i))
const withoutDisplayName = ({ displayName: _name, ...rest }) => rest

const open = (t, sdk, { list = LIST, pairs = PAIRS } = {}) => openPlugin(t, sdk, { tab: 'sidebar', connector: withTokens(list), pairs })
const rowKeys = (v) => v.byAttr(PAGE.attr.agent).map((n) => n.props[PAGE.attr.agent])
const row = (v, key) => v.one(v.byAttr(PAGE.attr.agent, key), 'agent row ' + key)
const card = (v) => v.card(PAGE.card.agents)
const orderButton = (v, key, arrow) => v.button([WORD.order, labelOf(key), arrow].join(WORD.separator), row(v, key))
const showSwitch = (v, key) => v.switchNamed(WORD.show + WORD.separator + labelOf(key), row(v, key))
/** The paired keys in a written list, in order. */
const pairedOrder = (list) => list.map((i) => i.key).filter((key) => PAIRED.includes(key))
async function openDrawer(v, key) {
  await v.press(v.button(WORD.edit, row(v, key)))
  return () => row(v, key)
}

export function registerSidebarCases(sdk) {
  caseTest(sdk, 'SET-SB-EP-01', 'rows', 'the Sidebar lists the paired agents only, in token order', async (t) => {
    const { v } = await open(t, sdk)
    assert.deepEqual(rowKeys(v), [...PAIRED])
  })

  for (const [source, pair, url] of [
    [S.override, PAIRS['fbtest-board'], URL_OF.override],
    [S.agent, PAIRS['fbtest-host'], URL_OF.offered],
    [S.agent, PAIRS['fbtest-nav'], URL_OF.agent],
    [S.local, { id: 'host', connected: true, hosted: true }, null],
    [S.none, { id: 'laptop', connected: true }, null],
  ]) {
    caseTest(sdk, 'SET-SB-DT-01', 'source ' + source + (pair.hosted ? ' hosted' : ''), `source ${source}${pair.hosted ? ' (hosted)' : ''} → the row reads "${url ?? WORD.noUrl}${WORD.separator}${WORD.source[source]}", never "${WORD.removedSource}"`, async (t) => {
      const key = 'fbtest-nav'
      const { v } = await open(t, sdk, { list: [item(key, 'Navigator')], pairs: { [key]: pair } })
      const text = v.text(row(v, key))
      assert.ok(text.includes((url ?? WORD.noUrl) + WORD.separator + WORD.source[source]) && !text.includes(WORD.removedSource), text)
    })
  }

  caseTest(sdk, 'SET-SB-BVA-01', 'order buttons', 'first: ↑ disabled, ↓ enabled; middle: both enabled; last: ↑ enabled, ↓ disabled', async (t) => {
    const { v } = await open(t, sdk)
    const disabled = (key) => [WORD.up, WORD.down].map((arrow) => orderButton(v, key, arrow).props.disabled === true)
    assert.deepEqual(disabled(PAIRED[0]), [true, false])
    assert.deepEqual(disabled(PAIRED[1]), [false, false])
    assert.deepEqual(disabled(PAIRED.at(-1)), [false, true])
  })

  for (const [arrow, key, expected] of [
    [WORD.down, 'fbtest-nav', ['fbtest-host', 'fbtest-laptop', 'fbtest-nav', 'fbtest-board']],
    [WORD.up, 'fbtest-board', ['fbtest-host', 'fbtest-nav', 'fbtest-board', 'fbtest-laptop']],
  ]) {
    caseTest(sdk, 'SET-SB-ST-01', 'move ' + arrow, `${labelOf(key)} ${arrow} → one list write: the agents in the new order, every token kept as it was`, async (t) => {
      const { w, v } = await open(t, sdk)
      await v.press(orderButton(v, key, arrow))
      const [written, ...more] = listWrites(w)
      assert.deepEqual(more, [], 'more than one write')
      assert.deepEqual(pairedOrder(written), expected)
      assert.deepEqual([...written].sort((a, b) => a.key.localeCompare(b.key)), [...LIST].sort((a, b) => a.key.localeCompare(b.key)))
      assert.ok(v.saved(card(v)), 'no ✓ Saved')
    })
  }

  caseTest(sdk, 'SET-SB-DT-02', 'show', 'Show in sidebar: on → off writes the item with sidebar false; off → on writes it without sidebar; nothing else changes', async (t) => {
    const key = 'fbtest-nav'
    const hidden = LIST.map((i) => (i.key === key ? { ...i, sidebar: false } : i))
    const { w, v } = await open(t, sdk)
    assert.equal(showSwitch(v, key).props['aria-checked'], true)
    await v.press(showSwitch(v, key))
    assert.deepEqual(listWrites(w), [hidden])
    assert.ok(await w.until(() => showSwitch(v, key).props['aria-checked'] === false), 'the switch did not follow the saved field')
    await v.press(showSwitch(v, key))
    assert.deepEqual(listWrites(w).at(-1), [...LIST])
  })

  caseTest(sdk, 'SET-SB-EP-02', 'offline', 'an offline agent\'s row is dimmed and says Offline; its Show switch still saves', async (t) => {
    const key = 'fbtest-laptop'
    const { w, v } = await open(t, sdk)
    const node = row(v, key)
    assert.ok(v.find((n) => String(n.props.className ?? '').split(' ').includes(WORLD.dimClass), node).length > 0, 'not dimmed')
    assert.ok(v.text(node).includes(WORD.offline))
    assert.ok(!v.find((n) => String(n.props.className ?? '').split(' ').includes(WORLD.dimClass), row(v, 'fbtest-nav')).length, 'a connected agent is dimmed')
    await v.press(showSwitch(v, key))
    assert.equal(listWrites(w).length, 1)
  })

  caseTest(sdk, 'SET-SB-ST-02', 'display name', 'Edit → Display name starts empty (not the label) → typed → Cancel writes nothing → typed → Save: one list write adding only its displayName (label, enabled, key, sidebar and the other items kept), the drawer closes; reopened it shows the saved name; the Access tokens row still reads the label', async (t) => {
    const key = 'fbtest-nav'
    const { w, v } = await open(t, sdk)
    let drawer = await openDrawer(v, key)
    assert.equal(v.field(WORD.displayName, drawer()).props.value, NAME.empty, 'the Display name field starts with the token label')
    await v.type(v.field(WORD.displayName, drawer()), NAME.saved)
    await v.press(v.button(WORD.cancel, drawer()))
    assert.deepEqual(w.writes(), [])
    drawer = await openDrawer(v, key)
    assert.equal(v.field(WORD.displayName, drawer()).props.value, NAME.empty, 'Cancel kept the draft')
    await v.type(v.field(WORD.displayName, drawer()), NAME.saved)
    await v.press(v.button(WORD.save, drawer()))
    assert.deepEqual(listWrites(w), [listWith(key, (i) => ({ ...i, displayName: NAME.saved }))])
    assert.deepEqual(w.posts(WORLD.route.quickAccess), [], 'a name change posted an Override URL')
    assert.ok(await w.until(() => v.buttons(WORD.save, row(v, key)).length === 0), 'the drawer stayed open')
    drawer = await openDrawer(v, key)
    assert.ok(await w.until(() => v.field(WORD.displayName, drawer()).props.value === NAME.saved), 'the saved Display name is not shown')
    await v.press(v.button(WORD.cancel, drawer()))
    await v.selectTab(PAGE.tabs[0])
    const tokenRow = v.text(v.one(v.byAttr(PAGE.attr.row, key), 'token row ' + key))
    assert.ok(tokenRow.includes(labelOf(key)) && !tokenRow.includes(NAME.saved), 'the Access tokens row: ' + tokenRow)
  })

  for (const [label, saved, expected] of [
    ['none saved', undefined, NAME.empty],
    ['a name saved', NAME.saved, NAME.saved],
  ]) {
    caseTest(sdk, 'SET-SB-EP-05', 'drawer starts ' + label, `${label}: the drawer's Display name starts "${expected}", never the token label "${labelOf('fbtest-nav')}"`, async (t) => {
      const key = 'fbtest-nav'
      const list = saved === undefined ? LIST : listWith(key, (i) => ({ ...i, displayName: saved }))
      const { v } = await open(t, sdk, { list })
      const drawer = await openDrawer(v, key)
      assert.equal(v.field(WORD.displayName, drawer()).props.value, expected)
    })
  }

  // Decision table of Save: the saved displayName (none / NAME.saved) × what the field holds on Save → the one
  // list write (the item changed by `change`, every other item and field as it was) or none (undefined).
  // The base list hides the agent (sidebar false), so a write that dropped or reset sidebar is seen.
  const hiddenNav = listWith('fbtest-nav', (i) => ({ ...i, sidebar: false }))
  for (const [rule, saved, typed, change] of [
    [1, undefined, NAME.saved, (i) => ({ ...i, displayName: NAME.saved })],
    [2, undefined, NAME.empty, undefined],
    [3, undefined, NAME.blank, undefined],
    [4, undefined, 'Navigator', (i) => ({ ...i, displayName: 'Navigator' })],
    [5, NAME.saved, NAME.saved, undefined],
    [6, NAME.saved, NAME.other, (i) => ({ ...i, displayName: NAME.other })],
    [7, NAME.saved, NAME.empty, withoutDisplayName],
    [8, NAME.saved, NAME.blank, withoutDisplayName],
    // The lead's refinement (2026-12-09): Save stores the trimmed value; a trim equal to the saved one writes nothing.
    [9, undefined, NAME.pad(NAME.other), (i) => ({ ...i, displayName: NAME.other })],
    [10, NAME.saved, NAME.pad(NAME.saved), undefined],
    [11, NAME.saved, NAME.pad(NAME.other), (i) => ({ ...i, displayName: NAME.other })],
  ]) {
    const what = change === undefined ? 'no list write' : change === withoutDisplayName ? 'one write removing displayName' : 'one write of displayName only'
    caseTest(sdk, 'SET-SB-DT-03', 'rule ' + rule, `saved ${saved === undefined ? 'none' : JSON.stringify(saved)}, Save with ${JSON.stringify(typed)} → ${what}; label, enabled, key, sidebar and the other items unchanged`, async (t) => {
      const key = 'fbtest-nav'
      const list = saved === undefined ? hiddenNav : listWith(key, (i) => ({ ...i, displayName: saved }), hiddenNav)
      const { w, v } = await open(t, sdk, { list })
      const drawer = await openDrawer(v, key)
      await v.type(v.field(WORD.displayName, drawer()), typed)
      // An unchanged draft may leave Save disabled (nothing to save); either way it writes nothing.
      const save = v.button(WORD.save, drawer())
      if (change !== undefined || save.props.disabled !== true) {
        await v.press(save)
        assert.ok(await w.until(() => v.buttons(WORD.save, row(v, key)).length === 0), 'the drawer stayed open')
      }
      assert.deepEqual(listWrites(w), change === undefined ? [] : [listWith(key, change, list)])
      assert.deepEqual(w.posts(WORLD.route.quickAccess), [], 'a name change posted an Override URL')
    })
  }

  for (const [label, typed, phrase] of [['not a URL', 'ftp://board.example/', WORD.invalid.notUrl], ['credentials', 'https://owner:secret@board.example/', WORD.invalid.noUser]]) {
    caseTest(sdk, 'SET-SB-EP-04', 'Override URL ' + label, `Override URL "${typed}" → "${phrase}" under the field on Save, nothing posted`, async (t) => {
      const { w, v } = await open(t, sdk)
      const drawer = await openDrawer(v, 'fbtest-nav')
      await v.type(v.field(WORD.overrideUrl, drawer()), typed)
      await v.press(v.button(WORD.save, drawer()))
      assert.ok(v.alerts(drawer()).includes(phrase), JSON.stringify(v.alerts(drawer())))
      assert.deepEqual(w.posts(WORLD.route.quickAccess), [])
    })
  }

  caseTest(sdk, 'SET-SB-ST-03', 'Override URL', 'Override URL set → Save posts {entryKey, url} to the quick-access route; emptied → Save posts url null; a refused post shows its line and keeps the drawer', async (t) => {
    const key = 'fbtest-nav'
    const { w, v } = await open(t, sdk)
    let drawer = await openDrawer(v, key)
    await v.type(v.field(WORD.overrideUrl, drawer()), URL_OF.override)
    await v.press(v.button(WORD.save, drawer()))
    drawer = await openDrawer(v, key)
    assert.ok(await w.until(() => v.field(WORD.overrideUrl, drawer()).props.value === URL_OF.override), 'the saved override is not shown')
    await v.type(v.field(WORD.overrideUrl, drawer()), '')
    await v.press(v.button(WORD.save, drawer()))
    assert.deepEqual(w.posts(WORLD.route.quickAccess), [{ entryKey: key, url: URL_OF.override }, { entryKey: key, url: null }])
    w.answers[WORLD.route.quickAccess] = () => ({ ok: false, code: 'invalid-arguments' })
    drawer = await openDrawer(v, key)
    await v.type(v.field(WORD.overrideUrl, drawer()), URL_OF.override)
    await v.press(v.button(WORD.save, drawer()))
    assert.ok(v.alerts(drawer()).length === 1 && v.buttons(WORD.save, drawer()).length === 1, 'a refused override closed the drawer or showed no line')
    assert.deepEqual(w.writes(), [], 'an Override URL wrote the token list')
  })

  for (const [label, pair, wins] of [['no override', PAIRS['fbtest-host'], false], ['override set', { ...PAIRS['fbtest-host'], override: URL_OF.override, url: URL_OF.override, source: S.override }, true]]) {
    caseTest(sdk, 'SET-SB-EP-03', 'hosted ' + label, `the hosted agent is tagged Hosted; its drawer shows "${WORD.hostedFrom}" with its offered URL${wins ? ' and "' + WORD.overrideWins + '"' : ', no "' + WORD.overrideWins + '"'}`, async (t) => {
      const key = 'fbtest-host'
      const { v } = await open(t, sdk, { list: [item(key, 'Fishball')], pairs: { [key]: pair } })
      assert.ok(v.text(row(v, key)).includes(WORD.hosted))
      const drawer = await openDrawer(v, key)
      const text = v.find((n) => v.shown(n) && n.tag === 'span', drawer()).map((n) => v.text(n))
      assert.ok(text.includes(WORD.hostedFrom) && text.includes(URL_OF.offered), JSON.stringify(text))
      assert.equal(text.includes(WORD.overrideWins), wins)
    })
  }
}
