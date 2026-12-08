/**
 * The Fishball port on the instance's settings page (README "Settings page", "Fishball port and
 * Exposed URL"; the instance status route's `launch` {requestedPort, port, busy, configuredPort}):
 * - the status card's row [data-fishball-instance-port] shows the effective port: "Automatic" without a
 *   requested port, "Listening on {port}" for the port the ready child uses, and is hidden while a requested port's child is not running (port null);
 * - the old busy-port warning [data-fishball-instance-port-busy] "{p} in use · on {q}" is gone: it never
 *   appears, whatever `busy` says (a busy fixed port now fails the start);
 * - "Restart needed" beside Restart while the child runs (ready) and configuredPort differs from
 *   requestedPort;
 * - the staged Launch form holds Enabled and a "Fishball port" text field (placeholder "Automatic",
 *   invalid text "1–65535", empty = unset), both written by the same Save; its hint shows under it on the
 *   full Plugins page and is hidden in the compact Settings → Fishball section.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | PORT-DT automatic ×2 | DT | ready / stopped, no requested port | Automatic; no busy notice |
 * | PORT-DT listening | DT | ready, requested p, listening on p | Listening on p; no busy notice |
 * | PORT-DT legacy busy | DT | ready, requested p, on q, busy true (an older reader's flag) | Listening on q; the old "p in use · on q" alert never appears |
 * | PORT-DT requested ×2 | DT | stopped / failed, requested p, no port | no row, no notice |
 * | PORT-RESTART-DT ×6 | DT state × (configuredPort vs requestedPort) | ready: null→p / p→null / p→q / p=p; stopped, failed: differ | Restart needed beside Restart ×3 / none ×3 |
 * | PORT-FORM-EP ×2 | EP over the stored value | childPort unset / p | Enabled switch and a "Fishball port" text field, placeholder Automatic, text '' / 'p' |
 * | PORT-FORM-HINT ×2 | EP over the surface | Plugins page / Settings → Fishball section | the hint under the field / the field without it |
 * | PORT-FORM-DT ×3 | BVA + EP (valid) | '1' / '65535' on unset; '' on p | Save writes one [set 1] / [set 65535] / [unset] |
 * | PORT-FORM-BVA ×4 | BVA + EP (invalid) | '0' / '65536' / '8080.5' / 'abc' | "1–65535" under the field; Save writes nothing |
 * | PORT-FORM-ST | ST | Enabled off and port typed, then Save | one write holding both fields |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { wordsOf } from '@dsh-instance/test-helpers/page'
import { STAND_IN } from '@dsh-instance/test-helpers/primitives'
import { findAll, textOf } from '@dsh-instance/test-helpers/react-shim'
import { NO_PORT } from '../support/constants.mjs'
import { HOOK, PORT_FORM, PORT_ROW, SLOT, STATE } from './constants.mjs'
import { restartButton, scriptedInstance, statusOf } from './fakes.mjs'
import { openSettings } from './open.mjs'
import { openInstancePage } from './page.mjs'

const { requested: p, actual: q, other: r } = PORT_ROW
const launch = (requestedPort, port, busy, configuredPort) => ({ requestedPort, port, busy, ...(configuredPort === undefined ? {} : { configuredPort }) })
/** [part, state, launch, the row's words or null (hidden), the busy notice's words, null (absent) or undefined (not claimed)]. */
const ROWS = Object.freeze([
  ['automatic, ready', STATE.ready, launch(null, q, false), PORT_ROW.automatic, null],
  ['automatic, stopped', STATE.stopped, NO_PORT, PORT_ROW.automatic, null],
  ['listening', STATE.ready, launch(p, p, false), PORT_ROW.listening(p), null],
  ['legacy busy flag, ready', STATE.ready, launch(p, q, true), PORT_ROW.listening(q), null],
  ['requested, stopped', STATE.stopped, launch(p, null, false), null, null],
  ['requested, failed', STATE.failed, launch(p, null, false), null, null],
])
/** [part, state, launch, Restart needed shown]. */
const RESTART_NEEDED = Object.freeze([
  ['ready, automatic → p', STATE.ready, launch(null, q, false, p), true],
  ['ready, p → automatic', STATE.ready, launch(p, p, false, null), true],
  ['ready, p → r', STATE.ready, launch(p, p, false, r), true],
  ['ready, p unchanged', STATE.ready, launch(p, p, false, p), false],
  ['stopped, differs', STATE.stopped, launch(null, null, false, p), false],
  ['failed, differs', STATE.failed, launch(p, null, false, r), false],
])

/** The settings page over a status with `state` and `value` as its launch, once that state shows. */
async function settingsWith(t, sdk, state, value) {
  const opened = await openSettings(t, sdk, { world: scriptedInstance({ status: statusOf(state, { busy: false, launch: value }) }) })
  await opened.page.until(() => findAll(opened.tree(), (n) => n.props[HOOK.state] === state).length > 0)
  return opened
}
const isNode = (n) => typeof n !== 'string'
/** A node's own text, without attribute values. */
const said = (n) => textOf(n).trim()

/**
 * The Fishball port field in `tree`, once it shows: its input and its own words (label, input, the
 * text under it), read from its outermost block that holds no other field's label.
 */
async function portField(page, tree) {
  const label = () => findAll(tree(), (n) => n.tag === 'label' && said(n) === PORT_FORM.label)[0]
  await page.until(() => label())
  const labels = (n) => findAll([n], (m) => m.tag === 'label')
  return {
    input: () => findAll(tree(), (n) => n.tag === 'input' && n.props.id === label().props.htmlFor)[0],
    fieldWords: () => said(findAll(tree(), (n) => labels(n).length === 1 && labels(n)[0] === label())[0]),
  }
}

/** The Fishball port field in the compact Settings → Fishball section, which renders the instance's editor slot. */
async function compactField(t, sdk) {
  const page = await openInstancePage(t, { sdk, respond: scriptedInstance().respond })
  const [section] = page.entriesOf(SLOT.settingsSection)
  const [editor] = page.entriesOf(SLOT.fishballEditor)
  const renderSlot = (name, props) => (name === SLOT.fishballEditor ? page.React.createElement(editor.Component, props) : null)
  const tree = await page.mount(SLOT.settingsSection, section, { close() {}, renderSlot })
  return portField(page, tree)
}

/** The staged form's controls on a settings page whose stored childPort is `stored` (undefined: unset). */
async function launchForm(t, sdk, stored) {
  const opened = await openSettings(t, sdk, { config: stored === undefined ? {} : { [PORT_FORM.field]: stored } })
  const { page, tree } = opened
  const save = () => findAll(tree(), (n) => n.props[STAND_IN.save] !== undefined)[0]
  const field = await portField(page, tree)
  const { input } = field
  return {
    ...opened, ...field,
    switches: () => findAll(tree(), (n) => n.props[STAND_IN.primitive] === 'Switch'),
    async type(text) { input().props.onChange({ target: { value: text }, currentTarget: { value: text } }); await page.settle() },
    save: () => page.press(save()),
  }
}
const byPath = (ops) => [...ops].sort((a, b) => a.path.join('.').localeCompare(b.path.join('.')))

eachSdk((sdk) => {
  for (const [part, state, value, words, notice] of ROWS) {
    caseTest(sdk, 'PORT-DT', part, `${state} with launch ${JSON.stringify(value)} → ${words === null ? 'no port row' : '"' + words + '"'}${notice ? ', alert "' + notice + '"' : ''}`, async (t) => {
      const { page, tree } = await settingsWith(t, sdk, state, value)
      const hooked = (name) => findAll(tree(), (n) => n.props[name] !== undefined && n.props[name] !== false)
      const notices = hooked(HOOK.portBusy)
      if (notice === null) assert.deepEqual(notices, [], 'a busy notice: ' + notices.map(wordsOf))
      if (notice) {
        assert.equal(notices.length, 1, 'busy notices: ' + wordsOf(tree()))
        assert.equal(notices[0].props.role, 'alert')
        assert.ok(wordsOf(notices[0]).includes(notice), 'the notice says ' + wordsOf(notices[0]))
      }
      const rows = hooked(HOOK.port)
      if (words === null) return assert.deepEqual(rows, [])
      assert.equal(rows.length, 1)
      assert.ok(wordsOf(rows[0]).includes(PORT_ROW.label), 'the row has no label: ' + wordsOf(rows[0]))
      assert.ok(wordsOf(rows[0]).includes(words), 'the row says ' + wordsOf(rows[0]))
      assert.deepEqual(page.errors, [])
    })
  }

  for (const [part, state, value, shown] of RESTART_NEEDED) {
    caseTest(sdk, 'PORT-RESTART-DT', part, `${state} with launch ${JSON.stringify(value)} → ${shown ? '"' + PORT_ROW.restartNeeded + '" beside Restart' : 'no ' + PORT_ROW.restartNeeded}`, async (t) => {
      const { tree } = await settingsWith(t, sdk, state, value)
      if (!shown) {
        const text = [tree()].flat().map((n) => (isNode(n) ? textOf(n) : n)).join(' ')
        assert.ok(text.includes(PORT_ROW.label), 'the page text was not read: ' + text)
        return assert.ok(!text.includes(PORT_ROW.restartNeeded), 'the page says ' + text)
      }
      const beside = findAll(tree(), (n) => (n.children ?? []).filter(isNode).some((c) => said(c) === PORT_ROW.restartNeeded)
        && (n.children ?? []).filter(isNode).some((c) => restartButton([c]) !== undefined))
      assert.equal(beside.length, 1, 'Restart needed is not beside Restart: ' + wordsOf(tree()))
    })
  }

  for (const [part, stored, text] of [['unset', undefined, ''], ['stored p', p, String(p)]]) {
    caseTest(sdk, 'PORT-FORM-EP', part, `childPort ${part} → the Launch form has Enabled and a "${PORT_FORM.label}" text field, placeholder "${PORT_FORM.placeholder}", text ${JSON.stringify(text)}`, async (t) => {
      const form = await launchForm(t, sdk, stored)
      assert.equal(form.switches().length, 1, 'the Enabled switch')
      assert.equal(form.input().props.type, 'text')
      assert.equal(form.input().props.placeholder, PORT_FORM.placeholder)
      assert.equal(form.input().props.value, text)
      assert.deepEqual(form.page.writes, [])
    })
  }

  for (const [part, open, shown] of [['Plugins page', (t) => launchForm(t, sdk), true], ['Settings section', (t) => compactField(t, sdk), false]]) {
    caseTest(sdk, 'PORT-FORM-HINT', part, `the ${part} → the Fishball port field ${shown ? 'with' : 'without'} its hint`, async (t) => {
      const words = (await open(t)).fieldWords()
      assert.equal(words.includes(PORT_FORM.hint), shown, 'the field says ' + words)
    })
  }

  for (const [part, stored, typed, op] of [
    ['min', undefined, String(PORT_FORM.min), PORT_FORM.set(PORT_FORM.field, PORT_FORM.min)],
    ['max', undefined, String(PORT_FORM.max), PORT_FORM.set(PORT_FORM.field, PORT_FORM.max)],
    ['empty clears', p, '', PORT_FORM.unset(PORT_FORM.field)],
  ]) {
    caseTest(sdk, 'PORT-FORM-DT', part, `typed ${JSON.stringify(typed)} then Save → one write ${JSON.stringify([op])}`, async (t) => {
      const form = await launchForm(t, sdk, stored)
      await form.type(typed)
      await form.save()
      assert.deepEqual(form.page.writes, [[op]])
    })
  }

  for (const typed of [String(PORT_FORM.min - 1), String(PORT_FORM.max + 1), '8080.5', 'abc']) {
    caseTest(sdk, 'PORT-FORM-BVA', typed, `typed ${JSON.stringify(typed)} → "${PORT_FORM.invalid}" under the field; Save writes nothing`, async (t) => {
      const form = await launchForm(t, sdk)
      await form.type(typed)
      assert.ok(form.fieldWords().includes(PORT_FORM.invalid), 'the field says ' + form.fieldWords())
      await form.save()
      assert.deepEqual(form.page.writes, [])
    })
  }

  caseTest(sdk, 'PORT-FORM-ST', 'one Save', 'Enabled switched off and a port typed, then Save → one write holding both fields', async (t) => {
    const form = await launchForm(t, sdk)
    const [enabled] = form.switches()
    enabled.props.onChange(false)
    await form.page.settle()
    await form.type(String(r))
    await form.save()
    assert.equal(form.page.writes.length, 1, 'writes ' + JSON.stringify(form.page.writes))
    assert.deepEqual(byPath(form.page.writes[0]), byPath([PORT_FORM.set(PORT_FORM.enabled, false), PORT_FORM.set(PORT_FORM.field, r)]))
  })
})
