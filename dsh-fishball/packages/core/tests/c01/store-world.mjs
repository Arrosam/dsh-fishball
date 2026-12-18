/**
 * C01 in-process store world: Fishball's question cards (createQuestionCards) over a REAL question table, built on
 * the asks area's world (../asks/composer.mjs answerWorld over ../asks/world.mjs worldFor: cordis, the storage hub,
 * dsh-storage-json and dsh-storage-domain). What this world adds, and only from the C01 interface:
 * - `taskOf(sessionId)`: the board binding (session -> task) the store is given, mutable per case (`bind`, `unbind`);
 * - the main session as a mutable id (`clearMain` replaces it, as a Clear does: managerSessionId and ownsSession follow);
 * - the task copies of ask_user / ask_user_withdraw (`questions.taskToolDefinitions()`) executed with exec.agent.id
 *   = the calling session (they are the RAW definitions: the S02 guard is exercised in the booted world instead);
 * - observation: the raw table entries (deep copies), the user's pending view (list()), and change notifications.
 * Nothing of the behaviour under test is faked: only the live manager (asks/world.mjs FakeManager family).
 */
import assert from 'node:assert/strict'
import { answerWorld } from '../asks/composer.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { FIXTURE, WAIT } from '../asks/constants.mjs'
import { subject, turns } from '../asks/world.mjs'
import { SEAM_TARGETS, SOURCE } from '../support/targets-oracle.mjs'
import { C01 } from './names.mjs'

export const json = (value) => JSON.stringify(value)
const clone = (value) => (value === undefined ? undefined : JSON.parse(json(value)))

/** Every text a caller can read from an outcome (a value, or a thrown error's name, message, code and own fields). */
export function readableText(outcome) {
  if (outcome?.error === undefined) return json(outcome?.value ?? null)
  const error = outcome.error
  const own = error && typeof error === 'object' ? Object.fromEntries(Object.getOwnPropertyNames(error).map((k) => [k, String(error[k])])) : {}
  return [String(error?.name), String(error?.message ?? error), String(error?.code), json(own)].join('\n')
}

/**
 * One case's world. `bindings` maps a session id to the task it is bound to now. The main session starts as the asks
 * fixture's manager session.
 */
export async function cardWorld(t, { bindings = {} } = {}) {
  const state = { table: null, main: FIXTURE.managerSession, bindings: new Map(Object.entries(bindings)), notes: 0 }
  const taskOf = (sessionId) => state.bindings.get(sessionId) ?? null
  const w = await answerWorld(t, {
    wrapTable: (table) => (state.table = table),
    cards: { taskOf, managerSessionId: () => state.main, ownsSession: (id) => id === state.main },
  })
  const subscribe = () => w.questions.onChange(() => { state.notes += 1 })
  subscribe()
  const reopen = w.restart
  /** Closes the store and opens a new one over the same table (the requirement's 'reopen the store'). */
  const restart = async () => { await reopen(); subscribe() }

  /** The task copies by name (the interface: taskToolDefinitions() answers ask_user and ask_user_withdraw). */
  function taskDefinition(name) {
    const definitions = w.questions.taskToolDefinitions()
    assert.ok(Array.isArray(definitions), 'taskToolDefinitions() answers a list: ' + json(definitions))
    const definition = definitions.find((d) => d?.name === name)
    assert.equal(typeof definition?.execute, 'function', 'taskToolDefinitions() has ' + name + ': ' + json(definitions.map((d) => d?.name)))
    return definition
  }
  /** exec as DSH passes it for a call by `sessionId` (null: no Agent at all). */
  const execOf = (sessionId) => (sessionId === null ? { signal: new AbortController().signal }
    : { agent: { id: sessionId, session: { id: sessionId } }, signal: new AbortController().signal })
  /** One call; answers {value} or {error}. */
  async function outcome(fn) {
    try { return { value: await fn() } } catch (error) { return { error } }
  }
  /** The task copy of `name` executed by `sessionId` with exactly `args`. */
  const taskCall = (sessionId, name, args) => outcome(() => taskDefinition(name).execute(args, execOf(sessionId)))
  /** Main's own copy of `name` (toolFor / withdrawToolFor of the CURRENT main session). */
  const mainCall = (name, args, sessionId = state.main) => outcome(() => (name === C01.tools.ask
    ? w.questions.toolFor(sessionId) : w.questions.withdrawToolFor(sessionId)).execute(clone(args)))
  /** An accepted ask: answers its cardId. */
  function cardIdOf(out, where) {
    assert.equal(out.error, undefined, where + ': refused: ' + readableText(out))
    assert.equal(typeof out.value?.cardId, 'string', where + ': answers a cardId: ' + json(out.value))
    return out.value.cardId
  }
  const entries = () => [...state.table.entries()].map(([key, value]) => [key, clone(value)])
  /** The stored card record of cardId (key and value), or null. */
  function stored(cardId) {
    const found = entries().filter(([, value]) => value?.cardId === cardId && value?.deckId === undefined)
    assert.ok(found.length <= 1, 'one record per card: ' + json(found))
    return found.length === 0 ? null : { key: found[0][0], value: found[0][1] }
  }
  const list = () => clone(w.questions.list())
  const listed = (cardId) => list().find((card) => card.cardId === cardId) ?? null
  const snapshot = () => ({ entries: entries(), list: list() })

  /**
   * Runs fn and checks: the table, the user's view and the change notifications are unchanged by it.
   * Answers fn's result.
   */
  async function unchanged(label, fn) {
    const before = snapshot()
    const notes = state.notes
    const result = await fn()
    await turns()
    assert.deepEqual(snapshot(), before, label + ': no record added or changed and the pending view is unchanged')
    assert.equal(state.notes, notes, label + ': no change notification')
    return result
  }

  /** The binding the port publishes changes to `bindings` (session -> task); core then calls bindingsChanged(). */
  function publishBindings(bindings) {
    assert.equal(typeof w.questions.bindingsChanged, 'function', 'the cards offer bindingsChanged()')
    state.bindings = new Map(Object.entries(bindings))
    w.questions.bindingsChanged()
  }
  /**
   * The owner's notices (createAskNotices) over the CURRENT store as their feed, to one connected target that records
   * every call. Answers {sent(), close()}; closed with the case.
   */
  async function startNotices() {
    const { notices } = await subject()
    const calls = []
    const view = { targetId: SOURCE.a.targetId, endpointEpoch: SOURCE.a.endpointEpoch, name: SOURCE.a.name, serverName: SOURCE.a.serverName, kind: SEAM_TARGETS.kind.remote, state: SEAM_TARGETS.state.connected }
    const targets = {
      list: () => ({ version: SEAM_TARGETS.snapshotVersion, targets: [{ ...view }] }),
      async callTool(source, name, args) { calls.push({ source: clone(source), name, args: clone(args) }); return { ok: true } },
    }
    const logger = new Proxy({}, { get: (_t, level) => (typeof level === 'symbol' ? undefined : () => {}) })
    const handle = notices.createAskNotices({ feed: w.questions, targets, logger })
    t.after(async () => { await Promise.resolve(handle.close()).catch(() => {}) })
    return { sent: () => calls.filter((c) => c.name === C01.notice.tool).map((c) => c.args), close: () => handle.close() }
  }
  /** Lets dispatched notices land (the notices have no timer: loop turns and a short quiet spell; harness only). */
  const settle = async () => { await turns(); await sleep(WAIT.quietMs); await turns() }

  return Object.assign(w, {
    publishBindings, startNotices, settle,
    openStored: () => clone(w.questions.openStored()),
    state, restart, taskCall, mainCall, cardIdOf, stored, list, listed, snapshot, unchanged, entries,
    table: () => state.table,
    notes: () => state.notes,
    mainId: () => state.main,
    bind(sessionId, taskId) { state.bindings.set(sessionId, taskId) },
    unbind(sessionId) { state.bindings.delete(sessionId) },
    /** A Clear: main's session is replaced by `next` (the store's managerSessionId and ownsSession follow). */
    clearMain(next) { state.main = next },
    /** A task's ask_user with its own bound task id; answers the cardId. */
    async taskAsk(sessionId, taskId, questions) {
      return cardIdOf(await taskCall(sessionId, C01.tools.ask, { [C01.argument]: taskId, questions: clone(questions) }), sessionId + ' asks')
    },
    /** Main's ask_user; answers the cardId. */
    async mainAsk(questions) { return cardIdOf(await mainCall(C01.tools.ask, { questions }), 'main asks') },
  })
}