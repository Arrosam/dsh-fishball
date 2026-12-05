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
 * The entry whose hook the current async context runs in. Module-wide on purpose: a hook of one
 * connector activation that reaches another (a reload while it runs) is still inside a hook.
 */
const insideHook = new AsyncLocalStorage()

const copy = (value) => {
  try { return structuredClone(value) } catch { return undefined }
}
const closedResult = () => refusalResult(REFUSAL.operationFailed)
const rejection = (code) => Object.assign(new Error(code), { code })

/**
 * @param deps.table - table.js
 * @param deps.logger - `{info, warn}`
 * @param [deps.timeoutMs] - one hook's bound. K2's contributed-tool ceiling by default: a hook is
 *   plugin code on a tool call, like a contributed tool, and is answered before DSH's MCP client
 *   gives up on the call.
 */
export function createChain({ table, logger, timeoutMs = TOOL_LIMITS.ceiling.timeoutMs }) {
  /** A failure, logged once per override, hook and kind. */
  function failed(entry, hook, kind) {
    const key = hook + LOG.keySeparator + kind
    if (entry.logged.has(key)) return
    entry.logged.add(key)
    logger.warn(LOG.failed, entry.id, hook, kind)
  }

  /**
   * Runs `fn(signal)` inside the hook mark, under the timeout. `signal` aborts on the timeout and
   * on the client's own abort. A hook that never settles is left behind; its late value is dropped.
   * @returns `{value}` or `{failure}` (already logged)
   */
  async function invoke(entry, hook, fn, clientSignal) {
    const timer = new AbortController()
    const timeout = setTimeout(() => timer.abort(HOOK_FAILURE.timeout), timeoutMs)
    // A pending hook never keeps the DSH process alive on its own.
    timeout.unref?.()
    const signal = clientSignal === undefined ? timer.signal : AbortSignal.any([clientSignal, timer.signal])
    const timedOut = new Promise((resolve) => timer.signal.addEventListener('abort', () => resolve({ failure: HOOK_FAILURE.timeout }), { once: true }))
    try {
      const ran = insideHook.run(entry, () => Promise.resolve().then(() => fn(signal)))
        .then((value) => ({ value }), () => ({ failure: HOOK_FAILURE.threw }))
      const outcome = await Promise.race([ran, timedOut])
      if (outcome.failure !== undefined) failed(entry, hook, outcome.failure)
      return outcome
    } finally {
      clearTimeout(timeout)
    }
  }

  /**
   * One `before` or `after` hook: `{value}` when it returned a value `accept` takes, `{}` to keep the
   * current one (it returned undefined, or failed open), `{closed: true}` when it failed closed.
   */
  async function adjust(entry, hook, fn, { accept, invalid }, signal) {
    const outcome = await invoke(entry, hook, fn, signal)
    if (outcome.failure === undefined) {
      if (outcome.value === undefined) return {}
      const value = accept(outcome.value)
      if (value !== undefined) return { value }
      failed(entry, hook, invalid)
    }
    return entry.def.failure === FAILURE_POLICY.closed ? { closed: true } : {}
  }

  /** The body's `stages`: each stage runs every active override's own, in order; never throws. */
  function stagesFor(active, callFor, signal) {
    const staged = active.filter((entry) => entry.def.stages !== undefined)
    if (staged.length === 0) return undefined
    const names = new Set(staged.flatMap((entry) => Object.keys(entry.def.stages)))
    return Object.freeze(Object.fromEntries([...names].map((name) => [name, async (input) => {
      for (const entry of staged) {
        const stage = entry.def.stages[name]
        if (stage !== undefined) await invoke(entry, name, (hookSignal) => stage(copy(input), callFor(hookSignal)), signal)
      }
    }])))
  }

  /**
   * The replacement in place of the body. `next` runs the body once, outside the hook mark (the
   * body is the connector's own code); a second call or invalid arguments fail the replacement.
   * On a failure open, the body's answer stands when `next` already ran it, else the body runs now.
   */
  async function replaced(entry, args, stages, port, callFor, signal) {
    let ran
    let broke
    const next = (input = args) => {
      if (ran !== undefined) broke = HOOK_FAILURE.nextReused
      else {
        const checked = copy(input)
        if (checked !== undefined && port.accepts(checked)) {
          ran = insideHook.exit(() => port.body(checked, stages))
          return ran.then((result) => copy(result.structuredContent))
        }
        broke = HOOK_FAILURE.invalidArguments
      }
      return Promise.reject(rejection(broke))
    }
    const outcome = await invoke(entry, HOOK.replace, (hookSignal) => entry.def.replace(copy(args), callFor(hookSignal), next), signal)
    if (outcome.failure === undefined) {
      const fitted = broke === undefined && outcome.value !== undefined ? port.fit(outcome.value) : undefined
      if (fitted !== undefined) return fitted
      failed(entry, HOOK.replace, broke ?? HOOK_FAILURE.invalidAnswer)
    }
    if (entry.def.failure === FAILURE_POLICY.closed) return closedResult()
    // Held in `ran`, so a timed-out replacement that calls `next` late cannot run the body again.
    ran ??= port.body(args, stages)
    return ran
  }

  /**
   * @param tool - a K1 core tool name
   * @param context - `{args, principal: {key, name}, signal?}`; `args` already passed the checks
   * @param port - see the module comment
   * @returns the CallToolResult to answer
   */
  async function run(tool, { args, principal, signal }, port) {
    // Loop protection: a built-in reached from inside a hook runs as it is.
    if (insideHook.getStore() !== undefined) {
      logger.info(LOG.bypassed, tool)
      return port.body(args)
    }
    const { active, wraps, replacement } = table.plan(tool)
    if (active.length === 0) return port.body(args)
    const who = Object.freeze({ key: principal.key, name: principal.name ?? null })
    let current = args
    const callFor = (hookSignal) => Object.freeze({ tool, args: copy(current), principal: who, signal: hookSignal })
    const argumentsCheck = { accept: (value) => { const checked = copy(value); return checked !== undefined && port.accepts(checked) ? checked : undefined }, invalid: HOOK_FAILURE.invalidArguments }
    const answerCheck = { accept: port.fit, invalid: HOOK_FAILURE.invalidAnswer }

    for (const entry of wraps.filter((each) => each.def.before !== undefined)) {
      const step = await adjust(entry, HOOK.before, (hookSignal) => entry.def.before(copy(current), callFor(hookSignal)), argumentsCheck, signal)
      if (step.closed) return closedResult()
      if (step.value !== undefined) current = step.value
    }
    const stages = stagesFor(active, callFor, signal)
    let result = replacement === undefined ? await port.body(current, stages) : await replaced(replacement, current, stages, port, callFor, signal)
    for (const entry of wraps.filter((each) => each.def.after !== undefined).reverse()) {
      const step = await adjust(entry, HOOK.after, (hookSignal) => entry.def.after(copy(result.structuredContent), callFor(hookSignal)), answerCheck, signal)
      if (step.closed) return closedResult()
      if (step.value !== undefined) result = step.value
    }
    return result
  }

  return Object.freeze({ run })
}
