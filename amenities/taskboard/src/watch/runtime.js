/** Per-service mutable Watch coordinator binding (filled when a core binding attaches). */
const runtimes = new WeakMap()

export function bindWatchRuntime(service, runtime) {
  runtimes.set(service, runtime)
  return () => { if (runtimes.get(service) === runtime) runtimes.delete(service) }
}

export function watchRuntimeOf(service) {
  return runtimes.get(service)
}
