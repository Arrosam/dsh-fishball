/**
 * S04a taskboard row world: the real row (index.js apply) over a fake Cordis context and core instance, with a storage
 * domain that survives a stop/start. The core double is the same boundary taskSessions double as ./world.mjs (reserve
 * deterministic, scripted ensure calling the board's real port); the row's real tools and attach-time recovery run
 * unchanged. Used to prove taskboard_add passes the host-stable requestId (rootCallId ?? callId) and that a cold
 * start retries incomplete journal items on attach.
 */
import path from 'node:path'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { rowModule } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { emptyDoc } from '../../src/store.js'
import { fakeCore, reservedSessionId } from './world.mjs'

export const row = await rowModule(path.join(import.meta.dirname, '..', '..', 'index.js'))
const STAMP = Object.freeze({ at: 1 })
export const MAIN = 'session-fbtest-s04a-main'
export const addTool = 'taskboard_add'
const clone = (value) => JSON.parse(JSON.stringify(value))

/** The board's storage domain and main's session log (`toolCalls`, see logCall), kept across mounts (a host stop keeps them). */
export function boardDomain() {
  const value = { toolCalls: [], doc: { ...emptyDoc(), reset: STAMP, migration: { from: null, ...STAMP } } }
  value.domain = { global: { get: () => value.doc, set: async (next) => { value.doc = next } }, close: () => {} }
  return value
}

/** DSH logs each call the model asks for, before it runs, under the model server's own id. */
export const logCall = (domain, callId) => { domain.toolCalls.push({ type: 'tool/call', seq: domain.toolCalls.length, data: { turn: 1, step: 1, callId } }) }

/** One core instance for a mounted board row: the boundary taskSessions double plus the members attach reads. */
export function rowCore() {
  const core = fakeCore()
  const state = { core, ports: [], mainSetups: [], warnings: [] }
  const ports = Object.freeze({
    migration: { async importSource({ collect, cleanup }) { const { quarantined } = await collect(); await cleanup({ mapping: [], quarantined }) } },
    journal: () => false, pendingOwned: () => false,
  })
  const instance = Object.freeze({
    apiVersion: FISHBALL_HOST.apiVersion,
    ...core.instance,
    manager: Object.freeze({
      enqueueWake: async () => {}, onTurnEnd: () => () => {}, sessionId: () => MAIN,
      ownerInputBlocks: async () => [],
      registerSetup(pluginId, fn) { state.mainSetups.push({ pluginId, fn }); return () => { state.mainSetups = state.mainSetups.filter((entry) => entry.fn !== fn) } },
      registerTaskSetup: () => () => {},
    }),
    events: Object.freeze({ intercept: () => () => {}, observeTurnFinished: () => () => {} }),
    boardQueue: Object.freeze({ open: async () => ports, setSource: () => {}, enqueueForTask: async () => {}, onTaskTurnEnd: () => () => {} }),
    taskPort: Object.freeze({ register(port) { core.state.port = port; state.ports.push(port); return () => { if (core.state.port === port) core.state.port = undefined } } }),
    taskTools: Object.freeze({ register: (tools, definition) => tools.register(definition) }),
    taskCards: Object.freeze({ isOpen: () => false, withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) }),
    ui: Object.freeze({ targets: Object.freeze({ list: () => ({ version: 1, targets: [] }), onChange: () => () => {} }) }),
    bridge: () => Object.freeze({ supports: () => false, call: async () => ({ ok: false }) }),
  })
  return { ...core, state, instance }
}

/** Mount the real row over `domain` and `core`; answers its main tools and a dispose() (the host stopping). */
export async function mountRow(t, domain, core, config = {}) {
  const m = { listeners: [], effects: [], warnings: [], disposed: false }
  let current = core.instance
  const ctx = {
    logger: () => ({ warn: (...line) => m.warnings.push(line), error: (...line) => m.warnings.push(line), info: () => {}, debug: () => {} }),
    storage: { domain: { open: async () => domain.domain } },
    connection: { fetch: { register: () => () => {} } },
    get: (name) => (name === FISHBALL_HOST.service ? current : undefined),
    on(name, fn) { const entry = { name, fn }; m.listeners.push(entry); return () => { m.listeners = m.listeners.filter((item) => item !== entry) } },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') m.effects.push(dispose); return dispose },
  }
  const dispose = () => {
    if (m.disposed) return
    m.disposed = true
    for (const release of m.effects.splice(0).reverse()) { try { release() } catch { /* each disposer runs */ } }
  }
  t.after(dispose)
  await row.apply(ctx, config)
  await until(() => core.state.mainSetups.length > 0, 5_000, 10)
  const tools = new Map()
  const agent = { id: MAIN, session: { id: MAIN, inheritedEventCount: 0, readEvents: async () => domain.toolCalls, snapshotEvents: () => [] } }
  const agentCtx = {
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    on: () => () => {},
    effect(fn) { const release = fn(); if (typeof release === 'function') m.effects.push(release); return release },
    systemPrompt: { getSectionOrder: () => 0, section() {}, context() {} },
    logger: () => ({ warn() {}, error() {}, info() {}, debug() {} }),
  }
  for (const { fn } of core.state.mainSetups) fn(agentCtx, agent, Object.freeze({ role: 'main', sessionId: MAIN }))
  const tool = async (name, args, { callId, rootCallId } = {}) => {
    const definition = tools.get(name)
    if (!definition) throw new Error('fbtest s04a: tool not registered: ' + name)
    const resolvedCallId = callId === null ? undefined : (callId ?? 'call-fbtest')
    const exec = { name, ...(resolvedCallId === undefined ? {} : { callId: resolvedCallId }), ...(rootCallId === undefined ? {} : { rootCallId }), arguments: args, agent, signal: new AbortController().signal }
    return definition.execute(clone(args), exec)
  }
  return { ctx, core, tools, tool, dispose, warnings: m.warnings, domain }
}
