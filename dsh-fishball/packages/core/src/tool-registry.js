/** Native tool boundary shared by Fishball main and task presets (§41.3). */
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'
import { QUESTION_CARD } from './asks/constants.js'
import { CHECK_SESSION } from './manager/check-constants.js'

// Exact rc.2 entry names, not prefixes: private skills, guarded work tools and
// unrelated plugin contributions must continue to resolve normally.
const DENIED = Object.freeze([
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
  // dsh-tool-schedule: Host-wide by id and able to target new sessions; Fishball's own_schedule_* tools
  // (src/schedule/) replace them with creator-only management (F06)
  'schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit',
])

// Local file writes and command lines (§41.3 External monitoring, owner decision; A03): a task writes and runs
// its own check script with DSH's native `write` and `bash`/`pwsh` (the task preset mounts them), main gets
// neither. Denied in main's root rather than only left out of its preset, because a Host row, another preset
// layer or an Agent-local registration could still give main one (R05: a restriction alone misses Agent-local
// tools, a call guard alone still declares them). dsh-tool-fs, dsh-tool-str-replace-editor, dsh-tool-bash(-persistent),
// dsh-tool-pwsh(-persistent) and dsh-tool-terminal, by their rc.2 names.
const LOCAL_EFFECTS = Object.freeze([
  'write', 'edit', 'apply_patch', 'str_replace_editor',
  'bash', 'pwsh',
  'terminal_open', 'terminal_send', 'terminal_signal', 'terminal_read', 'terminal_list', 'terminal_close',
])

/**
 * Denials per Fishball role (§41.2 Q1, §41.3; PS1 project session). Main keeps DSH's native
 * ask-user beside Fishball cards; a task and a Project ask the owner only through cards. A task
 * keeps its local write and command tools; main and a Project are denied them (LOCAL_EFFECTS).
 * A Project's root denies the task denials plus LOCAL_EFFECTS: preset omission alone is not the
 * boundary, because a Host row, another preset layer or an Agent-local registration could still
 * offer a write/command or native ask tool. The role is fixed by which entry the trusted preset
 * or Agent composition mounts (apply, applyTask or applyProject), never by anything the model sends.
 */
const ROLE_DENIED = Object.freeze({
  main: new Set([...DENIED, ...LOCAL_EFFECTS]),
  task: new Set([...DENIED, QUESTION_CARD.nativeTool]),
  project: new Set([...DENIED, QUESTION_CARD.nativeTool, ...LOCAL_EFFECTS]),
})

/**
 * Everything a watch's check may use (manager/check-session.js), so an allowlist: whatever a plugin or a connected MCP server adds
 * stays out. DSH's read-only sandbox does not reach an MCP tool, which could send or delete with nobody asked: only those the owner
 * named in the settings (CHECK_SESSION.setting) are added, by check-session.js for the check itself.
 */
const CHECK_ALLOWED = new Set(['read', 'read_image', 'bash', 'pwsh', CHECK_SESSION.tool])

// These providers write their own instructions outside ToolDefinition.guidance.
const SECTIONS = new Set(['tool:session-query', 'computer-use:dsh-cua', 'team:policy'])
const CONTEXTS = new Set(['tool:subagent:depth', 'tool:subagent_fork:depth'])
// dsh-tool-subagent-control registers this one as required, and rc.2's
// refreshContext restores a required context the assemble waterfall dropped.
// A scoped registration shadows a global one by name, so an empty one hides it.
const IDENTITY_CONTEXT = Object.freeze({ name: 'subagent:identity', orderName: 'SUBAGENT_DELEGATION' })
const HOST = Object.freeze({
  assemble: 'system-prompt/assemble', preStep: 'agent/pre-step', enter: 'enter',
  skillCatalog: 'skill-catalog', defaultSectionPrefix: 'tool:',
  emptyText: '',
  missingScope: 'The Fishball tool registry requires a preset or Agent scope.',
})

/**
 * Replace a section's text for this viewer. rc.2 admission retracts an already
 * committed section only when it is sent with empty text; omitting it keeps the
 * old text active. A retirement entry (retire: true inside the waterfall) keeps
 * the provider's own notice.
 */
function withText(section, text) {
  return text === undefined || section.retire === true ? section : { ...section, text }
}

// setRoot includes a live view of the viewer's registrations. Keep native shadowing,
// disposal and definition identity for ToolStep; never cache the first enumeration.
class FishballToolRegistry extends NativeToolRegistry {
  #denied

  constructor(denied) {
    super()
    this.#denied = denied
  }

  getAll(scope) {
    return super.getAll(scope).filter(tool => !this.#denied.has(tool.name))
  }

  get(name, scope) {
    return this.#denied.has(name) ? undefined : super.get(name, scope)
  }

  guidanceChanges(scope) {
    const guided = super.getAll(scope).filter(tool => tool.guidance)
    const groups = Map.groupBy(guided, tool => tool.guidance.section ?? HOST.defaultSectionPrefix + tool.name)
    const changes = new Map()
    for (const [section, tools] of groups) {
      const allowed = tools.filter(tool => !this.#denied.has(tool.name))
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

export const name = 'fishball-tool-registry'
export const inject = ['tools', 'systemPrompt']

/** Mount a Fishball root denying what `denied` has (one of ROLE_DENIED, or all but CHECK_ALLOWED) in the mounting preset or Agent scope. */
function mountRoot(ctx, denied) {
  if (scopeOf(ctx) === undefined) throw new Error(HOST.missingScope)
  // Registered before the root: a same-scope duplicate throws here, leaving no
  // half-applied root. It fails closed either way, since the tools are denied.
  ctx.systemPrompt.context({
    name: IDENTITY_CONTEXT.name,
    order: ctx.systemPrompt.getContextOrder(IDENTITY_CONTEXT.orderName),
    text: HOST.emptyText,
  })
  const root = new FishballToolRegistry(denied)
  ctx.tools.setRoot(root)

  // rc.2 renders guidance from registrations *before* root selection. Resolve
  // custom section names for this viewer, including local shadows and late tools.
  ctx.on(HOST.assemble, async (_assembly, { scope }, next) => {
    // Capture before yielding: a downstream listener may dispose a registration.
    const changes = root.guidanceChanges(scope)
    const prompt = await next()
    return {
      ...prompt,
      // Denied providers' own sections and fully denied guidance both become empty
      // text, so a session that admitted them before this root (an adopted manager or
      // a pre-F04 main session) receives a retraction instead of keeping them.
      sections: prompt.sections.map(section =>
        withText(section, SECTIONS.has(section.name) ? HOST.emptyText : changes.get(section.name))),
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

/** The main root: mount once per Fishball preset revision, or on an adopted Agent without that preset. */
export function apply(ctx) {
  mountRoot(ctx, ROLE_DENIED.main)
}

/** The task root, published as its own entry (task-tool-registry.js). */
export function applyTask(ctx) {
  mountRoot(ctx, ROLE_DENIED.task)
}

/**
 * The root of a watch's check, published as its own entry (check-tool-registry.js). `named()`: the owner's connected tools, read at
 * each look, so one that is taken off the list is gone at once; one that is not connected is simply not there.
 */
export function applyCheck(ctx, { named = () => [] } = {}) {
  mountRoot(ctx, { has: (name) => !CHECK_ALLOWED.has(name) && !(name.startsWith(CHECK_SESSION.connectedPrefix) && named().includes(name)) })
}

/** The Project root, published as its own entry (project-tool-registry.js). */
export function applyProject(ctx) {
  mountRoot(ctx, ROLE_DENIED.project)
}
