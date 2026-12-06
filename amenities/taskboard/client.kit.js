/**
 * The Task board's shared kit: requests and write outcomes, the board feed every tab and header entry
 * shares, the task model's counts and words, and the primitives every screen draws with (buttons,
 * notices, chips, session lists, glyphs, the delete dialog).
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.kit.js',
  factory() {
    function part({
      React, h, ui, BOARD, en, S, HOOK,
    }) {
      const {
        Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconTrashOutlineRegular,
        Tooltip,
      } = ui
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

      /**
       * A review decision's refusal, naming its actual reason (the task's status now, a newer review, or
       * the session that runs, waits or could not be reached), from the host's answer fields.
       */
      const REVIEW_REFUSAL = Object.freeze({
        [BOARD.code.reviewStatusChanged]: (t, body) => t('reviewStatusChanged', { status: statusText(t, body.status) }),
        [BOARD.code.reviewReplaced]: (t) => t('reviewReplaced'),
        [BOARD.code.reviewSessionBusy]: (t, body) => t('reviewSessionBusy', { session: shortIdOf(body.sessionId), state: vocabText(t, BOARD.vocab.session, body.state) }),
        [BOARD.code.reviewUnavailable]: (t, body) => t('reviewUnavailable', { session: shortIdOf(body.sessionId) }),
      })
      /** A close's (Drop's, Approve's) sessions that could not be stopped or released (the owner's line names them). */
      // A close answers its sessions beside the task; a Project deletion inside its receipt.
      const failedOf = (body) => list(body?.sessions ?? body?.deleted?.sessions).filter((session) => BOARD.failedOutcomes.includes(session.outcome)).map((session) => shortIdOf(session.sessionId))
      /**
       * The outcome line of any write, from the route's answer: `copy.done` names its success copy,
       * `copy.unstopped` (a close's) the one naming sessions it could not stop.
       */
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
       * One write at a time for a screen; its outcome line stays until the next write or screen. `say`
       * shows a line that is no write's (the quote's answer), in the same place.
       */
      function useWrite(t) {
        const [busy, setBusy] = React.useState(false)
        const [outcome, setOutcome] = React.useState(undefined)
        const send = async (path, payload, copy, vars) => {
          setBusy(true)
          setOutcome(undefined)
          const result = outcomeOf(t, await request(path, payload), copy, vars)
          setBusy(false)
          setOutcome(result)
          return result
        }
        return { busy, outcome, send, say: setOutcome, clear: () => setOutcome(undefined) }
      }

      const isOpen = (task) => BOARD.open.includes(task.status)
      const openOf = (counts) => BOARD.open.reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
      const totalOf = (counts) => statuses.reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
      /** A folder whose whole subtree has tasks and all of them are closed (hidden at Home until requested). */
      const isCompleted = (project) => totalOf(project.subtree) > 0 && openOf(project.subtree) === 0
      /** The open statuses with a count in `counts`, in BOARD.open's order. */
      const openStatusesOf = (counts) => BOARD.open.filter((status) => counts?.[status] > 0)

      /** A server vocabulary value as copy; a value without copy is shown as given (`fallback` overrides). */
      const vocabText = (t, prefix, value, fallback = value) => (Object.hasOwn(en, prefix + value) ? t(prefix + value) : fallback)
      const statusText = (t, status) => vocabText(t, BOARD.vocab.status, status)
      // A DSH session id may begin with its kind ("session-…"): drop that word so the short id tells sessions apart.
      const shortIdOf = (sessionId) => BOARD.shortId.prefix + String(sessionId).replace(BOARD.shortId.kind, '').slice(0, BOARD.shortId.length)
      /** Class names joined, the empty ones left out. */
      const classes = (...names) => names.filter(Boolean).join(BOARD.classSeparator)
      const joinText = (...parts) => parts.filter(Boolean).join(BOARD.textSeparator)
      /** A label and its number as one phrase ("Needs you · 2"). */
      const countLabel = (label, n) => joinText(label, String(n))
      /** A control that opens a Project: its hook and the jump by ID (a folder row, a tile). */
      const projectTarget = (view, project) => ({ [HOOK.project]: project.id, onClick: () => view.navigate(project.id) })
      const button = (label, onClick, props) => h(Button, { ...BOARD.button, onClick, ...props }, label)
      const iconButton = (label, Icon, onClick, extra) => h(Tooltip, { ...BOARD.tooltip, label }, h(Button, { ...BOARD.button, 'aria-label': label, onClick, ...extra }, h(Icon, { size: BOARD.icon })))

      const chevron = () => h('span', { className: S.chevron, 'aria-hidden': true }, h(IconChevronDownOutlineRegular, { size: BOARD.smallIcon }))
      /** A native disclosure button: `open` is its aria-expanded; the chevron turns with it (sheet). */
      const disclosure = ({ open, label, ...props }, ...children) =>
        h(BOARD.native.button, { type: BOARD.button.type, 'aria-expanded': open, 'aria-label': label, ...props }, ...children)

      /** A task's one status chip: awaiting review is a status of its own, so there is no second tag. */
      const Chip = ({ t, status }) => h('span', { className: S.chip, [HOOK.chip]: status }, statusText(t, status))
      /** A line for the user: an error is an alert, anything else a polite status. */
      const Notice = ({ text, error = false, extra }) => h('p', { className: error ? S.error : S.notice, role: error ? 'alert' : 'status', ...extra }, text)
      const Empty = ({ t }) => h('p', { className: S.empty, [HOOK.empty]: true }, t('empty'))
      /** A titled block of a screen. */
      const Section = ({ title, extra, children }) => h('section', { className: S.section, ...extra }, h('h3', { className: S.subheading }, title), children)

      /** The smiling fish of Fishball's onboarding welcome (BOARD.fish). */
      const Fish = ({ size } = {}) => h('svg', { className: size ? undefined : S.fish, width: size, height: size, viewBox: BOARD.fish.viewBox, 'aria-hidden': true, [HOOK.fish]: true },
        h('path', { d: BOARD.fish.body, fill: BOARD.fish.fill }),
        h('path', { d: BOARD.fish.smileEye, fill: BOARD.accent.fishball }))

      const codePoints = (text) => [...text].length
      /**
       * Past the host's bound for an owner's required text, counted as the host counts it: trimmed, in
       * code points. Never HTML maxlength: it counts UTF-16 units, so an astral character counts twice and
       * a line the host accepts could not be typed or pasted whole.
       */
      const overChars = (text, maxChars) => codePoints(text.trim()) > maxChars
      /** An owner's required text the host takes: not blank and within its bound. */
      const sendable = (text, maxChars) => text.trim() !== '' && !overChars(text, maxChars)

      /** One attached (or unassigned) session: short id, its title (untrusted: plain text) and state. */
      const SessionRow = ({ t, session }) => h('li', { className: S.session, [HOOK.sessionRow]: session.sessionId },
        h('code', { className: S.shortId }, shortIdOf(session.sessionId)),
        h('span', null, session.title || t('untitledSession')),
        h('span', { className: S.badge, [HOOK.sessionState]: session.state }, vocabText(t, BOARD.vocab.session, session.state)))
      /** Sessions on the connector line. */
      const SessionList = ({ t, sessions, label }) => (sessions.length > 0
        ? h('ul', { className: S.sessions, 'aria-label': label }, sessions.map((session) => h(SessionRow, { key: session.bindingId ?? session.sessionId, t, session })))
        : null)

      /** A task's wake line; nothing for a state without copy (running, not-actionable). */
      const wakeText = (t, wake, clock) => (wake?.state === BOARD.wakeState.waiting && Number.isFinite(wake.nextAt)
        ? t('wake.next', { time: clock(wake.nextAt) })
        : vocabText(t, BOARD.vocab.wake, wake?.state, null))
      const runningText = (t, n) => (n === 1 ? t('running1') : t('runningN', { n }))
      /** The attached sessions this snapshot confirms running (idle and unknown never count). */
      const runningOf = (task) => list(task.sessions).filter((session) => session.state === BOARD.running).length

      const countText = (t, status, n) => t('statusSection', { status: statusText(t, status), n })
      const tallyText = (t, counts) => {
        const n = totalOf(counts)
        return t(n === 1 ? 'tally1' : 'tallyN', { n, open: openOf(counts) })
      }

      /** A stroked glyph of the approved mocks (`glyph`: one of BOARD's `*Glyph` records). */
      const Glyph = ({ glyph, size = glyph.size }) => h('svg', { width: size, height: size, viewBox: glyph.viewBox, fill: 'none', 'aria-hidden': true },
        glyph.paths.map((d) => h('path', { key: d, d, stroke: 'currentColor', strokeWidth: glyph.stroke, strokeLinecap: 'round', strokeLinejoin: 'round' })))
      /** A glyph as an Icon component (`{size}`), for iconButton. */
      const glyphIcon = (glyph) => ({ size }) => h(Glyph, { glyph, size })
      /** A row's icon box: a glyph at the folder icon's size (a folder or procedure row, a Home tile). */
      const FolderIcon = ({ glyph }) => h('span', { className: S.folderIcon }, h(Glyph, { glyph, size: BOARD.folderGlyph.size }))
      /** A titled list of rows (a Project's child Projects, one scope of the procedure library), `tools` beside its title. */
      const FolderSection = ({ title, tools, children }) => h('div', { className: S.folders },
        h('div', { className: S.sectionBar }, h('h3', null, title), tools), children)
      /** One row that opens what it names: its glyph, its name over `line`, then the chevron; `attrs` are its hooks and press. */
      const FolderRow = ({ glyph, name, line, attrs }) => h('li', null, h(BOARD.native.button, { type: BOARD.button.type, className: S.folder, ...attrs },
        h(FolderIcon, { glyph }),
        h('span', { className: S.grow }, h('strong', null, name), h('span', { className: S.tally }, line)),
        h('span', { className: S.ahead, 'aria-hidden': true }, h(IconChevronRightOutlineRegular, { size: BOARD.smallIcon }))))

      /**
       * A deletion's modal confirmation: its title, the facts the owner confirms (label key, value) and
       * the destructive button. Cancel and Escape change nothing.
       */
      function DeleteDialog({ t, titleId, title, facts, confirm, onConfirm, onCancel, busy, hook }) {
        const ref = React.useRef(null)
        React.useLayoutEffect(() => {
          const dialog = ref.current
          // Modal where the browser offers it (focus stays inside, the board stays put underneath).
          if (typeof dialog?.showModal === 'function') { if (!dialog.open) dialog.showModal() } else dialog?.setAttribute('open', '')
          dialog?.querySelector(marked(HOOK.action))?.focus({ preventScroll: true })
        }, [])
        return h('dialog', {
          ref, className: S.dialog, ...hook, 'aria-labelledby': titleId,
          onCancel: (event) => { event.preventDefault(); onCancel() },
        },
        h('div', { className: S.dialogHead }, h(IconTrashOutlineRegular, { size: BOARD.icon }), h('h3', { id: titleId }, title)),
        h('dl', null, facts.map(([label, value]) => h(React.Fragment, { key: label }, h('dt', null, t(label)), h('dd', null, value)))),
        h('div', { className: S.dialogActions },
          button(t('cancel'), onCancel, { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.cancel }),
          button(t(confirm.label), onConfirm, { variant: BOARD.variant.primary, className: S.danger, disabled: busy, [HOOK.action]: confirm.action })))
      }

      const marked = (hook) => '[' + hook + ']'
      const attr = (node, hook) => node?.getAttribute(hook)

      /** The board's root, wearing its mode for the page's own parts and tests. */
      const Root = ({ mode, rootRef, children }) => h('div', { ref: rootRef, className: S.root, [HOOK.root]: mode }, children)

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
       * The one board as the page holds it: `{board, lost, closed, unavailable}`, shared by every
       * mounted tab and header entry, and held only while one is mounted.
       *
       * Opening reads the board once (GET with the owner's zone: that read is what stores the zone, and it
       * draws the board before a first frame), then follows it. On the Fishball page the board is a topic
       * of core's one page stream (`BOARD.pageStream`): a browser holds at most 6 HTTP/1.1 connections per
       * host, shared by every tab, and DSH's own calls queue behind open streams, so an amenity adds a
       * topic, never a connection (the user, 2026-11-21). When that service is absent, the row's own SSE
       * route is opened instead; EventSource retries by itself and a valid frame clears `lost`.
       */
      function createFeed(ctx) {
        let state = FEED_START
        const listeners = new Set()
        let leave
        const set = (next) => { state = { ...state, ...next }; listeners.forEach((listener) => listener()) }
        // `false` refuses the frame on the page connection, so its health does not clear the tab's notice.
        const take = (board) => {
          if (!isBoard(board)) return false
          set({ board, lost: false, closed: false, unavailable: false })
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
          // What this subscription hears is dropped once it is left: a sink may still deliver after its
          // unsubscribe, and nothing of a left subscription may reach the next one.
          const own = (handle) => (value) => !abort.signal.aborted && handle(value)
          // Only a frame of this subscription supersedes its opening read: the read is then older news. A
          // board left from an earlier subscription never does (it may be another manager's, or the core
          // may have gone: the read's answer, a 503 included, is what the tab shows).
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
              // The last subscriber gone, the snapshot goes too (§4: the board is drawn only on the
              // manager's conversation, and the next mount may be another one, or the manager may change).
              state = FEED_START
            }
          },
        }
      }

      const useFeed = (feed) => React.useSyncExternalStore(feed.subscribe, feed.get)
      return {
        statuses, list, request, useLanguage, outcomeOf, useWrite, isOpen, openOf, isCompleted,
        openStatusesOf, vocabText, statusText, classes, joinText, countLabel, projectTarget, button,
        iconButton, chevron, disclosure, Chip, Notice, Empty, Section, Fish, codePoints, overChars, sendable,
        SessionList, wakeText, runningText, runningOf, countText, tallyText, Glyph, glyphIcon, DeleteDialog,
        marked, attr, Root, FolderIcon, FolderSection, FolderRow, createFeed, useFeed,
      }
    }
    return { part }
  },
})
