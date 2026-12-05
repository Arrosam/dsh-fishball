/**
 * A queue that runs async work one at a time, each item after the previous one settled (resolved or
 * failed): a failure is the caller's, never the next item's. Used wherever one writer or one close
 * must start from what the previous one committed (store.js, close-service.js, project-service.js).
 * @returns {(work: () => Promise<T>) => Promise<T>}
 */
export function serialQueue() {
  let tail = Promise.resolve()
  return (work) => {
    const run = tail.then(work)
    tail = run.catch(() => {})
    return run
  }
}
