/**
 * Fakes for the host services consultant_ask uses: DSH's subagents service (startActivation), the
 * tool call's exec, a manager agent context and a logger. They record what the code under test does;
 * nothing here knows the implementation.
 */

/** A promise with its resolve/reject exposed. */
export function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const TURNS = 20
/** Lets pending promise chains run. */
export async function settle() {
  for (let i = 0; i < TURNS; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** Observes whether a promise has settled yet. */
export function track(promise) {
  const state = { settled: false, value: undefined }
  promise.then((value) => { state.settled = true; state.value = value })
  return state
}

const CHILD_PREFIX = 'consultant-child-'

/**
 * DSH's subagents service. Each startActivation call is recorded with its own controllable run:
 * run.result (deferred result), run.disposals (dispose calls), run.disposeGate (when set, dispose's
 * promise waits for it). startError: every start rejects with it. disposeError: dispose rejects.
 * onStart(spec, run): runs before the activation is returned (e.g. to abort the signal).
 */
export function fakeSubagents({ startError, disposeError, onStart, gateDispose = false } = {}) {
  const calls = []
  const runs = []
  const service = {
    async startActivation(spec) {
      calls.push(spec)
      if (startError) throw startError
      const run = { childId: CHILD_PREFIX + calls.length, result: deferred(), disposals: 0, disposeGate: gateDispose ? deferred() : undefined }
      runs.push(run)
      onStart?.(spec, run)
      return {
        childId: run.childId,
        result: run.result.promise,
        dispose() {
          run.disposals++
          if (disposeError) return Promise.reject(disposeError)
          return run.disposeGate?.promise ?? Promise.resolve()
        },
      }
    },
  }
  return { service, calls, runs, disposals: () => runs.reduce((sum, run) => sum + run.disposals, 0) }
}

/** A tool call's exec: the calling manager agent and a live AbortController's signal. */
export function fakeExec(agent) {
  const controller = new AbortController()
  return { controller, exec: { agent, signal: controller.signal } }
}

export function fakeLogger() {
  const warnings = []
  const logger = { warnings, warn: (...args) => warnings.push(args), info() {}, debug() {}, error() {} }
  return logger
}

/** A manager agent context: tools.register and (unless systemPrompt is false) systemPrompt. */
export function fakeAgentCtx({ order, systemPrompt = true } = {}) {
  const tools = []
  const sections = []
  const orderQueries = []
  const agentCtx = { tools: { register(tool) { tools.push(tool); return () => {} } } }
  if (systemPrompt) {
    agentCtx.systemPrompt = {
      getSectionOrder(name) { orderQueries.push(name); return order },
      section(section) { sections.push(section); return () => {} },
    }
  }
  return { agentCtx, tools, sections, orderQueries }
}
