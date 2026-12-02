/**
 * Fishball's native Task board tab, shared feed, and owner controls. The board belongs to the
 * manager conversation; the host remains authoritative for task changes and every owner write.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  factory(require) {
    const React = require('react')
    const {
      Button, Tooltip, IconChecklistOutlineRegular, IconArchiveOutlineRegular, IconRefreshOutlineRegular,
      IconChevronDownOutlineRegular, IconCheckCircleFillRegular, IconCloseCircleFillRegular, IconSettingsOutlineRegular, IconCloseOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    /** Seconds per unit for displaying reminder intervals. */
    const SECONDS = Object.freeze({ second: 1, minute: 60, hour: 3600, day: 86400 })
    /** The row's constants as this chunk needs them (restated: a browser chunk imports no module). */
    const BOARD = Object.freeze({
      name: 'fishball-taskboard',
      locale: 'fishball-taskboard',
      kind: 'fishball-taskboard',
      route: Object.freeze({
        board: 'api/fishball-taskboard/board', events: 'api/fishball-taskboard/events',
        settings: 'api/fishball-taskboard/settings', models: 'api/fishball-taskboard/models',
        drop: 'api/fishball-taskboard/drop', approve: 'api/fishball-taskboard/approve', reopen: 'api/fishball-taskboard/reopen',
        sendBack: 'api/fishball-taskboard/send-back', feedback: 'api/fishball-taskboard/feedback', reminder: 'api/fishball-taskboard/reminder',
      }),
      /** The reads name the owner's IANA zone; the server keeps the last valid one as the board's day (§6). */
      zoneQuery: '?tz=',
      /**
       * Core's page stream (fishball-shared `SEAM_PAGE_STREAM`, restated): the browser service
       * fishball-ui provides, and the board's topic on it. Its frames are `{managerSessionId, board}`.
       */
      pageStream: Object.freeze({ client: 'fishballPageStream', topic: 'fishball-taskboard' }),
      health: Object.freeze({ live: 'live', closed: 'closed' }),
      statuses: Object.freeze(['awaiting_review', 'in_progress', 'blocked', 'watching', 'todo', 'done', 'dropped']),
      awaitingReview: 'awaiting_review',
      done: 'done',
      dropped: 'dropped',
      waitingSlot: 'fishball.waiting.row',
      waitingSource: 'data-fishball-waiting-source',
      reviewWash: '18%',
      level: Object.freeze({ info: 'info', error: 'error' }),
      blockHook: Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' }),
      reminder: Object.freeze({
        active: 'active', passive: 'passive', due: 'due', suspended: 'suspended',
        upsert: 'upsert', cancel: 'cancel', acknowledge: 'acknowledge',
        once: 'at', repeat: 'every_seconds', daily: 'daily', minIntervalSeconds: SECONDS.minute,
        offsetSuffix: /(?:Z|[+-]\d{2}:\d{2})$/i,
      }),
      running: 'running',
      /**
       * The wake states the view acts on (TaskView.wake.state); held, expired and waiting-for-owner stay
       * visible beside running sessions (a waiting session blocks the task even while another runs).
       */
      wakeState: Object.freeze({ waiting: 'waiting', held: 'held', expired: 'expired', waitingForOwner: 'waiting-for-owner' }),
      progress: Object.freeze({ min: 0, max: 100 }),
      /** The Reopen line's bound, restated from the host (OWNER.instructionChars): the field stops there. */
      instructionChars: 500,
      feedbackChars: 500,
      reminderLabelChars: 120,
      key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
      percent: 100,
      percentSign: '%',
      classSeparator: ' ',
      textSeparator: ' · ',
      listSeparator: ', ',
      /** A close's outcome for a session it could not stop or release (the host's SESSION_OUTCOME.failed). */
      failedOutcome: 'failed',
      routeSeparator: ' / ',
      /** A session's short id: this prefix and the first characters of its id (the mock's `S-…`). */
      shortId: Object.freeze({ prefix: 'S-', length: 6 }),
      /** A span as copy, largest unit first (locale key, seconds); units of zero are left out. */
      spanUnits: Object.freeze([['days', SECONDS.day], ['hours', SECONDS.hour], ['minutes', SECONDS.minute], ['seconds', SECONDS.second]].map(Object.freeze)),
      code: Object.freeze({ stale: 'stale', reviewStale: 'REVIEW_STALE', reviewUnavailable: 'REVIEW_UNAVAILABLE', hookStale: 'HOOK_STALE', unavailable: 'board-unavailable' }),
      http: Object.freeze({ ok: 200 }),
      motion: Object.freeze({ query: '(prefers-reduced-motion: reduce)', durationMs: 160, easing: 'ease-out', entryPx: 6 }),
      screen: Object.freeze({ board: 'board', settings: 'settings' }),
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
      settingsSlots: Object.freeze(['fishball.settings.core-preferences', 'fishball.plugins.core-preferences']),
      guide: Object.freeze({ id: 'board', order: 60 }),
      tooltip: Object.freeze({ side: 'bottom', align: 'end', portal: true }),
      button: Object.freeze({ type: 'button', size: 'sm', variant: 'ghost' }),
      variant: Object.freeze({ primary: 'primary', outline: 'outline' }),
      /** The view's own controls are native elements of these types. */
      native: Object.freeze({ button: 'button', text: 'text' }),
      icon: 16,
      smallIcon: 14,
      /**
       * The owner's Drop / Reopen slot box (CSS px): the action and the Cancel that replaces it have this
       * one size whatever their icon, so the way back covers exactly the control that was pressed.
       */
      slotPx: 28,
      /** The board-clean fish's size (CSS px). */
      fishPx: 44,
      /** A note longer than this many code points, or with a line break, is clamped behind "Show more". */
      note: Object.freeze({ clampChars: 120, lineBreak: '\n' }),
      /** The quote glyph of the approved mock (DSH ships no quote icon), drawn at the card's top right. */
      quoteGlyph: Object.freeze({ viewBox: '0 0 24 24', path: 'M4 5h7v6l-4 6H4l3-6H4z M14 5h7v6l-4 6h-3l3-6h-3z', stroke: 1.6 }),
      /** What a click on a card's plain parts leaves to the control it landed on, or to an open confirmation (it never quotes then). */
      interactive: 'button,a,input,textarea,select,summary,label,[data-fishball-confirm]',
      styleId: 'fishball-taskboard-style',
      /**
       * The accent: Fishball's magenta (fishball-ui's brand `accent.fishball.color`), or DSH's own
       * accent while the Fishball page wears the DeepSeek brand. Only fills and marks use it, never
       * small text: #EC0A6E is 4.36:1 on white, under the 4.5:1 text minimum.
       */
      accent: Object.freeze({ fishball: '#EC0A6E', brandAttribute: 'data-fishball-page-brand', deepseek: 'deepseek', business: '--dsw-alias-state-business-primary' }),
      /**
       * The smiling fish of the instance's onboarding welcome (dsh-instance client.onboarding.js
       * `FISH_MARK`, hero view box and `smileEye`), restated: a browser chunk imports nothing, and the
       * board shows it when no open task is left (the user, 2026-11-30). Change both together.
       */
      fish: Object.freeze({
        viewBox: '1.6 4.6 17.8 17.8',
        body: 'M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z',
        smileEye: 'M15.0 6.9 L17.0 8.9 L16.4 9.5 L15.0 8.1 L13.6 9.5 L13.0 8.9 Z',
        fill: 'currentColor',
      }),
      cssVar: Object.freeze({ accent: '--fb-tb-accent', tone: '--fb-tb-tone', fill: '--fb-tb-fill' }),
      token: Object.freeze({
        secondary: '--dsw-alias-label-secondary', tertiary: '--dsw-alias-label-tertiary',
        warn: '--dsw-alias-state-warn-primary', success: '--dsw-alias-state-success-primary',
        /** DSH's violet state colour: no other status uses it, so awaiting review reads apart from in progress (accent), blocked (amber) and done (green). */
        review: '--dsw-alias-state-done-primary', watching: '--dsw-alias-state-business-primary',
      }),
      /** View-only disclosure keys (never saved, reset when the tab remounts); each names a state flipped from its default. */
      flip: Object.freeze({ details: 'details:', note: 'note:' }),
      mix: Object.freeze({ chip: '14%', summary: '4%', memo: '5%', glowBorder: '55%', glowRing: '14%', doneFill: '6%', error: '8%', reviewBorder: '45%', reviewFill: '5%', badge: '45%', hover: '6%', }),
      /** Locale key prefixes of the server's vocabularies; a value without copy is shown as given (or not at all, `wake.`). */
      vocab: Object.freeze({ status: 'status.', session: 'session.', wake: 'wake.', reason: 'reason.' }),
      /** The public hooks of the tab's markup (what tests and other parts may read). */
      hook: Object.freeze({
        root: 'data-fishball-taskboard', task: 'data-fishball-task', status: 'data-status', condensed: 'data-condensed', chip: 'data-fishball-status',
        title: 'data-fishball-title', summary: 'data-fishball-taskboard-summary', count: 'data-fishball-count',
        bar: 'data-fishball-status-bar', segment: 'data-fishball-segment', segmentCount: 'data-count', average: 'data-fishball-average',
        clean: 'data-fishball-board-clean', fish: 'data-fishball-fish', quote: 'data-fishball-quote', running: 'data-fishball-running',
        confirm: 'data-fishball-confirm', reopenInput: 'data-fishball-reopen-input',
        note: 'data-fishball-note', details: 'data-fishball-task-details', memo: 'data-fishball-memo', empty: 'data-fishball-empty',
        foreign: 'data-fishball-foreign', sessionRow: 'data-fishball-session-row', sessionState: 'data-fishball-session-state', shared: 'data-fishball-shared',
        unassigned: 'data-fishball-unassigned', wake: 'data-fishball-wake', settings: 'data-fishball-settings',
        model: 'data-fishball-updater-model', paused: 'data-fishball-paused', imported: 'data-fishball-imported', action: 'data-fishball-action',
        cutoverBlocked: 'data-fishball-import-blocked', delivery: 'data-fishball-delivery',
        section: 'data-fishball-status-section', sectionToggle: 'data-fishball-section-toggle',
        review: 'data-fishball-review', feedbackInput: 'data-fishball-feedback-input', block: 'data-fishball-block', reminder: 'data-fishball-reminder',
      }),
      /** The board's root wears its mode: the board is read-only, so always `view`. */
      mode: Object.freeze({ view: 'view' }),
      /** The buttons that tests address (their hook values). */
      action: Object.freeze({
        resume: 'resume', enable: 'enable-imported', settings: 'settings', back: 'back',
        drop: 'drop', confirmDrop: 'confirm-drop', approve: 'approve', reopen: 'reopen', confirmReopen: 'confirm-reopen', cancel: 'cancel',
        sendBack: 'send-back', confirmSendBack: 'confirm-send-back', reply: 'reply', confirmReply: 'confirm-reply',
        addReminder: 'add-reminder', editReminder: 'edit-reminder', cancelReminder: 'cancel-reminder',
        acknowledgeReminder: 'acknowledge-reminder', saveReminder: 'save-reminder',
      }),
      /**
       * The owner actions: the route each posts to, its success copy (given the task's `title`) and,
       * for the two that close a task (and so stop its sessions), the copy naming sessions that could
       * not be stopped.
       */
      owner: Object.freeze({
        drop: Object.freeze({ name: 'drop', route: 'drop', done: 'dropped', unstopped: 'droppedUnstopped' }),
        approve: Object.freeze({ name: 'approve', route: 'approve', done: 'approved', unstopped: 'approvedUnstopped' }),
        reopen: Object.freeze({ name: 'reopen', route: 'reopen', done: 'reopened' }),
        sendBack: Object.freeze({ name: 'sendBack', route: 'sendBack', done: 'sentBack' }),
        feedback: Object.freeze({ name: 'feedback', route: 'feedback', done: 'feedbackSent' }),
        reminder: Object.freeze({ name: 'reminder', route: 'reminder', done: 'reminderSaved' }),
      }),
      /** A settings write's success copy (in the owner actions' shape). */
      settingCopy: Object.freeze({ done: 'settingSaved' }),
      css: Object.freeze({
        root: 'fb-tb', bar: 'fb-tb-bar', heading: 'fb-tb-heading', list: 'fb-tb-list', head: 'fb-tb-head',
        card: 'fb-tb-card', title: 'fb-tb-title', memoText: 'fb-tb-memo-text', meta: 'fb-tb-meta', note: 'fb-tb-note', noteBox: 'fb-tb-note-box',
        clamp: 'fb-tb-clamp', link: 'fb-tb-link', meter: 'fb-tb-meter', fill: 'fb-tb-fill', percent: 'fb-tb-percent',
        chip: 'fb-tb-chip', summary: 'fb-tb-summary', counts: 'fb-tb-counts', count: 'fb-tb-count', overall: 'fb-tb-overall',
        stack: 'fb-tb-stack', segment: 'fb-tb-segment', clean: 'fb-tb-clean', fish: 'fb-tb-fish',
        quote: 'fb-tb-quote', quoteMark: 'fb-tb-quote-mark', running: 'fb-tb-running', slot: 'fb-tb-slot', confirm: 'fb-tb-confirm', input: 'fb-tb-input',
        editor: 'fb-tb-editor', field: 'fb-tb-field', cardActions: 'fb-tb-card-actions',
        toggle: 'fb-tb-toggle', chevron: 'fb-tb-chevron', mirror: 'fb-tb-mirror', condensed: 'fb-tb-condensed', line: 'fb-tb-line', mark: 'fb-tb-mark', details: 'fb-tb-details',
        group: 'fb-tb-group', groupToggle: 'fb-tb-group-toggle', memo: 'fb-tb-memo', section: 'fb-tb-section', subheading: 'fb-tb-subheading',
        notice: 'fb-tb-notice', error: 'fb-tb-error', empty: 'fb-tb-empty', select: 'fb-tb-select',
        sessions: 'fb-tb-sessions', session: 'fb-tb-session', shortId: 'fb-tb-short-id', badge: 'fb-tb-badge',
        screen: 'fb-tb-screen', top: 'fb-tb-top', corner: 'fb-tb-corner', srOnly: 'fb-tb-sr-only',
      }),
    })

    const en = {
      title: 'Task board',
      open: 'Open task board',
      guideDescription: "Fishball's tasks, the sessions working on them and when they wake Fishball.",
      foreign: 'The task board belongs to Fishball.',
      unavailable: 'The task board is unavailable: Fishball is not running here.',
      tasks: 'Tasks', memos: 'Memos',
      unfinished: '{n} unfinished', total: '{n} tasks', sectionCount: '{status} ({n})',
      empty: 'Nothing yet.',
      showDetails: 'Show details',
      showMore: 'Show more', showLess: 'Show less',
      settings: 'Settings', boardSettings: 'Task board settings', backToBoard: 'Back to task board',
      'status.todo': 'To do', 'status.in_progress': 'In progress', 'status.blocked': 'Blocked', 'status.awaiting_review': 'Awaiting review', 'status.done': 'Done', 'status.watching': 'Watching', 'status.dropped': 'Dropped',
      loading: 'Loading…',
      lost: 'The board cannot be reached right now; retrying.',
      closed: 'The board cannot be reached. Reopen this tab to try again.',
      changed: 'Not done: the board changed meanwhile. The current board is shown; check and try again.',
      refused: 'Refused ({code}). {hint}',
      failed: 'Not done: the board could not be written. Try again.',
      // The summary.
      openByStatus: 'Open tasks by status', average: 'Average progress of open tasks', clean: 'Well done, board clean',
      // A card.
      progress: 'Progress',
      quoteTask: 'Quote {title} in Fishball chat', quoteLabel: 'Task', quoted: 'Quoted task: {title}',
      quoteRefused: "Can't add a quote to this composer right now.",
      running1: '1 session running', runningN: '{n} sessions running',
      sessionsOf: 'Sessions attached to {title}', untitledSession: 'Untitled session',
      'session.running': 'running', 'session.waiting': 'waiting for you', 'session.idle': 'idle', 'session.unknown': 'unknown', shared: 'shared',
      unassigned: 'Unassigned sessions',
      days: '{n}d', hours: '{n}h', minutes: '{n}m', seconds: '{n}s',
      'wake.due': 'Wakes Fishball', 'wake.next': 'Next wake {time}', 'wake.waiting': 'Waiting for the next opportunity',
      'wake.unknown': 'State unknown', 'wake.expired': 'Routine expired',
      'wake.waiting-for-owner': 'Waiting for you',
      'wake.held': 'Held until you enable imported tasks', 'wake.paused': 'Paused by your Stop',
      'reason.daily-limit': 'Daily maximum reached', 'reason.min-interval': 'Minimum interval not yet passed', 'reason.next-day': 'Next local day',
      deliveryUnconfirmed: 'Delivery to Fishball unconfirmed', importBlocked: 'Old board not imported',
      importBlockedText: 'The previous task board could not be imported yet ({why}). Nothing was changed; it is tried again at each start.',
      // The owner's Drop, Approve and Reopen.
      cancel: 'Cancel',
      dropTask: 'Drop task', dropConfirm: 'Drop this task? Its sessions are stopped and handed back to you (one another open task uses is only detached). It keeps its history.', confirmDrop: 'Drop',
      dropped: 'Task dropped.',
      droppedUnstopped: 'Task dropped. These sessions could not be stopped and were only detached: {sessions}. Fishball has been told.',
      reopenTask: 'Reopen task', reopenPlaceholder: 'Why reopen / how to continue (required)', confirmReopen: 'Reopen',
      reopened: 'Task reopened.',
      approve: 'Approve', approveTask: 'Approve {title}', approved: 'Approved: {title}.',
      reject: 'Reject', sendBack: 'Send back', sentBack: 'Sent back: {title}.', feedbackLabel: 'Feedback', saving: 'Saving…',
      whatToReview: 'What to review', resultSummary: 'Result summary', legacyReview: 'Legacy review',
      approvalBlocked: 'Fishball must submit a fresh review before this task can be approved.',
      reviewStale: 'This review changed or became stale. Check the current card before trying again.',
      reviewUnavailable: 'The attached work could not be verified. The review has not been decided.',
      migrationConflict: 'Session {session} was attached to multiple tasks and needs to be reassigned.',
      parentTask: 'Parent task:', reason: 'Reason:', unblockAt: 'Unblock at:', blockedBy: 'Blocked by:',
      unresolvedDependency: 'Dropped; still unresolved', hookUnavailable: 'Unblock condition unavailable',
      waitingForFeedback: 'User feedback required', nativeFeedback: 'Respond to the original prompt in the attached session.',
      reply: 'Reply', feedbackSent: 'Reply sent: {title}.', watch: 'Waiting for event:',
      'event.tree-settled': 'Managed tree settled', 'event.subagent-settled': 'Subagent settled', 'event.descendant-settled': 'Subagent settled',
      'watch.armed': 'Armed', 'watch.consumed': 'Consumed', 'watch.retired': 'Retired', 'watch.lost': 'Unavailable',
      addReminder: 'Add passive reminder', editReminder: 'Edit', removeReminder: 'Remove reminder', acknowledgeReminder: 'Acknowledge',
      reminderSaved: 'Reminder saved.', reminderRemoved: 'Reminder removed.', reminderAcknowledged: 'Reminder acknowledged.',
      'reminder.active': 'Active', 'reminder.passive': 'Passive', 'reminder.due': 'Due', 'reminder.suspended': 'Suspended',
      'reminder.scheduled': 'Scheduled', 'reminder.finished': 'Finished', reminderNext: 'Next: {time}', reminderLabel: 'Reminder label', reminderTiming: 'Timing',
      'timing.at': 'Once', 'timing.every_seconds': 'Repeat by interval', 'timing.daily': 'Daily',
      reminderDaily: 'Daily at {time} ({zone})', reminderEvery: 'Every {span}',
      reminderAt: 'ISO date and time with an explicit offset or Z', reminderInterval: 'Interval in seconds (minimum {n})',
      reminderTime: 'Local time', reminderZone: 'IANA time zone', save: 'Save',
      approvedUnstopped: 'Approved: {title}. These sessions could not be stopped and were only detached: {sessions}.',
      // Settings.
      boardHost: 'Task board host address', boardHostAutomatic: 'Automatic',
      boardHostEffective: 'Current address: {address}', boardHostUnavailable: 'No address is available automatically.',
      boardHostHint: 'Use an HTTPS address, or HTTP on loopback. Leave blank for Automatic.',
      boardOrigins: 'Allowed connector origins', boardOriginsHosted: 'Hosted connector only',
      boardOriginsHint: 'Enter exact connector web origins, one per line. Empty disables all connector access.',
      boardOriginsReset: 'Use hosted default',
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
      unfinished: '{n} 项未完成', total: '{n} 项任务', sectionCount: '{status}（{n}）',
      empty: '还没有内容。',
      showDetails: '显示详情',
      showMore: '展开', showLess: '收起',
      settings: '设置', boardSettings: '任务板设置', backToBoard: '返回任务板',
      'status.todo': '待办', 'status.in_progress': '进行中', 'status.blocked': '受阻', 'status.awaiting_review': '待复核', 'status.done': '已完成', 'status.watching': '观察中', 'status.dropped': '已放弃',
      loading: '正在载入…',
      lost: '暂时无法连接任务板，正在重试。',
      closed: '无法连接任务板。请重新打开此标签页重试。',
      changed: '未完成：任务板期间已被修改。已显示当前任务板，请核对后重试。',
      refused: '被拒绝（{code}）。{hint}',
      failed: '未完成：无法写入任务板，请重试。',
      openByStatus: '按状态统计的未结束任务', average: '未结束任务的平均进度', clean: '干得好，任务板清空了',
      progress: '进度',
      quoteTask: '在 Fishball 对话中引用 {title}', quoteLabel: '任务', quoted: '已引用任务：{title}',
      quoteRefused: '现在无法向此输入框添加引用。',
      running1: '1 个会话运行中', runningN: '{n} 个会话运行中',
      sessionsOf: '{title} 的关联会话', untitledSession: '无标题会话',
      'session.running': '运行中', 'session.waiting': '等待你处理', 'session.idle': '空闲', 'session.unknown': '未知', shared: '共用',
      unassigned: '未分配的会话',
      days: '{n} 天', hours: '{n} 小时', minutes: '{n} 分钟', seconds: '{n} 秒',
      'wake.due': '唤醒 Fishball', 'wake.next': '下次唤醒 {time}', 'wake.waiting': '等待下一次时机',
      'wake.unknown': '状态未知', 'wake.expired': '例程已到期',
      'wake.waiting-for-owner': '等待你处理',
      'wake.held': '暂停，直到你启用导入的任务', 'wake.paused': '已因你的停止而暂停',
      'reason.daily-limit': '已达每日上限', 'reason.min-interval': '最短间隔未满', 'reason.next-day': '等到本地次日',
      deliveryUnconfirmed: '未确认已送达 Fishball', importBlocked: '旧任务板未导入',
      importBlockedText: '暂时无法导入之前的任务板（{why}）。未作任何改动；每次启动时会重试。',
      cancel: '取消',
      dropTask: '放弃任务', dropConfirm: '放弃此任务？它的会话会被停止并交还给你（仍被其他未结束任务使用的会话只解除关联）。任务记录会保留。', confirmDrop: '放弃',
      dropped: '任务已放弃。',
      droppedUnstopped: '任务已放弃。以下会话无法停止，仅已解除关联：{sessions}。已告知 Fishball。',
      reopenTask: '重新打开任务', reopenPlaceholder: '为什么重新打开 / 如何继续（必填）', confirmReopen: '重新打开',
      reopened: '任务已重新打开。',
      approve: '批准', approveTask: '批准 {title}', approved: '已批准：{title}。',
      reject: '拒绝', sendBack: '退回', sentBack: '已退回：{title}。', feedbackLabel: '反馈', saving: '正在保存…',
      whatToReview: '复核内容', resultSummary: '结果摘要', legacyReview: '旧版复核',
      approvalBlocked: 'Fishball 需要提交新的复核，才能批准此任务。',
      reviewStale: '这项复核已更改或失效。请检查当前卡片后重试。',
      reviewUnavailable: '未能验证关联工作，复核状态没有改变。',
      migrationConflict: '会话 {session} 原先关联了多项任务，需要重新分配。',
      parentTask: '上级任务：', reason: '原因：', unblockAt: '解除时间：', blockedBy: '依赖任务：',
      unresolvedDependency: '已放弃；依赖仍未满足', hookUnavailable: '无法确认解除条件',
      waitingForFeedback: '需要用户反馈', nativeFeedback: '请在关联会话中回复原始提示。',
      reply: '回复', feedbackSent: '已回复：{title}。', watch: '等待事件：',
      'event.tree-settled': '受管会话树已结束', 'event.subagent-settled': '子代理已结束', 'event.descendant-settled': '子代理已结束',
      'watch.armed': '已监听', 'watch.consumed': '已触发', 'watch.retired': '已停止监听', 'watch.lost': '不可用',
      addReminder: '添加被动提醒', editReminder: '编辑', removeReminder: '移除提醒', acknowledgeReminder: '确认已读',
      reminderSaved: '提醒已保存。', reminderRemoved: '已移除提醒。', reminderAcknowledged: '已确认提醒。',
      'reminder.active': '主动', 'reminder.passive': '被动', 'reminder.due': '到期', 'reminder.suspended': '已暂停',
      'reminder.scheduled': '已安排', 'reminder.finished': '已结束', reminderNext: '下次：{time}', reminderLabel: '提醒标签', reminderTiming: '时间设置',
      'timing.at': '一次', 'timing.every_seconds': '按间隔重复', 'timing.daily': '每天',
      reminderDaily: '每天 {time}（{zone}）', reminderEvery: '每 {span}',
      reminderAt: 'ISO 日期和时间，含明确时区偏移或 Z', reminderInterval: '间隔秒数（最少 {n} 秒）',
      reminderTime: '当地时间', reminderZone: 'IANA 时区', save: '保存',
      approvedUnstopped: '已批准：{title}。以下会话无法停止，仅已解除关联：{sessions}。',
      boardHost: '任务板主机地址', boardHostAutomatic: '自动',
      boardHostEffective: '当前地址：{address}', boardHostUnavailable: '没有可自动使用的地址。',
      boardHostHint: '请输入 HTTPS 地址，或在本机使用 HTTP。留空则自动选择。',
      boardOrigins: '允许的连接器来源', boardOriginsHosted: '仅托管连接器',
      boardOriginsHint: '每行填写一个完整的连接器来源。留空并保存会禁用连接器访问。',
      boardOriginsReset: '恢复托管默认设置',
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
    const successVar = cssVar(BOARD.token.success)
    /** Each status's colour, for its chip's dot and tint, its summary segment and a condensed row's mark. */
    const TONE = Object.freeze({
      todo: secondaryVar, in_progress: accentVar, blocked: warnVar, awaiting_review: reviewVar,
      watching: cssVar(BOARD.token.watching), done: successVar, dropped: cssVar(BOARD.token.tertiary),
    })
    /** Each session state's colour, for its badge: running is the accent, unknown a warning. */
    const SESSION_TONE = Object.freeze({ running: accentVar, waiting: warnVar, idle: secondaryVar, unknown: warnVar })
    const tones = BOARD.statuses.map((status) => [HOOK.status, HOOK.count, HOOK.segment].map((hook) => `.${S.root} [${hook}="${status}"]`).join(',') + `{${BOARD.cssVar.tone}:${TONE[status]}}`)
    const sessionTones = Object.entries(SESSION_TONE).map(([state, tone]) => `.${S.root} [${HOOK.sessionState}="${state}"]{${BOARD.cssVar.tone}:${tone}}`)
    const condensedOf = (status) => `.${S.condensed}[${HOOK.status}="${status}"]`
    const focusRing = 'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px'
    const css = [
      `.${S.root}{${BOARD.cssVar.accent}:${BOARD.accent.fishball};position:relative;display:flex;flex-direction:column;gap:12px;padding:12px;height:100%;box-sizing:border-box;overflow:auto;overflow-x:hidden;overflow-anchor:none;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
      `[${BOARD.accent.brandAttribute}="${BOARD.accent.deepseek}"] .${S.root}{${BOARD.cssVar.accent}:${cssVar(BOARD.accent.business)}}`,
      ...tones,
      ...sessionTones,
      // Only the tab's own native controls: DSH's Buttons keep their own focus style.
      `${[S.toggle, S.link, S.groupToggle, S.select, S.quote, S.input, S.segment, S.count].map((name) => `.${name}:focus-visible`).join(',')},.${S.root} summary:focus-visible{${focusRing}}`,
      `.${S.screen}{display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}`,
      `.${S.screen} :is(h3,p){margin:0}`,
      `.${S.bar}{display:flex;align-items:center;gap:8px;flex-wrap:wrap}`,
      `.${S.heading}{margin:0;font:var(--dsw-font-s-strong-14);flex:1;min-width:0}`,
      // A screen's header: the heading and the corner control, which never wraps and sits at the top
      // right, so a screen switch never moves it.
      `.${S.top}{display:flex;align-items:center;gap:8px;min-width:0}`,
      `.${S.corner}{flex:none;align-self:flex-start;display:inline-flex}`,
      `.${S.srOnly}{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`,
      `:is(.${S.corner},.${S.slot}) button{color:var(--dsw-alias-label-tertiary)}`,
      `:is(.${S.corner},.${S.slot}) button:hover,:is(.${S.corner},.${S.slot}) button:focus-visible{color:var(--dsw-alias-label-primary)}`,
      `.${S.heading}:focus{outline:none}`,
      `.${S.subheading}{font:var(--dsw-font-xs-strong-13)}`,
      `.${S.section}{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};min-width:0}`,
      // Retain the existing compact bar and legend; both now disclose the same sections.
      `.${S.summary}{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${mix(accentVar, BOARD.mix.summary, layer)}}`,
      `.${S.stack}{display:flex;height:8px;border-radius:var(--dsw-radius-xs);overflow:hidden;background:var(--dsw-alias-border-l2)}`,
      `.${S.segment}{display:block;flex:none;min-width:0;height:100%;padding:0;border:0;background:${toneVar};cursor:pointer}`,
      `.${S.segment}:focus-visible{outline-offset:-2px}`,
      `.${S.segment}+.${S.segment}{box-shadow:inset 1px 0 0 ${layer}}`,
      `.${S.counts}{display:flex;flex-wrap:wrap;gap:2px 10px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.count}{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer}`,
      `.${S.count}::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
      `.${S.count} strong{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
      `.${S.overall}{display:flex;align-items:center;gap:8px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.overall} .${S.meter}{height:4px}`,
      `.${S.clean}{display:flex;align-items:center;gap:10px;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-strong-13)}`,
      `.${S.fish}{flex:none;width:${BOARD.fishPx}px;height:${BOARD.fishPx}px}`,
      `.${S.list}{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;min-width:0}`,
      `.${S.list}>li{display:flex;flex-direction:column;gap:6px;min-width:0}`,
      // A card quotes its task when its plain parts are clicked (TaskCard): it reads as one target.
      `.${S.card}{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};min-width:0;cursor:pointer}`,
      `:is(.${S.card}:not(.${S.memo}),.${S.line}):hover{background:${mix(accentVar, BOARD.mix.hover, layer)}}`,
      `.${S.head}{display:flex;align-items:flex-start;gap:6px;min-width:0}`,
      // The quote button is the card's title with the quote mark at its right edge, the card's top right.
      `.${S.quote}{flex:1;min-width:0;display:flex;align-items:flex-start;gap:6px;padding:0;border:0;background:none;color:inherit;font:var(--dsw-font-xs-strong-13);text-align:start;cursor:pointer}`,
      `.${S.title}{flex:1;min-width:0;overflow-wrap:anywhere}`,
      `.${S.quoteMark}{flex:none;display:inline-flex;color:var(--dsw-alias-label-tertiary)}`,
      `:is(.${S.card},.${S.line}):hover .${S.quoteMark},.${S.quote}:focus-visible .${S.quoteMark}{color:${accentVar}}`,
      `.${S.chip}{flex-shrink:0;display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border-radius:var(--dsw-radius-xl);background:${mix(toneVar, BOARD.mix.chip)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
      `.${S.chip}::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
      `.${S.meta}{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.slot}{margin-inline-start:auto;flex:none;display:inline-flex}`,
      `.${S.slot} button{box-sizing:border-box;width:${BOARD.slotPx}px;height:${BOARD.slotPx}px;min-width:${BOARD.slotPx}px;padding:0;display:inline-flex;align-items:center;justify-content:center}`,
      `.${S.slot} svg{flex:none}`,
      `.${S.mirror}{display:inline-flex;transform:scaleX(-1)}`,
      `.${S.running}{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
      `.${S.running}::before{content:"";display:inline-block;width:6px;height:6px;margin-inline-end:6px;border-radius:50%;background:${accentVar}}`,
      `.${S.meter}{flex:1;min-width:24px;height:4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-border-l2);overflow:hidden}`,
      // The average is one neutral fill (the approved design): it is not a status colour.
      `.${S.fill}{display:block;height:100%;border-radius:inherit;background:${secondaryVar}}`,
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
      // A task awaiting review is open (a full card) and waits on the owner: its card wears its own tone's edge and tint.
      `li[${HOOK.status}="${BOARD.awaitingReview}"]>.${S.card}{border-color:${mix(toneVar, BOARD.mix.reviewBorder)};background:${mix(toneVar, BOARD.mix.reviewFill, layer)}}`,
      `${condensedOf(BOARD.dropped)} .${S.title}{color:var(--dsw-alias-label-tertiary);text-decoration:line-through}`,
      `.${S.line}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-width:0;padding:5px 10px;cursor:pointer;border-radius:inherit}`,
      `.${S.line} .${S.quote}{align-items:center;font:var(--dsw-font-xs-13)}`,
      `.${S.line} .${S.title}{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
      `.${S.mark}{display:inline-flex;flex-shrink:0;color:${toneVar}}`,
      `.${S.details}{display:flex;flex-direction:column;gap:6px;padding:0 10px 8px}`,
      `.${S.confirm}{display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:auto}`,
      `.${S.details} .${S.confirm}{padding-top:6px}`,
      `.${S.input}{flex:1;min-width:120px;height:28px;box-sizing:border-box;padding:0 8px;font:var(--dsw-font-xxs-12);color:inherit;background:${layer};border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm)}`,
      `[${BOARD.waitingSource}="${BOARD.name}"]{background:${mix(reviewVar, BOARD.reviewWash, 'var(--dsw-specific-input-major)')}}`,
      `[${BOARD.waitingSource}="${BOARD.name}"] .fb-ask-glyph{color:${reviewVar}}`,
      `[${HOOK.review}]{display:grid;gap:8px;min-width:0}`,
      `.${S.editor}{display:flex;flex-direction:column;gap:6px;cursor:auto}`,
      `.${S.field}{display:flex;flex-direction:column;gap:2px;font:var(--dsw-font-xxs-12)}`,
      `.${S.editor} .${S.input}{min-width:0;width:100%}`,
      `.${S.editor} textarea.${S.input}{min-height:48px;padding-block:6px;resize:vertical}`,
      `.${S.cardActions}{display:flex;align-items:center;justify-content:flex-end;gap:4px;flex-wrap:wrap}`,
      `.${S.group}{display:flex;flex-direction:column;gap:6px}`,
      `.${S.group}[hidden]{display:none}`,
      `@media (prefers-reduced-motion:reduce){.${S.chevron}{transition:none}}`,
      `.${S.groupToggle}{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;padding:2px 4px 2px 0;border:0;background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary);cursor:pointer}`,
      `.${S.memo}{cursor:auto;background:${mix(accentVar, BOARD.mix.memo, layer)};box-shadow:inset 3px 0 0 ${accentVar}}`,
      `.${S.memoText}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}`,
      // Attached sessions hang off the title on a connector line (the approved mock).
      `.${S.sessions}{display:flex;flex-direction:column;gap:3px;margin:0 0 0 5px;padding:0 0 0 12px;list-style:none;border-inline-start:1px solid var(--dsw-alias-border-l3)}`,
      `.${S.session}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.shortId}{font-family:var(--dsw-font-mono);color:var(--dsw-alias-label-tertiary)}`,
      `.${S.badge}{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid ${mix(toneVar, BOARD.mix.badge, 'var(--dsw-alias-border-l3)')};border-radius:var(--dsw-radius-xs);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
      `.${S.notice}{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${S.error}{margin:0;padding:6px 10px;border-radius:var(--dsw-radius-sm);background:${mix('var(--dsw-alias-state-error-primary)', BOARD.mix.error)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-state-error-primary)}`,
      `.${S.select}{height:28px;max-width:100%;font:inherit;color:inherit;background:${layer};border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:0 6px}`,
      `.${S.empty}{margin:0;padding:16px 12px;text-align:center;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary)}`,
    ].join('')
    const url = (path) => new URL(path, document.baseURI)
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
        async refresh() {
          const previous = state.board
          const { body } = await request(zonePath(BOARD.route.board))
          // A refresh requested by a stale write must not overwrite a newer live frame.
          if (previous === state.board) take(body)
        },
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

    /** A close's (Drop's, Approve's) sessions that could not be stopped or released (the owner's line names them). */
    const failedOf = (body) => list(body?.sessions).filter((session) => session.outcome === BOARD.failedOutcome).map((session) => shortIdOf(session.sessionId))
    /**
     * The outcome line of any write, from the route's answer: `copy.done` names its success copy,
     * `copy.unstopped` (a close's) the one naming sessions it could not stop.
     */
    function outcomeOf(t, { status, body }, copy, vars) {
      if (status === BOARD.http.ok && body?.ok === true) {
        const failed = failedOf(body)
        return failed.length > 0 && copy.unstopped ? { text: t(copy.unstopped, { ...vars, sessions: failed.join(BOARD.listSeparator) }), done: true, error: true } : { text: t(copy.done, vars), done: true }
      }
      const code = body?.code
      if (code === BOARD.code.reviewStale) return { text: t('reviewStale'), error: true, stale: true }
      if (code === BOARD.code.reviewUnavailable) return { text: t('reviewUnavailable'), error: true }
      if (code === BOARD.code.stale || code === BOARD.code.hookStale) return { text: t('changed'), error: true, stale: true }
      if (code === BOARD.code.unavailable) return { text: t('unavailable'), error: true }
      if (typeof code === 'string') return { text: t('refused', { code, hint: body.hint ?? body.field ?? '' }), error: true }
      return { text: t('failed'), error: true }
    }

    /**
     * One write at a time for a screen; its outcome line stays until the next write or screen. `say`
     * shows a line that is no write's (the quote's answer), in the same place.
     */
    function useWrite(t) {
      const [flight, setFlight] = React.useState(undefined)
      const [outcome, setOutcome] = React.useState(undefined)
      const inFlight = React.useRef(false)
      const send = async (path, payload, copy, vars, scope) => {
        if (inFlight.current) return {}
        inFlight.current = true
        setFlight({ scope })
        setOutcome(undefined)
        const result = outcomeOf(t, await request(path, payload), copy, vars)
        inFlight.current = false
        setFlight(undefined)
        setOutcome({ ...result, scope })
        return result
      }
      return { busy: Boolean(flight), busyScope: flight?.scope, outcome, send, say: setOutcome, clear: () => setOutcome(undefined) }
    }

    const writeTask = (write, kind, task, fields, scope) => write.send(BOARD.route[kind.route], {
      taskId: task.id, expectedVersion: task.version, ...fields,
    }, kind, { title: task.title }, scope)

    const isOpen = (task) => task.status !== BOARD.done && task.status !== BOARD.dropped
    function shapeOf(tasks) {
      const byId = new Map()
      const byStatus = new Map(BOARD.statuses.map((status) => [status, []]))
      for (const task of tasks) {
        byId.set(task.id, task)
        byStatus.get(task.status)?.push(task)
      }
      return { byId, byStatus }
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
    const iconButton = (label, Icon, onClick, extra) => h(Tooltip, { ...BOARD.tooltip, label }, h(Button, { ...BOARD.button, 'aria-label': label, onClick, ...extra }, h(Icon, { size: BOARD.icon })))
    /**
     * The screen header's corner control, icon-only and quiet until hovered: the board's settings gear,
     * and on the settings screen the way back in exactly the same spot and size (the user, 2026-11-29:
     * after a click the eyes stay where they clicked, so the way back must appear right there).
     */
    const Corner = ({ label, Icon, onClick, action }) => h('span', { className: S.corner }, iconButton(label, Icon, onClick, { [HOOK.action]: action }))
    const chevron = () => h('span', { className: S.chevron, 'aria-hidden': true }, h(IconChevronDownOutlineRegular, { size: BOARD.smallIcon }))
    /** A native disclosure button: `open` is its aria-expanded; the chevron turns with it (sheet). */
    const disclosure = ({ open, label, ...props }, ...children) =>
      h(BOARD.native.button, { type: BOARD.button.type, 'aria-expanded': open, 'aria-label': label, ...props }, ...children)

    /** A task's one status chip: awaiting review is a status of its own, so there is no second tag. */
    const Chip = ({ t, status }) => h('span', { className: S.chip, [HOOK.chip]: status }, statusText(t, status))
    /** A line for the user: an error is an alert, anything else a polite status. */
    const Notice = ({ text, error = false, extra }) => h('p', { className: error ? S.error : S.notice, role: error ? 'alert' : 'status', ...extra }, text)
    const Empty = ({ t }) => h('p', { className: S.empty, [HOOK.empty]: true }, t('empty'))
    /** A titled block of a screen. */
    const Section = ({ title, extra, children }) => h('section', { className: S.section, ...extra }, h('h3', { className: S.subheading }, title), children)

    /** A slim bar; its fill is the first child, `value` of `max` wide. `role`: progressbar for a task, meter for the average. */
    const Meter = ({ value, max, label, role = 'progressbar', extra }) => h('span', {
      className: S.meter,
      // Without a role (drawn inside an element that carries it) the bar is decoration: no aria values.
      ...(role ? { role, 'aria-label': label, 'aria-valuemin': BOARD.progress.min, 'aria-valuemax': max, 'aria-valuenow': value } : { 'aria-hidden': true }),
      ...extra,
    }, h('span', { className: S.fill, style: { width: percentText(percentOf(value, max)) } }))

    /** The smiling fish of Fishball's onboarding welcome (BOARD.fish). */
    const Fish = () => h('svg', { className: S.fish, viewBox: BOARD.fish.viewBox, 'aria-hidden': true, [HOOK.fish]: true },
      h('path', { d: BOARD.fish.body, fill: BOARD.fish.fill }),
      h('path', { d: BOARD.fish.smileEye, fill: BOARD.accent.fishball }))
    /** The quote mark at a card's top right: what activating the card does. */
    const QuoteGlyph = () => h('span', { className: S.quoteMark, 'aria-hidden': true },
      h('svg', { width: BOARD.smallIcon, height: BOARD.smallIcon, viewBox: BOARD.quoteGlyph.viewBox, fill: 'none' },
        h('path', { d: BOARD.quoteGlyph.path, stroke: 'currentColor', strokeWidth: BOARD.quoteGlyph.stroke, strokeLinejoin: 'round' })))

    /**
     * Every screen's frame: its heading (focused when the screen opens, so a keyboard or screen-reader
     * user lands on it), its corner control (`corner`: the board's settings gear, or `back`: the close
     * button the settings screen puts in that same corner) and its outcome and connection lines. The
     * header never wraps the corner: it stays at the top right on every screen.
     */
    function Screen({ title, back, corner, focus, headingRef, lines, extra, children }) {
      const own = React.useRef(null)
      // The board passes its own ref, so an action that removes the focused control can move focus here.
      const heading = headingRef ?? own
      React.useEffect(() => { if (focus) heading.current?.focus() }, [])
      return h('section', { className: S.screen, 'aria-label': title, ...extra },
        h('div', { className: S.top },
          h('h2', { className: S.heading, tabIndex: -1, ref: heading }, title),
          back ? h(Corner, { label: back.label, Icon: IconCloseOutlineRegular, onClick: back.onClick, action: BOARD.action.back }) : corner ?? null),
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
    const SessionRow = ({ t, session }) => h('li', { className: S.session, [HOOK.sessionRow]: session.sessionId },
      h('code', { className: S.shortId }, shortIdOf(session.sessionId)),
      h('span', null, session.title || t('untitledSession')),
      h('span', { className: S.badge, [HOOK.sessionState]: session.state }, vocabText(t, BOARD.vocab.session, session.state)),
      session.shared ? h('span', { className: S.badge, [HOOK.shared]: true }, t('shared')) : null)
    /** Sessions on the connector line. */
    const SessionList = ({ t, sessions, label }) => (sessions.length > 0
      ? h('ul', { className: S.sessions, 'aria-label': label }, sessions.map((session) => h(SessionRow, { key: session.bindingId ?? session.sessionId, t, session })))
      : null)

    /** "4h", "1h 30m", "1m 30s": a span of seconds exactly. */
    function spanText(t, seconds) {
      let rest = seconds
      return BOARD.spanUnits.map(([key, size]) => { const n = Math.floor(rest / size); rest -= n * size; return n > 0 ? t(key, { n }) : '' })
        .filter(Boolean).join(BOARD.classSeparator)
    }
    /** Why a waiting task waits (daily-limit, min-interval); nothing for a reason that only repeats the state. */
    const reasonText = (t, wake) => vocabText(t, BOARD.vocab.reason, wake?.reason, null)
    /** A task's wake line; nothing for a state without copy (running, not-actionable). */
    const wakeText = (t, wake, clock) => (wake?.state === BOARD.wakeState.waiting && Number.isFinite(wake.nextAt)
      ? joinText(t('wake.next', { time: clock(wake.nextAt) }), reasonText(t, wake))
      : vocabText(t, BOARD.vocab.wake, wake?.state, null))
    /** The attached sessions this snapshot confirms running (idle and unknown never count). */
    const runningOf = (task) => list(task.sessions).filter((session) => session.state === BOARD.running).length

    /**
     * What keeps a task going, replacing the old "Waiting: session running": "2 sessions running" while
     * any runs, else the host's wake line. A held or expired wake stays beside running work, so an
     * unconfirmed delivery is never masked (the approved design); so does "Waiting for you", since a
     * waiting session holds the task blocked whatever else runs.
     */
    const BESIDE_RUNNING = Object.freeze([BOARD.wakeState.held, BOARD.wakeState.expired, BOARD.wakeState.waitingForOwner])
    function WakeMeta({ t, task, clock }) {
      const running = runningOf(task)
      const wakeShown = running === 0 || BESIDE_RUNNING.includes(task.wake?.state)
      const wake = wakeShown ? wakeText(t, task.wake, clock) : null
      if (running === 0 && !wake && !task.wake?.delivery) return null
      return h('div', { className: S.meta },
        running > 0 ? h('span', { className: S.running, [HOOK.running]: running }, running === 1 ? t('running1') : t('runningN', { n: running })) : null,
        wake ? h('span', { [HOOK.wake]: task.wake.state }, wake) : null,
        task.wake?.delivery ? h('span', { [HOOK.delivery]: task.wake.delivery }, t('deliveryUnconfirmed')) : null)
    }

    /** The quote a card puts in Fishball's composer: one JSON object, the full id and the title as shown. */
    const quoteTextOf = (task) => JSON.stringify({ id: task.id, title: task.title })
    /**
     * Whether a click on a card's plain parts quotes it: not when it landed on one of the card's own
     * controls (they act for themselves) and not when it ends a text selection.
     */
    function quotesOnClick(event) {
      if (event.target?.closest?.(BOARD.interactive)) return false
      const selection = globalThis.getSelection?.()
      const selecting = selection && !selection.isCollapsed && selection.toString().trim() !== ''
      // Only a selection made in this card holds the quote back; one elsewhere (the chat) does not.
      return !(selecting && event.currentTarget?.contains?.(selection.anchorNode))
    }
    /**
     * The card's one large target: its title as a native button with the quote mark at its right
     * (Enter and Space quote too). The rest of the card forwards a plain click to it (`onClick` of
     * the card); its other controls are siblings, never inside this button.
     */
    const QuoteButton = ({ task, view }) => h(BOARD.native.button, {
      type: BOARD.button.type, className: S.quote, [HOOK.quote]: task.id, [HOOK.title]: true,
      'aria-label': view.t('quoteTask', { title: task.title }), title: view.t('quoteTask', { title: task.title }),
      onClick: () => view.quote(task),
    }, h('span', { className: S.title }, task.title), h(QuoteGlyph))
    const cardClick = (task, view) => (event) => { if (quotesOnClick(event)) view.quote(task) }

    /**
     * Reopen's glyph, the approved "Reverse loop" (amenities/taskboard/docs/proposals/reopen-icon/, B,
     * the user's choice of 2026-11-30): DSH's own regular Refresh artwork mirrored, so it turns back
     * (counter-clockwise) and no longer shares Drop's tray silhouette. Mirroring the DSH icon rather than
     * copying its path keeps its size and 1-unit stroke DSH's.
     */
    const ReopenGlyph = ({ size }) => h('span', { className: S.mirror, 'aria-hidden': true }, h(IconRefreshOutlineRegular, { size }))
    const isPending = (view, task, kind) => view.pending?.taskId === task.id && view.pending.kind === kind.name
    const OWNER_CONTROLS = Object.freeze({
      [BOARD.owner.drop.name]: Object.freeze({ label: 'dropTask', Icon: IconArchiveOutlineRegular, action: BOARD.action.drop }),
      [BOARD.owner.reopen.name]: Object.freeze({ label: 'reopenTask', Icon: ReopenGlyph, action: BOARD.action.reopen }),
      cancel: Object.freeze({ label: 'cancel', Icon: IconCloseOutlineRegular, action: BOARD.action.cancel }),
    })

    /**
     * The owner's action on a card (Drop on an open task, Reopen on a closed one): a quiet icon button
     * that, once pressed, becomes Cancel in the very same slot (the user's rule: the way back sits
     * where the control was). The confirmation it opens takes the focus; Cancel stays under the pointer.
     */
    function OwnerSlot({ task, kind, view }) {
      const pending = isPending(view, task, kind)
      const { label, Icon, action } = pending ? OWNER_CONTROLS.cancel : OWNER_CONTROLS[kind.name]
      return h('span', { className: S.slot }, iconButton(view.t(label), Icon, () => view.setPending(pending ? undefined : { taskId: task.id, kind: kind.name }), { [HOOK.action]: action, disabled: view.busy }))
    }

    /** Escape closes an open confirmation, as its Cancel does. */
    const closeOnEscape = (view) => (event) => { if (event.key === BOARD.key.escape) { event.preventDefault(); view.setPending(undefined) } }
    /** Drop's short confirmation under the card's facts. */
    const DropConfirm = ({ task, view }) => h('div', { className: S.confirm, [HOOK.confirm]: BOARD.owner.drop.name, onKeyDown: closeOnEscape(view) },
      h('span', { className: S.note }, view.t('dropConfirm')),
      button(view.t('confirmDrop'), () => view.act(BOARD.owner.drop, task), { variant: BOARD.variant.primary, disabled: view.busy, autoFocus: true, [HOOK.action]: BOARD.action.confirmDrop }))

    /**
     * Reopen's one line for Fishball, required (the user, 2026-11-30; the host refuses a blank one):
     * Reopen stays disabled until it holds text. Enter confirms, Escape closes it as Cancel does.
     */
    function ReopenConfirm({ task, view }) {
      const [text, setText] = React.useState('')
      const blank = text.trim() === ''
      const confirm = () => { if (!blank) view.act(BOARD.owner.reopen, task, { instruction: text }) }
      // The field takes both keys itself: Enter confirms, Escape cancels (as Drop's confirmation does).
      const onKeyDown = (event) => { if (event.key === BOARD.key.enter) { event.preventDefault(); confirm() } else closeOnEscape(view)(event) }
      return h('div', { className: S.confirm, [HOOK.confirm]: BOARD.owner.reopen.name },
        h('input', {
          type: BOARD.native.text, className: S.input, [HOOK.reopenInput]: true, value: text, autoFocus: true, maxLength: BOARD.instructionChars,
          placeholder: view.t('reopenPlaceholder'), 'aria-label': view.t('reopenPlaceholder'), disabled: view.busy,
          onChange: (event) => setText(event.target.value), onKeyDown,
        }),
        button(view.t('confirmReopen'), confirm, { variant: BOARD.variant.primary, disabled: view.busy || blank, [HOOK.action]: BOARD.action.confirmReopen }))
    }

    const draftKey = (task, kind, id) => JSON.stringify([task.id, kind, id])
    const rowFact = (label, value) => h('p', { className: S.note }, h('strong', null, label), ' ', value)
    const actionRow = (...children) => h('div', { className: S.cardActions }, ...children)
    const ownerButton = (view, label, action, click, props) => button(view.t(label), click, {
      [HOOK.action]: action, disabled: view.busy, ...props,
    })
    const resultAt = (view, key) => view.outcome?.scope === key ? view.outcome : undefined
    const ErrorAt = ({ view, scope }) => {
      const result = resultAt(view, scope)
      return result?.error ? h(Notice, { text: result.text, error: true }) : null
    }
    const isBusyAt = (view, key) => view.busyScope === key
    const RelatedTask = ({ view, taskId, label, dependency }) => {
      if (!taskId) return null
      const other = view.shape.byId.get(taskId)
      const text = other?.title ?? taskId
      return rowFact(label, h(React.Fragment, null, other
        ? h('button', { type: BOARD.button.type, className: S.link, onClick: () => view.reveal(other) }, text)
        : text,
      dependency && other?.status === BOARD.dropped ? joinText(' ', view.t('unresolvedDependency')) : null))
    }

    /** Form text is owned by the board, keyed by target identity, not by the row's mounted lifetime. */
    function FeedbackForm({ view, scope, action, label, submit }) {
      const field = React.useRef(null)
      const text = view.drafts.get(scope) ?? ''
      React.useLayoutEffect(() => { field.current?.focus({ preventScroll: true }) }, [])
      const cancel = () => view.closeEditor(scope)
      return h('form', { className: S.editor, [HOOK.confirm]: action, 'aria-busy': isBusyAt(view, scope),
        onKeyDown: (event) => { if (event.key === BOARD.key.escape && !view.busy) { event.preventDefault(); cancel() } },
        onSubmit: (event) => { event.preventDefault(); if (!view.busy && text.trim()) void submit(text.trim()) },
      }, h('label', { className: S.field }, view.t('feedbackLabel'), h('textarea', {
        ref: field, className: S.input, [HOOK.feedbackInput]: true, value: text, required: true,
        maxLength: BOARD.feedbackChars, readOnly: view.busy, onChange: (event) => view.setDraft(scope, event.target.value),
      })), actionRow(ownerButton(view, 'cancel', BOARD.action.cancel, cancel), ownerButton(view, isBusyAt(view, scope) ? 'saving' : label, action, undefined, {
        type: 'submit', variant: BOARD.variant.primary, disabled: view.busy || !text.trim(),
      })))
    }

    function ReviewDecision({ task, view, review, expanded: visible }) {
      const { t } = view
      const scope = draftKey(task, BOARD.owner.sendBack.name, review.id)
      const editing = view.editor === scope
      const send = (kind, fields) => view.act(kind, task, { reviewId: review.id, ...fields }, scope)
      return h('div', { [HOOK.review]: review.id },
        rowFact(t('whatToReview') + ':', review.whatToReview), rowFact(t('resultSummary') + ':', review.resultSummary),
        review.legacy ? rowFact(t('legacyReview')) : null,
        review.approvalBlocked ? h(Notice, { text: t('approvalBlocked') }) : null,
        editing ? (visible ? h(FeedbackForm, {
          view, scope, action: BOARD.action.confirmSendBack, label: 'sendBack', submit: (feedback) => send(BOARD.owner.sendBack, { feedback }),
        }) : null) : actionRow(
          ownerButton(view, 'reject', BOARD.action.sendBack, () => view.openEditor(scope)),
          ownerButton(view, isBusyAt(view, scope) ? 'saving' : 'approve', BOARD.action.approve, () => { void send(BOARD.owner.approve) }, {
            variant: BOARD.variant.primary, disabled: view.busy || Boolean(review.approvalBlocked),
          })),
        h(ErrorAt, { view, scope }))
    }

    function BlockDetails({ task, view }) {
      const { block } = task
      if (!block) return null
      const { t } = view
      const hook = block.hook
      const kind = BOARD.blockHook
      const scope = draftKey(task, BOARD.owner.feedback.name, hook?.requestId)
      const expanded = view.editor === scope
      let detail
      switch (hook?.kind) {
        case kind.time: detail = rowFact(t('unblockAt'), view.clock(instantOf(hook.at)) ?? t('hookUnavailable')); break
        case kind.dependency: detail = h(RelatedTask, { view, taskId: hook.taskId, label: t('blockedBy'), dependency: true }); break
        case kind.feedback:
          detail = rowFact(t('waitingForFeedback'), hook.native ? t('nativeFeedback') : hook.requestId
            ? ownerButton(view, 'reply', BOARD.action.reply, () => view.openEditor(scope), { 'aria-expanded': expanded })
            : t('hookUnavailable'))
          break
        default: detail = rowFact(t('hookUnavailable'))
      }
      return h('div', { [HOOK.block]: block.id }, rowFact(t('reason'), block.reason), detail,
        hook?.kind === kind.feedback && !hook.native && hook.requestId && expanded ? h(FeedbackForm, {
          view, scope, action: BOARD.action.confirmReply, label: 'reply',
          submit: (feedback) => view.act(BOARD.owner.feedback, task, { requestId: hook.requestId, feedback }, scope),
        }) : null, h(ErrorAt, { view, scope }))
    }

    function WatchDetails({ task, view }) {
      const { t } = view
      return list(task.watches).map((watch) => {
        const session = list(task.sessions).find(({ bindingId }) => bindingId === watch.bindingId)
        const source = session ? joinText(session.title, shortIdOf(session.sessionId)) : watch.bindingId
        const event = typeof watch.eventSelector === 'string' ? watch.eventSelector : watch.eventSelector?.kind
        return h('div', { key: watch.id }, rowFact(t('watch'), joinText(vocabText(t, 'event.', event), source, vocabText(t, 'watch.', watch.state))))
      })
    }

    const instantOf = (value) => typeof value === 'string' ? Date.parse(value) : value

    const reminderTiming = (timing, view) => {
      if (timing?.daily) return view.t('reminderDaily', { time: timing.daily.time, zone: timing.daily.timeZone })
      if (timing?.every_seconds) return view.t('reminderEvery', { span: spanText(view.t, timing.every_seconds) })
      if (timing?.at) return view.clock(instantOf(timing.at))
    }
    const reminderEditable = (task) => !task.hold && isOpen(task) && task.status !== BOARD.awaitingReview
    const reminderDraft = (timing, label) => {
      const k = BOARD.reminder
      return {
        kind: timing?.daily ? k.daily : timing?.every_seconds ? k.repeat : k.once,
        label: label ?? '', at: typeof timing?.at === 'number' ? new Date(timing.at).toISOString() : timing?.at ?? '',
        seconds: timing?.every_seconds ?? '', time: timing?.daily?.time ?? '', zone: timing?.daily?.timeZone ?? '',
      }
    }
    function timingOf({ kind, at, seconds, time, zone }) {
      const k = BOARD.reminder
      switch (kind) {
        case k.daily: return time && zone.trim() ? { daily: { time, timeZone: zone.trim() } } : null
        case k.repeat: return Number.isSafeInteger(Number(seconds)) && Number(seconds) >= k.minIntervalSeconds
          ? { every_seconds: Number(seconds) } : null
        case k.once: return k.offsetSuffix.test(at.trim()) && Number.isFinite(Date.parse(at.trim())) ? { at: at.trim() } : null
        default: return null
      }
    }

    function ReminderEditor({ view, task, reminder, scope }) {
      const data = view.drafts.get(scope) ?? reminderDraft(reminder?.timing, reminder?.label)
      const timing = data.label.trim() ? timingOf(data) : null
      const k = BOARD.reminder
      const { t } = view
      const change = (name) => (event) => view.setDraft(scope, { ...data, [name]: event.target.value })
      const field = (label, name, props) => h('label', { className: S.field }, label, h('input', {
        className: S.input, value: data[name], readOnly: view.busy, onChange: change(name), ...props,
      }))
      return h('form', { className: S.editor, [HOOK.confirm]: BOARD.action.saveReminder, 'aria-busy': isBusyAt(view, scope),
        onSubmit: (event) => {
          event.preventDefault()
          if (timing && !view.busy) void view.act(BOARD.owner.reminder, task, { id: reminder?.id, action: k.upsert, label: data.label.trim(), timing }, scope)
        },
      }, field(t('reminderLabel'), 'label', { maxLength: BOARD.reminderLabelChars, required: true }),
      h('label', { className: S.field }, t('reminderTiming'), h('select', { className: S.select, value: data.kind, disabled: view.busy, onChange: change('kind') },
        [k.once, k.repeat, k.daily].map((kind) => h('option', { key: kind, value: kind }, t('timing.' + kind))))),
      data.kind === k.once ? field(t('reminderAt'), 'at', { required: true }) : null,
      data.kind === k.repeat ? field(t('reminderInterval', { n: k.minIntervalSeconds }), 'seconds', { type: 'number', min: k.minIntervalSeconds, required: true }) : null,
      data.kind === k.daily ? h(React.Fragment, null, field(t('reminderTime'), 'time', { type: 'time', required: true }), field(t('reminderZone'), 'zone', { required: true })) : null,
      actionRow(ownerButton(view, 'cancel', BOARD.action.cancel, () => view.closeEditor(scope)),
        ownerButton(view, isBusyAt(view, scope) ? 'saving' : 'save', BOARD.action.saveReminder, undefined, {
          type: 'submit', variant: BOARD.variant.primary, disabled: view.busy || !timing,
        })))
    }

    function ReminderRow({ task, view, reminder }) {
      const { t } = view
      const k = BOARD.reminder
      const passive = reminder.kind === k.passive
      const status = reminderEditable(task) ? reminder.state : k.suspended
      const scope = draftKey(task, BOARD.owner.reminder.name, reminder.id)
      const open = view.editor === scope && reminderEditable(task)
      const send = (action, done) => () => view.act({ ...BOARD.owner.reminder, done }, task, { id: reminder.id, action }, scope)
      const next = status !== k.suspended ? view.clock(instantOf(reminder.nextAt)) : undefined
      return h('div', { [HOOK.reminder]: reminder.kind },
        h('div', { className: S.meta },
          h('strong', null, vocabText(t, 'reminder.', reminder.kind)), reminder.label,
          reminderTiming(reminder.timing, view),
          h('span', { className: S.badge }, vocabText(t, 'reminder.', status)), next ? t('reminderNext', { time: next }) : null,
          passive && status === k.due ? ownerButton(view, 'acknowledgeReminder', BOARD.action.acknowledgeReminder, send(k.acknowledge, 'reminderAcknowledged')) : null,
          passive && reminderEditable(task) ? ownerButton(view, 'editReminder', BOARD.action.editReminder, () => view.openEditor(scope), { 'aria-expanded': open }) : null,
          passive ? ownerButton(view, 'removeReminder', BOARD.action.cancelReminder, send(k.cancel, 'reminderRemoved')) : null),
        open ? h(ReminderEditor, { view, task, reminder, scope }) : null, h(ErrorAt, { view, scope }))
    }

    function Reminders({ task, view }) {
      const scope = draftKey(task, BOARD.owner.reminder.name)
      const open = view.editor === scope
      return h(React.Fragment, null,
        list(task.reminders).map((reminder) => h(ReminderRow, { key: reminder.id, task, view, reminder })),
        reminderEditable(task) ? h(React.Fragment, null,
          ownerButton(view, 'addReminder', BOARD.action.addReminder, () => view.openEditor(scope), { 'aria-expanded': open }),
          open ? h(ReminderEditor, { view, task, scope }) : null, h(ErrorAt, { view, scope })) : null)
    }

    const taskFacts = (task, view, sessions) => [
      h(RelatedTask, { view, taskId: task.parentId, label: view.t('parentTask') }),
      h(SessionList, { t: view.t, sessions, label: view.t('sessionsOf', { title: task.title }) }),
      h(Note, { id: task.id, text: task.note, view }),
    ]

    const TaskNode = ({ task, view }) => h(isOpen(task) ? FullRow : CondensedRow, { task, view })

    function FullRow({ task, view }) {
      const { t } = view
      return h('li', { [HOOK.task]: task.id, [HOOK.status]: task.status },
        h('div', { className: S.card, onClick: cardClick(task, view) },
          h('div', { className: S.head }, h(QuoteButton, { task, view })),
          h('div', { className: S.meta },
            h(Chip, { t, status: task.status }),
            h(Meter, { value: task.progress, max: BOARD.progress.max, label: t('progress') }),
            h('span', { className: S.percent }, percentText(task.progress)),
            h(OwnerSlot, { task, kind: BOARD.owner.drop, view })),
          isPending(view, task, BOARD.owner.drop) ? h(DropConfirm, { task, view }) : null,
          h(WakeMeta, { t, task, clock: view.clock }),
          h(BlockDetails, { task, view }),
          h(WatchDetails, { task, view }),
          h(Reminders, { task, view }),
          ...taskFacts(task, view, list(task.sessions))))
    }

    function CondensedRow({ task, view }) {
      const { t } = view
      const sessions = list(task.sessions)
      const hasDetails = Boolean(task.parentId || task.note) || sessions.length > 0 || list(task.reminders).length > 0
      const open = view.flipped(BOARD.flip.details + task.id)
      const Mark = task.status === BOARD.done ? IconCheckCircleFillRegular : IconCloseCircleFillRegular
      return h('li', { className: S.condensed, [HOOK.task]: task.id, [HOOK.status]: task.status, [HOOK.condensed]: true },
        h('div', { className: S.line, onClick: cardClick(task, view) },
          h('span', { className: S.mark, 'aria-hidden': true }, h(Mark, { size: BOARD.smallIcon })),
          h(QuoteButton, { task, view }),
          h(Chip, { t, status: task.status }),
          hasDetails ? disclosure({ className: S.toggle, open, label: t('showDetails'), onClick: () => view.flip(BOARD.flip.details + task.id) }, chevron()) : null,
          h(OwnerSlot, { task, kind: BOARD.owner.reopen, view })),
        isPending(view, task, BOARD.owner.reopen) ? h('div', { className: S.details }, h(ReopenConfirm, { task, view })) : null,
        hasDetails && open
          ? h('div', { className: S.details, [HOOK.details]: true }, ...taskFacts(task, view, sessions), h(Reminders, { task, view }))
          : null)
    }

    const countText = (t, status, n) => t('sectionCount', { status: statusText(t, status), n })
    const sectionControls = (view, status) => ({
      open: view.sectionOpen(status), 'aria-controls': view.sectionId(status), onClick: () => view.toggleSection(status),
    })

    function Summary({ tasks, view }) {
      const { t } = view
      const open = tasks.filter(isOpen)
      if (open.length === 0) {
        return h('div', { className: S.summary, [HOOK.summary]: true },
          h('div', { className: S.clean, [HOOK.clean]: true }, h(Fish), h('span', null, t('clean'))))
      }
      const counts = [...view.shape.byStatus].map(([status, rows]) => [status, rows.length]).filter(([status, n]) => n > 0 && isOpen({ status }))
      const average = Math.round(open.reduce((sum, task) => sum + task.progress, 0) / open.length)
      return h('div', { className: S.summary, [HOOK.summary]: true },
        h('div', { className: S.stack, role: 'group', 'aria-label': t('openByStatus'), [HOOK.bar]: true },
          counts.map(([status, n]) => disclosure({ ...sectionControls(view, status), key: status, label: countText(t, status, n),
            className: S.segment, [HOOK.segment]: status, [HOOK.segmentCount]: n, style: { width: percentText(percentOf(n, open.length)) } }))),
        h('div', { className: S.counts }, counts.map(([status, n]) =>
          disclosure({ ...sectionControls(view, status), key: status, label: countText(t, status, n), className: S.count, [HOOK.count]: status }, h('strong', null, n), statusText(t, status)))),
        h('div', {
          className: S.overall, role: 'meter', 'aria-label': t('average'), 'aria-valuemin': BOARD.progress.min,
          'aria-valuemax': BOARD.progress.max, 'aria-valuenow': average, [HOOK.average]: true,
        }, h('span', null, t('average')), h(Meter, { value: average, max: BOARD.progress.max, role: null }), h('span', { className: S.percent }, percentText(average))))
    }

    /** Every status uses the former Completed group disclosure, with one row per task. */
    function StatusSections({ view }) {
      return [...view.shape.byStatus].map(([status, tasks]) => h('div', { key: status, className: S.group, [HOOK.section]: status },
        disclosure({ ...sectionControls(view, status), className: S.groupToggle, [HOOK.sectionToggle]: status }, chevron(), countText(view.t, status, tasks.length)),
        h('div', { id: view.sectionId(status), hidden: !view.sectionOpen(status) }, view.sectionOpen(status)
          ? h('ul', { className: S.list }, tasks.map((task) => h(TaskNode, { key: task.id, task, view })))
          : null)))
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

    function BoardHostSetting({ t, host, write, refresh }) {
      const [draft, setDraft] = React.useState(undefined)
      const configured = host.configured ?? ''
      const value = draft ?? configured
      const save = async (event) => {
        event.preventDefault()
        if (write.busy || value.trim() === configured) return
        const result = await write.send(BOARD.route.settings, { boardHost: value.trim() || null }, BOARD.settingCopy)
        if (result.done) {
          await refresh?.()
          setDraft(undefined)
        }
      }
      return h(Section, { title: t('boardHost') },
        h('form', { className: S.editor, onSubmit: save },
          h('input', { className: S.input, type: 'url', 'aria-label': t('boardHost'), placeholder: t('boardHostAutomatic'), value,
            readOnly: write.busy, onChange: (event) => setDraft(event.target.value) }),
          h('p', { className: S.note }, t('boardHostHint')),
          h('p', { className: S.note }, host.effective ? t('boardHostEffective', { address: host.effective }) : t('boardHostUnavailable')),
          actionRow(button(t('save'), undefined, { type: 'submit', variant: BOARD.variant.primary, disabled: write.busy || value.trim() === configured }))))
    }

    function BoardOriginsSetting({ t, origins, write }) {
      const [draft, setDraft] = React.useState(undefined)
      const current = Array.isArray(origins) ? origins.join('\n') : ''
      const save = async (value) => {
        const result = await write.send(BOARD.route.settings, { boardOrigins: value }, BOARD.settingCopy)
        if (result.done) setDraft(undefined)
      }
      return h(Section, { title: t('boardOrigins') },
        h('form', { className: S.editor, onSubmit: (event) => { event.preventDefault(); void save((draft ?? current).split('\n').map((row) => row.trim()).filter(Boolean)) } },
          h('textarea', { className: S.input, 'aria-label': t('boardOrigins'), value: draft ?? current, readOnly: write.busy,
            placeholder: origins === null ? t('boardOriginsHosted') : undefined, onChange: (event) => setDraft(event.target.value) }),
          h('p', { className: S.note }, t('boardOriginsHint')),
          actionRow(button(t('boardOriginsReset'), () => void save(null), { disabled: write.busy || origins === null }),
            button(t('save'), undefined, { type: 'submit', variant: BOARD.variant.primary, disabled: write.busy || draft === undefined }))))
    }

    /** The settings screen: the auto-update model with its privacy note, the Stop pause and the imported tasks. */
    function Settings({ t, board, write, back, lines }) {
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
      const held = board.imported?.held ?? 0
      return h(Screen, { title: t('settings'), back, focus: true, lines, extra: { [HOOK.settings]: true } },
        board.boardHost ? h(BoardHostSetting, { t, host: board.boardHost, write }) : null,
        board.boardHost ? h(BoardOriginsSetting, { t, origins: board.boardOrigins ?? null, write }) : null,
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
          : null,
        held > 0
          ? h(Section, { title: t('enableImported'), extra: { [HOOK.imported]: held } },
            h(Notice, { text: t('imported', { n: held }) }),
            settingButton('enableImported', { enableImported: true }, BOARD.action.enable))
          : null,
        // The old board could not be imported yet (its owner could not be proved); it is retried at each start.
        board.cutoverBlocked
          ? h(Section, { title: t('importBlocked'), extra: { [HOOK.cutoverBlocked]: true } }, h(Notice, { text: t('importBlockedText', { why: board.cutoverBlocked.why }), error: true }))
          : null)
    }

    const marked = (hook) => '[' + hook + ']'
    const attr = (node, hook) => node.getAttribute(hook)
    const markedBy = (root, hook, value) => [...root.querySelectorAll(marked(hook))].find((node) => attr(node, hook) === value)
    const visibleNodes = (root, ...hooks) => [...root.querySelectorAll(hooks.map(marked).join(','))].filter((node) => node.getClientRects().length > 0)
    const markOf = (node) => {
      const hook = node.hasAttribute(HOOK.task) ? HOOK.task : HOOK.sectionToggle
      return { hook, value: attr(node, hook) }
    }
    const taskStates = (board) => new Map(board.tasks.map(({ id, status }) => [id, status]))
    const motionOf = (root) => globalThis.matchMedia?.(BOARD.motion.query).matches !== true && typeof root.animate === 'function'
    const motionOptions = { duration: BOARD.motion.durationMs, easing: BOARD.motion.easing }

    /** Only the scrollport knows its real pre-commit geometry, including a user's latest real scroll. */
    class BoardPane extends React.Component {
      root = React.createRef()
      animations = []
      writeFocus = null

      rememberWriteFocus(task) {
        const root = this.root.current
        const active = root.ownerDocument.activeElement
        const row = active?.closest(marked(HOOK.task))
        if (row && root.contains(row) && attr(row, HOOK.task) === task.id) this.writeFocus = { id: task.id, status: task.status }
      }

      getSnapshotBeforeUpdate(previous) {
        const root = this.root.current
        if (!this.props.active || !previous.active || root.clientHeight === 0) return null
        this.stopMotion()
        const rect = root.getBoundingClientRect()
        const rows = visibleNodes(root, HOOK.task, HOOK.sectionToggle).map((node) => ({ ...markOf(node), node, rect: node.getBoundingClientRect() }))
        const visible = rows.filter((row) => row.rect.bottom > rect.top && row.rect.top < rect.bottom)
        const active = root.contains(document.activeElement) ? document.activeElement : null
        const task = active?.closest(marked(HOOK.task))
        const header = active?.closest(marked(HOOK.sectionToggle))
        const segment = active?.closest(marked(HOOK.segment)) ?? active?.closest(marked(HOOK.count))
        const status = task ? attr(task, HOOK.status) : header ? attr(header, HOOK.sectionToggle)
          : segment ? (attr(segment, HOOK.segment) ?? attr(segment, HOOK.count)) : null
        const changed = new Set()
        const next = taskStates(this.props.board)
        const before = taskStates(previous.board)
        for (const [id, state] of next) if (state !== before.get(id)) changed.add(id)
        for (const id of before.keys()) if (!next.has(id)) changed.add(id)
        const animate = changed.size > 0 && motionOf(root)
        const segments = new Map()
        if (animate) for (const node of visibleNodes(root, HOOK.segment)) segments.set(attr(node, HOOK.segment), node.getBoundingClientRect())
        if (animate) for (const row of visible) {
          if (row.hook === HOOK.task && changed.has(row.value)) row.exit = row.node.cloneNode(true)
        }
        return { rows, visible, rect, active, status, offset: root.scrollTop, animate, segments, changed }
      }

      stopMotion() {
        for (const animation of this.animations) animation.cancel()
        this.animations = []
      }

      componentWillUnmount() { this.stopMotion() }

      componentDidUpdate(previous, _state, snapshot) {
        const root = this.root.current
        if (this.props.reveal && previous.reveal !== this.props.reveal) {
          const row = markedBy(root, HOOK.task, this.props.reveal.id)
          if (row) {
            const port = root.getBoundingClientRect()
            const rect = row.getBoundingClientRect()
            if (rect.top < port.top || rect.bottom > port.bottom) root.scrollTop += rect.top - port.top
            row.querySelector(marked(HOOK.quote))?.focus({ preventScroll: true })
            return
          }
        }
        if (!snapshot) return
        const { rows, visible, rect, active, status, offset } = snapshot
        const live = new Map(visibleNodes(root, HOOK.task, HOOK.sectionToggle).map((node) => {
          const { hook, value } = markOf(node)
          return [JSON.stringify([hook, value]), node]
        }))
        const now = ({ hook, value }) => live.get(JSON.stringify([hook, value]))
        // A task that moved under another heading is not a usable anchor even when still visible.
        const stable = (row) => {
          const element = now(row)
          return element && (row.hook !== HOOK.task || !snapshot.changed.has(row.value))
        }
        const nearest = rows.filter((row) => row.hook === HOOK.sectionToggle).sort((a, b) => Math.abs(a.rect.top - rect.top) - Math.abs(b.rect.top - rect.top))
        const anchor = visible.find(stable) ?? nearest.find(stable)
        const target = anchor ? root.scrollTop + now(anchor).getBoundingClientRect().top - anchor.rect.top : offset
        root.scrollTop = Math.max(0, Math.min(target, root.scrollHeight - root.clientHeight))
        const focused = root.ownerDocument.activeElement
        // Native approval disables its button while waiting, so it may blur before the live move.
        const movedWriteFocus = this.writeFocus && snapshot.changed.has(this.writeFocus.id) ? this.writeFocus : null
        if (movedWriteFocus) this.writeFocus = null
        if (!active && movedWriteFocus && focused === root.ownerDocument.body) {
          markedBy(root, HOOK.sectionToggle, movedWriteFocus.status)?.focus({ preventScroll: true })
        } else if (active && (!root.contains(active) || active.getClientRects().length === 0) && (focused === root.ownerDocument.body || focused === active)) {
          const quote = attr(active, HOOK.quote)
          const sameControl = quote ? markedBy(root, HOOK.quote, quote) : undefined
          const fallback = sameControl || (status && markedBy(root, HOOK.sectionToggle, status)) || this.props.heading.current
          fallback?.focus({ preventScroll: true })
        }
        if (snapshot.animate) this.animateChanges(root, snapshot, now)
      }

      animateChanges(root, snapshot, now) {
        const { changed, rows, segments, rect } = snapshot
        const before = new Map(rows.filter(({ hook }) => hook === HOOK.task).map((row) => [row.value, row]))
        const play = (node, frames) => this.animations.push(node.animate(frames, motionOptions))
        for (const id of changed) {
          const old = before.get(id)
          const node = now({ hook: HOOK.task, value: id })
          if (node) {
            const top = node.getBoundingClientRect().top
            if (old) {
              const delta = old.rect.top - top
              if (delta) play(node, [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }])
            } else if (top < rect.bottom && node.getBoundingClientRect().bottom > rect.top) {
              play(node, [{ opacity: 0, transform: 'translateY(' + BOARD.motion.entryPx + 'px)' }, { opacity: 1, transform: 'none' }])
            }
          } else if (old?.exit) this.animateExit(root, old, rect)
        }
        for (const node of visibleNodes(root, HOOK.segment)) {
          const previous = segments.get(attr(node, HOOK.segment))
          const current = node.getBoundingClientRect()
          if (current.width && current.width !== previous?.width) play(node, [
            { transformOrigin: 'left', transform: 'scaleX(' + (previous?.width ?? 0) / current.width + ')' },
            { transformOrigin: 'left', transform: 'none' },
          ])
        }
      }

      animateExit(root, { exit, rect }, port) {
        // The outgoing picture is inert and lives outside React's managed board children.
        const layer = root.ownerDocument.createElement('div')
        layer.inert = true
        layer.setAttribute('aria-hidden', 'true')
        Object.assign(layer.style, { position: 'absolute', insetInline: '0', top: root.scrollTop + 'px', height: root.clientHeight + 'px', overflow: 'hidden', pointerEvents: 'none' })
        // Remove identity hooks and any copied form IDs from the visual-only clone.
        exit.removeAttribute(HOOK.task)
        for (const node of exit.querySelectorAll('[id]')) node.removeAttribute('id')
        Object.assign(exit.style, { position: 'absolute', top: rect.top - port.top + 'px', left: rect.left - port.left + 'px', width: rect.width + 'px', margin: '0', listStyle: 'none' })
        layer.append(exit)
        root.append(layer)
        const animation = exit.animate([{ opacity: 1 }, { opacity: 0 }], motionOptions)
        this.animations.push(animation)
        void animation.finished.then(() => layer.remove(), () => layer.remove())
      }

      render() { return h('div', { ref: this.root, className: S.root, [HOOK.root]: BOARD.mode.view }, this.props.children) }
    }

    // ---- The tab -------------------------------------------------------------------------------

    /**
     * The manager's board: the board and settings screens, the view's disclosures, and the owner's one
     * pending action (Drop's confirmation or Reopen's line, one card at a time). `inputActions` is DSH's
     * session composer action face (the slot's standard prop): a card's quote goes in through it,
     * exactly as DSH's own selection Quote does, so DSH keeps the draft, its undo and its persistence,
     * and serializes the quote's text as a Markdown blockquote when the owner sends.
     */
    function ManagerBoard({ t, board, lost, closed, language, inputActions, renderFactorySlot, refresh }) {
      const [screen, setScreen] = React.useState(BOARD.screen.board)
      const [moved, setMoved] = React.useState(false)
      const [flips, setFlips] = React.useState(() => new Set())
      const [sectionFlips, setSectionFlips] = React.useState(() => new Set())
      const [pending, setPending] = React.useState(undefined)
      const [editor, setEditor] = React.useState(undefined)
      const [drafts, setDrafts] = React.useState(() => new Map())
      const [reveal, setReveal] = React.useState(undefined)
      const write = useWrite(t)
      const heading = React.useRef(null)
      const pane = React.useRef(null)
      const id = React.useId()
      const shape = React.useMemo(() => shapeOf(board.tasks), [board.tasks])
      const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
      const go = (name) => { setScreen(name); setMoved(true); setPending(undefined); setEditor(undefined); write.clear() }
      const active = screen === BOARD.screen.board
      const sectionOpen = (status) => isOpen({ status }) !== sectionFlips.has(status)
      const setDraft = (key, value) => setDrafts((current) => {
        const next = new Map(current)
        if (value === undefined) next.delete(key)
        else next.set(key, value)
        return next
      })
      const setFlip = (setter, key) => setter((current) => {
        const next = new Set(current)
        if (!next.delete(key)) next.add(key)
        return next
      })
      const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null]
      // Keep scoped errors inline while the card is visible; if it was superseded/moved, say it here instead.
      const outcome = write.outcome
      const [taskId, kind, subjectId] = outcome?.scope ? JSON.parse(outcome.scope) : []
      const affected = shape.byId.get(taskId)
      const inline = active && affected && sectionOpen(affected.status) && (
        kind === BOARD.owner.feedback.name ? affected.block?.hook?.requestId === subjectId
          : reminderEditable(affected) || (flips.has(BOARD.flip.details + taskId) && list(affected.reminders).some(({ id }) => id === subjectId)))
      if (outcome && (!outcome.error || !inline || outcome.done)) lines.push({ text: outcome.text, error: outcome.error })
      const framed = (content) => h(BoardPane, { ref: pane, board, active, reveal, heading }, content)
      if (!active) return framed(h(Settings, { key: screen, t, board, write, back: { label: t('backToBoard'), onClick: () => go(BOARD.screen.board) }, lines }))
      // Quote goes through DSH's own composer action; it never sends a message or mutates the task.
      const quote = (task) => {
        const text = quoteTextOf(task)
        let accepted = false
        try { accepted = inputActions?.insertQuote?.(text, { label: t('quoteLabel'), title: task.title, detail: task.id, body: text }) === true } catch { accepted = false }
        write.say(accepted ? { text: t('quoted', { title: task.title }) } : { text: t('quoteRefused'), error: true })
      }
      const act = async (kind, task, fields, scope) => {
        pane.current?.rememberWriteFocus(task)
        const result = await writeTask(write, kind, task, fields, scope)
        if (result.done) {
          setPending(undefined)
          if (scope) { setEditor((current) => current === scope ? undefined : current); setDraft(scope, undefined) }
        } else {
          if (pane.current?.writeFocus?.id === task.id) pane.current.writeFocus = null
          if (result.stale) void refresh()
        }
        return result.done
      }
      const view = {
        t, clock, shape, pending, editor, drafts, setDraft, quote, act,
        busy: write.busy, busyScope: write.busyScope, outcome,
        setPending: (next) => { setPending(next); write.clear() },
        openEditor: (key) => { setEditor(key); write.clear() },
        closeEditor: (key) => { setEditor(undefined); setDraft(key, undefined); write.clear() },
        flipped: (key) => flips.has(key),
        flip: (key) => setFlip(setFlips, key),
        sectionOpen, sectionId: (status) => id + '-' + status,
        toggleSection: (status) => setFlip(setSectionFlips, status),
        reveal: (task) => { if (!sectionOpen(task.status)) setFlip(setSectionFlips, task.status); setReveal({ id: task.id }) },
      }
      const corner = h(Corner, { label: t('boardSettings'), Icon: IconSettingsOutlineRegular, onClick: () => go(BOARD.screen.settings), action: BOARD.action.settings })
      const unassigned = list(board.unassigned)
      const title = joinText(t('tasks'), t('total', { n: board.tasks.length }), t('unfinished', { n: board.tasks.filter(isOpen).length }))
      return framed(h(Screen, { key: screen, title, corner, focus: moved, headingRef: heading, lines },
        h(Summary, { tasks: board.tasks, view }),
        board.tasks.length === 0 ? h(Empty, { t }) : h(StatusSections, { view }),
        unassigned.length > 0
          ? h(Section, { title: t('unassigned'), extra: { [HOOK.unassigned]: true } }, h(SessionList, { t, sessions: unassigned, label: t('unassigned') }))
          : null,
        list(board.migrationConflicts).map((conflict) => h('div', { key: JSON.stringify([conflict.targetId, conflict.endpointEpoch, conflict.sessionId]) },
          h(Notice, { text: t('migrationConflict', { session: shortIdOf(conflict.sessionId) }) }),
          list(conflict.taskIds).map((taskId) => h(RelatedTask, { key: taskId, view, taskId })))),
        h('div', { className: S.bar }, h('h3', { className: S.heading }, t('memos'))),
        board.memos.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list },
          board.memos.map((memo) => h('li', { key: memo.id, className: classes(S.card, S.memo), [HOOK.memo]: memo.id }, h('p', { className: S.memoText }, memo.text))))))
    }

    /** The board's root, wearing its mode for the page's own parts and tests. */
    const Root = ({ mode, children }) => h('div', { className: S.root, [HOOK.root]: mode }, children)

    function makeTab(ctx, feed) {
      const t = ctx.locale.bind(BOARD.locale)
      /**
       * The tab on one session: the board itself only on the manager's conversation, a short note on
       * any other (the board's data is never drawn there). `inputActions` is that session's composer.
       */
      return function TaskboardTab({ sessionId, inputActions }) {
        const language = useLanguage(ctx)
        const { board, lost, closed, unavailable } = useFeed(feed)
        if (board === undefined) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') }))
        if (board.managerSessionId !== sessionId) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: t('foreign'), extra: { [HOOK.foreign]: true } }))
        return h(ManagerBoard, { t, board, lost, closed, language, inputActions, refresh: feed.refresh })
      }
    }

    function makeReviewRow(ctx, t) {
      return function TaskReview({ row, stale, expanded, notify, refresh }) {
        useLanguage(ctx)
        const write = useWrite(t)
        const [editor, setEditor] = React.useState(undefined)
        const [feedback, setFeedback] = React.useState(undefined)
        const [decided, setDecided] = React.useState(false)
        const task = { id: row.taskId, version: row.version, title: row.title }
        const view = {
          ...write, t, editor,
          busy: stale || decided || write.busy,
          drafts: new Map([[editor, feedback]]), setDraft: (_, text) => setFeedback(text),
          openEditor: (scope) => { setEditor(scope); write.clear() },
          closeEditor: () => { setEditor(undefined); setFeedback(undefined); write.clear() },
          async act(kind, task, fields, scope) {
            if (stale || decided) return false
            const result = await writeTask(write, kind, task, fields, scope)
            if (!result.done) {
              if (result.stale) refresh?.()
              return false
            }
            setDecided(true)
            notify?.(result.error ? BOARD.level.error : BOARD.level.info, result.text)
            return true
          },
        }
        return row.review?.id ? h(ReviewDecision, { task, view, review: row.review, expanded }) : null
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

    function makeBoardHostEditor(ctx, feed, t) {
      return function BoardHostEditor() {
        useLanguage(ctx)
        const { board } = useFeed(feed)
        const write = useWrite(t)
        // The Core Preferences card only places the editor. Load and save through Taskboard's owner API.
        return board?.boardHost ? h(React.Fragment, null,
          h(BoardHostSetting, { t, host: board.boardHost, write, refresh: feed.refresh }),
          write.outcome?.text ? h('p', { role: write.outcome.error ? 'alert' : 'status' }, write.outcome.text) : null) : null
      }
    }

    function apply(ctx) {
      const t = ctx.locale.bind(BOARD.locale)
      const feed = createFeed(ctx)
      ctx.effect(() => ctx.locale.register(BOARD.locale, { en, zh }), BOARD.name + ': dictionaries')
      ctx.effect(() => ctx.slots.inject(BOARD.waitingSlot, () => ctx.slots.register({
        name: BOARD.waitingSlot, id: BOARD.name, locale: BOARD.locale,
        inject: (sessionId) => {
          const scope = ctx.get('sessions')?.scope(sessionId)
          return { notify: (level, text) => scope?.get('conversation')?.input?.for(scope).notify(level, text) }
        },
      }, makeReviewRow(ctx, t))), BOARD.name + ': chat review row')
      const HostEditor = makeBoardHostEditor(ctx, feed, t)
      for (const name of BOARD.settingsSlots) {
        ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({
          name, id: BOARD.name, locale: BOARD.locale,
        }, HostEditor)), BOARD.name + ': host address setting: ' + name)
      }
      ctx.effect(() => {
        const style = document.createElement('style')
        style.id = BOARD.styleId
        style.textContent = css
        document.head.appendChild(style)
        return () => style.remove()
      }, BOARD.name + ': styles')
      // A page type: opened by kind, one per pane, recognising no resource address. `keepMounted`: the
      // disclosures and a half-typed Reopen line live in the body's state, so hiding the column or
      // docking must not unmount it (§4).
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
