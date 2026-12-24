/**
 * The tab itself: Home (the cockpit), the settings screen, the manager's board (its screens, places and the
 * owner's writes), the tab body, the header entry, and the registrations that start them. A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.board.js',
  factory() {
    function part({
      React, h, ui, BOARD, en, zh, S, HOOK, css, list, nonblank, marked, request, useLanguage, useWrite, isOpen, openOf, statuses,
      openStatusesOf, statusText, classes, joinText, countLabel, button, iconButton, native, Notice, Empty,
      Section, QuoteGlyph, SessionList, runningOf, liveState, countText, tallyText, ProjectIcon, canOpenProjectSession,
      projectOpenLine, projectStateOf, chevron, disclosure, Root, createFeed,
      useFeed, Corner, Screen, BoardPane, usePlaces, FlowIcon, TaskFlow, ProcedureLibrary, draftOf,
      ProcedureEditorScreen, needsOf, taskDecision, useQuote, sentQuoteRule, SentQuote, Summary, StatusSections, FolderRows,
      ProjectDeleteDialog, useProjectDelete, ProjectHeader,
      ProjectSeat, ProjectMark, useProjectWrite, ProjectLine, useEntryRefusal,
    }) {
      const { IconChecklistOutlineRegular, IconCloseOutlineRegular, IconLoadingOutlineRegular, IconSettingsOutlineRegular, IconWarningOutlineRegular } = ui
      /** All statuses' total in a computed counts object. */
      const totalOf = (counts) => statuses.reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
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

      /** "Show completed (N)" / "Hide completed (N)": the Project tiles whose whole subtree is closed. */
      const CompletedToggle = ({ view, hidden }) => (hidden > 0 ? native({
        className: S.reveal, 'aria-pressed': view.showCompleted, [HOOK.action]: BOARD.action.toggleCompleted, onClick: () => view.setShowCompleted(!view.showCompleted),
      }, view.t(view.showCompleted ? 'hideCompleted' : 'showCompleted', { n: hidden })) : null)

      /**
       * A tile's accessible name says what its press does: a tile with an openable Project session is "Open Project
       * session: name", and so is Default (main is its session; docs/design/taskboard-project-entry names every
       * openable card "打开会话：名称"); an archived tile (read-only browsing) keeps its plain name; a Starting / Start
       * failed / Unavailable tile opens nothing (its press only explains why), so it is named with its state instead.
       */
      function tileNameOf({ t, defaultProjectId }, project, archived) {
        if (archived) return project.name
        if (project.id === defaultProjectId || canOpenProjectSession(project, defaultProjectId)) return t('openProjectSessionOf', { name: project.name })
        return joinText(project.name, t('projectState.' + projectStateOf(project, defaultProjectId)))
      }

      /**
       * A Project tile: its SVG icon and name, a needs badge, its open counts (dot and number) and its child folders
       * on one quiet line. An archived tile (the Home Archived disclosure) shows only its icon/name. The whole tile is
       * one native button entering its Project (`view.enterProject`), with no other control inside or beside it
       * (docs/design/taskboard-project-entry): one Tab stop, Enter/Space once, one hover face. The icon is changed
       * from the Project page's avatar, so a press anywhere on the tile, its icon included, enters.
       * `branch` is given for the board's root alone: the list of tiles drawn beneath it (its item holds both), null while
       * there are none; the root's tile then names no children of its own, since they are nodes of the tree.
       */
      function ProjectTile({ view, view: { t }, project, needs, counts, archived = false, branch }) {
        const children = archived || branch !== undefined ? [] : view.forest.children(project.id).filter((child) => child.archived !== true)
        const shown = archived ? [] : openStatusesOf(counts)
        const name = tileNameOf(view, project, archived)
        const label = archived ? name
          : joinText(name, totalOf(counts) > 0 ? tallyText(t, counts) : null, needs > 0 ? countLabel(t('needsYou'), needs) : null, children.map((child) => child.name).join(BOARD.listSeparator))
        return h('li', { className: S.tileWrap },
          native({
            className: classes(S.tile, archived && S.tileArchived),
            [HOOK.completed]: !archived && totalOf(counts) > 0 && openOf(counts) === 0 ? true : undefined,
            [HOOK.project]: project.id, [HOOK.archivedProject]: archived ? project.id : undefined, [HOOK.action]: BOARD.action.enterProject,
            'aria-label': label, onClick: () => { void view.enterProject(project) },
          },
          h('span', { className: S.tileHead }, h(ProjectSeat, { project }), h('strong', null, project.name),
            !archived && needs > 0 ? h('span', { className: S.needBadge, 'aria-hidden': true, [HOOK.needs]: needs }, needs) : null),
          archived || totalOf(counts) === 0 ? null : shown.length > 0
            ? h('span', { className: S.tileCounts }, shown.map((status) => h('span', { key: status, className: S.count, [HOOK.count]: status, title: countText(t, status, counts[status]) }, h('strong', null, counts[status]))))
            : h('span', { className: S.tally }, tallyText(t, counts)),
          !archived && children.length > 0 ? h('span', { className: S.tileSub }, children.map((child) => child.name).join(BOARD.textSeparator)) : null),
        branch)
      }

      /**
       * Main's Projects as a tree (owner, 2026-12-20/22): Default, main's own Project, is the root node and every other
       * top-level Project's tile hangs beneath it. Display only: those Projects keep their stored parent (null, or
       * Default's id), so paths, counts, delete, archive and move read the same data as before. A board without a Default
       * record draws the tiles alone.
       */
      function ProjectTree({ root, tiles, tileOf }) {
        const topLevel = (branch) => h('ul', { className: classes(S.tiles, branch && S.branch) }, tiles.map((project) => tileOf(project)))
        return root ? h('ul', { className: S.tiles }, tileOf(root, tiles.length > 0 ? topLevel(true) : null)) : topLevel(false)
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
       * the zones (Needs you, Running, Blocked; an empty one left out) or, with no open task, the next steps, the Projects' tree (ProjectTree), unassigned sessions
       * and memos. The global procedures open from the cockpit's corner.
       */
      function Home({ view, view: { t }, board }) {
        // Archived Projects (and their descendants) stay out of Home's open tiles, status counts/zones and numerals;
        // topmost archived Projects are listed behind the collapsed Archived (N) disclosure.
        const forest = view.forest
        const allProjects = list(board.projects)
        const archivedSet = archivedIdsOf(allProjects, forest)
        const archivedRoots = allProjects.filter((project) => project.archived === true
          && !forest.path(project.id).slice(0, -1).some((level) => level.archived === true))
        const visibleTasks = board.tasks.filter((task) => !archivedSet.has(task.project_id))
        const counts = countTasks(visibleTasks)
        const open = visibleTasks.filter(isOpen)
        const needs = new Map(open.map((task) => [task, needsOf(view, task)]))
        const row = (task, state, action, key = task.id) => ({ key, task, state, action })
        const live = (task) => liveState(t, task, view.clock)
        // Every decision a task waits on, each Approve named by its own review: sibling step reviews of one
        // stage can wait at once, and a filtered row must not hide any of them.
        const actionsOf = (task) => needs.get(task).filter((item) => item.action).map((item) => h(React.Fragment, { key: item.key }, item.action))
        const archivedOpen = view.flipped(BOARD.flip.archived)
        const archivedId = React.useId()
        const zoneOf = (name, title, rows) => ({ zone: name, status: BOARD.zoneStatus[name], title, rows, counts })
        const zones = [
          zoneOf(BOARD.zone.needs, t('needsYou'), [...needs].flatMap(([task, items]) => items.map((item) => row(task, item.state, item.action, task.id + item.key)))),
          zoneOf(BOARD.zone.running, t('runningZone'), open.filter((task) => runningOf(task) > 0).map((task) => row(task, live(task)))),
          zoneOf(BOARD.zone.blocked, statusText(t, BOARD.blocked), open.filter((task) => task.status === BOARD.blocked && needs.get(task).length === 0).map((task) => row(task, live(task)))),
        ]
        const status = view.filter?.status
        if (status) return h(RowsZone, { view, zone: BOARD.zone.filter, status, title: statusText(t, status), rows: open.filter((task) => task.status === status).map((task) => row(task, live(task), actionsOf(task))), counts })
        // A Project's tile counts what needs the owner anywhere in its subtree.
        const needy = new Map()
        for (const [task, items] of needs) for (const level of forest.path(task.project_id)) needy.set(level.id, (needy.get(level.id) ?? 0) + items.length)
        const rootProject = forest.byId.get(view.defaultProjectId)
        // The first level beneath the root: Home's Projects and, as the sidebar's tree does, any stored under Default itself.
        const topLevel = [...forest.children(BOARD.home), ...(rootProject ? forest.children(rootProject.id) : [])].filter((project) => project !== rootProject)
        const openRoots = topLevel.filter((project) => project.archived !== true)
        const countsOfRoot = new Map([...(rootProject ? [rootProject] : []), ...openRoots].map((root) => [root.id, countTasks(visibleTasks.filter((task) => forest.path(task.project_id).some((level) => level.id === root.id)))]))
        const completedRoot = (root) => { const own = countsOfRoot.get(root.id); return totalOf(own) > 0 && openOf(own) === 0 }
        const tiles = openRoots.filter((project) => view.showCompleted || !completedRoot(project))
          .toSorted((a, b) => (needy.get(b.id) ?? 0) - (needy.get(a.id) ?? 0) || openOf(countsOfRoot.get(b.id)) - openOf(countsOfRoot.get(a.id)) || a.name.localeCompare(b.name))
        const unassigned = list(board.unassigned)
        const tileOf = (project, branch) => h(ProjectTile, { key: project.id, view, project, needs: needy.get(project.id) ?? 0, counts: countsOfRoot.get(project.id), branch })
        return [
          open.length === 0 ? h(NextSteps, { key: BOARD.zone.next, view, board, sessionId: board.managerSessionId }) : null,
          ...zones.filter((item) => item.rows.length > 0).map((item) => h(RowsZone, { key: item.zone, view, ...item })),
          h(Zone, { key: BOARD.zone.projects, zone: BOARD.zone.projects, title: t('projects'), tools: h(CompletedToggle, { view, hidden: openRoots.filter(completedRoot).length }) },
            h(ProjectTree, { root: rootProject, tiles, tileOf }),
            // Why a tile could not enter, in place beside the tiles (the board, its filter, scroll and focus stay put).
            // A sentence that already names its Project carries no `projectId`, so the name is never doubled.
            h(ProjectLine, { t, outcome: view.entry.outcome, disabled: view.entry.busy, name: forest.byId.get(view.entry.outcome?.projectId)?.name })),
          archivedRoots.length > 0 ? h('section', { key: 'archived', className: S.archivedSection, [HOOK.archivedSection]: true, 'aria-label': t('archivedCount', { n: archivedRoots.length }) },
            disclosure({ className: S.archivedToggle, open: archivedOpen, label: t('archivedCount', { n: archivedRoots.length }), 'aria-controls': archivedId, onClick: () => view.flip(BOARD.flip.archived), [HOOK.archivedToggle]: true, [HOOK.action]: BOARD.action.toggleArchived }, chevron(), t('archivedCount', { n: archivedRoots.length })),
            archivedOpen ? h('ul', { id: archivedId, className: classes(S.tiles, S.archivedTiles, S.enter) }, archivedRoots.map((project) => h(ProjectTile, { key: project.id, view, project, needs: 0, counts: null, archived: true }))) : null) : null,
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
       * The manager's board: its screens, disclosures and the owner's one pending action; a card's quote goes into `inputActions` (DSH's composer face) as DSH's own Quote does.
       * `root` is the board's top (`boardRootOf`): Default's root on main (the all-Project top place, `BOARD.home`,
       * headed by Default's name), or the Project whose own Project session shows it.
       * `arrivals` (`createArrivals`) keeps the board open on the session a Back leads to; `arrival` numbers this
       * session's entries that show the board, each of which puts it back at `root`. `onLeave` calls back when the
       * board's session goes off screen.
       */
      function ManagerBoard({ t, board, lost, closed, recovered, language, inputActions, page, root, arrivals, arrival, onLeave }) {
        const [flips, setFlips] = React.useState(() => new Set())
        const [pending, setPending] = React.useState(undefined)
        // One navigation at a time: a later choice (a report, a tile, the header's Open, Back, Archive or Delete), a board move, leaving the session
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
        const [sections, setSections] = React.useState(() => new Map())
        const [showCompleted, setShowCompleted] = React.useState(false)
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
        // A Home tile's entry (`enterProject`): its line stays beside the tiles; one entry at a time, so a quick
        // second press (or Enter then Space) never starts a second lookup.
        const entry = useProjectWrite(list(board.projects))
        const entering = React.useRef(false)
        // Each tile entry's attempt number: any board move (an archived tile, a row's path, a screen), Default's press,
        // leaving the session (DSH keeps this body mounted then, so unmounting alone would not tell) and unmount
        // supersede it, and its lookup is checked against it before the page is asked to switch, so a slow answer never
        // overrides the owner's later choice.
        const entryAttempt = React.useRef(0)
        // What drops the Project header's own pending lookup (its Open or Back); a deletion preview still asked for goes by the
        // count of moves (useProjectDelete): its modal must open neither off screen nor over a newer choice.
        const dropHeaderLookup = React.useRef(undefined)
        const dropLookups = () => { reportAttempt.current += 1; entryAttempt.current += 1; entering.current = false; places.moves.current += 1; dropHeaderLookup.current?.() }
        React.useEffect(() => {
          // The line of an abandoned entry goes with it, as it does when the entry itself is what leaves.
          const off = onLeave(() => {
            const abandoned = entering.current
            dropLookups()
            if (abandoned) entry.clear()
          })
          return () => { off(); dropLookups() }
        }, [])
        const refuseEntry = useEntryRefusal(board, entry)
        // A move leaves the place's filter, pending action and (unless it reports one) outcome line behind.
        const places = usePlaces({
          t, forest, root,
          onMove: ({ located, keepOutcome }) => {
            if (located) setHomeFilter(undefined)
            setPending(undefined)
            dropLookups()
            entry.clear()
            if (!keepOutcome) write.clear()
          },
        })
        const { screen, here, visit, go, trailTo, inScope } = places
        // DSH keeps this body mounted while other sessions are on screen (`keepMounted`), so a place browsed before
        // leaving would still show on the next entry, with Open in Back's seat; a fresh mount starts at its root anyway.
        const arrived = React.useRef(arrival)
        React.useLayoutEffect(() => {
          if (arrived.current === arrival) return
          arrived.current = arrival
          places.arrive()
        }, [arrival])
        const hereProject = forest.byId.get(here)
        const hereArchived = hereProject?.archived === true
        // Focus belongs to the owner opening Drop, not a later live regroup that remounts its card.
        React.useLayoutEffect(() => {
          if (pending?.kind !== BOARD.owner.drop.name) return
          const confirm = places.scrollport.rootRef.current?.querySelector(marked(HOOK.confirm))
          confirm?.querySelector(marked(HOOK.action))?.focus({ preventScroll: true })
        }, [pending])
        const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
        const { quote, quoteProject, quoteSuggestion, refuseQuote, tip } = useQuote({ t, write, inputActions, rootRef: places.scrollport.rootRef })
        const deletion = useProjectDelete({ t, write, forest, places, titleId: id + '-delete' })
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
          return framed(h(ProcedureEditorScreen, { key: screen, t, board, draft, setDraft, write, frame, titleId: id + '-delete-procedure', done: () => visit({ name: BOARD.screen.procedures, back: true, keepOutcome: true }) }))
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
        /**
         * A top tile's press: an archived Project opens its read-only board place; Default is main's own root, where
         * its tile is drawn, so its press stays there (no breadcrumb, no Back, never a drill into a Default place) and
         * only clears the entry line. It deliberately does not call the page's back(): main is already shown, and
         * back() would only re-run the page's main selection (selectPanel(null), dropping approvals) for no change.
         * Any other Project opens its own Project session through the verified lookup, whose board is rooted at it.
         * A Project that cannot be opened stays put with its reason.
         */
        const enterProject = async (project) => {
          if (project.archived === true) return visit({ at: project.id })
          if (project.id === board.defaultProjectId) {
            dropLookups()
            entry.clear()
            return undefined
          }
          if (entering.current || entry.busy) return undefined
          dropLookups()
          if (!canOpenProjectSession(project, board.defaultProjectId)) return refuseEntry(project)
          const attempt = entryAttempt.current
          const current = () => entryAttempt.current === attempt
          entering.current = true
          try {
            const line = await projectOpenLine(project, page, current)
            if (!current()) return undefined
            if (line) entry.say(line)
            else entry.clear()
          } finally { if (current()) entering.current = false }
          return undefined
        }
        /**
         * Back from a Project whose parent is Default: the page's own return to main (its main row's press), with the
         * board kept open there. Answers whether the page took it (an older page offers no return: nothing happens).
         */
        const toMain = () => {
          const back = page.get(BOARD.pageView.client)?.back
          if (typeof back !== 'function') return false
          arrivals?.expect(board.managerSessionId)
          try { back() } catch { arrivals?.expect(undefined); return false }
          return true
        }
        const view = {
          t, clock, language, pending, busy: write.busy, quote, quoteSuggestion, refuseQuote, act, openReport, forest, filter: homeFilter, setFilter: setHomeFilter,
          page, readOnly: hereArchived, rootRef: places.scrollport.rootRef, enterProject, entry, defaultProjectId: board.defaultProjectId,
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
        const settings = iconButton(t('boardSettings'), IconSettingsOutlineRegular, () => go(BOARD.screen.settings), { [HOOK.action]: BOARD.action.settings })
        // Archived Project pages are read-only: no procedure-library edits and no task owner writes.
        const procedures = hereArchived ? null : iconButton(t('procedures'), FlowIcon, view.openProcedures, { [HOOK.action]: BOARD.action.procedures })
        const frame = { key: places.scrollport.place, t, focus: places.moved, headingRef: places.scrollport.heading, lines }
        // Main's top (Default's root) is the cockpit (docs/design/taskboard-home): its band, the procedures beside
        // settings, no breadcrumb; headed by Default's name.
        if (here === BOARD.home) {
          const archivedSet = archivedIdsOf(list(board.projects), forest)
          const homeCounts = countTasks(board.tasks.filter((task) => !archivedSet.has(task.project_id)))
          return framed(h(Screen, { ...frame, title: defaultName ?? t('title'), band: h(Pulse, { view, counts: homeCounts }), corner: h(Corner, null, procedures, settings) }, h(Home, { view, board })))
        }
        const direct = board.tasks.filter((task) => task.project_id === here)
        const children = forest.children(here)
        const project = forest.byId.get(here)
        // The root of a Project session's board is that session's own Project: its header returns to the parent instead of opening itself.
        const own = here === places.root
        // Only on that session's page, whose input takes the quote; not while a task is open here or in a sub-Project (archived ones left out).
        const archivedIds = archivedIdsOf(list(board.projects), forest)
        const emptied = own && !archivedIds.has(here)
          && !board.tasks.some((task) => isOpen(task) && !archivedIds.has(task.project_id) && forest.path(task.project_id).some((level) => level.id === here))
        // A Project's title bar: Back to its parent level, its directory; its header strip owns lifecycle actions.
        // The root of a Project session's board has no level above it: no Back and no directory.
        const parentPlace = own ? null : {
          trail: trailTo(project.parent_project_id ?? BOARD.home),
          // The directory's current level quotes this Project, as a card's title quotes its task.
          quote: { id: project.id, onClick: (event) => quoteProject(project, event) },
          back: { label: t('back'), onClick: () => visit({ at: project.parent_project_id ?? BOARD.home, back: true }) },
        }
        return framed(h(Screen, {
          ...frame, title: project.name, mark: h(ProjectMark, { project }), ...parentPlace,
          band: h(React.Fragment, null,
            h(ProjectHeader, {
              key: project.id, t, board, project, page, deletion, rootRef: places.scrollport.rootRef,
              own, parent: forest.byId.get(project.parent_project_id), toMain,
              supersede: (drop) => { dropLookups(); dropHeaderLookup.current = drop },
            }),
            h(Summary, { view, counts: project.subtree, direct })),
          corner: h(Corner, null, procedures),
        },
        emptied ? h(NextSteps, { view, board, sessionId: project.projectSessionId }) : null,
        h(FolderRows, { view, children }),
        h(StatusSections, { view, tasks: direct }),
        children.length === 0 && direct.length === 0 ? h(Empty, { t }) : null,
        deletion.preview ? h(ProjectDeleteDialog, { view, deletion }) : null))
      }

      /**
       * The board's top for the session a tab or header entry sits on: on the manager's conversation (main), Default's
       * root — main is Default's session, and its top place (`BOARD.home`) is the all-Project top that lists every
       * Project's card, Default's included; a Project on that Project's own bound Project session (never Default: it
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
          key: root, t, board, lost, closed, recovered, language, inputActions, page: ctx, root, arrivals, arrival,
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
       * board is left alone) unless a Back led there (`expect`), so the board stays open all the way up the Project tree.
       * Leaving for one of DSH's global panels (Plugins, Scheduled tasks) and coming back is an entry too (the owner, 2026-12-22).
       */
      function createArrivals(ctx, showBoard) {
        const source = ctx.sidebarRight?.mounted
        // Bound once: React subscribes with these as plain functions, and DSH's snapshot methods may need their receiver.
        const mounted = source ? { subscribe: (listener) => source.subscribe(listener), getSnapshot: () => source.getSnapshot() } : OFF_SCREEN
        // The on-screen session whose current entry has been served (opened, or left as it was); cleared on leaving it.
        let served
        // A session whose next entry opens its board whatever its root (Back's target).
        let expected
        // The on-screen session still awaiting the board's data, whether its column was expanded and held the board's
        // tab when it came up (DSH mounts a tab's body only once displayed, so `closed` alone misses one never shown), and whether
        // its board was closed since (`closed`).
        let awaiting
        // The sessions whose board is displayed, as last seen while each was on screen.
        const displayed = new Set()
        const isExpanded = () => ctx.sidebarRight.isExpanded?.() === true
        // Each session's entries that showed its board, and the mounted tabs following their own session's.
        const counts = new Map()
        const listeners = new Set()
        const countOf = (sessionId) => counts.get(sessionId) ?? 0
        ctx.effect(() => mounted.subscribe(() => {
          const now = mounted.getSnapshot()
          if (now !== awaiting?.sessionId) awaiting = undefined
          if (now !== served) served = undefined
          // An expectation lasts only until the next arrival: a Back that never reached main must not force a later plain entry open.
          if (now !== undefined && now !== expected) expected = undefined
        }), BOARD.name + ': arrivals')
        return {
          mounted,
          countOf,
          subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
          expect: (sessionId) => { expected = sessionId },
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
            const asked = expected === sessionId
            if (asked) expected = undefined
            if (root !== BOARD.home || asked) {
              counts.set(sessionId, countOf(sessionId) + 1)
              for (const listener of listeners) listener()
              // The owner closed the board or collapsed the column while the data was on its way: that is their word on this entry.
              const dismissed = awaiting?.closed === true || (awaiting?.held === true && !boardTabIn(ctx, sessionId)) || (awaiting?.expanded === true && !isExpanded())
              awaiting = undefined
              if (dismissed || displayed.has(sessionId)) return
              // DSH's commands fail loudly for a session whose column is not minted yet; that entry then stays as it was
              // rather than taking the header (and its checklist) down from inside an effect.
              try { showBoard() } catch (error) { ctx.logger?.warn?.(BOARD.log.entryOpen, error) }
            }
          },
        }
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
