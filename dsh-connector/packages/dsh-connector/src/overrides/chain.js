/**
 * One overridden call of a built-in tool (docs/design/connector-tool-override "Validation and
 * isolation", "Loop protection"). dispatch.js hands each call a port over the built-in:
 * - `body(args, stages?)` → the built-in body's checked CallToolResult (never rejects);
 * - `accepts(args)` → whether arguments pass the tool's K1 input schema and payload rules;
 * - `fit(answer)` → the CallToolResult of a structured answer, or undefined when it breaks K1.
 * Hooks see copies of the arguments and of the answer's `structuredContent`, so a hook that
 * mutates what it was given changes nothing; only a returned value that passes the checks counts.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { REFUSAL, refusalResult } from '../../mcp-schema/index.js'
import { TOOL_LIMITS } from '../../tools/index.js'
import { FAILURE_POLICY, HOOK, HOOK_FAILURE, LOG } from './constants.js'

/**
 * The mark of a running hook: `{running}`, true until that hook settles. Module-wide on purpose: a
 * hook of one connector activation that reaches another (a reload while it runs) is still inside a
 * hook. A timer or listener the hook leaves behind (Watchdog's patrol) keeps the store, but the
 * mark is dead by then, so later work it starts is not taken for a nested call.
 */
const insideHook = new AsyncLocalStorage()
const isInsideHook = () => insideHook.getStore()?.running === true

const copy = (value) => {
  try { return structuredClone(value) } catch { return undefined }
}
const closedResult = () => refusalResult(REFUSAL.operationFailed)
const rejection = (code) => Object.assign(new Error(code), { code })

/**
 * @param deps.table - table.js
 * @param deps.logger - `{info, warn}`
 * @param [deps.timeoutMs] - the hooks' budget for one call, from the call's start: every hook of
 *   the call (and a replacement's `next`) must settle within it. K2's contributed-tool ceiling by
 *   default: hooks are plugin code on a tool call, like a contributed tool, and one budget per call
 *   keeps several hooks from adding up past DSH's MCP client's own timeout.
 * @param [deps.now] - epoch ms
 */
export function createChain({ table, logger, timeoutMs = TOOL_LIMITS.ceiling.timeoutMs, now = Date.now }) {
  /** Tools whose in-hook call was already logged (once per tool). */
  const bypassLogged = new Set()

  /** A failure, logged once per override, hook and kind. */
  function failed(entry, hook, kind) {
    const key = hook + LOG.keySeparator + kind
    if (entry.logged.has(key)) return
    entry.logged.add(key)
    logger.warn(LOG.failed, entry.id, hook, kind)
  }

  /**
   * Runs `fn(signal)` inside a hook mark, until the call's deadline. `signal` aborts at the
   * deadline and on the client's own abort. A hook still running at the deadline is left behind;
   * its late value is dropped.
   * @returns `{value}` or `{failure}` (already logged)
   */
  async function invoke(call, entry, hook, fn) {
    const timer = new AbortController()
    const timeout = setTimeout(() => timer.abort(HOOK_FAILURE.timeout), Math.max(0, call.deadline - now()))
    // A pending hook never keeps the DSH process alive on its own.
    timeout.unref?.()
    const signal = call.signal === undefined ? timer.signal : AbortSignal.any([call.signal, timer.signal])
    const timedOut = new Promise((resolve) => timer.signal.addEventListener('abort', () => resolve({ failure: HOOK_FAILURE.timeout }), { once: true }))
    const mark = { running: true }
    try {
      const ran = insideHook.run(mark, () => Promise.resolve().then(() => fn(signal)))
        .then((value) => ({ value }), () => ({ failure: HOOK_FAILURE.threw }))
      const outcome = await Promise.race([ran, timedOut])
      if (outcome.failure !== undefined) failed(entry, hook, outcome.failure)
      return outcome
    } finally {
      mark.running = false
      clearTimeout(timeout)
    }
  }

  /**
   * One `before` or `after` hook: `{value}` when it returned a value `accept` takes, `{}` to keep the
   * current one (it returned undefined, or failed open), `{closed: true}` when it failed closed.
   */
  async function adjust(call, entry, hook, fn, { accept, invalid }) {
    const outcome = await invoke(call, entry, hook, fn)
    if (outcome.failure === undefined) {
      if (outcome.value === undefined) return {}
      const value = accept(outcome.value)
      if (value !== undefined) return { value }
      failed(entry, hook, invalid)
    }
    return entry.def.failure === FAILURE_POLICY.closed ? { closed: true } : {}
  }

  /**
   * The body's `stages`: each stage runs every active override's own, in namespace order, and never
   * throws. Its `call.args` are the arguments the body runs with (a replacement's `next` may
   * change them).
   */
  function stagesFor(call, active) {
    const staged = active.filter((entry) => entry.def.stages !== undefined)
    if (staged.length === 0) return undefined
    const names = new Set(staged.flatMap((entry) => Object.keys(entry.def.stages)))
    return Object.freeze(Object.fromEntries([...names].map((name) => [name, async (input) => {
      for (const entry of staged) {
        const stage = entry.def.stages[name]
        if (stage !== undefined) await invoke(call, entry, name, (signal) => stage(copy(input), call.view(signal, call.bodyArgs)))
      }
    }])))
  }

  /**
   * The replacement in place of the body. `next` runs the body at most once, outside the hook mark
   * (the body is the connector's own code). A second call, invalid arguments, or any call after the
   * replacement has settled (it timed out and runs on) is refused and fails the replacement. On a
   * failure open, the body's answer stands when `next` already ran it, else the body runs now.
   */
  async function replaced(call, entry, stages, port) {
    let ran
    let broke
    let settled = false
    const next = (input = call.args) => {
      if (settled || broke !== undefined || ran !== undefined) broke ??= HOOK_FAILURE.nextReused
      else {
        const checked = copy(input)
        if (checked !== undefined && port.accepts(checked)) {
          call.bodyArgs = checked
          ran = insideHook.exit(() => port.body(checked, stages))
          return ran.then((result) => copy(result.structuredContent))
        }
        broke = HOOK_FAILURE.invalidArguments
      }
      return Promise.reject(rejection(broke))
    }
    const outcome = await invoke(call, entry, HOOK.replace, (signal) => entry.def.replace(copy(call.args), call.view(signal, call.args), next))
    settled = true
    if (outcome.failure === undefined) {
      const fitted = broke === undefined && outcome.value !== undefined ? port.fit(outcome.value) : undefined
      if (fitted !== undefined) return fitted
      failed(entry, HOOK.replace, broke ?? HOOK_FAILURE.invalidAnswer)
    }
    if (entry.def.failure === FAILURE_POLICY.closed) return closedResult()
    if (ran === undefined) {
      call.bodyArgs = call.args
      ran = port.body(call.args, stages)
    }
    return ran
  }

  /**
   * @param tool - a K1 core tool name
   * @param context - `{args, principal: {key, name}, signal?}`; `args` already passed the checks.
   *   `principal` is read only when an override is active (it may be a getter).
   * @param port - see the module comment
   * @returns the CallToolResult to answer
   */
  async function run(tool, context, port) {
    // Loop protection: a built-in reached from inside a running hook runs as it is.
    if (isInsideHook()) {
      if (!bypassLogged.has(tool)) {
        bypassLogged.add(tool)
        logger.info(LOG.bypassed, tool)
      }
      return port.body(context.args)
    }
    const { active, wraps, replacement } = table.plan(tool)
    if (active.length === 0) return port.body(context.args)
    const { key, name } = context.principal
    const principal = Object.freeze({ key, name: name ?? null })
    // One call's state: its arguments as the hooks leave them, the arguments the body runs with,
    // and the hooks' common deadline.
    const call = {
      args: context.args, bodyArgs: context.args, signal: context.signal, deadline: now() + timeoutMs,
      view: (signal, args) => Object.freeze({ tool, args: copy(args), principal, signal }),
    }
    const argumentsCheck = { accept: (value) => { const checked = copy(value); return checked !== undefined && port.accepts(checked) ? checked : undefined }, invalid: HOOK_FAILURE.invalidArguments }
    const answerCheck = { accept: port.fit, invalid: HOOK_FAILURE.invalidAnswer }

    // `before` outer → inner, in namespace order.
    for (const entry of wraps.filter((each) => each.def.before !== undefined)) {
      const step = await adjust(call, entry, HOOK.before, (signal) => entry.def.before(copy(call.args), call.view(signal, call.args)), argumentsCheck)
      if (step.closed) return closedResult()
      if (step.value !== undefined) call.args = step.value
    }
    call.bodyArgs = call.args
    const stages = stagesFor(call, active)
    let result = replacement === undefined ? await port.body(call.args, stages) : await replaced(call, replacement, stages, port)
    // `after` inner → outer: the reverse of `before`, so the outermost wrap has the last word.
    for (const entry of wraps.filter((each) => each.def.after !== undefined).reverse()) {
      const step = await adjust(call, entry, HOOK.after, (signal) => entry.def.after(copy(result.structuredContent), call.view(signal, call.args)), answerCheck)
      if (step.closed) return closedResult()
      if (step.value !== undefined) result = step.value
    }
    return result
  }

  return Object.freeze({ run })
}
