import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SegmentCompactionEngine } from '../../src/engine.js'

const SURFACE_TYPES = new Set(['system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result'])

export class FakeSession {
  constructor(id = 'session-continuity-test', options = {}) {
    this.id = id
    this.events = []
    this.surface = { nodes: [], replaceGeneration: 0 }
    this.header = {
      config: { provider: options.provider ?? 'fake', model: options.model ?? 'fake-model', ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }) },
      tools: options.tools ?? [],
    }
    this.runtimeTurns = 0
  }

  get seq() { return this.events.length }

  append(type, data, options = {}) {
    const event = { type, seq: this.events.length, time: new Date(1_790_000_000_000 + this.events.length * 1000).toISOString(), data }
    this.events.push(event)
    if (options.surfaceOp?.op === 'replace') {
      const from = this.surface.nodes.indexOf(options.surfaceOp.startSeq)
      const to = this.surface.nodes.indexOf(options.surfaceOp.endSeq)
      if (from < 0 || to < from) throw new Error('fake surface replacement boundary missing')
      this.surface.nodes.splice(from, to - from + 1, event.seq)
      this.surface.replaceGeneration += 1
    } else if (SURFACE_TYPES.has(type)) {
      this.surface.nodes.push(event.seq)
    }
    return event
  }

  eventAt(seq) { return this.events[seq] }
  snapshotEvents() { return [...this.events] }
  requestHeader() { return this.header }
  toolHistory() { return { tools: [], updates: [] } }

  deriveEventMessage(event) {
    if (event.type === 'assistant/message' || event.type === 'tool/result' || event.type === 'developer/message') return event.data.message
    if (event.type === 'user/message' || event.type === 'system/message') return event.data
    return null
  }

  addSystem(text = 'Fishball continuity integration fixture system prompt') {
    return this.append('system/message', { id: `sys-${this.seq}`, role: 'system', content: [{ type: 'text', text }] })
  }

  addUser(text, source = { kind: 'user' }) {
    return this.append('user/message', createUserMessage({ content: [{ type: 'text', text }], source }))
  }

  addAssistant(text, toolCalls = []) {
    const content = [
      ...(text === undefined || text === '' ? [] : [{ type: 'text', text }]),
      ...toolCalls.map(call => ({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments ?? '{}' })),
    ]
    return this.append('assistant/message', {
      turn: this.runtimeTurns,
      step: 1,
      message: createAssistantMessage({ content, source: { provider: this.header.config.provider, model: this.header.config.model } }),
    })
  }

  addToolResult(callId, output) {
    return this.append('tool/result', {
      turn: this.runtimeTurns,
      step: 1,
      message: createToolResultMessage({ callId, content: [{ type: 'text', text: output }], isError: false }),
    })
  }

  addTurn({ user, assistant, open = false, source = { kind: 'user' }, toolSteps = [] }) {
    const turn = ++this.runtimeTurns
    this.append('turn/start', { turn })
    this.append('step/start', { turn, step: 1 })
    if (user !== undefined) this.addUser(user, source)
    for (const [index, step] of toolSteps.entries()) {
      const callId = step.callId ?? `call-${turn}-${index + 1}`
      this.addAssistant(step.thought ?? '', [{ id: callId, name: step.tool ?? 'read', arguments: JSON.stringify(step.args ?? {}) }])
      this.addToolResult(callId, step.output ?? '')
      this.append('step/end', { turn, step: index + 1 })
      this.append('step/start', { turn, step: index + 2 })
    }
    if (assistant !== undefined) this.addAssistant(assistant)
    this.append('step/end', { turn, step: toolSteps.length + 1 })
    if (!open) this.append('turn/end', { turn })
    return turn
  }
}

function estimateContent(content) {
  let total = 0
  for (const block of content ?? []) {
    if (block.type === 'text' || block.type === 'reasoning') total += Math.ceil(block.text.length / 4) + 4
    else total += 4 + Math.ceil(JSON.stringify(block).length / 4)
  }
  return total
}

export class FakeTokenMeter {
  estimateMessage(message) {
    if (message.role === 'system') {
      const text = (message.content ?? []).filter(block => block.type === 'text').map(block => block.text.trim()).filter(Boolean).join('\n\n')
      return text.length === 0 ? 0 : Math.ceil(text.length / 4) + 4
    }
    return estimateContent(message.content) + 4
  }

  measure(session) {
    const nodes = session.surface.nodes.map(seq => {
      const message = session.deriveEventMessage(session.eventAt(seq))
      const tokens = message === null || message === undefined ? 0 : this.estimateMessage(message)
      return { seq, tokens, heuristicTokens: tokens }
    })
    return { nodes, totalTokens: nodes.reduce((sum, node) => sum + node.tokens, 0) }
  }
}

export class FakeLLM {
  constructor(responder, { contextWindow = 50_000, defaultMaxTokens = 1_000 } = {}) {
    this.responder = responder
    this.contextWindow = contextWindow
    this.defaultMaxTokens = defaultMaxTokens
    this.calls = []
  }

  async resolveModelInfo() {
    return { context: { contextWindow: this.contextWindow }, defaultMaxTokens: this.defaultMaxTokens }
  }

  async *stream(options) {
    this.calls.push(options)
    const result = await this.responder(options, this.calls.length)
    const text = typeof result === 'string' ? result : result.text
    const finish = typeof result === 'string' ? { kind: 'stop' } : result.finish ?? { kind: 'stop' }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 100, outputTokens: Math.max(1, Math.ceil(text.length / 4)) } }
    yield { type: 'finish', reason: finish }
  }
}

export class FakeAgent {
  constructor(session) {
    this.session = session
    this.options = { ...session.header.config }
    this.busy = false
    this.maintenanceCalls = 0
  }

  async runMaintenance(task) {
    if (this.busy) throw new Error('agent busy')
    this.busy = true
    this.maintenanceCalls += 1
    const controller = new AbortController()
    try { return await task(controller.signal) }
    finally { this.busy = false }
  }
}

export function makeEngine({ responder, contextWindow = 50_000, defaultMaxTokens = 1_000, runtime = {}, config = {} } = {}) {
  const llm = new FakeLLM(responder ?? defaultSummary, { contextWindow, defaultMaxTokens })
  const meter = new FakeTokenMeter()
  const ctx = new Context()
  ctx.provide('llm', llm)
  ctx.provide('tokenMeter', meter)
  ctx.provide('sessions', { flush: async () => {} })
  ctx.provide('sessionProjections', { register: async () => ({ stateOf: () => null }) })
  const engine = new SegmentCompactionEngine(ctx, { auto: false, ...config }, runtime)
  return { engine, ctx, llm, meter }
}

export function defaultSummary() {
  return [
    '### 1. 目标与原话指针',
    '目标：验证六段式上下文续接；用户原话指针见 user seq。',
    '',
    '### 2. 已完成与证据',
    '已完成六段预算与测试；证据见测试日志。',
    '',
    '### 3. 进行中与写集合',
    '仅修改独立插件目录；未挂载 profile。',
    '',
    '### 4. 等待与未验',
    '等待隔离环境验证；真实模型与重启恢复尚未验证。',
    '',
    '### 5. 下一步与检索词',
    '检索词：CONTEXT_VERIFY_42 /compact 六段预算。',
  ].join('\n')
}

export const summary = defaultSummary

export function buildRichSession({ turns = 22, openLast = false, chars = 1800 } = {}) {
  const session = new FakeSession()
  session.addSystem()
  for (let turn = 1; turn <= turns; turn += 1) {
    const marker = `TURN-${String(turn).padStart(2, '0')}`
    const user = `用户原话 ${marker}：保留近期工作、约束与证据指针。` + '嗯'.repeat(chars)
    const assistant = `助手记录 ${marker}：已核对文件与测试数字。` + '好'.repeat(chars)
    session.addTurn({ user, assistant, open: openLast && turn === turns })
  }
  return session
}

export function tempRuntime(t, { taskboard = { revision: 1, projects: [], tasks: [], memos: [], bindings: [] }, briefs = {}, ledger = [] } = {}) {
  const fs = requireFs()
  const os = requireOs()
  const path = requirePath()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishball-continuity-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const opsDir = path.join(dir, 'continuity')
  fs.mkdirSync(path.join(opsDir, 'Briefs'), { recursive: true })
  fs.mkdirSync(path.join(opsDir, 'Ledger'), { recursive: true })
  const home = path.join(dir, 'dsh-home')
  fs.mkdirSync(path.join(home, 'storages'), { recursive: true })
  const taskboardPath = path.join(home, 'storages', 'fishball_task_scopes_v4.json')
  fs.writeFileSync(taskboardPath, JSON.stringify({ unit: { name: 'fishball_task_scopes_v4', version: 1 }, global: taskboard, tables: {} }, null, 2))
  for (const [name, raw] of Object.entries(briefs)) fs.writeFileSync(path.join(opsDir, 'Briefs', name), raw)
  fs.writeFileSync(path.join(opsDir, 'Ledger', 'decisions.jsonl'), ledger.map(row => JSON.stringify(row)).join('\n') + (ledger.length ? '\n' : ''))
  return { home, opsDir, taskboardPath, briefDirs: [path.join(opsDir, 'Briefs')], ledgerPaths: [path.join(opsDir, 'Ledger', 'decisions.jsonl')] }
}

let fsModule
let osModule
let pathModule
function requireFs() { return fsModule ??= process.getBuiltinModule('node:fs') }
function requireOs() { return osModule ??= process.getBuiltinModule('node:os') }
function requirePath() { return pathModule ??= process.getBuiltinModule('node:path') }
