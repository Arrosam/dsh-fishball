/** Hosted-child row configuration, backed by one revision-checked owner settings transaction. */
window.__ModuleLoader__.load({
  id: 'fishball-mail-triage',
  factory(require) {
    const React = require('react')
    const { Button, Checkbox, IconChevronRightOutlineRegular, StateDot, Switch } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const ROW = 'fishball-mail-triage'
    const SLOT = 'plugins.row.config'
    const URL = '/api/fishball/mail-triage/settings'
    const MODE = Object.freeze({ off: 'off', shadow: 'shadow', live: 'live' })
    const POLL = Object.freeze({ min: 15, max: 600 })
    const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
    const HOUR_MS = 3_600_000
    const EMPTY = ''
    const DASH = '—'
    const ROUTE_SEP = ' / '
    const ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone')]
    const REQUEST = Object.freeze({ credentials: 'same-origin', cache: 'no-store' })
    const JSON_HEADER = Object.freeze({ 'content-type': 'application/json' })
    const DOT = Object.freeze({ ready: 'done', warning: 'warning', idle: 'idle', error: 'error' })
    const ERRORS = Object.freeze({ 'invalid-settings': 'invalid', 'settings-unavailable': 'unavailable', 'route-unavailable': 'routeUnavailable',
      'revision-conflict': 'conflict', 'excerpt-consent-required': 'required', 'wake-consent-required': 'wakeRequired' })
    const HEALTH = Object.freeze({ ready: 'connected', idle: 'notConnected', auth: 'auth', tls: 'tls', 'rate-limited': 'cooldown',
      'epoch-changed': 'epochChanged', 'storage-pressure': 'storagePressure' })
    const en = {
      status: 'Status', monitoring: 'Monitoring', model: 'Triage model', privacy: 'Wake privacy', digest: 'Daily digest', advanced: 'Advanced', review: 'Review',
      mode: 'Mode', off: 'Off', shadow: 'Shadow', live: 'Live', holding: 'Holding', watch: 'Inbox watch', notConfigured: 'Not configured',
      notConnected: 'Not connected', connected: 'Connected', auth: 'Authentication failed', tls: 'TLS failed', cooldown: 'Cooldown',
      epochChanged: 'Mailbox identity changed', storagePressure: 'Storage pressure', lastScan: 'Last scan', lastClassification: 'Last classification',
      nextProbe: 'Next probe', nextCheck: 'Next check', held: 'Held', oldest: 'Oldest held', overdue: 'Overdue', manual: 'Manual review',
      unconfirmed: 'Unconfirmed', poll: 'Check every (seconds)', account: 'Account', mailbox: 'Mailbox', inbox: 'Inbox', route: 'Provider / model',
      unset: 'Not set', ready: 'Ready', unavailable: 'Unavailable', routeUnavailable: 'Model unavailable', savedUnavailable: 'saved, unavailable',
      catalogEmpty: 'No models', catalogError: 'Catalog unavailable', catalogPartial: 'Catalog incomplete', loading: 'Loading…',
      disclose: 'Send sender, subject, excerpt and rules to {provider}, which may retain them', required: 'Required to save',
      wakeConsent: 'Allow Fishball to receive email headers', wakeCopy: 'Fishball’s model provider sees sender, subject and reason in chat history, never the body.',
      time: 'Time', zone: 'Time zone', quiet: 'Quiet hours', from: 'From', to: 'To', senders: 'Always-wake senders',
      sender: 'Sender address', senderPlaceholder: 'name@example.com', remove: 'Remove', add: 'Add', open: 'Open review', close: 'Close review',
      noBatches: 'No batches', batch: 'Batch', delivery: 'Delivery', entries: 'Entries', important: 'Important', sealed: 'Sealed', accepted: 'Accepted',
      admitted: 'Admitted', unresolved: 'Unconfirmed', dismissed: 'Dismissed', saved: 'Saved', unsaved: 'Unsaved changes',
      blocked: 'Unsaved changes · disclosure not confirmed', savedRoute: 'Saved: {route}', discard: 'Discard', save: 'Save', saving: 'Saving…',
      invalid: 'Invalid settings', conflict: 'Settings changed', wakeRequired: 'Wake privacy required', modelRequired: 'Model required', retry: 'Retry',
    }
    const zh = {
      status: '状态', monitoring: '监控', model: '分拣模型', privacy: '唤醒隐私', digest: '每日摘要', advanced: '高级', review: '审阅',
      mode: '模式', off: '关闭', shadow: '影子', live: '实时', holding: '暂存中', watch: '收件箱监控', notConfigured: '未配置',
      notConnected: '未连接', connected: '已连接', auth: '认证失败', tls: 'TLS 失败', cooldown: '冷却中', epochChanged: '邮箱标识已更改',
      storagePressure: '存储空间不足', lastScan: '最近扫描', lastClassification: '最近分拣', nextProbe: '下次探测', nextCheck: '下次检查',
      held: '暂存', oldest: '最久暂存', overdue: '逾期', manual: '人工审阅', unconfirmed: '未确认', poll: '检查间隔（秒）',
      account: '帐户', mailbox: '邮箱', inbox: '收件箱', route: '提供商 / 模型', unset: '未设置', ready: '就绪', unavailable: '不可用',
      routeUnavailable: '模型不可用', savedUnavailable: '已保存，不可用', catalogEmpty: '无模型', catalogError: '模型目录不可用',
      catalogPartial: '模型目录不完整', loading: '加载中…', disclose: '将发件人、主题、摘录及规则发送给 {provider}，对方可能保留这些信息',
      required: '确认后才能保存', wakeConsent: '允许 Fishball 接收邮件头', wakeCopy: 'Fishball 的模型提供商可以看到聊天记录中的发件人、主题及原因，但看不到正文。',
      time: '时间', zone: '时区', quiet: '免打扰时段', from: '开始', to: '结束', senders: '始终唤醒的发件人', sender: '发件人地址',
      senderPlaceholder: 'name@example.com', remove: '移除', add: '添加', open: '打开审阅', close: '关闭审阅', noBatches: '无批次',
      batch: '批次', delivery: '投递', entries: '条目数', important: '重要邮件', sealed: '已封存', accepted: '已接受', admitted: '已接纳',
      unresolved: '未确认', dismissed: '已忽略', saved: '已保存', unsaved: '未保存的更改', blocked: '未保存的更改 · 尚未确认披露',
      savedRoute: '已保存：{route}', discard: '放弃', save: '保存', saving: '保存中…', invalid: '设置无效', conflict: '设置已更改',
      wakeRequired: '需要确认唤醒隐私', modelRequired: '需要选择模型', retry: '重试',
    }

    const routeKey = route => route ? JSON.stringify([route.provider, route.model]) : EMPTY
    const displayRoute = (route, groups) => {
      const group = groups.find(item => item.id === route.provider)
      const model = group?.models.find(item => item.id === route.model)
      return [group?.name ?? route.provider, model?.name ?? route.model].join(ROUTE_SEP)
    }
    const formValue = settings => ({ ...settings, pollIntervalSeconds: String(settings.pollIntervalSeconds) })
    const numberValue = value => /^\d+$/.test(value) && Number(value) >= POLL.min && Number(value) <= POLL.max
    const fallback = value => value ?? DASH
    const onValue = set => event => set(event.target.value)
    const part = (tag, name, ...children) => h(tag, { className: name }, ...children)
    const action = (text, onClick, props = {}) => h(Button, { type: 'button', size: 'sm', variant: 'outline', onClick, ...props }, text)
    const toggle = (label, checked, onChange, disabled) => h(Switch, { label, checked, onChange, disabled })
    const toggleField = (label, checked, onChange, disabled) => h(Checkbox, { label, checked, onChange, disabled })
    const option = (label, value, disabled = false) => h('option', { value, key: value, disabled }, label)
    const labelText = (label, id) => h('label', { htmlFor: id, className: 'label' }, label)
    const note = (text, role = 'status') => h('p', { className: role === 'alert' ? 'error' : 'caption', role }, text)

    function Field({ label, control, after }) {
      const id = React.useId()
      return part('div', 'field', labelText(label, id), control(id), after)
    }
    const field = (label, control, after) => h(Field, { label, control, after })
    const input = (label, value, change, attrs = {}) => field(label, id =>
      h('input', { className: 'control', id, value, onChange: onValue(change), ...attrs }))
    const select = (label, value, change, options, attrs = {}, after) => field(label, id =>
      h('select', { className: 'control', id, value, onChange: onValue(change), ...attrs }, options), after)
    const readOnly = (label, value) => part('div', 'field', part('span', 'label', label), part('div', 'readonly', value))
    const card = (label, body, end) => part('section', 'card', part('div', 'head', part('h4', 'title', label), end), body)
    const fields = (...children) => part('div', 'fields', ...children)
    const timestamp = (at, zone) => at == null ? DASH : new Intl.DateTimeFormat(undefined, {
      dateStyle: 'short', timeStyle: 'medium', timeZone: zone ?? 'UTC',
    }).format(at)

    function Status({ data, t }) {
      const { status, settings, effectiveMode, routeAvailable, catalog } = data
      const stamp = at => timestamp(at, settings.timeZone)
      const shownMode = t(effectiveMode)
      const holding = effectiveMode === MODE.live && settings.route && !routeAvailable
      const mode = effectiveMode !== settings.mode ? shownMode + ' · ' + t('savedRoute', { route: t(settings.mode) }) :
        holding ? shownMode + ' · ' + t('holding') : shownMode
      const watch = status.configured ? t(HEALTH[status.watch] ?? 'unavailable') : t('notConfigured')
      const model = settings.route ? t(routeAvailable ? (status.model === 'idle' ? 'ready' : status.model === 'ready' ? 'ready' : 'holding') : 'unavailable') +
        ' · ' + displayRoute(settings.route, catalog.providers) : t('unset')
      const facts = [
        ['mode', mode, holding ? DOT.warning : effectiveMode === MODE.off ? DOT.idle : DOT.ready],
        ['watch', watch, status.watch === 'ready' ? DOT.ready : status.watch === 'idle' ? DOT.idle : DOT.warning],
        ['model', model, settings.route ? (!routeAvailable ? DOT.error : status.model === 'idle' || status.model === 'ready' ? DOT.ready : DOT.warning) : DOT.idle],
        ...(status.nextModelAt == null ? [] : [['nextProbe', stamp(status.nextModelAt)]]),
        ...(status.nextPollAt == null || status.watch === 'ready' ? [] : [['nextCheck', stamp(status.nextPollAt)]]),
        ['lastScan', stamp(status.lastScanAt)], ['lastClassification', stamp(status.lastClassificationAt)],
      ]
      const age = status.oldestHeldAt == null ? DASH : new Intl.NumberFormat(undefined, { style: 'unit', unit: 'hour', maximumFractionDigits: 1 })
        .format(Math.max(0, Date.now() - status.oldestHeldAt) / HOUR_MS)
      const counts = [['held', status.held], ['oldest', age], ['overdue', fallback(status.overdue)],
        ['manual', status.manualReview], ['unconfirmed', status.unconfirmed]]
      return card(t('status'), h(React.Fragment, null,
        part('dl', 'facts', facts.map(([key, value, state]) => h(React.Fragment, { key }, h('dt', null, t(key)),
          h('dd', null, state && h(StateDot, { state }), value)))),
        part('div', 'counts', counts.map(([key, value]) => h('div', { className: 'count', key, 'data-warn': key === 'overdue' && value > 0 },
          h('b', null, value), h('span', null, t(key)))))))
    }

    function ModelCard({ t, data, draft, replace, busy, blocked }) {
      const groups = data.catalog.providers
      const saved = data.settings.route
      const route = draft.route
      const key = routeKey(route)
      const savedKey = routeKey(saved)
      const missing = saved && !data.routeAvailable
      const selectedMissing = missing && key === savedKey
      const provider = groups.find(group => group.id === route?.provider)?.name ?? route?.provider
      const pick = value => {
        const [provider, model] = value ? JSON.parse(value) : []
        replace({ route: value ? { provider, model } : null, excerptConsent: value === savedKey && data.settings.excerptConsent })
      }
      const options = [option(t('unset'), EMPTY), ...(missing ? [option(displayRoute(saved, groups) + ' (' + t('savedUnavailable') + ')', savedKey, true)] : []),
        ...groups.map(group => h('optgroup', { key: group.id, label: group.name }, group.models.map(model => {
          const value = routeKey({ provider: group.id, model: model.id })
          return missing && value === savedKey ? null : option(group.name + ROUTE_SEP + model.name, value)
        }))) ]
      const catalogNote = { empty: 'catalogEmpty', error: 'catalogError', partial: 'catalogPartial' }[data.catalog.status]
      return card(t('model'), h(React.Fragment, null,
        select(t('route'), key, pick, options, { disabled: busy, 'aria-invalid': Boolean(selectedMissing) },
          key !== savedKey ? note(t('savedRoute', { route: saved ? displayRoute(saved, groups) : t('unset') })) : null),
        catalogNote ? note(t(catalogNote)) : null,
        route ? h('div', { className: 'ack', 'data-invalid': blocked },
          toggleField(t('disclose', { provider }), draft.excerptConsent, checked => replace({ excerptConsent: checked }), busy),
          blocked ? note(t('required'), 'alert') : null) : null))
    }

    function ZoneField({ label, value, change, disabled, invalid }) {
      const zones = value && !ZONES.includes(value) ? [value, ...ZONES] : ZONES
      return select(label, value ?? EMPTY, next => change(next || null), [option(DASH, EMPTY), ...zones.map(zone => option(zone, zone))],
        { disabled, 'aria-invalid': invalid })
    }

    function Advanced({ t, draft, replace, zone, busy }) {
      const [open, setOpen] = React.useState(false)
      const [address, setAddress] = React.useState(EMPTY)
      const addInput = React.useRef(null)
      const id = React.useId()
      const quiet = draft.quietHours
      const adjust = props => replace({ quietHours: { ...quiet, ...props } })
      const list = draft.alwaysWakeSenders
      const add = () => {
        if (!address || !addInput.current?.reportValidity()) return
        replace({ alwaysWakeSenders: [...new Set([...list, address])] })
        setAddress(EMPTY)
        addInput.current.focus()
      }
      return part('section', 'card', part('div', 'head', h('button', { type: 'button', className: 'fold', 'aria-expanded': open,
        'aria-controls': id, onClick: () => setOpen(!open) }, h(IconChevronRightOutlineRegular, { size: 12 }), t('advanced'))),
      h('div', { className: 'advanced', id, hidden: !open },
        part('div', 'head', part('span', 'label', t('quiet')), toggle(t('quiet'), quiet.enabled, enabled => adjust({ enabled }), busy)),
        fields(input(t('from'), quiet.from, from => adjust({ from }), { disabled: busy, 'aria-invalid': !TIME.test(quiet.from) }),
          input(t('to'), quiet.to, to => adjust({ to }), { disabled: busy, 'aria-invalid': !TIME.test(quiet.to) || quiet.enabled && quiet.from === quiet.to }),
          zone),
        part('div', 'divider'), part('div', 'field', part('span', 'label', t('senders')),
          part('div', 'list', list.map(sender => h('div', { className: 'list-item', key: sender },
            h('input', { className: 'control', 'aria-label': t('sender'), type: 'email', value: sender, readOnly: true }),
            action(t('remove'), () => replace({ alwaysWakeSenders: list.filter(item => item !== sender) }), { disabled: busy, 'aria-label': t('remove') + ': ' + sender }))),
          part('div', 'list-item', h('input', { ref: addInput, className: 'control', 'aria-label': t('sender'), type: 'email',
            placeholder: t('senderPlaceholder'), value: address, disabled: busy, onChange: onValue(setAddress),
            onKeyDown(event) { if (event.key === 'Enter') { event.preventDefault(); add() } } }),
          action(t('add'), add, { disabled: busy || !address }))))))
    }

    function Review({ data, t, refresh }) {
      const [open, setOpen] = React.useState(false)
      const batches = data.status.review
      return card(t('review'), !open ? null : !batches.length ? note(t('noBatches')) : h('table', null,
        h('thead', null, h('tr', null, ['batch', 'time', 'mode', 'entries', 'delivery'].map(key => h('th', { key, scope: 'col' }, t(key))))),
        h('tbody', null, batches.map(batch => h('tr', { key: batch.id }, h('td', null, h('code', null, batch.id)),
          h('td', null, timestamp(batch.at, data.settings.timeZone)), h('td', null, t(batch.kind)), h('td', null, batch.count),
          h('td', null, t(batch.delivery)))))),
      action(t(open ? 'close' : 'open'), () => { if (!open) refresh(); setOpen(!open) }, { 'aria-expanded': open }))
    }

    async function exchange(options) {
      const response = await fetch(URL, { ...REQUEST, ...options })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(ERRORS[result.code] ?? 'unavailable')
      return result
    }

    function SettingsPage({ t }) {
      const [data, setData] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [reset, setReset] = React.useState(0)
      const [reload, setReload] = React.useState(0)
      React.useEffect(() => {
        const controller = new AbortController()
        exchange({ signal: controller.signal }).then(value => {
          if (!controller.signal.aborted) { setData(value); setDraft(formValue(value.settings)) }
        }, () => { if (!controller.signal.aborted) setError('unavailable') })
        return () => controller.abort()
      }, [reload])
      if (!data || !draft) return part('div', 'mail-triage-ui', card(t('status'), note(t(error || 'loading')),
        error && action(t('retry'), () => { setError(null); setReload(value => value + 1) })))
      const dirty = JSON.stringify(draft) !== JSON.stringify(formValue(data.settings))
      const routeChanged = routeKey(draft.route) !== routeKey(data.settings.route)
      const enabling = draft.mode === MODE.live && data.settings.mode !== MODE.live
      const blocked = draft.route && (routeChanged || enabling) && !draft.excerptConsent
      const zoneMissing = !draft.timeZone && (draft.digestEnabled || draft.quietHours.enabled || draft.mode !== MODE.off && data.status.configured)
      const invalid = !numberValue(draft.pollIntervalSeconds) || !TIME.test(draft.digestTime) || zoneMissing ||
        !TIME.test(draft.quietHours.from) || !TIME.test(draft.quietHours.to) || draft.quietHours.enabled && draft.quietHours.from === draft.quietHours.to
      const invalidLive = enabling && (!draft.wakeConsent ? 'wakeRequired' : !draft.route ? 'modelRequired' : null)
      const replace = delta => { setError(null); setDraft(current => ({ ...current, ...delta })) }
      const zone = h(ZoneField, { label: t('zone'), value: draft.timeZone, change: timeZone => replace({ timeZone }), disabled: busy, invalid: zoneMissing })
      // Refresh health without rebasing an in-progress settings transaction onto another owner's revision.
      const refresh = () => exchange().then(value => setData(current => value.settings.revision === current.settings.revision ? value : current), () => {})
      const discard = () => {
        setDraft(formValue(data.settings)); setReset(value => value + 1)
        if (error === 'conflict') setReload(value => value + 1)
        setError(null)
      }
      const save = async event => {
        event.preventDefault()
        if (!dirty || busy || blocked || invalid || invalidLive) return
        setBusy(true); setError(null)
        try {
          const { settings } = await exchange({ method: 'POST', headers: JSON_HEADER,
            body: JSON.stringify({ ...draft, pollIntervalSeconds: Number(draft.pollIntervalSeconds) }) })
          setDraft(formValue(settings))
          setData(current => ({ ...current, settings, routeAvailable: routeChanged ? Boolean(settings.route) : current.routeAvailable }))
          void refresh()
        } catch (failure) { setError(failure.message in en ? failure.message : 'unavailable') }
        finally { setBusy(false) }
      }
      const feedback = error || invalidLive || (blocked ? 'blocked' : dirty && invalid ? 'invalid' : busy ? 'saving' : dirty ? 'unsaved' : 'saved')
      return h('form', { className: 'mail-triage-ui', noValidate: true, onSubmit: save },
        h(Status, { data, t }),
        card(t('monitoring'), h(React.Fragment, null,
          fields(select(t('mode'), draft.mode, mode => replace({ mode }), Object.values(MODE).map(mode => option(t(mode), mode,
            mode === MODE.live && !data.allowLive)), { disabled: busy }),
          input(t('poll'), draft.pollIntervalSeconds, pollIntervalSeconds => replace({ pollIntervalSeconds }),
            { type: 'number', ...POLL, step: 1, disabled: busy, 'aria-invalid': !numberValue(draft.pollIntervalSeconds) })),
          fields(readOnly(t('account'), data.status.account ?? t('unset')), readOnly(t('mailbox'), t('inbox'))))),
        h(ModelCard, { data, draft, replace, busy, blocked, t }),
        card(t('privacy'), part('div', 'ack', toggleField(t('wakeConsent'), draft.wakeConsent, wakeConsent => replace({ wakeConsent }), busy),
          part('p', 'caption', t('wakeCopy')))),
        card(t('digest'), fields(input(t('time'), draft.digestTime, digestTime => replace({ digestTime }),
          { inputMode: 'numeric', disabled: busy, 'aria-invalid': !TIME.test(draft.digestTime) }),
        (draft.digestEnabled || zoneMissing) ? zone : null, h('div')), toggle(t('digest'), draft.digestEnabled, digestEnabled => replace({ digestEnabled }), busy)),
        h(Advanced, { key: reset, t, draft, replace, zone, busy }),
        h(Review, { data, t, refresh }),
        part('div', 'actions', note(t(feedback), error || invalidLive || blocked || dirty && invalid ? 'alert' : 'status'),
          action(t('discard'), discard, { disabled: busy || !dirty }),
          h(Button, { type: 'submit', size: 'sm', variant: 'primary', disabled: busy || !dirty || Boolean(blocked || invalid || invalidLive) }, t('save'))))
    }

    function Config({ ctx, view }) {
      React.useSyncExternalStore(listener => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot())
      return view === 'page' ? h(SettingsPage, { t: ctx.locale.bind(ROW) }) : null
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(ROW, { en, zh }))
      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.appendChild(style)
        return () => style.remove()
      })
      ctx.effect(() => ctx.slots.inject(SLOT, () => {
        const keys = [ROW + '#' + ROW, 'fishball-amenities#' + ROW]
        const remove = keys.map(key => ctx.slots.register({ name: SLOT, key, locale: ROW }, props => h(Config, { ...props, ctx })))
        return () => remove.forEach(dispose => dispose())
      }))
    }

    // Native controls and DSH tokens on the same card grid as the approved row mockup.
    const css = '.mail-triage-ui{display:grid;gap:16px;min-width:0}' +
      '.mail-triage-ui .card{display:grid;gap:12px;min-width:0;padding:14px 16px;border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);box-shadow:inset 0 0 0 .5px var(--dsw-alias-settings-card-stroke)}' +
      '.mail-triage-ui .head,.mail-triage-ui .actions,.mail-triage-ui .list-item{display:flex;align-items:center;gap:8px}' +
      '.mail-triage-ui .head{min-height:28px;justify-content:space-between}' +
      '.mail-triage-ui .title,.mail-triage-ui .label{margin:0;font:var(--dsw-font-xs-strong-13);color:var(--dsw-alias-label-primary)}' +
      '.mail-triage-ui .field,.mail-triage-ui .fields,.mail-triage-ui .list,.mail-triage-ui .advanced:not([hidden]){display:grid;gap:12px;min-width:0}' +
      '.mail-triage-ui .field{gap:6px}.mail-triage-ui .list{gap:8px}.mail-triage-ui .fields{grid-template-columns:repeat(auto-fit,minmax(min(100%, 160px),1fr))}' +
      '.mail-triage-ui .control{box-sizing:border-box;width:100%;min-width:0;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}' +
      '.mail-triage-ui .control[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}' +
      '.mail-triage-ui :is(.control,.fold):focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}' +
      '.mail-triage-ui .readonly{min-height:34px;display:flex;align-items:center;overflow-wrap:anywhere;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}' +
      '.mail-triage-ui :is(.caption,.error){margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}' +
      '.mail-triage-ui .error{color:var(--dsw-alias-state-error-primary)}.mail-triage-ui .ack{display:grid;gap:4px}.mail-triage-ui .ack :is(.caption,.error){padding-inline-start:22px}' +
      '.mail-triage-ui .ack[data-invalid=true] [role=checkbox]{outline:1px solid var(--dsw-alias-state-error-primary);outline-offset:1px}' +
      '.mail-triage-ui .facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 24px;margin:0;font:var(--dsw-font-xs-13)}' +
      '.mail-triage-ui .facts dt,.mail-triage-ui .count span{color:var(--dsw-alias-label-tertiary)}.mail-triage-ui .facts dd{margin:0;display:flex;align-items:center;gap:6px;overflow-wrap:anywhere}' +
      '.mail-triage-ui .counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,96px),1fr));gap:12px}.mail-triage-ui .count{display:grid;gap:2px;padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}' +
      '.mail-triage-ui .count b{font-size:18px;line-height:26px;font-weight:500}.mail-triage-ui .count span{font:var(--dsw-font-xxs-12)}.mail-triage-ui .count[data-warn=true] b{color:var(--dsw-alias-state-warn-primary)}' +
      '.mail-triage-ui .fold{display:flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:inherit;font:var(--dsw-font-xs-strong-13);cursor:pointer}.mail-triage-ui .fold[aria-expanded=true] svg{transform:rotate(90deg)}' +
      '.mail-triage-ui .divider{height:.5px;background:var(--dsw-alias-border-l3)}.mail-triage-ui .actions{justify-content:flex-end;flex-wrap:wrap}.mail-triage-ui .actions p{margin-inline-end:auto}' +
      '.mail-triage-ui table{width:100%;border-collapse:collapse;font:var(--dsw-font-xxs-12);text-align:start;overflow-wrap:anywhere}.mail-triage-ui :is(td,th){padding:6px;text-align:start;border-top:.5px solid var(--dsw-alias-border-l3)}'
    return { default: { name: ROW, inject: ['slots', 'locale'], apply } }
  },
})
