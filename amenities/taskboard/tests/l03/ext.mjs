/**
 * L03 world ops (child side of ../l03-approve-archive.test.mjs): the C07 ops (../c07/ext.mjs) plus the L03
 * stand-in taskSessions.archive switch, its recorded calls and its held answers.
 */
import { ops as c07Ops } from '../c07/ext.mjs'
import { l03State } from './fake-core-archive.mjs'
import { L03_BOARD as L } from './names.mjs'

export const ops = (input) => ({
  ...c07Ops(input),
  /** Sets the stand-in's answer spec ({kind, code?, hold?}); omitted members keep their value. */
  l03SetArchive({ spec } = {}) {
    if (spec !== undefined) l03State().answer = { ...spec }
    return true
  },
  /** Back to the default (ok), every held answer let go. */
  l03ArchiveReset() {
    l03State().answer = { kind: L.answer.ok }
    for (const release of l03State().holds.splice(0)) release()
    return true
  },
  l03ArchiveCalls: ({ from = 0 } = {}) => l03State().calls.slice(from),
  l03ArchiveCount: () => l03State().calls.length,
  l03ArchiveHeld: () => l03State().holds.length,
  l03ArchiveRelease() { const go = l03State().holds.splice(0); for (const release of go) release(); return go.length },
})
