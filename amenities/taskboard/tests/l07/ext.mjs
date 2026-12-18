/**
 * L07 world ops (child side of ../l07.test.mjs): the C07/L00 ops (../l00/ext.mjs: the S04 stand-in taskSessions and
 * fake core switches, the C07 taskCards switch and the board port's taskStanding) plus the L07 stand-in
 * taskSessions.reopen switch, its recorded calls and its held answers.
 */
import { ops as l00Ops } from '../l00/ext.mjs'
import { l07State } from './fake-core-reopen.mjs'
import { L07 } from './names.mjs'

export const ops = (input) => ({
  ...l00Ops(input),
  /** Sets the capability shape and/or the answer spec ({kind, code?, hold?}); omitted members keep their value. */
  l07SetReopen({ member, answer } = {}) {
    if (member !== undefined) l07State().member = member
    if (answer !== undefined) l07State().answer = { ...answer }
    return true
  },
  /** Back to the default (the member present, answering ok), every held answer let go. */
  l07ReopenReset() {
    Object.assign(l07State(), { member: L07.memberKind.present, answer: { kind: L07.answer.ok } })
    for (const release of l07State().holds.splice(0)) release()
    return true
  },
  l07ReopenCalls: ({ from = 0 } = {}) => l07State().calls.slice(from),
  l07ReopenCount: () => l07State().calls.length,
  l07ReopenHeld: () => l07State().holds.length,
  l07ReopenRelease() { const go = l07State().holds.splice(0); for (const release of go) release(); return go.length },
})
