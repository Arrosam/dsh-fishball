/** Run DSH's regular child composition; the parent writer admits only a structured definition. */
import { LIMITS } from './constants/persistence.js'
import { CODE } from './constants/transitions.js'
import { extraKey, invalid, isRecord, refusal, taskText } from './board.js'
import { POLL, publicWatch, saveWatch, WATCH_KIND } from './watches.js'

const AUTHOR = Object.freeze({
  service: 'subagents', provider: 'spawn', label: 'Write a reusable Task Board watch',
  delivery: 'caller', completed: 'completed', text: 'text', fields: ['instruction'],
  instructionChars: Object.freeze({ min: 1, max: LIMITS.memoChars.max }),
  prompt: [
    'Return one declarative Fishball Task Board hook. Choose exactly one of these shapes:',
    '{title, kind:"timer", delayMs: positive whole milliseconds from each arm}',
    '{title, kind:"time", at: a specific future ISO date/time including Z or a numeric UTC offset}',
    '{title, kind:"taskDone"} (the manager chooses the source task when arming).',
    'Do not guess dates, time zones, or select a substitute trigger when the requested condition is unsupported.',
    `{title, kind:"poll", intervalMs: whole milliseconds ${POLL.minIntervalMs}–${POLL.maxIntervalMs}, script: Bash source up to ${POLL.maxScriptBytes} UTF-8 bytes} for read/check conditions that need sampling.`,
    'Poll source runs as ordinary sandboxed Bash. Exit zero and print exactly {"matched":true} or {"matched":false} on stdout. Fail closed with a nonzero exit for any incomplete or failed read. Keep optional state only in $TASKBOARD_WATCH_STATE_DIR.',
    'Check only explicitly requested and available sources with ordinary permissions. Do not change external data, start background jobs, or embed credentials. If a source, zone, or date rule is unspecified, do not guess.',
    'The manager requests the following condition:',
  ].join('\n'),
})
const type = (type) => ({ type })
const SCHEMA = Object.freeze({
  type: 'object', properties: {
    title: type('string'), kind: { type: 'string', enum: Object.values(WATCH_KIND) },
    delayMs: type('integer'), at: { oneOf: [type('string'), type('integer')] },
    // DSH structured subagents accept a bounded JSON Schema subset, not min/max keywords.
    // saveWatch owns numerical, byte and shape limits before anything is persisted.
    intervalMs: type('integer'), script: type('string'),
  }, required: ['title', 'kind'], additionalProperties: false,
})

export function createWatchAuthor({ ctx, store, now, newId, isManager }) {
  return async (args, exec) => {
    if (!isRecord(args) || extraKey(args, AUTHOR.fields)) invalid(AUTHOR.fields[0])
    const instruction = taskText(args.instruction, AUTHOR.instructionChars, AUTHOR.fields[0])
    const subagents = ctx.get(AUTHOR.service)
    const provider = subagents?.getProvider(AUTHOR.provider)
    if (!provider?.prepareContinuable || !provider.capabilities.outputSchema) throw refusal(CODE.watchAuthorUnavailable)
    // No agent preset, options, policy overrides or custom shell. The live parent's normal DSH policy
    // and its configured delegation depth control child creation and any tools the child uses.
    let result
    try {
      const child = await subagents.startActivation({
        provider: provider.name, label: AUTHOR.label, delivery: AUTHOR.delivery,
        parent: exec.agent, signal: exec.signal, maxDepth: subagents.resolveMaxDepth(),
        prompt: [{ type: AUTHOR.text, text: AUTHOR.prompt + '\n' + instruction }], outputSchema: SCHEMA,
      })
      result = await child.result
    } catch (error) { throw refusal(CODE.watchAuthorUnavailable, undefined, error) }
    if (result.stopReason !== AUTHOR.completed || result.structured === undefined) throw refusal(CODE.watchNotWritten)
    const { after, result: saved } = await store.change((doc) => {
      if (!isManager(exec) || exec.signal.aborted) throw refusal(CODE.notManager)
      return saveWatch(doc, result.structured, { at: now(), newId })
    })
    return { ok: true, revision: after.revision, hook: publicWatch(saved.hook) }
  }
}
