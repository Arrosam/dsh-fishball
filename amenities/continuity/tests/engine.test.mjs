import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { allocateShareBudgets, computePressureBudget } from '../src/budget.js'
import { verifyReplacementSize, verifySectionCompleteness } from '../src/verify.js'
import { SegmentCompactionEngine } from '../src/engine.js'
import { FakeAgent, FakeSession, buildRichSession, defaultSummary, makeEngine, tempRuntime } from './support/fakes.js'

const signal = () => new AbortController().signal
const summaryText = result => result.summary.map(block => block.text).join('')
const surfaceOriginalTexts = session => session.surface.nodes.map(seq => {
  const event = session.eventAt(seq)
  if (event.type !== 'user/message' && event.type !== 'assistant/message') return ''
  const message = session.deriveEventMessage(event)
  return message.content.map(block => block.text ?? '').join('')
})

function tinyBoard() {
  return {
    revision: 12,
    projects: [{ id: 'p_demo', name: '演示项目' }],
    tasks: [{ id: 't_demo', kind: 'work', project_id: 'p_demo', title: '隔离演练任务可见', status: 'in_progress', version: 6, note: '只写演练目录', createdAt: 1, updatedAt: 2 }],
    memos: [{ id: 'm_demo', text: '压缩生存包：先读简报再回读原文。', createdAt: 5 }],
    bindings: [{ taskId: 't_demo', sessionId: 'session-worker-demo', title: 'Worker', endedAt: null }],
  }
}

function tinyBrief(revision = 1) {
  return [
    '---',
    'project: "demo"',
    'title: "演示项目"',
    `revision: ${revision}`,
    'space_id: "p_demo"',
    '---',
    '# Brief｜演示项目',
    '## 1. 目标', '隔离验证六段预算。',
    '## 2. 现状', '- **阶段**：预算联调',
    '## 3. 已定约定', '只读正式 profile。',
    '## 4. 用户原话', '见原话指针。',
    '## 5. 交付物与证据路径', '独立插件目录。',
    '## 6. 待办与阻塞', '等待重启窗口批准。',
    '## 7. 风险与未验项', '真实 profile 未装。',
    '',
  ].join('\n')
}

test('automatic pressure uses exact 0.6E, produces all six bounded shares, and commits a smaller surface', async t => {
  const rt = tempRuntime(t, {
    taskboard: tinyBoard(), briefs: { '演示项目.md': tinyBrief(2) },
    ledger: [{ seq: 1, op_id: 'op-1', scope: 'global', kind: 'constraint', status: 'active', summary: 'LEDGER_VISIBLE_77: keep runtime data read-only by default', detail: 'fixture' }],
  })
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const { engine, llm, meter } = makeEngine({ runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000 })
  const beforeNodes = [...session.surface.nodes]
  const beforeTotal = meter.measure(session).totalTokens
  const plan = computePressureBudget(22_000, 1_000)
  assert.equal(plan.softThreshold, 12_600)
  assert.ok(beforeTotal >= plan.softThreshold)
  const result = await engine.compactIfNeeded(new FakeAgent(session), 'pressure', signal())
  assert.notEqual(result, null)
  assert.equal(llm.calls.length, 1)
  assert.equal(llm.calls[0].purpose, 'compaction')
  assert.equal(llm.calls[0].provider, 'fake')
  assert.match(llm.calls[0].messages.at(-1).content[0].text, /下一步与检索词/)
  const text = summaryText(result)
  const allocations = allocateShareBudgets(plan.rebuildBudget)
  const checked = verifySectionCompleteness(text, allocations, meter)
  assert.deepEqual(checked.parts.map(part => part.key), ['summary', 'recentTurns', 'userWords', 'ledger', 'spaces', 'status'])
  assert.ok(meter.measure(session).totalTokens < plan.softThreshold)
  assert.ok(result.shadowedSeqs.length > 0 && result.shadowedSeqs.length < beforeNodes.length)
  assert.match(text, /LEDGER_VISIBLE_77/)
  assert.match(text, /隔离演练任务可见/)
  assert.match(text, /预算联调/)
  const successful = session.events.filter(event => event.type === 'compaction/end')
  assert.equal(successful.length, 1)
  assert.equal(successful[0].data.error, undefined)
  assert.equal(session.events.filter(event => event.type === 'compaction/summary').length, 1)
  // The checkpoint is a standard correlated replacement user message.
  const replacements = session.events.filter(event => event.type === 'compaction/summary')
  assert.equal(replacements[0].data.shadowedSeqs.length, result.shadowedSeqs.length)
  const replacement = session.events.find(event => event.type === 'user/message' && event.data?.source?.kind === 'compact-checkpoint')
  assert.ok(replacement)
  assert.equal(replacement.data.source.compactionId, result.compactionId)
})

test('below S returns null without LLM call or mutation', async t => {
  const rt = tempRuntime(t)
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const { engine, llm } = makeEngine({ runtime: rt, contextWindow: 100_000, defaultMaxTokens: 1_000 })
  const eventCount = session.events.length
  assert.equal(await engine.compactIfNeeded(new FakeAgent(session), 'pressure', signal()), null)
  assert.equal(llm.calls.length, 0)
  assert.equal(session.events.length, eventCount)
})

test('context-overflow still delegates to official recovery and six-part hook', async t => {
  const rt = tempRuntime(t)
  const session = buildRichSession({ turns: 12, openLast: true, chars: 400 })
  const { engine, llm, meter } = makeEngine({ runtime: rt, contextWindow: 20_000, defaultMaxTokens: 1_000 })
  const result = await engine.compactIfNeeded(new FakeAgent(session), 'context-overflow', signal())
  assert.notEqual(result, null)
  assert.equal(llm.calls.length, 1)
  const allocations = allocateShareBudgets(computePressureBudget(20_000, 1_000).rebuildBudget)
  verifySectionCompleteness(summaryText(result), allocations, meter)
  assert.ok(meter.measure(session).totalTokens < 20_000)
  assert.ok(session.events.some(event => event.type === 'compaction/end' && event.data.error === undefined))
})

test('manual /compact and heartbeat compactNow retain whole recent turns plus early verbatim user words', async t => {
  const rt = tempRuntime(t, { taskboard: tinyBoard(), briefs: { '演示项目.md': tinyBrief(1) } })
  const session = new FakeSession()
  session.addSystem()
  for (let turn = 1; turn <= 22; turn += 1) {
    const user = turn === 1
      ? 'EARLY-QUOTE-ORIGINAL：Keep this check isolated and do not change the real configuration.'
      : `早期原话 TURN-${String(turn).padStart(2, '0')}：` + '嗯'.repeat(1800)
    const assistant = `助手记录 TURN-${String(turn).padStart(2, '0')}：已隔离核对。` + '好'.repeat(1800)
    session.addTurn({ user, assistant })
  }
  const originalNodes = [...session.surface.nodes]
  const { engine, llm, meter } = makeEngine({ runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000 })
  const result = await engine.compactNow(new FakeAgent(session), signal(), 'cmd-rehearsal-1')
  assert.notEqual(result, null)
  assert.equal(llm.calls.length, 1)
  assert.equal(result.sourceCommandId, 'cmd-rehearsal-1')
  const allocations = allocateShareBudgets(computePressureBudget(50_000, 1_000).rebuildBudget)
  const text = summaryText(result)
  verifySectionCompleteness(text, allocations, meter)
  assert.match(text, /EARLY-QUOTE-ORIGINAL：Keep this check isolated and do not change the real configuration\./)
  assert.ok(result.shadowedSeqs.length > 0)
  assert.ok(result.shadowedSeqs.length < originalNodes.filter(seq => session.eventAt(seq).type !== 'system/message').length)
  const survivors = new Set(session.surface.nodes)
  for (let turn = 11; turn <= 22; turn += 1) {
    const matching = session.events.filter(event => (event.type === 'user/message' || event.type === 'assistant/message')
      && JSON.stringify(event.data).includes(`TURN-${String(turn).padStart(2, '0')}`))
    assert.ok(matching.length >= 1)
    for (const event of matching) assert.ok(survivors.has(event.seq), `whole turn ${turn} must survive verbatim on surface`)
  }
  const early = session.events.find(event => event.type === 'user/message' && JSON.stringify(event.data).includes('EARLY-QUOTE-ORIGINAL'))
  assert.equal(survivors.has(early.seq), false)
  assert.ok(session.events.some(event => event.type === 'compaction/end' && event.data.error === undefined && event.data.turn === null && event.data.sourceCommandId === 'cmd-rehearsal-1'))
  const checkpoint = session.events.find(event => event.type === 'user/message' && event.data?.source?.kind === 'compact-checkpoint')
  assert.equal(checkpoint.data.source.sourceCommandId, 'cmd-rehearsal-1')
  assert.ok(meter.measure(session).totalTokens < 50_000)
})

test('invalid handoff headings fail closed: original surface remains, error end is journaled', async t => {
  const rt = tempRuntime(t)
  const session = buildRichSession({ turns: 22, chars: 1800 })
  const originalSurface = [...session.surface.nodes]
  const { engine } = makeEngine({ runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000, responder: () => '只有一段，没有五段标题。' })
  await assert.rejects(
    engine.compactNow(new FakeAgent(session), signal()),
    error => error instanceof Error && error.code === 'summary' && error.cause?.code === 'SUMMARY_SUBSECTIONS_MISSING',
  )
  assert.deepEqual(session.surface.nodes, originalSurface)
  assert.equal(session.events.filter(event => event.type === 'compaction/summary').length, 0)
  const start = session.events.find(event => event.type === 'compaction/start')
  const end = session.events.find(event => event.type === 'compaction/end')
  assert.ok(start && end)
  assert.ok(end.data.error !== undefined)
  assert.equal(end.data.compactionId, start.data.compactionId)
})

test('snapshot SHA-256 detects changed covered events and refuses commit', async t => {
  const rt = tempRuntime(t)
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const originalSurface = [...session.surface.nodes]
  let mutated = false
  const { engine } = makeEngine({
    runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000,
    responder: () => {
      if (!mutated) {
        mutated = true
        const event = session.events.find(item => item.type === 'user/message')
        const original = event.data.content[0].text
        // Same length: DSH's surface token snapshot remains equal, so only our content hash can catch this.
        session.events[event.seq] = { ...event, data: { ...event.data, content: [{ type: 'text', text: '篡' + original.slice(1) }] } }
      }
      return defaultSummary()
    },
  })
  await assert.rejects(engine.compactIfNeeded(new FakeAgent(session), 'pressure', signal()), error => error.code === 'SNAPSHOT_CHANGED')
  assert.deepEqual(session.surface.nodes, originalSurface)
  assert.equal(session.events.filter(event => event.type === 'compaction/summary').length, 0)
  assert.ok(session.events.at(-1).type === 'compaction/end' && session.events.at(-1).data.error !== undefined)
})

test('Brief revision change during LLM generation is stale and never committed', async t => {
  const board = tinyBoard()
  const rt = tempRuntime(t, { taskboard: board, briefs: { '演示项目.md': tinyBrief(1) } })
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const briefPath = path.join(rt.opsDir, 'Briefs', '演示项目.md')
  let mutated = false
  const originalSurface = [...session.surface.nodes]
  const { engine } = makeEngine({
    runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000,
    responder: () => {
      if (!mutated) {
        mutated = true
        fs.writeFileSync(briefPath, tinyBrief(2))
      }
      return defaultSummary()
    },
  })
  await assert.rejects(engine.compactIfNeeded(new FakeAgent(session), 'pressure', signal()), error => error.code === 'BRIEF_REVISION_STALE')
  assert.equal(mutated, true)
  assert.deepEqual(session.surface.nodes, originalSurface)
  assert.equal(session.events.filter(event => event.type === 'compaction/summary').length, 0)
})

test('oversized model summary is trimmed under its share while preserving final retrieval keywords', async t => {
  const rt = tempRuntime(t)
  const long = [
    '### 1. 目标与原话指针', '甲'.repeat(2500),
    '### 2. 已完成与证据', '乙'.repeat(1800),
    '### 3. 进行中与写集合', '丙'.repeat(1200),
    '### 4. 等待与未验', '丁'.repeat(800),
    '### 5. 下一步与检索词', '保留末尾检索词 SURVIVE_KEY_987，按 Briefs/ 回读原文。',
  ].join('\n')
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const { engine, meter } = makeEngine({ runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000, responder: () => long })
  const result = await engine.compactIfNeeded(new FakeAgent(session), 'pressure', signal())
  const text = summaryText(result)
  const allocations = allocateShareBudgets(computePressureBudget(22_000, 1_000).rebuildBudget)
  const checked = verifySectionCompleteness(text, allocations, meter)
  assert.ok(checked.parts[0].tokens <= allocations.summary)
  assert.match(text, /SURVIVE_KEY_987/)
  assert.match(text, /按摘要预算截断/)
})

test('hard replacement cap and strict shrink are enforced before any commit', async t => {
  const rt = tempRuntime(t)
  assert.doesNotThrow(() => verifyReplacementSize({ meter: {}, softThreshold: 1000, replacementTokens: 800, shadowedTokens: 801 }))
  assert.throws(() => verifyReplacementSize({ meter: {}, softThreshold: 1000, replacementTokens: 801, shadowedTokens: 999 }), error => error.code === 'REPLACEMENT_OVER_HARD_CAP')
  assert.throws(() => verifyReplacementSize({ meter: {}, softThreshold: 1000, replacementTokens: 500, shadowedTokens: 500 }), error => error.code === 'SUMMARY_NOT_SMALLER')

  const session = new FakeSession()
  session.addSystem('short')
  session.append('turn/start', { turn: 1 })
  session.addUser('短')
  session.addAssistant('收')
  const original = [...session.surface.nodes]
  const { engine } = makeEngine({ runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000 })
  await assert.rejects(engine.compactIfNeeded(new FakeAgent(session), 'context-overflow', signal()), error => error.code === 'SUMMARY_NOT_SMALLER')
  assert.deepEqual(session.surface.nodes, original)
  assert.equal(session.events.some(event => event.type === 'compaction/summary'), false)
})

test('engine refuses threshold drift and retainTokens=0; default policy is .6/.22', () => {
  assert.throws(() => makeEngine({ config: { thresholdRatio: 0.8 } }), error => error.code === 'INVALID_CONFIG')
  assert.throws(() => makeEngine({ config: { retainTokens: 0 } }), error => error.code === 'INVALID_CONFIG')
  assert.throws(() => makeEngine({ config: { modelPolicies: [{ provider: 'x', model: 'y', retainTokens: 0 }] } }), error => error.code === 'INVALID_CONFIG')
  const { engine } = makeEngine()
  assert.equal(engine.config.thresholdRatio, 0.6)
  assert.equal(engine.config.retainRatio, 0.22)
  assert.equal(engine.config.retainTokens, undefined)
})

test('model-switch pressure prices the destination window and refuses when no range fits below its S', async t => {
  const rt = tempRuntime(t, { taskboard: tinyBoard(), briefs: { '演示项目.md': tinyBrief(1) } })
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const { engine, llm, meter } = makeEngine({ runtime: rt, contextWindow: 100_000, defaultMaxTokens: 1_000 })
  llm.contextWindow = 22_000
  const switchedHeader = { ...session.requestHeader(), config: { provider: 'fake', model: 'fake-model' } }
  const result = await engine.compactPressure(new FakeAgent(session), switchedHeader, signal(), true)
  assert.notEqual(result, null)
  assert.equal(llm.calls.length, 1)
  const plan = computePressureBudget(22_000, 1_000)
  verifySectionCompleteness(summaryText(result), allocateShareBudgets(plan.rebuildBudget), meter)
  assert.ok(meter.measure(session).totalTokens < plan.softThreshold)

  const tiny = buildRichSession({ turns: 2, openLast: true, chars: 200 })
  llm.contextWindow = 1_000
  await assert.rejects(
    engine.compactPressure(new FakeAgent(tiny), switchedHeader, signal(), true),
    error => error.name === 'TargetPressureConfigError',
  )
})

test('capacity and retention guards fail closed once per target on step pressure and throw on model switch', async t => {
  const rt = tempRuntime(t)
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const warnings = []
  const { engine, ctx, llm } = makeEngine({ runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000, config: { retainTokens: 20_000 } })
  ctx.logger = { warn: message => warnings.push(message) }
  const agent = new FakeAgent(session)
  assert.equal(await engine.compactIfNeeded(agent, 'pressure', signal()), null)
  assert.equal(await engine.compactIfNeeded(agent, 'pressure', signal()), null)
  assert.equal(warnings.length, 1, 'capacity misconfiguration warns once per target instead of spamming every step')
  assert.equal(llm.calls.length, 0)
  await assert.rejects(engine.compactPressure(agent, session.requestHeader(), signal(), true), error => error.name === 'TargetPressureConfigError')

  const noRoom = makeEngine({ runtime: rt, contextWindow: 4_000, defaultMaxTokens: 8_000 })
  await assert.rejects(noRoom.engine.compactPressure(agent, session.requestHeader(), signal(), true), error => error.name === 'TargetPressureConfigError')
})

test('same-revision Brief byte edit during summarization is rejected by digest check', async t => {
  const rt = tempRuntime(t, { taskboard: tinyBoard(), briefs: { '演示项目.md': tinyBrief(1) } })
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const originalSurface = [...session.surface.nodes]
  const briefPath = path.join(rt.opsDir, 'Briefs', '演示项目.md')
  const { engine } = makeEngine({
    runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000,
    responder: () => {
      fs.writeFileSync(briefPath, tinyBrief(1).replace('隔离验证六段预算。', '同 revision 偷改字节。'))
      return defaultSummary()
    },
  })
  await assert.rejects(engine.compactIfNeeded(new FakeAgent(session), 'pressure', signal()), error => error.code === 'BRIEF_REVISION_STALE')
  assert.deepEqual(session.surface.nodes, originalSurface)
  assert.equal(session.events.filter(event => event.type === 'compaction/summary').length, 0)
})

test('manual compactNow honours caller abort and agent-maintenance cancellation without replacing the surface', async t => {
  const rt = tempRuntime(t)
  const session = buildRichSession({ turns: 22, chars: 1800 })
  const originalSurface = [...session.surface.nodes]
  const controller = new AbortController()
  const { engine } = makeEngine({
    runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000,
    responder: () => {
      controller.abort(new Error('caller cancelled'))
      return defaultSummary()
    },
  })
  await assert.rejects(
    engine.compactNow(new FakeAgent(session), controller.signal, 'cmd-abort'),
    error => controller.signal.aborted && error.message === 'caller cancelled',
  )
  assert.deepEqual(session.surface.nodes, originalSurface)
  assert.equal(session.events.filter(event => event.type === 'compaction/summary').length, 0)

  const agentSession = buildRichSession({ turns: 22, chars: 1800 })
  const agentSurface = [...agentSession.surface.nodes]
  const agentController = new AbortController()
  const agentRun = makeEngine({
    runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000,
    responder: () => {
      agentController.abort(new Error('new user input arrived'))
      return defaultSummary()
    },
  })
  const maintenanceAgent = new FakeAgent(agentSession)
  maintenanceAgent.runMaintenance = async task => task(agentController.signal)
  await assert.rejects(
    agentRun.engine.compactNow(maintenanceAgent, signal(), 'cmd-agent-abort'),
    error => error.code === 'cancelled',
  )
  assert.deepEqual(agentSession.surface.nodes, agentSurface)
  assert.equal(agentSession.events.filter(event => event.type === 'compaction/summary').length, 0)
})

test('explicit compactRegion refuses a boundary that splits a tool-call/result pair before opening a lock', async t => {
  const rt = tempRuntime(t)
  const session = new FakeSession()
  session.addSystem()
  session.addTurn({ user: '读文件', assistant: '读完了', toolSteps: [{ tool: 'read', output: '文件正文' }] })
  for (let turn = 2; turn <= 8; turn += 1) session.addTurn({ user: `第 ${turn} 轮 ` + '长'.repeat(300), assistant: `答 ${turn}` })
  const callSeq = session.events.find(event => event.type === 'assistant/message' && event.data.message.content.some(block => block.type === 'tool-call')).seq
  const originalSurface = [...session.surface.nodes]
  const { engine, llm } = makeEngine({ runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000 })
  await assert.rejects(engine.compactRegion(callSeq, callSeq, new FakeAgent(session), signal()), /not a balanced boundary/)
  assert.deepEqual(session.surface.nodes, originalSurface)
  assert.equal(llm.calls.length, 0)
  assert.equal(session.events.filter(event => event.type === 'compaction/start').length, 0)
})
