/**
 * MA-RULE rows: appearanceUsesDrawing(settings) and appearanceSettings(forms, namespace, drawing) of src/main-appearance.js in Node, the one waiting rule the page and
 * the sidebar brand share (the lead, 2026-12-23): `snapshot()` the form's, `waiting()` whether the settings may still
 * answer, `subscribe(fn)` to the form and the read behind it. It waits only while the form is 'loading' and the read
 * holds neither a view nor an error, then, when the look depends on main's drawing, until the strip was heard or
 * STRIP_WAIT_MS passed; and never again once it stopped.
 * Techniques: DT (form status × read; settings × the strip heard), EP (faces without an answer), BVA (the end of the wait),
 * ST (stops for good; listeners; handed over). The wait's time is node:test's mock timers.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { appearanceSettings, appearanceUsesDrawing } from '../../src/main-appearance.js'
import { settingsRead, store } from '../support/appearance-page.mjs'
import { DRAWING, FIELD, NS, STRIP_WAIT_MS, stored } from './constants.mjs'
import { FACES, SETTINGS } from './waiting.mjs'

const VIEW = Object.freeze({ namespaces: [] })
/** The page's other forms: none is asked for. */
const NATIVE = Object.freeze({ get: () => undefined })
/** Main's drawing as the rule hears of it: `heard()` whether the strip has spoken (or never will), `hear()` it does now. */
function drawingOf(heard) {
  const told = store(heard)
  return { heard: told.getSnapshot, subscribe: told.subscribe, hear: () => told.set(true), get listeners() { return told.listeners } }
}
const settingsOf = (face, drawing = drawingOf(true)) => appearanceSettings(face.forms(NATIVE), NS, drawing)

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
        const settings = appearanceSettings({ get: (id) => (id === NS ? form : undefined), describe: () => store(held) }, NS, drawingOf(true))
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

  // ================================================================ the drawing: which settings depend on it, and the wait for it
  const USES = [
    ['undefined', undefined, true], ['null', null, true], ['nothing saved', {}, true], ['the legacy setting only', { brandStyle: 'deepseek' }, true],
    ['the drawing in leaf', stored(DRAWING, 'leaf'), true], ['the drawing in a custom colour', stored(DRAWING, '#0AF'), true],
    ['only an icon', { [FIELD]: { icon: 'rocket' } }, true], ['only a colour', { [FIELD]: { color: 'blue' } }, true],
    ['an invalid icon', stored('Rocket', 'blue'), true], ['an invalid colour', stored('rocket', '#0aff'), true], ['both invalid', stored('whale', 'bogus'), true],
    ['appearance null', { [FIELD]: null }, true],
    ['a preset', stored('rocket', 'violet'), false], ['the default, saved', stored('fishball', 'magenta'), false], ['a preset in a custom colour', stored('chat', '#0AF'), false],
    ['a preset over the legacy setting', stored('book', 'coral', { brandStyle: 'deepseek' }), false],
  ]
  for (const [label, settings, expected] of USES) {
    caseTest('MA-RULE-DT-02', label, 'appearanceUsesDrawing(' + JSON.stringify(settings) + ') → ' + expected, () => assert.equal(appearanceUsesDrawing(settings), expected))
    caseTest('MA-RULE-DT-03', label, 'the form ready with ' + JSON.stringify(settings) + ': the strip silent → waiting ' + expected + '; the strip heard → never waiting', (c) => {
      c.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
      for (const [heard, waits] of [[false, expected], [true, false]]) {
        const rule = appearanceSettings({ get: () => store({ status: 'ready', value: settings }), describe: () => store({ status: 'ready', view: VIEW, error: null }) }, NS, drawingOf(heard))
        const leave = rule.subscribe(() => {})
        assert.equal(rule.waiting(), waits, 'heard ' + heard)
        leave()
      }
    })
  }
  /** A followed rule on a silent strip whose settings just answered with nothing saved; `told` counts the notifications. */
  function followed(c) {
    c.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const [read, drawing, told] = [settingsRead(), drawingOf(false), { count: 0 }]
    const rule = settingsOf(read, drawing)
    const leave = rule.subscribe(() => { told.count += 1 })
    assert.equal(rule.waiting(), true, 'the settings are unanswered')
    c.mock.timers.tick(2 * STRIP_WAIT_MS)
    assert.equal(rule.waiting(), true, 'the time alone answered for the settings')
    read.answer({})
    assert.equal(rule.waiting(), true, 'the strip is silent')
    told.count = 0
    return { read, drawing, told, rule, leave }
  }
  caseTest('MA-RULE-ST-03', 'heard', 'nothing saved, then the strip speaks: the wait ends at once, the subscriber hears of it, and it never waits again', (c) => {
    const { read, drawing, told, rule } = followed(c)
    drawing.hear()
    assert.deepEqual([rule.waiting(), told.count > 0], [false, true])
    read.reload()
    read.answer(stored(DRAWING, 'leaf'))
    assert.equal(rule.waiting(), false, 'settings saved later')
  })
  caseTest('MA-RULE-BVA-01', 'silent', 'nothing saved and a silent strip: waiting at ' + (STRIP_WAIT_MS - 1) + ' ms, not at ' + STRIP_WAIT_MS + ' ms, and the subscriber is told then', (c) => {
    const { told, rule } = followed(c)
    c.mock.timers.tick(STRIP_WAIT_MS - 1)
    assert.deepEqual([rule.waiting(), told.count], [true, 0], 'just before')
    c.mock.timers.tick(1)
    assert.deepEqual([rule.waiting(), told.count > 0], [false, true], 'the end')
  })
  caseTest('MA-RULE-ST-05', 'handed over', 'the only subscriber leaves half way through the wait and another follows at once (a mark mounted again): the wait still ends at ' + STRIP_WAIT_MS + ' ms', (c) => {
    const { rule, leave } = followed(c)
    const later = { count: 0 }
    c.mock.timers.tick(STRIP_WAIT_MS / 2)
    leave()
    rule.subscribe(() => { later.count += 1 })
    c.mock.timers.tick(STRIP_WAIT_MS / 2 - 1)
    assert.deepEqual([rule.waiting(), later.count], [true, 0], 'just before')
    c.mock.timers.tick(1)
    assert.deepEqual([rule.waiting(), later.count > 0], [false, true], 'the end')
  })
  caseTest('MA-RULE-ST-04', 'left', 'left while the strip is waited for: no listener on the form, the read or the drawing, and the time tells it nothing', (c) => {
    const { read, drawing, told, leave } = followed(c)
    leave()
    assert.deepEqual([read.form.listeners, read.mirror.listeners, drawing.listeners], [0, 1, 0], 'listeners left')
    c.mock.timers.tick(2 * STRIP_WAIT_MS)
    assert.equal(told.count, 0, 'told after leaving')
  })
}
