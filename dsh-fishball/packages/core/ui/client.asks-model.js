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
      const isText = (value) => typeof value === 'string' && value.trim() !== ''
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

      const V = ASKS_UI.viewerScope
      const F = V.frame
      const FIELD = V.field
      const ALL_SCOPE = Object.freeze({ kind: V.all })
      const NONE_SCOPE = Object.freeze({ kind: V.none })
      const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
      /**
       * Normalize a caller's viewer argument (core question-shape.js viewerScopeOf restated): a scope
       * ({kind:'all'}, {kind:'subtree', projectId, projectIds}, {kind:'none'}) or a role identity
       * ({role:'main'}, {role:'project', projectId, projectIds}, {role:'task'}). A subtree always
       * includes its own Project id; anything unknown is the no-deck view.
       */
      function viewerScopeOf(viewer) {
        if (!isRecord(viewer)) return NONE_SCOPE
        const projectId = isText(viewer[V.projectId]) ? viewer[V.projectId] : null
        // Like core's viewerScopeOf: a named `kind` is authoritative (an unknown one is none, never a fallback to role).
        const named = viewer[V.kind]
        const kind = named !== undefined && named !== null
          ? (named === V.all || named === V.subtree || named === V.none ? named : null)
          : viewer[V.role] === V.roleMain ? V.all
            : viewer[V.role] === V.roleTask ? V.none
              : viewer[V.role] === V.roleProject || projectId !== null ? V.subtree : null
        if (kind === V.all) return ALL_SCOPE
        if (kind !== V.subtree || projectId === null) return NONE_SCOPE
        const listed = Array.isArray(viewer[V.projectIds]) ? viewer[V.projectIds].filter(isText) : NO_LIST
        return Object.freeze({ kind: V.subtree, [V.projectId]: projectId, [V.projectIds]: Object.freeze([...new Set([projectId, ...listed])]) })
      }
      const PF = V.project
      /**
       * PS1-WORKER (owner, 2026-12-20: 「这里要显示 Project 名和头像，不要显示 ID … 其他非当前浏览的 Project 发来的请求，要可以按一下这个
       * 头像+名称的按钮跳转到对应会话」): the Project a card names that a Project's session or one of its tasks' issued, read from the frame's `projects` entry:
       * `{id, name, icon, sessionId, here, openable}`, or null for a card main issued. A Default task's names Default, which has no session of its own to open. `name`/`icon` are null while
       * the frame does not name them (the card then shows a generic label, never the id). `here`: the viewing conversation
       * is that very Project's. `openable`: not here, and its bound session is active and not archived, so the chip may ask
       * the page to open it (the page validates the session again before showing it).
       */
      function issuerProjectOf(frame, card, scope) {
        if (!isText(card?.projectId)) return null
        const projects = isRecord(frame) && Array.isArray(frame[F.projects]) ? frame[F.projects] : NO_LIST
        const record = projects.find((project) => isRecord(project) && project[FIELD.id] === card.projectId)
        const sessionId = isText(record?.[FIELD.projectSessionId]) ? record[FIELD.projectSessionId] : null
        const here = scope.kind === V.subtree && scope[V.projectId] === card.projectId
        return Object.freeze({
          id: card.projectId,
          name: isText(record?.[PF.name]) ? record[PF.name] : null,
          icon: isText(record?.[PF.icon]) ? record[PF.icon] : null,
          sessionId, here,
          openable: !here && sessionId !== null && record[PF.status] === PF.active && record[PF.archived] !== true,
        })
      }
      /** Whether a card/row/round of owning Project `projectId` (undefined for main-issued, unscoped ones) is in `scope`. */
      const scopeIncludes = (scope, projectId) => scope.kind === V.all
        || (scope.kind === V.subtree && isText(projectId) && scope[V.projectIds].includes(projectId))
      /**
       * Q10 scope of viewing conversation `sessionId` in the global asks frame. Main's conversation is
       * the all-cards scope. A Project conversation is its Project's subtree: the frame names its
       * Project tree/session mapping (projects[] with {id, parent_project_id, projectSessionId}), or a
       * viewers[sessionId] scope, and its Project id plus descendants are collected here. Every other
       * Session (a task conversation) has no deck; the deck never guesses a Project from cards.
       */
      function viewerOf(frame, sessionId) {
        if (!isRecord(frame) || !isText(sessionId)) return NONE_SCOPE
        if (isText(frame.managerSessionId) && sessionId === frame.managerSessionId) return ALL_SCOPE
        const viewers = frame[F.viewers]
        if (isRecord(viewers) && Object.hasOwn(viewers, sessionId)) return viewerScopeOf(viewers[sessionId])
        if (Array.isArray(viewers)) {
          const hit = viewers.find((item) => isRecord(item) && item[FIELD.sessionId] === sessionId)
          if (hit) return viewerScopeOf(hit[F.scope] ?? hit)
        }
        const projects = Array.isArray(frame[F.projects]) ? frame[F.projects].filter(isRecord) : NO_LIST
        const bound = projects.find((project) => project[FIELD.projectSessionId] === sessionId || project[FIELD.sessionId] === sessionId)
        const sessions = frame[F.projectSessions]
        const mapped = isText(bound?.[FIELD.id]) ? bound[FIELD.id]
          : isRecord(sessions) && isText(sessions[sessionId]) ? sessions[sessionId]
            : Array.isArray(sessions)
              ? sessions.find((item) => isRecord(item) && (item[FIELD.sessionId] === sessionId || item[FIELD.projectSessionId] === sessionId) && isText(item[FIELD.projectId]))?.[FIELD.projectId]
              : null
        if (!isText(mapped)) return NONE_SCOPE
        const ids = new Set([mapped])
        // Walk the frame's Project tree to include every descendant Project (own + descendants only).
        for (let grew = true; grew;) {
          grew = false
          for (const project of projects) {
            const id = project[FIELD.id]
            const parent = project[FIELD.parentProjectId]
            if (isText(id) && !ids.has(id) && isText(parent) && ids.has(parent)) {
              ids.add(id)
              grew = true
            }
          }
        }
        return Object.freeze({ kind: V.subtree, [V.projectId]: mapped, [V.projectIds]: Object.freeze([...ids]) })
      }
      /** Resolve a model argument: session id strings through viewerOf, scope objects through viewerScopeOf; omitted keeps `fallback`. */
      function scopeOf(frame, viewer, fallback) {
        if (viewer === undefined) return fallback
        if (typeof viewer === 'string') return viewerOf(frame, viewer)
        return viewerScopeOf(viewer)
      }

      /**
       * The issuer rounds `frame` names, each `{sessionId, taskId?, projectId?, deckId, queuedCount}`: C02's `decks` (main's and each
       * task's/Project's while it has a listed open question or held answers), plus main's round from the frame's own `deckId` and
       * `queuedCount` when `decks` leaves it out (core names main's round even while it lists and holds nothing). With a `viewer`
       * (scope or viewing session id) the rounds are filtered to that scope: main sees every round (including its own fallback), a
       * Project conversation only its own Project's and descendants' rounds (main's round is never part of its scope), a task none.
       * A Project conversation's frame may have no main `deckId` at all: its rounds come from `decks`.
       */
      function roundsOf(frame, viewer) {
        const decks = Array.isArray(frame?.decks) ? frame.decks : NO_LIST
        const main = frame?.managerSessionId
        const rounds = !isText(main) || !isText(frame?.deckId) || decks.some((round) => round.sessionId === main)
          ? decks
          : [...decks, Object.freeze({ sessionId: main, deckId: frame.deckId, queuedCount: frame.queuedCount ?? 0 })]
        const scope = scopeOf(frame, viewer, ALL_SCOPE)
        if (scope.kind === V.all) return rounds
        if (scope.kind !== V.subtree) return NO_LIST
        return rounds.filter((round) => scopeIncludes(scope, round.projectId))
      }
      /**
       * The current round id of the issuing Session `sessionId` in `frame` (roundsOf), or null. A Session is one issuer
       * (core's issuerOfSession), so the Session alone finds its round.
       */
      const roundIdOf = (frame, sessionId, viewer) => roundsOf(frame, viewer).find((round) => round.sessionId === sessionId)?.deckId ?? null
      /** The answers `frame` says are held, over every issuer's round in scope (the queue line's count). */
      const queuedOf = (frame, viewer) => roundsOf(frame, viewer).reduce((sum, round) => sum + (Number.isSafeInteger(round.queuedCount) ? round.queuedCount : 0), 0)

      /**
       * The deck's entries for `viewer` (a viewing session id in the frame, or a scope object), in arrival order:
       * every pending question of every open card in scope (Q10: main sees all cards of every issuer; a Project
       * conversation sees its own Project and descendant Projects' Project-issued and task-issued cards), then the
       * contributed rows in scope. An entry's `deckId` is its card's issuer's round (C02), the round its answer is
       * posted and its close sent under, never the page's; null while the frame names no round for that issuer, when
       * the card is shown but locked (the deck posts nothing without a round).
       */
      function entriesOf(frame, viewer) {
        if (!isRecord(frame) || !Array.isArray(frame.cards)) return []
        const scope = scopeOf(frame, viewer, NONE_SCOPE)
        if (scope.kind === V.none) return []
        const all = scope.kind === V.all
        const rounds = roundsOf(frame, scope)
        const deckIdOf = (sessionId) => rounds.find((round) => round.sessionId === sessionId)?.deckId ?? null
        // An issuer is main (the frame's manager Session), a Project Session (a card naming its projectId), or a task
        // (a card naming its taskId); a card of any other Session (a former manager's) is neither, as core lists none.
        const cards = frame.cards.filter((card) => isOpenQuestion(card) && isText(card.sessionId)
          && (card.sessionId === frame.managerSessionId || typeof card.taskId === 'string' || isText(card.projectId))
          && (all || scopeIncludes(scope, card.projectId)))
          .sort((a, b) => a.askedAt - b.askedAt)
        const questions = cards.flatMap((card) => card.questions.map((question, index) => Object.freeze({
          key: keyOf(card.cardId, question.id), kind: kindOf(card, question), title: titleOf(card), card, question,
          index, of: card.questions.length, answerable: true, deckId: deckIdOf(card.sessionId), project: issuerProjectOf(frame, card, scope),
        })))
        const rows = (all ? contributedRows(frame.rows) : contributedRows(frame.rows).filter((row) => scopeIncludes(scope, row.projectId))).map((row) => Object.freeze({
          key: keyOf(row.source, row.id), kind: K.review, title: row.title, row, index: 0, of: 1, answerable: false,
        }))
        return [...questions, ...rows]
      }

      const SEPARATOR = ASKS_UI.choiceSeparator
      const MARK = ASKS_UI.choiceMark
      const trimmed = (text) => text.trim()
      /** A composer text without the deck's selection mark: what any answer or note is built from (never the mark). */
      const plainOf = (text) => text.replaceAll(MARK, '')
      const isSingle = (question) => question.multi_select !== true
      /** The card a bare question is read in: no source, so kindOf can name an approval from its options, never a review. */
      const NO_CARD = Object.freeze({})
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
       * text. Of all readings the one with the fewest free items wins, so a text that pickChoice built always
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
      /** Whether option `index` of `question` needs text beside it (core's needsNote: a rejection such as Send back). */
      const needsNote = (question, index) => question.options?.[index]?.[ASKS_UI.needsNoteFlag] === true
      /**
       * Whether option `index` rejects under the mark rule: it needs a note and does not approve. An approving option is
       * always an accepting choice, also when its asker gave it needsNote (the note is then still required, decisionHeldOf):
       * so text alone never stands for it, and its selection lives and goes with the mark.
       */
      const rejects = (question, index) => needsNote(question, index) && question.options[index][ASKS_UI.approveFlag] !== true
      /**
       * The option a single-choice send WITHOUT the mark answers with (the owner, 2026-12-15, second ruling: any send
       * lacking the mark is a rejection), as an index, or -1: on a question that requires a choice, its one option that
       * rejects (rejects: a review's Send back, an approval's rejecting option as core reads it, never its approving one). Elsewhere, or with several
       * such options, text alone is held back for a choice (heldOf). Read only by the mark rule (MARK_PICK, an approval's or a
       * review's); within it, general flags only.
       */
      function rejectionOf(question) {
        if (!isSingle(question) || question[ASKS_UI.choiceRequiredFlag] !== true) return -1
        const rejecting = (question.options ?? []).flatMap((_, index) => (rejects(question, index) ? [index] : []))
        return rejecting.length === 1 ? rejecting[0] : -1
      }
      /**
       * A single-choice answer (the owner, 2026-12-15, review-card-reply v2 and its second ruling): clicking an option only
       * selects it, and the composer text is the note. The mark (ASKS_UI.choiceMark) stands for accepting: a pick (`chosen`)
       * of an option that does not reject (rejects) holds while DSH's composer holds the mark it put there; a pick of one
       * that rejects puts none and holds while there is none (a mark back there is an accepting pick's: then neither
       * holds). With no pick holding, text without the mark is the question's rejection (rejectionOf). `typed`, the text
       * without the mark, is the note whatever it says (a typed label is a note too: typing never picks an option). `clicked`: the
       * option comes from the pick, not from the text (wireAnswerOf's evidence for core). `accepted`: whether an accepting
       * pick holds (a review's: while the draft has the mark; an approval's is stricter, APPROVAL_PICK). The mark
       * rules' reading; any other single-choice text is read by singleOf.
       */
      function singleSelectionOf(question, text, typed, chosen, accepted = text.includes(MARK)) {
        const picks = chosen?.picks
        const marked = text.includes(MARK)
        const pick = isPickList(picks) && picks.length === 1 && picks[0] < (question.options ?? []).length ? picks[0] : -1
        const held = pick >= 0 && (rejects(question, pick) ? !marked : accepted)
        const at = held ? pick : !marked && typed ? rejectionOf(question) : -1
        return { picks: at >= 0 ? [at] : [], rest: typed ? [typed] : [], clicked: held }
      }
      /**
       * A single-choice text on a card whose pick is written as its label (LABEL_PICK): the one option the trimmed
       * text IS, else free text (none, or several equal once trimmed), so a label the owner edited is custom, never a
       * silent selection. A stray selection mark selects nothing here: the text is read without it.
       */
      function singleOf(options, typed) {
        const matches = options.flatMap((option, index) => (textOf(option) === typed ? [index] : []))
        return matches.length === 1 ? { picks: matches, rest: [] } : { picks: [], rest: [typed] }
      }
      /**
       * Whether `chosen` (pickChoice's, or none) is a pick of `question` that wrote the composer's trimmed text `typed` (N-M2;
       * a single-choice one only where its pick writes its label, LABEL_PICK): picks may come back from storage or
       * outlive a change of the question's options, so only distinct option indexes of this question (one for a single-choice
       * one) that spell exactly that text, the way pickChoice wrote it, count as the options clicked; anything else is read as
       * the text alone.
       */
      function isChoiceOf(question, chosen, typed) {
        const options = question.options ?? []
        const picks = chosen?.picks
        if (chosen?.text !== typed || !isPickList(picks) || (isSingle(question) && picks.length !== 1)) return false
        return picks.every((at) => at < options.length) && picks.map((at) => textOf(options[at])).join(SEPARATOR) === typed
      }
      /**
       * Whether `chosen` (pickChoice's) still describes the composer `text`: a single-choice pick while the text holds its
       * mark (the owner: 「只要这个字符在就生效」; deleting the mark clears the selection), a multi-choice pick while the draft
       * was not changed since it wrote its labels.
       */
      const holdsChoice = (chosen, text) => Boolean(chosen) && (text.includes(MARK) || chosen.text === trimmed(plainOf(text)))
      /**
       * The base's pick rule (AskCard's), every card kind's unless it overrides `rule`: a pick writes into DSH's composer as
       * text the owner can edit and the answer is read from that text (the owner, 2026-12-15, a ruling correcting the reading
       * that put the mark on every question). It never puts the selection mark there, and a send without a pick is never read
       * as a rejection. A single-choice pick writes its option's label; a multi-choice pick toggles its option and writes the
       * labels (v2 ④). Only an approval and a review override it, for a single-choice question (markRuleOf). The kind
       * decides, never choiceRequired or needsNote: a plain question may carry those flags and still writes text.
       */
      const LABEL_PICK = Object.freeze({
        /**
         * What the composer `text` answers `question` with: `picks` (option indexes) and `rest` (free-text items).
         * `chosen` is the pick that wrote the draft (`{text, picks}`, pickChoice): while the draft is still exactly its
         * text, the options clicked are the answer, whatever else that text could read as (two selections, or two labels
         * equal once trimmed, can write the same text; review 2026-12-12). Text the owner typed or edited is read on its
         * own: a single-choice text is the one option it still IS, else custom (singleOf); a multi-choice text that could
         * name different options is free text, so an ambiguous text never picks one, and never approves.
         */
        selectionOf(question, text, chosen) {
          const typed = trimmed(plainOf(text))
          if (isChoiceOf(question, chosen, typed)) return { picks: chosen.picks, rest: [] }
          if (isSingle(question)) return singleOf(question.options ?? [], typed)
          const reading = listOf(question.options ?? [], typed)
          return reading.ambiguous ? { picks: [], rest: [typed] } : reading
        },
        /** The pick of option `index`: `{text, picks}`, the labels it writes as the new text and the options it holds, in option order. */
        pick(question, text, index, chosen) {
          const options = question.options ?? []
          const held = LABEL_PICK.selectionOf(question, text, chosen).picks
          const picks = isSingle(question) ? [index] : options.map((_, at) => at).filter((at) => (at === index) !== held.includes(at))
          return Object.freeze({ text: picks.map((at) => textOf(options[at])).join(SEPARATOR), picks: Object.freeze(picks) })
        },
        /** A pick drops the text's free items: a multi-select text's, or a single-select text that is not exactly one option's label. */
        clearsTyping: (question, text, chosen) => LABEL_PICK.selectionOf(question, text, chosen).rest.some(Boolean),
        /** A pick lapses once the draft no longer spells its label text (edited text is read on its own). */
        lapsed: (chosen, text) => Boolean(chosen) && !holdsChoice(chosen, text),
        /** A returned answer's draft, `{text, picks}`: its label text, editable, or its typed note; the picks only without a note. */
        returned: (question, indexes, selected, custom) => ({ text: [...selected.map(trimmed), ...(custom ? [custom] : [])].join(SEPARATOR), picks: custom ? null : indexes }),
      })
      /**
       * The mark pick rule (the owner, 2026-12-15, review-card-reply v2 and its second ruling, correcting an earlier reading):
       * only a review and, more strictly, an approval (APPROVAL_PICK) decide accepting versus rejecting by the selection mark,
       * and only for a single-choice question. Clicking an option only selects it and the composer text is the note. Only
       * ApprovalCard and ReviewCard reach these rules (markRuleOf). The same methods as LABEL_PICK.
       */
      const MARK_PICK = Object.freeze({
        selectionOf: (question, text, chosen) => singleSelectionOf(question, text, trimmed(plainOf(text)), chosen),
        /**
         * Selects option `index` and leaves the typed text as it is (nothing is sent and nothing typed is changed by a click):
         * `{text: null, picks, mark, unmark?}`. An accepting option (not rejects) has `mark`, the selection mark to
         * insert when the draft does not hold one yet (else '': a different option keeps the one mark); a rejecting
         * one inserts none and has `unmark: true` (only then) when the draft holds one, to take out (the
         * owner's second ruling: rejecting never enables DSH's Send by itself).
         */
        pick(question, text, index) {
          const marked = text.includes(MARK)
          const rejecting = rejects(question, index)
          return Object.freeze({ text: null, picks: Object.freeze([index]), mark: rejecting || marked ? '' : MARK, ...(rejecting && marked ? { unmark: true } : {}) })
        },
        /** A pick never changes the text, so it clears nothing. */
        clearsTyping: () => false,
        /**
         * A pick is kept, beside its draft across a card switch too (rebind): reading decides whether it holds
         * (singleSelectionOf: an accepting pick with its mark, so an undo that brings a deleted mark back brings the
         * selection back; a rejecting pick without one).
         */
        lapsed: () => false,
        /**
         * A returned answer with an option is that option with its note as the text, written as a pick of it writes it: an
         * accepting one held by the selection mark, a rejecting one (rejects) by having none. The mark goes after the text,
         * where a pick puts it when DSH takes no insertion (insertMark). Without an option, as LABEL_PICK.
         */
        returned: (question, indexes, selected, custom) => (indexes.length > 0
          ? { text: (custom ?? '') + (rejects(question, indexes[0]) ? '' : MARK), picks: indexes }
          : LABEL_PICK.returned(question, indexes, selected, custom)),
      })
      /** Whether the composer `text` holds exactly one mark, in first place: where an approval's Allow puts it. */
      const leadsWithMark = (text) => text.startsWith(MARK) && marksIn(text) === 1
      /** Text with at least one character that shows; anything less is no reason and no note on an approval. */
      const SHOWS = /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u
      /**
       * An approval's rule (the owner, 2026-12-23): the mark only lets DSH send a bare Allow, it never proves one. Allow holds
       * while two things are true: its pick is `fresh`, i.e. a click on this card since it came to the front (never stored,
       * never brought back with a draft), and the draft still has the one mark that click put first. Once the mark goes,
       * moves or doubles the pick lapses for good, so an undo, a paste or a restored draft approves nothing. A mark without
       * such a pick reads as no choice, never as the rejection: a lost Allow must not go out as one. `write`: the draft the
       * pick leaves in the composer, a whole-draft write, so the mark's place does not depend on the caret.
       */
      const APPROVAL_PICK = Object.freeze({
        ...MARK_PICK,
        selectionOf: (question, text, chosen) => singleSelectionOf(question, text, SHOWS.test(plainOf(text)) ? trimmed(plainOf(text)) : '', chosen,
          chosen?.fresh === true && leadsWithMark(text)),
        pick: (question, text, index) => Object.freeze({ text: null, picks: Object.freeze([index]),
          ...(rejects(question, index) ? { write: markFree } : { write: markFirst, fresh: true }) }),
        lapsed: (chosen, text, question) => Boolean(chosen) && (chosen.fresh === true ? !leadsWithMark(text) : !rejects(question, chosen.picks[0])),
      })
      /** A mark rule for a single-choice question, else the base's (a multi-choice pick writes labels). */
      const markRuleOf = (question, rule) => (isSingle(question) ? rule : LABEL_PICK)
      /**
       * What of `question` an answer is built against (R3-M1), as one comparable value: its id, single or multi
       * choice, the request its approve option authorises, whether it requires a choice, and
       * each option's label, approve mark and needsNote mark. Display-only fields (the question's text, header and detail, option descriptions) are not:
       * a refresh of those leaves an answer captured before it valid.
       */
      const answerShapeOf = (question) => JSON.stringify([
        question.id, question.multi_select === true, question[ASKS_UI.requestField] ?? null,
        question[ASKS_UI.choiceRequiredFlag] === true,
        (question.options ?? []).map((option) => [option.label, option[ASKS_UI.approveFlag] === true, option[ASKS_UI.needsNoteFlag] === true]),
      ])
      /** An entry's answer shape: its question's; an approval's choice also ends with its card's version and with its request (`unavailable`). */
      const shapeOf = ({ card, question }) => (card.approval === undefined ? answerShapeOf(question)
        : JSON.stringify([answerShapeOf(question), card.version, card.approval.unavailable ?? null]))
      /**
       * Whether entry `now` (or undefined: gone) still takes an answer built against entry `then` (R3-M1): still
       * answerable, the same card in the same conversation, its answer shape (shapeOf) unchanged.
       */
      const answersAlike = (then, now) => now?.answerable === true && now.card.cardId === then.card.cardId
        && now.card.sessionId === then.card.sessionId && now.card.version === then.card.version
        && shapeOf(now) === shapeOf(then)
      /** A skip on the wire: no selection, no text. */
      const skipAnswerOf = (question) => ({ id: question.id, selected: [] })
      // getRandomValues also works on HTTP LAN origins where randomUUID is unavailable.
      const submissionId = () => globalThis.crypto.getRandomValues(new Uint32Array(ASKS_UI.submissionWords)).join('-')
      /**
       * The one POST body for one answered question (the owner, 2026-12-11: at once, one card, one answer), with the
       * composer's serialized `attachments` when it carried any (the field is left out otherwise). DSH keeps an upload
       * with the conversation it was made in, so the body names that one (`composerSessionId`) when it is not the card's own.
       */
      const answerBodyOf = (entry, answer, attachments = [], composerSessionId = entry.card.sessionId) => ({
        sessionId: entry.card.sessionId, deckId: entry.deckId, submissionId: submissionId(),
        [ASKS_UI.cardsField]: [{ cardId: entry.card.cardId, version: entry.card.version, answers: [answer] }],
        ...(attachments.length > 0 ? { [ASKS_UI.attachmentsField]: attachments } : {}),
        ...(attachments.length > 0 && composerSessionId !== entry.card.sessionId ? { [ASKS_UI.uploadSessionField]: composerSessionId } : {}),
      })

      /**
       * Why this question's last answer came back (item D, 2026-12-11): the reason the provider gave when it
       * refused it (core keeps it on the given-back answer), or undefined. Data from the refusal, not a guess.
       */
      const refusalOf = (entry) => entry.card?.returnedAnswers?.find((item) => item.id === entry.question?.id)?.[ASKS_UI.refusedReason]
      const HELD = ASKS_UI.held
      /** The hold of a send that names none of `question`'s options: the card lists them. */
      const choiceHeldOf = (question) => Object.freeze({ reason: HELD.choice, labels: (question.options ?? []).map((option) => option.label) })
      /**
       * One question of a deck card, read by the rules of its card's kind (kindOf). Abstract: cardOf constructs a kind, and
       * every kind extends this class directly. `rule` is how a pick reaches DSH's composer and how its text is read back:
       * the base's is LABEL_PICK, which never inserts the selection mark and never reads a send without a pick as a
       * rejection. An approval and a review override `rule` (markRuleOf); a question and a notice keep the base's.
       */
      class AskCard {
        constructor(question) {
          if (new.target === AskCard) throw new TypeError(MODEL_ERRORS.abstractCard)
          this.question = question
        }
        get rule() { return LABEL_PICK }
        /** What the composer `text` answers the question with (`chosen`: pickChoice's, or none): `{picks, rest}`. */
        selectionOf(text, chosen) { return this.rule.selectionOf(this.question, text, chosen) }
        /**
         * Which options show as picked for the composer `text` (v2 ④): an option is picked only while the text still IS
         * that option (single) or lists it (multi). An edited "Approve, but …" is free text, never an approval by accident.
         */
        pickedOf(text, chosen) {
          const { picks } = this.selectionOf(text, chosen)
          return (this.question.options ?? []).map((_, index) => picks.includes(index))
        }
        /** The pick of option `index` over the composer `text`: `{text, picks, mark?, unmark?}` (the rule's pick). */
        pick(text, index, chosen) { return this.rule.pick(this.question, text, index, chosen) }
        /**
         * Whether picking an option would clear text the user typed in DSH's composer (the owner, 2026-12-11: the first
         * click only shows a fading tooltip, a second click on the same option while it shows overwrites; "丢字二次确认").
         */
        clearsTyping(text, chosen) { return this.rule.clearsTyping(this.question, text, chosen) }
        /** Whether the deck forgets `chosen` for good once the composer shows `text`. */
        lapsed(chosen, text) { return this.rule.lapsed(chosen, text, this.question) }
        /**
         * The wire answer (core's `{id, selected, custom?}`) of the composer `text` sent for the question (`chosen`: as
         * selectionOf): the options it picks become `selected` with each label exactly as core gave it, so an approving
         * option still approves; the text is `custom`, which never approves by itself. A single-choice approval or review
         * answer is the selected option plus the text as its note (one answer, the owner 2026-12-15); any other
          * single-choice text is the one option it still IS, else custom (singleOf); a multi-select text lists its labels,
         * its free items joined as one custom text. Repeated free items stay: a duplicated paragraph is still the
         * owner's words and must reach the structured answer unchanged. Built from the text without the selection mark
         * (every rule reads plainOf), so the mark never reaches an answer. An approving option says `clicked` when the
         * owner's click selected it: core takes no approval without it (constants.js QUESTION_CARD.clickedFlag).
         */
        wireAnswerOf(text, chosen) {
          const options = this.question.options ?? []
          const { picks, rest, clicked } = this.selectionOf(text, chosen)
          const selected = [...new Set(picks)].map((index) => options[index].label)
          const custom = rest.filter(Boolean).join(SEPARATOR)
          const approving = clicked === true && picks.some((index) => options[index][ASKS_UI.approveFlag] === true)
          return { id: this.question.id, selected, ...(custom ? { custom } : {}), ...(approving ? { [ASKS_UI.clickedFlag]: true } : {}) }
        }
        /**
         * Why a send of the composer `text` as the question's answer is held back, or null when it may go (the deck posts
         * nothing then and keeps the draft; the card shows the reason): `{reason: HELD.blank}` with no option and no text, or
         * HELD.choice where the selection mark is left without its pick (follow): it alone keeps DSH's Send lit, so the card says why.
         * Every kind's holds. The choice and note holds are an approval's and a review's only (decisionHeldOf; the owner's
         * ruling): on a question card, choiceRequired text with no option goes as selected [] plus that text, and a
         * needsNote option goes without text.
         */
        heldOf(text, chosen) {
          const { picks, rest } = this.selectionOf(text, chosen)
          if (picks.length > 0 || rest.some(Boolean)) return null
          return text.includes(MARK) && (this.question.options ?? []).length > 0 ? choiceHeldOf(this.question) : Object.freeze({ reason: HELD.blank })
        }
        /**
         * A returned reply as a draft, or null. A returned reply is a draft, not permission to resubmit: only choices that
         * still belong to this question are recovered, and custom text is never reinterpreted as approval. The draft is
         * read back the way a send of this card is (wireAnswerOf) and kept only when it answers the same. An option is found
         * again by its label alone, and the card may ask about another request by now, so one that approves is never
         * recovered: the owner clicks it again. Where a choice is not recovered, an approval's or a review's text comes back
         * with the selection mark and no pick, which reads as no choice; without the mark it would read as the rejection.
         */
        returnedDraft({ selected, custom }) {
          const options = this.question.options ?? []
          const indexes = selected.map((label) => options.findIndex((option) => option.label === label))
          const unpicked = custom && this.rule !== LABEL_PICK ? draftOf({ text: custom + MARK }) : null
          if (indexes.some((index) => index < 0 || options[index][ASKS_UI.approveFlag] === true)) return unpicked
          const { text, picks } = this.rule.returned(this.question, indexes, selected, custom)
          if (!text) return null
          const recovered = this.wireAnswerOf(text, { text, picks })
          return keyOf(recovered.selected, recovered.custom) === keyOf(selected, custom) ? draftOf({ text, picks }) : unpicked
        }
      }
      /**
       * An approval's or a review's holds beyond the base's (AskCard heldOf, which ran first and let the send go):
       * `{reason: HELD.choice, labels}` text with no option on a question that requires a choice; `{reason: HELD.note,
       * label}` a selected option that needs text, without any. The same general rules core enforces (question-shape.js
       * takesAnswer); only these two kinds keep them (the owner's ruling), so a question card is never held for them.
       */
      function decisionHeldOf(card, text, chosen) {
        const options = card.question.options ?? []
        const { picks, rest } = card.selectionOf(text, chosen)
        if (rest.some(Boolean)) {
          return picks.length === 0 && card.question[ASKS_UI.choiceRequiredFlag] === true ? choiceHeldOf(card.question) : null
        }
        const needing = picks.map((index) => options[index]).find((option) => option[ASKS_UI.needsNoteFlag] === true)
        return needing ? Object.freeze({ reason: HELD.note, label: needing.label }) : null
      }
      class QuestionCard extends AskCard {}
      class NoticeCard extends AskCard {}
      class ApprovalCard extends AskCard {
        get rule() { return markRuleOf(this.question, APPROVAL_PICK) }
        heldOf(text, chosen) { return super.heldOf(text, chosen) ?? decisionHeldOf(this, text, chosen) }
      }
      class ReviewCard extends AskCard {
        get rule() { return markRuleOf(this.question, MARK_PICK) }
        heldOf(text, chosen) { return super.heldOf(text, chosen) ?? decisionHeldOf(this, text, chosen) }
      }
      const MODEL_ERRORS = Object.freeze({ abstractCard: 'AskCard is abstract: cardOf constructs a card kind' })
      const CARD_CLASSES = Object.freeze({ [K.ask]: QuestionCard, [K.notice]: NoticeCard, [K.approval]: ApprovalCard, [K.review]: ReviewCard })
      /**
       * `question` read on a card of `kind` (the entry's, kindOf). Without `kind` the question alone decides (NO_CARD: an
       * approval from its options, never a review). A kind with no class of its own reads as a question, the base's rule,
       * as any kind but an approval or a review always has.
       */
      const cardOf = (question, kind = kindOf(NO_CARD, question)) => new (CARD_CLASSES[kind] ?? QuestionCard)(question)
      // The deck's and the card's entry points keep their signatures; each reads the question as its card's kind (cardOf).
      const pickedOf = (question, text, chosen, kind) => cardOf(question, kind).pickedOf(text, chosen)
      const pickChoice = (question, text, index, chosen, kind) => cardOf(question, kind).pick(text, index, chosen)
      const clearsTyping = (question, text, chosen, kind) => cardOf(question, kind).clearsTyping(text, chosen)
      const wireAnswerOf = (question, text, chosen, kind) => cardOf(question, kind).wireAnswerOf(text, chosen)
      const heldOf = (question, text, chosen, kind) => cardOf(question, kind).heldOf(text, chosen)
      const returnedDraft = (question, answer, kind) => cardOf(question, kind).returnedDraft(answer)
      /** A pick whose question is gone (`question` undefined) lapses by the base's rule. */
      const lapsedChoice = (question, chosen, text, kind) => (question ? cardOf(question, kind).lapsed(chosen, text) : LABEL_PICK.lapsed(chosen, text))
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

      const PV = ASKS_UI.approval.preview
      const isMasked = (part) => part.mark === ASKS_UI.approval.masked
      /** An argument's parts as single code points; a masked credential counts as one. */
      const unitsOf = (parts) => parts.flatMap((part) => (isMasked(part) ? [part] : [...part.text].map((text) => ({ ...part, text }))))
      /** Units back to parts: neighbours with one mark are one text again. */
      function joined(units) {
        const parts = []
        for (const unit of units) {
          const last = parts.at(-1)
          if (last && !isMasked(unit) && last.mark === unit.mark) last.text += unit.text
          else parts.push({ ...unit })
        }
        return parts
      }
      /**
       * What of an argument the card shows before the owner expands it: `{head, tail, shown, total, unit}` (parts on each side
       * of the gap, how much of how much), or null when it is shown whole. Lines first; a few very long ones by characters.
       */
      function previewOf(parts) {
        const units = unitsOf(parts)
        const breaks = units.flatMap((unit, index) => (unit.text === '\n' ? [index] : []))
        const lines = breaks.length + 1
        const cut = (head, tail, shown, total, unit) => Object.freeze({ head: joined(units.slice(0, head)), tail: joined(units.slice(tail)), shown, total, unit })
        if (lines > PV.lines) {
          const [head, tail] = [breaks[PV.headLines - 1], breaks.at(-1) + 1]
          // As shown: the first lines with the line feed between them, the one before the last line, and that line.
          if (head + 1 + units.length - tail <= PV.chars) return cut(head, tail, PV.lines, lines, PV.unit.lines)
        } else if (units.length <= PV.chars) return null
        return cut(PV.headChars, units.length - PV.tailChars, PV.chars, units.length, PV.unit.chars)
      }
      const isCut = ({ assessment }) => assessment.fields.some(({ parts }) => previewOf(parts) !== null)
      /**
       * Why Allow cannot be chosen on approval card `entry` now, or null: its request is over (`ended`), its call cannot be shown
       * well enough (the assessment's `blocked`), or it is long and not ticked as reviewed (`reviewed`: the store's).
       */
      function allowHeldOf({ key, card: { approval } }, reviewed) {
        const H = ASKS_UI.approval.held
        if (approval.unavailable !== undefined) return H.ended
        return approval.assessment.blocked ?? (isCut(approval) && reviewed !== key ? H.review : null)
      }
      /** heldOf for the send itself: nothing goes to a request that is over, and no Allow the card would not offer now. */
      function sendHeldOf(entry, text, chosen, reviewed) {
        const held = heldOf(entry.question, text, chosen, entry.kind)
        if (held !== null || entry.card.approval === undefined) return held
        const blocked = allowHeldOf(entry, reviewed)
        const allows = wireAnswerOf(entry.question, text, chosen, entry.kind)[ASKS_UI.clickedFlag] === true
        return blocked === ASKS_UI.approval.held.ended || (allows && blocked !== null) ? choiceHeldOf(entry.question) : null
      }
      /** Whether a send of `text` now would reject `entry`'s request (its Send button then says so). */
      const rejectsNow = (entry, text, chosen, reviewed) => entry.card.approval !== undefined && sendHeldOf(entry, text, chosen, reviewed) === null
        && wireAnswerOf(entry.question, text, chosen, entry.kind)[ASKS_UI.clickedFlag] !== true

      // Characters that show nothing, or change how others show. A line feed, a tab and the ordinary space read as they are.
      const UNSEEN = /(?![ \n\t])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/gu
      // An emoji as written: the joiners and variation selectors inside one draw it and hide nothing.
      const EMOJI = /\p{RGI_Emoji}/gv
      const WORD = /[\p{L}\p{M}\p{N}_]+/gu
      const LATIN = /\p{Script=Latin}/u
      const LOOKALIKE = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/gu
      // A word of nothing but Cyrillic or Greek letters drawn as Latin ones.
      const DISGUISED = /^(?=.*\p{L})[аеорсухіјѕһӏԁԛԝАВЕКМНОРСТУХІЈЅαικνορυΑΒΕΖΗΙΚΜΝΟΡΤΥΧ\p{N}_]+$/u
      // After a scheme (and a user name), or where a part starts behind a masked one.
      const HOST = /(?:[a-z]:\/\/(?:[^\s/@]*@)?|^@)([^\s/@:?#'"\\]*[^\x00-\x7F][^\s/@:?#'"\\]*)/giu
      const codePoint = (char) => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')
      function asciiHost(host) {
        try { return new URL('http://' + host).hostname } catch { return undefined }
      }
      /**
       * Untrusted `text` as pieces `{text}` and `{code}`: a character that hides or reorders is replaced by its code point
       * (in `prose` not inside an emoji); a look-alike letter in a Latin word, or (not in `prose`, where it is an ordinary word) in one that only looks Latin, is followed by its own, and a host name with such letters by its ASCII form.
       */
      function piecesOf(text, prose = false) {
        const notes = [...(prose ? text.replace(EMOJI, (emoji) => ' '.repeat(emoji.length)) : text).matchAll(UNSEEN)].map((match) => ({ start: match.index, end: match.index + match[0].length, code: codePoint(match[0]) }))
        const after = (end, code) => notes.push({ start: end, end, code })
        for (const word of text.matchAll(WORD)) {
          if (LATIN.test(word[0]) || (!prose && DISGUISED.test(word[0]))) for (const match of word[0].matchAll(LOOKALIKE)) after(word.index + match.index + match[0].length, codePoint(match[0]))
        }
        for (const match of text.matchAll(HOST)) {
          const ascii = asciiHost(match[1])
          if (ascii !== undefined) after(match.index + match[0].length, ascii)
        }
        const pieces = []
        let at = 0
        for (const { start, end, code } of notes.sort((a, b) => a.start - b.start || a.end - b.end)) {
          if (start > at) pieces.push({ text: text.slice(at, start) })
          pieces.push({ code })
          at = Math.max(at, end)
        }
        if (at < text.length) pieces.push({ text: text.slice(at) })
        return pieces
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
      /** Occurrences of the selection mark in `text`. */
      const marksIn = (text) => text.split(MARK).length - 1
      /**
       * `draft` (draftOf) without the selection mark, its chips moved back by the marks removed before them: what a chat
       * send may carry when a mark was left in a draft no card holds (the mark never reaches a message).
       */
      const markFree = (draft) => (draft.text.includes(MARK) ? draftOf({
        ...draft, text: plainOf(draft.text),
        references: draft.references.map((reference) => Object.freeze({ ...reference, offset: reference.offset - marksIn(draft.text.slice(0, reference.offset)) })),
      }) : draft)
      /** `draft` with the one mark in first place (APPROVAL_PICK). A command chip only stands first, so it becomes its text. */
      const markFirst = (draft) => {
        const free = markFree(draft)
        return draftOf({ ...free, text: MARK + free.text, command: null,
          references: free.references.map((reference) => Object.freeze({ ...reference, offset: reference.offset + MARK.length })) })
      }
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
      const HOME = ASKS_UI.home
      const NO_BINDING = Object.freeze({ draftKey: HOME, drafts: Object.freeze({}), home: null, chosen: null, shapes: Object.freeze({}) })
      /**
       * The draft binding of conversation `scope` (M2): kept per conversation in localStorage, the scope DSH keeps
       * that conversation's composer draft in (dsh-client-ui-conversation stores.ts), so the binding and the draft
       * it describes survive and go together: a new tab, or a reload, finds the composer's draft bound as it was.
       */
      function readBinding(scope) {
        const stored = readJson(S.draftsOf(scope), null, draftArea)
        if (!isRecord(stored)) return NO_BINDING
        const drafts = isRecord(stored.drafts) ? Object.entries(stored.drafts).map(([key, value]) => [key, storedDraftOf(value)]).filter(([, draft]) => draft) : []
        // Legacy null meant ordinary chat. Only a new binding can be between a taken answer and its next slot.
        const draftKey = typeof stored.draftKey === 'string' || (stored.draftKey === null && 'home' in stored) ? stored.draftKey : HOME
        return Object.freeze({ draftKey, drafts: Object.freeze(Object.fromEntries(drafts)), home: storedDraftOf(stored.home) ?? null, chosen: storedChosenOf(draftKey, stored.chosen),
          shapes: Object.freeze(isRecord(stored.shapes) ? { ...stored.shapes } : {}) })
      }
      /**
       * The active slot's pick as stored with its binding (`{text, picks}`, its key the binding's draftKey), or null. DSH
       * restores the active slot's draft on a reload, mark included; this restores the pick beside it, so a restored
       * mark still means its option is selected (the owner: 「只要这个字符在就生效」). Read back only as a pick list:
       * whether it still describes the restored draft is judged where it is used (holdsChoice, isChoiceOf).
       */
      const storedChosenOf = (key, value) => (typeof key === 'string' && isRecord(value) && isPickList(value.picks) && (value.text === null || typeof value.text === 'string')
        ? Object.freeze({ key, text: value.text, picks: Object.freeze([...value.picks]) }) : null)
      // Like DSH's own stored draft, never persist browser object ids.
      const persistent = ({ attachmentIds, ...kept }) => kept
      function writeBinding(scope, { draftKey, drafts, home, chosen = null, shapes }) {
        const stored = Object.entries(drafts).map(([key, draft]) => [key, persistent(draft)])
        // Only the active slot's pick is kept, never an approval's Allow (`fresh`: it counts only where it was clicked; an inactive slot keeps its own with its draft, rebind).
        const active = chosen?.key === draftKey && !chosen.fresh ? { chosen: { text: chosen.text, picks: chosen.picks } } : {}
        // With each pick, the shape of the question it was made on: options changed while the page was away drop it too (follow).
        const picked = Object.entries(shapes).filter(([key]) => drafts[key]?.picks || (active.chosen && key === draftKey))
        const pickedOn = picked.length ? { shapes: Object.fromEntries(picked) } : {}
        write(S.draftsOf(scope), draftKey === HOME && !stored.length && !active.chosen ? null
          : JSON.stringify({ draftKey, drafts: Object.fromEntries(stored), home: home && persistent(home), ...active, ...pickedOn }), draftArea)
      }

      const isId = (value) => typeof value === 'string' && value !== ''
      /** Whether an answer body carries the owner's click on Allow. It lives in this page only: a reload must never post it again. */
      const allowsIn = (body) => body?.cards?.some((card) => card.answers?.some((answer) => answer[ASKS_UI.clickedFlag] === true)) === true
      // One guarded send per tab. Keep the exact wire body (including serialized attachments)
      // until core confirms or refuses it. A close can outlive both its window and its POST.
      // Kept per conversation `scope` (the composer that sent it); its `sessionId` and `deckId` are the issuer round it was
      // built for (C03: main's or a task's), which a replay posts again unchanged.
      function readPending(scope) {
        const pending = readJson(S.pendingOf(scope), null)
        if (!isRecord(pending) || !isId(pending.sessionId) || !isId(pending.deckId)) return null
        const { sessionId, deckId, body, key, draft } = pending
        if (!body) return pending.close === true ? { sessionId, deckId, close: true } : null
        const card = body.cards?.[0]
        if (body.sessionId !== sessionId || body.deckId !== deckId || typeof body.submissionId !== 'string'
          || !card?.version || key !== keyOf(card.cardId, card.answers?.[0]?.id)) return null
        // A reload cannot restore browser-local attachment ids. The wire copies above are still valid for replay.
        const sent = draft?.sessionId === scope && typeof draft.draft === 'string' ? { ...draft, attachmentIds: [] } : null
        return { sessionId, deckId, body, key, draft: sent, close: pending.close === true }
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
       * draftKey identifies the active question, HOME (closed or a contributed row), or null after submission.
       * DSH owns that slot's current draft. Only inactive drafts live here, scoped to the same conversation.
       */
      function deckStore(scope = null) {
        // Main's conversation keeps the legacy tab keys (the existing contract); a Project conversation gets its own
        // scoped open/order/returned keys through setStorageScope, so the two never share expanded card or order.
        let keyScope = scope
        const keys = () => (keyScope === null ? S : Object.freeze({ open: S.openOf(keyScope), order: S.orderOf(keyScope), adopted: S.adoptedOf(keyScope), openValue: S.openValue }))
        let state = Object.freeze({
          open: readRaw(keys().open) === keys().openValue,
          // Kept with `open` so a reload expands the same card (expandedKeyOf); `follow` prunes gone keys.
          order: Object.freeze(strings(readJson(keys().order, []))),
          sending: Object.freeze([]),
          pending: null,
          finishing: false,
          // The issuer rounds core answered closed (C03: one per issuer) while a frame may still name them: only their own
          // cards lock, never another issuer's; dropped once no frame names them (the deck's follow).
          closedDecks: NO_LIST,
          pickWarning: null,
          chosen: null,
          // The approval card whose long content the owner ticked as reviewed, while it stays in front. Memory only.
          reviewed: null,
          // The answer being posted (one post at a time), {key, scope, sessionId, deckId}: its question, `scope` the
          // conversation whose composer sent it, which holds back every further send there until it settles (the deck's send
          // guard), and the issuer round it answers (C03: its card's, main's or a task's); else null.
          posting: null,
          refused: Object.freeze({}),
          arrived: 0,
          motion: null,
          // The viewing conversation whose composer the binding describes (null until a live frame scopes it: main's or a Project's).
          draftScope: null,
          // True after a live frame took this conversation's deck scope away and its HOME draft awaits restoreHome.
          scopeLost: false,
          ...NO_BINDING,
        })
        const listeners = new Set()
        let motionSeq = 0
        // A conversation's input may remount while its deck controller persists. Its HOME files still belong to it.
        const parked = new Map()
        function binding(scope, saved = readBinding(scope)) {
          const home = parked.get(scope) ?? saved.home
          parked.delete(scope)
          return { ...saved, home }
        }
        function set(patch) {
          const next = Object.freeze({ ...state, ...patch })
          const storeKeys = keys()
          if (next.open !== state.open) write(storeKeys.open, next.open ? storeKeys.openValue : null)
          if (next.order !== state.order) write(storeKeys.order, next.order.length ? JSON.stringify(next.order) : null)
          // A binding read for a new scope (`scope`) is stored already; a change within one is written to it.
          const rebound = next.draftKey !== state.draftKey || next.drafts !== state.drafts || next.chosen !== state.chosen
          if (rebound && next.draftScope !== null && next.draftScope === state.draftScope) writeBinding(next.draftScope, next)
          if (next.pending !== state.pending && next.draftScope === state.draftScope && next.draftScope !== null) {
            write(S.pendingOf(next.draftScope), next.pending && !allowsIn(next.pending.body) ? JSON.stringify(next.pending) : null)
          }
          state = next
          for (const listener of [...listeners]) listener()
        }
        return Object.freeze({
          get: () => state,
          subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
          set,
          /** A Project conversation moves to its own persisted view-state keys (its store lives for that conversation only). */
          setStorageScope(nextScope) {
            if (nextScope === keyScope) return
            keyScope = nextScope
            const storeKeys = keys()
            set({ open: readRaw(storeKeys.open) === storeKeys.openValue, order: Object.freeze(strings(readJson(storeKeys.order, []))) })
          },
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
              // A refused Allow is asked for again: what it was clicked for may have changed.
              ...(state.chosen?.fresh ? { chosen: null } : {}), reviewed: null,
              sending: Object.freeze(state.sending.filter((item) => item !== key)),
              order: Object.freeze(state.order.includes(key) ? [key, ...state.order.filter((item) => item !== key)] : state.order),
              refused: Object.freeze({ ...state.refused, [key]: refusal }),
            })
          },
          /**
           * Follows a live frame: the order keeps its places; sent keys, refusals and kept drafts of gone entries go. A pick is an
           * option's index, so it goes for good once its question's answer shape (`shapes`, as last followed) changes in place:
           * the index may name another option by now, even the approving one. The text stays.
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
            const shapes = Object.fromEntries(entries.filter((entry) => entry.answerable).map((entry) => [entry.key, shapeOf(entry)]))
            // A card gone for a frame, or a pick an earlier build stored without its shape, has none to match: that pick goes too.
            const reshaped = (key) => shapes[key] !== state.shapes[key]
            if (JSON.stringify(shapes) !== JSON.stringify(state.shapes)) patch.shapes = Object.freeze(shapes)
            if (reshaped(state.chosen?.key)) patch.chosen = null
            const unpicked = Object.entries(state.drafts).filter(([key, draft]) => draft.picks && reshaped(key)).map(([key, draft]) => [key, draftOf({ ...draft, picks: null })])
            const goneDrafts = Object.keys(state.drafts).filter((key) => !live.has(key))
            // Read before `set` replaces the state that still holds them.
            const goneIds = goneDrafts.flatMap((key) => state.drafts[key].attachmentIds)
            if (goneDrafts.length || unpicked.length) patch.drafts = Object.freeze(without({ ...state.drafts, ...Object.fromEntries(unpicked) }, goneDrafts))
            if (Object.keys(patch).length) set(patch)
            return goneIds
          },
          /**
            * The binding now describes the composer of viewing conversation `sessionId` (main's or a Project's): another conversation
           * reads its own stored binding (M2: one per composer, as DSH keeps one draft per conversation). Returns the
           * attachment ids of the drafts kept for the conversation left (the caller releases them: their cards are
           * no longer the deck's, and a reload would not keep them either).
           */
          scope(sessionId) {
            if (sessionId === state.draftScope) return NO_LIST
            const left = Object.values(state.drafts).flatMap((draft) => draft.attachmentIds)
            if (state.home?.attachmentIds.length) parked.set(state.draftScope, state.home)
            // The binding brings back its active slot's pick (readBinding), so a reload keeps the selection its mark shows.
            set({ draftScope: sessionId, ...binding(sessionId), pending: readPending(sessionId),
              closedDecks: NO_LIST, finishing: false, posting: null, refused: Object.freeze({}), sending: NO_LIST, scopeLost: false })
            return left
          },
          /**
           * A live frame no longer resolves this conversation's deck scope (main moved or Project binding gone):
           * release its kept drafts (the caller frees their attachments), park its HOME draft and drop the card
           * binding, so showing the conversation again restores its owner chat draft (M2). An in-flight post
           * keeps its own posting state to finish its cleanup.
           */
          loseScope() {
            const left = Object.values(state.drafts).flatMap((draft) => draft.attachmentIds)
            if (state.home?.attachmentIds.length && state.draftScope !== null) parked.set(state.draftScope, state.home)
            set({ draftScope: null, scopeLost: true, ...NO_BINDING, pending: null, closedDecks: NO_LIST, finishing: false,
              refused: Object.freeze({}), sending: NO_LIST, pickWarning: null })
            return left
          },
          /** A conversation that lost its deck scope can no longer display or answer its old card. */
          restoreHome(sessionId, current) {
            if (sessionId === state.draftScope) return null
            const saved = readBinding(sessionId)
            if (saved.draftKey === HOME || (saved.draftKey === null && !isEmptyDraft(current))) return null
            writeBinding(sessionId, NO_BINDING)
            return binding(sessionId, saved).home ?? EMPTY_DRAFT
          },
          /**
           * Move the editor to another slot. A departed card owns even its latest edits: never adopt them into chat.
           * `entryOf(key)`: the deck entry of slot `key` (its question and kind), or undefined. The pick of the slot left is
           * kept with its draft unless it lapsed (lapsedChoice, the one rule): an approval's or a review's single-choice pick
           * by its own identity, whether or not it carries the mark (a rejecting pick never does), so it comes back with its draft.
           */
          rebind(key, current, entryOf = () => undefined) {
            const from = state.draftKey
            // A null binding protects unsent changes, including across remounts. Do not consume
            // the target slot (or allow a send on its behalf) until the owner empties the input.
            if (from === key || (from === null && !isEmptyDraft(current))) return null
            const load = (key === HOME ? state.home : state.drafts[key]) ?? EMPTY_DRAFT
            const left = entryOf(from)
            const held = state.chosen?.key === from && !state.chosen.fresh && !lapsedChoice(left?.question, state.chosen, current.text, left?.kind) ? state.chosen.picks : null
            const keep = from === HOME || state.order.includes(from)
            // An approval's bare Allow leaves nothing behind; with a note, the mark stays so the note is not read as a rejection.
            const leaving = left?.card.approval && trimmed(plainOf(current.text)) === '' ? markFree(current) : current
            const kept = keep && !isEmptyDraft(leaving) ? draftOf({ ...leaving, picks: held }) : null
            const drafts = without(state.drafts, [key])
            if (from !== HOME && kept) drafts[from] = kept
            set({
              draftKey: key, drafts: Object.freeze(drafts), home: key === HOME ? null : from === HOME ? kept : state.home,
              chosen: load.picks === null ? null : Object.freeze({ key, text: trimmed(load.text), picks: load.picks }),
              pickWarning: null, reviewed: null,
            })
            return Object.freeze({ load, dropped: keep ? NO_LIST : current.attachmentIds })
          },
          unbind(sessionId, key) {
            if (sessionId === state.draftScope) {
              if (state.draftKey === key) set({ draftKey: null, chosen: null })
            } else {
              const saved = readBinding(sessionId)
              if (saved.draftKey === key) writeBinding(sessionId, { ...saved, draftKey: null })
            }
          },
          /**
           * Answers core gave back (its provider refused them, or DSH did not deliver them) show their card
           * again, each return once (its returnedAt); the card then shows why (refusalOf).
           */
          adopt(entries) {
            const adopted = new Set(readJson(keys().adopted, []).filter?.((key) => typeof key === 'string') ?? [])
            const current = entries.filter((entry) => entry.answerable).flatMap((entry) => (entry.card.returnedAnswers ?? [])
              .filter((item) => item.id === entry.question.id)
              .map((item) => ({ entry, item, key: keyOf(entry.card.sessionId, entry.key, item.returnedAt) })))
            const fresh = current.filter(({ key }) => !adopted.has(key))
            write(keys().adopted, current.length ? JSON.stringify(current.map(({ key }) => key)) : null)
            if (fresh.length === 0) return
            const drafts = { ...state.drafts }
            for (const { entry, item } of fresh) {
              if (drafts[entry.key] || (state.draftKey === entry.key && !state.posting && !state.pending?.body)) continue
              const draft = returnedDraft(entry.question, item, entry.kind)
              if (draft) drafts[entry.key] = draft
            }
            set({ drafts: Object.freeze(drafts), sending: Object.freeze(state.sending.filter((key) => !fresh.some(({ entry }) => entry.key === key))) })
          },
        })
      }

      return {
        entriesOf, viewerOf, viewerScopeOf, roundsOf, roundIdOf, queuedOf, pickedOf, pickChoice, holdsChoice, lapsedChoice, clearsTyping, wireAnswerOf, skipAnswerOf, answerBodyOf, answersAlike, refusalOf, heldOf, sendHeldOf, allowHeldOf, rejectsNow, previewOf, piecesOf, plainOf, visibleOrderOf, expandedKeyOf,
        reconcileOrder, rotated, stackGeometry, contextPieces, deckStore, draftOf, composerDraftOf, documentOf, markFree, EMPTY_DRAFT,
      }
    }
    return { part }
  },
})
