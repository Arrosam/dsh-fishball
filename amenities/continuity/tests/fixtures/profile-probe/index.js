import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'dsh-fishball-continuity-profile-probe'
export const inject = ['compaction', 'fishballContinuity']

function insideDir(file, dir) {
  const relative = path.relative(path.resolve(dir), path.resolve(file))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** Test-only row: runs inside a disposable DSH home and writes one marker there. */
export function apply(ctx) {
  const markerPath = process.env.FISHBALL_CONTINUITY_PROBE_OUTPUT
  const allowed = typeof markerPath === 'string'
    && (insideDir(markerPath, os.tmpdir()) || insideDir(markerPath, '/tmp'))
  if (!allowed) {
    throw new Error('probe output must be a file inside the OS temporary directory')
  }
  const compaction = ctx.get('compaction')
  fs.writeFileSync(markerPath, JSON.stringify({
    engineName: compaction?.constructor?.name ?? null,
    isContinuityEngine: compaction?.constructor?.name === 'SegmentCompactionEngine',
    auto: compaction?.config?.auto ?? null,
    thresholdRatio: compaction?.config?.thresholdRatio ?? null,
    retainRatio: compaction?.config?.retainRatio ?? null,
    hasCompactNow: typeof compaction?.compactNow === 'function',
    promptContinuity: ctx.fishballContinuity?.name ?? null,
    hasPendingReplay: typeof ctx.fishballContinuity?.pendingCompactionSeq === 'function',
    pid: process.pid,
  }, null, 2))
}
