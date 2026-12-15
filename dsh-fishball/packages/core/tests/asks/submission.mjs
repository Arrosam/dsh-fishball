import { randomUUID } from 'node:crypto'

/** Retain this object only for retries of the same user action. */
export function submission({ managerSessionId, deckId, cards: served }, cards, attachments) {
  return {
    sessionId: managerSessionId, deckId, submissionId: randomUUID(),
    cards: Array.isArray(cards) ? cards.map((card) => {
      if (!card || typeof card !== 'object') return card
      const current = served.find(({ cardId }) => cardId === card.cardId)
      // Unknown ids need a nonblank version to reach target validation.
      return { version: current?.version ?? 'unknown-version', ...card }
    }) : cards,
    ...(attachments === undefined ? {} : { attachments }),
  }
}

export const contextBlock = Object.freeze({ type: 'text', text: 'Fishball notice: the next item was recorded without waking you (no action is needed for it by itself):' })
export const accepted = Object.freeze({ ok: true, queued: true, closed: true })
