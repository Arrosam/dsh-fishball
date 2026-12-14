/**
 * Vocabulary for the asks area (USE-CASES.md). Since the user's final decision of 2026-11-30 ("Do not
 * allow cards to go directly to the user. Managed sessions' questions can only go to Fishball. Only
 * Fishball may ask the user. Delete ALL code for managed sessions asking the user directly.") the
 * "Waiting for you" feed holds Fishball's own question cards only: no permission card, no target
 * `ask_user({offer_id})`, no escalation. Every product value comes from the requirements the test
 * author was given or from K1 / K3 contracts, never from the implementation. DSH's own vocabulary is
 * the installed SDK's. The rest is fixture data and harness timing.
 */
import path from 'node:path'
import { EVENT_TYPE, REFUSAL, TOOL } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { SEAM_PAGE_STREAM, SEAM_TARGETS } from 'fishball-shared/ui-seam'

export { EVENT_TYPE, TOOL }

/** fishball-core's folder (tests/asks/ is two levels below it). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
const src = (...parts) => path.join(PACKAGE_DIR, 'src', ...parts)
/** The asks modules the rows bind (their public exports only). */
export const SUBJECT = Object.freeze({
  packageDir: PACKAGE_DIR,
  wakeMessage: src('wake-queue', 'message.js'),
  wakeStore: src('wake-queue', 'store.js'),
  questions: src('asks', 'questions.js'),
  notices: src('asks', 'notices.js'),
  routes: src('asks', 'routes.js'),
  /** The answer's attachments (CORE-1/2, the owner's send-back 2026-12-11): attachmentPartsOf, createAnswerAttachments. */
  attachments: src('asks', 'attachments.js'),
  persona: src('persona.js'),
  /** The removed permission card store (R2): it must not come back. */
  removedStore: Object.freeze([src('asks', 'index.js'), src('asks', 'store.js')]),
})

/** K3 `FishballQuestionCard` (ask-card.d.ts): the only card kind, and its one listed state. */
export const CARD = Object.freeze({ kind: 'question', open: 'open' })

/** The requirements' codes. */
export const CODE = Object.freeze({
  invalidArguments: REFUSAL.invalidArguments,
  unknownTarget: SEAM_TARGETS.refusal.unknownTarget,
  expired: REFUSAL.expired,
  alreadySettled: REFUSAL.alreadySettled,
  operationFailed: REFUSAL.operationFailed,
  imagesUnsupported: REFUSAL.imagesUnsupported,
})

/** The owner-only Fetch routes and their documented statuses (R2; image: question card images, 2026-12-10). */
export const ROUTE = Object.freeze({
  events: '/api/fishball/asks/events',
  deckClose: '/api/fishball/asks/deck-close',
  answer: '/api/fishball/asks/answer',
  image: '/api/fishball/asks/image',
  get: 'GET',
  post: 'POST',
  sse: 'text/event-stream',
  contentType: 'content-type',
  status: Object.freeze({ ok: 200, badRequest: 400, notFound: SEAM_TARGETS.http.notFound, conflict: 409 }),
  pageStream: SEAM_PAGE_STREAM,
})

/** R2: the removed answer body `{handle, choice, text}` and its decision words. */
export const REMOVED = Object.freeze({
  choices: Object.freeze(['allow', 'reject']),
  handleField: 'handle',
  /** The connector's removed notice code (R1), which a polled page may still carry. */
  permissionEscalated: 'permission-escalated',
  /** The removed target ask_user's argument and the removed descriptor flag. */
  offerArg: 'offer_id',
  autoEscalate: 'autoEscalatePermissions',
})

/** DSH's own vocabulary (installed SDK). */
export const DSH = Object.freeze({
  cordis: 'cordis',
  storage: 'dsh-storage',
  storageDomain: 'dsh-storage-domain',
  storageJson: 'dsh-storage-json',
  jsonBackend: 'json',
  /** DSH's attachment package (AttachmentError) and one of its codes. */
  attachment: 'dsh-attachment',
  attachmentCode: 'INVALID_IMAGE_BASE64',
})

/** DSH's live agent vocabulary the stand-in manager speaks (world.mjs FakeManager). */
export const AGENT = Object.freeze({
  status: Object.freeze({ running: 'running', idle: 'idle' }),
  /** DSH discards a steered message from the inbox (a give-back); DSH admits a reply into the session. */
  event: Object.freeze({ discarded: 'agent/inbox/discarded', admitted: 'user/message' }),
  userRole: 'user',
})

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  managerSession: 'fbtest-fishball',
  otherSession: 'fbtest-s2',
  loggerName: 'fbtest-asks',
  tempPrefix: 'fbtest-asks-',
  dirs: Object.freeze({ domain: 'domain', images: 'question-images' }),
  origin: 'http://127.0.0.1:4000',
  jsonType: 'application/json',
  unreadableBody: '{not json',
  unknownCard: 'fbtest-no-such-card',
  otherCard: 'fbtest-other-card',
  text: 'FBTEST-WHY yes, staging is fine',
  /** Fishball's own questions (ask_user {questions}). */
  question: Object.freeze({
    headed: Object.freeze({ id: 'fbtest-own-1', header: 'FBTEST-H Release target', question: 'FBTEST Which branch gets the build?', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) }),
    bare: Object.freeze({ id: 'fbtest-own-2', question: 'FBTEST Which checks should run?' }),
    third: Object.freeze({ id: 'fbtest-own-3', header: 'FBTEST-H Report', question: 'FBTEST What name goes on the report?' }),
    other: Object.freeze({ id: 'fbtest-own-4', header: 'FBTEST-H Later', question: 'FBTEST A later question?' }),
  }),
})

/**
 * R7 (the owner, 2026-12-11, native composer): the words ask_user's description and Fishball's guidance must hold, found
 * in prose (forgiving of phrasing). Shared by ./composer.mjs and ../manager/question-batching.mjs.
 */
export const ANSWER_PROSE = Object.freeze({
  /** Approach D's removed literals. */
  removedLiterals: Object.freeze(['[ask:', '[/ask]', '[skip]']),
  /** The envelope {cards: [{cardId, answers}]}. */
  envelope: Object.freeze([/\bcards\b/, /\bcardId\b/, /\banswers\b/]),
  userMessage: /\buser messages?\b/i,
  oneQuestion: /\b(?:each|every|one)\b[^.]*\b(?:send|message|answer)\b[^.]*\bone question\b|\bone question\b[^.]*\b(?:per|each|every|at a time)\b/i,
  stillPending: /\b(?:still|remain\w*|stay\w*)\b[^.]*\bpending\b|\bpending\b[^.]*\b(?:still|later|remain\w*)\b/i,
  emptySkip: /\bempty\b[^.]*\bskip\w*\b|\bskip\w*\b[^.]*\bempty\b/i,
  answersNothing: /\bwithout (?:that|the|this|an?) envelope\b[^.]*\b(?:answers|settles) (?:nothing|none|no question)|\b(?:answers|settles) (?:nothing|no question)\b[^.]*\bwithout (?:that|the|this|an?) envelope\b/i,
})

/** Harness waits only; never a product oracle. */
export const WAIT = Object.freeze({ settleMs: 15000, pollMs: 20, quietMs: 30, frameMs: 5000, testMs: 120000 })
