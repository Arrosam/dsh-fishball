/**
 * dsh-test-support ./primitives (and ./react-shim's fake primitives): the primitives module of a
 * scripted page. DSH's form logic comes from a synthetic primitives client (no DSH is installed for
 * this package's run): a client.js in DSH 0.3's published shape, i.e. window.__ModuleLoader__.load
 * calls whose factories take `require`. Its entry (no chunk) requires one inline chunk
 * ('./<chunk>') and @deepseek-ai/dsh-client-store; it exports SettingsFormModel (whose bind makes its
 * store with createSnapshotStore), settingsTextField (from the chunk) and an Icon* component, and
 * defines the private parseGfmWithMath.
 * Techniques: EP for a client folder (a valid client, no client.js, an export missing, no private
 * parser, a require of an unknown module) and ST for its cache (first read → cached → same answer
 * though the file is gone); DT for primitivesFor's options (modal on / off × extra given / not) over
 * export kinds (form logic, stand-in, Icon*, logos, unknown); DT for fakePrimitives vs
 * markedPrimitives × export (Button, any other).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { DESIGN, FRONTEND, clientLogic, primitivesFor, realFormLogic } from 'dsh-test-support/primitives'
import { SHIM, createReactShim, fakePrimitives, markedPrimitives } from 'dsh-test-support/react-shim'
import { TempDirsHelper } from 'dsh-test-support/temp-dirs'

const T = Object.freeze({
  prefix: 'tstest-primitives-',
  client: FRONTEND.entry, notClient: 'vendor.js',
  model: 'SettingsFormModel', field: 'settingsTextField',
  initial: Object.freeze({ tstest: 1 }), next: Object.freeze({ tstest: 2 }),
  text: 'tstest text',
  markdown: 'tstest *markdown*',
  iconProps: Object.freeze({ viewBox: '0 0 16 16', tstest: 'icon' }),
  root: 'root',
  unknown: 'TstUnknownWidget', icon: 'IconTstGear',
  stand: 'StateDot',
})

/** One `__ModuleLoader__.load` call: a CommonJS-shaped factory over `body`, as DSH's build emits it. */
const load = (chunk, body) => 'window.__ModuleLoader__.load({id:\'tstest\',' + (chunk ? 'chunk:\'' + chunk + '\',' : '') +
  'factory:require=>{var module={exports:{}};var exports=module.exports;' + body + ';return module.exports}})'
/** Client text pieces: the chunk, the entry's parts, and the broken variants. */
const PIECES = Object.freeze({
  chunk: load('client.part.js', 'exports.' + T.field + '=function B(x){return{text:String(x),blank:String(x).trim()===""}}'),
  entry: (...parts) => load(undefined, parts.join(';')),
  part: 'var part=require(\'./client.part.js\')',
  store: 'var store=require(\'@deepseek-ai/dsh-client-store\')',
  model: 'exports.' + T.model + '=class{bind(e){const t=(0,store.createSnapshotStore)(e());this.store=t;return t}snapshot(){return this.store.getSnapshot()}}',
  field: 'exports.' + T.field + '=part.' + T.field,
  icon: 'exports.' + T.icon + '=()=>({props:' + JSON.stringify(T.iconProps) + '})',
  parser: 'function parseGfmWithMath(text){return{parsed:text}}',
  unknownRequire: 'require(\'tstest-unknown-module\')',
})
const WHOLE = [PIECES.part, PIECES.store, PIECES.model, PIECES.field, PIECES.icon, PIECES.parser]

const dirs = new TempDirsHelper()
after(() => dirs.removeAll())
const base = dirs.make(T.prefix)
/** A fresh client folder holding `file`: the chunk and an entry made of `parts`. */
function client(name, file, parts) {
  const dir = path.join(base, name)
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, file), [PIECES.chunk, PIECES.entry(...parts)].join('\n'))
  return dir
}
const VALID = client('valid', T.client, WHOLE)
const without = (piece) => WHOLE.filter((p) => p !== piece)

// ------------------------------------------------------------------------------- realFormLogic

test('TS-PRIM-EP-01 realFormLogic answers the client\'s SettingsFormModel (its store a snapshot store), settingsTextField from its chunk, its private parser and its icon props', () => {
  const { SettingsFormModel, settingsTextField, parse, icon } = realFormLogic(VALID)
  const model = new SettingsFormModel()
  const store = model.bind(() => T.initial)
  assert.deepEqual(model.snapshot(), T.initial)
  let heard = 0
  store.subscribe(() => { heard += 1 })
  store.set(T.next)
  assert.deepEqual(store.getSnapshot(), T.next, 'the store factory is a snapshot store')
  assert.ok(heard > 0, 'its subscribers hear a set')
  assert.deepEqual(settingsTextField(T.text), { text: T.text, blank: false })
  assert.deepEqual(parse(T.markdown), { parsed: T.markdown }, 'parse is the client\'s own parseGfmWithMath')
  assert.deepEqual(icon(T.icon), T.iconProps, 'icon answers the props of the element that export renders')
  assert.equal(clientLogic(VALID), realFormLogic(VALID), 'realFormLogic is clientLogic')
})

const BAD_ROWS = Object.freeze([
  { row: 1, dir: () => client('no-client', T.notClient, WHOLE), error: { code: 'ENOENT' }, why: 'no client.js' },
  { row: 2, dir: () => client('no-field', T.client, without(PIECES.field)), error: new RegExp('Missing ' + T.field), why: 'an export missing' },
  { row: 3, dir: () => client('no-parser', T.client, without(PIECES.parser)), error: /Missing parse/, why: 'no private parseGfmWithMath' },
  { row: 4, dir: () => client('unknown-require', T.client, [PIECES.unknownRequire, ...WHOLE]), error: /Missing client module tstest-unknown-module/, why: 'a require neither the page shim nor an inline chunk answers' },
])
test('TS-PRIM-EP-02 realFormLogic throws for a folder without client.js, a missing export, a missing private parser and an unknown required module', () => {
  for (const r of BAD_ROWS) assert.throws(() => realFormLogic(r.dir()), r.error, `row ${r.row}: ${r.why}`)
})

test('TS-PRIM-ST-01 realFormLogic is cached per folder: the same answer again, even once the client is gone', () => {
  const dir = client('cached', T.client, WHOLE)
  const first = realFormLogic(dir)
  fs.rmSync(path.join(dir, T.client))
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