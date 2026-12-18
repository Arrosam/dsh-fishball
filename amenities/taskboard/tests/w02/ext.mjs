/**
 * W02 world ops (child side of ../w02-stale-epoch-attach.test.mjs): the system rows' ops (../system/ext.mjs) plus the
 * board's registered task port (held by ./fake-core-port.mjs) and calls that can run in the background while the parent
 * changes the fake core's targets: the port's attach, and a tool in an agent's own scope.
 */
import { ops as systemOps } from '../system/ext.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

const core = () => globalThis[FAKE_CORE.stateKey]
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })

export const ops = (input) => {
  const base = systemOps(input)
  const pending = new Map()
  const settled = (promise) => promise.then((value) => ({ value: value ?? null }), (error) => ({ threw: failureOf(error) }))
  return {
    ...base,
    /** Whether the board registered a port, and how often it registered / withdrew one. */
    w02Port: () => ({ held: Boolean(core().w02?.port), registrations: core().w02?.registrations ?? 0, withdrawn: core().w02?.withdrawn ?? 0 }),
    /** port.attach(args) awaited: its value or what it threw. */
    w02Attach: ({ args }) => settled(Promise.resolve().then(() => core().w02.port.attach(args))),
    /** port.attach(args) started under key; w02Settled({key}) awaits it. */
    w02AttachStart({ key, args }) { pending.set(key, settled(Promise.resolve().then(() => core().w02.port.attach(args)))); return true },
    /** The board's own tool, started under key in the agent's scope (as ../system/ext.mjs tool runs it). */
    w02ToolStart({ key, sessionId, name, args }) { pending.set(key, base.tool({ sessionId, name, args })); return true },
    async w02Settled({ key }) { const out = await pending.get(key); pending.delete(key); return out },
  }
}
