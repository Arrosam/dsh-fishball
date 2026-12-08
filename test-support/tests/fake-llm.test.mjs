/**
 * dsh-test-support ./fake-llm and ./fake-llm-constants, from the README row and the module's documented behaviour.
 * Techniques: EP over script step kinds (text, tool call, raw arguments, fail, max-tokens, streamed text),
 * BVA on `deltas` (0/1/2/n > length) and the empty script, a decision table for the answer order
 * (queue, approval plan, question plan, marker, plain text), state transitions for plans used once and
 * queues drained, and the DSH row built over a caller-supplied base class (no DSH needed).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { FAKE, FAKE_LLM, REQUEST_PLACEHOLDER, chunksFor, fakeLlmRow, model } from 'dsh-test-support/fake-llm'

const S = Object.freeze({ a: 'sess-a', b: 'sess-b' })
const user = (text) => ({ role: 'user', content: text })
const ask = (sessionId, ...texts) => ({ sessionId, messages: texts.map(user) })
const collect = async (iterable) => { const out = []; for await (const c of iterable) out.push(c); return out }
const reset = () => {
  model.requests.length = 0; model.aux.length = 0; model.queues.clear(); model.plans.length = 0
  model.questionPlans.length = 0; model.markers.clear(); delete model.holds; delete model.holdNth; delete model.compactionFails
}
class BaseAdapter {}

test('FLM-CH-EP-01 a text step is one block with its text, then usage and a stop finish', () => {
  const out = chunksFor([{ text: 'hi' }])
  assert.deepEqual(out.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  assert.equal(out[1].text, 'hi')
  assert.deepEqual(out.at(-1).reason, { kind: 'stop' })
  assert.deepEqual(out.at(-2).usage, { inputTokens: 10, outputTokens: 5 })
})

test('FLM-CH-EP-02 a tool step carries its id and JSON arguments and finishes with tool-calls; rawArgs are passed verbatim', () => {
  const [, delta, end, , finish] = chunksFor([{ tool: 't', args: { x: 1 }, id: 'c1' }])
  assert.equal(delta.id, 'c1'); assert.equal(delta.name, 't'); assert.equal(delta.argumentsDelta, '{"x":1}')
  assert.deepEqual(end.block, { type: 'tool-call', id: 'c1', name: 't', arguments: '{"x":1}' })
  assert.deepEqual(finish.reason, { kind: 'tool-calls' })
  const raw = chunksFor([{ tool: 't', rawArgs: '{bad' }])
  assert.equal(raw[1].argumentsDelta, '{bad')
  assert.match(raw[1].id, /^call_/)
})

test('FLM-CH-EP-03 fail finishes with an error code; max-tokens finishes with that kind', () => {
  assert.deepEqual(chunksFor([{ fail: 'E1' }]).at(-1).reason, { kind: 'error', failure: { message: FAKE_LLM.failureMessage, code: 'E1' } })
  assert.deepEqual(chunksFor([{ text: 'x', finish: 'max-tokens' }]).at(-1).reason, { kind: 'max-tokens' })
})

test('FLM-CH-BVA-01 deltas: 0 and 1 give one piece, 2 splits, more than the length gives one per character; pieces rejoin; delayMs rides on each piece', () => {
  const pieces = (step) => chunksFor([step]).filter((c) => c.type === 'text-delta')
  assert.equal(pieces({ text: 'abcd', deltas: 0 }).length, 1)
  assert.equal(pieces({ text: 'abcd', deltas: 1 }).length, 1)
  assert.deepEqual(pieces({ text: 'abcd', deltas: 2 }).map((c) => c.text), ['ab', 'cd'])
  assert.equal(pieces({ text: 'abc', deltas: 9 }).length, 3)
  assert.equal(pieces({ text: 'abcd', deltas: 2 }).map((c) => c.text).join(''), 'abcd')
  assert.ok(pieces({ text: 'abcd', deltas: 2, delayMs: 5 }).every((c) => c.fbtestDelayMs === 5))
})

test('FLM-CH-BVA-02 an empty script yields only usage and a stop finish; later steps take later block indexes', () => {
  assert.deepEqual(chunksFor([]).map((c) => c.type), ['usage', 'finish'])
  const starts = chunksFor([{ text: 'a' }, { tool: 't' }]).filter((c) => c.type === 'block-start')
  assert.deepEqual(starts.map((c) => [c.index, c.blockType]), [[0, 'text'], [1, 'tool-call']])
})

test('FLM-ROW-EP-01 the row is built over the caller\'s base class and names the llm plugin', () => {
  const row = fakeLlmRow(BaseAdapter)
  assert.equal(row.name, FAKE_LLM.name)
  assert.deepEqual(row.inject, ['llm'])
  assert.ok(new row.FakeAdapter() instanceof BaseAdapter)
  assert.equal(typeof row.apply, 'function')
})

test('FLM-ROW-DT-01 answers: the session queue first, then plain text; queues are per session and drain', async (t) => {
  reset(); t.after(reset)
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  model.queue(S.a, [{ text: 'one' }], [{ text: 'two' }])
  const text = async (id) => (await collect(adapter.stream(ask(id, 'q')))).find((c) => c.type === 'text-delta')?.text
  assert.equal(await text(S.b), FAKE_LLM.plainText)
  assert.equal(await text(S.a), 'one')
  assert.equal(await text(S.a), 'two')
  assert.equal(await text(S.a), FAKE_LLM.plainText)
  assert.equal(model.requests.length, 4)
})

test('FLM-ROW-DT-02 an approval plan answers once with answer_approval for the newest request id of its session', async (t) => {
  reset(); t.after(reset)
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  model.plans.push({ sessionId: S.a, needle: 'NEEDLE', args: { decision: 'allow' }, callId: 'cp' })
  const options = ask(S.a, '[permission request apr_00ff] NEEDLE', '[permission request apr_aa11] NEEDLE')
  const first = await collect(adapter.stream(options))
  const call = first.find((c) => c.type === 'tool-call-delta')
  assert.equal(call.name, 'answer_approval'); assert.equal(call.id, 'cp')
  assert.deepEqual(JSON.parse(call.argumentsDelta), { request_id: 'apr_aa11', decision: 'allow' })
  assert.equal(model.plans[0].used.requestId, 'apr_aa11')
  const again = await collect(adapter.stream(options))
  assert.equal(again.find((c) => c.type === 'text-delta').text, FAKE_LLM.plainText)
  assert.equal((await collect(adapter.stream(ask(S.b, '[permission request apr_00ff] NEEDLE')))).some((c) => c.name === 'answer_approval'), false)
})

test('FLM-ROW-DT-03 a question plan answers with answer_question for the question id; a marker script answers other sessions, not `except`', async (t) => {
  reset(); t.after(reset)
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  model.questionPlans.push({ sessionId: S.a, needle: 'QN', args: { answer: 'yes' } })
  const q = (await collect(adapter.stream(ask(S.a, 'QN qst_ab-12')))).find((c) => c.type === 'tool-call-delta')
  assert.deepEqual([q.name, JSON.parse(q.argumentsDelta)], ['answer_question', { question_id: 'qst_ab-12', answer: 'yes' }])
  model.markers.set('MARK', { except: S.a, script: [[{ text: 'marked' }]], sessions: new Set() })
  assert.equal((await collect(adapter.stream(ask(S.a, 'MARK')))).find((c) => c.type === 'text-delta').text, FAKE_LLM.plainText)
  assert.equal((await collect(adapter.stream(ask(S.b, 'MARK')))).find((c) => c.type === 'text-delta').text, 'marked')
  assert.ok(model.markers.get('MARK').sessions.has(S.b))
  assert.equal((await collect(adapter.stream(ask(S.b, 'MARK')))).find((c) => c.type === 'text-delta').text, FAKE_LLM.plainText)
})

test('FLM-ROW-EP-02 REQUEST_PLACEHOLDER becomes the newest apr id in the conversation, or apr_none without one', async (t) => {
  reset(); t.after(reset)
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  const script = [{ tool: 'x', args: { id: REQUEST_PLACEHOLDER, keep: 'k' } }]
  model.queue(S.a, script, script)
  const args = async (o) => JSON.parse((await collect(adapter.stream(o))).find((c) => c.type === 'tool-call-delta').argumentsDelta)
  assert.deepEqual(await args(ask(S.a, 'see apr_01 then apr_0a')), { id: 'apr_0a', keep: 'k' })
  assert.deepEqual(await args(ask(S.a, 'nothing here')), { id: FAKE_LLM.noRequest, keep: 'k' })
})

test('FLM-ROW-ST-01 auxiliary calls are recorded apart and never take a scripted answer; compaction can be made to fail', async (t) => {
  reset(); t.after(reset)
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  model.queue(S.a, [{ text: 'scripted' }])
  const title = await collect(adapter.stream({ ...ask(S.a, 'hello'), purpose: 'title' }))
  assert.equal(title.find((c) => c.type === 'text-delta').text, FAKE_LLM.titleText)
  const summary = await collect(adapter.stream({ ...ask(S.a, 'hello'), purpose: 'compaction' }))
  assert.equal(summary.find((c) => c.type === 'text-delta').text, FAKE_LLM.summaryText)
  model.compactionFails = true
  assert.equal((await collect(adapter.stream({ ...ask(S.a, 'hello'), purpose: 'compaction' }))).some((c) => c.type === 'text-delta'), false)
  assert.equal(model.aux.length, 3); assert.equal(model.requests.length, 0)
  assert.equal((await collect(adapter.stream(ask(S.a, 'real')))).find((c) => c.type === 'text-delta').text, 'scripted')
})

test('FLM-ROW-ST-02 a held session request stays open until its resolver is called; the request is digested JSON-safe', async (t) => {
  reset(); t.after(reset)
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  model.holds = new Map([[S.a, null]])
  let done = false
  const run = collect(adapter.stream(ask(S.a, 'held'))).then((c) => { done = true; return c })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(done, false)
  assert.equal(typeof model.holds.get(S.a), 'function')
  model.holds.get(S.a)()
  await run
  assert.equal(done, true)
  assert.equal(model.requests[0].sessionId, S.a)
  assert.doesNotThrow(() => JSON.stringify(model.requests[0]))
})

test('FLM-ROW-EP-03 the adapter lists its models and resolves one with the provider, a name and its window; unknown lookups fail by switch', async (t) => {
  reset(); t.after(() => { delete model.lookupFailure.x; reset() })
  const adapter = new (fakeLlmRow(BaseAdapter).FakeAdapter)()
  const listed = await adapter.listModels()
  assert.ok(listed.some((m) => m.id === FAKE.model && m.provider === FAKE.provider))
  const one = await adapter.resolveModel(FAKE.provider, FAKE.model)
  assert.equal(one.id, FAKE.model); assert.deepEqual(one.inputModalities, ['text'])
  model.lookupFailure.x = 'throw'
  await assert.rejects(adapter.resolveModel(FAKE.provider, 'x'), /lookup failure for x/)
})

test('FLM-MEM-EP-01 the state object is shared on globalThis', () => {
  assert.equal(globalThis.__fbtestModel, model)
})
