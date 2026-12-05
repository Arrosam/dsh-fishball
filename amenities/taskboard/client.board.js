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
      React, h, ui, BOARD, en, zh, S, HOOK, list, request, useLanguage, outcomeOf, useWrite, isOpen, openOf,
      isCompleted, openStatusesOf, statusText, classes, joinText, countLabel, projectTarget, button,
      iconButton, Notice, Empty, Section, Fish, SessionList, wakeText, runningText, runningOf, countText,
      tallyText, Glyph, DeleteDialog, Root, css, createFeed, useFeed, Corner, cornerButton, Screen, BoardPane,
      FlowIcon, TaskFlow, ProcedureLibrary, draftOf, stagesOut, ProcedureEditor, needsOf, taskDecision,
      makeReviewRow, quoteTextOf, tipAt, Summary, StatusSections, FolderRows, ProjectDeleteDialog,
    }) {
      const {
        IconChecklistOutlineRegular, IconCloseOutlineRegular, IconSettingsOutlineRegular,
        IconTrashOutlineRegular,
      } = ui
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

      /** What keeps an open task going, or what it waits on, in one phrase. */
      const liveState = (view, task) => (runningOf(task) > 0 ? runningText(view.t, runningOf(task)) : wakeText(view.t, task.wake, view.clock))

      /**
       * The cockpit's numerals: one per open status, no bar; pressing one narrows Home to that status across
       * every Project. A zero stays in the keyboard order (aria-disabled), and a pressed one can always be released.
       */
      function Pulse({ view, counts }) {
        const { t } = view
        return h('div', { className: S.pulse, role: 'group', 'aria-label': t('openByStatus') }, BOARD.open.map((status) => {
          const n = counts?.[status] ?? 0
          const pressed = view.filter === status
          return h(BOARD.native.button, {
            key: status, type: BOARD.button.type, className: S.pulseTile, [HOOK.status]: status, [HOOK.pulse]: status,
            'aria-pressed': pressed, 'aria-disabled': n === 0 && !pressed, 'aria-label': countText(t, status, n),
            onClick: () => { if (n > 0 || pressed) view.setFilter(pressed ? undefined : status) },
          }, h('strong', null, n), h('span', null, statusText(t, status)))
        }))
      }

      /** A task on Home: two lines, never a card. Its title quotes it, its path opens its Project; only the owner's action sits at the end. */
      function HomeRow({ view, task, state, action }) {
        const { t } = view
        return h('li', { className: S.homeRow, [HOOK.status]: task.status, [HOOK.homeRow]: task.id },
          h('span', { className: S.rowDot, 'aria-hidden': true }),
          h('span', { className: S.grow },
            h(BOARD.native.button, { type: BOARD.button.type, className: S.rowTitle, title: t('quoteTask', { title: task.title }), [HOOK.quote]: task.id, onClick: (event) => view.quote(task, event) }, task.title),
            h('span', { className: S.rowMeta },
              h(BOARD.native.button, { type: BOARD.button.type, className: S.rowPath, title: joinText(t('projectPath'), task.project_path), onClick: () => view.navigate(task.project_id) },
                h(Glyph, { glyph: BOARD.folderGlyph, size: BOARD.glyphPx.step }), task.project_path),
              state ? h('span', { className: S.rowState }, state) : null)),
          action ?? null)
      }

      /**
       * One of Home's zones: its heading (with its count) and `tools` beside it, then its content. `attrs`
       * are the zone's own hooks (the unassigned sessions keep theirs).
       */
      const Zone = ({ zone, title, count, tools, attrs, children }) => h('section', { className: S.zone, [HOOK.zone]: zone, 'aria-label': title, ...attrs },
        h('div', { className: S.zoneHead }, h('h3', null, title), count === undefined ? null : h('span', { className: S.zoneCount }, count), tools), children)
      const rowsZone = (zone, title, rows) => (rows.length > 0 ? h(Zone, { key: zone, zone, title, count: rows.length }, h('ul', { className: S.homeList }, rows)) : null)

      /** "Show completed (N)" / "Hide completed (N)": the Project tiles whose whole subtree is closed. */
      const CompletedToggle = ({ view, hidden }) => (hidden > 0 ? h(BOARD.native.button, {
        type: BOARD.button.type, className: S.reveal, 'aria-pressed': view.showCompleted, [HOOK.action]: BOARD.action.toggleCompleted,
        onClick: () => view.setShowCompleted(!view.showCompleted),
      }, view.t(view.showCompleted ? 'hideCompleted' : 'showCompleted', { n: hidden })) : null)

      /** One Home tile: a glyph, a name, an optional badge, then its lines. `label` names the whole tile for screen readers. */
      const Tile = ({ glyph, name, badge, label, className, attrs, onClick, children }) => h('li', null, h(BOARD.native.button, {
        type: BOARD.button.type, className: classes(S.tile, className), 'aria-label': label, onClick, ...attrs,
      }, h('span', { className: S.tileHead }, h('span', { className: S.folderIcon }, h(Glyph, { glyph, size: BOARD.folderGlyph.size })), h('strong', null, name), badge), children))
      /** Names joined on one quiet line (a tile's child folders or procedures). */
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

      /** The global procedures' tile ends the Project grid: it opens Home's procedure library. */
      const ProceduresTile = ({ view, procedures }) => h(Tile, {
        glyph: BOARD.flowGlyph, name: view.t('globalProcedures'), className: S.proceduresTile, onClick: view.openProcedures,
        label: countLabel(view.t('globalProcedures'), procedures.length), attrs: { [HOOK.action]: BOARD.action.proceduresTile },
        badge: h('span', { className: S.zoneCount, 'aria-hidden': true }, procedures.length),
      }, h(NamesLine, { items: procedures }))

      /**
       * Home's body: with a pulse numeral pressed, every open task in that status (with the owner's
       * Approve where it applies); else the zones in order (Needs you, Running, Blocked), the root
       * Projects as tiles (those with something that needs the owner first, then by open count, then by
       * name; completed ones on request), the global procedures, the unassigned sessions and the memos.
       */
      function Home({ view, board }) {
        const { t } = view
        const open = board.tasks.filter(isOpen)
        const needs = new Map(open.map((task) => [task, needsOf(view, task)]))
        const row = (task, state, action, key = task.id) => h(HomeRow, { key, view, task, state, action })
        // Every decision a task waits on, each Approve named by its own review: sibling step reviews of one
        // stage can wait at once, and a filtered row must not hide any of them.
        const actionsOf = (task) => needs.get(task).filter((item) => item.action).map((item) => h(React.Fragment, { key: item.key }, item.action))
        if (view.filter) {
          const rows = open.filter((task) => task.status === view.filter).map((task) => row(task, liveState(view, task), actionsOf(task)))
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
          rowsZone(BOARD.zone.running, t('runningZone'), open.filter((task) => runningOf(task) > 0).map((task) => row(task, liveState(view, task)))),
          rowsZone(BOARD.zone.blocked, statusText(t, BOARD.blocked), open.filter((task) => task.status === BOARD.blocked && needs.get(task).length === 0).map((task) => row(task, liveState(view, task)))),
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

      // ---- Settings ------------------------------------------------------------------------------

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
      function Settings({ t, board, write, back, trail, lines }) {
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
        const settingButton = (label, payload, action) =>
          h('div', null, button(t(label), () => setting(payload), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: action }))
        return h(Screen, { t, title: t('settings'), back, trail, focus: true, lines, extra: { [HOOK.settings]: true } },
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
            ? h(Section, { title: t('wake.paused'), extra: { [HOOK.paused]: board.paused.reason } },
              h(Notice, { text: t('paused') }),
              settingButton('resume', { resume: true }, BOARD.action.resume))
            : null)
      }

      /**
       * The manager's board: the board and settings screens, the view's disclosures, and the owner's one
       * pending action (Drop's confirmation or Reopen's line, one card at a time). `inputActions` is DSH's
       * session composer action face (the slot's standard prop): a card's quote goes in through it,
       * exactly as DSH's own selection Quote does, so DSH keeps the draft, its undo and its persistence,
       * and serializes the quote's text as a Markdown blockquote when the owner sends.
       */
      function ManagerBoard({ t, board, lost, closed, language, inputActions }) {
        const [screen, setScreen] = React.useState(BOARD.screen.board)
        // Focus moves to a screen's heading on every switch, but not when the tab first mounts.
        const [moved, setMoved] = React.useState(false)
        const [flips, setFlips] = React.useState(() => new Set())
        const [pending, setPending] = React.useState(undefined)
        const id = React.useId()
        const [sections, setSections] = React.useState(() => new Map())
        const [location, setLocation] = React.useState(BOARD.home)
        const [showCompleted, setShowCompleted] = React.useState(false)
        // The brief "Quoted" tip: where it shows in the board's content (`{x, y}`), until BOARD.quoteTip.ms pass.
        const [tip, setTip] = React.useState(undefined)
        React.useEffect(() => {
          if (!tip) return undefined
          const timer = setTimeout(() => setTip(undefined), BOARD.quoteTip.ms)
          return () => clearTimeout(timer)
        }, [tip])
        // Home's pressed pulse numeral: the open status it lists across every Project (none: the zones).
        const [homeFilter, setHomeFilter] = React.useState(undefined)
        const [deleting, setDeleting] = React.useState(undefined)
        // The procedure screens: the library's location, the editor's draft (with the field the host
        // refused and its delete confirmation) and the task whose flow is open.
        const [procedureScope, setProcedureScope] = React.useState(BOARD.home)
        const [draft, setDraft] = React.useState(undefined)
        const [invalidField, setInvalidField] = React.useState(undefined)
        const [removing, setRemoving] = React.useState(false)
        const [flowTaskId, setFlowTaskId] = React.useState(undefined)
        const forest = React.useMemo(() => forestOf(list(board.projects)), [board.projects])
        const write = useWrite(t)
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
        const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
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
          if (at !== here) { navigated.current = true; setLocation(at); setHomeFilter(undefined) }
          setPending(undefined)
          if (!keepOutcome) write.clear()
        }
        const go = (name, back = false) => visit({ name, back })
        /** The directory's levels from Home to Project `at` (Home alone for Home), each opening its board place. */
        const trailTo = (at) => [
          { key: BOARD.homeCrumb, name: t('home'), home: true, onOpen: () => visit({ at: BOARD.home, back: true }) },
          ...(at === BOARD.home ? [] : forest.path(at).map((project) => ({ key: project.id, name: project.name, onOpen: () => visit({ at: project.id, back: true }) }))),
        ]
        const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null, write.outcome ? { text: write.outcome.text, error: write.outcome.error } : null]
        // Each screen is keyed by its name, so switching remounts its frame and its heading takes the focus.
        const framed = (content) => h(BoardPane, { ref: pane, rootRef: scrollRoot, place: placeOf(screen, here), restore, active: screen === BOARD.screen.board, board, heading }, content,
          tip ? h('div', { className: S.quoteTip, role: 'status', [HOOK.quoteTip]: true, style: { left: tip.x, top: tip.y } }, t('quotedTip')) : null)
        // A screen's Back returns to the board place it was opened from, as that place was left.
        const toBoard = { label: t('back'), onClick: () => go(BOARD.screen.board, true) }
        if (screen === BOARD.screen.settings) return framed(h(Settings, { key: screen, t, board, write, back: toBoard, trail: trailTo(BOARD.home), lines }))
        const toLibrary = { label: t('back'), onClick: () => go(BOARD.screen.procedures, true) }
        const openDraft = (item) => { setDraft(draftOf(item)); setInvalidField(undefined); setRemoving(false); go(BOARD.screen.editor) }
        // A finished library write returns to the list with its outcome line.
        const toLibraryWith = (result) => { go(BOARD.screen.procedures, true); write.say(result) }
        // A deleted Project's library falls back to Home's, so New never lands in a scope it does not name.
        const libraryScope = procedureScope === BOARD.home || forest.byId.has(procedureScope) ? procedureScope : BOARD.home
        const libraryTitle = t(libraryScope === BOARD.home ? 'globalProcedures' : 'procedures')
        if (screen === BOARD.screen.procedures) {
          return framed(h(ProcedureLibrary, { key: screen, t, board, forest, scope: libraryScope, title: libraryTitle, open: openDraft, back: toBoard, trail: trailTo(libraryScope), lines }))
        }
        if (screen === BOARD.screen.editor && draft) {
          const title = { title: draft.name.trim() }
          const save = async () => {
            const fields = { name: draft.name, stages: stagesOut(draft.stages) }
            const payload = draft.id
              ? { action: BOARD.procedure.action.update, id: draft.id, expectedVersion: draft.version, ...fields }
              : { action: BOARD.procedure.action.create, ...(draft.project_id === null ? {} : { project_id: draft.project_id }), ...fields }
            const result = await write.send(BOARD.route.procedure, payload, BOARD.owner.saveProcedure, title)
            if (result.done) toLibraryWith(result)
            else setInvalidField(result.field)
          }
          const remove = async () => {
            const result = await write.send(BOARD.route.procedure, { action: BOARD.procedure.action.delete, id: draft.id }, BOARD.owner.deleteProcedure, { title: saved?.name ?? draft.name })
            setRemoving(false)
            if (result.done) toLibraryWith(result)
          }
          // The dialog names the saved procedure, not the draft's edited name.
          const saved = list(board.procedures).find((item) => item.id === draft.id)
          return framed(h(React.Fragment, { key: screen },
            // An edit clears the host's last refusal mark: it named the draft as it was saved.
            h(ProcedureEditor, {
              t, draft, setDraft: (next) => { setInvalidField(undefined); setDraft(next) }, busy: write.busy, invalidField, back: toLibrary, save, remove: () => setRemoving(true), lines,
              trail: [...trailTo(libraryScope), { key: BOARD.screen.procedures, name: libraryTitle, onOpen: toLibrary.onClick }],
            }),
            removing ? h(DeleteDialog, {
              t, titleId: id + '-delete-procedure', title: t('deleteNamed', { name: saved?.name ?? draft.name }), facts: [['tasksUsing', saved?.tasks_using ?? 0]], busy: write.busy,
              confirm: { label: 'deleteProcedure', action: BOARD.action.confirmDeleteProcedure }, onConfirm: remove, onCancel: () => setRemoving(false),
              hook: { [HOOK.deleteDialog]: draft.id },
            }) : null))
        }
        const flowTask = board.tasks.find((task) => task.id === flowTaskId)
        if (screen === BOARD.screen.flow && flowTask?.procedure) return framed(h(TaskFlow, { key: screen, t, task: flowTask, back: toBoard, trail: trailTo(flowTask.project_id), lines }))
        /**
         * Quote one task into the composer. DSH's answer is authoritative: a refusal (a locked or busy
         * composer) changes nothing and says so. Nothing is sent and the task is not touched.
         */
        const quote = (task, event) => {
          const text = quoteTextOf(task)
          let accepted = false
          try { accepted = inputActions?.insertQuote?.(text, { label: t('quoteLabel'), title: task.title, detail: task.id, body: text }) === true } catch { accepted = false }
          // A quote that went in says so beside the pointer, briefly (the owner, 2026-12-05: the outcome
          // line was easy to miss); a refusal stays an outcome line.
          if (accepted) { write.clear(); setTip(tipAt(scrollRoot.current, event)) } else write.say({ text: t('quoteRefused'), error: true })
        }
        /**
         * One owner write; its outcome line names the task (or `title`, a step's name). `fields` are the
         * write's own (Reopen's instruction, a decision's review ID). Answers whether it was done.
         */
        const act = async (kind, task, fields = {}, title = task.title) => {
          pane.current?.rememberWriteFocus(task)
          const { done } = await write.send(BOARD.route[kind.route], taskDecision(task, fields), kind, { title })
          if (done) setPending(undefined)
          else if (pane.current?.writeFocus?.id === task.id) pane.current.writeFocus = null
          return done
        }
        const approve = (task) => act(BOARD.owner.approve, task, { reviewId: task.review?.id })
        // A step review's Approve on its card: the same route as the waiting row's, by the step's review ID.
        const approveStep = (task, step) => act(BOARD.owner.approveStep, task, { reviewId: step.review_record.id }, step.name)
        // A deletion moves the view itself and keeps its outcome line; the owner's own navigation clears it.
        /** Open a board location: a folder, a tile, a row's path (forward, from the top). */
        const navigate = (projectId) => visit({ at: projectId })
        const sectionKey = (status) => JSON.stringify([here, status])
        // Open statuses start expanded, closed ones folded; each folder keeps its own choice.
        const sectionOpen = (status) => sections.get(sectionKey(status)) ?? BOARD.open.includes(status)
        /** Delete project: the server's preview first, then the dialog; its confirm posts the preview's token. */
        const deleteRequest = (payload) => write.send(BOARD.route.projectDelete, payload, BOARD.owner.deleteProject, { title: path.at(-1)?.name })
        const previewDelete = async () => {
          const asked = moves.current
          const { status, body } = await request(BOARD.route.projectDelete, { id: here })
          if (moves.current !== asked) return
          if (status === BOARD.http.ok && body?.ok === true) { write.clear(); setDeleting(body.preview) } else write.say(outcomeOf(t, { status, body }, BOARD.owner.deleteProject, {}))
        }
        const confirmDelete = async () => {
          const preview = deleting
          const { done } = await deleteRequest({ id: preview.id, confirm_token: preview.confirm_token })
          setDeleting(undefined)
          if (done) visit({ at: forest.byId.get(preview.id)?.parent_project_id ?? BOARD.home, back: true, keepOutcome: true })
        }
        const view = {
          t, clock, pending, busy: write.busy, quote, act, approve, approveStep, location: here, defaultProjectId: board.defaultProjectId, forest,
          filter: homeFilter, setFilter: setHomeFilter,
          openProcedures: () => { setProcedureScope(here); go(BOARD.screen.procedures) },
          openFlow: (taskId) => { setFlowTaskId(taskId); go(BOARD.screen.flow) },
          navigate, showCompleted, setShowCompleted,
          previewDelete, confirmDelete, setDeleting, dialogTitleId: id + '-delete',
          sectionOpen, sectionId: (status) => id + '-' + status,
          toggleSection: (status) => setSections((current) => new Map(current).set(sectionKey(status), !sectionOpen(status))),
          setPending: (next) => { setPending(next); write.clear() },
          flipped: (key) => flips.has(key),
          flip: (key) => setFlips((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next }),
        }
        const settings = cornerButton(t('boardSettings'), IconSettingsOutlineRegular, () => go(BOARD.screen.settings), BOARD.action.settings)
        const frame = { key: screen, t, focus: moved, headingRef: heading, lines }
        // Home is the cockpit (docs/design/taskboard-home): its band, the procedures beside settings, no breadcrumb.
        if (here === BOARD.home) {
          return framed(h(Screen, {
            ...frame, title: t('title'), band: h(Pulse, { view, counts: board.home }),
            corner: h(Corner, null, cornerButton(t('procedures'), FlowIcon, view.openProcedures, BOARD.action.procedures), settings),
          }, h(Home, { view, board })))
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
            cornerButton(t('procedures'), FlowIcon, view.openProcedures, BOARD.action.procedures),
            here === board.defaultProjectId ? null : iconButton(t('deleteProject'), IconTrashOutlineRegular, previewDelete, { [HOOK.action]: BOARD.action.deleteProject, disabled: write.busy })),
        },
        h(FolderRows, { view, children }),
        h(StatusSections, { view, tasks: direct }),
        children.length === 0 && direct.length === 0 ? h(Empty, { t }) : null,
        deleting ? h(ProjectDeleteDialog, { view, preview: deleting }) : null))
      }

      function makeTab(ctx, feed) {
        const t = ctx.locale.bind(BOARD.locale)
        /**
         * The tab on one session: the board itself only on the manager's conversation, a short note on
         * any other (the board's data is never drawn there). `inputActions` is that session's composer.
         */
        return function TaskboardTab({ sessionId, inputActions }) {
          const language = useLanguage(ctx)
          const { board, lost, closed, unavailable } = useFeed(feed)
          if (board === undefined) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') }))
          if (board.managerSessionId !== sessionId) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: t('foreign'), extra: { [HOOK.foreign]: true } }))
          return h(ManagerBoard, { t, board, lost, closed, language, inputActions })
        }
      }

      function makeHeaderEntry(ctx, feed) {
        const t = ctx.locale.bind(BOARD.locale)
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
        ctx.effect(() => ctx.slots.inject(BOARD.tabSlot, () => ctx.slots.register({ name: BOARD.tabSlot, key: BOARD.name, locale: BOARD.locale }, makeTab(ctx, feed))), BOARD.name + ': tab body')
        ctx.effect(() => ctx.slots.inject(BOARD.header.slot, () => ctx.slots.register({
          name: BOARD.header.slot, id: BOARD.header.id, order: BOARD.header.order, locale: BOARD.locale,
        }, makeHeaderEntry(ctx, feed))), BOARD.name + ': header entry')
        ctx.effect(() => ctx.slots.inject(BOARD.waitingSlot, () => ctx.slots.register({
          name: BOARD.waitingSlot, id: BOARD.name, locale: BOARD.locale,
        }, makeReviewRow(ctx, t))), BOARD.name + ': chat review row')
      }
      return { apply }
    }
    return { part }
  },
})
