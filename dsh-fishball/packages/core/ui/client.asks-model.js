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
      /**
       * Variants are derived, never declared by the model (ARCH §4.3): a Task Board review question (its
       * projected card's source) is a review, an approve option makes an approval.
       */
      const kindOf = (card, question) => {
        if (card.source === ASKS_UI.reviewSource) return K.review
        return (question.options ?? []).some((option) => option[ASKS_UI.approveFlag] === true) ? K.approval : K.ask
      }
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
          key: keyOf(card.cardId, question.id), kind: kindOf(card, question), title: titleOf(card), card, question,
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
       * first warns, and takes effect only on a second click of the same option; "丢字二次确认"). A pick
       * rebuilds the text from option labels, so what it drops is the typed part: a multi-select text's
       * free items, or a single-select text that is not exactly one option's label. The owner reported
       * (2026-12-11) that a single-select pick replaced typed text silently: v9 asked only multi-select.
       */
      function clearsTyping(question, text) {
        if (question.multi_select === true) return listOf(question.options ?? [], text).rest.some(Boolean)
        return trimmed(text) !== '' && !pickedOf(question, text).some(Boolean)
      }
      /** A returned answer (DSH did not deliver it) as the composer text it was given with. */
      const textOfAnswer = ({ selected, custom }) => [...selected, ...(custom ? [custom] : [])].join(SEPARATOR)
      const isSkipAnswer = ({ selected, custom }) => selected.length === 0 && !custom

      /** A question's text: what was typed or picked for it, else its captured answer (v9 per-question drafts). */
      const draftOf = (state, key) => state.drafts[key] ?? (state.answers[key] && !state.answers[key].skipped ? state.answers[key].text : '')
      /**
       * The store patch that makes `text` question `key`'s text. A question's text has ONE owner: its draft
       * while it is being edited, its captured answer once confirmed (advance moves it there), never both:
       * an edit after a confirm (on the card or in DSH's composer) drops the captured copy, so no stale
       * answer is left behind to be shown or kept in sessionStorage (F1, 2026-12-11).
       */
      const withText = (state, key, text) => ({
        drafts: Object.freeze({ ...state.drafts, [key]: text }),
        answers: Object.freeze(without(state.answers, [key])),
      })
      /** The store patch that captures `captured` (a confirmed answer, or a skip) for `key`: its draft goes. */
      const withCaptured = (state, key, captured) => ({
        drafts: Object.freeze(without(state.drafts, [key])),
        answers: Object.freeze({ ...state.answers, [key]: captured }),
      })

      /*
       * Approach D (the owner, 2026-12-11: "card = answer editor, real composer = sole send port"): the
       * card keeps each question's answer; every change is rendered as ONE block at the start of DSH's
       * own composer draft, which the user sends as an ordinary message (images, attachments and every
       * composer plugin stay DSH's). Core recognises the block's header lines (fishball-core
       * QUESTION_CARD.composerAnswer, restated in ASKS_UI.composerBlock).
       */
      const B = ASKS_UI.composerBlock
      const lineOf = (text) => text.replace(B.lineEnd, B.newline)
      /** What the block says for one question: its text, the skip token, or '' (not answered yet). */
      function blockAnswerOf(state, key) {
        if (state.drafts[key] === undefined && state.answers[key]?.skipped === true) return B.skip
        return trimmed(draftOf(state, key))
      }
      /**
       * Why this question's last answer came back (item D, 2026-12-11): the reason the provider gave when it
       * refused it (core keeps it on the given-back answer), or undefined. Data from the refusal, not a guess.
       */
      const refusalOf = (entry) => entry.card?.returnedAnswers?.find((item) => item.id === entry.question?.id)?.[ASKS_UI.refusedReason]
      /** The bound `text` exceeds (the question's maxLength, in code points as the provider counts), or 0. */
      const overLimitOf = (question, text) => {
        const max = question?.[ASKS_UI.answerMaxField]
        return Number.isSafeInteger(max) && [...trimmed(text)].length > max ? max : 0
      }
      /** One rule for "answered": a question whose block line says something (a review row is never answered here). */
      const isAnswered = (entry, state) => Boolean(entry?.answerable && blockAnswerOf(state, entry.key))
      /** The deck's order without the keys a composer message already carried (they wait for core to drop them). */
      const visibleOrderOf = (state) => state.order.filter((key) => !state.sending.includes(key))
      /**
       * THE expanded card (the owner, 2026-12-11: 「如果当前界面展开了卡，那就回答那个卡，如果没展开卡，那就正常发消息，
       * 不对任何卡片产生影响。」): the front of the deck while the window is open, else none. One card at most;
       * the others are answered one at a time by bringing them to the front. Open state and order both
       * live in sessionStorage, so after a reload the same card is expanded. Every reader (the window's
       * front card, the deck's actions, the composer block) asks this, never its own notion of "front".
       */
      const expandedKeyOf = (state) => (state.open ? visibleOrderOf(state)[0] ?? null : null)
      const headerOf = ({ card, question }) => B.open + card.cardId + B.idSeparator + encodeURIComponent(question.id) + B.close
        + B.space + trimmed(question.question.replace(B.spaces, B.space))
      /** A question's section: its header line, then its answer line when it has one. */
      const sectionLinesOf = (entry, state) => { const answer = blockAnswerOf(state, entry.key); return [headerOf(entry), ...(answer ? [lineOf(answer)] : [])] }
      /**
       * The composer block for the questions of `entries` not already sent, in deck arrival order, each
       * answered one as its header line and the answer under it. With an expanded answerable card, that
       * card's section comes LAST, answered or not, and there is no end line: everything the owner types
       * after its header in DSH's composer is its answer (core reads a section to the next header or the
       * message's end). With none, the end line and its line break close the block, so the owner's own
       * text after it is never an answer. '' when there is nothing to write: a plain message then.
       */
      function composerBlockOf(entries, state) {
        const live = entries.filter((entry) => entry.answerable && !state.sending.includes(entry.key))
        const expanded = live.find((entry) => entry.key === expandedKeyOf(state))
        const lines = live.filter((entry) => entry !== expanded && isAnswered(entry, state)).flatMap((entry) => sectionLinesOf(entry, state))
        if (expanded) return [...lines, ...sectionLinesOf(expanded, state)].join(B.newline) + B.newline
        return lines.length ? [...lines, B.end].join(B.newline) + B.newline : ''
      }
      /**
       * The block at the start of a composer `draft`: through its end line and that line's break, or to
       * the draft's end when the user removed the end line; '' when the draft does not start with a header.
       */
      function blockRegionOf(draft) {
        const lines = draft.split(B.newline)
        if (!B.header.test(lines[0])) return ''
        let at = 0
        for (const line of lines) {
          at += line.length
          if (trimmed(line) === B.end) return draft.slice(0, Math.min(draft.length, at + B.newline.length))
          at += B.newline.length
        }
        return draft
      }
      /** A block's sections `[{cardId, questionId, text}]`, each text trimmed (a header with nothing under it: ''); an undecodable id is null. */
      function sectionsOf(region) {
        const sections = []
        for (const line of region.split(B.newline)) {
          if (trimmed(line) === B.end) break
          const header = B.header.exec(line)
          if (header === null) { sections.at(-1)?.lines.push(line); continue }
          let questionId = null
          try { questionId = decodeURIComponent(header[2]) } catch { /* not a question id core issued */ }
          sections.push({ cardId: header[1], questionId, lines: [] })
        }
        return sections.map(({ cardId, questionId, lines }) => ({ cardId, questionId, text: trimmed(lines.join(B.newline)) }))
      }
      /** The entry a block section answers, if it is still in the deck. */
      const entryOfSection = (entries, { cardId, questionId }) => entries.find((entry) => entry.answerable && entry.card.cardId === cardId && entry.question.id === questionId)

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
      const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])
      const record = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {})
      const isCaptured = (value) => record(value) === value && typeof value.text === 'string' && (value.skipped === undefined || value.skipped === true)
      const onlyValid = (value, valid) => Object.fromEntries(Object.entries(record(value)).filter(([, item]) => valid(item)))
      const without = (map, keys) => Object.fromEntries(Object.entries(map).filter(([key]) => !keys.includes(key)))
      const S = ASKS_UI.storage
      const NO_COMPOSER = Object.freeze({ region: '', block: '' })
      const composerOf = (value) => (typeof value?.region === 'string' && typeof value.block === 'string' ? { region: value.region, block: value.block } : NO_COMPOSER)
      const SKIPPED = Object.freeze({ text: '', skipped: true })

      /**
       * The deck's browser-local state (one owner for it, shared by the closed pile and the open
       * window): open and order (both kept across reloads), captured answers (accumulate until sent, v2 ⑥), drafts per question (kept
       * across switching, closing and reloads), the keys the user's composer message carried (until core
       * drops them), the head's sent note, a pick awaiting confirmation and `composer`: the block last
       * written to (or read from) DSH's composer, `region`, with the block of the deck's state it stands
       * for, `block`. `motion` carries the last change's animation description to the window (consumed
       * once, by sequence).
       */
      function deckStore() {
        let state = Object.freeze({
          open: readRaw(S.open) === S.openValue,
          // Kept with `open` so a reload expands the same card (expandedKeyOf); `follow` prunes gone keys.
          order: Object.freeze(strings(readJson(S.order, []))),
          answers: Object.freeze(onlyValid(readJson(S.answers, {}), isCaptured)),
          drafts: Object.freeze(onlyValid(readJson(S.drafts, {}), (text) => typeof text === 'string')),
          sending: Object.freeze([]),
          sentNote: null,
          // The option pick waiting for its confirming second click ({key, index}), see clearsTyping.
          pickWarning: null,
          arrived: 0,
          motion: null,
          composer: Object.freeze(composerOf(readJson(S.composer, NO_COMPOSER))),
        })
        const listeners = new Set()
        let motionSeq = 0
        function set(patch) {
          const next = Object.freeze({ ...state, ...patch })
          if (next.open !== state.open) write(S.open, next.open ? S.openValue : null)
          if (next.order !== state.order) writeJson(S.order, next.order)
          if (next.answers !== state.answers) writeJson(S.answers, next.answers)
          if (next.drafts !== state.drafts) writeJson(S.drafts, next.drafts)
          if (next.composer !== state.composer) writeJson(S.composer, next.composer.region ? next.composer : {})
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
            for (const { entry, item } of fresh) answers[entry.key] = isSkipAnswer(item) ? SKIPPED : { text: textOfAnswer(item) }
            set({ answers: Object.freeze(answers), sending: Object.freeze(state.sending.filter((key) => !fresh.some(({ entry }) => entry.key === key))) })
          },
          /**
           * The user edited the block in DSH's composer: each section still in the deck becomes that
           * question's text (`[skip]`: skipped), so the card shows what the composer says and a later
           * rewrite of the block loses nothing typed there. A section the user deleted is not an answer
           * withdrawn: its question keeps its answer.
           */
          adoptComposer(entries, region) {
            let next = state
            const seen = new Set()
            for (const section of sectionsOf(region)) {
              const entry = entryOfSection(entries, section)
              if (entry === undefined || seen.has(entry.key)) continue
              seen.add(entry.key)
              next = { ...next, ...(section.text === B.skip ? withCaptured(next, entry.key, SKIPPED) : withText(next, entry.key, section.text)) }
            }
            set({ drafts: next.drafts, answers: next.answers, pickWarning: null, composer: Object.freeze({ region, block: composerBlockOf(entries, next) }) })
          },
          /** The block now in DSH's composer, written by the deck for its state's `block`. */
          wrote(region, block) { set({ composer: Object.freeze({ region, block }) }) },
        })
      }

      return {
        entriesOf, pickedOf, pickText, clearsTyping, draftOf, withText, withCaptured, refusalOf, overLimitOf, blockAnswerOf, isAnswered, visibleOrderOf, expandedKeyOf, composerBlockOf, blockRegionOf, sectionsOf, entryOfSection,
        reconcileOrder, rotated, stackGeometry, contextPieces, deckStore,
      }
    }
    return { part }
  },
})
