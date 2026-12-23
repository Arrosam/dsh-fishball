// Names nobody can read in full (the review's Low finding, 2026-12-23): a new or changed Project name with a bidi, zero-width or
// Unicode tag character that does not belong is refused, on main's and a Project session's create and the owner's rename, with
// nothing written; emoji and scripts that need a joiner keep theirs; a Project that already has such a name keeps working. EP over
// ./unseen-fixtures.mjs; the names of existing Projects are seeded, since nothing can create them any more.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { UNSEEN, withoutUnseen } from '../src/constants/unseen.js'
import { renameProject } from '../src/projects.js'
import { TB2A, indexWorld, json, makeDoc, pid, projectRecord } from './tb2a/world.mjs'
import { BELONGS, HIDES } from './unseen-fixtures.mjs'

const { project: CREATE, read: READ, add: ADD } = TB2A.tool
const OLD = pid(1)
const OLD_NAME = HIDES[0][1]
const BRIEF = Object.freeze({ goal: 'fbtest name goal', criteria: 'fbtest name criteria', background: 'fbtest name background' })
const world = (t) => indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OLD, name: OLD_NAME })] }) })
const rename = (doc, name) => renameProject(doc, { id: OLD, name })

test('NAME-UNSEEN-EP-01 create: ' + HIDES.map(([label]) => label).join(', ') + ' are refused invalid-input on name by main\'s and a Project session\'s tool, nothing written; ' + BELONGS.map(([label]) => label).join(', ') + ' are kept whole', async (t) => {
  const w = await world(t)
  const own = await w.projectInfo(OLD)
  let n = 0
  const callers = [['main', (args) => w.callMain(CREATE, args, { callId: 'call-name-' + ++n, turn: 1 })], ['Project', (args) => w.callProject(own, CREATE, { ...args, parent_project_id: OLD }, { callId: 'call-name-' + ++n, turn: 1 })]]
  for (const [who, create] of callers) {
    for (const [label, name] of HIDES) {
      const before = json(w.doc())
      const out = await create({ action: 'create', name, ...BRIEF })
      assert.deepEqual([out.ok, out.code, out.field], [false, 'invalid-input', 'name'], who + ', ' + label + ': ' + json(out))
      assert.match(out.hint, /invisible or text-direction characters/, who + ', ' + label + ': the cause')
      assert.equal(json(w.doc()), before, who + ', ' + label + ': written')
    }
    for (const [label, name] of BELONGS) { const out = await create({ action: 'create', name, ...BRIEF }); assert.equal(out.project?.name, name.normalize('NFC'), who + ', ' + label + ': ' + json(out)) }
  }
})
test('NAME-UNSEEN-EP-02 rename: refused the same way; to a readable name it works, and to its own present name it changes nothing', async (t) => {
  const doc = (await world(t)).doc()
  for (const [label, name] of HIDES.slice(1)) assert.throws(() => rename(doc, name), (error) => error.code === 'invalid-input' && error.field === 'name', label)
  for (const [label, name] of BELONGS) assert.equal(rename(doc, name).doc.projects.find((p) => p.id === OLD).name, name.normalize('NFC'), label)
  assert.equal(rename(doc, OLD_NAME).doc, doc, 'its own name')
})
/** Names that show nothing: [label, name]. */
const BLANK = Object.freeze([['a Hangul filler', '\u3164'], ['two of them', '\u3164\u3164'], ['a half-width filler', '\uFFA0'], ['a braille blank', '\u2800'], ['a soft hyphen', '\u00AD'], ['a zero-width space', '\u200B'], ['a combining mark alone', '\u0301']])
test('NAME-UNSEEN-EP-03 a name that shows nothing (' + BLANK.map(([label]) => label).join(', ') + ') is refused on create and rename with that cause, nothing written', async (t) => {
  const w = await world(t)
  for (const [n, [label, name]] of BLANK.entries()) {
    const before = json(w.doc())
    const out = await w.callMain(CREATE, { action: 'create', name, ...BRIEF }, { callId: 'call-blank-' + n, turn: 1 })
    assert.deepEqual([out.ok, out.code, out.field, out.hint], [false, 'invalid-input', 'name', 'The name shows nothing.'], label + ': ' + json(out))
    assert.equal(json(w.doc()), before, label)
    assert.throws(() => rename(w.doc(), name), (error) => error.details?.hint === 'The name shows nothing.', label)
  }
})
test('NAME-UNSEEN-DT-01 names are compared as they look: beside a Project whose stored name holds an unseen character, the same name without it is taken, on create and rename, a variation selector that does not belong included; one that looks different is not, another form of a Han character or an emoji included', async (t) => {
  const [A, B] = [pid(1), pid(2)]
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: A, name: 'Al\u2060pha' }), projectRecord({ id: B, name: 'Beta\u3164' }),
    projectRecord({ id: pid(3), name: 'Gam\uFE0Fma' }), projectRecord({ id: pid(4), name: '\u845B\u{E0100}' }), projectRecord({ id: pid(5), name: 'Love \u2764\uFE0F' })] }) })
  let n = 0
  for (const [name, taken] of [['Alpha', true], ['Beta', true], ['Gamma', true], ['\u845B\u{E0100}', true], ['Love \u2764\uFE0F', true], ['Al pha', false], ['Alphas', false],
    // A selector that belongs changes what is seen: the plain character is another name.
    ['\u845B', false], ['Love \u2764', false]]) {
    const doc = w.doc()
    const out = await w.callMain(CREATE, { action: 'create', name, ...BRIEF }, { callId: 'call-look-' + ++n, turn: 1 })
    assert.deepEqual([out.ok, out.code], taken ? [false, 'project-name-taken'] : [true, undefined], name + ': ' + json(out))
    const other = name === 'Beta' ? A : B
    if (taken) assert.throws(() => renameProject(doc, { id: other, name }), (error) => error.code === 'project-name-taken', name)
  }
})
test('NAME-UNSEEN-UC-01 an existing Project with such a name still loads, is read by its name, takes tasks and a child Project', async (t) => {
  const w = await world(t)
  const seen = (await w.callMain(READ, { project: OLD_NAME })).projects.find((p) => p.id === OLD)
  assert.equal(seen?.name, OLD_NAME)
  const own = await w.projectInfo(OLD)
  const task = await w.callProject(own, ADD, { tasks: [{ title: 'fbtest name task', status: 'in_progress', ...BRIEF }] }, { callId: 'call-name-task', turn: 1 })
  const child = await w.callProject(own, CREATE, { action: 'create', name: 'fbtest name child', parent_project_id: OLD, ...BRIEF }, { callId: 'call-name-child', turn: 1 })
  assert.deepEqual([task.ok, child.ok, child.project?.project_path], [true, true, OLD_NAME + '/fbtest name child'], json([task, child]))
})
test('NAME-UNSEEN-PARITY the page\'s quotes restate the rule: client.resources.js BOARD.quote.unseen is src/constants/unseen.js UNSEEN (a browser chunk can import no module)', () => {
  const page = readFileSync(new URL('../client.resources.js', import.meta.url), 'utf8')
  assert.equal(/\bunseen: \/(.+)\/gu,\n/.exec(page)?.[1], UNSEEN.source)
})
test('NAME-UNSEEN-BVA-01 a run of selectors as long as a pasted text is cleaned at once: 20000 after a Latin and after a Mongolian letter each within 2 s (one pass a selector took over 20 s)', () => {
  for (const [letter, left] of [['a', 'a'], ['\u1820', '\u1820\u180B']]) {
    const from = performance.now()
    assert.equal(withoutUnseen(letter + '\u180B'.repeat(20000)), left)
    assert.ok(performance.now() - from < 2000, letter + ': ' + Math.round(performance.now() - from) + ' ms')
  }
})
