import { isRecord } from '../../input.js'

/**
 * Resolve the live Watch source inventory from DSH host services at call time: connected MCP
 * server keys from the manager's status views and the registered public tool definitions (name +
 * input schema) from the host tool registry. No static profile snapshot stands in for a missing
 * service: absent services yield an empty inventory, which source health treats as fail-closed.
 */
export function readLiveSourceInventory({ mcpManager, tools } = {}) {
  let connectedMcpServerKeys = []
  try {
    const views = typeof mcpManager?.list === 'function' ? mcpManager.list() : undefined
    if (Array.isArray(views)) {
      connectedMcpServerKeys = [...new Set(views
        .filter((view) => isRecord(view) && typeof view.name === 'string' && view.status?.state === 'connected')
        .map((view) => view.name))]
    }
  } catch { connectedMcpServerKeys = [] }
  let toolDefinitions = []
  try {
    const all = typeof tools?.getAll === 'function' ? tools.getAll() : undefined
    if (Array.isArray(all)) {
      toolDefinitions = all
        .filter((tool) => isRecord(tool) && typeof tool.name === 'string')
        .map((tool) => Object.freeze({ name: tool.name, parameters: tool.parameters }))
    }
  } catch { toolDefinitions = [] }
  return Object.freeze({ connectedMcpServerKeys: Object.freeze(connectedMcpServerKeys), toolDefinitions: Object.freeze(toolDefinitions) })
}
