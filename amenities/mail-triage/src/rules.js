import { createHash } from 'node:crypto'
import { LIMITS, boundedInteger } from './config-values.js'

const RULES = Object.freeze({
  digest: 'sha256', digestEncoding: 'hex',
  get: 'mail_triage_get_rules', set: 'mail_triage_set_rules',
  start: 'turn/start', end: 'turn/end', stepEnd: 'step/end', message: 'user/message', splice: 'agent/inbox/spliced',
  nextTurn: 'next-turn', user: 'user', owner: 'owner', text: 'text', append: 'append',
  notManager: 'not-manager', confirmationRequired: 'owner-confirmation-required',
  revisionConflict: 'revision-conflict', unavailable: 'rules-unavailable', invalid: 'invalid-rule',
  prefix: revision => `Confirm mail triage rule revision ${revision}: `,
  getDescription: 'Read the current mail triage instruction and revision.',
  setDescription: 'Replace or clear the standing instruction. It can be sent to the opted-in triage model. Only the owner’s exact direct confirmation in the current turn authorizes a write.',
})

/**
 * The durable replay marker for one owner confirmation. Its session/RPC ids have no length bound, so
 * the store keeps a fixed-length digest; a marker written raw before the digest still counts as consumed.
 */
const RuleConfirmation = Object.freeze({
  marker: confirmation => createHash(RULES.digest).update(confirmation).digest(RULES.digestEncoding),
  consumed: (saved, confirmation) => saved !== null && (saved === confirmation || saved === RuleConfirmation.marker(confirmation)),
})

const refuse = (code) => ({ ok: false, code })
const validRequest = (instruction, expectedRevision) => typeof instruction === 'string' && boundedInteger(expectedRevision)

/** The standing instruction in the account store. A write consumes its confirmation atomically with the revision. */
export function createRulesRepository(store) {
  return Object.freeze({
    get: () => store.read(state => state.rules),
    async set({ instruction, expectedRevision, confirmation }) {
      if (!validRequest(instruction, expectedRevision) || Buffer.byteLength(instruction) > LIMITS.ruleBytes) return refuse(RULES.invalid)
      return store.change(state => {
        if (state.rules.revision !== expectedRevision || expectedRevision === Number.MAX_SAFE_INTEGER) return refuse(RULES.revisionConflict)
        if (confirmation !== undefined && RuleConfirmation.consumed(state.lastRuleConfirmation, confirmation)) return refuse(RULES.confirmationRequired)
        state.rules = { instruction, revision: expectedRevision + 1 }
        state.lastRuleConfirmation = confirmation === undefined ? null : RuleConfirmation.marker(confirmation)
        return { ok: true, rules: structuredClone(state.rules) }
      })
    },
  })
}
const output = { schema: { type: 'object' }, render: (_args, value) => [{ type: RULES.text, text: JSON.stringify(value) }] }
const parameters = { type: 'object', additionalProperties: false, properties: {} }
const setParameters = { ...parameters, required: ['instruction', 'expectedRevision'], properties: {
  instruction: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 0 },
} }

function isOwnerPrompt(source) {
  // SessionRemote.prompt stamps rpcId and the authenticated non-owner principal;
  // rc.3 intentionally omits the owner principal from this durable RPC envelope.
  return source?.kind === RULES.user && typeof source.rpcId === 'string' && source.rpcId.trim() !== '' &&
    (source.principal === undefined || source.principal?.kind === RULES.owner)
}

function matchesText(content, expected) {
  return Array.isArray(content) && content.every(block => block?.type === RULES.text && typeof block.text === 'string') &&
    content.map(block => block.text).join('') === expected
}

function ownerConfirmation(session, expectedText) {
  const events = session.snapshotEvents()
  const start = events.findLastIndex(event => event.type === RULES.start || event.type === RULES.end)
  if (events[start]?.type !== RULES.start) return
  // Only the opening input can authorize a change, not later steers or reshaped history.
  const index = events.findIndex((event, i) => i > start && (event.type === RULES.message || event.type === RULES.stepEnd))
  const event = events[index]
  if (event?.type !== RULES.message || event.sourceEventSeqs?.length ||
      (event.surfaceOp !== undefined && event.surfaceOp !== RULES.append)) return
  const { id, source, content } = event.data ?? {}
  if (typeof id !== 'string' || id === '' || !isOwnerPrompt(source) || !matchesText(content, expectedText)) return

  // A queue edit preserves the original RPC/principal fields. Require the one original
  // next-turn insertion with this exact text, no reinsertion, and no prior admission.
  let original
  for (let i = 0; i < index; i++) {
    const earlier = events[i]
    if (earlier.type === RULES.message && (earlier.data?.id === id || earlier.data?.source?.rpcId === source.rpcId)) return
    if (earlier.type !== RULES.splice) continue
    for (const message of earlier.data?.inserted ?? []) {
      if (message.id !== id) continue
      if (original || i >= start || earlier.data.target !== RULES.nextTurn || !isOwnerPrompt(message.source) ||
          message.source.rpcId !== source.rpcId || !matchesText(message.content, expectedText)) return
      original = message
    }
  }
  if (original) return source.rpcId
}

/** Adds only the two rule tools to the manager's X2 scope. */
export function mountRules(agentCtx, live, manager, rules) {
  const isManager = exec => exec?.agent === live && manager.sessionId() === live.session.id
  agentCtx.tools.register({
    name: RULES.get, description: RULES.getDescription, parameters, output,
    async execute(_args, exec) {
      if (!isManager(exec)) return refuse(RULES.notManager)
      try { return { ok: true, rules: rules.get() } } catch { return refuse(RULES.unavailable) }
    },
  })
  agentCtx.tools.register({
    name: RULES.set, description: `${RULES.setDescription} Ask the owner to send ${RULES.prefix('<expectedRevision>')}followed immediately by JSON.stringify(instruction).`,
    parameters: setParameters, output,
    async execute(args, exec) {
      if (!isManager(exec)) return refuse(RULES.notManager)
      const { instruction, expectedRevision } = args ?? {}
      if (!validRequest(instruction, expectedRevision)) return refuse(RULES.confirmationRequired)
      try {
        const requestId = ownerConfirmation(live.session, RULES.prefix(expectedRevision) + JSON.stringify(instruction))
        if (!requestId) return refuse(RULES.confirmationRequired)
        // The durable write consumes the confirmation atomically with the revision change.
        const confirmation = JSON.stringify([live.session.id, requestId])
        return await rules.set({ instruction, expectedRevision, confirmation })
      } catch (error) {
        return refuse(error?.code === RULES.revisionConflict ? RULES.revisionConflict : RULES.unavailable)
      }
    },
  })
}
