/**
 * The project-icon area's system world: one real standalone Fishball DSH with core (../support/core-world.mjs
 * bootCore, with this area's extension ./ext.mjs over core's own world ops) and fake target DSHs
 * (../wire/world.mjs fakeTarget, fishball-test-helpers/fake-connector). Every action goes through a public
 * surface: `fishballInstance.mainIcon.set`, `ui.targets`, `bridge`, `fishballStatus`, the manager's model
 * request, DSH's settings service (`write`, `save`, `choose`) and the fakes' recorded calls.
 *
 * The steps both offer suites take on a fake target (./offer.mjs, ./look.mjs) are at the end.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { sseFrame } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore, NATIVE_MANAGER } from '../support/core-world.mjs'
import { SEAM_TARGETS, connectorTools, credentialNamesOf } from '../support/targets-oracle.mjs'
import { CORE, PATH } from '../settings/constants.mjs'
import { set, unset } from '../settings/page.mjs'
import { childRow, fakeTarget, wireHome } from '../wire/world.mjs'
import { FIXTURE, HARNESS, MAIN_ICON, TOOL } from './constants.mjs'
import { legacyTool, lookTool, wireProblem } from './wire.mjs'

const EXTENSION = path.join(import.meta.dirname, 'ext.mjs')
const BOARD_ROW = path.join(import.meta.dirname, 'fixtures', 'board-row.mjs')
const booted = []
after(async () => { for (const h of booted.splice(0).reverse()) await h.stop().catch(() => {}) })

/** embed-UI's notify tool (a contributed tool the model is offered: the control for the withholding rows). */
export const notifyTool = Object.freeze({
  name: TOOL.notify, description: 'Show a notice to the user.',
  inputSchema: Object.freeze({ type: 'object', required: ['message'], properties: Object.freeze({ message: Object.freeze({ type: 'string' }) }) }),
})

/** How the fake answers identity.set: accepted, refused by the connector, or a call that failed (an MCP tool error). */
const ANSWER = Object.freeze({
  accept: () => K1.okResult({}),
  refuse: () => K1.refusalResult(FIXTURE.refusal),
  fail: () => ({ isError: true, content: [{ type: 'text', text: FIXTURE.refusal }] }),
})

/**
 * A fake target DSH. `identity` is the identity tool it lists (./wire.mjs; null: none; a legacy connector's by default).
 * identity.set is held to the listed tool's own schema (`problems()` lists the calls it refused for that); `refuse()` /
 * `fail()` answer every following call that way until `accept()`. `hold()` keeps the next identity.set call in flight until
 * its `release()`. `overlapped()` tells whether two identity.set calls were ever open at once.
 */
export async function target(name, { identity = legacyTool } = {}) {
  const script = { answer: ANSWER.accept, listed: identity ?? undefined, gate: null, open: 0, overlapped: false, problems: [] }
  const toolsWith = (tool) => [...connectorTools(K1.TOOLS), notifyTool, ...(tool ? [tool] : [])]
  const fake = await fakeTarget({ name, tools: toolsWith(identity), onTool: (tool) => (tool === TOOL.accessUrl ? {} : undefined) })
  // Neither a refusal nor a held call is an onTool answer (onTool results are wrapped as successes): identity.set is answered here.
  const own = fake.toolResult.bind(fake)
  fake.toolResult = async (caller, tool, args) => {
    if (tool !== TOOL.identity) return own(caller, tool, args)
    fake.calls.push({ name: tool, args, clientId: caller.clientId, at: Date.now() })
    const problem = wireProblem(script.listed, args)
    const { answer, gate } = script
    script.gate = null
    script.open += 1
    script.overlapped ||= script.open > 1
    try {
      if (gate !== null) await gate
      if (problem === null) return answer()
      script.problems.push(problem + ': ' + JSON.stringify(args))
      return K1.refusalResult(FIXTURE.invalid)
    } finally { script.open -= 1 }
  }
  const argsOf = (tool) => fake.callsOf(tool).map((c) => c.args)
  return {
    fake,
    identityArgs: () => argsOf(TOOL.identity),
    accessArgs: () => argsOf(TOOL.accessUrl),
    /** When each identity.set call arrived. */
    identityAts: () => fake.callsOf(TOOL.identity).map((c) => c.at),
    /** When the last identity.set call arrived. */
    lastAt: () => fake.callsOf(TOOL.identity).at(-1)?.at,
    problems: () => script.problems,
    overlapped: () => script.overlapped,
    /** How many `tools/list` requests the fake answered. */
    lists: () => fake.requests.filter((r) => String(r.body ?? '').includes('"' + HARNESS.toolsList + '"')).length,
    refuse() { script.answer = ANSWER.refuse },
    fail() { script.answer = ANSWER.fail },
    accept() { script.answer = ANSWER.accept },
    hold() {
      const { promise, resolve } = Promise.withResolvers()
      script.gate = promise
      return { release: resolve }
    },
    /** From now on the connector lists `tool` (null: no identity tool); announced by `listChanged()`. */
    list(tool) { script.listed = tool ?? undefined; fake.setTools(toolsWith(tool)) },
    /** The connector's `notifications/tools/list_changed` on every open listen stream; answers how many got it. */
    listChanged() {
      const streams = fake.openListens().filter((l) => !l.res.destroyed && !l.res.writableEnded)
      for (const l of streams) l.res.write(sseFrame({ jsonrpc: '2.0', method: HARNESS.listChanged, params: {} }))
      return streams.length
    },
  }
}

/** A fake target DSH that shows the main-session look (or lists `identity`). */
export const lookTarget = (name = FIXTURE.name.office, identity = lookTool) => target(name, { identity })

/** The two ops of one Save of the settings card (../wire/appearance-config.mjs reads them off the card itself). */
export const chosen = (icon, color) => [set(PATH.appearanceIcon, icon), set(PATH.appearanceColor, color)]

/**
 * One booted core DSH with this area's ops, standalone unless `parent` ({target, secret}) makes it a hosted child of that
 * fake. `quickAccessUrl` and `settings` are stored in core's settings before the first start; `home` starts an earlier
 * world's home again; `board` (a mainIcon value) adds the stand-in board (./fixtures/board-row.mjs) that says it on attach, or `boardAfterMs` later.
 */
export async function iconWorld({ quickAccessUrl, settings = {}, home = wireHome(), parent, board, boardAfterMs = 0 } = {}) {
  const profileConfig = { ...NATIVE_MANAGER, ...settings, ...(quickAccessUrl === undefined ? {} : { quickAccessUrl }) }
  const overlay = [
    ...(parent === undefined ? [] : [childRow({ targetUrl: parent.target.fake.url() })]),
    ...(board === undefined ? [] : [{ insert: [{ id: FIXTURE.boardRow, name: BOARD_ROW, config: { value: board, afterMs: boardAfterMs } }] }]),
  ]
  const h = await bootCore(home, { profileConfig, extension: EXTENSION, overlay, ...(parent === undefined ? {} : { handoff: parent.secret }) })
  booted.push(h)
  const view = async (targetId) => (await h.call('targets')).targets.find((t) => t.targetId === targetId)
  const w = {
    h, view, home,
    snapshot: () => h.call('snapshot'),
    member: () => h.call(MAIN_ICON.op.member),
    /** `fishballInstance.mainIcon.set(value)`; fails the case if the call threw. */
    async set(value) {
      const got = await h.call(MAIN_ICON.op.set, { value })
      assert.equal(got?.thrown, null, 'mainIcon.set threw for ' + JSON.stringify(value) + ': ' + got?.thrown)
    },
    /** A write to the running core row through DSH's settings service; answers `{ok}` or DSH's refusal. */
    write: (ops) => h.call('mutate', { ns: CORE.namespace, ops }),
    async save(ops) { assert.deepEqual(await w.write(ops), { ok: true }, 'DSH refused ' + JSON.stringify(ops)) },
    /** What the settings card's Save sends: the icon and the colour in one write. */
    choose: (icon, color) => w.save(chosen(icon, color)),
    /** Core's look settings are exactly `settings` ({appearance?, brandStyle?}). */
    async saveOnly({ appearance = {}, brandStyle }) {
      await w.save([unset(PATH.appearance)])
      await w.save([
        brandStyle === undefined ? unset(PATH.brand) : set(PATH.brand, brandStyle),
        ...Object.entries(appearance).map(([key, value]) => set([...PATH.appearance, key], value)),
      ])
    },
    saved: async () => (await h.call('settings', { ns: CORE.namespace })).value,
    watch: () => h.call(MAIN_ICON.op.watch),
    /** The recorded status emissions, each {at, icon, board}; `emits`: their icons alone. */
    told: () => h.call(MAIN_ICON.op.emits),
    emits: async () => (await w.told()).map(({ icon }) => icon),
    /** When core last provided `fishballInstance` (ms epoch; the DSH runs on this machine). Exact after `coreOn` only: at a boot these ops exist seconds later than the service. */
    providedAt: () => h.call(MAIN_ICON.op.provided),
    /** Core off, then on again in the running DSH: a fresh start of core, with no word from a board. */
    async coreOff() { await h.call('disableCoreAt') },
    async coreOn() { assert.equal(await h.call('enableCore'), true, 'core did not start again') },
    tools: () => h.call('managerTools'),
    bridgeCall: (input) => h.call('bridgeCall', input),
    /** Adds `t.fake`'s URL (or `url`), enters a fresh token; resolves the connected view. */
    async connect(t, { url = t.fake.url() } = {}) {
      const added = await h.call('targetAction', { op: 'add', args: [url] })
      assert.equal(added.ok, true, 'add refused: ' + JSON.stringify(added))
      await w.credential(t, added.targetId)
      return w.until(added.targetId, (v) => v.state === SEAM_TARGETS.state.connected && v.name !== null, 'connected with a name')
    },
    /** A fresh token under the target's current endpoint's own reference. */
    async credential(t, targetId) {
      const entry = t.fake.addEntry()
      await h.call('credSet', { ref: credentialNamesOf(await view(targetId)).tokenRef, value: entry.secret })
    },
    /** Waits until `predicate(view)` holds for one target; fails naming `what`. */
    async until(targetId, predicate, what) {
      let last
      const ok = await until(async () => { last = await view(targetId); return last !== undefined && predicate(last) }, HARNESS.connectMs, HARNESS.pollMs)
      assert.ok(ok, 'target ' + targetId + ' never reached "' + what + '": ' + JSON.stringify(last))
      return last
    },
  }
  return w
}

/** Waits (harness) until `read()` has `count` entries; fails naming `what` with what it saw. */
export async function untilCount(read, count, what) {
  let seen
  const ok = await until(async () => { seen = await read(); return seen.length >= count }, HARNESS.connectMs, HARNESS.pollMs)
  assert.ok(ok, what + ': expected ' + count + ', saw ' + JSON.stringify(seen))
  return seen
}
/** A quiet interval in which nothing more must happen. */
export const quiet = (ms = HARNESS.quietMs) => sleep(ms)

// ---- steps on a fake target (a target of this module)
const show = (v) => JSON.stringify(v)
/** Waits until `t` has `count` identity.set calls, then that there are no more and the last one's arguments are exactly `args`. */
export async function sentArgs(t, count, args, why) {
  await untilCount(t.identityArgs, count, why + ': identity.set calls')
  await notSent(t, count, why)
  assert.deepEqual(t.identityArgs().at(-1), args, why + ': the arguments')
}
/** After a quiet interval, `t` has exactly `count` identity.set calls, all within the schema it listed. */
export async function notSent(t, count, why, ms) {
  await quiet(ms)
  hasSent(t, count, why)
}
/** `t` has exactly `count` identity.set calls now, all within the schema it listed. */
export function hasSent(t, count, why) {
  assert.equal(t.identityArgs().length, count, why + ': the number of identity.set calls: ' + show(t.identityArgs()))
  assert.deepEqual(t.problems(), [], why + ': calls outside the listed schema')
}
/** The wait for a board was over before the case could look: this start of core tells nothing about it. */
class WaitOver extends Error {}
/** A case can only judge a wait while it lasts: `at` (now, or when a call arrived) at its end or later throws WaitOver. */
export function inWait(deadline, at = Date.now()) {
  const late = at - deadline
  if (late >= -HARNESS.earlyMs) throw new WaitOver('harness: the wait was over before the case could look (' + late + ' ms late)')
}
/**
 * Runs `attempt`, which starts core anew, until one start was fast enough to look within the wait. The wait is real time, so on
 * a busy machine a start may outlast it. Only that is tried again (HARNESS.starts at most); any other failure is the case's.
 */
export async function withinWait(attempt) {
  for (let left = HARNESS.starts - 1; ; left--) {
    try { return await attempt() } catch (error) { if (!(error instanceof WaitOver) || left === 0) throw error }
  }
}
/** The connector announces a changed tool list; waits until core has listed the tools again. */
export async function relisted(t) {
  const before = t.lists()
  assert.ok(t.listChanged() > 0, 'no open listen stream to announce tools/list_changed on')
  assert.ok(await until(() => t.lists() > before, HARNESS.connectMs, HARNESS.pollMs), 'core did not list the tools again after tools/list_changed')
}
/** The link loses its connection (tokens and streams dropped) and connects again. */
export async function reconnected(w, t, targetId) {
  const listsBefore = t.lists()
  t.fake.dropAccess()
  await w.until(targetId, (v) => v.state === SEAM_TARGETS.state.connected && t.lists() > listsBefore, 'connected again (a new tools list)')
}
