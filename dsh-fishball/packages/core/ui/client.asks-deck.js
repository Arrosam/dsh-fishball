/**
 * The ask deck (design v9, approved by the owner 2026-12-10: "这个设计对了…开始开发吧"). Everything needed
 * to answer is on the card; the answer is typed in DSH's own composer (the owner, 2026-12-11: the card
 * area shows only the question, its options and Skip, never a second input).
 *
 * - Closed: one pile line in DSH's `conversation.input.dock` above the composer (`Pile`).
 * - Open: the same dock draws the answer window OVER the whole conversation area above the composer
 *   (v4 ②, v5 ①): a fixed height measured from the page, never from the card (v4 ④), a head
 *   (‹ n / N ›, close) and the folder stack. DSH's composer stays visible and usable below it.
 * - One card, one answer, at once (the owner, 2026-12-11): while a card is expanded, a send from DSH's
 *   composer (Enter or its Send button, slash lines included) is intercepted (`useSendIntercept`) and
 *   posted to core's answer route as that question's answer; it never becomes a chat message. With
 *   no card expanded every send is DSH's own. An option click writes its label into DSH's composer.
 *
 * A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-deck.js',
  factory() {
    function part(kit) {
      const { React, h, ASKS_UI, LAYOUT, MOTION, COPY, DECK_CSS: C, DECK_ATTR: A, motion: M } = kit
      const { entriesOf, pickText, clearsTyping, wireAnswerOf, skipAnswerOf, answerBodyOf, overLimitOf, visibleOrderOf, expandedKeyOf, rotated, stackGeometry, BackLayer, FrontCard, ImageViewer, tabTitle } = kit
      const PHASE = ASKS_UI.inputPhase
      const DSH = ASKS_UI.composer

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

      /** The deck's shared model: one frame stream, one store, one press store, for both slot trees. */
      function createDeck({ ctx }) {
        const stream = kit.topicStream({ topic: kit.topic.asks, initial: NO_FRAME, valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards) })
        const store = kit.deckStore()
        /** The window's DOM, while open (the controller animates through it). */
        const view = { root: null, sheet: null, stack: null, ghosts: null }
        let sentTimer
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
          const target = rotated(order, steps)[0]
          const enter = {}
          if (drops.length) {
            const O = MOTION.slideOut
            const gap = seconds(MOTION.dropChain.stagger)
            drops.forEach((_, index) => { enter[goneRound[index]] = index * gap + seconds(O.ms) * MOTION.surface.afterOut })
            if (steps >= MOTION.dropChain.minSteps) enter[target] = (drops.length - 1) * gap + seconds(O.ms) * MOTION.dropChain.targetAfter
          }
          move({ pickWarning: null, order: Object.freeze([...rotated(order, steps), ...state.sending]), sending: Object.freeze([...state.sending, ...sent]) },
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
        const closeAfter = () => setTimeout(() => { if (visibleOrder().length === 0) close() },
          Math.max(0, exitsEnd - Date.now()) + MOTION.closeAfterLast)

        /**
         * The expanded card `key` leaves by the tab switch (the owner, 2026-12-11: 「卡片边框先轻微闪一下绿光；再用现有
         * 的切换标签动画，把这张问题卡片滑下去」, and later the same day: the flash and the slide start TOGETHER): an
         * answer's drop copy flashes its border as it starts to fall (the window plays both on the copy at once:
         * the live card is gone with this change). A skip, and everything under reduced motion, only drops. The
         * last card drops with nothing surfacing, and the window closes once the drop has played.
         */
        function leave(key, kind) {
          rotate(1, [key], kind === EXIT.answer && !M.reduced())
          store.set({ sentNote: (store.get().sentNote ?? 0) + 1 })
          clearTimeout(sentTimer)
          sentTimer = setTimeout(() => store.set({ sentNote: null }), ASKS_UI.sentNoteMs)
          if (visibleOrder().length === 0) closeAfter()
        }

        /**
         * Posts the expanded question's answer at once (the owner, 2026-12-11: per answer, through core's answer
         * route; Fishball gets the readable summary and the card/question ids in its envelope). The card leaves
         * as the post starts: core publishes the frame that drops the question BEFORE it answers the post, so a
         * card that waited for the reply would vanish with that frame, unanimated. A refusal brings it back to
         * the front with the reply shown on it (`store.posted`). One post at a time; resolves whether core took it.
         */
        async function post(kind, answerOf) {
          const key = frontKey()
          const entry = entryOf(key)
          if (store.get().posting !== null || !entry?.answerable) return false
          store.set({ posting: key, pickWarning: null })
          leave(key, kind)
          const reply = await kit.press(ASKS_UI.answer, answerBodyOf(entry, answerOf(entry.question)))
          // Whether core took it, by the kit's one reading of an answer (no sentence without a refusal).
          const taken = kit.refusalText(reply) === null
          if (!taken) { clearTimeout(sentTimer); store.set({ sentNote: null }) }
          store.posted(key, taken ? null : reply)
          return taken
        }

        /**
         * The text sent from DSH's composer while a card is expanded, as its answer: never blank, never over the
         * question's bound (the card shows the bound; its provider would refuse it anyway).
         */
        function capture(text) {
          const question = entryOf(frontKey())?.question
          if (!question || text.trim() === '' || overLimitOf(question, text) > 0) return Promise.resolve(false)
          return post(EXIT.answer, (asked) => wireAnswerOf(asked, text))
        }
        const skip = () => post(EXIT.skip, skipAnswerOf)

        /**
         * An option click over DSH's composer `text` (the owner, 2026-12-11): a pick that would drop typed text
         * first only shows the tooltip by that option; a second click on the same option while it is still
         * visible writes the pick. Any other pick is written at once, through DSH's public setDraft.
         */
        function pick(index, text, inputActions) {
          const key = frontKey()
          const entry = entryOf(key)
          const state = store.get()
          if (!entry?.answerable || state.posting !== null) return
          const tip = state.pickWarning
          const confirmed = tip?.key === key && tip.index === index && Date.now() < tip.until
          if (!confirmed && clearsTyping(entry.question, text)) {
            const until = Date.now() + MOTION.tip.visibleMs
            store.set({ pickWarning: Object.freeze({ key, index, until }) })
            clearTimeout(tipTimer)
            tipTimer = setTimeout(() => { if (store.get().pickWarning?.until === until) store.set({ pickWarning: null }) }, MOTION.tip.visibleMs)
            return
          }
          store.set({ pickWarning: null })
          inputActions?.setDraft(pickText(entry.question, text, index))
        }

        const open = () => store.set({ open: true, arrived: 0 })
        /**
         * Slides the window away (v3 ④), then unmounts it. Drops play inside the window's sheet, so one still
         * in flight slides away with it (`closeAfter` waits for them before an automatic close).
         */
        let closing = false
        function close() {
          if (!store.get().open || closing) return
          closing = true
          const unmount = () => { closing = false; store.set({ open: false }) }
          if (view.sheet) M.slideClose(view.sheet, unmount)
          else unmount()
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

        /** The expanded card when it is a question (a contributed review row answers through its own slot). */
        const expandedQuestion = () => { const entry = entryOf(frontKey()); return entry?.answerable ? entry : undefined }

        return Object.freeze({ ctx, stream, store, view, visibleOrder, expandedQuestion, hold, clearHover, rotate, capture, skip, pick, open, close })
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
      /** DSH's composer card of the conversation the deck draws in: the nearest one reachable from the deck's own DOM. */
      function composerCardNear(element) {
        for (let box = element?.parentElement; box; box = box.parentElement) {
          const card = box.querySelector(DSH.card)
          if (card) return card
        }
        return null
      }

      /**
       * THE send interception (the owner, 2026-12-11: while a card is expanded, a send from DSH's own composer is
       * captured as that card's answer and is not delivered as a chat message; with no card expanded the message
       * behaves exactly as normal; slash-command lines are captured too, so commands do not run while a card is expanded).
       * DSH has no public hook before its own send, so the window listens on DSH's composer card in the capture
       * phase: an Enter that DSH would send, or a click on its Send button with something to send, is stopped
       * there, before DSH's editor and button see it, and the draft (`useInput`, DSH's public input face) is posted
       * as the expanded card's answer; DSH's composer is cleared through `inputActions.setDraft` once core took it,
       * unless the owner changed the draft meanwhile. A blank or over-long draft, a held-down Enter and a send while
       * a post is in flight are swallowed and post nothing. Only while a card is expanded (the window is open and
       * its front is a question) and DSH would take a send (its phase plain or claimed); otherwise every event is
       * DSH's own. A host without the input face keeps DSH's sends as they are.
       */
      function useSendIntercept(deck, { inputActions, useInput }, root, active) {
        const raw = useInput ? useInput((input) => input.draft) : ''
        const phase = useInput ? useInput((input) => input.phase) : null
        const attached = useInput ? useInput((input) => input.attachmentIds?.length ?? 0) : 0
        const latest = React.useRef(null)
        // `editable`: DSH would take a send or an edit now (not while it adjudicates, submits or sends).
        latest.current = { draft: typeof raw === 'string' ? raw : '', editable: phase === PHASE.plain || phase === PHASE.claimed, attached, active }
        React.useEffect(() => {
          const card = composerCardNear(root.current)
          if (!card || !useInput) return undefined
          let composedAt = -Infinity
          // DSH's own composer is locked (blocked, removed, no session): its primary button is then Stop or
          // nothing, and no send exists to take.
          const locked = () => card.querySelector(DSH.editor)?.getAttribute(DSH.locked) === DSH.lockedValue
          const expanded = () => latest.current.active && latest.current.editable && !locked() && deck.expandedQuestion() !== undefined
          const answer = (event) => {
            event.preventDefault()
            event.stopPropagation()
            if (event.repeat) return
            const sent = latest.current.draft
            // The owner's draft is cleared only once core took it, and only if it was not changed meanwhile.
            void deck.capture(sent).then((taken) => {
              if (taken && latest.current.draft === sent) inputActions?.setDraft('')
            })
          }
          const onComposed = () => { composedAt = Date.now() }
          const onKey = (event) => { if (isSendKey(event, card, composedAt) && expanded()) answer(event) }
          const onClick = (event) => {
            const send = event.target instanceof Element ? event.target.closest(DSH.send) : null
            const now = latest.current
            if (send && card.contains(send) && !send.disabled && (now.draft.trim() !== '' || now.attached > 0) && expanded()) answer(event)
          }
          card.addEventListener(DSH.compositionEnd, onComposed, true)
          card.addEventListener(DSH.keydown, onKey, true)
          card.addEventListener(DSH.click, onClick, true)
          return () => {
            card.removeEventListener(DSH.compositionEnd, onComposed, true)
            card.removeEventListener(DSH.keydown, onKey, true)
            card.removeEventListener(DSH.click, onClick, true)
          }
        }, [])
        return latest.current
      }

      /**
       * The dock (v2 ①, v3 ⑤): closed, the pile line (the waiting count, the front's tag and title, three
       * mini tabs); open, the answer window over the conversation, which intercepts DSH's sends while a card
       * is expanded.
       */
      function makePile(deck) {
        const Window = makeWindow(deck)
        return function FishballAsks({ sessionId, renderSlot, inputActions, useInput }) {
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          const live = health === kit.HEALTH.live && frame !== NO_FRAME && frame.managerSessionId != null
          const own = Boolean(sessionId) && sessionId === frame.managerSessionId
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
          if (state.open) return h(Window, { sessionId, renderSlot, inputActions, useInput, live })
          if (shown.length === 0 && !state.sentNote) return null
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
            h('span', { className: C.label }, copy.waiting, ' ', h('span', { className: C.count, [HOOK.pileCount]: shown.length }, '· ' + (shown.length > ASKS_UI.badgeMax ? ASKS_UI.badgeMax + '+' : shown.length))),
            h('span', { className: C.peek }, front.title),
            h('span', { className: C.chevron, 'aria-hidden': true }, h(Chevron, { way: 'up' }))) : null)
        }
      }

      function SentLine({ copy, count }) {
        return h('div', { className: C.sentLine, role: 'status', [HOOK.sent]: count },
          h('span', { className: C.tick, 'aria-hidden': true }, ASKS_UI.tick), h('span', null, copy.sent(count)), h('span', { className: C.wait }, copy.waitingForFishball))
      }

      /** The open window, drawn in the dock above DSH's composer (no takeover: the composer stays visible). */
      function makeWindow(deck) {
        return function FishballAskDeck({ sessionId, renderSlot, inputActions, useInput, live }) {
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          // The manager moved to another conversation (history trim): this window closes; the pile there reopens it.
          React.useEffect(() => { if (frame.managerSessionId != null && frame.managerSessionId !== sessionId) deck.store.set({ open: false }) }, [frame.managerSessionId, sessionId])
          const stale = health !== kit.HEALTH.live
          const locked = stale
          const refs = { root: React.useRef(null), sheet: React.useRef(null), stack: React.useRef(null), ghosts: React.useRef(null), scroll: React.useRef(null) }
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
            Object.assign(deck.view, { root: refs.root.current, sheet: refs.sheet.current, stack: refs.stack.current, ghosts: refs.ghosts.current })
          })
          React.useEffect(() => () => { Object.keys(deck.view).forEach((key) => { deck.view[key] = null }) }, [])
          // v3 ④: opening slides the whole window up out of the composer seat.
          React.useLayoutEffect(() => { if (refs.sheet.current) M.slideOpen(refs.sheet.current) }, [])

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
              if (fresh.length) kit.motion.pop(stack.parentElement.querySelector('[' + HOOK.count + ']'))
            }
            rendered.current = new Set(keys)
          })

          // The expanded card (expandedKeyOf), never a front of the window's own reckoning.
          const front = shown.find((entry) => entry.key === expandedKeyOf(state))
          const frontKey = front?.key
          // DSH's composer draft: the expanded question's answer, what its options show as picked.
          const composer = useSendIntercept(deck, { inputActions, useInput }, refs.root, live)
          const text = composer.draft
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
          // "n / N" counts in arrival order among the cards still in the deck (v2 ①).
          const position = shown.length ? entries.filter((entry) => shown.includes(entry)).indexOf(front) + 1 : 0
          const single = shown.length < 2
          const renderRow = (row) => renderSlot?.(ASKS_UI.rowSlot, { row, stale, expanded: true, refresh: deck.stream.refresh }, { only: row.source })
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
                  return h(BackLayer, { key: entry.key, entry, depth, geometry, copy, on: hoverOn })
                }),
                front ? h(FrontCard, {
                  key: front.key, entry: front, copy, lang, text, locked: locked || state.posting !== null,
                  tip: state.pickWarning?.key === front.key ? state.pickWarning : null,
                  refused: state.refused[front.key] ? kit.refusalText(state.refused[front.key], lang) : undefined, scroll: refs.scroll, onScroll: markMore,
                  // A pick rewrites DSH's draft, so never while DSH holds it for a send (it restores it on a failure).
                  onPick: (index) => { if (composer.editable) deck.pick(index, text, inputActions) }, onSkip: deck.skip, onZoom: setZoom, renderRow,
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
