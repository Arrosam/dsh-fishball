/**
 * MA-RULE rows: appearanceSettings(forms, namespace) of src/main-appearance.js in Node, the one waiting rule the page and
 * the sidebar brand share (the lead, 2026-12-23): `snapshot()` the form's, `waiting()` whether the settings may still
 * answer, `subscribe(fn)` to the form and the read behind it. It waits only while the form is 'loading' and the read
 * holds neither a view nor an error, and never again once it stopped.
 * Techniques: DT (form status × read), EP (faces without an answer), ST (stops for good; listeners).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { appearanceSettings } from '../../src/main-appearance.js'
import { settingsRead, store } from '../support/appearance-page.mjs'
import { NS } from './constants.mjs'
import { FACES, SETTINGS } from './waiting.mjs'

const VIEW = Object.freeze({ namespaces: [] })
/** The page's other forms: none is asked for. */
const NATIVE = Object.freeze({ get: () => undefined })
const settingsOf = (face) => appearanceSettings(face.forms(NATIVE), NS)

export function registerSettingsRuleCases() {
  const READS = [
    ['running', { status: 'loading', view: undefined, error: null }, true],
    ['failed', { status: 'idle', view: undefined, error: 'fbtest: refused' }, false],
    ['failed without words', { status: 'idle', view: undefined, error: '' }, false],
    ['answered', { status: 'ready', view: VIEW, error: null }, false],
    ['answered, a refresh failed', { status: 'ready', view: VIEW, error: 'fbtest: refused' }, false],
  ]
  for (const status of ['loading', 'ready', 'unavailable']) {
    for (const [read, held, open] of READS) {
      const expected = status === 'loading' && open
      caseTest('MA-RULE-DT-01', [status, read].join(', '), 'the form ' + status + ', the read ' + read + ' → waiting ' + expected, () => {
        const form = store({ status })
        const settings = appearanceSettings({ get: (id) => (id === NS ? form : undefined), describe: () => store(held) }, NS)
        assert.equal(settings.waiting(), expected)
        assert.equal(settings.snapshot(), form.getSnapshot(), 'the form\'s snapshot')
      })
    }
  }
  for (const [label, make] of [...FACES, ['no configForms', () => ({ forms: () => undefined })]]) {
    caseTest('MA-RULE-EP-01', label, label + ' → never waits, holds no value, and can be followed and left', () => {
      const settings = settingsOf(make())
      assert.equal(settings.waiting(), false)
      assert.equal(settings.snapshot()?.value, undefined)
      settings.subscribe(() => {})()
    })
  }
  for (const [label, end] of [['answered', (read) => read.answer(SETTINGS)], ['failed', (read) => read.fail()]]) {
    caseTest('MA-RULE-ST-01', label, label + ', then loading again: it waited, stopped, and never waits again', () => {
      const read = settingsRead()
      const settings = settingsOf(read)
      assert.equal(settings.waiting(), true, 'before')
      end(read)
      assert.equal(settings.waiting(), false, label)
      read.reload()
      assert.equal(settings.waiting(), false, 'loading again')
    })
  }
  caseTest('MA-RULE-ST-02', 'listeners', 'subscribe hears the form and the read; unsubscribing leaves no listener and does not silence another subscriber', () => {
    const read = settingsRead()
    const settings = settingsOf(read)
    const own = read.mirror.listeners
    const heard = { left: 0, kept: 0 }
    const leave = settings.subscribe(() => { heard.left += 1 })
    const leaveKept = settings.subscribe(() => { heard.kept += 1 })
    read.fail()
    assert.ok(heard.left > 0, 'the read was not heard')
    const before = heard.left
    read.form.set({ ...read.form.getSnapshot() })
    assert.ok(heard.left > before, 'the form was not heard')
    leave()
    const { left, kept } = heard
    read.answer(SETTINGS)
    assert.equal(heard.left, left, 'heard after leaving')
    assert.ok(heard.kept > kept, 'the other subscriber was silenced')
    leaveKept()
    assert.deepEqual([read.form.listeners, read.mirror.listeners], [0, own], 'listeners left')
  })
}
