/**
 * Every screen's frame and its directory (Back, the levels from Home, the "…" fold) and the board's
 * scrollport, which keeps each place's offset, the anchor row in view and the focus across live changes.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.directory.js',
  factory() {
    function part({ React, h, ui, BOARD, S, HOOK, classes, iconButton, Notice, Fish, marked, attr, Root }) {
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
        return h('section', { className: S.screen, 'aria-label': title, ...extra },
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
            h('ul', { className: S.ancestors, id: menuId, hidden: !open }, folded.map((level) => h('li', { key: level.key }, jump(level, S.ancestor)))))] : null,
        ])
        const onKeyDown = (event) => {
          if (event.key !== BOARD.key.escape || !open) return
          event.preventDefault()
          setOpen(false)
        }
        return h('nav', { className: S.crumbs, 'aria-label': t('projectPath'), [HOOK.breadcrumb]: true, onKeyDown },
          parts, trail.length > 0 ? separator(BOARD.crumbKey.current) : null,
          h('h2', { className: classes(S.heading, S.current), tabIndex: -1, 'aria-current': 'page', title, ref: headingRef }, quote
            ? h(BOARD.native.button, { type: BOARD.button.type, className: S.currentQuote, title: t('quoteTask', { title }), [HOOK.quote]: quote.id, onClick: quote.onClick }, title)
            : title))
      }

      const visibleNodes = (root, ...hooks) => [...root.querySelectorAll(hooks.map(marked).join(','))].filter((node) => node.getClientRects().length > 0)
      const markedBy = (root, hook, value) => visibleNodes(root, hook).find((node) => attr(node, hook) === value)
      const markOf = (node) => {
        const hook = node.hasAttribute(HOOK.task) ? HOOK.task : HOOK.sectionToggle
        return { hook, value: attr(node, hook) }
      }
      const taskStates = (board) => new Map(board.tasks.map(({ id, status, project_id: projectId }) => [id, status + ':' + projectId]))
      const rowFace = (node) => node.hasAttribute(HOOK.task) ? node.firstElementChild : node
      const sectionOf = (node) => attr(node?.closest(marked(HOOK.section)), HOOK.section)
      const inPort = (rect, port) => rect.bottom > port.top && rect.top < port.bottom
      /** The part of the scrollport below the sticky unit: rows under it are not visible anchors. */
      const viewOf = (root, rect) => {
        const sticky = root.querySelector(marked(HOOK.sticky))
        return { top: Math.max(rect.top, sticky?.getBoundingClientRect().bottom ?? rect.top), bottom: rect.bottom }
      }
      const motionOf = (root) => globalThis.matchMedia?.(BOARD.motion.query).matches !== true && typeof root.animate === 'function'
      const motionOptions = { duration: BOARD.motion.durationMs, easing: BOARD.motion.easing }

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
          const motion = motionOf(root)
          if (changed.size > 0 || !motion) this.stopMotion()
          const rect = root.getBoundingClientRect()
          const port = viewOf(root, rect)
          const rows = visibleNodes(root, HOOK.task, HOOK.sectionToggle).map((node) => ({ ...markOf(node), node, rect: rowFace(node).getBoundingClientRect() }))
          const visible = rows.filter((row) => inPort(row.rect, port))
          const focused = root.ownerDocument.activeElement
          const active = root.contains(focused) ? focused : null
          const status = sectionOf(active) ?? attr(active, HOOK.count)
          const animate = changed.size > 0 && motion
          if (animate) for (const row of visible) {
            if (row.hook !== HOOK.task || !changed.has(row.value)) continue
            // Snapshot only the task's own face; its separately rendered descendants must not move twice.
            row.exit = row.node.cloneNode(false)
            row.exit.append(rowFace(row.node).cloneNode(true))
          }
          return { rows, visible, rect, port, active, status, offset: root.scrollTop, animate, changed }
        }

        stopMotion() {
          for (const animation of this.animations.values()) animation.cancel()
          this.animations.clear()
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
          const live = new Map(visibleNodes(root, HOOK.task, HOOK.sectionToggle).map((node) => {
            const { hook, value } = markOf(node)
            return [JSON.stringify([hook, value]), node]
          }))
          const now = ({ hook, value }) => live.get(JSON.stringify([hook, value]))
          // A task that moved under another heading is not a usable anchor even when still visible.
          const stable = (row) => {
            const element = now(row)
            return element === row.node && (row.hook !== HOOK.task || (!snapshot.changed.has(row.value) && !this.animations.has(rowFace(element))))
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
          if (snapshot.animate) this.animateChanges(root, snapshot, now)
        }

        focusFallback(root, status, control) {
          const target = control ?? (status ? markedBy(root, HOOK.sectionToggle, status) : undefined) ?? this.props.heading.current
          target?.focus({ preventScroll: true })
        }

        animateChanges(root, snapshot, now) {
          const { changed, rows, rect, port } = snapshot
          const before = new Map(rows.filter(({ hook }) => hook === HOOK.task).map((row) => [row.value, row]))
          const play = (node, frames) => this.playMotion(node, frames)
          for (const id of changed) {
            const old = before.get(id)
            const row = now({ hook: HOOK.task, value: id })
            if (row) {
              const node = rowFace(row)
              const current = node.getBoundingClientRect()
              if (old && inPort(old.rect, port) && inPort(current, port)) {
                const delta = old.rect.top - current.top
                if (delta) play(node, [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }])
              } else if (inPort(current, port)) {
                play(node, [{ opacity: 0, transform: 'translateY(' + BOARD.motion.entryPx + 'px)' }, { opacity: 1, transform: 'none' }])
              } else if (old?.exit) this.animateExit(root, old, rect)
            } else if (old?.exit) this.animateExit(root, old, rect)
          }
        }

        playMotion(node, frames) {
          const animation = node.animate(frames, motionOptions)
          this.animations.set(node, animation)
          const clear = () => { if (this.animations.get(node) === animation) this.animations.delete(node) }
          void animation.finished.then(clear, clear)
          return animation
        }

        animateExit(root, { exit, rect }, port) {
          // The outgoing picture is inert and lives outside React's managed board children.
          const layer = root.ownerDocument.createElement('div')
          layer.inert = true
          layer.setAttribute('aria-hidden', 'true')
          Object.assign(layer.style, { position: 'absolute', insetInline: '0', top: root.scrollTop + 'px', height: root.clientHeight + 'px', overflow: 'hidden', pointerEvents: 'none' })
          // Remove identity hooks and any copied form IDs from the visual-only clone.
          exit.removeAttribute(HOOK.task)
          for (const hook of [HOOK.quote, HOOK.action, HOOK.confirm, HOOK.reopenInput, 'id']) {
            for (const node of exit.querySelectorAll(marked(hook))) node.removeAttribute(hook)
          }
          Object.assign(exit.style, { position: 'absolute', top: rect.top - port.top + 'px', left: rect.left - port.left + 'px', width: rect.width + 'px', margin: '0', listStyle: 'none' })
          layer.append(exit)
          root.append(layer)
          const animation = this.playMotion(exit, [{ opacity: 1 }, { opacity: 0 }])
          void animation.finished.then(() => layer.remove(), () => layer.remove())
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
