/**
 * The history-trim row's settings (ARCHITECTURE.md §1.3): one switch, on by default in the fishball preset (owner,
 * 2026-12-06). No size threshold or schedule (Q7: every completed compaction with new coverage rotates). Off stops
 * new rotations only; recovery of a started generation still runs (driven by session.js).
 */
import Schema from '@deepseek-ai/schemastery'

export const HISTORY_CONFIG = Object.freeze({ enabled: 'enabled', defaultEnabled: true })

export const Config = Schema.object({
  // A malformed stored value reads as the default (`loose`): a bad value never stops core's startup.
  [HISTORY_CONFIG.enabled]: Schema.boolean().default(HISTORY_CONFIG.defaultEnabled).loose(),
})
