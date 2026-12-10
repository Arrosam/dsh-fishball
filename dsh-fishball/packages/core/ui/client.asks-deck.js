/**
 * The ask deck (design v9, approved by the owner 2026-12-10: "这个设计对了…开始开发吧"). The card is
 * the answer channel: everything needed to answer is on it, and the answer is given through the
 * composer copy in the seat, never through DSH's own composer.
 *
 * - Closed: one pile line in DSH's `conversation.input.dock` above the composer (`Pile`).
 * - Open: the `conversation.composer` chain elects `Seat`, which takes the composer seat (DSH keeps
 *   its own composer mounted beneath, hidden, with its draft) and lays the answer window OVER the
 *   whole conversation area above it (v4 ②, v5 ①): a fixed height measured from the page, never from
 *   the card (v4 ④), a head (Send answered, ‹ n / N ›, close), and the folder stack.
 * - Answers accumulate (v2 ⑥): the copy's send captures the front question's answer and the deck moves
 *   on; when every question is answered all go in ONE request (ONE Fishball message); Send answered
 *   sends what is answered so far.
 *
 * A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-deck.js',
  factory() {
    function part(kit) {
      const { React, h, ASKS_UI, LAYOUT, MOTION, COPY, DECK_CSS: C, DECK_ATTR: A, motion: M } = kit
      const { entriesOf, pickText, clearsTyping, sendBodyOf, rotated, stackGeometry, without, BackLayer, FrontCard, ImageViewer, ComposerCopy, tabTitle } = kit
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
        // The page language the window last drew in: the stamp and a refusal are written in it.
        let lang = Object.keys(COPY)[0]
        const presses = kit.pressStore()
        /** The window's DOM, while open (the controller animates through it). */
        const view = { root: null, sheet: null, stack: null, ghosts: null, flings: null, composer: null }
        let sentTimer
        let lastEntries = []

        const visibleOrder = (state = store.get()) => state.order.filter((key) => !state.sending.includes(key))
        const entryOf = (key) => lastEntries.find((entry) => entry.key === key)
        const frontKey = () => visibleOrder()[0]
        const answeredOf = (keys, answers) => keys.filter((key) => isAnswered(entryOf(key), answers))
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
          store.move({ ...patch, pickWarning: null, order: Object.freeze([...rotated(order, steps), ...state.sending]) },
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

        /** After a capture or a skip: fling the front away; send all once every question is answered (v2 ⑥). */
        function advance(kind, captured) {
          const state = store.get()
          const key = frontKey()
          const answers = Object.freeze({ ...state.answers, [key]: captured })
          const drafts = Object.freeze(without(state.drafts, [key]))
          const fling = flingOf(kind)
          const order = visibleOrder(state)
          const answered = answeredOf(order, answers)
          if (answered.length === order.filter((item) => entryOf(item)?.answerable).length) {
            store.set({ answers, drafts })
            send(answered, fling)
            return
          }
          let steps = 1
          while (answers[order[steps]]) steps += 1
          rotate(steps, { answeredKey: key, patch: { answers, drafts }, fling })
        }

        /** Captures the copy's text as the front question's answer (v2 ⑤); nothing reaches Fishball yet. */
        function capture(text) { if (frontKey() && entryOf(frontKey())?.answerable) advance(EXIT.answer, Object.freeze({ text: text.trim() })) }
        function skip() { if (frontKey()) advance(EXIT.skip, Object.freeze({ text: '', skipped: true })) }

        /**
         * ONE answer request for `keys` (v2 ⑥: one Fishball message). The sent cards leave the deck at
         * once and wait for the frame that drops them; a refusal brings them back with their answers.
         */
        function send(keys, fling) {
          const state = store.get()
          const body = sendBodyOf(lastEntries, state.answers, keys)
          if (body[ASKS_UI.cardsField].length === 0 || presses.get(ASKS_UI.sendKey).sending) return
          const sent = answeredOf(keys, state.answers)
          const before = snap()
          const sending = Object.freeze([...state.sending, ...sent])
          const left = state.order.filter((key) => !sending.includes(key))
          store.move({ sending, sentNote: sent.length, refused: null }, { kind: MOTION.kind.rotate, before, drops: [], enter: {}, surface: false, fling })
          clearTimeout(sentTimer)
          sentTimer = setTimeout(() => store.set({ sentNote: null }), ASKS_UI.sentNoteMs)
          // The window slides away after the last card (v3 ④), unless a card arrived meanwhile.
          if (left.length === 0) setTimeout(() => { if (visibleOrder().length === 0) close() }, MOTION.closeAfterLast)
          const sentLang = lang
          // The reply's refusal, read once: `settle` runs only for a press that is not stale, so a stale
          // press leaves it null.
          let why = null
          void presses.run(ASKS_UI.sendKey, () => kit.press(ASKS_UI.answer, body), (reply) => { why = kit.refusalText(reply, sentLang); return { refused: why } })
            .then(({ stale }) => {
              if (stale || why === null) return
              const now = store.get()
              clearTimeout(sentTimer)
              store.set({ sending: Object.freeze(now.sending.filter((key) => !sent.includes(key))), sentNote: null, refused: kit.joinSentences(sentLang, COPY[sentLang].refused, why) })
            })
        }
        const sendAnswered = () => { const state = store.get(); send(answeredOf(visibleOrder(state), state.answers)) }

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
        const draftOf = (state, key) => state.drafts[key] ?? (state.answers[key] && !state.answers[key].skipped ? state.answers[key].text : '')

        const open = () => store.set({ open: true, arrived: 0 })
        function close() {
          if (!store.get().open) return
          const done = () => store.set({ open: false })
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
        return Object.freeze({ ctx, setLang, stream, store, presses, view, visibleOrder, draftOf, hold, clearHover, rotate, capture, skip, sendAnswered, pick, setDraft, open, close })
      }

      const useStore = (deck) => React.useSyncExternalStore(deck.store.subscribe, deck.store.get)
      /** A mounted view keeps the deck following the frames (see `hold`). */
      const useDeckSync = (deck) => React.useEffect(deck.hold, [])
      const useFrame = (deck) => React.useSyncExternalStore(deck.stream.subscribe, deck.stream.get)
      /** The entries in the deck's order, without the ones in flight. */
      const shownEntries = (deck, state, entries) => deck.visibleOrder(state).map((key) => entries.find((entry) => entry.key === key)).filter(Boolean)
      /** One rule for "answered": a question with a captured answer (a review row is never answered here). */
      const isAnswered = (entry, answers) => Boolean(entry?.answerable && answers[entry.key])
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

      /** The closed pile line (v2 ①, v3 ⑤): the waiting count, the front's tag and title, three mini tabs. */
      function makePile(deck) {
        return function FishballAsks({ sessionId }) {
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
          if (shown.length === 0 && !state.sentNote) return null
          const answered = shown.filter((entry) => isAnswered(entry, state.answers)).length
          const front = shown[0]
          return h('div', { className: kit.css.dock, [HOOK.pile]: true, [HOOK.stale]: health === kit.HEALTH.live ? undefined : health },
            state.sentNote ? h(SentLine, { copy, count: state.sentNote }) : null,
            h(kit.StreamNotice, { health, lang }),
            // A refusal after the window closed itself (the last answer was sent) still reaches the user.
            h(Refusal, { text: state.refused }),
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

      const Refusal = ({ text }) => (text ? h('p', { className: C.refusal, role: 'alert' }, text) : null)

      function SentLine({ copy, count }) {
        return h('div', { className: C.sentLine, role: 'status', [HOOK.sent]: count },
          h('span', { className: C.tick, 'aria-hidden': true }, ASKS_UI.tick), h('span', null, copy.sent(count)), h('span', { className: C.wait }, copy.waitingForFishball))
      }

      /** The open window in the composer seat (the `conversation.composer` chain entry). */
      function makeSeat(deck) {
        return function FishballAskDeck({ matched, sessionId: current, renderSlot }) {
          const sessionId = matched?.sessionId ?? current
          const { lang, copy, frame, health, state, entries, shown } = useDeckView(deck, sessionId)
          React.useEffect(() => deck.setLang(lang), [lang])
          // The manager moved to another conversation (history trim): this window closes; the pile there reopens it.
          React.useEffect(() => { if (frame.managerSessionId != null && frame.managerSessionId !== sessionId) deck.store.set({ open: false }) }, [frame.managerSessionId, sessionId])
          const { sending } = kit.usePress(deck.presses, ASKS_UI.sendKey)
          const stale = health !== kit.HEALTH.live
          const locked = stale || sending
          const refs = { root: React.useRef(null), sheet: React.useRef(null), stack: React.useRef(null), ghosts: React.useRef(null), flings: React.useRef(null), scroll: React.useRef(null), composer: React.useRef(null) }
          const [size, setSize] = React.useState({ width: 0, height: 0 })
          const [zoom, setZoom] = React.useState(null)
          const narrow = size.width > 0 && size.width < ASKS_UI.narrowPx
          const geometry = stackGeometry(size.width, narrow, LAYOUT)

          // v5 ①: the window reaches from the top of the conversation's scroll area (the page header's
          // bottom) down to the seat: measured from the page, never from the card (v4 ④).
          // The seat also MOVES without resizing, so sizes alone are not enough: opening shrinks DSH's sticky
          // composer seat from the closed composer (the pile line, a typed draft) to this copy, and the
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

          const front = shown[0]
          const frontKey = front?.key
          const text = frontKey ? deck.draftOf(state, frontKey) : ''
          // A card always opens at its top, message first (v5 ③); the copy takes the focus.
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

          const answered = shown.filter((entry) => isAnswered(entry, state.answers))
          const backs = shown.slice(1, 1 + geometry.max)
          // "n / N" counts in arrival order among the cards still in the deck (v2 ①).
          const position = shown.length ? entries.filter((entry) => shown.includes(entry)).indexOf(front) + 1 : 0
          const single = shown.length < 2
          const renderRow = (row) => renderSlot?.(ASKS_UI.rowSlot, { row, stale, expanded: true, refresh: deck.stream.refresh }, { only: row.source })
          const placeholder = front?.answerable ? copy.placeholder : copy.reviewPlaceholder
          return h('div', { ref: refs.root, className: C.seat, [A.narrow]: narrow || undefined, [HOOK.deck]: true, [HOOK.stale]: stale ? health : undefined },
            h('section', { ref: refs.sheet, className: C.sheet, style: { height: size.height + 'px' }, 'aria-label': copy.waiting },
              h('div', { className: C.head },
                state.sentNote ? h(SentLine, { copy, count: state.sentNote }) : h('span', { className: C.hello }, copy.waiting),
                h('span', { className: C.gap }),
                answered.length ? h('button', { type: 'button', className: C.early, disabled: locked, onClick: deck.sendAnswered, [HOOK.early]: true },
                  h('span', { className: C.earlyN }, answered.length), h('span', { className: C.earlyLong }, copy.sendAnswered), h('span', { className: C.earlyShort }, copy.sendShort)) : null,
                h('span', { className: C.nav },
                  h('button', { type: 'button', className: C.icon, 'aria-label': copy.previous, disabled: single, onClick: () => deck.rotate(-1), [HOOK.prev]: true }, h(Chevron, { way: 'left', size: ICON.navSize })),
                  h('span', { className: C.count, [HOOK.count]: true }, position + ' / ' + shown.length),
                  h('button', { type: 'button', className: C.icon, 'aria-label': copy.next, disabled: single, onClick: () => deck.rotate(1), [HOOK.next]: true }, h(Chevron, { way: 'right', size: ICON.navSize }))),
                // Close sits where the pile line's chevron opened it.
                h('button', { type: 'button', className: C.icon, 'aria-label': copy.close, onClick: deck.close, [HOOK.close]: true }, h(Chevron, { way: 'down' }))),
              h(kit.StreamNotice, { health, lang }),
              h(Refusal, { text: state.refused }),
              // The band for the tabs is reserved for the most cards this width shows (v4 ④): the front card's top never moves.
              h('div', { ref: refs.stack, className: C.stack, [A.pair]: geometry.pair || undefined, style: { paddingTop: geometry.reserve + 'px' } },
                [...backs].reverse().map((entry) => {
                  const depth = backs.indexOf(entry) + 1
                  return h(BackLayer, { key: entry.key, entry, depth, geometry, copy, answered: Boolean(state.answers[entry.key]), on: hoverOn })
                }),
                front ? h(FrontCard, {
                  key: front.key, entry: front, copy, lang, text, answer: state.answers[front.key], locked,
                  warned: state.pickWarning?.key === front.key, scroll: refs.scroll, onScroll: markMore,
                  onPick: deck.pick, onSkip: deck.skip, onZoom: setZoom, renderRow,
                }) : null,
                h('div', { ref: refs.ghosts, className: C.ghosts })),
              h(ImageViewer, { image: zoom, onClose: () => setZoom(null) })),
            h(ComposerCopy, {
              api: refs.composer, value: text, onChange: deck.setDraft, onSubmit: deck.capture, placeholder, sendLabel: copy.sendLabel,
              disabled: locked || !front?.answerable, kind: front?.kind,
            }),
            h('div', { ref: refs.flings, className: C.flings }))
        }
      }

      return { createDeck, makePile, makeSeat, tabTitle }
    }
    return { part }
  },
})