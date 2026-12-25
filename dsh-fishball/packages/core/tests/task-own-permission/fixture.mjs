/**
 * Parent-side harness of ../task-own-permission.test.mjs: one booted core (./world.mjs) with main, two Project Sessions P and Q and fresh
 * task Sessions whose scripted model calls DSH's real `bash` or `write` tool with `sandbox_permissions`, so DSH itself asks. A case holds
 * the managing Session's turn, reads its wake, and answers as that Session or as the owner. The world has the members
 * ../support/approval-cards.mjs reads. Harness only; every expected value is in the test file.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { sleep, until } from 'fishball-test-helpers/wait'
import { frame } from '../c06/fixture.mjs'
import { HARNESS, connect, createProject, createTaskSession, epochOf, isTaskTarget, json, workerId, workerTarget } from '../project/ps1-worker/fixture.mjs'
import { PS1W_WORLD } from '../project/ps1-worker/names.mjs'
import { post } from '../support/approval-cards.mjs'
import { bootCore } from '../support/core-world.mjs'
import { OWN } from './names.mjs'

export { OWN }
export const DEFAULT = PS1W_WORLD.defaultProject
/** Harness waits: a due wake takes the 1 s quiet window of HARNESS.profileConfig; `settleMs` is what nothing more may come in. */
export const WAIT = Object.freeze({ wakeMs: 12_000, notReadMs: 5_000, decidedMs: 12_000, cardMs: 12_000, settleMs: 2_500, restartMs: 6_000, pollMs: 100 })
const OUTSIDE = 'fbtest-outside'
const within = (ms, check) => until(check, ms, WAIT.pollMs)
const boot = (home) => bootCore(home, { extension: path.join(import.meta.dirname, 'world.mjs'), overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })
let serial = 0

/** The booted world; a failure while it is set up stops the host, which would otherwise keep the test process alive. */
export async function ownWorld(label) {
  const host = { live: await boot() }
  try { return await setUp(label, host) } catch (error) { await host.live.stop(); throw error }
}
async function setUp(label, host) {
  /** The running host, whichever process it is now. */
  const h = new Proxy({}, { get: (_target, key) => { const value = host.live[key]; return typeof value === 'function' ? value.bind(host.live) : value } })
  const w = { h, tasks: [], fakes: [] }
  const main = (await h.call('ensure')).id
  assert.deepEqual(await h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the board stand-in')
  await h.call('w03WatchStart')
  const project = async (name) => { const projectId = 'proj_' + label + '_' + name; return { name, projectId, sessionId: await createProject(h, projectId) } }
  w.main = { name: 'main', projectId: DEFAULT, sessionId: main }
  w.P = await project('P')
  w.Q = await project('Q')
  w.managers = [w.main, w.P, w.Q]
  fs.mkdirSync(path.join(h.home, OUTSIDE), { recursive: true })

  /** A task of `projectId` with its own idle Session. */
  w.task = async (name, { projectId }) => {
    const taskId = 't_' + label + '_' + name
    await h.call('ps1wTask', { taskId, projectId, open: true, closing: false })
    const task = { taskId, projectId, sessionId: await createTaskSession(h, taskId) }
    w.tasks.push(task)
    return task
  }
  /** What the Session was given to read that holds `needle`. */
  w.read = async ({ sessionId }, needle) => (await h.call('ownRead', { sessionId })).filter((text) => text.includes(needle))
  w.hold = ({ sessionId }) => h.call('ownHoldNext', { sessionId })
  w.held = ({ sessionId }) => h.call('held', { sessionId })
  /** The held turn goes on: the model makes `calls`, then answers plain text or, with `holdNext`, is held again. */
  w.goOn = ({ sessionId }, more) => h.call('ownRelease', { sessionId, ...more })
  w.turnOpen = async ({ sessionId }) => { const { started, ended } = await h.call('ps1wTurns', { sessionId }); return started > ended }

  /** The task's model makes `call` (./calls below) in a new turn, or `calls` one step each; answers when DSH has asked for the first. */
  w.asks = async (task, ...calls) => {
    const before = (await h.call('ownRequests', { sessionId: task.sessionId })).length
    await h.call('startTurn', { sessionId: task.sessionId, scripts: calls.map(({ tool, args, id }) => [{ tool, args, id }]) })
    await w.asked(task, before + 1)
    return calls.map((call) => ({ ...call, task }))
  }
  w.asked = async (task, count) => {
    let seen
    const ok = await within(WAIT.decidedMs, async () => { seen = await h.call('ownRequests', { sessionId: task.sessionId }); return seen.length >= count })
    assert.ok(ok, 'harness: DSH asks for the call: ' + json([seen, (await h.call('requests', { sessionId: task.sessionId })).at(-1)?.last.at(-1)]))
  }
  /** DSH's facts of one request: {toolName, callId, outcomes, results}. */
  w.facts = async ({ task, id }) => (await h.call('ownRequests', { sessionId: task.sessionId })).find((one) => one.callId === id)
  /** DSH's answers of the request once there is one. */
  w.outcomes = async (request) => { await within(WAIT.decidedMs, async () => (await w.facts(request)).outcomes.length > 0); return (await w.facts(request)).outcomes }

  /** The wake of `request` in `manager`, whose turn is held then: {text, requestId}. A held turn that did not read it goes on first. */
  w.wake = async (manager, request) => {
    const found = () => w.read(manager, request.why).then(([text]) => text)
    const end = Date.now() + WAIT.wakeMs
    while (Date.now() < end && !await found()) {
      if (!await within(WAIT.notReadMs, found) && await w.held(manager)) await w.goOn(manager, { holdNext: true })
    }
    const text = await found()
    assert.ok(text !== undefined, manager.name + ', the managing session, is woken for the request of ' + request.task.taskId + ' within ' + WAIT.wakeMs + ' ms')
    assert.ok(await within(WAIT.wakeMs, () => w.held(manager)), 'harness: the turn that read the wake is held')
    // Two requests in one message: each is an item of its own.
    const items = (await h.call('w03Deliveries', { sessionId: manager.sessionId })).deliveries.flatMap(({ all }) => all.map((item) => item.text))
    const ids = [...items, text].filter((one) => one.includes(request.why)).map((one) => [...new Set(one.match(OWN.requestId) ?? [])]).find((one) => one.length === 1)
    assert.ok(ids, 'the wake names one request id: ' + text)
    return { text, requestId: ids[0] }
  }
  /** `session` calls the answer tool's own execute; answers what the call gave ({resolved, threw, value}). */
  w.answer = ({ sessionId }, args) => h.call('call', { sessionId, name: OWN.tool, via: 'definition', args })
  /** The same through DSH's tool pipeline with its argument checks; answers {isError, value}. */
  w.answerNative = ({ sessionId }, args) => h.call('call', { sessionId, name: OWN.tool, via: 'native', args })

  w.cards = async ({ why }) => (await frame(h)).cards.filter((card) => json(card).includes(why))
  /** The one card of `request`, waited for. */
  w.card = async (request) => {
    await within(WAIT.cardMs, async () => (await w.cards(request)).length > 0)
    const cards = await w.cards(request)
    assert.equal(cards.length, 1, 'exactly one owner card of the request: ' + json(cards))
    return cards[0]
  }
  w.gone = async (request) => assert.ok(await within(WAIT.cardMs, async () => (await w.cards(request)).length === 0), 'the card is gone')
  /** The owner's round `card` is in, for an answer sent after the card has gone. */
  w.roundOf = async (card) => { const f = await frame(h); return { version: card.version, deckId: f.decks?.find(({ sessionId }) => sessionId === card.sessionId)?.deckId ?? f.deckId } }
  /** The owner's one answer to `card` through the real route; answers {status, json}. */
  w.owner = (card, answer, round) => post(w, { sessionId: card.sessionId }, card.cardId, answer, round)
  w.settle = () => sleep(WAIT.settleMs)

  /** What a case left running ends. */
  w.reset = async () => {
    assert.equal(await h.call('ownReset', { tasks: w.tasks.map(({ sessionId }) => sessionId), managers: w.managers.map(({ sessionId }) => sessionId) }), true, 'harness: all idle')
    w.tasks = []
  }
  /** The host is killed and booted again on the same home, the board as it was. */
  w.crash = async () => {
    const board = await h.call('ps1wDump')
    const { home } = host.live
    await host.live.kill()
    host.live = await boot(home)
    await h.call('ensure')
    await h.call('ps1wLoad', board)
    assert.deepEqual(await h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the board is back')
    await sleep(WAIT.restartMs)
  }

  // A connector target with a worker of a task (the existing path); the members ../support/approval-cards.mjs reads.
  w.on = { task: (sessionId) => (target) => isTaskTarget(target, sessionId) }
  w.connect = async () => { w.fake = await workerTarget('fbtest-' + label); w.fakes.push(w.fake); w.x = await connect(h, w.fake) }
  w.worker = async (taskId) => {
    const sessionId = workerId(label)
    w.fake.box.workers.add(sessionId)
    await h.call('ps1wSeed', { binding: { taskId, ...epochOf(w.x), stepId: null, sessionId } })
    return { sessionId }
  }
  w.stop = async () => { await host.live.stop(); for (const fake of w.fakes) await fake.stop().catch(() => {}) }

  const target = (name) => path.join(h.home, OUTSIDE, name + '.txt')
  const escalated = (name, tool, args, why = 'FBTEST the report needs ' + name + '.') => ({ tool, id: 'call_fbtest_own_' + name + '_' + ++serial, why, args: { ...args, sandbox_permissions: OWN.fullAccess, justification: why } })
  /** Calls DSH asks for. `ran()` counts the effects: each run of the shell call adds a line, the write leaves its file. */
  w.calls = {
    shell: (name, { command = '', why } = {}) => {
      const file = target(name)
      const call = escalated(name, OWN.bash, { description: 'Report', command: command + 'echo ran >> "' + file + '"' }, why)
      return { ...call, file, ran: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').length : 0) }
    },
    write: (name) => { const file = target(name); return { ...escalated(name, OWN.write, { file_path: file, content: 'fbtest report ' + name }), file, ran: () => (fs.existsSync(file) ? 1 : 0) } },
  }
  /** The same call again, under a call id of its own. */
  w.again = (call) => ({ ...call, id: call.id + '_again' })
  return w
}
