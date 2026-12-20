/**
 * The project-icon area's system world: one real standalone Fishball DSH with core (../support/core-world.mjs
 * bootCore, with this area's extension ./ext.mjs over core's own world ops) and fake target DSHs
 * (../wire/world.mjs fakeTarget, fishball-test-helpers/fake-connector). Every action goes through a public
 * surface: `fishballInstance.mainIcon.set`, `ui.targets`, `bridge`, `fishballStatus`, the manager's model
 * request and the fakes' recorded calls.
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
import { fakeTarget, wireHome } from '../wire/world.mjs'
import { FIXTURE, HARNESS, MAIN_ICON, TOOL } from './constants.mjs'

const EXTENSION = path.join(import.meta.dirname, 'ext.mjs')
const booted = []
after(async () => { for (const h of booted.splice(0).reverse()) await h.stop().catch(() => {}) })

/** embed-UI's identity tool as a connector lists it (one `icon` member: an object or null). */
export const identityTool = Object.freeze({
  name: TOOL.identity, description: 'Set the calling principal\'s icon.',
  inputSchema: Object.freeze({ type: 'object', required: [TOOL.identityArgument], properties: Object.freeze({ [TOOL.identityArgument]: Object.freeze({ type: ['object', 'null'] }) }) }),
})
/** embed-UI's notify tool (a contributed tool the model is offered: the control for the withholding rows). */
export const notifyTool = Object.freeze({
  name: TOOL.notify, description: 'Show a notice to the user.',
  inputSchema: Object.freeze({ type: 'object', required: ['message'], properties: Object.freeze({ message: Object.freeze({ type: 'string' }) }) }),
})

/**
 * A fake target DSH. `identity` lists embed-UI's identity tool (default true); `refuse()` makes the next
 * identity.set calls answer a refusal until `accept()`. Answers {fake, identityArgs(), accessArgs(), lists()}.
 */
export async function target(name, { identity = true } = {}) {
  const script = { refuse: false }
  const tools = [...connectorTools(K1.TOOLS), notifyTool, ...(identity ? [identityTool] : [])]
  const fake = await fakeTarget({ name, tools, onTool: (tool) => ([TOOL.identity, TOOL.accessUrl].includes(tool) ? {} : undefined) })
  // A refusal is not an onTool answer (onTool results are wrapped as successes): the identity call is answered here.
  const own = fake.toolResult.bind(fake)
  fake.toolResult = async (caller, tool, args) => {
    if (tool !== TOOL.identity || !script.refuse) return own(caller, tool, args)
    fake.calls.push({ name: tool, args, clientId: caller.clientId, at: Date.now() })
    return K1.refusalResult(FIXTURE.refusal)
  }
  const argsOf = (tool) => fake.callsOf(tool).map((c) => c.args)
  return {
    fake,
    identityArgs: () => argsOf(TOOL.identity),
    accessArgs: () => argsOf(TOOL.accessUrl),
    /** How many `tools/list` requests the fake answered. */
    lists: () => fake.requests.filter((r) => String(r.body ?? '').includes('"' + HARNESS.toolsList + '"')).length,
    refuse() { script.refuse = true },
    accept() { script.refuse = false },
    /** The connector's `notifications/tools/list_changed` on every open listen stream; answers how many got it. */
    listChanged() {
      const streams = fake.openListens().filter((l) => !l.res.destroyed && !l.res.writableEnded)
      for (const l of streams) l.res.write(sseFrame({ jsonrpc: '2.0', method: HARNESS.listChanged, params: {} }))
      return streams.length
    },
  }
}

/** One booted standalone core DSH with this area's ops. `quickAccessUrl` is stored in core's settings when given. */
export async function iconWorld({ quickAccessUrl } = {}) {
  const profileConfig = { ...NATIVE_MANAGER, ...(quickAccessUrl === undefined ? {} : { quickAccessUrl }) }
  const h = await bootCore(wireHome(), { profileConfig, extension: EXTENSION })
  booted.push(h)
  const view = async (targetId) => (await h.call('targets')).targets.find((t) => t.targetId === targetId)
  const w = {
    h, view,
    snapshot: () => h.call('snapshot'),
    member: () => h.call(MAIN_ICON.op.member),
    /** `fishballInstance.mainIcon.set(value)`; fails the case if the call threw. */
    async set(value) {
      const got = await h.call(MAIN_ICON.op.set, { value })
      assert.equal(got?.thrown, null, 'mainIcon.set threw for ' + JSON.stringify(value) + ': ' + got?.thrown)
    },
    watch: () => h.call(MAIN_ICON.op.watch),
    emits: () => h.call(MAIN_ICON.op.emits),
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
export const quiet = () => sleep(HARNESS.quietMs)