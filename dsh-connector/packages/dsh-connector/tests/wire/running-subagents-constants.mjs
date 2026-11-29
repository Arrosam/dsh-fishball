/**
 * RUNNING-SUBAGENTS system rows (running-subagents-cases.mjs): fixture data and DSH's words only.
 * The requirement (the lead's relay, 2026-11-29): each sessions_list summary carries
 * `runningSubagents`, the number of the session's DIRECT subagents (its subagentCatalog children)
 * whose live agent is running now; `running` stays the root's own turn; background jobs change
 * neither. Product words (tool names) are K1's.
 */
import path from 'node:path'

export const RUNSUB = Object.freeze({
  id: 'RUNSUB-SYS',
  scenario: 'runsub',
  extension: path.join(import.meta.dirname, 'running-subagents-extension.mjs'),
  /** A held child is started with caller delivery (no parent notice to answer), as DSH's own tool can. */
  child: Object.freeze({ provider: 'spawn', label: 'fbtest runsub held child', delivery: 'caller' }),
  /** A background job of the root session that runs until the case settles it. */
  job: Object.freeze({ kind: 'fbtest', label: 'fbtest runsub job', completed: 'completed', killed: 'killed' }),
  folder: 'runsub-ws',
  title: 'fbtest runsub title',
  message: 'fbtest runsub message',
  nextMessage: 'fbtest runsub next message',
  textBlock: 'text',
  running: 'running',
  idle: 'idle',
  listLimit: 100,
  /** Expected counts, named for their meaning. */
  count: Object.freeze({ none: 0, one: 1, two: 2 }),
})
