/**
 * A consultant (createConsultant) over fresh fakes, and the shared vocabulary of the request and
 * lifecycle suites. Values are stated from the requirements, not read from src/constants.js.
 */
import { createConsultant } from '../../src/consultant.js'
import { FakeSubagents, fakeExec } from './fakes.mjs'
import { ROUTE } from './routes.mjs'

export { ROUTE }

export const CODE = Object.freeze({ model: 'CONFIGURE_MODEL', unavailable: 'UNAVAILABLE', failed: 'CONSULTATION_FAILED', input: 'INVALID_INPUT', empty: 'EMPTY_ADVICE' })
export const EMPTY_REFUSAL = Object.freeze({ ok: false, code: CODE.empty, message: 'The consultant gave no advice; you can ask again.' })
export const QUESTION = 'Which migration is easier to roll back?'
export const SUBJECT = 'Migration review'
export const EVIDENCE = 'Plan A drops a column; plan B adds a view.'
export const ADVICE = 'Prefer plan B because it is additive.'
export const AGENT = Object.freeze({ id: 'manager-agent' })
export const VALID_INPUT = Object.freeze({ question: QUESTION })
export const STOP = Object.freeze({ completed: 'completed', aborted: 'aborted', error: 'error' })

export const text = (t) => ({ type: 'text', text: t })
export const completed = (t) => ({ output: [text(t)], stopReason: STOP.completed })
export const codeError = (code) => Object.assign(new Error('fake failure'), code === undefined ? {} : { code })

export function assertRefusal(assert, value, code) {
  assert.equal(value.ok, false)
  assert.equal(value.code, code)
  assert.equal(typeof value.message, 'string')
}

/**
 * Resolves once the ask reads its child's result; fails (instead of hanging) when the ask answers first.
 * The early branch is handled so its later rejection, after the normal path won, is not unhandled.
 */
export function untilWaiting(run, pending) {
  const early = pending.then((value) => { throw new Error('answered before waiting for the result: ' + JSON.stringify(value)) })
  early.catch(() => {})
  return Promise.race([run.waiting.promise, early])
}

export class Consultation {
  /**
   * route: getModel's value, or a function answering it per ask (an explicit undefined stays unset).
   * host: getSubagents (default: the fake service). subagents, logger: injected fakes.
   */
  constructor(options = {}) {
    const route = Object.hasOwn(options, 'route') ? options.route : ROUTE
    this.subagents = options.subagents ?? new FakeSubagents()
    this.consultant = createConsultant({
      getModel: typeof route === 'function' ? route : () => route,
      getSubagents: options.host ?? (() => this.subagents.service),
      logger: options.logger,
    })
  }

  /** One ask with an explicit input and exec (no default parameters: undefined must stay undefined). */
  ask(input, exec) { return this.consultant.ask(input, exec) }
  askValid(exec = fakeExec(AGENT).exec) { return this.ask(VALID_INPUT, exec) }

  /** Start one ask and wait until it has started its child and waits for the result. */
  async started(input = VALID_INPUT) {
    const { exec, controller } = fakeExec(AGENT)
    const pending = this.ask(input, exec)
    const run = this.subagents.runs.at(-1)
    await untilWaiting(run, pending)
    return { pending, controller, exec, run }
  }

  /** Start one ask, let its child answer `result`, and return the ask's answer. */
  async answer(result, input) {
    const { pending, run } = await this.started(input)
    run.result.resolve(result)
    return pending
  }
}