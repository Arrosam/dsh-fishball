/**
 * History trim's settings (ARCHITECTURE.md §1.3).
 *
 * The preset row's one switch, on by default in the fishball preset (owner, 2026-12-06). Off stops new rotations
 * only; recovery of a started generation still runs (driven by session.js).
 *
 * HISTORY_SIZE (owner, 2026-12-09, replacing Q7's "every completed compaction rotates"): a completed compaction
 * switches the manager to a successor only while the manager's stored log is larger than `thresholdMB`; a smaller
 * one stays the manager. The size is DSH's physical log artifact (`sessionPersistence.stat` `sizeBytes`: the
 * `.jsonl.zstd` file as stored, compressed when DSH compresses). It is core's main-row setting
 * (`historyTrim.thresholdMB`, main/config.js), edited on core's settings page and read at each attempt, so a save
 * applies from the next compaction on. The page restates the default (client.settings.js `SHARED.historyTrim`; a
 * browser chunk cannot import this module): keep them in step.
 */
import Schema from '@deepseek-ai/schemastery'
import { wholeSetting } from '../settings/whole.js'

export const HISTORY_CONFIG = Object.freeze({ enabled: 'enabled', defaultEnabled: true })

export const Config = Schema.object({
  // A malformed stored value reads as the default (`loose`): a bad value never stops core's startup.
  [HISTORY_CONFIG.enabled]: Schema.boolean().default(HISTORY_CONFIG.defaultEnabled).loose(),
})

const THRESHOLD = 'thresholdMB'

export const HISTORY_SIZE = Object.freeze({
  setting: 'historyTrim',
  defaults: Object.freeze({ [THRESHOLD]: 50 }),
  bounds: Object.freeze({ [THRESHOLD]: 1 }),
  // MB as the owner wrote it (50MB): decimal megabytes.
  bytesPerMB: 1_000_000,
})

/** The threshold in bytes from the raw `historyTrim` settings; an absent or out-of-bounds value reads as the default. */
export const thresholdBytes = (raw) => wholeSetting(raw, THRESHOLD, HISTORY_SIZE) * HISTORY_SIZE.bytesPerMB
