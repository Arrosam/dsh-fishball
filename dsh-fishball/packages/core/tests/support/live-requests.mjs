/**
 * What a connector of the approval-card contract (SPEC A1) lists live, for core's fake target DSHs: every permission offer a
 * case enqueues is a live row of `approvals_list` until it is answered with success, settled or retired, a newer revision
 * replacing the older one; `prompts` are the rows of `prompts_list`. Each row and descriptor carries the connector's own
 * `assessment` (`ASSESSED`). The fake decides nothing: a case says what a request is assessed as.
 */
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'

const { low: LOW, high: HIGH } = K1.RISK
const UNKNOWN = 'unknown'
/** A secret a case plants in a call's raw arguments; no `assessment` holds it. */
export const SECRET = 'fbtest-secret-6f1d0c'
const assessment = (risk, labels, parts, more = {}) => Object.freeze({
  risk, labels: Object.freeze([...labels]), mode: 'workspace-write', workdir: '/fbtest/work',
  fields: Object.freeze([Object.freeze({ name: 'command', parts: Object.freeze(parts.map((part) => Object.freeze(part))) })]), ...more,
})
/** The assessments the cases use, as SPEC A1 shapes them. */
export const ASSESSED = Object.freeze({
  low: assessment(LOW, [], [{ text: 'ls -la src' }]),
  high: assessment(HIGH, ['recursive-delete'], [{ text: 'rm -rf build', mark: 'danger' }]),
  unknown: assessment(UNKNOWN, [UNKNOWN], [{ text: './deploy.sh' }]),
  fullAccess: assessment(HIGH, ['full-access'], [{ text: 'ls' }], { mode: 'danger-full-access' }),
  masked: assessment(HIGH, ['upload', 'credential'], [{ text: 'curl -T report.txt -H "Authorization: Bearer ' }, { mark: 'masked' }, { text: '" https://example.test/up' }]),
  hidden: assessment(HIGH, ['recursive-delete'], [{ text: 'rm -rf ', mark: 'danger' }, { mark: 'masked' }], { blocked: 'hidden' }),
  incomplete: Object.freeze({ risk: UNKNOWN, labels: Object.freeze([UNKNOWN]), fields: Object.freeze([]), blocked: 'incomplete' }),
})

const P = 'assessment'
/** `tool`'s listed output, with `assessment` allowed on its rows when the vendored contract does not have it yet. */
function withAssessment(tool) {
  const lists = { [K1.TOOL.approvalsList]: 'approvals', [K1.TOOL.promptsList]: 'prompts' }
  if (!Object.hasOwn(lists, tool.name)) return tool
  const listed = structuredClone(tool)
  for (const branch of listed.outputSchema?.oneOf ?? [listed.outputSchema]) {
    const row = branch?.properties?.[lists[tool.name]]?.items
    if (row?.properties && !Object.hasOwn(row.properties, P)) row.properties[P] = {}
  }
  return listed
}
/** One row of `prompts_list` with its assessment. */
export const promptRow = (sessionId, promptId, assessed = ASSESSED.high, more = {}) => ({
  promptId, sessionId, title: 'fbtest prompt', toolName: 'bash', argumentsStatus: K1.ARGUMENTS_STATUS.complete, since: Date.now(), managed: true, assessment: structuredClone(assessed), ...more,
})

/**
 * Makes `fake` (fishball-test-helpers startFakeDsh) list what is live. Adds `fake.live`:
 * - `rows` (approvalId → {sessionId, row, eventId}) and `prompts` (promptId → row), which a case may edit directly;
 * - `end(id)`: the request or prompt is over at the connector, with no event;
 * - `broken`: true fails both lists;
 * - `refuse`: a K1 refusal code the next answer of a permission or prompt gets, once; the request stays live;
 * - `listGate`: a promise each list waits for after it has read its rows, so it answers what was live before (`listing` counts them);
 * - `onAnswer(args)`: runs on each answer of a permission or prompt before the fake answers it; it may throw, wait or end the request.
 */
export function listLiveRequests(fake) {
  const live = { rows: new Map(), prompts: new Map(), broken: false, refuse: null, listGate: null, listing: 0, onAnswer: null, end: (id) => { live.rows.delete(id); live.prompts.delete(id) } }
  fake.setTools(fake.state.tools.map(withAssessment))
  const { onTool } = fake
  const enqueue = fake.enqueue.bind(fake)
  const toolResult = fake.toolResult.bind(fake)
  const rowsOf = (sessionId) => [...live.rows.values()].filter((one) => one.sessionId === sessionId).map(({ row }) => structuredClone(row))
  fake.enqueue = (...events) => {
    for (const event of events) {
      const { type, payload } = event
      if (type === K1.EVENT_TYPE.permission) live.rows.set(payload.approvalId, { sessionId: event.sourceSessionId, row: structuredClone(payload), eventId: event.eventId })
      if (type === K1.EVENT_TYPE.settlement) live.rows.delete(payload.approvalId)
      if (type === K1.EVENT_TYPE.retirement) for (const [id, one] of live.rows) if (one.eventId === payload.retiredEventId) live.rows.delete(id)
    }
    return enqueue(...events)
  }
  async function listed(rows) {
    if (live.broken) throw new Error('fbtest: the live requests cannot be read')
    live.listing += 1
    await live.listGate
    return rows
  }
  fake.onTool = async (name, args, call) => {
    if (name === K1.TOOL.approvalAnswer || name === K1.TOOL.promptAnswer) await live.onAnswer?.(args)
    const answered = await onTool?.(name, args, call)
    if (name === K1.TOOL.promptsList) return listed({ prompts: structuredClone([...live.prompts.values()]) })
    if (name === K1.TOOL.approvalsList) {
      const given = answered?.approvals ?? []
      const ids = new Set(given.map(({ approvalId }) => approvalId))
      return listed({ approvals: [...given, ...rowsOf(args?.sessionId).filter(({ approvalId }) => !ids.has(approvalId))] })
    }
    if (name === K1.TOOL.promptAnswer && answered === undefined) return { promptId: args?.promptId, decision: args?.decision, managed: true }
    return answered
  }
  // The request is over once its answer was accepted, never on a refusal (read off the tool's own result).
  fake.toolResult = async (caller, name, args) => {
    const result = await toolResult(caller, name, args)
    if (live.refuse !== null && (name === K1.TOOL.approvalAnswer || name === K1.TOOL.promptAnswer)) {
      const code = live.refuse
      live.refuse = null
      return K1.refusalResult(code)
    }
    if (result?.structuredContent?.ok === true) {
      if (name === K1.TOOL.approvalAnswer) live.rows.delete(args?.approvalId)
      if (name === K1.TOOL.promptAnswer) live.prompts.delete(args?.promptId)
    }
    return result
  }
  return Object.assign(fake, { live })
}
