import test from 'node:test'
import assert from 'node:assert/strict'
import { allocateShareBudgets, computePressureBudget } from '../src/budget.js'
import { selectCompactableRangeByTurns } from '../src/engine.js'
import { buildRecentTurnsSection, buildUserWordsSection, collectHumanUserTexts } from '../src/transcript.js'
import { FakeAgent, FakeSession, FakeTokenMeter, defaultSummary, makeEngine, tempRuntime } from './support/fakes.js'

const meter = new FakeTokenMeter()
const signal = () => new AbortController().signal
const summaryText = result => result.summary.map(block => block.text).join('')

function buildToolSession({ turns = 8, outputChars = 600 } = {}) {
  const session = new FakeSession()
  session.addSystem()
  for (let turn = 1; turn <= turns; turn += 1) {
    session.addTurn({
      user: `第 ${turn} 轮真实用户指令 QUOTE-T${turn}：核对文件。`,
      assistant: `第 ${turn} 轮最终答复 ANSWER-T${turn}。`,
      toolSteps: [
        { tool: 'read', args: { path: `docs/${turn}.md` }, output: `RAW_TOOL_PAYLOAD_T${turn}_` + '数'.repeat(outputChars) },
        { tool: 'run_code', output: `RAW_RUN_CODE_T${turn}_` + '码'.repeat(outputChars) },
      ],
    })
  }
  return session
}

test('multi-step tool turns stay whole on the surface and never split tool-call/result pairs', async t => {
  const rt = tempRuntime(t)
  const session = buildToolSession({ turns: 8, outputChars: 900 })
  const measurement = meter.measure(session)
  const range = selectCompactableRangeByTurns(session, measurement, 1_500)
  assert.notEqual(range, null)
  const retained = session.surface.nodes.filter(seq => seq > range.end)
  const retainedEvents = retained.map(seq => session.eventAt(seq))
  for (let turn = 1; turn <= 8; turn += 1) {
    const userSeq = session.events.find(event => event.type === 'user/message' && JSON.stringify(event.data).includes(`QUOTE-T${turn}：`))?.seq
    const answerSeq = session.events.find(event => event.type === 'assistant/message' && JSON.stringify(event.data).includes(`ANSWER-T${turn}。`))?.seq
    assert.ok(userSeq !== undefined && answerSeq !== undefined)
    const kept = retained.includes(userSeq)
    assert.equal(retained.includes(answerSeq), kept, `turn ${turn} must be kept or compacted as a whole`)
    if (kept) {
      const callEvents = session.events.filter(event => event.type === 'assistant/message' && event.data.message.content.some(block => block.type === 'tool-call') && event.seq > userSeq && event.seq < answerSeq)
      assert.equal(callEvents.length, 2)
      for (const call of callEvents) {
        const callId = call.data.message.content.find(block => block.type === 'tool-call').id
        const resultEvent = session.events.find(event => event.type === 'tool/result' && event.data.message.toolCallId === callId)
        assert.ok(retained.includes(resultEvent.seq), `tool result ${callId} must survive with its call`)
      }
    }
  }

  const { engine } = makeEngine({ runtime: rt, contextWindow: 12_000, defaultMaxTokens: 1_000 })
  const result = await engine.compactNow(new FakeAgent(session), signal())
  assert.notEqual(result, null)
  const survivors = new Set(session.surface.nodes)
  for (const seq of result.shadowedSeqs) assert.equal(survivors.has(seq), false)
  const liveToolResults = session.surface.nodes.map(seq => session.eventAt(seq)).filter(event => event.type === 'tool/result')
  assert.ok(liveToolResults.length > 0)
  assert.ok(session.events.some(event => event.type === 'compaction/end' && event.data.error === undefined))
})

test('recentTurns renders tool calls/results as compact markers, never as verbatim user words', () => {
  const session = buildToolSession({ turns: 3, outputChars: 1200 })
  session.addUser('任务板注入：请勿当作用户原话', { kind: 'fishball-taskboard' })
  const plan = computePressureBudget(22_000, 1_000)
  const shares = allocateShareBudgets(plan.rebuildBudget)
  const recent = buildRecentTurnsSection(session, meter, shares.recentTurns)
  assert.match(recent, /\[tool-call read\]/)
  assert.match(recent, /\[tool-call run_code\]/)
  assert.match(recent, /tool: \[tool-result callId=call-\d+-\d+ chars=\d+\]/)
  assert.doesNotMatch(recent, /RAW_TOOL_PAYLOAD/)
  assert.doesNotMatch(recent, /RAW_RUN_CODE/)
  assert.doesNotMatch(recent, /user: \[tool-result/)
  assert.doesNotMatch(recent, /任务板注入/)

  const human = collectHumanUserTexts(session, recent)
  assert.equal(human.length, 0, 'all three human quotes are already in recentTurns and injected notices are excluded')
  const withoutRecent = buildUserWordsSection(session, meter, shares.userWords, '')
  assert.match(withoutRecent, /QUOTE-T1：核对文件。/)
  assert.match(withoutRecent, /QUOTE-T3：核对文件。/)
  assert.doesNotMatch(withoutRecent, /RAW_TOOL_PAYLOAD/)
  assert.doesNotMatch(withoutRecent, /任务板注入/)

  const compactedEarly = new FakeSession()
  compactedEarly.addSystem()
  compactedEarly.addTurn({ user: '最早原话 EARLY_KEEP：不要修改正式配置，只做隔离测试。', assistant: '收到' })
  for (let turn = 2; turn <= 6; turn += 1) compactedEarly.addTurn({ user: `后续 T${turn}`, assistant: `答 ${turn}` })
  compactedEarly.addUser('系统通知不应混入', { kind: 'compact-checkpoint' })
  const userSection = buildUserWordsSection(compactedEarly, meter, shares.userWords, '')
  assert.match(userSection, /最早原话 EARLY_KEEP：不要修改正式配置，只做隔离测试。/)
  assert.doesNotMatch(userSection, /系统通知不应混入/)
})

test('context-overflow with real tool/result surface nodes still routes through six-part rebuild', async t => {
  const rt = tempRuntime(t)
  const session = buildToolSession({ turns: 6, outputChars: 700 })
  session.addTurn({ user: '当前开放轮：继续读', open: true, toolSteps: [{ tool: 'read', output: '当前工具结果_' + '临'.repeat(300) }] })
  const { engine, llm } = makeEngine({ runtime: rt, contextWindow: 20_000, defaultMaxTokens: 1_000 })
  const result = await engine.compactIfNeeded(new FakeAgent(session), 'context-overflow', signal())
  assert.notEqual(result, null)
  assert.equal(llm.calls.length, 1)
  const text = summaryText(result)
  for (const key of ['summary', 'recentTurns', 'userWords', 'ledger', 'spaces', 'status']) {
    assert.match(text, new RegExp(`part="${key}"`))
  }
  assert.ok(session.events.some(event => event.type === 'compaction/end' && event.data.error === undefined))
})
