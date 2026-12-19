/**
 * Slice A extension point for the taskboard index: the v1→v2 Watch migration hook and the per-core
 * Watch coordinator binding. attachWatchCoordinator binds service.watch + owner watch methods and
 * subscribes to the payload-less schedule/changed event, always re-reading catalog/view/history.
 */
import { migrateWatchBoard as migrateWatchBoardImpl } from './migration.js'
import { createWatchCoordinator } from './coordinator.js'
import { bindWatchRuntime } from './runtime.js'

export async function migrateWatchBoard(input) {
  return migrateWatchBoardImpl(input)
}

export function attachWatchCoordinator(input) {
  if (!input || !input.store || !input.service) return undefined
  const coordinator = createWatchCoordinator(input)
  const unbind = bindWatchRuntime(input.service, coordinator)
  let off
  try {
    if (typeof input.ctx?.on === 'function') {
      const disposer = input.ctx.on('schedule/changed', () => coordinator.onScheduleChanged())
      if (typeof disposer === 'function') off = disposer
    }
  } catch { /* the coordinator still works without the Host event */ }
  // Restart recovery: reconcile pending intents and orphaned schedule markers once per binding.
  void coordinator.reconcile().catch((error) => input.logger?.warn?.('Task Board watch startup reconcile failed (%s)', error?.code ?? error?.name))
  let disposed = false
  return {
    dispose() {
      if (disposed) return
      disposed = true
      try { off?.() } catch { /* each disposer runs */ }
      unbind()
      coordinator.dispose()
    },
    onManagerSetup() {},
    onProjectSetup() {},
    onTaskSetup() {},
  }
}
