/**
 * A Project page: its task cards (quote, Drop / Reopen / Approve, wake, sessions, note, procedure stage),
 * its summary counts and status sections, its child folders and Delete project's dialog.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.cards.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, statuses, list, request, outcomeOf, isOpen, openStatusesOf, statusText,
      reducedMotion, classes, projectTarget, button, iconButton, chevron, disclosure, Chip, codePoints, overChars, sendable,
      SessionList, wakeText, runningText, runningOf, countText, tallyText, Glyph, DeleteDialog, marked,
      FolderSection, FolderRow, StepBadge, LoopMark, sessionsOfStep, isStepReview, currentStepsOf,
      REVIEW_DECISION, Approve, QuoteGlyph, Collapse,
    }) {
      const {
        IconArchiveOutlineRegular, IconCheckCircleFillRegular, IconCloseCircleFillRegular,
        IconCloseOutlineRegular, IconRefreshOutlineRegular,
      } = ui
      /** A muted note; a long one (BOARD.note) is clamped behind Show more / Show less. */
      function Note({ id, text, view }) {
        if (!text) return null
        const long = codePoints(text) > BOARD.note.clampChars || text.includes(BOARD.note.lineBreak)
        const open = view.flipped(BOARD.flip.note + id)
        return h('div', { className: S.noteBox },
          h('p', { className: classes(S.note, long && !open && S.clamp), [HOOK.note]: true }, text),
          long ? disclosure({ className: S.link, open, onClick: () => view.flip(BOARD.flip.note + id) }, view.t(open ? 'showLess' : 'showMore')) : null)
      }

      /**
       * What keeps a task going, replacing the old "Waiting: session running": "2 sessions running" while
       * any runs, else the host's wake line. "Waiting for you" stays beside running work, since a
       * waiting session holds the task blocked whatever else runs; so does an unconfirmed delivery.
       */
      const BESIDE_RUNNING = Object.freeze([BOARD.wakeState.waitingForOwner])
      function WakeMeta({ t, task, clock }) {
        const running = runningOf(task)
        const wakeShown = running === 0 || BESIDE_RUNNING.includes(task.wake?.state)
        const wake = wakeShown ? wakeText(t, task.wake, clock) : null
        if (running === 0 && !wake && !task.wake?.delivery) return null
        return h('div', { className: S.meta },
          running > 0 ? h('span', { className: S.running, [HOOK.running]: running }, runningText(t, running)) : null,
          wake ? h('span', { [HOOK.wake]: task.wake.state }, wake) : null,
          task.wake?.delivery ? h('span', { [HOOK.delivery]: task.wake.delivery }, t('deliveryUnconfirmed')) : null)
      }

      /** The quote the board puts in Fishball's composer: one JSON object, the full id and the title as shown. */
      const quoteTextOf = ({ id, title }) => JSON.stringify({ id, title })
      /**
       * Whether a click on a card's plain parts quotes it: not when it landed on one of the card's own
       * controls (they act for themselves) and not when it ends a text selection.
       */
      function quotesOnClick(event) {
        if (event.target?.closest?.(BOARD.interactive)) return false
        const selection = globalThis.getSelection?.()
        const selecting = selection && !selection.isCollapsed && selection.toString().trim() !== ''
        // Only a selection made in this card holds the quote back; one elsewhere (the chat) does not.
        return !(selecting && event.currentTarget?.contains?.(selection.anchorNode))
      }
      /**
       * The card's one large target: its title as a native button with the quote mark at its right
       * (Enter and Space quote too). The rest of the card forwards a plain click to it (`onClick` of
       * the card); its other controls are siblings, never inside this button.
       */
      const QuoteButton = ({ task, view }) => h(BOARD.native.button, {
        type: BOARD.button.type, className: S.quote, [HOOK.quote]: task.id, [HOOK.title]: true,
        'aria-label': view.t('quoteTask', { title: task.title }), title: view.t('quoteTask', { title: task.title }),
        onClick: (event) => view.quote(task, event),
      }, h('span', { className: S.title }, task.title), h(QuoteGlyph))
      const cardClick = (task, view) => (event) => { if (quotesOnClick(event)) view.quote(task, event) }
      /**
       * Where the "Quoted" tip shows, in the board's scrolled content (its root, the containing block): just
       * above a pointer's click, else above the activated control (a key press has no pointer).
       */
      function tipAt(root, event) {
        const pointer = event?.detail > 0
        const control = event?.currentTarget ?? root?.ownerDocument.activeElement
        if (!root) return { x: 0, y: 0 }
        const box = root.getBoundingClientRect()
        const rect = pointer ? null : control?.getBoundingClientRect?.()
        const x = pointer ? event.clientX : rect ? rect.left + rect.width / 2 : box.left
        const y = pointer ? event.clientY : rect ? rect.top : box.top
        return { x: x - box.left + root.scrollLeft, y: y - box.top + root.scrollTop }
      }
      /**
       * Quoting into the composer (`inputActions`, DSH's session composer face): `quote(task, event)` for a
       * task, `quoteProject(project, event)` for a Project (the directory's current level), and `tip`, the
       * brief "Quoted" tip's element while it shows (in the board's scrolled content, `rootRef`). DSH's answer
       * is authoritative: a refusal (a locked or busy composer) changes nothing and says so. Nothing is sent
       * and the board is not touched.
       */
      function useQuote({ t, write, inputActions, rootRef }) {
        // Where the tip shows (`{x, y}`) for BOARD.quoteTip.ms, then `leaving` while its exit motion plays
        // (none under reduced motion, so it simply goes).
        const [at, setAt] = React.useState(undefined)
        // A tip that would rise above the board (a quote from the directory bar at its top) shows below
        // the pointer instead, so it is never clipped out of sight.
        React.useLayoutEffect(() => {
          const root = rootRef.current
          const tip = root?.querySelector(marked(HOOK.quoteTip))
          if (at && !at.below && tip && root && tip.getBoundingClientRect().top < root.getBoundingClientRect().top) setAt({ ...at, below: true })
        }, [at])
        React.useEffect(() => {
          if (!at) return undefined
          const leave = !at.leaving && !reducedMotion()
          const timer = setTimeout(() => setAt(leave ? { ...at, leaving: true } : undefined), at.leaving ? BOARD.motion.exit.ms : BOARD.quoteTip.ms)
          return () => clearTimeout(timer)
        }, [at])
        /** One quote of `{ id, title }`; `kind` is the chip's label, if any. */
        const insert = (subject, kind, event) => {
          const text = quoteTextOf(subject)
          let accepted = false
          try { accepted = inputActions?.insertQuote?.(text, { ...kind, title: subject.title, detail: subject.id, body: text }) === true } catch { accepted = false }
          // A quote that went in says so beside the pointer, briefly (the owner, 2026-12-05: the outcome
          // line was easy to miss); a refusal stays an outcome line.
          if (accepted) { write.clear(); setAt(tipAt(rootRef.current, event)) } else write.say({ text: t('quoteRefused'), error: true })
        }
        const quote = (task, event) => insert(task, { label: t('quoteLabel') }, event)
        // A Project's quote carries no label: its p_… id tells Fishball what it is (the owner, 2026-12-06: no new copy).
        const quoteProject = (project, event) => insert({ id: project.id, title: project.name }, {}, event)
        // Keyed by its place, so a new quote's tip enters afresh.
        const tip = at ? h('div', {
          key: at.x + BOARD.classSeparator + at.y, className: classes(S.quoteTip, at.below && S.tipBelow, at.leaving ? S.exit : S.enter), role: 'status', [HOOK.quoteTip]: true, style: { left: at.x, top: at.y },
        }, t('quotedTip')) : null
        return { quote, quoteProject, tip }
      }

      /**
       * Reopen's glyph, the approved "Reverse loop" (amenities/taskboard/docs/proposals/reopen-icon/, B,
       * the user's choice of 2026-11-30): DSH's own regular Refresh artwork mirrored, so it turns back
       * (counter-clockwise) and no longer shares Drop's tray silhouette. Mirroring the DSH icon rather than
       * copying its path keeps its size and 1-unit stroke DSH's.
       */
      const ReopenGlyph = ({ size }) => h('span', { className: S.mirror, 'aria-hidden': true }, h(IconRefreshOutlineRegular, { size }))
      const isPending = (view, task, kind) => view.pending?.taskId === task.id && view.pending.kind === kind.name
      const OWNER_CONTROLS = Object.freeze({
        [BOARD.owner.drop.name]: Object.freeze({ label: 'dropTask', Icon: IconArchiveOutlineRegular, action: BOARD.action.drop }),
        [BOARD.owner.reopen.name]: Object.freeze({ label: 'reopenTask', Icon: ReopenGlyph, action: BOARD.action.reopen }),
        cancel: Object.freeze({ label: 'cancel', Icon: IconCloseOutlineRegular, action: BOARD.action.cancel }),
      })

      /**
       * The owner's action on a card (Drop on an open task, Reopen on a closed one): a quiet icon button
       * that, once pressed, becomes Cancel in the very same slot (the user's rule: the way back sits
       * where the control was). The confirmation it opens takes the focus; Cancel stays under the pointer.
       */
      function OwnerSlot({ task, kind, view }) {
        const pending = isPending(view, task, kind)
        const { label, Icon, action } = pending ? OWNER_CONTROLS.cancel : OWNER_CONTROLS[kind.name]
        return h('span', { className: S.slot }, iconButton(view.t(label), Icon, () => view.setPending(pending ? undefined : { taskId: task.id, kind: kind.name }), { [HOOK.action]: action, disabled: view.busy }))
      }

      /** Escape closes an open confirmation, as its Cancel does. */
      const closeOnEscape = (view) => (event) => { if (event.key === BOARD.key.escape) { event.preventDefault(); view.setPending(undefined) } }
      /** Drop's short confirmation under the card's facts. */
      function DropConfirm({ task, view }) {
        const ref = React.useRef(null)
        React.useLayoutEffect(() => { ref.current?.querySelector(marked(HOOK.action))?.focus({ preventScroll: true }) }, [])
        return h('div', { ref, className: classes(S.confirm, S.enter), [HOOK.confirm]: BOARD.owner.drop.name, onKeyDown: closeOnEscape(view) },
          h('span', { className: S.note }, view.t('dropConfirm')),
          button(view.t('confirmDrop'), () => view.act(BOARD.owner.drop, task), { variant: BOARD.variant.primary, disabled: view.busy, [HOOK.action]: BOARD.action.confirmDrop }))
      }

      /**
       * Reopen's one line for Fishball, required (the user, 2026-11-30; the host refuses a blank one):
       * Reopen stays disabled until it holds text within the host's bound; a line past it is marked
       * invalid, as the procedure editor marks a refused field. Enter confirms, Escape closes it as Cancel does.
       */
      function ReopenConfirm({ task, view }) {
        const [text, setText] = React.useState('')
        const ready = sendable(text, BOARD.instructionChars)
        const over = overChars(text, BOARD.instructionChars)
        const confirm = () => { if (ready) view.act(BOARD.owner.reopen, task, { instruction: text }) }
        // The field takes both keys itself: Enter confirms, Escape cancels (as Drop's confirmation does).
        const onKeyDown = (event) => { if (event.key === BOARD.key.enter) { event.preventDefault(); confirm() } else closeOnEscape(view)(event) }
        return h('div', { className: classes(S.confirm, S.enter), [HOOK.confirm]: BOARD.owner.reopen.name },
          h('input', {
            type: BOARD.native.text, className: classes(S.input, over && S.invalid), 'aria-invalid': over || undefined, [HOOK.reopenInput]: true, value: text, autoFocus: true,
            placeholder: view.t('reopenPlaceholder'), 'aria-label': view.t('reopenPlaceholder'), disabled: view.busy,
            onChange: (event) => setText(event.target.value), onKeyDown,
          }),
          button(view.t('confirmReopen'), confirm, { variant: BOARD.variant.primary, disabled: view.busy || !ready, [HOOK.action]: BOARD.action.confirmReopen }))
      }

      /** The owner's controls of an open card: Approve immediately left of Drop on a task awaiting review; else Drop alone. */
      const OwnerActions = ({ task, kind, view }) => (task.status === BOARD.awaitingReview
        ? h('span', { className: S.owners }, h(Approve, { view, decision: REVIEW_DECISION.task(view, task) }), h(OwnerSlot, { task, kind, view }))
        : h(OwnerSlot, { task, kind, view }))

      /**
       * Shared card facts, kept as siblings for the full card and the expanded condensed row. A
       * procedure step's sessions are listed under their step (CardProcedure), so only the others here.
       */
      const taskFacts = (task, view, sessions) => {
        const { t } = view
        return [h(SessionList, { t, sessions: sessions.filter((session) => !session.stepId), label: t('sessionsOf', { title: task.title }) }), h(Note, { id: task.id, text: task.note, view })]
      }

      /** A step's sessions, or "No session". */
      const StepSessions = ({ t, sessions, step }) => (sessions.length > 0
        ? h(SessionList, { t, sessions, label: t('sessionsOf', { title: step.name }) })
        : h('ul', { className: S.sessions }, h('li', { className: classes(S.session, S.noSession) }, t('noSession'))))

      /**
       * A procedure task's card: the procedure's name with the way to its flow, then its current stage
       * only, one row per step with its state, its sessions and, while it awaits the owner, Approve. No
       * counter, bar or percentage (the approved design).
       */
      function CardProcedure({ task, view }) {
        const { t } = view
        const { procedure } = task
        const steps = currentStepsOf(task)
        return h('div', { className: S.cardProc, [HOOK.procedure]: task.id },
          h('div', { className: S.procHead }, h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.smallIcon }), h('span', { className: S.grow }, procedure.name),
            h(BOARD.native.button, { type: BOARD.button.type, className: S.link, [HOOK.action]: BOARD.action.taskProcedure, onClick: () => view.openFlow(task.id) }, t('procedure'))),
          steps.length > 0 ? h('ul', { className: S.cardSteps }, steps.map((step) => h('li', { key: step.id, className: S.cardStep, [HOOK.step]: step.id, [HOOK.stepState]: step.state },
            h('div', { className: S.cardStepHead },
              h('span', { className: S.stepName }, step.name), step.review ? h(LoopMark, { t }) : null, h(StepBadge, { t, state: step.state }),
              isStepReview(step) ? h(Approve, { view, decision: REVIEW_DECISION.step(view, task, step) }) : null),
            h(StepSessions, { t, sessions: sessionsOfStep(task, step), step })))) : null)
      }

      /** A task as the view draws it: a full card while open, condensed to one line once closed. */
      const TaskNode = ({ task, view }) => h(isOpen(task) ? FullRow : CondensedRow, { task, view })

      /**
       * A full card: title (quoting it), status and the owner's Drop (with Approve while it awaits
       * review); what keeps it going (running sessions or the wake); its sessions; its note.
       */
      function FullRow({ task, view }) {
        const { t } = view
        return h('li', { [HOOK.task]: task.id, [HOOK.status]: task.status },
          h('div', { className: S.card, onClick: cardClick(task, view) },
            h('div', { className: S.head }, h(QuoteButton, { task, view })),
            h('div', { className: S.meta }, h(Chip, { t, status: task.status }), h(OwnerActions, { task, kind: BOARD.owner.drop, view })),
            isPending(view, task, BOARD.owner.drop) ? h(DropConfirm, { task, view }) : null,
            h(WakeMeta, { t, task, clock: view.clock }),
            task.procedure ? h(CardProcedure, { task, view }) : null,
            ...taskFacts(task, view, list(task.sessions))))
      }

      /**
       * A closed task condensed to one line: a mark, the title (quoting it), the status, its details
       * disclosure and Reopen; done glows green, dropped is grey. Its note hides behind the disclosure.
       */
      function CondensedRow({ task, view }) {
        const { t } = view
        const sessions = list(task.sessions)
        const hasDetails = Boolean(task.note) || sessions.length > 0
        const open = view.flipped(BOARD.flip.details + task.id)
        const Mark = task.status === BOARD.done ? IconCheckCircleFillRegular : IconCloseCircleFillRegular
        return h('li', { className: S.condensed, [HOOK.task]: task.id, [HOOK.status]: task.status, [HOOK.condensed]: true },
          h('div', { className: S.line, onClick: cardClick(task, view) },
            h('span', { className: S.mark, 'aria-hidden': true }, h(Mark, { size: BOARD.smallIcon })),
            h(QuoteButton, { task, view }),
            h(Chip, { t, status: task.status }),
            hasDetails ? disclosure({ className: S.toggle, open, label: t('showDetails'), onClick: () => view.flip(BOARD.flip.details + task.id) }, chevron()) : null,
            h(OwnerSlot, { task, kind: BOARD.owner.reopen, view })),
          isPending(view, task, BOARD.owner.reopen) ? h('div', { className: S.details }, h(ReopenConfirm, { task, view })) : null,
          hasDetails ? h(Collapse, { open, attrs: { className: S.details, [HOOK.details]: true } }, ...taskFacts(task, view, sessions)) : null)
      }

      const sectionControls = (view, status) => ({
        open: view.sectionOpen(status), 'aria-controls': view.sectionId(status), onClick: () => view.toggleSection(status),
      })

      /**
       * A Project's sticky summary (this Project with its descendants): its label and total, then one stacked
       * bar of its open tasks per status (the owner, 2026-12-06: Project pages keep the v3 bar; Home has none)
       * and the counts legend. A segment's share is its count (flex-grow: no percentage). A segment or count
       * controls a status section only when this Project has direct tasks in that status; a descendants-only
       * one is plain data.
       */
      function Summary({ view, counts, direct }) {
        const { t } = view
        const shown = openStatusesOf(counts)
        const piece = (status, props, ...children) => {
          const label = countText(t, status, counts[status])
          return direct.some((task) => task.status === status)
            ? disclosure({ ...sectionControls(view, status), key: status, label, ...props }, ...children)
            : h('span', { key: status, title: label, 'aria-label': label, role: 'img', ...props }, ...children)
        }
        return h('div', { className: S.summary, [HOOK.summary]: true },
          h('div', { className: S.scope }, h('strong', null, t('projectScope')), h('small', null, tallyText(t, counts))),
          shown.length > 0 ? h('div', { className: S.stack, role: 'group', 'aria-label': t('openByStatus'), [HOOK.bar]: true },
            shown.map((status) => piece(status, { className: S.segment, [HOOK.segment]: status, [HOOK.segmentCount]: counts[status], style: { flexGrow: counts[status] } }))) : null,
          shown.length > 0 ? h('div', { className: S.counts }, shown.map((status) => piece(status, { className: S.count, [HOOK.count]: status }, h('strong', null, counts[status]), statusText(t, status)))) : null)
      }

      /** The direct tasks' sections in status order; each heading counts direct tasks only. */
      function StatusSections({ view, tasks }) {
        return statuses.map((status) => [status, tasks.filter((task) => task.status === status)]).filter(([, rows]) => rows.length > 0).map(([status, rows]) => {
          const label = countText(view.t, status, rows.length)
          const controls = sectionControls(view, status)
          return h('section', { key: status, className: S.group, [HOOK.section]: status, 'aria-label': label },
            h('h3', null, disclosure({ ...controls, className: S.groupToggle, [HOOK.sectionToggle]: status }, chevron(), label)),
            h(Collapse, { open: controls.open, attrs: { id: view.sectionId(status) } },
              h('ul', { className: S.list }, rows.map((task) => h(TaskNode, { key: task.id, task, view })))))
        })
      }

      /** A Project page's child Projects as rows, each with its subtree's counts (Home shows tiles instead). */
      function FolderRows({ view, children }) {
        const { t } = view
        if (children.length === 0) return null
        return h(FolderSection, { title: t('projects') }, h('ul', { className: S.list }, children.map((project) => h(FolderRow, {
          key: project.id, glyph: BOARD.folderGlyph, name: project.name, line: tallyText(t, project.subtree),
          attrs: { 'aria-label': project.name + BOARD.listSeparator + tallyText(t, project.subtree), ...projectTarget(view, project) },
        }))))
      }

      /**
       * Delete project's confirmation with the server preview's facts (the same the manager tool
       * shows): Projects removed, tasks dropped, sessions stopped and released, procedures removed (only
       * when there are any), and where the tasks go.
       */
      const ProjectDeleteDialog = ({ view, deletion: { preview, titleId, confirm, cancel } }) => h(DeleteDialog, {
        t: view.t, titleId, title: view.t('deleteTitle', { path: preview.project_path }), busy: view.busy,
        facts: [['projectsToDelete', preview.projects], ['tasksToDrop', preview.tasks], ['sessionsToStop', preview.sessions],
          ...(preview.procedures > 0 ? [['proceduresToDelete', preview.procedures]] : []), ['taskDestination', preview.destination.project_path]],
        confirm: { label: 'deleteProject', action: BOARD.action.confirmDelete }, onConfirm: confirm, onCancel: cancel,
        hook: { [HOOK.deleteDialog]: preview.id },
      })

      /**
       * Delete project at the board's current place (`places`, usePlaces): `ask` reads the server's preview,
       * whose dialog (`preview`, while open) confirms with the preview's token. An answer asked for at one
       * place is dropped once the owner has moved on (even back to it), so a slow preview never opens, or
       * confirms, at another folder. A deletion moves the view itself and keeps its outcome line; the
       * owner's own navigation clears it.
       */
      function useProjectDelete({ t, write, forest, places, titleId }) {
        const [preview, setPreview] = React.useState(undefined)
        const ask = async () => {
          const asked = places.moves.current
          const { status, body } = await request(BOARD.route.projectDelete, { id: places.here })
          if (places.moves.current !== asked) return
          if (status === BOARD.http.ok && body?.ok === true) { write.clear(); setPreview(body.preview) } else write.say(outcomeOf(t, { status, body }, BOARD.owner.deleteProject, {}))
        }
        const confirm = async () => {
          const shown = preview
          const { done } = await write.send(BOARD.route.projectDelete, { id: shown.id, confirm_token: shown.confirm_token }, BOARD.owner.deleteProject, { title: places.path.at(-1)?.name })
          setPreview(undefined)
          if (done) places.visit({ at: forest.byId.get(shown.id)?.parent_project_id ?? BOARD.home, back: true, keepOutcome: true })
        }
        return { preview, titleId, ask, confirm, cancel: () => setPreview(undefined) }
      }
      return { useQuote, Summary, StatusSections, FolderRows, ProjectDeleteDialog, useProjectDelete }
    }
    return { part }
  },
})
