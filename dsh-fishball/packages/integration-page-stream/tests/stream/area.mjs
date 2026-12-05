/**
 * One business area of the stream rows. Every area shares ONE booted world (a boot is most of the run):
 * the entry runs the common setup, then each area's `collect` in order, each into its own facts and
 * behind a reset boundary (its page topics withdrawn afterwards), so a failing area turns only its own
 * rows red. A subclass overrides `collect` and `rows`, and `reset` (calling super) when it changes more
 * than page topics; the browser area overrides `options`.
 */
import { caseTest } from 'fishball-test-helpers/cases'
import { BUDGET } from '../constants.mjs'

/** `f` once every key was collected, else the error that stopped the collection. */
export function collected(f, keys) {
  for (const key of keys) if (f[key] === undefined) throw f.error ?? new Error('fact ' + key + ' was not collected')
  return f
}

export class StreamArea {
  #facts
  constructor(name) { this.name = name }

  /** Collect this area's facts `f` on the booted world `h`; `base` holds the common setup's facts. */
  async collect(h, f, base) {}

  /** Register this area's rows (read their facts with `read`). */
  rows() {}

  options() { return { timeout: BUDGET.caseMs } }

  test(id, row, title, fn) { return caseTest(id, row, title, this.options(), fn) }

  /** Undo what `collect` may have left behind, even after a failure (base: withdraw the page topics). */
  async reset(h) { await h.call('pageDisposeAll') }

  async run(h, base) {
    const f = {}
    try { await this.collect(h, f, base) } catch (error) { f.error = error } finally {
      await this.reset(h).catch((error) => { f.error ??= error })
    }
    return f
  }

  /** Register this area's rows over the shared `facts` source. */
  register(facts) {
    this.#facts = facts
    this.rows()
  }

  /** The common facts with this area's, once `keys` were collected. */
  async read(...keys) {
    const all = await this.#facts()
    return collected({ ...all, ...all[this.name] }, keys)
  }
}
