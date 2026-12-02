import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountRules } from '../src/rules.js'
import { world, VERDICT } from './fixtures.mjs'

const RULE = 'Wake for confirmed changes to my "fixture" appointment.'
const DIFFERENT = 'Wake for updates from the synthetic ticket queue.'
const MANAGER_ID = 'fixture-manager'
const OTHER_ID = 'fixture-other-session'
const SET = 'mail_triage_set_rules'
const GET = 'mail_triage_get_rules'
const REQUIRED = { ok: false, code: 'owner-confirmation-required' }
const NOT_MANAGER = { ok: false, code: 'not-manager' }
const EMPTY = { instruction: '', revision: 0 }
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

async function boundary(t) {
  const w = await world(t)
  const tools = new Map()
  let events = []
  let activeId = MANAGER_ID
  const manager = { sessionId: () => activeId }
  const live = { session: { id: MANAGER_ID, snapshotEvents: () => [...events] } }
  mountRules({ tools: { register(tool) { tools.set(tool.name, tool) } } }, live, manager, w.shadow)
  assert.ok(tools.has(GET) && tools.has(SET), 'mounts both public manager tools')
  return {
    w, live,
    events(input) { events = input },
    notActive() { activeId = OTHER_ID },
    set: (input, agent = live) => tools.get(SET).execute(input, { agent }),
    get: () => tools.get(GET).execute({}, { agent: live }),
  }
}

const editable = confirm()
const ordinary = event('ordinary owner message', { id: 'message-2' })
const rows = [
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

for (const [label, events] of rows) {
  test('rule tool refuses ' + label, async (t) => {
    const b = await boundary(t)
    b.events(events)
    assert.deepEqual(await b.set(payload()), REQUIRED)
    assert.deepEqual(await b.w.shadow.getRules(), EMPTY)
  })
}

test('rule tool checks the execution agent and active manager', async (t) => {
  const b = await boundary(t)
  b.events(opening(confirm()))
  assert.deepEqual(await b.set(payload(), { session: b.live.session }), NOT_MANAGER, 'lookalike agent is not the scoped agent')
  b.notActive()
  assert.deepEqual(await b.set(payload()), NOT_MANAGER, 'former manager is not active')
  assert.deepEqual(await b.w.shadow.getRules(), EMPTY)
})

test('exact current owner confirmation commits one revision and becomes the durable classifier criteria', async (t) => {
  const b = await boundary(t)
  b.events(opening(confirm()))
  const written = await b.set(payload())
  assert.deepEqual(written, { ok: true, rules: { instruction: RULE, revision: 1 } })
  assert.deepEqual(await b.get(), written, 'read tool exposes committed rules')
  assert.equal((await b.set(payload())).ok, false, 'confirmation cannot be used twice')
  b.events(opening(confirm(payload(), { id: 'message-2', principal: { kind: 'owner' } })))
  assert.deepEqual(await b.set(payload()), { ok: false, code: 'revision-conflict' }, 'genuine but stale owner confirmation cannot overwrite')
  await b.w.reopen()
  assert.deepEqual(await b.w.shadow.getRules(), written.rules)
  await b.w.tick()
  b.w.add(1, { answer: VERDICT.match })
  assert.equal((await b.w.after()).counts.eligible, 1)
  assert.deepEqual(b.w.calls.classify[0].rules, written.rules)
})
