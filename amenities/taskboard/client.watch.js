/**
 * Scheduled Watch checks (docs/design/watch-redesign): the Watching card's state lines, the read-only detail
 * panel (Schedule, Instruction, Stop when, Connected sources, Recent checks) and the legacy conversion panel.
 * The server's WatchDetailView is the only source of schedule/instruction/run data; no field editor lives here.
 * A part of client.js; cards.js wraps it in a task row and passes the existing quote and Drop controls.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.watch.js',
  factory() {
    function part({
      React, h, ui, BOARD, S, HOOK, list, classes, joinText, button, vocabText, Collapse, QuoteGlyph,
    }) {
      const { IconEyeOutlineRegular } = ui
      const W = BOARD.watch
      const STATUS = W.statuses
      const OUTCOME = W.outcomes
      const HEALTH = W.health
      const HOOK_KIND = W.hookKinds
      const HOOK_STATE = W.hookStates
      const STOP = W.stopKinds
      const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
      const recordOf = (value) => (isRecord(value) ? value : {})
      const text = (value) => (typeof value === 'string' ? value : '')
      const nullable = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null)
      const finiteOrNull = (value) => (Number.isFinite(value) ? value : null)
      const instantOf = (value) => {
        if (Number.isFinite(value)) return value
        if (typeof value === 'string') { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : null }
        return null
      }
      /** One bounded single line: failure/lifecycle reasons are sanitized codes, never markup or multi-line provider text. */
      const oneLine = (value, max) => {
        if (typeof value !== 'string') return ''
        const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
        return [...clean].slice(0, max).join('')
      }
      const reasonLabel = (t, reason) => {
        const code = oneLine(reason, W.reasonChars)
        return code === '' ? null : vocabText(t, 'watchReason.', code, code)
      }
      const statusLabel = (t, chip) => vocabText(t, 'watchStatus.', chip, chip)
      const outcomeLabel = (t, outcome) => vocabText(t, 'watchOutcome.', outcome, outcome)
      const resultLabel = (t, outcome) => vocabText(t, 'watchResult.', outcome, outcome)
      const healthLabel = (t, health) => vocabText(t, 'watchSource.', health, health)
      const hookKindLabel = (t, kind) => vocabText(t, 'watchHookKind.', kind, kind)

      const normalizeReply = (value) => {
        if (!isRecord(value)) return null
        return {
          source: text(value.source), conversation: text(value.conversation), sender: text(value.sender),
          receivedAt: text(value.receivedAt), excerpt: text(value.excerpt), evidence: text(value.evidence),
        }
      }
      const normalizeInstructions = (value, task) => {
        const source = recordOf(value)
        const look = recordOf(source.lookIn)
        return {
          waitFor: text(source.waitFor),
          lookIn: { sources: list(look.sources).filter((id) => typeof id === 'string'), guidance: text(look.guidance) },
          replyCriteria: text(source.replyCriteria),
          note: typeof source.note === 'string' ? source.note : text(task.note),
        }
      }
      const normalizeSources = (value, selectedIds) => list(value).filter(isRecord).map((source) => {
        const id = text(source.id)
        return {
          id, kind: text(source.kind), label: text(source.label) || id, health: text(source.health) || HEALTH.missing,
          selected: source.selected === true || (typeof source.selected !== 'boolean' && selectedIds.includes(id)),
        }
      }).filter((source) => source.id !== '')
      const normalizeStopRules = (value) => list(value).filter(isRecord).map((rule) => ({
        kind: text(rule.kind), detail: text(rule.detail), met: rule.met === true,
      })).filter((rule) => rule.kind !== '')
      const normalizeChecks = (value) => list(value).filter(isRecord).map((check) => ({
        runId: text(check.runId), occurrenceAt: text(check.occurrenceAt),
        checkedAt: instantOf(check.checkedAt) ?? instantOf(check.occurrenceAt),
        state: text(check.state), outcome: text(check.outcome), reason: nullable(check.reason), reply: normalizeReply(check.reply),
      }))
      const normalizePending = (value) => {
        const source = recordOf(value)
        const notifications = list(source.notifications).filter(isRecord).map((item) => ({
          reportId: text(item.reportId), at: instantOf(item.at),
        }))
        const pause = isRecord(source.pause) ? { reason: text(source.pause.reason), at: instantOf(source.pause.at) } : null
        return {
          notifications, pause,
          deliveryHeld: source.deliveryHeld === true || notifications.length > 0,
        }
      }
      const legacyOf = (task, raw) => {
        const arm = isRecord(raw.legacy) ? raw.legacy : recordOf(task.watch)
        const rawKind = text(arm.hookKind) || text(arm.kind)
        const rawState = text(arm.state)
        return {
          hookTitle: text(arm.hookTitle) || text(arm.title) || null,
          hookKind: Object.values(HOOK_KIND).includes(rawKind) ? rawKind : null,
          state: Object.values(HOOK_STATE).includes(rawState) ? rawState : HOOK_STATE.none,
          dueAt: finiteOrNull(arm.dueAt), firedAt: finiteOrNull(arm.firedAt),
        }
      }
      /**
       * The board frame's watch view normalized for rendering. Read-model views carry model 'scheduled' or
       * 'legacy'; an older raw legacy arm (no model) is rendered as the legacy view so upgrades stay read-only.
       */
      function watchViewOf(task) {
        const raw = recordOf(task.watch)
        const model = raw.model === W.models.scheduled ? W.models.scheduled : W.models.legacy
        const instructions = normalizeInstructions(raw.instructions, task)
        if (model === W.models.legacy) {
          const legacy = legacyOf(task, raw)
          return {
            model, watchId: text(raw.watchId) || text(raw.id) || null, statusChip: legacy.state === HOOK_STATE.retired ? STATUS.retired : STATUS.legacy, statusReason: null,
            cadence: null, lastCheck: null, pending: null, instructions, stopRules: [],
            sources: normalizeSources(raw.sources, instructions.lookIn.sources), recentChecks: [], legacy,
          }
        }
        const selectedIds = instructions.lookIn.sources
        const cadenceSource = recordOf(raw.cadence)
        const windowSource = recordOf(cadenceSource.window)
        const cadence = isRecord(raw.cadence) ? {
          label: text(cadenceSource.label), everyMinutes: finiteOrNull(cadenceSource.everyMinutes),
          window: { start: text(windowSource.start), end: text(windowSource.end) },
          timeZone: text(cadenceSource.timeZone), nextCheckAt: finiteOrNull(cadenceSource.nextCheckAt),
        } : null
        const lastSource = recordOf(raw.lastCheck)
        const lastCheck = isRecord(raw.lastCheck) ? {
          at: finiteOrNull(lastSource.at), outcome: text(lastSource.outcome) || OUTCOME.none,
          state: text(lastSource.state) || (lastSource.outcome === OUTCOME.error ? W.runStates.error : W.runStates.succeeded),
          reason: nullable(lastSource.reason),
        } : null
        const chip = [STATUS.active, STATUS.paused, STATUS.stopped, STATUS.starting, STATUS.error].includes(raw.statusChip) ? raw.statusChip : STATUS.error
        return {
          model, watchId: text(raw.watchId) || null, statusChip: chip, statusReason: nullable(raw.statusReason),
          cadence, lastCheck, pending: normalizePending(raw.pending), instructions, stopRules: normalizeStopRules(raw.stopRules),
          sources: normalizeSources(raw.sources, selectedIds), recentChecks: normalizeChecks(raw.recentChecks), legacy: null,
        }
      }

      const cadenceSummary = (watch) => {
        const cadence = watch.cadence
        if (!cadence) return ''
        const window = cadence.window.start && cadence.window.end ? cadence.window.start + W.rangeSeparator + cadence.window.end : null
        return joinText(cadence.label || null, window, cadence.timeZone || null)
      }
      const legacyStateLabel = (t, legacy, clock) => {
        if (legacy.state === HOOK_STATE.fired) return t('watchHookState.fired', { time: clock(legacy.firedAt) ?? t('watchNone') })
        if (legacy.state === HOOK_STATE.armed) return t('watchHookState.armed')
        if (legacy.state === HOOK_STATE.retired) return statusLabel(t, STATUS.retired)
        return t('watchHookState.none')
      }
      function watchLineText(t, watch, clock) {
        if (watch.model === W.models.legacy) {
          const legacy = watch.legacy ?? {}
          const state = legacyStateLabel(t, legacy, clock)
          if (watch.statusChip === STATUS.retired) return joinText(state, legacy.hookTitle)
          if (!legacy.hookKind) return joinText(legacy.hookTitle ? t('watchOldTrigger') : null, legacy.hookTitle, legacy.hookTitle ? state : t('watchUnarmed'))
          return joinText(t('watchLegacyLine', { kind: hookKindLabel(t, legacy.hookKind), state }), legacy.hookTitle)
        }
        let suffix = ''
        if (watch.statusChip === STATUS.active) {
          const next = watch.cadence?.nextCheckAt
          suffix = Number.isFinite(next) ? t('watchNextAt', { time: clock(next) ?? t('watchNone') }) : ''
        } else if (watch.statusChip === STATUS.paused) suffix = t('watchPausedSuffix')
        else if (watch.statusChip === STATUS.stopped) {
          const reason = reasonLabel(t, watch.statusReason)
          suffix = reason ? t('watchStoppedReason', { reason }) : t('watchStoppedSuffix')
        } else if (watch.statusChip === STATUS.error) {
          const reason = reasonLabel(t, watch.statusReason)
          suffix = reason ? joinText(t('watchErrorSuffix'), reason) : t('watchErrorSuffix')
        } else if (watch.statusChip === STATUS.starting) suffix = t('watchStatus.starting')
        return joinText(cadenceSummary(watch), suffix) || statusLabel(t, watch.statusChip)
      }
      const effectiveOutcome = (check) => {
        if (check.state === W.runStates.error) return OUTCOME.error
        return Object.values(OUTCOME).includes(check.outcome) ? check.outcome : OUTCOME.none
      }
      /** What stands for an old trigger's text on a script watch, which no longer runs; undefined for any other. */
      const scriptText = (t, watch) => (watch.statusChip === STATUS.retired ? t('watchRetiredSub')
        : watch.legacy?.hookKind === HOOK_KIND.poll ? t('watchScriptGone') : undefined)
      function lastCheckText(t, watch, clock) {
        if (watch.model === W.models.legacy) return scriptText(t, watch) ?? t('watchLegacyKeep')
        if (!watch.lastCheck) return t('watchNoChecksYet')
        const time = Number.isFinite(watch.lastCheck.at) ? (clock(watch.lastCheck.at) ?? t('watchNone')) : t('watchNone')
        return t('watchLastCheck', { time, result: resultLabel(t, effectiveOutcome(watch.lastCheck)) })
      }
      /** Explicit safe pending states: delivery held while a reply report awaits core delivery, and Stop pending. */
      function PendingLines({ t, watch }) {
        const pending = watch.pending
        if (!pending) return null
        const lines = []
        if (pending.deliveryHeld || pending.notifications.length > 0) lines.push(h('p', { key: 'delivery', className: S.watchPending, 'data-watch-pending': 'delivery-held' }, t('watchDeliveryHeld')))
        if (pending.pause) lines.push(h('p', { key: 'stop', className: S.watchPending, 'data-watch-pending': 'stop-pending' }, t('watchStopPending')))
        return lines.length > 0 ? h(React.Fragment, null, lines) : null
      }
      function detailSubtitle(t, watch) {
        if (watch.model === W.models.legacy) return scriptText(t, watch) ?? t('watchLegacySubtitle')
        if (watch.statusChip === STATUS.stopped) {
          if (watch.statusReason === W.reasons.dropped) return t('watchDetail.dropped')
          const reason = reasonLabel(t, watch.statusReason)
          return reason ? t('watchDetail.stopped', { reason }) : t('watchDetailStoppedNoReason')
        }
        if (watch.statusChip === STATUS.active) return t('watchDetail.active')
        if (watch.statusChip === STATUS.paused) return t('watchDetail.paused')
        if (watch.statusChip === STATUS.starting) return t('watchDetail.starting')
        if (watch.statusChip === STATUS.error) return t('watchDetail.error')
        return statusLabel(t, watch.statusChip)
      }
      const stopLabel = (t, rule) => {
        if (rule.kind === STOP.replyReceived) return t('watchStop.reply_received')
        if (rule.kind === STOP.taskClosed) return rule.detail ? joinText(t('watchStop.task_closed'), rule.detail) : t('watchStop.task_closed')
        if (rule.kind === STOP.dateReached) return rule.detail ? t('watchStop.date_reached', { detail: rule.detail }) : t('watchStop.date_reachedNoDetail')
        return vocabText(t, 'watchStop.', rule.kind, rule.kind)
      }
      const recentChecksOf = (watch) => {
        const ordered = watch.recentChecks.map((check, index) => ({ check, index }))
        ordered.sort((left, right) => {
          const a = Number.isFinite(left.check.checkedAt) ? left.check.checkedAt : null
          const b = Number.isFinite(right.check.checkedAt) ? right.check.checkedAt : null
          if (a !== null && b !== null && a !== b) return b - a
          if (a !== null && b === null) return -1
          if (a === null && b !== null) return 1
          return left.index - right.index
        })
        return ordered.slice(0, W.recentLimit).map(({ check }) => check)
      }
      const replySourceLabel = (watch, id) => {
        const source = watch.sources.find((item) => item.id === id)
        return source ? source.label : id
      }
      const quotedLabel = (value) => h(React.Fragment, null, h(QuoteGlyph, { className: S.quoteMark }), value)

      const SourceChip = ({ t, source }) => h('span', {
        className: classes(S.watchSourceChip, source.health === HEALTH.available ? S.watchSourceOk : S.watchSourceBad),
        'data-selected': source.selected ? 'true' : 'false', 'data-health': source.health,
        'aria-label': joinText(source.label, healthLabel(t, source.health), source.selected ? t('watchSourceSelected') : null),
      }, h('span', null, source.label), h('span', { className: S.watchSourceHealth }, healthLabel(t, source.health)))

      const Evidence = ({ evidence }) => {
        const value = evidence.trim()
        if (W.evidenceHref.test(value)) return h('a', { className: S.watchRunLink, href: value, target: '_blank', rel: 'noopener noreferrer' }, value)
        return h('span', null, value)
      }
      function RunRow({ t, check, watch, view }) {
        const outcome = effectiveOutcome(check)
        const time = Number.isFinite(check.checkedAt) ? (view.clock(check.checkedAt) ?? t('watchNone')) : t('watchNone')
        let note = null
        if (outcome === OUTCOME.found) {
          const reply = check.reply
          note = reply ? h('div', { className: S.watchRunNote },
            h('p', { className: S.watchRunExcerpt }, reply.excerpt),
            h('div', { className: S.watchRunMeta }, joinText(reply.sender, replySourceLabel(watch, reply.source), reply.conversation, reply.receivedAt)),
            reply.evidence ? h('div', { className: S.watchRunMeta }, h(Evidence, { evidence: reply.evidence })) : null
          ) : null
        } else if (outcome === OUTCOME.error) {
          note = h('span', { className: S.watchRunNote }, oneLine(check.reason, W.reasonChars) || t('watchFailureFallback'))
        }
        return h('li', { className: S.watchRun, [HOOK.watchRun]: check.runId || undefined, [HOOK.watchOutcome]: outcome, 'data-outcome': outcome },
          h('time', { className: S.watchRunTime }, time),
          h('span', { className: S.watchRunOutcome }, outcomeLabel(t, outcome)),
          note)
      }

      function ScheduleValue({ t, watch, view }) {
        const cadence = watch.cadence
        if (!cadence) return h('div', { className: S.watchValue }, t('watchNone'))
        const range = cadence.window.start && cadence.window.end ? cadence.window.start + W.rangeSeparator + cadence.window.end : ''
        const next = watch.statusChip === STATUS.paused ? t('watchAfterResume')
          : watch.statusChip === STATUS.active && Number.isFinite(cadence.nextCheckAt) ? t('watchNextCheck', { time: view.clock(cadence.nextCheckAt) ?? t('watchNone') })
          : null
        return h('div', { className: S.watchValue },
          joinText(cadence.label || null, range || null) || t('watchNone'), h('br'),
          cadence.timeZone || null, next ? h(React.Fragment, null, h('br'), next) : null)
      }
      function WatchPanel({ task, view, watch, dropSlot, dropConfirm }) {
        const { t } = view
        const instructions = watch.instructions
        const selectedSources = watch.sources.filter((source) => source.selected)
        const lookup = watch.sources.length > 0 ? watch.sources : instructions.lookIn.sources.map((id) => ({ id, label: id, health: HEALTH.missing, selected: true }))
        const checks = recentChecksOf(watch)
        const controls = []
        if (!view.readOnly) {
          if (watch.statusChip === STATUS.active) {
            controls.push(button(t('watchPause'), () => { if (!view.busy) void view.act(BOARD.owner.watchPause, task) }, {
              key: BOARD.owner.watchPause.name, variant: BOARD.variant.primary, disabled: view.busy, [HOOK.action]: BOARD.action.watchPause,
            }))
          } else if (watch.statusChip === STATUS.paused) {
            controls.push(button(t('watchResume'), () => { if (!view.busy) void view.act(BOARD.owner.watchResume, task) }, {
              key: BOARD.owner.watchResume.name, variant: BOARD.variant.primary, disabled: view.busy, [HOOK.action]: BOARD.action.watchResume,
            }))
          } else if (watch.statusChip === STATUS.stopped) {
            controls.push(button(t('watchStopped'), () => {}, { key: 'stopped', variant: BOARD.variant.outline, disabled: true }))
          }
        }
        return h('section', { className: classes(S.watchPanel, S.enter), [HOOK.watchPanel]: task.id, 'aria-label': t('watchPanelAria') },
          h('div', { className: S.watchPanelTop },
            h('div', { className: S.grow }, h('h3', { className: S.watchPanelTitle }, task.title), h('p', { className: S.watchPanelSub }, detailSubtitle(t, watch)),
              h(PendingLines, { t, watch })),
            h('div', { className: S.watchPanelActions },
              ...controls,
              button(quotedLabel(t('watchEdit')), (event) => view.quote(task, event), { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.watchEdit }),
              !view.readOnly ? dropSlot : null)),
          !view.readOnly ? dropConfirm : null,
          h('div', { className: S.watchFields },
            h('div', { className: S.watchField, [HOOK.watchField]: W.fields.schedule },
              h('span', { className: S.watchLabel }, t('watchSchedule')), h(ScheduleValue, { t, watch, view })),
            h('div', { className: S.watchField, [HOOK.watchField]: W.fields.stopRules },
              h('div', { className: S.watchSectionHead }, h('span', { className: S.watchLabel }, t('watchStopWhen')), h('span', { className: S.watchLabel }, t('watchStopAny'))),
              watch.stopRules.length > 0 ? h('div', { className: S.watchStopRow }, watch.stopRules.map((rule, index) => h('span', {
                key: rule.kind + index, className: classes(S.watchStopTag, rule.met ? S.watchStopMet : S.watchStopUnmet), 'data-met': rule.met ? 'true' : 'false',
              }, stopLabel(t, rule)))) : h('span', { className: S.watchValue }, t('watchNone'))),
            h('div', { className: classes(S.watchField, S.watchFieldWide), [HOOK.watchField]: W.fields.waitFor },
              h('span', { className: S.watchLabel }, t('watchWaitFor')), h('div', { className: S.watchValue }, instructions.waitFor || t('watchNone'))),
            h('div', { className: S.watchField, [HOOK.watchField]: W.fields.lookIn },
              h('span', { className: S.watchLabel }, t('watchWhereToLook')),
              h('div', { className: S.watchValue }, instructions.lookIn.guidance || (selectedSources.length === 0 ? t('watchNone') : null)),
              selectedSources.length > 0 ? h('div', { className: S.watchChips }, selectedSources.map((source) => h(SourceChip, { key: source.id, t, source }))) : null),
            h('div', { className: S.watchField, [HOOK.watchField]: W.fields.replyCriteria },
              h('span', { className: S.watchLabel }, t('watchReplyCriteria')), h('div', { className: S.watchValue }, instructions.replyCriteria || t('watchNone'))),
            h('div', { className: classes(S.watchField, S.watchFieldWide), [HOOK.watchField]: W.fields.note },
              h('span', { className: S.watchLabel }, t('watchYourNote')), h('div', { className: S.watchValue }, instructions.note || t('watchNone'))),
            h('div', { className: classes(S.watchField, S.watchFieldWide), [HOOK.watchField]: W.fields.sources },
              h('span', { className: S.watchLabel }, t('watchConnectedSources')),
              lookup.length > 0 ? h('div', { className: S.watchChips }, lookup.map((source) => h(SourceChip, { key: source.id, t, source }))) : h('span', { className: S.watchValue }, t('watchNoSources'))),
            h('div', { className: classes(S.watchField, S.watchFieldWide), [HOOK.watchField]: W.fields.recentChecks },
              h('div', { className: S.watchSectionHead }, h('h3', null, t('watchRecentChecks')), h('span', { className: S.watchPill }, t('watchEveryRunNewSession'))),
              checks.length > 0
                ? h('ul', { className: S.watchRuns, [HOOK.watchRuns]: true, 'aria-label': t('watchRecentChecks') }, checks.map((check, index) => h(RunRow, { key: check.runId || check.occurrenceAt || index, t, check, watch, view })))
                : h('p', { className: S.watchEmpty }, t('watchNoChecksYet')))),
          h('div', { className: S.watchFoot }, h('span', null, t('watchReadOnlyFoot')), h('span', null, t('watchSilentFoot'))))
      }
      function LegacyPanel({ task, view, watch, dropSlot, dropConfirm }) {
        const { t } = view
        const legacy = watch.legacy ?? {}
        const kind = legacy.hookKind ? hookKindLabel(t, legacy.hookKind) : null
        const due = legacy.state === HOOK_STATE.armed && Number.isFinite(legacy.dueAt) ? t('watchNextAt', { time: view.clock(legacy.dueAt) ?? t('watchNone') }) : null
        const trigger = joinText(legacy.hookTitle, kind, legacyStateLabel(t, legacy, view.clock), due) || t('watchUnarmed')
        return h('section', { className: classes(S.watchPanel, S.enter), [HOOK.watchPanel]: task.id, 'aria-label': t('watchLegacyPanelAria') },
          h('div', { className: S.watchPanelTop },
            h('div', { className: S.grow }, h('h3', { className: S.watchPanelTitle }, task.title), h('p', { className: S.watchPanelSub }, detailSubtitle(t, watch))),
            h('div', { className: S.watchPanelActions },
              button(quotedLabel(t('watchConvert')), (event) => view.quote(task, event), { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.watchConvert }),
              !view.readOnly ? dropSlot : null)),
          !view.readOnly ? dropConfirm : null,
          h('div', { className: S.watchFields },
            h('div', { className: S.watchField, [HOOK.watchField]: W.fields.legacyTrigger },
              h('span', { className: S.watchLabel }, t('watchOldTrigger')), h('div', { className: S.watchValue }, trigger)),
            h('div', { className: S.watchField },
              h('span', { className: S.watchLabel }, t('watchLegacyWhyLabel')), h('div', { className: S.watchValue }, t('watchLegacyWhy'))),
            h('div', { className: classes(S.watchField, S.watchFieldWide) },
              h('span', { className: S.watchLabel }, t('watchLegacyStaysLabel')), h('div', { className: S.watchValue }, t('watchLegacyStays')))))
      }

      /** A watching task's card: title (existing quote button), eye badge, state chip, cadence/last-check lines, then its details. */
      function WatchCard({ task, view, title, extras, onCardClick, dropSlot, dropConfirm }) {
        const { t } = view
        const watch = watchViewOf(task)
        const openKey = BOARD.flip.watch + task.id
        const open = view.flipped(openKey)
        const legacy = watch.model === W.models.legacy
        const muted = watch.statusChip === STATUS.paused || watch.statusChip === STATUS.stopped
        return h(React.Fragment, null,
          h('div', {
            className: classes(S.card, S.watchCard, muted && S.watchMuted),
            [HOOK.watchTone]: watch.statusChip, [HOOK.watchOpen]: open ? 'true' : 'false', 'data-tone': watch.statusChip, onClick: onCardClick,
          },
            h('div', { className: S.watchTop },
              h('div', { className: S.watchTitleRow },
                title,
                h('span', { className: classes(S.badge, S.watchBadge) }, h(IconEyeOutlineRegular, { size: BOARD.smallIcon }), t('watchBadge')),
                h('span', { className: classes(S.chip, S.watchChip), [HOOK.chip]: watch.statusChip }, statusLabel(t, watch.statusChip))),
              h('div', { className: S.watchActions },
                button(t(open ? 'watchHideDetails' : 'watchDetails'), () => view.flip(openKey), {
                  variant: BOARD.variant.outline, 'aria-expanded': open, [HOOK.action]: BOARD.action.watchDetails,
                }))),
            h('p', { className: S.watchLine, [HOOK.watch]: watch.statusChip }, watchLineText(t, watch, view.clock)),
            h('p', { className: S.watchSub }, lastCheckText(t, watch, view.clock)),
            h(PendingLines, { t, watch }),
            extras),
          h(Collapse, { open, attrs: { className: S.watchPanelWrap } },
            legacy ? h(LegacyPanel, { task, view, watch, dropSlot, dropConfirm }) : h(WatchPanel, { task, view, watch, dropSlot, dropConfirm })))
      }

      return { WatchCard, watchViewOf }
    }
    return { part }
  },
})
