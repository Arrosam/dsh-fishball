/**
 * Access tokens (README.md "Access tokens"). Techniques: EP over the pair state (the three groups, with counts),
 * a decision table of the filter, EP / BVA of the search needle, BVA of a group's length (4 shown, then
 * "Show {n} more"), state transitions of New token (closed → named → created and shown once → copied → Done; a
 * refused create) and of Delete unused (asked → kept / deleted), and the immediate saves of the enabled switch and
 * the ⋯ menu (one list write each, ✓ Saved, the failure line on a refusal).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { TOKENS, groupIds, groupRows, listWrites, unusedTokens, withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'

const G = PAGE.group
const open = (t, sdk, { list = TOKENS.list, pairs = TOKENS.pairs } = {}) => openPlugin(t, sdk, { connector: withTokens(list), pairs })
const card = (v) => v.card(PAGE.card.tokens)
const row = (v, key) => v.one(v.byAttr(PAGE.attr.row, key), 'row ' + key)
const labelOf = (key) => TOKENS.list.find((i) => i.key === key).label
/** The list without the item of `key`, or with it changed. */
const changed = (key, change) => TOKENS.list.map((i) => (i.key === key ? change({ ...i }) : { ...i }))

export function registerTokenCases(sdk) {
  caseTest(sdk, 'SET-TOK-EP-01', 'groups', 'tokens fall into Connected, Offline and Never paired, in settings order, each head with its count; the card counts all', async (t) => {
    const { v } = await open(t, sdk)
    assert.deepEqual(groupIds(v), [G.connected, G.offline, G.unused])
    for (const id of groupIds(v)) assert.deepEqual(groupRows(v, id), [...TOKENS.groups[id]], id)
    const heads = [[G.connected, WORD.connected], [G.offline, WORD.offline], [G.unused, WORD.unused]]
    for (const [id, word] of heads) assert.equal(v.buttons(word + WORD.separator + TOKENS.groups[id].length).length, 1, 'no head ' + word)
    assert.ok(v.text(card(v)).includes(String(TOKENS.list.length)))
  })

  for (const [word, id] of [[WORD.all, undefined], [WORD.connected, G.connected], [WORD.offline, G.offline], [WORD.unused, G.unused]]) {
    caseTest(sdk, 'SET-TOK-DT-01', 'filter ' + word, `filter ${word} → ${id ? 'only that group' : 'every group'}`, async (t) => {
      const { v } = await open(t, sdk)
      await v.press(v.one(v.find((n) => n.props.role === WORLD.role.radio && n.children.join('') === word), 'filter ' + word))
      assert.deepEqual(groupIds(v), id ? [id] : [G.connected, G.offline, G.unused])
    })
  }

  for (const [label, needle, keys] of [
    ['a label, another case', 'NAVI', ['fbtest-nav']],
    ['the agent\'s name', 'desk', ['fbtest-laptop']],
    ['blank', '   ', TOKENS.list.map((i) => i.key)],
    ['no match', 'zz-nothing', []],
  ]) {
    caseTest(sdk, 'SET-TOK-EP-02', 'search ' + label, `search "${needle}" → ${keys.length ? keys.join(', ') : 'none: "' + WORD.noTokens + '"'}`, async (t) => {
      const { v } = await open(t, sdk)
      await v.type(v.field(WORD.search), needle)
      assert.deepEqual(v.byAttr(PAGE.attr.row).filter((n) => v.shown(n)).map((n) => n.props[PAGE.attr.row]).sort(), [...keys].sort())
      if (!keys.length) assert.ok(v.text(card(v)).includes(WORD.noTokens))
    })
  }

  for (const n of [PAGE.groupShown, PAGE.groupShown + 1]) {
    caseTest(sdk, 'SET-TOK-BVA-01', n + ' unused', `${n} tokens in a group → ${n > PAGE.groupShown ? PAGE.groupShown + ' shown and "' + WORD.more(n - PAGE.groupShown) + '", which shows all' : 'all shown, no "Show more"'}`, async (t) => {
      const list = unusedTokens(n)
      const { v } = await open(t, sdk, { list, pairs: {} })
      const more = v.buttons(WORD.more(n - PAGE.groupShown))
      assert.equal(groupRows(v, G.unused).length, Math.min(n, PAGE.groupShown))
      assert.equal(more.length, Number(n > PAGE.groupShown))
      if (!more.length) return
      await v.press(more[0])
      assert.deepEqual(groupRows(v, G.unused), list.map((i) => i.key))
    })
  }

  caseTest(sdk, 'SET-TOK-ST-01', 'New token', 'New token → Create disabled while the name is empty or blank → named → Create POSTs {label} → the value once with Copy and Done → Copy → Done: the value is gone, never written to settings, and the new row is under Never paired', async (t) => {
    const { w, v } = await open(t, sdk)
    await v.press(v.button(WORD.newToken))
    const panel = () => v.one(v.byAttr(PAGE.attr.newToken), 'new token panel')
    const create = () => v.button(WORD.create, panel())
    for (const blank of ['', '   ']) {
      await v.type(v.field(WORD.tokenName, panel()), blank)
      assert.equal(create().props.disabled, true, JSON.stringify(blank) + ' left Create enabled')
    }
    await v.type(v.field(WORD.tokenName, panel()), '  Build bot  ')
    await v.submit(panel())
    assert.deepEqual(w.posts(WORLD.route.create), [{ label: 'Build bot' }])
    const value = WORLD.createdValue(1)
    const reveal = () => v.byAttr(PAGE.attr.reveal).filter((n) => v.shown(n))
    assert.ok(await w.until(() => reveal().length === 1), 'the value is not shown')
    assert.equal(v.text(reveal()[0]), value)
    assert.ok(v.text(panel()).includes(WORD.shownOnce))
    await v.press(v.button(WORD.copy, panel()))
    assert.deepEqual(w.clipboard, [value])
    assert.ok(v.text(panel()).includes(WORD.copied))
    await v.press(v.button(WORD.done, panel()))
    assert.ok(!JSON.stringify(v.tree()).includes(value), 'the value is still in the page after Done')
    assert.ok(!JSON.stringify([w.mutations, w.tokens()]).includes(value), 'the value reached the settings')
    assert.ok(await w.until(() => groupRows(v, G.unused).includes(WORLD.createdKey(1))), 'the new token is not under Never paired')
  })

  caseTest(sdk, 'SET-TOK-ST-02', 'New token refused', 'a refused create → "No token was created (<code>)", no value, nothing added', async (t) => {
    const { w, v } = await open(t, sdk)
    w.answers[WORLD.route.create] = () => ({ ok: false, code: 'operation-failed' })
    await v.press(v.button(WORD.newToken))
    const panel = v.one(v.byAttr(PAGE.attr.newToken), 'new token panel')
    await v.type(v.field(WORD.tokenName, panel), 'Build bot')
    await v.submit(v.one(v.byAttr(PAGE.attr.newToken), 'panel'))
    assert.ok(await w.until(() => v.alerts().includes(WORD.createFailed('operation-failed'))), 'no refusal line: ' + JSON.stringify(v.alerts()))
    assert.deepEqual(v.byAttr(PAGE.attr.reveal).filter((n) => v.shown(n)), [])
    assert.equal(w.tokens().length, TOKENS.list.length)
  })

  caseTest(sdk, 'SET-TOK-DT-02', 'enabled switch', 'switching a token off writes the whole list once with only its enabled changed, ✓ Saved; on again writes it back', async (t) => {
    const { w, v } = await open(t, sdk)
    const key = 'fbtest-laptop'
    const toggle = () => v.switchNamed(WORD.enabled + WORD.separator + labelOf(key), row(v, key))
    assert.equal(toggle().props['aria-checked'], true)
    await v.press(toggle())
    assert.deepEqual(listWrites(w), [changed(key, (i) => ({ ...i, enabled: false }))])
    assert.ok(v.saved(card(v)), 'no ✓ Saved')
    await v.press(toggle())
    assert.deepEqual(listWrites(w).at(-1), [...TOKENS.list])
  })

  caseTest(sdk, 'SET-TOK-DT-02', 'refused', 'a refused list write shows the failure line and no ✓ Saved', async (t) => {
    const { w, v } = await open(t, sdk)
    w.refuseNext()
    await v.press(v.switchNamed(WORD.enabled + WORD.separator + labelOf('fbtest-nav'), row(v, 'fbtest-nav')))
    assert.ok(v.alerts(card(v)).includes(WORD.saveFailed), JSON.stringify(v.alerts()))
    assert.equal(v.saved(card(v)), false)
  })

  for (const [item, label, expected] of [
    ['toggle', WORD.enabled, (key) => changed(key, (i) => ({ ...i, enabled: false }))],
    ['remove', WORD.del, (key) => TOKENS.list.filter((i) => i.key !== key)],
  ]) {
    caseTest(sdk, 'SET-TOK-UC-01', '⋯ ' + label, `⋯ lists ${WORD.enabled} and ${WORD.del}; ${label} → one list write`, async (t) => {
      const { w, v } = await open(t, sdk)
      const key = 'fbtest-spare'
      await v.press(v.button(WORD.menu, row(v, key)))
      const items = v.find((n) => n.props.role === WORLD.role.menuitem)
      assert.deepEqual(items.map((n) => v.text(n)), [WORD.enabled, WORD.del])
      await v.press(items.find((n) => n.props[WORLD.menuItem] === item))
      assert.deepEqual(listWrites(w), [expected(key)])
    })
  }

  caseTest(sdk, 'SET-TOK-ST-03', 'Delete unused', 'Delete unused asks first: Cancel writes nothing; Delete writes the list once without the never-paired tokens, the paired ones in order', async (t) => {
    const { w, v } = await open(t, sdk)
    const dialog = () => v.find((n) => n.props.role === WORLD.role.dialog)
    await v.press(v.button(WORD.deleteUnused))
    assert.equal(dialog().length, 1)
    await v.press(v.buttons(WORD.cancel, dialog()[0])[0])
    assert.deepEqual([dialog().length, w.writes().length], [0, 0])
    await v.press(v.button(WORD.deleteUnused))
    await v.press(v.one(v.byAttr(PAGE.attr.deleteUnused), 'Delete'))
    assert.deepEqual(listWrites(w), [TOKENS.list.filter((i) => !TOKENS.groups.unused.includes(i.key))])
  })
}
