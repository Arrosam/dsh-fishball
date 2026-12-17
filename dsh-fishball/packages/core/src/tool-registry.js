/** Native tool boundary shared by Fishball main and task presets (§41.3). */
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'

// Exact rc.2 entry names, not prefixes: private skills, guarded work tools and
// unrelated plugin contributions must continue to resolve normally.
const DENIED = new Set([
  // dsh-tool-session-control, dsh-tool-session-list and dsh-tool-session-query
  'list_session',
  'session_send_message', 'session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read',
  // dsh-tool-subagent (Web spawn and fork), experimental OAR and subagent controls
  'subagent_oar',
  'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'interrupt_agent', 'wait_agent',
  // dsh-tool-agent-team
  'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
  // dsh-tool-skill, dsh-cua (raw and program), dsh-tool-registry-ptc
  'skill', 'cua', 'cua_run_code', 'run_code',
])

// setRoot includes a live view of the viewer's registrations. Keep native shadowing,
// disposal and definition identity for ToolStep; never cache the first enumeration.
class FishballToolRegistry extends NativeToolRegistry {
  getAll(scope) {
    return super.getAll(scope).filter(tool => !DENIED.has(tool.name))
  }

  get(name, scope) {
    return DENIED.has(name) ? undefined : super.get(name, scope)
  }

  guidanceChanges(scope) {
    const guided = super.getAll(scope).filter(tool => tool.guidance)
    const groups = Map.groupBy(guided, tool => tool.guidance.section ?? HOST.defaultSection + tool.name)
    const changes = new Map()
    for (const [section, tools] of groups) {
      const allowed = tools.filter(tool => !DENIED.has(tool.name))
      if (allowed.length === tools.length) continue
      // rc.2 shares a section between registrations. Only a callback can
      // separate its instructions by name; never forward mixed literal text.
      const [first] = allowed
      const guidance = first?.guidance
      const text = typeof guidance?.text === 'function'
        ? guidance.text(allowed.map(tool => tool.name).sort()) : HOST.emptyText
      changes.set(section, text)
    }
    return changes
  }
}

// These providers write their own instructions outside ToolDefinition.guidance.
const SECTIONS = new Set(['tool:session-query', 'computer-use:dsh-cua', 'team:policy'])
const CONTEXTS = new Set(['subagent:identity', 'tool:subagent:depth', 'tool:subagent_fork:depth'])
const HOST = Object.freeze({
  assemble: 'system-prompt/assemble', preStep: 'agent/pre-step', enter: 'enter',
  skillCatalog: 'skill-catalog', defaultSection: 'tool:',
  emptyText: '',
  missingScope: 'The Fishball tool registry requires a preset or Agent scope.',
})

export const name = 'fishball-tool-registry'
export const inject = ['tools']

/** Mount once per Fishball preset revision, or on an adopted Agent without that preset. */
export function apply(ctx) {
  if (scopeOf(ctx) === undefined) throw new Error(HOST.missingScope)
  const root = new FishballToolRegistry()
  ctx.tools.setRoot(root)

  // rc.2 renders guidance from registrations *before* root selection. Resolve
  // custom section names for this viewer, including local shadows and late tools.
  ctx.on(HOST.assemble, async (_assembly, { scope }, next) => {
    // Capture before yielding: a downstream listener may dispose a registration.
    const changes = root.guidanceChanges(scope)
    const prompt = await next()
    return {
      ...prompt,
      // Empty text retracts previously admitted guidance when the last allowed
      // member disappears. Omitting a section would keep its old text active.
      sections: prompt.sections.filter(section => !SECTIONS.has(section.name))
        .map(section => changes.has(section.name) ? { ...section, text: changes.get(section.name) } : section),
      contexts: prompt.contexts.filter(context => !CONTEXTS.has(context.name)),
    }
  }, { prepend: true })

  // dsh-tool-skill appends a catalog after downstream pre-step listeners return.
  // Wrap it, dropping only its catalog, never owner input or private skill results.
  ctx.on(HOST.preStep, async (_event, next) => {
    const decision = await next()
    if (decision.kind !== HOST.enter) return decision
    const messages = decision.messages.filter(message => message.source?.kind !== HOST.skillCatalog)
    return messages.length === decision.messages.length ? decision : { ...decision, messages }
  }, { prepend: true })
}
