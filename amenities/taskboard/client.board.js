/**
 * The tab itself: the manager's board (its screens, places and the owner's writes), the tab body, the
 * header entry, and the registrations that start them.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.board.js',
  factory() {
    function part({
      React, h, ui, BOARD, en, zh, HOOK, list, useLanguage, useWrite, iconButton, Notice, Empty, Root, css,
      createFeed, useFeed, Corner, cornerButton, Screen, BoardPane, usePlaces, FlowIcon, TaskFlow,
      ProcedureLibrary, draftOf, ProcedureEditorScreen, taskDecision, makeReviewRow, useQuote, Summary,
      StatusSections, FolderRows, ProjectDeleteDialog, useProjectDelete, Pulse, Home, Settings,
    }) {
      const { IconChecklistOutlineRegular, IconSettingsOutlineRegular, IconTrashOutlineRegular } = ui
      /**
       * The board's clock: an instant in the board's zone, as a time when it is on the board's today
       * (server `now`), else with its date. A zone or language Intl does not know falls back to the
       * browser's own rather than breaking the tab.
       */
      function clockOf(board, language) {
        const make = (options) => {
          try { return new Intl.DateTimeFormat(language, { ...options, timeZone: board.timeZone }) } catch { return new Intl.DateTimeFormat(undefined, options) }
        }
        const day = make(BOARD.clock.day)
        const time = make(BOARD.clock.time)
        const dated = make(BOARD.clock.dated)
        const today = Number.isFinite(board.now) ? day.format(board.now) : undefined
        return (at) => (Number.isFinite(at) ? (day.format(at) === today ? time : dated).format(at) : undefined)
      }

      /**
       * The view's reading of the board's Projects (the host's preorder with subtree counts): each by ID,
       * its children, and its path from Home, walked by parent ID (iteratively: no depth limit).
       */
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
       * The manager's board: the board and settings screens, the view's disclosures, and the owner's one
       * pending action (Drop's confirmation or Reopen's line, one card at a time). `inputActions` is DSH's
       * session composer action face (the slot's standard prop): a card's quote goes in through it,
       * exactly as DSH's own selection Quote does, so DSH keeps the draft, its undo and its persistence,
       * and serializes the quote's text as a Markdown blockquote when the owner sends.
       */
      function ManagerBoard({ t, board, lost, closed, language, inputActions }) {
        const [flips, setFlips] = React.useState(() => new Set())
        const [pending, setPending] = React.useState(undefined)
        const id = React.useId()
        const [sections, setSections] = React.useState(() => new Map())
        const [showCompleted, setShowCompleted] = React.useState(false)
        // Home's filter: a pressed pulse numeral's `{ status }` (that open status across every Project) or an
        // expanded zone's `{ zone }` (all its rows); none: the zones.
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
        const { quote, quoteProject, tip } = useQuote({ t, write, inputActions, rootRef: places.scrollport.rootRef })
        const deletion = useProjectDelete({ t, write, forest, places, titleId: id + '-delete' })
        const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null, write.outcome ? { text: write.outcome.text, error: write.outcome.error } : null]
        // Each screen is keyed by its name (a board place by its place), so switching remounts its frame, which
        // enters, and its heading takes the focus.
        const framed = (content) => h(BoardPane, { ...places.scrollport, board }, content, tip)
        // A screen's Back returns to the board place it was opened from, as that place was left.
        const toBoard = { label: t('back'), onClick: () => go(BOARD.screen.board, true) }
        if (screen === BOARD.screen.settings) return framed(h(Settings, { key: screen, t, board, write, back: toBoard, trail: trailTo(BOARD.home), lines }))
        const toLibrary = { label: t('back'), onClick: () => go(BOARD.screen.procedures, true) }
        const openDraft = (item) => { setDraft(draftOf(item)); go(BOARD.screen.editor) }
        // A deleted Project's library falls back to Home's, so New never lands in a scope it does not name.
        const libraryScope = procedureScope === BOARD.home || forest.byId.has(procedureScope) ? procedureScope : BOARD.home
        const libraryTitle = t(libraryScope === BOARD.home ? 'globalProcedures' : 'procedures')
        if (screen === BOARD.screen.procedures) {
          return framed(h(ProcedureLibrary, { key: screen, t, board, forest, scope: libraryScope, title: libraryTitle, open: openDraft, back: toBoard, trail: trailTo(libraryScope), lines }))
        }
        if (screen === BOARD.screen.editor && draft) {
          return framed(h(ProcedureEditorScreen, {
            key: screen, t, board, draft, setDraft, write, back: toLibrary, lines, titleId: id + '-delete-procedure',
            trail: [...trailTo(libraryScope), { key: BOARD.screen.procedures, name: libraryTitle, onOpen: toLibrary.onClick }],
            // A finished library write returns to the list with its outcome line.
            done: (result) => { go(BOARD.screen.procedures, true); write.say(result) },
          }))
        }
        const flowTask = board.tasks.find((task) => task.id === flowTaskId)
        if (screen === BOARD.screen.flow && flowTask?.procedure) return framed(h(TaskFlow, { key: screen, t, task: flowTask, back: toBoard, trail: trailTo(flowTask.project_id), lines }))
        /**
         * One owner write; its outcome line names the task (or `title`, a step's name). `fields` are the
         * write's own (Reopen's instruction, a decision's review ID). Answers whether it was done.
         */
        const act = async (kind, task, fields = {}, title = task.title) => {
          const pane = places.scrollport.ref
          pane.current?.rememberWriteFocus(task)
          const { done } = await write.send(BOARD.route[kind.route], taskDecision(task, fields), kind, { title })
          if (done) setPending(undefined)
          else if (pane.current?.writeFocus?.id === task.id) pane.current.writeFocus = null
          return done
        }
        const approve = (task) => act(BOARD.owner.approve, task, { reviewId: task.review?.id })
        // A step review's Approve on its card: the same route as the waiting row's, by the step's review ID.
        const approveStep = (task, step) => act(BOARD.owner.approveStep, task, { reviewId: step.review_record.id }, step.name)
        /** Open a board location: a folder, a tile, a row's path (forward, from the top). */
        const navigate = (projectId) => visit({ at: projectId })
        const sectionKey = (status) => JSON.stringify([here, status])
        // Open statuses start expanded, closed ones folded; each folder keeps its own choice.
        const sectionOpen = (status) => sections.get(sectionKey(status)) ?? BOARD.open.includes(status)
        const view = {
          t, clock, pending, busy: write.busy, quote, act, approve, approveStep, forest,
          filter: homeFilter, setFilter: setHomeFilter,
          openProcedures: () => { setProcedureScope(here); go(BOARD.screen.procedures) },
          openFlow: (taskId) => { setFlowTaskId(taskId); go(BOARD.screen.flow) },
          navigate, showCompleted, setShowCompleted,
          sectionOpen, sectionId: (status) => id + '-' + status,
          toggleSection: (status) => setSections((current) => new Map(current).set(sectionKey(status), !sectionOpen(status))),
          setPending: (next) => { setPending(next); write.clear() },
          flipped: (key) => flips.has(key),
          flip: (key) => setFlips((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next }),
        }
        const settings = cornerButton(t('boardSettings'), IconSettingsOutlineRegular, () => go(BOARD.screen.settings), BOARD.action.settings)
        const procedures = cornerButton(t('procedures'), FlowIcon, view.openProcedures, BOARD.action.procedures)
        const frame = { key: places.scrollport.place, t, focus: places.moved, headingRef: places.scrollport.heading, lines }
        // Home is the cockpit (docs/design/taskboard-home): its band, the procedures beside settings, no breadcrumb.
        if (here === BOARD.home) {
          return framed(h(Screen, {
            ...frame, title: t('title'), band: h(Pulse, { view, counts: board.home }),
            corner: h(Corner, null, procedures, settings),
          }, h(Home, { view, board })))
        }
        const direct = board.tasks.filter((task) => task.project_id === here)
        const children = forest.children(here)
        const project = forest.byId.get(here)
        // A Project's title bar: Back to its parent level, its directory, then its own tools (never Default's
        // delete). The board's settings stay on Home's bar, so a narrow bar keeps room for the directory.
        return framed(h(Screen, {
          ...frame, title: project.name, trail: trailTo(project.parent_project_id ?? BOARD.home),
          // The directory's current level quotes this Project, as a card's title quotes its task.
          quote: { id: project.id, onClick: (event) => quoteProject(project, event) },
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

      function makeTab(ctx, feed, t) {
        /**
         * The tab on one session: the board itself only on the manager's conversation, a short note on
         * any other (the board's data is never drawn there). `inputActions` is that session's composer.
         */
        return function TaskboardTab({ sessionId, inputActions }) {
          const language = useLanguage(ctx)
          const { board, lost, closed, unavailable } = useFeed(feed)
          // Without the board, the tab holds one line in the board's root.
          const note = (notice) => h(Root, { mode: BOARD.mode.view }, h(Notice, notice))
          if (board === undefined) return note({ text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') })
          if (board.managerSessionId !== sessionId) return note({ text: t('foreign'), extra: { [HOOK.foreign]: true } })
          return h(ManagerBoard, { t, board, lost, closed, language, inputActions })
        }
      }

      function makeHeaderEntry(ctx, feed, t) {
        /**
         * The checklist button, only on the manager's conversation: it needs the board's
         * `managerSessionId`, so a mounted entry holds the board feed like a mounted tab does.
         */
        return function TaskboardEntry({ sessionId }) {
          useLanguage(ctx)
          const { board } = useFeed(feed)
          if (board === undefined || board.managerSessionId !== sessionId) return null
          return iconButton(t('open'), IconChecklistOutlineRegular, () => ctx.sidebarRight.openTab(BOARD.kind))
        }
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
        // A page type: opened by kind, one per pane, recognising no resource address. `keepMounted`: the
        // disclosures and a half-typed Reopen line live in the body's state, so hiding the column or
        // docking must not unmount it (§4).
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: BOARD.name, kind: BOARD.kind, keepMounted: true, title: () => t('title'),
          guide: [{ id: BOARD.guide.id, order: BOARD.guide.order, title: () => t('title'), description: () => t('guideDescription'), icon: IconChecklistOutlineRegular }],
        }), BOARD.name + ': tab type')
        ctx.effect(() => ctx.slots.inject(BOARD.tabSlot, () => ctx.slots.register({ name: BOARD.tabSlot, key: BOARD.name, locale: BOARD.locale }, makeTab(ctx, feed, t))), BOARD.name + ': tab body')
        ctx.effect(() => ctx.slots.inject(BOARD.header.slot, () => ctx.slots.register({
          name: BOARD.header.slot, id: BOARD.header.id, order: BOARD.header.order, locale: BOARD.locale,
        }, makeHeaderEntry(ctx, feed, t))), BOARD.name + ': header entry')
        ctx.effect(() => ctx.slots.inject(BOARD.waitingSlot, () => ctx.slots.register({
          name: BOARD.waitingSlot, id: BOARD.name, locale: BOARD.locale,
        }, makeReviewRow(ctx, t))), BOARD.name + ': chat review row')
      }
      return { apply }
    }
    return { part }
  },
})
