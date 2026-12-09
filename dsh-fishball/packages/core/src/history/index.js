/**
 * createHistory (ARCHITECTURE.md §1.2): history trim's one entry for core's main row. Host services are read per
 * call through `ctx.get`, so services that load later or are replaced are used.
 */
import { HISTORY } from './constants.js'
import { createDurableFiles } from './durable.js'
import { createFence } from './fence.js'
import { createRebindRegistry } from './rebind.js'
import { createRotation } from './rotation.js'
import { SessionStore } from './session-store.js'

const { services } = HISTORY

/**
 * `session` is session.js historyPort(); `participants` the RebindParticipants in HISTORY.rebind.participant order;
 * `thresholdBytes()` the stored-log size a switch needs (history/config.js HISTORY_SIZE).
 */
export function createHistory(ctx, { session, participants, thresholdBytes, logger }) {
  const registry = createRebindRegistry()
  for (const participant of participants) registry.register(participant)
  const store = new SessionStore(ctx)
  const files = session.files
  const durable = createDurableFiles(undefined, { root: files.directory })
  return createRotation({
    files,
    durable,
    store,
    manager: session,
    registry,
    fence: createFence({ lockFile: files.lockFile, store, registry, durable }),
    query: Object.freeze({ searchSessions: (request) => ctx.get(services.sessionQuery).searchSessions(request) }),
    projections: () => ctx.get(services.sessions)?.messageProjections ?? [],
    operational: () => ctx.get(services.sessionProjections),
    // The row's service for the manager: undefined when its preset has no history-trim row.
    enabled: (live) => ctx.get(services.agentPresets)?.serviceFor?.(live, HISTORY.row.service)?.enabled,
    thresholdBytes,
    logger,
  })
}
