import assert from 'node:assert/strict'
import { test } from 'node:test'
import { source } from './support/source.mjs'
import { VERDICT, world } from './fixtures.mjs'
import { MANAGER_ID } from './host.mjs'
const { createRulesRepository, mountRules } = await source('src/rules.js')

const RULE = 'Wake for confirmed changes to my "fixture" appointment.'
const DIFFERENT = 'Wake for updates from the synthetic ticket queue.'
const OTHER_ID = 'fixture-other-session'
const LONG_IDENTITY = '会'.repeat(300) // 900 UTF-8 bytes
const SET = 'mail_triage_set_rules'
const GET = 'mail_triage_get_rules'
const REQUIRED = { ok: false, code: 'owner-confirmation-required' }
const NOT_MANAGER = { ok: false, code: 'not-manager' }
const EMPTY = Object.freeze({ instruction: '', revision: 0 })
const FIRST = Object.freeze({ instruction: RULE, revision: EMPTY.revision + 1 })
const payload = (instruction = RULE, expectedRevision = EMPTY.revision) => ({ instruction, expectedRevision })
const confirmation = ({ instruction, expectedRevision }) => 'Confirm mail triage rule revision ' + expectedRevision + ': ' + JSON.stringify(instruction)
const event = (text, { source = 'user', id = 'message-1', extra = [], rpcId = id, principal } = {}) => ({
  type: 'user/message', surfaceOp: 'append', data: { id, source: { kind: source, rpcId, ...(principal && { principal }) }, content: [{ type: 'text', text }, ...extra] },
})
const begin = { type: 'turn/start' }
const end = { type: 'turn/end' }
const splice = (message, target = 'next-turn') => ({ type: 'agent/inbox/spliced',
  data: { target, start: 0, inserted: [structuredClone(message.data)] } })
const opening = (message) => [splice(message), begin, message]
const confirm = (input = payload(), options) => event(confirmation(input), options)
// The marker is the owner prompt identity, so a replay is the same session + rpcId confirming the
// current revision; it must be refused whichever of the revision and marker checks runs first.
const replayOf = (rules) => payload(DIFFERENT, rules.revision)

/** The two manager tools over `repository`; the live session's history is whatever the case sets. */
function boundary(repository, { sessionId = MANAGER_ID } = {}) {
  const tools = new Map()
  let events = []
  let activeId = sessionId
  const manager = { sessionId: () => activeId }
  const live = { session: { id: sessionId, snapshotEvents: () => [...events] } }
  const mount = (rules) => mountRules({ tools: { register(tool) { tools.set(tool.name, tool) } } }, live, manager, rules)
  mount(repository)
  assert.ok(tools.has(GET) && tools.has(SET), 'mounts both public manager tools')
  return {
    live, mount,
    events(input) { events = input },
    notActive() { activeId = OTHER_ID },
    set: (input, agent = live) => tools.get(SET).execute(input, { agent }),
    get: () => tools.get(GET).execute({}, { agent: live }),
  }
}

/** Refusals never reach storage: a spy repository records any write attempt. */
function spied() {
  const writes = []
  return { writes, repository: { get: () => EMPTY, async set(request) { writes.push(request); return { ok: true, rules: FIRST } } } }
}

/** A disk-backed repository whose tools are remounted on the reopened store. */
async function durable(t, options) {
  const w = await world(t)
  const b = boundary(createRulesRepository(w.store), options)
  return { w, b, async reopen() { await w.reopen(); b.mount(createRulesRepository(w.store)) } }
}

const editable = confirm()
const ordinary = event('ordinary owner message', { id: 'message-2' })
const refusals = [
  ['no current owner message', []],
  ['untrusted source', opening(confirm(payload(), { source: 'plugin' }))],
  ['non-owner principal', opening(confirm(payload(), { principal: { kind: 'share-viewer' } }))],
  ['missing browser prompt identity', opening(confirm(payload(), { rpcId: '' }))],
  ['message with no opening next-turn record', [begin, confirm()]],
  ['same identity with changed text', [splice({ ...editable, data: { ...editable.data, content: ordinary.data.content } }), begin, editable]],
  ['approximate request', opening(event(RULE))],
  ['different text', opening(confirm(payload(DIFFERENT)))],
  ['different revision', opening(confirm(payload(RULE, 1)))],
  ['extra trailing whitespace', opening(event(confirmation(payload()) + ' '))],
  ['confirmation with additional content', opening(confirm(payload(), { extra: [{ type: 'text', text: 'Additional text' }] }))],
  ['already closed turn', [...opening(confirm()), end]],
  ['earlier turn', [...opening(confirm()), end, ...opening(ordinary)]],
  ['confirmation injected later in turn', [...opening(ordinary), splice(confirm(), 'steer'), confirm()]],
  ['replayed message identity', [...opening(confirm()), end, ...opening(confirm())]],
]

test('rule tool refuses every history that is not the owner\'s exact current-turn confirmation', async () => {
  for (const [label, events] of refusals) {
    const { writes, repository } = spied()
    const b = boundary(repository)
    b.events(events)
    assert.deepEqual(await b.set(payload()), REQUIRED, label)
    assert.deepEqual(writes, [], label + ' writes nothing')
  }
})

test('rule tool checks the execution agent and active manager', async () => {
  const { writes, repository } = spied()
  const b = boundary(repository)
  b.events(opening(confirm()))
  assert.deepEqual(await b.set(payload(), { session: b.live.session }), NOT_MANAGER, 'lookalike agent is not the scoped agent')
  assert.deepEqual(await b.get(), { ok: true, rules: EMPTY })
  b.notActive()
  assert.deepEqual(await b.set(payload()), NOT_MANAGER, 'former manager is not active')
  assert.deepEqual(await b.get(), NOT_MANAGER)
  assert.deepEqual(writes, [])
})

test('exact current owner confirmation commits one revision and becomes the durable classifier criteria', async (t) => {
  const { w, b, reopen } = await durable(t)
  b.events(opening(confirm()))
  const written = await b.set(payload())
  assert.deepEqual(written, { ok: true, rules: FIRST })
  assert.deepEqual(await b.get(), written, 'read tool exposes committed rules')
  assert.equal((await b.set(payload())).ok, false, 'confirmation cannot be used twice')
  b.events(opening(confirm(payload(), { id: 'message-2', principal: { kind: 'owner' } })))
  assert.deepEqual(await b.set(payload()), { ok: false, code: 'revision-conflict' }, 'genuine but stale owner confirmation cannot overwrite')
  await reopen()
  assert.deepEqual(await b.get(), written)
  await w.tick()
  w.add(1, { answer: VERDICT.match })
  assert.equal((await w.after()).counts.eligible, 1)
  assert.deepEqual(w.calls.classify[0].rules, FIRST)
})

for (const [label, sessionId, rpcId] of [
  ['session id', LONG_IDENTITY, undefined],
  ['prompt rpcId', MANAGER_ID, LONG_IDENTITY],
]) {
  test('a confirmation with a long multibyte ' + label + ' saves, keeps the store readable and cannot be replayed', async (t) => {
    const { b, reopen } = await durable(t, { sessionId })
    const identity = rpcId === undefined ? undefined : { rpcId }
    b.events(opening(confirm(payload(), identity)))
    assert.deepEqual(await b.set(payload()), { ok: true, rules: FIRST })
    await assert.doesNotReject(reopen(), 'a successful save leaves the account store readable')
    b.events(opening(confirm(replayOf(FIRST), identity)))
    assert.deepEqual(await b.set(replayOf(FIRST)), REQUIRED)
    assert.deepEqual(await b.get(), { ok: true, rules: FIRST })
  })
}

test('a raw confirmation marker written by the previous release still refuses the same owner prompt', async (t) => {
  const { w, b, reopen } = await durable(t)
  await w.store.change((draft) => {
    draft.rules = { ...FIRST }
    draft.lastRuleConfirmation = JSON.stringify([MANAGER_ID, editable.data.source.rpcId])
  })
  await reopen()
  b.events(opening(confirm(replayOf(FIRST))))
  assert.deepEqual(await b.set(replayOf(FIRST)), REQUIRED)
  assert.deepEqual(await b.get(), { ok: true, rules: FIRST })
})
