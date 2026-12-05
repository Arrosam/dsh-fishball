/**
 * Values of the ask-card rows: core's question-card contract (ask-card.d.ts FishballQuestionCard /
 * AskCardFrame), fishball-ui's dock as its README and the user's decisions describe it (DSH's slot, a
 * row titled "Fishball · <header or question>", Confirm and Skip), the chunk's DSH module loader global.
 * Since fe73df66 (the user, 2026-11-30: "Only Fishball may ask the user") the dock holds Fishball's own
 * question cards only; the target permission AskCard (arguments, reason, Allow / Reject) is removed, and
 * a frame that still carries its shape draws nothing. Card data is test data.
 */
export const ASK = Object.freeze({
  slot: 'conversation.input.dock', clientExport: './client', pageMark: 'data-fishball-page', mountKey: 'fbtest-cu-ask-dock-', button: 'button',
  /** A row's public hook (client.asks.js `data-fishball-ask`) and the pile's fold toggle. */
  row: 'data-fishball-ask', pileToggle: 'data-fishball-asks-toggle', expanded: 'aria-expanded',
  /** fishball-ui's row title: the own session's label, the separator, then the header or the question. */
  ownSession: 'Fishball', titleSeparator: ' · ',
  label: Object.freeze({ confirm: /^confirm$/i, skip: /^skip$/i, allow: /^allow\b/i, reject: /^reject\b/i }),
  /** Inert tag names no dock draws, one per field, so any element the markup creates is its own (R3 #8). */
  markupTags: Object.freeze(['fbtest-markup-q', 'fbtest-markup-h', 'fbtest-markup-o']),
  kind: 'question',
  state: Object.freeze({ open: 'open' }),
  chunk: 'client.asks.js', corePatch: 'cordis.patch.yml', loaderGlobal: '__ModuleLoader__',
  fixture: Object.freeze({
    manager: 'fbtest-fishball', session: 'fbtest-s1', title: 'FBTEST-T staging migration', question: 'FBTEST-Q Use the staging database? #',
    header: 'FBTEST-H Database', options: Object.freeze(['FBTEST-O staging', 'FBTEST-O production']),
    askedAt: 1_800_000_000_000, cardPrefix: 'fbtest-card-', questionPrefix: 'fbtest-q-',
    /** Markup in a question, a header and an option label (EP: markup is text). */
    markupQuestion: 'FBTEST-Q <fbtest-markup-q src=x onerror=alert(1)> & <fbtest-markup-q>alert(2)</fbtest-markup-q>',
    markupHeader: 'FBTEST-H <fbtest-markup-h>bold</fbtest-markup-h>', markupOption: 'FBTEST-O <fbtest-markup-o>italic</fbtest-markup-o>',
    /** The removed permission AskCard's shape (MULTI-0 / F-FIX, deleted in fe73df66). */
    removed: Object.freeze({
      handlePrefix: 'fbtest-handle-', approvalPrefix: 'fbtest-ask-', offerSuffix: '.r1', reason: 'FBTEST-R the session asked',
      source: Object.freeze({ targetId: 't-fbtestaaaaaaaaaaaa', endpointEpoch: 'e-fbtestaaaaaa' }),
      argumentsText: '{"command":"rm -rf build","cwd":"/tmp/fbtest"}',
      argumentsStatus: Object.freeze(['complete', 'truncated', 'unavailable']),
      choices: Object.freeze({ complete: Object.freeze(['allow', 'reject']), incomplete: Object.freeze(['reject']) }),
    }),
  }),
})
