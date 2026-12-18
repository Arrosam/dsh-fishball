/**
 * C07 system world ops (child side of ../c07-close-withdraw-system.test.mjs, booted DSH with core): C02's system ops
 * (task Sessions made by the board's taskSessions.create, card calls by path, a preset board port with taskStanding)
 * plus calls of fishballInstance.taskCards.withdrawTask by a chosen caller, as L02 reaches boardQueue: a traced row of
 * the board producer or of another plugin, the member detached from its instance, or core's service as the harness
 * extension's own context sees it. Harness only.
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as c02Ops } from '../c02/sys-world.mjs'
import { C07 } from './names.mjs'
export { prepare, ready } from '../c02/sys-world.mjs'

const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })

export function ops(input) {
  const { ctx } = input
  const base = c02Ops(input)
  const rows = new Map()
  const rowOf = (name) => { if (!rows.has(name)) rows.set(name, rootContext(ctx).then((root) => loadCaller(root, name))); return rows.get(name) }
  return {
    ...base,
    /** withdrawTask(taskId) by `caller` reached `how` (C07.how): {value} when it resolves, {error} when it rejects, {missing} without the member. */
    async c07Withdraw({ caller = C07.board, how = C07.how.member, taskId }) {
      const member = how === C07.how.root ? ctx.get(CORE_WORLD.services.instance)?.[C07.member] : (await rowOf(caller)).instance[C07.member]
      const method = member?.[C07.method]
      if (typeof method !== 'function') return { missing: true }
      try {
        return { value: how === C07.how.detached ? await method(taskId) : await member[C07.method](taskId) }
      } catch (error) { return { error: failureOf(error) } }
    },
  }
}
