/**
 * Procedures (docs/design/taskboard-procedure): the step marks a card shares, a task's read-only flow, the
 * library and the flowchart editor. A part of client.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.procedure.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, list, vocabText, statusText, plural, classes, joinText, button, iconButton, disclosure, Chip, Empty,
      SessionList, Glyph, glyphIcon, DeleteDialog, FolderSection, FolderRow, Screen, codePoints,
    }) {
      const { IconCloseOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular } = ui
      /** A step's status: the task status names (a step is an internal task), or its own pending and skipped. */
      const StepBadge = ({ t, state }) => h('span', { className: S.stepBadge, [HOOK.stepState]: state },
        state === BOARD.done ? h(Glyph, { glyph: BOARD.tickGlyph, size: BOARD.glyphPx.step }) : null, vocabText(t, BOARD.vocab.step, state, statusText(t, state)))
      /** A step that ends in the owner's review: the loop mark of the approved mock. */
      const LoopMark = ({ t }) => h('span', { className: S.loop, role: 'img', title: t('ownerReview'), 'aria-label': t('ownerReview') }, h(Glyph, { glyph: BOARD.loopGlyph, size: BOARD.glyphPx.loop }))
      /** A procedure's head line: `before`, the flow glyph and its name, `after` (a card's way to its flow). */
      const ProcHead = ({ procedure, before, after }) => h('div', { className: S.procHead },
        before, h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.smallIcon }), h('span', { className: S.grow }, procedure.name), after)

      const sessionsOfStep = (task, step) => list(task.sessions).filter((session) => list(step.sessions).includes(session.bindingId))
      const isStepReview = (step) => step.status === BOARD.awaitingReview && step.review_record
      /** Where a running procedure stands, "Stage n/N" (the owner, 2026-12-06); a step with no session says "Needs a session" itself. */
      const stageNumbers = (procedure) => ({ stage: procedure.stage + 1, stages: procedure.stages.length })
      const stageLabel = (t, task) => (task.procedure.complete ? null : t('stageOf', stageNumbers(task.procedure)))
      const FlowIcon = glyphIcon(BOARD.flowGlyph)
      const UpIcon = glyphIcon(BOARD.upGlyph)
      const DownIcon = glyphIcon(BOARD.downGlyph)
      /** Where a task's procedure stands now: its current stage's steps (none once complete or without one). */
      const currentStepsOf = (task) => (task.procedure && !task.procedure.complete ? task.procedure.stages[task.procedure.stage].steps : [])
      const stepReviewsOf = (task) => currentStepsOf(task).filter(isStepReview)
      /** A procedure's one-line outline: its steps' names, parallel ones joined, stages in order (data, not copy). */
      const outlineOf = (stages) => stages.map((stage) => stage.steps.map((step) => step.name).join(BOARD.procedure.outline.parallel)).join(BOARD.procedure.outline.next)
      const plusLabel = (label) => [h(IconPlusOutlineRegular, { key: 'icon', size: BOARD.smallIcon }), label]

      /** The flowchart (approved mock): stages top to bottom, parallel steps side by side, the end node; `stepOf` draws a step, `edit` adds the editor's tools. */
      function Flow({ t, stages, current, stepOf, edit }) {
        const arrow = (key) => h('li', { key, className: S.connector, 'aria-hidden': true }, h(Glyph, { glyph: BOARD.downGlyph, size: BOARD.smallIcon }))
        const between = (index) => (edit ? edit.connector(index) : index > 0 ? arrow('arrow-' + index) : null)
        return h('ol', { className: classes(S.flow, !edit && S.flowView), [HOOK.flow]: true },
          stages.flatMap((stage, index) => [
            between(index),
            h('li', {
              key: 'stage-' + (stage.key ?? index), className: classes(S.stage, S.enter), [HOOK.stage]: index,
              [HOOK.current]: index === current || undefined, [HOOK.parallel]: stage.steps.length > 1 || undefined,
            },
            stage.steps.length > 1 ? h('span', { className: S.parallel }, t('parallel')) : null,
            h('div', { className: S.stageSteps }, stage.steps.map((step, at) => stepOf(step, index, at))),
            edit ? edit.tools(index) : null),
          ]),
          edit ? edit.connector(stages.length) : arrow('arrow-end'),
          h('li', { key: 'end', className: S.endNode }, h(Chip, { t, status: BOARD.awaitingReview })))
      }

      /** One step of the flow; a step with auto-judge instructions has the scale mark, which shows the owner's text in place (procedure-loops mock). */
      function FlowStep({ t, task, step }) {
        const [shown, setShown] = React.useState(false)
        return h('div', { className: S.stepNode, [HOOK.step]: step.id, [HOOK.stepState]: step.status },
          h('div', { className: S.stepTop }, h('strong', null, step.name), step.review ? h(LoopMark, { t }) : null,
            step.autoJudge ? disclosure({ open: shown, label: t('autoJudge'), title: t('autoJudge'), className: S.judgeMark, onClick: () => setShown(!shown), [HOOK.judge]: step.id },
              h(Glyph, { glyph: BOARD.judgeGlyph, size: BOARD.glyphPx.judge })) : null),
          h(StepBadge, { t, state: step.status }),
          step.autoJudge && shown ? h('p', { className: S.judgeText, [HOOK.judgeText]: true }, step.autoJudge) : null,
          h(SessionList, { t, sessions: sessionsOfStep(task, step), title: step.name }))
      }
      /** A task's own procedure, read-only: done steps ticked, the current stage outlined, pending muted, skipped struck through. */
      function TaskFlow({ t, task, frame }) {
        const { procedure } = task
        const stepOf = (step) => h(FlowStep, { key: step.id, t, task, step })
        return h(Screen, { ...frame, title: task.title, extra: { [HOOK.procedure]: task.id } },
          h(ProcHead, { procedure, before: h(Chip, { t, status: task.status }) }),
          h(Flow, { t, stages: procedure.stages, current: procedure.complete ? undefined : procedure.stage, stepOf }))
      }

      /** A location's procedures: its own, then each ancestor's and the global ones (the owner, Q2: inherited), by scope; New adds to the location's scope. */
      function ProcedureLibrary({ t, board, forest, scope, title, open, frame }) {
        const pathOf = (id) => forest.path(id).map((project) => project.name).join(BOARD.routeSeparator)
        const groups = [...(scope === BOARD.home ? [] : forest.path(scope).reverse().map((project) => ({ id: project.id, label: pathOf(project.id) }))), { id: null, label: t('global') }]
        const library = list(board.procedures)
        return h(Screen, { ...frame, title },
          groups.map((group, index) => {
            const items = library.filter((item) => item.project_id === group.id)
            if (index > 0 && items.length === 0) return null
            const tools = index === 0 ? button(plusLabel(t('newProcedure')), () => open({ project_id: group.id }), { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.newProcedure }) : null
            return h(FolderSection, { key: String(group.id), title: group.label, tools },
              items.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list }, items.map((item) => h(FolderRow, {
                key: item.id, glyph: BOARD.flowGlyph, name: item.name, line: joinText(plural(t, 'stages', item.stages.length), outlineOf(item.stages)),
                attrs: { [HOOK.procedure]: item.id, onClick: () => open(item) },
              }))))
          }))
      }

      // The editor's draft: stages and steps carry a local key, so a moved or removed one keeps its inputs.
      let draftKey = 0
      const keyed = (item) => ({ ...item, key: ++draftKey })
      const blankStep = () => keyed({ name: '', instruction: '', review: false, autoJudge: '', shown: {} })
      const blankStage = () => keyed({ steps: [blankStep()] })
      /** An editable copy of a library record, or a new one in `project_id`'s scope (null: global). */
      const draftOf = (item) => ({
        id: item.id, project_id: item.project_id ?? null, version: item.version, name: item.name ?? '',
        // `shown`: a text field starts open when it has text; editing it never folds it.
        stages: item.stages ? item.stages.map((stage) => keyed({ steps: stage.steps.map(({ autoJudge = '', ...step }) => keyed({
          ...step, autoJudge, shown: { instruction: step.instruction !== '', autoJudge: autoJudge !== '' },
        })) })) : [blankStage()],
      })
      const stagesOut = (stages) => stages.map((stage) => ({ steps: stage.steps.map(({ name, instruction, review, autoJudge }) => ({ name, instruction, review, autoJudge })) }))
      /** The host's refusal field of one step's input (procedures.js normalizeStages). */
      const stepField = (stage, index, key) => 'stages[' + stage + '].steps[' + index + '].' + key

      /** The flowchart editor: the name, then each stage's parallel steps (name, owner review, instruction) and tools. The host's refusal marks its field. */
      function ProcedureEditor({ t, draft, setDraft, busy, invalidField, save, remove, frame }) {
        const limits = BOARD.procedure
        const change = (fn) => setDraft((current) => { const next = structuredClone(current); fn(next); return next })
        const input = (field, value, label, onChange, className) => ({
          className: classes(S.input, className, invalidField === field && S.invalid), 'aria-invalid': invalidField === field || undefined, [HOOK.field]: field,
          value, 'aria-label': label, placeholder: label, disabled: busy, onChange: (event) => onChange(event.target.value),
        })
        const setStep = (stage, index, key, value) => change((next) => { next.stages[stage].steps[index][key] = value })
        // Instruction and Auto-judge instructions; `max` adds the scale mark and the "n / max" count.
        const textField = (step, stage, index, key, max) => h('details', { open: step.shown[key] || undefined },
          h('summary', null, max ? h('span', { className: S.judge }, h(Glyph, { glyph: BOARD.judgeGlyph, size: BOARD.glyphPx.judgeSummary })) : null, t(key)),
          h('textarea', input(stepField(stage, index, key), step[key], t(key), (value) => setStep(stage, index, key, value), S.area)),
          max ? h('span', { className: S.charCount, [HOOK.charCount]: true, 'aria-hidden': true }, codePoints(step[key]) + limits.countSeparator + max) : null)
        const stepOf = (step, stage, index) => h('div', { key: step.key, className: classes(S.stepNode, S.enter) },
          h('div', { className: S.stepTop },
            h('input', { type: BOARD.native.text, ...input(stepField(stage, index, 'name'), step.name, t('stepName'), (value) => setStep(stage, index, 'name', value)) }),
            draft.stages[stage].steps.length > 1
              ? iconButton(t('removeStep'), IconCloseOutlineRegular, () => change((next) => next.stages[stage].steps.splice(index, 1)), { disabled: busy, [HOOK.action]: BOARD.action.removeStep })
              : null),
          h('label', { className: S.check },
            h('input', { type: BOARD.native.checkbox, checked: step.review, disabled: busy, onChange: (event) => setStep(stage, index, 'review', event.target.checked) }),
            h('span', { className: S.loop }, h(Glyph, { glyph: BOARD.loopGlyph, size: BOARD.glyphPx.loop })), t('ownerReview')),
          textField(step, stage, index, 'instruction'),
          textField(step, stage, index, 'autoJudge', limits.autoJudgeChars))
        const moveStage = (from, to) => change((next) => next.stages.splice(to, 0, ...next.stages.splice(from, 1)))
        const tools = (stage) => h('div', { className: S.stageTools },
          button(plusLabel(t('addStep')), () => change((next) => next.stages[stage].steps.push(blankStep())), {
            variant: BOARD.variant.outline, disabled: busy || draft.stages[stage].steps.length >= limits.steps, [HOOK.action]: BOARD.action.addStep,
          }),
          iconButton(t('moveUp'), UpIcon, () => moveStage(stage, stage - 1), { disabled: busy || stage === 0, [HOOK.action]: BOARD.action.moveUp }),
          iconButton(t('moveDown'), DownIcon, () => moveStage(stage, stage + 1), { disabled: busy || stage === draft.stages.length - 1, [HOOK.action]: BOARD.action.moveDown }),
          iconButton(t('removeStage'), IconTrashOutlineRegular, () => change((next) => next.stages.splice(stage, 1)), { disabled: busy || draft.stages.length === 1, [HOOK.action]: BOARD.action.removeStage }))
        const connector = (at) => h('li', { key: 'add-' + at, className: S.connector },
          iconButton(t('addStage'), IconPlusOutlineRegular, () => change((next) => next.stages.splice(at, 0, blankStage())), {
            disabled: busy || draft.stages.length >= limits.stages, [HOOK.action]: BOARD.action.addStage,
          }))
        return h(Screen, { ...frame, title: t(draft.id ? 'editProcedure' : 'newProcedure'), extra: { [HOOK.editor]: draft.id ?? '' } },
          h('div', { className: S.grid },
            h('label', { className: S.field }, h('span', null, t('procedureName')),
              h('input', { type: BOARD.native.text, ...input('name', draft.name, t('procedureName'), (value) => change((next) => { next.name = value })) }))),
          h(Flow, { t, stages: draft.stages, stepOf, edit: { tools, connector } }),
          h('div', { className: S.dialogActions },
            draft.id ? button(t('deleteProcedure'), remove, { variant: BOARD.variant.outline, disabled: busy, [HOOK.action]: BOARD.action.deleteProcedure }) : null,
            h('span', { className: S.grow }),
            button(t('cancel'), frame.back.onClick, { variant: BOARD.variant.outline, disabled: busy, [HOOK.action]: BOARD.action.cancel }),
            button(t('save'), save, { variant: BOARD.variant.primary, disabled: busy, [HOOK.action]: BOARD.action.saveProcedure })))
      }

      /** The editor's screen and its Delete confirmation; `done()` returns to the library once a write finished, unless the owner has left the editor by then. A refused field stays marked until the next edit. */
      function ProcedureEditorScreen({ t, board, draft, setDraft, write, frame, visible, titleId, done }) {
        const [invalidField, setInvalidField] = React.useState(undefined)
        const [removing, setRemoving] = React.useState(false)
        // As the Archive dialog (ProjectHeader): never behind a board out of sight.
        React.useEffect(() => { if (!visible) setRemoving(false) }, [visible])
        const alive = React.useRef(true)
        React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
        const finish = () => { if (alive.current) done() }
        // The dialog names the saved procedure, not the draft's edited name.
        const saved = list(board.procedures).find((item) => item.id === draft.id)
        const savedName = saved?.name ?? draft.name
        const save = async () => {
          const fields = { name: draft.name, stages: stagesOut(draft.stages) }
          const payload = draft.id
            ? { action: BOARD.procedure.action.update, id: draft.id, expectedVersion: draft.version, ...fields }
            : { action: BOARD.procedure.action.create, ...(draft.project_id === null ? {} : { project_id: draft.project_id }), ...fields }
          const result = await write.send(BOARD.route.procedure, payload, BOARD.owner.saveProcedure, { title: draft.name.trim() })
          if (result.done) finish()
          else setInvalidField(result.field)
        }
        const remove = async () => {
          const result = await write.send(BOARD.route.procedure, { action: BOARD.procedure.action.delete, id: draft.id }, BOARD.owner.deleteProcedure, { title: savedName })
          setRemoving(false)
          if (result.done) finish()
        }
        return h(React.Fragment, null,
          // An edit clears the host's last refusal mark: it named the draft as it was saved.
          h(ProcedureEditor, { t, draft, setDraft: (next) => { setInvalidField(undefined); setDraft(next) }, busy: write.busy, invalidField, save, remove: () => setRemoving(true), frame }),
          removing ? h(DeleteDialog, {
            t, titleId, title: t('deleteNamed', { name: savedName }), facts: [['tasksUsing', saved?.tasks_using ?? 0]], busy: write.busy,
            confirm: { label: 'deleteProcedure', action: BOARD.action.confirmDeleteProcedure }, onConfirm: remove, onCancel: () => setRemoving(false),
            hook: { [HOOK.deleteDialog]: draft.id },
          }) : null)
      }
      return { StepBadge, LoopMark, ProcHead, sessionsOfStep, isStepReview, stageNumbers, stageLabel, FlowIcon, currentStepsOf, stepReviewsOf, TaskFlow, ProcedureLibrary, draftOf, ProcedureEditorScreen }
    }
    return { part }
  },
})
