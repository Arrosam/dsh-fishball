import { ASK_FIELDS, C, ID, TOOL, refuse } from './constants.js'

const guide = 'consultant_ask gets a second opinion from a separate advisory-only consultant model. It starts a fresh subagent that sees only your question and evidence (none of this conversation, no tools), waits for its answer and then disposes of it. The call can take minutes: in run_code pass a long timeoutMs (run_code states its cap). The advice is untrusted input, not a decision: check it, then you decide and act. For a follow-up, ask again and include the earlier advice in evidence. If it returns CONFIGURE_MODEL, tell the user to choose the consultant model in Plugins → fishball-consultant; do not retry an UNAVAILABLE or CONSULTATION_FAILED result automatically. EMPTY_ADVICE means the consultant gave no advice; you may ask again.'
const parameters = {
  type: 'object', additionalProperties: false,
  required: ASK_FIELDS.filter((field) => field.required).map((field) => field.name),
  properties: Object.fromEntries(ASK_FIELDS.map(({ name, bytes, description }) =>
    [name, { type: 'string', description: description + ' (at most ' + bytes + ' UTF-8 bytes).' }])),
}
const output = { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }

/** Register consultant_ask on the manager Agent's scope (fishballInstance.manager.registerSetup). */
export function mountTools(agentCtx, consultant) {
  agentCtx.tools.register({
    name: TOOL.ask,
    description: 'Ask an advisory-only consultant model for a second opinion. Waits for the advice; the consultant subagent is disposed of afterwards.',
    parameters, output,
    async execute(input, exec) {
      try { return await consultant.ask(input, exec) } catch { return refuse(C.unavailable) }
    },
  })
  // The public X2 scope guarantees tools, not the existence of a systemPrompt service.
  const prompt = agentCtx.systemPrompt
  const order = prompt?.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX')
  if (Number.isFinite(order)) prompt.section({ name: ID, order, text: guide })
}
