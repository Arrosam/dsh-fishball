/**
 * dsh-test-support ./primitives (and ./react-shim's fake primitives): the primitives module of a
 * scripted page. DSH's form logic comes from a synthetic frontend assets folder (no DSH is installed
 * for this package's run): its index-<hash>.js holds a minified-like export map
 * {SettingsFormModel:A,settingsTextField:B}, a class A whose bind makes its store with one factory
 * call, and a function B.
 * Techniques: EP for an assets folder (a valid bundle, no index-*.js, an export missing, a bind
 * without one store call) and ST for its cache (first read → cached → same answer though the file is
 * gone); DT for primitivesFor's options (modal on / off × extra given / not) over export kinds
 * (form logic, stand-in, Icon*, logos, unknown); DT for fakePrimitives vs markedPrimitives × export
 * (Button, any other).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { DESIGN, primitivesFor, realFormLogic } from 'dsh-test-support/primitives'
import { SHIM, createReactShim, fakePrimitives, markedPrimitives } from 'dsh-test-support/react-shim'
import { TempDirsHelper } from 'dsh-test-support/temp-dirs'

const T = Object.freeze({
  prefix: 'tstest-primitives-',
  bundle: 'index-Tst0123.js', notBundle: 'vendor-Tst0123.js',
  model: 'SettingsFormModel', field: 'settingsTextField',
  initial: Object.freeze({ tstest: 1 }), next: Object.freeze({ tstest: 2 }),
  text: 'tstest text',
  root: 'root',
  unknown: 'TstUnknownWidget', icon: 'IconTstGear',
  stand: 'StateDot',
})

/** Bundle text pieces: the export map, the model class, the field function, and a broken bind. */
const PIECES = Object.freeze({
  map: `var Q={${T.model}:A,${T.field}:B};`,
  mapWithoutField: `var Q={${T.model}:A,other:B};`,
  model: 'var A=class{bind(e){const t=S(e());this.store=t;return t}snapshot(){return this.store.getSnapshot()}};',
  modelWithoutStore: 'var A=class{bind(e){const t=e();return t}};',
  field: 'function B(x){return{text:String(x),blank:String(x).trim()===""}}',
  store: 'var S=(v)=>v;',
})

const dirs = new TempDirsHelper()
after(() => dirs.removeAll())
const base = dirs.make(T.prefix)
/** A fresh assets folder holding `file` with `pieces` joined. */
function assets(name, file, ...pieces) {
  const dir = path.join(base, name)
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, file), pieces.join('\n'))
  return dir
}
const VALID = assets('valid', T.bundle, PIECES.store, PIECES.model, PIECES.field, PIECES.map)

// ------------------------------------------------------------------------------- realFormLogic

test('TS-PRIM-EP-01 realFormLogic answers the bundle\'s SettingsFormModel (its store a snapshot store) and settingsTextField', () => {
  const { SettingsFormModel, settingsTextField } = realFormLogic(VALID)
  const model = new SettingsFormModel()
  const store = model.bind(() => T.initial)
  assert.deepEqual(model.snapshot(), T.initial)
  let heard = 0
  store.subscribe(() => { heard += 1 })
  store.set(T.next)
  assert.deepEqual(store.getSnapshot(), T.next, 'the store factory is a snapshot store')
  assert.ok(heard > 0, 'its subscribers hear a set')
  assert.deepEqual(settingsTextField(T.text), { text: T.text, blank: false })
})

const BAD_ROWS = Object.freeze([
  { row: 1, dir: () => assets('no-bundle', T.notBundle, PIECES.store, PIECES.model, PIECES.field, PIECES.map), why: 'no index-*.js' },
  { row: 2, dir: () => assets('no-field', T.bundle, PIECES.store, PIECES.model, PIECES.field, PIECES.mapWithoutField), error: new RegExp(T.field), why: 'an export name missing' },
  { row: 3, dir: () => assets('no-store', T.bundle, PIECES.store, PIECES.modelWithoutStore, PIECES.field, PIECES.map), why: 'a bind without one store factory call' },
])
test('TS-PRIM-EP-02 realFormLogic throws for a folder without a bundle, a missing export and a bind without one store call', () => {
  for (const r of BAD_ROWS) assert.throws(() => realFormLogic(r.dir()), r.error ?? Error, `row ${r.row}: ${r.why}`)
})

test('TS-PRIM-ST-01 realFormLogic is cached per folder: the same answer again, even once the bundle is gone', () => {
  const dir = assets('cached', T.bundle, PIECES.store, PIECES.model, PIECES.field, PIECES.map)
  const first = realFormLogic(dir)
  fs.rmSync(path.join(dir, T.bundle))
  assert.equal(realFormLogic(dir), first)
  assert.notEqual(realFormLogic(VALID), first, 'another folder, another answer')
})

// ------------------------------------------------------------------------------- primitivesFor

/** The host node `Component` renders with `props` (one root, rendered through a fresh shim). */
function rendered(React, shim, Component, props) {
  shim.mount(T.root, () => React.createElement(Component, props))
  return shim.treeOf(T.root)[0] ?? null
}

const MODAL_ROWS = Object.freeze([
  { row: 1, modal: true, role: DESIGN.dialogRole, generic: false, why: 'modal: the faithful Modal' },
  { row: 2, modal: false, role: undefined, generic: true, why: 'no modal: Modal is generic' },
])
test('TS-PRIM-DT-01 primitivesFor has a faithful Modal only with modal: true; extra components win over stand-ins', () => {
  for (const r of MODAL_ROWS) {
    const shim = createReactShim()
    const P = primitivesFor(shim.React, { assets: VALID, modal: r.modal })
    const node = rendered(shim.React, shim, P.Modal, { open: true, title: T.text })
    assert.equal(node.props.role, r.role, `row ${r.row}: ${r.why}`)
    if (r.generic) assert.deepEqual([node.tag, node.props[SHIM.primitive]], ['div', 'Modal'], `row ${r.row}: ${r.why}`)
  }
  const { React } = createReactShim()
  const Mine = () => null
  const P = primitivesFor(React, { assets: VALID, modal: true, extra: { Modal: Mine, [T.stand]: Mine, Button: Mine } })
  assert.deepEqual([P.Modal, P[T.stand], P.Button], [Mine, Mine, Mine])
})

const KIND_ROWS = Object.freeze([
  { row: 1, name: T.icon, tag: 'svg', why: 'an Icon* export' },
  ...DESIGN.logos.map((name, i) => ({ row: 2 + i, name, tag: 'svg', why: 'a logo' })),
  { row: 2 + DESIGN.logos.length, name: T.unknown, tag: 'div', why: 'an unknown export: generic' },
])
test('TS-PRIM-EP-03 primitivesFor draws Icon* and the logos as aria-hidden svg, every unknown export a generic data-primitive div; its form logic is the bundle\'s', () => {
  const shim = createReactShim()
  const P = primitivesFor(shim.React, { assets: VALID })
  for (const r of KIND_ROWS) {
    const node = rendered(shim.React, shim, P[r.name], {})
    assert.equal(node.tag, r.tag, `row ${r.row}: ${r.why}`)
    assert.equal(node.props[SHIM.primitive], r.name, `row ${r.row}: ${r.why}`)
    if (r.tag === 'svg') assert.equal(node.props['aria-hidden'], DESIGN.hidden, `row ${r.row}: ${r.why}`)
  }
  const logic = realFormLogic(VALID)
  assert.deepEqual([P[T.model], P[T.field]], [logic[T.model], logic[T.field]])
})

// ------------------------------------------------------------------------------- fake primitives

const FAKE_ROWS = Object.freeze([
  { row: 1, make: fakePrimitives, name: 'Button', tag: 'button', type: 'button', marked: undefined, why: 'fake Button: typed, unmarked' },
  { row: 2, make: markedPrimitives, name: 'Button', tag: 'button', type: undefined, marked: 'Button', why: 'marked Button: marked, untyped' },
  { row: 3, make: fakePrimitives, name: T.unknown, tag: 'div', type: undefined, marked: T.unknown, why: 'fake, any other export: generic' },
  { row: 4, make: markedPrimitives, name: T.unknown, tag: 'div', type: undefined, marked: T.unknown, why: 'marked, any other export: generic' },
])
test('TS-PRIM-DT-02 fakePrimitives\' Button is a <button type="button"> without data-primitive; markedPrimitives\' carries data-primitive without type', () => {
  for (const r of FAKE_ROWS) {
    const shim = createReactShim()
    const node = rendered(shim.React, shim, r.make(shim.React)[r.name], {})
    assert.deepEqual([node.tag, node.props.type, node.props[SHIM.primitive]], [r.tag, r.type, r.marked], `row ${r.row}: ${r.why}`)
  }
})
