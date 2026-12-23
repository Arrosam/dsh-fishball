/**
 * The question deck's live Chromium page (owner-approved design v9): fishball-ui's real entry
 * (client.js) and its real asks chunks (client.asks.js and every client.asks-*.js it loads with
 * require.async) in LITE's child document (./lite-env.mjs, ./lite-harness.js), on DSH's page and theme
 * styles, fed `asks` frames on the page connection through the helpers' EventSource stand-in.
 *
 * Harness plumbing, not an oracle:
 * - React is ./deck-react.mjs (DOM kept across renders, so hover, focus, typing and transitions are a
 *   browser's); LITE's own React still runs the fishball-page client, whose slots are inert here;
 * - DSH's conversation column is modelled minimally: a [data-conversation-scroll] column holding the
 *   transcript, the `conversation.input.dock` seat and the composer seat. The composer seat shows a
 *   stand-in of DSH's own composer card (DSH's InputBar DOM, native composer change 2026-12-11): a
 *   [data-composer-card] holding the [data-composer-input] contenteditable editor (showing the draft; it takes no
 *   typing: a case edits the draft through the probe), the command-menu button (aria-haspopup="listbox",
 *   aria-expanded as the case sets it), DSH's candidate menu when a case opens it ([data-trigger-menu] holding a
 *   role=listbox, its aria-activedescendant naming the highlighted row) and the send button (carrying aria-busy;
 *   enabled unless a case disables it, so a blank click reaches it as DSH's Stop / Continue would); a case may lock
 *   the editor (aria-disabled="true"). DSH's own submit handlers are stand-ins too: a bubbling
 *   keydown listener on the editor (every Enter it sees is recorded and default-prevented) and a click listener
 *   on the send button, both recorded in `probe.dsh`; a case asserts whether DSH saw a gesture. `otherComposer`
 *   adds a second composer card OUTSIDE the conversation column (another conversation's), recorded in
 *   `probe.otherDsh`. The stand-in shows unless a `conversation.composer` chain entry is registered whose
 *   `select(owner)` matches the current session (recorded so a case can see that none is); dock entries render with
 *   `{sessionId, renderSlot, inputActions, useInput, t}` (DSH's SessionStandardProps input face), and
 *   `renderSlot(key, owner)` renders every entry of the child slot `key` with the owner props;
 * - the session input (DSH's InputState / InputActions) is a scripted model, one per conversation (DSH keeps a draft
 *   per conversation while another is shown; the composer and the dock show the shown session's, `showSession(id, dock)`
 *   switches, the dock seat empty when `dock` is false): `{draft, draftRev, phase, occurrences, attachmentIds, queue}`
 *   (attachmentIds: the ids a case attaches); every composer call of every conversation is logged in order
 *   (`probe.calls`: setDraft, insertText, addAttachments, removeAttachment and the service's release) and every draft
 *   a composer came to show (`probe.timeline`); the editor keeps Lexical's undo history (@lexical/history as DSH
 *   registers it): the user's edits (`probe.setDraft`, chips) and insertText PUSH an undo step and clear the redo
 *   stack, `setDraft` MERGES (replaces the current entry, both stacks kept), an accepted send of DSH's own clears it;
 *   with `mergeTyping: true` the user's typing also follows Lexical's merge rule (see makeInput's typing run): an edit of
 *   the same typing kind as the update before it, less than `lexical.mergeMs` after it on the editor's clock, MERGES into
 *   the current entry instead of pushing (`holdEditorClock` / `advanceEditorClock` make that clock a case's);
 *   with `history: true` Mod+Z / beforeinput historyUndo undo and Mod+Shift+Z / Ctrl+Y / beforeinput historyRedo redo
 *   when the event reaches the editor's own listener not default-prevented (the stand-in never prevents an undo keydown);
 *   `setDraft(text)` applies the text as a new revision and records every call (`probe.setDrafts`); a semantic document `{text, references, command?}`
 *   (DSH's DraftSnapshot) is recorded as given and applied as its text, its references as the chips and its command
 *   token as the claim (`claim`: `{name, token}` while a command chip leads the draft), a plain string clears both;
 *   `submit()` (DSH's own Send) only counts its calls; (occurrences: reference chips `{offset, length, …}` a case sets);
 *   `useInput(selector)` subscribes with useSyncExternalStore; `captureInsertion()` answers
 *   `{start, end, draftRev}` (the caret at the draft's end; a case may skew its draftRev so that only a
 *   write using the rendered draftRev passes the guard);
 *   `insertText(text, span)` applies only when span.draftRev is current, phase is 'plain' and
 *   0 ≤ start ≤ end ≤ draft length (DSH's revision guard; false otherwise), bumps draftRev, moves the reference
 *   chips after the replaced span with the text, and every call is recorded; a case edits the draft as the user would and scripts DSH's send phases
 *   (`sending`, then `plain` with the draft cleared on acceptance or kept on refusal);
 *   `noInput: true` mounts the dock without the input face (a host without it);
 * - a case may register a recording `fishball.waiting.row` occupant (`rowSlot`), as the Task Board does;
 * - the primitives are stand-ins drawn with the same React: Button (<button type=button>), Tag
 *   (<span data-tone>), Tooltip (its child), StateDot, icons (<svg aria-hidden>), MarkdownText (a <div> of
 *   the text it is given); any other primitive a chunk reads is a <span> wrapper and is logged;
 * - the locale service keeps the dictionaries a part registers and answers in LITE's active language;
 * - `fetch` of the answer route is answered by the case (`reply`: {status, json}; {hold: true} until `release()`;
 *   {network: true}: the fetch rejects, no answer at all), and every call is recorded with the URL as the page
 *   wrote it;
 * - core's question round (core/contracts/ask-card.d.ts, core/src/asks/questions.js) is simulated per manager
 *   session: a delivered frame that carries no `deckId` of its own gets the session's current round id and its
 *   `queuedCount` (the replies held in that round; none without a manager: deckId null). A plain acceptance
 *   (`{ok: true}` with no `queued`) is completed as core answers it, `{ok: true, queued: true, closed}`: the reply
 *   is held, and `closed` is true when it leaves no open question of the round's last frame unanswered. The
 *   deck-close route answers `{ok: true, closed}` (closed only with a reply held) and, when it closes, publishes the
 *   next round as core does (the last frame without the held questions); every other frame core would publish is the
 *   case's to deliver. A closed round is the only
 *   transition: the next frame carries the next round id and a zero count. `posts()` answers each body with its
 *   round and submission id checked and replaced by `DECK_LIVE.wire` (left as written when the check fails).
 * - the page's app root is DSH's `#root` (dsh-web-frontend's index.html): the conversation column and LITE's frame
 *   (sidebar, header, overlay) live in it; a case may portal a floating layer to document.body outside it, as DSH's
 *   composer menus are;
 * - DSH's conversation service (`ctx.get('conversation')`, dsh-client-ui-conversation) is a stand-in of its draft
 *   attachment part: `serializeDraftAttachments(ids)` answers `{attachments: [the parts a case set for those ids, in id
 *   order]}` (or rejects while a case says so, e.g. a file still uploading), or stays pending while a case holds it until
 *   `settleSerialize(ok)` resolves or rejects it, and `releaseDraftAttachment(id)`; every call
 *   is recorded; its composer blocks face `blocks.set(sessionId, block | undefined)` records every call (`noBlocks: true`:
 *   a DSH without it); `inputActions.removeAttachment(id)` drops the id from the input's attachmentIds and is recorded;
 *   `inputActions.addAttachments(ids)` (DSH's InputActions: append ordered ids, true when accepted) appends the ids not
 *   already attached and records every call's list;
 * - the composer card's children follow DSH 0.2.2's InputBar order: the overlay ([data-composer-overlay]), the accessory,
 *   the attachments slot (each attachment id an image preview <button aria-busy={uploading}> holding an <img>, its own
 *   click recorded in `probe.previews`, plus a remove button), the editor, and LAST the control row (the left tools with
 *   the command menu "+", then the trailing part: `slotBusy` adds a plugin's own aria-busy button there, and LAST the
 *   primary Send button with aria-busy): the send hook is the last button of the control row;
 * - `throwBlocks(n)` makes the next n composer blocks.set calls throw synchronously;
 * - `hideComposer` drops DSH's composer card from the composer seat (a host state without one) until shown again;
 * - `viewport` ({width, height}) overrides the tab's viewport (a tall column whose pile still takes a pointer).
 * Pointer input is DevTools Input (trusted); geometry is Chromium's own layout.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BROWSER, frontendStyles, themeSheets } from 'fishball-test-helpers/browser'
import { liteDictionaries, startLiteEnvironment } from './lite-env.mjs'
import { UI } from './ui-page.mjs'

export const DECK_LIVE = Object.freeze({
  routes: Object.freeze({ entry: '/ui-entry.js', events: '/fixture/events.mjs', css: '/fixture/dsh.css', react: '/fixture/deck-react.mjs' }),
  /** Every asks chunk fishball-ui ships (client.asks.js and its client.asks-<part>.js siblings). */
  asksChunk: /^client\.asks(?:-[\w-]+)?\.js$/,
  eventSource: fileURLToPath(import.meta.resolve('fishball-test-helpers/event-source')),
  react: path.join(import.meta.dirname, 'deck-react.mjs'),
  primitives: '@deepseek-ai/dsh-client-ui-primitives',
  manager: 'fbtest-deck-manager', other: 'fbtest-deck-other',
  slot: Object.freeze({ dock: 'conversation.input.dock', composer: 'conversation.composer', row: 'fishball.waiting.row' }),
  phase: Object.freeze({ plain: 'plain', claimed: 'claimed', sending: 'sending', submitting: 'submitting', adjudicating: 'adjudicating', inert: 'inert' }),
  stream: 'api/fishball/page/events', topic: 'asks', answerRoute: 'api/fishball/asks/answer', closeRoute: 'api/fishball/asks/deck-close',
  /** The simulated round ids (`<prefix><session>.<n>`, n from 1) and core's reply to a closing request. */
  round: Object.freeze({ prefix: 'fbtest-round-', separator: '.', first: 1 }),
  /**
   * What `posts()` puts in a body's place once checked: the round id the deck echoed (the round current when it posted)
   * and its submission id (a non-blank string). answerBody (deck-cards.mjs) expects these.
   */
  wire: Object.freeze({ round: '<the live round>', submission: '<a submission id>' }),
  ids: Object.freeze({ app: 'root', scroll: 'fbtest-conversation', dock: 'fbtest-dock-seat', composer: 'fbtest-composer-seat', transcript: 'fbtest-transcript', other: 'fbtest-other-conversation' }),
  /** DSH's composer DOM (InputBar.tsx): the hooks the stand-in carries and the deck reads. */
  composer: Object.freeze({
    card: '[data-composer-card]', input: '[data-composer-input]', menu: '[data-composer-card] button[aria-haspopup="listbox"]',
    // DSH's primary action (Send / Continue): the LAST button of the card's last element child (the control row), with
    // aria-busy. Image previews carry aria-busy too, but sit in the attachments area before the editor.
    send: '[data-composer-card] > :last-child button[aria-busy]:last-child',
    composing: 'data-composer-composing',
    /** An image preview of the attachments area (by attachment id) and its <img>. */
    preview: (id) => '[data-composer-card] [data-fbtest-preview="' + id + '"]',
  }),
  /**
   * DSH's editor history as shipped (dsh-client-ui-conversation 0.2.2-rc.5: registerHistory(editor, createEmptyHistoryState(),
   * HISTORY_MERGE_DELAY_MS = 1000), the window `mergeTyping` models: consecutive typing of one kind merges into one undo entry
   * while each update comes less than mergeMs after the previous one.
   */
  lexical: Object.freeze({ mergeMs: 1000 }),
  /** The column's default box (CSS px) and the tab's viewport. */
  width: 760, height: 720, viewport: Object.freeze({ width: 1200, height: 900 }),
  budgetMs: 3000, pollMs: 15,
  rowProbe: 'fbtest-row-probe',
  /** The id of the stand-in candidate menu's row. */
  candidate: 'fbtest-candidate-1',
  /** An image preview's picture (a 1×1 PNG). */
  previewImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
})

/** Runs in the child realm (stringified): keeps the seams for probe.load. */
function prepareDeck(seams, spec) {
  // The page's own slot occupants are not subjects here.
  seams.ctx.slots.register = () => () => {}
  window.deckProbe = { seams, spec, log: { errors: [], requires: [], primitives: [] }, posts: [], uploading: [], previews: [], slotClicks: [], blockThrows: 0, blocksThrown: 0, rowProps: {}, composers: [], inserts: [], captures: 0, submits: 0, setDrafts: [], dsh: [], otherDsh: [], menuOpen: false, composing: false, candidates: null, locked: false, sendDisabled: false }
}

/** Runs in the child realm: builds the conversation column and loads fishball-ui's entry. */
async function loadDeck() {
  const probe = window.deckProbe
  const { seams: { ctx, platform }, spec } = probe
  // LITE's loader holds one pending script at a time; the asks part loads its chunks concurrently, so
  // each registration is matched to its own script (document.currentScript) here.
  const pending = new Map()
  const liteLoader = window.__ModuleLoader__
  window.__ModuleLoader__ = { load(entry) {
    const src = document.currentScript?.getAttribute('src')
    const resolve = src && pending.get(src)
    if (resolve) { pending.delete(src); resolve(entry) } else liteLoader.load(entry)
  } }
  const loadModule = (src) => new Promise((resolve, reject) => {
    pending.set(src, resolve)
    const script = document.createElement('script')
    script.src = src
    script.onload = () => { if (pending.get(src) === resolve) { pending.delete(src); reject(new Error('no module registered by ' + src)) } }
    script.onerror = () => reject(new Error('script failed ' + src))
    document.head.appendChild(script)
  })
  const error = (e) => { probe.log.errors.push(String(e?.stack ?? e)) }
  window.addEventListener('error', (e) => error(e.error ?? e.message))
  window.addEventListener('unhandledrejection', (e) => error(e.reason))
  for (const level of ['warn', 'error']) { const base = console[level].bind(console); console[level] = (...args) => { probe.log.errors.push(level + ': ' + args.map((a) => String(a?.stack ?? a)).join(' ')); base(...args) } }
  const { createReact } = await import(spec.routes.react)
  const R = createReact({ onError: error })
  const h = R.React.createElement
  probe.React = R

  // --- DSH's page styles, the column -----------------------------------------------------------
  const style = document.createElement('style')
  style.textContent = await (await fetch(spec.routes.css)).text()
  document.head.prepend(style)
  probe.dshSheets = document.styleSheets.length
  const column = document.createElement('div')
  column.id = spec.ids.scroll
  column.setAttribute('data-conversation-scroll', '')
  column.style.cssText = 'position:relative;box-sizing:border-box;margin:0;padding:0;overflow:auto;display:flex;flex-direction:column;width:' + spec.width + 'px;height:' + spec.height + 'px'
  const transcript = document.createElement('div')
  transcript.id = spec.ids.transcript
  transcript.style.cssText = 'flex:1 0 auto'
  transcript.textContent = 'fbtest transcript'
  const dockSeat = document.createElement('div')
  dockSeat.id = spec.ids.dock
  const composerSeat = document.createElement('div')
  composerSeat.id = spec.ids.composer
  column.append(transcript, dockSeat, composerSeat)
  document.body.style.margin = '0'
  // DSH's app root (#root): the column first, then LITE's frame (its sidebar and header) below it.
  const app = document.createElement('div')
  app.id = spec.ids.app
  app.append(column, ...[...document.body.children].filter((el) => el.tagName !== 'SCRIPT'))
  document.body.prepend(app)

  // --- locale --------------------------------------------------------------------------------------
  const dicts = new Map()
  const lang = () => ctx.locale.getSnapshot().active
  const tableOf = (ns) => { const d = dicts.get(ns) ?? {}; const l = lang(); return d[l] ?? d[Object.keys(d).find((k) => k.startsWith(l)) ?? ''] ?? d.en ?? {} }
  const lookup = (dict, key) => (dict && Object.hasOwn(dict, key) ? dict[key] : key.split('.').reduce((v, part) => (v && typeof v === 'object' ? v[part] : undefined), dict))
  const word = (ns, key, params) => {
    let template = lookup(tableOf(ns), key)
    if (typeof template !== 'string') template = lookup(dicts.get(ns)?.en, key)
    if (typeof template !== 'string') return key
    return params ? template.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m)) : template
  }
  const locale = {
    subscribe: (fn) => ctx.locale.subscribe(fn), getLocale: () => ctx.locale.getLocale(), getSnapshot: () => ctx.locale.getSnapshot(),
    register(ns, table) { dicts.set(ns, table); return () => dicts.delete(ns) }, bind: (ns) => (key, params) => word(ns, key, params),
    resolveText: (text) => (typeof text === 'string' ? text : text?.[lang()] ?? text?.en ?? ''),
  }
  probe.setLang = (id) => { ctx.locale.setLocale(id); rerender() }

  // --- primitives -----------------------------------------------------------------------------------
  const Button = ({ variant: _v, size: _s, tone: _t, icon: _i, loading: _l, ...props }) => h('button', { type: 'button', ...props })
  const Tag = ({ tone, className, children, ...rest }) => h('span', { 'data-tone': tone, className, ...rest }, children)
  const Tooltip = ({ children }) => (Array.isArray(children) ? children[0] : children) ?? null
  const StateDot = ({ state }) => h('span', { 'data-state': state, 'aria-hidden': 'true' })
  const Icon = () => h('svg', { 'aria-hidden': 'true', width: 16, height: 16 })
  // DSH's MarkdownText reads its required labels as its renderer does: a fenced code block reads labels.code and a
  // footnote labels.footnotes, so a call without them throws here as it does in DSH (ui-primitives renderCode).
  const MarkdownText = ({ text, className, labels }) => {
    const source = String(text ?? '')
    const fence = /^```/m.test(source) ? labels.code.toolbarLabels.codeLabel : null
    const footnotes = /\[\^[^\]]+\]/.test(source) ? labels.footnotes : null
    return h('div', { 'data-fbtest-markdown': '', 'data-fbtest-code-label': fence ?? undefined, 'data-fbtest-footnotes-label': footnotes ?? undefined, className }, source)
  }
  const known = { Button, Tag, Tooltip, StateDot, MarkdownText }
  const wrappers = new Map()
  const primitives = new Proxy(known, { get(target, key) {
    if (key in target) return target[key]
    if (typeof key !== 'string' || key === 'then' || key === '__esModule' || key === 'default') return undefined
    if (/^(Icon|FishLogo)/.test(key) || /Icon$/.test(key)) return Icon
    if (!/^[A-Z]/.test(key)) { probe.log.primitives.push(key); return undefined }
    probe.log.primitives.push(key)
    if (!wrappers.has(key)) wrappers.set(key, ({ children }) => h('span', { 'data-fbtest-primitive': key }, children))
    return wrappers.get(key)
  } })

  // --- slots -----------------------------------------------------------------------------------------
  const entries = new Map()
  const listOf = (name) => entries.get(name) ?? []
  probe.session = spec.session
  const tOf = (options) => (options.locale === undefined ? {} : { t: locale.bind(options.locale) })
  const injectedOf = (options, sessionId) => (typeof options.inject === 'function' ? options.inject(sessionId) ?? {} : {})
  const renderSlot = (key, owner = {}) => listOf(key).map(({ options, Component }) => h(Component, { key: options.id, ...tOf(options), ...owner }))
  // --- the session inputs (DSH's InputState and InputActions, one per conversation) -----------------------------
  // DSH keeps one draft per conversation, also while another conversation is shown: each session id has its own
  // input (draft, attachment ids, phase, undo history) and its own stable action face; the composer stand-in and the
  // dock show the current session's.
  let occurrenceIds = 0
  /** DSH's claim of a leading command chip: its name (the token without the slash and separator) and its token. */
  const claimOf = (token) => (token ? { name: String(token).trim().replace(/^\//, ''), token: String(token) } : undefined)
  /** A semantic document's references as editor chips (each gets a fresh occurrenceId). */
  const chipsOf = (references) => (references ?? []).map((r) => ({ occurrenceId: (occurrenceIds += 1), ...r }))
  probe.captureSkew = 0
  /** Every composer call in order, whichever session's: {session, op: setDraft | insertText | addAttachments | removeAttachment | release, arg} (release is the conversation service's: session null). */
  probe.calls = []
  /** Every draft text a conversation's composer came to show, in order: {session, draft}. */
  probe.timeline = []
  const logCall = (session, op, arg) => { probe.calls.push({ session, op, arg: arg === undefined ? null : JSON.parse(JSON.stringify(arg)) }) }
  /**
   * Lexical's history (@lexical/history, as DSH's editor runtime registers it): a content update either PUSHES the
   * current entry onto the undo stack and clears the redo stack (typing, an inserted text), MERGES into the current
   * entry (replaces it; both stacks kept: setDraft is tagged HISTORY_MERGE) or, after a committed send, clears both.
   */
  const HISTORY = Object.freeze({ push: 'push', merge: 'merge', clear: 'clear' })
  /**
   * Lexical's change types as its merge rule reads them (@lexical/history getChangeType): inserting or deleting characters
   * at a collapsed caret (typing), or anything else (a whole-draft rewrite that rebuilds the root, an inserted text, a chip).
   */
  const CHANGE = Object.freeze({ other: 'other', insert: 'insert', delete: 'delete' })
  /**
   * A user's edit (probe.setDraft) is one typing burst from `from` to `to`: [the type it may merge as, the type it leaves
   * for the next update]. Appending is an insert run, cutting the tail a delete run; any other change replaces a selection
   * (Lexical pushes it) and its last keystrokes insert. Lexical's own first-character entry of such a burst is folded into
   * the push: the burst is one probe step.
   */
  const typingOf = (from, to) => {
    if (to.length > from.length && to.startsWith(from)) return [CHANGE.insert, CHANGE.insert]
    if (to.length < from.length && from.startsWith(to)) return [CHANGE.delete, CHANGE.delete]
    return [CHANGE.other, to === from ? CHANGE.other : CHANGE.insert]
  }
  /** The editor's clock (Lexical's `now`): real time unless a case holds it, then moved only by advanceEditorClock. */
  probe.clock = { held: null }
  const editorNow = () => probe.clock.held ?? Date.now()
  probe.holdClock = () => { probe.clock.held = Date.now() }
  probe.advanceClock = (ms) => { if (probe.clock.held === null) throw new Error('fbtest: hold the editor clock first'); probe.clock.held += ms }
  /** One history entry: the editor content the stand-in shows. */
  const contentOf = (s) => ({ draft: s.draft, occurrences: s.occurrences, claim: s.claim })
  function makeInput(session) {
    const state = { draft: '', draftRev: 0, phase: spec.phase.plain, claim: undefined, occurrences: [], attachmentIds: [], queue: [] }
    const history = { undo: [], current: contentOf(state), redo: [] }
    /**
     * The typing run Lexical's merge getter keeps per editor: the change type and time of the last update. Every update
     * records its own (also a merged one, the deck's history-merge setDraft as OTHER and an undo / redo, Lexical's
     * 'historic', as OTHER), so only typing that directly continues typing of the same kind can merge.
     */
    const run = { type: CHANGE.other, at: -Infinity }
    const listeners = new Set()
    let snapshot = Object.freeze({ ...state })
    let shown = state.draft
    const publish = () => {
      snapshot = Object.freeze({ ...state })
      if (state.draft !== shown) { shown = state.draft; probe.timeline.push({ session, draft: shown }) }
      for (const fn of [...listeners]) fn()
      composerRoot?.rerender()
    }
    /**
     * A content update (a new revision, as DSH's draftRev moves only with content), entered in the history by `kind`;
     * `change` / `leaves`: its typing type (typingOf). With mergeTyping a push MERGES instead (Lexical's rule, its strict
     * `now < previous + delay`) when its type is typing, equals the run's and comes inside the window; a merge keeps both stacks.
     */
    const edit = (apply, kind, change = CHANGE.other, leaves = change) => {
      const before = history.current
      apply()
      state.draftRev += 1
      const at = editorNow()
      const merges = spec.mergeTyping && kind === HISTORY.push && change !== CHANGE.other && change === run.type && at < run.at + spec.lexical.mergeMs
      const entered = merges ? HISTORY.merge : kind
      if (entered === HISTORY.push) { history.undo.push(before); history.redo = [] }
      if (entered === HISTORY.clear) { history.undo = []; history.redo = [] }
      Object.assign(run, { type: leaves, at })
      history.current = contentOf(state)
      publish()
    }
    /** Lexical's UNDO_COMMAND (from 'undo' to 'redo') or REDO_COMMAND: the popped entry becomes the content (a new revision). */
    const step = (from, to) => {
      if (!history[from].length) return false
      history[to].push(history.current)
      const entry = history[from].pop()
      Object.assign(state, entry)
      state.draftRev += 1
      Object.assign(run, { type: CHANGE.other, at: editorNow() })
      history.current = entry
      publish()
      return true
    }
    const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
    const actions = Object.freeze({
      captureInsertion() { probe.captures += 1; return { start: state.draft.length, end: state.draft.length, draftRev: state.draftRev + probe.captureSkew } },
      insertText(text, span) {
        const ok = typeof text === 'string' && !!span && span.draftRev === state.draftRev && state.phase === spec.phase.plain
          && Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.start <= span.end && span.end <= state.draft.length
        probe.inserts.push({ text, span: span ? { start: span.start, end: span.end, draftRev: span.draftRev } : null, draftBefore: state.draft, rev: state.draftRev, phase: state.phase, ok })
        logCall(session, 'insertText', { text, ok })
        if (!ok) return false
        // DSH inserts an asynchronous text as one independent undo step.
        edit(() => {
          state.draft = state.draft.slice(0, span.start) + text + state.draft.slice(span.end)
          // Like DSH's reference chips, a chip after the replaced span moves with the text after it.
          const delta = text.length - (span.end - span.start)
          state.occurrences = state.occurrences.map((o) => (o.offset >= span.end ? { ...o, offset: o.offset + delta } : o))
        }, HISTORY.push)
        return true
      },
      insertQuote() { probe.log.errors.push('fbtest: insertQuote called'); return false },
      setDraft(doc) {
        const structured = !!doc && typeof doc === 'object'
        const given = structured ? JSON.parse(JSON.stringify(doc)) : doc
        probe.setDrafts.push(given)
        logCall(session, 'setDraft', given)
        edit(() => {
          state.draft = structured ? String(doc.text) : String(doc)
          state.occurrences = structured ? chipsOf(doc.references) : []
          state.claim = structured ? claimOf(doc.command?.token) : undefined
        }, HISTORY.merge)
      },
      persistDraft() {}, pruneAttachments() {},
      addAttachments(ids) { probe.attach.added.push([...ids]); logCall(session, 'addAttachments', [...ids]); state.attachmentIds = [...state.attachmentIds, ...ids.filter((id) => !state.attachmentIds.includes(id))]; publish(); return true },
      removeAttachment(id) { probe.attach.removed.push(id); logCall(session, 'removeAttachment', id); state.attachmentIds = state.attachmentIds.filter((x) => x !== id); publish() },
      // DSH's own Send: the deck must never call it (P3); every call is recorded.
      submit() { probe.submits += 1 },
    })
    return { session, state, history, actions, publish, edit, undo: () => step('undo', 'redo'), redo: () => step('redo', 'undo'), useInput: (selector) => R.React.useSyncExternalStore(subscribe, () => selector(snapshot)) }
  }
  const inputs = new Map()
  /** The input of conversation `session` (the shown one by default). */
  const inputOf = (session = probe.session) => { if (!inputs.has(session)) inputs.set(session, makeInput(session)); return inputs.get(session) }
  /** The shown conversation's input state. */
  const shownState = () => inputOf().state
  probe.input = (session) => ({ ...inputOf(session).state })
  /** The undo history's drafts: {undo: [oldest … newest], current, redo: [… next redo last]}. */
  probe.history = (session) => { const h = inputOf(session).history; return { undo: h.undo.map((e) => e.draft), current: h.current.draft, redo: h.redo.map((e) => e.draft) } }
  /** The user types in DSH's composer: the whole draft becomes `text` (a new revision, an undo step; with mergeTyping one typing burst). */
  probe.setDraft = (text, session) => {
    const i = inputOf(session)
    const next = String(text)
    i.edit(() => { i.state.draft = next }, HISTORY.push, ...typingOf(i.state.draft, next))
  }
  probe.setPhase = (phase, session) => { const i = inputOf(session); i.state.phase = phase; i.publish() }
  /** A command chip leading the draft (its token, e.g. '/goal '), or none (null); a new revision. */
  probe.setClaim = (token) => { const i = inputOf(); i.edit(() => { i.state.claim = claimOf(token) }, HISTORY.push) }
  /** Reference chips in the draft (a new revision). */
  probe.setOccurrences = (list) => { const i = inputOf(); i.edit(() => { i.state.occurrences = list }, HISTORY.push) }
  /** DSH ends a send: back to plain, the draft cleared and its undo history cut when accepted, kept when refused. */
  probe.endSend = (accepted) => {
    const i = inputOf()
    i.state.phase = spec.phase.plain
    if (!accepted) { i.publish(); return }
    i.state.attachmentIds = []
    i.edit(() => { i.state.draft = '' }, HISTORY.clear)
  }
  // DSH's conversation service, its draft attachment part (stand-in): the parts a case set per id; 'reject' rejects;
  // 'hold' keeps each serialization pending until settle(ok).
  probe.attach = { parts: {}, reject: false, hold: false, settle: null, serialized: [], released: [], removed: [], added: [] }
  ctx.conversation = Object.freeze({
    serializeDraftAttachments(ids) {
      probe.attach.serialized.push([...ids])
      const answer = () => ({ attachments: ids.map((id) => probe.attach.parts[id]) })
      if (probe.attach.hold) return new Promise((resolve, reject) => { probe.attach.settle = (ok) => { probe.attach.settle = null; if (ok) resolve(answer()); else reject(new Error('fbtest: an attachment failed to serialize')) } })
      if (probe.attach.reject) return Promise.reject(new Error('fbtest: an attachment is still uploading'))
      return Promise.resolve(answer())
    },
    releaseDraftAttachment(id) { probe.attach.released.push(id); logCall(null, 'release', id) },
    // DSH's composer blocks (ComposerBlocks.set): every call recorded; `cleared` when the block is undefined.
    ...(spec.noBlocks ? {} : { blocks: Object.freeze({ set(sessionId, block) {
      // `throwBlocks(n)`: the next n calls throw synchronously (counted in blocksThrown, not recorded in blocks).
      if (probe.blockThrows > 0) { probe.blockThrows -= 1; probe.blocksThrown += 1; throw new Error('fbtest: blocks.set threw') }
      probe.blocks.push({ sessionId, cleared: block === undefined, reason: block?.reason ?? null })
    } }) }),
  })
  probe.blocks = []
  /** The user attaches files in DSH's composer (of `session`, the shown one by default): its ordered attachment ids. */
  probe.setAttachments = (ids, session) => { const i = inputOf(session); i.state.attachmentIds = [...ids]; i.publish() }
  /** DSH's command menu open or closed (the menu button's aria-expanded). */
  probe.setMenu = (open) => { probe.menuOpen = !!open; inputOf().publish() }
  /** DSH's editor marks an IME composition (data-composer-composing). */
  probe.setComposing = (on) => { probe.composing = !!on; inputOf().publish() }
  /** DSH's candidate menu: null (none), or {highlighted}: whether a row is highlighted (aria-activedescendant). */
  probe.setCandidates = (menu) => { probe.candidates = menu; inputOf().publish() }
  /** DSH's composer locked: its editor carries aria-disabled="true". */
  probe.setLocked = (on) => { probe.locked = !!on; inputOf().publish() }
  /** DSH's send button disabled. */
  probe.setSendDisabled = (on) => { probe.sendDisabled = !!on; inputOf().publish() }
  /** The undo / redo gestures Lexical's root listeners act on (LexicalEvents' isUndo / isRedo; Ctrl+Y on every platform here). */
  const APPLE = /Mac|iP(hone|ad|od)/.test(navigator.platform)
  const historyKeyOf = (e) => {
    const key = String(e.key ?? '').toLowerCase()
    if (e.altKey) return null
    if ((APPLE ? e.metaKey : e.ctrlKey) && key === 'z') return e.shiftKey ? 'redo' : 'undo'
    if (e.ctrlKey && !e.shiftKey && key === 'y') return 'redo'
    return null
  }
  const HISTORY_INPUT = Object.freeze({ historyUndo: 'undo', historyRedo: 'redo' })
  /**
   * The editor's own (target) listener applies an undo / redo only when it reaches it and nobody cancelled it; only with
   * `history: true` (a case that observes the history's outcome; the others observe whether a gesture was stopped).
   */
  const applyHistory = (op, e) => { if (spec.history && op && !e.defaultPrevented) inputOf()[op]() }
  const inputFace = () => (spec.noInput ? {} : { inputActions: inputOf().actions, useInput: inputOf().useInput })

  const renderDock = () => {
    if (!probe.dockShown()) return null
    const out = listOf(spec.slot.dock).map(({ options, Component }) => h(Component, { key: options.id, ...tOf(options), ...injectedOf(options, probe.session), sessionId: probe.session, renderSlot, ...inputFace() }))
    return out.length ? out : null
  }
  const renderComposer = () => {
    const owner = { sessionId: probe.session, session: undefined, pendingInteraction: undefined }
    for (const { options, Component } of listOf(spec.slot.composer)) {
      const matched = typeof options.select === 'function' ? options.select(owner) : owner
      if (matched) return h(Component, { key: options.id, ...tOf(options), ...owner, matched, renderSlot })
    }
    return probe.composerHidden ? null : composerCard(probe.dsh, true)
  }
  /** What a recorded gesture carries (enough to tell which gesture DSH saw). */
  const gestureOf = (kind, e) => ({ kind, key: e.key ?? null, shift: !!e.shiftKey, ctrl: !!e.ctrlKey, meta: !!e.metaKey, alt: !!e.altKey, repeat: !!e.repeat, defaultPrevented: e.defaultPrevented, draft: shownState().draft })
  /**
   * DSH's composer card stand-in (InputBar.tsx's DOM): the editor and its two buttons, DSH's own handlers recording
   * into `record`. `own`: this conversation's composer (the editor shows the session draft); otherwise another one.
   */
  const composerCard = (record, own) => h('div', { 'data-composer-card': '', 'data-fbtest-default-composer': own ? '' : undefined, tabIndex: -1, style: { border: '1px solid #888', padding: '4px' } },
    // DSH's InputBar children in order: the overlay, the accessory, the attachments slot, the editor, the control row (last).
    h('div', { 'data-composer-overlay': '' }),
    h('div', null),
    // ComposerAttachments: each image preview a <button aria-busy={uploading} onClick=openPreview> holding an <img>, and
    // its remove button (aria-label); a click on a preview is recorded in probe.previews.
    own && shownState().attachmentIds.length ? h('div', null, ...shownState().attachmentIds.map((id) => h('span', { key: id },
      h('button', { type: 'button', title: id, 'data-fbtest-preview': id, 'aria-busy': String(probe.uploading.includes(id)), onClick: () => probe.previews.push(id) },
        h('img', { alt: id, width: 24, height: 24, src: spec.previewImage })),
      h('button', { type: 'button', 'aria-label': 'fbtest remove ' + id }, '×')))) : null,
    h('div', {
      'data-composer-input': '', contentEditable: 'true', role: 'textbox', 'aria-multiline': 'true', tabIndex: 0,
      'data-composer-composing': own && probe.composing ? '' : undefined, 'aria-disabled': own && probe.locked ? 'true' : undefined, style: { minHeight: '24px', whiteSpace: 'pre-wrap' },
      // DSH's editor takes no typing here (a case edits the draft through the probe); its history gestures are Lexical's.
      // The stand-in never default-prevents an undo keydown itself, so a case still sees whether the deck did.
      onBeforeInput: (e) => { if (own) applyHistory(HISTORY_INPUT[e.inputType], e); e.preventDefault() },
      onKeyDown: (e) => { if (e.key === 'Enter') { record.push(gestureOf('key', e)); e.preventDefault(); return } if (own) applyHistory(historyKeyOf(e), e) },
    }, own ? shownState().draft : ''),
    // DSH's candidate menu (input-trigger's MenuView): a listbox inside [data-trigger-menu]; a highlighted row is its aria-activedescendant.
    own && probe.candidates ? h('div', { 'data-trigger-menu': '' }, h('div', { role: 'listbox', 'aria-activedescendant': probe.candidates.highlighted ? spec.candidate : undefined },
      h('div', { id: spec.candidate, role: 'option' }, 'fbtest candidate'))) : null,
    // The control row (the card's last child): the left tools (the "+" command menu), then the trailing part: plugin slot
    // content (`slotBusy`: a plugin's own aria-busy button, recorded in probe.slotClicks) and LAST the primary action.
    h('div', null,
      h('div', null, h('button', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': String(own && probe.menuOpen), 'aria-label': 'fbtest commands', onClick: (e) => record.push(gestureOf('menu', e)) }, '+')),
      h('div', null,
        spec.slotBusy ? h('button', { type: 'button', 'data-fbtest-slot-busy': '', 'aria-busy': 'false', onClick: () => probe.slotClicks.push(own) }, 'fbtest slot') : null,
        h('button', { type: 'button', 'aria-label': 'fbtest send', 'aria-busy': String(shownState().phase === spec.phase.sending), 'data-sending': shownState().phase === spec.phase.sending ? '' : undefined, disabled: own && probe.sendDisabled, onClick: (e) => record.push(gestureOf('click', e)) }, '↑'))))
  probe.dockShown = () => !probe.dockHidden
  // Which card is in front and since when (performance.now()): noted in the very task that drew it.
  probe.front = { key: null, at: 0 }
  const noteFront = () => {
    const key = document.querySelector('[data-fishball-deck-front]')?.getAttribute('data-fishball-deck-card') ?? null
    if (key !== probe.front.key) probe.front = { key, at: performance.now() }
  }
  new MutationObserver(noteFront).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-fishball-deck-front', 'data-fishball-deck-card'] })
  let composerRoot = null
  const dockRoot = R.createRootOf(dockSeat, renderDock)
  composerRoot = R.createRootOf(composerSeat, renderComposer)
  if (spec.otherComposer) {
    const other = document.createElement('div')
    other.id = spec.ids.other
    other.style.cssText = 'width:' + spec.width + 'px'
    app.append(other)
    R.createRootOf(other, () => composerCard(probe.otherDsh, false))
  }
  const rerender = () => { dockRoot.rerender(); composerRoot.rerender() }
  probe.switchSession = (id) => { probe.session = id; rerender() }
  /** DSH shows conversation `id`; `dock` false: the dock seat holds no dock entry (the manager's dock unmounted). */
  probe.showSession = (id, dock = true) => { probe.session = id; probe.dockHidden = !dock; rerender() }
  /** DSH's composer card gone from (or back in) the composer seat. */
  probe.hideComposer = (on) => { probe.composerHidden = !!on; rerender() }
  const slots = {
    register(options, Component) {
      const record = { options, Component }
      entries.set(options.name, [...listOf(options.name), record])
      if (options.name === spec.slot.composer) probe.composers.push({ id: options.id, children: options.children ?? null })
      rerender()
      return () => { entries.set(options.name, listOf(options.name).filter((r) => r !== record)); rerender() }
    },
    inject(_name, fn) { const out = fn(); return () => { if (typeof out === 'function') out() } },
    entries: (name) => listOf(name),
  }
  probe.composerEntries = () => listOf(spec.slot.composer).map(({ options }) => ({ id: options.id, children: options.children ?? null, other: options.select?.({ sessionId: spec.other }) ?? null, mine: options.select?.({ sessionId: spec.manager }) ?? null }))
  probe.dockEntries = () => listOf(spec.slot.dock).map(({ options }) => ({ id: options.id, order: options.order ?? null, children: options.children ?? null }))
  probe.slotNames = () => [...entries.keys()].filter((name) => listOf(name).length > 0)
  if (spec.rowSlot) {
    const RowProbe = ({ row, stale, expanded, refresh }) => {
      probe.rowProps[row?.id] = { id: row?.id, title: row?.title, stale, expanded, refresh: typeof refresh }
      return h('div', { 'data-fbtest-row': row?.id ?? '' }, h('span', null, row?.title ?? ''), h('button', { type: 'button', 'data-fbtest-row-decide': '' }, 'fbtest decide'))
    }
    slots.register({ name: spec.slot.row, id: spec.rowProbe }, RowProbe)
  }

  // --- core's question round (simulated; see the header) ---------------------------------------------
  const rounds = new Map()
  const roundOf = (session) => { if (!rounds.has(session)) rounds.set(session, { n: spec.round.first, held: [], live: null }); return rounds.get(session) }
  const roundIdOf = (session) => spec.round.prefix + session + spec.round.separator + roundOf(session).n
  const questionKey = (cardId, questionId) => JSON.stringify([cardId, questionId])
  /** The open questions of a frame core would wait on: its manager's open question cards (contributed rows are no questions). */
  const openKeys = (frame) => (Array.isArray(frame?.cards) ? frame.cards : [])
    .filter((card) => card?.sessionId === frame.managerSessionId && (card.state ?? 'open') === 'open' && Array.isArray(card.questions))
    .flatMap((card) => card.questions.map((q) => questionKey(card.cardId, q?.id)))
  /** Core's round fields on a frame that has none of its own (a case's explicit deckId, even null, is kept). */
  probe.stamp = (frame) => {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame) || Object.hasOwn(frame, 'deckId')) return frame
    const session = frame.managerSessionId
    if (session == null) return { ...frame, deckId: null, queuedCount: 0 }
    const round = roundOf(session)
    const stamped = { ...frame, deckId: roundIdOf(session), queuedCount: round.held.length }
    round.live = stamped
    return stamped
  }
  /** `frame` as core lists it once `held` replies are queued (pendingOf): those questions gone, a card with none left gone; no round fields. */
  const withoutHeld = (frame, held) => {
    const { deckId: _deck, queuedCount: _count, ...rest } = frame
    const cards = (frame.cards ?? []).map((card) => ({ ...card, questions: (card.questions ?? []).filter((q) => !held.includes(questionKey(card.cardId, q?.id))) })).filter((card) => card.questions.length > 0)
    return { ...rest, cards }
  }
  /** The round ends (core's rememberClose): its held replies leave with it, the next frame names the next round. */
  const closeRound = (session) => { const round = roundOf(session); round.n += 1; round.held = []; round.live = null }
  /** Core's answer to an accepted send: the replies held, and `closed` when the round has nothing open left. */
  const acceptAnswer = (body) => {
    const session = body?.sessionId
    const round = roundOf(session)
    for (const card of body?.cards ?? []) for (const answer of card?.answers ?? []) round.held.push(questionKey(card.cardId, answer?.id))
    const closed = openKeys(round.live).every((key) => round.held.includes(key))
    if (closed) closeRound(session)
    return { queued: true, closed }
  }
  probe.closes = []

  // --- the answer and deck-close routes -------------------------------------------------------------
  probe.reply = { status: 200, json: { ok: true } }
  const pageFetch = window.fetch
  const bodyOf = (init) => { try { return JSON.parse(String(init.body)) } catch { return String(init.body) } }
  const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), document.baseURI)
    if (url.pathname.endsWith('/' + spec.answerRoute)) {
      const body = bodyOf(init)
      // The round current when the deck posted: the one its deckId must echo (checked by posts()).
      probe.posts.push({ written: String(input), method: String(init.method ?? 'GET').toUpperCase(), body, round: typeof body?.sessionId === 'string' ? roundIdOf(body.sessionId) : null })
      const reply = probe.reply
      // A case's plain acceptance is completed as core answers it, when core answers (a held reply on release()).
      const settled = () => (reply.status === 200 && reply.json?.ok === true && !Object.hasOwn(reply.json, 'queued') ? { ...reply.json, ...acceptAnswer(body) } : reply.json)
      // {network: true}: no answer at all (the fetch rejects), at once or on release() when held.
      const respond = () => (reply.network ? Promise.reject(new TypeError('fbtest: no answer (network)')) : json(reply.status, settled()))
      if (reply.hold) return new Promise((resolve) => { probe.release = () => resolve(respond()) })
      return respond()
    }
    if (url.pathname.endsWith('/' + spec.closeRoute)) {
      const body = bodyOf(init)
      probe.closes.push(body)
      const session = body?.sessionId
      // Core's closeDeck: only the current round with a reply held closes (an empty dismissal answers closed: false).
      const round = typeof session === 'string' ? roundOf(session) : null
      const closed = round !== null && body.deckId === roundIdOf(session) && round.held.length > 0
      if (closed) {
        // Core publishes the next round at once (commitRound): the last frame without the held questions.
        const next = round.live && withoutHeld(round.live, round.held)
        closeRound(session)
        if (next) setTimeout(() => probe.deliver(next), 0)
      }
      return json(200, { ok: true, closed })
    }
    return pageFetch(input, init)
  }

  // --- the page connection and fishball-ui's entry ---------------------------------------------------
  const { eventSourceClass } = await import(spec.routes.events)
  const sources = eventSourceClass()
  window.EventSource = sources.EventSource
  probe.deliver = (frame) => { const stamped = probe.stamp(frame); for (const s of sources.live(spec.stream)) s.deliver({ topic: spec.topic, frame: stamped }) }
  probe.deliverRaw = (text) => { for (const s of sources.live(spec.stream)) s.deliverRaw('{"topic":' + JSON.stringify(spec.topic) + ',"frame":' + text + '}') }
  probe.fail = (closed) => { for (const s of sources.live(spec.stream)) s.fail({ closed }) }
  // Open streams: neither closed by the page nor left CLOSED by a terminal error.
  probe.streams = () => sources.live(spec.stream).filter((s) => !s.closed && s.readyState !== 2).length
  // Each plugin gets its own scope whose effects and slot registrations are released with it, as a Cordis
  // fiber's are; `probe.disposePlugin(name)` disposes one (and the plugins it started).
  const logger = { warn: (...args) => error('logger.warn: ' + args.map((a) => String(a?.stack ?? a)).join(' ')), error: (...args) => error('logger.error: ' + args.map((a) => String(a?.stack ?? a)).join(' ')), info() {}, debug() {} }
  probe.plugins = []
  const release = (out) => { try { if (typeof out === 'function') out(); else out?.dispose?.() } catch (e) { error(e) } }
  const makeScope = (owner) => {
    const disposers = []
    const scope = { ...ctx, locale, logger,
      effect(fn) { const out = fn(); disposers.push(out); return out },
      provide(name, value) { if (value !== undefined) scope[name] = value },
      set(name, value) { scope[name] = value; return () => { delete scope[name] } },
      get(name) { return scope[name] },
      slots: { ...slots, register(options, Component) { const off = slots.register(options, Component); disposers.push(off); return off } },
      plugin(plugin) {
        const child = makeScope(plugin?.name ?? null)
        disposers.push(() => child.dispose())
        const fork = { name: plugin?.name ?? null, dispose: () => child.dispose() }
        probe.plugins.push(fork)
        const out = (typeof plugin === 'function' ? plugin : plugin.apply)(child.scope)
        if (out && typeof out.then === 'function') out.catch(error)
        return fork
      },
    }
    return { scope, dispose() { for (const out of disposers.splice(0).reverse()) release(out) } }
  }
  const top = makeScope(null)
  const scope = top.scope
  probe.pluginNames = () => probe.plugins.map((p) => p.name)
  probe.disposePlugin = (pattern) => { const re = new RegExp(pattern); const hit = probe.plugins.filter((p) => re.test(String(p.name))); for (const p of hit) p.dispose(); return hit.map((p) => p.name) }
  probe.unmountDock = () => { probe.dockHidden = true; rerender() }
  probe.mountDock = () => { probe.dockHidden = false; rerender() }
  const inert = (file) => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => ({ name: file, apply() {} })) })
  const require = Object.assign((name) => {
    if (name === 'react') return R.React
    if (name === 'react-dom' || name === 'react-dom/client') return R.ReactDOM
    if (name === 'react/jsx-runtime' || name === 'react/jsx-dev-runtime') return R.jsxRuntime
    if (name === spec.primitives) return primitives
    probe.log.requires.push(name)
    return platform(name)
  }, {
    asset: (s) => s,
    async: async (ref) => {
      const file = ref.replace(/^\.\//, '').replace(/[?#].*$/, '')
      probe.log.requires.push('async:' + ref)
      if (!spec.chunks.includes(file)) return inert(file)
      return (await loadModule('/' + file)).factory(require)
    },
  })
  const entry = (await loadModule(spec.routes.entry)).factory(require)
  await (entry.default ?? entry).apply(scope)
  return true
}

/** In the page: what the pile and the deck window show now (public hooks only). */
function deckState() {
  const q = (s, r = document) => r.querySelector(s)
  const qa = (s, r = document) => [...r.querySelectorAll(s)]
  // Inert content is neither perceivable nor interactive: while the window is open the Sleeve keeps the closed bar mounted
  // as its origin (aria-hidden, inert, transparent) for the close motion, and that bar, its text and its sent note are not
  // shown (DESIGN "Show the deck": the bar's text hands over to the tab label).
  const text = (el) => {
    if (!el) return null
    const copy = el.cloneNode(true)
    for (const hidden of copy.querySelectorAll('[inert]')) hidden.remove()
    return copy.textContent.replace(/\s+/g, ' ').trim()
  }
  const shown = (el) => !!el && !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
  const pileEl = q('[data-fishball-asks]')
  const toggle = pileEl && q('[data-fishball-asks-toggle]', pileEl)
  const countEl = pileEl && q('[data-fishball-asks-count]', pileEl)
  const pile = pileEl ? {
    visible: shown(pileEl), text: text(pileEl), label: toggle?.getAttribute('aria-label') ?? null, toggleClass: toggle?.getAttribute('class') ?? null,
    count: countEl?.getAttribute('data-fishball-asks-count') ?? null, countText: text(countEl),
    dot: shown(q('.fb-deck-dot', pileEl)), done: shown(q('.fb-deck-done', pileEl)) ? text(q('.fb-deck-done', pileEl)) : null,
  } : null
  const root = q('[data-fishball-deck]')
  let deck = null
  if (root) {
    const front = q('[data-fishball-deck-front]', root)
    const early = q('[data-fishball-deck-early]', root)
    const skip = front && q('[data-fishball-deck-skip]', front)
    deck = {
      narrow: root.hasAttribute('data-fishball-deck-narrow'), box: box(root), text: text(root),
      early: shown(early) ? { text: text(early), n: text(q('.fb-deck-early-n', early)), disabled: early.disabled } : null,
      pair: !!q('.fb-deck-stack[data-fishball-deck-pair]', root),
      front: front ? {
        key: front.getAttribute('data-fishball-deck-card'), tag: text(q('.fb-deck-tag', front)), title: text(q('.fb-deck-title', front)),
        tab: text(q('.fb-deck-tab', front)), text: text(front), question: text(q('.fb-deck-q-text', front)),
        detail: text(q('[data-fishball-deck-detail]', front)), context: text(q('[data-fishball-deck-context]', front)),
        options: qa('[data-fishball-deck-option]', front).map((b) => ({ label: b.getAttribute('data-fishball-deck-option'), role: b.getAttribute('role'), checked: b.getAttribute('aria-checked'), disabled: b.disabled, text: text(b), box: box(b) })),
        skip: skip ? { disabled: skip.disabled } : null,
        rows: qa('[data-fbtest-row]', front).map((el) => el.getAttribute('data-fbtest-row')),
        // The removed answer field and its arrow (R1): every text field and the old hooks inside the front card.
        fields: qa('textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable]:not([contenteditable=false])', front).length,
        notApproving: qa('[data-fishball-deck-not-approving]', front).filter(shown).map(text),
        // D3 / D4: the refusal reason line (the old too-long line is gone with the answer cap).
        refused: qa('[data-fishball-deck-refused]', front).filter(shown).map(text),
        // v2 (2026-12-15): why a send is held back: a choice required (text with no option), a note needed (needsNote).
        choiceNeeded: qa('[data-fishball-deck-choice-needed]', front).filter(shown).map(text),
        noteNeeded: qa('[data-fishball-deck-note-needed]', front).filter(shown).map(text),
        // The removed footer status (.fb-deck-state, R3).
        status: (() => { const el = q('.fb-deck-state', front); return el ? { text: text(el), ok: el.hasAttribute('data-fishball-deck-ok') } : null })(),
        images: qa('figure.fb-deck-figure', front).map((f) => { const img = q('img', f); return { src: img?.getAttribute('src'), width: img?.getAttribute('width'), height: img?.getAttribute('height'), caption: text(q('figcaption', f)) } }),
      } : null,
      backs: qa('.fb-deck-layer.fb-deck-back', root).map((el) => ({ key: el.getAttribute('data-key'), depth: Number(el.getAttribute('data-fishball-deck-depth')), side: el.getAttribute('data-fishball-deck-side'), tab: text(q('.fb-deck-tab', el)), hover: el.hasAttribute('data-fishball-deck-hover') })).sort((a, b) => a.depth - b.depth),
      frontHover: !!front?.closest('[data-fishball-deck-hover]'),
      removedHooks: qa('[data-fishball-deck-composer], [data-fishball-deck-send]', root).length,
      fields: qa('textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable]:not([contenteditable=false])', root).length,
      alerts: qa('[role="alert"]', root).map(text),
      notice: q('[data-fishball-stream-notice]', root)?.getAttribute('data-fishball-stream-notice') ?? null,
    }
  }
  return {
    pile, deck,
    // UI-2 (the owner, 2026-12-11): the removed pager and collapse button's hooks, anywhere in the document.
    pager: qa('[data-fishball-deck-prev], [data-fishball-deck-next], [data-fishball-deck-count], [data-fishball-deck-close]').length,
    sent: qa('[data-fishball-deck-sent]').filter(shown).map((el) => ({ n: el.getAttribute('data-fishball-deck-sent'), text: text(el) })),
    // R4: the pick tooltip (anywhere: it may be portaled), with its box and opacity.
    tooltips: qa('[data-fishball-deck-pick-warning]').filter(shown).map((el) => ({ text: text(el), role: el.getAttribute('role'), box: box(el), opacity: Number(getComputedStyle(el).opacity) })),
    viewer: shown(q('[data-fishball-deck-viewer]')),
    defaultComposer: !!q('[data-fbtest-default-composer]'),
    draft: window.deckProbe.input().draft,
    // DSH's own composer as the deck leaves it (R1: never disabled or blocked).
    dshComposer: (() => { const c = q('[data-fbtest-default-composer]'); const e = c && q('[data-composer-input]', c); const b = c && q(window.deckProbe.spec.composer.send, c); return c ? { editable: e?.getAttribute('contenteditable') === 'true' && !e.hasAttribute('aria-disabled') && !e.hasAttribute('inert'), sendDisabled: !!b?.disabled, inert: !!c.closest('[inert]') } : null })(),
    alerts: qa('[role="alert"]').map(text),
    notices: qa('[data-fishball-stream-notice]').map((el) => el.getAttribute('data-fishball-stream-notice')),
    storage: Object.fromEntries(['open', 'order', 'answers', 'returned'].map((k) => { try { return [k, window.sessionStorage?.getItem('fishball-asks:' + k) ?? null] } catch { return [k, null] } })),
    posts: window.deckProbe.posts.length,
    errors: window.deckProbe.log.errors,
  }
}

/**
 * A post with its round and submission id checked and replaced by DECK_LIVE.wire: the deckId must be the round current
 * when it was posted, the submissionId a non-blank string. A failed check leaves the value as written, so the
 * comparison with answerBody shows it.
 */
function wireChecked(post) {
  const body = post.body
  if (!body || typeof body !== 'object') return post
  const round = post.round !== null && body.deckId === post.round ? { deckId: DECK_LIVE.wire.round } : {}
  const submission = typeof body.submissionId === 'string' && body.submissionId.trim() ? { submissionId: DECK_LIVE.wire.submission } : {}
  return { ...post, body: { ...body, ...round, ...submission } }
}

/** The DSH page styles and theme the deck is drawn on. */
const dshCss = () => [...frontendStyles().sheets, ...themeSheets()].join('\n')
const chunkFiles = () => readdirSync(UI.dir).filter((f) => DECK_LIVE.asksChunk.test(f))

/**
 * Start (once per file) the LITE environment; null without Chromium (`open` then throws: guard with chromeBinary()).
 * `open(t, options)` opens a fresh tab: { width, height, viewport, lang, session, rowSlot, noInput, otherComposer, noBlocks, history (undo / redo gestures applied), mergeTyping (the user's typing merges as DSH's Lexical merges it), beforeLoad (page source run before the entry) }.
 * LITE's start clears the origin's localStorage on a fresh tab (no case sees another's draft bindings); a reload keeps it.
 */
export function deckLive() {
  let started
  const scripts = {
    [DECK_LIVE.routes.entry]: () => readFileSync(UI.client, 'utf8'),
    [DECK_LIVE.routes.events]: () => readFileSync(DECK_LIVE.eventSource, 'utf8'),
    [DECK_LIVE.routes.react]: () => readFileSync(DECK_LIVE.react, 'utf8'),
    [DECK_LIVE.routes.css]: dshCss,
  }
  for (const file of chunkFiles()) scripts['/' + file] = () => readFileSync(UI.file(file), 'utf8')
  const env = () => (started ??= startLiteEnvironment({ scripts }))
  const tabs = new Set()
  const closeTab = async (tab) => { if (tabs.delete(tab)) await tab.close() }
  return {
    stop: async () => { for (const tab of [...tabs]) await closeTab(tab); await (await started)?.stop() },
    async open(t, options = {}) {
      const live = await env()
      if (!live) throw new Error('fbtest: no Chromium')
      const spec = { ...DECK_LIVE, chunks: chunkFiles(), width: options.width ?? DECK_LIVE.width, height: options.height ?? DECK_LIVE.height, session: options.session ?? DECK_LIVE.manager, rowSlot: !!options.rowSlot, noInput: !!options.noInput, otherComposer: !!options.otherComposer, noBlocks: !!options.noBlocks, history: !!options.history, mergeTyping: !!options.mergeTyping, slotBusy: !!options.slotBusy }
      const tab = await live.openChild()
      tabs.add(tab)
      t.after(() => closeTab(tab))
      const viewport = options.viewport ?? DECK_LIVE.viewport
      await tab.resize(viewport.width, viewport.height)
      const run = (expression) => tab.evaluate(expression)
      const wait = async (expression, budget = DECK_LIVE.budgetMs) => run('(async()=>{ const end=performance.now()+' + budget + '; while(!(' + expression + ') && performance.now()<end) await new Promise(r=>setTimeout(r,' + DECK_LIVE.pollMs + ')); return !!(' + expression + ') })()')
      const boot = async (keepStorage = false) => {
        await run('__lite.start(' + JSON.stringify({ dicts: liteDictionaries(), locale: options.lang ?? 'en', restoredSession: spec.session, session: { sessionId: spec.session }, keepStorage }) + ', seams=>(' + prepareDeck + ')(seams,' + JSON.stringify(spec) + '))')
        if (options.beforeLoad) await run('(' + options.beforeLoad + ')()')
        await run('(' + loadDeck + ')()')
        await run('window.deckState = ' + deckState)
        if (!await wait('window.deckProbe.streams?.() > 0')) throw new Error('fbtest: the asks part opened no page stream: ' + JSON.stringify(await run('({ log: deckProbe.log, dock: deckProbe.dockEntries(), composers: deckProbe.composerEntries(), lite: __lite.log?.errors, seat: document.getElementById("fbtest-dock-seat")?.innerHTML.slice(0, 300) })')))
      }
      await boot()
      const settle = () => run('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(true), 0))))')
      const send = (method, params) => live.devtools.send(method, params, tab.sessionId)
      const handle = {
        spec, tab, run, wait, settle,
        state: () => run('deckState()'),
        async deliver(frame) { await run('deckProbe.deliver(' + JSON.stringify(frame) + '), true'); await settle() },
        async deliverRaw(text) { await run('deckProbe.deliverRaw(' + JSON.stringify(text) + '), true'); await settle() },
        streams: () => run('deckProbe.streams()'),
        unmountDock: async () => { await run('deckProbe.unmountDock(), true'); await settle() },
        mountDock: async () => { await run('deckProbe.mountDock(), true'); await settle() },
        pluginNames: () => run('deckProbe.pluginNames()'),
        disposePlugin: async (pattern) => { const out = await run('deckProbe.disposePlugin(' + JSON.stringify(pattern) + ')'); await settle(); return out },
        async fail(closed) { await run('deckProbe.fail(' + JSON.stringify(!!closed) + '), true'); await settle() },
        /** Emulate the user's prefers-reduced-motion: reduce (DevTools media emulation). */
        async reduceMotion() { await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await settle() },
        /** Trusted pointer input at viewport coordinates. */
        async move(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await settle() },
        async click(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await tab.click(x, y); await settle() },
        /** Half a click: the left button pressed at (x, y) and held. */
        async press(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await settle() },
        /** Cross a hit boundary with the primary button still down, as in a text-selection drag. */
        async dragTo(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 }); await settle() },
        /** The other half: the left button released at (x, y). */
        async releaseAt(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); await settle() },
        /** The centre of the first element matching `selector` (null when none or not laid out). */
        centre: (selector) => run('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()'),
        async clickOn(selector) {
          const at = await handle.centre(selector)
          if (!at) throw new Error('fbtest: nothing to click at ' + selector + ': ' + JSON.stringify(await handle.state()))
          await handle.click(at.x, at.y)
        },
        /** How long the card in front has been there (ms). */
        frontAge: () => run('performance.now() - deckProbe.front.at'),
        /** Wait until the card in front has been there for `ms`. */
        frontAged: (ms) => run('new Promise((done) => { const tick = () => (performance.now() - deckProbe.front.at >= ' + Number(ms) + ' ? done(true) : setTimeout(tick, 4)); tick() })'),
        /** Focus DSH's composer editor (this conversation's, or the other one's with `other`). */
        focusEditor: (other = false) => run('(() => { const root = ' + (other ? 'document.getElementById(' + JSON.stringify(DECK_LIVE.ids.other) + ')' : 'document.getElementById(' + JSON.stringify(DECK_LIVE.ids.composer) + ')') + '; const e = root?.querySelector(' + JSON.stringify(DECK_LIVE.composer.input) + '); e?.focus(); return !!e })()'),
        /** A trusted Enter in DSH's composer editor with `modifiers` (alt, control, meta, shift). */
        async enter(modifiers = [], other = false) {
          await handle.focusEditor(other)
          await tab.press({ key: 'Enter', code: 'Enter', keyCode: 13, text: '\r', modifiers })
          await settle()
        },
        /** A scripted keydown dispatched on DSH's editor (`init`: KeyboardEventInit beyond key/code/bubbles/cancelable); answers whether it was default-prevented. */
        async keydown(init = {}) {
          const out = await run('(() => { const e = document.getElementById(' + JSON.stringify(DECK_LIVE.ids.composer) + ').querySelector(' + JSON.stringify(DECK_LIVE.composer.input) + '); const ev = new KeyboardEvent("keydown", Object.assign({ key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true, composed: true }, ' + JSON.stringify(init) + ')); e.dispatchEvent(ev); return ev.defaultPrevented })()')
          await settle()
          return out
        },
        /** A trusted Enter wherever the focus is now (no refocus). */
        async enterHere(modifiers = []) { await tab.press({ key: 'Enter', code: 'Enter', keyCode: 13, text: '\r', modifiers }); await settle() },
        /** Whether the focus is in DSH's composer editor. */
        focusInEditor: () => run('!!document.activeElement?.closest(' + JSON.stringify('#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.input) + ')'),
        /** A compositionend on DSH's editor (it bubbles to the composer card), then a scripted Enter keydown `delayMs` later; answers whether that keydown was default-prevented. */
        async enterAfterComposition(delayMs) {
          // The delay is a busy wait in one task so that the Enter lands exactly `delayMs` after the compositionend.
          const out = await run('(async () => { const e = document.getElementById(' + JSON.stringify(DECK_LIVE.ids.composer) + ').querySelector(' + JSON.stringify(DECK_LIVE.composer.input) + '); e.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, composed: true, data: "拼音" })); const until = performance.now() + ' + Number(delayMs) + '; while (performance.now() < until) { /* a busy wait: a timer may fire late */ } const ev = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true, composed: true }); e.dispatchEvent(ev); return ev.defaultPrevented })()')
          await settle()
          return out
        },
        async setCandidates(menu) { await run('deckProbe.setCandidates(' + JSON.stringify(menu) + '), true'); await settle() },
        async setLocked(on) { await run('deckProbe.setLocked(' + JSON.stringify(!!on) + '), true'); await settle() },
        async setSendDisabled(on) { await run('deckProbe.setSendDisabled(' + JSON.stringify(!!on) + '), true'); await settle() },
        /** A trusted click on DSH's send button (this conversation's, or the other one's). */
        clickSend: (other = false) => handle.clickOn('#' + (other ? DECK_LIVE.ids.other : DECK_LIVE.ids.composer) + ' ' + DECK_LIVE.composer.send),
        /** Every gesture DSH's own handlers saw ({kind: key | click | menu, …}); `other`: the other conversation's. */
        dsh: (other = false) => run(other ? 'deckProbe.otherDsh' : 'deckProbe.dsh'),
        /** Every inputActions.setDraft call's text. */
        setDrafts: () => run('deckProbe.setDrafts'),
        async setMenu(open) { await run('deckProbe.setMenu(' + JSON.stringify(!!open) + '), true'); await settle() },
        async setComposing(on) { await run('deckProbe.setComposing(' + JSON.stringify(!!on) + '), true'); await settle() },
        /** A trusted key press in the focused element: Enter, Shift+Enter, Escape. */
        async key(name, modifiers = []) {
          const keys = { Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' }, Escape: { key: 'Escape', code: 'Escape', keyCode: 27 } }
          await tab.press({ ...keys[name], modifiers })
          await settle()
        },
        posts: async () => (await run('deckProbe.posts')).map(wireChecked),
        /** Every deck-close body posted, as written. */
        closes: () => run('deckProbe.closes'),
        /** DSH's session input now: { draft, draftRev, phase, attachmentIds, … } (of `session`, the shown conversation by default). */
        input: (session) => run('deckProbe.input(' + (session === undefined ? '' : JSON.stringify(session)) + ')'),
        /** The undo history's drafts of `session` (the shown one by default): { undo, current, redo }. */
        history: (session) => run('deckProbe.history(' + (session === undefined ? '' : JSON.stringify(session)) + ')'),
        /** Every composer call of any conversation, in order: [{ session, op, arg }] (release: session null). */
        calls: () => run('deckProbe.calls'),
        /** Every draft text a conversation's composer came to show, in order: [{ session, draft }]. */
        timeline: () => run('deckProbe.timeline'),
        /** Every insertText call: { text, span, draftBefore, rev, phase, ok }. */
        inserts: () => run('deckProbe.inserts'),
        /** How many times DSH's submit() was called. */
        submits: () => run('deckProbe.submits'),
        /** The parts DSH's conversation service serializes for draft attachment ids ({id: SubmitAttachment}). */
        async setAttachmentParts(parts) { await run('Object.assign(deckProbe.attach.parts, ' + JSON.stringify(parts) + '), true') },
        /** serializeDraftAttachments rejects from now on (`on`), e.g. while a file is still uploading. */
        async rejectSerialize(on) { await run('deckProbe.attach.reject = ' + JSON.stringify(!!on) + ', true') },
        /** serializeDraftAttachments stays pending from now on (`on`) until settleSerialize. */
        async holdSerialize(on) { await run('deckProbe.attach.hold = ' + JSON.stringify(!!on) + ', true') },
        /** The pending serialization resolves (`ok`) or rejects; answers whether one was pending. */
        async settleSerialize(ok) { const out = await run('(() => { const s = deckProbe.attach.settle; s?.(' + JSON.stringify(!!ok) + '); return !!s })()'); await settle(); return out },
        /** Image previews `ids` show as uploading (aria-busy="true"); the others ready. */
        async setUploading(ids) { await run('deckProbe.uploading = ' + JSON.stringify(ids) + ', deckProbe.setAttachments(deckProbe.input().attachmentIds), true'); await settle() },
        /** A trusted click on the <img> of image preview `id` in this conversation's composer. */
        clickPreview: (id) => handle.clickOn('#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.preview(id) + ' img'),
        /** The preview ids whose own click handler ran (DSH's openPreview stand-in). */
        previews: () => run('deckProbe.previews'),
        /** A trusted click on the plugin slot's aria-busy button (`slotBusy`); its own handler's runs: probe.slotClicks. */
        clickSlotBusy: () => handle.clickOn('#' + DECK_LIVE.ids.composer + ' [data-fbtest-slot-busy]'),
        slotClicks: () => run('deckProbe.slotClicks'),
        /** The next `n` composer blocks.set calls throw synchronously. */
        throwBlocks: (n) => run('deckProbe.blockThrows = ' + Number(n) + ', true'),
        /** How many blocks.set calls threw. */
        blocksThrown: () => run('deckProbe.blocksThrown'),
        /** The recorded attachment calls: { serialized: [ids per call], released: [id], removed: [id], added: [ids per addAttachments call] }. */
        attachCalls: () => run('({ serialized: deckProbe.attach.serialized, released: deckProbe.attach.released, removed: deckProbe.attach.removed, added: deckProbe.attach.added })'),
        /** DSH's composer card gone from the composer seat (`on`), or back. */
        async hideComposer(on) { await run('deckProbe.hideComposer(' + JSON.stringify(!!on) + '), true'); await settle() },
        /** The user attaches files in DSH's composer (attachment ids in the input state). */
        async setAttachments(ids, session) { await run('deckProbe.setAttachments(' + JSON.stringify(ids) + (session === undefined ? '' : ', ' + JSON.stringify(session)) + '), true'); await settle() },
        /** The user edits DSH's composer: the draft becomes `text`. */
        async setDraft(text, session) { await run('deckProbe.setDraft(' + JSON.stringify(text) + (session === undefined ? '' : ', ' + JSON.stringify(session)) + '), true'); await settle() },
        /** The editor's clock stops now (mergeTyping): the merge window then depends on advanceEditorClock only, not on the machine's speed. */
        holdEditorClock: () => run('deckProbe.holdClock(), true'),
        /** The held editor clock moves `ms` on. */
        advanceEditorClock: (ms) => run('deckProbe.advanceClock(' + Number(ms) + '), true'),
        /** DSH's submit phase (`sending` while a message is admitted). */
        /** Reference chips in the draft: [{ offset, length }] (filled to DSH's Occurrence shape). */
        async setOccurrences(list) { await run('deckProbe.setOccurrences(' + JSON.stringify(list.map((o, i) => ({ occurrenceId: i + 1, source: 'fbtest', ref: 'fbtest-' + i, label: 'fbtest chip', ...o }))) + '), true'); await settle() },
        /** captureInsertion answers draftRev + `skew` from now on. */
        skewCapture: (skew) => run('deckProbe.captureSkew = ' + Number(skew) + ', true'),
        /** One sessionStorage item (null when absent or unreadable). */
        stored: (key) => run('(() => { try { return sessionStorage.getItem(' + JSON.stringify(key) + ') } catch { return null } })()'),
        /** One localStorage item (null when absent or unreadable). */
        local: (key) => run('(() => { try { return localStorage.getItem(' + JSON.stringify(key) + ') } catch { return null } })()'),
        /** Every composer blocks.set call: [{ sessionId, cleared, reason }]. */
        blocks: () => run('deckProbe.blocks'),
        /** A command chip leading DSH's draft (its token), or none (null). */
        async setClaim(token) { await run('deckProbe.setClaim(' + JSON.stringify(token) + '), true'); await settle() },
        async setPhase(phase, session) { await run('deckProbe.setPhase(' + JSON.stringify(phase) + (session === undefined ? '' : ', ' + JSON.stringify(session)) + '), true'); await settle() },
        /** DSH ends the send: plain again, the draft cleared (accepted) or kept (refused). */
        async endSend(accepted) { await run('deckProbe.endSend(' + JSON.stringify(!!accepted) + '), true'); await settle() },
        /** The user's Send from DSH's composer: sending, then plain with the draft cleared or kept. */
        async sendDraft(accepted = true) { await handle.setPhase(DECK_LIVE.phase.sending); await handle.endSend(accepted) },
        async reply(answer) { await run('deckProbe.reply = ' + JSON.stringify(answer) + ', true') },
        release: () => run('(deckProbe.release?.(), true)'),
        async openDeck() {
          await handle.clickOn('[data-fishball-asks-toggle]')
          if (!await wait('document.querySelector("[data-fishball-deck-front], [data-fishball-deck]")')) throw new Error('fbtest: the deck did not open: ' + JSON.stringify(await handle.state()))
          await settle()
          // The sheet is stationary while its contents slide; don't aim a pointer at a moving card.
          const arrived = 'document.querySelector(".fb-deck-sheet:not([data-fishball-deck-opening])")'
          if (!await wait(arrived)) throw new Error('fbtest: the deck did not finish opening')
        },
        async switchSession(id) { await run('deckProbe.switchSession(' + JSON.stringify(id) + '), true'); await settle() },
        /** DSH shows conversation `id`, its dock seat holding the dock entries (`dock`) or none (the manager's dock unmounted). */
        async showSession(id, dock = true) { await run('deckProbe.showSession(' + JSON.stringify(id) + ', ' + JSON.stringify(!!dock) + '), true'); await settle() },
        async setLang(id) { await run('deckProbe.setLang(' + JSON.stringify(id) + '), true'); await settle() },
        /** A reload of the tab (sessionStorage and localStorage survive), then the same set-up. */
        async reload() {
          await run('location.reload(), true').catch(() => {})
          await new Promise((resolve) => setTimeout(resolve, 200))
          const end = Date.now() + BROWSER.loadBudgetMs
          while (Date.now() < end && !await run('document.readyState === "complete" && typeof window.__lite === "object" && !window.deckProbe').catch(() => false)) await new Promise((resolve) => setTimeout(resolve, DECK_LIVE.pollMs))
          await boot(true)
        },
        errors: () => run('deckProbe.log.errors'),
        log: () => run('({ errors: deckProbe.log.errors, requires: deckProbe.log.requires, primitives: [...new Set(deckProbe.log.primitives)] })'),
        async screenshot(file) {
          const { data } = await send('Page.captureScreenshot', { format: 'png' })
          mkdirSync(path.dirname(file), { recursive: true })
          writeFileSync(file, Buffer.from(data, 'base64'))
          return file
        },
      }
      return handle
    },
  }
}

export { BROWSER }