/**
 * One archive session's events (ARCHITECTURE.md §2.2 `archiveEvents`; block B2). Pure: the same turns and
 * header always give the same log, so a re-planned archive has the same digest (SessionStore.stage).
 *
 * The shape is DSH's chat importer's (dsh-deepseek-chat-import conversation.ts LogBuilder), which stored V4
 * accepts (G0-2): turns numbered densely from 1, an empty system head holding surface node 0 inside turn 1's
 * first step, every message an unshadowed append inside its turn and step, one assistant message per step,
 * the title (historyTitle of the first turn's time) after turn 1. Only text reaches the log: sources, kinds and digests stay in the journal, never
 * in searchable prose (plan, "Archive contract"). Times never decrease (the importer's rule).
 */
import { HOST } from '../events/constants.js'
import { DIRECT } from '../manager/direct-reply.js'
import { HISTORY } from './constants.js'

const { archive, event, successor } = HISTORY

/** The one title formatter of every history session (HISTORY.title, owner Q6/Q11): its start time, never model-written. */
export const historyTitle = (time) => HISTORY.title.prefix + new Date(time).toISOString().slice(0, HISTORY.title.isoChars) + HISTORY.title.utc

/** A fixed, owner-set session/title's data (the importer's shape): the archive's and the successor's. */
export const titleData = (title) => ({ title, messageSeqs: [], source: { kind: HOST.userSource } })

/** Verbatim text blocks; anything else a block carries stays out of the archive. */
const textBlocks = (blocks) => blocks.map(({ text }) => ({ type: DIRECT.text, text }))

/**
 * @param {object[]} turns  one segment's ArchiveTurns (projection.js project), in order
 * @param {{id: string, cwd: string, createdAt: number}} header  the archive session's header
 * @returns {object[]} V4 events contiguous from seq 0. No turn still gives the head turn (with the title),
 *   so the result is always a valid stored session.
 */
export function archiveEvents(turns, header) {
  const entries = turns.length > 0 ? turns : [{ assistant: [], time: header.createdAt }]
  const events = []
  let time = entries[0].time
  /** The next event's seq names its message, so ids are unique in the log and deterministic. */
  const message = (role, content, source) => ({ id: header.id + archive.messageIdSeparator + events.length, role, content, source })
  const add = (type, data, surface = false) => {
    events.push({ type, data, ...(surface ? { surfaceOp: HISTORY.surface.append } : {}), seq: events.length, time })
  }
  entries.forEach((entry, index) => {
    const turn = successor.headTurn + index
    let step = successor.headStep
    time = Math.max(time, entry.time)
    add(event.turnStart, { turn })
    add(DIRECT.stepStart, { turn, step })
    if (turn === successor.headTurn) {
      add(event.systemMessage, { turn, step, message: message(archive.role.system, [], { kind: successor.systemSource }) }, true)
    }
    if (entry.user !== undefined) add(event.userMessage, message(archive.role.user, textBlocks(entry.user.blocks), { kind: HOST.userSource }), true)
    entry.assistant.forEach((reply, position) => {
      if (position > 0) {
        add(DIRECT.stepEnd, { turn, step })
        step += 1
        add(DIRECT.stepStart, { turn, step })
      }
      add(DIRECT.assistant, { turn, step, message: message(archive.role.assistant, textBlocks(reply.blocks), archive.modelSource), stream: [] }, true)
    })
    add(DIRECT.stepEnd, { turn, step })
    add(event.turnEnd, { turn, reason: { kind: DIRECT.completed } })
    // The start date is the first archived turn's (the header's createdAt for a planned archive).
    if (turn === successor.headTurn) add(event.sessionTitle, titleData(historyTitle(entries[0].time)))
  })
  return events
}
