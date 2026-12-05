/**
 * Procedures (docs/design/taskboard-procedure): the step marks a card shares, a task's read-only flow,
 * the library and the flowchart editor.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.procedure.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, list, vocabText, classes, joinText, button, iconButton, Chip, Empty,
      SessionList, Glyph, glyphIcon, DeleteDialog, Screen,
    }) {
      const {
        IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconPlusOutlineRegular,
        IconTrashOutlineRegular,
      } = ui
      const StepBadge = ({ t, state }) => h('span', { className: S.stepBadge, [HOOK.stepState]: state },
        state === BOARD.procedure.step.done ? h(Glyph, { glyph: BOARD.tickGlyph, size: BOARD.glyphPx.step }) : null, vocabText(t, BOARD.vocab.step, state))
      /** A step that ends in the owner's review: the loop mark of the approved mock. */
      const LoopMark = ({ t }) => h('span', { className: S.loop, role: 'img', title: t('ownerReview'), 'aria-label': t('ownerReview') }, h(Glyph, { glyph: BOARD.loopGlyph, size: BOARD.glyphPx.loop }))

      const sessionsOfStep = (task, step) => list(task.sessions).filter((session) => list(step.sessions).includes(session.bindingId))
      const isStepReview = (step) => step.state === BOARD.procedure.step.review && step.review_record

      const FlowIcon = glyphIcon(BOARD.flowGlyph)
      const UpIcon = glyphIcon(BOARD.upGlyph)
      const DownIcon = glyphIcon(BOARD.downGlyph)

      /** Where a task's procedure stands now: its current stage's steps (none once complete or without one). */
      const currentStepsOf = (task) => (task.procedure && !task.procedure.complete ? task.procedure.stages[task.procedure.stage].steps : [])
      const stepReviewsOf = (task) => currentStepsOf(task).filter(isStepReview)

      // ---- Procedures ----------------------------------------------------------------------------

      /** A procedure's one-line outline: its steps' names, parallel ones joined, stages in order (data, not copy). */
      const outlineOf = (stages) => stages.map((stage) => stage.steps.map((step) => step.name).join(BOARD.procedure.outline.parallel)).join(BOARD.procedure.outline.next)
      const stagesText = (t, n) => (n === 1 ? t('stages1') : t('stagesN', { n }))
      /** A Project's path from Home as one label (a procedure's scope). */
      const pathText = (forest, id) => forest.path(id).map((project) => project.name).join(BOARD.routeSeparator)
      const plusLabel = (label) => [h(IconPlusOutlineRegular, { key: 'icon', size: BOARD.smallIcon }), label]

      /**
       * The flowchart the editor and a task's procedure share (the approved mock): stages top to bottom,
       * parallel steps side by side, then the fixed end node Awaiting review. `stepOf(step, stage, index)`
       * draws a step; `edit` adds each stage's tools and the insert control between stages.
       */
      function Flow({ t, stages, current, stepOf, edit }) {
        const arrow = (key) => h('li', { key, className: S.connector, 'aria-hidden': true }, h(Glyph, { glyph: BOARD.downGlyph, size: BOARD.smallIcon }))
        const between = (index) => (edit ? edit.connector(index) : index > 0 ? arrow('arrow-' + index) : null)
        return h('ol', { className: classes(S.flow, !edit && S.flowView), [HOOK.flow]: true },
          stages.flatMap((stage, index) => [
            between(index),
            h('li', {
              key: 'stage-' + (stage.key ?? index), className: S.stage, [HOOK.stage]: index,
              [HOOK.current]: index === current || undefined, [HOOK.parallel]: stage.steps.length > 1 || undefined,
            },
            stage.steps.length > 1 ? h('span', { className: S.parallel }, t('parallel')) : null,
            h('div', { className: S.stageSteps }, stage.steps.map((step, at) => stepOf(step, index, at))),
            edit ? edit.tools(index) : null),
          ]),
          edit ? edit.connector(stages.length) : arrow('arrow-end'),
          h('li', { key: 'end', className: S.endNode }, h(Chip, { t, status: BOARD.awaitingReview })))
      }

      /** A task's own procedure, read-only: done steps ticked, the current stage outlined, pending muted, skipped struck through. */
      function TaskFlow({ t, task, back, trail, lines }) {
        const { procedure } = task
        const stepOf = (step) => {
          const sessions = sessionsOfStep(task, step)
          return h('div', { key: step.id, className: S.stepNode, [HOOK.step]: step.id, [HOOK.stepState]: step.state },
            h('div', { className: S.stepTop }, h('strong', null, step.name), step.review ? h(LoopMark, { t }) : null),
            h(StepBadge, { t, state: step.state }),
            sessions.length > 0 ? h(SessionList, { t, sessions, label: t('sessionsOf', { title: step.name }) }) : null)
        }
        return h(Screen, { t, title: task.title, back, trail, focus: true, lines, extra: { [HOOK.procedure]: task.id } },
          h('div', { className: S.procHead }, h(Chip, { t, status: task.status }), h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.smallIcon }), h('span', { className: S.grow }, procedure.name)),
          h(Flow, { t, stages: procedure.stages, current: procedure.complete ? undefined : procedure.stage, stepOf }))
      }

      /**
       * The procedures a location offers: at Home the global library; in a Project its own, then each
       * ancestor's and the global ones (the owner, Q2: they are inherited), each group labelled by its
       * scope. A row opens the editor in its procedure's own scope; New adds one to the location's scope.
       */
      function ProcedureLibrary({ t, board, forest, scope, title, open, back, trail, lines }) {
        const pathOf = (id) => pathText(forest, id)
        const home = scope === BOARD.home
        const groups = [...(home ? [] : forest.path(scope).reverse().map((project) => ({ id: project.id, label: pathOf(project.id) }))), { id: null, label: t('global') }]
        const library = list(board.procedures)
        return h(Screen, { t, title, back, trail, focus: true, lines },
          groups.map((group, index) => {
            const items = library.filter((item) => item.project_id === group.id)
            if (index > 0 && items.length === 0) return null
            return h('div', { key: String(group.id), className: S.folders },
              h('div', { className: S.sectionBar }, h('h3', null, group.label),
                index === 0 ? button(plusLabel(t('newProcedure')), () => open({ project_id: group.id }), { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.newProcedure }) : null),
              items.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list }, items.map((item) => h('li', { key: item.id },
                h(BOARD.native.button, { type: BOARD.button.type, className: S.folder, [HOOK.procedure]: item.id, onClick: () => open(item) },
                  h('span', { className: S.folderIcon }, h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.folderGlyph.size })),
                  h('span', { className: S.grow }, h('strong', null, item.name), h('span', { className: S.tally }, joinText(stagesText(t, item.stages.length), outlineOf(item.stages)))),
                  h('span', { className: S.ahead, 'aria-hidden': true }, h(IconChevronRightOutlineRegular, { size: BOARD.smallIcon })))))))
          }))
      }

      // The editor's draft: stages and steps carry a local key, so a moved or removed one keeps its inputs.
      let draftKey = 0
      const keyed = (item) => ({ ...item, key: ++draftKey })
      const blankStep = () => keyed({ name: '', instruction: '', review: false })
      /** An editable copy of a library record, or a new one in `project_id`'s scope (null: global). */
      const draftOf = (item) => ({
        id: item.id, project_id: item.project_id ?? null, version: item.version, name: item.name ?? '',
        // `shown`: the instruction starts open when it has text; editing it never folds it.
        stages: item.stages ? item.stages.map((stage) => keyed({ steps: stage.steps.map((step) => keyed({ ...step, shown: step.instruction !== '' })) })) : [keyed({ steps: [blankStep()] })],
      })
      const stagesOut = (stages) => stages.map((stage) => ({ steps: stage.steps.map(({ name, instruction, review }) => ({ name, instruction, review })) }))
      /** The host's refusal field of one step's input (procedures.js normalizeStages). */
      const stepField = (stage, index, key) => 'stages[' + stage + '].steps[' + index + '].' + key

      /**
       * The flowchart editor: the name, then each stage with its parallel steps (name, owner review,
       * instruction) and its tools. The host validates; its refusal marks the field it names.
       */
      function ProcedureEditor({ t, draft, setDraft, busy, invalidField, back, trail, save, remove, lines }) {
        const limits = BOARD.procedure
        const change = (fn) => setDraft((current) => { const next = structuredClone(current); fn(next); return next })
        const input = (field, value, label, onChange, className) => ({
          className: classes(S.input, className, invalidField === field && S.invalid), 'aria-invalid': invalidField === field || undefined, [HOOK.field]: field,
          value, 'aria-label': label, placeholder: label, disabled: busy, onChange: (event) => onChange(event.target.value),
        })
        const stepOf = (step, stage, index) => h('div', { key: step.key, className: S.stepNode },
          h('div', { className: S.stepTop },
            h('input', { type: BOARD.native.text, ...input(stepField(stage, index, 'name'), step.name, t('stepName'), (value) => change((next) => { next.stages[stage].steps[index].name = value })) }),
            draft.stages[stage].steps.length > 1
              ? iconButton(t('removeStep'), IconCloseOutlineRegular, () => change((next) => next.stages[stage].steps.splice(index, 1)), { disabled: busy, [HOOK.action]: BOARD.action.removeStep })
              : null),
          h('label', { className: S.check },
            h('input', { type: BOARD.native.checkbox, checked: step.review, disabled: busy, onChange: (event) => change((next) => { next.stages[stage].steps[index].review = event.target.checked }) }),
            h('span', { className: S.loop }, h(Glyph, { glyph: BOARD.loopGlyph, size: BOARD.glyphPx.loop })), t('ownerReview')),
          h('details', { open: step.shown || undefined }, h('summary', null, t('instruction')),
            h('textarea', input(stepField(stage, index, 'instruction'), step.instruction, t('instruction'), (value) => change((next) => { next.stages[stage].steps[index].instruction = value }), S.area))))
        const moveStage = (from, to) => change((next) => next.stages.splice(to, 0, ...next.stages.splice(from, 1)))
        const tools = (stage) => h('div', { className: S.stageTools },
          button(plusLabel(t('addStep')), () => change((next) => next.stages[stage].steps.push(blankStep())), {
            variant: BOARD.variant.outline, disabled: busy || draft.stages[stage].steps.length >= limits.steps, [HOOK.action]: BOARD.action.addStep,
          }),
          iconButton(t('moveUp'), UpIcon, () => moveStage(stage, stage - 1), { disabled: busy || stage === 0, [HOOK.action]: BOARD.action.moveUp }),
          iconButton(t('moveDown'), DownIcon, () => moveStage(stage, stage + 1), { disabled: busy || stage === draft.stages.length - 1, [HOOK.action]: BOARD.action.moveDown }),
          iconButton(t('removeStage'), IconTrashOutlineRegular, () => change((next) => next.stages.splice(stage, 1)), { disabled: busy || draft.stages.length === 1, [HOOK.action]: BOARD.action.removeStage }))
        const connector = (at) => h('li', { key: 'add-' + at, className: S.connector },
          iconButton(t('addStage'), IconPlusOutlineRegular, () => change((next) => next.stages.splice(at, 0, keyed({ steps: [blankStep()] }))), {
            disabled: busy || draft.stages.length >= limits.stages, [HOOK.action]: BOARD.action.addStage,
          }))
        return h(Screen, { t, title: t(draft.id ? 'editProcedure' : 'newProcedure'), back, trail, focus: true, lines, extra: { [HOOK.editor]: draft.id ?? '' } },
          h('div', { className: S.grid },
            h('label', { className: S.field }, h('span', null, t('procedureName')),
              h('input', { type: BOARD.native.text, ...input('name', draft.name, t('procedureName'), (value) => change((next) => { next.name = value })) }))),
          h(Flow, { t, stages: draft.stages, stepOf, edit: { tools, connector } }),
          h('div', { className: S.dialogActions },
            draft.id ? button(t('deleteProcedure'), remove, { variant: BOARD.variant.outline, disabled: busy, [HOOK.action]: BOARD.action.deleteProcedure }) : null,
            h('span', { className: S.grow }),
            button(t('cancel'), back.onClick, { variant: BOARD.variant.outline, disabled: busy, [HOOK.action]: BOARD.action.cancel }),
            button(t('save'), save, { variant: BOARD.variant.primary, disabled: busy, [HOOK.action]: BOARD.action.saveProcedure })))
      }

      /**
       * The editor's screen: the editor and, once Delete procedure is pressed, its confirmation. `write` is
       * the board's write (its outcome line and busy state); `done(result)` takes a finished save or
       * deletion back to the library. The field the host refused is marked until the next edit.
       */
      function ProcedureEditorScreen({ t, board, draft, setDraft, write, back, trail, lines, titleId, done }) {
        const [invalidField, setInvalidField] = React.useState(undefined)
        const [removing, setRemoving] = React.useState(false)
        // The dialog names the saved procedure, not the draft's edited name.
        const saved = list(board.procedures).find((item) => item.id === draft.id)
        const save = async () => {
          const fields = { name: draft.name, stages: stagesOut(draft.stages) }
          const payload = draft.id
            ? { action: BOARD.procedure.action.update, id: draft.id, expectedVersion: draft.version, ...fields }
            : { action: BOARD.procedure.action.create, ...(draft.project_id === null ? {} : { project_id: draft.project_id }), ...fields }
          const result = await write.send(BOARD.route.procedure, payload, BOARD.owner.saveProcedure, { title: draft.name.trim() })
          if (result.done) done(result)
          else setInvalidField(result.field)
        }
        const remove = async () => {
          const result = await write.send(BOARD.route.procedure, { action: BOARD.procedure.action.delete, id: draft.id }, BOARD.owner.deleteProcedure, { title: saved?.name ?? draft.name })
          setRemoving(false)
          if (result.done) done(result)
        }
        return h(React.Fragment, null,
          // An edit clears the host's last refusal mark: it named the draft as it was saved.
          h(ProcedureEditor, {
            t, draft, setDraft: (next) => { setInvalidField(undefined); setDraft(next) }, busy: write.busy, invalidField, back, save, remove: () => setRemoving(true), lines, trail,
          }),
          removing ? h(DeleteDialog, {
            t, titleId, title: t('deleteNamed', { name: saved?.name ?? draft.name }), facts: [['tasksUsing', saved?.tasks_using ?? 0]], busy: write.busy,
            confirm: { label: 'deleteProcedure', action: BOARD.action.confirmDeleteProcedure }, onConfirm: remove, onCancel: () => setRemoving(false),
            hook: { [HOOK.deleteDialog]: draft.id },
          }) : null)
      }
      return {
        StepBadge, LoopMark, sessionsOfStep, isStepReview, FlowIcon, currentStepsOf, stepReviewsOf, TaskFlow,
        ProcedureLibrary, draftOf, ProcedureEditorScreen,
      }
    }
    return { part }
  },
})
