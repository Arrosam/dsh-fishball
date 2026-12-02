/** Standalone frame: no native DSH session, client runtime, or owner shell. */
const FRAME = Object.freeze({
  root: 'task-board', redeem: 'redeem', access: 'access', pollMs: 2000, requestMs: 15000,
  marker: Object.freeze({ 'Content-Type': 'application/json', 'X-Fishball-Board': '1' }),
  unauthorized: 401, conflict: 409,
  ready: 'fishball-board:ready', admit: 'fishball-board:admit', admitted: 'fishball-board:admitted',
  failed: 'fishball-board:failed', expired: 'fishball-board:expired',
})
const METHOD = Object.freeze({ view: 'view', approve: 'approve', sendBack: 'sendBack', feedback: 'feedback', reminder: 'reminder', drop: 'drop', reopen: 'reopen' })
const STATUS = Object.freeze({
  awaiting_review: 'Awaiting review', in_progress: 'In progress', blocked: 'Blocked',
  watching: 'Watching', todo: 'To do', done: 'Done', dropped: 'Dropped',
})
const CLOSED = Object.freeze(['done', 'dropped'])
const HOOK = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
const REMINDER = Object.freeze({
  passive: 'passive', due: 'due', suspended: 'suspended', upsert: 'upsert', cancel: 'cancel', acknowledge: 'acknowledge',
  once: 'at', interval: 'every_seconds', daily: 'daily', minSeconds: 60, labelChars: 120,
  offset: /(?:Z|[+-]\d{2}:\d{2})$/i,
  state: Object.freeze({ scheduled: 'Scheduled', finished: 'Finished', due: 'Due', suspended: 'Suspended' }),
  kind: Object.freeze({ active: 'Active', passive: 'Passive' }),
  timing: Object.freeze({ at: 'Once', every_seconds: 'Repeat by interval', daily: 'Daily' }),
})
const LIMIT = Object.freeze({ instructionChars: 500, feedbackChars: 500, progressMax: 100 })
const COPY = Object.freeze({
  title: 'Task board', waiting: 'Waiting for Task board access…', loading: 'Loading tasks…',
  unavailable: 'Task board unavailable.', expired: 'Task board access expired. Open the board again.',
  offline: 'Could not refresh the board. Trying again…', empty: 'No tasks.', summary: 'Tasks by status',
  counts: (total, open) => total + ' total · ' + open + ' unfinished',
  group: (status, count) => status + ' (' + count + ')', average: 'Average progress', progress: 'Progress',
  details: 'Task details', parent: 'Parent task:', reason: 'Reason:', blockedBy: 'Blocked by:', unresolved: '(dropped; still unresolved)',
  unblockAt: 'Unblock at:', hookUnavailable: 'Unblock condition unavailable.', requiresFeedback: 'User feedback required.',
  nativeFeedback: 'Respond to the original prompt in the attached session.',
  review: 'Task review', whatToReview: 'What to review:', resultSummary: 'Result summary:', legacy: 'Legacy review.',
  approvalBlocked: 'Fishball must submit a fresh review before this task can be approved.',
  approve: 'Approve', sendBack: 'Send back', reply: 'Reply', feedback: 'Feedback',
  drop: 'Drop', dropTask: 'Drop task', dropConfirm: 'Drop this task? Its sessions are stopped and handed back to you. Its history is kept.',
  reopen: 'Reopen', reopenTask: 'Reopen task', instruction: 'Why reopen / how to continue (required)',
  cancel: 'Cancel', save: 'Save', reminders: 'Reminders', addReminder: 'Add passive reminder', editReminder: 'Edit reminder',
  removeReminder: 'Remove reminder', acknowledge: 'Acknowledge', label: 'Reminder label', timing: 'Timing',
  once: 'ISO date and time with an explicit offset or Z', interval: 'Interval in seconds (minimum ' + REMINDER.minSeconds + ')',
  time: 'Local time', zone: 'IANA time zone', invalidForm: 'Check the required fields and timing.',
  daily: (time, zone) => 'Daily at ' + time + ' (' + zone + ')', every: (seconds) => 'Every ' + seconds + ' seconds', next: (time) => 'Next: ' + time,
  saving: 'Saving…', saved: 'Board updated.', partialClose: 'Board updated, but some sessions could not be stopped.',
  refreshAfterWrite: 'The board could not be refreshed. Wait for the current board before trying again.',
  unconfirmed: 'Could not confirm the change. Check the current board before trying again.',
  stale: 'The board changed. Check the latest task before trying again.',
  refuses: Object.freeze({
    'invalid-input': 'The board rejected the input. Check the fields and try again.',
    'limit-reached': 'This task has reached its reminder limit.',
    REVIEW_UNAVAILABLE: 'The attached work could not be verified. The review has not been decided.',
    REVIEW_STALE: 'This review changed or became stale. Check the current card before trying again.',
    HOOK_STALE: 'This feedback request changed. Check the current task before trying again.',
  }),
})

// Dynamic values become text nodes or form values, never HTML, URLs, selectors, or executable attributes.
function el(tag, className, ...children) {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children.filter((item) => item != null))
  return node
}
const list = (value) => Array.isArray(value) ? value : []
const isClosed = ({ status }) => CLOSED.includes(status)
const canRemind = (task) => !task.hold && !isClosed(task) && task.status !== 'awaiting_review'
const progress = (value) => Number.isFinite(value) ? Math.max(0, Math.min(LIMIT.progressMax, value)) : 0
const actionKey = (method, subject) => JSON.stringify([method, subject])
const copyFor = (map, value) => Object.hasOwn(map, value) ? map[value] : undefined
const parts = (...values) => values.filter(Boolean).join(' · ')

function button(label, onClick, className, type = 'button') {
  const control = el('button', className, label)
  control.type = type
  if (onClick) control.addEventListener('click', onClick)
  return control
}
function fact(label, value) {
  return value ? el('p', 'fact', el('strong', '', label), ' ', value) : null
}
function notice() {
  const line = el('p', 'notice')
  line.setAttribute('role', 'status')
  return line
}
function meter(label, value) {
  const bar = el('meter')
  bar.max = LIMIT.progressMax
  bar.value = value
  bar.setAttribute('aria-label', label)
  return el('div', 'progress', label, bar, value + '%')
}
function disclosure(label, ...children) {
  return el('details', '', el('summary', '', label), ...children)
}
function syncChildren(parent, nodes) {
  // Keep unchanged siblings mounted so background polls don't reset controls or disclosures.
  let cursor = parent.firstChild
  for (const node of nodes) {
    if (node === cursor) cursor = cursor.nextSibling
    else parent.insertBefore(node, cursor)
  }
  while (cursor) {
    const next = cursor.nextSibling
    cursor.remove()
    cursor = next
  }
}
function formatInstant(value, timeZone) {
  const instant = typeof value === 'string' ? Date.parse(value) : value
  if (!Number.isFinite(instant)) return ''
  const options = { dateStyle: 'medium', timeStyle: 'short' }
  try { return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(instant) }
  catch { return new Intl.DateTimeFormat(undefined, options).format(instant) }
}

function field(label, control) {
  return el('label', 'field', el('span', '', label), control)
}
function input(value = '', options) {
  return Object.assign(el('input'), { required: true, ...options, value })
}
function textFields(label, name, maxLength, multiline = false) {
  const control = multiline ? Object.assign(el('textarea'), { required: true, maxLength }) : input('', { maxLength })
  return { fields: [field(label, control)], read: () => control.value.trim() ? { [name]: control.value.trim() } : null }
}
function reminderFields(reminder) {
  const k = REMINDER
  const timing = reminder?.timing
  const label = input(reminder?.label, { maxLength: k.labelChars })
  const kind = el('select')
  for (const [value, title] of Object.entries(k.timing)) kind.append(Object.assign(el('option', '', title), { value }))
  kind.value = timing?.daily ? k.daily : timing?.every_seconds ? k.interval : k.once
  const once = input(typeof timing?.at === 'number' ? new Date(timing.at).toISOString() : timing?.at)
  const seconds = input(timing?.every_seconds, { type: 'number', min: k.minSeconds })
  const time = input(timing?.daily?.time, { type: 'time' })
  const zone = input(timing?.daily?.timeZone)
  const options = {
    [k.once]: [field(COPY.once, once)], [k.interval]: [field(COPY.interval, seconds)],
    [k.daily]: [field(COPY.time, time), field(COPY.zone, zone)],
  }
  const selection = el('div', 'field-set')
  const showTiming = () => selection.replaceChildren(...options[kind.value])
  kind.addEventListener('change', showTiming)
  showTiming()
  const readTiming = () => {
    switch (kind.value) {
      case k.once: {
        const at = once.value.trim()
        return k.offset.test(at) && Number.isFinite(Date.parse(at)) ? { at } : null
      }
      case k.interval: {
        const value = Number(seconds.value)
        return Number.isSafeInteger(value) && value >= k.minSeconds ? { every_seconds: value } : null
      }
      case k.daily: return time.value && zone.value.trim() ? { daily: { time: time.value, timeZone: zone.value.trim() } } : null
    }
  }
  return { fields: [field(COPY.label, label), field(COPY.timing, kind), selection], read: () => {
    const value = readTiming()
    return label.value.trim() && value ? { action: k.upsert, id: reminder?.id, label: label.value.trim(), timing: value } : null
  } }
}
function reminderText({ timing }, clock) {
  if (timing?.daily) return COPY.daily(timing.daily.time, timing.daily.timeZone)
  if (timing?.every_seconds) return COPY.every(timing.every_seconds)
  return clock(timing?.at)
}

function createView(root, send) {
  const heading = el('h1', '', COPY.title)
  heading.tabIndex = -1
  const connection = notice()
  const outcome = notice()
  const counts = el('p', 'counts')
  const segments = el('div', 'segments')
  segments.setAttribute('role', 'group')
  segments.setAttribute('aria-label', COPY.summary)
  const overall = el('div', 'overall')
  const compact = el('div', 'summary', counts, segments, overall)
  const empty = el('p', 'notice', COPY.empty)
  const groups = el('div', 'groups')
  const board = el('div', '', compact, empty, groups)
  board.hidden = true
  root.replaceChildren(heading, connection, outcome, board)

  const sections = new Map()
  const cards = new Map()
  let editor
  let busy = false
  let current = false
  let rebaseDraft = false
  let summaryKey

  function notify(text, error = false) {
    outcome.classList.toggle('error', error)
    outcome.textContent = text
  }
  function focusCard(card, key) {
    const group = sections.get(card.status)
    if (!group.details.open) group.details.firstChild.focus({ preventScroll: true })
    else (card.buttons.get(key) ?? card.title).focus({ preventScroll: true })
  }
  function closeEditor(restoreFocus) {
    if (!editor) return
    const { form, task, key } = editor
    editor = undefined
    rebaseDraft = false
    form.remove()
    const card = cards.get(task.id)
    card?.buttons.get(key)?.setAttribute('aria-expanded', 'false')
    if (restoreFocus && card) focusCard(card, key)
  }
  function openEditor(task, key, method, label, { fields, read }, base) {
    if (busy) return
    if (editor?.task.id === task.id && editor.key === key) return closeEditor(true)
    closeEditor(false)
    const card = cards.get(task.id)
    const form = el('form', 'editor', ...fields, el('div', 'actions',
      button(COPY.cancel, () => { if (!busy) closeEditor(true) }), button(label, null, 'primary', 'submit')))
    editor = { key, task, form }
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (busy) return
      const values = read()
      if (!values) return notify(COPY.invalidForm, true)
      void act(editor.task, method, { ...base, ...values })
    })
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        closeEditor(true)
      }
    })
    card.slots.get(key).append(form)
    card.buttons.get(key).setAttribute('aria-expanded', 'true')
    form.querySelector('input, textarea, select, .primary')?.focus({ preventScroll: true })
    notify('')
  }
  async function act(task, method, fields) {
    if (busy || !current) return
    busy = true
    board.setAttribute('aria-busy', 'true')
    notify(COPY.saving)
    try {
      const { result, refreshed } = await send(method, { taskId: task.id, expectedVersion: task.version, ...fields })
      if (result?.ok) {
        closeEditor(true)
        notify(result.sessions?.some(({ outcome: value }) => value === 'failed') ? COPY.partialClose : COPY.saved)
      } else if (result) {
        // Keep the typed draft on conflict, but retry only against a fresh version of that same action.
        if (result.status === FRAME.conflict && editor) {
          if (refreshed) editor.task = cards.get(editor.task.id).task
          else rebaseDraft = true
        }
        notify(copyFor(COPY.refuses, result.code) ?? (result.status === FRAME.conflict ? COPY.stale : COPY.unconfirmed), true)
      }
      if (result && !refreshed) status(COPY.refreshAfterWrite)
    } finally {
      busy = false
      board.removeAttribute('aria-busy')
    }
  }

  function renderCard(task, timeZone, parent, dependency, signature) {
    const buttons = new Map()
    const slots = new Map()
    const clock = (value) => formatInstant(value, timeZone)
    const direct = (method, label, fields, subject) => {
      const control = button(label, () => { void act(task, method, fields) })
      buttons.set(actionKey(method, subject), control)
      return control
    }
    const edit = (method, label, submit, fields, base, subject) => {
      const key = actionKey(method, subject)
      const control = button(label, () => openEditor(task, key, method, submit, fields(), base))
      control.setAttribute('aria-expanded', 'false')
      const slot = el('div', 'editor-slot')
      buttons.set(key, control)
      slots.set(key, slot)
      return [control, slot]
    }
    const title = el('h3', '', task.title)
    title.tabIndex = -1
    const closed = isClosed(task)
    const node = el('li', closed ? 'card condensed' : 'card', el('div', 'card-heading', title))
    const close = closed
      ? edit(METHOD.reopen, COPY.reopenTask, COPY.reopen, () => textFields(COPY.instruction, 'instruction', LIMIT.instructionChars))
      : edit(METHOD.drop, COPY.dropTask, COPY.drop, () => ({ fields: [el('p', 'fact', COPY.dropConfirm)], read: () => ({}) }))
    node.firstChild.append(close[0])
    node.append(close[1])
    if (!closed) node.append(meter(COPY.progress, progress(task.progress)))
    if (task.status === 'awaiting_review' && task.review?.id) {
      const { id: reviewId, whatToReview, resultSummary, approvalBlocked, legacy } = task.review
      const approval = direct(METHOD.approve, COPY.approve, { reviewId }, reviewId)
      approval.disabled = Boolean(approvalBlocked)
      const [sendBack, slot] = edit(METHOD.sendBack, COPY.sendBack, COPY.sendBack,
        () => textFields(COPY.feedback, 'feedback', LIMIT.feedbackChars, true), { reviewId }, reviewId)
      node.append(el('section', 'review', el('h4', '', COPY.review), fact(COPY.whatToReview, whatToReview), fact(COPY.resultSummary, resultSummary),
        legacy ? el('p', 'fact', COPY.legacy) : null, approvalBlocked ? el('p', 'fact', COPY.approvalBlocked) : null,
        el('div', 'actions', approval, sendBack), slot))
    }
    if (task.block) {
      const { hook, reason } = task.block
      const block = el('div', 'block', fact(COPY.reason, reason))
      const details = hook?.kind === HOOK.time ? fact(COPY.unblockAt, clock(hook.at))
        : hook?.kind === HOOK.dependency ? fact(COPY.blockedBy, dependency)
          : hook?.kind === HOOK.feedback ? el('p', 'fact', COPY.requiresFeedback, hook.native ? ' ' + COPY.nativeFeedback : '') : null
      block.append(details ?? el('p', 'fact', COPY.hookUnavailable))
      if (hook?.kind === HOOK.feedback && !hook.native && hook.requestId) {
        block.append(...edit(METHOD.feedback, COPY.reply, COPY.reply, () => textFields(COPY.feedback, 'feedback', LIMIT.feedbackChars, true),
          { requestId: hook.requestId }, hook.requestId))
      }
      node.append(block)
    }
    const reminders = list(task.reminders)
    const editable = canRemind(task)
    const information = [fact(COPY.parent, parent), task.note ? el('p', 'fact', task.note) : null]
    if (reminders.length || editable) {
      const area = el('section', 'reminders', el('h4', '', COPY.reminders))
      for (const reminder of reminders) {
        const state = editable ? reminder.state : REMINDER.suspended
        const next = state !== REMINDER.suspended && clock(reminder.nextAt)
        const row = el('div', 'reminder', el('strong', '', reminder.label), el('span', 'fact', parts(
          copyFor(REMINDER.kind, reminder.kind), copyFor(REMINDER.state, state), reminderText(reminder, clock), next ? COPY.next(next) : null)))
        if (reminder.kind === REMINDER.passive) {
          const { id } = reminder
          const reminderAction = (action, label) => direct(METHOD.reminder, label, { action, id }, actionKey(action, id))
          const editing = editable ? edit(METHOD.reminder, COPY.editReminder, COPY.save, () => reminderFields(reminder), {}, id) : []
          row.append(el('div', 'actions', state === REMINDER.due ? reminderAction(REMINDER.acknowledge, COPY.acknowledge) : null,
            editing[0], reminderAction(REMINDER.cancel, COPY.removeReminder)))
          if (editing[1]) row.append(editing[1])
        }
        area.append(row)
      }
      if (editable) area.append(...edit(METHOD.reminder, COPY.addReminder, COPY.save, () => reminderFields()))
      information.push(area)
    }
    const more = closed && information.some(Boolean) ? disclosure(COPY.details, ...information) : null
    if (more) node.append(more)
    else for (const info of information.filter(Boolean)) node.append(info)
    return { node, task, title, buttons, slots, more, status: task.status, signature }
  }

  function section(status, label) {
    const rows = el('ul', 'tasks')
    const details = disclosure('', rows)
    details.className = 'group'
    details.open = !CLOSED.includes(status)
    const toggle = button(label, () => { details.open = !details.open }, 'segment')
    toggle.dataset.status = status
    const expanded = () => toggle.setAttribute('aria-expanded', String(details.open))
    details.addEventListener('toggle', expanded)
    expanded()
    return { details, rows, toggle }
  }
  for (const [status, label] of Object.entries(STATUS)) sections.set(status, section(status, label))

  function show({ tasks, timeZone }) {
    const active = document.activeElement
    let previous
    let focusKey
    for (const card of cards.values()) if (card.node.contains(active)) {
      previous = card
      focusKey = [...card.buttons].find(([, control]) => control === active)?.[0]
      break
    }
    const byId = new Map(tasks.map((task) => [task.id, task]))
    const related = (id) => id ? byId.get(id)?.title ?? id : ''
    const buckets = new Map([...sections.keys()].map((status) => [status, []]))
    const priorCards = new Map(cards)
    cards.clear()
    for (const task of byId.values()) {
      if (!buckets.has(task.status)) continue
      const parent = related(task.parentId)
      const depId = task.block?.hook?.kind === HOOK.dependency && task.block.hook.taskId
      const dependency = parts(related(depId), byId.get(depId)?.status === 'dropped' ? COPY.unresolved : null)
      const old = priorCards.get(task.id)
      const signature = JSON.stringify([task, timeZone, parent, dependency])
      const card = old?.signature === signature ? old : renderCard(task, timeZone, parent, dependency, signature)
      if (card.more && old?.more) card.more.open = old.more.open
      cards.set(task.id, card)
      buckets.get(task.status).push(card.node)
    }
    if (editor) {
      const card = cards.get(editor.task.id)
      const slot = card?.slots.get(editor.key)
      if (!slot) closeEditor(false)
      else if (editor.form.parentNode !== slot) {
        slot.append(editor.form)
        card.buttons.get(editor.key).setAttribute('aria-expanded', 'true')
      }
      if (editor && rebaseDraft) {
        editor.task = card.task
        rebaseDraft = false
      }
    }
    const visibleSegments = []
    for (const [status, rows] of buckets) {
      const { details, toggle, rows: target } = sections.get(status)
      const label = COPY.group(STATUS[status], rows.length)
      if (details.firstChild.textContent !== label) details.firstChild.textContent = label
      if (rows.length) {
        toggle.textContent = label
        toggle.style.flexGrow = String(rows.length)
        visibleSegments.push(toggle)
      }
      syncChildren(target, rows)
    }
    syncChildren(groups, [...sections.values()].map(({ details }) => details))
    syncChildren(segments, visibleSegments)
    const open = [...cards.values()].map(({ task }) => task).filter((task) => !isClosed(task))
    const average = open.length ? Math.round(open.reduce((sum, task) => sum + progress(task.progress), 0) / open.length) : undefined
    const key = JSON.stringify([cards.size, open.length, average])
    if (key !== summaryKey) {
      summaryKey = key
      counts.textContent = COPY.counts(cards.size, open.length)
      overall.replaceChildren(...(average === undefined ? [] : [meter(COPY.average, average)]))
    }
    empty.hidden = cards.size > 0
    board.hidden = false
    status('')
    if (previous && document.activeElement !== active) {
      const next = cards.get(previous.task.id)
      if (active.isConnected) active.focus({ preventScroll: true })
      else if (next) focusCard(next, focusKey)
      else sections.get(previous.status).details.firstChild.focus({ preventScroll: true })
    } else if (active && !active.isConnected) heading.focus({ preventScroll: true })
  }

  function status(text) {
    current = !text
    connection.textContent = text
    board.classList.toggle('outdated', !current)
  }
  return {
    show,
    status,
    clear(text) {
      closeEditor(false)
      cards.clear()
      sections.clear()
      board.replaceChildren()
      board.hidden = true
      notify('')
      status(text)
    },
  }
}

function start(root, parentOrigin, nonce) {
  const parent = window.parent
  const view = createView(root, write)
  // An exact HTTP(S) origin only; never turn malformed or opaque origins into a wildcard target.
  let origin
  try { origin = new URL(parentOrigin) } catch { /* rejected below */ }
  if (!nonce || parent === window || origin?.origin !== parentOrigin || !['https:', 'http:'].includes(origin?.protocol)) {
    view.clear(COPY.unavailable)
    return
  }
  const endpoint = {
    [FRAME.redeem]: new URL(FRAME.redeem, location.href),
    [FRAME.access]: new URL(FRAME.access, location.href),
  }
  const lifetime = new AbortController()
  let token
  let timer
  let reading
  let writing = false
  const postParent = (type) => parent.postMessage({ type, nonce }, parentOrigin)

  function stop(text, type) {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    clearTimeout(timer)
    token = undefined
    window.removeEventListener('message', admit)
    view.clear(text)
    if (type) postParent(type)
  }
  window.addEventListener('pagehide', () => stop(''), { once: true })
  // A restored document must not resume the grant that was dropped on pagehide.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    view.status(COPY.expired)
    postParent(FRAME.expired)
  })

  async function post(route, body, bearer) {
    const headers = { ...FRAME.marker }
    if (bearer) headers.Authorization = 'Bearer ' + bearer
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(FRAME.requestMs)])
    const response = await fetch(endpoint[route], {
      method: 'POST', credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    // Without an explicit policy, the frame's no-referrer policy makes POST Origin opaque.
    referrerPolicy: 'same-origin',
      headers, body: JSON.stringify(body), signal,
    })
    if (response.status === FRAME.unauthorized) {
      stop(COPY.expired, FRAME.expired)
      return undefined
    }
    const value = await response.json().catch(() => null)
    if (lifetime.signal.aborted) return undefined
    if (response.ok && value?.ok === true) return value
    return { ok: false, status: response.status, code: value?.code }
  }
  const access = (method, body) => post(FRAME.access, body === undefined ? { method } : { method, body }, token)

  async function refresh() {
    if (!token) return false
    try {
      const result = await access(METHOD.view)
      if (result?.ok && Array.isArray(result.tasks)) {
        view.show(result)
        return true
      }
    } catch { /* keep the last good board while retrying reads */ }
    if (token) view.status(COPY.offline)
    return false
  }
  function schedule() {
    clearTimeout(timer)
    if (token && !writing) timer = setTimeout(poll, FRAME.pollMs)
  }
  async function poll() {
    if (!token || writing) return
    reading = refresh()
    try { await reading } finally { reading = undefined; schedule() }
  }
  async function write(method, body) {
    writing = true
    clearTimeout(timer)
    let result
    try {
      await reading
      if (!token) return {}
      try { result = await access(method, body) }
      catch { result = { ok: false } } // Never replay a write whose result is unknown.
      const refreshed = await refresh()
      return token ? { result, refreshed } : {}
    } finally {
      writing = false
      schedule()
    }
  }

  async function admit(event) {
    const packet = event.data
    if (event.source !== parent || event.origin !== parentOrigin || packet?.type !== FRAME.admit ||
        packet.nonce !== nonce || typeof packet.ticket !== 'string' || !packet.ticket) return
    // Only consume the listener after a valid handshake; never redeem two tickets for a document.
    window.removeEventListener('message', admit)
    view.status(COPY.loading)
    let result
    try { result = await post(FRAME.redeem, { ticket: packet.ticket, nonce, parentOrigin }) } catch { /* fail closed */ }
    if (lifetime.signal.aborted) return
    if (!result?.ok || typeof result.token !== 'string' || !result.token) return stop(COPY.unavailable, FRAME.failed)
    token = result.token
    postParent(FRAME.admitted)
    void poll()
  }
  view.status(COPY.waiting)
  window.addEventListener('message', admit)
  postParent(FRAME.ready)
}

const root = document.getElementById(FRAME.root)
if (root) {
  const { parentOrigin, nonce } = document.documentElement.dataset
  start(root, parentOrigin, nonce)
}
