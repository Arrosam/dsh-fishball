/**
 * The Fishball notice for new rows of the "Waiting for you" panel (the user, 2026-11-29: once an
 * item needs the user's answer, push a Fishball notice; it replaces the one action notice core
 * sent only for escalated permissions, and the earlier "no notice" choice for managed questions).
 *
 * It watches the panel's one feed (questions.js `cardFeed`), so every kind of row is covered the
 * same way: Fishball's own ask_user questions, managed sessions' questions and plan reviews, and
 * permissions. A row is what the panel draws: one per pending question, one per open permission.
 *
 * - One notice per arrival batch: one feed change (a multi-question card is filed in one write),
 *   or every change inside `batch(task, sources)` (a polled page, or the turn-end handoff that
 *   files several offers one by one). A batch holds back only its own target epochs' rows, so a
 *   slow handoff never delays or merges Fishball's own questions or another target's rows.
 * - No re-notify: rows pending when the notices start, or already announced, are never announced
 *   again while their card stays open, even if a row leaves and comes back (a refused managed
 *   batch brings its answered rows back). A row of a card that closed and is offered again is new.
 *   Exception (the user, 2026-11-30): a Fishball question whose answer DSH did not deliver comes back
 *   with that answer (`returnedAnswers`, stamped `returnedAt`) and is announced again, once per return.
 * - Where: a target's row goes to its own DSH, as the permission notice did. Fishball's own
 *   questions have no source (the user, 2026-11-29): the hosted parent's DSH, or every connected
 *   target when there is no parent (standalone). One notice per destination DSH and batch.
 */
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { codeOf } from '../events/diagnostics.js'
import { ASK_LOG, ASK_NOTICE, CARD_STATE } from './constants.js'

const openCards = (cards) => cards.filter((card) => card.state === CARD_STATE.open)
const cardIdOf = (card) => card.cardId ?? card.handle
/** A target epoch's key; Fishball's own cards have none, so no batch ever holds them. */
const epochOf = (source) => (source === undefined ? undefined : JSON.stringify([source.targetId, source.endpointEpoch]))

/** The panel's rows of a feed list: the same row split and title line the panel draws (fishball-ui client.asks.js). */
function rowsOf(cards) {
  return openCards(cards).flatMap((card) => {
    const questions = Array.isArray(card.questions) ? card.questions : [undefined]
    return questions.map((question) => {
      const returnedAt = card.returnedAnswers?.find(({ id }) => id === question?.id)?.returnedAt
      const key = JSON.stringify([cardIdOf(card), question?.id ?? null, ...(returnedAt === undefined ? [] : [returnedAt])])
      return { card, key, title: titleOf(card, question) }
    })
  })
}

/** A row's title: its session and header (or question text); Fishball's own question by its header alone, as the notice already says Fishball. */
function titleOf(card, question) {
  const header = question?.header?.trim() || (question ?? card).question
  if (card.source === undefined) return header
  return (card.sessionTitle ?? card.sessionId) + ASK_NOTICE.titleSeparator + header
}

/** embed-UI's notify refuses a message over its limit, so a long title is cut. */
function clipped(text) {
  const points = [...text]
  return points.length <= ASK_NOTICE.maxChars ? text : points.slice(0, ASK_NOTICE.maxChars - 1).join('') + ASK_NOTICE.ellipsis
}

const messageOf = (rows) => clipped(rows.length === 1 ? ASK_NOTICE.single(rows[0].title) : ASK_NOTICE.several(rows.length))

/**
 * @param {object} options
 * @param {{list(): object[], onChange(fn: Function): Function}} options.feed the panel's card feed
 * @param {{list(): {targets: object[]}|undefined, callTool(source: object, name: string, args: object): Promise<object>}} options.targets
 *   the target snapshot (`fishballInstance.ui.targets`) and a call through one target epoch's link
 * @param {{warn: Function}} [options.logger]
 * @returns {{batch<T>(task: () => Promise<T>, sources?: object[]): Promise<T>, close(): void}} `batch`
 *   announces the new rows of `sources`' target epochs once `task` settles; without `sources` it holds every row
 */
export function createAskNotices({ feed, targets, logger }) {
  // Announced (or already pending) rows by key, with their card, kept while that card is open.
  let seen = new Map(rowsOf(feed.list()).map(({ key, card }) => [key, cardIdOf(card)]))
  // Open batches: how many hold each target epoch, and how many hold everything.
  const held = new Map()
  let holdsAll = 0
  let closed = false
  const isHeld = (row) => holdsAll > 0 || held.has(epochOf(row.card.source))

  /** Where Fishball's own question rows are announced (the header). */
  function ownDestinations() {
    const views = targets.list()?.targets ?? []
    const parent = views.find((view) => view.kind === SEAM_TARGETS.kind.parent)
    return parent !== undefined ? [parent] : views.filter((view) => view.state === SEAM_TARGETS.state.connected)
  }

  // A refusal (`disconnected`, a target without embed-UI) resolves rather than throws; both are only logged.
  async function send(source, rows) {
    try {
      const result = await targets.callTool(source, ASK_NOTICE.tool, { message: messageOf(rows), important: ASK_NOTICE.important })
      if (result?.ok !== true) logger?.warn(ASK_LOG.noticeFailed, result?.code)
    } catch (error) { logger?.warn(ASK_LOG.noticeFailed, codeOf(error)) }
  }

  function announce(rows) {
    const byDestination = new Map()
    const add = ({ targetId, endpointEpoch }, row) => {
      const key = JSON.stringify([targetId, endpointEpoch])
      if (!byDestination.has(key)) byDestination.set(key, { source: { targetId, endpointEpoch }, rows: [] })
      byDestination.get(key).rows.push(row)
    }
    for (const row of rows) {
      if (row.card.source !== undefined) add(row.card.source, row)
      else for (const destination of ownDestinations()) add(destination, row)
    }
    for (const { source, rows: own } of byDestination.values()) void send(source, own)
  }

  function changed(cards = feed.list()) {
    if (closed) return
    const open = new Set(openCards(cards).map(cardIdOf))
    const fresh = rowsOf(cards).filter(({ key }) => !seen.has(key))
    // A held row waits unseen, so the batch's rows are announced together at its end.
    const due = fresh.filter((row) => !isHeld(row))
    seen = new Map([...seen].filter(([, cardId]) => open.has(cardId)))
    for (const { key, card } of due) seen.set(key, cardIdOf(card))
    if (due.length > 0) announce(due)
  }

  /** Adds `step` (+1 or -1) to each epoch of `sources`, or to the hold on everything. */
  function hold(sources, step) {
    if (sources === undefined) { holdsAll += step; return }
    for (const epoch of new Set(sources.map(epochOf))) {
      const count = (held.get(epoch) ?? 0) + step
      if (count > 0) held.set(epoch, count)
      else held.delete(epoch)
    }
  }

  const off = feed.onChange((cards) => changed(Array.isArray(cards) ? cards : undefined))
  return Object.freeze({
    async batch(task, sources) {
      hold(sources, 1)
      try { return await task() } finally {
        hold(sources, -1)
        changed()
      }
    },
    close() {
      closed = true
      off()
    },
  })
}
