/**
 * A synthetic, deterministic Fishball manager session log (history trim, docs/design/history-trim
 * ARCHITECTURE.md §5.4, block T1): DSH stored-format V4 events that pass DSH's stored-V4 check, with
 * the parts history trim reads. Generated, never copied from a profile (the repository is public), so
 * every word comes from the vocabulary below and every id from the seeded generator.
 *
 * - Turns open with owner messages (text, images, files, a Retry, card answers), connector events,
 *   reminder occurrences, mail and pending-request notices, another plugin's notice and a relay.
 * - Replies: final prose, native and nested (run_code) message_user sends, a failed nested send, legacy
 *   sends and a retracted (UNKNOWN_TOOL) send before the direct-reply cutover, tool-only steps, a
 *   filed question card (ask_user) and a failed model call.
 * - Compactions shadow every node from the first after the system head (or the previous checkpoint)
 *   through the opening message of the latest turn, keeping that turn's reply, as DSH's basic
 *   compaction did in the G0 spike (dsh-fishball/spikes/history-trim/README.md).
 * - Restarts append session/end-seed; the first after the legacy turns writes the direct-reply cutover,
 *   and every later eligible completed turn without a send gets its direct-reply marker.
 * - In-log pending markers: cards filed at the tail stay unanswered (profile `openCards`). Pending
 *   notices and due reminders live in core's own stores, not in the log (DSH's inbox is not durable).
 *
 * Shapes follow DSH 0.2.2-rc.3 logs written by the lab and by fishball-core; the Fishball values
 * restate core's constants (named beside each), because this helper imports no package under test.
 */
import { FAKE } from './fake-llm.mjs'
import { importRuntime } from './runtime.mjs'

/** DSH's event names and the Fishball records history trim reads. */
const EVENT = Object.freeze({
  sandbox: 'sandbox/mode', approval: 'approval/policy', permission: 'permission/preset', selection: 'model/selection',
  splice: 'agent/inbox/spliced', turnStart: 'turn/start', turnEnd: 'turn/end', stepStart: 'step/start', stepEnd: 'step/end',
  system: 'system/message', user: 'user/message', header: 'request/header', context: 'request/context', title: 'session/title',
  assistant: 'assistant/message', attempt: 'assistant/attempt', retry: 'llm/retry', retryStarted: 'llm/retry-started',
  toolCall: 'tool/call', toolResult: 'tool/result', dispatchStart: 'tool/ptc-dispatch-start', dispatch: 'tool/ptc-dispatch',
  compactionStart: 'compaction/start', compactionSummary: 'compaction/summary', compactionEnd: 'compaction/end',
  endSeed: 'session/end-seed',
  // core src/manager/direct-reply.js DIRECT.cutover / DIRECT.reply (plugin records, ignorable).
  cutover: 'plugin:fishball/direct-reply-cutover', reply: 'plugin:fishball/direct-reply',
})

/** Message sources; the Fishball ones restate core (file named per entry). */
const SOURCE = Object.freeze({
  owner: 'user', retry: 'retry', model: 'model', tool: 'tool', system: 'system-prompt', checkpoint: 'compact-checkpoint',
  runtime: 'runtime-context', time: 'time-context', skills: 'skill-catalog', snapshot: 'snapshot', catalog: 'catalog', fallbackTitle: 'fallback',
  /** contracts/constants.js MESSAGE.sourceKind */
  event: 'fishball-event',
  /** src/manager/notice-source.js PLUGIN_NOTICE_SOURCE */
  notice: Object.freeze({ kind: 'fishball-notice', form: 'plugin' }),
  /** src/manager/mail-wake.js MAIL_WAKE.pluginId; src/manager/pending-requests.js P.pluginId and its reply flag */
  mailPlugin: 'fishball-mail-triage', pendingPlugin: 'fishball-core-pending-requests', pendingFlag: 'fishballPendingRequestReply',
  /** another plugin's notice: not a reply-eligible input */
  otherPlugin: 'fishball-taskboard',
  /** src/manager/reminder-tools.js REMINDER_OCCURRENCE */
  reminder: Object.freeze({ kind: 'schedule', field: 'fishballOccurrence', idPrefix: 'fbr_' }),
  relay: Object.freeze({ kind: 'agent-message', form: 'relay', senderSessionId: 'dsh-connector', via: 'message' }),
})

/** Tool names and result shapes; the Fishball ones restate core. */
const TOOL = Object.freeze({
  /** src/manager/message-tools.js MESSAGE_TOOL */
  send: 'message_user', argument: 'message', meta: 'fishballMessage',
  program: 'run_code', subCall: ':ptc:', callPrefix: 'call_',
  /** src/asks/constants.js ASK_TOOL.fileCard, QUESTION_CARD.idPrefix, answerPrefix, answerSummary */
  card: 'ask_user', cardPrefix: 'question-', answerPrefix: 'Fishball question card answer: ', answered: 'Answered: ', arrow: ' → ', envelope: '\n\n', questionId: 'q1',
  shown: Object.freeze({ shown: true }),
  /** the page's retracted legacy send (core ui/fishball-page/client.js MESSAGE.unknownTool) */
  unknown: Object.freeze({ name: 'UnknownToolError', code: 'UNKNOWN_TOOL' }),
  failed: Object.freeze({ name: 'ToolExecutionError', code: 'TOOL_FAILED' }),
  /** Connector and core tools a nested program calls, and the request header's extra schemas. */
  connector: Object.freeze(['session_status', 'session_start', 'taskboard_add', 'taskboard_list', 'workspaces_list', 'question_answer', 'approval_answer', 'schedule_create', 'schedule_list', 'skills_read']),
  jsonIndent: 2,
})

const SESSION = Object.freeze({
  formatVersion: 4, idPrefix: 'session-fishball-', agentPreset: 'fishball', delegationDepth: 0,
  /** An absolute default; pass the manager's real cwd for a profile. */
  cwd: '/fishball-fixture/assistant',
  policy: Object.freeze({ sandbox: 'read-only', approval: 'ask', permission: 'read-only' }),
  spliceTarget: 'next-turn', timeZone: 'UTC',
  contextWindow: 128000, maxTokens: 4096,
  headerReason: Object.freeze({ initial: 'initial', resume: 'resume', change: 'change', series: 'series' }),
  turnEnd: Object.freeze({ completed: 'completed', error: 'error' }),
  failure: Object.freeze({ message: 'Synthetic provider rate limit for the fixture.', code: 'RATE_LIMIT', mode: 'normal', maxRetries: 5 }),
  finish: Object.freeze({ stop: 'stop', tools: 'tool-calls', error: 'error' }),
  cutoverVersion: 1,
  runtimeSections: Object.freeze(['working-directory:current', 'workspace:root']),
  checkpoint: Object.freeze({ preamble: 'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context.\n\n<compacted-summary>', close: '</compacted-summary>', tokensPerChar: 0.25 }),
})

/** Seeded generator constants (mulberry32) and id shapes. */
const RNG = Object.freeze({ increment: 0x6D2B79F5, shiftA: 15, shiftB: 7, shiftC: 14, orA: 1, orB: 61, range: 2 ** 32, hexDigits: 16, uuidHex: [8, 4, 4, 4, 12], uuidVersion: '4', callHex: 24, responseHex: 32, attachmentHex: 64 })

/** Timeline: fixed start, ms between events, between turns, between stream pieces. */
const CLOCK = Object.freeze({ startMs: 1790000000000, eventMs: [1, 40], turnGapMs: [30000, 3600000], pieceMs: [0, 25] })

/**
 * The vocabulary every text comes from: neutral words in six languages, Markdown shapes and emoji.
 * Probe tokens are made only of PROBE syllables and digits, which no word contains.
 */
const WORDS = Object.freeze({
  en: Object.freeze('the plan for next week moves the garden shed and checks every task on the board before the review starts with a short note about the order of steps when the build passes we can ship the draft to the team then tidy the folder rename the files keep the spacing and send a summary after lunch while the queue settles reminders fire on time the mail digest lists three items and one needs a reply soon'.split(' ')),
  fr: Object.freeze('le plan de la semaine prochaine déplace la cabane et vérifie chaque tâche avant la revue puis envoie un résumé après le déjeuner'.split(' ')),
  de: Object.freeze('der Plan für die nächste Woche verschiebt den Schuppen und prüft jede Aufgabe vor dem Termin danach geht eine kurze Notiz raus'.split(' ')),
  es: Object.freeze('el plan de la próxima semana mueve el cobertizo y revisa cada tarea antes de la reunión luego envía un resumen breve'.split(' ')),
  zh: Object.freeze(['下周', '计划', '移动', '花园', '小屋', '检查', '每个', '任务', '然后', '发送', '摘要', '提醒', '准时', '邮件', '回复', '项目二', '用两个人']),
  ja: Object.freeze(['来週', 'の', '計画', 'は', '小屋', 'を', '移動', 'して', '各タスク', 'を', '確認', 'します', '次のステップ', 'リマインダー', 'メール']),
})
const LANGS = Object.freeze({ weights: Object.freeze({ en: 10, fr: 1, de: 1, es: 1, zh: 2, ja: 1 }), joined: Object.freeze(['zh', 'ja']), latinEnd: Object.freeze(['.', '.', '?', '!']), cjkEnd: '。' })
const MARKDOWN = Object.freeze({
  heading: '## ', bullet: '- ', numbered: '. ', bold: '**', code: '`', fence: '```', fenceLang: 'text', indent: '  ', gap: '  ',
  emoji: Object.freeze(['👍', '✅', '🙂', '📎']),
  /** chance per paragraph of each shape */
  odds: Object.freeze({ heading: 0.15, list: 0.2, fence: 0.08, bold: 0.2, gap: 0.1, emoji: 0.05, repeat: 0.5 }),
  memory: 64,
  sentenceWords: [4, 14], paragraphSentences: [1, 4], listItems: [2, 4],
})
const PROBE = Object.freeze({ syllables: Object.freeze(['zeph', 'quok', 'marm', 'lant', 'quil', 'vort', 'tama', 'glyph', 'xylo', 'jinx']), parts: 2, digits: 4 })

/**
 * Turn openers: [kind, reply-eligible under core's direct-reply rules (direct-reply.js eligible())].
 * Replies are the recipes in ManagerLog#reply. LEGACY replies exist only before the cutover.
 */
const OPENER = Object.freeze({
  owner: true, ownerImage: true, imageOnly: true, ownerFile: true, retry: true, cardAnswer: true,
  event: true, reminder: true, mail: true, pending: true, notice: false, relay: false,
})
const REPLY = Object.freeze({ prose: 'prose', tools: 'tools', send: 'send', nested: 'nested', failedSend: 'failed-send', card: 'card', error: 'error', legacySend: 'legacy-send', retracted: 'retracted' })
const LEGACY = Object.freeze([REPLY.legacySend, REPLY.retracted])

/**
 * Every opener and reply once, in an order that makes each case possible: legacy turns, then the
 * cutover restart, then the direct era (a card before its answer, a failed call before the Retry).
 */
const COVERAGE = Object.freeze({
  legacy: Object.freeze([['owner', REPLY.prose], ['owner', REPLY.legacySend], ['owner', REPLY.retracted], ['event', REPLY.tools]]),
  direct: Object.freeze([
    ['owner', REPLY.prose], ['owner', REPLY.send], ['owner', REPLY.nested], ['owner', REPLY.failedSend], ['ownerImage', REPLY.prose],
    ['imageOnly', REPLY.prose], ['ownerFile', REPLY.tools], ['notice', REPLY.prose], ['reminder', REPLY.prose], ['mail', REPLY.nested],
    ['pending', REPLY.prose], ['event', REPLY.tools], ['owner', REPLY.card], ['cardAnswer', REPLY.prose], ['owner', REPLY.error],
    ['retry', REPLY.prose], ['relay', REPLY.prose],
  ]),
})

/**
 * Sizes are characters, [min, max]. `unit`: the coverage turns once, small texts, several compactions.
 * `manager-28mb`: the measured manager log's mix (plan README "Why rotate?"): about 46.5 k rows,
 * 18.5 k frames, 82.8 MB decoded, 28.7 MB compressed, 20.8 MB of stream records, 1.66 MB of assistant
 * text, 62 kB of nested sends and 57 kB of image and file references.
 */
const PROFILES = Object.freeze({
  unit: Object.freeze({
    turns: COVERAGE.legacy.length + COVERAGE.direct.length, compactEvery: 6, restartEvery: 8, openCards: 1, probes: 6,
    timeContextOdds: 0.2, headerChangeOdds: 0.05, extraToolStepOdds: 0.3,
    system: [600, 600], headerTools: 4, toolDescription: [60, 120], owner: [40, 200], reasoning: [60, 200], prose: [40, 240],
    sendText: [40, 160], toolResult: [80, 300], dispatches: [1, 2], dispatchResult: [40, 160], notice: [60, 200], summary: [120, 240], piece: [6, 24],
    openers: Object.freeze({ owner: 1 }), replies: Object.freeze({ prose: 1 }),
  }),
  'manager-28mb': Object.freeze({
    turns: 2390, compactEvery: 190, restartEvery: 25, openCards: 0, probes: 40,
    timeContextOdds: 0.3, headerChangeOdds: 0.04, extraToolStepOdds: 0.5,
    system: [48000, 52000], headerTools: 45, toolDescription: [400, 900], owner: [60, 900], reasoning: [200, 1500], prose: [65, 590],
    sendText: [120, 420], toolResult: [400, 12500], dispatches: [1, 4], dispatchResult: [200, 2400], notice: [400, 1800], summary: [3000, 6000], piece: [4, 30],
    openers: Object.freeze({ owner: 12, ownerImage: 2.7, ownerFile: 1.3, event: 6, reminder: 1.5, mail: 1, pending: 0.5, notice: 2, relay: 0.5 }),
    replies: Object.freeze({ prose: 3, tools: 8, send: 1, nested: 0.95, failedSend: 0.1, card: 0.3, error: 0.3 }),
  }),
})

export const SESSION_FIXTURE = Object.freeze({ event: EVENT, source: SOURCE, tool: TOOL, session: SESSION, opener: OPENER, reply: REPLY, coverage: COVERAGE, profiles: PROFILES, clock: CLOCK, probe: PROBE })

/** mulberry32: a small, seedable, platform-independent generator. */
class Rng {
  constructor(seed) { this.state = seed >>> 0 }
  next() {
    this.state = (this.state + RNG.increment) >>> 0
    let t = this.state
    t = Math.imul(t ^ (t >>> RNG.shiftA), t | RNG.orA)
    t ^= t + Math.imul(t ^ (t >>> RNG.shiftB), t | RNG.orB)
    return ((t ^ (t >>> RNG.shiftC)) >>> 0) / RNG.range
  }
  int([min, max]) { return min + Math.floor(this.next() * (max - min + 1)) }
  chance(odds) { return this.next() < odds }
  pick(list) { return list[Math.floor(this.next() * list.length)] }
  weighted(weights) {
    const entries = Object.entries(weights)
    let left = this.next() * entries.reduce((sum, [, w]) => sum + w, 0)
    for (const [key, w] of entries) if ((left -= w) < 0) return key
    return entries.at(-1)[0]
  }
  hex(length) { return Array.from({ length }, () => Math.floor(this.next() * RNG.hexDigits).toString(RNG.hexDigits)).join('') }
  uuid() {
    const [a, b, c, d, e] = RNG.uuidHex.map((n) => this.hex(n))
    return [a, b, RNG.uuidVersion + c.slice(1), d, e].join('-')
  }
}

/** Multilingual Markdown prose of a requested length, never trimmed (so no character is split). */
class Prose {
  constructor(rng) { Object.assign(this, { rng, recent: [] }) }
  /** A model repeats itself: some sentences come back from a short memory of recent ones. */
  sentence() {
    if (this.recent.length === MARKDOWN.memory && this.rng.chance(MARKDOWN.odds.repeat)) return this.rng.pick(this.recent)
    const sentence = this.fresh()
    this.recent = [...this.recent.slice(1 - MARKDOWN.memory), sentence]
    return sentence
  }
  fresh() {
    const lang = this.rng.weighted(LANGS.weights)
    const words = Array.from({ length: this.rng.int(MARKDOWN.sentenceWords) }, () => this.rng.pick(WORDS[lang]))
    if (LANGS.joined.includes(lang)) return words.join('') + LANGS.cjkEnd
    const text = words.join(this.rng.chance(MARKDOWN.odds.gap) ? MARKDOWN.gap : ' ')
    return text[0].toUpperCase() + text.slice(1) + this.rng.pick(LANGS.latinEnd)
  }
  paragraph() {
    const { odds } = MARKDOWN
    const r = this.rng
    if (r.chance(odds.heading)) return MARKDOWN.heading + this.sentence()
    if (r.chance(odds.fence)) return [MARKDOWN.fence + MARKDOWN.fenceLang, MARKDOWN.indent + this.sentence(), MARKDOWN.indent + MARKDOWN.indent + this.sentence(), MARKDOWN.fence].join('\n')
    if (r.chance(odds.list)) return Array.from({ length: r.int(MARKDOWN.listItems) }, (_, i) => (r.chance(odds.bold) ? (i + 1) + MARKDOWN.numbered : MARKDOWN.bullet) + this.sentence()).join('\n')
    const text = Array.from({ length: r.int(MARKDOWN.paragraphSentences) }, () => this.sentence()).join(' ')
    const bold = r.chance(odds.bold) ? MARKDOWN.bold + this.sentence() + MARKDOWN.bold + ' ' : ''
    return bold + text + (r.chance(odds.emoji) ? ' ' + r.pick(MARKDOWN.emoji) : '')
  }
  text(range) {
    const target = this.rng.int(range)
    const parts = [this.sentence()]
    while (parts.join('\n\n').length < target) parts.push(this.paragraph())
    return parts.join('\n\n')
  }
  probe() { return Array.from({ length: PROBE.parts }, () => this.rng.pick(PROBE.syllables)).join('') + this.rng.hex(PROBE.digits).replace(/[a-f]/g, (c) => String(c.charCodeAt(0) % 10)) }
}

/** The event list, its append batches (one DSH frame each), the model-visible surface and the clock. */
class LogBuilder {
  constructor(rng) { Object.assign(this, { rng, events: [], batches: [], pending: 0, surface: [], time: CLOCK.startMs }) }
  tick(range = CLOCK.eventMs) { this.time += this.rng.int(range); return this.time }
  add(type, data, extra = {}) {
    const seq = this.events.length
    this.events.push({ type, seq, time: this.tick(), data, ...extra })
    this.pending += 1
    return seq
  }
  append(type, data, sourceEventSeqs) {
    const seq = this.add(type, data, { ...(sourceEventSeqs ? { sourceEventSeqs } : {}), surfaceOp: SURFACE.append })
    this.surface.push(seq)
    return seq
  }
  /** The surface nodes from startSeq through endSeq, in surface order. */
  span(startSeq, endSeq) { return this.surface.slice(this.surface.indexOf(startSeq), this.surface.indexOf(endSeq) + 1) }
  /** A surface replacement citing its sources and every node it shadows. */
  replace(startSeq, endSeq, type, data, sourceEventSeqs) {
    const from = this.surface.indexOf(startSeq)
    const shadowed = this.span(startSeq, endSeq)
    const seq = this.add(type, data, { sourceEventSeqs: [...sourceEventSeqs, ...shadowed], surfaceOp: { op: SURFACE.replace, startSeq, endSeq } })
    this.surface.splice(from, shadowed.length, seq)
    return seq
  }
  record(type, data) { return this.add(type, data, { ignorable: true }) }
  /** Close the current append batch: a live writer flushes at request checkpoints and tool settlements. */
  flush() { if (this.pending > 0) { this.batches.push(this.pending); this.pending = 0 } }
}

const textBlock = (text) => ({ type: 'text', text })
const rendered = (value) => JSON.stringify(value, null, TOOL.jsonIndent)
const sum = (list) => list.reduce((total, n) => total + n, 0)

/** Token counts and media references: plausible magnitudes only. */
const SCALE = Object.freeze({
  inputTokens: [1500, 60000], charsPerToken: 4, retryDelayMs: [200, 2000],
  image: Object.freeze({ mediaType: 'image/png', bytes: [20000, 900000], side: [320, 2048], name: 'diagram-', extension: '.png' }),
  file: Object.freeze({ bytes: [200, 400000], name: 'notes-', extension: '.txt' }),
  status: Object.freeze(['running', 'idle', 'done', 'queued', 'waiting']),
  /** share of tool-output lines that are id/status lines (ids are what keeps real logs from compressing further) */
  idLineOdds: 0.3,
  eventType: 'turn-finished', eventTarget: 'parent', eventKey: 'event:',
  options: [2, 3],
})
const SURFACE = Object.freeze({ append: 'append', replace: 'replace' })
const CHUNK = Object.freeze({ record: 'chunk', start: 'block-start', end: 'block-end', usage: 'usage', finish: 'finish', pieces: Object.freeze({ reasoning: 'reasoning-chunks', text: 'text-chunks', 'tool-call': 'tool-call-chunks' }) })
const BLOCK = Object.freeze({ text: 'text', reasoning: 'reasoning', call: 'tool-call', image: 'image', file: 'file' })
const ROLE = Object.freeze({ user: 'user', assistant: 'assistant', system: 'system', tool: 'tool' })
/** Openers whose owner text may carry a probe token (the others are injected inputs). */
const OWNER_TEXT = Object.freeze(['owner', 'ownerImage', 'ownerFile'])

/** Drives LogBuilder through the turns, compactions and restarts of one manager session. */
class ManagerLog {
  constructor(settings) {
    const rng = new Rng(settings.seed)
    Object.assign(this, { settings, rng, prose: new Prose(rng), log: new LogBuilder(rng), turn: 0, state: undefined, cutover: undefined, openCard: undefined, probe: undefined, needs: { header: SESSION.headerReason.initial, runtime: true } })
    this.header = { version: SESSION.formatVersion, id: SESSION.idPrefix + rng.uuid(), createdAt: CLOCK.startMs, cwd: settings.cwd, isSeeded: false, delegationDepth: SESSION.delegationDepth, agentPreset: SESSION.agentPreset }
    this.markers = { cutover: undefined, directReplies: [], sends: [], retracted: [], failedSends: [], compactions: [], restarts: [], openers: [], cards: [], media: [], probes: [] }
    this.tools = this.toolSchemas()
  }

  build() {
    const { turns, openCards, compactEvery, restartEvery, probes } = this.settings
    const probeTurns = new Set(Array.from({ length: probes }, (_, i) => 1 + Math.floor(((i + 0.5) * turns) / probes)))
    this.prelude()
    const coverage = [...COVERAGE.legacy, ...COVERAGE.direct]
    const body = turns - openCards
    let previous
    for (let index = 0; index < turns; index += 1) {
      const [opener, reply] = index >= body ? ['owner', REPLY.card] : index < coverage.length ? coverage[index] : this.randomTurn(previous, index === body - 1)
      if (probeTurns.has(index + 1)) this.probe ??= this.prose.probe()
      this.runTurn(opener, reply)
      previous = reply
      const done = index + 1
      if (done === COVERAGE.legacy.length) this.restart(true)
      else if (done % restartEvery === 0) this.restart(false)
      if (done % compactEvery === 0) this.compact()
    }
    this.log.flush()
    const { events, batches, surface } = this.log
    return { header: this.header, events, batches, surface: [...surface], markers: this.markers, stats: measure(this.header, events, batches) }
  }

  /** A body turn: a pending card is answered first, a failed call is retried, a card is never filed last. */
  randomTurn(previous, last) {
    const { openers, replies } = this.settings
    const opener = this.openCard ? 'cardAnswer' : previous === REPLY.error ? 'retry' : this.rng.weighted(openers)
    const reply = REPLY[this.rng.weighted(replies)]
    return [opener, reply === REPLY.card && last ? REPLY.prose : reply]
  }

  prelude() {
    const { log } = this
    log.add(EVENT.sandbox, { mode: SESSION.policy.sandbox })
    log.add(EVENT.approval, { policy: SESSION.policy.approval })
    log.add(EVENT.permission, { preset: SESSION.policy.permission })
    log.add(EVENT.selection, { ...this.settings.model })
    log.flush()
  }

  runTurn(opener, reply) {
    this.openTurn(opener)
    if (reply === REPLY.error) return this.failTurn()
    this.reply(reply)
    this.endTurn()
  }

  // ---- turn envelope

  openTurn(kind) {
    const { log, rng } = this
    log.tick(CLOCK.turnGapMs)
    const message = this.openerMessage(kind)
    log.add(EVENT.splice, { target: SESSION.spliceTarget, start: 0, inserted: [message] })
    log.flush()
    this.turn += 1
    const startSeq = log.add(EVENT.turnStart, { turn: this.turn })
    log.add(EVENT.splice, { target: SESSION.spliceTarget, start: 0, removedCount: 1, inserted: [] })
    this.state = { turn: this.turn, step: 0, startSeq, eligible: OPENER[kind], sent: false, reply: undefined }
    this.stepStart()
    this.state.opening = true
    if (this.turn === 1) log.append(EVENT.system, { turn: 1, step: 1, message: { role: ROLE.system, content: [textBlock(this.prose.text(this.settings.system))], source: { kind: SOURCE.system }, id: rng.uuid() } })
    const seq = log.append(EVENT.user, message)
    this.state.openerSeq = seq
    this.markers.openers.push({ turn: this.turn, seq, kind })
    this.noteOpener(kind, message, seq)
    if (this.turn === 1) this.context(SOURCE.skills, SOURCE.catalog, this.tools.slice(0, TOOL.connector.length).map(({ name, description }) => ({ name, description })), 'entries')
    if (this.needs.runtime) this.context(SOURCE.runtime, SOURCE.snapshot, SESSION.runtimeSections.map((name) => ({ name, text: this.prose.sentence() })), 'sections')
    if (rng.chance(this.settings.timeContextOdds)) this.context(SOURCE.time, SOURCE.snapshot, [{ name: SOURCE.time, text: this.prose.sentence() }], 'sections')
    this.needs.runtime = false
    this.requestHeader()
    if (this.turn === 1) log.add(EVENT.title, { title: this.prose.sentence(), messageSeqs: [seq], source: { kind: SOURCE.fallbackTitle } })
    log.flush()
  }

  /** An injected context message: its text is its sections' (or entries') text. */
  context(kind, form, items, field) {
    const text = items.map((item) => item.text ?? item.description).join('\n\n')
    this.log.append(EVENT.user, { id: this.rng.uuid(), role: ROLE.user, content: [textBlock(text)], source: { kind, form, [field]: items } })
  }

  requestHeader() {
    const { log, needs, settings, rng } = this
    const reason = needs.header ?? (rng.chance(settings.headerChangeOdds) ? SESSION.headerReason.change : undefined)
    if (reason === undefined) return
    if (reason === SESSION.headerReason.change) this.tools[rng.int([0, this.tools.length - 1])].description = this.prose.text(settings.toolDescription)
    const { provider, model } = settings.model
    log.add(EVENT.header, { header: { config: { provider, model, maxTokens: SESSION.maxTokens }, adapterDefaults: { maxTokens: true }, tools: structuredClone(this.tools) }, reason })
    if (reason === SESSION.headerReason.initial) log.add(EVENT.context, { provider, model, contextWindow: SESSION.contextWindow })
    needs.header = undefined
  }

  toolSchemas() {
    const names = [TOOL.program, TOOL.send, TOOL.card, ...TOOL.connector]
    while (names.length < this.settings.headerTools) names.push(TOOL.connector[names.length % TOOL.connector.length] + '_' + names.length)
    return names.slice(0, this.settings.headerTools).map((name) => ({ name, description: this.prose.text(this.settings.toolDescription), parameters: { type: 'object', properties: { [TOOL.argument]: { type: 'string', description: this.prose.sentence() } }, required: [TOOL.argument] } }))
  }

  /** The opening step (holding the turn's input) is the first model step: reuse it once. */
  stepStart() {
    this.state.reply = undefined
    if (this.state.opening) { this.state.opening = false; return }
    this.state.step += 1
    this.log.add(EVENT.stepStart, { turn: this.state.turn, step: this.state.step })
  }

  stepEnd() { this.log.add(EVENT.stepEnd, { turn: this.state.turn, step: this.state.step }) }

  /** core direct-reply.js: an eligible completed turn after the cutover, with no send and a prose final step, gets a marker. */
  endTurn() {
    const { log, state } = this
    log.add(EVENT.turnEnd, { turn: state.turn, reason: { kind: SESSION.turnEnd.completed } })
    if (this.cutover !== undefined && state.eligible && !state.sent && state.reply !== undefined) {
      const seq = log.record(EVENT.reply, { turn: state.turn, assistantSeq: state.reply })
      this.markers.directReplies.push({ seq, turn: state.turn, assistantSeq: state.reply })
    }
    log.flush()
  }

  /** A failed model call: one provider retry, then an attempt that settled with an error. */
  failTurn() {
    const { log, rng, state } = this
    const { provider, model } = this.settings.model
    const failure = { message: SESSION.failure.message, code: SESSION.failure.code }
    this.stepStart()
    const retryId = rng.uuid()
    log.add(EVENT.retry, { retryId, turn: state.turn, step: state.step, provider, mode: SESSION.failure.mode, policyKey: [provider, model, SESSION.failure.mode].join(':'), retry: 1, maxRetries: SESSION.failure.maxRetries, delayMs: rng.int(SCALE.retryDelayMs), failure })
    log.add(EVENT.retryStarted, { retryId, turn: state.turn, step: state.step, retry: 1 })
    const zero = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    log.add(EVENT.attempt, { turn: state.turn, step: state.step, stream: [this.chunk({ type: CHUNK.usage, usage: zero }), this.chunk({ type: CHUNK.finish, reason: { kind: SESSION.finish.error, failure } })] })
    this.stepEnd()
    log.add(EVENT.turnEnd, { turn: state.turn, reason: { kind: SESSION.turnEnd.error, error: failure } })
    log.flush()
  }

  // ---- openers

  openerMessage(kind) {
    const { rng, prose, settings } = this
    const owner = () => ({ kind: SOURCE.owner, rpcId: rng.uuid(), clientTimeZone: SESSION.timeZone })
    const notice = (pluginId, extra = {}) => ({ ...SOURCE.notice, pluginId, ...extra })
    const text = () => [textBlock(prose.text(settings.owner))]
    const message = (content, source, id = rng.uuid()) => ({ id, role: ROLE.user, content, source })
    switch (kind) {
      case 'owner': return message(text(), owner())
      case 'ownerImage': return message([...text(), this.media(BLOCK.image)], owner())
      case 'imageOnly': return message([this.media(BLOCK.image)], owner())
      case 'ownerFile': return message([...text(), this.media(BLOCK.file)], owner())
      case 'retry': return message([], { kind: SOURCE.retry, rpcId: rng.uuid() })
      case 'cardAnswer': return message([textBlock(this.cardAnswer())], { kind: SOURCE.owner })
      case 'event': return message([textBlock(prose.text(settings.notice))], { kind: SOURCE.event, events: [{ key: SCALE.eventKey + rng.uuid(), eventId: rng.uuid(), type: SCALE.eventType, targetId: SCALE.eventTarget }] })
      case 'reminder': {
        const id = SOURCE.reminder.idPrefix + rng.uuid()
        return message([textBlock(prose.text(settings.notice))], { kind: SOURCE.reminder.kind, [SOURCE.reminder.field]: id }, id)
      }
      case 'mail': return message([textBlock(prose.text(settings.notice))], notice(SOURCE.mailPlugin))
      case 'pending': return message([textBlock(prose.text(settings.notice))], notice(SOURCE.pendingPlugin, { [SOURCE.pendingFlag]: true }))
      case 'notice': return message([textBlock(prose.text(settings.notice))], notice(SOURCE.otherPlugin))
      case 'relay': return message([textBlock(prose.text(settings.notice))], { ...SOURCE.relay })
      default: throw new RangeError('unknown opener kind: ' + kind)
    }
  }

  /** Probe tokens go into owner text (else the turn's final prose); media and card answers are recorded. */
  noteOpener(kind, message, seq) {
    for (const block of message.content) if (block.type === BLOCK.image || block.type === BLOCK.file) this.markers.media.push({ seq, kind: block.type })
    if (kind === 'cardAnswer') this.markers.cards.at(-1).answerSeq = seq
    const first = message.content[0]
    if (this.probe && OWNER_TEXT.includes(kind) && first?.type === BLOCK.text) this.plant(first, seq, ROLE.user)
  }

  plant(block, seq, role) {
    block.text += ' ' + this.probe
    this.markers.probes.push({ token: this.probe, seq, role })
    this.probe = undefined
  }

  media(type) {
    const { rng } = this
    const attachmentId = rng.hex(RNG.attachmentHex)
    const n = this.markers.media.length
    if (type === BLOCK.image) {
      const { mediaType, bytes, side, name, extension } = SCALE.image
      return { type, attachment: { attachmentId, mediaType, bytes: rng.int(bytes), width: rng.int(side), height: rng.int(side), name: name + n + extension } }
    }
    return { type, attachment: { attachmentId, name: SCALE.file.name + n + SCALE.file.extension, bytes: rng.int(SCALE.file.bytes) } }
  }

  cardAnswer() {
    const { cardId, question, options } = this.openCard
    this.openCard = undefined
    const selected = [options[0].label]
    const envelope = { cards: [{ cardId, answers: [{ id: TOOL.questionId, selected }] }] }
    return TOOL.answered + question + TOOL.arrow + selected.join(', ') + TOOL.envelope + TOOL.answerPrefix + JSON.stringify(envelope)
  }

  // ---- replies

  reply(kind) {
    const { rng, settings } = this
    switch (kind) {
      case REPLY.tools:
        this.programStep([])
        if (rng.chance(settings.extraToolStepOdds)) this.programStep([])
        break
      case REPLY.send: this.sendStep({ meta: true }); break
      case REPLY.legacySend: this.sendStep({ meta: false }); break
      case REPLY.retracted: this.sendStep({ error: TOOL.unknown }); break
      case REPLY.nested: this.programStep([{ send: true }]); break
      case REPLY.failedSend: this.programStep([{ send: false }]); break
      case REPLY.card: this.cardStep(); break
      case REPLY.prose: break
      default: throw new RangeError('unknown reply kind: ' + kind)
    }
    this.finalStep()
  }

  finalStep() {
    this.stepStart()
    const prose = textBlock(this.prose.text(this.settings.prose))
    const seq = this.assistant([this.reasoning(), prose], (seq) => this.probe && this.plant(prose, seq, ROLE.assistant))
    this.state.reply = seq
    this.stepEnd()
  }

  reasoning() { return { type: BLOCK.reasoning, text: this.prose.text(this.settings.reasoning) } }

  /**
   * One tool step: the model's call (with optional prose beside it), nested dispatches while it runs,
   * then its result. `settle(callId)` returns the result {text, isError?, meta?, error?}.
   */
  toolStep(name, args, settle) {
    const { log, rng, state } = this
    this.stepStart()
    const callId = TOOL.callPrefix + rng.hex(RNG.callHex)
    const argumentsText = JSON.stringify(args)
    const beside = rng.chance(this.settings.extraToolStepOdds) ? [textBlock(this.prose.text(this.settings.prose))] : []
    this.assistant([this.reasoning(), ...beside, { type: BLOCK.call, id: callId, name, arguments: argumentsText }])
    const callSeq = log.add(EVENT.toolCall, { turn: state.turn, step: state.step, callId, name, arguments: argumentsText })
    log.flush()
    const result = settle(callId)
    const message = { role: ROLE.tool, source: { kind: SOURCE.tool, callId }, toolCallId: callId, content: [textBlock(result.text)], isError: result.isError === true, id: rng.uuid() }
    const resultSeq = log.append(EVENT.toolResult, { turn: state.turn, step: state.step, message, ...(result.error ? { error: { ...result.error } } : {}), ...(result.meta ? { meta: result.meta } : {}) }, [callSeq])
    this.stepEnd()
    log.flush()
    return resultSeq
  }

  /** A native message_user call: a settled send (meta), a legacy send (no meta) or a retracted one. */
  sendStep({ meta, error }) {
    const text = this.prose.text(this.settings.sendText)
    const seq = this.toolStep(TOOL.send, { [TOOL.argument]: text }, () => (error
      ? { text: error.code, isError: true, error }
      : { text: rendered(TOOL.shown), ...(meta ? { meta: { [TOOL.meta]: text } } : {}) }))
    if (error) this.markers.retracted.push(seq)
    else this.markers.sends.push({ seq, turn: this.state.turn, kind: meta ? 'native' : 'legacy', text })
    this.state.sent ||= meta === true
  }

  /** run_code with connector dispatches and, per `sends`, nested message_user dispatches. */
  programStep(sends) {
    const { rng, settings } = this
    const calls = [...Array.from({ length: rng.int(settings.dispatches) }, () => ({ name: rng.pick(TOOL.connector) })), ...sends]
    const code = calls.map(({ name }) => 'await tools.' + (name ?? TOOL.send) + '({})').join('\n')
    this.toolStep(TOOL.program, { code, description: this.prose.sentence() }, (callId) => {
      calls.forEach((call, i) => this.dispatch(callId, i + 1, call))
      return { text: this.machineText(settings.toolResult) }
    })
  }

  dispatch(rootCallId, n, call) {
    const { log, rng, settings, state } = this
    const ids = { rootCallId, parentCallId: rootCallId, subCallId: rootCallId + TOOL.subCall + n }
    const send = call.send !== undefined
    const text = send ? this.prose.text(settings.sendText) : undefined
    const args = send ? { [TOOL.argument]: text } : { folder: rng.uuid(), title: this.prose.sentence() }
    const name = send ? TOOL.send : call.name
    log.add(EVENT.dispatchStart, { ...ids, name, arguments: args })
    const failed = call.send === false
    const settled = send ? (failed ? { isError: true, text: TOOL.failed.code } : { isError: false, text: rendered(TOOL.shown), meta: { [TOOL.meta]: text } }) : { isError: false, text: this.machineText(settings.dispatchResult) }
    const seq = log.add(EVENT.dispatch, { ...ids, name, arguments: args, isError: settled.isError, content: [textBlock(settled.text)], ...(settled.meta ? { meta: settled.meta } : {}) })
    log.flush()
    if (failed) this.markers.failedSends.push(seq)
    else if (send) { this.markers.sends.push({ seq, turn: state.turn, kind: 'nested', text }); state.sent = true }
  }

  cardStep() {
    const { rng, prose } = this
    const cardId = TOOL.cardPrefix + rng.uuid()
    const question = prose.sentence()
    const options = Array.from({ length: rng.int(SCALE.options) }, () => ({ label: rng.pick(WORDS.en) + ' ' + rng.pick(WORDS.en) }))
    const resultSeq = this.toolStep(TOOL.card, { questions: [{ id: TOOL.questionId, question, options }] }, () => ({ text: rendered({ cardId }) }))
    this.openCard = { cardId, question, options }
    this.markers.cards.push({ cardId, turn: this.state.turn, resultSeq, answerSeq: undefined })
  }

  /** Tool output: status lines with ids between prose, as connector results read. */
  machineText(range) {
    const target = this.rng.int(range)
    const lines = []
    while (lines.join('\n').length < target) lines.push(this.rng.chance(SCALE.idLineOdds) ? this.rng.uuid() + ' ' + this.rng.pick(SCALE.status) : this.prose.sentence())
    return lines.join('\n')
  }

  // ---- assistant messages and their streams

  /** Append one assistant message with its stream; `before(seq)` may still edit a block (probe). */
  assistant(blocks, before) {
    const { log, state, rng, settings } = this
    before?.(log.events.length)
    const text = sum(blocks.map((b) => (b.text ?? b.arguments).length))
    const output = Math.ceil(text / SCALE.charsPerToken)
    const input = rng.int(SCALE.inputTokens)
    const usage = { inputTokens: input, outputTokens: output, totalTokens: input + output }
    const finish = blocks.some((b) => b.type === BLOCK.call) ? SESSION.finish.tools : SESSION.finish.stop
    const stream = this.stream(blocks, usage, finish)
    const message = { role: ROLE.assistant, content: blocks, source: { kind: SOURCE.model, ...settings.model }, id: rng.uuid() }
    return log.append(EVENT.assistant, { turn: state.turn, step: state.step, message, usage, stream })
  }

  chunk(chunk) { return { type: CHUNK.record, time: this.log.time, chunk } }

  /** DSH's compact stream: block starts, timed pieces per block, block ends, usage, finish. */
  stream(blocks, usage, finish) {
    const { log, rng } = this
    const records = []
    blocks.forEach((block, index) => {
      log.tick(CLOCK.pieceMs)
      records.push(this.chunk({ type: CHUNK.start, index, blockType: block.type }))
      const pieces = this.pieces(block.text ?? block.arguments)
      const time0 = log.tick(CLOCK.pieceMs)
      const dt = pieces.slice(1).map(() => rng.int(CLOCK.pieceMs))
      log.time += sum(dt)
      const type = CHUNK.pieces[block.type]
      records.push(block.type === BLOCK.call ? { type, time0, index, dt, id: block.id, name: block.name, args: pieces } : { type, time0, index, dt, texts: pieces })
    })
    log.tick(CLOCK.pieceMs)
    blocks.forEach((block, index) => records.push(this.chunk({ type: CHUNK.end, index, block: { ...block } })))
    records.push(this.chunk({ type: CHUNK.usage, usage: { ...usage } }), this.chunk({ type: CHUNK.finish, reason: { kind: finish } }))
    return records
  }

  /** Streamed pieces of a text, split between code points. */
  pieces(text) {
    const chars = Array.from(text)
    const out = []
    for (let at = 0; at < chars.length;) {
      const n = this.rng.int(this.settings.piece)
      out.push(chars.slice(at, at + n).join(''))
      at += n
    }
    return out.length > 0 ? out : ['']
  }

  // ---- maintenance between turns

  /** DSH basic compaction (dsh-compaction-basic region.ts): start, summary, replacing checkpoint, end. */
  compact() {
    const { log, rng, settings, state } = this
    const compactionId = rng.uuid()
    const startSeq = log.add(EVENT.compactionStart, { compactionId, turn: null })
    log.flush()
    const [start, end] = [log.surface[1], state.openerSeq]
    const shadowedSeqs = log.span(start, end)
    const summary = [textBlock(this.prose.text(settings.summary))]
    const shadowedChars = sum(shadowedSeqs.map((seq) => JSON.stringify(log.events[seq].data).length))
    const { provider, model } = settings.model
    const summarySeq = log.add(EVENT.compactionSummary, { compactionId, summary, rawOutput: summary, llmStreamCall: true, shadowedRange: { start, end }, shadowedSeqs, shadowedTokenCount: Math.ceil(shadowedChars / SCALE.charsPerToken), provider, model, maxTokens: SESSION.maxTokens, usage: { inputTokens: Math.ceil(shadowedChars / SCALE.charsPerToken), outputTokens: Math.ceil(summary[0].text.length / SCALE.charsPerToken) } })
    const content = [textBlock(SESSION.checkpoint.preamble), ...summary, textBlock(SESSION.checkpoint.close)]
    const checkpointSeq = log.replace(start, end, EVENT.user, { id: rng.uuid(), role: ROLE.user, content, source: { kind: SOURCE.checkpoint, compactionId } }, [startSeq, summarySeq])
    const endSeq = log.add(EVENT.compactionEnd, { compactionId, turn: null })
    log.flush()
    this.markers.compactions.push({ compactionId, startSeq, summarySeq, checkpointSeq, endSeq, shadowedRange: { start, end } })
    Object.assign(this.needs, { header: SESSION.headerReason.series, runtime: true })
  }

  /** A process restart (resume appends session/end-seed); the upgrade restart writes the direct-reply cutover. */
  restart(cutover) {
    const { log } = this
    log.tick(CLOCK.turnGapMs)
    this.markers.restarts.push(log.add(EVENT.endSeed, {}))
    if (cutover) {
      const seq = log.events.length
      this.cutover = log.record(EVENT.cutover, { version: SESSION.cutoverVersion, sessionId: this.header.id, afterSeq: seq, lastLegacyTurn: this.turn })
      this.markers.cutover = seq
    }
    Object.assign(this.needs, { header: SESSION.headerReason.resume, runtime: true })
    log.flush()
  }
}

/** Byte totals of the stored log (one header line, one line per event) and of the parts the plan measured. */
function measure(header, events, batches) {
  const bytes = (value) => Buffer.byteLength(JSON.stringify(value))
  const totals = { rows: events.length + 1, events: events.length, frames: batches.length + 1, decodedBytes: bytes({ type: 'session', ...header }) + 1, streamBytes: 0, assistantTextBytes: 0, nestedReplyBytes: 0, mediaBytes: 0 }
  for (const event of events) {
    totals.decodedBytes += bytes(event) + 1
    const { data } = event
    if (event.type === EVENT.assistant) {
      totals.streamBytes += bytes(data.stream)
      for (const block of data.message.content) if (block.type === BLOCK.text) totals.assistantTextBytes += Buffer.byteLength(block.text)
    } else if (event.type === EVENT.dispatch && data.meta?.[TOOL.meta]) totals.nestedReplyBytes += Buffer.byteLength(data.meta[TOOL.meta])
    else if (event.type === EVENT.user) for (const block of data.content) if (block.type === BLOCK.image || block.type === BLOCK.file) totals.mediaBytes += bytes(block)
  }
  return totals
}

const INTEGER_SETTINGS = Object.freeze(['turns', 'compactEvery', 'restartEvery', 'openCards', 'probes', 'headerTools'])

/**
 * Generate one fixture. Same options, same bytes.
 * @param {{seed?: number, profile?: 'unit' | 'manager-28mb', cwd?: string, model?: {provider: string, model: string}} & Partial<typeof PROFILES.unit>} [options]
 *   `seed` (safe integer, default 1); `profile` (default 'unit'); `cwd` (absolute, the header's
 *   cwd); `model` (default fake-llm's FAKE); any profile setting overrides the profile's value.
 * @returns {{header, events, batches: number[], surface: number[], markers, stats}} `batches` are the
 *   event counts of each append (one DSH frame each, after the header's); `surface` the model-visible node
 *   seqs at the end. Treat the result as read-only.
 */
export function generate(options = {}) {
  const { seed = 1, profile = 'unit', cwd = SESSION.cwd, model = FAKE, ...overrides } = options
  const base = PROFILES[profile]
  if (base === undefined) throw new RangeError('unknown session-fixture profile: ' + profile)
  for (const key of Object.keys(overrides)) if (!Object.hasOwn(base, key)) throw new TypeError('unknown session-fixture option: ' + key)
  if (!Number.isSafeInteger(seed)) throw new TypeError('session-fixture seed must be a safe integer')
  if (typeof cwd !== 'string' || !cwd.startsWith('/')) throw new TypeError('session-fixture cwd must be an absolute path')
  const settings = { ...base, ...overrides, seed, cwd, model: { provider: model.provider, model: model.model } }
  for (const key of INTEGER_SETTINGS) if (!Number.isSafeInteger(settings[key]) || settings[key] < 0) throw new RangeError('session-fixture ' + key + ' must be a non-negative integer')
  if (settings.turns < 1 || settings.compactEvery < 1 || settings.restartEvery < 1 || settings.openCards > settings.turns || settings.probes > settings.turns) throw new RangeError('session-fixture needs turns >= 1, compactEvery and restartEvery >= 1, and openCards and probes <= turns')
  return new ManagerLog(settings).build()
}

/** DSH's own stored-V4 check, as a cold read runs it, then Session construction. Throws DSH's error. */
export async function assertStorable({ header, events }) {
  const { Session, KNOWN_SESSION_EVENT_TYPES } = await importRuntime('dsh-session')
  const { restoreReleasedV4Artifact, assertReleasedV4Relationships } = await importRuntime('dsh-session-format-v3-to-v4')
  const artifact = structuredClone({ header, inheritedEventCount: 0, events })
  restoreReleasedV4Artifact(artifact, KNOWN_SESSION_EVENT_TYPES)
  assertReleasedV4Relationships(artifact, KNOWN_SESSION_EVENT_TYPES)
  Session.create(header.id, events, header)
}

/**
 * Write a fixture through a DSH `sessionPersistence` (create, one append per batch, flush, close), so
 * the stored file is DSH's own encoding and frame layout. Attaching it to a workspace is the caller's.
 * @returns {Promise<{location: object}>} the persistence's location of the new log.
 */
export async function writeFixture(persistence, { header, events, batches }) {
  const handle = await persistence.create(header)
  try {
    let at = 0
    for (const size of batches) await handle.append(events.slice(at, (at += size)))
    await handle.flush()
  } finally {
    await handle.close()
  }
  return { location: (await persistence.stat(header.id)).location }
}