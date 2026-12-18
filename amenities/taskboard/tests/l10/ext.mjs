/**
 * L10 world ops: the system rows' extension plus the recorded close calls of ./fake-core-close.mjs.
 */
import { ops as baseOps } from '../system/ext.mjs'
import { l10State } from './fake-core-close.mjs'

export const ops = (input) => ({
  ...baseOps(input),
  l10ArchiveCalls: ({ from = 0 } = {}) => l10State().archiveCalls.slice(from),
  l10ArchiveCount: () => l10State().archiveCalls.length,
  l10WithdrawCalls: ({ from = 0 } = {}) => l10State().withdrawCalls.slice(from),
  l10ArchiveReset() { l10State().archiveCalls.length = 0; l10State().withdrawCalls.length = 0; return true },
})
