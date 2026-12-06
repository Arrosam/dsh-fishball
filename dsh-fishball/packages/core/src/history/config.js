/**
 * The history-trim preset row's settings (ARCHITECTURE.md §1.3; block B0). One switch: trim is on by
 * default in the fishball preset (the owner, 2026-12-06) and `{enabled: false}` opts out. No size
 * threshold or schedule (Q7: every completed compaction with new coverage rotates; a threshold would
 * be invented behaviour). Turning it off stops new rotations only; recovery of a started generation
 * still runs (recovery.js is driven by session.js, not by this row).
 */
import Schema from '@deepseek-ai/schemastery'

export const HISTORY_CONFIG = Object.freeze({ enabled: 'enabled', defaultEnabled: true })

export const Config = Schema.object({
  // A malformed stored value reads as the default (`loose`): a bad value never stops core's startup.
  [HISTORY_CONFIG.enabled]: Schema.boolean().default(HISTORY_CONFIG.defaultEnabled).loose(),
})
