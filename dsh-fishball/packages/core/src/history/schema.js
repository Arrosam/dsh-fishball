/**
 * The shapes of history trim's own files (ARCHITECTURE.md §2.1; block B0): the extended manager
 * pointer `chat.json`, `history/<g>/journal.json`, `manifest.json` and `seqmap.json`. journal.js
 * (B4) parses every read through these and fails closed on a mismatch (§5.1 HT-JNL: a truncated or
 * corrupt journal never drives a step). Declarations only; the TypeScript-style shapes are in
 * types.js.
 */
import Schema from '@deepseek-ai/schemastery'
import { HISTORY } from './constants.js'

const id = () => Schema.string().min(1)
const seq = () => Schema.natural()
const states = Schema.union(Object.values(HISTORY.state))
/**
 * An optional object with required fields. schemastery resolves an absent plain object to `{}` and
 * then demands its required fields; a one-member union leaves an absent value absent.
 */
const optional = (schema) => Schema.union([schema])

/** `chat.json`: `sessionId` alone is generation 0, exactly what older cores wrote and still read. */
export const PointerSchema = Schema.object({
  [HISTORY.pointer.sessionId]: id().required(),
  [HISTORY.pointer.generation]: Schema.natural(),
  [HISTORY.pointer.manifest]: Schema.string().min(1),
})

/** One original event, stable across generations (the archive and successor identity map). */
export const SourceRefSchema = Schema.object({ sessionId: id().required(), seq: seq().required() })

/** What earlier generations archived: contiguous source seq ranges per source session. */
export const CoverageSchema = Schema.object({
  sources: Schema.array(Schema.object({ sessionId: id().required(), fromSeq: seq().required(), toSeq: seq().required() })).required(),
  lastCompactionId: Schema.string(),
})

/** `seqmap.json`: carried events and renumbered turns (G0-2: successor turns are dense from 1). */
export const SeqMapSchema = Schema.object({
  seqs: Schema.array(Schema.object({ successorSeq: seq().required(), source: SourceRefSchema.required() })).required(),
  turns: Schema.array(Schema.object({ sourceTurn: seq().required(), successorTurn: seq().required() })).required(),
})

export const ManifestSchema = Schema.object({
  generation: seq().required(),
  previous: id().required(),
  current: id().required(),
  frozenHead: seq().required(),
  archives: Schema.array(Schema.object({ sessionId: id().required(), digest: id().required(), messages: Schema.natural().required() })).required(),
  seqMap: id().required(),
  coverage: CoverageSchema.required(),
  createdAt: Schema.natural().required(),
})

export const JournalSchema = Schema.object({
  version: Schema.const(HISTORY.journalVersion).required(),
  generation: seq().required(),
  state: states.required(),
  sourceSessionId: id().required(),
  trigger: Schema.object({ compactionId: id().required(), endSeq: seq().required() }).required(),
  frozenHead: seq(),
  plannedDigest: id(),
  // The source log 0…head at the fence: the frozen content every guard verifies the source against (§2.10).
  frozen: optional(Schema.object({ head: seq().required(), digest: id().required() })),
  // The roll back intent (§2.10 I5): once set, the generation only goes back.
  reverse: Schema.const(true),
  // Every id is recorded with `intent` before the object it names is created (§2.1 "record before create").
  archives: Schema.array(Schema.object({
    sessionId: id().required(), intent: Schema.const(true).required(), staged: Schema.const(true), verified: Schema.const(true), digest: id(),
  })).required(),
  successor: optional(Schema.object({ sessionId: id().required(), stagedHead: seq(), digest: id() })),
  backup: optional(Schema.object({ path: id().required(), bytes: Schema.natural().required(), sha256: id().required() })),
  failure: optional(Schema.object({ code: Schema.union(Object.values(HISTORY.logCode)).required(), at: states.required() })),
  updatedAt: Schema.natural().required(),
})