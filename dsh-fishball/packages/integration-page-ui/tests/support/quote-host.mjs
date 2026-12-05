/**
 * A forked DSH fixture process the quote rows talk to over IPC. Every wait on it is bounded: a reply
 * races the child's exit and the remaining budget, and its listeners and timer go on every path, so a
 * connected child that never answers fails the row instead of hanging the release run.
 */
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

export const QUOTE_HOST = Object.freeze({
  shutdownMs: 3000, pollMs: 20, encoding: 'utf8', kill: 'SIGKILL',
  silent: 'the fixture did not answer ', exited: 'the fixture exited (', timedOut: 'Timed out waiting for ',
})

export class QuoteHostHelper {
  #output = ''

  /** Fork `file` with `env`; the test's teardown disconnects it and kills it if it lingers. `redact` hides a secret in reports. */
  constructor(t, file, env, redact = null) {
    this.redact = redact
    this.child = fork(file, { env, silent: true })
    this.exited = once(this.child, 'exit')
    for (const stream of [this.child.stdout, this.child.stderr]) stream.setEncoding(QUOTE_HOST.encoding).on('data', (chunk) => { this.#output += chunk })
    t.after(() => this.stop())
  }

  /** Everything the child wrote so far (stdout and stderr). */
  output() { return this.#output }
  /** The output fit for a failure message. */
  report() { return this.redact ? this.#output.replace(this.redact.pattern, this.redact.with) : this.#output }

  async stop() {
    if (this.child.connected) this.child.disconnect()
    if (this.child.exitCode !== null || this.child.signalCode !== null) return
    const kill = setTimeout(() => this.child.kill(QUOTE_HOST.kill), QUOTE_HOST.shutdownMs)
    try { await this.exited } finally { clearTimeout(kill) }
  }

  /** The child's next IPC message, or the first one when `send` is given (sent once listening). */
  request(send, budgetMs) {
    const { child } = this
    return new Promise((resolve, reject) => {
      const settle = (fn, value) => { clearTimeout(timer); child.off('message', onMessage); child.off('exit', onExit); fn(value) }
      const onMessage = (message) => settle(resolve, message)
      const onExit = (code, signal) => settle(reject, new Error(QUOTE_HOST.exited + (code ?? signal) + '):\n' + this.report()))
      const timer = setTimeout(() => settle(reject, new Error(QUOTE_HOST.silent + JSON.stringify(send ?? null))), Math.max(0, budgetMs))
      child.on('message', onMessage)
      child.once('exit', onExit)
      if (send === undefined) return
      try { child.send(send) } catch (error) { settle(reject, error) }
    })
  }

  /** Polls `read(remainingMs)` until it answers a value; past `budgetMs` it throws, naming `what`. */
  async until(read, what, budgetMs) {
    const deadline = Date.now() + budgetMs
    do {
      const value = await read(deadline - Date.now())
      if (value) return value
      await sleep(QUOTE_HOST.pollMs)
    } while (Date.now() < deadline)
    throw new Error(QUOTE_HOST.timedOut + what)
  }
}
