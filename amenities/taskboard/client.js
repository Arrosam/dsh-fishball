/**
 * fishball-taskboard's browser half (docs/plugins/fishball-taskboard.md §4): the "Task board" tab of
 * DSH's right sidebar (a page type of `sidebarRightTabs`, opened by kind), a checklist entry in the
 * conversation header and one on the sidebar guide. There is one board, Fishball's own: the tab and
 * the entry show it only on the Fishball manager's conversation (the board's `managerSessionId`);
 * any other session's tab says the board belongs to Fishball and shows no data.
 *
 * Three screens share one frame (`Screen`): the board (tasks with their attached sessions,
 * routine badge and wake line, the unassigned sessions, memos; an edit mode that saves the whole
 * board), a task's detail (sessions with their last reports, the routine form, the open review,
 * the activity) and the settings (auto-update model, paused-by-Stop, imported tasks). The server is
 * authoritative for every rule: the UI offers only what the board view allows (`allowed`) and
 * shows the server's refusal where it applies. A task under review has one state, the status
 * awaiting_review (the user, 2026-11-29): its row shows that one chip, never a second tag.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  factory(require) {
    const React = require('react')
    const {
      Button, Input, Tooltip, IconChecklistOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular, IconEditOutlineRegular,
      IconChevronDownOutlineRegular, IconCheckCircleFillRegular, IconCloseCircleFillRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    /** Seconds per unit: the routine's spans are seconds on the wire (§2). */
    const SECONDS = Object.freeze({ second: 1, minute: 60, hour: 3600, day: 86400 })
    /** The row's constants as this chunk needs them (restated: a browser chunk imports no module). */
    const BOARD = Object.freeze({
      name: 'fishball-taskboard',
      locale: 'fishball-taskboard',
      kind: 'fishball-taskboard',
      route: Object.freeze({
        board: 'api/fishball-taskboard/board', events: 'api/fishball-taskboard/events', routine: 'api/fishball-taskboard/routine',
        review: 'api/fishball-taskboard/review', settings: 'api/fishball-taskboard/settings', models: 'api/fishball-taskboard/models',
      }),
      /** The reads name the owner's IANA zone; the server keeps the last valid one as the board's day (§6). */
      zoneQuery: '?tz=',
      /**
       * Core's page stream (fishball-shared `SEAM_PAGE_STREAM`, restated): the browser service
       * fishball-ui provides, and the board's topic on it. Its frames are `{managerSessionId, board}`.
       */
      pageStream: Object.freeze({ client: 'fishballPageStream', topic: 'fishball-taskboard' }),
      health: Object.freeze({ live: 'live', closed: 'closed' }),
      statuses: Object.freeze(['todo', 'in_progress', 'blocked', 'awaiting_review', 'done', 'dropped']),
      open: Object.freeze(['todo', 'in_progress', 'blocked', 'awaiting_review']),
      /** A new task starts here (§2); an edit offers it nothing else, the server decides every later move. */
      initialStatus: 'todo',
      awaitingReview: 'awaiting_review',
      done: 'done',
      /** What the overall bar leaves out of its total: a dropped task is neither done nor still to do. */
      dropped: 'dropped',
      expiredReason: 'routine_expired',
      /** The wake states the view acts on (the server's TaskView.wake.state). */
      wakeState: Object.freeze({ waiting: 'waiting', expired: 'expired' }),
      /** A routine's counts and spans are whole numbers from 1 (§2). */
      routine: Object.freeze({ min: 1 }),
      progress: Object.freeze({ min: 0, max: 100 }),
      percent: 100,
      percentSign: '%',
      classSeparator: ' ',
      textSeparator: ' · ',
      routeSeparator: ' / ',
      id: Object.freeze({ task: 't_', memo: 'm_' }),
      /** A session's short id: this prefix and the first characters of its id (the mock's `S-…`). */
      shortId: Object.freeze({ prefix: 'S-', length: 6 }),
      /** A span as copy, largest unit first (locale key, seconds); units of zero are left out. */
      spanUnits: Object.freeze([['days', SECONDS.day], ['hours', SECONDS.hour], ['minutes', SECONDS.minute], ['seconds', SECONDS.second]].map(Object.freeze)),
      /**
       * The routine form's two span groups: each edits whole `big` and `small` units (seconds), with these
       * form fields. A saved span that is not a whole number of `small` units cannot be shown by them.
       */
      span: Object.freeze({
        interval: Object.freeze({ big: SECONDS.hour, small: SECONDS.minute, fields: Object.freeze(['intervalHours', 'intervalMinutes']), key: 'minIntervalSeconds', inexact: 'inexactInterval' }),
        duration: Object.freeze({ big: SECONDS.day, small: SECONDS.hour, fields: Object.freeze(['durationDays', 'durationHours', 'unlimited']), key: 'durationSeconds', inexact: 'inexactDuration' }),
      }),
      /** A routine field holds a whole number or nothing. */
      whole: /^\d+$/,
      decisions: Object.freeze({ confirm: 'confirm', reject: 'reject' }),
      code: Object.freeze({ stale: 'stale', invalid: 'invalid-input', limit: 'limit-reached', unavailable: 'board-unavailable' }),
      http: Object.freeze({ ok: 200 }),
      /** A save error's field path names a draft item by its array index (`tasks[3].title`). */
      itemField: /^(tasks|memos)\[(\d+)\]/,
      screen: Object.freeze({ board: 'board', detail: 'detail', settings: 'settings' }),
      /** The select value of "no auto-update model": the settings route takes it as `null`. */
      offModel: '',
      /** Intl options of the board's clock: a same-day time, or a date and time. */
      clock: Object.freeze({
        day: Object.freeze({ year: 'numeric', month: '2-digit', day: '2-digit' }),
        time: Object.freeze({ hour: '2-digit', minute: '2-digit' }),
        dated: Object.freeze({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      }),
      header: Object.freeze({ slot: 'conversation.session.header.actions', id: 'fishball-taskboard', order: 92 }),
      tabSlot: 'sidebar.right.pane.tab',
      guide: Object.freeze({ id: 'board', order: 60 }),
      tooltip: Object.freeze({ side: 'bottom', align: 'end', portal: true }),
      button: Object.freeze({ type: 'button', size: 'sm', variant: 'ghost' }),
      variant: Object.freeze({ primary: 'primary', outline: 'outline' }),
      /** The view's own controls are native elements of these types. */
      native: Object.freeze({ button: 'button', radio: 'radio', number: 'number' }),
      icon: 16,
      smallIcon: 14,
      indentPx: 16,
      /** A note longer than this many code points, or with a line break, is clamped behind "Show more". */
      note: Object.freeze({ clampChars: 120, lineBreak: '\n' }),
      styleId: 'fishball-taskboard-style',
      /**
       * The accent: Fishball's magenta (fishball-ui's brand `accent.fishball.color`), or DSH's own
       * accent while the Fishball page wears the DeepSeek brand. Only fills and marks use it, never
       * small text: #EC0A6E is 4.36:1 on white, under the 4.5:1 text minimum.
       */
      accent: Object.freeze({ fishball: '#EC0A6E', brandAttribute: 'data-fishball-page-brand', deepseek: 'deepseek', business: '--dsw-alias-state-business-primary' }),
      cssVar: Object.freeze({ accent: '--fb-tb-accent', tone: '--fb-tb-tone', fill: '--fb-tb-fill' }),
      token: Object.freeze({
        secondary: '--dsw-alias-label-secondary', tertiary: '--dsw-alias-label-tertiary',
        warn: '--dsw-alias-state-warn-primary', success: '--dsw-alias-state-success-primary',
        /** DSH's violet state colour: no other status uses it, so awaiting review reads apart from in progress (accent), blocked (amber) and done (green). */
        review: '--dsw-alias-state-done-primary',
      }),
      /** View-only disclosure keys (never saved, reset when the tab remounts); each names a state flipped from its default. */
      flip: Object.freeze({ subtasks: 'subtasks:', details: 'details:', note: 'note:', completed: 'completed' }),
      mix: Object.freeze({ chip: '14%', summary: '4%', memo: '5%', glowBorder: '55%', glowRing: '14%', doneFill: '6%', error: '8%', reviewBorder: '45%', reviewFill: '5%', badge: '45%' }),
      /** Locale key prefixes of the server's vocabularies; a value without copy is shown as given (or not at all, `wake.`). */
      vocab: Object.freeze({ status: 'status.', session: 'session.', wake: 'wake.', reason: 'reason.', activity: 'activity.', by: 'by.', outcome: 'outcome.' }),
      /** The public hooks of the tab's markup (what tests and other parts may read). */
      hook: Object.freeze({
        root: 'data-fishball-taskboard', task: 'data-fishball-task', status: 'data-status', condensed: 'data-condensed', chip: 'data-fishball-status',
        title: 'data-fishball-title', summary: 'data-fishball-taskboard-summary', count: 'data-fishball-count', overall: 'data-fishball-overall',
        completed: 'data-fishball-completed', note: 'data-fishball-note', details: 'data-fishball-task-details', memo: 'data-fishball-memo', empty: 'data-fishball-empty',
        foreign: 'data-fishball-foreign', sessionRow: 'data-fishball-session-row', sessionState: 'data-fishball-session-state', shared: 'data-fishball-shared',
        unassigned: 'data-fishball-unassigned', routine: 'data-fishball-routine', routineForm: 'data-fishball-routine-form', wake: 'data-fishball-wake',
        detail: 'data-fishball-task-detail', lock: 'data-fishball-lock', report: 'data-fishball-report', review: 'data-fishball-review',
        decision: 'data-fishball-review-decision', activity: 'data-fishball-activity', refusal: 'data-fishball-refusal', settings: 'data-fishball-settings',
        model: 'data-fishball-updater-model', paused: 'data-fishball-paused', imported: 'data-fishball-imported', action: 'data-fishball-action',
        cutoverBlocked: 'data-fishball-import-blocked', delivery: 'data-fishball-delivery',
      }),
      /** The board's root wears its mode (view, edit) or its screen. */
      mode: Object.freeze({ view: 'view', edit: 'edit' }),
      /** What a routine badge says it holds (its hook's value). */
      routineKind: Object.freeze({ none: 'none', daily: 'daily', interval: 'interval', both: 'both' }),
      /** The screens' buttons that tests address (their hook values). */
      action: Object.freeze({ save: 'save-routine', remove: 'remove-routine', renew: 'renew-routine', resume: 'resume', enable: 'enable-imported', settings: 'settings', edit: 'edit', back: 'back' }),
      css: Object.freeze({
        root: 'fb-tb', bar: 'fb-tb-bar', heading: 'fb-tb-heading', list: 'fb-tb-list', row: 'fb-tb-row', head: 'fb-tb-head', subtasks: 'fb-tb-subtasks',
        card: 'fb-tb-card', title: 'fb-tb-title', titleButton: 'fb-tb-title-button', memoText: 'fb-tb-memo-text', meta: 'fb-tb-meta', note: 'fb-tb-note', noteBox: 'fb-tb-note-box',
        clamp: 'fb-tb-clamp', link: 'fb-tb-link', meter: 'fb-tb-meter', fill: 'fb-tb-fill', percent: 'fb-tb-percent',
        chip: 'fb-tb-chip', summary: 'fb-tb-summary', counts: 'fb-tb-counts', count: 'fb-tb-count', overall: 'fb-tb-overall',
        toggle: 'fb-tb-toggle', chevron: 'fb-tb-chevron', condensed: 'fb-tb-condensed', line: 'fb-tb-line', mark: 'fb-tb-mark', details: 'fb-tb-details',
        group: 'fb-tb-group', groupToggle: 'fb-tb-group-toggle', memo: 'fb-tb-memo', section: 'fb-tb-section', subheading: 'fb-tb-subheading',
        notice: 'fb-tb-notice', error: 'fb-tb-error', field: 'fb-tb-field', area: 'fb-tb-area', number: 'fb-tb-number', empty: 'fb-tb-empty', select: 'fb-tb-select', invalid: 'fb-tb-invalid',
        sessions: 'fb-tb-sessions', session: 'fb-tb-session', shortId: 'fb-tb-short-id', badge: 'fb-tb-badge', facts: 'fb-tb-facts', quote: 'fb-tb-quote',
        fieldset: 'fb-tb-fieldset', screen: 'fb-tb-screen', reviewBox: 'fb-tb-review-box',
      }),
    })

    const en = {
      title: 'Task board',
      open: 'Open task board',
      guideDescription: "Fishball's tasks, the sessions working on them and when they wake Fishball.",
      foreign: 'The task board belongs to Fishball.',
      unavailable: 'The task board is unavailable: Fishball is not running here.',
      tasks: 'Tasks', memos: 'Memos',
      unfinished: '{n} unfinished',
      empty: 'Nothing yet.',
      completed: 'Completed ({n})',
      overall: '{done} of {total} done', overallLabel: 'Overall progress',
      collapseSubtasks: 'Collapse subtasks', expandSubtasks: 'Expand subtasks', showDetails: 'Show details',
      showMore: 'Show more', showLess: 'Show less',
      edit: 'Edit', save: 'Save', cancel: 'Cancel', reload: 'Reload', back: 'Back', settings: 'Settings',
      addTask: 'Add task', addSubtask: 'Add subtask', deleteTask: 'Delete task and its subtasks', addMemo: 'Add memo', deleteMemo: 'Delete memo',
      taskTitle: 'Title', taskNote: 'Note', taskStatus: 'Status', taskProgress: 'Progress (%)', memoText: 'Memo',
      'status.todo': 'To do', 'status.in_progress': 'In progress', 'status.blocked': 'Blocked', 'status.awaiting_review': 'Awaiting review', 'status.done': 'Done', 'status.dropped': 'Dropped',
      loading: 'Loading…',
      lost: 'The board cannot be reached right now; retrying.',
      changedMeanwhile: 'The board changed while you were editing. Reload to see it (your draft is dropped).',
      closed: 'The board cannot be reached. Reopen this tab to try again.',
      stale: 'Not saved: the board changed meanwhile. Your draft is kept; Reload to start again from the current board.',
      changed: 'Not done: the board changed meanwhile. The current board is shown; check and try again.',
      invalid: 'Not saved: {field} has a value that is not valid.',
      untitled: 'an untitled item',
      limit: 'Not saved: the board would be over its limit ({field}).',
      refused: 'Refused ({code}). {hint}',
      failed: 'Not done: the board could not be written. Try again.',
      saved: 'Saved.',
      // Attached sessions.
      sessions: 'Sessions', sessionsOf: 'Sessions attached to {title}', untitledSession: 'Untitled session',
      'session.running': 'running', 'session.idle': 'idle', 'session.unknown': 'unknown', shared: 'shared',
      unassigned: 'Unassigned sessions', noSessions: 'No session is attached. Only Fishball attaches and detaches sessions.',
      lastReport: 'Last report · {time} · {outcome}', truncated: '(truncated)',
      'outcome.completed': 'completed', 'outcome.stopped': 'stopped',
      // Routine badge and wake line.
      'routine.none': 'No limit', 'routine.daily': '{n}/day', 'routine.every': 'every {interval}',
      days: '{n}d', hours: '{n}h', minutes: '{n}m', seconds: '{n}s',
      'wake.due': 'Wakes Fishball', 'wake.next': 'Next wake {time}', 'wake.waiting': 'Waiting for the next opportunity',
      'wake.running': 'Waiting: session running', 'wake.unknown': 'State unknown', 'wake.expired': 'Expired — blocked',
      'wake.held': 'Held until you enable imported tasks', 'wake.paused': 'Paused by your Stop',
      'reason.daily-limit': 'Daily maximum reached', 'reason.min-interval': 'Minimum interval not yet passed', 'reason.next-day': 'Next local day',
      deliveryUnconfirmed: 'Delivery to Fishball unconfirmed', importBlocked: 'Old board not imported',
      importBlockedText: 'The previous task board could not be imported yet ({why}). Nothing was changed; it is tried again at each start.',
      // Task detail.
      openTask: 'Open {title}', missingTask: 'This task is no longer on the board.',
      locked: 'The status cannot change now: {hint}',
      routine: 'Routine', routineNone: 'No routine: this task wakes Fishball each time Fishball stops while it can move on.',
      routineDaily: 'Daily maximum of wakes (empty: none)', routineInterval: 'Minimum interval (empty: none)', intervalHours: 'Minimum interval, hours', intervalMinutes: 'Minimum interval, minutes',
      routineDuration: 'Duration', unlimited: 'Unlimited', finite: 'Finite', durationDays: 'Duration, days', durationHours: 'Duration, hours',
      daysUnit: 'days', hoursUnit: 'hours', minutesUnit: 'minutes',
      saveRoutine: 'Save routine', removeRoutine: 'Remove routine', renew: 'Renew',
      routineSaved: 'Routine saved.', routineGate: 'Set a daily maximum, a minimum interval, or both.',
      inexactInterval: 'The saved minimum interval is {value}, which these fields cannot show exactly. Change the interval to save the routine.',
      inexactDuration: 'The saved duration is {value}, which these fields cannot show exactly. Change the duration to save the routine.',
      routineWhole: 'Use whole numbers.', routinePositive: 'The daily maximum, the interval and a finite duration must be above zero.',
      today: 'Today', todayCount: '{used}/{limit} ({zone})', todayUsed: '{used} ({zone})',
      nextWake: 'Next wake', lastWake: 'Last wake', expires: 'Expires', noExpiry: 'Never',
      expiredNotice: 'The routine expired ({time}): the task is blocked and wakes nothing. Renew or remove the routine.',
      activity: 'Activity', noActivity: 'Nothing yet.',
      'activity.wake': 'Wake', 'activity.expiry': 'Expiry', 'activity.return': 'Return', 'activity.update': 'Update',
      'activity.status': 'Status', 'activity.attach': 'Attach', 'activity.detach': 'Detach', 'activity.skip': 'Skipped',
      review: 'Review', reviewBy: 'Requested by', reviewAt: 'Requested', reviewTitle: 'Title then', reviewProgress: 'Progress then', reviewNote: 'Note then',
      'by.fishball': 'Fishball', 'by.owner': 'you', 'by.import': 'the import',
      confirm: 'Confirm', reject: 'Reject', rejectTo: 'Reject to', reviewDone: 'Review decided.',
      reviewAsk: 'Waiting for your review (requested by {by}). Confirm marks it done.', reviewOf: 'Review of {title}',
      // Settings.
      updaterModel: 'Auto-update model', updaterOff: 'Off (no automatic updates)',
      updaterPrivacy: 'When on, each time a session attached to a task returns, its final report and the attached tasks’ titles, notes, status and progress are sent to this model. It only records progress and notes; it never changes a status. Off: no request is made; Fishball is still woken.',
      modelsFailed: 'Could not load the models. Try again later.',
      settingSaved: 'Setting saved.',
      paused: 'Paused by your Stop: tasks do not wake Fishball until you send it a message or resume.', resume: 'Resume',
      imported: '{n} imported tasks are held: they will not wake Fishball until you enable them.', enableImported: 'Enable imported tasks',
    }
    const zh = {
      title: '任务板',
      open: '打开任务板',
      guideDescription: 'Fishball 的任务、在做这些任务的会话，以及它们何时唤醒 Fishball。',
      foreign: '任务板属于 Fishball。',
      unavailable: '任务板不可用：此处没有运行 Fishball。',
      tasks: '任务', memos: '备忘',
      unfinished: '{n} 项未完成',
      empty: '还没有内容。',
      completed: '已结束（{n}）',
      overall: '已完成 {done}/{total}', overallLabel: '总体进度',
      collapseSubtasks: '收起子任务', expandSubtasks: '展开子任务', showDetails: '显示详情',
      showMore: '展开', showLess: '收起',
      edit: '编辑', save: '保存', cancel: '取消', reload: '重新载入', back: '返回', settings: '设置',
      addTask: '添加任务', addSubtask: '添加子任务', deleteTask: '删除任务及其子任务', addMemo: '添加备忘', deleteMemo: '删除备忘',
      taskTitle: '标题', taskNote: '备注', taskStatus: '状态', taskProgress: '进度（%）', memoText: '备忘',
      'status.todo': '待办', 'status.in_progress': '进行中', 'status.blocked': '受阻', 'status.awaiting_review': '待复核', 'status.done': '已完成', 'status.dropped': '已放弃',
      loading: '正在载入…',
      lost: '暂时无法连接任务板，正在重试。',
      changedMeanwhile: '你编辑期间任务板已被修改。可重新载入查看（会丢弃草稿）。',
      closed: '无法连接任务板。请重新打开此标签页重试。',
      stale: '未保存：任务板期间已被修改。草稿已保留；重新载入可从当前任务板重新开始。',
      changed: '未完成：任务板期间已被修改。已显示当前任务板，请核对后重试。',
      invalid: '未保存：{field} 有无效的值。',
      untitled: '一个无标题的条目',
      limit: '未保存：任务板会超出上限（{field}）。',
      refused: '被拒绝（{code}）。{hint}',
      failed: '未完成：无法写入任务板，请重试。',
      saved: '已保存。',
      sessions: '会话', sessionsOf: '{title} 的关联会话', untitledSession: '无标题会话',
      'session.running': '运行中', 'session.idle': '空闲', 'session.unknown': '未知', shared: '共用',
      unassigned: '未分配的会话', noSessions: '没有关联会话。只有 Fishball 能关联或解除会话。',
      lastReport: '最近回报 · {time} · {outcome}', truncated: '（已截断）',
      'outcome.completed': '已完成', 'outcome.stopped': '已停止',
      'routine.none': '不设限制', 'routine.daily': '每日 {n} 次', 'routine.every': '每 {interval}',
      days: '{n} 天', hours: '{n} 小时', minutes: '{n} 分钟', seconds: '{n} 秒',
      'wake.due': '唤醒 Fishball', 'wake.next': '下次唤醒 {time}', 'wake.waiting': '等待下一次时机',
      'wake.running': '等待中：会话运行中', 'wake.unknown': '状态未知', 'wake.expired': '已到期——受阻',
      'wake.held': '暂停，直到你启用导入的任务', 'wake.paused': '已因你的停止而暂停',
      'reason.daily-limit': '已达每日上限', 'reason.min-interval': '最短间隔未满', 'reason.next-day': '等到本地次日',
      deliveryUnconfirmed: '未确认已送达 Fishball', importBlocked: '旧任务板未导入',
      importBlockedText: '暂时无法导入之前的任务板（{why}）。未作任何改动；每次启动时会重试。',
      openTask: '打开 {title}', missingTask: '此任务已不在任务板上。',
      locked: '状态现在无法更改：{hint}',
      routine: '例程', routineNone: '没有例程：只要任务可推进，Fishball 每次停下都会被此任务唤醒。',
      routineDaily: '每日最多唤醒次数（留空：不限）', routineInterval: '最短间隔（留空：不限）', intervalHours: '最短间隔，小时', intervalMinutes: '最短间隔，分钟',
      routineDuration: '有效期限', unlimited: '不限', finite: '有限', durationDays: '期限，天', durationHours: '期限，小时',
      daysUnit: '天', hoursUnit: '小时', minutesUnit: '分钟',
      saveRoutine: '保存例程', removeRoutine: '移除例程', renew: '续期',
      routineSaved: '例程已保存。', routineGate: '请设置每日最多次数、最短间隔，或两者都设。',
      inexactInterval: '已保存的最短间隔是 {value}，这些输入框无法精确表示。修改间隔后才能保存例程。',
      inexactDuration: '已保存的期限是 {value}，这些输入框无法精确表示。修改期限后才能保存例程。',
      routineWhole: '请填写整数。', routinePositive: '每日次数、间隔和有限期限都必须大于零。',
      today: '今天', todayCount: '{used}/{limit}（{zone}）', todayUsed: '{used}（{zone}）',
      nextWake: '下次唤醒', lastWake: '上次唤醒', expires: '到期', noExpiry: '永不',
      expiredNotice: '例程已到期（{time}）：任务已受阻，不再唤醒。请续期或移除例程。',
      activity: '动态', noActivity: '还没有动态。',
      'activity.wake': '唤醒', 'activity.expiry': '到期', 'activity.return': '回报', 'activity.update': '更新',
      'activity.status': '状态', 'activity.attach': '关联', 'activity.detach': '解除关联', 'activity.skip': '跳过',
      review: '复核', reviewBy: '提出方', reviewAt: '提出时间', reviewTitle: '当时的标题', reviewProgress: '当时的进度', reviewNote: '当时的备注',
      'by.fishball': 'Fishball', 'by.owner': '你', 'by.import': '导入',
      confirm: '确认', reject: '拒绝', rejectTo: '拒绝后改为', reviewDone: '已决定复核。',
      reviewAsk: '等待你复核（提出方：{by}）。确认后标记为已完成。', reviewOf: '复核：{title}',
      updaterModel: '自动更新模型', updaterOff: '关闭（不自动更新）',
      updaterPrivacy: '开启后，每当关联到任务的会话返回，它的最终回报以及所关联任务的标题、备注、状态和进度会发送给此模型。它只记录进度和备注，从不更改状态。关闭时不发出任何请求，Fishball 仍会被唤醒。',
      modelsFailed: '无法载入模型列表，请稍后重试。',
      settingSaved: '设置已保存。',
      paused: '已因你的停止而暂停：在你给 Fishball 发消息或恢复之前，任务不会唤醒它。', resume: '恢复',
      imported: '{n} 个导入的任务被暂停：启用之前它们不会唤醒 Fishball。', enableImported: '启用导入的任务',
    }

    const S = BOARD.css
    const HOOK = BOARD.hook
    const mix = (color, share, base = 'transparent') => `color-mix(in srgb,${color} ${share},${base})`
    const layer = 'var(--dsw-alias-bg-layer-1)'
    /** A custom property read as a CSS value: each built `var(...)` comes from here. */
    const cssVar = (name) => `var(${name})`
    const accentVar = cssVar(BOARD.cssVar.accent)
    const toneVar = cssVar(BOARD.cssVar.tone)
    const warnVar = cssVar(BOARD.token.warn)
    const reviewVar = cssVar(BOARD.token.review)
    const secondaryVar = cssVar(BOARD.token.secondary)
    /** Each status's colour, for its chip's dot and tint and a condensed row's mark. */
    const TONE = Object.freeze({
      todo: secondaryVar, in_progress: accentVar, blocked: warnVar, awaiting_review: reviewVar,
      done: cssVar(BOARD.token.success), dropped: cssVar(BOARD.token.tertiary),
    })
    /** Each session state's colour, for its badge: running is the accent, unknown a warning. */
    const SESSION_TONE = Object.freeze({ running: accentVar, idle: secondaryVar, unknown: warnVar })
    /** An open row's bar fill differs from the root's accent only while blocked or awaiting review. */
    const FILL = Object.freeze({ blocked: warnVar, awaiting_review: reviewVar })
    const tones = BOARD.statuses.map((status) => `.${S.root} [${HOOK.status}="${status}"],.${S.root} [${HOOK.count}="${status}"]{${BOARD.cssVar.tone}:${TONE[status]}${FILL[status] ? ';' + BOARD.cssVar.fill + ':' + FILL[status] : ''}}`)
    const sessionTones = Object.entries(SESSION_TONE).map(([state, tone]) => `.${S.root} [${HOOK.sessionState}="${state}"]{${BOARD.cssVar.tone}:${tone}}`)
    const condensedOf = (status) => `.${S.condensed}[${HOOK.status}="${status}"]`
    const css = [
      `.${S.root}{${BOARD.cssVar.accent}:${BOARD.accent.fishball};${BOARD.cssVar.fill}:${accentVar};display:flex;flex-direction:column;gap:12px;padding:12px;height:100%;box-sizing:border-box;overflow:auto;overflow-x:hidden;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
      `[${BOARD.accent.brandAttribute}="${BOARD.accent.deepseek}"] .${S.root}{${BOARD.cssVar.accent}:${cssVar(BOARD.accent.business)}}`,
      ...tones,
      ...sessionTones,
      // Only the tab's own native controls: DSH's Buttons keep their own focus style.
      `${[S.toggle, S.link, S.groupToggle, S.area, S.select, S.titleButton].map((name) => `.${name}:focus-visible`).join(',')},.${S.root} summary:focus-visible,.${S.root} input[type=radio]:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}`,
      `.${S.screen}{display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}`,
      `.${S.screen} :is(h3,p,dl,dd,blockquote,fieldset){margin:0}`,
      `.${S.bar}{display:flex;align-items:center;gap:8px;flex-wrap:wrap}`,
      `.${S.heading}{margin:0;font:var(--dsw-font-s-strong-14);flex:1;min-width:0}`,
      `.${S.heading}:focus{outline:none}`,
      `.${S.subheading}{font:var(--dsw-font-xs-strong-13)}`,
      `.${S.section}{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};min-width:0}`,
      `.${S.summary}{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${mix(accentVar, BOARD.mix.summary, layer)}}`,
      `.${S.counts}{display:flex;flex-wrap:wrap;gap:4px}`,
      `.${S.count} strong{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
      `.${S.overall}{display:flex;align-items:center;gap:8px}`,
      `.${S.overall} .${S.meter}{height:6px}`,
      `.${S.list},.${S.subtasks}{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;min-width:0}`,
      `.${S.list}>li,.${S.subtasks}>li{display:flex;flex-direction:column;gap:6px;min-width:0}`,
      // A subtask list hangs off its parent on a connector line.
      `.${S.subtasks}{margin-inline-start:9px;padding-inline-start:10px;border-inline-start:1px solid var(--dsw-alias-border-l2)}`,
      `.${S.card},.${S.row}{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};min-width:0}`,
      `.${S.head}{display:flex;align-items:flex-start;gap:6px;min-width:0}`,
      `.${S.title}{flex:1;min-width:0;font:var(--dsw-font-xs-strong-13);overflow-wrap:anywhere}`,
      // A task's title is the button that opens its detail; it reads as the title, not as a control.
      `.${S.titleButton}{flex:1;min-width:0;padding:0;border:0;background:none;font:var(--dsw-font-xs-strong-13);color:inherit;text-align:start;overflow-wrap:anywhere;cursor:pointer}`,
      `.${S.titleButton}:hover{text-decoration:underline}`,
      `.${S.chip}{flex-shrink:0;display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border-radius:var(--dsw-radius-xl);background:${mix(toneVar, BOARD.mix.chip)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
      `.${S.chip}::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
      `.${S.meta}{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.meter}{flex:1;min-width:24px;height:4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-border-l2);overflow:hidden}`,
      // The fill is a <span>: without display:block it is an inline box whose width is ignored.
      `.${S.fill}{display:block;height:100%;border-radius:inherit;background:${cssVar(BOARD.cssVar.fill)}}`,
      `.${S.percent}{flex-shrink:0;min-width:4ch;text-align:end;font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}`,
      `.${S.noteBox}{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}`,
      `.${S.note}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.clamp}{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}`,
      `.${S.link}{padding:0;border:0;background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary);cursor:pointer}`,
      `.${S.toggle}{flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:none;color:var(--dsw-alias-label-tertiary);cursor:pointer}`,
      `.${S.toggle}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${S.chevron}{display:inline-flex;flex-shrink:0;color:var(--dsw-alias-label-tertiary);transition:transform .15s}`,
      `[aria-expanded="false"]>.${S.chevron}{transform:rotate(-90deg)}`,
      // A closed task condensed to one line (the user, 2026-11-22: "condensing, not folding"): done glows green, dropped is grey.
      `li.${S.condensed}{gap:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer}}`,
      `${condensedOf(BOARD.done)}{border-color:${mix(toneVar, BOARD.mix.glowBorder)};background:${mix(toneVar, BOARD.mix.doneFill, layer)};box-shadow:0 0 0 3px ${mix(toneVar, BOARD.mix.glowRing)},0 0 10px ${mix(toneVar, BOARD.mix.glowRing)}}`,
      `${condensedOf(BOARD.dropped)}{background:transparent}`,
      // A task awaiting review is open (a full row) and waits on the owner: its card wears its own tone's edge and tint.
      `li[${HOOK.status}="${BOARD.awaitingReview}"]>.${S.card}{border-color:${mix(toneVar, BOARD.mix.reviewBorder)};background:${mix(toneVar, BOARD.mix.reviewFill, layer)}}`,
      `${condensedOf(BOARD.dropped)} .${S.titleButton}{color:var(--dsw-alias-label-tertiary);text-decoration:line-through}`,
      `.${S.line}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-width:0;padding:5px 10px}`,
      `.${S.line}>.${S.titleButton}{font:var(--dsw-font-xs-13);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
      `.${S.mark}{display:inline-flex;flex-shrink:0;color:${toneVar}}`,
      `.${S.details}{display:flex;flex-direction:column;gap:6px;padding:0 10px 8px}`,
      `.${S.group}{display:flex;flex-direction:column;gap:6px}`,
      `.${S.groupToggle}{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;padding:2px 4px 2px 0;border:0;background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary);cursor:pointer}`,
      `.${S.memo}{background:${mix(accentVar, BOARD.mix.memo, layer)};box-shadow:inset 3px 0 0 ${accentVar}}`,
      `.${S.memoText}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}`,
      // Attached sessions hang off the title on a connector line (the approved mock).
      `.${S.sessions}{display:flex;flex-direction:column;gap:3px;margin:0 0 0 5px;padding:0 0 0 12px;list-style:none;border-inline-start:1px solid var(--dsw-alias-border-l3)}`,
      `.${S.session}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.shortId}{font-family:var(--dsw-font-mono);color:var(--dsw-alias-label-tertiary)}`,
      `.${S.badge}{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid ${mix(toneVar, BOARD.mix.badge, 'var(--dsw-alias-border-l3)')};border-radius:var(--dsw-radius-xs);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
      `.${S.facts}{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:4px 8px}`,
      `.${S.facts} dt{color:var(--dsw-alias-label-secondary)}`,
      `.${S.quote}{border-inline-start:2px solid var(--dsw-alias-border-l2);padding-inline-start:8px;white-space:pre-wrap;font:var(--dsw-font-xxs-12)}`,
      `.${S.fieldset}{display:flex;flex-direction:column;gap:6px;padding:0;border:0;min-width:0}`,
      `.${S.fieldset} legend{padding:0;margin-bottom:4px;font:var(--dsw-font-xxs-strong-12)}`,
      `.${S.notice}{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.error}{margin:0;padding:6px 10px;border-radius:var(--dsw-radius-sm);background:${mix('var(--dsw-alias-state-error-primary)', BOARD.mix.error)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-state-error-primary)}`,
      `.${S.field}{display:flex;gap:6px;align-items:center;flex-wrap:wrap}`,
      // A card's review sits apart from the note, under a hairline in the review tone.
      `.${S.reviewBox}{display:flex;flex-direction:column;gap:6px;padding-top:6px;border-top:1px solid ${mix(reviewVar, BOARD.mix.reviewBorder)}}`,
      `.${S.area}{width:100%;box-sizing:border-box;min-height:48px;resize:vertical;font:var(--dsw-font-xxs-12);color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:6px 8px}`,
      `.${S.number}{width:64px}`,
      `.${S.select}{height:28px;max-width:100%;font:inherit;color:inherit;background:${layer};border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:0 6px}`,
      `.${S.invalid}{outline:1px solid var(--dsw-alias-state-error-primary);outline-offset:1px}`,
      `.${S.empty}{margin:0;padding:16px 12px;text-align:center;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary)}`,
    ].join('')

    const url = (path) => new URL(path, document.baseURI)
    const randomId = (prefix) => prefix + crypto.randomUUID()
    /** The browser's IANA zone, sent on each read so the board's day is the owner's (§6). */
    const zonePath = (path) => {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      return zone ? path + BOARD.zoneQuery + encodeURIComponent(zone) : path
    }
    /** A field that may be missing or broken on a frame, read as a list. */
    const list = (value) => (Array.isArray(value) ? value : [])
    // A frame that is not a board keeps the last good one, so the tab never draws a broken board.
    const isBoard = (value) => value !== null && typeof value === 'object' && Array.isArray(value.tasks) && Array.isArray(value.memos)

    /** Same-origin board requests; status 0 when no answer came. Never throws. */
    async function request(path, payload, signal) {
      try {
        const write = payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
        const response = await fetch(url(path), { credentials: 'same-origin', cache: 'no-store', signal, ...write })
        return { status: response.status, body: await response.json().catch(() => null) }
      } catch { return { status: 0, body: null } }
    }

    /**
     * The one board as the page holds it: `{board, lost, closed, unavailable}`, shared by every
     * mounted tab and header entry, and held only while one is mounted.
     *
     * Opening reads the board once (GET with the owner's zone: that read is what stores the zone, and it
     * draws the board before a first frame), then follows it. On the Fishball page the board is a topic
     * of core's one page stream (`BOARD.pageStream`): a browser holds at most 6 HTTP/1.1 connections per
     * host, shared by every tab, and DSH's own calls queue behind open streams, so an amenity adds a
     * topic, never a connection (the user, 2026-11-21). When that service is absent, the row's own SSE
     * route is opened instead; EventSource retries by itself and a valid frame clears `lost`.
     */
    function createFeed(ctx) {
      let state = { board: undefined, lost: false, closed: false, unavailable: false }
      const listeners = new Set()
      let leave
      const set = (next) => { state = { ...state, ...next }; listeners.forEach((listener) => listener()) }
      // `false` refuses the frame on the page connection, so its health does not clear the tab's notice.
      const take = (board) => {
        if (!isBoard(board)) return false
        set({ board, lost: false, closed: false, unavailable: false })
        return true
      }
      function ownSource() {
        const source = new EventSource(url(zonePath(BOARD.route.events)), { withCredentials: true })
        source.onmessage = (event) => { try { take(JSON.parse(event.data)) } catch { set({ lost: true }) } }
        source.onerror = () => set({ lost: true, closed: source.readyState === EventSource.CLOSED })
        return () => source.close()
      }
      // The frame names the manager beside the board; it wins over the board's own copy.
      const pageBoard = (frame) => (isBoard(frame?.board) && frame.managerSessionId !== undefined ? { ...frame.board, managerSessionId: frame.managerSessionId } : frame?.board)
      function open() {
        const abort = new AbortController()
        void request(zonePath(BOARD.route.board), undefined, abort.signal).then(({ body }) => {
          if (abort.signal.aborted || state.board !== undefined || take(body)) return
          set({ unavailable: body?.code === BOARD.code.unavailable })
        })
        const shared = ctx.get(BOARD.pageStream.client)
        const leaveSource = typeof shared?.subscribe === 'function'
          ? shared.subscribe(BOARD.pageStream.topic, {
            frame: (frame) => take(pageBoard(frame)),
            health: (word) => set({ lost: word !== BOARD.health.live, closed: word === BOARD.health.closed }),
          })
          : ownSource()
        return () => { abort.abort(); leaveSource?.() }
      }
      return {
        get: () => state,
        subscribe(listener) {
          listeners.add(listener)
          leave ??= open()
          return () => {
            listeners.delete(listener)
            if (listeners.size > 0) return
            leave?.()
            leave = undefined
            state = { ...state, closed: false }
          }
        },
      }
    }

    /** The active language, re-rendering on its change (copy and dates follow it). */
    const useLanguage = (ctx) => React.useSyncExternalStore((listener) => ctx.locale.subscribe(listener), () => ctx.locale.getLocale().active)
    const useFeed = (feed) => React.useSyncExternalStore(feed.subscribe, feed.get)

    /**
     * The board's clock: an instant in the board's zone, as a time when it is on the board's today
     * (server `now`), else with its date. A zone or language Intl does not know falls back to the
     * browser's own rather than breaking the tab.
     */
    function clockOf(board, language) {
      const make = (options) => {
        try { return new Intl.DateTimeFormat(language, { ...options, timeZone: board.timeZone }) } catch { return new Intl.DateTimeFormat(undefined, options) }
      }
      const day = make(BOARD.clock.day)
      const time = make(BOARD.clock.time)
      const dated = make(BOARD.clock.dated)
      const today = Number.isFinite(board.now) ? day.format(board.now) : undefined
      return (at) => (Number.isFinite(at) ? (day.format(at) === today ? time : dated).format(at) : undefined)
    }

    /** The draft item a refused field names (`tasks[3].title` → the fourth draft task). */
    function itemOf(draft, field) {
      const match = BOARD.itemField.exec(field ?? '')
      return match ? draft[match[1]][Number(match[2])] : undefined
    }

    /**
     * The outcome line of any write, from the route's answer: `done` names its success copy. A board
     * save passes its draft, so a refusal names and marks the item it concerns (`itemId`): by the
     * refused field, or by the transition refusal's `taskId`.
     */
    function outcomeOf(t, { status, body }, done, draft) {
      if (status === BOARD.http.ok && body?.ok === true) return { text: t(done), done: true }
      const code = body?.code
      if (code === BOARD.code.stale) return { text: t(draft ? 'stale' : 'changed'), error: true }
      if (code === BOARD.code.unavailable) return { text: t('unavailable'), error: true }
      const item = draft ? itemOf(draft, body?.field) : undefined
      const itemId = item?.id ?? body?.taskId
      if (code === BOARD.code.invalid || code === BOARD.code.limit) {
        const field = item ? (item.title ?? item.text) || t('untitled') : body?.field ?? ''
        return { text: t(code === BOARD.code.invalid ? 'invalid' : 'limit', { field }), error: true, itemId }
      }
      if (typeof code === 'string') return { text: t('refused', { code, hint: body.hint ?? '' }), error: true, itemId }
      return { text: t('failed'), error: true }
    }

    /** One write at a time for a screen; its outcome line stays until the next write or screen. */
    function useWrite(t) {
      const [busy, setBusy] = React.useState(false)
      const [outcome, setOutcome] = React.useState(undefined)
      const send = async (path, payload, done, draft) => {
        setBusy(true)
        setOutcome(undefined)
        const result = outcomeOf(t, await request(path, payload), done, draft)
        setBusy(false)
        setOutcome(result)
        return result
      }
      return { busy, outcome, send, clear: () => setOutcome(undefined) }
    }

    /** Tasks in tree order with their depth (top level 0), following parentId from the board's order. */
    function treeOf(tasks) {
      const rows = []
      const walk = (parent, depth) => { for (const task of tasks) if (task.parentId === parent) { rows.push({ task, depth }); walk(task.id, depth + 1) } }
      walk(null, 0)
      return rows
    }
    /** `id` and every task under it. */
    function subtree(tasks, id) {
      const ids = new Set([id])
      const walk = (parent) => { for (const task of tasks) if (task.parentId === parent) { ids.add(task.id); walk(task.id) } }
      walk(id)
      return ids
    }

    const isOpen = (task) => BOARD.open.includes(task.status)
    /**
     * The view's reading of the tasks: each task's children in board order, and whether a task's
     * whole subtree is closed. Only such a task condenses (the user, 2026-11-22): a closed parent with
     * an open subtask stays a full row, so the open work under it is never hidden.
     */
    function shapeOf(tasks) {
      const children = new Map()
      for (const task of tasks) children.set(task.parentId, [...(children.get(task.parentId) ?? []), task])
      const kids = (id) => children.get(id) ?? []
      const settled = new Map()
      const allClosed = (task) => {
        if (!settled.has(task.id)) settled.set(task.id, !isOpen(task) && kids(task.id).every(allClosed))
        return settled.get(task.id)
      }
      return { kids, allClosed }
    }

    /** A server vocabulary value as copy; a value without copy is shown as given (`fallback` overrides). */
    const vocabText = (t, prefix, value, fallback = value) => (Object.hasOwn(en, prefix + value) ? t(prefix + value) : fallback)
    const statusText = (t, status) => vocabText(t, BOARD.vocab.status, status)
    const shortIdOf = (sessionId) => BOARD.shortId.prefix + String(sessionId).slice(0, BOARD.shortId.length)
    const percentOf = (value, max) => (max > 0 ? (value / max) * BOARD.percent : BOARD.progress.min)
    const percentText = (value) => value + BOARD.percentSign
    /** Class names joined, the empty ones left out. */
    const classes = (...names) => names.filter(Boolean).join(BOARD.classSeparator)
    const joinText = (...parts) => parts.filter(Boolean).join(BOARD.textSeparator)
    const button = (label, onClick, props) => h(Button, { ...BOARD.button, onClick, ...props }, label)
    const iconButton = (label, Icon, onClick) => h(Tooltip, { ...BOARD.tooltip, label }, h(Button, { ...BOARD.button, 'aria-label': label, onClick }, h(Icon, { size: BOARD.icon })))
    const chevron = () => h('span', { className: S.chevron, 'aria-hidden': true }, h(IconChevronDownOutlineRegular, { size: BOARD.smallIcon }))
    /** A native disclosure button: `open` is its aria-expanded; the chevron turns with it (sheet). */
    const disclosure = ({ className, open, onClick, label }, ...children) =>
      h(BOARD.native.button, { type: BOARD.button.type, className, 'aria-expanded': open, 'aria-label': label, onClick }, ...children)

    /** A task's one status chip: awaiting review is a status of its own, so there is no second tag. */
    const Chip = ({ t, status }) => h('span', { className: S.chip, [HOOK.chip]: status }, statusText(t, status))
    /** A line for the user: an error is an alert, anything else a polite status. */
    const Notice = ({ text, error = false, extra }) => h('p', { className: error ? S.error : S.notice, role: error ? 'alert' : 'status', ...extra }, text)
    const Empty = ({ t }) => h('p', { className: S.empty, [HOOK.empty]: true }, t('empty'))
    /** A titled block of a screen. */
    const Section = ({ title, extra, children }) => h('section', { className: S.section, ...extra }, h('h3', { className: S.subheading }, title), children)
    /** Label/value pairs; the pairs without a value are left out. */
    const Facts = ({ pairs }) => h('dl', { className: S.facts }, pairs.filter(([, value]) => value !== undefined && value !== null).map(([label, value]) =>
      h(React.Fragment, { key: label }, h('dt', null, label), h('dd', null, value))))

    /** A slim bar; its fill is the first child, `value` of `max` wide. */
    const Meter = ({ value, max, label, extra }) => h('span', {
      className: S.meter, role: 'progressbar', 'aria-label': label, 'aria-valuemin': BOARD.progress.min, 'aria-valuemax': max, 'aria-valuenow': value, ...extra,
    }, h('span', { className: S.fill, style: { width: percentText(percentOf(value, max)) } }))

    /**
     * Every screen's frame: its heading (focused when the screen opens, so a keyboard or screen-reader
     * user lands on it), Back when it has one, its actions, and its outcome and connection lines.
     */
    function Screen({ title, back, actions, focus, lines, extra, children }) {
      const heading = React.useRef(null)
      React.useEffect(() => { if (focus) heading.current?.focus() }, [])
      return h('section', { className: S.screen, 'aria-label': title, ...extra },
        h('div', { className: S.bar },
          h('h2', { className: S.heading, tabIndex: -1, ref: heading }, title),
          actions,
          back ? button(back.label, back.onClick, { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.back }) : null),
        lines.filter(Boolean).map((line, index) => h(Notice, { key: index, ...line })),
        children)
    }

    const codePoints = (text) => [...text].length
    /** A muted note; a long one (BOARD.note) is clamped behind Show more / Show less. */
    function Note({ id, text, view }) {
      if (!text) return null
      const long = codePoints(text) > BOARD.note.clampChars || text.includes(BOARD.note.lineBreak)
      const open = view.flipped(BOARD.flip.note + id)
      return h('div', { className: S.noteBox },
        h('p', { className: classes(S.note, long && !open && S.clamp), [HOOK.note]: true }, text),
        long ? disclosure({ className: S.link, open, onClick: () => view.flip(BOARD.flip.note + id) }, view.t(open ? 'showLess' : 'showMore')) : null)
    }

    /** One attached (or unassigned) session: short id, its title (untrusted: plain text), state, shared mark. */
    const SessionRow = ({ t, session, children }) => h('li', { className: S.session, [HOOK.sessionRow]: session.sessionId },
      h('code', { className: S.shortId }, shortIdOf(session.sessionId)),
      h('span', null, session.title || t('untitledSession')),
      h('span', { className: S.badge, [HOOK.sessionState]: session.state }, vocabText(t, BOARD.vocab.session, session.state)),
      session.shared ? h('span', { className: S.badge, [HOOK.shared]: true }, t('shared')) : null,
      children)
    /** Sessions on the connector line; `more` adds a row's extra content (the detail's last report). */
    const SessionList = ({ t, sessions, label, more }) => (sessions.length > 0
      ? h('ul', { className: S.sessions, 'aria-label': label }, sessions.map((session) =>
        h(SessionRow, { key: session.bindingId ?? session.sessionId, t, session }, more?.(session))))
      : null)

    /** "4h", "1h 30m", "1m 30s": a span of seconds exactly, as the badge and the form's notices say it. */
    function spanText(t, seconds) {
      let rest = seconds
      return BOARD.spanUnits.map(([key, size]) => { const n = Math.floor(rest / size); rest -= n * size; return n > 0 ? t(key, { n }) : '' })
        .filter(Boolean).join(BOARD.classSeparator)
    }
    /** A routine's badge: "2/day · 6h", "2/day", "every 4h", or "No limit" without a routine. */
    function routineBadge(t, routine) {
      const daily = Number.isInteger(routine?.maxWakesPerDay) ? t('routine.daily', { n: routine.maxWakesPerDay }) : undefined
      const interval = Number.isInteger(routine?.minIntervalSeconds) ? spanText(t, routine.minIntervalSeconds) : undefined
      const kind = daily && interval ? BOARD.routineKind.both : daily ? BOARD.routineKind.daily : interval ? BOARD.routineKind.interval : BOARD.routineKind.none
      const text = kind === BOARD.routineKind.none ? t('routine.none') : daily ? joinText(daily, interval) : t('routine.every', { interval })
      return { kind, text }
    }
    /** Why a waiting task waits (daily-limit, min-interval); nothing for a reason that only repeats the state. */
    const reasonText = (t, wake) => vocabText(t, BOARD.vocab.reason, wake?.reason, null)
    /** A task's wake line; nothing for a state without copy (a task that does not wake). */
    const wakeText = (t, wake, clock) => (wake?.state === BOARD.wakeState.waiting && Number.isFinite(wake.nextAt)
      ? joinText(t('wake.next', { time: clock(wake.nextAt) }), reasonText(t, wake))
      : vocabText(t, BOARD.vocab.wake, wake?.state, null))

    /** An open task's routine badge and wake line. */
    function WakeMeta({ t, task, clock }) {
      const badge = routineBadge(t, task.routine)
      const wake = wakeText(t, task.wake, clock)
      return h('div', { className: S.meta },
        h('span', { className: S.badge, [HOOK.routine]: badge.kind }, badge.text),
        wake ? h('span', { [HOOK.wake]: task.wake.state }, wake) : null,
        task.wake?.delivery ? h('span', { [HOOK.delivery]: task.wake.delivery }, t('deliveryUnconfirmed')) : null)
    }

    /** The task's title as the button that opens its detail. */
    const TitleButton = ({ task, view }) => h(BOARD.native.button, {
      type: BOARD.button.type, className: S.titleButton, [HOOK.title]: true, onClick: () => view.openTask(task.id),
    }, task.title)

    /** A task as the view draws it: condensed when its whole subtree is closed, else a full row. */
    const TaskNode = ({ task, view }) => h(view.shape.allClosed(task) ? CondensedRow : FullRow, { task, view })

    /** A full row: title, status, its sessions, (open only) bar, routine badge and wake line, note, subtasks. */
    function FullRow({ task, view }) {
      const { t } = view
      const children = view.shape.kids(task.id)
      const shown = !view.flipped(BOARD.flip.subtasks + task.id)
      return h('li', { [HOOK.task]: task.id, [HOOK.status]: task.status },
        h('div', { className: S.card },
          h('div', { className: S.head },
            children.length > 0
              ? disclosure({ className: S.toggle, open: shown, label: t(shown ? 'collapseSubtasks' : 'expandSubtasks'), onClick: () => view.flip(BOARD.flip.subtasks + task.id) }, chevron())
              : null,
            h(TitleButton, { task, view }),
            h(Chip, { t, status: task.status })),
          h(SessionList, { t, sessions: list(task.sessions), label: t('sessionsOf', { title: task.title }) }),
          // A closed task's progress and wakes no longer matter (the user, 2026-11-22): no bar, no badge.
          isOpen(task)
            ? h(React.Fragment, null,
              h('div', { className: S.meta }, h(Meter, { value: task.progress, max: BOARD.progress.max, label: t('taskProgress') }), h('span', { className: S.percent }, percentText(task.progress))),
              h(WakeMeta, { t, task, clock: view.clock }))
            : null,
          h(Note, { id: task.id, text: task.note, view }),
          // An open review is decided on the card itself (one click), not only on the detail screen.
          task.review ? h(CardReview, { key: task.review.reviewId, t, task, write: view.write }) : null),
        shown ? h(Subtasks, { tasks: children, view }) : null)
    }

    const Subtasks = ({ tasks, view }) => (tasks.length > 0 ? h('ul', { className: S.subtasks }, tasks.map((child) => h(TaskNode, { key: child.id, task: child, view }))) : null)

    /**
     * A closed task with a closed subtree, condensed to one line: a mark, the title (opening its
     * detail) and the status; done glows green, dropped is grey. A note or subtasks hide behind its
     * own disclosure button; never a bar.
     */
    function CondensedRow({ task, view }) {
      const { t } = view
      const children = view.shape.kids(task.id)
      const hasDetails = Boolean(task.note) || children.length > 0
      const open = view.flipped(BOARD.flip.details + task.id)
      const Mark = task.status === BOARD.done ? IconCheckCircleFillRegular : IconCloseCircleFillRegular
      return h('li', { className: S.condensed, [HOOK.task]: task.id, [HOOK.status]: task.status, [HOOK.condensed]: true },
        h('div', { className: S.line },
          h('span', { className: S.mark, 'aria-hidden': true }, h(Mark, { size: BOARD.smallIcon })),
          h(TitleButton, { task, view }),
          h(Chip, { t, status: task.status }),
          hasDetails ? disclosure({ className: S.toggle, open, label: t('showDetails'), onClick: () => view.flip(BOARD.flip.details + task.id) }, chevron()) : null),
        hasDetails && open
          ? h('div', { className: S.details, [HOOK.details]: true }, h(Note, { id: task.id, text: task.note, view }), h(Subtasks, { tasks: children, view }))
          : null)
    }

    /** Counts per status (statuses with none left out) and the overall bar: done of every task not dropped. */
    function Summary({ tasks, t }) {
      const count = (status) => tasks.filter((task) => task.status === status).length
      const total = tasks.length - count(BOARD.dropped)
      const done = count(BOARD.done)
      return h('div', { className: S.summary, [HOOK.summary]: true },
        h('div', { className: S.counts }, BOARD.statuses.filter((status) => count(status) > 0).map((status) =>
          h('span', { key: status, className: classes(S.chip, S.count), [HOOK.count]: status }, h('strong', null, count(status)), statusText(t, status)))),
        total > 0
          ? h('div', { className: S.overall },
            h(Meter, { value: done, max: total, label: t('overallLabel'), extra: { [HOOK.overall]: true } }),
            h('span', { className: S.percent }, t('overall', { done, total })))
          : null)
    }

    /** The task list: open top-level work first, then the closed ones in a Completed group (collapsed by default). */
    function TaskTree({ view }) {
      const top = view.shape.kids(null)
      const finished = top.filter(view.shape.allClosed)
      const open = view.flipped(BOARD.flip.completed)
      const current = top.filter((task) => !view.shape.allClosed(task))
      return h(React.Fragment, null,
        current.length > 0 ? h('ul', { className: S.list }, current.map((task) => h(TaskNode, { key: task.id, task, view }))) : null,
        finished.length > 0
          ? h('div', { className: S.group, [HOOK.completed]: true },
            disclosure({ className: S.groupToggle, open, onClick: () => view.flip(BOARD.flip.completed) }, chevron(), view.t('completed', { n: finished.length })),
            open ? h('ul', { className: S.list }, finished.map((task) => h(CondensedRow, { key: task.id, task, view }))) : null)
          : null)
    }

    const rowClass = (invalid) => classes(S.row, invalid && S.invalid)

    /**
     * The statuses an edit offers a task: its live status and what the board view says it may be set to
     * now (`allowed`, never in_progress: the host derives that one), plus the draft's own value so a live
     * change while editing never leaves the select without it. A new task offers only its start.
     */
    function editStatuses(task, live) {
      const current = live.get(task.id)
      const offered = current ? [current.status, ...list(current.allowed)] : [BOARD.initialStatus]
      return BOARD.statuses.filter((status) => status === task.status || offered.includes(status))
    }

    function TaskEdit({ task, depth, t, edit, add, remove, refusal, live }) {
      const set = (name) => (event) => edit(task.id, name, event.target.value)
      const lock = live.get(task.id)?.lock
      return h('li', { className: rowClass(refusal), 'aria-invalid': refusal ? true : undefined, style: { marginInlineStart: depth * BOARD.indentPx }, [HOOK.task]: task.id, [HOOK.status]: task.status },
        h(Input, { 'aria-label': t('taskTitle'), value: task.title, onChange: set('title') }),
        h('div', { className: S.field },
          h('select', { className: S.select, 'aria-label': t('taskStatus'), value: task.status, onChange: set('status') },
            editStatuses(task, live).map((status) => h('option', { key: status, value: status }, statusText(t, status)))),
          h(Input, { className: S.number, type: BOARD.native.number, min: BOARD.progress.min, max: BOARD.progress.max, step: 1, 'aria-label': t('taskProgress'), value: String(task.progress),
            onChange: (event) => edit(task.id, 'progress', event.target.value === '' ? event.target.value : Number(event.target.value)) }),
          iconButton(t('addSubtask'), IconPlusOutlineRegular, () => add(task.id)),
          iconButton(t('deleteTask'), IconTrashOutlineRegular, () => remove(task.id))),
        lock ? h(Notice, { text: t('locked', { hint: lock.hint ?? lock.code }), extra: { [HOOK.lock]: lock.code } }) : null,
        refusal ? h(Notice, { text: refusal, error: true, extra: { [HOOK.refusal]: true } }) : null,
        h('textarea', { className: S.area, 'aria-label': t('taskNote'), value: task.note, onChange: set('note') }))
    }

    /** A memo: a card with the accent edge (view), or its text area and delete (edit). */
    function MemoRow({ memo, editing, t, edit, remove, invalid }) {
      if (!editing) return h('li', { className: classes(S.card, S.memo), [HOOK.memo]: memo.id }, h('p', { className: S.memoText }, memo.text))
      return h('li', { className: rowClass(invalid), 'aria-invalid': invalid || undefined, [HOOK.memo]: memo.id },
        h('textarea', { className: S.area, 'aria-label': t('memoText'), value: memo.text, onChange: (event) => edit(memo.id, event.target.value) }),
        h('div', { className: S.field }, iconButton(t('deleteMemo'), IconTrashOutlineRegular, () => remove(memo.id))))
    }

    /** A draft board: the fields the route takes, nothing else (§4). */
    const draftOf = (board) => ({
      baseRevision: board.revision,
      tasks: board.tasks.map(({ id, parentId, title, note, status, progress }) => ({ id, parentId, title, note, status, progress })),
      memos: board.memos.map(({ id, text }) => ({ id, text })),
    })

    // ---- The routine form ----------------------------------------------------------------------

    /**
     * A span group's fields from a saved span, in whole units. A remainder below the small unit cannot
     * be shown, so such a span is flagged (`inexactSpans`) and Save waits for the owner to change it.
     */
    const unitsOf = (seconds, { big, small }) => (Number.isInteger(seconds)
      ? [String(Math.floor(seconds / big)), String(Math.floor((seconds % big) / small))]
      : ['', ''])
    /** The saved spans the form's fields cannot show exactly, as `[group name, seconds]`. */
    const inexactSpans = (routine) => Object.entries(BOARD.span)
      .map(([name, span]) => [name, routine?.[span.key]])
      .filter(([name, seconds]) => Number.isInteger(seconds) && seconds % BOARD.span[name].small !== 0)
    /** The form's fields from a saved routine (or empty, Unlimited, without one). */
    function formOf(routine) {
      const [intervalHours, intervalMinutes] = unitsOf(routine?.minIntervalSeconds, BOARD.span.interval)
      const [durationDays, durationHours] = unitsOf(routine?.durationSeconds, BOARD.span.duration)
      return {
        daily: Number.isInteger(routine?.maxWakesPerDay) ? String(routine.maxWakesPerDay) : '',
        intervalHours, intervalMinutes, durationDays, durationHours,
        unlimited: !Number.isInteger(routine?.durationSeconds),
      }
    }
    /** A field as a whole number, `null` when empty, NaN when it is not one. */
    const wholeOf = (text) => (text.trim() === '' ? null : BOARD.whole.test(text.trim()) ? Number(text.trim()) : Number.NaN)
    /** Seconds from a span group's whole-unit fields, `null` when both are empty. */
    const secondsOf = (big, small, span) => (big === null && small === null ? null : (big ?? 0) * span.big + (small ?? 0) * span.small)
    /**
     * The form read as routine settings, checked only for the obvious (whole numbers, above zero, at
     * least one gate): the server applies the full rules and its refusal is shown as it comes.
     */
    function settingsOfForm(form) {
      const fields = [form.daily, form.intervalHours, form.intervalMinutes, form.durationDays, form.durationHours].map(wholeOf)
      if (fields.some(Number.isNaN)) return { error: 'routineWhole' }
      const [daily, intervalHours, intervalMinutes, durationDays, durationHours] = fields
      const interval = secondsOf(intervalHours, intervalMinutes, BOARD.span.interval)
      const duration = form.unlimited ? null : secondsOf(durationDays, durationHours, BOARD.span.duration)
      if (daily === 0 || interval === 0 || (!form.unlimited && !(duration > 0))) return { error: 'routinePositive' }
      if (daily === null && interval === null) return { error: 'routineGate' }
      return { settings: { maxWakesPerDay: daily, minIntervalSeconds: interval, durationSeconds: duration } }
    }
    /** Routine settings as the route takes them: only the gates set, and a duration or `unlimited`. */
    const routinePayload = ({ maxWakesPerDay, minIntervalSeconds, durationSeconds }) => ({
      ...(Number.isInteger(maxWakesPerDay) ? { maxWakesPerDay } : {}),
      ...(Number.isInteger(minIntervalSeconds) ? { minIntervalSeconds } : {}),
      ...(Number.isInteger(durationSeconds) ? { durationSeconds } : { unlimited: true }),
    })
    const isExpired = (task) => task.blockedReason === BOARD.expiredReason || task.wake?.state === BOARD.wakeState.expired

    /** A whole-number field of the form (empty: none). */
    const NumberField = ({ label, value, onChange, unit, disabled }) => h('label', { className: S.field },
      h(Input, { className: S.number, type: BOARD.native.number, min: BOARD.routine.min, step: 1, 'aria-label': label, value, disabled, onChange }), unit)

    /**
     * A task's routine: what it did today and when it wakes next, then the settings form (Save, Remove,
     * Renew). Keyed by the saved settings (TaskDetail), so a routine changed elsewhere resets the form.
     */
    function RoutineForm({ t, task, board, clock, write }) {
      const routine = task.routine
      // The saved routine as fields: what a span group's fields are compared with to tell an owner's change.
      const initial = React.useMemo(() => formOf(routine), [])
      const [form, setForm] = React.useState(initial)
      const [error, setError] = React.useState(undefined)
      const name = React.useId()
      const update = (key, value) => { setForm({ ...form, [key]: value }); setError(undefined) }
      const field = (key) => (event) => update(key, event.target.value)
      // A changed field of a span group means the owner chose its new value, so its saved span no longer holds Save back.
      const changed = (name) => BOARD.span[name].fields.some((key) => form[key] !== initial[key])
      const holding = inexactSpans(routine).filter(([name]) => !changed(name))
      const send = (value, extra) => void write.send(BOARD.route.routine, { taskId: task.id, expectedVersion: task.version, routine: value, ...extra }, 'routineSaved')
      const save = () => { const read = settingsOfForm(form); if (read.error) setError(read.error); else send(routinePayload(read.settings)) }
      const today = routine?.today
      const zone = board.timeZone
      const expired = isExpired(task)
      const radio = (unlimited, label) => h('label', { className: S.field },
        h('input', { type: BOARD.native.radio, name, checked: form.unlimited === unlimited, onChange: () => update('unlimited', unlimited) }), label)
      const disabled = write.busy
      return h(Section, { title: t('routine'), extra: { [HOOK.routineForm]: task.id } },
        h(WakeMeta, { t, task, clock }),
        routine
          ? h(Facts, { pairs: [
            [t('today'), today ? (Number.isInteger(today.limit) ? t('todayCount', { used: today.used, limit: today.limit, zone }) : t('todayUsed', { used: today.used, zone })) : undefined],
            [t('nextWake'), joinText(clock(task.wake?.nextAt), reasonText(t, task.wake)) || undefined],
            [t('lastWake'), clock(task.wake?.lastAt)],
            [t('expires'), routine.expiresAt === null ? t('noExpiry') : clock(routine.expiresAt)],
          ] })
          : h(Notice, { text: t('routineNone') }),
        expired ? h(Notice, { text: t('expiredNotice', { time: clock(routine?.expiresAt) ?? '' }), error: true }) : null,
        h(NumberField, { label: t('routineDaily'), value: form.daily, onChange: field('daily'), disabled }),
        h('fieldset', { className: S.fieldset, disabled },
          h('legend', null, t('routineInterval')),
          h('div', { className: S.field },
            h(NumberField, { label: t('intervalHours'), value: form.intervalHours, onChange: field('intervalHours'), unit: t('hoursUnit') }),
            h(NumberField, { label: t('intervalMinutes'), value: form.intervalMinutes, onChange: field('intervalMinutes'), unit: t('minutesUnit') }))),
        h('fieldset', { className: S.fieldset, disabled },
          h('legend', null, t('routineDuration')),
          radio(true, t('unlimited')),
          radio(false, t('finite')),
          h('div', { className: S.field },
            h(NumberField, { label: t('durationDays'), value: form.durationDays, onChange: field('durationDays'), unit: t('daysUnit'), disabled: form.unlimited }),
            h(NumberField, { label: t('durationHours'), value: form.durationHours, onChange: field('durationHours'), unit: t('hoursUnit'), disabled: form.unlimited }))),
        holding.map(([name, seconds]) => h(Notice, { key: name, text: t(BOARD.span[name].inexact, { value: spanText(t, seconds) }) })),
        error ? h(Notice, { text: t(error), error: true }) : null,
        h('div', { className: S.field },
          button(t('saveRoutine'), save, { variant: BOARD.variant.primary, disabled: disabled || holding.length > 0, [HOOK.action]: BOARD.action.save }),
          routine ? button(t('removeRoutine'), () => send(null), { variant: BOARD.variant.outline, disabled, [HOOK.action]: BOARD.action.remove }) : null,
          // Renewing restarts the saved duration (a new period); it resends the saved settings, not the form's.
          routine && (expired || routine.expiresAt !== null)
            ? button(t('renew'), () => send(routinePayload(routine), { renew: true }), { variant: BOARD.variant.outline, disabled, [HOOK.action]: BOARD.action.renew })
            : null))
    }

    /**
     * The owner's decision on a task's open review: Confirm (→ done), or Reject to a status the task may
     * take (the first allowed one preselected, so a reject is one click too). The one control both the
     * board's card and the task's detail draw (the user, 2026-11-29: reviewing must not need the
     * withdrawn judge screen or a second screen at all).
     */
    function ReviewDecision({ t, task, write }) {
      const review = task.review
      const destinations = list(task.allowed)
      const [to, setTo] = React.useState(destinations[0])
      const chosen = destinations.includes(to) ? to : destinations[0]
      const decide = (decision, extra) => void write.send(BOARD.route.review, { reviewId: review.reviewId, decision, ...extra }, 'reviewDone')
      const id = React.useId()
      return h('div', { className: S.field, role: 'group', 'aria-label': t('reviewOf', { title: task.title }) },
        button(t('confirm'), () => decide(BOARD.decisions.confirm), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.decision]: BOARD.decisions.confirm }),
        destinations.length > 0 ? h(React.Fragment, null,
          h('label', { htmlFor: id }, t('rejectTo')),
          h('select', { id, className: S.select, value: chosen, onChange: (event) => setTo(event.target.value) },
            destinations.map((status) => h('option', { key: status, value: status }, statusText(t, status)))),
          button(t('reject'), () => decide(BOARD.decisions.reject, { to: chosen }), { variant: BOARD.variant.outline, disabled: write.busy, [HOOK.decision]: BOARD.decisions.reject }))
          : null)
    }

    /** A card's open review: who asked, then the decision itself, right on the board. */
    const CardReview = ({ t, task, write }) => h('div', { className: S.reviewBox, [HOOK.review]: task.review.reviewId },
      h('p', { className: S.meta }, t('reviewAsk', { by: vocabText(t, BOARD.vocab.by, task.review.by) })),
      h(ReviewDecision, { t, task, write }))

    /** The open review on the detail screen: what was asked to be confirmed, and the same decision. */
    function Review({ t, task, clock, write }) {
      const review = task.review
      return h(Section, { title: t('review'), extra: { [HOOK.review]: review.reviewId } },
        h(Facts, { pairs: [
          [t('reviewBy'), vocabText(t, BOARD.vocab.by, review.by)],
          [t('reviewAt'), clock(review.at)],
          [t('reviewTitle'), review.snapshot?.title],
          [t('reviewProgress'), Number.isFinite(review.snapshot?.progress) ? percentText(review.snapshot.progress) : undefined],
        ] }),
        review.snapshot?.note ? h('blockquote', { className: S.quote, 'aria-label': t('reviewNote') }, review.snapshot.note) : null,
        h(ReviewDecision, { t, task, write }))
    }

    /** A session's last report, quoted and collapsed (its text comes from the session: plain text). */
    const LastReport = ({ t, report, clock }) => (report
      ? h('details', { [HOOK.report]: report.outcome },
        h('summary', null, t('lastReport', { time: clock(report.at) ?? '', outcome: vocabText(t, BOARD.vocab.outcome, report.outcome) })),
        h('blockquote', { className: S.quote }, report.text, report.truncated ? h('span', null, ' ', t('truncated')) : null))
      : null)

    /** A task's detail screen: status, lock, note, sessions, routine, review, activity. */
    function TaskDetail({ t, board, task, clock, write, back, lines }) {
      const routineKey = JSON.stringify(task.routine ? [task.routine.maxWakesPerDay, task.routine.minIntervalSeconds, task.routine.durationSeconds, task.routine.period] : null)
      const sessions = list(task.sessions)
      const activity = list(task.activity)
      return h(Screen, { title: task.title, back, focus: true, lines, extra: { [HOOK.detail]: task.id } },
        h('div', { className: S.meta, [HOOK.task]: task.id, [HOOK.status]: task.status },
          h(Chip, { t, status: task.status }),
          isOpen(task) ? h(Meter, { value: task.progress, max: BOARD.progress.max, label: t('taskProgress') }) : null,
          isOpen(task) ? h('span', { className: S.percent }, percentText(task.progress)) : null),
        task.lock ? h(Notice, { text: t('locked', { hint: task.lock.hint ?? task.lock.code }), extra: { [HOOK.lock]: task.lock.code } }) : null,
        task.note ? h('p', { className: S.note, [HOOK.note]: true }, task.note) : null,
        h(Section, { title: t('sessions') },
          sessions.length > 0
            ? h(SessionList, { t, sessions, label: t('sessionsOf', { title: task.title }), more: (session) => h(LastReport, { t, report: session.lastReport, clock }) })
            : h(Notice, { text: t('noSessions') })),
        h(RoutineForm, { key: routineKey, t, task, board, clock, write }),
        task.review ? h(Review, { key: task.review.reviewId, t, task, clock, write }) : null,
        h(Section, { title: t('activity') },
          activity.length === 0 ? h(Notice, { text: t('noActivity') }) : h('ol', { className: S.list }, activity.map((entry, index) =>
            h('li', { key: index, [HOOK.activity]: entry.kind },
              h('span', { className: S.meta }, joinText(clock(entry.at), vocabText(t, BOARD.vocab.activity, entry.kind))),
              h('span', null, entry.text))))))
    }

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

    /** The settings screen: the auto-update model with its privacy note, the Stop pause and the imported tasks. */
    function Settings({ t, board, write, back, lines }) {
      const models = useModels()
      const id = React.useId()
      const choices = new Map(list(models?.list).map((model) => [modelKey(model), model]))
      const current = board.updater?.model ?? null
      const key = modelKey(current)
      const setting = (payload) => void write.send(BOARD.route.settings, payload, 'settingSaved')
      const pick = (event) => {
        const model = choices.get(event.target.value)
        setting({ updaterModel: model ? { provider: model.provider, model: model.model } : null })
      }
      const held = board.imported?.held ?? 0
      return h(Screen, { title: t('settings'), back, focus: true, lines, extra: { [HOOK.settings]: true } },
        h(Section, { title: t('updaterModel') },
          h('label', { htmlFor: id, className: S.subheading }, t('updaterModel')),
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
            h('div', null, button(t('resume'), () => setting({ resume: true }), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: BOARD.action.resume })))
          : null,
        held > 0
          ? h(Section, { title: t('enableImported'), extra: { [HOOK.imported]: held } },
            h(Notice, { text: t('imported', { n: held }) }),
            h('div', null, button(t('enableImported'), () => setting({ enableImported: true }), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: BOARD.action.enable })))
          : null,
        // The old board could not be imported yet (its owner could not be proved); it is retried at each start.
        board.cutoverBlocked
          ? h(Section, { title: t('importBlocked'), extra: { [HOOK.cutoverBlocked]: true } }, h(Notice, { text: t('importBlockedText', { why: board.cutoverBlocked.why }), error: true }))
          : null)
    }

    // ---- The tab -------------------------------------------------------------------------------

    /**
     * The manager's board: its screens, the edit draft and the view's disclosures. The draft lives here,
     * so a draft is never mixed with live changes: a save against an older revision is refused `stale`
     * and the draft stays, so nothing typed is lost.
     */
    function ManagerBoard({ t, board, lost, closed, language }) {
      const [screen, setScreen] = React.useState({ name: BOARD.screen.board })
      // Focus moves to a screen's heading on every switch, but not when the tab first mounts.
      const [moved, setMoved] = React.useState(false)
      const [draft, setDraft] = React.useState(undefined)
      const [flips, setFlips] = React.useState(() => new Set())
      const write = useWrite(t)
      const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
      const go = (name, taskId) => { setScreen({ name, taskId }); setMoved(true); write.clear() }
      const back = { label: t('back'), onClick: () => go(BOARD.screen.board) }
      const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null, write.outcome ? { text: write.outcome.text, error: write.outcome.error } : null]
      const editing = draft !== undefined
      // Each screen is keyed by its name, so switching remounts its frame and its heading takes the focus.
      const framed = (content) => h(Root, { mode: editing ? BOARD.mode.edit : BOARD.mode.view }, content)
      if (screen.name === BOARD.screen.settings) return framed(h(Settings, { key: screen.name, t, board, write, back, lines }))
      if (screen.name === BOARD.screen.detail) {
        const task = board.tasks.find((each) => each.id === screen.taskId)
        return framed(task
          ? h(TaskDetail, { key: task.id, t, board, task, clock, write, back, lines })
          : h(Screen, { key: screen.name, title: t('title'), back, focus: true, lines: [...lines, { text: t('missingTask') }] }))
      }
      const shown = editing ? draft : board
      const live = new Map(board.tasks.map((task) => [task.id, task]))
      const change = (next) => { setDraft(next); write.clear() }
      const editTask = (id, name, value) => change({ ...draft, tasks: draft.tasks.map((task) => (task.id === id ? { ...task, [name]: value } : task)) })
      const addTask = (parentId) => change({ ...draft, tasks: [...draft.tasks, { id: randomId(BOARD.id.task), parentId, title: '', note: '', status: BOARD.initialStatus, progress: BOARD.progress.min }] })
      const removeTask = (id) => { const gone = subtree(draft.tasks, id); change({ ...draft, tasks: draft.tasks.filter((task) => !gone.has(task.id)) }) }
      const editMemo = (id, text) => change({ ...draft, memos: draft.memos.map((memo) => (memo.id === id ? { ...memo, text } : memo)) })
      const addMemo = () => change({ ...draft, memos: [...draft.memos, { id: randomId(BOARD.id.memo), text: '' }] })
      const removeMemo = (id) => change({ ...draft, memos: draft.memos.filter((memo) => memo.id !== id) })
      const submit = async () => { if ((await write.send(BOARD.route.board, draft, 'saved', draft)).done) setDraft(undefined) }
      const view = {
        t, clock, shape: shapeOf(shown.tasks),
        flipped: (key) => flips.has(key),
        flip: (key) => setFlips((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next }),
        openTask: (taskId) => go(BOARD.screen.detail, taskId),
        write,
      }
      const refused = write.outcome?.error ? write.outcome : undefined
      const addButton = (label, onClick) => h('div', null, h(Button, { ...BOARD.button, onClick }, h(IconPlusOutlineRegular, { size: BOARD.icon }), ' ', label))
      // Edit mode lists every task flat in tree order (no condensing, grouping or collapse), so each field stays reachable.
      const tasks = shown.tasks.length === 0
        ? h(Empty, { t })
        : editing
          ? h('ul', { className: S.list }, treeOf(shown.tasks).map(({ task, depth }) =>
            h(TaskEdit, { key: task.id, task, depth, t, edit: editTask, add: addTask, remove: removeTask, refusal: refused?.itemId === task.id ? refused.text : undefined, live })))
          : h(TaskTree, { view })
      const actions = editing
        ? [button(t('save'), submit, { key: 'save', variant: BOARD.variant.primary, disabled: write.busy }),
          button(t('cancel'), () => change(undefined), { key: 'cancel', disabled: write.busy })]
        : [h(Button, { key: 'edit', ...BOARD.button, onClick: () => change(draftOf(board)), [HOOK.action]: BOARD.action.edit }, h(IconEditOutlineRegular, { size: BOARD.icon }), ' ', t('edit')),
          button(t('settings'), () => go(BOARD.screen.settings), { key: 'settings', [HOOK.action]: BOARD.action.settings })]
      const unassigned = list(board.unassigned)
      return framed(h(Screen, {
        key: screen.name, title: joinText(t('tasks'), t('unfinished', { n: shown.tasks.filter(isOpen).length })), actions, focus: moved,
        lines: [...lines, editing && board.revision !== draft.baseRevision ? { text: t('changedMeanwhile') } : null],
      },
      editing && board.revision !== draft.baseRevision ? h('div', null, button(t('reload'), () => change(undefined))) : null,
      !editing && shown.tasks.length > 0 ? h(Summary, { tasks: shown.tasks, t }) : null,
      tasks,
      editing ? addButton(t('addTask'), () => addTask(null)) : null,
      !editing && unassigned.length > 0
        ? h(Section, { title: t('unassigned'), extra: { [HOOK.unassigned]: true } }, h(SessionList, { t, sessions: unassigned, label: t('unassigned') }))
        : null,
      h('div', { className: S.bar }, h('h3', { className: S.heading }, t('memos'))),
      shown.memos.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list },
        shown.memos.map((memo) => h(MemoRow, { key: memo.id, memo, editing, t, edit: editMemo, remove: removeMemo, invalid: refused?.itemId === memo.id }))),
      editing ? addButton(t('addMemo'), addMemo) : null))
    }

    /** The board's root, wearing its mode (view or edit) for the page's own parts and tests. */
    const Root = ({ mode, children }) => h('div', { className: S.root, [HOOK.root]: mode }, children)

    function makeTab(ctx, feed) {
      const t = ctx.locale.bind(BOARD.locale)
      /**
       * The tab on one session: the board itself only on the manager's conversation, a short note on
       * any other (the board's data is never drawn there).
       */
      return function TaskboardTab({ sessionId }) {
        const language = useLanguage(ctx)
        const { board, lost, closed, unavailable } = useFeed(feed)
        if (board === undefined) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') }))
        if (board.managerSessionId !== sessionId) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: t('foreign'), extra: { [HOOK.foreign]: true } }))
        return h(ManagerBoard, { t, board, lost, closed, language })
      }
    }

    function makeHeaderEntry(ctx, feed) {
      const t = ctx.locale.bind(BOARD.locale)
      /**
       * The checklist button, only on the manager's conversation: it needs the board's
       * `managerSessionId`, so a mounted entry holds the board feed like a mounted tab does.
       */
      return function TaskboardEntry({ sessionId }) {
        useLanguage(ctx)
        const { board } = useFeed(feed)
        if (board === undefined || board.managerSessionId !== sessionId) return null
        return iconButton(t('open'), IconChecklistOutlineRegular, () => ctx.sidebarRight.openTab(BOARD.kind))
      }
    }

    function apply(ctx) {
      const t = ctx.locale.bind(BOARD.locale)
      const feed = createFeed(ctx)
      ctx.effect(() => ctx.locale.register(BOARD.locale, { en, zh }), BOARD.name + ': dictionaries')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.id = BOARD.styleId
        style.textContent = css
        document.head.appendChild(style)
        return () => style.remove()
      }, BOARD.name + ': styles')
      // A page type: opened by kind, one per pane, recognising no resource address. `keepMounted`: the
      // draft lives in the body's state, so hiding the column or docking must not unmount it (§4).
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: BOARD.name, kind: BOARD.kind, keepMounted: true, title: () => t('title'),
        guide: [{ id: BOARD.guide.id, order: BOARD.guide.order, title: () => t('title'), description: () => t('guideDescription'), icon: IconChecklistOutlineRegular }],
      }), BOARD.name + ': tab type')
      ctx.effect(() => ctx.slots.inject(BOARD.tabSlot, () => ctx.slots.register({ name: BOARD.tabSlot, key: BOARD.name, locale: BOARD.locale }, makeTab(ctx, feed))), BOARD.name + ': tab body')
      ctx.effect(() => ctx.slots.inject(BOARD.header.slot, () => ctx.slots.register({
        name: BOARD.header.slot, id: BOARD.header.id, order: BOARD.header.order, locale: BOARD.locale,
      }, makeHeaderEntry(ctx, feed))), BOARD.name + ': header entry')
    }

    return { name: BOARD.name, inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'], apply }
  },
})
