/**
 * The ask deck (design v9, approved by the owner 2026-12-10: "这个设计对了…开始开发吧"), with the
 * owner's approach D (2026-12-11): the card is the answer EDITOR (everything needed to answer is on
 * it; each question is picked or typed on its card), and DSH's own composer is the one SEND port.
 *
 * - Closed: one pile line in DSH's `conversation.input.dock` above the composer (`Pile`).
 * - Open: the same dock draws the answer window OVER the whole conversation area above the composer
 *   (v4 ②, v5 ①): a fixed height measured from the page, never from the card (v4 ④), a head
 *   (‹ n / N ›, close) and the folder stack. DSH's composer stays visible and usable below it.
 * - Answers accumulate (v2 ⑥): every change is written as one block at the start of DSH's composer
 *   draft (`useComposerSync`), so the user's one Send carries every answer, with any images,
 *   attachments or text of their own, as ONE ordinary message. A card's arrow (or Enter) confirms its
 *   answer and the deck moves on; once all are answered the window gives way to the composer.
 * - Nothing here sends, intercepts DSH's Enter or reads its private state: the deck uses only DSH's
 *   public input face (`useInput` draft and phase, `inputActions.captureInsertion/insertText`).
 *
 * A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-deck.js',
  factory() {
    function part(kit) {
      const { React, h, ASKS_UI, LAYOUT, MOTION, COPY, DECK_CSS: C, DECK_ATTR: A, motion: M } = kit
      const { entriesOf, pickText, clearsTyping, draftOf, isAnswered, visibleOrderOf, expandedKeyOf, composerBlockOf, blockRegionOf, sectionsOf, entryOfSection, rotated, stackGeometry, without, BackLayer, FrontCard, ImageViewer, tabTitle } = kit
      const PHASE = ASKS_UI.inputPhase
      const { seconds } = M
      const ICON = ASKS_UI.icon
      const HOOK = ASKS_UI.hook
      const EXIT = ASKS_UI.exit
      const SCROLL = '[' + ASKS_UI.scrollHook + ']'
      const CHEVRON = Object.freeze({ up: 'M4 10l4-4 4 4', down: 'M4 6l4 4 4-4', left: 'M10 4L6 8l4 4', right: 'M6 4l4 4-4 4' })
      const Chevron = ({ way, size = ICON.size }) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true },
        h('path', { d: CHEVRON[way], fill: 'none', stroke: 'currentColor', strokeWidth: ICON.stroke, strokeLinecap: 'round', strokeLinejoin: 'round' }))
      const LIVE_LAYER = '.' + C.layer + ':not(.' + C.ghost + ')'
      const TAB = '.' + C.tab
      const NO_FRAME = Object.freeze({ managerSessionId: null, cards: Object.freeze([]) })
      const NO_CHIPS = Object.freeze([])

      /** The deck's shared model: one frame stream, one store, one press store, for both slot trees. */
      function createDeck({ ctx }) {
        const stream = kit.topicStream({ topic: kit.topic.asks, initial: NO_FRAME, valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards) })
        const store = kit.deckStore()
        // The page language the window last drew in: the stamp and a refusal are written in it.
        let lang = Object.keys(COPY)[0]
        /** The window's DOM, while open (the controller animates through it). */
        const view = { root: null, sheet: null, stack: null, ghosts: null, flings: null, composer: null }
        let sentTimer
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
         * Rotates the visible deck by `steps` (negative: back to front). Without `answeredKey` it is a
         * MANUAL switch (v6 ①, v7, v8): every card in front of the target drops straight down and out,
         * front-most first, and the target surfaces as the new front once they are mostly gone.
         */
        function rotate(steps, { answeredKey, patch = {}, fling } = {}) {
          clearHover(true)
          const state = store.get()
          const order = visibleOrder(state)
          if (order.length === 0) return
          const before = snap()
          const manual = answeredKey === undefined
          const goneRound = steps > 0 ? order.slice(0, steps) : [order[0]]
          const drops = manual ? goneRound.map(layerOf).filter(Boolean).map((element) => ({
            copy: M.ghost(element, C.ghost), box: M.rel(element, view.stack),
            scrollTop: element.querySelector(SCROLL)?.scrollTop,
          })) : []
          const target = rotated(order, steps)[0]
          const enter = {}
          if (drops.length) {
            const O = MOTION.slideOut
            const gap = seconds(MOTION.dropChain.stagger)
            drops.forEach((_, index) => { enter[goneRound[index]] = index * gap + seconds(O.ms) * MOTION.surface.afterOut })
            if (steps >= MOTION.dropChain.minSteps) enter[target] = (drops.length - 1) * gap + seconds(O.ms) * MOTION.dropChain.targetAfter
          } else if (answeredKey !== undefined) enter[answeredKey] = 0
          move({ ...patch, pickWarning: null, order: Object.freeze([...rotated(order, steps), ...state.sending]) },
            { kind: MOTION.kind.rotate, before, drops, enter, surface: drops.length > 0, fling })
        }

        /** A copy of the front card for the fling (v3 ④), in the seat's top layer so it flies over the composer. */
        function flingOf(kind) {
          const front = layerOf(frontKey())
          if (!front || !view.flings) return undefined
          const copy = M.ghost(front, C.ghost)
          copy.classList.add(C.flung)
          const copyText = COPY[lang]
          const stamp = document.createElement('span')
          stamp.className = C.stamp
          if (kind === EXIT.skip) stamp.setAttribute(A.skip, '')
          stamp.textContent = kind === EXIT.skip ? copyText.skipped : ASKS_UI.tick + ' ' + copyText.answered
          copy.querySelector('.' + C.body)?.prepend(stamp)
          return { copy, box: M.rel(front, view.flings), kind }
        }

        /**
         * When the exit animations already started end (epoch ms). The flying copies live in the window's
         * own layers, so unmounting the window ends them wherever they are: the owner (2026-12-11) saw the
         * last card's exit cut off, because the window closed (slid away and unmounted) `closeAfterLast` +
         * `close.ms` after the answer, while the fling runs `fling.ms`. Every change goes through `move`,
         * which records how long its exits run, and `close` keeps the window mounted until they end (no rule
         * for "the last card": any close waits for the exits in flight).
         */
        let exitsEnd = 0
        const exitMs = ({ fling, drops }) => Math.max(fling ? MOTION.fling.ms : 0,
          drops.length ? (drops.length - 1) * MOTION.dropChain.stagger + MOTION.slideOut.ms : 0)
        function move(patch, motion) {
          exitsEnd = Math.max(exitsEnd, Date.now() + exitMs(motion))
          store.move(patch, motion)
        }
        /** The window slides away shortly after its last card left (v3 ④), unless what it would leave changed meanwhile. */
        const closeAfter = (stillDone) => setTimeout(() => { if (stillDone()) close() }, MOTION.closeAfterLast)
        const allAnswered = (state) => visibleOrder(state).filter((key) => entryOf(key)?.answerable).every((key) => isAnswered(entryOf(key), state))

        /**
         * After a confirm or a skip: fling the front away and move on to the next unanswered card. Once
         * every question is answered the composer holds them all, so the window gives way to it: the
         * user sends from DSH's composer (approach D).
         */
        function advance(kind, captured) {
          const state = store.get()
          const key = frontKey()
          const patch = { answers: Object.freeze({ ...state.answers, [key]: captured }), drafts: Object.freeze(without(state.drafts, [key])) }
          const next = { ...state, ...patch }
          const fling = flingOf(kind)
          const order = visibleOrder(state)
          if (allAnswered(next)) {
            move({ ...patch, pickWarning: null }, { kind: MOTION.kind.rotate, before: snap(), drops: [], enter: {}, surface: false, fling })
            closeAfter(() => allAnswered(store.get()))
            return
          }
          let steps = 1
          while (isAnswered(entryOf(order[steps]), next)) steps += 1
          rotate(steps, { answeredKey: key, patch, fling })
        }

        /** Confirms the front question's typed or picked text (v2 ⑤); it is already in the composer. */
        function capture(text) { if (frontKey() && entryOf(frontKey())?.answerable && text.trim()) advance(EXIT.answer, Object.freeze({ text: text.trim() })) }
        function skip() { if (entryOf(frontKey())?.answerable) advance(EXIT.skip, Object.freeze({ text: '', skipped: true })) }

        /**
         * The user's composer message carried the block of `keys` (DSH accepted it): those cards leave the
         * deck at once and wait for the frame that drops them (core settles them once DSH admits the
         * message, which a busy Fishball does only at its next step).
         */
        function markSent(keys) {
          const state = store.get()
          const sent = keys.filter((key) => state.order.includes(key) && !state.sending.includes(key))
          if (sent.length === 0) return
          const sending = Object.freeze([...state.sending, ...sent])
          move({ sending, sentNote: sent.length, pickWarning: null }, { kind: MOTION.kind.rotate, before: snap(), drops: [], enter: {}, surface: false })
          clearTimeout(sentTimer)
          sentTimer = setTimeout(() => store.set({ sentNote: null }), ASKS_UI.sentNoteMs)
          closeAfter(() => visibleOrder().length === 0)
        }

        /**
         * Writes `block` over the block at the start of DSH's composer `draft` (approach D), through DSH's
         * public, revision-guarded insertText: the user's own text, chips and attachments after it stay.
         * A block in the draft that differs from the one the deck last wrote holds the user's edits:
         * those are adopted first (useComposerSync), never overwritten here.
         */
        function writeComposer(inputActions, { draft, draftRev, raw, chips }, block) {
          const { composer } = store.get()
          const region = blockRegionOf(draft)
          if (region !== '' && region !== composer.region) return
          if (region === block) { store.wrote(region, block); return }
          // Only spans whose draft offsets are DSH's detect offsets: plain text with no reference chip and no CR
          // inside the block, and no block further down (the user typed above it: writing would add a second one).
          if (raw.includes(ASKS_UI.composerBlock.cr) || chips.some(({ offset }) => offset < region.length)) return
          if (region === '' && draft.split(ASKS_UI.composerBlock.newline).some((line) => ASKS_UI.composerBlock.header.test(line))) return
          let written = false
          try {
            // The revision of the draft the span was measured on, so an edit made since then refuses it.
            written = inputActions.insertText(block, { start: 0, end: region.length, draftRev }) === true
          } catch { written = false }
          // Refused (a draft being sent is read-only, or it changed meanwhile): the next change tries again.
          if (written) store.wrote(block, block)
        }

        function pick(index) {
          const key = frontKey()
          const entry = entryOf(key)
          if (!entry?.answerable) return
          const state = store.get()
          const text = draftOf(state, key)
          // A pick that would clear typed text only warns; the same option clicked again applies it.
          const warned = state.pickWarning?.key === key && state.pickWarning.index === index
          if (!warned && clearsTyping(entry.question, text)) { store.set({ pickWarning: Object.freeze({ key, index }) }); return }
          store.set({ pickWarning: null, drafts: Object.freeze({ ...state.drafts, [key]: pickText(entry.question, text, index) }) })
          view.composer?.flash()
          view.composer?.focusEnd()
        }
        // Typing answers the warning too: the text it was about has changed.
        const setDraft = (text) => { const key = frontKey(); if (key) store.set({ pickWarning: null, drafts: Object.freeze({ ...store.get().drafts, [key]: text }) }) }

        const open = () => store.set({ open: true, arrived: 0 })
        /**
         * Slides the window away (v3 ④), then unmounts it once the exits in flight have played (`exitsEnd`):
         * meanwhile the slid-away sheet is hidden and only the flying copies, in the window's own top layer,
         * still show.
         */
        let closing = false
        function close() {
          if (!store.get().open || closing) return
          closing = true
          const unmount = () => { closing = false; store.set({ open: false }) }
          const done = () => {
            const left = exitsEnd - Date.now()
            if (left <= 0) { unmount(); return }
            if (view.sheet) view.sheet.style.visibility = ASKS_UI.hidden
            setTimeout(unmount, left)
          }
          if (view.sheet) M.slideClose(view.sheet, done)
          else done()
        }

        /**
         * Follows the frame for the manager's conversation. Pruning, adopting returns and closing an emptied
         * window are judged on live frames only (a stale one, none yet, or one without a manager may omit a
         * card that is still open).
         */
        function follow() {
          const { frame, health } = stream.get()
          lastEntries = entriesOf(frame, frame.managerSessionId)
          if (health !== kit.HEALTH.live || frame === NO_FRAME || frame.managerSessionId == null) return
          store.follow(lastEntries)
          store.adopt(lastEntries)
          const state = store.get()
          // Nothing left to answer here (answered elsewhere, withdrawn): the window closes.
          if (state.open && visibleOrder(state).length === 0 && !state.sentNote) store.set({ open: false })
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
            if (readers === 0) { release?.(); release = null }
          }
        }

        const setLang = (next) => { lang = next }
        return Object.freeze({ ctx, setLang, stream, store, view, visibleOrder, draftOf, hold, clearHover, rotate, capture, skip, markSent, writeComposer, pick, setDraft, open, close })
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

      /** DSH's composer draft as the clipboard projection with line breaks normalised. */
      const draftText = (draft) => (typeof draft === 'string' ? draft.replace(ASKS_UI.composerBlock.lineEnd, ASKS_UI.composerBlock.newline) : '')
      /**
       * The deck keys a composer block answers: its sections still in the deck with something under their
       * header (an expanded card's bare header answers nothing, so its card is not sent).
       */
      const keysOfBlock = (entries, region) => sectionsOf(region).filter(({ text }) => text).map((section) => entryOfSection(entries, section)?.key).filter(Boolean)

      /**
       * Approach D's one link between the deck and DSH's composer, through DSH's public session input
       * face only (`useInput`, `inputActions`, the standard props of every session slot):
       * 1. the user's edits of the block in the composer become the cards' answers (adoptComposer), so
       *    nothing typed there is lost when the block is written again ("丢字二次确认": a rewrite only ever
       *    replaces the deck's own text);
       * 2. every change of the deck's answers rewrites the block at the start of the draft;
       * 3. the user's own Send of a draft holding the block (DSH's `sending` phase, then `plain` with the
       *    block gone: DSH cleared the accepted draft) marks those questions sent. DSH may publish `plain` a
       *    moment before it clears the draft (seen on dev-1 for 6ee469284), so a block still there at `plain`
       *    is given `ASKS_UI.sendSettleMs` to go; still there then, the send was refused: nothing is sent, and
       *    a change made meanwhile is written at once (the next Send must carry it).
       * A host without the input face gets a deck that cannot write the draft, never no deck.
       */
      function useComposerSync(deck, { inputActions, useInput }, entries, state, active) {
        const raw = useInput ? useInput((input) => input.draft) : ''
        const draft = draftText(raw)
        const draftRev = useInput ? useInput((input) => input.draftRev) : 0
        const chips = (useInput ? useInput((input) => input.occurrences) : null) ?? NO_CHIPS
        const phase = useInput ? useInput((input) => input.phase) : PHASE.plain
        const block = composerBlockOf(entries, state)
        // The send in flight: the keys its block named and, once DSH is `plain` again, the refusal timer.
        const sending = React.useRef(null)
        const latest = React.useRef(null)
        latest.current = { draft, draftRev, raw: typeof raw === 'string' ? raw : '', chips, entries, active }
        /** Writes the deck's block if it differs from what the composer holds (never during a send). */
        const write = () => {
          // Read again from the store: an adoption in this same commit has already moved it on, and writing
          // the block this render saw would overwrite the user's edits it adopted.
          const now = deck.store.get()
          const next = composerBlockOf(latest.current.entries, now)
          if (!inputActions || !latest.current.active || sending.current !== null || next === now.composer.block) return
          deck.writeComposer(inputActions, latest.current, next)
        }
        const settle = () => { clearTimeout(sending.current?.timer); sending.current = null }
        React.useEffect(() => () => clearTimeout(sending.current?.timer), [])
        React.useEffect(() => {
          // Only the manager's own dock on a live frame: elsewhere, or before the first frame, the deck has no
          // entries, and reading the draft then would adopt or clear the block against an empty deck.
          if (!active) return
          const region = blockRegionOf(draft)
          if (phase === PHASE.sending) {
            if (region !== '' && sending.current === null) sending.current = { keys: keysOfBlock(entries, region), timer: null }
            return
          }
          if (phase !== PHASE.plain) return
          const sent = sending.current
          if (sent !== null) {
            if (region === '') { settle(); deck.markSent(sent.keys); deck.store.wrote('', ''); return }
            if (sent.timer === null) sent.timer = setTimeout(() => { if (sending.current === sent) { settle(); write() } }, ASKS_UI.sendSettleMs)
            return
          }
          if (region !== '' && region !== deck.store.get().composer.region) deck.store.adoptComposer(entries, region)
        }, [draft, phase, active])
        React.useEffect(() => { if (phase === PHASE.plain) write() }, [block, phase, active])
      }

      /**
       * The dock (v2 ①, v3 ⑤): closed, the pile line (the waiting count, the front's tag and title, three
       * mini tabs); open, the answer window over the conversation. It also keeps the composer in step with
       * the cards, open or closed.
       */
      function makePile(deck) {
        const Window = makeWindow(deck)
        return function FishballAsks({ sessionId, renderSlot, inputActions, useInput }) {
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          const live = health === kit.HEALTH.live && frame !== NO_FRAME && frame.managerSessionId != null
          const own = Boolean(sessionId) && sessionId === frame.managerSessionId
          useComposerSync(deck, { inputActions, useInput }, entries, state, own && live)
          // A new entry while the deck is closed lights the amber dot until it opens (v2 ①); never the
          // first frame of a newly shown conversation.
          const seen = React.useRef(null)
          const pile = React.useRef(null)
          React.useEffect(() => {
            const keys = new Set(entries.map(({ key }) => key))
            const previous = seen.current
            seen.current = { sessionId, keys, live }
            const fresh = previous?.sessionId === sessionId && previous.live && live && [...keys].some((key) => !previous.keys.has(key))
            if (fresh && !deck.store.get().open) { deck.store.set({ arrived: deck.store.get().arrived + 1 }); kit.motion.pop(pile.current) }
          })
          if (!own) return null
          if (state.open) return h(Window, { sessionId, renderSlot })
          if (shown.length === 0 && !state.sentNote) return null
          const answered = shown.filter((entry) => isAnswered(entry, state)).length
          const front = shown[0]
          return h('div', { className: kit.css.dock, [HOOK.pile]: true, [HOOK.stale]: health === kit.HEALTH.live ? undefined : health },
            state.sentNote ? h(SentLine, { copy, count: state.sentNote }) : null,
            h(kit.StreamNotice, { health, lang }),
            front ? h('button', {
              ref: pile, type: 'button', className: C.pile, [A.kind]: front.kind, 'aria-label': copy.open, [HOOK.toggle]: true,
              [A.arrived]: state.arrived ? true : undefined, onClick: deck.open,
            },
            h('span', { className: C.miniTabs, 'aria-hidden': true }, shown.slice(0, LAYOUT.maxBack.single).map((entry) => h('i', { key: entry.key, [A.kind]: entry.kind }))),
            h('span', { className: C.tag }, copy['kind.' + front.kind]),
            state.arrived ? h('span', { className: C.dot, 'aria-hidden': true }) : null,
            h('span', null, copy.waiting, ' ', h('span', { className: C.count, [HOOK.pileCount]: shown.length }, '· ' + (shown.length > ASKS_UI.badgeMax ? ASKS_UI.badgeMax + '+' : shown.length))),
            h('span', { className: C.peek }, front.title),
            answered ? h('span', { className: C.done }, ASKS_UI.tick + ' ' + answered) : null,
            h('span', { className: C.chevron, 'aria-hidden': true }, h(Chevron, { way: 'up' }))) : null)
        }
      }

      function SentLine({ copy, count }) {
        return h('div', { className: C.sentLine, role: 'status', [HOOK.sent]: count },
          h('span', { className: C.tick, 'aria-hidden': true }, ASKS_UI.tick), h('span', null, copy.sent(count)), h('span', { className: C.wait }, copy.waitingForFishball))
      }

      /** The open window, drawn in the dock above DSH's composer (approach D: the composer stays visible). */
      function makeWindow(deck) {
        return function FishballAskDeck({ sessionId, renderSlot }) {
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          React.useEffect(() => deck.setLang(lang), [lang])
          // The manager moved to another conversation (history trim): this window closes; the pile there reopens it.
          React.useEffect(() => { if (frame.managerSessionId != null && frame.managerSessionId !== sessionId) deck.store.set({ open: false }) }, [frame.managerSessionId, sessionId])
          const stale = health !== kit.HEALTH.live
          const locked = stale
          const refs = { root: React.useRef(null), sheet: React.useRef(null), stack: React.useRef(null), ghosts: React.useRef(null), flings: React.useRef(null), scroll: React.useRef(null), composer: React.useRef(null) }
          const [size, setSize] = React.useState({ width: 0, height: 0 })
          const [zoom, setZoom] = React.useState(null)
          const narrow = size.width > 0 && size.width < ASKS_UI.narrowPx
          const geometry = stackGeometry(size.width, narrow, LAYOUT)

          // v5 ①: the window reaches from the top of the conversation's scroll area (the page header's
          // bottom) down to the dock: measured from the page, never from the card (v4 ④).
          // The dock also MOVES without resizing, so sizes alone are not enough: opening swaps the pile line
          // for this window's in-flow part and DSH's composer below grows with its draft, and the
          // scroll area clamps its scrollTop to the shorter content only after this effect has measured
          // (seen in the lab: the root sat 63px high here, more with a tall draft). The seat then lands lower
          // with no size change, so a window measured before that stayed too short with the transcript
          // showing above it. The clamp, like any scroll of the scroll area, fires a scroll event there.
          React.useLayoutEffect(() => {
            const root = refs.root.current
            const scroller = root?.closest(ASKS_UI.scrollBody)
            const measure = () => {
              const top = scroller ? scroller.getBoundingClientRect().top : 0
              const next = { width: root.clientWidth, height: Math.max(0, Math.round(root.getBoundingClientRect().top - top)) }
              // Unchanged: keep the state, so scrolling under the open window does not re-render it.
              setSize((now) => (now.width === next.width && now.height === next.height ? now : next))
            }
            measure()
            const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
            observer?.observe(root)
            if (scroller) observer?.observe(scroller)
            // Approach D: DSH's composer below the dock grows with the answers' block, which lifts the dock
            // without resizing it; the composer band it sits in (an ancestor) does resize, so every ancestor
            // up to the scroll area is watched too (seen in the lab: the window's head went under the page header).
            for (let box = root.parentElement; box && box !== scroller; box = box.parentElement) observer?.observe(box)
            scroller?.addEventListener('scroll', measure, { passive: true })
            addEventListener('resize', measure)
            return () => { observer?.disconnect(); scroller?.removeEventListener('scroll', measure); removeEventListener('resize', measure) }
          }, [])
          React.useLayoutEffect(() => {
            Object.assign(deck.view, { root: refs.root.current, sheet: refs.sheet.current, stack: refs.stack.current, ghosts: refs.ghosts.current, flings: refs.flings.current, composer: refs.composer.current })
          })
          React.useEffect(() => () => { Object.keys(deck.view).forEach((key) => { deck.view[key] = null }) }, [])
          // v3 ④: opening slides the whole window up out of the composer seat.
          React.useLayoutEffect(() => { if (refs.sheet.current) M.slideOpen(refs.sheet.current) }, [])

          // Motion of the last change (consumed once): FLIP of the layers, drops, the fling; arrivals float in.
          // A motion stored before this window mounted belongs to a window that is gone (its ghosts and
          // fling were cut from that DOM): it counts as played, or closing right after an answer and
          // reopening would replay the answered card's exit (the owner, 2026-12-11).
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
              change.drops.forEach((drop, index) => M.slideOut(drop.copy, drop.box, refs.ghosts.current, drop.scrollTop, index * seconds(MOTION.dropChain.stagger), change.drops.length - index))
              if (change.fling && refs.flings.current) M.fling(change.fling.copy, change.fling.box, refs.flings.current, change.fling.kind)
              M.pushLayers(layers, stack, change.before, TAB, change.enter, change.surface ? MOTION.surface : MOTION.enter)
            } else if (rendered.current) {
              // v6 ②: a tab that comes in from behind (a new question) floats up and fades in.
              const fresh = layers.filter((element) => !rendered.current.has(element.dataset.key))
              fresh.forEach((element) => M.floatIn(element))
              if (fresh.length) kit.motion.pop(stack.parentElement.querySelector('[' + HOOK.count + ']'))
            }
            rendered.current = new Set(keys)
          })

          // The expanded card (expandedKeyOf), never a front of the window's own reckoning.
          const front = shown.find((entry) => entry.key === expandedKeyOf(state))
          const frontKey = front?.key
          const text = frontKey ? draftOf(state, frontKey) : ''
          // A card always opens at its top, message first (v5 ③); its answer field takes the focus.
          const markMore = () => {
            const scroll = refs.scroll.current
            scroll?.parentElement.toggleAttribute(A.more, scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - ASKS_UI.moreEpsilonPx)
          }
          React.useLayoutEffect(() => {
            if (refs.scroll.current) refs.scroll.current.scrollTop = 0
            markMore()
            refs.composer.current?.focusEnd()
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
          // "n / N" counts in arrival order among the cards still in the deck (v2 ①).
          const position = shown.length ? entries.filter((entry) => shown.includes(entry)).indexOf(front) + 1 : 0
          const single = shown.length < 2
          const renderRow = (row) => renderSlot?.(ASKS_UI.rowSlot, { row, stale, expanded: true, refresh: deck.stream.refresh }, { only: row.source })
          const field = { api: refs.composer, value: text, onChange: deck.setDraft, onSubmit: deck.capture, placeholder: copy.placeholder, sendLabel: copy.sendLabel, disabled: locked }
          return h('div', { ref: refs.root, className: C.seat, [A.narrow]: narrow || undefined, [HOOK.deck]: true, [HOOK.stale]: stale ? health : undefined },
            h('section', { ref: refs.sheet, className: C.sheet, style: { height: size.height + 'px' }, 'aria-label': copy.waiting },
              h('div', { className: C.head },
                state.sentNote ? h(SentLine, { copy, count: state.sentNote }) : h('span', { className: C.hello }, copy.waiting),
                h('span', { className: C.gap }),
                h('span', { className: C.nav },
                  h('button', { type: 'button', className: C.icon, 'aria-label': copy.previous, disabled: single, onClick: () => deck.rotate(-1), [HOOK.prev]: true }, h(Chevron, { way: 'left', size: ICON.navSize })),
                  h('span', { className: C.count, [HOOK.count]: true }, position + ' / ' + shown.length),
                  h('button', { type: 'button', className: C.icon, 'aria-label': copy.next, disabled: single, onClick: () => deck.rotate(1), [HOOK.next]: true }, h(Chevron, { way: 'right', size: ICON.navSize }))),
                // Close sits where the pile line's chevron opened it.
                h('button', { type: 'button', className: C.icon, 'aria-label': copy.close, onClick: deck.close, [HOOK.close]: true }, h(Chevron, { way: 'down' }))),
              h(kit.StreamNotice, { health, lang }),
              // The band for the tabs is reserved for the most cards this width shows (v4 ④): the front card's top never moves.
              h('div', { ref: refs.stack, className: C.stack, [A.pair]: geometry.pair || undefined, style: { paddingTop: geometry.reserve + 'px' } },
                [...backs].reverse().map((entry) => {
                  const depth = backs.indexOf(entry) + 1
                  return h(BackLayer, { key: entry.key, entry, depth, geometry, copy, answered: isAnswered(entry, state), on: hoverOn })
                }),
                front ? h(FrontCard, {
                  key: front.key, entry: front, copy, lang, text, answer: state.answers[front.key], locked,
                  warned: state.pickWarning?.key === front.key, scroll: refs.scroll, onScroll: markMore,
                  onPick: deck.pick, onSkip: deck.skip, onZoom: setZoom, renderRow, field,
                }) : null,
                h('div', { ref: refs.ghosts, className: C.ghosts })),
              h(ImageViewer, { image: zoom, onClose: () => setZoom(null) })),
            h('div', { ref: refs.flings, className: C.flings }))
        }
      }

      return { createDeck, makePile, tabTitle }
    }
    return { part }
  },
})
