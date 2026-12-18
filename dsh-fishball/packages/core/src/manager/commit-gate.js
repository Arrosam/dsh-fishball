/**
 * Serializes the two durable commits whose order decides which main owns a task card's silent answer copies (C05a):
 * main's Clear (the chat record's rename to the next main id, session.js `switchSession`) and a task card round's
 * formal send (the copies stored and the close queued, questions.js `commitRound`). Both hold the gate across their
 * durable writes, so whether a send committed before or after a Clear is decidable from the order they ran in.
 */
export function createCommitGate() {
  let tail = Promise.resolve()
  return Object.freeze({
    /** Runs `work` after every earlier commit and resolves or rejects with its result. */
    run(work) {
      const result = tail.then(work)
      tail = result.catch(() => {})
      return result
    },
  })
}

/** The gate for callers without one: runs every commit at once (single-module use and tests). */
export const NO_COMMIT_GATE = Object.freeze({ run: (work) => work() })
