/**
 * The Task board's shared kit: requests and write outcomes, the board feed every tab and header entry shares,
 * the task model's counts and words, and the primitives every screen draws with. A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.kit.js',
  factory() {
    function part({ React, h, ui, BOARD, en, S, HOOK }) {
      const { Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconTrashOutlineRegular, Tooltip } = ui
      /** Every status in the board's order: the open ones, then the closed ones. */
      const statuses = [...BOARD.open, ...BOARD.closed]
      const url = (path) => new URL(path, document.baseURI)
      /** A field that may be missing or broken on a frame, read as a list. */
      const list = (value) => (Array.isArray(value) ? value : [])

      /** Same-origin board requests; status 0 when no answer came. Never throws. */
      async function request(path, payload, signal) {
        try {
          const write = payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
          const response = await fetch(url(path), { credentials: 'same-origin', cache: 'no-store', signal, ...write })
          return { status: response.status, body: await response.json().catch(() => null) }
        } catch { return { status: 0, body: null } }
      }

      /** The active language, re-rendering on its change (copy and dates follow it). */
      const useLanguage = (ctx) => React.useSyncExternalStore((listener) => ctx.locale.subscribe(listener), () => ctx.locale.getLocale().active)

      /** A review decision's refusal, naming its actual reason from the host's answer fields. */
      const REVIEW_REFUSAL = Object.freeze({
        [BOARD.code.reviewStatusChanged]: (t, body) => t('reviewStatusChanged', { status: statusText(t, body.status) }),
        [BOARD.code.reviewReplaced]: (t) => t('reviewReplaced'),
        [BOARD.code.reviewSessionBusy]: (t, body) => t('reviewSessionBusy', { session: shortIdOf(body.sessionId), state: vocabText(t, BOARD.vocab.session, body.state) }),
        [BOARD.code.reviewUnavailable]: (t, body) => t('reviewUnavailable', { session: shortIdOf(body.sessionId) }),
      })
      /** A close's sessions it could not stop or release: beside the task, or inside a Project deletion's receipt. */
      const failedOf = (body) => list(body?.sessions ?? body?.deleted?.sessions).filter((session) => BOARD.failedOutcomes.includes(session.outcome)).map((session) => shortIdOf(session.sessionId))
      /** The outcome line of any write: `copy.done` names its success copy, `copy.unstopped` (a close's) the one naming sessions it could not stop. */
      function outcomeOf(t, { status, body }, copy, vars) {
        if (status === BOARD.http.ok && body?.ok === true) {
          const failed = failedOf(body)
          return failed.length > 0 && copy.unstopped ? { text: t(copy.unstopped, { ...vars, sessions: failed.join(BOARD.listSeparator) }), done: true, error: true } : { text: t(copy.done, vars), done: true }
        }
        const code = body?.code
        const refusal = REVIEW_REFUSAL[code]?.(t, body)
        // An unreachable worker is a verification failure to retry, not a changed review: no stale refresh.
        if (code === BOARD.code.reviewUnavailable) return { text: refusal, error: true }
        if (code === BOARD.code.stale || refusal) {
          const changed = refusal ?? t(copy.stale ?? 'changed')
          return { text: list(body?.sessions).length > 0 ? joinText(changed, t('staleCleanup')) : changed, error: true, stale: true }
        }
        if (code === BOARD.code.unavailable) return { text: t('unavailable'), error: true }
        if (typeof code === 'string') return { text: t('refused', { code, hint: body.hint ?? '' }), error: true, field: body.field }
        return { text: t('failed'), error: true }
      }

      /**
       * One write at a time for a screen; its line stays until the next write or screen. `say` shows a line no write's (the quote's
       * answer), given as a function: the line is read at each draw, so a shown one follows the language.
       */
      function useWrite(t) {
        const [busy, setBusy] = React.useState(false)
        const [line, setLine] = React.useState(undefined)
        // A function given to a React setter is called as an update, hence the wrap.
        const say = (read) => setLine(() => read)
        const clear = () => setLine(undefined)
        const send = async (path, payload, copy, vars) => {
          setBusy(true)
          clear()
          const answer = await request(path, payload)
          const read = () => outcomeOf(t, answer, copy, vars)
          setBusy(false)
          say(read)
          return read()
        }
        return { busy, outcome: line?.(), send, say, clear }
      }

      const isOpen = (task) => BOARD.open.includes(task.status)
      const sumOf = (among, counts) => among.reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
      const openOf = (counts) => sumOf(BOARD.open, counts)
      /** A folder whose whole subtree has tasks and all of them are closed (hidden at Home until requested). */
      const isCompleted = (project) => sumOf(statuses, project.subtree) > 0 && openOf(project.subtree) === 0
      /** The open statuses with a count in `counts`, in BOARD.open's order. */
      const openStatusesOf = (counts) => BOARD.open.filter((status) => counts?.[status] > 0)

      /** A server vocabulary value as copy; a value without copy is shown as given (`fallback` overrides). */
      const vocabText = (t, prefix, value, fallback = value) => (Object.hasOwn(en, prefix + value) ? t(prefix + value) : fallback)
      const statusText = (t, status) => vocabText(t, BOARD.vocab.status, status)
      /** A count's copy: the key's singular or plural form (`key` + BOARD.plural), given `n`. */
      const plural = (t, key, n, vars) => t(key + (n === 1 ? BOARD.plural.one : BOARD.plural.many), { n, ...vars })
      // A DSH session id may begin with its kind ("session-…"): drop that word so the short id tells sessions apart.
      const shortIdOf = (sessionId) => BOARD.shortId.prefix + String(sessionId).replace(BOARD.shortId.kind, '').slice(0, BOARD.shortId.length)
      const PRESENCE = Object.freeze({ open: 'open', opening: 'opening', closing: 'closing', closed: 'closed' })
      /** Whether the owner asked for reduced motion (then no part of the board animates). */
      const reducedMotion = () => globalThis.matchMedia?.(BOARD.motion.query).matches === true
      /** Class names joined, the empty ones left out. */
      const classes = (...names) => names.filter(Boolean).join(BOARD.classSeparator)
      const joinText = (...parts) => parts.filter(Boolean).join(BOARD.textSeparator)
      /** A label and its number as one phrase ("Needs you · 2"). */
      const countLabel = (label, n) => joinText(label, String(n))
      /** A control that opens a Project: its hook and the jump by ID (a folder row, a tile). */
      const projectTarget = (view, project) => ({ [HOOK.project]: project.id, onClick: () => view.navigate(project.id) })
      /** The resolved built-in icon id of a Project (missing/unknown old records resolve to folder like the host). */
      const projectIconOf = (icon) => (BOARD.projectIcons.ids.includes(icon) ? icon : BOARD.projectIcons.default)
      const DRAWN = BOARD.drawnIcon
      const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
      /** Whether the attribute value of a drawn shape is allowed: a paint keyword of its set, else only number (or path-data) characters. */
      const drawnValueOk = (name, value) => typeof value === 'string' && (Object.hasOwn(DRAWN.paint, name)
        ? DRAWN.paint[name].includes(value)
        : (name === DRAWN.pathData ? DRAWN.pathChars : DRAWN.numberChars).test(value))
      /** One canonical shape as `{tag, props}` for React.createElement, or null when its tag, any attribute name or value is not whitelisted. */
      function drawnShapeOf(shape) {
        const geometry = Object.hasOwn(DRAWN.geometry, shape?.tag) ? DRAWN.geometry[shape.tag] : null
        const attrs = shape?.attrs
        if (!geometry || attrs === null || typeof attrs !== 'object') return null
        const props = {}
        for (const [name, value] of Object.entries(attrs)) {
          const known = geometry.includes(name) || Object.hasOwn(DRAWN.paint, name) || name === DRAWN.strokeWidth
          if (!known || !drawnValueOk(name, value)) return null
          props[DRAWN.reactProp[name] ?? name] = value
        }
        return { tag: shape.tag, props }
      }
      /**
       * The self-drawn icon of a Project as `{viewBox, shapes}` ready to draw, or null (none, or not entirely whitelisted:
       * one bad part rejects the whole icon, so the built-in icon is drawn rather than a partial drawing).
       */
      function drawnIconOf(project) {
        const drawn = project?.drawnIcon
        const box = drawn?.viewBox
        if (!Array.isArray(box) || box.length !== DRAWN.viewBoxLength || !box.every(isFiniteNumber) || !Array.isArray(drawn.shapes) || drawn.shapes.length === 0) return null
        const shapes = drawn.shapes.map(drawnShapeOf)
        return shapes.includes(null) ? null : { viewBox: box.join(DRAWN.viewBoxSeparator), shapes }
      }
      /** The palette key of the drawn icon colour of a Project (the colour belongs to the drawn icon), else undefined. */
      const iconColorOf = (project) => (drawnIconOf(project) && Object.hasOwn(DRAWN.palette, project.iconColor) ? project.iconColor : undefined)
      /** The current icon key of a Project: `drawn` while its drawn icon shows, else its built-in id (picker state, labels). */
      const projectIconKey = (project) => (drawnIconOf(project) ? BOARD.projectIcons.drawn : projectIconOf(project?.icon))
      /** The name of the current icon, for an accessible label. */
      const projectIconLabel = (t, project) => t('projectIcon.' + projectIconKey(project))
      /** The colour attributes of a seat: with a palette key the CSS paints its surface and ink (client.style.js). */
      const seatAttrs = (project) => ({ [HOOK.iconColor]: iconColorOf(project) })
      /**
       * Main's theme colour (contract "Main theme colour"): the seed of the Default Project's (`p_default`) drawn
       * icon colour, else Fishball magenta. It is the hover tint of the board.
       */
      function themeColorOf(board) {
        const main = list(board?.projects).find((project) => project.id === board.defaultProjectId)
        const key = iconColorOf(main)
        return key ? DRAWN.palette[key].seed : BOARD.accent.fishball
      }
      /**
       * A Project's icon, decorative beside its accessible name (avatar button, tile, folder row, row path, picker):
       * `project`'s self-drawn icon while it has a valid one, else the built-in `icon` (default: the project's).
       */
      const ProjectIcon = ({ project, icon = project?.icon, size = BOARD.projectIcons.size }) => {
        const drawn = drawnIconOf(project)
        if (drawn) {
          const revision = Number.isSafeInteger(project.iconRevision) ? project.iconRevision : 0
          return h('svg', { className: S.projectIcon, width: size, height: size, viewBox: drawn.viewBox, 'aria-hidden': true, [HOOK.drawnIcon]: revision },
            drawn.shapes.map(({ tag, props }, index) => h(tag, { key: index, ...props })))
        }
        const id = projectIconOf(icon)
        return h('svg', { className: S.projectIcon, width: size, height: size, viewBox: `0 0 ${BOARD.projectIcons.box} ${BOARD.projectIcons.box}`, fill: 'currentColor', 'aria-hidden': true, [HOOK.projectGlyph]: id },
          h('path', { d: BOARD.projectIcons.shapes[id] }))
      }
      /** The icon box of a tile or folder row holding the icon of its Project, coloured when its drawn icon has a colour. */
      const ProjectSeat = ({ project }) => h('span', { className: S.folderIcon, [HOOK.projectSeat]: project.id, ...seatAttrs(project) }, h(ProjectIcon, { project }))
      /**
       * A non-Default Project's header chip state: archived wins (reflects DSH's archive list), then start status
       * (Starting / Start failed), then an active session is Running/Idle (Active if an older frame omits `running`);
       * a legacy Project with no session group is Unavailable. Default has no separate session (null).
       */
      function projectStateOf(project, defaultProjectId) {
        if (!project || project.id === defaultProjectId) return null
        if (project.archived === true) return BOARD.projectState.archived
        if (project.projectSessionStatus === BOARD.projectState.starting) return BOARD.projectState.starting
        if (project.projectSessionStatus === BOARD.projectState.startFailed) return BOARD.projectState.startFailed
        if (project.projectSessionStatus === BOARD.projectState.active) {
          if (project.running === true) return BOARD.projectState.running
          if (project.running === false) return BOARD.projectState.idle
          return BOARD.projectState.active
        }
        return BOARD.projectState.unavailable
      }
      /** Whether a Project has a bound active Project session that can be opened (never Default, archived or legacy). */
      const canOpenProjectSession = (project, defaultProjectId) => Boolean(project) && project.id !== defaultProjectId && project.archived !== true && project.projectSessionStatus === BOARD.projectState.active
      /** Whether `value` is a usable id: a string with something besides whitespace (null, undefined and "" are not). */
      const nonblank = (value) => typeof value === 'string' && value.trim() !== ''
      /**
       * Verified Project-session lookup then page open: GET the owner route by Project id, validate its answer names
       * the same Project and a non-blank session id, then hand only that approved target to fishballPageView.
       * Never opens an id from model text or falls back to main. Returns `{ ok, code?, hint? }` for the caller's line.
       * `isCurrent` is asked once the lookup answers and before the page is asked to switch: the owner may have
       * moved on during the wait (the page's own selection generation only starts at the switch), and a superseded
       * lookup then switches nothing and answers `{ ok: false, stale: true }`.
       */
      async function openProjectSessionOf(project, page, isCurrent = () => true) {
        const path = BOARD.route.projectSession + BOARD.projectSessionQuery + encodeURIComponent(project.id)
        const { status, body } = await request(path)
        if (!isCurrent()) return { ok: false, stale: true }
        const sessionId = body?.sessionId
        const valid = status === BOARD.http.ok && body?.ok === true && body.projectId === project.id && nonblank(sessionId)
        if (!valid) return { ok: false, ...(typeof body?.code === 'string' ? { code: body.code, hint: body.hint } : {}) }
        let opened
        try { opened = page?.get?.(BOARD.pageView.client)?.openProjectSession?.({ projectId: project.id, sessionId, name: project.name, icon: project.icon }) } catch { opened = false }
        const done = await Promise.resolve(opened).catch(() => false)
        return done === true ? { ok: true } : { ok: false }
      }
      /** The failure line (copy key and values) for an unavailable/refused Project-session open, canonical lowercase code shown as returned. */
      const projectOpenError = (result) => (typeof result?.code === 'string' && result.code !== ''
        ? { copy: 'refused', vars: { code: result.code.toLowerCase(), hint: result.hint ?? '' } }
        : { copy: 'openProjectUnavailable' })
      /** Open a Project's session (`openProjectSessionOf`); answers its failure line, or undefined once it opened or was superseded. Never rejects. */
      const projectOpenLine = async (project, page, isCurrent) => {
        const result = await openProjectSessionOf(project, page, isCurrent).catch(() => ({ ok: false }))
        return result.ok || result.stale ? undefined : { ...projectOpenError(result), error: true, projectId: project.id }
      }
      const button = (label, onClick, props) => h(Button, { ...BOARD.button, onClick, ...props }, label)
      const iconButton = (label, Icon, onClick, extra) => h(Tooltip, { ...BOARD.tooltip, label }, h(Button, { ...BOARD.button, 'aria-label': label, onClick, ...extra }, h(Icon, { size: BOARD.icon })))
      /** One of the view's own native buttons (DSH's Button is `button`). */
      const native = (props, ...children) => h(BOARD.native.button, { type: BOARD.button.type, ...props }, ...children)
      const chevron = () => h('span', { className: S.chevron, 'aria-hidden': true }, h(IconChevronDownOutlineRegular, { size: BOARD.smallIcon }))
      /** A native disclosure button: `open` is its aria-expanded; the chevron turns with it (sheet). */
      const disclosure = ({ open, label, ...props }, ...children) => native({ 'aria-expanded': open, 'aria-label': label, ...props }, ...children)

      /** A task's one status chip: awaiting review is a status of its own, so there is no second tag. */
      const Chip = ({ t, status }) => h('span', { className: S.chip, [HOOK.chip]: status }, statusText(t, status))
      /** The quote mark: what activating its control does (a card's title, the directory's current Project); `className` styles its place. */
      const QuoteGlyph = ({ className = S.quoteMark }) => h('span', { className, 'aria-hidden': true },
        h('svg', { width: BOARD.smallIcon, height: BOARD.smallIcon, viewBox: BOARD.quoteGlyph.viewBox, fill: 'none' },
          h('path', { d: BOARD.quoteGlyph.path, stroke: 'currentColor', strokeWidth: BOARD.quoteGlyph.stroke, strokeLinejoin: 'round' })))
      /**
       * Whether something that opens and closes is drawn: `opening` once opened after its first draw, `open` as first drawn
       * open, `closing` for the exit token's time after it closed (none under reduced motion, so the close is seen), then `closed`.
       */
      function usePresence(open) {
        const [phase, setPhase] = React.useState(open ? PRESENCE.open : PRESENCE.closed)
        // Derived from `open` during render (React's adjusting-state pattern), so no frame shows the old phase.
        if (open && (phase === PRESENCE.closed || phase === PRESENCE.closing)) setPhase(PRESENCE.opening)
        if (!open && (phase === PRESENCE.open || phase === PRESENCE.opening)) setPhase(reducedMotion() ? PRESENCE.closed : PRESENCE.closing)
        React.useEffect(() => {
          if (phase !== PRESENCE.closing) return undefined
          const timer = setTimeout(() => setPhase(PRESENCE.closed), BOARD.motion.exit.ms)
          return () => clearTimeout(timer)
        }, [phase])
        return phase
      }
      /** The shared motion class of a presence phase: it grows open or shrinks shut (client.style.js). */
      const presenceClass = (phase) => (phase === PRESENCE.opening ? S.expand : phase === PRESENCE.closing ? S.collapse : undefined)
      /** A region opening and closing with the shared height-and-fade motion (a section's list, a task's details); closed, hidden and empty. */
      function Collapse({ open, attrs = {}, children }) {
        const phase = usePresence(open)
        const shown = phase !== PRESENCE.closed
        // A region a control names (`attrs.id`, its aria-controls) stays as an empty hidden element when closed.
        if (!shown && attrs.id === undefined) return null
        return h('div', { ...attrs, className: classes(attrs.className, presenceClass(phase)), hidden: !shown }, shown ? children : null)
      }
      /** A line for the user: an error is an alert, anything else a polite status. */
      const Notice = ({ text, error = false, extra }) => h('p', { className: classes(error ? S.error : S.notice, S.enter), role: error ? 'alert' : 'status', ...extra }, text)
      const Empty = ({ t }) => h('p', { className: S.empty, [HOOK.empty]: true }, t('empty'))
      /** A titled block of a screen. */
      const Section = ({ title, extra, children }) => h('section', { className: S.section, ...extra }, h('h3', { className: S.subheading }, title), children)
      /** The smiling fish of Fishball's onboarding welcome (BOARD.fish). */
      const Fish = ({ size } = {}) => h('svg', { className: size ? undefined : S.fish, width: size, height: size, viewBox: BOARD.fish.viewBox, 'aria-hidden': true, [HOOK.fish]: true },
        h('path', { d: BOARD.fish.body, fill: BOARD.fish.fill }), h('path', { d: BOARD.fish.smileEye, fill: BOARD.accent.fishball }))

      const codePoints = (text) => [...text].length
      /**
       * Past the host's bound for an owner's required text, counted as the host counts it: trimmed, in code
       * points. Never HTML maxlength: it counts UTF-16 units, so a line the host accepts could not be typed whole.
       */
      const overChars = (text, maxChars) => codePoints(text.trim()) > maxChars
      /** An owner's required text the host takes: not blank and within its bound. */
      const sendable = (text, maxChars) => text.trim() !== '' && !overChars(text, maxChars)

      /** One attached (or unassigned) session: short id, its title (untrusted: plain text) and state. */
      const SessionRow = ({ t, session }) => h('li', { className: S.session, [HOOK.sessionRow]: session.sessionId },
        h('code', { className: S.shortId }, shortIdOf(session.sessionId)), h('span', null, session.title || t('untitledSession')),
        h('span', { className: S.badge, [HOOK.sessionState]: session.state }, vocabText(t, BOARD.vocab.session, session.state)))
      /** Sessions on the connector line, labelled as `title`'s (or by `label`). */
      const SessionList = ({ t, sessions, title, label = t('sessionsOf', { title }) }) => (sessions.length > 0
        ? h('ul', { className: S.sessions, 'aria-label': label }, sessions.map((session) => h(SessionRow, { key: session.bindingId ?? session.sessionId, t, session })))
        : null)

      /** A task's wake line; nothing for a state without copy (running, not-actionable). */
      const wakeText = (t, wake, clock) => (wake?.state === BOARD.wakeState.waiting && Number.isFinite(wake.nextAt)
        ? t('wake.next', { time: clock(wake.nextAt) })
        : vocabText(t, BOARD.vocab.wake, wake?.state, null))
      /** The attached sessions this snapshot confirms running (idle and unknown never count). */
      const runningOf = (task) => list(task.sessions).filter((session) => session.state === BOARD.running).length
      /** What keeps an open task going, or what it waits on, in one phrase. */
      const liveState = (t, task, clock) => (runningOf(task) > 0 ? plural(t, 'running', runningOf(task)) : wakeText(t, task.wake, clock))
      const countText = (t, status, n) => t('statusSection', { status: statusText(t, status), n })
      const tallyText = (t, counts) => plural(t, 'tally', sumOf(statuses, counts), { open: openOf(counts) })

      /** A stroked glyph of the approved mocks (`glyph`: one of BOARD's `*Glyph` records). */
      const Glyph = ({ glyph, size = glyph.size }) => h('svg', { width: size, height: size, viewBox: glyph.viewBox, fill: 'none', 'aria-hidden': true },
        glyph.paths.map((d) => h('path', { key: d, d, stroke: 'currentColor', strokeWidth: glyph.stroke, strokeLinecap: 'round', strokeLinejoin: 'round' })))
      /** A glyph as an Icon component (`{size}`), for iconButton. */
      const glyphIcon = (glyph) => ({ size }) => h(Glyph, { glyph, size })
      /** A row's icon box: a glyph at the folder icon's size (a folder or procedure row, a Home tile). */
      const FolderIcon = ({ glyph }) => h('span', { className: S.folderIcon }, h(Glyph, { glyph, size: BOARD.folderGlyph.size }))
      /** A titled list of rows (a Project's child Projects, one scope of the procedure library), `tools` beside its title. */
      const FolderSection = ({ title, tools, children }) => h('div', { className: S.folders }, h('div', { className: S.sectionBar }, h('h3', null, title), tools), children)
      /** One row that opens what it names: its glyph (or the icon of `project`), its name over `line`, then the chevron; `attrs` are its hooks and press. */
      const FolderRow = ({ glyph, project, name, line, attrs }) => h('li', null, native({ className: S.folder, ...attrs },
        project === undefined ? h('span', { className: S.folderIcon }, h(Glyph, { glyph })) : h(ProjectSeat, { project }),
        h('span', { className: S.grow }, h('strong', null, name), h('span', { className: S.tally }, line)),
        h('span', { className: S.ahead, 'aria-hidden': true }, h(IconChevronRightOutlineRegular, { size: BOARD.smallIcon }))))

      /** Whether the page has the keyboard: not while the owner is in another window, or in the main DSH whose frame this page is. */
      const pageFocused = () => document.hasFocus?.() !== false
      /** Run `move` once the page has the keyboard (pageFocused): now, or when the owner is back in it. Answers what calls it off. */
      const onceHere = (move) => {
        let timer
        const attempt = () => { if (pageFocused()) move(); else document.defaultView.addEventListener('focus', later, { once: true }) }
        // The press that brings the owner back puts the focus where it landed only after this event.
        const later = () => { timer = setTimeout(attempt) }
        attempt()
        return () => { clearTimeout(timer); document.defaultView?.removeEventListener('focus', later) }
      }
      /** Whether the focus has no place of its own: on nothing, on the board's heading (its fallback) or on a control `going` (a selector) names. */
      const focusLost = (going) => {
        const focused = document.activeElement
        return !focused || focused === document.body || focused.classList?.contains(S.heading) === true || Boolean(going && focused.closest?.(going))
      }
      let callOffMove = () => {}
      /**
       * The board's one way to move the focus after a write, a live frame or a move between places: a lost focus (focusLost) goes to
       * what `target` answers, now or once the owner is back in the page. It never takes the keyboard from where they are meanwhile,
       * and where they come back to stands, so `going` (the controls that may lose the focus) counts only now. A newer move replaces
       * one that still waits.
       */
      const moveFocus = (target, going) => {
        callOffMove()
        const losing = pageFocused() ? going : undefined
        callOffMove = onceHere(() => { if (focusLost(losing)) target()?.focus?.({ preventScroll: true }) })
      }
      /** `going` of a move the owner made: whatever has the focus gives it up. */
      const ANY_CONTROL = '*'
      /**
       * Shared modal dialog shell: showModal where offered, focus its first action, and on unmount return a lost focus to the
       * trigger, or to the screen's heading when the trigger is gone. A dialog that an answer opens (Delete project's preview) waits
       * unseen while the owner is outside the page: showModal() itself takes the keyboard.
       */
      function useDialogFocus(ref) {
        const previousFocus = React.useRef(null)
        React.useLayoutEffect(() => {
          const dialog = ref.current
          const root = dialog?.closest(marked(HOOK.root))
          previousFocus.current = document.activeElement
          const callOff = onceHere(() => {
            // Modal where the browser offers it (focus stays inside, the board stays put underneath).
            if (typeof dialog?.showModal === 'function') { if (!dialog.open) dialog.showModal() } else dialog?.setAttribute('open', '')
            dialog?.querySelector(marked(HOOK.action))?.focus({ preventScroll: true })
          })
          return () => {
            callOff()
            const previous = previousFocus.current
            // Once React is done: until then the open modal keeps the rest of the page from taking focus, and the trigger may still
            // be disabled by the write that just ended.
            queueMicrotask(() => moveFocus(() => (previous?.isConnected ? previous : root?.querySelector('.' + S.heading))))
          }
        }, [ref])
      }

      /** A deletion's modal confirmation: its title, the facts confirmed (label key, value) and the destructive button. Cancel and Escape change nothing. */
      function DeleteDialog({ t, titleId, title, facts, confirm, onConfirm, onCancel, busy, hook }) {
        const ref = React.useRef(null)
        useDialogFocus(ref)
        return h('dialog', { ref, className: classes(S.dialog, S.enter), ...hook, 'aria-labelledby': titleId, onCancel: (event) => { event.preventDefault(); onCancel() } },
          h('div', { className: S.dialogHead }, h(IconTrashOutlineRegular, { size: BOARD.icon }), h('h3', { id: titleId }, title)),
          h('dl', null, facts.map(([label, value]) => h(React.Fragment, { key: label }, h('dt', null, t(label)), h('dd', null, value)))),
          h('div', { className: S.dialogActions },
            button(t('cancel'), onCancel, { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.cancel }),
            button(t(confirm.label), onConfirm, { variant: BOARD.variant.primary, className: S.danger, disabled: busy, [HOOK.action]: confirm.action })))
      }

      const marked = (hook) => '[' + hook + ']'
      const attr = (node, hook) => node?.getAttribute(hook)
      /** The board's root, wearing its mode for the page's own parts and tests, and Main's theme colour as one custom property (`board`'s, else the default). */
      const Root = ({ mode, rootRef, board, children }) => {
        const theme = themeColorOf(board)
        return h('div', { ref: rootRef, className: S.root, [HOOK.root]: mode, [HOOK.theme]: theme, style: { [BOARD.cssVar.theme]: theme } }, children)
      }

      /** The browser's IANA zone, sent on each read so the board's day is the owner's (§6). */
      const zonePath = (path) => {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
        return zone ? path + BOARD.zoneQuery + encodeURIComponent(zone) : path
      }
      // A frame that is not a board keeps the last good one, so the tab never draws a broken board.
      const isBoard = (value) => value !== null && typeof value === 'object' && Array.isArray(value.tasks) && Array.isArray(value.memos)
      // What the feed holds with no subscriber: nothing of an earlier subscription's board survives it.
      const FEED_START = Object.freeze({ board: undefined, lost: false, closed: false, unavailable: false })
      /**
       * The one board as the page holds it, `{board, lost, closed, unavailable}`, held while a tab or entry is mounted:
       * read once (with the owner's zone, which the read stores), then followed as a topic of core's page stream, since a
       * browser holds 6 connections per host and DSH's calls queue behind streams (the user, 2026-11-21); else own SSE.
       */
      function createFeed(ctx) {
        let state = FEED_START
        const listeners = new Set()
        let leave
        // Other topics can restore transport health before the board catches up. Only an accepted
        // board ends this gap; the first such frame is a baseline, even for batched notifications.
        let recovering = false
        const set = (next) => {
          if (next.lost) recovering = true
          state = { ...state, ...next }
          listeners.forEach((listener) => listener())
        }
        // `false` refuses the frame on the page connection, so its health does not clear the tab's notice.
        const take = (board) => {
          if (!isBoard(board)) return false
          const recovered = recovering
          recovering = false
          set({ ...FEED_START, board, recovered })
          return true
        }
        function ownSource(takeFrame) {
          const source = new EventSource(url(zonePath(BOARD.route.events)), { withCredentials: true })
          source.onmessage = (event) => { try { takeFrame(JSON.parse(event.data)) } catch { set({ lost: true }) } }
          source.onerror = () => set({ lost: true, closed: source.readyState === EventSource.CLOSED })
          return () => source.close()
        }
        // The frame names the manager beside the board; it wins over the board's own copy.
        const pageBoard = (frame) => (isBoard(frame?.board) && frame.managerSessionId !== undefined ? { ...frame.board, managerSessionId: frame.managerSessionId } : frame?.board)
        function open() {
          const abort = new AbortController()
          // A sink may still deliver after its unsubscribe: nothing of a left subscription may reach the next one.
          const own = (handle) => (value) => !abort.signal.aborted && handle(value)
          // Only this subscription's frame supersedes its opening read. A board left from an earlier one never
          // does (it may be another manager's, or the core gone: the read's answer, a 503 included, is shown).
          let framed = false
          const takeFrame = own((board) => {
            const taken = take(board)
            framed ||= taken
            return taken
          })
          void request(zonePath(BOARD.route.board), undefined, abort.signal).then(own(({ body }) => {
            if (framed || take(body)) return
            set({ unavailable: body?.code === BOARD.code.unavailable })
          }))
          const shared = ctx.get(BOARD.pageStream.client)
          const leaveSource = typeof shared?.subscribe === 'function'
            ? shared.subscribe(BOARD.pageStream.topic, {
              frame: (frame) => takeFrame(pageBoard(frame)),
              health: own((word) => set({ lost: word !== BOARD.health.live, closed: word === BOARD.health.closed })),
            })
            : ownSource(takeFrame)
          return () => { abort.abort(); leaveSource?.() }
        }
        return {
          get: () => state,
          subscribe(listener) {
            listeners.add(listener)
            leave ??= open()
            return () => {
              listeners.delete(listener)
              if (listeners.size > 0) return
              leave?.()
              leave = undefined
              // The snapshot goes with the last subscriber (§4): the next mount may be another conversation or manager.
              state = FEED_START
            }
          },
        }
      }
      const useFeed = (feed) => React.useSyncExternalStore(feed.subscribe, feed.get)
      return {
        statuses, list, nonblank, request, useLanguage, outcomeOf, useWrite, isOpen, openOf, isCompleted, openStatusesOf, vocabText,
        statusText, plural, reducedMotion, classes, joinText, countLabel, projectTarget, projectIconOf, ProjectIcon, projectStateOf,
        projectIconKey, projectIconLabel, seatAttrs, ProjectSeat,
        canOpenProjectSession, openProjectSessionOf, projectOpenError, projectOpenLine, button, iconButton, native, chevron, disclosure,
        Chip, QuoteGlyph, PRESENCE, usePresence, presenceClass, Collapse, Notice, Empty, Section, Fish, codePoints, overChars, sendable,
        SessionList, wakeText, runningOf, liveState, countText, tallyText, Glyph, glyphIcon, DeleteDialog, moveFocus, ANY_CONTROL, useDialogFocus, marked, attr, Root,
        FolderIcon, FolderSection, FolderRow, createFeed, useFeed,
      }
    }
    return { part }
  },
})
