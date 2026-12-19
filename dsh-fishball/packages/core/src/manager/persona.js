/**
 * Fishball's role personas: main's, each task session's and each Project session's fixed instructions
 * from src/persona.js, registered in the agent's own scope by core's role setups. They live in core's
 * manager folder since V3 F-WIRE (the user's decision 2026-11-16), now shared by all three roles
 * (split P01; PS1 adds the project role).
 *
 * @deepseek-ai/dsh-persona is scope-only and collides when mounted globally
 * (dsh-persona/lib/index.js:7-11), so core has no composition row for it. Registering the
 * deployment sections from the agent context shadow the deployment persona for this one agent;
 * the same setup runs on create and resume, so a resumed session receives the current text.
 */
import { PERSONA_PREFIX_SECTION, PERSONA_SUFFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import { FIRST_OWNER_CONTEXT, HIDDEN_PROMPT_ENTRIES, PERSONA_ROW, PROJECT_PERSONA_ROW, TASK_PERSONA_ROW } from '../persona.js'

/** The text a hidden entry is shadowed with: empty, so it contributes nothing. */
const HIDDEN_TEXT = ''

/** The registry's placement names; dsh-persona uses the same two for its row. */
const SECTION_ORDER = Object.freeze({
  prefix: 'DEPLOYMENT_PERSONA_PREFIX',
  suffix: 'DEPLOYMENT_PERSONA_SUFFIX',
})
const WELCOME = Object.freeze({ name: 'fishball:first-owner', order: 'WEB_SURFACE' })

/**
 * Register one role's persona prefix and suffix in one prompt scope, and shadow the global prompt
 * entries Fishball hides (HIDDEN_PROMPT_ENTRIES, R-FIX F18) with empty text: a scoped section or
 * context shadows the global one of the same name, and empty text contributes nothing
 * (dsh-system-prompt, both SDKs).
 * @param {object} systemPrompt - the agent-scoped systemPrompt service.
 * @param {object} config - the role row's config ({prefix, suffix, includeRuntimeContext}).
 * @param {() => boolean} [welcome] - main's first owner conversation; absent for a task session.
 */
function applyRolePersona(systemPrompt, config, welcome) {
  const { prefix, suffix, includeRuntimeContext } = config
  systemPrompt.section({
    name: PERSONA_PREFIX_SECTION,
    order: systemPrompt.getSectionOrder(SECTION_ORDER.prefix),
    text: prefix,
  })
  systemPrompt.section({
    name: PERSONA_SUFFIX_SECTION,
    order: systemPrompt.getSectionOrder(SECTION_ORDER.suffix),
    text: suffix,
  })
  if (welcome !== undefined) {
    systemPrompt.context({
      name: WELCOME.name,
      order: systemPrompt.getContextOrder(WELCOME.order),
      text: () => welcome() ? FIRST_OWNER_CONTEXT : HIDDEN_TEXT,
    })
  }
  if (!includeRuntimeContext) systemPrompt.suppressRuntimeContext()
  for (const entry of HIDDEN_PROMPT_ENTRIES) {
    if (entry.section) systemPrompt.section({ name: entry.name, order: systemPrompt.getSectionOrder(entry.orderName), text: HIDDEN_TEXT })
    if (entry.context) systemPrompt.context({ name: entry.name, order: systemPrompt.getContextOrder(entry.orderName), text: HIDDEN_TEXT })
  }
}

/**
 * Compose the main role's persona into the manager's agent scope (create and every resume).
 * @param {object} systemPrompt - the agent-scoped systemPrompt service.
 * @param {() => boolean} welcome - whether the current step is part of the first owner conversation.
 */
export function applyPersona(systemPrompt, welcome) {
  applyRolePersona(systemPrompt, PERSONA_ROW.config, welcome)
}

/**
 * Compose the task role's persona into one task session's agent scope (create and every resume):
 * the task preset has no persona row, so this shadows DSH's default deployment persona there.
 * @param {object} systemPrompt - the task's agent-scoped systemPrompt service.
 */
export function applyTaskPersona(systemPrompt) {
  applyRolePersona(systemPrompt, TASK_PERSONA_ROW.config)
}

/**
 * Compose the project role's persona into one Project session's agent scope (create and every
 * resume): the project preset has no persona row, so this shadows DSH's default deployment persona there.
 * @param {object} systemPrompt - the Project's agent-scoped systemPrompt service.
 */
export function applyProjectPersona(systemPrompt) {
  applyRolePersona(systemPrompt, PROJECT_PERSONA_ROW.config)
}
