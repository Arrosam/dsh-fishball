/**
 * The ask deck's model (design v9; ARCH §4.3–§4.5 adapted to the approved deck): pure functions from
 * core's frame to the deck's entries, the composer text ↔ answer rules, and the deck store that keeps
 * the browser-local state (open, order, sent keys) in sessionStorage, the per-card drafts beside DSH's own
 * composer draft in localStorage. No React, no DOM.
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
       * projected card's source) is a review, an approve option makes an approval, core's notice mark a notice.
       */
      const kindOf = (card, question) => {
        if (card.source === ASKS_UI.reviewSource) return K.review
        if (question[ASKS_UI.noticeFlag] === true) return K.notice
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
          index, of: card.questions.length, answerable: true, deckId: frame.deckId,
        })))
        const rows = contributedRows(frame.rows).map((row) => Object.freeze({
          key: keyOf(row.source, row.id), kind: K.review, title: row.title, row, index: 0, of: 1, answerable: false,
        }))
        return [...questions, ...rows]
      }

      const SEPARATOR = ASKS_UI.choiceSeparator
      const trimmed = (text) => text.trim()
      /** A list index or text offset: a whole number from 0. */
      const isPosition = (value) => Number.isSafeInteger(value) && value >= 0
      /** Distinct option indexes (a pick list as pickChoice writes it, whatever question it is checked against). */
      const isPickList = (value) => Array.isArray(value) && value.every((at, place) => isPosition(at) && value.indexOf(at) === place)
      /**
       * An option as the composer writes it: its label trimmed. Core accepts a label with outer spaces
       * (" Red"), but the composer text is trimmed when captured, so the label is matched trimmed and
       * only the wire answer carries it as given.
       */
      const textOf = (option) => trimmed(option.label)
      /** Where the next item starts at or after `at`: past any white space. */
      const itemStart = (text, at) => text.length - text.slice(at).trimStart().length
      const sameReading = (left, right) => keyOf(left.picks, left.rest) === keyOf(right.picks, right.rest)
      /**
       * A multi-select composer text read as its list (v2 ④): `picks`, the indexes of the options it
       * names, in order, and `rest`, its free-text items. The text is matched against the KNOWN labels,
       * never split first: a label may itself contain the separator ("Yes, ship it"). An item is a
       * label followed by the separator or the end; anything else runs to the next separator as free
       * text. Of all readings the one with the fewest free items wins, so a text that pickText built always
       * reads back as options only, never as free text. Two different readings with as few free items make
       * the text `ambiguous` (a label that is a list of others, "A, B" beside "A" and "B", or two labels
       * equal once trimmed): no reading is preferred, as picking one by option order substituted two choices
       * for one (review 2026-12-12).
       */
      function listOf(options, text) {
        const known = options.map((option, index) => ({ index, text: textOf(option) })).filter((item) => item.text)
        const best = new Map()
        const readFrom = (at) => {
          const start = itemStart(text, at)
          if (start >= text.length) return { picks: [], rest: [], ambiguous: false }
          if (best.has(start)) return best.get(start)
          const nextSeparator = text.indexOf(SEPARATOR, start)
          const freeEnd = nextSeparator < 0 ? text.length : nextSeparator
          const tail = readFrom(nextSeparator < 0 ? text.length : nextSeparator + SEPARATOR.length)
          let reading = { picks: tail.picks, rest: [trimmed(text.slice(start, freeEnd)), ...tail.rest], ambiguous: tail.ambiguous }
          for (const { index, text: label } of known) {
            if (!text.startsWith(label, start)) continue
            const after = itemStart(text, start + label.length)
            if (after < text.length && !text.startsWith(SEPARATOR, after)) continue
            const next = readFrom(after < text.length ? after + SEPARATOR.length : after)
            const candidate = { picks: [index, ...next.picks], rest: next.rest, ambiguous: next.ambiguous }
            if (candidate.rest.length < reading.rest.length) reading = candidate
            else if (candidate.rest.length === reading.rest.length && !sameReading(candidate, reading)) reading = { ...reading, ambiguous: true }
          }
          best.set(start, reading)
          return reading
        }
        return readFrom(0)
      }
      /** A single-select text: the one option it IS, else free text (none, or several equal once trimmed). */
      function singleOf(options, text) {
        const matches = options.flatMap((option, index) => (textOf(option) === text ? [index] : []))
        return matches.length === 1 ? { picks: matches, rest: [] } : { picks: [], rest: [text] }
      }
      /**
       * What the composer `text` answers `question` with: `picks` (option indexes) and `rest` (free-text
       * items). `chosen` is the pick that wrote the draft (`{text, picks}`, pickChoice): while the draft is still
       * exactly its text, the options clicked are the answer, whatever else that text could read as (two
       * selections, or two labels equal once trimmed, can write the same text; review 2026-12-12). Text the
       * owner typed or edited is read on its own; when it could name different options it is free text, so an
       * ambiguous text never picks one, and never approves.
       */
      function selectionOf(question, text, chosen) {
        const typed = trimmed(text)
        if (isChoiceOf(question, chosen, typed)) return { picks: chosen.picks, rest: [] }
        const options = question.options ?? []
        if (question.multi_select !== true) return singleOf(options, typed)
        const reading = listOf(options, typed)
        return reading.ambiguous ? { picks: [], rest: [typed] } : reading
      }
      /**
       * Whether `chosen` (pickChoice's, or none) is a pick of `question` that wrote the composer's trimmed text `typed`
       * (N-M2): picks may come back from storage or outlive a change of the question's options, so only distinct
       * option indexes of this question (one for a single-select one) that spell exactly that text, the way
       * pickChoice wrote it, count as the options clicked; anything else is read as the text alone.
       */
      function isChoiceOf(question, chosen, typed) {
        const options = question.options ?? []
        const picks = chosen?.picks
        if (chosen?.text !== typed || !isPickList(picks) || (question.multi_select !== true && picks.length !== 1)) return false
        return picks.every((at) => at < options.length) && picks.map((at) => textOf(options[at])).join(SEPARATOR) === typed
      }
      /** Whether `chosen` (pickChoice's) still describes the composer `text`: the draft was not changed since. */
      const holdsChoice = (chosen, text) => chosen?.text === trimmed(text)
      /**
       * Which options show as picked for the composer `text` (v2 ④): an option is picked only while
       * the text still IS that option (single) or lists it (multi). An edited "Approve, but …" is free
       * text, never an approval by accident.
       */
      function pickedOf(question, text, chosen) {
        const { picks } = selectionOf(question, text, chosen)
        return (question.options ?? []).map((_, index) => picks.includes(index))
      }
      /**
       * The pick of option `index` over the composer `text` (v2 ④): `{text, picks}`, the composer's new text and
       * the options it holds (in option order). Single replaces the text, multi toggles that option.
       */
      function pickChoice(question, text, index, chosen) {
        const options = question.options ?? []
        const held = selectionOf(question, text, chosen).picks
        const picks = question.multi_select !== true ? [index]
          : options.map((_, at) => at).filter((at) => (at === index) !== held.includes(at))
        return Object.freeze({ text: picks.map((at) => textOf(options[at])).join(SEPARATOR), picks: Object.freeze(picks) })
      }
      /** The composer text after picking option `index` (pickChoice's text). */
      const pickText = (question, text, index, chosen) => pickChoice(question, text, index, chosen).text
      /**
       * Whether picking an option would clear text the user typed in DSH's composer (the owner, 2026-12-11:
       * the first click only shows a fading tooltip, a second click on the same option while it shows
       * overwrites; "丢字二次确认"). A pick
       * rebuilds the text from option labels, so what it drops is the typed part: a multi-select text's
       * free items, or a single-select text that is not exactly one option's label. The owner reported
       * (2026-12-11) that a single-select pick replaced typed text silently: v9 asked only multi-select.
       */
      function clearsTyping(question, text, chosen) {
        return selectionOf(question, text, chosen).rest.some(Boolean)
      }
      /**
       * The wire answer (core's `{id, selected, custom?}`) of the composer `text` sent for `question`
       * (`chosen`: as selectionOf): the options it picks become `selected` with each label exactly as core gave
       * it, so an approving option still approves; anything else is `custom`, which never approves. A
       * multi-select text lists its labels, its free items joined as one custom text.
       */
      function wireAnswerOf(question, text, chosen) {
        const options = question.options ?? []
        const { picks, rest } = selectionOf(question, text, chosen)
        const selected = [...new Set(picks)].map((index) => options[index].label)
        const custom = [...new Set(rest.filter(Boolean))].join(SEPARATOR)
        return { id: question.id, selected, ...(custom ? { custom } : {}) }
      }
      /**
       * What of `question` an answer is built against (R3-M1), as one comparable value: its id, single or multi
       * choice, its typed-answer bound, the request its approve option authorises, and each option's label and
       * approve mark. Display-only fields (the question's text, header and detail, option descriptions) are not:
       * a refresh of those leaves an answer captured before it valid.
       */
      const answerShapeOf = (question) => JSON.stringify([
        question.id, question.multi_select === true, question[ASKS_UI.answerMaxField] ?? null, question[ASKS_UI.requestField] ?? null,
        (question.options ?? []).map((option) => [option.label, option[ASKS_UI.approveFlag] === true]),
      ])
      /**
       * Whether entry `now` (or undefined: gone) still takes an answer built against entry `then` (R3-M1): still
       * answerable, the same card in the same conversation, the question's answer shape (answerShapeOf) unchanged.
       */
      const answersAlike = (then, now) => now?.answerable === true && now.card.cardId === then.card.cardId
        && now.card.sessionId === then.card.sessionId && now.card.version === then.card.version
        && answerShapeOf(now.question) === answerShapeOf(then.question)
      /** A skip on the wire: no selection, no text. */
      const skipAnswerOf = (question) => ({ id: question.id, selected: [] })
      // getRandomValues also works on HTTP LAN origins where randomUUID is unavailable.
      const submissionId = () => globalThis.crypto.getRandomValues(new Uint32Array(ASKS_UI.submissionWords)).join('-')
      /**
       * The one POST body for one answered question (the owner, 2026-12-11: at once, one card, one answer), with the
       * composer's serialized `attachments` when it carried any (the field is left out otherwise).
       */
      const answerBodyOf = (entry, answer, attachments = []) => ({
        sessionId: entry.card.sessionId, deckId: entry.deckId, submissionId: submissionId(),
        [ASKS_UI.cardsField]: [{ cardId: entry.card.cardId, version: entry.card.version, answers: [answer] }],
        ...(attachments.length > 0 ? { [ASKS_UI.attachmentsField]: attachments } : {}),
      })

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
      /** The deck's order without the keys already sent (they wait for core to drop them). */
      const visibleOrderOf = (state) => state.order.filter((key) => !state.sending.includes(key))
      /**
       * THE expanded card (the owner, 2026-12-11: 「如果当前界面展开了卡，那就回答那个卡，如果没展开卡，那就正常发消息，
       * 不对任何卡片产生影响。」): the front of the deck while the window is open, else none. One card at most;
       * the others are answered one at a time by bringing them to the front. Open state and order both
       * live in sessionStorage, so after a reload the same card is expanded. Every reader (the window's
       * front card, the deck's actions, the send interception) asks this, never its own notion of "front".
       */
      const expandedKeyOf = (state) => (state.open ? visibleOrderOf(state)[0] ?? null : null)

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

      // Browser storage can be absent or throw (privacy modes, sandboxed frames): state then lives in memory. The
      // deck's view state lives in sessionStorage (per tab); the drafts where DSH keeps its composer draft (M2).
      const tabArea = () => globalThis.sessionStorage
      const draftArea = () => globalThis.localStorage
      function readJson(key, fallback, area = tabArea) {
        try { const value = JSON.parse(area()?.getItem(key) ?? 'null'); return value ?? fallback } catch { return fallback }
      }
      function readRaw(key) {
        try { return tabArea()?.getItem(key) ?? null } catch { return null }
      }
      function write(key, value, area = tabArea) {
        try { if (value === null) area()?.removeItem(key); else area()?.setItem(key, value) } catch { /* memory only */ }
      }
      const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])
      const without = (map, keys) => Object.fromEntries(Object.entries(map).filter(([key]) => !keys.includes(key)))
      const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
      const S = ASKS_UI.storage
      const NO_LIST = Object.freeze([])
      const listOrNone = (list) => (list.length ? Object.freeze([...list]) : NO_LIST)

      /**
       * One card's draft (M1, 2026-12-12): DSH's composer content as the deck keeps it while another card holds the
       * composer. `text`, the composer's text (its clipboard projection); `references`, its reference chips (DSH's
       * DraftReference: a chip's occurrence without its editor-local id, offsets into `text`); `command`, the token
       * of its leading command chip, or null; `attachmentIds`, its attachments (browser objects of this page);
       * `picks`, the options its last pick wrote while the text still shows them (H3: the option identity kept with
       * the draft, pickChoice), or null.
       */
      const draftOf = ({ text = '', references = NO_LIST, command = null, attachmentIds = NO_LIST, picks = null } = {}) => Object.freeze({
        text, references: listOrNone(references), command, attachmentIds: listOrNone(attachmentIds), picks: picks === null ? null : Object.freeze([...picks]),
      })
      const EMPTY_DRAFT = draftOf()
      // Chips are part of the text, so text and attachments say whether anything is there.
      const isEmptyDraft = (draft) => draft.text === '' && draft.attachmentIds.length === 0
      /** DSH's composer state (InputState: `draft`, `occurrences`, `claim`, `attachmentIds`) as a draft with `picks`. */
      const composerDraftOf = ({ draft, occurrences, claim, attachmentIds }, picks = null) => draftOf({
        text: draft, references: occurrences.map(({ occurrenceId, ...reference }) => reference), command: claim?.token ?? null, attachmentIds, picks,
      })
      /**
       * What DSH's setDraft writes for `draft` (DSH DraftInput): its text alone when it holds no chip, else its semantic
       * document, so a reference or command chip comes back as a chip and not as its clipboard text.
       */
      const documentOf = (draft) => (draft.references.length === 0 && draft.command === null ? draft.text
        : Object.freeze({ text: draft.text, references: draft.references, ...(draft.command === null ? {} : { command: Object.freeze({ token: draft.command }) }) }))

      // A stored draft's fields, checked as read back (storage is the page's, anything may be there).
      const isReference = (item) => isRecord(item) && ['source', 'ref', 'label', 'clipboardText'].every((field) => typeof item[field] === 'string')
        && isPosition(item.offset) && isPosition(item.length) && item.length > 0
        && (item.appearance === undefined || S.appearances.includes(item.appearance)) && (item.invalid === undefined || typeof item.invalid === 'boolean')
      /** A stored reference with DSH's fields only (DSH's copyReference: nothing else reaches its setDraft). */
      const referenceOf = ({ source, ref, offset, length, label, appearance, clipboardText, invalid }) => Object.freeze({
        source, ref, offset, length, label, clipboardText, ...(appearance === undefined ? {} : { appearance }), ...(invalid === undefined ? {} : { invalid }),
      })
      /**
       * A stored draft's chips (`references`, `command`) as DSH's own check of a stored draft takes them (N-M2;
       * dsh-client-ui-conversation draft.ts snapshotSchema, restated): a command token spelled as one (S.command)
       * that opens the text, then references in order, each spelling its clipboard text at its offset, none
       * overlapping the one before or reaching past the text. Anything else is no chip at all: the text alone.
       */
      function storedChipsOf(text, references, command) {
        const none = { references: NO_LIST, command: null }
        const spelling = command === undefined || command === null ? null : typeof command === 'string' ? command.trimEnd() : undefined
        if (spelling === undefined || (spelling !== null && (!S.command.test(spelling) || !text.startsWith(spelling)))) return none
        if (references !== undefined && !(Array.isArray(references) && references.every(isReference))) return none
        let end = spelling?.length ?? 0
        for (const reference of references ?? NO_LIST) {
          if (reference.offset < end || reference.length !== reference.clipboardText.length) return none
          end = reference.offset + reference.length
          if (text.slice(reference.offset, end) !== reference.clipboardText) return none
        }
        return { references: references ? references.map(referenceOf) : NO_LIST, command }
      }
      /**
       * A stored draft, or undefined: no attachments (their ids name browser objects of the page that stored them,
       * which a reload does not keep; DSH prunes them from its own draft as well), malformed chips read as none
       * (storedChipsOf), a malformed pick list as none; picks that are no pick of the question by then are read as
       * none where they are used (isChoiceOf).
       */
      function storedDraftOf(value) {
        if (!isRecord(value) || typeof value.text !== 'string') return undefined
        const picks = isPickList(value.picks) ? value.picks : null
        return draftOf({ text: value.text, ...storedChipsOf(value.text, value.references, value.command), picks })
      }
      // A returned reply is a draft, not permission to resubmit. Only recover choices
      // that still belong to this question; never reinterpret custom text as approval.
      function returnedDraft(question, { selected, custom }) {
        const options = question.options ?? []
        const indexes = selected.map((label) => options.findIndex((option) => option.label === label))
        if (indexes.some((index) => index < 0)) return null
        const text = [...selected.map(trimmed), ...(custom ? [custom] : [])].join(SEPARATOR)
        if (!text) return null
        const picks = custom ? null : indexes
        const recovered = wireAnswerOf(question, text, { text, picks })
        return keyOf(recovered.selected, recovered.custom) === keyOf(selected, custom) ? draftOf({ text, picks }) : null
      }
      const NO_BINDING = Object.freeze({ draftKey: null, drafts: Object.freeze({}) })
      /**
       * The draft binding of conversation `scope` (M2): kept per conversation in localStorage, the scope DSH keeps
       * that conversation's composer draft in (dsh-client-ui-conversation stores.ts), so the binding and the draft
       * it describes survive and go together: a new tab, or a reload, finds the composer's draft bound as it was.
       */
      function readBinding(scope) {
        const stored = readJson(S.draftsOf(scope), null, draftArea)
        if (!isRecord(stored)) return NO_BINDING
        const drafts = isRecord(stored.drafts) ? Object.entries(stored.drafts).map(([key, value]) => [key, storedDraftOf(value)]).filter(([, draft]) => draft) : []
        return Object.freeze({ draftKey: typeof stored.draftKey === 'string' ? stored.draftKey : null, drafts: Object.freeze(Object.fromEntries(drafts)) })
      }
      function writeBinding(scope, { draftKey, drafts }) {
        const keys = Object.keys(drafts)
        const stored = keys.map((key) => { const { attachmentIds, ...kept } = drafts[key]; return [key, kept] })
        write(S.draftsOf(scope), draftKey === null && keys.length === 0 ? null : JSON.stringify({ draftKey, drafts: Object.fromEntries(stored) }), draftArea)
      }

      // One guarded send per tab. Keep the exact wire body (including serialized attachments)
      // until core confirms or refuses it. A close can outlive both its window and its POST.
      function readPending(sessionId) {
        const pending = readJson(S.pendingOf(sessionId), null)
        if (!isRecord(pending) || pending.sessionId !== sessionId || !pending.deckId || typeof pending.deckId !== 'string') return null
        const { body, key, draft } = pending
        if (!body) return pending.close === true ? { sessionId, deckId: pending.deckId, close: true } : null
        const card = body.cards?.[0]
        if (body.sessionId !== sessionId || body.deckId !== pending.deckId || typeof body.submissionId !== 'string'
          || !card?.version || key !== keyOf(card.cardId, card.answers?.[0]?.id)) return null
        // A reload cannot restore browser-local attachment ids. The wire copies above are still valid for replay.
        const sent = draft?.sessionId === sessionId && typeof draft.draft === 'string' ? { ...draft, attachmentIds: [] } : null
        return { sessionId, deckId: body.deckId, body, key, draft: sent, close: pending.close === true }
      }

      /**
       * The deck's browser-local state (one owner for it, shared by the closed pile and the open window):
       * open and order (both kept across reloads), the keys whose answer was posted (until core drops
       * them), the one post in flight (`posting`), the unresolved round action (`pending`), the option whose overwrite awaits its second click (`pickWarning`,
       * {key, index, until}: the tooltip's end, epoch ms), the options the last pick wrote into the draft (`chosen`,
       * {key, text, picks}: kept while the draft is unchanged; pickChoice), core's refusal of the last post per key
       * (`refused`, its reply), the arrival dot and `motion`, the last change's animation for the window (consumed
       * once, by sequence). The text being typed is not kept here: it is DSH's composer draft (the owner,
       * 2026-12-11: the user types into DSH's own composer). But DSH has ONE composer and the deck many cards, so
       * the composer's draft belongs to one card at a time (`draftKey`: the question card it was typed for, or null
       * while it belongs to none: before any card was expanded, once its card's answer was taken, or once its card
       * left the deck), and every other card's draft is kept in `drafts` (draftOf) until that card is expanded again
       * (the owner, 2026-12-12, M1: a pick on card A then Enter on card B answered B with A's options; each card has
       * its own draft, a send answers only the card its draft is bound to). Closing the window binds nothing: the
       * composer keeps the last card's draft, so reopening on the same card finds it as it was. The binding belongs
       * to one conversation's composer (`draftScope`, the manager's session id; `scope`) and is stored with it (M2).
       */
      function deckStore() {
        let state = Object.freeze({
          open: readRaw(S.open) === S.openValue,
          // Kept with `open` so a reload expands the same card (expandedKeyOf); `follow` prunes gone keys.
          order: Object.freeze(strings(readJson(S.order, []))),
          sending: Object.freeze([]),
          pending: null,
          finishing: false,
          closedDeck: null,
          pickWarning: null,
          chosen: null,
          // The answer being posted (one post at a time), {key, sessionId}: its question and the conversation whose
          // composer sent it, which holds back every further send until it settles (the deck's send guard); else null.
          posting: null,
          refused: Object.freeze({}),
          arrived: 0,
          motion: null,
          // The conversation whose composer the binding describes (null until a live frame names the manager's).
          draftScope: null,
          ...NO_BINDING,
        })
        const listeners = new Set()
        let motionSeq = 0
        function set(patch) {
          const next = Object.freeze({ ...state, ...patch })
          if (next.open !== state.open) write(S.open, next.open ? S.openValue : null)
          if (next.order !== state.order) write(S.order, next.order.length ? JSON.stringify(next.order) : null)
          // A binding read for a new scope (`scope`) is stored already; a change within one is written to it.
          const rebound = next.draftKey !== state.draftKey || next.drafts !== state.drafts
          if (rebound && next.draftScope !== null && next.draftScope === state.draftScope) writeBinding(next.draftScope, next)
          if (next.pending !== state.pending && next.draftScope === state.draftScope && next.draftScope !== null) {
            write(S.pendingOf(next.draftScope), next.pending ? JSON.stringify(next.pending) : null)
          }
          state = next
          for (const listener of [...listeners]) listener()
        }
        return Object.freeze({
          get: () => state,
          subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
          set,
          /** A change with an animation for the window (`motion` = {kind, ...}). */
          move(patch, motion) { set({ ...patch, motion: Object.freeze({ ...motion, seq: ++motionSeq }) }) },
          /**
           * A post of `key`'s answer ended: core took it (`refusal` null), or refused it (`refusal`: core's reply
           * `{status, body}`, worded on the card in the page's language). A refused card had already left (the
           * deck animates it out as the post starts): it comes back to the front, expanded again.
           */
          posted(key, refusal) {
            if (refusal === null) { set({ posting: null, refused: Object.freeze(without(state.refused, [key])) }); return }
            set({
              posting: null,
              sending: Object.freeze(state.sending.filter((item) => item !== key)),
              order: Object.freeze(state.order.includes(key) ? [key, ...state.order.filter((item) => item !== key)] : state.order),
              refused: Object.freeze({ ...state.refused, [key]: refusal }),
            })
          },
          /**
           * Follows a live frame: the order keeps its places; sent keys, refusals and kept drafts of gone entries go.
           * Returns the attachment ids of the drafts that went, for the caller to release (their card is answered or
           * withdrawn: an answer carried its attachments already serialized).
           */
          follow(entries) {
            const order = reconcileOrder(state.order, entries)
            const live = new Set(order)
            const patch = {}
            if (order.join('\n') !== state.order.join('\n')) patch.order = Object.freeze(order)
            if (state.sending.some((key) => !live.has(key))) patch.sending = Object.freeze(state.sending.filter((key) => live.has(key)))
            const gone = Object.keys(state.refused).filter((key) => !live.has(key))
            if (gone.length) patch.refused = Object.freeze(without(state.refused, gone))
            const goneDrafts = Object.keys(state.drafts).filter((key) => !live.has(key))
            // Read before `set` replaces the state that still holds them.
            const goneIds = goneDrafts.flatMap((key) => state.drafts[key].attachmentIds)
            if (goneDrafts.length) patch.drafts = Object.freeze(without(state.drafts, goneDrafts))
            if (Object.keys(patch).length) set(patch)
            return goneIds
          },
          /**
           * The binding now describes the composer of conversation `sessionId` (the manager's): another conversation
           * reads its own stored binding (M2: one per composer, as DSH keeps one draft per conversation). Returns the
           * attachment ids of the drafts kept for the conversation left (the caller releases them: their cards are
           * no longer the deck's, and a reload would not keep them either).
           */
          scope(sessionId) {
            if (sessionId === state.draftScope) return NO_LIST
            const left = Object.values(state.drafts).flatMap((draft) => draft.attachmentIds)
            set({ draftScope: sessionId, ...readBinding(sessionId), pending: readPending(sessionId),
              closedDeck: null, finishing: false, posting: null, chosen: null, refused: Object.freeze({}), sending: NO_LIST })
            return left
          },
          /**
           * Binds DSH's composer to card `key`'s draft (M1, 2026-12-12), the composer holding `current` (draftOf;
           * composerDraftOf). Returns null when it is bound to `key` already, else `{load, dropped}`: `load`, the draft
           * to write into the composer (null: leave the composer as it is), and `dropped`, the attachment ids of a
           * draft that goes for good (the caller releases them).
           * - Bound to another card still in the deck: its draft is kept under that card, `key`'s own is loaded
           *   (an empty one when it has none).
           * - Bound to a card that has gone (answered elsewhere, withdrawn) and not retired yet: that draft goes.
           * - Bound to no card: the composer's draft becomes `key`'s, unless it is empty and `key` has one kept,
           *   which is then loaded. Text the owner can see is never replaced silently: when both hold something,
           *   the composer's wins and the kept one goes.
           * The options a pick wrote (`chosen`) travel with their draft (H3): a draft kept while its text still shows
           * them keeps them (`picks`), and a loaded draft brings its own back, so its send answers with the options
           * clicked, not a reading of their text; a loaded draft without picks leaves none chosen.
           */
          rebind(key, current) {
            const from = state.draftKey
            if (from === key) return null
            const stored = state.drafts[key]
            const held = state.chosen?.key === from && holdsChoice(state.chosen, current.text) ? state.chosen.picks : null
            const kept = draftOf({ ...current, picks: held })
            const drafts = without(state.drafts, [key])
            let swap
            if (from === null) {
              const loadStored = stored !== undefined && isEmptyDraft(kept)
              swap = { load: loadStored ? stored : null, dropped: loadStored ? NO_LIST : stored?.attachmentIds ?? NO_LIST }
            } else {
              const keep = state.order.includes(from)
              if (keep && !isEmptyDraft(kept)) drafts[from] = kept
              swap = { load: stored ?? EMPTY_DRAFT, dropped: keep ? NO_LIST : kept.attachmentIds }
            }
            const patch = { draftKey: key, drafts: Object.freeze(drafts) }
            if (swap.load !== null) patch.chosen = swap.load.picks === null ? null : Object.freeze({ key, text: trimmed(swap.load.text), picks: swap.load.picks })
            set(patch)
            return Object.freeze(swap)
          },
          /**
           * The composer belongs to no card any more if it was bound to `key`: its answer was taken, or the card left
           * the deck (the caller retires the binding and judges what the composer still holds).
           */
          unbind(key) { if (state.draftKey === key) set({ draftKey: null }) },
          /**
           * The stored binding of conversation `scope`, one the store no longer describes (another conversation's became
           * the manager's), belongs to no card any more if it was bound to `key` (the deck's dropped cleanup, N-H1).
           */
          release(scope, key) {
            const stored = readBinding(scope)
            if (scope !== state.draftScope && stored.draftKey === key) writeBinding(scope, { ...stored, draftKey: null })
          },
          /**
           * Answers core gave back (its provider refused them, or DSH did not deliver them) show their card
           * again, each return once (its returnedAt); the card then shows why (refusalOf).
           */
          adopt(entries) {
            const adopted = new Set(readJson(S.adopted, []).filter?.((key) => typeof key === 'string') ?? [])
            const current = entries.filter((entry) => entry.answerable).flatMap((entry) => (entry.card.returnedAnswers ?? [])
              .filter((item) => item.id === entry.question.id)
              .map((item) => ({ entry, item, key: keyOf(entry.card.sessionId, entry.key, item.returnedAt) })))
            const fresh = current.filter(({ key }) => !adopted.has(key))
            write(S.adopted, current.length ? JSON.stringify(current.map(({ key }) => key)) : null)
            if (fresh.length === 0) return
            const drafts = { ...state.drafts }
            for (const { entry, item } of fresh) {
              if (drafts[entry.key] || (state.draftKey === entry.key && !state.posting && !state.pending?.body)) continue
              const draft = returnedDraft(entry.question, item)
              if (draft) drafts[entry.key] = draft
            }
            set({ drafts: Object.freeze(drafts), sending: Object.freeze(state.sending.filter((key) => !fresh.some(({ entry }) => entry.key === key))) })
          },
        })
      }

      return {
        entriesOf, pickedOf, pickText, pickChoice, holdsChoice, clearsTyping, wireAnswerOf, skipAnswerOf, answerBodyOf, answersAlike, refusalOf, overLimitOf, visibleOrderOf, expandedKeyOf,
        reconcileOrder, rotated, stackGeometry, contextPieces, deckStore, draftOf, composerDraftOf, documentOf, EMPTY_DRAFT,
      }
    }
    return { part }
  },
})
