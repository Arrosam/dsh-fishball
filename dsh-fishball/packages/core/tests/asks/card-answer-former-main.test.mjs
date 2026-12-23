/**
 * A file attached in main's conversation before a Clear (card-answer defect 2, R2.3): main's current conversation shows every
 * card, a former main's shows none. Black box over the real question cards, answer route and attachment admission
 * (card-answer-uploads-world.mjs). Every other conversation is ../project/card-answer-files.test.mjs, over DSH's own upload
 * service.
 * Requirement: uploadSessionId naming the former main → 400 invalid-arguments, reason file-unavailable, even with that
 * Session's own valid receipt: nothing queued, the task's card pending; the current main's receipt then goes.
 * Technique: ST FORMER-ST-01 (main answers → main cleared → the former main, then the current one, named).
 */
import { row } from './world.mjs'
import { BOARD, uploadsWorld } from './card-answer-uploads-world.mjs'

for (const [when, cleared, owner, taken] of [
  ['before the Clear, main named', false, 'main', true], ['after the Clear, the former main named', true, 'main', false], ['after the Clear, the current main named', true, 'newMain', true],
]) {
  row('FORMER-ST-01', when, 'R2.2/R2.3: a task\'s card answered with a file of the Session uploadSessionId names, ' + when + ' → ' + (taken ? '200, the file queued for the task\'s Session' : '400 file-unavailable, nothing queued, the card pending'), async (t) => {
    const x = await uploadsWorld(t)
    const cardId = await x.ask('task')
    if (cleared) x.board.main = BOARD.session.newMain
    const answered = await x.send('task', cardId, owner)
    if (taken) x.assertTaken(answered, 'task', owner, when)
    else x.assertRefused(answered, cardId, when)
  })
}
