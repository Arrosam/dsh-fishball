// DESIGN §41.1: ordinary work briefs, through the registered tools and a fresh load of the same isolated board.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { inputs, refusedWith, row } from './system/cases.mjs'
import { AUTHORED, CODE, FAKE_CORE, FIXTURE, KIND, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { Taskboard, pick, sharedWorld, worldOptions } from './system/world.mjs'

const FIELDS = Object.freeze(['goal', 'criteria', 'background'])
const PAIR = Object.freeze([
  { title: 'fbtest prepare', status: STATUS.inProgress, goal: 'G', criteria: 'C', background: 'B' },
  { title: 'fbtest verify', kind: KIND.work, status: STATUS.inProgress, goal: 'verify-G', criteria: 'verify-C', background: 'verify-B' },
])
const TWO_BOOTS = { timeout: WAIT.testMs * 2 }

const CARD_KEYS = Object.freeze(['id', 'title', 'project_id', 'project_path', 'status', 'block', ...FIELDS])
const summary = (board) => ({ revision: board.revision, count: board.tasks.length })
function evidence(label, observation) {
  if (process.env.FBTEST_T01_EVIDENCE) process.stdout.write(label + ' ' + JSON.stringify(observation) + '\n')
}
function changes(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].filter((key) => !isDeepStrictEqual(before[key], after[key]))
}

function checkPair(tasks, { ids, project, submitted }) {
  assert.equal(tasks.length, ids.length)
  return ids.map((id, index) => {
    const card = tasks.find((task) => task.id === id)
    assert.ok(card, 'missing returned ID ' + id)
    const item = submitted[index]
    assert.deepEqual([card.project_id, card.kind, card.title, card.status], [project, KIND.work, item.title, item.status])
    assert.deepEqual(pick(card, FIELDS), pick(item, FIELDS), id)
    return card
  })
}

function roundTrip(label, prepare) {
  return scenario(label, [
    async (boot, f) => {
      const tb = new Taskboard(await boot(worldOptions()))
      await tb.startManager()
      f.manager = tb.manager
      f.project = (await tb.createProject(FIXTURE.name(label))).id
      f.submitted = await prepare(tb, f.project)
      const before = await tb.read()
      const original = await tb.storedBoard()
      assert.deepEqual(original.tasks, [])
      const out = await tb.ok(TOOL.add, { project: f.project, tasks: f.submitted })
      f.ids = out.created.map(({ id }) => id)
      assert.equal(f.ids.length, PAIR.length)
      assert.equal(new Set(f.ids).size, PAIR.length)
      for (const id of f.ids) assert.ok(typeof id === 'string' && id.trim())
      f.revision = before.revision + 1
      assert.equal(out.revision, f.revision)
      const stored = await tb.storedBoard()
      f.change = { before: summary(before), returned: f.ids, changedKeys: changes(original, stored) }
      assert.ok(f.change.changedKeys.includes('tasks'))
      checkPair(stored.tasks, f)
    },
    async (boot, f) => {
      const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
      await tb.startManager(f.manager)
      const board = await tb.read()
      assert.equal(board.revision, f.revision)
      assert.equal(board.tasks.length, PAIR.length)
      f.cards = checkPair((await tb.read(f.ids)).tasks, f)
      evidence(label, { ...f.change, after: summary(board), reloaded: f.cards.map((card) => pick(card, CARD_KEYS)) })
    },
  ])
}

const complete = roundTrip('tb-brief-pair', async (tb) => {
  const params = await tb.call('toolParameters', { sessionId: tb.manager, name: TOOL.add })
  const tasks = params.properties.tasks
  // This parameter accepts free JSON. The work item contract belongs in its description.
  evidence('tb-brief-description', tasks.description)
  assert.equal(typeof tasks.description, 'string')
  for (const field of FIELDS) {
    assert.match(tasks.description, new RegExp('\\b' + field + '\\b'))
    assert.ok(!tasks.description.includes(field + '?'), field + ' is not optional')
  }
  return PAIR
})
caseTest('T01-1', 'work brief', 'the tasks description names all required fields; one project, two IDs and six markers survive reload', TWO_BOOTS, async () => {
  assert.ifError((await complete()).error)
})

// Missing/blank boundaries and non-string JSON partitions, including values that coerce to nonempty text.
const INVALID = Object.freeze([
  ['missing', undefined], ['empty', ''], ['whitespace', '  \n'], ['null', null],
  ['number', 1], ['boolean', true], ['array', ['text']], ['object', { text: 'text' }],
])
async function rejectBatch(tb, project, tasks, index, field, label) {
  const before = summary(await tb.read())
  const original = await tb.storedBoard()
  const out = await tb.tool(TOOL.add, { project, tasks })
  const after = summary(await tb.read())
  const stored = await tb.storedBoard()
  evidence(label, { project, code: out.code, field: out.field, before, after, changedKeys: changes(original, stored) })
  refusedWith(out, CODE.invalidInput, 'tasks[' + index + '].' + field)
  assert.deepEqual(after, before)
  assert.deepEqual(stored, original)
}

row(sharedWorld('tb-brief-refuse'), 'T01-2', 'atomic refusal', 'each invalid field of item 1 rejects both items without changing the board', async (tb) => {
  const { id } = await tb.createProject(FIXTURE.name('brief refusal'))
  for (const field of FIELDS) {
    await inputs(INVALID, async (label, value) => {
      const item = { ...PAIR[1] }
      if (value === undefined) delete item[field]
      else item[field] = value
      await rejectBatch(tb, id, [PAIR[0], item], 1, field, label)
    })
    const incomplete = { ...PAIR[0], note: 'fbtest note' }
    delete incomplete[field]
    await rejectBatch(tb, id, [incomplete, PAIR[1]], 0, field, 'note cannot replace ' + field)
  }
  // Unknown keys are checked before item values, so isolate review from missing fields.
  await rejectBatch(tb, id, [{ ...PAIR[0], review: AUTHORED.review }, PAIR[1]], 0, 'review', 'unsupported review')
})

const DEPENDENCY = Object.freeze({ reason: 'fbtest wait for preparation', hook: { kind: 'dependency', item: 0 } })
const corrected = roundTrip('tb-brief-retry', async (tb, project) => {
  const dependent = { ...PAIR[1], status: STATUS.blocked, block: DEPENDENCY }
  await rejectBatch(tb, project, [PAIR[0], { ...dependent, criteria: '' }], 1, 'criteria', 'blocked before correction')
  return [PAIR[0], dependent]
})
caseTest('T01-3', 'retry', 'correcting the blocked item creates only the pair with item zero resolved to its returned ID', TWO_BOOTS, async () => {
  const { error, ids, cards } = await corrected()
  assert.ifError(error)
  const { reason, hook } = cards[1].block
  assert.equal(reason, DEPENDENCY.reason)
  assert.equal(hook.kind, DEPENDENCY.hook.kind)
  assert.equal(hook.taskId, ids[0])
  assert.ok(!Object.hasOwn(hook, 'item'))
})
