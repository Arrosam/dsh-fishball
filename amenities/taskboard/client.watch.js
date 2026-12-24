/**
 * Watches (docs/design/simple-watch): the form that sets one, a watching task's card with its countdown, the same lines on a work
 * task that carries a watch, and an old watch's one-line history. A part of client.js; cards.js wraps the card in a task row.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.watch.js',
  factory() {
    function part({ React, h, ui, BOARD, S, HOOK, classes, joinText, button, vocabText, plural, overChars, sendable }) {
      const { IconEyeOutlineRegular } = ui
      const W = BOARD.watch

      /** The whole minutes a field holds, or undefined: any number from 1 up (the owner, 2026-12-24). */
      const minutesOf = (text) => { const n = W.digits.test(text.trim()) ? Number(text) : 0; return Number.isSafeInteger(n) && n >= W.minMinutes ? n : undefined }
      /** What an interval can cost: every check is one model turn, whatever it finds. */
      const costText = (t, minutes) => (minutes === undefined ? t('watchCostUnknown') : minutes > W.dayMinutes ? t('watchCostRare')
        : plural(t, 'watchCost', Math.ceil(W.dayMinutes / minutes)))

      /** A new watch (`task` absent) or a change of one; `save({prompt, everyMinutes})` answers whether it was done. */
      function WatchForm({ view, task, save, close }) {
        const { t } = view
        const id = React.useId()
        const [prompt, setPrompt] = React.useState(task?.watch.prompt ?? '')
        const [every, setEvery] = React.useState(String(task?.watch.everyMinutes ?? W.defaultMinutes))
        const over = overChars(prompt, W.promptChars)
        const minutes = minutesOf(every)
        const ready = sendable(prompt, W.promptChars) && minutes !== undefined && !view.busy
        const submit = async (event) => {
          event.preventDefault()
          if (ready && await save({ prompt, everyMinutes: minutes })) close()
        }
        return h('form', {
          className: classes(S.watchForm, S.enter), [HOOK.watchForm]: task?.id ?? 'new', 'aria-labelledby': id, onSubmit: submit,
          onKeyDown: (event) => { if (event.key === BOARD.key.escape) { event.preventDefault(); close() } },
        },
          h('h3', { id }, t(task ? 'watchChange' : 'watchNew')),
          h('label', { className: S.watchLabel }, t('watchPrompt'),
            h('textarea', {
              className: classes(S.input, S.area, over && S.invalid), rows: W.rows, value: prompt, 'aria-invalid': over || undefined, disabled: view.busy, autoFocus: true,
              [HOOK.field]: 'watchPrompt', onChange: (event) => setPrompt(event.target.value),
            })),
          h('div', { className: S.watchLine },
            h('label', { htmlFor: id + '-every', className: S.watchLabel }, t('watchEvery')),
            h('input', {
              id: id + '-every', type: 'number', min: W.minMinutes, step: 1, className: classes(S.input, S.watchMinutes, minutes === undefined && S.invalid), value: every,
              'aria-invalid': minutes === undefined || undefined, disabled: view.busy, [HOOK.field]: 'watchMinutes', onChange: (event) => setEvery(event.target.value),
            }),
            h('span', null, t('watchMinutes'))),
          h('div', { className: S.watchLine },
            h('span', { [HOOK.watchCost]: true }, costText(t, minutes)),
            h('span', { className: S.watchActions },
              button(t('cancel'), close, { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.cancel }),
              button(t(task ? 'watchSave' : 'watchStart'), submit, { variant: BOARD.variant.primary, disabled: !ready, [HOOK.action]: BOARD.action.watchSave }))))
      }

      const pad = (n) => String(n).padStart(2, '0')
      const leftText = (ms) => {
        const seconds = Math.ceil(ms / W.secondMs)
        const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
        return (hours > 0 ? hours + ':' + pad(minutes) : minutes) + ':' + pad(seconds % 60)
      }
      /** The time left to `at` on the board's clock (`skew`: board minus browser), counting down while it is on screen. */
      function Countdown({ t, at, skew }) {
        const read = () => at - Date.now() - skew
        const [left, setLeft] = React.useState(read)
        React.useEffect(() => {
          setLeft(read())
          const timer = setInterval(() => setLeft(read()), W.secondMs)
          return () => clearInterval(timer)
        }, [at, skew])
        return left > 0 ? h('span', null, t('watchNextIn'), ' ', h('time', { [HOOK.watchLeft]: at }, leftText(left))) : h('span', null, t('watchDue'))
      }

      /** The chip's word: a held watch counts as waiting, whatever holds it. */
      const toneOf = ({ state, hold }) => (hold ? 'held' : state)
      const checkText = (t, { lastCheck }, clock) => (!lastCheck ? t('watchNoCheck')
        : t(lastCheck.failed ? 'watchCheckFailed' : 'watchChecked', { time: clock(lastCheck.at) ?? '', code: lastCheck.code ? ' (' + lastCheck.code + ')' : '' }))
      const targetText = (t, view, task) => t('watchTarget.' + (task.watch.target === 'task' ? 'task' : task.project_id === view.defaultProjectId ? 'main' : 'project'))
      /** A watch's facts: what it asks, how often, when next, and how the last check went. */
      const WatchFacts = ({ task, view, view: { t, clock }, watch = task.watch }) => h(React.Fragment, null,
        h('p', { className: S.watchPrompt }, watch.prompt),
        h('div', { className: S.watchLine, [HOOK.watch]: toneOf(watch) },
          h('span', null, plural(t, 'watchEach', watch.everyMinutes)),
          Number.isFinite(watch.nextCheckAt) ? h(Countdown, { t, at: watch.nextCheckAt, skew: view.skew }) : null,
          watch.hold ? h('span', { className: S.watchHeld }, t('watchHold.' + watch.hold)) : null,
          watch.state === 'fired' ? h('span', null, t('watchFoundAt', { time: clock(watch.firedAt) ?? '' })) : null),
        h('div', { className: S.watchLine },
          h('span', { className: watch.lastCheck?.failed ? S.watchHeld : undefined, [HOOK.watchCheck]: watch.lastCheck?.failed ? 'failed' : watch.lastCheck ? 'done' : 'none' }, checkText(t, watch, clock)),
          h('span', null, targetText(t, view, task))))
      /** The owner's controls of a watch: Edit, and Pause or Resume. */
      function WatchControls({ task, view, view: { t } }) {
        const kind = task.watch.state === 'armed' ? BOARD.owner.watchPause : BOARD.owner.watchResume
        return h(React.Fragment, null,
          button(t('watchEdit'), () => view.setWatchForm(task.id), { variant: BOARD.variant.outline, disabled: view.busy, [HOOK.action]: BOARD.action.watchEdit }),
          button(t(kind.name), () => { if (!view.busy) void view.act(kind, task) }, { variant: BOARD.variant.primary, disabled: view.busy, [HOOK.action]: BOARD.action[kind.name] }))
      }
      const editForm = (task, view) => h(WatchForm, { key: 'edit', view, task, save: (fields) => view.act(BOARD.owner.watchChange, task, fields), close: () => view.setWatchForm(undefined) })
      const editing = (task, view) => !view.readOnly && view.watchForm === task.id

      /** An old watch's one line: its trigger and state; a retired script or an old scheduled watch checks nothing any more. */
      const oldText = (t, { state, kind, title, dueAt, firedAt }, clock) => {
        const what = kind === 'scheduled' ? t('watchOldScheduled') : state === 'retired' ? t('watchRetiredSub') : kind === 'poll' ? t('watchScriptGone')
          : kind ? joinText(t('watchOldLine', { kind: vocabText(t, 'watchHookKind.', kind) }), state === 'fired' ? t('watchFiredAt', { time: clock(firedAt) ?? '' }) : Number.isFinite(dueAt) ? t('watchNextAt', { time: clock(dueAt) }) : null) : t('watchUnarmed')
        return joinText(what, title)
      }

      /** A watching task's card: title (the quote button), eye badge, state chip and controls, then its facts or the edit form. */
      function WatchCard({ task, view, view: { t }, title, extras, onCardClick, dropSlot, dropConfirm }) {
        const { watch } = task
        const old = watch.model !== 'prompt'
        const tone = old ? (watch.state === 'retired' ? 'retired' : 'old') : toneOf(watch)
        return h('div', { className: classes(S.card, S.watchCard), [HOOK.watchTone]: tone, onClick: onCardClick },
          h('div', { className: S.watchTop },
            h('div', { className: S.watchTitleRow }, title,
              h('span', { className: classes(S.badge, S.watchBadge) }, h(IconEyeOutlineRegular, { size: BOARD.smallIcon }), t('watchBadge')),
              h('span', { className: classes(S.chip, S.watchChip), [HOOK.chip]: tone }, t('watchState.' + tone))),
            view.readOnly ? null : h('div', { className: S.watchActions }, old ? null : h(WatchControls, { task, view }), dropSlot)),
          view.readOnly ? null : dropConfirm,
          editing(task, view) ? editForm(task, view) : old ? h('p', { className: S.watchLine, [HOOK.watch]: tone }, oldText(t, watch, view.clock)) : h(WatchFacts, { task, view }),
          extras)
      }
      /** The watch a work task carries for its own session, on that task's card. */
      const WatchBox = ({ task, view }) => (task.watch?.model !== 'prompt' ? null : h('div', { className: S.watchBox },
        editing(task, view) ? editForm(task, view) : h(React.Fragment, null,
          h('div', { className: S.watchTop },
            h('span', { className: classes(S.badge, S.watchBadge) }, h(IconEyeOutlineRegular, { size: BOARD.smallIcon }), joinText(view.t('watchBadge'), view.t('watchState.' + toneOf(task.watch)))),
            view.readOnly ? null : h('div', { className: S.watchActions }, h(WatchControls, { task, view }))),
          h(WatchFacts, { task, view }))))

      return { WatchForm, WatchCard, WatchBox }
    }
    return { part }
  },
})
