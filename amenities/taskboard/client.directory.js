/**
 * Every screen's frame and its directory (Back, the levels from Home, the "…" fold) and the board's
 * scrollport, which keeps each place's offset, the anchor row in view and the focus across live changes.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.directory.js',
  factory() {
    function part({ React, h, ui, BOARD, S, HOOK, classes, reducedMotion, iconButton, QuoteGlyph, PRESENCE, usePresence, presenceClass, Notice, Fish, marked, attr, Root }) {
      const { IconChevronLeftOutlineRegular } = ui
      /**
       * The screen header's corner control, icon-only and quiet until hovered: the board's settings gear,
       * and on the settings screen the way back in exactly the same spot and size (the user, 2026-11-29:
       * after a click the eyes stay where they clicked, so the way back must appear right there).
       */
      const Corner = ({ children }) => h('span', { className: S.corner }, children)
      const cornerButton = (label, Icon, onClick, action) => iconButton(label, Icon, onClick, { [HOOK.action]: action })

      /**
       * Every screen's frame: its heading (focused when the screen opens, so a keyboard or screen-reader
       * user lands on it), its corner control (`corner`: the board's settings gear, or `back`: the close
       * button the settings screen puts in that same corner) and its outcome and connection lines. The
       * header never wraps the corner: it stays at the top right on every screen. Home's title bar is the
       * fish and the title inside the cockpit band (docs/design/taskboard-home); every other screen's is
       * Back and its directory (`trail`: the levels above it, `title` its own), the owner, 2026-12-05:
       * "子级页面里改为显示返回按钮和 directory 导航". That bar stays at the top with its `band` (a
       * Project's summary) as one sticky unit. `quote` (`{ id, onClick }`, a Project's screen) makes the
       * directory's current level quote that Project.
       */
      function Screen({ t, title, back, trail, quote, corner, band, focus, headingRef, lines, extra, children }) {
        const own = React.useRef(null)
        // The board passes its own ref, so an action that removes the focused control can move focus here.
        const heading = headingRef ?? own
        React.useEffect(() => { if (focus) heading.current?.focus({ preventScroll: true }) }, [])
        const top = back
          ? h('div', { className: S.top },
            iconButton(back.label, IconChevronLeftOutlineRegular, back.onClick, { [HOOK.action]: BOARD.action.back }),
            h(Crumbs, { t, trail, title, quote, headingRef: heading }), corner ?? null)
          : h('div', { className: S.top },
            h('span', { className: S.headingIcon, 'aria-hidden': true }, h(Fish, { size: BOARD.headingIconPx })),
            h('h2', { className: S.heading, tabIndex: -1, ref: heading }, title), corner ?? null)
        // A child screen enters whole; Home's zones enter on their own (client.home.js Zone).
        return h('section', { className: classes(S.screen, back && S.enter), 'aria-label': title, ...extra },
          h('header', { className: back ? S.sticky : S.cockpit, [HOOK.sticky]: true }, top, band),
          lines.filter(Boolean).map((line, index) => h(Notice, { key: index, ...line })),
          children)
      }

      /**
       * A child screen's directory: its levels from Home (the fish mark) to itself, each a jump. A path of
       * more than BOARD.shortPath levels keeps Home, the parent and itself and folds the rest behind "…",
       * whose list names them in order; in a narrow bar the parent gives way first, so the current level
       * (the screen's heading) always shows. `trail`: `[{key, name, home?, onOpen}]`, Home first. With
       * `quote`, the current level is a button quoting what it names (the heading keeps the focus target).
       */
      function Crumbs({ t, trail, title, quote, headingRef }) {
        const [open, setOpen] = React.useState(false)
        const menu = React.useRef(null)
        const menuId = React.useId()
        // The "…" list opens and closes with the shared height-and-fade motion.
        const menuPhase = usePresence(open)
        React.useEffect(() => {
          if (!open) return undefined
          // A press outside the "…" list closes it, as Escape does.
          const close = (event) => { if (!menu.current?.contains(event.target)) setOpen(false) }
          document.addEventListener('pointerdown', close)
          return () => document.removeEventListener('pointerdown', close)
        }, [open])
        const folded = trail.length + 1 > BOARD.shortPath ? trail.slice(1, -1) : []
        const jump = (level, className) => h(BOARD.native.button, {
          key: level.key, type: BOARD.button.type, className, title: level.name, [HOOK.crumb]: level.key, onClick: level.onOpen,
          ...(level.home ? { 'aria-label': level.name } : {}),
        }, level.home ? h(Fish, { size: BOARD.smallIcon }) : level.name)
        // A separator's key is the level's after it, marked so it never collides with that level's own.
        const separator = (key) => h('span', { key: BOARD.pathSeparator + key, className: S.separator, 'aria-hidden': true }, BOARD.pathSeparator)
        const parts = trail.filter((level) => !folded.includes(level)).flatMap((level, index) => [
          index > 0 ? separator(level.key) : null,
          jump(level, classes(S.crumb, level.home && S.homeCrumb)),
          index === 0 && folded.length > 0 ? [separator(BOARD.crumbKey.more), h('span', { key: BOARD.crumbKey.more, className: S.more, ref: menu },
            h(BOARD.native.button, {
              type: BOARD.button.type, className: S.crumb, 'aria-label': t('earlierProjects'), title: t('earlierProjects'),
              'aria-expanded': open, 'aria-controls': menuId, [HOOK.action]: BOARD.action.ancestors, onClick: () => setOpen(!open),
            }, BOARD.ellipsis),
            h('ul', { className: classes(S.ancestors, presenceClass(menuPhase)), id: menuId, hidden: menuPhase === PRESENCE.closed }, folded.map((level) => h('li', { key: level.key }, jump(level, S.ancestor)))))] : null,
        ])
        const onKeyDown = (event) => {
          if (event.key !== BOARD.key.escape || !open) return
          event.preventDefault()
          setOpen(false)
        }
        return h('nav', { className: S.crumbs, 'aria-label': t('projectPath'), [HOOK.breadcrumb]: true, onKeyDown },
          parts, trail.length > 0 ? separator(BOARD.crumbKey.current) : null,
          h('h2', { className: classes(S.heading, S.current), tabIndex: -1, 'aria-current': 'page', title, ref: headingRef }, quote
            // The name in the accent's text colour with the quote mark boxed beside it (the owner, 2026-12-06:
            // it should draw the eye and read as "click to quote").
            ? h(BOARD.native.button, { type: BOARD.button.type, className: S.currentQuote, title: t('quoteTask', { title }), [HOOK.quote]: quote.id, onClick: quote.onClick },
              h('span', { className: S.title }, title), h(QuoteGlyph, { className: classes(S.quoteMark, S.quoteBox) }))
            : title))
      }

      const visibleNodes = (root, ...hooks) => [...root.querySelectorAll(hooks.map(marked).join(','))].filter((node) => node.getClientRects().length > 0)
      const markedBy = (root, hook, value) => visibleNodes(root, hook).find((node) => attr(node, hook) === value)
      /** The rows the scrollport tracks: task cards, Home rows and section toggles (the last only as anchors). */
      const TRACKED = Object.freeze([HOOK.task, HOOK.homeRow, HOOK.sectionToggle])
      const markOf = (node) => {
        const hook = TRACKED.find((name) => node.hasAttribute(name))
        return { hook, value: attr(node, hook) }
      }
      /** A task's row (a card or a Home row), not a section toggle. */
      const isRow = (row) => row.hook !== HOOK.sectionToggle
      const keyOf = ({ hook, value }) => JSON.stringify([hook, value])
      const taskStates = (board) => new Map(board.tasks.map(({ id, status, project_id: projectId }) => [id, status + ':' + projectId]))
      // A card's face is its first child (its row also holds separately drawn details); a Home row is its own face.
      const rowFace = (node) => node.hasAttribute(HOOK.task) ? node.firstElementChild : node
      /** A row's status colour as drawn now (the recolor starts from it). */
      const toneOf = (node) => getComputedStyle(node).getPropertyValue(BOARD.cssVar.tone).trim()
      /** A visual-only copy of a row's face (a card's own face without its separately drawn descendants). */
      const exitCopyOf = (node) => {
        const face = rowFace(node)
        if (face === node) return node.cloneNode(true)
        const copy = node.cloneNode(false)
        copy.append(face.cloneNode(true))
        return copy
      }
      const sectionOf = (node) => attr(node?.closest(marked(HOOK.section)), HOOK.section)
      const inPort = (rect, port) => rect.bottom > port.top && rect.top < port.bottom
      /** The part of the scrollport below the sticky unit: rows under it are not visible anchors. */
      const viewOf = (root, rect) => {
        const sticky = root.querySelector(marked(HOOK.sticky))
        return { top: Math.max(rect.top, sticky?.getBoundingClientRect().bottom ?? rect.top), bottom: rect.bottom }
      }
      const motionOf = (root) => !reducedMotion() && typeof root.getAnimations === 'function'
      /** The shared motion classes a row can wear (client.style.js). */
      const MOTIONS = Object.freeze([S.enter, S.move, S.recolor])

      /** Only the scrollport knows its real pre-commit geometry, including a user's latest real scroll. */
      class BoardPane extends React.Component {
        // The board's scroll root: the owner's ref when given (ManagerBoard reads its offset and places the quote tip).
        root = this.props.rootRef ?? React.createRef()
        animations = new Map()
        writeFocus = null

        rememberWriteFocus(task) {
          const root = this.root.current
          const active = root?.ownerDocument.activeElement
          // A card, or a Home row: either may leave the view when the write lands.
          const row = active?.closest(marked(HOOK.task)) ?? active?.closest(marked(HOOK.homeRow))
          if (row && root.contains(row) && (attr(row, HOOK.task) ?? attr(row, HOOK.homeRow)) === task.id) this.writeFocus = { id: task.id, status: sectionOf(row) }
        }

        getSnapshotBeforeUpdate(previous) {
          const root = this.root.current
          // A move to another place owns the offset: the one Back returns to, else the top (ManagerBoard visit).
          if (previous.place !== this.props.place) return { jump: this.props.restore.current ?? 0 }
          if (!root || !this.props.active || !previous.active || root.clientHeight === 0) return null
          const before = taskStates(previous.board)
          const next = taskStates(this.props.board)
          const changed = new Set()
          for (const [id, state] of next) if (state !== before.get(id)) changed.add(id)
          for (const id of before.keys()) if (!next.has(id)) changed.add(id)
          // Any new board frame may move, add or remove rows: each one animates (unless the owner asked for
          // reduced motion). Rows are measured as drawn, mid-motion included, so a frame arriving while
          // rows still move carries them on from where they are (animateChanges).
          const animate = previous.board !== this.props.board && motionOf(root)
          if (!motionOf(root)) this.stopMotion()
          const rect = root.getBoundingClientRect()
          const port = viewOf(root, rect)
          const rows = visibleNodes(root, ...TRACKED).map((node) => ({ ...markOf(node), node, rect: rowFace(node).getBoundingClientRect() }))
          const visible = rows.filter((row) => inPort(row.rect, port))
          const focused = root.ownerDocument.activeElement
          const active = root.contains(focused) ? focused : null
          const status = sectionOf(active) ?? attr(active, HOOK.segment) ?? attr(active, HOOK.count)
          if (animate) for (const row of visible) {
            row.seen = true
            if (!isRow(row)) continue
            row.exit = exitCopyOf(row.node)
            row.tone = toneOf(row.node)
            row.status = attr(row.node, HOOK.status)
          }
          return { rows, visible, rect, port, active, status, offset: root.scrollTop, animate, changed }
        }

        stopMotion() {
          for (const motion of [...this.animations.values()]) motion.stop()
        }

        componentWillUnmount() { this.stopMotion() }

        componentDidUpdate(_previous, _state, snapshot) {
          const root = this.root.current
          if (!snapshot) return
          if (snapshot.jump !== undefined) {
            this.props.restore.current = undefined
            if (root) root.scrollTop = snapshot.jump
            return
          }
          const { rows, visible, rect, active, status, offset } = snapshot
          const live = new Map(visibleNodes(root, ...TRACKED).map((node) => [keyOf(markOf(node)), node]))
          const now = (row) => live.get(keyOf(row))
          // A task that moved under another heading is not a usable anchor even when still visible.
          const stable = (row) => {
            const element = now(row)
            return element === row.node && (!isRow(row) || (!snapshot.changed.has(row.value) && !this.animations.has(element)))
          }
          const nearest = rows.filter((row) => row.hook === HOOK.sectionToggle).sort((a, b) => Math.abs(a.rect.top - rect.top) - Math.abs(b.rect.top - rect.top))
          const anchor = visible.find(stable) ?? nearest.find(stable)
          const target = anchor ? root.scrollTop + rowFace(now(anchor)).getBoundingClientRect().top - anchor.rect.top : offset
          root.scrollTop = Math.max(0, Math.min(target, root.scrollHeight - root.clientHeight))
          const focused = root.ownerDocument.activeElement
          // A write disables its action while waiting, so native focus may blur before the live move.
          const movedWriteFocus = this.writeFocus && snapshot.changed.has(this.writeFocus.id) ? this.writeFocus : null
          if (movedWriteFocus) this.writeFocus = null
          if (!active && movedWriteFocus && focused === root.ownerDocument.body) {
            this.focusFallback(root, movedWriteFocus.status)
          } else if (active && (!root.contains(active) || active.getClientRects().length === 0) && (focused === root.ownerDocument.body || focused === active)) {
            const quote = attr(active, HOOK.quote)
            const sameControl = quote ? markedBy(root, HOOK.quote, quote) : undefined
            this.focusFallback(root, status, sameControl)
          }
          if (snapshot.animate) this.animateChanges(root, snapshot, live)
        }

        focusFallback(root, status, control) {
          const target = control ?? (status ? markedBy(root, HOOK.sectionToggle, status) : undefined) ?? this.props.heading.current
          target?.focus({ preventScroll: true })
        }
        /**
         * The frame's motions, all CSS (BOARD.motion, client.style.js), each on the whole row (a condensed
         * row draws its own box): a row or section heading seen before and after slides from where it was
         * seen and a row whose status changed recolours from the colour it showed; a row that came into view
         * enters; one that left the view fades out as an inert copy. One this frame did not move or restatus
         * keeps any motion it is still playing (frames come in bursts).
         */
        animateChanges(root, { rows, rect, port }, live) {
          // Only what was in view carries its place (and a row its exit copy and colour): getSnapshotBeforeUpdate.
          const before = new Map(rows.filter((row) => row.seen).map((row) => [keyOf(row), row]))
          for (const [key, old] of before) {
            const node = live.get(key)
            if (isRow(old) && (!node || !inPort(rowFace(node).getBoundingClientRect(), port))) this.animateExit(root, old, rect)
          }
          for (const [key, node] of live) {
            const row = isRow(markOf(node))
            const seen = rowFace(node).getBoundingClientRect()
            if (!inPort(seen, port)) continue
            const old = before.get(key)
            if (!old) { if (row && !this.animations.has(node)) this.playMotion(node, [S.enter]); continue }
            const restatus = row && old.status !== attr(node, HOOK.status)
            if (seen.top === old.rect.top && !restatus) continue
            // Its layout changed: a running motion stops, and it moves on from where it was seen.
            this.animations.get(node)?.stop()
            const delta = old.rect.top - rowFace(node).getBoundingClientRect().top
            const motions = [delta ? [S.move, { [BOARD.motion.fromY]: delta + 'px' }] : null, restatus ? [S.recolor, { [BOARD.motion.fromTone]: old.tone }] : null].filter(Boolean)
            if (motions.length > 0) this.playMotion(node, motions.map(([name]) => name), Object.assign({}, ...motions.map(([, properties]) => properties)))
          }
        }

        /**
         * Plays shared motion classes on a node: sets their custom properties, adds the classes and tracks the
         * CSS animations they start; when those end or are stopped the classes and properties go. Its `stop`
         * cleans up at once, so a following motion on the node starts afresh (the measuring in between
         * flushes the style). Answers the motion's end as a promise.
         */
        playMotion(node, names, properties = {}) {
          this.animations.get(node)?.stop()
          for (const [name, value] of Object.entries(properties)) node.style.setProperty(name, value)
          node.classList.add(...names)
          const running = node.getAnimations().filter((animation) => names.includes(animation.animationName))
          let ended = false
          const motion = {
            stop: () => {
              if (ended) return
              ended = true
              for (const animation of running) animation.cancel()
              node.classList.remove(...names)
              for (const name of Object.keys(properties)) node.style.removeProperty(name)
              if (this.animations.get(node) === motion) this.animations.delete(node)
            },
          }
          this.animations.set(node, motion)
          const finished = Promise.all(running.map((animation) => animation.finished))
          void finished.then(motion.stop, motion.stop)
          return finished
        }

        animateExit(root, { exit, rect }, port) {
          // The outgoing picture is inert and lives outside React's managed board children.
          const layer = root.ownerDocument.createElement('div')
          layer.inert = true
          layer.setAttribute('aria-hidden', 'true')
          Object.assign(layer.style, { position: 'absolute', insetInline: '0', top: root.scrollTop + 'px', height: root.clientHeight + 'px', overflow: 'hidden', pointerEvents: 'none' })
          // Remove identity hooks and any copied form IDs from the visual-only clone.
          exit.removeAttribute(HOOK.task)
          exit.removeAttribute(HOOK.homeRow)
          // Its parts' motions (an entry when drawn, a move still playing) must not replay in the leaving picture.
          for (const node of [exit, ...exit.querySelectorAll(MOTIONS.map((name) => '.' + name).join(','))]) node.classList.remove(...MOTIONS)
          for (const hook of [HOOK.quote, HOOK.action, HOOK.confirm, HOOK.reopenInput, 'id']) {
            for (const node of exit.querySelectorAll(marked(hook))) node.removeAttribute(hook)
          }
          Object.assign(exit.style, { position: 'absolute', top: rect.top - port.top + 'px', left: rect.left - port.left + 'px', width: rect.width + 'px', margin: '0', listStyle: 'none' })
          layer.append(exit)
          root.append(layer)
          const remove = () => layer.remove()
          void this.playMotion(exit, [S.exit]).then(remove, remove)
        }

        render() { return h(Root, { mode: BOARD.mode.view, rootRef: this.root }, this.props.children) }
      }
      /**
       * The board's places and the moves between them: the screen and the board location (a Project, or
       * Home), each place's last scroll offset, the focus a move hands to the new heading and the
       * directory's levels. `onMove({ located, keepOutcome })` drops what the board keeps for the place it
       * leaves (`located`: the board location changed; `keepOutcome`: the move reports an outcome line).
       * `scrollport` is BoardPane's props for the current place, but its `board`.
       */
      function usePlaces({ t, forest, onMove }) {
        const [screen, setScreen] = React.useState(BOARD.screen.board)
        // Focus moves to a screen's heading on every switch, but not when the tab first mounts.
        const [moved, setMoved] = React.useState(false)
        const [location, setLocation] = React.useState(BOARD.home)
        const heading = React.useRef(null)
        const pane = React.useRef(null)
        // Each place's last scroll offset (a board location or a screen): Back returns to it where it was left.
        const scrolls = React.useRef(new Map())
        const scrollRoot = React.useRef(null)
        const restore = React.useRef(undefined)
        // The open folder's ancestors as last drawn: if it is deleted, the view moves to the nearest survivor.
        const trail = React.useRef([])
        const here = location === BOARD.home || forest.byId.has(location) ? location : trail.current.findLast((ancestor) => forest.byId.has(ancestor)) ?? BOARD.home
        const path = here === BOARD.home ? [] : forest.path(here)
        trail.current = path.map((project) => project.id)
        const navigated = React.useRef(false)
        // Counts the owner's moves: an answer asked for at one place is dropped once the owner has moved on
        // (even back to it), so a slow Delete-project preview never opens, or confirms, at another folder.
        const moves = React.useRef(0)
        React.useLayoutEffect(() => {
          if (!navigated.current) return
          navigated.current = false
          heading.current?.focus({ preventScroll: true })
        }, [screen, here])
        const placeOf = (name, at) => (name === BOARD.screen.board ? JSON.stringify([name, at]) : name)
        /**
         * Every move between places (a screen, or a board location `at`): it keeps the place it leaves
         * scrolled where it was, and a move `back` returns to the target's own offset; any other opens at
         * the top. The outcome line stays only for a move that reports it (`keepOutcome`).
         */
        const visit = ({ name = BOARD.screen.board, at = here, back = false, keepOutcome = false }) => {
          const root = scrollRoot.current
          moves.current += 1
          if (root) scrolls.current.set(placeOf(screen, here), root.scrollTop)
          restore.current = back ? scrolls.current.get(placeOf(name, at)) ?? 0 : 0
          if (pane.current) pane.current.writeFocus = null
          if (name !== screen) { setScreen(name); setMoved(true) }
          if (at !== here) { navigated.current = true; setLocation(at) }
          onMove({ located: at !== here, keepOutcome })
        }
        const go = (name, back = false) => visit({ name, back })
        /** The directory's levels from Home to Project `at` (Home alone for Home), each opening its board place. */
        const trailTo = (at) => [
          { key: BOARD.homeCrumb, name: t('home'), home: true, onOpen: () => visit({ at: BOARD.home, back: true }) },
          ...(at === BOARD.home ? [] : forest.path(at).map((project) => ({ key: project.id, name: project.name, onOpen: () => visit({ at: project.id, back: true }) }))),
        ]
        const scrollport = { ref: pane, rootRef: scrollRoot, place: placeOf(screen, here), restore, active: screen === BOARD.screen.board, heading }
        return { screen, here, path, moved, moves, visit, go, trailTo, scrollport }
      }
      return { Corner, cornerButton, Screen, BoardPane, usePlaces }
    }
    return { part }
  },
})
