import { Buffer } from 'node:buffer'
import { C, LIMIT, LOG, PROMPT, STOP, SUBAGENT, TEXT_BLOCK, TOOL, refuse } from './constants.js'

const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v, cap) => typeof v === 'string' && v.trim() !== '' && v.isWellFormed() && Buffer.byteLength(v, 'utf8') <= cap
const INPUT_CHECKS = Object.freeze([
  ['question', LIMIT.questionBytes, true],
  ['subject', LIMIT.subjectBytes, false],
  ['evidence', LIMIT.evidenceBytes, false],
])
const trimmed = (v) => typeof v === 'string' ? v.trim() : ''

export const askInput = (v) => record(v) && Object.keys(v).every((key) => TOOL.fields.includes(key))
  && INPUT_CHECKS.every(([field, cap, required]) => {
    const value = v[field]
    return (value === undefined && !required) || text(value, cap)
  })

/** The saved route as child Agent options, or undefined while the setting is incomplete or malformed. */
export function modelOf(value) {
  const provider = trimmed(value?.provider), model = trimmed(value?.model), reasoningEffort = trimmed(value?.reasoningEffort)
  // A present but non-string effort is a malformed route, not a route without an effort.
  if (!provider || !model || (value.reasoningEffort !== undefined && typeof value.reasoningEffort !== 'string')) return undefined
  return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
}

/** The consultant's only user message: the fixed instruction, the question and any evidence. */
export const promptOf = ({ question, evidence }) => [PROMPT.instruction, PROMPT.question + '\n' + question,
  ...(evidence === undefined ? [] : [PROMPT.evidence + '\n' + evidence])].join(PROMPT.separator)

const adviceOf = (output) => (output ?? []).filter((block) => block?.type === TEXT_BLOCK).map((block) => block.text).join('').trim()
const detailOf = (error) => typeof error?.code === 'string' ? { reason: error.code } : {}

/**
 * One consultation is one subagent run: start it under the calling manager Agent, wait for its
 * result, and dispose of it before returning, whatever the outcome. No state is kept between asks;
 * a follow-up is a new ask whose evidence carries the earlier advice.
 *
 * @param {{getModel: () => unknown, getSubagents: () => object|undefined, logger?: object}} deps
 */
export function createConsultant({ getModel, getSubagents, logger }) {
  /** One release per activation, shared by cancellation and the normal finish. */
  function reclaimer(activation) {
    let release
    return () => release ??= activation.dispose().then(
      () => { logger?.info(LOG.reclaimed, activation.childId) },
      (error) => { logger?.warn(LOG.reclaimFailed, activation.childId, error?.message) })
  }

  async function ask(input, exec) {
    if (!askInput(input)) return refuse(C.input)
    const agentOptions = modelOf(getModel())
    if (!agentOptions) return refuse(C.model)
    const subagents = getSubagents()
    const { agent: parent, signal } = exec ?? {}
    // DSH tool calls always carry the calling Agent and a signal; startActivation requires both.
    if (typeof subagents?.startActivation !== 'function' || !parent || !signal) return refuse(C.unavailable)
    let activation
    try {
      activation = await subagents.startActivation({
        provider: SUBAGENT.provider, agentPreset: SUBAGENT.preset, delivery: SUBAGENT.delivery,
        label: input.subject ?? SUBAGENT.label, prompt: [{ type: TEXT_BLOCK, text: promptOf(input) }],
        parent, agentOptions, signal,
      })
    } catch (error) {
      // A call cancelled during startup did not fail to start: report it as the cancelled consultation it is.
      return signal.aborted ? refuse(C.failed, { stopReason: STOP.aborted }) : refuse(C.unavailable, detailOf(error))
    }
    // The start signal covers only startup; after publication, cancelling the call disposes the child,
    // which settles its result as aborted.
    const reclaim = reclaimer(activation)
    const cancel = () => { void reclaim() }
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    try {
      const result = await activation.result
      const advice = adviceOf(result.output)
      // A completed run without text (or only whitespace) gave Fishball nothing to weigh (the user, 2026-11-29).
      if (result.stopReason === STOP.completed) return advice ? { ok: true, advice } : refuse(C.empty)
      return refuse(C.failed, { stopReason: result.stopReason, ...(advice && { advice }), ...(result.diagnostic && { diagnostic: result.diagnostic }) })
    } catch (error) {
      return refuse(C.failed, detailOf(error))
    } finally {
      signal.removeEventListener('abort', cancel)
      await reclaim()
    }
  }

  return Object.freeze({ ask })
}
