/**
 * PS1 Project page header and lifecycle UI: the Project session strip (icon avatar, live name, state chip,
 * Open Project session), the icon picker, inline rename, Archive confirmation, Unarchive with an
 * optional instruction, the archived banner/read-only cues, overflow Delete, legacy Start with brief and the
 * failure/retry line. A part of client.js. The server routes are authoritative; refusals show their lowercase
 * canonical code. Archive gives the Project back to its parent and is refused while it has open work.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.project.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, request, classes, sendable, overChars, button, iconButton, native, Notice, marked, pageFocused, useDialogFocus,
      ProjectIcon, projectIconKey, projectIconLabel, seatAttrs, projectStateOf, canOpenProjectSession, projectOpenLine, list,
    }) {
      const { IconArchiveOutlineRegular, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular, IconTrashOutlineRegular } = ui
      /** The three required brief fields for a legacy Project's Start with brief form. */
      const BRIEF_FIELDS = Object.freeze([
        Object.freeze({ key: 'goal', label: 'briefGoal', area: false }),
        Object.freeze({ key: 'criteria', label: 'briefCriteria', area: false }),
        Object.freeze({ key: 'background', label: 'briefBackground', area: true }),
      ])
      const EMPTY_BRIEF = Object.freeze({ goal: '', criteria: '', background: '' })
      /** The header's controls that go once their write is done: the brief form, Retry start, Archive and the unarchive form. */
      const GOING = [marked(HOOK.startBrief), marked(HOOK.unarchiveInput),
        ...[BOARD.action.retryStart, BOARD.action.archiveProject, BOARD.action.unarchiveProject].map((action) => `[${HOOK.action}="${action}"]`)].join()

      /** A failed handoff's code as shown: a plain code token only, so an error message or path in its place is never rendered. */
      const handoffCodeOf = (code) => {
        const shown = typeof code === 'string' ? code.toLowerCase() : ''
        return BOARD.handoff.code.test(shown) ? shown : BOARD.handoff.failed
      }
      /**
       * A failed Project write's line: lowercase canonical code when the server named one, else the generic retry line;
       * undefined when it was done. It holds the copy's key and values, not its text, so a shown line follows the language.
       * project/start answers 200 `ok: true` once the Project is committed even when its session could not start
       * (`handoff.ok: false`): that is a failure here, marked `startFailed`.
       */
      function projectFailure({ status, body }, staleText) {
        if (status === BOARD.http.ok && body?.ok === true) {
          return body.handoff?.ok === false ? { copy: 'startNotDone', vars: { code: handoffCodeOf(body.handoff.code) }, error: true, startFailed: true } : undefined
        }
        const code = typeof body?.code === 'string' && body.code !== '' ? body.code.toLowerCase() : undefined
        if (code === BOARD.code.unavailable) return { copy: 'unavailable', error: true }
        if (code === BOARD.code.stale) return { copy: staleText ?? 'projectChanged', error: true }
        if (code === BOARD.code.projectOpenWork) return { copy: 'archiveOpen.' + body.reason, vars: { count: body.count }, error: true }
        if (code) return { copy: 'refused', vars: { code, hint: body.hint ?? '' }, error: true }
        return { copy: 'failed', error: true }
      }

      /**
       * One Project write at a time with its failure/retry line. `send` resolves `{ ok }`, keeps the failed
       * request for Retry, and runs `req.after` on success (including a retried success) for focus/state cleanup;
       * `req.onStartFailed` runs instead when the Project was committed but its session did not start, told whether this was a
       * line's Retry (`req.retried`, kept on the outcome: ProjectLine puts the focus back on its new Retry button).
       * `projects`: the live board's. A start may succeed elsewhere (another tab, Fishball, a restart), so a start
       * failure's line goes once the Project it started is active; that Project need not be the surface's own.
       */
      function useProjectWrite(projects) {
        const [busy, setBusy] = React.useState(false)
        const [outcome, setOutcome] = React.useState(undefined)
        const alive = React.useRef(true)
        React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
        const started = outcome?.startFailed === true && projects.find((project) => project.id === outcome.projectId)?.projectSessionStatus === BOARD.projectState.active
        React.useEffect(() => { if (started) setOutcome(undefined) }, [started])
        const send = async (req) => {
          setBusy(true)
          setOutcome(undefined)
          const result = await request(req.path, req.payload)
          if (!alive.current) return { ok: false, result }
          setBusy(false)
          const failure = projectFailure(result, req.stale)
          if (failure === undefined) { setOutcome(undefined); req.after?.(); return { ok: true, result } }
          // A request may name its own retry button (`retryLabel`/`retryAction`): it stays on every retry's failure.
          setOutcome({ ...failure, projectId: req.payload.projectId, retry: () => { void send({ ...req, retried: true }) }, retried: req.retried, retryLabel: req.retryLabel, retryAction: req.retryAction })
          if (failure.startFailed) req.onStartFailed?.(req.retried === true)
          return { ok: false, result }
        }
        return { busy, outcome: started ? undefined : outcome, send, say: setOutcome, clear: () => setOutcome(undefined) }
      }

      /**
       * Whether the page's keyboard focus has no place of its own: on nothing, on the board's heading (BoardPane's fallback) or on a
       * control that is about to go (`going`, a selector). Never while the page has no focus at all (pageFocused).
       */
      const focusLost = (doc, going) => {
        const focused = doc?.activeElement
        return pageFocused(doc) && (!focused || focused === doc.body || focused.classList?.contains(S.heading) === true || Boolean(going && focused.closest?.(going)))
      }
      /** A start-failed Project's Retry start request (POST project/start with its id only); `extra` adds `after` or a retry label. */
      const projectStartRequest = (projectId, extra) => ({ path: BOARD.route.projectStart, payload: { projectId }, ...extra })
      /**
       * The Retry start button of a line raised away from the Project header (a Home tile's Start failed line): one
       * config for the line that offers it and for the request it retries, so a failed retry keeps the same button.
       */
      const RETRY_START = Object.freeze({ retryLabel: 'retryStart', retryAction: BOARD.action.retryStart })
      /** That line's retry: the Project's Retry start request wearing RETRY_START, sent through `write`. */
      const retryStartOutcome = (write, projectId) => ({ ...RETRY_START, retry: () => { void write.send(projectStartRequest(projectId, { ...RETRY_START, retried: true })) } })
      /**
       * Why a Project's session cannot be entered now, per its state (never created or started here: the design's
       * "prompt, do not start"): Starting waits; Start failed offers the Project page's own Retry start through `write`;
       * any other state (archived, legacy, unavailable) has no session to open. One rule for a Home tile and Back.
       */
      const entryRefusalOf = (project, defaultProjectId, write) => {
        const state = projectStateOf(project, defaultProjectId)
        if (state === BOARD.projectState.starting) return { copy: 'enterStarting', vars: { name: project.name } }
        if (state === BOARD.projectState.startFailed) {
          // `startError`: why its start or its first turn failed (projects.js), when the host knows.
          const why = project.startError ? { copy: 'enterStartFailedReason', vars: { name: project.name, code: project.startError } } : { copy: 'enterStartFailed', vars: { name: project.name } }
          return { ...why, error: true, ...retryStartOutcome(write, project.id) }
        }
        return { copy: 'enterUnavailable', vars: { name: project.name }, error: true }
      }
      /**
       * Says why a Project cannot be entered (`entryRefusalOf`) in `write`'s line. The line speaks of that Project in that
       * state, so once a live frame moves the Project on (Starting became Active) it goes, a retried start's own failure
       * with it; any other line `write` shows by then is left alone.
       */
      function useEntryRefusal(board, write) {
        const refused = React.useRef(null)
        React.useEffect(() => {
          const { line, id, state } = refused.current ?? {}
          const shown = write.outcome
          if (!line || !shown || (shown !== line && shown.retryAction !== RETRY_START.retryAction)) return
          if (projectStateOf(list(board.projects).find((project) => project.id === id), board.defaultProjectId) !== state) write.clear()
        }, [board.projects])
        return (project) => {
          const line = entryRefusalOf(project, board.defaultProjectId, write)
          refused.current = { line, id: project.id, state: projectStateOf(project, board.defaultProjectId) }
          write.say(line)
        }
      }

      /**
       * The Project header's (and Home tiles') failure/retry line; `outcome.retryLabel`/`retryAction` name a retry other than the failed write's own.
       * Its sentence is the outcome's `copy` with `vars`, so it follows the language. `name`: the failed Project's, where the place
       * does not tell it (Home's one line sits under the last tile and would read as that tile's; a Project page's line may be its parent's).
       */
      function ProjectLine({ t, outcome, disabled, name }) {
        const ref = React.useRef(null)
        // A pressed Retry goes with its line while it runs, and the focus with it. A further failure puts it on the new Retry,
        // unless it is anywhere else by then (the composer, say).
        React.useEffect(() => {
          if (outcome?.retried && focusLost(ref.current?.ownerDocument)) ref.current?.querySelector?.(marked(HOOK.action))?.focus?.({ preventScroll: true })
        }, [outcome])
        return outcome
          ? h('div', { ref, className: classes(S.projectLine, S.enter), [HOOK.projectLine]: true },
            h(Notice, {
              text: h(React.Fragment, null,
                name ? h('strong', { className: S.projectLineName, title: name, [HOOK.projectLineName]: true }, name) : null, name ? ' ' : null,
                t(outcome.copy, outcome.vars)),
              error: outcome.error,
            }),
            outcome.retry ? button(t(outcome.retryLabel ?? 'retry'), () => outcome.retry(), { variant: BOARD.variant.outline, disabled, [HOOK.action]: outcome.retryAction ?? BOARD.action.retryProject }) : null)
          : null
      }

      /**
       * The icon-picker state of one Project: opening/closing with focus return to its trigger, and the single
       * owner project-icon write. Callers pass the write their surface uses so a refusal shares its line and
       * Retry with other writes there.
       */
      function useProjectIconPicker(project, write) {
        const [open, setOpen] = React.useState(false)
        const pickerId = React.useId()
        const triggerRef = React.useRef(null)
        const choose = async (icon) => {
          if (write.busy) return
          await write.send({ path: BOARD.route.projectIcon, payload: { projectId: project.id, icon } })
        }
        const close = () => { setOpen(false); triggerRef.current?.focus?.({ preventScroll: true }) }
        const toggle = () => { if (open) close(); else setOpen(true) }
        return { open, pickerId, triggerRef, choose, close, toggle }
      }

      /**
       * The six built-in Project icons, under the Project page's avatar (Home tiles only enter their Project). While a
       * self-drawn icon is set it leads as the current one (not a button: only the model draws it) and no built-in
       * option is pressed; picking a built-in posts the same route, where the server clears the drawn icon and its colour.
       */
      function ProjectIconPicker({ t, project, pickerId, busy, onChoose }) {
        const iconId = projectIconKey(project)
        const drawn = iconId === BOARD.projectIcons.drawn
          ? h('span', { className: S.projectOption, 'aria-current': true, [HOOK.iconCurrent]: BOARD.projectIcons.drawn },
            h(ProjectIcon, { project, size: BOARD.projectIcons.pickerPx }), h('span', null, projectIconLabel(t, project)))
          : null
        return h('div', { id: pickerId, className: classes(S.projectPicker, S.enter), role: 'group', 'aria-label': t('projectIconPicker'), [HOOK.projectPicker]: true },
          h('span', { className: S.subheading }, t('projectIconPicker')),
          h('div', { className: S.projectOptions }, drawn, BOARD.projectIcons.ids.map((id) => native({
            key: id, className: S.projectOption, 'aria-label': t('projectIconOption', { name: t('projectIcon.' + id) }),
            'aria-pressed': iconId === id, [HOOK.iconOption]: id, [HOOK.action]: BOARD.action.selectIcon, disabled: busy,
            onClick: () => { onChoose(id) },
          }, h(ProjectIcon, { icon: id, size: BOARD.projectIcons.pickerPx }), h('span', null, t('projectIcon.' + id))))))
      }

      /** Archive confirmation: Cancel and primary Archive project; Escape/Cancel closes. */
      function ArchiveDialog({ t, project, onConfirm, onCancel, busy, titleId }) {
        const ref = React.useRef(null)
        useDialogFocus(ref)
        return h('dialog', {
          ref, className: classes(S.dialog, S.enter), [HOOK.archiveDialog]: project.id, 'aria-labelledby': titleId,
          onCancel: (event) => { event.preventDefault(); onCancel() },
          onKeyDown: (event) => { if (event.key === BOARD.key.escape) { event.preventDefault(); event.stopPropagation(); onCancel() } },
        },
          h('div', { className: classes(S.dialogHead, S.archiveHead) }, h(IconArchiveOutlineRegular, { size: BOARD.icon }), h('h3', { id: titleId }, t('archiveTitle', { name: project.name }))),
          h('div', { className: S.dialogActions },
            button(t('cancel'), onCancel, { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.cancel }),
            button(t('archiveProject'), onConfirm, { variant: BOARD.variant.primary, disabled: busy, [HOOK.action]: BOARD.action.confirmArchive })))
      }

      /**
       * A Project page's header: Default gets only its editable icon/name metadata (no strip, Open, Archive or
       * Delete); a non-Default Project gets the session strip, lifecycle actions, icon picker and archived banner.
       * Every write posts to the owner route by canonical projectId; live board frames repaint name/icon/state.
       * `own`: the header is the board's root on that Project's own session (docs/design/taskboard-child-persistence):
       * there is no Open of itself; in its place a non-root Project (`parent`, its parent_project_id's record) returns
       * to its direct parent's session, one level per press, never by history; `toMain` asks the page for main (the
       * session of a Default parent) and answers whether it could.
       * `supersede` is called at each choice here that an earlier pending lookup must not override (Open, Back, Archive, Delete);
       * it takes what drops the header's own lookup, for the board to call once the owner goes elsewhere.
       */
      function ProjectHeader({ t, board, project, page, deletion, rootRef, own = false, parent, toMain, supersede }) {
        const isDefault = project.id === board.defaultProjectId
        const archived = project.archived === true
        const state = projectStateOf(project, board.defaultProjectId)
        const iconLabel = projectIconLabel(t, project)
        const [menuOpen, setMenuOpen] = React.useState(false)
        const [archiveOpen, setArchiveOpen] = React.useState(false)
        const [editingName, setEditingName] = React.useState(false)
        const [nameDraft, setNameDraft] = React.useState('')
        const [briefOpen, setBriefOpen] = React.useState(false)
        const [brief, setBrief] = React.useState(EMPTY_BRIEF)
        const [instruction, setInstruction] = React.useState('')
        const [opening, setOpening] = React.useState(false)
        const write = useProjectWrite(board.projects)
        const iconPicker = useProjectIconPicker(project, write)
        const pickerOpen = iconPicker.open
        const titleRef = React.useRef(null)
        const menuRef = React.useRef(null)
        const nameInputRef = React.useRef(null)
        const briefFirstRef = React.useRef(null)
        const pendingFocus = React.useRef(false)
        const hadPreview = React.useRef(false)
        const menuId = React.useId()
        const briefId = React.useId()
        const archiveTitleId = React.useId()
        const defaultId = board.defaultProjectId
        const over = overChars(nameDraft, BOARD.projectNameChars)
        const nameReady = sendable(nameDraft, BOARD.projectNameChars)
        const briefReady = BRIEF_FIELDS.every((field) => brief[field.key].trim() !== '')
        const canOpen = !own && canOpenProjectSession(project, defaultId)
        const backTo = own ? parent : undefined
        const canArchive = !archived && project.projectSessionStatus === BOARD.projectState.active
        const refuseEntry = useEntryRefusal(board, write)

        // The session lookup under way, one at a time (a ref: a quick second press or a line's Retry holds an older draw's state).
        const lookup = React.useRef(undefined)
        const endLookup = () => { lookup.current = undefined; setOpening(false) }
        // The owner left the session (DSH keeps this body mounted), this place or this choice: a slow answer must not take them
        // away from where they are now. The line of an abandoned Retry goes with it, as it does when the switch itself leaves.
        const dropLookup = () => { if (lookup.current) { endLookup(); write.clear() } }
        React.useEffect(() => () => { lookup.current = undefined }, [])
        /** A finished write takes its control away: the focus lost with it goes to the Project title, any other stays. */
        const focusTitleIfLost = () => { if (focusLost(titleRef.current?.ownerDocument, GOING)) titleRef.current?.focus?.({ preventScroll: true }) }
        // A lost focus returns to the Project title action once the editor/dialog has closed (archive/rename).
        React.useEffect(() => {
          if (editingName || archiveOpen || !pendingFocus.current) return
          pendingFocus.current = false
          focusTitleIfLost()
        }, [editingName, archiveOpen, project.archived, project.name, project.icon])
        React.useEffect(() => {
          if (!editingName) return
          nameInputRef.current?.focus?.({ preventScroll: true })
          nameInputRef.current?.select?.()
        }, [editingName])
        React.useEffect(() => {
          if (!briefOpen) return
          briefFirstRef.current?.focus?.({ preventScroll: true })
        }, [briefOpen])
        // A press outside the overflow closes it, as Escape does.
        React.useEffect(() => {
          if (!menuOpen) return undefined
          const doc = menuRef.current?.ownerDocument ?? rootRef?.current?.ownerDocument ?? document
          const close = (event) => { if (!menuRef.current?.contains(event.target)) setMenuOpen(false) }
          doc.addEventListener('pointerdown', close)
          return () => doc.removeEventListener('pointerdown', close)
        }, [menuOpen, rootRef])
        // Delete's confirmation (existing preview dialog) returns focus near its trigger when cancelled.
        React.useEffect(() => {
          const open = Boolean(deletion?.preview)
          if (hadPreview.current && !open) {
            const trigger = archived
              ? rootRef?.current?.querySelector?.(`[${HOOK.action}="${BOARD.action.deleteProject}"]`)
              : menuRef.current?.querySelector?.('button')
            trigger?.focus?.({ preventScroll: true })
          }
          hadPreview.current = open
        }, [deletion?.preview, archived, rootRef])

        const startEditName = () => { write.clear(); setNameDraft(project.name); setEditingName(true) }
        const cancelEditName = () => { pendingFocus.current = true; setEditingName(false) }
        const submitName = async (event) => {
          event?.preventDefault?.()
          if (!nameReady || write.busy) return
          await write.send({
            path: BOARD.route.projectRename, payload: { projectId: project.id, name: nameDraft },
            after: () => { pendingFocus.current = true; setEditingName(false) },
          })
        }
        /** Open `target`'s Project session (this Project, or its parent for Back); a refusal stays here as the line with its Retry. */
        const openSession = async (target, retried = false) => {
          if (lookup.current) return
          supersede(dropLookup)
          const mine = lookup.current = {}
          const current = () => lookup.current === mine
          setOpening(true)
          const line = await projectOpenLine(target, page, current)
          if (!current()) return
          endLookup()
          if (line) write.say({ ...line, retried, retry: () => { void openSession(target, true) } })
          else write.clear()
        }
        /**
         * Back to the direct parent's session. A Default parent is main; any other parent goes through the same verified
         * lookup as Open. A parent that cannot be opened keeps this session and board, with the reason in the line:
         * nothing is started, no level is skipped and main is never a fallback.
         */
        const goBack = () => {
          if (lookup.current) return
          supersede(dropLookup)
          if (backTo.id === defaultId) {
            if (toMain?.() === true) write.clear()
            else write.say({ copy: 'openProjectUnavailable', error: true, projectId: backTo.id, retry: goBack })
            return
          }
          if (!canOpenProjectSession(backTo, defaultId)) { refuseEntry(backTo); return }
          void openSession(backTo)
        }
        const retryStart = async () => {
          await write.send(projectStartRequest(project.id, { retried: true, after: focusTitleIfLost }))
        }
        const submitBrief = async (event) => {
          event?.preventDefault?.()
          if (!briefReady || write.busy) return
          const closeBrief = () => { setBriefOpen(false); setBrief(EMPTY_BRIEF) }
          const finish = () => { closeBrief(); focusTitleIfLost() }
          await write.send({
            path: BOARD.route.projectStart,
            payload: { projectId: project.id, goal: brief.goal, criteria: brief.criteria, background: brief.background },
            after: finish,
            // The brief is stored for good even though the session did not start, so the form is done; Retry re-sends it, and
            // its own failure leaves the focus to the line.
            onStartFailed: (retried) => { if (retried) closeBrief(); else finish() },
          })
        }
        const confirmArchive = async () => {
          await write.send({ path: BOARD.route.projectArchive, payload: { projectId: project.id }, after: () => { pendingFocus.current = true } })
          setArchiveOpen(false)
        }
        const submitUnarchive = async (event) => {
          event?.preventDefault?.()
          if (write.busy) return
          const trimmed = instruction.trim()
          const payload = { projectId: project.id, ...(trimmed === '' ? {} : { instruction }) }
          await write.send({
            path: BOARD.route.projectUnarchive, payload,
            after: () => { setInstruction(''); focusTitleIfLost() },
          })
        }
        const askDelete = () => { setMenuOpen(false); supersede(dropLookup); write.clear(); void deletion?.ask?.() }
        const closeMenu = () => { setMenuOpen(false); menuRef.current?.querySelector?.('button')?.focus?.({ preventScroll: true }) }
        const onKeyDown = (event) => {
          if (event.key !== BOARD.key.escape) return
          if (editingName) { event.preventDefault(); event.stopPropagation(); cancelEditName() }
          else if (briefOpen) { event.preventDefault(); event.stopPropagation(); setBriefOpen(false); rootRef?.current?.querySelector?.(`[${HOOK.action}="${BOARD.action.startWithBrief}"]`)?.focus?.({ preventScroll: true }) }
          else if (menuOpen) { event.preventDefault(); event.stopPropagation(); closeMenu() }
          else if (pickerOpen) { event.preventDefault(); event.stopPropagation(); iconPicker.close() }
        }

        const avatar = native({
          ref: iconPicker.triggerRef, className: S.projectAvatar, [HOOK.projectAvatar]: project.id, [HOOK.action]: BOARD.action.changeIcon, ...seatAttrs(project),
          'aria-label': t('changeProjectIcon', { icon: iconLabel }), 'aria-expanded': pickerOpen, 'aria-controls': iconPicker.pickerId,
          onClick: iconPicker.toggle,
        }, h(ProjectIcon, { project, size: BOARD.projectIcons.avatarPx }))
        const nameControl = editingName
          ? h('form', { className: S.projectRename, onSubmit: submitName, noValidate: true },
            h('input', {
              ref: nameInputRef, type: BOARD.native.text, className: classes(S.input, over && S.invalid), value: nameDraft,
              'aria-label': t('projectName'), 'aria-invalid': over || undefined, [HOOK.projectNameInput]: true, disabled: write.busy,
              onChange: (event) => setNameDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === BOARD.key.escape) { event.preventDefault(); event.stopPropagation(); cancelEditName() }
                else if (event.key === BOARD.key.enter) { event.preventDefault(); event.stopPropagation(); void submitName(event) }
              },
            }),
            button(t('save'), (event) => { event.preventDefault(); void submitName(event) }, { variant: BOARD.variant.primary, disabled: write.busy || !nameReady, [HOOK.action]: BOARD.action.saveProjectName }),
            button(t('cancel'), (event) => { event.preventDefault(); cancelEditName() }, { variant: BOARD.variant.outline, disabled: write.busy, [HOOK.action]: BOARD.action.cancelProjectName }))
          : native({
            ref: titleRef, className: S.projectName, [HOOK.projectName]: true, [HOOK.action]: BOARD.action.renameProject,
            'aria-label': t('renameProjectOf', { name: project.name }), title: t('renameProject'), onClick: startEditName,
          }, project.name)
        const stateChip = state ? h('span', { className: S.projectState, [HOOK.projectState]: state }, t('projectState.' + state)) : null
        // Why a start or the first turn failed (projects.js entry `startError`), beside Retry start.
        const startError = state === BOARD.projectState.startFailed && project.startError
          ? h('span', { className: S.leadFailure, [HOOK.projectStartError]: project.startError }, t('projectStartError', { code: project.startError })) : null
        const picker = pickerOpen
          ? h(ProjectIconPicker, { t, project, pickerId: iconPicker.pickerId, busy: write.busy, onChoose: (icon) => { void iconPicker.choose(icon) } })
          : null
        // Back's line and its Retry start are about the parent, which this page's own name does not tell.
        const failed = list(board.projects).find((item) => item.id === write.outcome?.projectId && item.id !== project.id)
        const line = h(ProjectLine, { t, outcome: write.outcome, disabled: write.busy || opening, name: failed?.name })
        // Back's label names its target: main for a Default parent, else the parent; the full text stays readable on hover.
        const backLabel = backTo ? t('backTo', { name: backTo.id === defaultId ? t('mainSession') : backTo.name }) : undefined

        if (isDefault) {
          // Default Project has no separate Project session: only its editable icon/name metadata is shown.
          return h('div', { className: classes(S.projectMeta, S.enter), [HOOK.projectMeta]: project.id, onKeyDown },
            avatar, h('div', { className: S.projectIdentity }, nameControl), picker, line)
        }

        const banner = archived
          ? h('section', { className: classes(S.archivedBanner, S.enter), [HOOK.archivedBanner]: true, 'aria-label': t('archivedBanner') },
            h('p', { className: S.archivedText }, t('archivedBanner')),
            h('form', { className: S.unarchiveForm, onSubmit: submitUnarchive },
              h('input', {
                type: BOARD.native.text, className: S.input, value: instruction, disabled: write.busy,
                'aria-label': t('unarchiveLabel'), placeholder: t('unarchivePlaceholder'), [HOOK.unarchiveInput]: true,
                onChange: (event) => setInstruction(event.target.value),
              }),
              button(t('unarchiveProject'), (event) => { event.preventDefault(); void submitUnarchive(event) }, { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: BOARD.action.unarchiveProject })),
            h('div', { className: S.archivedDanger },
              button(t('deleteProject'), askDelete, { variant: BOARD.variant.outline, disabled: write.busy, [HOOK.action]: BOARD.action.deleteProject })))
          : null
        const briefForm = briefOpen && state === BOARD.projectState.unavailable
          ? h('form', { id: briefId, className: classes(S.briefForm, S.enter), [HOOK.startBrief]: project.id, onSubmit: submitBrief, noValidate: true },
            BRIEF_FIELDS.map((field, index) => h('label', { key: field.key, className: S.briefField },
              h('span', null, t(field.label)),
              field.area
                ? h('textarea', {
                  className: S.briefArea, value: brief[field.key], disabled: write.busy, 'aria-label': t(field.label),
                  onChange: (event) => setBrief((current) => ({ ...current, [field.key]: event.target.value })),
                })
                : h('input', {
                  ref: index === 0 ? briefFirstRef : undefined, type: BOARD.native.text, className: S.input, value: brief[field.key], disabled: write.busy,
                  'aria-label': t(field.label),
                  onChange: (event) => setBrief((current) => ({ ...current, [field.key]: event.target.value })),
                  onKeyDown: (event) => { if (event.key === BOARD.key.enter) { event.preventDefault(); void submitBrief(event) } },
                }))),
            h('div', { className: S.projectActions },
              button(t('start'), (event) => { event.preventDefault(); void submitBrief(event) }, { variant: BOARD.variant.primary, disabled: write.busy || !briefReady, [HOOK.action]: BOARD.action.confirmStartBrief })))
          : null
        const menu = menuOpen
          ? h('div', { id: menuId, role: 'menu', className: classes(S.projectMenu, S.enter), [HOOK.projectMenu]: true, 'aria-label': t('moreProjectActions') },
            native({ role: 'menuitem', className: S.menuItem, [HOOK.action]: BOARD.action.deleteProject, onClick: askDelete },
              h(IconTrashOutlineRegular, { size: BOARD.smallIcon }), t('deleteProject')))
          : null
        const actions = [
          canOpen ? button(t('openProjectSession'), () => { void openSession(project) }, { key: 'open-session', variant: BOARD.variant.primary, className: S.sessionSlot, disabled: opening, [HOOK.action]: BOARD.action.openProjectSession }) : null,
          backTo ? button(h(React.Fragment, null, h(IconChevronLeftOutlineRegular, { size: BOARD.smallIcon }), h('span', { className: S.backLabel }, backLabel)), goBack, {
            key: 'back-session', variant: BOARD.variant.primary, className: S.sessionSlot, title: backLabel, 'aria-label': backLabel,
            // Not `disabled`: that would drop the focus of the press that started the lookup (`goBack` ignores a second one).
            'aria-disabled': opening, [HOOK.action]: BOARD.action.backSession, [HOOK.backTarget]: backTo.id,
          }) : null,
          state === BOARD.projectState.unavailable ? button(t('startWithBrief'), () => setBriefOpen((open) => !open), {
            key: 'start-brief', variant: BOARD.variant.primary, 'aria-expanded': briefOpen, 'aria-controls': briefId, [HOOK.action]: BOARD.action.startWithBrief,
          }) : null,
          state === BOARD.projectState.startFailed ? button(t('retryStart'), () => { void retryStart() }, { key: 'retry-start', variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: BOARD.action.retryStart }) : null,
          canArchive ? button(t('archiveProject'), () => { supersede(dropLookup); write.clear(); setArchiveOpen(true) }, { key: 'archive', variant: BOARD.variant.primary, disabled: write.busy || opening, [HOOK.action]: BOARD.action.archiveProject }) : null,
          !archived ? h('span', { key: 'more', className: S.projectMore, ref: menuRef },
            iconButton(t('moreProjectActions'), IconChevronDownOutlineRegular, () => setMenuOpen((open) => !open), {
              [HOOK.action]: BOARD.action.moreProject, 'aria-haspopup': 'menu', 'aria-expanded': menuOpen, 'aria-controls': menuId, disabled: write.busy,
            }), menu) : null,
        ].filter(Boolean)
        return h(React.Fragment, null,
          h('div', { className: classes(S.projectHeader, S.enter), onKeyDown },
            banner,
            h('section', { className: S.projectStrip, 'aria-label': t('projectSession'), [HOOK.projectStrip]: project.id },
              avatar, h('div', { className: S.projectIdentity }, nameControl, stateChip, startError),
              actions.length ? h('div', { className: S.projectActions }, actions) : null,
              briefForm, picker, line)),
          archiveOpen ? h(ArchiveDialog, { t, project, titleId: archiveTitleId, busy: write.busy, onConfirm: () => { void confirmArchive() }, onCancel: () => setArchiveOpen(false) }) : null)
      }

      return { ProjectHeader, ProjectLine, useProjectWrite, projectStartRequest, useEntryRefusal }
    }
    return { part }
  },
})
