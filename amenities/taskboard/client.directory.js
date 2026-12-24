/**
 * Every screen's frame and its directory (Back, the levels from Home, the "…" fold) and the board's scrollport,
 * which keeps each place's offset, the anchor row in view and the focus across live changes. A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.directory.js',
  factory() {
    function part({ React, h, ui, BOARD, S, HOOK, classes, reducedMotion, iconButton, native, QuoteGlyph, PRESENCE, usePresence, presenceClass, Notice, MainMark, moveFocus, ANY_CONTROL, marked, attr, Root }) {
      const { IconChevronLeftOutlineRegular } = ui
      /** The screen header's corner controls, icon-only and quiet until hovered, at the top right of every screen. */
      const Corner = ({ children }) => h('span', { className: S.corner }, children)

      /**
       * Every screen's frame: its heading (focused on open), `corner` and `lines`; Home's bar is main's mark in the
       * cockpit band, a Project's own board has that Project's (`mark`), a child's is its directory (the owner, 2026-12-05), after Back on a screen that has one (a Project's page has none). `quote` (`{ id, onClick }`, a Project's
       * screen) makes the directory's current level quote that Project.
       */
      function Screen({ t, title, mark, back, trail, quote, corner, band, focus, headingRef, lines, extra, children }) {
        const own = React.useRef(null)
        // The board passes its own ref, so an action that removes the focused control can move focus here.
        const heading = headingRef ?? own
        React.useEffect(() => { if (focus) moveFocus(() => heading.current, ANY_CONTROL) }, [])
        const top = h('div', { className: S.top }, ...(trail
          ? [back ? iconButton(back.label, IconChevronLeftOutlineRegular, back.onClick, { [HOOK.action]: BOARD.action.back }) : null, h(Crumbs, { t, trail, title, quote, headingRef: heading })]
          : [mark ?? h(MainMark, { size: BOARD.headingIconPx, className: S.headingIcon }), h('h2', { className: S.heading, tabIndex: -1, ref: heading }, title)]), corner ?? null)
        // A child screen enters whole; Home's zones enter on their own (client.board.js Zone).
        return h('section', { className: classes(S.screen, trail && S.enter), 'aria-label': title, ...extra },
          h('header', { className: trail ? S.sticky : S.cockpit, [HOOK.sticky]: true }, top, band),
          lines.filter(Boolean).map((line, index) => h(Notice, { key: index, ...line })),
          children)
      }

      /**
       * A child screen's directory (`trail`: `[{key, name, home?, onOpen}]`, Home first): past BOARD.shortPath the middle
       * levels fold behind "…". With `quote`, the current level is a button quoting what it names (the heading keeps the focus target).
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
        const jump = (level, className) => native({
          key: level.key, className, title: level.name, [HOOK.crumb]: level.key, onClick: level.onOpen, ...(level.home ? { 'aria-label': level.name } : {}),
        }, level.home ? h(MainMark, { size: BOARD.smallIcon }) : level.name)
        // A separator's key is the level's after it, marked so it never collides with that level's own.
        const separator = (key) => h('span', { key: BOARD.pathSeparator + key, className: S.separator, 'aria-hidden': true }, BOARD.pathSeparator)
        const parts = trail.filter((level) => !folded.includes(level)).flatMap((level, index) => [
          index > 0 ? separator(level.key) : null,
          jump(level, classes(S.crumb, level.home && S.homeCrumb)),
          index === 0 && folded.length > 0 ? [separator(BOARD.crumbKey.more), h('span', { key: BOARD.crumbKey.more, className: S.more, ref: menu },
            native({
              className: S.crumb, 'aria-label': t('earlierProjects'), title: t('earlierProjects'),
              'aria-expanded': open, 'aria-controls': menuId, [HOOK.action]: BOARD.action.ancestors, onClick: () => setOpen(!open),
            }, BOARD.ellipsis),
            h('ul', { className: classes(S.ancestors, presenceClass(menuPhase)), id: menuId, hidden: menuPhase === PRESENCE.closed }, folded.map((level) => h('li', { key: level.key }, jump(level, S.ancestor)))))] : null,
        ])
        const onKeyDown = (event) => { if (event.key === BOARD.key.escape && open) { event.preventDefault(); setOpen(false) } }
        return h('nav', { className: S.crumbs, 'aria-label': t('projectPath'), [HOOK.breadcrumb]: true, onKeyDown },
          parts, trail.length > 0 ? separator(BOARD.crumbKey.current) : null,
          h('h2', { className: classes(S.heading, S.current), tabIndex: -1, 'aria-current': 'page', title, ref: headingRef }, quote
            // The name in the accent's text colour, the quote mark boxed beside it (the owner, 2026-12-06: draw the eye, read as "click to quote").
            ? native({ className: S.currentQuote, title: t('quoteTask', { title }), [HOOK.quote]: quote.id, onClick: quote.onClick },
              h('span', { className: S.title }, title), h(QuoteGlyph, { className: classes(S.quoteMark, S.quoteBox) }))
            : title))
      }

      const visibleNodes = (root, ...hooks) => [...root.querySelectorAll(hooks.map(marked).join(','))].filter((node) => node.getClientRects().length > 0)
      const markedBy = (root, hook, value) => visibleNodes(root, hook).find((node) => attr(node, hook) === value)
      /** The rows the scrollport tracks: task cards, Home rows and section toggles (the last only as anchors). */
      const TRACKED = Object.freeze([HOOK.task, HOOK.homeRow, HOOK.sectionToggle])
      // A redrawn control with the same identity (a quote, a Home group's list control) takes a lost focus back.
      const IDENTITIES = Object.freeze([HOOK.quote, HOOK.group])
      const markOf = (node) => {
        const hook = TRACKED.find((name) => node.hasAttribute(name))
        return { hook, value: attr(node, hook) }
      }
      /** A task's row (a card or a Home row), not a section toggle. */
      const isRow = (row) => row.hook !== HOOK.sectionToggle
      const keyOf = ({ hook, value }) => JSON.stringify([hook, value])
      // Membership is independent of section disclosure, viewport and FullRow/CondensedRow mounts.
      const taskStates = ({ board, project }) => {
        const states = new Map()
        for (const task of board.tasks) {
          if (project === BOARD.home) states.set(task.id, task.status + ':' + task.project_id)
          else if (task.project_id === project) states.set(task.id, task.status)
        }
        return states
      }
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
      /** How far the board scrolls to show `rect` whole, or from its top when `port` is too short. */
      const intoView = (rect, port) => {
        const above = rect.top - BOARD.panePx - port.top
        return above < 0 ? above : Math.max(0, Math.min(rect.bottom + BOARD.panePx - port.bottom, above))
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
          if (previous.place !== this.props.place) {
            this.stopMotion()
            return { jump: this.props.restore.current ?? 0 }
          }
          // The host can hide a kept-mounted tab without removing its layout box.
          if (!root || !this.props.active || !previous.active || root.clientHeight === 0) {
            this.stopMotion()
            return null
          }
          const before = taskStates(previous)
          const next = taskStates(this.props)
          const changed = new Set()
          for (const [id, state] of next) if (state !== before.get(id)) changed.add(id)
          for (const id of before.keys()) if (!next.has(id)) changed.add(id)
          // Recovery establishes a baseline. A fresh object can also be the very same content revision.
          const visiblePane = !root.ownerDocument.hidden && root.checkVisibility?.({ visibilityProperty: true }) !== false
          const enabled = visiblePane && !this.props.lost && !this.props.recovered && motionOf(root)
          if (!enabled) this.stopMotion()
          const animate = enabled && previous.board !== this.props.board &&
            (this.props.project === BOARD.home || this.props.board.revision > previous.board.revision)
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
            // A folded or off-screen destination still owns the task. Never give it a second, outgoing face.
            if (row.hook === HOOK.homeRow || !next.has(row.value)) row.exit = exitCopyOf(row.node)
            row.tone = toneOf(row.node)
            row.status = attr(row.node, HOOK.status)
            if (row.hook === HOOK.task) row.destination = next.get(row.value)
          }
          const [node] = visibleNodes(root, HOOK.watchForm)
          const form = node && { node, rect: node.getBoundingClientRect() }
          return { rows, visible, rect, port, active, status, offset: root.scrollTop, animate, changed, before, form }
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
          // The one watch form, where the owner types: while it is in view it is what keeps its place, before any row.
          const [form] = visibleNodes(root, HOOK.watchForm)
          const opened = form !== undefined && form !== snapshot.form?.node
          const held = form !== undefined && !opened && inPort(snapshot.form.rect, snapshot.port)
          const anchor = visible.find(stable) ?? nearest.find(stable)
          const target = held ? root.scrollTop + form.getBoundingClientRect().top - snapshot.form.rect.top : anchor ? root.scrollTop + rowFace(now(anchor)).getBoundingClientRect().top - anchor.rect.top : offset
          root.scrollTop = Math.max(0, Math.min(target, root.scrollHeight - root.clientHeight))
          // It opens above the rows, or within one at an edge, and the rows just kept their place: bring it in view.
          if (opened) root.scrollTop += intoView(form.getBoundingClientRect(), viewOf(root, rect))
          const focused = root.ownerDocument.activeElement
          // A write disables its action while waiting, so native focus may blur before the live move.
          const movedWriteFocus = this.writeFocus && snapshot.changed.has(this.writeFocus.id) ? this.writeFocus : null
          if (movedWriteFocus) this.writeFocus = null
          if (!active && movedWriteFocus && focused === root.ownerDocument.body) {
            this.focusFallback(root, movedWriteFocus.status)
          } else if (active && (!root.contains(active) || active.getClientRects().length === 0) && (focused === root.ownerDocument.body || focused === active)) {
            const identity = IDENTITIES.find((hook) => active.hasAttribute(hook))
            this.focusFallback(root, status, () => identity && markedBy(root, identity, attr(active, identity)))
          }
          if (snapshot.animate) this.animateChanges(root, snapshot, live)
        }

        focusFallback(root, status, control) {
          moveFocus(() => control?.() || (status ? markedBy(root, HOOK.sectionToggle, status) : undefined) || this.props.heading.current, ANY_CONTROL)
        }
        /**
         * The frame's CSS motions on whole rows: a row or heading seen before and after slides from where it was, a restatused
         * row recolours from its old tone, a row coming into view enters, one leaving fades out as an inert copy; a row this
         * frame did not move or restatus keeps any motion still playing (frames come in bursts).
         */
        animateChanges(root, { rows, rect, port, before: previous }, live) {
          // Only what was in view carries its place (and a row its exit copy and colour): getSnapshotBeforeUpdate.
          const before = new Map(rows.filter((row) => row.seen).map((row) => [keyOf(row), row]))
          const folded = new Map()
          for (const [key, old] of before) {
            const node = live.get(key)
            // A folded group mounts no cards. Its live heading takes the single update instead;
            // expanding it later is just a disclosure, not another status transition.
            if (!node && old.destination && old.destination !== old.status) folded.set(old.destination, old)
            if (old.exit && (!node || !inPort(rowFace(node).getBoundingClientRect(), port))) this.animateExit(root, old, rect)
          }
          for (const [key, node] of live) {
            const mark = markOf(node)
            const row = isRow(mark)
            const source = !row && folded.get(mark.value)
            const old = source || before.get(key)
            const restatus = source || (row && old && old.status !== attr(node, HOOK.status))
            const seen = rowFace(node).getBoundingClientRect()
            if (!inPort(seen, port) && !restatus) continue
            if (!old) {
              // Scrolling, sorting or unfolding an existing card is not an arrival.
              if (row && (mark.hook === HOOK.homeRow || !previous.has(mark.value)) && !this.animations.has(node)) this.playMotion(node, [S.enter])
              continue
            }
            if (seen.top === old.rect.top && !restatus) continue
            // Its layout changed: a running motion stops, and it moves on from where it was seen.
            this.animations.get(node)?.stop()
            const delta = old.rect.top - rowFace(node).getBoundingClientRect().top
            const position = { [BOARD.motion.fromY]: delta + 'px' }
            if (restatus) this.playMotion(node, [S.recolor], { ...position, [BOARD.motion.fromTone]: old.tone })
            else if (delta) this.playMotion(node, [S.move], position)
          }
        }

        /**
         * Remove the temporary class, properties and any inert layer on completion or cancellation.
         * Navigation stops these synchronously: no departing picture belongs on the next screen.
         */
        playMotion(node, names, properties = {}, cleanup) {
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
              cleanup?.()
            },
          }
          this.animations.set(node, motion)
          const finished = Promise.all(running.map((animation) => animation.finished))
          void finished.then(motion.stop, motion.stop)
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
          this.playMotion(exit, [S.exit], {}, () => layer.remove())
        }

        render() { return h(Root, { mode: BOARD.mode.view, rootRef: this.root }, this.props.children) }
      }
      /**
       * The board's places (screen and location), their scroll offsets, the focus a move hands on and the directory's levels; `onMove` drops what a left place kept.
       * `root` is the top of the board: Home on main, the Project itself on a Project session's board, whose directory starts at that
       * Project and never reaches above it (the board shows only that Project's scope).
       */
      function usePlaces({ t, forest, onMove, root = BOARD.home }) {
        const [screen, setScreen] = React.useState(BOARD.screen.board)
        // Focus moves to a screen's heading on every switch, but not when the tab first mounts.
        const [moved, setMoved] = React.useState(false)
        const [location, setLocation] = React.useState(root)
        const heading = React.useRef(null)
        const pane = React.useRef(null)
        // Each place's last scroll offset (a board location or a screen): Back returns to it where it was left.
        const scrolls = React.useRef(new Map())
        const scrollRoot = React.useRef(null)
        const restore = React.useRef(undefined)
        // The open folder's ancestors as last drawn: if it is deleted, the view moves to the nearest survivor.
        const trail = React.useRef([])
        // A place outside the root's scope (a Project root deleted from its own page moves to its parent) is never
        // shown: the board falls back to the nearest surviving in-scope level, else its root.
        // The one scope rule of this board: every screen that keeps a location of its own (the procedure library, its
        // editor, a task's flow) asks this, so a live move of a Project under another root leaves none of them behind.
        const inScope = (at) => (root === BOARD.home ? at === BOARD.home || forest.byId.has(at) : forest.byId.has(at) && forest.path(at).some((level) => level.id === root))
        const here = inScope(location) ? location : trail.current.findLast(inScope) ?? root
        /** The levels from the root to Project `at` (none for Home); a place outside a Project root is the root itself. */
        const levelsTo = (at) => {
          const levels = at === BOARD.home ? [] : forest.path(at)
          if (root === BOARD.home) return levels
          const start = levels.findIndex((level) => level.id === root)
          return start < 0 ? forest.path(root) : levels.slice(start)
        }
        const path = levelsTo(here)
        trail.current = path.map((project) => project.id)
        const navigated = React.useRef(false)
        // Counts the owner's moves: an answer asked for at one place is dropped once the owner has moved on.
        const moves = React.useRef(0)
        React.useLayoutEffect(() => {
          if (!navigated.current) return
          navigated.current = false
          moveFocus(() => heading.current, ANY_CONTROL)
        }, [screen, here])
        const placeOf = (name, at) => (name === BOARD.screen.board ? JSON.stringify([name, at]) : name)
        /** Every move between places (a screen, or a board location `at`): a move `back` returns to the target's own offset, any other opens at the top. */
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
        /**
         * An entry into this board's session (`createArrivals`): back to the root, wherever it was left. Not the owner's
         * move within the board, so it takes no focus (the conversation keeps it), and a board already at its root is
         * left as it is. The procedure editor alone stays open, over the root, with its draft; a line half-typed on a
         * card or header of the place left goes with it, as on any move between places.
         */
        const arrive = () => {
          const name = screen === BOARD.screen.editor ? screen : BOARD.screen.board
          if (name === screen && here === root) return
          visit({ name, at: root })
          navigated.current = false
          setMoved(false)
        }
        /** The directory's levels from the root to Project `at` (Home first on main), each opening its board place. */
        const trailTo = (at) => [
          ...(root === BOARD.home ? [{ key: BOARD.homeCrumb, name: t('home'), home: true, onOpen: () => visit({ at: BOARD.home, back: true }) }] : []),
          ...levelsTo(at).map((project) => ({ key: project.id, name: project.name, onOpen: () => visit({ at: project.id, back: true }) })),
        ]
        const scrollport = { ref: pane, rootRef: scrollRoot, place: placeOf(screen, here), restore, active: screen === BOARD.screen.board, heading }
        return { screen, here, root, path, moved, moves, visit, go, arrive, trailTo, inScope, scrollport }
      }
      return { Corner, Screen, BoardPane, usePlaces }
    }
    return { part }
  },
})
