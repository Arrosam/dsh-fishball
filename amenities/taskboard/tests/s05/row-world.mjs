/**
 * S05 taskboard row world: the real row (index.js apply) over a fake Cordis context and core instance whose storage
 * domain starts from a persisted board document. Core's boardQueue.open answers the board ports including the S05
 * read-only taskRecoverable(taskId) lane-quiet query; enqueueForTask records the directed task-lane publications and
 * manager.enqueueWake records any main wakeup. No DSH home or profile is touched.
 */
import path from 'node:path'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { rowModule } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { archiveStandIn } from '../l03/archive-standin.mjs'

export const row = await rowModule(path.join(import.meta.dirname, '..', '..', 'index.js'))
const STAMP = Object.freeze({ at: 1 })
export const MAIN = 'session-fbtest-s05-main'
const clone = (value) => JSON.parse(JSON.stringify(value))

/** The board storage domain holding a copy of `doc` with the reset/migration stamps a started v4 board carries. */
export function boardDomain(doc) {
  const value = { doc: { ...clone(doc), reset: { ...STAMP }, migration: { from: null, ...STAMP } } }
  value.domain = { global: { get: () => value.doc, set: async (next) => { value.doc = next } }, close: () => {} }
  return value
}

/** One core instance for a mounted board row with S05's board-queue port and recorded main/task-lane calls. */
export function rowCore({ taskRecoverable = () => true } = {}) {
  const state = { mainCalls: [], laneCalls: [], recoverChecks: [], source: undefined, port: undefined, setups: [], warnings: [] }
  const ports = Object.freeze({
    migration: { async importSource({ collect, cleanup }) { const { quarantined } = await collect(); await cleanup({ mapping: [], quarantined }) } },
    journal: () => false, pendingOwned: () => false,
    taskRecoverable: (taskId) => { state.recoverChecks.push(taskId); return taskRecoverable(taskId) },
  })
  const instance = Object.freeze({
    apiVersion: FISHBALL_HOST.apiVersion,
    manager: Object.freeze({
      enqueueWake: async (input) => { state.mainCalls.push(...clone([input].flat())) },
      onTurnEnd: () => () => {},
      sessionId: () => MAIN,
      ownerInputBlocks: async () => [],
      registerSetup(pluginId, fn) {
        const entry = { pluginId, fn }
        state.setups.push(entry)
        return () => { state.setups = state.setups.filter((item) => item !== entry) }
      },
      registerTaskSetup: () => () => {},
    }),
    events: Object.freeze({ intercept: () => () => {}, observeTurnFinished: () => () => {} }),
    boardQueue: Object.freeze({
      open: async () => ports,
      setSource: (next) => { state.source = next },
      enqueueForTask: async (taskId, input) => { state.laneCalls.push({ taskId, events: clone([input].flat()) }) },
      onTaskTurnEnd: () => () => {},
    }),
    taskPort: Object.freeze({ register(port) { state.port = port; return () => { if (state.port === port) state.port = undefined } } }),
    taskTools: Object.freeze({ register: (tools, definition) => tools.register(definition) }),
    taskSessions: archiveStandIn().taskSessions,
    taskCards: Object.freeze({ isOpen: () => false, withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) }),
    ui: Object.freeze({ targets: Object.freeze({ list: () => ({ version: 1, targets: [] }), onChange: () => () => {} }) }),
    bridge: () => Object.freeze({ supports: () => false, call: async () => ({ ok: false }) }),
  })
  return { state, instance }
}

/** Mount the real row over `domain` and `core`; waits until the row bound and its startup recovery evaluated. */
export async function mountRow(t, domain, core) {
  const m = { listeners: [], effects: [], warnings: [], disposed: false }
  const current = core.instance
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
  await row.apply(ctx, { taskSessions: true })
  await until(() => core.state.setups.length > 0 && core.state.recoverChecks.length > 0, 5_000, 10)
  return { ctx, core, dispose, warnings: m.warnings, domain }
}
