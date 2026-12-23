/**
 * The ask deck (design v9, approved by the owner 2026-12-10: "这个设计对了…开始开发吧"). Everything needed
 * to answer is on the card; the answer is typed in DSH's own composer (the owner, 2026-12-11: the card
 * area shows only the question, its options and Skip, never a second input).
 *
 * - Closed: one pile line in DSH's `conversation.input.dock` above the composer (`Pile`).
 * - Open: the same dock draws the answer window OVER the conversation area above the composer
 *   (v4 ②, v5 ①): a fixed height measured from the page, never from the card (v4 ④), capped at a reading
 *   height (LAYOUT.maxSheetPx), holding the folder stack only: no head row (the owner, 2026-12-13: a title line
 *   over the transcript is unreadable where it overlaps chat bubbles). DSH's composer stays visible
 *   and usable below it. A click outside the cards and DSH's composer closes it (the owner, 2026-12-11:
 *   no pager, no collapse button); a click on a card's tab brings that card to the front.
 * - One card, one answer, at once (the owner, 2026-12-11): while a card is expanded, a send from DSH's
 *   composer (Enter or its Send button, slash lines included) is intercepted (`useSendIntercept`) and
 *   posted to core's answer route as that question's answer; it never becomes a chat message. With
 *   no card expanded every send is DSH's own. The composer's images and files ride with the answer. On an approval or a
 *   review card a single-choice option click only selects it (the owner, 2026-12-15): nothing is sent, the typed text
 *   stays, and an invisible mark (ASKS_UI.choiceMark) in DSH's composer carries an accepting selection, so DSH's own Send
 *   button takes an answer that is only a choice; a rejecting option (needsNote) carries none, so it needs typed text, and
 *   a send without the mark is that rejection (the owner's second ruling, the same day). One send posts the option and
 *   the text as its note. On any other card (the owner's ruling of the same day, correcting the reading that marked every
 *   question) a single-choice click writes the option's label into DSH's composer as editable text, and a multi-choice
 *   click writes the option labels.
 * - One draft per card (the owner, 2026-12-12, M1): DSH's composer draft is bound to one card; expanding another
 *   keeps the composer's draft, text and attachments, under the card it was typed for and loads the new card's
 *   own (`useDraftBinding`). A send or a pick acts only when the composer is bound to the card it would answer,
 *   so card B never takes card A's draft.
 *
 * A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-deck.js',
  factory() {
    function part(kit) {
      const { React, h, ASKS_UI, LAYOUT, MOTION, COPY, DECK_CSS: C, DECK_ATTR: A, motion: M } = kit
      const { entriesOf, viewerOf, roundsOf, roundIdOf, queuedOf, pickChoice, lapsedChoice, composerDraftOf, documentOf, draftOf, markFree, plainOf, clearsTyping, wireAnswerOf, skipAnswerOf, answerBodyOf, answersAlike, sendHeldOf, rejectsNow, visibleOrderOf, expandedKeyOf, rotated, stackGeometry, BackLayer, FrontCard, ImageViewer, tabTitle } = kit
      const MARK = ASKS_UI.choiceMark
      const V = ASKS_UI.viewerScope
      const PHASE = ASKS_UI.inputPhase
      const DSH = ASKS_UI.composer
      const HISTORY = DSH.history

      const { seconds } = M
      const ICON = ASKS_UI.icon
      const HOOK = ASKS_UI.hook
      const EXIT = ASKS_UI.exit
      const SCROLL = '[' + ASKS_UI.scrollHook + ']'
      const CHEVRON = Object.freeze({ up: 'M4 10l4-4 4 4' })
      const Chevron = ({ way, size = ICON.size }) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true },
        h('path', { d: CHEVRON[way], fill: 'none', stroke: 'currentColor', strokeWidth: ICON.stroke, strokeLinecap: 'round', strokeLinejoin: 'round' }))
      const LIVE_LAYER = '.' + C.layer + ':not(.' + C.ghost + ')'
      const TAB = '.' + C.tab
      /**
       * What a click may land on without closing the open window (the owner, 2026-12-11: a click outside the tab
       * strip collapses it): a card (its tab or body; the layer's empty band takes no pointer, so a click there
       * lands on the stack, outside), the image viewer a card opened, DSH's composer, where the answer is typed
       * and sent, and every child of the sheet above the stack (the stream notice with its Reconnect button: a click
       * there acted and also closed the window, browser round 3).
       * The sheet's own box around the card stays outside.
       */
      const INSIDE = [DSH.overlay, '.' + C.layer, '[' + HOOK.viewer + ']', DSH.card, '.' + C.sheet + '>:not(.' + C.stack + ')'].join(',')
      const NO_ATTACHMENTS = Object.freeze([])
      const NO_FRAME = Object.freeze({ managerSessionId: null, cards: Object.freeze([]) })
      /** Whether a frame can serve this viewing conversation: live scope and, for main, its own deckId (Project decks need none). */
      const readyFor = (frame, viewer) => viewer.kind !== V.none && (viewer.kind !== V.all || Boolean(frame?.deckId))
      /**
       * DSH's composer draft as the deck snapshots it (N-H1, N-H2, N-M1), in useComposerState's own fields: its
       * conversation `sessionId`, its text `draft`, its `attachmentIds` (a copy: DSH replaces its list on each change)
       * and `draftRev`, DSH's revision, which moves with the content only (an attachment's change leaves it, so the ids
       * count apart). Runtime only.
       */
      const snapshotOf = ({ sessionId, draft, attachmentIds, draftRev }) => Object.freeze({ sessionId, draft, attachmentIds: Object.freeze([...attachmentIds]), draftRev })
      const sameIds = (left, right) => left.length === right.length && left.every((id, index) => id === right[index])
      /** Whether DSH's composer `now` (useComposerState, or undefined) still holds exactly the snapshot `draft`. */
      const holdsDraft = (now, draft) => now?.sessionId === draft.sessionId && now.draftRev === draft.draftRev && now.draft === draft.draft && sameIds(now.attachmentIds, draft.attachmentIds)
      /** Whether the last post (an answer or a round's close) failed: its request is kept for Retry, and nothing is in flight. */
      const failedOf = ({ pending, posting, finishing }) => Boolean(pending) && !posting && !finishing

      /**
       * The deck's shared frame stream and its per-conversation controllers. Each mounted dock names its
       * viewing conversation (sessionId); main's conversation and every Project conversation keep their own
       * controller/store/draft/pending/closed-round state, all following the one asks frame stream.
       */
      function createDeck({ ctx }) {
        const stream = kit.topicStream({ topic: kit.topic.asks, initial: NO_FRAME, valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards) })
        const controllers = new Map()
        function forSession(sessionId) {
          let controller = controllers.get(sessionId)
          if (controller === undefined) {
            controller = createConversationDeck(ctx, stream, sessionId, () => {
              if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
            })
            controllers.set(sessionId, controller)
          }
          return controller
        }
        return Object.freeze({ ctx, stream, forSession })
      }
      /** One viewing conversation's deck controller: fixed `viewingSessionId`, its own store, composer port, undo fence and DOM view. */
      function createConversationDeck(ctx, stream, viewingSessionId, evict) {
        // Main's conversation keeps the legacy view-state keys; a Project conversation switches to its own on its first frame.
        // A Project frame already in the stream names its scope before the first paint, so its own keys start clean.
        const initialScope = viewerOf(stream.get().frame, viewingSessionId).kind === V.subtree ? viewingSessionId : null
        const store = kit.deckStore(initialScope)
        /** The window's DOM, while open (the controller animates through it). */
        const view = { root: null, sheet: null, stack: null, ghosts: null }
        let tipTimer
        let lastEntries = []

        const visibleOrder = (state = store.get()) => visibleOrderOf(state)
        const entryOf = (key) => lastEntries.find((entry) => entry.key === key)
        /** The card the window's actions apply to: the expanded one (none while the window is closed). */
        const frontKey = () => expandedKeyOf(store.get()) ?? undefined
        const liveLayers = () => (view.stack ? [...view.stack.querySelectorAll(LIVE_LAYER)] : [])
        const layerOf = (key) => liveLayers().find((element) => element.dataset.key === key)

        /**
         * Drops every lifted card (v9 ①). `instant`: a switch measures the deck at rest, so the card is back
         * NOW, not part-way down its transition.
         */
        function clearHover(instant) {
          for (const layer of view.stack?.querySelectorAll('[' + A.hover + ']') ?? []) {
            if (instant) layer.style.transition = 'none'
            layer.removeAttribute(A.hover)
            if (instant) { void layer.offsetWidth; layer.style.transition = '' }
          }
        }
        const snap = () => (view.stack ? M.snapshot(liveLayers(), view.stack, TAB) : {})

        /**
         * Rotates the visible deck by `steps` (negative: back to front). THE tab-switch animation (v6 ①, v7,
         * v8), for a manual switch and an answer alike (the owner, 2026-12-11: 「用现有的切换标签动画…动画直接复用」):
         * every card in front of the target drops straight down and out, front-most first, and the target
         * surfaces as the new front once they are mostly gone. `sent`: keys leaving the deck in the same change
         * (an answered card: it drops and never comes back; with nothing else left, nothing surfaces); `flash`:
         * their drop copies flash their border as they fall.
         */
        function rotate(steps, sent = [], flash = false) {
          clearHover(true)
          const state = store.get()
          const order = visibleOrder(state)
          if (order.length === 0) return
          const before = snap()
          const goneRound = steps > 0 ? order.slice(0, steps) : [order[0]]
          const drops = goneRound.map(layerOf).filter(Boolean).map((element) => ({
            copy: M.ghost(element, C.ghost), box: M.rel(element, view.stack),
            scrollTop: element.querySelector(SCROLL)?.scrollTop, flash: flash && sent.includes(element.dataset.key),
          }))
          // Rotation is a temporary selection, not a reorder of the pending queue.
          // After an answer the remaining questions resume core's arrival order.
          const next = sent.length ? lastEntries.map(({ key }) => key) : [...rotated(order, steps), ...state.sending]
          const target = next.find((key) => !sent.includes(key) && !state.sending.includes(key))
          const enter = {}
          if (drops.length) {
            const O = MOTION.slideOut
            const gap = seconds(MOTION.dropChain.stagger)
            drops.forEach((_, index) => { enter[goneRound[index]] = index * gap + seconds(O.ms) * MOTION.surface.afterOut })
            // Surface in the front slot even on a one-step switch. Sliding the new front tab across
            // from the back covers the returning tab just when the owner can switch back to it.
            const after = steps >= MOTION.dropChain.minSteps ? MOTION.dropChain.targetAfter : MOTION.surface.afterOut
            enter[target] = (drops.length - 1) * gap + seconds(O.ms) * after
          }
          move({ pickWarning: null, order: Object.freeze(next), sending: Object.freeze([...state.sending, ...sent]) },
            { kind: MOTION.kind.rotate, before, drops, enter, surface: drops.length > 0 })
        }

        /**
         * When the drops already started end (epoch ms). They play in the window's own layers, so closing it
         * before they end would cut them off (the owner, 2026-12-11, of the last card's exit): every change
         * goes through `move`, which records how long its drops run, and `closeAfter` waits for them.
         */
        let exitsEnd = 0
        const exitMs = ({ drops }) => (drops.length ? (drops.length - 1) * MOTION.dropChain.stagger + MOTION.slideOut.ms : 0)
        function move(patch, motion) {
          exitsEnd = Math.max(exitsEnd, Date.now() + exitMs(motion))
          store.move(patch, motion)
        }
        /** The window slides away shortly after the drops in flight end (v3 ④), if the deck is still empty then. */
        const closeAfter = () => setTimeout(() => { if (!store.get().posting && !visibleOrder().length) hide() },
          Math.max(0, exitsEnd - Date.now()) + MOTION.closeAfterLast)

        // Never infer acceptance from an optimistic drop or from a missing card. Core can
        // publish the next round before the answer response reaches this tab.
        const liveFrame = () => {
          const { health, frame } = stream.get()
          return health === kit.HEALTH.live && readyFor(frame, viewerOf(frame, viewingSessionId)) ? frame : null
        }
        /**
         * Whether issuer round `{sessionId, deckId}` (main's or a task's, C02) still takes answers and its close: the live
         * frame still names it as that Session's current round and core has not answered its close (closedDecks). Each
         * round is judged on its own, so one issuer's closed round never locks another's cards (C03).
         */
        const roundOpen = ({ sessionId, deckId }, frame = liveFrame()) => frame !== null && Boolean(deckId)
          && roundIdOf(frame, sessionId, viewerOf(frame, viewingSessionId)) === deckId && !store.get().closedDecks.includes(deckId)
        const closedWith = (deckId) => Object.freeze([...store.get().closedDecks, deckId])
        /** The round an entry's answer is posted and closed under: its card's issuer's (entriesOf), never the page's. */
        const roundOfEntry = (entry) => ({ sessionId: entry.card.sessionId, deckId: entry.deckId })
        const accepted = (reply) => reply?.status === ASKS_UI.http.ok && reply.body?.ok === true && typeof reply.body.closed === 'boolean'
        const refused = (reply) => reply?.body?.ok === false && (reply.status === ASKS_UI.http.ok || ASKS_UI.http.refusals.includes(reply.status))
        const closeIntent = ({ sessionId, deckId }) => ({ sessionId, deckId, close: true })

        /**
         * The rounds this tab's own answers were just held in (taken with closed:false), by issuing Session: the frame's
         * queuedCount can lag that reply, so a close also counts these. A round leaves once its close is answered, its
         * answer closed it, or a live frame no longer has it open (heldRounds).
         */
        const heldHere = new Map()
        /**
         * The rounds known to hold answers, other than `first`'s issuer's (none: all): the frame's held counts and heldHere,
         * each open round once.
         */
        function heldRounds(frame, first) {
          for (const [sessionId, round] of heldHere) if (!roundOpen(round, frame)) heldHere.delete(sessionId)
          const rounds = [...roundsOf(frame, viewerOf(frame, viewingSessionId)).filter((round) => round.queuedCount > 0), ...heldHere.values()]
          return rounds.filter((round, at) => round.sessionId !== first?.sessionId && roundOpen(round, frame)
            && rounds.findIndex((other) => other.sessionId === round.sessionId) === at)
        }
        /**
         * The rounds a close still has to send after the pending one (C03): core holds answers per issuer round (C02) and
         * closes one round per request, so a close of the deck sends each holding round's close in turn, through the one
         * pending slot (its Retry and replay unchanged); a round holding nothing is not closed and stays as it is.
         * Memory only: a reload keeps the pending close (readPending), not the rest, whose held answers then wait,
         * counted in the queue line, for the next close.
         */
        let sweep = []
        function closeNext() {
          const { pending, posting, finishing } = store.get()
          // Without a live frame the rest waits (follow resumes it on recovery) rather than being judged closed.
          if (pending || posting || finishing || liveFrame() === null) return false
          for (let round = sweep.shift(); round; round = sweep.shift()) {
            if (!roundOpen(round)) continue
            store.set({ pending: closeIntent(round) })
            return finishRound()
          }
          return true
        }

        // Only a dismissal or closeHeldRound creates a close intent. The body must be replayed
        // first if the answer response was lost, even when its card has disappeared.
        async function finishRound() {
          const { pending, posting, finishing } = store.get()
          const frame = liveFrame()
          if (!pending?.close || pending.body || posting || finishing || !frame) return false
          const { sessionId, deckId } = pending
          if (!roundOpen(pending, frame)) {
            store.set({ pending: null })
            return closeNext()
          }
          store.set({ finishing: true })
          const reply = await kit.press(ASKS_UI.deckClose, { sessionId, deckId })
          if (store.get().pending !== pending) return accepted(reply)
          const done = accepted(reply)
          if (done) heldHere.delete(sessionId)
          store.set({ finishing: false, pending: done ? null : pending,
            closedDecks: done && reply.body.closed ? closedWith(deckId) : store.get().closedDecks })
          return done ? closeNext() : false
        }

        /** One send guard spans attachment capture, optimistic removal and durable acceptance.
         * Replays bypass capture: a new attachment receipt or even a changed option label
         * would no longer have the original request hash. */
        async function post(kind, prepare, draft = null, retry = null) {
          const key = retry?.key ?? frontKey()
          const entry = entryOf(key)
          const frame = liveFrame()
          const state = store.get()
          if (!frame || state.posting || state.pending !== retry || state.finishing) return false
          if (!retry && (!entry?.answerable || !entry.card.version || !roundOpen(roundOfEntry(entry), frame)
            || (kind === EXIT.skip && entry.card.requiresAnswer))) return false
          // The issuer round the body names (C03): the expanded card's, or for a retry the one its kept body was built for,
          // never rebuilt from what is in front now. The composer that sent it is this conversation's (`scope`).
          const { sessionId, deckId } = retry ?? roundOfEntry(entry)
          const scope = state.draftScope
          const posting = Object.freeze({ key, scope, sessionId, deckId })
          store.set({ posting, pickWarning: null })
          let taken = false
          let reply
          // A close in hand whose answer closed its own round itself: the rest of that close (sweep) still goes.
          let swept = false
          try {
            holdComposer(scope, true)
            if (retry && entry && entry.deckId === deckId && entry.card.version === retry.body.cards[0].version) {
              store.set({ sending: Object.freeze([...state.sending, key]) })
            } else if (!retry) {
              const body = await prepare(entry)
              if (!body || store.get().posting !== posting || !roundOpen({ sessionId, deckId })
                || frontKey() !== key || !answersAlike(entry, entryOf(key))) return false
              store.set({ pending: { sessionId, deckId, key, draft, body, close: Boolean(store.get().pending?.close) } })
              rotate(1, [key], kind === EXIT.answer && !M.reduced())
            }
            reply = await kit.press(ASKS_UI.answer, store.get().pending.body)
            if (store.get().posting !== posting) return false
            taken = accepted(reply) && reply.body.queued === true
            if (taken || refused(reply)) {
              const pending = store.get().pending
              const closed = taken && reply.body.closed
              if (closed) heldHere.delete(sessionId)
              else if (taken) heldHere.set(sessionId, Object.freeze({ sessionId, deckId }))
              store.set({ pending: !closed && pending.close ? closeIntent(pending) : null,
                closedDecks: closed ? closedWith(deckId) : store.get().closedDecks })
              // A refused card normally returns with its draft. If withdrawn during the post,
              // retire its captured content without also discarding later edits.
              if (draft && boundTo(key) && (taken || !store.get().order.includes(key))) {
                retiring.set(scope, draft)
                store.unbind(scope, key)
              }
              swept = closed && pending.close
              if (swept) hide()
            }
          } finally {
            try { holdComposer(scope, false) } finally {
              if (store.get().posting === posting) {
                if (reply) store.posted(key, taken ? null : reply)
                else store.set({ posting: null })
                if (reply && !taken && entry?.card.approval) dropBareMark(key)
                const pending = store.get().pending
                if (pending?.close) {
                  hide()
                  if (!pending.body) await finishRound()
                } else if (swept) {
                  await closeNext()
                } else if (taken && !visibleOrder().length) {
                  closeAfter()
                  closeHeldRound(posting)
                }
              }
            }
          }
          return taken
        }
        const retry = () => {
          const { pending } = store.get()
          return pending?.body ? post(null, null, pending.draft, pending) : finishRound()
        }

        /**
         * DSH's composer of conversation `sessionId` takes no edit while an answer posts (H2, review 2026-12-12): the
         * composer stays bound to the posted card until the post settles (a taken answer clears what was sent, a
         * refused card comes back with its draft), while the next card is already in front; an edit made then
         * belonged to neither, and the next card adopted it in place of its own saved draft. DSH's public composer
         * block (`conversation.blocks`, the way a plugin makes a session's input inert with its own reason) is raised
         * for that time; `port.note` is its placeholder. The block is an affordance, not the guarantee: it makes DSH's
         * editor inert, but it is no guarantee that no draft change lands meanwhile (a DSH host limitation, accepted with
         * this note in the round-3 browser test), and a DSH without blocks keeps the composer editable. The correctness boundary is the snapshot check (holdsDraft, in capture): the answer is
         * posted only while the composer still holds exactly the captured draft, and the send guard holds every send
         * back. That check ends where the POST starts: a change made after it, an attachment removed included, cannot
         * retract the payload already sent. A blocked editor loses the keyboard,
         * so one that had it gets it back once the post settles (focusComposer), ready for the next card's answer.
         */
        let refocus = false
        function holdComposer(sessionId, on) {
          const editor = composerCardNear(port?.anchor)?.querySelector(DSH.editor)
          if (on) refocus = editor?.contains(editor.ownerDocument.activeElement) === true
          ctx.get(ASKS_UI.conversation)?.blocks?.set(sessionId, on ? Object.freeze({ reason: port?.note ?? '' }) : undefined)
          if (!on && refocus) focusComposer(port?.anchor)
        }

        /**
         * The draft's attachments (`ids`) as the answer carries them, serialized by DSH's own conversation service
         * the way a command receives them, or undefined when DSH cannot serialize them now (a file still uploading,
         * a draft attachment gone): then nothing is posted and the draft stays, as for a blank draft.
         */
        async function attachmentsOf(ids) {
          if (ids.length === 0) return NO_ATTACHMENTS
          try { return (await ctx.get(ASKS_UI.conversation).serializeDraftAttachments(ids)).attachments } catch { return undefined }
        }

        /**
         * The draft sent from DSH's `composer` (useComposerState, as the send interception read it) while a card is
         * expanded, as its answer, with the composer's attachments (the owner, 2026-12-11: the native composer
         * experience, images included): the selected option and the text as one answer, never one heldOf holds back
         * (blank, over the question's bound, text without the choice the question requires, a needsNote option without
         * text; the card shows why and the draft stays). Only a composer bound to the expanded card answers it (M1). Serializing
         * takes a moment (inside the post's guard, N-M1), so the answer goes only as captured: to the card it was
         * typed for, from a composer still bound to it and still holding exactly the captured draft (the one check
         * that holds: DSH's block does not hold every change, see holdComposer); else nothing is posted. Once core took the answer,
         * its slot is vacated before the next draft can enter the composer.
         */
        async function capture(composer) {
          const key = frontKey()
          const front = entryOf(key)
          const text = composer.draft
          const chosen = chosenOf(key)
          if (!front?.question || !boundTo(key) || sendHeldOf(front, text, chosen, store.get().reviewed) !== null) return false
          const sent = snapshotOf(composer)
          return post(EXIT.answer, async (entry) => {
            const attachments = await attachmentsOf(sent.attachmentIds)
            if (attachments === undefined || !boundTo(key) || !holdsDraft(port?.read(), sent)) return undefined
            // An Allow dropped meanwhile stays dropped, also when the card looks as before again (follow).
            if (chosen?.fresh && chosenOf(key) !== chosen) return undefined
            return answerBodyOf(entry, wireAnswerOf(entry.question, text, chosen, entry.kind), attachments, sent.sessionId)
          }, sent)
        }
        function skip() {
          const key = frontKey()
          // A host without the input face still supports Skip, but has no draft to retire.
          if (port && !boundTo(key)) return false
          const sent = port ? snapshotOf(port.read()) : null
          // The selection mark is no typed content: a draft holding only the mark skips at once, as an empty one does.
          if (sent && plainOf(sent.draft) !== '' && !confirmed(key, ASKS_UI.skipIndex)) return false
          return post(EXIT.skip, (entry) => answerBodyOf(entry, skipAnswerOf(entry.question)), sent)
        }

        /**
         * Whether DSH's composer holds the draft of card `key` (M1, 2026-12-12): the one check before the composer's
         * text answers a card or a pick rewrites it. A composer still bound to another card (the switch has not
         * rebound it yet: DSH held the draft for a send of its own, or a post is in flight) answers nothing.
         */
        const boundTo = (key) => key != null && store.get().draftKey === key
        // The owner's chat is a slot in its own right, including under a contributed review row.
        const draftSlot = () => expandedQuestion()?.key ?? ASKS_UI.home
        /**
         * DSH's composer of this viewing conversation as the deck reaches it outside a render (H1, H2): `read()`, its
         * latest state (useComposerState, with its conversation `sessionId`), `actions`, DSH's public input face,
         * `note`, the placeholder of its block while an answer posts, and `anchor`, the dock entry's seat beside it
         * (composerCardNear). Connected by the dock entry (useSendIntercept) only while that conversation is shown;
         * null without one. Draft handoffs wait for an editable input in the same conversation.
         */
        let port = null
        const connect = (next) => { port = next; return () => { if (port === next) port = null } }
        /**
         * The undo fence (M1): DSH's editor keeps one undo history, and DSH's setDraft merges a whole-draft write into
         * its last step (keeping the redo steps there), so after the deck writes a card's draft into the composer an
         * undo brought back the draft of the card before (and a redo one undone there). DSH offers no public way to
         * cut that history, so the deck holds those gestures back at the boundary (historyHeld): `sessionId`, the
         * conversation whose composer it was written to; `text`, what the deck wrote last; `rev`, the composer's
         * revision once it shows it (noteComposer). Every whole-draft write of the deck goes through writeDraft (a
         * card's draft, a pick, a cleared answer: N-H3), so the fence always stands at the last one. The fence belongs
         * to that conversation's editor, not to the deck's live actions (R3-H2): it is read and learns its revision
         * from the composer as the dock entry reads it, connected or not, so a stale stream (the port disconnected,
         * the editor and its history still mounted) does not open the previous card's undo or redo steps.
         */
        let fence = null
        function fenceHistory(now, text = now.draft, rev = now.draftRev) {
          fence = { sessionId: now.sessionId, text, rev }
        }
        /**
         * Writes `draft` (draftOf) as DSH's whole composer draft, its chips as chips (documentOf), behind the undo fence.
         * A plain text the composer already shows without chips changes no content, so DSH's revision will not move
         * for noteComposer to learn: the fence takes the current one at once (else redo stayed held on that card).
         */
        function writeDraft(draft, now = port.read(), actions = port.actions) {
          const same = now.draft === draft.text && now.occurrences.length === 0 && !now.claim && documentOf(draft) === draft.text
          fenceHistory(now, draft.text, same ? now.draftRev : null)
          // Even a blank-to-blank handoff needs a history boundary. Do not manufacture an
          // editor write just to stop Undo from recovering text erased by the previous owner.
          if (!same || draft.text !== '') actions.setDraft(documentOf(draft))
        }
        /**
         * Whether the undo (`redo` false) or redo gesture would cross the fence: an undo while the composer shows
         * exactly what the deck wrote (its next step back is the previous card's), a redo while nothing changed since
         * the write (its steps are the previous card's). An undo inside the card's own edits passes; one back to a
         * text typed equal to the written one is held too, which costs an undo step and never shows another card's.
         * `now`: the composer the gesture is in (useSendIntercept's reading); another conversation's is never held.
         */
        function historyHeld(redo, now, actions) {
          if (fence === null || now?.sessionId !== fence.sessionId) return false
          if (fence.retained) {
            if (now.editable && actions) fence.retained.step(redo, actions)
            return true
          }
          return redo ? fence.rev === null || now.draftRev === fence.rev : now.draft === fence.text
        }
        // A retained edit isn't a DSH write. Lexical can merge the next keystrokes into
        // that edit and undo straight past it. InputActions has no clearHistory, so only
        // during this unbound interval replay documents recorded since settlement. Never
        // replay attachments. The next ownership change drops this history with the fence.
        function retainedHistory(composer) {
          const document = (now) => documentOf(composerDraftOf(now))
          let current = document(composer)
          const undo = []
          const redo = []
          let lastTyping = null
          return {
            observe(now) {
              const next = document(now)
              if (next === current || (typeof next !== 'string' && JSON.stringify(next) === JSON.stringify(current))) return
              const time = Date.now()
              // Match DSH's typing interval, but never merge the first edit into the baseline.
              const typing = typeof next === 'string' && typeof current === 'string' && next.length === current.length + 1 && next.startsWith(current)
              if (!typing || lastTyping === null || time - lastTyping >= HISTORY.mergeMs) undo.push(current)
              lastTyping = typing ? time : null
              redo.length = 0
              current = next
            },
            step(forward, actions) {
              const from = forward ? redo : undo
              if (!from.length) return
              const to = forward ? undo : redo
              to.push(current)
              current = from.pop()
              lastTyping = null
              actions.setDraft(current)
            },
          }
        }
        /** Drafts whose card is gone leave for good: the conversation service releases their attachments' browser objects. */
        function releaseAttachments(ids) {
          const conversation = ctx.get(ASKS_UI.conversation)
          for (const id of ids) conversation?.releaseDraftAttachment(id)
        }
        /** Moving an id through the input face retains the upload; only discarded slots release browser objects. */
        function swapDraft(composer, actions, { load, dropped }) {
          for (const id of composer.attachmentIds) actions.removeAttachment(id)
          releaseAttachments(dropped)
          writeDraft(load, composer, actions)
          if (load.attachmentIds.length) actions.addAttachments(load.attachmentIds)
        }
        // Settlement can outlive the dock, its editable phase, or even a conversation change. Only remove
        // ids still present and the original text revision. A later edit belongs to no question.
        const retiring = new Map()
        function settle(composer, actions) {
          const sent = retiring.get(composer.sessionId)
          if (!sent) return false
          retiring.delete(composer.sessionId)
          const clear = composer.draft === sent.draft && composer.draftRev === sent.draftRev
          if (clear && sent.draft !== '') writeDraft(kit.EMPTY_DRAFT, composer, actions)
          // The retained revision now belongs to no question. Undo must not recover the
          // answer underneath it even before the owner empties this unbound input.
          else {
            fenceHistory(composer)
            fence.retained = retainedHistory(composer)
          }
          const removed = composer.attachmentIds.filter((id) => sent.attachmentIds.includes(id))
          for (const id of removed) actions.removeAttachment(id)
          releaseAttachments(removed)
          // Do not reuse the render's pre-cleanup value for a swap. An empty editor admits the
          // saved destination draft on the next render; while anything remains it stays unbound.
          return composer.draft !== '' || composer.attachmentIds.length > 0
        }
        function bindComposer(composer) {
          const { draftScope, posting } = store.get()
          if (!port || posting || composer.sessionId !== draftScope || !composer.editable) return
          if (settle(composer, port.actions)) return
          const swap = store.rebind(draftSlot(), composerDraftOf(composer), entryOf)
          if (swap) swapDraft(composer, port.actions, swap)
        }
        function restoreHome(composer, actions) {
          if (settle(composer, actions)) return
          const load = store.restoreHome(composer.sessionId, composerDraftOf(composer))
          if (load) swapDraft(composer, actions, { load, dropped: composer.attachmentIds })
        }

        // Options and Skip share the same visible confirmation interval, scoped to the current card and action.
        function confirmed(key, index) {
          const tip = store.get().pickWarning
          if (tip?.key === key && tip.index === index && Date.now() < tip.until) return true
          const until = Date.now() + MOTION.tip.visibleMs
          store.set({ pickWarning: Object.freeze({ key, index, until }) })
          clearTimeout(tipTimer)
          tipTimer = setTimeout(() => { if (store.get().pickWarning?.until === until) store.set({ pickWarning: null }) }, MOTION.tip.visibleMs)
          return false
        }

        /** The options the last pick wrote for question `key` (store `chosen`), or undefined. */
        const chosenOf = (key) => { const { chosen } = store.get(); return chosen?.key === key ? chosen : undefined }
        /**
         * An option click over DSH's composer `text` (pickChoice). On an approval or a review a single-choice click selects
         * the option and posts nothing (the owner, 2026-12-15). An approval's rewrites the draft for its mark (`write`). On a review an accepting option puts the selection mark in the draft when
         * none is there (insertMark), a rejecting one (needsNote) takes a mark out (removeMarks: the owner's second ruling, only
         * accepting carries the mark); either leaves the typed text as it is. Any other click writes labels: a single-choice
         * one the option's label (editable), a multi-choice one the labels picked. One that would drop typed text first only
         * shows the tooltip by that option (the owner, 2026-12-11); a second click on the same option while it is still
         * visible writes the pick. Any other label pick is written at once, as every whole-draft write of the deck (writeDraft:
         * behind the undo fence, N-H3). The options picked are kept (`chosen`) so the send answers with the ones clicked.
         */
        function pick(index, text) {
          const key = frontKey()
          const entry = entryOf(key)
          const state = store.get()
          if (!entry?.answerable || state.posting || state.pending || !boundTo(key) || port === null) return
          const chosen = chosenOf(key)
          if (clearsTyping(entry.question, text, chosen, entry.kind) && !confirmed(key, index)) return
          const next = pickChoice(entry.question, text, index, chosen, entry.kind)
          // A click meant for the card before this one must not allow this one's request.
          if (next.fresh && !(front.key === key && performance.now() - front.since >= ASKS_UI.approval.settleMs)) return
          // Kept before the draft changes, so the draft's change already finds it (noteComposer).
          store.set({ pickWarning: null, chosen: Object.freeze({ key, ...next }) })
          if (next.text !== null) writeDraft(draftOf({ text: next.text }))
          else if (next.write) { if (!rewrite(next.write)) store.set({ chosen: state.chosen }) }
          else if (next.mark && !insertMark(next.mark)) store.set({ chosen: state.chosen })
          else if (next.unmark) removeMarks(port.read())
        }
        /** The card drawn in front and since when; Allow waits for it (`pick`). */
        let front = {}
        const fronted = (key) => { front = { key, since: performance.now() } }
        /** Whether an IME composes in DSH's editor: a write there would split or lose the composition. */
        const composing = () => composerCardNear(port.anchor)?.querySelector(DSH.editor)?.hasAttribute(DSH.composing) === true
        /** Writes DSH's draft as `change` makes it (an approval's pick, client.asks-model.js APPROVAL_PICK); false while it cannot. */
        function rewrite(change) {
          if (composing()) return false
          const now = port.read()
          const draft = composerDraftOf(now)
          const next = change(draft)
          if (next.text !== draft.text) writeDraft(next, now)
          return true
        }
        /** The owner ticks (or unticks) the long content of the front approval card as reviewed; without it a chosen Allow goes. */
        function review(on) {
          const key = frontKey()
          if (on) { if (key !== undefined) store.set({ reviewed: key }); return }
          const allowed = chosenOf(key)?.fresh === true
          store.set({ reviewed: null, ...(allowed ? { chosen: null } : {}) })
          if (allowed) dropBareMark(key)
        }
        /** After approval card `key` lost its Allow: with a note the mark stays, so the note is not read as a rejection; alone it has nothing left to stand for. */
        function dropBareMark(key) {
          if (port && boundTo(key) && plainOf(port.read().draft).trim() === '') removeMarks(port.read())
        }
        /**
         * Puts the selection `mark` at the caret of DSH's composer through its own insertText (one undo step: an undo takes
         * the mark out and so clears the selection; chips and attachments stay), else after the draft's text by a whole-draft
         * write; false when it cannot now. Never into
         * an IME composition (DSH's editor marks it, ASKS_UI.composer.composing): a write there would split or lose it, so
         * the click selects nothing until the composition ends.
         */
        function insertMark(mark) {
          if (composing()) return false
          if (port.actions.insertText(mark, port.actions.captureInsertion()) === true) return true
          // DSH takes no insertion now (a claimed command chip leads the draft): the whole draft is written with the mark
          // after its text (writeDraft: chips kept as chips, their offsets unchanged, behind the undo fence).
          const now = port.read()
          writeDraft(draftOf({ ...composerDraftOf(now), text: now.draft + mark }), now)
          return true
        }
        /**
         * A chat send from DSH's `composer` (no card expanded) whose draft still holds a selection mark (a draft no card
         * holds any more: an edit kept while its answer posted, say): the mark is taken out (markFree) and this send is
         * held, so the next one sends the text without it. Whether it held the send. The mark never reaches a message.
         */
        function unmarkChat(composer) {
          if (port === null || !composer.draft.includes(MARK)) return false
          removeMarks(composer)
          return true
        }
        /** Writes DSH's `composer` draft back without its selection marks (markFree: chips kept, behind the undo fence). */
        const removeMarks = (composer) => writeDraft(markFree(composerDraftOf(composer)), composer)
        /**
         * DSH's composer of conversation `sessionId` now shows `draft` at revision `draftRev`: the undo fence learns
         * the revision of the draft the deck wrote there, whether the deck is `live` or not (R3-H2). While live, a pick
         * that lapsed is forgotten (lapsedChoice: edited text is read on its own; an approval's or a review's single-choice pick
         * stays with its mark).
         */
        function noteComposer(composer, live) {
          const { sessionId, draft, draftRev } = composer
          if (fence?.sessionId === sessionId) fence.retained?.observe(composer)
          if (fence?.rev === null && fence.sessionId === sessionId && fence.text === draft) fence.rev = draftRev
          const { chosen } = store.get()
          // An approval's Allow lapses for good even on a stale stream; any other pick is judged once the stream is back.
          if (!live && !chosen?.fresh) return
          const entry = entryOf(chosen?.key)
          if (lapsedChoice(entry?.question, chosen, draft, entry?.kind)) store.set({ chosen: null })
        }
        /** Whether an answer sent from `sessionId`'s composer is still being posted (the send guard holds). */
        const posting = (sessionId) => store.get().posting?.scope === sessionId

        const open = () => store.set({ open: true, closing: false, arrived: 0 })
        const finish = () => store.set({ open: false, closing: false })
        /**
         * The window's visual teardown, never a queue operation: the editor is released at once and the front stays
         * mounted for the Sleeve's return to the pile (useSleeve ends it in `finish`); with nothing left to show it
         * ends at once. The keyboard goes back to DSH's composer.
         */
        function hide() {
          if (!store.get().open || store.get().closing) return
          // Release the editor immediately, keeping the current front mounted for the return to the pile.
          if (view.sheet && visibleOrder().length) store.set({ closing: true, pickWarning: null })
          else finish()
          if (port?.anchor) focusComposer(port.anchor)
        }

        // Visual teardown is never a queue operation. Only owner gestures enter here
        // (held answers go out by closeHeldRound). Keep the expanded card during capture.
        function close() {
          const { posting, pending, finishing, open, closing } = store.get()
          const frame = liveFrame()
          if (closing || finishing || (!open && !pending && (frame === null || !heldRounds(frame).length))) return
          if (!frame) { hide(); return }
          if (!pending?.close) {
            // The round in hand (an answer posting, or one kept for Retry) closes first, then every other holding round (sweep).
            const first = pending ?? posting
            sweep = heldRounds(frame, first)
            if (first) store.set({ pending: { ...(pending ?? closeIntent(first)), close: true } })
          }
          if (posting) return
          hide()
          return store.get().pending ? retry() : closeNext()
        }

        /**
         * Sends the held answers without a control to press (the owner, 2026-12-16: the Finish round button is gone,
         * sending is a hidden mechanism), only once the deck the owner answered from is empty. Core keeps each taken
         * answer as a non-waking event and wakes the round's issuer when it closes, so a close after every answer
         * sent the round card by card (2026-12-16). `round` ({sessionId, deckId}): the post whose answer core just
         * took with closed:false, which itself proves answers are held, so the frame's queuedCount (it can lag that
         * reply) is not consulted; closed:true marked that round closed (closedDecks) and roundOpen skips it, so no second
         * close goes. A frame never calls this: a tab whose stack is closed sends nothing on a frame. A failed close keeps
         * its Retry (failedOf) and is not repeated here, so a refused close never loops. With the deck empty, every other
         * round the frame names (one holding answers, C03) closes after it, in turn (sweep).
         */
        function closeHeldRound(round) {
          const state = store.get()
          const frame = liveFrame()
          if (state.posting || state.finishing || failedOf(state) || frame === null) return
          sweep = [round, ...heldRounds(frame, round)]
          void closeNext()
        }

        let connected = false
        /** Whether this viewing conversation has been in scope while its controller lived (to close its window if scope is lost). */
        let hadScope = false
        /**
         * Follows the frame for the viewing conversation (main's or a Project's; a task conversation has no
         * deck). Pruning, adopting returns and closing an emptied window are judged on live frames only (a
         * stale one, none yet, or one without this conversation's scope may omit a card that is still open).
         * A Project conversation's frame may have no main deckId; its scope comes from the frame's Project
         * mapping and its rounds from the frame's `decks`.
         */
        function follow() {
          const { frame, health } = stream.get()
          const viewer = health === kit.HEALTH.live ? viewerOf(frame, viewingSessionId) : Object.freeze({ kind: V.none })
          const usable = health === kit.HEALTH.live && readyFor(frame, viewer)
          const switched = store.get().draftScope !== viewingSessionId
          const recover = !connected || switched
          connected = usable
          if (!usable) {
            // Only a live frame that no longer resolves this conversation's scope closes its window; a stale
            // stream keeps the open window shown and locked behind StreamNotice until it recovers.
            if (health === kit.HEALTH.live && viewer.kind === V.none && hadScope) {
              hadScope = false
              releaseAttachments(store.loseScope())
              if (store.get().open) store.set({ open: false })
            }
            return
          }
          hadScope = true
          if (viewer.kind === V.subtree) store.setStorageScope(viewingSessionId)
          lastEntries = entriesOf(frame, viewer)
          if (switched && store.get().draftScope !== null) finish()
          // This controller's first frame binds its store to its own viewing conversation.
          if (switched) { sweep = []; heldHere.clear() }
          releaseAttachments(store.scope(viewingSessionId))
          releaseAttachments(store.follow(lastEntries))
          store.adopt(lastEntries)
          // A closed round the frame no longer names is over: its issuer moved on to a new round id.
          const named = store.get().closedDecks.filter((deckId) => roundsOf(frame, viewer).some((round) => round.deckId === deckId))
          if (named.length !== store.get().closedDecks.length) store.set({ closedDecks: Object.freeze(named) })
          const state = store.get()
          // Nothing left to answer here (answered elsewhere, withdrawn): the window closes.
          if (state.open && !visibleOrder(state).length && !state.posting) finish()
          if (state.posting) return
          // A close's rest held back while the stream was down (closeNext) goes on once it is back.
          if (!state.pending) { if (recover) void closeNext(); return }
          // A second tab can end the round before this tab's close response arrives.
          // Do not block the new round on that response or close it by accident; the rest of the close goes on.
          if (!state.pending.body && roundIdOf(frame, state.pending.sessionId, viewer) !== state.pending.deckId) {
            store.set({ pending: null, finishing: false })
            void closeNext()
          } else if (recover && state.pending.close && !state.finishing) void retry()
        }
        /**
         * The controller owns the frame → store sync for both slot trees, but only while one of them is
         * mounted: the page keeps one Fishball connection only while a view reads it (kit's page stream,
         * CONN-*). Each mounted view holds a reference; the last one to leave releases the subscription.
         */
        let readers = 0
        let release = null
        /** Registers a mounted dock of this controller's viewing conversation while it follows the stream. */
        function hold() {
          readers += 1
          if (readers === 1) release = stream.subscribe(follow)
          follow()
          return () => {
            readers -= 1
            if (readers === 0) {
              release?.(); release = null; connected = false
              // The owner went to another conversation: an Allow chosen here, and the review it stood on, are not theirs any more.
              store.set({ reviewed: null, ...(store.get().chosen?.fresh ? { chosen: null } : {}) })
              // A conversation that never resolved an owner scope (task dock) needs no retained controller.
              if (!hadScope) evict?.()
            }
          }
        }

        /** The expanded card when it is a question (a contributed review row answers through its own slot). */
        const expandedQuestion = () => { const entry = entryOf(frontKey()); return !store.get().closing && entry?.answerable ? entry : undefined }

        return Object.freeze({
          ctx, stream, store, view, visibleOrder, expandedQuestion, chosenOf, hold, clearHover, rotate, capture, skip, boundTo, draftSlot, bindComposer,
          connect, restoreHome, historyHeld, pick, fronted, review, unmarkChat, noteComposer, posting, open, close, finish, retry,
        })
      }

      const useStore = (deck) => React.useSyncExternalStore(deck.store.subscribe, deck.store.get)
      /** A mounted view keeps its conversation's controller following the frames (see `hold`); layout effect so a
       *  lost scope/restored HOME draft settles before the draft binding's own layout effect. */
      const useDeckSync = (deck) => React.useLayoutEffect(() => deck.hold(), [deck])
      const useFrame = (deck) => React.useSyncExternalStore(deck.stream.subscribe, deck.stream.get)
      /** The entries in the deck's order, without the ones in flight. */
      const shownEntries = (deck, state, entries) => deck.visibleOrder(state).map((key) => entries.find((entry) => entry.key === key)).filter(Boolean)
      /**
       * What both deck views draw from: the page language and its copy, the frame, the store, this
       * conversation's entries and the ones shown. Mounting it keeps the deck following the frames.
       */
      function useDeckView(deck, sessionId) {
        const lang = kit.useLang(deck.ctx)
        const labels = React.useMemo(() => markdownLabels(deck.ctx.locale.bind(ASKS_UI.markdown.locale)), [lang])
        const { frame, health } = useFrame(deck)
        const state = useStore(deck)
        // After the view's own frame subscription: the first subscriber is the one told that a
        // re-opened stream reads stale (kit topicStream), and that must be what this view draws.
        useDeckSync(deck)
        const entries = React.useMemo(() => entriesOf(frame, sessionId), [frame, sessionId])
        return { lang, labels, copy: COPY[lang], frame, health, state, entries, shown: shownEntries(deck, state, entries) }
      }
      /** DSH MarkdownText's `labels` (code-block toolbar and footnotes) in the page language: `t` is a bound DSH locale. */
      function markdownLabels(t) {
        const L = ASKS_UI.markdown
        return { code: { copyLabel: t(L.copy), copiedLabel: t(L.copied), toolbarLabels: { codeLabel: t(L.code), wrapLabel: t(L.wrap), unwrapLabel: t(L.unwrap) } }, footnotes: t(L.footnotes) }
      }

      /**
       * Whether `event` is a keydown DSH's composer would take as a send (dsh-client-ui-conversation keymap.ts,
       * restated): Enter, plain or with exactly Ctrl or Cmd; never with Shift (a line break), Alt or AltGraph,
       * Ctrl+Cmd, while an IME composes or just closed its composition (its candidate pick; `composedAt`: when
       * it last ended), or while DSH's candidate menu has a highlighted row (Enter picks it; a menu without one
       * lets Enter send, input-trigger controller.ts `arbitrate`).
       */
      function isSendKey(event, card, composedAt) {
        if (event.key !== DSH.enter || event.shiftKey || event.altKey || event.getModifierState?.(DSH.altGraph) || (event.ctrlKey && event.metaKey)) return false
        const editor = event.target instanceof Element ? event.target.closest(DSH.editor) : null
        if (!editor || !card.contains(editor)) return false
        const composing = event.isComposing || event.keyCode === ASKS_UI.imeKeyCode || editor.hasAttribute(DSH.composing) || Date.now() < composedAt + DSH.imeGraceMs
        return !composing && card.querySelector(DSH.menuPick) === null
      }
      /**
       * Puts the keyboard in DSH's composer with the caret after its text (the owner, 2026-12-11: after an option
       * click the owner presses Enter to send, or types on to extend the answer, without clicking into the
       * composer first). DSH's input face offers a slot no focus, so this does what DSH's own SessionInput.focus
       * does for a caller that took the focus away: the editor root takes the focus and the caret goes to its end
       * (DSH's editor reads the DOM selection). One task later, so DSH's editor has drawn the pick first. A locked
       * composer is left alone. Focusing is no click, so it never closes the window (INSIDE).
       */
      function focusComposer(root) {
        setTimeout(() => {
          const editor = composerCardNear(root)?.querySelector(DSH.editor)
          if (!editor || lockedEditor(editor)) return
          editor.focus({ preventScroll: true })
          const selection = editor.ownerDocument.getSelection()
          selection?.selectAllChildren(editor)
          selection?.collapseToEnd()
        })
      }
      /**
       * DSH's primary composer action (Send, or Stop) in composer `card`, or null (R3-H1): the last button of InputBar's
       * control row, the card's last element child, which never holds the editor, and carrying DSH.send.mark. Found by
       * its place, never by the mark alone (an image preview carries it too) nor by its label (translated). A button
       * a slot draws in the row comes before the primary, so it is never the last while DSH shows its primary. When DSH
       * hides the primary (a prompt it refuses: InputBar's promptDenied) a slot's last button carrying the mark would be
       * taken for it; then DSH itself takes no send, so a click there is at most swallowed as one (onSend).
       */
      function primaryActionOf(card) {
        const row = card.lastElementChild
        if (!row || row.matches(DSH.editor) || row.querySelector(DSH.editor)) return null
        const buttons = row.querySelectorAll(DSH.send.button)
        const last = buttons[buttons.length - 1]
        return last?.hasAttribute(DSH.send.mark) ? last : null
      }
      /** Whether DSH's composer editor is locked (blocked, removed, no session): no send exists to take, no focus to give. */
      const lockedEditor = (editor) => editor?.getAttribute(DSH.locked) === DSH.lockedValue
      /** The page's own tree the deck sits in: its ancestor right under the body (portaled layers are its siblings). */
      function appRootOf(element) {
        let box = element
        while (box?.parentElement && box.parentElement !== element.ownerDocument.body) box = box.parentElement
        return box
      }
      /** DSH's composer card of the conversation the deck draws in: the nearest one reachable from the deck's own DOM. */
      function composerCardNear(element) {
        for (let box = element?.parentElement; box; box = box.parentElement) {
          const card = box.querySelector(DSH.card)
          if (card) return card
        }
        return null
      }

      /**
       * DSH's composer as the deck reads it through DSH's public input face (`useInput`): its draft text, its
       * attachment ids, and `editable`: whether DSH would take a send or an edit now (not while it adjudicates,
       * submits or sends). A host without the input face reads as an empty composer that takes no edit.
       */
      function useComposerState(useInput) {
        const raw = useInput ? useInput((input) => input.draft) : ''
        const phase = useInput ? useInput((input) => input.phase) : null
        const attachmentIds = (useInput ? useInput((input) => input.attachmentIds) : undefined) ?? NO_ATTACHMENTS
        // The draft's structure (M1: a card's draft keeps its chips) and its revision (H1: whose edit it is).
        const occurrences = (useInput ? useInput((input) => input.occurrences) : undefined) ?? NO_ATTACHMENTS
        const claim = useInput ? useInput((input) => input.claim) : undefined
        const draftRev = (useInput ? useInput((input) => input.draftRev) : undefined) ?? 0
        return { draft: typeof raw === 'string' ? raw : '', editable: phase === PHASE.plain || phase === PHASE.claimed, attachmentIds, occurrences, claim, draftRev }
      }
      // DSH can temporarily lock its input; wait for admission and the post result before switching slots. An answer
      // still pending (its body not yet confirmed or refused) keeps its slot too, so a retry replays it from there.
      // Stream health gates answering only: local draft swaps must still work while disconnected.
      function useDraftBinding(deck, composer, actions, { posting, pending, draftKey, draftScope, scopeLost }) {
        const slot = composer.own ? deck.draftSlot() : ASKS_UI.home
        // A detached conversation (it lost its scope) still restores its owner chat draft when shown again (M2).
        const ready = Boolean(actions) && composer.editable && posting === null && (draftScope !== null || scopeLost === true) && !(composer.own && pending?.body)
        const empty = composer.draft === '' && composer.attachmentIds.length === 0
        React.useLayoutEffect(() => {
          if (!ready) return
          if (composer.own) deck.bindComposer(composer)
          else deck.restoreHome(composer, actions)
        }, [slot, ready, draftKey, draftScope, scopeLost, composer.sessionId, composer.own, empty])
      }
      /**
       * While a send would reject the front approval card's request, DSH's own Send button says so (the owner, 2026-12-23): the
       * words sit in an attribute the deck's style draws as its label. The button stays DSH's; React leaves an attribute it
       * did not set alone, so it is set after every render and taken off again.
       */
      function useSendLabel(deck, anchor, composer, { posting, reviewed }, copy) {
        const entry = composer.own && posting === null ? deck.expandedQuestion() : undefined
        const rejects = entry !== undefined && deck.boundTo(entry.key) && rejectsNow(entry, composer.draft, deck.chosenOf(entry.key), reviewed)
        React.useLayoutEffect(() => {
          const card = composerCardNear(anchor)
          const send = card && rejects ? primaryActionOf(card) : null
          if (!send) return undefined
          const words = copy.approval.sendRejection
          send.setAttribute(HOOK.rejects, words)
          send.setAttribute(DSH.send.description, words)
          return () => { send.removeAttribute(HOOK.rejects); send.removeAttribute(DSH.send.description) }
        })
      }
      /**
       * The undo or redo a composer `event` asks for (HISTORY.undoInput / redoInput), or null: a beforeinput
       * history type, or a key DSH's editor (Lexical) takes as one: Mod+Z, Mod+Shift+Z, Ctrl+Y.
       */
      function historyStepOf(event) {
        if (event.type === HISTORY.beforeInput) return [HISTORY.undoInput, HISTORY.redoInput].includes(event.inputType) ? event.inputType : null
        if (event.altKey || !(event.metaKey || event.ctrlKey)) return null
        const key = typeof event.key === 'string' ? event.key.toLowerCase() : ''
        if (key === HISTORY.undoKey) return event.shiftKey ? HISTORY.redoInput : HISTORY.undoInput
        return key === HISTORY.redoKey && event.ctrlKey && !event.shiftKey ? HISTORY.redoInput : null
      }

      /**
       * THE send interception (the owner, 2026-12-11: while a card is expanded, a send from DSH's own composer is
       * captured as that card's answer and is not delivered as a chat message; with no card expanded the message
       * behaves exactly as normal; slash-command lines are captured too, so commands do not run while a card is expanded).
       * DSH has no public hook before its own send, so the window listens on DSH's composer card in the capture
       * phase: an Enter that DSH would send, or a click on its Send button with something to send, is stopped
       * there, before DSH's editor and button see it, and the draft (`useInput`, DSH's public input face) is posted
       * as the expanded card's answer with the draft's attachments, only if the composer is bound to that card's draft
       * (deck.capture). The composer stays bound to the answered card while its post is in flight: once core took it,
       * DSH's composer text is cleared through `inputActions.setDraft` unless the owner changed it meanwhile, the sent
       * attachments leave the draft the way DSH's own composer removes one (its input face, then the conversation
       * service's release), and the composer belongs to no card until the next one is bound (`useDraftBinding`); with
       * this conversation not shown when core takes it, all that waits until its composer is back (N-H1). A
       * refused card comes back with its draft still in the composer. A blank or over-long draft, a held-down Enter
       * and a send while
       * a post is in flight are swallowed and post nothing. Only while a card is expanded (the window is open and
       * its front is a question) and DSH would take a send (its phase plain or claimed); otherwise every event is
       * DSH's own. A host without the input face keeps DSH's sends as they are.
       *
       * The send guard (review 2026-12-12): while an answer sent from this conversation's composer is being posted
       * (`deck.posting`), every send DSH would take there is swallowed, card or no card. The answered card leaves as
       * its post starts, and the last one leaves no card expanded (the window may even close before core replies),
       * while the draft stays in the composer until core took it: a second Enter or Send then reached the chat
       * with that draft. So the interception lives in the dock entry of the conversation (`sessionId`, the seat
       * `anchor` the pile always draws), not in the window, and the guard is released when the post settles.
       *
       * The same listeners hold back an undo or redo that would cross into another card's draft (deck.historyHeld,
       * M1), whether the deck is `active` or not (R3-H2: a stale stream leaves the editor and its history mounted). A
       * send while a question card stays expanded on a stale stream (`own` but not `active`) is swallowed. This
       * composer is connected to the deck (deck.connect: `note`, its block's placeholder while an answer posts)
       * whenever it is this conversation's (`own`), live or stale (R3-H2): the draft binding and the undo fence it moves
       * (writeDraft) are local to DSH's editor and must follow a card switch on a stale stream too; only answering
       * needs the stream (`active`).
       */
      function useSendIntercept(deck, { inputActions, useInput }, anchor, { sessionId, own, active, note }) {
        const latest = React.useRef(null)
        latest.current = { ...useComposerState(useInput), own, active, sessionId }
        // Track picked options and the undo fence even across composer remounts.
        React.useLayoutEffect(() => { deck.noteComposer(latest.current, active) }, [latest.current.draft, latest.current.draftRev, latest.current.editable, active])
        // A layout effect, so the port is there for the draft binding's own layout effect after it.
        React.useLayoutEffect(() => (own && inputActions && useInput ? deck.connect({ read: () => latest.current, actions: inputActions, note, anchor }) : undefined),
          [own, inputActions, useInput, note, anchor])
        React.useEffect(() => {
          const card = composerCardNear(anchor)
          if (!card || !useInput) return undefined
          let composedAt = -Infinity
          // A locked composer's primary button is Stop or nothing.
          const locked = () => lockedEditor(card.querySelector(DSH.editor))
          const stop = (event) => { event.preventDefault(); event.stopPropagation() }
          const answer = (event) => {
            stop(event)
            if (event.repeat) return
            void deck.capture(latest.current)
          }
          /**
           * A send: swallowed while this composer's answer posts, even from a locked composer (the deck blocks it then,
           * H2, and DSH's primary button may show Stop: a click meant as a second send must neither send nor stop);
           * else, one DSH would take while a question card is expanded in this viewing conversation: its answer
           * while the deck is live, else swallowed (R3-H2: on a stale stream the expanded card stays shown, locked, and
           * a send there was meant for it; it must not reach the chat instead).
           */
          const onSend = (event) => {
            const now = latest.current
            if (deck.posting(now.sessionId)) stop(event)
            else if (!now.editable || locked() || !now.own) return
            // A chat send: DSH's own, unless a selection mark is left in its draft (deck.unmarkChat).
            else if (deck.expandedQuestion() === undefined) { if (deck.unmarkChat(now)) stop(event) }
            else if (now.active) answer(event)
            else stop(event)
          }
          const inEditor = (event) => {
            const editor = event.target instanceof Element ? event.target.closest(DSH.editor) : null
            return editor !== null && card.contains(editor)
          }
          /**
           * The selection mark stays in this composer (ASKS_UI.choiceMark): text pasted into it arrives without any (no
           * second mark, no orphan one: only a pick puts it there), through DSH's own insertText at the selection; and
           * what is copied or cut out of it leaves without it, after DSH's editor wrote the clipboard (bubble phase).
           * A paste is taken over when ANY of its flavours holds the mark (DSH's editor would import an HTML-only paste
           * with it, which a send would read as an acceptance): its plain text, else its HTML's text, goes in without it.
           * A paste carrying files is DSH's own.
           */
          const onPaste = (event) => {
            const data = event.clipboardData
            const marked = [...(data?.types ?? [])].some((type) => data.getData(type).includes(MARK))
            if (!inEditor(event) || !inputActions || !marked || data.files.length > 0) return
            stop(event)
            const plain = data.getData(DSH.plainText)
            const text = plain !== '' ? plain : new DOMParser().parseFromString(data.getData(DSH.html), DSH.html).body.textContent ?? ''
            const clean = plainOf(text)
            if (clean !== '') inputActions.insertText(clean, inputActions.captureInsertion())
          }
          const onCopy = (event) => {
            const data = event.clipboardData
            if (!data || !inEditor(event) || !event.defaultPrevented) return
            for (const type of data.types) {
              const value = data.getData(type)
              if (value.includes(MARK)) data.setData(type, plainOf(value))
            }
          }
          const onComposed = () => { composedAt = Date.now() }
          /** An undo or redo in DSH's editor: held where it would cross into another card's draft (the undo fence). */
          const onHistory = (event) => {
            const step = historyStepOf(event)
            const editor = event.target instanceof Element ? event.target.closest(DSH.editor) : null
            if (step !== null && editor && card.contains(editor) && deck.historyHeld(step === HISTORY.redoInput, latest.current, inputActions)) stop(event)
          }
          const onKey = (event) => { if (isSendKey(event, card, composedAt)) onSend(event); else onHistory(event) }
          const onClick = (event) => {
            const send = primaryActionOf(card)
            const now = latest.current
            if (send && event.target instanceof Node && send.contains(event.target) && !send.disabled && (now.draft.trim() !== '' || now.attachmentIds.length > 0)) onSend(event)
          }
          card.addEventListener(DSH.compositionEnd, onComposed, true)
          card.addEventListener(DSH.keydown, onKey, true)
          card.addEventListener(DSH.click, onClick, true)
          card.addEventListener(HISTORY.beforeInput, onHistory, true)
          card.addEventListener(DSH.paste, onPaste, true)
          for (const type of DSH.clipboardOut) card.addEventListener(type, onCopy)
          return () => {
            card.removeEventListener(DSH.compositionEnd, onComposed, true)
            card.removeEventListener(DSH.keydown, onKey, true)
            card.removeEventListener(DSH.click, onClick, true)
            card.removeEventListener(HISTORY.beforeInput, onHistory, true)
            card.removeEventListener(DSH.paste, onPaste, true)
            for (const type of DSH.clipboardOut) card.removeEventListener(type, onCopy)
          }
        }, [anchor, inputActions])
        return latest.current
      }

      /**
       * The dock (v2 ①, v3 ⑤): closed, the pile line (the waiting count, the front's tag and title, three
       * mini tabs); open, the answer window over the conversation. In a Fishball conversation in the deck's
       * scope (main's or a Project's) it always draws a hidden seat, from which it intercepts DSH's sends
       * (useSendIntercept), open or closed, card or none. A task conversation has no deck.
       */
      function makePile(rootDeck) {
        // WeakMap: an evicted task controller's cached Window type does not keep it alive.
        const windows = new WeakMap()
        /** The open-window component for one viewing conversation's controller (stable component type per controller). */
        const windowFor = (deck) => {
          let Window = windows.get(deck)
          if (Window === undefined) { Window = makeWindow(deck); windows.set(deck, Window) }
          return Window
        }
        /** The closed pile's line, or null with nothing waiting and no sent note. */
        function pileLine(deck, { copy, lang, health, state, frame, shown, pile, viewer }) {
          // While expanded the sheet owns the live queue line and its controls, not the inert origin (Window).
          const status = state.open ? null : queueLine(deck, { copy, frame, state, health, viewer })
          if (!shown.length && !status) return null
          const front = shown[0]
          return h('div', { className: kit.css.dock, [HOOK.pile]: true, [HOOK.stale]: health === kit.HEALTH.live ? undefined : health },
            status,
            // While expanded the sheet owns the live retry control, not this inert origin.
            state.open ? null : h(kit.StreamNotice, { health, lang }),
            front ? h('button', {
              ref: pile, type: 'button', className: C.pile, [A.kind]: front.kind, 'aria-label': copy.open, [HOOK.toggle]: true,
              [A.arrived]: state.arrived ? true : undefined, onClick: deck.open,
            },
            h('span', { className: C.miniTabs, 'aria-hidden': true }, shown.slice(0, LAYOUT.maxBack.single).map((entry) => h('i', { key: entry.key, [A.kind]: entry.kind }))),
            h('span', { className: C.tag }, copy['kind.' + front.kind]),
            state.arrived ? h('span', { className: C.dot, 'aria-hidden': true }) : null,
            h('span', { className: C.label }, copy.waiting, ' ', h('span', { className: C.count, [HOOK.pileCount]: shown.length }, '· ' + (shown.length > ASKS_UI.badgeMax ? ASKS_UI.badgeMax + '+' : shown.length))),
            h('span', { className: C.peek }, tabTitle(front, copy)),
            h('span', { className: C.chevron, 'aria-hidden': true }, h(Chevron, { way: 'up' }))) : null)
        }
        return function FishballAsks({ sessionId, renderSlot, inputActions, useInput }) {
          const deck = rootDeck.forSession(sessionId)
          const Window = windowFor(deck)
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          // Whether the stream can answer at all in this conversation's scope (main all / Project subtree / task none);
          // a closed round locks only its own cards (the window's `locked`).
          const viewer = viewerOf(frame, sessionId)
          const own = viewer.kind !== V.none
          const live = health === kit.HEALTH.live && readyFor(frame, viewer)
          // A new entry while the deck is closed lights the amber dot until it opens (v2 ①); never the
          // first frame of a newly shown conversation.
          const seen = React.useRef(null)
          const pile = React.useRef(null)
          const [anchor, setAnchor] = React.useState(null)
          const composer = useSendIntercept(deck, { inputActions, useInput }, anchor, { sessionId, own, active: live && own, note: copy.posting })
          useDraftBinding(deck, composer, inputActions, state)
          useSendLabel(deck, anchor, composer, state, copy)
          React.useEffect(() => {
            const keys = new Set(entries.map(({ key }) => key))
            const previous = seen.current
            seen.current = { sessionId, keys, live }
            const fresh = previous?.sessionId === sessionId && previous.live && live && [...keys].some((key) => !previous.keys.has(key))
            if (fresh && !deck.store.get().open) { deck.store.set({ arrived: deck.store.get().arrived + 1 }); kit.motion.pop(pile.current) }
          })
          if (!own) return null
          // The same seat whatever is drawn beside it, so the interception's listeners stay where they are.
          return h(React.Fragment, null, h('span', { ref: setAnchor, hidden: true }),
            state.open ? h(Window, { sessionId, renderSlot, composer, pileLine: (args) => pileLine(deck, args) }) : pileLine(deck, { copy, lang, health, state, frame, shown, pile, viewer }))
        }
      }

      const NO_SIZE = Object.freeze({ width: 0, height: 0, under: null })
      /**
       * Brings the scroll area's scroll position within its content now, as the browser itself does only later
       * (Chromium clamps it in the next frame's lifecycle, not in a forced layout). When content shrinks DSH's composer seat
       * is sticky to the scroll area's floor, but with the stale, too-large position it sits that much higher, and
       * the window measured from it then (660px) grew one frame later (713px). Written only past the end, so a scroll
       * in progress elsewhere is never touched; the write fires a scroll event, which measures again (no change).
       */
      function settleScroll(scroller) {
        const end = scroller ? scroller.scrollHeight - scroller.clientHeight : 0
        if (scroller && scroller.scrollTop > end) scroller.scrollTop = end
      }
      const UNDER_FIELDS = Object.freeze(['left', 'inset', 'width', 'height', 'crown', 'base', 'radius'])
      const sameUnder = (a, b) => a === b || (a !== null && b !== null && UNDER_FIELDS.every((field) => a[field] === b[field]))
      const sameSize = (a, b) => a.width === b.width && a.height === b.height && sameUnder(a.under, b.under)
      /**
       * Where the expanded card's frame runs on under DSH's composer (item 3, the owner, 2026-12-12: the composer
       * reads as part of the card), in px: from the window's bottom edge (the seat's base, where the card's body ends)
       * down past the composer card's bottom edge, the composer card's own width plus the outset on each side,
       * measured from the composer card itself (M3: DSH's composer may be narrower than the window's content, or off
       * its centre, at any width). `left`, its left edge in the seat; `inset`, the same edge from the sheet's
       * content box, where the card stack takes it (so the card's edges and the frame's are one line); `width`;
       * `height`. Only horizontal client rects of the sheet are read: the window slides open by a vertical
       * transform. Null without a composer card. It never reaches past the conversation scroll area's visible bottom
       * edge (`scroller`): beyond it the frame would add to the scroll area's overflow, so its own height could show
       * or hide a scrollbar, resize what the window measures, and measure again within one frame.
       */
      function underFrameOf(root, sheet, composerCard, scroller) {
        if (!composerCard || !sheet) return null
        const outset = LAYOUT.underFrame.outsetPx
        const seat = root.getBoundingClientRect()
        const card = composerCard.getBoundingClientRect()
        // DSH may insert several filled docks (Todo, queue, etc.) in separate display:contents
        // slots. Measure the intervening boxes, not a particular plugin or a fixed stack gap.
        const docks = root.ownerDocument.createRange()
        docks.setStartAfter(root)
        docks.setEndBefore(composerCard)
        const panels = docks.getBoundingClientRect()
        const crown = panels.height ? Math.min(card.top, Math.max(seat.bottom, panels.top)) : card.top
        const visibleBottom = scroller ? scroller.getBoundingClientRect().top + scroller.clientTop + scroller.clientHeight : Infinity
        const bottom = Math.min(card.bottom + outset, visibleBottom)
        // The sheet's padding is the layout's side, which the narrow breakpoint changes (measured again then: M4).
        const content = sheet.getBoundingClientRect().left + sheet.clientLeft + (parseFloat(getComputedStyle(sheet).paddingLeft) || 0)
        const edge = card.left - outset
        return Object.freeze({
          left: Math.round(edge - seat.left), inset: Math.round(edge - content), width: Math.round(card.width + 2 * outset),
          height: Math.max(0, Math.round(bottom - seat.bottom)),
          crown: crown - seat.bottom, base: card.bottom - seat.bottom,
          // A dock need not share the composer's corner rounding. Keep the returns outside its box.
          radius: crown < card.top ? 0 : parseFloat(getComputedStyle(composerCard).borderRadius) || 0,
        })
      }
      /** The stack's own box: its tab band (v4 ④), and over the frame under the composer, the frame's edges (M3). */
      const stackStyle = (geometry, under) => ({ paddingTop: geometry.reserve + 'px', ...(under ? { width: under.width + 'px', marginLeft: under.inset + 'px' } : {}) })
      function Sleeve({ frame, kind, refs }) {
        const edge = LAYOUT.edgePx
        const x = LAYOUT.underFrame.outsetPx - edge / 2
        return h('svg', { className: C.under, [A.kind]: kind, 'aria-hidden': true,
          style: { left: frame.left + 'px', width: frame.width + 'px', height: frame.height + 'px' } },
          h('path', { ref: refs.outline }),
          h('rect', { ref: refs.seal, x, y: frame.crown - edge / 2, width: frame.width - 2 * x,
            height: frame.base - frame.crown + edge, rx: frame.radius + edge / 2, fill: 'none' }))
      }

      // While the returns travel around DSH, the seal already describes the native stack,
      // including the gaps between panels. Count it only for dismissal, never for selection.
      function inSleeve(refs, event) {
        const path = refs.outline.current
        if (!path || (event.type === DSH.click && event.detail === 0)) return false
        const box = path.ownerSVGElement.getBoundingClientRect()
        const point = new DOMPoint(event.clientX - box.left, event.clientY - box.top)
        return path.isPointInFill(point) || path.isPointInStroke(point) || refs.seal.current.isPointInFill(point)
      }

      function measureSleeve(refs, frame) {
        const origin = refs.outline.current.ownerSVGElement
        const pile = refs.pile.current
        const front = refs.stack.current.querySelector('.' + C.front + ':not(.' + C.ghost + ')')
        // Layout coordinates stay fixed while the clock translates the contents inside the outline.
        const stack = M.rel(refs.stack.current, origin)
        const tab = front.querySelector(TAB)
        const top = stack.top + front.offsetTop + front.querySelector('.' + C.body).offsetTop
        return { frame, top, band: top - stack.top, tab: { top: stack.top + front.offsetTop, width: tab.offsetWidth },
          bar: M.rel(pile, origin), mini: M.rel(pile.querySelector('.' + C.miniTabs + ' i'), origin) }
      }

      function paintSleeve(refs, geometry, pose) {
        const shape = M.sleeveShape(geometry, pose)
        refs.outline.current.setAttribute('d', shape.path)
        refs.seal.current.style.opacity = shape.joined ? String(1 - pose.seal) : 0
        const style = refs.root.current.style
        const px = (value) => value + 'px'
        style.setProperty('--fb-morph', pose.morph)
        style.setProperty('--fb-pile-text', pose.text)
        style.setProperty('--fb-tab-text', pose.label)
        style.setProperty('--fb-content', pose.content)
        style.setProperty('--fb-rise', px(shape.dy))
        // Slide the pile out from behind the opaque front instead of fading its strokes and labels
        // against the transcript. Keep the upper band open for tabs; the backs already have
        // their own depth inset, so CSS clips only the excess beyond the moving sides.
        const backs = Math.max(0, shape.dy) + geometry.band * (1 - pose.label)
        const bottomClip = (offset) => px(Math.max(0, offset - shape.floor + LAYOUT.edgePx))
        style.setProperty('--fb-backs', px(backs))
        style.setProperty('--fb-back-clip', bottomClip(backs))
        style.setProperty('--fb-side-clip', px(shape.left + LAYOUT.edgePx))
        style.setProperty('--fb-corner', px(shape.radius))
        style.setProperty('--fb-bottom-clip', bottomClip(shape.dy))
      }

      // One clock owns every moving edge. Resize updates only the endpoints; a reversal starts at the last pose.
      function useSleeve(refs, frame, closing, finish) {
        const geometry = React.useRef(null)
        const pose = React.useRef()
        React.useLayoutEffect(() => {
          if (!frame) return
          geometry.current = measureSleeve(refs, frame)
          if (pose.current) paintSleeve(refs, geometry.current, pose.current)
        })
        React.useLayoutEffect(() => {
          if (!frame) { if (closing) finish(); return }
          const from = pose.current
          const sheet = refs.sheet.current
          const motion = closing ? MOTION.close : MOTION.open
          sheet.setAttribute(HOOK.opening, '')
          return M.run(motion.ms, (t) => {
            pose.current = M.sleevePose(!closing, t * MOTION.msPerSecond, from)
            paintSleeve(refs, geometry.current, pose.current)
          }, () => {
            sheet.removeAttribute(HOOK.opening)
            if (closing) finish()
          })
        }, [Boolean(frame), closing])
      }

      // Only core's live frame counts accepted answers. A retry stays reachable even
      // when the last card has already left the frame or only passive rows remain.
      function queueLine(deck, { copy, frame, state, health, viewer }) {
        const { pending, finishing, closedDecks } = state
        // Every issuer's held answers in this conversation's scope (C03): one line for the deck, whoever they answer.
        const count = queuedOf(frame, viewer)
        const failed = failedOf(state)
        // Main's round missing is the old refresh hint; a Project conversation's frame has no main deckId by
        // design and its rounds live in `decks`, so it must not show the hint.
        const refresh = viewer.kind === V.all && !frame.deckId && health === kit.HEALTH.live
        if (!count && !failed && !finishing && !refresh) return null
        const note = refresh ? copy.refresh : finishing ? copy.closing : failed ? (pending.body ? copy.uncertain : copy.closeFailed) : null
        return h('div', { className: C.sentLine, role: 'status', [HOOK.queued]: count },
          count ? h('span', null, copy.queued(count)) : null,
          note ? h('span', null, note) : null,
          // The only control here: held answers go out by themselves (closeHeldRound), never by a press.
          failed && !refresh && !closedDecks.includes(pending.deckId) ? h(kit.ui.Button, {
            type: 'button', size: 'sm', variant: 'outline', disabled: health !== kit.HEALTH.live,
            [HOOK.retry]: true, onClick: deck.retry,
          }, copy.retry) : null)
      }

      /**
       * PS1-WORKER: what a card's Project chip asks of the Fishball page's view service (ASKS_UI.pageView), read on use: the
       * live Project record the board synced there (its current name and icon), the icon as the page draws it, and the
       * open of a Project session, which the page validates before showing it (never a route of the deck's own). Without
       * the service the chip shows the frame's name and no icon, and offers no open.
       */
      function projectPort(ctx) {
        const view = () => { try { return ctx.get(ASKS_UI.pageView) } catch { return undefined } }
        return Object.freeze({
          record: (projectId) => view()?.projectRecord?.(projectId),
          icon: (project) => view()?.projectIcon?.(project, ASKS_UI.icon.project),
          follow: (listener) => view()?.onProjects?.(listener),
          canOpen: () => typeof view()?.openProjectSession === 'function',
          open(project, name, icon) {
            try { void Promise.resolve(view()?.openProjectSession?.({ projectId: project.id, sessionId: project.sessionId, ...(name ? { name } : {}), ...(icon ? { icon } : {}) })).catch(() => {}) } catch { /* the page refused: nothing opens */ }
          },
        })
      }

      /** The open window, drawn in the dock above DSH's composer (no takeover: the composer stays visible). */
      function makeWindow(deck) {
        const projects = projectPort(deck.ctx)
        /** `composer`: DSH's composer draft and whether DSH would take an edit now, as the pile's interception reads them. */
        return function FishballAskDeck({ sessionId, renderSlot, composer, pileLine }) {
          const { lang, labels, copy, frame, health, state, shown } = useDeckView(deck, sessionId)
          const viewer = viewerOf(frame, sessionId)
          const stale = health !== kit.HEALTH.live
          // Main's deck needs its own deckId; a Project conversation's frame has none and answers via its decks.
          const ready = readyFor(frame, viewer)
          const status = queueLine(deck, { copy, frame, state, health, viewer })
          const refs = { root: React.useRef(null), sheet: React.useRef(null), stack: React.useRef(null), ghosts: React.useRef(null), scroll: React.useRef(null),
            pile: React.useRef(null), outline: React.useRef(null), seal: React.useRef(null) }
          const [size, setSize] = React.useState(NO_SIZE)
          const remeasure = React.useRef(null)
          const [zoom, setZoom] = React.useState(null)
          const narrow = size.width > 0 && size.width < ASKS_UI.narrowPx
          const geometry = stackGeometry(size.width, narrow, LAYOUT)

          // v5 ①: the window reaches from the top of the conversation's scroll area (the page header's
          // bottom) down to the dock: measured from the page, never from the card (v4 ④), but never taller
          // than a reading height (LAYOUT.maxSheetPx): above it the conversation shows as it is.
          // The dock also MOVES without resizing, so sizes alone are not enough: DSH's composer grows with its draft, and the
          // scroll area clamps its scrollTop to the shorter content only after this effect has measured
          // (seen in the lab: the root sat 63px high here, more with a tall draft). The seat then lands lower
          // with no size change, so a window measured before that stayed too short with the transcript
          // showing above it. The clamp, like any scroll of the scroll area, fires a scroll event there. Each measure
          // applies that clamp itself first (settleScroll), so the first one, before the first paint, is already final.
          React.useLayoutEffect(() => {
            const root = refs.root.current
            const scroller = root?.closest(ASKS_UI.scrollBody)
            // The frame under the composer follows DSH's composer card (it grows with the draft), found again on every
            // measure: DSH may replace or remove it while the window is open, and with none there is no frame.
            let composerCard = null
            const followComposer = () => {
              const card = composerCardNear(root)
              if (card === composerCard) return
              if (composerCard) observer?.unobserve(composerCard)
              if (card) observer?.observe(card)
              composerCard = card
            }
            const measure = () => {
              followComposer()
              settleScroll(scroller)
              const top = scroller ? scroller.getBoundingClientRect().top : 0
              const next = {
                width: root.clientWidth, height: Math.min(LAYOUT.maxSheetPx, Math.max(0, Math.round(root.getBoundingClientRect().bottom - top))),
                under: underFrameOf(root, refs.sheet.current, composerCard, scroller),
              }
              // Unchanged: keep the state, so scrolling under the open window does not re-render it. The first measure
              // always replaces NO_SIZE, which means "not measured yet" (the slide-open waits for it).
              setSize((now) => (now !== NO_SIZE && sameSize(now, next) ? now : next))
            }
            // A size change measures one task later, never inside the observer's own delivery: a measure resizes the
            // window and the frame under the composer, and in a scroll area without a stable gutter the frame's old
            // height after a pure move can show or hide a scrollbar, so a write inside the delivery would resize what
            // is observed again within the same frame (a ResizeObserver loop).
            let pending
            const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { clearTimeout(pending); pending = setTimeout(measure) }) : null
            remeasure.current = measure
            measure()
            observer?.observe(root)
            if (scroller) observer?.observe(scroller)
            // Approach D: DSH's composer below the dock grows with the answers' block, which lifts the dock
            // without resizing it; the composer band it sits in (an ancestor) does resize, so every ancestor
            // up to the scroll area is watched too (seen in the lab: the window's head went under the page header).
            for (let box = root.parentElement; box && box !== scroller; box = box.parentElement) observer?.observe(box)
            scroller?.addEventListener('scroll', measure, { passive: true })
            addEventListener('resize', measure)
            return () => { observer?.disconnect(); clearTimeout(pending); scroller?.removeEventListener('scroll', measure); removeEventListener('resize', measure); remeasure.current = null }
          }, [])
          React.useLayoutEffect(() => {
            Object.assign(deck.view, { root: refs.root.current, sheet: refs.sheet.current, stack: refs.stack.current, ghosts: refs.ghosts.current })
          })
          React.useEffect(() => () => { Object.keys(deck.view).forEach((key) => { deck.view[key] = null }) }, [])
          // A click outside the cards, the image viewer and DSH's composer closes the window (INSIDE; the owner,
          // 2026-12-11, replacing the collapse button). Listened in the capture phase on the document, so a handler
          // that stops the click cannot keep the window open, and the click that opened it (already past the
          // document) never closes it. Only clicks in the page's own tree count: a floating layer DSH portals to the
          // body (a composer menu, a tooltip) belongs to the control that opened it, not to "outside".
          // The press and the release count too (the owner, 2026-12-13): a drag between two places fires its click on
          // their common ancestor, outside even when one end is in a card (a text selection released past the card, a
          // press beside it released on it), so a click closes only when its press and its release were both outside
          // as well. A click with no pointer before it (one from the keyboard) is judged by its own target.
          React.useEffect(() => {
            const page = appRootOf(refs.root.current)
            const outside = (event) => event.target instanceof Element && page?.contains(event.target)
              && event.target.closest(INSIDE) === null && !inSleeve(refs, event)
            // Whether the last press and release were outside; null: none since the last click.
            const ends = { press: null, release: null }
            const onPress = (event) => { ends.press = outside(event); ends.release = null }
            const onRelease = (event) => { ends.release = outside(event) }
            const onClick = (event) => {
              const pointerOutside = ends.press === true && ends.release === true
              const close = (event.detail === 0 || pointerOutside) && outside(event)
              ends.press = null
              ends.release = null
              if (close) deck.close()
              // Only a hit on the moving path reverses the clock. Native Send already owns
              // the restored chat draft and must never reopen a question during capture.
              else if (deck.store.get().closing && event.target === refs.outline.current) deck.open()
            }
            // Escape dismisses the innermost thing that has a local meaning for it; the deck closes only when
            // nothing more local claims it (the owner, 2026-12-15). Two claims, no list of element kinds:
            // (a) something closer already handled it (prevented, or stopped: a handler that stopped it before
            //     the document never reaches this bubble listener, one on the document leaves cancelBubble set);
            // (b) the focus is where Escape edits or composes (any editable or text-entry role), so Escape while
            //     typing an answer in DSH's editor never closes the deck under it. The deck's Close button stays.
            const claimed = (event) => event.defaultPrevented || event.cancelBubble
            const editing = ({ isComposing, keyCode, target }) => isComposing || keyCode === ASKS_UI.imeKeyCode
              || target?.isContentEditable === true || !!target?.closest?.(DSH.editable)
            // Claim (a) for DSH's floating layers that close on Escape without marking it: snapshot them on
            // capture, as a menu can disappear synchronously while consuming this very Escape.
            let reserved = null
            const reserve = (event) => { if (event.key === DSH.escape && document.querySelector(DSH.overlay)) reserved = event }
            const onKey = (event) => {
              if (event.key !== DSH.escape || event === reserved || event.repeat || claimed(event) || editing(event)) return
              if (event.target !== document.body && event.target !== document && !page?.contains(event.target)) return
              event.preventDefault()
              deck.close()
            }
            const listeners = [[DSH.pointerDown, onPress], [DSH.pointerUp, onRelease], [DSH.click, onClick], [DSH.keydown, reserve]]
            listeners.forEach(([type, listener]) => document.addEventListener(type, listener, true))
            document.addEventListener(DSH.keydown, onKey)
            return () => {
              listeners.forEach(([type, listener]) => document.removeEventListener(type, listener, true))
              document.removeEventListener(DSH.keydown, onKey)
            }
          }, [])

          // Motion of the last change (consumed once): FLIP of the layers, drops; arrivals float in.
          // A motion stored before this window mounted belongs to a window that is gone (its drop copies
          // were cut from that DOM): it counts as played, or closing right after an answer and reopening
          // would replay the answered card's exit (the owner, 2026-12-11).
          const played = React.useRef(state.motion?.seq ?? 0)
          const rendered = React.useRef(null)
          React.useLayoutEffect(() => {
            const stack = refs.stack.current
            if (!stack) return
            const layers = [...stack.querySelectorAll(LIVE_LAYER)]
            const keys = layers.map((element) => element.dataset.key)
            const change = state.motion
            if (change && change.seq !== played.current) {
              played.current = change.seq
              change.drops.forEach((drop, index) => {
                M.slideOut(drop.copy, drop.box, refs.ghosts.current, drop.scrollTop, index * seconds(MOTION.dropChain.stagger), change.drops.length - index)
                // In the page now: its flash starts with its fall (an answered card, leave).
                if (drop.flash) M.flash(drop.copy.querySelector('.' + C.body), C.flash)
              })
              M.pushLayers(layers, stack, change.before, TAB, change.enter, change.surface ? MOTION.surface : MOTION.enter)
            } else if (rendered.current) {
              // v6 ②: a tab that comes in from behind (a new question) floats up and fades in.
              const fresh = layers.filter((element) => !rendered.current.has(element.dataset.key))
              fresh.forEach((element) => M.floatIn(element))
            }
            rendered.current = new Set(keys)
          })

          // The expanded card (expandedKeyOf), never a front of the window's own reckoning.
          const front = shown.find((entry) => entry.key === expandedKeyOf(state))
          const frontKey = front?.key
          React.useLayoutEffect(() => deck.fronted(frontKey), [frontKey])
          // A closed round, or none named yet, locks only its own issuer's cards (C03): another issuer's card stays answerable.
          const roundLocked = front?.answerable === true && (!front.deckId || state.closedDecks.includes(front.deckId))
          // A Project conversation has no main deckId: only its front card's own issuer round locks it (roundLocked).
          const locked = stale || !ready || state.closing || roundLocked || state.pending !== null || state.finishing
          // A projected review owns a question slot; a contributed review uses the owner's chat.
          // Until the composer is rebound, never show the previous slot's draft on the new front.
          const text = deck.boundTo(front?.row ? ASKS_UI.home : frontKey) ? composer.draft : ''
          // Marks the edges with content hidden beyond them, so each shows its fade (style part, FADE_EDGES): above
          // only once scrolled down, so a card at its top shows its first line unfaded; below until its end.
          const markMore = () => {
            const scroll = refs.scroll.current
            if (!scroll) return
            scroll.parentElement.toggleAttribute(A.moreAbove, scroll.scrollTop > ASKS_UI.moreEpsilonPx)
            scroll.parentElement.toggleAttribute(A.more, scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - ASKS_UI.moreEpsilonPx)
          }
          // A card always opens at its top, message first (v5 ③).
          React.useLayoutEffect(() => {
            if (refs.scroll.current) refs.scroll.current.scrollTop = 0
            markMore()
          }, [frontKey])
          React.useLayoutEffect(markMore)

          // Hover (v9 ①) on the card's own tab and body only: the layer box takes no pointer (style part).
          const hoverOn = React.useMemo(() => ({
            over(event) {
              const layer = event.currentTarget
              if (layer.hasAttribute(A.hover)) return
              deck.clearHover(false)
              layer.setAttribute(A.hover, '')
            },
            out(event) {
              const layer = event.currentTarget
              if (event.relatedTarget && layer.contains(event.relatedTarget)) return
              layer.removeAttribute(A.hover)
            },
            select(depth) {
              // A visible back tab can sit outside the front path, including on the way down.
              if (deck.store.get().closing) deck.open()
              deck.rotate(depth)
            },
          }), [])

          /** Core's refusal of the last send: about an approval's request in the card's own words, else as everywhere on the page. */
          const refusedWords = (reply) => (front.card.approval && Object.hasOwn(copy.approval.refused, reply.body?.reason ?? '')
            ? copy.approval.refused[reply.body.reason] : kit.refusalText(reply, lang))
          const backs = shown.filter((entry) => entry !== front).slice(0, geometry.max)
          const renderRow = (row) => renderSlot?.(ASKS_UI.rowSlot, { row, stale, expanded: true, refresh: deck.stream.refresh }, { only: row.source })
          const under = front ? size.under : null
          useSleeve(refs, under, state.closing, deck.finish)
          // A new size is measured again as soon as its own layout is in, before the paint: drawing it can move the
          // page under the window while no observed box resizes, or resizes it only for the observers' next task (a
          // frame under the composer as wide as the column can add a scroll bar that lifts the seat: 718 → 713px on
          // the first frames, tester 2026-12-13; crossing the narrow breakpoint changes the sheet's side padding,
          // where the stack's measured inset starts, M4). An unchanged measure keeps the state, so it settles at once;
          // LAYOUT.settleMeasures bounds it within one task.
          const settles = React.useRef(0)
          React.useLayoutEffect(() => {
            if (size === NO_SIZE) return
            if (settles.current === 0) setTimeout(() => { settles.current = 0 })
            settles.current += 1
            if (settles.current <= LAYOUT.settleMeasures) remeasure.current?.()
          }, [size])
          return h('div', { ref: refs.root, className: C.seat, [A.narrow]: narrow || undefined, [HOOK.deck]: true, [HOOK.stale]: stale ? health : undefined },
            front ? h('div', { className: C.origin, 'aria-hidden': true, inert: true },
              pileLine({ copy, lang, health, state, frame, shown, pile: refs.pile, viewer })) : null,
            under ? h(Sleeve, { kind: front.kind, frame: under, refs }) : null,
            h('section', { ref: refs.sheet, className: C.sheet, [A.under]: under ? true : undefined, style: { height: size.height + 'px' }, 'aria-label': copy.waiting },
              h(kit.StreamNotice, { health, lang }),
              front ? null : status,
              // The band for the tabs is reserved for the most cards this width shows (v4 ④): the front card's top never moves.
              h('div', { ref: refs.stack, className: C.stack, [A.pair]: geometry.pair || undefined, style: stackStyle(geometry, under) },
                [...backs].reverse().map((entry) => {
                  const depth = backs.indexOf(entry) + 1
                  return h(BackLayer, { key: entry.key, entry, depth, geometry, copy, on: hoverOn })
                }),
                front ? h(FrontCard, {
                  key: front.key, entry: front, copy, lang, labels, status, text, chosen: deck.chosenOf(front.key), locked: locked || state.posting !== null,
                  tip: state.pickWarning?.key === front.key ? state.pickWarning : null,
                  refused: state.refused[front.key] ? refusedWords(state.refused[front.key]) : undefined, scroll: refs.scroll, onScroll: markMore,
                  reviewed: state.reviewed, onReviewed: deck.review,
                  // A pick rewrites DSH's draft, so never while DSH holds it for a send (it restores it on a failure).
                  // After any option click the keyboard is in DSH's composer (focusComposer), whether the pick was
                  // written or only its tooltip shown.
                  onPick: (index) => { if (composer.editable) { deck.pick(index, text); focusComposer(refs.root.current) } }, onSkip: deck.skip, onZoom: setZoom, renderRow, projects,
                }) : null,
                h('div', { ref: refs.ghosts, className: C.ghosts })),
              h(ImageViewer, { image: zoom, onClose: () => setZoom(null) })))
        }
      }

      return { createDeck, makePile, tabTitle }
    }
    return { part }
  },
})
