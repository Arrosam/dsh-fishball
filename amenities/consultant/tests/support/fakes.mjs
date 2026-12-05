/**
 * Fakes for the host faces consultant_ask uses: DSH's subagents service (startActivation), the tool
 * call's exec, a manager agent context and a logger. They record what the code under test does and
 * expose each step of a consultation as a promise, so a case waits for an event, never for a number
 * of event-loop turns.
 */
import { deferred } from 'fishball-test-helpers/react-shim'

const CHILD_PREFIX = 'consultant-child-'
/** The system-prompt slot the consultant's guide is placed in (DSH's section order name). */
export const SECTION_ORDER = 'DEPLOYMENT_PERSONA_SUFFIX'

/**
 * One startActivation's child. result: the deferred run result. waiting: resolves once the caller
 * reads the result (it has finished starting and waits for the answer). disposed: resolves at the
 * first dispose. events: 'disposed' and 'released' (the dispose promise settled), in order.
 */
class FakeRun {
  constructor(index, { disposeError, gateDispose }) {
    this.childId = CHILD_PREFIX + index
    this.result = deferred()
    this.waiting = deferred()
    this.disposed = deferred()
    this.gate = gateDispose ? deferred() : undefined
    this.disposals = 0
    this.events = []
    this.disposeError = disposeError
  }

  activation() {
    const run = this
    return {
      childId: run.childId,
      get result() { run.waiting.resolve(); return run.result.promise },
      dispose() {
        run.disposals++
        run.events.push('disposed')
        run.disposed.resolve()
        const done = (run.gate?.promise ?? Promise.resolve()).then(() => { run.events.push('released') })
        return run.disposeError ? done.then(() => Promise.reject(run.disposeError)) : done
      },
    }
  }
}

/**
 * DSH's subagents service. Every startActivation is recorded in calls; a started child in runs.
 * startError: every start rejects with it. disposeError: dispose rejects. gateDispose: dispose
 * settles only once run.gate resolves. onStart(spec): runs before the start answers.
 */
export class FakeSubagents {
  constructor({ startError, onStart, ...runOptions } = {}) {
    Object.assign(this, { startError, onStart, runOptions, calls: [], runs: [] })
    this.service = { startActivation: (spec) => this.start(spec) }
  }

  start(spec) {
    this.calls.push(spec)
    this.onStart?.(spec)
    if (this.startError) return Promise.reject(this.startError)
    const run = new FakeRun(this.calls.length, this.runOptions)
    this.runs.push(run)
    return Promise.resolve(run.activation())
  }

  disposals() { return this.runs.reduce((sum, run) => sum + run.disposals, 0) }
}

/** A tool call's exec: the calling manager agent and a live AbortController's signal. */
export function fakeExec(agent) {
  const controller = new AbortController()
  return { controller, exec: { agent, signal: controller.signal } }
}

export function fakeLogger() {
  const warnings = []
  return { warnings, warn: (...args) => warnings.push(args), info() {}, debug() {}, error() {} }
}

/** A manager agent context: tools.register and (unless systemPrompt is false) systemPrompt. */
export function fakeAgentCtx({ order, systemPrompt = true } = {}) {
  const tools = []
  const sections = []
  const agentCtx = { tools: { register(tool) { tools.push(tool); return () => {} } } }
  if (systemPrompt) {
    agentCtx.systemPrompt = {
      getSectionOrder: (name) => (name === SECTION_ORDER ? order : undefined),
      section(section) { sections.push(section); return () => {} },
    }
  }
  return { agentCtx, tools, sections }
}
