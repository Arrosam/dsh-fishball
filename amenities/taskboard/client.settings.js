/**
 * The settings screen: the auto-update model with its privacy note and the Stop pause.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.settings.js',
  factory() {
    function part({ React, h, BOARD, S, HOOK, list, request, button, Notice, Section, Screen }) {
      // ---- Settings ------------------------------------------------------------------------------

      const modelKey = (model) => (model ? JSON.stringify([model.provider, model.model]) : BOARD.offModel)
      const modelText = (model) => [model.providerName ?? model.provider, model.name ?? model.model].join(BOARD.routeSeparator)

      /** Fishball's own DSH models the updater may use, read when the settings screen opens. */
      function useModels() {
        const [models, setModels] = React.useState(undefined)
        React.useEffect(() => {
          const abort = new AbortController()
          void request(BOARD.route.models, undefined, abort.signal).then(({ status, body }) => {
            if (abort.signal.aborted) return
            setModels(status === BOARD.http.ok && body?.ok === true && Array.isArray(body.models) ? { list: body.models } : { failed: true })
          })
          return () => abort.abort()
        }, [])
        return models
      }

      /** The settings screen: the auto-update model with its privacy note and the Stop pause. */
      function Settings({ t, board, write, back, trail, lines }) {
        const models = useModels()
        const id = React.useId()
        const choices = new Map(list(models?.list).map((model) => [modelKey(model), model]))
        const current = board.updater?.model ?? null
        const key = modelKey(current)
        const setting = (payload) => void write.send(BOARD.route.settings, payload, BOARD.settingCopy)
        const pick = (event) => {
          const model = choices.get(event.target.value)
          setting({ updaterModel: model ? { provider: model.provider, model: model.model } : null })
        }
        const settingButton = (label, payload, action) =>
          h('div', null, button(t(label), () => setting(payload), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: action }))
        return h(Screen, { t, title: t('settings'), back, trail, focus: true, lines, extra: { [HOOK.settings]: true } },
          // The section's heading names the picker; the label only ties it to the select (no second heading).
          h(Section, { title: t('updaterModel') },
            h('label', { htmlFor: id, className: S.srOnly }, t('updaterModel')),
            h('select', { id, className: S.select, value: key, disabled: write.busy || models === undefined, onChange: pick, [HOOK.model]: true },
              h('option', { value: BOARD.offModel }, t('updaterOff')),
              // A saved model no longer offered still shows what is saved, but cannot be re-picked.
              current && !choices.has(key) ? h('option', { value: key, disabled: true }, modelText(current)) : null,
              [...choices].map(([value, model]) => h('option', { key: value, value }, modelText(model)))),
            models?.failed ? h(Notice, { text: t('modelsFailed'), error: true }) : null,
            h('p', { className: S.note }, t('updaterPrivacy'))),
          board.paused
            ? h(Section, { title: t('wake.paused'), extra: { [HOOK.paused]: board.paused.reason } },
              h(Notice, { text: t('paused') }),
              settingButton('resume', { resume: true }, BOARD.action.resume))
            : null)
      }
      return { Settings }
    }
    return { part }
  },
})
