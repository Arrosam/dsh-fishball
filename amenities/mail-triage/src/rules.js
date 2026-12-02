const RULES = Object.freeze({
  get: 'mail_triage_get_rules', set: 'mail_triage_set_rules',
  start: 'turn/start', end: 'turn/end', message: 'user/message', owner: 'user', text: 'text', append: 'append',
  notManager: 'not-manager', confirmationRequired: 'owner-confirmation-required',
  revisionConflict: 'revision-conflict', unavailable: 'rules-unavailable',
  prefix: revision => `Confirm mail triage rule revision ${revision}: `,
  getDescription: 'Read the current mail triage instruction and revision.',
  setDescription: 'Replace or clear the standing instruction. It can be sent to the opted-in triage model. Only the owner’s exact direct confirmation in the current turn authorizes a write.',
})

const refuse = (code) => ({ ok: false, code })
const output = { schema: { type: 'object' }, render: (_args, value) => [{ type: RULES.text, text: JSON.stringify(value) }] }
const parameters = { type: 'object', additionalProperties: false, properties: {} }
const setParameters = { ...parameters, required: ['instruction', 'expectedRevision'], properties: {
  instruction: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 0 },
} }

function ownerConfirmation(session, expectedText) {
  const events = session.snapshotEvents()
  const start = events.findLastIndex(event => event.type === RULES.start || event.type === RULES.end)
  if (events[start]?.type !== RULES.start) return
  // Only the input that opened the current turn can authorize a change. Later steers,
  // notices, assistant/tool output and reshaped history are not direct owner input.
  const index = events.findIndex((event, index) => index > start && event.type === RULES.message)
  const event = events[index]
  if (!event || event.data?.source?.kind !== RULES.owner || event.sourceEventSeqs?.length ||
      (event.surfaceOp !== undefined && event.surfaceOp !== RULES.append)) return
  const { content, id } = event.data
  if (!Array.isArray(content) || !content.every(block => block?.type === RULES.text && typeof block.text === 'string') ||
      content.map(block => block.text).join('') !== expectedText) return
  if (id !== undefined && events.some((earlier, i) => i < index && earlier.type === RULES.message && earlier.data?.id === id)) return
  return event
}

/** Adds only the two rule tools to the manager's X2 scope. */
export function mountRules(agentCtx, live, manager, shadow) {
  const isManager = exec => exec?.agent === live && manager.sessionId() === live.session.id
  agentCtx.tools.register({
    name: RULES.get, description: RULES.getDescription, parameters, output,
    async execute(_args, exec) {
      if (!isManager(exec)) return refuse(RULES.notManager)
      try { return { ok: true, rules: await shadow.getRules() } } catch { return refuse(RULES.unavailable) }
    },
  })
  agentCtx.tools.register({
    name: RULES.set, description: `${RULES.setDescription} Ask the owner to send ${RULES.prefix('<expectedRevision>')}followed immediately by JSON.stringify(instruction).`,
    parameters: setParameters, output,
    async execute(args, exec) {
      if (!isManager(exec)) return refuse(RULES.notManager)
      const { instruction, expectedRevision } = args ?? {}
      if (typeof instruction !== 'string' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return refuse(RULES.confirmationRequired)
      try {
        const event = ownerConfirmation(live.session, RULES.prefix(expectedRevision) + JSON.stringify(instruction))
        if (!event) return refuse(RULES.confirmationRequired)
        const eventId = event.data.id ?? event.seq
        // The durable write consumes the confirmation atomically with the revision change.
        const confirmation = eventId === undefined ? {} : { confirmation: JSON.stringify([live.session.id, eventId]) }
        return await shadow.setRules({ instruction, expectedRevision, ...confirmation })
      } catch (error) {
        return refuse(error?.code === RULES.revisionConflict ? RULES.revisionConflict : RULES.unavailable)
      }
    },
  })
}
