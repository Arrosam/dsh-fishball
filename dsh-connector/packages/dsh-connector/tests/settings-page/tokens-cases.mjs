/**
 * Access tokens (README.md "Access tokens"). Techniques: EP over the pair state (the three groups, with counts),
 * a decision table of the filter, EP / BVA of the search needle, BVA of a group's length (4 shown, then
 * "Show {n} more"), state transitions of New token (closed → named → created and shown once in the reveal panel →
 * copied → the toolbar's Done; a refused create; the panel's tunnel rows are in reveal-cases.mjs) and of Delete unused (asked → kept / deleted), and the immediate saves of the enabled switch and
 * the ⋯ menu (one list write each, ✓ Saved, the failure line on a refusal).
 * The pencil (the owner, 2026-12-10, with the lead's refinements: the pencil stays, disabled, while its editor is
 * open; unchanged compares the trimmed input with the trimmed label; "在 access token 页里提供一个笔按钮，用于让用户修改 label"): EP of the rows that
 * carry one (every group; en and zh names; read-only page), a decision table of Save (the typed label: changed,
 * padded, inner spaces, one character, unchanged, unchanged padded, empty, whitespace only × Save button or Enter),
 * state transitions of the inline editor (closed → editing → cancelled / escaped / saved; a refused write keeps it
 * open), and a decision table of what a rename keeps (displayName, sidebar, enabled, the pair: no revocation).
 * LIMIT: the world has no focus, so "the input is focused" is not checked.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { TOKENS, groupIds, groupRows, listWrites, unusedTokens, withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'

const G = PAGE.group
const open = (t, sdk, { list = TOKENS.list, pairs = TOKENS.pairs, ...options } = {}) => openPlugin(t, sdk, { connector: withTokens(list), pairs, ...options })
const card = (v) => v.card(PAGE.card.tokens)
const row = (v, key) => v.one(v.byAttr(PAGE.attr.row, key), 'row ' + key)
const labelOf = (key) => TOKENS.list.find((i) => i.key === key).label
/** The list without the item of `key`, or with it changed. */
const changed = (key, change, list = TOKENS.list) => list.map((i) => (i.key === key ? change({ ...i }) : { ...i }))

/** Rename fixtures (not product values): a new label and the key DOM gives Escape. */
const RENAME = Object.freeze({ to: 'Studio', inner: 'Studio  B', one: 'S', escape: 'Escape', zh: 'zh' })
/** The token whose pencil the rename cases press: paired (offline), hidden from the sidebar and with a Display name. */
const RENAMED_KEY = 'fbtest-laptop'
const RENAME_LIST = Object.freeze(changed(RENAMED_KEY, (i) => ({ ...i, sidebar: false, displayName: 'Desk' })))
const shownOnly = (v, nodes) => nodes.filter((n) => v.shown(n))
const pencils = (v, key) => shownOnly(v, v.byAttr(PAGE.attr.rename, key))
const pencil = (v, key) => v.one(pencils(v, key), 'pencil ' + key)
const editors = (v) => shownOnly(v, v.byAttr(PAGE.attr.labelEditor))
const editor = (v) => v.one(editors(v), 'label editor')
const labelField = (v) => v.field(WORD.tokenName, editor(v))
async function openEditor(v, key) {
  await v.press(pencil(v, key))
  return editor(v)
}
/** Escape in the editor (a React keyboard event): the input's key handler, else the form's; `isComposing`: an IME is composing. */
async function escape(w, v, isComposing = false) {
  const target = [labelField(v), editor(v)].find((n) => typeof n.props.onKeyDown === 'function')
  assert.ok(target, 'the label editor handles no key')
  target.props.onKeyDown({ key: RENAME.escape, nativeEvent: { key: RENAME.escape, isComposing }, preventDefault() {}, stopPropagation() {} })
  await w.settle()
}
const closed = (w, v) => w.until(() => editors(v).length === 0)
/** Presses the editor's Save as a browser would: its click handler, or (a submit button) the form's submit. */
async function pressSave(v) {
  const save = v.button(WORD.save, editor(v))
  if (typeof save.props.onClick === 'function') return v.press(save)
  assert.equal(save.props.type, 'submit', 'Save neither handles a click nor submits the form')
  assert.notEqual(save.props.disabled, true, 'pressed a disabled Save')
  return v.submit(editor(v))
}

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

  // The token-first reveal panel (the lead's brief P1, P2, 2026-12-11): the toolbar's one button is New token, then
  // Done once created; the panel (data-dsh-connector-reveal = the entry key) holds the value in its own element.
  caseTest(sdk, 'SET-TOK-ST-01', 'New token', 'New token → Create disabled while the name is empty or blank → named → Create POSTs {label} → the value once in the reveal panel with Copy, the toolbar button reads Done → Copy → Done: the value is gone, never written to settings, and the new row is under Never paired', async (t) => {
    const { w, v } = await open(t, sdk)
    const toggle = () => v.one(v.byAttr(PAGE.attr.panelToggle).filter((n) => v.shown(n)), 'the toolbar panel button')
    assert.equal(v.text(toggle()).trim(), WORD.newToken)
    await v.press(toggle())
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
    const reveal = () => v.byAttr(PAGE.attr.reveal, WORLD.createdKey(1)).filter((n) => v.shown(n))
    assert.ok(await w.until(() => reveal().length === 1), 'the value is not shown')
    assert.equal(v.text(v.one(v.byAttr(PAGE.attr.revealValue, undefined, reveal()[0]), 'value')).trim(), value)
    assert.ok(v.text(reveal()[0]).includes(WORD.shownOnce))
    assert.equal(v.text(toggle()).trim(), WORD.done)
    await v.press(v.button(WORD.copy, reveal()[0]))
    assert.deepEqual(w.clipboard, [value])
    assert.ok(v.text(reveal()[0]).includes(WORD.copied))
    await v.press(toggle())
    assert.deepEqual(reveal(), [])
    assert.ok(!JSON.stringify(v.tree()).includes(value), 'the value is still in the page after Done')
    assert.ok(!JSON.stringify([w.mutations, w.tokens()]).includes(value), 'the value reached the settings')
    assert.ok(await w.until(() => groupRows(v, G.unused).includes(WORLD.createdKey(1))), 'the new token is not under Never paired')
  })

  caseTest(sdk, 'SET-TOK-ST-02', 'New token refused', 'a refused create → "No token was created (<code>)", no value, nothing added', async (t) => {
    const { w, v } = await open(t, sdk)
    w.answers[WORLD.route.create] = () => ({ ok: false, code: 'operation-failed' })
    await v.press(v.one(v.byAttr(PAGE.attr.panelToggle), 'the toolbar panel button'))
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
  // ---- the pencil (the owner, 2026-12-10) ----

  for (const [lang, name] of [[WORLD.lang, WORD.rename], [RENAME.zh, WORD.renameZh]]) {
    caseTest(sdk, 'SET-TOK-EP-03', 'pencil ' + lang, `every row (Connected, Offline, Never paired) has one pencil, keyed by its entry key, named "${name('<label>')}", enabled; no editor is open`, async (t) => {
      const { v } = await open(t, sdk, { lang })
      for (const { key, label } of TOKENS.list) {
        const button = pencil(v, key)
        assert.equal(button.tag, 'button')
        assert.equal(button.props['aria-label'], name(label))
        assert.notEqual(button.props.disabled, true, key + ': the pencil is disabled')
        assert.ok(v.find((n) => n === button, row(v, key)).length === 1, key + ': the pencil is not in its row')
      }
      assert.deepEqual(editors(v), [])
    })
  }

  caseTest(sdk, 'SET-TOK-EP-04', 'read-only', 'the settings read-only (the page disabled): every pencil is disabled', async (t) => {
    const { w, v } = await open(t, sdk)
    await w.setWritable(false)
    for (const { key } of TOKENS.list) assert.equal(pencil(v, key).props.disabled, true, key)
  })

  // Decision table of Save: what the field holds × Save button or Enter → one write of only the label (trimmed), or
  // none (the editor closes when unchanged; Save is disabled when blank). The token also carries sidebar false and a
  // displayName, so a write that dropped or reset either is seen.
  const current = labelOf(RENAMED_KEY)
  for (const [rule, typed, written] of [
    [1, RENAME.to, RENAME.to],
    [2, '  ' + RENAME.to + '  ', RENAME.to],
    [3, '\t' + RENAME.inner + ' ', RENAME.inner],
    [4, RENAME.one, RENAME.one],
    [5, current, undefined],
    [6, '  ' + current + '  ', undefined],
    [7, '', null],
    [8, '   ', null],
  ]) {
    for (const via of ['Save', 'Enter']) {
      const what = written === null ? 'Save disabled, nothing written' : written === undefined ? 'nothing written, the editor closes' : 'one write of label ' + JSON.stringify(written) + ' only, the editor closes, ✓ Saved'
      caseTest(sdk, 'SET-TOK-DT-03', `rule ${rule} ${via}`, `${JSON.stringify(typed)} then ${via} → ${what}`, async (t) => {
        const { w, v } = await open(t, sdk, { list: RENAME_LIST })
        await openEditor(v, RENAMED_KEY)
        assert.equal(labelField(v).props.value, current, 'the editor does not start with the label')
        await v.type(labelField(v), typed)
        const save = v.button(WORD.save, editor(v))
        if (written === null) assert.equal(save.props.disabled, true, 'Save is enabled for a blank label')
        if (via === 'Save' && written !== null) await pressSave(v)
        if (via === 'Enter') await v.submit(editor(v))
        if (written === null) {
          assert.deepEqual(w.writes(), [])
          return
        }
        assert.ok(await closed(w, v), 'the editor stayed open')
        assert.deepEqual(listWrites(w), written === undefined ? [] : [changed(RENAMED_KEY, (i) => ({ ...i, label: written }), RENAME_LIST)])
        assert.ok(v.text(row(v, RENAMED_KEY)).includes(written ?? current), 'the row: ' + v.text(row(v, RENAMED_KEY)))
        if (written !== undefined) assert.ok(v.saved(card(v)), 'no ✓ Saved')
      })
    }
  }

  caseTest(sdk, 'SET-TOK-ST-04', 'editor', 'closed → pencil → editing (the label prefilled, the pencil disabled) → Cancel → closed, nothing written → editing → Escape → closed, nothing written, the draft gone → editing → Save → closed: one write, the row and its pencil name the new label → pencil → editing with the new label', async (t) => {
    const { w, v } = await open(t, sdk)
    const key = RENAMED_KEY
    const old = labelOf(key)
    const back = async (how) => {
      assert.ok(await closed(w, v), how + ' left the editor open')
      assert.notEqual(pencil(v, key).props.disabled, true, how + ': the pencil stayed disabled')
      assert.ok(v.text(row(v, key)).includes(old), how + ': the row lost the label')
    }
    await openEditor(v, key)
    assert.equal(labelField(v).props.value, old)
    assert.equal(pencil(v, key).props.disabled, true, 'the pencil is enabled while editing')
    await v.type(labelField(v), RENAME.to)
    await v.press(v.button(WORD.cancel, editor(v)))
    await back('Cancel')
    await openEditor(v, key)
    assert.equal(labelField(v).props.value, old, 'Cancel kept the draft')
    await v.type(labelField(v), RENAME.to)
    await escape(w, v)
    await back('Escape')
    assert.deepEqual(w.writes(), [], 'Cancel or Escape wrote')
    await openEditor(v, key)
    assert.equal(labelField(v).props.value, old, 'Escape kept the draft')
    await v.type(labelField(v), RENAME.to)
    await pressSave(v)
    assert.ok(await closed(w, v), 'Save left the editor open')
    assert.deepEqual(listWrites(w), [changed(key, (i) => ({ ...i, label: RENAME.to }))])
    assert.ok(await w.until(() => v.text(row(v, key)).includes(RENAME.to)), 'the row does not show the new label')
    assert.equal(pencil(v, key).props['aria-label'], WORD.rename(RENAME.to))
    await openEditor(v, key)
    assert.equal(labelField(v).props.value, RENAME.to)
  })

  caseTest(sdk, 'SET-TOK-ST-04', 'IME Escape', 'editing → Escape while an IME composes → still editing with the draft, nothing written; a plain Escape then closes it', async (t) => {
    const { w, v } = await open(t, sdk)
    await openEditor(v, RENAMED_KEY)
    await v.type(labelField(v), RENAME.to)
    await escape(w, v, true)
    assert.equal(labelField(v).props.value, RENAME.to, 'an IME Escape closed the editor or lost the draft')
    await escape(w, v)
    assert.ok(await closed(w, v), 'Escape left the editor open')
    assert.deepEqual(w.writes(), [])
  })

  caseTest(sdk, 'SET-TOK-ST-05', 'refused', 'editing → Save refused → the save-failed line, no ✓ Saved, the editor stays open with the draft, the row keeps the old label → Save again (accepted) → closed with the new label', async (t) => {
    const { w, v } = await open(t, sdk)
    const key = RENAMED_KEY
    w.refuseNext()
    await openEditor(v, key)
    await v.type(labelField(v), RENAME.to)
    await pressSave(v)
    assert.ok(await w.until(() => v.alerts(card(v)).includes(WORD.saveFailed)), 'no failure line: ' + JSON.stringify(v.alerts()))
    assert.equal(v.saved(card(v)), false)
    assert.equal(labelField(v).props.value, RENAME.to, 'the refused write closed the editor or lost the draft')
    assert.equal(w.tokens().find((i) => i.key === key).label, labelOf(key))
    await pressSave(v)
    assert.ok(await closed(w, v), 'the accepted save left the editor open')
    assert.equal(w.tokens().find((i) => i.key === key).label, RENAME.to)
    assert.ok(v.text(row(v, key)).includes(RENAME.to))
  })

  caseTest(sdk, 'SET-TOK-DT-04', 'rename keeps', 'renaming a connected agent\'s label keeps its displayName, sidebar and enabled, the other items, its place under Connected, and the Sidebar drawer\'s Display name; posts nothing (no create, no quick access)', async (t) => {
    const key = 'fbtest-nav'
    const list = changed(key, (i) => ({ ...i, displayName: 'Scout', sidebar: false }))
    const { w, v } = await open(t, sdk, { list })
    await openEditor(v, key)
    await v.type(labelField(v), RENAME.to)
    await pressSave(v)
    assert.deepEqual(listWrites(w), [changed(key, (i) => ({ ...i, label: RENAME.to }), list)])
    assert.deepEqual(w.fetches.filter((f) => f.method === WORLD.post), [], 'a rename posted to a route')
    assert.ok(await w.until(() => groupRows(v, G.connected).includes(key)), 'the renamed agent left Connected')
    await v.selectTab(PAGE.tabs[1])
    await v.press(v.button(WORD.edit, v.one(v.byAttr(PAGE.attr.agent, key), 'agent row')))
    assert.equal(v.field(WORD.displayName, v.one(v.byAttr(PAGE.attr.agent, key), 'agent row')).props.value, 'Scout', 'the Display name changed with the label')
  })

}