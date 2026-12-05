/**
 * The owner's review decisions: the Approve a card, its procedure steps and Home offer, what only the
 * owner can move on a task (Home's Needs you), and the chat waiting panel's review row (Approve / Send back).
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.review.js',
  factory() {
    function part({
      React, h, BOARD, S, HOOK, list, useLanguage, useWrite, vocabText, statusText, button, Notice, sendable,
      SessionList, stepReviewsOf,
    }) {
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
      return { REVIEW_DECISION, Approve, needsOf, taskDecision, makeReviewRow }
    }
    return { part }
  },
})
