/**
 * A Project page and the owner's review decisions: its task cards (quote, Drop / Reopen / Approve, wake,
 * sessions, note, procedure stage), summary counts, status sections, child folders and Delete project's
 * dialog; the one source of every Approve and Home's Needs you (a review's chat card is core's question deck,
 * fed by src/panels.js). A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.cards.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, statuses, list, request, outcomeOf, useLanguage, useWrite, isOpen, openStatusesOf,
      vocabText, statusText, plural, reducedMotion, classes, joinText, projectTarget, button, iconButton, native, chevron, disclosure, Chip, Notice,
      codePoints, overChars, sendable, SessionList, wakeText, runningOf, countText, tallyText, DeleteDialog, marked,
      FolderSection, FolderRow, StepBadge, LoopMark, ProcHead, sessionsOfStep, isStepReview, stageNumbers, stageLabel, currentStepsOf, stepReviewsOf, QuoteGlyph, Collapse,
      WatchCard, watchViewOf,
    }) {
      const {
        IconArchiveOutlineRegular, IconCheckCircleFillRegular, IconCloseCircleFillRegular, IconCloseOutlineRegular, IconRefreshOutlineRegular, IconEyeOutlineRegular,
      } = ui
      /** The owner's review decisions on a task, the one source of every Approve: `key` tells sibling decisions apart, `title` names the button, `action` is its hook. */
      const REVIEW_LABEL = Object.freeze({
        final: Object.freeze({ button: 'accept', aria: 'acceptTask' }), step: Object.freeze({ button: 'approve', aria: 'approveTask' }),
      })
      const REVIEW_DECISION = Object.freeze({
        // A task's own review is final and Accepted; a step's is Approved (the owner, 2026-12-06).
        task: (view, task) => Object.freeze({ key: task.status, title: task.title, label: REVIEW_LABEL.final, action: BOARD.action.approve, approve: () => view.act(BOARD.owner.approve, task, { reviewId: task.review?.id }) }),
        // One step's review: the same route as the task's own, by the step's review ID; its line names the step.
        step: (view, task, step) => Object.freeze({ key: step.id, title: view.t('stepReviewOf', { ...stageNumbers(task.procedure), step: step.name }), label: REVIEW_LABEL.step, action: BOARD.action.approveStep, approve: () => view.act(BOARD.owner.approveStep, task, { reviewId: step.review_record.id }, step.name) }),
      })
      /** Approve (docs/proposals/taskboard-approve/): one click, outside the title's quote button so the card's click guard never quotes on it. */
      const Approve = ({ view, decision }) => button(view.t(decision.label.button), decision.approve, {
        variant: BOARD.variant.outline, className: S.approve, 'aria-label': view.t(decision.label.aria, { title: decision.title }),
        disabled: view.busy, [HOOK.action]: decision.action,
      })

      /** The task's own review waits: a running procedure's awaiting_review is a step's (derived, 2026-12-06), decided on that step. */
      const awaitsOwnReview = (task) => task.status === BOARD.awaitingReview && currentStepsOf(task).length === 0
      /** A block that asks the owner a question still unanswered (its userFeedback hook not resolved). */
      const isAsking = (task) => [task, ...currentStepsOf(task)].some((unit) => unit.status === BOARD.blocked && unit.block?.hook?.kind === BOARD.feedbackHook && unit.block.unlockedAt == null)
      /** What only the owner can move on a task (Home's Needs you), one entry per decision or wait. */
      function needsOf(view, task) {
        const { t } = view
        const decided = (state, decision) => ({ key: decision.key, state, action: h(Approve, { view, decision }) })
        return [
          ...(awaitsOwnReview(task) ? [decided(statusText(t, task.status), REVIEW_DECISION.task(view, task))] : []),
          ...stepReviewsOf(task).map((step) => REVIEW_DECISION.step(view, task, step)).map((decision) => decided(decision.title, decision)),
          ...(task.wake?.state === BOARD.wakeState.waitingForOwner ? [{ key: task.wake.state, state: vocabText(t, BOARD.vocab.wake, task.wake.state) }] : []),
          ...(isAsking(task) ? [{ key: BOARD.feedbackHook, state: t('question') }] : []),
        ]
      }

      const taskDecision = ({ id, version }, fields) => ({ taskId: id, expectedVersion: version, ...fields })

      /** A muted note; a long one (BOARD.note) is clamped behind Show more / Show less. */
      function Note({ id, text, view }) {
        if (!text) return null
        const long = codePoints(text) > BOARD.note.clampChars || text.includes(BOARD.note.lineBreak)
        const open = view.flipped(BOARD.flip.note + id)
        return h('div', { className: S.noteBox },
          h('p', { className: classes(S.note, long && !open && S.clamp), [HOOK.note]: true }, text),
          long ? disclosure({ className: S.link, open, onClick: () => view.flip(BOARD.flip.note + id) }, view.t(open ? 'showLess' : 'showMore')) : null)
      }

      /** What keeps a task going: its running sessions, else the wake line; "Waiting for you" stays beside running work. */
      const BESIDE_RUNNING = Object.freeze([BOARD.wakeState.waitingForOwner])
      /** A task's or a procedure step's wake line (`text`: its wake's copy, if any). */
      const WakeLine = ({ wake, text }) => (text ? h('span', { [HOOK.wake]: wake.state }, text) : null)
      function WakeMeta({ t, task, clock }) {
        const running = runningOf(task)
        const wake = running === 0 || BESIDE_RUNNING.includes(task.wake?.state) ? wakeText(t, task, clock) : null
        const failure = task.leadFailure
        // A failed turn's code is not always known, so it comes in its own brackets.
        const code = failure?.kind === 'turn' && failure.code ? ' (' + failure.code + ')' : failure?.code ?? ''
        if (running === 0 && !wake && !failure) return null
        return h('div', { className: S.meta },
          running > 0 ? h('span', { className: S.running, [HOOK.running]: running }, plural(t, 'running', running)) : null,
          h(WakeLine, { wake: task.wake, text: wake }),
          // Nobody leads the task now (view.js leadFailure): why, and how to retry.
          failure ? h('span', { className: S.leadFailure, [HOOK.leadFailure]: failure.kind }, t('leadFailure.' + failure.kind, { code, reason: failure.reason ?? '', n: failure.count ?? '' })) : null)
      }

      /** Again until nothing goes: what one leaves behind may no longer belong (src/constants/unseen.js withoutUnseen). */
      const withoutUnseen = (text) => {
        const cleaned = text.replace(BOARD.quote.unseen, (_match, belongs) => belongs ?? '')
        return cleaned === text ? text : withoutUnseen(cleaned)
      }
      const quoteLineOf = (line) => withoutUnseen(line.replace(BOARD.quote.lineBreaks, ' '))
      /**
       * What the board quotes into Fishball's composer, as DSH shows it once sent (the message's own text, never a summary):
       * `words` (a title or name) on the first line, on the second its source, the kind in the page's language and last the
       * id. One line each whatever they hold, without what nobody sees, so neither can add a line, hide words or pose as the source: the id that ends the quote is
       * the board's own (src/prompt.js tells main so).
       */
      const quoteTextOf = (words, ...source) => [words, BOARD.quote.sourceMark + joinText(...source)].map(quoteLineOf).join('\n')
      /**
       * DSH's user-text rule for a sent quote of quoteTextOf's form: DSH draws a quote as one cut line, so after a short name
       * the start of an id would show (2026-12-24). The message keeps its text; any other quote stays DSH's.
       */
      const sentQuoteRule = Object.freeze({
        id: BOARD.quote.sent.id,
        order: BOARD.quote.sent.order,
        match(text, from) {
          const { block, mark, source: ending, id } = BOARD.quote.sent
          for (const { index: start, 0: found } of text.matchAll(block)) {
            const quoted = found.replace(/\n$/, '')
            const [words, source, ...more] = quoted.split('\n').map((line) => line.replace(mark, ''))
            if (start < from || !words || more.length > 0 || !source?.startsWith(BOARD.quote.sourceMark) || !ending.test(source)) continue
            return { id, start, end: start + quoted.length, data: { text: words + '\n' + source, words, source: source.slice(BOARD.quote.sourceMark.length) } }
          }
          return undefined
        },
      })
      /** Its chip: the words alone, with the source below them on hover, as in the composer. */
      const SentQuote = ({ node: { data } }) => h(ui.QuotePreview, { text: data.text, summary: { label: data.words, title: data.words, detail: data.source, body: '' } })
      /** Whether a click on a card's plain parts quotes it: not on one of its own controls, nor when it ends a text selection. */
      function quotesOnClick(event) {
        if (event.target?.closest?.(BOARD.interactive)) return false
        const selection = globalThis.getSelection?.()
        const selecting = selection && !selection.isCollapsed && selection.toString().trim() !== ''
        // Only a selection made in this card holds the quote back; one elsewhere (the chat) does not.
        return !(selecting && event.currentTarget?.contains?.(selection.anchorNode))
      }
      /** The card's one large target: its title as a native button with the quote mark (the rest of the card forwards a plain click to it). */
      const QuoteButton = ({ task, view }) => native({
        className: S.quote, [HOOK.quote]: task.id, [HOOK.title]: true,
        'aria-label': view.t('quoteTask', { title: task.title }), title: view.t('quoteTask', { title: task.title }),
        onClick: (event) => view.quote(task, event),
      }, h('span', { className: S.title }, task.title), h(QuoteGlyph))
      const cardClick = (task, view) => (event) => { if (quotesOnClick(event)) view.quote(task, event) }
      /** Where the "Quoted" tip shows in the board's scrolled content: above a pointer's click, else above the activated control. */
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
       * Quoting into the composer (`inputActions`): `quote(task, event)`, `quoteProject(project, event)` (the directory's
       * current level) and the brief "Quoted" `tip`; DSH's answer is authoritative, a refusal says so and touches nothing.
       */
      function useQuote({ t, write, inputActions, rootRef }) {
        // Where the tip shows (`{x, y}`) for BOARD.quoteTip.ms, then `leaving` while its exit plays (none under reduced motion).
        const [at, setAt] = React.useState(undefined)
        // A tip that would rise above the board (a quote from the directory bar at its top) shows below the pointer instead.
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
        const refuse = () => write.say(() => ({ text: t('quoteRefused'), error: true }))
        /** One quote of `text`; `chip` is what the composer shows of it: its title (the body too), detail and label if any. */
        const insert = (text, chip, event) => {
          let accepted = false
          try { accepted = inputActions?.insertQuote?.(text, { ...chip, body: chip.title }) === true } catch { accepted = false }
          // An accepted quote says so beside the pointer (the owner, 2026-12-05: the outcome line was easy to miss); a refusal stays an outcome line.
          if (accepted) { write.clear(); setAt(tipAt(rootRef.current, event)) } else refuse()
        }
        const quote = ({ id, title }, event) => {
          const label = t('quoteLabel')
          insert(quoteTextOf(title, label, id), { label, title, detail: id }, event)
        }
        // Labelled like a task's: DSH refuses to restore a draft whose quote has no label, and lost all of it on a reload.
        const quoteProject = ({ id, name }, event) => {
          const label = t('quoteProjectLabel')
          insert(quoteTextOf(name, label, id), { label, title: name, detail: id }, event)
        }
        /** A next step; `detail` names its source: a Project's name, or Memo. Without it (a Project's own page) its words alone. */
        const quoteSuggestion = ({ title, source }, detail, event) => {
          const label = t('nextSteps')
          if (detail === undefined) insert(quoteLineOf(title), { label, title }, event)
          else insert(quoteTextOf(title, label, detail, source.id), { label, title, detail }, event)
        }
        // Keyed by its place, so a new quote's tip enters afresh.
        const tip = at ? h('div', {
          key: at.x + BOARD.classSeparator + at.y, className: classes(S.quoteTip, at.below && S.tipBelow, at.leaving ? S.exit : S.enter), role: 'status', [HOOK.quoteTip]: true, style: { left: at.x, top: at.y },
        }, t('quotedTip')) : null
        return { quote, quoteProject, quoteSuggestion, refuseQuote: refuse, tip }
      }

      /** Reopen's glyph, the approved "Reverse loop" (docs/proposals/reopen-icon/, B): DSH's own Refresh artwork mirrored, keeping DSH's size and stroke. */
      const ReopenGlyph = ({ size }) => h('span', { className: S.mirror, 'aria-hidden': true }, h(IconRefreshOutlineRegular, { size }))
      const isPending = (view, task, kind) => view.pending?.taskId === task.id && view.pending.kind === kind.name
      const OWNER_CONTROLS = Object.freeze({
        [BOARD.owner.drop.name]: Object.freeze({ label: 'dropTask', Icon: IconArchiveOutlineRegular, action: BOARD.action.drop }),
        [BOARD.owner.reopen.name]: Object.freeze({ label: 'reopenTask', Icon: ReopenGlyph, action: BOARD.action.reopen }),
        cancel: Object.freeze({ label: 'cancel', Icon: IconCloseOutlineRegular, action: BOARD.action.cancel }),
      })

      /** Drop (open task) or Reopen (closed): a quiet icon button that, once pressed, becomes Cancel in the same slot (the user's rule: the way back sits there). */
      function OwnerSlot({ task, kind, view }) {
        const pending = isPending(view, task, kind)
        const { label, Icon, action } = pending ? OWNER_CONTROLS.cancel : OWNER_CONTROLS[kind.name]
        return h('span', { className: S.slot }, iconButton(view.t(label), Icon, () => view.setPending(pending ? undefined : { taskId: task.id, kind: kind.name }), { [HOOK.action]: action, disabled: view.busy }))
      }

      /** Escape closes an open confirmation, as its Cancel does. */
      const closeOnEscape = (view) => (event) => { if (event.key === BOARD.key.escape) { event.preventDefault(); view.setPending(undefined) } }
      /** Drop's short confirmation under the card's facts; its button takes the focus. */
      function DropConfirm({ task, view }) {
        return h('div', { className: classes(S.confirm, S.enter), [HOOK.confirm]: BOARD.owner.drop.name, onKeyDown: closeOnEscape(view) },
          h('span', { className: S.note }, view.t('dropConfirm')),
          button(view.t('confirmDrop'), () => view.act(BOARD.owner.drop, task), { variant: BOARD.variant.primary, disabled: view.busy, [HOOK.action]: BOARD.action.confirmDrop }))
      }

      /** Reopen's required line (the user, 2026-11-30): sendable only within the host's bound, invalid past it; Enter confirms, Escape cancels. */
      function ReopenConfirm({ task, view }) {
        const [text, setText] = React.useState('')
        const ready = sendable(text, BOARD.instructionChars)
        const over = overChars(text, BOARD.instructionChars)
        const confirm = () => { if (ready) view.act(BOARD.owner.reopen, task, { instruction: text }) }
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
      const OwnerActions = ({ task, kind, view }) => (awaitsOwnReview(task)
        ? h('span', { className: S.owners }, h(Approve, { view, decision: REVIEW_DECISION.task(view, task) }), h(OwnerSlot, { task, kind, view }))
        : h(OwnerSlot, { task, kind, view }))

      /** A watching task (its own kind, Task Board v4) and whether its legacy watch fired: fired cards sort first in Watching. */
      const isWatchingTask = (task) => task.kind === BOARD.watching
      const isFired = (task) => isWatchingTask(task) && task.status === BOARD.watching && watchViewOf(task).legacy?.state === BOARD.fired
      const chipOf = (task) => (isFired(task) ? BOARD.fired : task.status)
      /** A task's chip, and a watching task's eye badge beside it (condensed rows keep the closed status chip and the badge). */
      const StatusMarks = ({ t, task }) => h(React.Fragment, null, h(Chip, { t, status: chipOf(task) }),
        isWatchingTask(task) ? h('span', { className: classes(S.badge, S.watchBadge) }, h(IconEyeOutlineRegular, { size: BOARD.smallIcon }), t('watchBadge')) : null)
      /** Only a frame carrying the Watch read model (CONTRACT §1) uses the redesign card; a raw v1 arm keeps the old card until the host refreshes. */
      const isWatchView = (task) => isWatchingTask(task) && (task.watch?.model === BOARD.watch.models.scheduled || task.watch?.model === BOARD.watch.models.legacy)
      /** A legacy v1 frame's watch line (no read model): hook title with next/fired time, or no armed watch. */
      function WatchLine({ t, task, clock }) {
        if (!isWatchingTask(task) || task.status !== BOARD.watching) return null
        const watch = task.watch
        const text = !watch ? t('watchUnarmed')
          : isFired(task) ? t('watchFired', { time: clock(watch.firedAt), title: watch.title })
            : Number.isFinite(watch.dueAt) ? t('watchNext', { title: watch.title, time: clock(watch.dueAt) }) : watch.title
        return h('div', { className: S.meta, [HOOK.watch]: watch?.state ?? BOARD.unarmed }, h('span', null, text))
      }

      /** Shared card facts (full card, expanded condensed row); a procedure step's sessions are listed under their step. */
      const taskFacts = (task, view, sessions, { note = true } = {}) => [
        h(SessionList, { t: view.t, sessions: sessions.filter((session) => !session.stepId), title: task.title }), h(Report, { task, view }),
        ...(note ? [h(Note, { id: task.id, text: task.note, view })] : []),
      ]
      /** A task's latest published report, or undefined: the host stores only the latest and never fabricates one. */
      const reportOf = (task) => (typeof task.latestReport?.text === 'string' && task.latestReport.text.trim() !== '' ? task.latestReport : undefined)
      /**
       * The latest report as its own native button (U13): keyboard activation opens the card's current task
       * session through the page's view service, after the board has verified the binding by task id. It is a
       * native button, so the card's plain-click quote never fires (and its click stops at the entry itself).
       */
      function Report({ task, view }) {
        const report = reportOf(task)
        if (!report) return null
        return native({
          className: S.reportBox, [HOOK.report]: true, [HOOK.reportTask]: task.id,
          onClick: (event) => { event.stopPropagation(); view.openReport(task) },
        },
          h('span', { className: S.reportLabel }, view.t('reportLabel')),
          h('span', { className: S.report }, report.text))
      }

      /** A step's sessions, or "No session". */
      const StepSessions = ({ t, sessions, step }) => (sessions.length > 0
        ? h(SessionList, { t, sessions, title: step.name })
        : h('ul', { className: S.sessions }, h('li', { className: classes(S.session, S.noSession) }, t('noSession'))))

      /** A procedure task's card: the procedure, its stage and the way to its flow, then its current stage's steps (status, wake, sessions, Approve); no bar. */
      function CardProcedure({ task, view, view: { t } }) {
        const steps = currentStepsOf(task)
        return h('div', { className: S.cardProc, [HOOK.procedure]: task.id },
          h(ProcHead, {
            procedure: task.procedure,
            after: h(React.Fragment, null, stageLabel(t, task),
              native({ className: S.link, [HOOK.action]: BOARD.action.taskProcedure, onClick: () => view.openFlow(task.id) }, t('procedure'))),
          }),
          steps.length > 0 ? h('ul', { className: S.cardSteps }, steps.map((step) => h('li', { key: step.id, className: S.cardStep, [HOOK.step]: step.id, [HOOK.stepState]: step.status },
            h('div', { className: S.cardStepHead },
              h('span', { className: S.stepName }, step.name), step.review ? h(LoopMark, { t }) : null, h(StepBadge, { t, state: step.status }),
              // Each step keeps its own wake line even when the task has a single follow-up.
              step.wake ? h(WakeLine, { wake: step.wake, text: wakeText(t, step, view.clock) }) : null,
              isStepReview(step) && !view.readOnly ? h(Approve, { view, decision: REVIEW_DECISION.step(view, task, step) }) : null),
            h(StepSessions, { t, sessions: sessionsOfStep(task, step), step })))) : null)
      }

      /** A task as the view draws it: a full card while open, condensed to one line once closed. */
      const TaskNode = ({ task, view }) => h(isOpen(task) ? FullRow : CondensedRow, { task, view })

      /** A full card: v1 frames and work tasks keep the v4 card; a Watch read-model watching task uses the redesign card and panel. */
      function FullRow({ task, view, view: { t } }) {
        if (isWatchView(task)) {
          const watch = watchViewOf(task)
          return h('li', { [HOOK.task]: task.id, [HOOK.status]: task.status },
            h(WatchCard, {
              task, view,
              title: h(QuoteButton, { task, view }),
              onCardClick: (event) => { if (quotesOnClick(event)) view.flip(BOARD.flip.watch + task.id) },
              extras: h(React.Fragment, null,
                h(WakeMeta, { t, task, clock: view.clock }),
                task.procedure ? h(CardProcedure, { task, view }) : null,
                ...taskFacts(task, view, list(task.sessions), { note: watch.model === BOARD.watch.models.legacy })),
              dropSlot: view.readOnly ? null : h(OwnerSlot, { task, kind: BOARD.owner.drop, view }),
              dropConfirm: !view.readOnly && isPending(view, task, BOARD.owner.drop) ? h(DropConfirm, { task, view }) : null,
            }))
        }
        return h('li', { [HOOK.task]: task.id, [HOOK.status]: task.status },
          h('div', { className: S.card, onClick: cardClick(task, view) },
            h('div', { className: S.head }, h(QuoteButton, { task, view })),
            h('div', { className: S.meta }, h(StatusMarks, { t, task }), view.readOnly ? null : h(OwnerActions, { task, kind: BOARD.owner.drop, view })),
            !view.readOnly && isPending(view, task, BOARD.owner.drop) ? h(DropConfirm, { task, view }) : null,
            h(WatchLine, { t, task, clock: view.clock }),
            h(WakeMeta, { t, task, clock: view.clock }),
            task.procedure ? h(CardProcedure, { task, view }) : null,
            ...taskFacts(task, view, list(task.sessions))))
      }

      /** A closed task condensed to one line: mark, title (quoting it), status, details disclosure (its note and sessions) and Reopen. */
      function CondensedRow({ task, view, view: { t } }) {
        const sessions = list(task.sessions)
        const hasDetails = Boolean(task.note) || sessions.length > 0 || Boolean(reportOf(task))
        const open = view.flipped(BOARD.flip.details + task.id)
        const Mark = task.status === BOARD.done ? IconCheckCircleFillRegular : IconCloseCircleFillRegular
        return h('li', { className: S.condensed, [HOOK.task]: task.id, [HOOK.status]: task.status, [HOOK.condensed]: true },
          h('div', { className: S.line, onClick: cardClick(task, view) },
            h('span', { className: S.mark, 'aria-hidden': true }, h(Mark, { size: BOARD.smallIcon })),
            h(QuoteButton, { task, view }),
            h(StatusMarks, { t, task }),
            hasDetails ? disclosure({ className: S.toggle, open, label: t('showDetails'), onClick: () => view.flip(BOARD.flip.details + task.id) }, chevron()) : null,
            view.readOnly ? null : h(OwnerSlot, { task, kind: BOARD.owner.reopen, view })),
          !view.readOnly && isPending(view, task, BOARD.owner.reopen) ? h('div', { className: S.details }, h(ReopenConfirm, { task, view })) : null,
          hasDetails ? h(Collapse, { open, attrs: { className: S.details, [HOOK.details]: true } }, ...taskFacts(task, view, sessions)) : null)
      }

      const sectionControls = (view, status) => ({ open: view.sectionOpen(status), 'aria-controls': view.sectionId(status), onClick: () => view.toggleSection(status) })

      /**
       * A Project's sticky summary (with descendants): one stacked bar of its open work tasks per status, each segment's share
       * its count (the owner, 2026-12-06: Project pages keep the v3 bar; Home has none; 2026-12-09: watching tasks are not in
       * the bar), then the counts legend (Watching included). A segment or count controls a status section only when the
       * Project has direct tasks in it; else it is plain data.
       */
      function Summary({ view, view: { t }, counts, direct }) {
        const shown = openStatusesOf(counts)
        const bar = shown.filter((status) => BOARD.bar.includes(status))
        const piece = (status, props, ...children) => {
          const label = countText(t, status, counts[status])
          return direct.some((task) => task.status === status)
            ? disclosure({ ...sectionControls(view, status), key: status, label, ...props }, ...children)
            : h('span', { key: status, title: label, 'aria-label': label, role: 'img', ...props }, ...children)
        }
        return h('div', { className: S.summary, [HOOK.summary]: true },
          h('div', { className: S.scope }, h('strong', null, t('projectScope')), h('small', null, tallyText(t, counts))),
          bar.length > 0 ? h('div', { className: S.stack, role: 'group', 'aria-label': t('openByStatus'), [HOOK.bar]: true },
            bar.map((status) => piece(status, { className: S.segment, [HOOK.segment]: status, [HOOK.segmentCount]: counts[status], style: { flexGrow: counts[status] } }))) : null,
          shown.length > 0 ? h('div', { className: S.counts }, shown.map((status) => piece(status, { className: S.count, [HOOK.count]: status }, h('strong', null, counts[status]), statusText(t, status)))) : null)
      }

      /** The direct tasks' sections in status order (Watching after Awaiting review, fired first); each heading counts direct tasks only. */
      const StatusSections = ({ view, tasks }) => statuses.map((status) => [status, tasks.filter((task) => task.status === status).toSorted((a, b) => isFired(b) - isFired(a))]).filter(([, rows]) => rows.length > 0).map(([status, rows]) => {
        const label = countText(view.t, status, rows.length)
        const controls = sectionControls(view, status)
        return h('section', { key: status, className: S.group, [HOOK.section]: status, 'aria-label': label },
          h('h3', null, disclosure({ ...controls, className: S.groupToggle, [HOOK.sectionToggle]: status }, chevron(), label)),
          h(Collapse, { open: controls.open, attrs: { id: view.sectionId(status) } }, h('ul', { className: S.list }, rows.map((task) => h(TaskNode, { key: task.id, task, view })))))
      })

      /** A Project page's child Projects as rows hanging beneath it, each with its subtree's counts (Home shows tiles instead). */
      const FolderRows = ({ view, view: { t }, children }) => (children.length === 0 ? null : h(FolderSection, { title: t('projects') },
        h('ul', { className: classes(S.list, S.branch) }, children.map((project) => h(FolderRow, {
          key: project.id, project, name: project.name, line: tallyText(t, project.subtree),
          attrs: { 'aria-label': project.name + BOARD.listSeparator + tallyText(t, project.subtree), ...projectTarget(view, project) },
        })))))

      /** Delete project's confirmation with the server preview's facts (the manager tool's); procedures only when there are any. */
      const ProjectDeleteDialog = ({ view, deletion: { preview, titleId, confirm, cancel } }) => h(DeleteDialog, {
        t: view.t, titleId, title: view.t('deleteTitle', { path: preview.project_path }), busy: view.busy,
        facts: [['projectsToDelete', preview.projects], ['tasksToDrop', preview.tasks], ['sessionsToStop', preview.sessions],
          ...(preview.procedures > 0 ? [['proceduresToDelete', preview.procedures]] : []), ['taskDestination', preview.destination.project_path]],
        confirm: { label: 'deleteProject', action: BOARD.action.confirmDelete }, onConfirm: confirm, onCancel: cancel,
        hook: { [HOOK.deleteDialog]: preview.id },
      })

      /**
       * Delete project here: `ask` reads the server's preview, whose dialog confirms with its token. An answer asked
       * for at one place is dropped once the owner moved on (even back), so a slow preview never opens at another folder.
       */
      function useProjectDelete({ t, write, forest, places, titleId }) {
        const [preview, setPreview] = React.useState(undefined)
        const ask = async () => {
          const asked = places.moves.current
          const { status, body } = await request(BOARD.route.projectDelete, { id: places.here })
          if (places.moves.current !== asked) return
          if (status === BOARD.http.ok && body?.ok === true) { write.clear(); setPreview(body.preview) } else write.say(() => outcomeOf(t, { status, body }, BOARD.owner.deleteProject, {}))
        }
        const confirm = async () => {
          const shown = preview
          const { done } = await write.send(BOARD.route.projectDelete, { id: shown.id, confirm_token: shown.confirm_token }, BOARD.owner.deleteProject, { title: places.path.at(-1)?.name })
          setPreview(undefined)
          if (done) places.visit({ at: forest.byId.get(shown.id)?.parent_project_id ?? BOARD.home, back: true, keepOutcome: true })
        }
        return { preview, titleId, ask, confirm, cancel: () => setPreview(undefined) }
      }
      return { needsOf, taskDecision, useQuote, sentQuoteRule, SentQuote, Summary, StatusSections, FolderRows, ProjectDeleteDialog, useProjectDelete }
    }
    return { part }
  },
})
