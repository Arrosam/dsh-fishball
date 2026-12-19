/**
 * Watch service entry: constructs the coordinator that backs service.watch (finish/inspect/reconcile),
 * service.watchPause/watchResume/watchConvert and the watch tools. The coordinator-hook binds it to
 * the taskboard service through runtime.js.
 */
import { createWatchCoordinator } from './coordinator.js'

export { createWatchCoordinator }
export { bindWatchRuntime, watchRuntimeOf } from './runtime.js'

export function createWatchService(options = {}) {
  return createWatchCoordinator(options)
}
