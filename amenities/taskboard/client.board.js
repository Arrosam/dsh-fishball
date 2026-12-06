/**
 * The tab itself: Home (the cockpit), the settings screen, the manager's board (its screens, places and the
 * owner's writes), the tab body, the header entry, and the registrations that start them. A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.board.js',
  factory() {
    function part({
      React, h, ui, BOARD, en, zh, S, HOOK, css, list, request, useLanguage, useWrite, isOpen, openOf, isCompleted,
      openStatusesOf, statusText, classes, joinText, countLabel, projectTarget, button, iconButton, native, Notice, Empty,
      Section, Fish, SessionList, runningOf, liveState, countText, tallyText, Glyph, FolderIcon, Root, createFeed,
      useFeed, Corner, cornerButton, Screen, BoardPane, usePlaces, FlowIcon, TaskFlow, ProcedureLibrary, draftOf,
      ProcedureEditorScreen, needsOf, taskDecision, makeReviewRow, useQuote, Summary, StatusSections, FolderRows,
      ProjectDeleteDialog, useProjectDelete,
    }) {
      const { IconChecklistOutlineRegular, IconCloseOutlineRegular, IconSettingsOutlineRegular, IconTrashOutlineRegular } = ui

      /**
       * The cockpit's numerals: one per open status, no bar; pressing one narrows Home to that status across every
       * Project. A zero stays in the keyboard order (aria-disabled), and a pressed one can always be released.
       */
      const Pulse = ({ view, view: { t }, counts }) => h('div', { className: S.pulse, role: 'group', 'aria-label': t('openByStatus') }, BOARD.open.map((status) => {
        const n = counts?.[status] ?? 0
        const pressed = view.filter === status
        return native({
          key: status, className: S.pulseTile, [HOOK.status]: status, [HOOK.pulse]: status,
          'aria-pressed': pressed, 'aria-disabled': n === 0 && !pressed, 'aria-label': countText(t, status, n),
          onClick: () => { if (n > 0 || pressed) view.setFilter(pressed ? undefined : status) },
        }, h('strong', null, n), h('span', null, statusText(t, status)))
      }))

      /** A task on Home: two lines, never a card. Its title quotes it, its path opens its Project; only the owner's action sits at the end. */
      const HomeRow = ({ view, view: { t }, task, state, action }) => h('li', { className: S.homeRow, [HOOK.status]: task.status, [HOOK.homeRow]: task.id },
        h('span', { className: S.rowDot, 'aria-hidden': true }),
        h('span', { className: S.grow },
          native({ className: S.rowTitle, title: t('quoteTask', { title: task.title }), [HOOK.quote]: task.id, onClick: (event) => view.quote(task, event) }, task.title),
          h('span', { className: S.rowMeta },
            native({ className: S.rowPath, title: joinText(t('projectPath'), task.project_path), onClick: () => view.navigate(task.project_id) },
              h(Glyph, { glyph: BOARD.folderGlyph, size: BOARD.glyphPx.step }), task.project_path),
            state ? h('span', { className: S.rowState }, state) : null)),
        action ?? null)

      /** One of Home's zones: its heading (with its count) and `tools` beside it, then its content; `attrs` are its own hooks. */
      const Zone = ({ zone, title, count, tools, attrs, children }) => h('section', { className: S.zone, [HOOK.zone]: zone, 'aria-label': title, ...attrs },
        h('div', { className: S.zoneHead }, h('h3', null, title), count === undefined ? null : h('span', { className: S.zoneCount }, count), tools), children)
      const rowsZone = (zone, title, rows) => (rows.length > 0 ? h(Zone, { key: zone, zone, title, count: rows.length }, h('ul', { className: S.homeList }, rows)) : null)

      /** "Show completed (N)" / "Hide completed (N)": the Project tiles whose whole subtree is closed. */
      const CompletedToggle = ({ view, hidden }) => (hidden > 0 ? native({
        className: S.reveal, 'aria-pressed': view.showCompleted, [HOOK.action]: BOARD.action.toggleCompleted, onClick: () => view.setShowCompleted(!view.showCompleted),
      }, view.t(view.showCompleted ? 'hideCompleted' : 'showCompleted', { n: hidden })) : null)

      /** One Home tile: a glyph, a name, an optional badge, then its lines. `label` names the whole tile for screen readers. */
      const Tile = ({ glyph, name, badge, label, className, attrs, onClick, children }) => h('li', null,
        native({ className: classes(S.tile, className), 'aria-label': label, onClick, ...attrs }, h('span', { className: S.tileHead }, h(FolderIcon, { glyph }), h('strong', null, name), badge), children))
      /** Names joined on one quiet line (a tile's child folders or procedures). */
      const NamesLine = ({ items }) => (items.length > 0 ? h('span', { className: S.tileSub }, items.map((item) => item.name).join(BOARD.textSeparator)) : null)

      /** A root Project's tile: its open counts (dot and number), its child folders and how many of its tasks need the owner. */
      function ProjectTile({ view, view: { t }, project, needs }) {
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

      /** The global procedures' tile ends the Project grid: it opens Home's procedure library. */
      const ProceduresTile = ({ view, procedures }) => h(Tile, {
        glyph: BOARD.flowGlyph, name: view.t('globalProcedures'), className: S.proceduresTile, onClick: view.openProcedures,
        label: countLabel(view.t('globalProcedures'), procedures.length), attrs: { [HOOK.action]: BOARD.action.proceduresTile },
        badge: h('span', { className: S.zoneCount, 'aria-hidden': true }, procedures.length),
      }, h(NamesLine, { items: procedures }))

      /**
       * Home's body: with a pulse numeral pressed, every open task in that status (with the owner's Approve where it
       * applies); else the zones in order (Needs you, Running, Blocked), the root Projects as tiles (those needing
       * the owner first, then by open count, then by name; completed ones on request), the global procedures, the
       * unassigned sessions and the memos.
       */
      function Home({ view, view: { t }, board }) {
        const open = board.tasks.filter(isOpen)
        const needs = new Map(open.map((task) => [task, needsOf(view, task)]))
        const row = (task, state, action, key = task.id) => h(HomeRow, { key, view, task, state, action })
        const live = (task) => liveState(t, task, view.clock)
        // Every decision a task waits on, each Approve named by its own review: sibling step reviews of one
        // stage can wait at once, and a filtered row must not hide any of them.
        const actionsOf = (task) => needs.get(task).filter((item) => item.action).map((item) => h(React.Fragment, { key: item.key }, item.action))
        if (view.filter) {
          const rows = open.filter((task) => task.status === view.filter).map((task) => row(task, live(task), actionsOf(task)))
          const clear = iconButton(t('back'), IconCloseOutlineRegular, () => view.setFilter(undefined), { [HOOK.action]: BOARD.action.clearFilter })
          return h(Zone, { zone: BOARD.zone.filter, title: statusText(t, view.filter), count: rows.length, tools: clear },
            rows.length > 0 ? h('ul', { className: S.homeList }, rows) : h(Empty, { t }))
        }
        // A Project's tile counts what needs the owner anywhere in its subtree.
        const needy = new Map()
        for (const [task, items] of needs) for (const level of view.forest.path(task.project_id)) needy.set(level.id, (needy.get(level.id) ?? 0) + items.length)
        const roots = view.forest.children(BOARD.home)
        const tiles = roots.filter((project) => view.showCompleted || !isCompleted(project))
          .toSorted((a, b) => (needy.get(b.id) ?? 0) - (needy.get(a.id) ?? 0) || openOf(b.subtree) - openOf(a.subtree) || a.name.localeCompare(b.name))
        const unassigned = list(board.unassigned)
        return [
          open.length === 0 ? h('div', { key: BOARD.zone.clean, className: S.clean, [HOOK.clean]: true }, h(Fish), h('span', null, t('clean'))) : null,
          rowsZone(BOARD.zone.needs, t('needsYou'), [...needs].flatMap(([task, items]) => items.map((item) => row(task, item.state, item.action, task.id + item.key)))),
          rowsZone(BOARD.zone.running, t('runningZone'), open.filter((task) => runningOf(task) > 0).map((task) => row(task, live(task)))),
          rowsZone(BOARD.zone.blocked, statusText(t, BOARD.blocked), open.filter((task) => task.status === BOARD.blocked && needs.get(task).length === 0).map((task) => row(task, live(task)))),
          h(Zone, { key: BOARD.zone.projects, zone: BOARD.zone.projects, title: t('projects'), tools: h(CompletedToggle, { view, hidden: roots.filter(isCompleted).length }) },
            h('ul', { className: S.tiles }, tiles.map((project) => h(ProjectTile, { key: project.id, view, project, needs: needy.get(project.id) ?? 0 })),
              h(ProceduresTile, { key: BOARD.action.proceduresTile, view, procedures: list(board.procedures).filter((item) => item.project_id === null) }))),
          unassigned.length > 0
            ? h(Zone, { key: BOARD.zone.unassigned, zone: BOARD.zone.unassigned, title: t('unassigned'), attrs: { [HOOK.unassigned]: true } }, h(SessionList, { t, sessions: unassigned, label: t('unassigned') }))
            : null,
          h(Zone, { key: BOARD.zone.memos, zone: BOARD.zone.memos, title: t('memos') }, board.memos.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list },
            board.memos.map((memo) => h('li', { key: memo.id, className: classes(S.card, S.memo), [HOOK.memo]: memo.id }, h('p', { className: S.memoText }, memo.text))))),
        ]
      }

      const modelKey = (model) => (model ? JSON.stringify([model.provider, model.model]) : BOARD.offModel)
      const modelText = (model) => [model.providerName ?? model.provider, model.name ?? model.model].join(BOARD.routeSeparator)
      /** Fishball's own DSH models the updater may use, read when the settings screen opens. */
      function useModels() {
        const [models, setModels] = React.useState(undefined)
        React.useEffect(() => {
          const abort = new AbortController()
          void request(BOARD.route.models, undefined, abort.signal).then(({ status, body }) => {
            if (abort.signal.aborted) return
            setModels(status === BOARD.http.ok && body?.ok === true && Array.isArray(body.models) ? { list: body.models } : { failed: true })
          })
          return () => abort.abort()
        }, [])
        return models
      }

      /** The settings screen: the auto-update model with its privacy note and the Stop pause. */
      function Settings({ t, board, write, frame }) {
        const models = useModels()
        const id = React.useId()
        const choices = new Map(list(models?.list).map((model) => [modelKey(model), model]))
        const current = board.updater?.model ?? null
        const key = modelKey(current)
        const setting = (payload) => void write.send(BOARD.route.settings, payload, BOARD.settingCopy)
        const pick = (event) => {
          const model = choices.get(event.target.value)
          setting({ updaterModel: model ? { provider: model.provider, model: model.model } : null })
        }
        return h(Screen, { ...frame, title: t('settings'), extra: { [HOOK.settings]: true } },
          // The section's heading names the picker; the label only ties it to the select (no second heading).
          h(Section, { title: t('updaterModel') },
            h('label', { htmlFor: id, className: S.srOnly }, t('updaterModel')),
            h('select', { id, className: S.select, value: key, disabled: write.busy || models === undefined, onChange: pick, [HOOK.model]: true },
              h('option', { value: BOARD.offModel }, t('updaterOff')),
              // A saved model no longer offered still shows what is saved, but cannot be re-picked.
              current && !choices.has(key) ? h('option', { value: key, disabled: true }, modelText(current)) : null,
              [...choices].map(([value, model]) => h('option', { key: value, value }, modelText(model)))),
            models?.failed ? h(Notice, { text: t('modelsFailed'), error: true }) : null,
            h('p', { className: S.note }, t('updaterPrivacy'))),
          board.paused
            ? h(Section, { title: t('wake.paused'), extra: { [HOOK.paused]: board.paused.reason } }, h(Notice, { text: t('paused') }),
              h('div', null, button(t('resume'), () => setting({ resume: true }), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: BOARD.action.resume })))
            : null)
      }

      /**
       * The board's clock: an instant in the board's zone, as a time when it is on the board's today (server
       * `now`), else with its date. A zone or language Intl does not know falls back to the browser's own.
       */
      function clockOf(board, language) {
        const make = (options) => {
          try { return new Intl.DateTimeFormat(language, { ...options, timeZone: board.timeZone }) } catch { return new Intl.DateTimeFormat(undefined, options) }
        }
        const [day, time, dated] = [BOARD.clock.day, BOARD.clock.time, BOARD.clock.dated].map(make)
        const today = Number.isFinite(board.now) ? day.format(board.now) : undefined
        return (at) => (Number.isFinite(at) ? (day.format(at) === today ? time : dated).format(at) : undefined)
      }

      /** The board's Projects (the host's preorder with subtree counts): each by ID, its children, and its path from Home (iterative: no depth limit). */
      function forestOf(projects) {
        const byId = new Map(projects.map((project) => [project.id, project]))
        const children = new Map()
        for (const project of projects) children.set(project.parent_project_id, [...(children.get(project.parent_project_id) ?? []), project])
        const path = (id) => {
          const levels = []
          for (let project = byId.get(id); project; project = byId.get(project.parent_project_id)) levels.unshift(project)
          return levels
        }
        return { byId, children: (id) => children.get(id) ?? [], path }
      }

      /**
       * The manager's board: its screens, the view's disclosures and the owner's one pending action (Drop's
       * confirmation or Reopen's line, one card at a time). `inputActions` is DSH's session composer face (the
       * slot's standard prop): a card's quote goes in through it exactly as DSH's own Quote does, so DSH keeps the
       * draft, its undo and persistence, and sends the quote as a Markdown blockquote.
       */
      function ManagerBoard({ t, board, lost, closed, language, inputActions }) {
        const [flips, setFlips] = React.useState(() => new Set())
        const [pending, setPending] = React.useState(undefined)
        const id = React.useId()
        const [sections, setSections] = React.useState(() => new Map())
        const [showCompleted, setShowCompleted] = React.useState(false)
        // Home's pressed pulse numeral: the open status it lists across every Project (none: the zones).
        const [homeFilter, setHomeFilter] = React.useState(undefined)
        // The procedure screens: the library's location, the editor's draft and the task whose flow is open.
        const [procedureScope, setProcedureScope] = React.useState(BOARD.home)
        const [draft, setDraft] = React.useState(undefined)
        const [flowTaskId, setFlowTaskId] = React.useState(undefined)
        const forest = React.useMemo(() => forestOf(list(board.projects)), [board.projects])
        const write = useWrite(t)
        // A move leaves the place's filter, pending action and (unless it reports one) outcome line behind.
        const places = usePlaces({
          t, forest,
          onMove: ({ located, keepOutcome }) => {
            if (located) setHomeFilter(undefined)
            setPending(undefined)
            if (!keepOutcome) write.clear()
          },
        })
        const { screen, here, visit, go, trailTo } = places
        const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
        const { quote, tip } = useQuote({ t, write, inputActions, rootRef: places.scrollport.rootRef })
        const deletion = useProjectDelete({ t, write, forest, places, titleId: id + '-delete' })
        const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null, write.outcome ? { text: write.outcome.text, error: write.outcome.error } : null]
        // Each screen is keyed by its name, so switching remounts its frame and its heading takes the focus.
        const framed = (content) => h(BoardPane, { ...places.scrollport, board }, content, tip)
        /** A child screen's frame: Back (to `to`, the place it was opened from, as it was left), its directory and lines. */
        const child = (to, trail) => ({ t, back: { label: t('back'), onClick: () => go(to, true) }, trail, focus: true, lines })
        if (screen === BOARD.screen.settings) return framed(h(Settings, { key: screen, t, board, write, frame: child(BOARD.screen.board, trailTo(BOARD.home)) }))
        const openDraft = (item) => { setDraft(draftOf(item)); go(BOARD.screen.editor) }
        // A deleted Project's library falls back to Home's, so New never lands in a scope it does not name.
        const libraryScope = procedureScope === BOARD.home || forest.byId.has(procedureScope) ? procedureScope : BOARD.home
        const libraryTitle = t(libraryScope === BOARD.home ? 'globalProcedures' : 'procedures')
        if (screen === BOARD.screen.procedures) {
          return framed(h(ProcedureLibrary, { key: screen, t, board, forest, scope: libraryScope, title: libraryTitle, open: openDraft, frame: child(BOARD.screen.board, trailTo(libraryScope)) }))
        }
        if (screen === BOARD.screen.editor && draft) {
          const frame = child(BOARD.screen.procedures, [...trailTo(libraryScope), { key: BOARD.screen.procedures, name: libraryTitle, onOpen: () => go(BOARD.screen.procedures, true) }])
          // A finished library write returns to the list with its outcome line.
          return framed(h(ProcedureEditorScreen, { key: screen, t, board, draft, setDraft, write, frame, titleId: id + '-delete-procedure', done: (result) => { go(BOARD.screen.procedures, true); write.say(result) } }))
        }
        const flowTask = board.tasks.find((task) => task.id === flowTaskId)
        if (screen === BOARD.screen.flow && flowTask?.procedure) return framed(h(TaskFlow, { key: screen, t, task: flowTask, frame: child(BOARD.screen.board, trailTo(flowTask.project_id)) }))
        /**
         * One owner write; its outcome line names the task (or `title`, a step's name). `fields` are the write's
         * own (Reopen's instruction, a decision's review ID). Answers whether it was done.
         */
        const act = async (kind, task, fields = {}, title = task.title) => {
          const pane = places.scrollport.ref
          pane.current?.rememberWriteFocus(task)
          const { done } = await write.send(BOARD.route[kind.route], taskDecision(task, fields), kind, { title })
          if (done) setPending(undefined)
          else if (pane.current?.writeFocus?.id === task.id) pane.current.writeFocus = null
          return done
        }
        const sectionKey = (status) => JSON.stringify([here, status])
        // Open statuses start expanded, closed ones folded; each folder keeps its own choice.
        const sectionOpen = (status) => sections.get(sectionKey(status)) ?? BOARD.open.includes(status)
        const view = {
          t, clock, pending, busy: write.busy, quote, act, forest, filter: homeFilter, setFilter: setHomeFilter,
          openProcedures: () => { setProcedureScope(here); go(BOARD.screen.procedures) },
          openFlow: (taskId) => { setFlowTaskId(taskId); go(BOARD.screen.flow) },
          // Open a board location: a folder, a tile, a row's path (forward, from the top).
          navigate: (projectId) => visit({ at: projectId }), showCompleted, setShowCompleted,
          sectionOpen, sectionId: (status) => id + '-' + status,
          toggleSection: (status) => setSections((current) => new Map(current).set(sectionKey(status), !sectionOpen(status))),
          setPending: (next) => { setPending(next); write.clear() },
          flipped: (key) => flips.has(key),
          flip: (key) => setFlips((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next }),
        }
        const settings = cornerButton(t('boardSettings'), IconSettingsOutlineRegular, () => go(BOARD.screen.settings), BOARD.action.settings)
        const procedures = cornerButton(t('procedures'), FlowIcon, view.openProcedures, BOARD.action.procedures)
        const frame = { key: screen, t, focus: places.moved, headingRef: places.scrollport.heading, lines }
        // Home is the cockpit (docs/design/taskboard-home): its band, the procedures beside settings, no breadcrumb.
        if (here === BOARD.home) {
          return framed(h(Screen, { ...frame, title: t('title'), band: h(Pulse, { view, counts: board.home }), corner: h(Corner, null, procedures, settings) }, h(Home, { view, board })))
        }
        const direct = board.tasks.filter((task) => task.project_id === here)
        const children = forest.children(here)
        const project = forest.byId.get(here)
        // A Project's title bar: Back to its parent level, its directory, then its own tools (never Default's
        // delete). The board's settings stay on Home's bar, so a narrow bar keeps room for the directory.
        return framed(h(Screen, {
          ...frame, title: project.name, trail: trailTo(project.parent_project_id ?? BOARD.home),
          back: { label: t('back'), onClick: () => visit({ at: project.parent_project_id ?? BOARD.home, back: true }) },
          band: h(Summary, { view, counts: project.subtree, direct }),
          corner: h(Corner, null,
            procedures,
            here === board.defaultProjectId ? null : iconButton(t('deleteProject'), IconTrashOutlineRegular, deletion.ask, { [HOOK.action]: BOARD.action.deleteProject, disabled: write.busy })),
        },
        h(FolderRows, { view, children }),
        h(StatusSections, { view, tasks: direct }),
        children.length === 0 && direct.length === 0 ? h(Empty, { t }) : null,
        deletion.preview ? h(ProjectDeleteDialog, { view, deletion }) : null))
      }

      /** The tab on one session: the board only on the manager's conversation, a short note on any other (no board data there). */
      const makeTab = (ctx, feed, t) => function TaskboardTab({ sessionId, inputActions }) {
        const language = useLanguage(ctx)
        const { board, lost, closed, unavailable } = useFeed(feed)
        // Without the board, the tab holds one line in the board's root.
        const note = (notice) => h(Root, { mode: BOARD.mode.view }, h(Notice, notice))
        if (board === undefined) return note({ text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') })
        if (board.managerSessionId !== sessionId) return note({ text: t('foreign'), extra: { [HOOK.foreign]: true } })
        return h(ManagerBoard, { t, board, lost, closed, language, inputActions })
      }

      /** The checklist button, only on the manager's conversation: it needs the board's `managerSessionId`, so it holds the feed as a tab does. */
      const makeHeaderEntry = (ctx, feed, t) => function TaskboardEntry({ sessionId }) {
        useLanguage(ctx)
        const { board } = useFeed(feed)
        if (board === undefined || board.managerSessionId !== sessionId) return null
        return iconButton(t('open'), IconChecklistOutlineRegular, () => ctx.sidebarRight.openTab(BOARD.kind))
      }

      function apply(ctx) {
        const t = ctx.locale.bind(BOARD.locale)
        const feed = createFeed(ctx)
        ctx.effect(() => ctx.locale.register(BOARD.locale, { en, zh }), BOARD.name + ': dictionaries')
        ctx.effect(() => {
          const style = document.createElement('style')
          style.id = BOARD.styleId
          style.textContent = css
          document.head.appendChild(style)
          return () => style.remove()
        }, BOARD.name + ': styles')
        // A page type: opened by kind, one per pane, recognising no resource address. `keepMounted`: the disclosures
        // and a half-typed Reopen line live in the body's state, so hiding the column or docking must not unmount it (§4).
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: BOARD.name, kind: BOARD.kind, keepMounted: true, title: () => t('title'),
          guide: [{ id: BOARD.guide.id, order: BOARD.guide.order, title: () => t('title'), description: () => t('guideDescription'), icon: IconChecklistOutlineRegular }],
        }), BOARD.name + ': tab type')
        // Each slot entry: its registration and the component it draws.
        const slot = (name, registration, component, label) => ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, locale: BOARD.locale, ...registration }, component)), BOARD.name + ': ' + label)
        slot(BOARD.tabSlot, { key: BOARD.name }, makeTab(ctx, feed, t), 'tab body')
        slot(BOARD.header.slot, { id: BOARD.header.id, order: BOARD.header.order }, makeHeaderEntry(ctx, feed, t), 'header entry')
        slot(BOARD.waitingSlot, { id: BOARD.name }, makeReviewRow(ctx, t), 'chat review row')
      }
      return { apply }
    }
    return { part }
  },
})
