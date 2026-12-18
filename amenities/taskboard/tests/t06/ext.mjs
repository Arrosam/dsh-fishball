/**
 * T06 world ops (child side of ../t06-owner-attachments.test.mjs): the S04 world's ops (../s04/ext.mjs: the stand-in
 * taskSessions.create, its recorded requests) plus one harness switch: change, deep inside, every owner-words array the
 * fake core has handed out (each attachment's id and name, each text, and one block more), so a case can show the board
 * stored copies rather than the arrays it was given. Test harness only.
 */
import { ops as s04Ops } from '../s04/ext.mjs'
import { DSH, FAKE_CORE } from '../system/constants.mjs'

const answers = () => globalThis[FAKE_CORE.stateKey].ownerInputAnswers

export const ops = (input) => ({
  ...s04Ops(input),
  /** Rewrites every handed-out answer in place with `mark` (nested attachment fields included); answers how many. */
  t06MutateAnswers({ mark }) {
    for (const answer of answers()) {
      for (const block of answer) {
        if (block.attachment) Object.assign(block.attachment, { attachmentId: mark, name: mark })
        else block.text += mark
      }
      answer.push({ type: DSH.textBlock, text: mark })
    }
    return answers().length
  },
})
