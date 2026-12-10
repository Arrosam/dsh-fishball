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
 * removal, or no write. Sidebar name (the owner, 2026-12-10): a decision table of the row's title (the state route's
 * sidebar.name ▸ hosted "Fishball" ▸ "ID: <id>" ▸ the token label), the sub line "Token: <label or No label> · <url
 * or —> · <source word>", and a state transition of the title through a Display name save (read back at once, before
 * the next state poll), its clearing, and the agent's own rename (next poll). The row is identified by that shown
 * name (the owner, 2026-12-10): the order buttons are "Order · <shown name> · ↑/↓" and the switch "Show in sidebar ·
 * <shown name>"; the token label is only the sub line's.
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
/** The shown name of each PAIRS row (nameless pairs: hosted "Fishball", another agent "ID: <id>"). */
const SHOWN = Object.freeze({ 'fbtest-host': WORD.hostedTitle, 'fbtest-nav': WORD.idTitle('nav'), 'fbtest-laptop': WORD.idTitle('laptop'), 'fbtest-board': WORD.idTitle('board') })
/** Fixture languages: the page's default and Chinese. */
const LANG = Object.freeze({ en: WORLD.lang, zh: 'zh' })
/** Display names (fixture values): a saved one, another, and blanks (empty, whitespace only). */
const NAME = Object.freeze({ saved: 'Scout', other: 'Pilot', empty: '', blank: '   ', pad: (name) => '  ' + name + '  ' })
/** LIST with the item of `key` changed by `change`. */
const listWith = (key, change, list = LIST) => list.map((i) => (i.key === key ? change({ ...i }) : i))
const withoutDisplayName = ({ displayName: _name, ...rest }) => rest

const open = (t, sdk, { list = LIST, pairs = PAIRS, ...options } = {}) => openPlugin(t, sdk, { tab: 'sidebar', connector: withTokens(list), pairs, ...options })
const rowKeys = (v) => v.byAttr(PAGE.attr.agent).map((n) => n.props[PAGE.attr.agent])
const row = (v, key) => v.one(v.byAttr(PAGE.attr.agent, key), 'agent row ' + key)
const card = (v) => v.card(PAGE.card.agents)
/** A row's controls, named after its shown name (`name`, by default the PAIRS row's). */
const orderButton = (v, key, arrow, name = SHOWN[key]) => v.button([WORD.order, name, arrow].join(WORD.separator), row(v, key))
const showSwitch = (v, key, name = SHOWN[key]) => v.switchNamed(WORD.show + WORD.separator + name, row(v, key))
/** Both order buttons and the Show switch of a row carry `name`. */
function assertControlsNamed(v, key, name) {
  for (const arrow of [WORD.up, WORD.down]) orderButton(v, key, arrow, name)
  showSwitch(v, key, name)
}
/** The sub line's opening: "Token: <label>" and the separator. */
const subLineStart = (label) => WORD.token(label) + WORD.separator
/** The paired keys in a written list, in order. */
const pairedOrder = (list) => list.map((i) => i.key).filter((key) => PAIRED.includes(key))
/** The row's ↑ order button, whatever it is named. */
const upButton = (v, key) => v.one(v.find((n) => n.tag === 'button' && String(n.props['aria-label'] ?? '').startsWith(WORD.order + WORD.separator) && String(n.props['aria-label']).endsWith(WORD.separator + WORD.up), row(v, key)), 'the ↑ order button of ' + key)
/** The row's title: the innermost text-bearing span holding its ↑ order button (the name beside the arrows). */
function titleOf(v, key) {
  const up = upButton(v, key)
  const holders = v.find((n) => n.tag === 'span' && v.text(n).trim() !== '' && v.find((m) => m === up, n).length > 0, row(v, key))
  assert.ok(holders.length > 0, 'no title beside the order buttons of ' + key)
  return v.text(holders.at(-1)).trim()
}
/** Fixture: a wait shorter than the page's 1 s state poll (client.js), so only the read right after a save can pass it. */
const AFTER_SAVE_MS = 500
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
    caseTest(sdk, 'SET-SB-DT-01', 'source ' + source + (pair.hosted ? ' hosted' : ''), `source ${source}${pair.hosted ? ' (hosted)' : ''} → the row's sub line reads "${WORD.token('Navigator')}${WORD.separator}${url ?? WORD.noUrl}${WORD.separator}${WORD.source[source]}" (the token label first), never "${WORD.removedSource}"`, async (t) => {
      const key = 'fbtest-nav'
      const { v } = await open(t, sdk, { list: [item(key, 'Navigator')], pairs: { [key]: pair } })
      const text = v.text(row(v, key))
      assert.ok(text.includes([WORD.token('Navigator'), url ?? WORD.noUrl, WORD.source[source]].join(WORD.separator)) && !text.includes(WORD.removedSource), text)
    })
  }

  // BVA of the label: empty → "Token: " then the language's no-label word (zh's separator and source words unasserted).
  for (const lang of [LANG.en, LANG.zh]) {
    caseTest(sdk, 'SET-SB-DT-01', 'no label ' + lang, `${lang}: an empty token label → the sub line starts "${WORD.token(WORD.noLabel[lang])}"`, async (t) => {
      const key = 'fbtest-nav'
      const { v } = await open(t, sdk, { list: [item(key, '')], pairs: { [key]: { id: 'nav', connected: true } }, lang })
      const text = v.text(row(v, key))
      assert.ok(text.includes(WORD.token(WORD.noLabel[lang])), text)
      if (lang === LANG.en) assert.ok(text.includes(subLineStart(WORD.noLabel.en) + WORD.noUrl + WORD.separator + WORD.source[S.none]), text)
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
    caseTest(sdk, 'SET-SB-ST-01', 'move ' + arrow, `${WORD.order}${WORD.separator}${SHOWN[key]}${WORD.separator}${arrow} → one list write: the agents in the new order, every token kept as it was`, async (t) => {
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

  // Decision table of the row's title (the owner, 2026-12-10): [rule, the pair, the item's displayName, the title].
  // The pair's name is the agent's own; nameGenerated marks one the connector made up (hidden for a hosted entry).
  for (const [rule, pair, displayName, title] of [
    [1, { id: 'nav', name: 'Pathfinder', connected: true }, undefined, 'Pathfinder'],
    [2, { id: 'nav', name: 'Pathfinder', connected: true }, NAME.saved, NAME.saved],
    [3, { id: 'nav', name: 'agent-7f3a', nameGenerated: true, connected: true }, undefined, 'agent-7f3a'],
    [4, { id: 'nav', connected: true }, undefined, WORD.idTitle('nav')],
    [5, { id: 'nav', connected: true }, NAME.saved, NAME.saved],
    [6, { id: 'host', name: '鱼丸', hosted: true, connected: true }, undefined, '鱼丸'],
    [7, { id: 'host', name: 'agent-7f3a', nameGenerated: true, hosted: true, connected: true }, undefined, WORD.hostedTitle],
    [8, { id: 'host', name: 'agent-7f3a', nameGenerated: true, hosted: true, connected: true }, NAME.saved, NAME.saved],
    [9, { paired: true, connected: true }, undefined, 'Navigator'],
  ]) {
    const what = `${pair.hosted ? 'hosted' : 'agent'} ${pair.id === undefined ? 'without an id' : pair.name === undefined ? 'nameless' : pair.nameGenerated ? 'name generated' : 'named'}${displayName === undefined ? '' : ', Display name ' + JSON.stringify(displayName)}`
    caseTest(sdk, 'SET-SB-DT-04', 'title rule ' + rule, `${what} → the row's title is "${title}"; the sub line still starts "${WORD.token('Navigator')}"; the order buttons and the Show switch are named "${title}"`, async (t) => {
      const key = 'fbtest-nav'
      const list = [item(key, 'Navigator', displayName === undefined ? {} : { displayName }), item('fbtest-board', 'Board')]
      const { v } = await open(t, sdk, { list, pairs: { [key]: pair, 'fbtest-board': PAIRS['fbtest-board'] } })
      assert.equal(titleOf(v, key), title)
      assert.ok(v.text(row(v, key)).includes(subLineStart('Navigator')), 'the sub line: ' + v.text(row(v, key)))
      assert.equal(orderButton(v, key, WORD.down, title).props.disabled, false, 'the ↓ order button named after the shown name')
      assert.equal(showSwitch(v, key, title).props['aria-checked'], true, 'the Show switch named after the shown name')
    })
  }

  // State transition of the title (R3): [the pair, its title without a Display name].
  for (const [kind, pair, own] of [
    ['agent', { id: 'nav', name: 'Pathfinder', connected: true }, 'Pathfinder'],
    ['hosted, name generated', { id: 'nav', name: 'agent-7f3a', nameGenerated: true, hosted: true, connected: true }, WORD.hostedTitle],
  ]) {
    caseTest(sdk, 'SET-SB-ST-04', 'live title ' + kind, `${kind}: title "${own}" → Display name "${NAME.saved}" saved → "${NAME.saved}" at once (the state route re-read right after the save, before the next poll) → Display name cleared and saved → "${own}" at once → the agent renames itself "${NAME.other}" → "${NAME.other}" on the next poll; the order buttons and the Show switch follow the shown name; the sub line keeps "${WORD.token('Navigator')}"`, async (t) => {
      const key = 'fbtest-nav'
      const { w, v } = await open(t, sdk, { list: [item(key, 'Navigator')], pairs: { [key]: pair } })
      assert.equal(titleOf(v, key), own, 'before')
      assertControlsNamed(v, key, own)
      for (const [typed, title] of [[NAME.saved, NAME.saved], [NAME.empty, own]]) {
        const drawer = await openDrawer(v, key)
        await v.type(v.field(WORD.displayName, drawer()), typed)
        const reads = w.reads(WORLD.route.state)
        await v.press(v.button(WORD.save, drawer()))
        assert.ok(await w.until(() => titleOf(v, key) === title, AFTER_SAVE_MS), `the title after saving ${JSON.stringify(typed)}: ${titleOf(v, key)}`)
        assert.ok(w.reads(WORLD.route.state) > reads, 'the state route was not read after the save')
        assertControlsNamed(v, key, title)
      }
      // set_name: a hosted entry's generated name was replaced by a chosen one; the rule shows it either way.
      w.pairs[key] = { ...pair, name: NAME.other, nameGenerated: false }
      assert.ok(await w.until(() => titleOf(v, key) === NAME.other), 'the title after the agent renamed itself: ' + titleOf(v, key))
      assertControlsNamed(v, key, NAME.other)
      assert.equal(v.text(row(v, key)).includes(subLineStart('Navigator')), true, 'the sub line lost the token label')
    })
  }
}
