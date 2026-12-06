/**
 * A Project page and the owner's review decisions: its task cards (quote, Drop / Reopen / Approve, wake,
 * sessions, note, procedure stage), its summary counts, status sections, child folders and Delete
 * project's dialog; the one source of every Approve, Home's Needs you and the chat review row.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.cards.js',
  factory() {
    function part({
      React, h, BOARD, S, HOOK, list, useLanguage, useWrite, vocabText, statusText, button, Notice, sendable,
      SessionList, stepReviewsOf, ui, statuses, request, outcomeOf, isOpen, openStatusesOf, classes,
      projectTarget, iconButton, chevron, disclosure, Chip, codePoints, overChars, wakeText, runningText,
      runningOf, countText, tallyText, Glyph, DeleteDialog, marked, FolderSection, FolderRow, StepBadge,
      LoopMark, sessionsOfStep, isStepReview, currentStepsOf,
    }) {
      const {
        IconArchiveOutlineRegular, IconCheckCircleFillRegular, IconCloseCircleFillRegular,
        IconCloseOutlineRegular, IconRefreshOutlineRegular,
      } = ui
      /**
       * The owner's review decisions on a task, the one source of every Approve the board offers (a card,
       * its procedure's current steps, Home's Needs you and its filter), so no place decides another review
       * or names it otherwise: `key` tells sibling decisions of one task apart, `title` names the button,
       * `action` is its hook and `approve` decides it.
       */
      const REVIEW_DECISION = Object.freeze({
        task: (view, task) => Object.freeze({ key: task.status, title: task.title, action: BOARD.action.approve, approve: () => view.approve(task) }),
        // One step's review: the same route as the task's own, by the step's review ID.
        step: (view, task, step) => Object.freeze({ key: step.id, title: step.name, action: BOARD.action.approveStep, approve: () => view.approveStep(task, step) }),
      })
      /**
       * Approve (the approved design, docs/proposals/taskboard-approve/): a labeled native button,
       * outside the title's quote button, so the card's click guard (BOARD.interactive) never quotes on
       * it and the composer draft is untouched. One click, no confirmation, no note.
       */
      const Approve = ({ view, decision }) => button(view.t('approve'), decision.approve, {
        variant: BOARD.variant.outline, className: S.approve, 'aria-label': view.t('approveTask', { title: decision.title }),
        disabled: view.busy, [HOOK.action]: decision.action,
      })

      /** A block that asks the owner a question still unanswered (its userFeedback hook not resolved). */
      const isAsking = (task) => task.status === BOARD.blocked && task.block?.hook?.kind === BOARD.feedbackHook && task.block.unlockedAt == null
      /**
       * What only the owner can move on a task (Home's Needs you), one entry per decision or wait: its
       * review and each step review (with Approve), a session waiting for the owner, a question.
       */
      function needsOf(view, task) {
        const { t } = view
        const decided = (state, decision) => ({ key: decision.key, state, action: h(Approve, { view, decision }) })
        return [
          ...(task.status === BOARD.awaitingReview ? [decided(statusText(t, task.status), REVIEW_DECISION.task(view, task))] : []),
          ...stepReviewsOf(task).map((step) => decided(t('stepReviewOf', { step: step.name }), REVIEW_DECISION.step(view, task, step))),
          ...(task.wake?.state === BOARD.wakeState.waitingForOwner ? [{ key: task.wake.state, state: vocabText(t, BOARD.vocab.wake, task.wake.state) }] : []),
          ...(isAsking(task) ? [{ key: BOARD.feedbackHook, state: t('question') }] : []),
        ]
      }

      const taskDecision = ({ id, version }, fields) => ({ taskId: id, expectedVersion: version, ...fields })

      function makeReviewRow(ctx, t) {
        return function TaskReview({ row, stale, expanded, refresh }) {
          useLanguage(ctx)
          const write = useWrite(t)
          const [editing, setEditing] = React.useState(false)
          const [feedback, setFeedback] = React.useState('')
          const decided = React.useRef(false)
          const pressing = React.useRef(false)
          const review = row.review
          if (!review?.id || !expanded) return null
          const blocked = stale || decided.current || write.busy
          const submit = async (kind, fields) => {
            if (blocked || pressing.current) return
            pressing.current = true
            try {
              // Send back decides by the review ID alone; Approve also names the task version it saw.
              const payload = kind === BOARD.owner.sendBack
                ? { taskId: row.taskId, reviewId: review.id, ...fields }
                : taskDecision({ id: row.taskId, version: row.version }, { reviewId: review.id, ...fields })
              const result = await write.send(BOARD.route[kind.route], payload, kind, { title: row.title })
              if (result.done) decided.current = true
              else if (result.stale) refresh?.()
            } finally { pressing.current = false }
          }
          const fact = (label, text) => h('p', { className: S.reviewFact }, h('strong', null, t(label)), h('br'), text)
          const cancel = () => { setEditing(false); setFeedback(''); write.clear() }
          const canSend = sendable(feedback, BOARD.feedbackChars)
          return h('div', { className: S.reviewBody, 'data-fishball-task-review': review.id },
            fact('whatToReview', review.whatToReview),
            fact('howToVerify', review.howToVerify),
            // The current roster, refreshed in place on attach, detach and state changes (same row, same draft).
            h(SessionList, { t, sessions: list(row.sessions), label: t('sessionsOf', { title: row.title }) }),
            editing && h('textarea', {
              className: S.input, autoFocus: true, value: feedback, disabled: blocked, 'aria-label': t('reviewFeedback'),
              placeholder: t('reviewFeedback'), onChange: (event) => setFeedback(event.target.value),
              onKeyDown: (event) => { if (event.key === BOARD.key.escape && !blocked) { event.preventDefault(); cancel() } },
            }),
            h('div', { className: S.reviewActions }, editing ? [
              button(t('cancel'), cancel, { key: BOARD.action.cancel, disabled: blocked }),
              button(t('sendBack'), () => { if (canSend) void submit(BOARD.owner.sendBack, { feedback }) }, {
                key: BOARD.action.confirmSendBack, [HOOK.action]: BOARD.action.confirmSendBack, variant: BOARD.variant.primary, disabled: blocked || !canSend,
              }),
            ] : [
              button(t('sendBack'), () => { setEditing(true); write.clear() }, { key: BOARD.action.sendBack, [HOOK.action]: BOARD.action.sendBack, disabled: blocked }),
              button(t('approve'), () => void submit(BOARD.owner.approve), {
                key: BOARD.action.approve, [HOOK.action]: BOARD.action.approve, variant: BOARD.variant.primary, disabled: blocked,
              }),
            ]),
            !write.outcome?.done && write.outcome?.error && h(Notice, { text: write.outcome.text, error: true }))
        }
      }

      /** The quote mark at a card's top right: what activating the card does. */
      const QuoteGlyph = () => h('span', { className: S.quoteMark, 'aria-hidden': true },
        h('svg', { width: BOARD.smallIcon, height: BOARD.smallIcon, viewBox: BOARD.quoteGlyph.viewBox, fill: 'none' },
          h('path', { d: BOARD.quoteGlyph.path, stroke: 'currentColor', strokeWidth: BOARD.quoteGlyph.stroke, strokeLinejoin: 'round' })))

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

      /** The quote a card puts in Fishball's composer: one JSON object, the full id and the title as shown. */
      const quoteTextOf = (task) => JSON.stringify({ id: task.id, title: task.title })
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
       * Quoting a task into the composer (`inputActions`, DSH's session composer face): `quote(task, event)`,
       * and `tip`, the brief "Quoted" tip's element while it shows (in the board's scrolled content,
       * `rootRef`). DSH's answer is authoritative: a refusal (a locked or busy composer) changes nothing
       * and says so. Nothing is sent and the task is not touched.
       */
      function useQuote({ t, write, inputActions, rootRef }) {
        // Where the tip shows (`{x, y}`), until BOARD.quoteTip.ms pass.
        const [at, setAt] = React.useState(undefined)
        React.useEffect(() => {
          if (!at) return undefined
          const timer = setTimeout(() => setAt(undefined), BOARD.quoteTip.ms)
          return () => clearTimeout(timer)
        }, [at])
        const quote = (task, event) => {
          const text = quoteTextOf(task)
          let accepted = false
          try { accepted = inputActions?.insertQuote?.(text, { label: t('quoteLabel'), title: task.title, detail: task.id, body: text }) === true } catch { accepted = false }
          // A quote that went in says so beside the pointer, briefly (the owner, 2026-12-05: the outcome
          // line was easy to miss); a refusal stays an outcome line.
          if (accepted) { write.clear(); setAt(tipAt(rootRef.current, event)) } else write.say({ text: t('quoteRefused'), error: true })
        }
        const tip = at ? h('div', { className: S.quoteTip, role: 'status', [HOOK.quoteTip]: true, style: { left: at.x, top: at.y } }, t('quotedTip')) : null
        return { quote, tip }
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
        return h('div', { ref, className: S.confirm, [HOOK.confirm]: BOARD.owner.drop.name, onKeyDown: closeOnEscape(view) },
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
        return h('div', { className: S.confirm, [HOOK.confirm]: BOARD.owner.reopen.name },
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
          hasDetails && open ? h('div', { className: S.details, [HOOK.details]: true }, ...taskFacts(task, view, sessions)) : null)
      }

      const sectionControls = (view, status) => ({
        open: view.sectionOpen(status), 'aria-controls': view.sectionId(status), onClick: () => view.toggleSection(status),
      })

      /**
       * A Project's sticky summary (this Project with its descendants): its label and total, then its open
       * counts per status, with no bar (the owner removed every bar). A count controls a status section
       * only when this Project has direct tasks in that status; a descendants-only count is plain data.
       */
      function Summary({ view, counts, direct }) {
        const { t } = view
        const shown = openStatusesOf(counts)
        const count = (status) => {
          const label = countText(t, status, counts[status])
          const props = { key: status, className: S.count, [HOOK.count]: status }
          const body = [h('strong', { key: status }, counts[status]), statusText(t, status)]
          return direct.some((task) => task.status === status)
            ? disclosure({ ...sectionControls(view, status), label, ...props }, ...body)
            : h('span', { title: label, 'aria-label': label, role: 'img', ...props }, ...body)
        }
        return h('div', { className: S.summary, [HOOK.summary]: true },
          h('div', { className: S.scope }, h('strong', null, t('projectScope')), h('small', null, tallyText(t, counts))),
          shown.length > 0 ? h('div', { className: S.counts }, shown.map(count)) : null)
      }

      /** The direct tasks' sections in status order; each heading counts direct tasks only. */
      function StatusSections({ view, tasks }) {
        return statuses.map((status) => [status, tasks.filter((task) => task.status === status)]).filter(([, rows]) => rows.length > 0).map(([status, rows]) => {
          const label = countText(view.t, status, rows.length)
          const controls = sectionControls(view, status)
          return h('section', { key: status, className: S.group, [HOOK.section]: status, 'aria-label': label },
            h('h3', null, disclosure({ ...controls, className: S.groupToggle, [HOOK.sectionToggle]: status }, chevron(), label)),
            h('div', { id: view.sectionId(status), hidden: !controls.open }, controls.open
              ? h('ul', { className: S.list }, rows.map((task) => h(TaskNode, { key: task.id, task, view })))
              : null))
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
      return {
        needsOf, taskDecision, makeReviewRow, useQuote, Summary, StatusSections, FolderRows,
        ProjectDeleteDialog, useProjectDelete,
      }
    }
    return { part }
  },
})
