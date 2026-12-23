/**
 * The board changes while an answer's files are being admitted (card-answer guard G3). Black box over the real question
 * cards, answer route and attachment admission (card-answer-uploads-world.mjs), from the requirement alone; the same race on
 * the real Task Board is ../project/card-answer-files.test.mjs FILES-ST-02.
 * Requirement: a send whose uploading conversation shows the card when it arrives, and no longer does once its files are
 * admitted (the card's task moved out of its subtree, its Project binding gone, its subtree smaller, main cleared) while the
 * card's own issuer stays valid → 400 invalid-arguments, reason file-unavailable: nothing queued, the card pending, and a
 * later correct send goes. Without a change, or with one that keeps the card in that deck, it is accepted for the card's own
 * Session.
 * Technique: DT / ST HELD-ST-01 (issuer × uploading conversation × what changed while held → refused / taken → sent again).
 */
import { row } from './world.mjs'
import { BOARD, uploadsWorld } from './card-answer-uploads-world.mjs'

const S = BOARD.session
const P = BOARD.project
/** What the board commits while the admission is held. */
const CHANGE = Object.freeze({
  nothing: () => {},
  'the task moved to a Project outside the uploader\'s subtree': (board) => { board.taskProject = P.other },
  'the task moved to a sibling Project inside the subtree': (board) => { board.taskProject = P.sibling },
  'the uploader lost its Project binding': (board) => { delete board.projectOf[S.parent]; delete board.shows[S.parent] },
  'the uploader\'s subtree lost the card\'s Project': (board) => { board.shows[S.parent] = [P.parent, P.sibling] },
  'main was cleared': (board) => { board.main = S.newMain },
})
/** [issuer, uploading conversation, the change, still taken]. */
const ROWS = Object.freeze([
  ['task', 'parent', 'nothing', true], ['child', 'parent', 'nothing', true], ['task', 'main', 'nothing', true],
  ['task', 'parent', 'the task moved to a sibling Project inside the subtree', true],
  ['task', 'parent', 'the task moved to a Project outside the uploader\'s subtree', false],
  ['task', 'parent', 'the uploader lost its Project binding', false], ['child', 'parent', 'the uploader lost its Project binding', false],
  ['task', 'parent', 'the uploader\'s subtree lost the card\'s Project', false], ['child', 'parent', 'the uploader\'s subtree lost the card\'s Project', false],
  ['task', 'main', 'main was cleared', false], ['child', 'main', 'main was cleared', false],
])
for (const [issuer, uploader, change, taken] of ROWS) {
  row('HELD-ST-01', issuer + '\'s card, ' + uploader + '\'s file, ' + change, 'G3: ' + issuer + '\'s card answered with a file of ' + uploader + '\'s conversation; while it is being admitted: ' + change + ' → ' + (taken ? 'accepted, the block queued for the card\'s own Session only' : '400 file-unavailable, nothing queued, the card pending; a send with the card\'s own Session\'s file then goes'), async (t) => {
    const x = await uploadsWorld(t)
    const cardId = await x.ask(issuer)
    const answered = await x.during(() => x.send(issuer, cardId, uploader), () => CHANGE[change](x.board))
    if (taken) return x.assertTaken(answered, issuer, uploader, change)
    x.assertRefused(answered, cardId, change)
    x.assertTaken(await x.send(issuer, cardId, issuer), issuer, issuer, 'a later correct send')
  })
}
