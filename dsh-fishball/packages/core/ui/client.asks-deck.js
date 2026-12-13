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
 *   no card expanded every send is DSH's own. The composer's images and files ride with the answer. An
 *   option click writes its label into DSH's composer.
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
      const { entriesOf, pickChoice, holdsChoice, composerDraftOf, documentOf, draftOf, EMPTY_DRAFT, clearsTyping, wireAnswerOf, skipAnswerOf, answerBodyOf, answersAlike, overLimitOf, visibleOrderOf, expandedKeyOf, rotated, stackGeometry, BackLayer, FrontCard, ImageViewer, tabTitle } = kit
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
      /**
       * How a draft the composer is done with leaves it (the deck's settleCleanup), per kind: `ready(now)`, whether its
       * conversation's composer, shown, can be cleaned up now, and `clears(now, draft)`, whether anything leaves it.
       * - `sent`: a taken answer's draft (N-H1). What was sent leaves (its text while still shown exactly, its
       *   attachments still there); it waits until DSH takes an edit again, and is never dropped unseen.
       * - `gone`: the draft of a card that left the deck (H1, N-H2), judged as soon as its composer is shown: it leaves
       *   only while DSH would take an edit and the composer is at the revision the card last saw; content typed since
       *   (with the card off screen) keeps it all, and attachments added since stay anyway (clearComposer).
       */
      const CLEANUP = Object.freeze({
        sent: Object.freeze({ ready: (now) => now.editable, clears: () => true }),
        gone: Object.freeze({ ready: () => true, clears: (now, draft) => now.editable && now.draftRev === draft.draftRev }),
      })

      /** The deck's shared model: one frame stream, one store, one press store, for both slot trees. */
      function createDeck({ ctx }) {
        const stream = kit.topicStream({ topic: kit.topic.asks, initial: NO_FRAME, valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards) })
        const store = kit.deckStore()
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
            if (steps >= MOTION.dropChain.minSteps) enter[target] = (drops.length - 1) * gap + seconds(O.ms) * MOTION.dropChain.targetAfter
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
        const liveRound = () => {
          const { health, frame } = stream.get()
          return health === kit.HEALTH.live && frame.managerSessionId === store.get().draftScope
            && frame.deckId && frame.deckId !== store.get().closedDeck ? frame : null
        }
        const accepted = (reply) => reply?.status === ASKS_UI.http.ok && reply.body?.ok === true && typeof reply.body.closed === 'boolean'
        const refused = (reply) => reply?.body?.ok === false && (reply.status === ASKS_UI.http.ok || ASKS_UI.http.refusals.includes(reply.status))
        const closeIntent = ({ sessionId, deckId }) => ({ sessionId, deckId, close: true })

        // Only an explicit dismissal creates a close intent. The body must be replayed
        // first if the answer response was lost, even when its card has disappeared.
        async function finish() {
          const { pending, posting, finishing } = store.get()
          const round = liveRound()
          if (!pending?.close || pending.body || posting || finishing || !round) return false
          const { sessionId, deckId } = pending
          if (round.deckId !== deckId) {
            store.set({ pending: null })
            return true
          }
          store.set({ finishing: true })
          const reply = await kit.press(ASKS_UI.deckClose, { sessionId, deckId })
          if (store.get().pending !== pending) return accepted(reply)
          const done = accepted(reply)
          store.set({ finishing: false, pending: done ? null : pending,
            closedDeck: done && reply.body.closed ? deckId : store.get().closedDeck })
          return done
        }

        /** One send guard spans attachment capture, optimistic removal and durable acceptance.
         * Replays bypass capture: a new attachment receipt or even a changed option label
         * would no longer have the original request hash. */
        async function post(kind, prepare, draft = null, retry = null) {
          const key = retry?.key ?? frontKey()
          const entry = entryOf(key)
          const round = liveRound()
          const state = store.get()
          if (!round || state.posting || state.pending !== retry || state.finishing) return false
          if (!retry && (!entry?.answerable || !entry.card.version || entry.deckId !== round.deckId
            || (kind === EXIT.skip && entry.card.requiresAnswer))) return false
          const { sessionId, deckId } = retry ?? { sessionId: round.managerSessionId, deckId: round.deckId }
          const posting = Object.freeze({ key, sessionId, deckId })
          store.set({ posting, pickWarning: null })
          let taken = false
          let reply
          try {
            holdComposer(sessionId, true)
            if (retry && entry && entry.deckId === deckId && entry.card.version === retry.body.cards[0].version) {
              store.set({ sending: Object.freeze([...state.sending, key]) })
            } else if (!retry) {
              const body = await prepare(entry)
              if (!body || store.get().posting !== posting || liveRound()?.deckId !== deckId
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
              store.set({ pending: !closed && pending.close ? closeIntent(pending) : null,
                closedDeck: closed ? deckId : store.get().closedDeck })
              if (taken && draft && boundTo(key)) cleanUp(CLEANUP.sent, key, draft)
              if (closed && pending.close) hide()
            }
          } finally {
            try { holdComposer(sessionId, false) } finally {
              if (store.get().posting === posting) {
                if (reply) store.posted(key, taken ? null : reply)
                else store.set({ posting: null })
                retireGone()
                const pending = store.get().pending
                if (pending?.close) {
                  hide()
                  if (!pending.body) await finish()
                } else if (taken && !visibleOrder().length) closeAfter()
              }
            }
          }
          return taken
        }
        const retry = () => {
          const { pending } = store.get()
          return pending?.body ? post(null, null, pending.draft, pending) : finish()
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
         * retract the payload already sent, and a taken answer's cleanup then leaves only what is still there
         * (clearComposer). A blocked editor loses the keyboard,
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
         * experience, images included): never blank, never over the question's bound (the card shows the bound; its
         * provider would refuse it anyway). Only a composer bound to the expanded card answers it (M1). Serializing
         * takes a moment (inside the post's guard, N-M1), so the answer goes only as captured: to the card it was
         * typed for, from a composer still bound to it and still holding exactly the captured draft (the one check
         * that holds: DSH's block does not hold every change, see holdComposer); else nothing is posted. Once core took the answer,
         * what was sent leaves the composer (`CLEANUP.sent`), which then belongs to no card.
         */
        async function capture(composer) {
          const key = frontKey()
          const question = entryOf(key)?.question
          const text = composer.draft
          if (!question || !boundTo(key) || text.trim() === '' || overLimitOf(question, text) > 0) return false
          const sent = snapshotOf(composer)
          const chosen = chosenOf(key)
          return post(EXIT.answer, async (entry) => {
            const attachments = await attachmentsOf(sent.attachmentIds)
            if (attachments === undefined || !boundTo(key) || !holdsDraft(port?.read(), sent)) return undefined
            return answerBodyOf(entry, wireAnswerOf(entry.question, text, chosen), attachments)
          }, sent)
        }
        const skip = () => post(EXIT.skip, (entry) => answerBodyOf(entry, skipAnswerOf(entry.question)))

        /**
         * Whether DSH's composer holds the draft of card `key` (M1, 2026-12-12): the one check before the composer's
         * text answers a card or a pick rewrites it. A composer still bound to another card (the switch has not
         * rebound it yet: DSH held the draft for a send of its own, or a post is in flight) answers nothing.
         */
        const boundTo = (key) => key != null && store.get().draftKey === key
        /** The card whose draft DSH's composer should hold now: the expanded question, else none (null). */
        const draftSlot = () => expandedQuestion()?.key ?? null
        /**
         * DSH's composer of the manager's conversation as the deck reaches it outside a render (H1, H2): `read()`, its
         * latest state (useComposerState, with its conversation `sessionId`), `actions`, DSH's public input face,
         * `note`, the placeholder of its block while an answer posts, and `anchor`, the dock entry's seat beside it
         * (composerCardNear). Connected by the dock entry (useSendIntercept) only while that conversation is shown;
         * null without one. A cleanup waiting for this conversation's composer runs once it is back, before any
         * binding (bindComposer, noteComposer: N-H1).
         */
        let port = null
        const connect = (next) => { port = next; return () => { if (port === next) port = null } }
        /**
         * The draft the bound card last saw (H1, N-H2): a snapshot (snapshotOf) of DSH's composer while it was bound
         * to `key` and that card was expanded, so the content at that revision, and those attachments, are the card's.
         * What is typed or attached with the card off screen (the window closed) is not the card's to discard; DSH's
         * revision does not move on an attachment's change, hence the attachment ids of its own. Runtime only.
         */
        let owned = null
        const own = (key, composer) => { owned = Object.freeze({ key, ...snapshotOf(composer) }) }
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
        /**
         * Writes `draft` (draftOf) as DSH's whole composer draft, its chips as chips (documentOf), behind the undo fence.
         * A plain text the composer already shows without chips changes no content, so DSH's revision will not move
         * for noteComposer to learn: the fence takes the current one at once (else redo stayed held on that card).
         */
        function writeDraft(draft) {
          const now = port.read()
          const same = now.draft === draft.text && now.occurrences.length === 0 && !now.claim && documentOf(draft) === draft.text
          fence = { sessionId: now.sessionId, text: draft.text, rev: same ? now.draftRev : null }
          port.actions.setDraft(documentOf(draft))
        }
        /**
         * Whether the undo (`redo` false) or redo gesture would cross the fence: an undo while the composer shows
         * exactly what the deck wrote (its next step back is the previous card's), a redo while nothing changed since
         * the write (its steps are the previous card's). An undo inside the card's own edits passes; one back to a
         * text typed equal to the written one is held too, which costs an undo step and never shows another card's.
         * `now`: the composer the gesture is in (useSendIntercept's reading); another conversation's is never held.
         */
        function historyHeld(redo, now) {
          if (fence === null || now?.sessionId !== fence.sessionId) return false
          return redo ? fence.rev === null || now.draftRev === fence.rev : now.draft === fence.text
        }
        /** Drafts whose card is gone leave for good: the conversation service releases their attachments' browser objects. */
        function releaseAttachments(ids) {
          const conversation = ctx.get(ASKS_UI.conversation)
          for (const id of ids) conversation?.releaseDraftAttachment(id)
        }
        /** Attachments `ids` leave DSH's draft through its input face, which keeps their browser objects. */
        const takeOut = (ids) => { for (const id of ids) port?.actions.removeAttachment(id) }
        /**
         * The sent attachments `ids` leave DSH's draft the way DSH's own composer removes one: through the input
         * face, then the conversation service releases its browser objects (the slot's face does not release).
         */
        function releaseSent(ids) {
          takeOut(ids)
          releaseAttachments(ids)
        }
        /**
         * A `draft` (snapshotOf) DSH's composer, showing `now` and taking an edit, is done with leaves it (L4: the one
         * cleanup of a taken answer and of a gone card's draft): its text only while the composer still shows exactly
         * it (an edit made meanwhile stays), and of its attachments only those still there; attachments added since
         * stay (N-H2).
         */
        function clearComposer(draft, now) {
          if (now.draft === draft.draft) writeDraft(EMPTY_DRAFT)
          releaseSent(draft.attachmentIds.filter((id) => now.attachmentIds.includes(id)))
        }
        /**
         * The one cleanup waiting for its conversation's composer (N-H1), or null: `{kind, key, draft}` (CLEANUP), the
         * draft of card `key` that composer is done with. The composer stays bound to `key` until it ran (the store's
         * binding is not released before), so no card adopts a draft that has not been cleared.
         */
        let cleanup = null
        /** Card `key`'s `draft` (snapshotOf) leaves its conversation's composer as `kind` (CLEANUP) says: now, or once that composer is back. */
        function cleanUp(kind, key, draft) {
          cleanup = Object.freeze({ kind, key, draft })
          settleCleanup()
        }
        /**
         * Runs the waiting cleanup if its conversation's composer is connected and ready for it (its kind's `ready`),
         * then releases the binding. Whether none waits any more: every rebinding and retirement runs it first and
         * waits while it does. A cleanup of a conversation the deck no longer binds (the manager moved to another one:
         * its composer is never the deck's again, so nothing can run there) is dropped, its stored binding released
         * (store.release) so that conversation's draft belongs to no card; what DSH's composer there holds stays.
         */
        function settleCleanup() {
          const job = cleanup
          if (job === null) return true
          if (job.draft.sessionId !== store.get().draftScope) { cleanup = null; store.release(job.draft.sessionId, job.key); return true }
          const now = port?.read()
          if (now?.sessionId !== job.draft.sessionId || !job.kind.ready(now)) return false
          cleanup = null
          if (job.kind.clears(now, job.draft)) clearComposer(job.draft, now)
          store.unbind(job.key)
          return true
        }
        /**
         * Binds DSH's composer to the expanded question's draft (`store.rebind`, M1): the composer's draft
         * (`composer`: useComposerState, chips and attachments included) is kept under the card it was typed for, and
         * the expanded card's own draft is written in through DSH's public input face, the attachments taken out and
         * put back the way DSH's composer moves them (removeAttachment keeps the browser objects; only a gone card's
         * are released). Not before a waiting cleanup ran (N-H1); one that runs here releases the binding, and the
         * expanded card is bound on the next render (useDraftBinding follows `draftKey`), from the composer as it
         * shows after that cleanup: `composer` was read before it, and would still hold the sent draft.
         */
        function bindComposer(composer) {
          const key = draftSlot()
          const bound = store.get().draftKey
          if (key === null || port === null || !settleCleanup() || store.get().draftKey !== bound) return
          const swap = store.rebind(key, composerDraftOf(composer))
          if (swap === null) return
          // Out of the composer first (a dropped draft may be the composer's own), then released.
          if (swap.load !== null) takeOut(composer.attachmentIds)
          releaseAttachments(swap.dropped)
          if (swap.load === null) return
          writeDraft(swap.load)
          if (swap.load.attachmentIds.length) port.actions.addAttachments(swap.load.attachmentIds)
        }
        /**
         * Retires the binding of a card that left the deck (H1: answered elsewhere, withdrawn) at once, not at the
         * next expansion: the composer then belongs to no card, so no later expansion discards what it holds by then.
         * The card's draft leaves the composer with it only as it last saw it (`owned`, CLEANUP.gone); with that
         * conversation's composer not shown, once it is back (N-H1). Held while that card's own answer is posting
         * (the post's settlement decides: a taken answer clears what was sent, a refused card comes back with its
         * draft, then retires) and while a cleanup waits.
         */
        function retireGone() {
          if (!settleCleanup()) return
          const { draftKey, order, posting, pending } = store.get()
          if (draftKey === null || order.includes(draftKey) || posting?.key === draftKey || pending?.key === draftKey) return
          const draft = owned?.key === draftKey ? owned : null
          owned = null
          if (draft === null) store.unbind(draftKey)
          else cleanUp(CLEANUP.gone, draftKey, draft)
        }

        /** The options the last pick wrote for question `key` (store `chosen`), or undefined. */
        const chosenOf = (key) => { const { chosen } = store.get(); return chosen?.key === key ? chosen : undefined }
        /**
         * An option click over DSH's composer `text` (the owner, 2026-12-11): a pick that would drop typed text
         * first only shows the tooltip by that option; a second click on the same option while it is still
         * visible writes the pick. Any other pick is written at once, as every whole-draft write of the deck
         * (writeDraft: behind the undo fence, N-H3), and the options it holds are kept (`chosen`) so the send
         * answers with the ones clicked (pickChoice).
         */
        function pick(index, text) {
          const key = frontKey()
          const entry = entryOf(key)
          const state = store.get()
          if (!entry?.answerable || state.posting || state.pending || !boundTo(key) || port === null) return
          const tip = state.pickWarning
          const confirmed = tip?.key === key && tip.index === index && Date.now() < tip.until
          const chosen = chosenOf(key)
          if (!confirmed && clearsTyping(entry.question, text, chosen)) {
            const until = Date.now() + MOTION.tip.visibleMs
            store.set({ pickWarning: Object.freeze({ key, index, until }) })
            clearTimeout(tipTimer)
            tipTimer = setTimeout(() => { if (store.get().pickWarning?.until === until) store.set({ pickWarning: null }) }, MOTION.tip.visibleMs)
            return
          }
          const next = pickChoice(entry.question, text, index, chosen)
          // Kept before the draft changes, so the draft's change already finds it (noteComposer).
          store.set({ pickWarning: null, chosen: Object.freeze({ key, ...next }) })
          writeDraft(draftOf({ text: next.text }))
        }
        /**
         * DSH's composer of conversation `sessionId` now shows `draft` at revision `draftRev`: the undo fence learns
         * the revision of the draft the deck wrote there, whether the deck is `live` or not (R3-H2). While live, a pick
         * it no longer shows is forgotten (edited text is read on its own) and a cleanup waiting for DSH to take an
         * edit again runs once it does (N-H1).
         */
        function noteComposer({ sessionId, draft, draftRev }, live) {
          if (fence?.rev === null && fence.sessionId === sessionId && fence.text === draft) fence.rev = draftRev
          if (!live) return
          const { chosen } = store.get()
          if (chosen && !holdsChoice(chosen, draft)) store.set({ chosen: null })
          settleCleanup()
        }
        /** Whether an answer sent from `sessionId`'s composer is still being posted (the send guard holds). */
        const posting = (sessionId) => store.get().posting?.sessionId === sessionId

        const open = () => store.set({ open: true, arrived: 0 })
        /**
         * Slides the window away (v3 ④), then unmounts it. Drops play inside the window's sheet, so one still
         * in flight slides away with it (`closeAfter` waits for them before an automatic close).
         */
        let closing = false
        function hide() {
          if (!store.get().open || closing) return
          closing = true
          const anchor = port?.anchor
          const unmount = () => {
            closing = false
            store.set({ open: false })
            if (anchor && anchor === port?.anchor) focusComposer(anchor)
          }
          if (view.sheet) M.slideClose(view.sheet, unmount)
          else unmount()
        }

        // Visual teardown is never a queue operation. Only owner gestures (including
        // Finish on a restored pile) enter here. Keep the expanded card during capture.
        function close() {
          const { posting, pending, finishing, open } = store.get()
          const round = liveRound()
          if (closing || finishing || (!open && !pending && !round?.queuedCount)) return
          if (!round) { hide(); return }
          if (!pending?.close) store.set({ pending: pending ? { ...pending, close: true }
            : closeIntent(posting ?? { sessionId: round.managerSessionId, deckId: round.deckId }) })
          if (posting) return
          hide()
          return retry()
        }

        let connected = false
        /**
         * Follows the frame for the manager's conversation. Pruning, adopting returns and closing an emptied
         * window are judged on live frames only (a stale one, none yet, or one without a manager may omit a
         * card that is still open).
         */
        function follow() {
          const { frame, health } = stream.get()
          const usable = health === kit.HEALTH.live && frame.managerSessionId != null && Boolean(frame.deckId)
          const switched = store.get().draftScope !== frame.managerSessionId
          const recover = !connected || switched
          connected = usable
          if (!usable) return
          lastEntries = entriesOf(frame, frame.managerSessionId)
          if (switched && store.get().draftScope !== null) {
            owned = null
            store.set({ open: false })
          }
          releaseAttachments(store.scope(frame.managerSessionId))
          releaseAttachments(store.follow(lastEntries))
          retireGone()
          store.adopt(lastEntries)
          const state = store.get()
          if (state.open && !visibleOrder(state).length && !state.posting) store.set({ open: false })
          if (!state.pending || state.posting) return
          // A second tab can end the round before this tab's close response arrives.
          // Do not block the new round on that response or close it by accident.
          if (!state.pending.body && state.pending.deckId !== frame.deckId) store.set({ pending: null, finishing: false })
          else if (recover && state.pending.close && !state.finishing) void retry()
        }
        /**
         * The controller owns the frame → store sync for both slot trees, but only while one of them is
         * mounted: the page keeps one Fishball connection only while a view reads it (kit's page stream,
         * CONN-*). Each mounted view holds a reference; the last one to leave releases the subscription.
         */
        let readers = 0
        let release = null
        function hold() {
          readers += 1
          if (readers === 1) { release = stream.subscribe(follow); follow() }
          return () => {
            readers -= 1
            if (readers === 0) { release?.(); release = null; connected = false }
          }
        }

        /** The expanded card when it is a question (a contributed review row answers through its own slot). */
        const expandedQuestion = () => { const entry = entryOf(frontKey()); return entry?.answerable ? entry : undefined }

        return Object.freeze({
          ctx, stream, store, view, visibleOrder, expandedQuestion, chosenOf, hold, clearHover, rotate, capture, skip, boundTo, draftSlot, bindComposer,
          connect, own, historyHeld, pick, noteComposer, posting, open, close, retry,
        })
      }

      const useStore = (deck) => React.useSyncExternalStore(deck.store.subscribe, deck.store.get)
      /** A mounted view keeps the deck following the frames (see `hold`). */
      const useDeckSync = (deck) => React.useEffect(deck.hold, [])
      const useFrame = (deck) => React.useSyncExternalStore(deck.stream.subscribe, deck.stream.get)
      /** The entries in the deck's order, without the ones in flight. */
      const shownEntries = (deck, state, entries) => deck.visibleOrder(state).map((key) => entries.find((entry) => entry.key === key)).filter(Boolean)
      /**
       * What both deck views draw from: the page language and its copy, the frame, the store, this
       * conversation's entries and the ones shown. Mounting it keeps the deck following the frames.
       */
      function useDeckView(deck, sessionId) {
        const lang = kit.useLang(deck.ctx)
        const { frame, health } = useFrame(deck)
        const state = useStore(deck)
        // After the view's own frame subscription: the first subscriber is the one told that a
        // re-opened stream reads stale (kit topicStream), and that must be what this view draws.
        useDeckSync(deck)
        const entries = React.useMemo(() => entriesOf(frame, sessionId), [frame, sessionId])
        return { lang, copy: COPY[lang], frame, health, state, entries, shown: shownEntries(deck, state, entries) }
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
      /**
       * Keeps DSH's composer bound to the expanded question's draft (M1, the owner, 2026-12-12): whenever another
       * question is expanded (a switch, an answer or skip bringing the next card forward, the window opening on a
       * card) the composer's draft is kept under the card it was typed for and the expanded card's own is loaded
       * (deck.bindComposer). Only in the manager's conversation (a missing frame names no manager, so none is the
       * deck's), on a stale stream too (R3-H2, browser round 3): the expanded card is the deck's own order, not the
       * frame's, and DSH's composer (its dock props are the session's, not the stream's) stays mounted and editable,
       * so a switch there that did not rebind left the previous card's draft, and its editing history, in the
       * composer for the next card to show, take edits into and hand back. Never while an answer is being posted (its card may come back refused, with its
       * draft still in the composer; once taken, the sent draft is cleared first), and only while DSH would take an
       * edit: while DSH holds the draft for a send of its own the swap waits. Meanwhile the composer answers no card
       * (deck.boundTo). While the expanded card holds the composer, each revision it shows, and the attachments
       * with it, are that card's (deck.own, H1, N-H2). A binding released later (a waiting cleanup ran, N-H1)
       * binds the expanded card then (`draftKey`).
       */
      function useDraftBinding(deck, composer, enabled, { posting, pending, draftKey }) {
        const slot = enabled ? deck.draftSlot() : null
        const ready = slot !== null && composer.editable && posting === null && !pending?.body
        React.useLayoutEffect(() => { if (ready) deck.bindComposer(composer) }, [slot, ready, draftKey])
        React.useEffect(() => { if (slot !== null && deck.boundTo(slot)) deck.own(slot, composer) })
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
       * whenever it is the manager's (`own`), live or stale (R3-H2): the draft binding and the undo fence it moves
       * (writeDraft) are local to DSH's editor and must follow a card switch on a stale stream too; only answering
       * needs the stream (`active`).
       */
      function useSendIntercept(deck, { inputActions, useInput }, anchor, { sessionId, own, active, note }) {
        const latest = React.useRef(null)
        latest.current = { ...useComposerState(useInput), own, active, sessionId }
        // The options a pick holds last only while the deck's draft still shows them, the undo fence's revision, and a
        // cleanup waiting for DSH to take an edit again (N-H1).
        React.useEffect(() => { deck.noteComposer(latest.current, active) }, [latest.current.draft, latest.current.draftRev, latest.current.editable, active])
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
           * else, one DSH would take while a question card is expanded in this (the manager's) conversation: its answer
           * while the deck is live, else swallowed (R3-H2: on a stale stream the expanded card stays shown, locked, and
           * a send there was meant for it; it must not reach the chat instead).
           */
          const onSend = (event) => {
            const now = latest.current
            if (deck.posting(now.sessionId)) stop(event)
            else if (!now.editable || locked() || !now.own || deck.expandedQuestion() === undefined) return
            else if (now.active) answer(event)
            else stop(event)
          }
          const onComposed = () => { composedAt = Date.now() }
          /** An undo or redo in DSH's editor: held where it would cross into another card's draft (the undo fence). */
          const onHistory = (event) => {
            const step = historyStepOf(event)
            const editor = event.target instanceof Element ? event.target.closest(DSH.editor) : null
            if (step !== null && editor && card.contains(editor) && deck.historyHeld(step === HISTORY.redoInput, latest.current)) stop(event)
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
          return () => {
            card.removeEventListener(DSH.compositionEnd, onComposed, true)
            card.removeEventListener(DSH.keydown, onKey, true)
            card.removeEventListener(DSH.click, onClick, true)
            card.removeEventListener(HISTORY.beforeInput, onHistory, true)
          }
        }, [anchor])
        return latest.current
      }

      /**
       * The dock (v2 ①, v3 ⑤): closed, the pile line (the waiting count, the front's tag and title, three
       * mini tabs); open, the answer window over the conversation. In the manager's conversation it always draws
       * a hidden seat, from which it intercepts DSH's sends (useSendIntercept), open or closed, card or none.
       */
      function makePile(deck) {
        const Window = makeWindow(deck)
        /** The closed pile's line, or null with nothing waiting and no sent note. */
        function pileLine({ copy, lang, health, state, frame, shown, pile }) {
          const status = queueLine(deck, { copy, frame, state, health })
          if (!shown.length && !status) return null
          const front = shown[0]
          return h('div', { className: kit.css.dock, [HOOK.pile]: true, [HOOK.stale]: health === kit.HEALTH.live ? undefined : health },
            status,
            h(kit.StreamNotice, { health, lang }),
            front ? h('button', {
              ref: pile, type: 'button', className: C.pile, [A.kind]: front.kind, 'aria-label': copy.open, [HOOK.toggle]: true,
              [A.arrived]: state.arrived ? true : undefined, onClick: deck.open,
            },
            h('span', { className: C.miniTabs, 'aria-hidden': true }, shown.slice(0, LAYOUT.maxBack.single).map((entry) => h('i', { key: entry.key, [A.kind]: entry.kind }))),
            h('span', { className: C.tag }, copy['kind.' + front.kind]),
            state.arrived ? h('span', { className: C.dot, 'aria-hidden': true }) : null,
            h('span', { className: C.label }, copy.waiting, ' ', h('span', { className: C.count, [HOOK.pileCount]: shown.length }, '· ' + (shown.length > ASKS_UI.badgeMax ? ASKS_UI.badgeMax + '+' : shown.length))),
            h('span', { className: C.peek }, front.title),
            h('span', { className: C.chevron, 'aria-hidden': true }, h(Chevron, { way: 'up' }))) : null)
        }
        return function FishballAsks({ sessionId, renderSlot, inputActions, useInput }) {
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          const live = health === kit.HEALTH.live && Boolean(frame.deckId) && frame.deckId !== state.closedDeck
          const own = Boolean(sessionId) && sessionId === frame.managerSessionId
          // A new entry while the deck is closed lights the amber dot until it opens (v2 ①); never the
          // first frame of a newly shown conversation.
          const seen = React.useRef(null)
          const pile = React.useRef(null)
          const [anchor, setAnchor] = React.useState(null)
          const composer = useSendIntercept(deck, { inputActions, useInput }, anchor, { sessionId, own, active: live && own, note: copy.posting })
          useDraftBinding(deck, composer, own && Boolean(inputActions), state)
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
            state.open ? h(Window, { sessionId, renderSlot, composer }) : pileLine({ copy, lang, health, state, frame, shown, pile }))
        }
      }

      const NO_SIZE = Object.freeze({ width: 0, height: 0, under: null })
      /**
       * Brings the scroll area's scroll position within its content now, as the browser itself does only later
       * (browser round 3: Chromium clamps it in the next frame's lifecycle, not in a forced layout). Opening the
       * window swaps the pile line for the window's out-of-flow sheet, so the content shrinks; DSH's composer seat
       * is sticky to the scroll area's floor, but with the stale, too-large position it sits that much higher, and
       * the window measured from it then (660px) grew one frame later (713px). Written only past the end, so a scroll
       * in progress elsewhere is never touched; the write fires a scroll event, which measures again (no change).
       */
      function settleScroll(scroller) {
        const end = scroller ? scroller.scrollHeight - scroller.clientHeight : 0
        if (scroller && scroller.scrollTop > end) scroller.scrollTop = end
      }
      const UNDER_FIELDS = Object.freeze(['left', 'inset', 'width', 'height'])
      const sameUnder = (a, b) => a === b || (a !== null && b !== null && UNDER_FIELDS.every((field) => a[field] === b[field]))
      const sameSize = (a, b) => a.width === b.width && a.height === b.height && sameUnder(a.under, b.under)
      /**
       * Where the expanded card's frame runs on under DSH's composer (item 3, the owner, 2026-12-12: the composer
       * reads as part of the card), in px: from the window's bottom edge (the seat's top, where the card's body ends)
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
        const visibleBottom = scroller ? scroller.getBoundingClientRect().top + scroller.clientTop + scroller.clientHeight : Infinity
        const bottom = Math.min(card.bottom + outset, visibleBottom)
        // The sheet's padding is the layout's side, which the narrow breakpoint changes (measured again then: M4).
        const content = sheet.getBoundingClientRect().left + sheet.clientLeft + (parseFloat(getComputedStyle(sheet).paddingLeft) || 0)
        const edge = card.left - outset
        return Object.freeze({
          left: Math.round(edge - seat.left), inset: Math.round(edge - content), width: Math.round(card.width + 2 * outset),
          height: Math.max(0, Math.round(bottom - seat.top)),
        })
      }
      /**
       * The frame itself: the card's side edges and a rounded bottom edge, drawn in the seat BEFORE DSH's composer in
       * the page, so the composer card (positioned) paints over it. Its inside stays clear: a fill would also cover
       * what DSH draws there unpositioned (its composer notices, its status line), which positioned boxes paint over.
       */
      /** The stack's own box: its tab band (v4 ④), and over the frame under the composer, the frame's edges (M3). */
      const stackStyle = (geometry, under) => ({ paddingTop: geometry.reserve + 'px', ...(under ? { width: under.width + 'px', marginLeft: under.inset + 'px' } : {}) })
      const UnderFrame = ({ kind, frame }) => h('div', {
        className: C.under, [A.kind]: kind, 'aria-hidden': true,
        style: { left: frame.left + 'px', width: frame.width + 'px', height: frame.height + 'px' },
      })

      // Only core's live frame counts accepted answers. A retry stays reachable even
      // when the last card has already left the frame or only passive rows remain.
      function queueLine(deck, { copy, frame, state, health }) {
        const { pending, posting, finishing, closedDeck } = state
        const count = frame.queuedCount
        const failed = pending && !posting && !finishing
        const refresh = !frame.deckId && health === kit.HEALTH.live
        if (!count && !failed && !finishing && !refresh) return null
        const note = refresh ? copy.refresh : finishing ? copy.closing : failed ? (pending.body ? copy.uncertain : copy.closeFailed) : null
        return h('div', { className: C.sentLine, role: 'status', [HOOK.queued]: count },
          count ? h('span', null, copy.queued(count)) : null,
          note ? h('span', null, note) : null,
          !finishing && !posting && !refresh && frame.deckId !== closedDeck ? h(kit.ui.Button, {
            type: 'button', size: 'sm', variant: 'outline', disabled: health !== kit.HEALTH.live,
            [failed ? HOOK.retry : HOOK.finish]: true, onClick: failed ? deck.retry : deck.close,
          }, failed ? copy.retry : copy.finish) : null)
      }

      /** The open window, drawn in the dock above DSH's composer (no takeover: the composer stays visible). */
      function makeWindow(deck) {
        /** `composer`: DSH's composer draft and whether DSH would take an edit now, as the pile's interception reads them. */
        return function FishballAskDeck({ sessionId, renderSlot, composer }) {
          const { lang, copy, frame, health, state, shown } = useDeckView(deck, sessionId)
          // The manager moved to another conversation (history trim): this window closes; the pile there reopens it.
          React.useEffect(() => { if (frame.managerSessionId != null && frame.managerSessionId !== sessionId) deck.store.set({ open: false }) }, [frame.managerSessionId, sessionId])
          const stale = health !== kit.HEALTH.live
          const locked = stale || !frame.deckId || frame.deckId === state.closedDeck || state.pending !== null || state.finishing
          const status = queueLine(deck, { copy, frame, state, health })
          const refs = { root: React.useRef(null), sheet: React.useRef(null), stack: React.useRef(null), ghosts: React.useRef(null), scroll: React.useRef(null) }
          const [size, setSize] = React.useState(NO_SIZE)
          const remeasure = React.useRef(null)
          const [zoom, setZoom] = React.useState(null)
          const narrow = size.width > 0 && size.width < ASKS_UI.narrowPx
          const geometry = stackGeometry(size.width, narrow, LAYOUT)

          // v5 ①: the window reaches from the top of the conversation's scroll area (the page header's
          // bottom) down to the dock: measured from the page, never from the card (v4 ④), but never taller
          // than a reading height (LAYOUT.maxSheetPx): above it the conversation shows as it is.
          // The dock also MOVES without resizing, so sizes alone are not enough: opening swaps the pile line
          // for this window's in-flow part and DSH's composer below grows with its draft, and the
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
                width: root.clientWidth, height: Math.min(LAYOUT.maxSheetPx, Math.max(0, Math.round(root.getBoundingClientRect().top - top))),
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
          // v3 ④: opening slides the whole window up out of the composer seat, once it has its measured height (the
          // mount renders it at NO_SIZE, height 0, and measures in a layout effect: a slide started then ran its
          // distance from that 0 height, a 24px nudge). Still before the first paint: the measure's state update
          // re-renders synchronously, so this runs in that commit's layout effects.
          const slid = React.useRef(false)
          React.useLayoutEffect(() => {
            if (slid.current || size === NO_SIZE || !refs.sheet.current) return
            slid.current = true
            M.slideOpen(refs.sheet.current)
          }, [size])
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
            const outside = (target) => target instanceof Element && page?.contains(target) && target.closest(INSIDE) === null
            // Whether the last press and release were outside; null: none since the last click.
            const ends = { press: null, release: null }
            const onPress = (event) => { ends.press = outside(event.target); ends.release = null }
            const onRelease = (event) => { ends.release = outside(event.target) }
            const onClick = (event) => {
              const pointerOutside = ends.press === true && ends.release === true
              const close = (event.detail === 0 || pointerOutside) && outside(event.target)
              ends.press = null
              ends.release = null
              if (close) deck.close()
            }
            // Bubble after DSH and the viewer. Snapshot overlays on capture as a menu
            // can disappear synchronously while consuming this very Escape.
            let reserved = null
            const reserve = (event) => {
              if (event.key === DSH.escape && (
                document.querySelector(DSH.overlay) || refs.sheet.current?.querySelector('[' + HOOK.viewer + ']')
                || event.target?.closest?.(DSH.control) || event.target?.hasAttribute?.(DSH.composing))) reserved = event
            }
            const onKey = (event) => {
              if (event.key !== DSH.escape || event === reserved || event.defaultPrevented || event.repeat
                || event.isComposing || event.keyCode === ASKS_UI.imeKeyCode) return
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
          // DSH's composer draft: the expanded question's answer, what its options show as picked.
          // Only the draft bound to this card is its answer (M1): until the composer is rebound, the card reads no text.
          const text = deck.boundTo(frontKey) ? composer.draft : ''
          // A card always opens at its top, message first (v5 ③).
          const markMore = () => {
            const scroll = refs.scroll.current
            scroll?.parentElement.toggleAttribute(A.more, scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - ASKS_UI.moreEpsilonPx)
          }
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
            select: (depth) => deck.rotate(depth),
          }), [])

          const backs = shown.filter((entry) => entry !== front).slice(0, geometry.max)
          const renderRow = (row) => renderSlot?.(ASKS_UI.rowSlot, { row, stale, expanded: true, refresh: deck.stream.refresh }, { only: row.source })
          // The expanded question's frame runs on under DSH's composer, which answers it (a contributed row answers
          // in its own slot: DSH's composer is not part of it).
          const under = front?.answerable && size.under ? size.under : null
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
            under ? h(UnderFrame, { kind: front.kind, frame: under }) : null,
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
                  key: front.key, entry: front, copy, lang, status, text, chosen: deck.chosenOf(front.key), locked: locked || state.posting !== null,
                  tip: state.pickWarning?.key === front.key ? state.pickWarning : null,
                  refused: state.refused[front.key] ? kit.refusalText(state.refused[front.key], lang) : undefined, scroll: refs.scroll, onScroll: markMore,
                  // A pick rewrites DSH's draft, so never while DSH holds it for a send (it restores it on a failure).
                  // After any option click the keyboard is in DSH's composer (focusComposer), whether the pick was
                  // written or only its tooltip shown.
                  onPick: (index) => { if (composer.editable) { deck.pick(index, text); focusComposer(refs.root.current) } }, onSkip: deck.skip, onZoom: setZoom, renderRow,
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
