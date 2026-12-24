/**
 * The tab itself: Home (the cockpit), the settings screen, the manager's board (its screens, places and the
 * owner's writes), the tab body, the header entry, and the registrations that start them. A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.board.js',
  factory() {
    function part({
      React, h, ui, BOARD, en, zh, S, HOOK, css, list, nonblank, marked, request, useLanguage, useWrite, isOpen, statuses,
      statusText, classes, joinText, button, iconButton, native, Notice, Empty,
      Section, QuoteGlyph, SessionList, runningOf, liveState, countText, ProjectIcon, Root, createFeed,
      useFeed, Corner, Screen, BoardPane, usePlaces, FlowIcon, TaskFlow, ProcedureLibrary, draftOf,
      ProcedureEditorScreen, needsOf, taskDecision, useQuote, sentQuoteRule, SentQuote, Summary, StatusSections,
      ProjectDeleteDialog, useProjectDelete, ProjectHeader,
      ProjectMark, WatchForm, moveFocus, ANY_CONTROL,
    }) {
      const { IconChecklistOutlineRegular, IconCloseOutlineRegular, IconEyeOutlineRegular, IconLoadingOutlineRegular, IconSettingsOutlineRegular, IconWarningOutlineRegular } = ui
      /** A task list's counts per status (Home's open counts exclude archived Projects' tasks). */
      const countTasks = (tasks) => {
        const result = Object.fromEntries(statuses.map((status) => [status, 0]))
        for (const task of tasks) result[task.status] = (result[task.status] ?? 0) + 1
        return result
      }
      /** Projects archived directly or through an archived ancestor (their tasks leave Home's open counts/zones). */
      const archivedIdsOf = (projects, forest) => new Set(projects.filter((project) => forest.path(project.id).some((level) => level.archived === true)).map((project) => project.id))

      /**
       * Home lists one status alone across Projects (`view.filter` is `{ status }`), and only its top numeral lists it: pressed
       * while listed, pressed again releasing; an empty one stays focusable (aria-disabled). Nothing below the numerals has a
       * click of its own (the owner, 2026-12-09): a zone's heading, its plain body, the listed status's heading and its × all
       * call the numeral's own handler (`pressNumeral`) and wear the numeral's state, so the numeral is highlighted whichever
       * of them was pressed. The group hook lets the focus follow a redraw.
       */
      const isListed = (view, status) => view.filter?.status === status
      /** A numeral's count: the open tasks of `status` across Projects (the board's `home` counts). */
      const countOf = (counts, status) => counts?.[status] ?? 0
      /** The numeral's guard: a press acts on a status with open tasks, or on the listed one (to release it). */
      const listable = (view, status, counts) => countOf(counts, status) > 0 || isListed(view, status)
      /** The top numeral's click: the one handler every trigger of a status calls. */
      const pressNumeral = (view, status, counts) => () => { if (listable(view, status, counts)) view.setFilter(isListed(view, status) ? undefined : { status }) }
      /** A control that presses the numeral of `status`: the numeral itself or a trigger below it. */
      const numeralControl = (view, status, counts, props, ...children) => native({
        ...props, [HOOK.group]: JSON.stringify({ status }), 'aria-pressed': isListed(view, status), 'aria-disabled': !listable(view, status, counts),
        onClick: pressNumeral(view, status, counts),
      }, ...children)
      /** The cockpit's numerals: one per open status. */
      const Pulse = ({ view, view: { t }, counts }) => h('div', { className: S.pulse, role: 'group', 'aria-label': t('openByStatus') }, BOARD.open.map((status) => numeralControl(view, status, counts,
        { key: status, className: S.pulseTile, [HOOK.status]: status, [HOOK.pulse]: status, 'aria-label': countText(t, status, countOf(counts, status)) }, h('strong', null, countOf(counts, status)), h('span', null, statusText(t, status)))))

      /** `inert` as DSH's React 18.3 passes it: a string (`true` is dropped with a warning); revisit on React 19. */
      const INERT = Object.freeze({ inert: '' })
      /**
       * A task on Home: two lines, never a card. Its title quotes it, its path opens its Project; only the owner's action
       * sits at the end. A `peek` row is a zone's next row as a top crop of a full row: inert and hidden from assistive
       * technology, so a click on it reaches its zone (which expands) and never quotes.
       */
      function HomeRow({ view, view: { t }, task, state, action, peek = false }) {
        const face = (tag, attrs) => h(tag, { className: S.homeRow, [HOOK.status]: task.status, ...attrs },
          h('span', { className: S.rowDot, 'aria-hidden': true }),
          h('span', { className: S.grow },
            native({ className: S.rowTitle, title: t('quoteTask', { title: task.title }), [HOOK.quote]: task.id, onClick: (event) => view.quote(task, event) }, task.title),
            h('span', { className: S.rowMeta },
              native({ className: S.rowPath, title: joinText(t('projectPath'), task.project_path), onClick: () => view.navigate(task.project_id) },
                h(ProjectIcon, { project: view.forest.byId.get(task.project_id), size: BOARD.glyphPx.step }), task.project_path),
              state ? h('span', { className: S.rowState }, state) : null)),
          action ?? null)
        return peek
          ? h('li', { className: S.peek, [HOOK.peek]: task.id, 'aria-hidden': true, ...INERT }, h('div', { className: S.peekCrop }, face('div')))
          : face('li', { [HOOK.homeRow]: task.id })
      }

      /**
       * One of Home's zones: its heading (`heading`, else the title; with its count) and `tools`, then its content; `attrs` are
       * its hooks. A zone enters as it appears; Home's screen itself does not, so they never double up.
       */
      const Zone = ({ zone, title, heading = title, count, tools, attrs, children }) => h('section', { className: classes(S.zone, S.enter), [HOOK.zone]: zone, 'aria-label': title, ...attrs },
        h('div', { className: S.zoneHead }, h('h3', null, heading), count === undefined ? null : h('span', { className: S.zoneCount }, count), tools), children)
      /** Home rows drawn from their specs (`{ key, task, state, action }`); `peek` crops the last. */
      const homeList = (view, rows, peek) => h('ul', { className: S.homeList }, rows.map((row) => h(HomeRow, { ...row, view })), peek ? h(HomeRow, { ...peek, view, peek: true }) : null)
      /**
       * A row group (Needs you, Running, Blocked, or the listed `status`) headed by a trigger of its status's numeral. Unlisted:
       * BOARD.zoneRows rows, the next peeking, and any plain part (the peek too) presses the numeral; rows' controls act for
       * themselves. Listed: all the status's tasks and the ×, which presses the numeral again.
       */
      function RowsZone({ view, zone, status, title, rows, counts }) {
        const listed = isListed(view, status)
        const more = !listed && rows.length > BOARD.zoneRows
        const press = pressNumeral(view, status, counts)
        const heading = numeralControl(view, status, counts, { className: S.zoneToggle, [HOOK.action]: BOARD.action.expandZone }, title)
        // The body forwards a plain click to the numeral's handler; a click on a control (the heading included) is that
        // control's alone, so one press never fires two handlers.
        const body = listed ? undefined : { onClick: (event) => { if (!event.target.closest(BOARD.interactive)) press() } }
        const clear = listed ? iconButton(view.t('back'), IconCloseOutlineRegular, press, { [HOOK.action]: BOARD.action.clearFilter }) : undefined
        return h(Zone, { zone, title, heading, count: rows.length, tools: clear, attrs: body },
          listed && rows.length === 0 ? h(Empty, { t: view.t }) : homeList(view, listed ? rows : rows.slice(0, BOARD.zoneRows), more ? rows[BOARD.zoneRows] : null))
      }

      const PHASE = BOARD.suggestions.phase
      /** The mark beside a next-steps line: a spinner while the suggestions are made, a warning once they failed. */
      const NEXT_MARK = Object.freeze({
        [PHASE.loading]: Object.freeze({ className: S.spin, Icon: IconLoadingOutlineRegular }),
        [PHASE.failed]: Object.freeze({ className: S.failedMark, Icon: IconWarningOutlineRegular }),
      })
      /**
       * The next steps of the emptied board or Project whose page `sessionId` shows, up to two
       * (docs/design/empty-board-suggestions). The host decides and keeps them; the page reads again with every board frame. A
       * press reads once more and quotes only what still stands into that session's composer, beside whatever draft is there;
       * nothing is sent. A task that opens unmounts this, which ends the press.
       */
      function NextSteps({ view, view: { t, language }, board, sessionId }) {
        const [answer, setAnswer] = React.useState(undefined)
        const mounted = React.useRef(null)
        const pressing = React.useRef(false)
        const read = async (signal) => {
          const { status, body } = await request(BOARD.route.suggestions + BOARD.suggestions.query({ sessionId, language }), undefined, signal)
          return status === BOARD.http.ok && body?.ok === true ? body : undefined
        }
        React.useEffect(() => {
          const abort = new AbortController()
          mounted.current = abort.signal
          return () => abort.abort()
        }, [])
        React.useEffect(() => {
          const abort = new AbortController()
          void read(abort.signal).then((next) => { if (next && !abort.signal.aborted) setAnswer(next) })
          return () => abort.abort()
        }, [board, language])
        const labelOf = ({ kind, project }) => (kind === BOARD.suggestions.memo ? t('memoSource') : project)
        const press = async (item, { detail, clientX, clientY, currentTarget }) => {
          if (pressing.current) return
          pressing.current = true
          const { current: signal } = mounted
          const next = await read(signal)
          pressing.current = false
          if (signal.aborted) return
          if (next) setAnswer(next)
          const standing = next?.epoch === answer.epoch ? list(next.items).find(({ index }) => index === item.index) : undefined
          // The event is over by now: the tip needs where it happened, copied above.
          if (standing) view.quoteSuggestion(standing, sessionId === board.managerSessionId ? labelOf(standing.source) : undefined, { detail, clientX, clientY, currentTarget })
          else view.refuseQuote()
        }
        const phase = answer?.phase
        if (!Object.hasOwn(PHASE, phase)) return null
        const mark = NEXT_MARK[phase]
        return h(Zone, { zone: BOARD.zone.next, title: t('nextSteps') }, phase === PHASE.ready
          ? h('ul', { className: S.homeList }, list(answer.items).map((item) => h('li', { key: item.index },
            native({ className: S.suggestion, [HOOK.suggestion]: item.index, 'aria-label': joinText(labelOf(item.source), t('quoteTask', { title: item.title })), onClick: (event) => { void press(item, event) } },
              h('span', { className: S.source }, labelOf(item.source)), h('span', { className: S.grow }, item.title), h(QuoteGlyph)))))
          : h('p', { className: S.nextStatus, role: 'status' }, mark ? h('span', { className: mark.className, 'aria-hidden': true }, h(mark.Icon, { size: BOARD.icon })) : null, t(BOARD.vocab.next + phase)))
      }

      /**
       * Home's body: a listed status alone (its numeral's tasks across Projects, with the owner's Approve where it applies); else
       * the zones (Needs you, Running, Blocked; an empty one left out) or, with no open task, the next steps, then unassigned sessions
       * and memos. The global procedures open from the cockpit's corner.
       */
      function Home({ view, view: { t }, board }) {
        // Archived Projects (and their descendants) stay out of Home's status counts/zones and numerals.
        const archivedSet = archivedIdsOf(list(board.projects), view.forest)
        const visibleTasks = board.tasks.filter((task) => !archivedSet.has(task.project_id))
        const counts = countTasks(visibleTasks)
        const open = visibleTasks.filter(isOpen)
        const needs = new Map(open.map((task) => [task, needsOf(view, task)]))
        const row = (task, state, action, key = task.id) => ({ key, task, state, action })
        const live = (task) => liveState(t, task, view.clock)
        // Every decision a task waits on, each Approve named by its own review: sibling step reviews of one
        // stage can wait at once, and a filtered row must not hide any of them.
        const actionsOf = (task) => needs.get(task).filter((item) => item.action).map((item) => h(React.Fragment, { key: item.key }, item.action))
        const zoneOf = (name, title, rows) => ({ zone: name, status: BOARD.zoneStatus[name], title, rows, counts })
        const zones = [
          zoneOf(BOARD.zone.needs, t('needsYou'), [...needs].flatMap(([task, items]) => items.map((item) => row(task, item.state, item.action, task.id + item.key)))),
          zoneOf(BOARD.zone.running, t('runningZone'), open.filter((task) => runningOf(task) > 0).map((task) => row(task, live(task)))),
          zoneOf(BOARD.zone.blocked, statusText(t, BOARD.blocked), open.filter((task) => task.status === BOARD.blocked && needs.get(task).length === 0).map((task) => row(task, live(task)))),
        ]
        const status = view.filter?.status
        if (status) return h(RowsZone, { view, zone: BOARD.zone.filter, status, title: statusText(t, status), rows: open.filter((task) => task.status === status).map((task) => row(task, live(task), actionsOf(task))), counts })
        const unassigned = list(board.unassigned)
        return [
          open.length === 0 ? h(NextSteps, { key: BOARD.zone.next, view, board, sessionId: board.managerSessionId }) : null,
          ...zones.filter((item) => item.rows.length > 0).map((item) => h(RowsZone, { key: item.zone, view, ...item })),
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

      /** The board's clock in its zone: a time on the board's today (server `now`), else with its date; an unknown zone or language falls back to the browser's. */
      function clockOf(board, language) {
        const make = (options) => {
          try { return new Intl.DateTimeFormat(language, { ...options, timeZone: board.timeZone }) } catch { return new Intl.DateTimeFormat(undefined, options) }
        }
        const [day, time, dated] = [BOARD.clock.day, BOARD.clock.time, BOARD.clock.dated].map(make)
        const today = Number.isFinite(board.now) ? day.format(board.now) : undefined
        return (at) => (Number.isFinite(at) ? (day.format(at) === today ? time : dated).format(at) : undefined)
      }

      /** The board's Projects (the host's preorder with subtree counts): each by ID, and its path from Home (iterative: no depth limit). */
      function forestOf(projects) {
        const byId = new Map(projects.map((project) => [project.id, project]))
        const path = (id) => {
          const levels = []
          for (let project = byId.get(id); project; project = byId.get(project.parent_project_id)) levels.unshift(project)
          return levels
        }
        return { byId, path }
      }

      const WATCH_NEW = 'new-watch'
      /**
       * The manager's board: its screens, disclosures and the owner's one pending action; a card's quote goes into `inputActions` (DSH's composer face) as DSH's own Quote does.
       * `root` is the board's top (`boardRootOf`): Default's root on main (the all-Project top place, `BOARD.home`,
       * headed by Default's name), or the Project whose own Project session shows it.
       * `arrivals` (`createArrivals`) hands on the Project place the sidebar asked main's board for; `arrival` numbers this
       * session's entries that show the board and the sidebar's returns to main, each of which puts it back at `root`. `onLeave` calls back when the
       * board's session goes off screen; `visible`: whether DSH displays the board's tab.
       */
      function ManagerBoard({ t, board, lost, closed, recovered, language, inputActions, page, root, arrivals, arrival, visible, onLeave }) {
        const [flips, setFlips] = React.useState(() => new Set())
        const [pending, setPending] = React.useState(undefined)
        // One navigation at a time: a later choice (a report, the header's Open, Archive or Delete), a board move, leaving the session
        // or unmount (`dropLookups`) makes an earlier async lookup stale, so a slow answer can never switch the page away from the owner's newest choice.
        const reportAttempt = React.useRef(0)
        /** U13a: the viewed state the page keeps for the approved task target (open/closed, version, status). */
        const taskStateOf = (task) => ({ taskId: task.id, version: task.version, status: task.status, closed: !isOpen(task) })
        // U13a: keep the page's approved task target current (open/closed, version) when the live board moves it,
        // so the first-message interception never opens a reopened task twice or misses a task closed meanwhile.
        React.useEffect(() => {
          page.get(BOARD.pageView.client)?.syncTasks?.(board.tasks.map(taskStateOf))
        }, [board.tasks, page])
        // CUI2: live Project metadata (name/icon/archive list) keeps a Project conversation header in step with the board.
        React.useEffect(() => {
          page.get(BOARD.pageView.client)?.syncProjects?.(list(board.projects))
        }, [board.projects, page])
        const id = React.useId()
        // The one open watch form: WATCH_NEW, or the id of the task whose watch is edited.
        const [watchForm, setWatchForm] = React.useState(undefined)
        const [sections, setSections] = React.useState(() => new Map())
        // Home's listed status (`{ status }`, pressed only through its numeral, see pressNumeral); none: the zones.
        const [homeFilter, setHomeFilter] = React.useState(undefined)
        // The procedure screens: the library's location, the editor's draft and the task whose flow is open.
        const [procedureScope, setProcedureScope] = React.useState(BOARD.home)
        const [draft, setDraft] = React.useState(undefined)
        const [flowTaskId, setFlowTaskId] = React.useState(undefined)
        const forest = React.useMemo(() => forestOf(list(board.projects)), [board.projects])
        // Main is Default's session, so main's top is headed with Default's name (its directory keeps the Home mark)
        // (owner decision on t_a1713665, design main.png "Taskboard / Default Project"); undefined without a Default.
        const defaultName = forest.byId.get(board.defaultProjectId)?.name
        const write = useWrite(t)
        // What drops the Project header's own pending lookup (its Open); a deletion preview still asked for goes by the
        // count of moves (useProjectDelete): its modal must open neither off screen nor over a newer choice.
        const dropHeaderLookup = React.useRef(undefined)
        const dropLookups = () => { reportAttempt.current += 1; places.moves.current += 1; dropHeaderLookup.current?.() }
        React.useEffect(() => {
          const off = onLeave(dropLookups)
          return () => { off(); dropLookups() }
        }, [])
        // A move leaves the place's filter, pending action and (unless it reports one) outcome line behind.
        const places = usePlaces({
          t, forest, root,
          onMove: ({ located, keepOutcome }) => {
            if (located) setHomeFilter(undefined)
            setPending(undefined)
            setWatchForm(undefined)
            dropLookups()
            if (!keepOutcome) write.clear()
          },
        })
        const { screen, here, visit, go, trailTo, inScope } = places
        // DSH keeps this body mounted while other sessions are on screen (`keepMounted`), so a place browsed before
        // leaving would still show on the next entry; a fresh mount starts at its root anyway. An entry the sidebar asked for
        // (`openProject`) shows that Project's place instead, on main alone: its board holds every Project's.
        const arrived = React.useRef(arrival)
        React.useLayoutEffect(() => {
          const at = root === BOARD.home ? arrivals.takePlace() : undefined
          if (at !== undefined) {
            arrived.current = arrival
            visit({ at })
            return
          }
          if (arrived.current === arrival) return
          arrived.current = arrival
          places.arrive()
        }, [arrival])
        const hereProject = forest.byId.get(here)
        const hereArchived = hereProject?.archived === true
        // Focus belongs to the owner opening Drop or Reopen, not a later live regroup that remounts its card.
        React.useLayoutEffect(() => {
          if (pending) moveFocus(() => places.scrollport.rootRef.current?.querySelector(marked(HOOK.confirm))?.querySelector(BOARD.confirmFocus), ANY_CONTROL)
        }, [pending])
        // A Drop or Reopen left open goes once its task is no longer there to drop or reopen, so it never comes back by itself.
        const pendingTask = pending && board.tasks.find((task) => task.id === pending.taskId)
        const pendingStands = pendingTask !== undefined && isOpen(pendingTask) === (pending.kind === BOARD.owner.drop.name)
        React.useLayoutEffect(() => { if (pending && !pendingStands) setPending(undefined) }, [pending, pendingStands])
        const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
        // The board's clock against this browser's, for the countdowns.
        const skew = React.useMemo(() => (Number.isFinite(board.now) ? board.now - Date.now() : 0), [board.now])
        const { quote, quoteProject, quoteSuggestion, refuseQuote, tip } = useQuote({ t, write, inputActions, rootRef: places.scrollport.rootRef })
        const deletion = useProjectDelete({ t, write, forest, places, titleId: id + '-delete' })
        // A deletion preview, asked for or open, goes once its Project's page does: to another place (a live frame can move the board),
        // or out of sight (this body stays mounted behind the column's other tabs, where a modal shows nothing yet blocks the page).
        React.useLayoutEffect(() => { places.moves.current += 1; deletion.cancel() }, [visible, here])
        const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null, write.outcome ? { text: write.outcome.text, error: write.outcome.error } : null]
        // The procedure screens' location, kept while it is in this board's scope (`inScope`); a deleted Project, or one
        // a live update moved under another root, falls back to the board's root (Home's library on main, the root
        // Project's on a Project session), so New never lands in a scope it does not name.
        const libraryInScope = inScope(procedureScope)
        const libraryScope = libraryInScope ? procedureScope : places.root
        // An open draft is gated on the Project that owns it, not on the library it was opened from: an inherited
        // flow's owner can leave the scope while that library stays (or stay while the library leaves). A global flow
        // (BOARD.home) has no owning Project and is listed in every library, so it stays editable. A draft whose owner
        // left is closed explicitly, never edited there or dropped in silence: the editor returns to the root's library
        // with a line saying the draft was not saved.
        const draftInScope = draft !== undefined && (draft.project_id === BOARD.home || inScope(draft.project_id))
        React.useLayoutEffect(() => {
          if (screen !== BOARD.screen.editor || !draft || draftInScope) return
          setDraft(undefined)
          visit({ name: BOARD.screen.procedures, back: true, keepOutcome: true })
          write.say(() => ({ text: t('draftLeftScope'), error: true }))
        }, [screen, draft, draftInScope])
        // Each screen is keyed by its name (a board place by its place), so switching remounts its frame, which
        // enters, and its heading takes the focus.
        const framed = (content) => h(BoardPane, { ...places.scrollport, board, project: here, lost, recovered }, content, tip)
        /** A child screen's frame: Back (to `to`, the place it was opened from, as it was left), its directory and lines. */
        const child = (to, trail) => ({ t, back: { label: t('back'), onClick: () => go(to, true) }, trail, focus: true, lines })
        if (screen === BOARD.screen.settings) return framed(h(Settings, { key: screen, t, board, write, frame: child(BOARD.screen.board, trailTo(BOARD.home)) }))
        // The editor's Back and directory lead to the library it is opened from: a fallen-back library (its location
        // left the scope) hands its root location on, so they never name a place outside the scope.
        const openDraft = (item) => { setProcedureScope(libraryScope); setDraft(draftOf(item)); go(BOARD.screen.editor) }
        const libraryTitle = t(libraryScope === BOARD.home ? 'globalProcedures' : 'procedures')
        if (screen === BOARD.screen.procedures) {
          return framed(h(ProcedureLibrary, { key: screen, t, board, forest, scope: libraryScope, title: libraryTitle, open: openDraft, frame: child(BOARD.screen.board, trailTo(libraryScope)) }))
        }
        if (screen === BOARD.screen.editor && draftInScope) {
          const frame = child(BOARD.screen.procedures, [...trailTo(libraryScope), { key: BOARD.screen.procedures, name: libraryTitle, onOpen: () => go(BOARD.screen.procedures, true) }])
          // A finished library write returns to the list with its outcome line.
          return framed(h(ProcedureEditorScreen, { key: screen, t, board, draft, setDraft, write, frame, visible, titleId: id + '-delete-procedure', done: () => visit({ name: BOARD.screen.procedures, back: true, keepOutcome: true }) }))
        }
        // A task's flow shows only while its Project is in this board's scope; otherwise the board place shows, as for a deleted task.
        const flowTask = board.tasks.find((task) => task.id === flowTaskId && inScope(task.project_id))
        if (screen === BOARD.screen.flow && flowTask?.procedure) return framed(h(TaskFlow, { key: screen, t, task: flowTask, frame: child(BOARD.screen.board, trailTo(flowTask.project_id)) }))
        /** One owner write, its line naming the task (or `title`, a step's name), with the write's own `fields`. Answers whether it was done. */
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
        const openReport = (task) => {
          dropLookups()
          const attempt = reportAttempt.current
          write.clear()
          const path = BOARD.route.taskSession + BOARD.taskSessionQuery + encodeURIComponent(task.id)
          void request(path).then(({ status, body }) => {
            if (reportAttempt.current !== attempt) return
            const sessionId = body?.sessionId
            const valid = status === BOARD.http.ok && body?.ok === true && body.taskId === task.id && nonblank(sessionId)
            const refuse = () => { if (reportAttempt.current === attempt) write.say(() => ({ text: t('openTaskUnavailable'), error: true })) }
            let opened = false
            if (valid) {
              try { opened = page.get(BOARD.pageView.client)?.openTask?.({ taskId: task.id, sessionId }) } catch { opened = false }
              if (opened === true) page.get(BOARD.pageView.client)?.syncTasks?.([taskStateOf(task)])
            }
            void Promise.resolve(opened).then((done) => {
              if (done !== true) refuse()
              else if (opened !== true) page.get(BOARD.pageView.client)?.syncTasks?.([taskStateOf(task)])
            }, refuse)
          })
        }
        const view = {
          t, clock, skew, language, pending, busy: write.busy, watchForm, setWatchForm, quote, quoteSuggestion, refuseQuote, act, openReport, forest, filter: homeFilter, setFilter: setHomeFilter,
          page, readOnly: hereArchived, rootRef: places.scrollport.rootRef,
          openProcedures: () => { setProcedureScope(here); go(BOARD.screen.procedures) },
          openFlow: (taskId) => { setFlowTaskId(taskId); go(BOARD.screen.flow) },
          // Open a board location: a row's path (forward, from the top).
          navigate: (projectId) => visit({ at: projectId }),
          sectionOpen, sectionId: (status) => id + '-' + status,
          toggleSection: (status) => setSections((current) => new Map(current).set(sectionKey(status), !sectionOpen(status))),
          setPending: (next) => { setPending(next); write.clear() },
          flipped: (key) => flips.has(key),
          flip: (key) => setFlips((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next }),
        }
        const watchProject = here === BOARD.home ? board.defaultProjectId : here
        // Opening it brings it in view (client.directory.js); pressed again, one scrolled away is back in view at the board's top.
        const openWatchForm = () => {
          if (watchForm === WATCH_NEW) places.scrollport.rootRef.current.scrollTop = 0
          setWatchForm(WATCH_NEW)
        }
        const newWatch = hereArchived ? null : iconButton(t('watchNew'), IconEyeOutlineRegular, openWatchForm, { [HOOK.action]: BOARD.action.newWatch })
        const createWatch = async (fields) => (await write.send(BOARD.route[BOARD.owner.watchCreate.route], { project: watchProject, ...fields }, BOARD.owner.watchCreate)).done
        const watchNew = watchForm === WATCH_NEW ? h(WatchForm, { key: WATCH_NEW, view, save: createWatch, close: () => setWatchForm(undefined) }) : null
        const settings = iconButton(t('boardSettings'), IconSettingsOutlineRegular, () => go(BOARD.screen.settings), { [HOOK.action]: BOARD.action.settings })
        // Archived Project pages are read-only: no procedure-library edits and no task owner writes.
        const procedures = hereArchived ? null : iconButton(t('procedures'), FlowIcon, view.openProcedures, { [HOOK.action]: BOARD.action.procedures })
        const frame = { key: places.scrollport.place, t, focus: places.moved, headingRef: places.scrollport.heading, lines }
        // Main's top (Default's root) is the cockpit (docs/design/taskboard-home): its band, the procedures beside
        // settings, no breadcrumb; headed by Default's name.
        if (here === BOARD.home) {
          const archivedSet = archivedIdsOf(list(board.projects), forest)
          const homeCounts = countTasks(board.tasks.filter((task) => !archivedSet.has(task.project_id)))
          return framed(h(Screen, { ...frame, title: defaultName ?? t('title'), band: h(Pulse, { view, counts: homeCounts }), corner: h(Corner, null, newWatch, procedures, settings) }, watchNew, h(Home, { view, board })))
        }
        const direct = board.tasks.filter((task) => task.project_id === here)
        const project = forest.byId.get(here)
        // The root of a Project session's board is that session's own Project: its header offers no Open of itself.
        const own = here === places.root
        // Only on that session's page, whose input takes the quote; not while a task is open here or in a sub-Project (archived ones left out).
        const archivedIds = archivedIdsOf(list(board.projects), forest)
        const emptied = own && !archivedIds.has(here)
          && !board.tasks.some((task) => isOpen(task) && !archivedIds.has(task.project_id) && forest.path(task.project_id).some((level) => level.id === here))
        // A Project's title bar: its directory; its header strip owns lifecycle actions.
        // The root of a Project session's board has no level above it: no directory.
        const parentPlace = own ? null : {
          trail: trailTo(project.parent_project_id ?? BOARD.home),
          // The directory's current level quotes this Project, as a card's title quotes its task.
          quote: { id: project.id, onClick: (event) => quoteProject(project, event) },
        }
        return framed(h(Screen, {
          ...frame, title: project.name, mark: h(ProjectMark, { project }), ...parentPlace,
          band: h(React.Fragment, null,
            h(ProjectHeader, {
              key: project.id, t, board, project, page, deletion, visible, rootRef: places.scrollport.rootRef,
              own,
              supersede: (drop) => { dropLookups(); dropHeaderLookup.current = drop },
            }),
            h(Summary, { view, counts: project.subtree, direct })),
          corner: h(Corner, null, newWatch, procedures),
        },
        watchNew,
        emptied ? h(NextSteps, { view, board, sessionId: project.projectSessionId }) : null,
        h(StatusSections, { view, tasks: direct }),
        statuses.every((status) => !project.subtree?.[status]) ? h(Empty, { t }) : null,
        deletion.preview?.id === here ? h(ProjectDeleteDialog, { view, deletion }) : null))
      }

      /**
       * The board's top for the session a tab or header entry sits on: on the manager's conversation (main), Default's
       * root — main is Default's session, and its top place (`BOARD.home`) is the all-Project top; a Project on that Project's own bound Project session (never Default: it
       * has no Project session of its own); undefined anywhere else.
       */
      const boardRootOf = (board, sessionId) => {
        // A blank or missing id never matches: two absent ids (null === null) must not make a session main or a Project's.
        if (!nonblank(sessionId)) return undefined
        if (sessionId === board.managerSessionId) return BOARD.home
        return list(board.projects).find((project) => project.id !== board.defaultProjectId && project.projectSessionId === sessionId)?.id
      }

      /** The tab on one session: the board on main and on a Project session (rooted at its Project), a short note on any other (no board data there). */
      const makeTab = (ctx, feed, t, arrivals) => function TaskboardTab({ sessionId, inputActions, useTabInfo }) {
        const language = useLanguage(ctx)
        const { board, lost, closed, recovered, unavailable } = useFeed(feed)
        const arrival = React.useSyncExternalStore(arrivals.subscribe, () => arrivals.countOf(sessionId))
        // DSH's own word on whether this tab is displayed, wherever it is docked or floating (an SDK without it: never known).
        const visible = useTabInfo?.().tab.visible === true
        React.useLayoutEffect(() => { arrivals.display(sessionId, visible) }, [visible])
        React.useLayoutEffect(() => () => { arrivals.closed(sessionId) }, [])
        // Without the board, the tab holds one line in the board's root.
        const note = (notice) => h(Root, { mode: BOARD.mode.view }, h(Notice, notice))
        if (board === undefined) return note({ text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') })
        const root = boardRootOf(board, sessionId)
        if (root === undefined) return note({ text: t('foreign'), extra: { [HOOK.foreign]: true } })
        // Keyed by its root: another root's board starts at its own top, never at a place the last one left.
        return h(ManagerBoard, {
          key: root, t, board, lost, closed, recovered, language, inputActions, page: ctx, root, arrivals, arrival, visible,
          onLeave: (leave) => arrivals.onLeave(sessionId, leave),
        })
      }

      /**
       * The open tab's label in the language of now: DSH keeps the tab type's own `title` as it read when the tab was opened,
       * and only this seat's text is live. Text alone, as DSH draws the kept title, so nothing but the words changes.
       */
      const makeTabTitle = (ctx, t) => function TaskboardTabTitle() {
        useLanguage(ctx)
        return t('title')
      }

      /** The board's tab in `sessionId`'s right column, displayed or not; undefined without one, or on an SDK without `tabsIn`. */
      const boardTabIn = (ctx, sessionId) => ctx.sidebarRight.tabsIn?.(sessionId)?.find((tab) => tab.kind === BOARD.kind)

      /** Nothing on screen: the session `mounted` reads where DSH offers none. */
      const OFF_SCREEN = Object.freeze({ subscribe: () => () => {}, getSnapshot: () => undefined })
      /**
       * Scheme B of docs/design/taskboard-child-persistence (the owner's choice): every entry into a Project session opens
       * its board, rooted at that Project, in that session's right column; once per entry, so a board the owner collapses
       * stays collapsed until the next entry, and the column's own expand or the header checklist reopens it in place.
       * A board already displayed is not opened again: DSH would flash its pane. The body stays mounted between entries,
       * so each such entry is also counted (`countOf`) for the board to return to its root. Main is entered as before (its
       * board is left alone) unless the sidebar opens a Project's page there (`openPlace`) or its main row is pressed (`openRoot`).
       * Leaving for one of DSH's global panels (Plugins, Scheduled tasks) and coming back is an entry too (the owner, 2026-12-22).
       */
      function createArrivals(ctx, showBoard) {
        const source = ctx.sidebarRight?.mounted
        // Bound once: React subscribes with these as plain functions, and DSH's snapshot methods may need their receiver.
        const mounted = source ? { subscribe: (listener) => source.subscribe(listener), getSnapshot: () => source.getSnapshot() } : OFF_SCREEN
        // The on-screen session whose current entry has been served (opened, or left as it was); cleared on leaving it.
        let served
        // The session whose next entry opens its board whatever its root, at Project place `at` (`openPlace`), and the place its board has yet to take.
        let expected
        let place
        // The on-screen session still awaiting the board's data, whether its column was expanded and held the board's
        // tab when it came up (DSH mounts a tab's body only once displayed, so `closed` alone misses one never shown), and whether
        // its board was closed since (`closed`).
        let awaiting
        // The sessions whose board is displayed, as last seen while each was on screen.
        const displayed = new Set()
        const isExpanded = () => ctx.sidebarRight.isExpanded?.() === true
        // Each session's returns of its board to its root, and the mounted tabs following their own session's.
        const counts = new Map()
        const listeners = new Set()
        const countOf = (sessionId) => counts.get(sessionId) ?? 0
        /** Puts `sessionId`'s board, if it has one mounted, at its asked place or its root. */
        const openRoot = (sessionId) => {
          counts.set(sessionId, countOf(sessionId) + 1)
          for (const listener of listeners) listener()
        }
        ctx.effect(() => mounted.subscribe(() => {
          const now = mounted.getSnapshot()
          if (now !== awaiting?.sessionId) awaiting = undefined
          if (now !== served) served = undefined
          // An expectation lasts only until the next arrival: a request that never reached main must not force a later plain entry open.
          if (now !== undefined && now !== expected?.sessionId) expected = undefined
        }), BOARD.name + ': arrivals')
        const arrivals = {
          mounted,
          countOf,
          openRoot,
          subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
          /** Main (`sessionId`), on screen or about to be, shows its board at Project `at`. */
          openPlace(sessionId, at) {
            expected = { sessionId, at }
            if (served !== sessionId) return
            // Already on screen: this is a new entry of its own.
            served = undefined
            arrivals.enter(sessionId, BOARD.home)
          },
          /** The place `openPlace` asked for, once. */
          takePlace() {
            const at = place
            place = undefined
            return at
          },
          /** Calls `leave` whenever another session, or none, is on screen instead of `sessionId`; answers the unsubscribe. */
          onLeave: (sessionId, leave) => mounted.subscribe(() => { if (mounted.getSnapshot() !== sessionId) leave() }),
          /** A board tab of `sessionId` came into view or left it. Going off screen hides every tab, which says nothing of the layout: the last word before it stands. */
          display(sessionId, visible) {
            if (mounted.getSnapshot() !== sessionId) return
            if (visible) displayed.add(sessionId)
            else displayed.delete(sessionId)
          },
          /** A board tab of `sessionId` is gone, on screen or off. */
          closed: (sessionId) => {
            displayed.delete(sessionId)
            if (awaiting && awaiting.sessionId === sessionId) awaiting.closed = true
          },
          /**
           * Session `sessionId` is drawn, its board rooted at `root` (undefined until the board's data is here, or on a
           * session without one): serve its entry once while it is on screen.
           */
          enter(sessionId, root) {
            if (mounted.getSnapshot() !== sessionId || served === sessionId) return
            if (root === undefined) { awaiting ??= { sessionId, expanded: isExpanded(), held: Boolean(boardTabIn(ctx, sessionId)) }; return }
            served = sessionId
            // The owner closed the board or collapsed the column while the data was on its way: that is their word on this entry alone.
            const dismissed = awaiting?.closed === true || (awaiting?.held === true && !boardTabIn(ctx, sessionId)) || (awaiting?.expanded === true && !isExpanded())
            awaiting = undefined
            const asked = expected?.sessionId === sessionId
            if (asked) {
              place = expected.at
              expected = undefined
            }
            if (root !== BOARD.home || asked) {
              openRoot(sessionId)
              if (dismissed || displayed.has(sessionId)) return
              // DSH's commands fail loudly for a session whose column is not minted yet; that entry then stays as it was
              // rather than taking the header (and its checklist) down from inside an effect.
              try { showBoard() } catch (error) { ctx.logger?.warn?.(BOARD.log.entryOpen, error) }
            }
          },
        }
        return arrivals
      }

      /**
       * The checklist button, on the sessions that show a board (`boardRootOf`): it holds the feed as a tab does, and
       * serves each entry into its session (`createArrivals`) once the board names that session's root.
       */
      const makeHeaderEntry = (ctx, feed, t, arrivals, showBoard) => function TaskboardEntry({ sessionId }) {
        useLanguage(ctx)
        const { board } = useFeed(feed)
        const onScreen = React.useSyncExternalStore(arrivals.mounted.subscribe, arrivals.mounted.getSnapshot)
        const root = board === undefined ? undefined : boardRootOf(board, sessionId)
        React.useEffect(() => {
          if (onScreen === sessionId) arrivals.enter(sessionId, root)
        }, [root, onScreen, sessionId])
        // Keep any open Fishball Project conversation's live name/icon in step while the header entry is mounted.
        React.useEffect(() => {
          if (board !== undefined) ctx.get(BOARD.pageView.client)?.syncProjects?.(list(board.projects))
        }, [board?.projects, ctx])
        if (root === undefined) return null
        return iconButton(t('open'), IconChecklistOutlineRegular, showBoard)
      }

      function apply(ctx) {
        const t = ctx.locale.bind(BOARD.locale)
        const feed = createFeed(ctx)
        // The header's checklist and an entry's open alike: the on-screen session's board, where it already is. A page is
        // unique per pane in DSH, not per session, so a plain open would add a second board beside one in the other half
        // of a split or in a floating panel; naming the board's own tab reveals that one instead. `tabsIn` is on DSH's
        // controller but not in its declared interface, hence optional: without it the plain open still shows a board.
        const showBoard = () => {
          const sidebar = ctx.sidebarRight
          const held = boardTabIn(ctx, sidebar.mounted?.getSnapshot())
          sidebar.openTab(BOARD.kind, ...(held ? [{ replaceTab: held.id }] : []))
        }
        const arrivals = createArrivals(ctx, showBoard)
        // The page's sidebar opens a Project here that has no session DSH can show (none, not started, archived): its page is a place on main's board.
        // Its main row puts main's board back at the top.
        ctx.provide(BOARD.service, Object.freeze({
          openProject: ({ sessionId, projectId }) => arrivals.openPlace(sessionId, projectId),
          openRoot: ({ sessionId }) => arrivals.openRoot(sessionId),
        }))
        ctx.effect(() => ctx.locale.register(BOARD.locale, { en, zh }), BOARD.name + ': dictionaries')
        ctx.effect(() => {
          const style = document.createElement('style')
          style.id = BOARD.styleId
          style.textContent = css
          document.head.appendChild(style)
          return () => style.remove()
        }, BOARD.name + ': styles')
        // A page type: opened by kind, one per pane, recognising no resource address. `keepMounted`: the disclosures
        // and a half-typed Reopen line live in the body's state, so hiding the column or docking must not unmount it (§4);
        // the next entry still puts the board back at its root, and what was half-typed elsewhere goes (`arrive`).
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: BOARD.name, kind: BOARD.kind, keepMounted: true, title: () => t('title'),
          guide: [{ id: BOARD.guide.id, order: BOARD.guide.order, title: () => t('title'), description: () => t('guideDescription'), icon: IconChecklistOutlineRegular }],
        }), BOARD.name + ': tab type')
        // Each slot entry: its registration and the maker of the component it draws (made at each injection).
        const slot = (name, registration, make, label) => ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, locale: BOARD.locale, ...registration }, make())), BOARD.name + ': ' + label)
        slot(BOARD.tabSlot, { key: BOARD.name }, () => makeTab(ctx, feed, t, arrivals), 'tab body')
        slot(BOARD.tabTitleSlot, { key: BOARD.name }, () => makeTabTitle(ctx, t), 'tab title')
        slot(BOARD.header.slot, { id: BOARD.header.id, order: BOARD.header.order }, () => makeHeaderEntry(ctx, feed, t, arrivals, showBoard), 'header entry')
        // Not a service the board waits for: without DSH's conversation there is no message to draw.
        const { service, id, slot: node } = BOARD.quote.sent
        slot(node, { key: id }, () => SentQuote, 'sent quote')
        ctx.inject([service], (scope) => { scope.effect(() => scope[service].userText.register(sentQuoteRule), BOARD.name + ': sent quote rule') })
      }
      return { apply }
    }
    return { part }
  },
})
