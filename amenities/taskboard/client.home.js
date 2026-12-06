/**
 * Home, the cockpit (docs/design/taskboard-home): the pulse numerals, the zones, the Project tiles, the
 * unassigned sessions and the memos.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.home.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, list, isOpen, openOf, isCompleted, openStatusesOf, statusText, classes,
      joinText, countLabel, projectTarget, iconButton, disclosure, Empty, Fish, SessionList, wakeText, runningText,
      runningOf, countText, tallyText, Glyph, FolderIcon, needsOf,
    }) {
      const { IconCloseOutlineRegular } = ui
      /** What keeps an open task going, or what it waits on, in one phrase. */
      const liveState = (view, task) => (runningOf(task) > 0 ? runningText(view.t, runningOf(task)) : wakeText(view.t, task.wake, view.clock))

      /**
       * The cockpit's numerals: one per open status, no bar; pressing one narrows Home to that status across
       * every Project. A zero stays in the keyboard order (aria-disabled), and a pressed one can always be released.
       * Home's filter (`view.filter`) is `{ status }` from a numeral or `{ zone }` from an expanded zone, never both.
       */
      function Pulse({ view, counts }) {
        const { t } = view
        return h('div', { className: S.pulse, role: 'group', 'aria-label': t('openByStatus') }, BOARD.open.map((status) => {
          const n = counts?.[status] ?? 0
          const pressed = view.filter?.status === status
          return h(BOARD.native.button, {
            key: status, type: BOARD.button.type, className: S.pulseTile, [HOOK.status]: status, [HOOK.pulse]: status,
            'aria-pressed': pressed, 'aria-disabled': n === 0 && !pressed, 'aria-label': countText(t, status, n),
            onClick: () => { if (n > 0 || pressed) view.setFilter(pressed ? undefined : { status }) },
          }, h('strong', null, n), h('span', null, statusText(t, status)))
        }))
      }

      /**
       * The inert attribute as DSH's React (18.3) passes it: an unknown attribute goes through as a string,
       * while `true` would be dropped with a warning. Revisit when DSH moves to React 19 (boolean `inert`).
       */
      const INERT = Object.freeze({ inert: '' })
      /**
       * A task on Home: two lines, never a card. Its title quotes it, its path opens its Project; only the
       * owner's action sits at the end. A `peek` row is a zone's next row half shown: inert and hidden from
       * assistive technology, so a click on it reaches its zone (which expands) and never quotes.
       */
      function HomeRow({ view, task, state, action, peek = false }) {
        const { t } = view
        const face = (tag, attrs) => h(tag, { className: S.homeRow, [HOOK.status]: task.status, ...attrs },
          h('span', { className: S.rowDot, 'aria-hidden': true }),
          h('span', { className: S.grow },
            h(BOARD.native.button, { type: BOARD.button.type, className: S.rowTitle, title: t('quoteTask', { title: task.title }), [HOOK.quote]: task.id, onClick: (event) => view.quote(task, event) }, task.title),
            h('span', { className: S.rowMeta },
              h(BOARD.native.button, { type: BOARD.button.type, className: S.rowPath, title: joinText(t('projectPath'), task.project_path), onClick: () => view.navigate(task.project_id) },
                h(Glyph, { glyph: BOARD.folderGlyph, size: BOARD.glyphPx.step }), task.project_path),
              state ? h('span', { className: S.rowState }, state) : null)),
          action ?? null)
        return peek
          ? h('li', { className: S.peek, [HOOK.peek]: task.id, 'aria-hidden': true, ...INERT }, h('div', { className: S.peekCrop }, face('div')))
          : face('li', { [HOOK.homeRow]: task.id })
      }

      /**
       * One of Home's zones: its heading (with its count) and `tools` beside it, then its content. `attrs`
       * are the zone's own hooks (the unassigned sessions keep theirs); `heading` replaces the title's text
       * inside the heading (an expandable zone's button).
       */
      // A zone enters as it appears (Home, a filter, a new zone); Home's screen itself does not, so they never double up.
      const Zone = ({ zone, title, heading = title, count, tools, attrs, children }) => h('section', { className: classes(S.zone, S.enter), [HOOK.zone]: zone, 'aria-label': title, ...attrs },
        h('div', { className: S.zoneHead }, h('h3', null, heading), count === undefined ? null : h('span', { className: S.zoneCount }, count), tools), children)
      /** The × that releases Home's filter (a numeral's status or an expanded zone). */
      const clearFilter = (view) => iconButton(view.t('back'), IconCloseOutlineRegular, () => view.setFilter(undefined), { [HOOK.action]: BOARD.action.clearFilter })
      /** Home rows drawn from their specs (`{ key, task, state, action }`). */
      const homeRows = (view, rows) => rows.map((row) => h(HomeRow, { ...row, view }))
      /** A filtered list of Home rows, or the empty line. */
      const homeList = (view, rows) => (rows.length > 0 ? h('ul', { className: S.homeList }, homeRows(view, rows)) : h(Empty, { t: view.t }))

      /**
       * A row zone (Needs you, Running, Blocked): its first BOARD.zoneRows rows, and the next one peeking.
       * A zone with more rows expands into Home's filter of its own (all its rows and the filter's ×): from its
       * heading button, its peek or any plain part of it; the rows' own controls act for themselves.
       */
      function RowsZone({ view, zone, title, rows, expanded = false }) {
        const more = rows.length > BOARD.zoneRows
        const toggle = () => view.setFilter(expanded ? undefined : { zone })
        const heading = more || expanded
          ? disclosure({ open: expanded, className: S.zoneToggle, [HOOK.action]: BOARD.action.expandZone, onClick: toggle }, title)
          : title
        const expandOnClick = more && !expanded ? { onClick: (event) => { if (!event.target.closest(BOARD.interactive)) toggle() } } : undefined
        return h(Zone, { zone, title, heading, count: rows.length, tools: expanded ? clearFilter(view) : undefined, attrs: expandOnClick },
          expanded ? homeList(view, rows) : h('ul', { className: S.homeList }, homeRows(view, rows.slice(0, BOARD.zoneRows)), more ? h(HomeRow, { ...rows[BOARD.zoneRows], view, peek: true }) : null))
      }

      /** "Show completed (N)" / "Hide completed (N)": the Project tiles whose whole subtree is closed. */
      const CompletedToggle = ({ view, hidden }) => (hidden > 0 ? h(BOARD.native.button, {
        type: BOARD.button.type, className: S.reveal, 'aria-pressed': view.showCompleted, [HOOK.action]: BOARD.action.toggleCompleted,
        onClick: () => view.setShowCompleted(!view.showCompleted),
      }, view.t(view.showCompleted ? 'hideCompleted' : 'showCompleted', { n: hidden })) : null)

      /** One Home tile: a glyph, a name, an optional badge, then its lines. `label` names the whole tile for screen readers. */
      const Tile = ({ glyph, name, badge, label, attrs, children }) => h('li', null, h(BOARD.native.button, {
        type: BOARD.button.type, className: S.tile, 'aria-label': label, ...attrs,
      }, h('span', { className: S.tileHead }, h(FolderIcon, { glyph }), h('strong', null, name), badge), children))
      /** Names joined on one quiet line (a tile's child folders). */
      const NamesLine = ({ items }) => (items.length > 0 ? h('span', { className: S.tileSub }, items.map((item) => item.name).join(BOARD.textSeparator)) : null)

      /** A root Project's tile: its open counts (dot and number), its child folders and how many of its tasks need the owner. */
      function ProjectTile({ view, project, needs }) {
        const { t } = view
        const children = view.forest.children(project.id)
        const shown = openStatusesOf(project.subtree)
        return h(Tile, {
          glyph: BOARD.folderGlyph, name: project.name, attrs: { ...projectTarget(view, project), [HOOK.completed]: isCompleted(project) || undefined },
          label: joinText(project.name, tallyText(t, project.subtree), needs > 0 ? countLabel(t('needsYou'), needs) : null, children.map((child) => child.name).join(BOARD.listSeparator)),
          badge: needs > 0 ? h('span', { className: S.needBadge, 'aria-hidden': true, [HOOK.needs]: needs }, needs) : null,
        },
        shown.length > 0
          ? h('span', { className: S.tileCounts }, shown.map((status) => h('span', { key: status, className: S.count, [HOOK.count]: status, title: countText(t, status, project.subtree[status]) }, h('strong', null, project.subtree[status]))))
          : h('span', { className: S.tally }, tallyText(t, project.subtree)),
        h(NamesLine, { items: children }))
      }

      /**
       * Home's body: with a pulse numeral pressed, every open task in that status (with the owner's
       * Approve where it applies); with a zone expanded, that zone alone with all its rows; else the zones in
       * order (Needs you, Running, Blocked; an empty one is left out), the root Projects as tiles (those with
       * something that needs the owner first, then by open count, then by name; completed ones on request),
       * the unassigned sessions and the memos. The global procedures open from the cockpit's corner.
       */
      function Home({ view, board }) {
        const { t } = view
        const open = board.tasks.filter(isOpen)
        const needs = new Map(open.map((task) => [task, needsOf(view, task)]))
        const row = (task, state, action, key = task.id) => ({ key, task, state, action })
        // Every decision a task waits on, each Approve named by its own review: sibling step reviews of one
        // stage can wait at once, and a filtered row must not hide any of them.
        const actionsOf = (task) => needs.get(task).filter((item) => item.action).map((item) => h(React.Fragment, { key: item.key }, item.action))
        const { status, zone } = view.filter ?? {}
        if (status) {
          const rows = open.filter((task) => task.status === status).map((task) => row(task, liveState(view, task), actionsOf(task)))
          return h(Zone, { zone: BOARD.zone.filter, title: statusText(t, status), count: rows.length, tools: clearFilter(view) }, homeList(view, rows))
        }
        const zones = [
          { zone: BOARD.zone.needs, title: t('needsYou'), rows: [...needs].flatMap(([task, items]) => items.map((item) => row(task, item.state, item.action, task.id + item.key))) },
          { zone: BOARD.zone.running, title: t('runningZone'), rows: open.filter((task) => runningOf(task) > 0).map((task) => row(task, liveState(view, task))) },
          { zone: BOARD.zone.blocked, title: statusText(t, BOARD.blocked), rows: open.filter((task) => task.status === BOARD.blocked && needs.get(task).length === 0).map((task) => row(task, liveState(view, task))) },
        ]
        const expanded = zones.find((item) => item.zone === zone)
        if (expanded) return h(RowsZone, { view, ...expanded, expanded: true })
        // A Project's tile counts what needs the owner anywhere in its subtree.
        const needy = new Map()
        for (const [task, items] of needs) for (const level of view.forest.path(task.project_id)) needy.set(level.id, (needy.get(level.id) ?? 0) + items.length)
        const roots = view.forest.children(BOARD.home)
        const tiles = roots.filter((project) => view.showCompleted || !isCompleted(project))
          .toSorted((a, b) => (needy.get(b.id) ?? 0) - (needy.get(a.id) ?? 0) || openOf(b.subtree) - openOf(a.subtree) || a.name.localeCompare(b.name))
        const unassigned = list(board.unassigned)
        return [
          open.length === 0 ? h('div', { key: BOARD.zone.clean, className: S.clean, [HOOK.clean]: true }, h(Fish), h('span', null, t('clean'))) : null,
          ...zones.filter((item) => item.rows.length > 0).map((item) => h(RowsZone, { key: item.zone, view, ...item })),
          h(Zone, { key: BOARD.zone.projects, zone: BOARD.zone.projects, title: t('projects'), tools: h(CompletedToggle, { view, hidden: roots.filter(isCompleted).length }) },
            h('ul', { className: S.tiles }, tiles.map((project) => h(ProjectTile, { key: project.id, view, project, needs: needy.get(project.id) ?? 0 })))),
          unassigned.length > 0
            ? h(Zone, { key: BOARD.zone.unassigned, zone: BOARD.zone.unassigned, title: t('unassigned'), attrs: { [HOOK.unassigned]: true } }, h(SessionList, { t, sessions: unassigned, label: t('unassigned') }))
            : null,
          h(Zone, { key: BOARD.zone.memos, zone: BOARD.zone.memos, title: t('memos') }, board.memos.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list },
            board.memos.map((memo) => h('li', { key: memo.id, className: classes(S.card, S.memo), [HOOK.memo]: memo.id }, h('p', { className: S.memoText }, memo.text))))),
        ]
      }
      return { Pulse, Home }
    }
    return { part }
  },
})
