/** Native tool boundary shared by Fishball main and task presets (§41.3). */
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'

// Exact rc.2 entry names, not prefixes: private skills, guarded work tools and
// unrelated plugin contributions must continue to resolve normally.
const DENIED = new Set([
  // dsh-tool-session-control and dsh-tool-session-query
  'session_send_message', 'session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read',
  // dsh-tool-subagent (Web spawn and fork rows) and dsh-tool-subagent-control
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
}
