/**
 * Prompts already showing (design §7a.9 as V3 keeps it; task C-WIRE-2): the stock permission
 * prompts the user is being shown, which the prompt gate remembers while they show. The core tools
 * list and answer only those of sessions the caller manages (the user, 2026-11-17: "Agent不能回答
 * 不归自己管的会话，只能操作自己管的会话"). Every showing prompt is listed: none is a manager's
 * escalation any more (NO-DIRECT-TO-USER amendment, part 2, mcp-schema README), so q7's exclusion
 * has nothing left to exclude. Answering one never changes who manages the session ("Answering
 * never takes over management").
 */
import { APPROVAL_DECISION, REFUSAL, RISK } from '../../mcp-schema/index.js'
import { auditHighRisk, decisionRuleBroken, riskOf } from './permissions.js'
import { APPROVAL } from './constants.js'
import { refused } from './support.js'

/** `prompt_answer`'s decision as DSH's outcome (allow or reject only). */
const OUTCOME = Object.freeze({ [APPROVAL_DECISION.allow]: APPROVAL.outcome.allowedOnce, [APPROVAL_DECISION.reject]: APPROVAL.outcome.rejected })

/**
 * @param deps.gate - prompt-gate.js
 * @param deps.wording - wording.js
 * @param deps.titleOf - `(sessionId) => Promise<string>`
 * @param deps.logger - `{info}`: a high-risk allow's record (permissions.js `auditHighRisk`)
 */
export function createPrompts({ gate, wording, titleOf, logger }) {
  return Object.freeze({
    /** K1 `promptSummary` rows of every open prompt; the core tools keep the caller's. */
    list: () => Promise.all(gate.list().map(async (prompt) => Object.freeze({
      promptId: prompt.promptId, sessionId: prompt.sessionId, title: await titleOf(prompt.sessionId), toolName: prompt.toolName,
      argumentsStatus: prompt.args.status, since: prompt.since, managed: true, assessment: prompt.assess(),
    }))),

    /**
     * Allow or reject one open prompt (approval_answer's rules, decisionRuleBroken: a risk, a reason,
     * complete arguments, which a prompt shown while its session was unmanaged may lack; a
     * high-risk allow; the payload rules required the reason). The prompt closes, and the session continues. A high-risk allow that won is recorded
     * as approval_answer's is; `principalKey` names the manager in that record.
     * @returns `{ok: true, promptId, decision, managed: true}` or `{ok: false, code}`
     */
    answer({ promptId, decision, risk, reason, principalKey }) {
      const prompt = gate.get(promptId)
      if (prompt === undefined) return refused(REFUSAL.expired)
      const assessment = prompt.assess()
      const broken = decisionRuleBroken(decision, risk, reason, prompt.args.status, assessment)
      if (broken !== undefined) return refused(broken)
      // Lost the race (the user clicked, or the call was cancelled, a moment ago): already answered.
      if (!prompt.answer(OUTCOME[decision])) return refused(REFUSAL.expired)
      // Marked only once this answer won, before the call's result exists: `answer` resolves the
      // gate's promise, and DSH runs the tool and its post-execute only after that resolves.
      if (decision === APPROVAL_DECISION.reject) wording.reject(prompt.sessionId, prompt.callId, prompt.toolName, reason.trim())
      if (decision === APPROVAL_DECISION.allow && riskOf(assessment) === RISK.high) {
        auditHighRisk(logger, { sessionId: prompt.sessionId, toolName: prompt.toolName, requestId: promptId, principalKey, reason: reason.trim() })
      }
      return Object.freeze({ ok: true, promptId, decision, managed: true })
    },
  })
}
