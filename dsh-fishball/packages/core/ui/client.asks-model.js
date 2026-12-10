/**
 * The ask deck's model (design v9; ARCH §4.3–§4.5 adapted to the approved deck): pure functions from
 * core's frame to the deck's entries, the composer text ↔ answer rules, and the deck store that keeps
 * the browser-local state (open, order, captured answers, drafts) in sessionStorage. No React, no DOM.
 * A part of client.asks.js.
 *
 * One deck entry is one QUESTION (v2 ①): the questions of one Fishball card become consecutive entries
 * sharing the card's title and context, "2/3" saying where each sits. A Task Board review row is an
 * entry too, drawn by its own slot.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-model.js',
  factory() {
    function part({ ASKS_UI }) {
      const K = ASKS_UI.kinds
      const isOpenQuestion = (card) => card.state === ASKS_UI.openState && card.kind === ASKS_UI.questionKind
      const keyOf = (...parts) => JSON.stringify(parts)
      /** A card's title (ARCH §4.3): its first header, else its first question; shared by its entries. */
      const titleOf = (card) => card.questions.find((question) => question.header?.trim())?.header.trim() ?? card.questions[0]?.question ?? ''
      /** Variants are derived, never declared by the model (ARCH §4.3): an approve option makes an approval. */
      const kindOf = (question) => (question.options ?? []).some((option) => option[ASKS_UI.approveFlag] === true) ? K.approval : K.ask
      const contributedRows = (rows) => (Array.isArray(rows) ? rows : [])
        .filter((row) => typeof row?.id === 'string' && typeof row.source === 'string' && typeof row.title === 'string')

      /**
       * The deck's entries for `sessionId` (the manager's conversation only), in arrival order: every
       * pending question of every open own card, then the contributed rows.
       */
      function entriesOf(frame, sessionId) {
        if (!sessionId || sessionId !== frame.managerSessionId) return []
        const cards = frame.cards.filter((card) => isOpenQuestion(card) && card.sessionId === sessionId)
          .slice().sort((a, b) => a.askedAt - b.askedAt)
        const questions = cards.flatMap((card) => card.questions.map((question, index) => Object.freeze({
          key: keyOf(card.cardId, question.id), kind: kindOf(question), title: titleOf(card), card, question,
          index, of: card.questions.length, answerable: true,
        })))
        const rows = contributedRows(frame.rows).map((row) => Object.freeze({
          key: keyOf(row.source, row.id), kind: K.review, title: row.title, row, index: 0, of: 1, answerable: false,
        }))
        return [...questions, ...rows]
      }

      const SEPARATOR = ASKS_UI.choiceSeparator
      const trimmed = (text) => text.trim()
      /**
       * An option as the composer writes it: its label trimmed. Core accepts a label with outer spaces
       * (" Red"), but the composer text is trimmed when captured, so the label is matched trimmed and
       * only the wire answer carries it as given.
       */
      const textOf = (option) => trimmed(option.label)
      /** Where the next item starts at or after `at`: past any white space. */
      const itemStart = (text, at) => text.length - text.slice(at).trimStart().length
      /**
       * A multi-select composer text read as its list (v2 ④): `picks`, the indexes of the options it
       * names, in order, and `rest`, its free-text items. The text is matched against the KNOWN labels,
       * never split first: a label may itself contain the separator ("Yes, ship it"). An item is a
       * label followed by the separator or the end; anything else runs to the next separator as free
       * text. Of all readings the one with the fewest free items wins (the first by option order on a
       * tie), so a text that pickText built always reads back as options only, never as free text.
       * Only labels that are themselves lists of other labels ("A, B" beside "A" and "B") stay ambiguous.
       */
      function listOf(options, text) {
        const known = options.map((option, index) => ({ index, text: textOf(option) })).filter((item) => item.text)
        const best = new Map()
        const readFrom = (at) => {
          const start = itemStart(text, at)
          if (start >= text.length) return { picks: [], rest: [] }
          if (best.has(start)) return best.get(start)
          const nextSeparator = text.indexOf(SEPARATOR, start)
          const freeEnd = nextSeparator < 0 ? text.length : nextSeparator
          const tail = readFrom(nextSeparator < 0 ? text.length : nextSeparator + SEPARATOR.length)
          let reading = { picks: tail.picks, rest: [trimmed(text.slice(start, freeEnd)), ...tail.rest] }
          for (const { index, text: label } of known) {
            if (!text.startsWith(label, start)) continue
            const after = itemStart(text, start + label.length)
            if (after < text.length && !text.startsWith(SEPARATOR, after)) continue
            const next = readFrom(after < text.length ? after + SEPARATOR.length : after)
            if (next.rest.length < reading.rest.length) reading = { picks: [index, ...next.picks], rest: next.rest }
          }
          best.set(start, reading)
          return reading
        }
        return readFrom(0)
      }
      /**
       * Which options show as picked for the composer `text` (v2 ④): an option is picked only while
       * the text still IS that option (single) or lists it (multi). An edited "Approve, but …" is free
       * text, never an approval by accident.
       */
      function pickedOf(question, text) {
        const options = question.options ?? []
        if (question.multi_select === true) { const { picks } = listOf(options, text); return options.map((_, index) => picks.includes(index)) }
        return options.map((option) => trimmed(text) === textOf(option))
      }
      /** The composer text after picking option `index` (v2 ④): single replaces it, multi toggles that label. */
      function pickText(question, text, index) {
        const options = question.options ?? []
        if (question.multi_select !== true) return textOf(options[index])
        const picked = pickedOf(question, text)
        picked[index] = !picked[index]
        return options.filter((_, at) => picked[at]).map(textOf).join(SEPARATOR)
      }
      /**
       * Whether picking an option would clear text the user typed (the owner, 2026-12-11: such a pick
       * first warns, and takes effect on a second click). Asked for multi-select questions, where a pick
       * rebuilds the text from the picked labels and drops its free items; a single-select pick replaces
       * the text as before.
       */
      const clearsTyping = (question, text) => question.multi_select === true && listOf(question.options ?? [], text).rest.some(Boolean)
      /**
       * The wire answer (core's `{id, selected, custom?}`) of a captured composer text: a skip has no
       * selection and no text; option texts become `selected` (each label exactly as core gave it),
       * anything else `custom`.
       */
      function wireAnswerOf(question, captured) {
        if (captured.skipped) return { id: question.id, selected: [] }
        const text = trimmed(captured.text)
        const options = question.options ?? []
        if (question.multi_select !== true) {
          const option = options.find((item) => textOf(item) === text)
          return option ? { id: question.id, selected: [option.label] } : { id: question.id, selected: [], custom: text }
        }
        const { picks, rest } = listOf(options, text)
        const selected = [...new Set(picks)].map((index) => options[index].label)
        const custom = [...new Set(rest.filter(Boolean))].join(SEPARATOR)
        return { id: question.id, selected, ...(custom ? { custom } : {}) }
      }
      /** A returned answer (DSH did not deliver it) as the composer text it was given with. */
      const textOfAnswer = ({ selected, custom }) => [...selected, ...(custom ? [custom] : [])].join(SEPARATOR)
      const isSkipAnswer = ({ selected, custom }) => selected.length === 0 && !custom

      /**
       * One POST body `{cards: [{cardId, answers}]}` for the captured entries `keys` (ONE Fishball
       * message, grouped by card, in arrival order: the owner, 2026-11-29/30).
       */
      function sendBodyOf(entries, answers, keys) {
        const byCard = new Map()
        for (const entry of entries) {
          if (!entry.answerable || !keys.includes(entry.key) || !answers[entry.key]) continue
          const list = byCard.get(entry.card.cardId) ?? []
          list.push(wireAnswerOf(entry.question, answers[entry.key]))
          byCard.set(entry.card.cardId, list)
        }
        return { [ASKS_UI.cardsField]: [...byCard].map(([cardId, answersOfCard]) => ({ cardId, answers: answersOfCard })) }
      }

      /**
       * The deck order: the keys still listed keep their place, new ones join the BACK (v2 ①: an
       * arrival never takes the front from the question being answered).
       */
      function reconcileOrder(order, entries) {
        const live = new Set(entries.map(({ key }) => key))
        const kept = order.filter((key) => live.has(key))
        const known = new Set(kept)
        return [...kept, ...entries.map(({ key }) => key).filter((key) => !known.has(key))]
      }
      /** The order after moving `steps` cards from the front to the back (negative: back to front). */
      function rotated(order, steps) {
        if (order.length === 0) return order
        const shift = ((steps % order.length) + order.length) % order.length
        return [...order.slice(shift), ...order.slice(0, shift)]
      }

      /**
       * The folder stack's geometry for a deck `width` (v4 ①): two tabs per row only when two
       * readable tabs fit (width alone decides, so it never changes from card to card).
       */
      function stackGeometry(width, narrow, LAYOUT) {
        const look = narrow ? LAYOUT.narrow : LAYOUT.wide
        const pair = width - 2 * look.side >= 2 * LAYOUT.pairMinTab
        const step = pair ? LAYOUT.step / 2 : LAYOUT.step
        const max = pair ? LAYOUT.maxBack.pair : LAYOUT.maxBack.single
        return Object.freeze({ pair, step, max, reserve: max * step, ...look,
          sideOf: (depth) => (pair && depth % 2 ? LAYOUT.side.right : LAYOUT.side.left) })
      }

      /**
       * A card's context split around its image markers (owner, 2026-12-10): text and image pieces in
       * order, then the images no marker placed. A marker naming no image stays text.
       */
      function contextPieces(context, images) {
        const list = Array.isArray(images) ? images : []
        const pieces = []
        const placed = new Set()
        let at = 0
        const text = typeof context === 'string' ? context : ''
        for (const match of text.matchAll(ASKS_UI.imageMarker)) {
          const index = Number(match[2]) - ASKS_UI.imageBase
          const image = list[index]
          if (image === undefined) continue
          if (match.index > at) pieces.push({ text: text.slice(at, match.index) })
          pieces.push({ image, index, caption: match[1] || image.caption })
          placed.add(index)
          at = match.index + match[0].length
        }
        if (at < text.length) pieces.push({ text: text.slice(at) })
        list.forEach((image, index) => { if (!placed.has(index)) pieces.push({ image, index, caption: image.caption }) })
        return pieces.filter((piece) => piece.image || piece.text.trim())
      }

      // sessionStorage can be absent or throw (privacy modes, sandboxed frames): state then lives in memory.
      function readJson(key, fallback) {
        try { const value = JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null'); return value ?? fallback } catch { return fallback }
      }
      function readRaw(key) {
        try { return globalThis.sessionStorage?.getItem(key) ?? null } catch { return null }
      }
      function write(key, value) {
        try { if (value === null) globalThis.sessionStorage?.removeItem(key); else globalThis.sessionStorage?.setItem(key, value) } catch { /* memory only */ }
      }
      const writeJson = (key, value) => write(key, Object.keys(value).length ? JSON.stringify(value) : null)
      const record = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {})
      const isCaptured = (value) => record(value) === value && typeof value.text === 'string' && (value.skipped === undefined || value.skipped === true)
      const onlyValid = (value, valid) => Object.fromEntries(Object.entries(record(value)).filter(([, item]) => valid(item)))
      const without = (map, keys) => Object.fromEntries(Object.entries(map).filter(([key]) => !keys.includes(key)))
      const S = ASKS_UI.storage

      /**
       * The deck's browser-local state (one owner for it, shared by the closed pile and the open
       * window, which live in two different slot trees): open, order, captured answers (accumulate
       * until sent, v2 ⑥), drafts per question (kept across switching, closing and reloads), the keys
       * in flight, the head's sent note, the last refusal and a pick awaiting confirmation. `motion` carries the last change's
       * animation description to the window (consumed once, by sequence).
       */
      function deckStore() {
        let state = Object.freeze({
          open: readRaw(S.open) === S.openValue,
          order: Object.freeze([]),
          answers: Object.freeze(onlyValid(readJson(S.answers, {}), isCaptured)),
          drafts: Object.freeze(onlyValid(readJson(S.drafts, {}), (text) => typeof text === 'string')),
          sending: Object.freeze([]),
          sentNote: null,
          refused: null,
          // The option pick waiting for its confirming second click ({key, index}), see clearsTyping.
          pickWarning: null,
          arrived: 0,
          motion: null,
        })
        const listeners = new Set()
        let motionSeq = 0
        function set(patch) {
          const next = Object.freeze({ ...state, ...patch })
          if (next.open !== state.open) write(S.open, next.open ? S.openValue : null)
          if (next.answers !== state.answers) writeJson(S.answers, next.answers)
          if (next.drafts !== state.drafts) writeJson(S.drafts, next.drafts)
          state = next
          for (const listener of [...listeners]) listener()
        }
        return Object.freeze({
          get: () => state,
          subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
          set,
          /** A change with an animation for the window (`motion` = {kind, ...}). */
          move(patch, motion) { set({ ...patch, motion: Object.freeze({ ...motion, seq: ++motionSeq }) }) },
          /** Follows a live frame: the order keeps its places, answers and drafts of gone entries go. */
          follow(entries) {
            const order = reconcileOrder(state.order, entries)
            const live = new Set(order)
            const gone = (map) => Object.keys(map).filter((key) => !live.has(key))
            const patch = {}
            if (order.join('\n') !== state.order.join('\n')) patch.order = Object.freeze(order)
            if (gone(state.answers).length) patch.answers = Object.freeze(without(state.answers, gone(state.answers)))
            if (gone(state.drafts).length) patch.drafts = Object.freeze(without(state.drafts, gone(state.drafts)))
            if (state.sending.some((key) => !live.has(key))) patch.sending = Object.freeze(state.sending.filter((key) => live.has(key)))
            if (Object.keys(patch).length) set(patch)
          },
          /** Answers DSH did not deliver come back captured, each return once (its returnedAt). */
          adopt(entries) {
            const adopted = new Set(readJson(S.adopted, []).filter?.((key) => typeof key === 'string') ?? [])
            const current = entries.filter((entry) => entry.answerable).flatMap((entry) => (entry.card.returnedAnswers ?? [])
              .filter((item) => item.id === entry.question.id)
              .map((item) => ({ entry, item, key: keyOf(entry.key, item.returnedAt) })))
            const fresh = current.filter(({ key }) => !adopted.has(key))
            write(S.adopted, current.length ? JSON.stringify(current.map(({ key }) => key)) : null)
            if (fresh.length === 0) return
            const answers = { ...state.answers }
            for (const { entry, item } of fresh) answers[entry.key] = isSkipAnswer(item) ? { text: '', skipped: true } : { text: textOfAnswer(item) }
            set({ answers: Object.freeze(answers), sending: Object.freeze(state.sending.filter((key) => !fresh.some(({ entry }) => entry.key === key))) })
          },
        })
      }

      return {
        entriesOf, pickedOf, pickText, clearsTyping, wireAnswerOf, sendBodyOf, reconcileOrder, rotated, stackGeometry,
        contextPieces, deckStore, without,
      }
    }
    return { part }
  },
})
