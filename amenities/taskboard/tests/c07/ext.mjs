/**
 * C07 world ops (child side of ../c07-close-withdraw.test.mjs): the S04 ops (../s04/ext.mjs: the system rows' ops plus
 * the stand-in taskSessions' script and the board's port) and the stand-in taskCards of ./fake-core-cards.mjs: its
 * switch, its recorded calls and its held answers.
 */
import { ops as s04Ops } from '../s04/ext.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { C07_BOARD as C } from './names.mjs'

const c07 = () => globalThis[FAKE_CORE.stateKey][C.stateKey]

export const ops = (input) => ({
  ...s04Ops(input),
  /** The member offered and the answer ({kind, code?, hold?}); omitted members keep their value. */
  c07Set({ member, answer } = {}) {
    if (member !== undefined) c07().member = member
    if (answer !== undefined) c07().answer = answer
    return true
  },
  /** Back to the default (the member present, answering ok), every held answer let go. */
  c07Reset() {
    Object.assign(c07(), { member: C.memberKind.present, answer: { kind: C.answer.ok } })
    for (const release of c07().holds.splice(0)) release()
    return true
  },
  c07Calls: ({ from = 0 } = {}) => c07().calls.slice(from),
  c07CallCount: () => c07().calls.length,
  c07Held: () => c07().holds.length,
  c07Release() { const go = c07().holds.splice(0); for (const release of go) release(); return go.length },
})
