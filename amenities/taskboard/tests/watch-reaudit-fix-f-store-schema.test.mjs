// Re-audit fix F: store schema validation for watchConversions, revision counting, migration compatibility, and pruning cleanup.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyDoc, openStore } from '../src/store.js'
import { v4World } from './v4-support.mjs'
import { clone, makeWatchInput, NOW } from './watch-reaudit-fix-helpers.mjs'

const WATCH_ID = 'w_reaudit-valid-1'
const OTHER_WATCH_ID = 'w_reaudit-valid-2'

function validTask(id = 't_123') {
  return {
    id, title: 'Legacy task ' + id, kind: 'watching', status: 'watching', version: 1,
    createdAt: 1, updatedAt: 1, project_id: 'p_default', note: '', taskSessionId: null,
  }
}

function validIntent(overrides = {}) {
  return {
    watchId: WATCH_ID,
    taskId: 't_123',
    title: 'Converted watch',
    note: '',
    definition: makeWatchInput(),
    at: NOW,
    ...overrides,
  }
}

function validDoc() {
  const doc = emptyDoc()
  return {
    ...doc,
    tasks: [validTask('t_123')],
    watchConversions: { [WATCH_ID]: validIntent() },
  }
}

async function openCapturedStore(initial = emptyDoc(), limits) {
  let current = clone(initial)
  let spec
  const domain = {
    global: { get: () => current, set: async (next) => { current = clone(next) } },
    close() {},
  }
  const ctx = { storage: { domain: { open: async (provided) => { spec = provided; return domain } } } }
  const store = await openStore(ctx, { defineDomain: (provided) => provided, ...(limits ? { limits } : {}) })
  assert.ok(spec?.global?.schema, 'captured store domain exposes its global schema')
  return { store, schema: spec.global.schema, spec, current: () => current }
}

test('F1 emptyDoc exposes watchConversions:{} and a stored board saved before the field is accepted', async () => {
  const fresh = emptyDoc()
  assert.ok(Object.hasOwn(fresh, 'watchConversions'), 'emptyDoc has watchConversions field')
  assert.deepEqual(fresh.watchConversions, {})
  const { schema } = await openCapturedStore()
  const legacy = clone(emptyDoc())
  delete legacy.watchConversions
  assert.equal(Object.hasOwn(legacy, 'watchConversions'), false, 'precondition: legacy board lacks field')
  assert.doesNotThrow(() => schema.parse(legacy), 'stored board without watchConversions remains accepted')
  assert.equal(schema.safeParse(legacy).success, true)
})

test('F2 valid watchConversions map is accepted, with and without optional scheduleId; non-empty note is also valid', async () => {
  const { schema } = await openCapturedStore()
  const doc = validDoc()
  assert.doesNotThrow(() => schema.parse(doc), 'valid map without scheduleId')
  const withSchedule = clone(doc)
  withSchedule.watchConversions[WATCH_ID] = { ...withSchedule.watchConversions[WATCH_ID], scheduleId: 'schedule-123' }
  assert.doesNotThrow(() => schema.parse(withSchedule), 'valid map with optional scheduleId')
  const hyphenIdDoc = clone(doc)
  const hyphenIntent = { ...clone(doc.watchConversions[WATCH_ID]), watchId: OTHER_WATCH_ID, note: 'some note', title: 'A title' }
  hyphenIdDoc.watchConversions = { [OTHER_WATCH_ID]: hyphenIntent }
  assert.doesNotThrow(() => schema.parse(hyphenIdDoc), 'valid hyphenated watch id and note string')
})

test('F3 corrupt watchConversions values are refused by the store schema', async () => {
  const { schema } = await openCapturedStore()
  const cases = []
  const add = (label, mutate) => cases.push({ label, mutate })
  const intentOf = (doc) => doc.watchConversions[WATCH_ID]
  const withIntent = (label, mutate) => add(label, (doc) => { mutate(doc, intentOf(doc)) })

  add('non-record watchConversions null', (doc) => { doc.watchConversions = null })
  add('non-record watchConversions array', (doc) => { doc.watchConversions = [] })
  add('non-record watchConversions string', (doc) => { doc.watchConversions = 'bad' })
  add('non-record intent value', (doc) => { doc.watchConversions[WATCH_ID] = null })
  add('key/intent watchId mismatch (intent differs)', (doc) => { doc.watchConversions[WATCH_ID] = { ...intentOf(doc), watchId: OTHER_WATCH_ID } })
  add('key/intent watchId mismatch (key differs)', (doc) => { doc.watchConversions = { [OTHER_WATCH_ID]: { ...intentOf(doc), watchId: WATCH_ID } } })
  add('malformed watchId underscore', (doc) => {
    const intent = { ...intentOf(doc), watchId: 'w_bad_id' }
    doc.watchConversions = { w_bad_id: intent }
  })
  add('malformed watchId missing prefix', (doc) => {
    const intent = { ...intentOf(doc), watchId: 'watch-bad' }
    doc.watchConversions = { 'watch-bad': intent }
  })
  withIntent('missing taskId', (_doc, intent) => { delete intent.taskId })
  withIntent('blank taskId empty', (_doc, intent) => { intent.taskId = '' })
  withIntent('blank taskId whitespace', (_doc, intent) => { intent.taskId = '   ' })
  withIntent('non-string taskId', (_doc, intent) => { intent.taskId = 42 })
  withIntent('non-string title number', (_doc, intent) => { intent.title = 123 })
  withIntent('non-string title null', (_doc, intent) => { intent.title = null })
  withIntent('non-string note number', (_doc, intent) => { intent.note = 9 })
  withIntent('non-string note array', (_doc, intent) => { intent.note = [] })
  withIntent('missing title', (_doc, intent) => { delete intent.title })
  withIntent('missing note', (_doc, intent) => { delete intent.note })
  withIntent('missing definition', (_doc, intent) => { delete intent.definition })
  withIntent('non-record definition null', (_doc, intent) => { intent.definition = null })
  withIntent('non-record definition array', (_doc, intent) => { intent.definition = [] })
  withIntent('non-record definition string', (_doc, intent) => { intent.definition = 'definition' })
  withIntent('non-finite at NaN', (_doc, intent) => { intent.at = Number.NaN })
  withIntent('non-finite at Infinity', (_doc, intent) => { intent.at = Number.POSITIVE_INFINITY })
  withIntent('non-finite at -Infinity', (_doc, intent) => { intent.at = Number.NEGATIVE_INFINITY })
  withIntent('non-number at string', (_doc, intent) => { intent.at = '123' })
  withIntent('blank scheduleId empty', (_doc, intent) => { intent.scheduleId = '' })
  withIntent('blank scheduleId whitespace', (_doc, intent) => { intent.scheduleId = '   ' })
  withIntent('non-string scheduleId', (_doc, intent) => { intent.scheduleId = 7 })
  withIntent('unexpected extra key in intent', (_doc, intent) => { intent.extra = true })
  withIntent('missing watchId key', (_doc, intent) => { delete intent.watchId })
  withIntent('missing at key', (_doc, intent) => { delete intent.at })

  for (const { label, mutate } of cases) {
    const doc = validDoc()
    mutate(doc)
    assert.throws(() => schema.parse(doc), label + ' must be refused by assertDoc')
    assert.equal(schema.safeParse(doc).success, false, label + ' safeParse must fail')
  }
})

test('F4 watchConversions is a CONTENT field counted in revision', async () => {
  const initial = emptyDoc()
  initial.tasks = [validTask('t_123')]
  initial.watchConversions = {}
  const { store } = await openCapturedStore(initial)
  const start = store.read().revision
  await store.change((doc) => ({ doc: { ...doc, watchConversions: { [WATCH_ID]: validIntent() } } }))
  assert.equal(store.read().revision, start + 1, 'adding a conversion intent increments content revision')
  await store.change((doc) => ({ doc: { ...doc, watchConversions: {} } }))
  assert.equal(store.read().revision, start + 2, 'clearing a conversion intent increments content revision')
})

test('F5 stale watchConversions intents whose task is removed by closed-task pruning are cleaned up in the same write', async (t) => {
  const w = await v4World(t, { limits: { closedTasks: 2 } })
  const addDropped = async (title, advanceMs) => {
    const id = await w.addOne(title)
    w.advance(advanceMs)
    const out = await w.update({ id, status: 'dropped' })
    assert.equal(out?.ok, true, 'precondition drop ' + title + ': ' + JSON.stringify(out))
    return id
  }
  const oldest = await addDropped('oldest closed with intent', 1_000)
  const second = await addDropped('second closed kept', 5_000)
  const oldWatchId = 'w_prune-old-1'
  const keepWatchId = 'w_prune-keep-2'
  await w.store.change((doc) => ({
    doc: {
      ...doc,
      watchConversions: {
        ...(doc.watchConversions ?? {}),
        [oldWatchId]: validIntent({ watchId: oldWatchId, taskId: oldest, title: 'Stale conversion' }),
        [keepWatchId]: validIntent({ watchId: keepWatchId, taskId: second, title: 'Live conversion' }),
      },
    },
  }))
  assert.equal(w.store.read().tasks.some((task) => task.id === oldest), true)
  assert.ok(w.store.read().watchConversions[oldWatchId], 'precondition: stale intent stored before prune')
  assert.ok(w.store.read().watchConversions[keepWatchId], 'precondition: live intent stored before prune')

  // Closing a third task over the closed cap prunes the oldest closed task; its intent must go in the same commit.
  const third = await addDropped('third closed triggers prune', 5_000)
  const after = w.store.read()
  assert.equal(after.tasks.some((task) => task.id === oldest), false, 'oldest closed task pruned')
  assert.equal(after.tasks.some((task) => task.id === second), true, 'second closed task retained')
  assert.equal(after.tasks.some((task) => task.id === third), true, 'newly closed task retained')
  assert.equal(after.watchConversions?.[oldWatchId], undefined, 'stale intent removed in the same write as its task')
  assert.ok(after.watchConversions?.[keepWatchId], 'intent for a retained task is kept')
  assert.deepEqual(w.store.read().watchConversions[keepWatchId].taskId, second)
})
