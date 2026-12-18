// DESIGN §41.1 / T05: only the host fills the owner's own words (ownerWords). Each taskboard_add the model calls in a
// real manager turn takes the content of the last owner input of that turn (fishball-core's ownerInputBlocks, here the
// fake core restating its contract over the session's real events) and stores it by value on every card it creates.
// Only the model and the core peer are stand-ins; the board's capture and storage run as shipped.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { WAKE_SOURCE } from 'fishball-shared/wake-source'
import { inputs, keysDeep, refusedWith, row } from './system/cases.mjs'
import { AUTHORED, CODE, DSH, FAKE_CORE, FIXTURE, STATUS, TOOL, WAIT, unique } from './system/constants.mjs'
import { reopenTask } from './system/owner.mjs'
import { Taskboard, json, pick, sharedWorld, worldOptions } from './system/world.mjs'

/** Requirements (T05): the card field, the only accepted item keys, the declared top-level parameters. */
const OWNER_WORDS = 'ownerWords'
const PARAMETERS = Object.freeze(['project', 'tasks'])
const BRIEF = Object.freeze(['goal', 'criteria', 'background'])
/** Equivalence classes of a forged owner-words key: the field's own name and the near spellings a model may try. */
const FORGED_KEYS = Object.freeze(['ownerWords', 'ownWords', 'own_words', 'ownerInput'])
/** A schema key or description word that would invite owner words from the model. */
const INVITES = /\b(ownerWords|ownWords|own_words|ownerInput)\b/
/** Non-owner turn starters (no owner input in that turn): core's heartbeat notice and a scheduled occurrence. */
const NON_OWNER = Object.freeze([
  ['heartbeat', Object.freeze({ kind: WAKE_SOURCE.legacy.notice, form: WAKE_SOURCE.legacy.noticeForm, pluginId: 'fishball-heartbeat' })],
  ['schedule', Object.freeze({ kind: WAKE_SOURCE.legacy.schedule })],
])
const TWO_BOOTS = { timeout: WAIT.testMs * 2 }

const text = (value) => ({ type: DSH.textBlock, text: value })
const marker = (label) => 'fbtest-t05 ' + label + ' ' + unique()
/** A valid work item with its own brief (each card's goal/criteria/background differ). */
const item = (label, extra = {}) => {
  const tag = marker(label)
  return { title: FIXTURE.title(label), status: STATUS.inProgress, goal: 'goal ' + tag, criteria: 'criteria ' + tag, background: 'background ' + tag, ...extra }
}
const parse = (raw) => { try { return JSON.parse(raw) } catch { return { unparsed: raw } } }

/**
 * One manager turn started by `content` (from `source`, default the owner's typed prompt) in which the model calls
 * taskboard_add once per entry of `batches` (its arguments). Answers each call's parsed result, its tool/call
 * (callId, turn) and the ownerInputBlocks calls the fake core saw meanwhile.
 */
async function turnAdding(tb, content, batches, source) {
  const ids = batches.map(() => 'fbtest-t05-call-' + unique().replace(/[^a-z0-9]/gi, ''))
  const scripts = batches.map((args, i) => [{ tool: TOOL.add, id: ids[i], args }])
  const from = await tb.call('coreOwnerInputCount')
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, scripts, content, ...(source ? { source } : {}) })
  const results = ids.map((id) => {
    const result = out.results.find((r) => r.callId === id)
    assert.ok(result, 'the model\'s taskboard_add ' + id + ' ran: ' + json(out))
    return parse(result.text)
  })
  const calls = ids.map((id) => out.calls.find((c) => c.callId === id))
  return { results, calls, out, ownerCalls: await tb.call('coreOwnerInputCalls', { from }) }
}
function createdIds(result, count) {
  assert.equal(result?.ok, true, 'taskboard_add succeeds: ' + json(result))
  assert.equal(result.created.length, count, json(result))
  return result.created.map(({ id }) => id)
}
/** Requirement 1: one ownerInputBlocks call per taskboard_add, with the manager session and that call's tool/call turn. */
function askedPerCall(tb, { calls, ownerCalls }) {
  assert.deepEqual(ownerCalls.map((c) => pick(c, ['sessionId', 'turn'])), calls.map((c) => ({ sessionId: tb.manager, turn: c.turn })), 'ownerInputBlocks per call: ' + json(ownerCalls))
}
async function ownerWordsOf(tb, id) {
  const card = await tb.task(id)
  assert.ok(card, 'card ' + id + ' reads back')
  assert.ok(Object.hasOwn(card, OWNER_WORDS), 'card ' + id + ' shows ' + OWNER_WORDS + ': ' + json(card))
  return card[OWNER_WORDS]
}
async function expectWords(tb, ids, expected, label) {
  for (const id of ids) assert.deepEqual(await ownerWordsOf(tb, id), expected, label + ' ' + id)
}
/** The board as every reader has it: the tool read, the stored unit and the page route. */
async function boardState(tb) {
  const read = await tb.read()
  return { revision: read.revision, count: read.tasks.length, stored: await tb.storedBoard(), text: json([read, await tb.storedBoard(), await tb.board()]) }
}
/** A refusal left the board as it was and wrote the forged text nowhere. */
async function untouched(tb, before, forged) {
  const after = await boardState(tb)
  assert.deepEqual([after.revision, after.count], [before.revision, before.count], 'no task, no revision')
  assert.deepEqual(after.stored, before.stored, 'the stored board is unchanged')
  if (forged !== undefined) assert.ok(!after.text.includes(forged), 'the forged text is nowhere on the board')
}
async function withOwnerInput(tb, setting, fn) {
  await tb.call('coreOwnerInput', setting)
  try { return await fn() } finally { await tb.call('coreOwnerInput', {}) }
}

// ================================================================= T05-1: same turn, three cards, cold reload
const SHORT = '好'
const sameTurn = scenario('tb-owner-words-turn', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.items = ['a', 'b', 'c'].map((label) => item(label, { note: 'fbtest note ' + label }))
    const turn = await turnAdding(tb, [text(SHORT)], [{ tasks: [f.items[0], f.items[1]] }, { tasks: [f.items[2]] }])
    f.ids = [...createdIds(turn.results[0], 2), ...createdIds(turn.results[1], 1)]
    assert.equal(new Set(turn.calls.map((c) => c.turn)).size, 1, 'both calls are in one turn: ' + json(turn.calls))
    askedPerCall(tb, turn)
    f.hot = await Promise.all(f.ids.map((id) => tb.task(id)))
    f.stored = (await tb.storedBoard()).tasks.filter((t) => f.ids.includes(t.id))
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.cold = (await tb.read(f.ids)).tasks
    f.coldStored = (await tb.storedBoard()).tasks.filter((t) => f.ids.includes(t.id))
  },
])
caseTest('T05-1', 'same turn', 'owner says "' + SHORT + '"; 2 cards in one call and 1 in a second call all store ownerWords exactly [text ' + SHORT + '], live, stored and after a cold reload', TWO_BOOTS, async () => {
  const f = await sameTurn()
  assert.ifError(f.error)
  const expected = [text(SHORT)]
  for (const [label, cards] of [['live read', f.hot], ['stored', f.stored], ['cold read', f.cold], ['cold stored', f.coldStored]]) {
    assert.equal(cards.length, 3, label)
    f.ids.forEach((id, i) => {
      const card = cards.find((c) => c.id === id)
      assert.ok(card, label + ': ' + id)
      assert.deepEqual(card[OWNER_WORDS], expected, label + ' ownerWords ' + id)
      // A separate field: the brief and the note keep what the model wrote.
      assert.deepEqual(pick(card, [...BRIEF, 'note']), pick(f.items[i], [...BRIEF, 'note']), label + ' brief ' + id)
    })
    assert.equal(new Set(cards.map((c) => c.goal)).size, 3, label + ': three distinct briefs')
  }
})

// ================================================================= the shared world
const world = sharedWorld('tb-owner-words')

row(world, 'T05-2', 'schema', 'taskboard_add declares exactly {project, tasks}, no owner-words parameter anywhere, and no description invites one', async (tb) => {
  const scope = { sessionId: tb.manager, name: TOOL.add }
  const params = await tb.call('toolParameters', scope)
  const description = await tb.call('toolDescription', scope)
  assert.deepEqual(Object.keys(params.properties).sort(), [...PARAMETERS].sort(), json(params))
  const keys = [...keysDeep(params)]
  assert.deepEqual(keys.filter((k) => /own/i.test(k)), [], 'no own-words key in the schema')
  const texts = [description, ...json(params).match(/"description":"(?:[^"\\]|\\.)*"/g) ?? []]
  for (const t of texts) assert.doesNotMatch(String(t), INVITES, 'a description invites owner words')
})

/** Requirement 5: each forged key, in a real array and in a JSON-encoded tasks string, alone or after a valid item. */
const FORGERIES = FORGED_KEYS.flatMap((key) => [['array', false], ['JSON string', true]].flatMap(([form, encoded]) => [
  [key + ' / ' + form + ' / only item', key, encoded, 0],
  [key + ' / ' + form + ' / second item', key, encoded, 1],
]))
row(world, 'T05-2', 'forged item key', 'an item key ' + FORGED_KEYS.join(' / ') + ' (array or JSON-encoded tasks) is refused naming tasks[i].<key>; zero tasks; the forged text is nowhere', async (tb) => {
  await inputs(FORGERIES, async (label, key, encoded, index) => {
    const forged = marker('forged ' + key)
    for (const value of [forged, [text(forged)]]) {
      const tasks = [...(index ? [item('valid')] : []), item('forged', { [key]: value })]
      const before = await boardState(tb)
      const out = await tb.tool(TOOL.add, { tasks: encoded ? JSON.stringify(tasks) : tasks })
      refusedWith(out, CODE.invalidInput, 'tasks[' + index + '].' + key)
      await untouched(tb, before, forged)
    }
  })
})

row(world, 'T05-2', 'forged top-level key', 'a top-level ownerWords beside valid tasks is refused naming ownerWords; nothing is written', async (tb) => {
  const forged = marker('forged top')
  const before = await boardState(tb)
  refusedWith(await tb.tool(TOOL.add, { tasks: [item('top')], [OWNER_WORDS]: [text(forged)] }), CODE.invalidInput, OWNER_WORDS)
  await untouched(tb, before, forged)
})

row(world, 'T05-2', 'forged in an owner turn', 'the model forges ownerWords in an owner turn: refused, zero tasks; a clean call in the same turn stores the owner\'s real words, never the forgery', async (tb) => {
  const real = marker('real words')
  const forged = marker('forged in turn')
  const before = await boardState(tb)
  const turn = await turnAdding(tb, [text(real)], [
    { tasks: JSON.stringify([item('forged', { [OWNER_WORDS]: [text(forged)] })]) },
    { tasks: [item('clean')] },
  ])
  refusedWith(turn.results[0], CODE.invalidInput, 'tasks[0].' + OWNER_WORDS)
  const [id] = createdIds(turn.results[1], 1)
  assert.deepEqual(await ownerWordsOf(tb, id), [text(real)])
  const after = await boardState(tb)
  assert.equal(after.count, before.count + 1, 'only the clean card was created')
  assert.ok(!after.text.includes(forged), 'the forged text is nowhere on the board')
})

// ================================================================= T05-3: a later turn without owner input
row(world, 'T05-3', 'no owner input', 'turn N (owner marker) creates a card; later ' + NON_OWNER.map(([l]) => l).join(' / ') + ' turns create cards with ownerWords [], and the turn-N card keeps its words', async (tb) => {
  const said = marker('turn N')
  const first = await turnAdding(tb, [text(said)], [{ tasks: [item('turn N')] }])
  const [earlier] = createdIds(first.results[0], 1)
  await expectWords(tb, [earlier], [text(said)], 'turn N')
  const card = await tb.task(earlier)
  await inputs(NON_OWNER, async (label, source) => {
    const turn = await turnAdding(tb, [text('fbtest ' + label + ' ' + unique())], [{ tasks: [item(label)] }], source)
    const [later] = createdIds(turn.results[0], 1)
    assert.ok(turn.calls[0].turn > first.calls[0].turn, 'a later turn: ' + json([first.calls, turn.calls]))
    askedPerCall(tb, turn)
    await expectWords(tb, [later], [], label + ' card')
    assert.deepEqual(await tb.task(earlier), card, 'the turn-N card is unchanged')
  })
  assert.ok(!json(await tb.task(earlier)).includes('fbtest heartbeat'))
})

// ================================================================= verbatim: boundaries of the captured blocks
const LONG = '核对附件并记录每一步。'.repeat(1200)
const VERBATIM = Object.freeze([
  ['one character', [text('y')]],
  ['multi-line', [text('fbtest 第一行\n\n第三行\n')]],
  ['leading and trailing spaces', [text('  fbtest padded  ')]],
  ['whitespace only', [text(' \n\t ')]],
  ['several text blocks in order', [text('fbtest first'), text('\n'), text('fbtest third')]],
  [LONG.length + ' characters', [text(LONG)]],
])
row(world, 'T05-BVA-1', 'verbatim text', 'owner text ' + VERBATIM.map(([l]) => l).join(' / ') + ' is stored exactly (no trim, no summary, no limit)', async (tb) => {
  await inputs(VERBATIM, async (label, content) => {
    const turn = await turnAdding(tb, content, [{ tasks: [item(label)] }])
    const [id] = createdIds(turn.results[0], 1)
    askedPerCall(tb, turn)
    await expectWords(tb, [id], content, label)
    const stored = (await tb.storedBoard()).tasks.find((t) => t.id === id)
    assert.deepEqual(stored?.[OWNER_WORDS], content, label + ' stored')
  })
})

/** CORE (T04): an admitted card answer with attachments answers text, image and file blocks in order (test data refs). */
const MIXED = Object.freeze([
  text('fbtest see attached\n'),
  { type: 'image', attachment: { attachmentId: 'att-fbtest-image', mediaType: 'image/png', bytes: 68, width: 1, height: 1, name: 'shot.png' } },
  { type: 'file', attachment: { attachmentId: 'att-fbtest-file', name: 'reproduction.txt', bytes: 12 } },
  text('  fbtest trailing  '),
])
row(world, 'T05-BVA-2', 'mixed blocks', 'text + image + file blocks are stored in order and by value (a later change to the answered array does not reach the card)', async (tb) => {
  await withOwnerInput(tb, { mode: FAKE_CORE.ownerInput.answer, blocks: MIXED }, async () => {
    const turn = await turnAdding(tb, [text(marker('mixed turn'))], [{ tasks: [item('mixed a'), item('mixed b')] }])
    const ids = createdIds(turn.results[0], 2)
    askedPerCall(tb, turn)
    await expectWords(tb, ids, MIXED, 'mixed')
    const changed = marker('changed afterwards')
    await tb.call('coreOwnerInputMutate', { text: changed })
    await expectWords(tb, ids, MIXED, 'after the answered array changed')
    assert.ok(!json(await boardState(tb)).includes(changed))
  })
})

// ================================================================= failure and absence
const FAILURES = Object.freeze([
  ['ownerInputBlocks throws', (tb, fn) => withOwnerInput(tb, { mode: FAKE_CORE.ownerInput.throw }, fn)],
  ['ownerInputBlocks rejects', (tb, fn) => withOwnerInput(tb, { mode: FAKE_CORE.ownerInput.reject }, fn)],
  ['the session read rejects', async (tb, fn) => {
    await tb.call('failSessionRead', { sessionId: tb.manager, value: true })
    try { return await fn() } finally { await tb.call('failSessionRead', { sessionId: tb.manager, value: false }) }
  }],
])
async function refusedUnavailable(tb, label) {
  const before = await boardState(tb)
  const turn = await turnAdding(tb, [text(marker(label))], [{ tasks: [item(label), item(label + ' 2')] }])
  refusedWith(turn.results[0], CODE.unavailable)
  await untouched(tb, before)
}
row(world, 'T05-DT-1', 'owner input unreadable', FAILURES.map(([l]) => l).join(' / ') + ': taskboard_add answers ' + CODE.unavailable + ' and creates nothing', async (tb) => {
  await inputs(FAILURES, (label, fault) => fault(tb, () => refusedUnavailable(tb, label)))
  // Recovery: the next call captures again.
  const said = marker('after failures')
  const turn = await turnAdding(tb, [text(said)], [{ tasks: [item('recovered')] }])
  await expectWords(tb, createdIds(turn.results[0], 1), [text(said)], 'recovered')
})

row(world, 'T05-DT-2', 'no tool/call event', 'a taskboard_add whose callId has no tool/call event stores ownerWords [] — outside a turn and inside an owner turn', async (tb) => {
  const outside = (await tb.ok(TOOL.add, { tasks: [item('outside')] })).created[0].id
  await expectWords(tb, [outside], [], 'outside a turn')
  const inside = await tb.whileTurnHeld(async () => (await tb.ok(TOOL.add, { tasks: [item('inside')] })).created[0].id)
  await tb.quiet()
  await expectWords(tb, [inside], [], 'inside an owner turn')
})

// ================================================================= T05-PTC: a program call resolves through its root call
/** DSH 0.3.0-rc.2: a tool called from a program (run_code) has callId "<root>:ptc:<n>" and rootCallId the outer call. */
const PTC_INFIX = ':ptc:'
const callIdOf = (label) => 'fbtest-t05-' + label + '-' + unique().replace(/[^a-z0-9]/gi, '')
/** taskboard_add as the first program call nested under `rootCallId`; answers its created id and its own call id. */
async function programAdd(tb, rootCallId, label) {
  const callId = rootCallId + PTC_INFIX + 1
  const out = await tb.call('tool', { sessionId: tb.manager, name: TOOL.add, args: { tasks: [item(label)] }, callId, rootCallId })
  assert.ok(!out.missing && !out.threw, 'the program\'s taskboard_add ran: ' + json(out))
  return { ids: createdIds(out.value, 1), callId }
}
/** While the owner's turn saying `said` is live inside the model's outer call `root` (its next model request held), `fn`. */
async function insideOuterCall(tb, said, root, fn) {
  const manager = { sessionId: tb.manager }
  await tb.w.call('startTurn', { ...manager, text: said, holdAt: 2, scripts: [[{ tool: TOOL.read, id: root, args: {} }]] })
  assert.ok(await until(() => tb.w.call('held', manager), WAIT.untilMs, WAIT.pollMs), 'precondition: the outer call ran and the turn is live')
  try { return await fn() } finally { if (await tb.w.call('held', manager)) await tb.w.call('release', manager); await tb.quiet() }
}
row(world, 'T05-PTC', 'program call', 'a taskboard_add nested in the model\'s outer call (callId <root>:ptc:1, tool/call logged only for the root) in a turn whose owner says "' + SHORT + '" stores [text ' + SHORT + ']; one whose root has no tool/call stores []', async (tb) => {
  const root = callIdOf('root')
  const from = await tb.call('coreOwnerInputCount')
  const nested = await insideOuterCall(tb, SHORT, root, () => programAdd(tb, root, 'nested'))
  const [outer] = await tb.call('toolCallsOf', { sessionId: tb.manager, callId: root })
  assert.ok(outer, 'the model\'s outer call is logged')
  assert.deepEqual(await tb.call('toolCallsOf', { sessionId: tb.manager, callId: nested.callId }), [], 'precondition: no tool/call for the nested call')
  assert.deepEqual((await tb.call('coreOwnerInputCalls', { from })).map((c) => pick(c, ['sessionId', 'turn'])), [{ sessionId: tb.manager, turn: outer.turn }], 'asked once, for the root call\'s turn')
  await expectWords(tb, nested.ids, [text(SHORT)], 'nested under the root call')
  // A root without a tool/call record, inside an owner turn: no turn resolves.
  const orphan = await insideOuterCall(tb, marker('orphan turn'), callIdOf('outer'), () => programAdd(tb, callIdOf('noroot'), 'orphan'))
  await expectWords(tb, orphan.ids, [], 'nested under a root without tool/call')
})

// ================================================================= later edits never change ownerWords
row(world, 'T05-ST-1', 'edits and reopen', 'taskboard_update (title, note, status, a forged ownerWords) in a later owner turn and directly, then done and the owner\'s Reopen, never change ownerWords', async (tb) => {
  const said = marker('original')
  const [id] = createdIds((await turnAdding(tb, [text(said)], [{ tasks: [item('edited')] }])).results[0], 1)
  const expected = [text(said)]
  const later = marker('later owner turn')
  const edit = await tb.call('scriptedTurn', { sessionId: tb.manager, content: [text(later)], scripts: [[{ tool: TOOL.update, args: { id, title: FIXTURE.title('renamed'), note: 'fbtest note ' + later } }]] })
  assert.ok(edit.results.length === 1 && parse(edit.results[0].text).ok === true, 'the model\'s update succeeded: ' + json(edit))
  await expectWords(tb, [id], expected, 'after update in a later owner turn')
  await tb.ok(TOOL.update, { id, status: STATUS.blocked, block: AUTHORED.block })
  await expectWords(tb, [id], expected, 'after status blocked')
  const forged = marker('forged update')
  await tb.tool(TOOL.update, { id, [OWNER_WORDS]: [text(forged)] })
  await expectWords(tb, [id], expected, 'after an update naming ownerWords')
  assert.ok(!(await boardState(tb)).text.includes(forged), 'the forged text is nowhere on the board')
  await reopenTask(tb, id)
  await tb.quiet()
  await expectWords(tb, [id], expected, 'after done and the owner\'s Reopen')
  assert.ok(!json(await ownerWordsOf(tb, id)).includes(later))
})

// ================================================================= a core without the member
const noMember = sharedWorld('tb-owner-words-nomember', { env: { [FAKE_CORE.ownerInputNoMemberEnv]: '1' } })
row(noMember, 'T05-DT-3', 'member missing', 'a core without manager.ownerInputBlocks: taskboard_add in an owner turn answers ' + CODE.unavailable + ' and creates nothing', async (tb) => {
  await refusedUnavailable(tb, 'no member')
})
