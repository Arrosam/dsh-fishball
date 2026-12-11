/**
 * The first-turn gate on MCP startup (owner, 2026-12-11: "wait until all MCP services are connected before
 * sending the first turn"). A manager turn whose request is built while an MCP server is still connecting leaves
 * that server's tools out of the prompt, and they come in one turn later: two prompt-cache misses after every
 * restart. So a new manager agent's queued input waits until no server of DSH's MCP manager is connecting.
 *
 * "Connected" is read as "no longer connecting": a server whose attempt failed (`reconnecting`, `failed`), is
 * disabled or waits for credentials will not bring its tools by waiting, so it does not hold the turn. Each
 * attempt is bounded by the server's own startup budget (dsh-mcp-manager `startupTimeoutMs`), so the gate is too.
 * Without DSH's MCP manager there is nothing to wait for. Limit: a manager disabled while a server connects publishes
 * no further status, so the gate then holds until the agent's creation is cancelled or the manager session closes.
 * The hold is on the agent's creation (DSH's 'agent/created' contract), so an activation waits with it.
 */
export const MCP_READY = Object.freeze({
  service: 'mcpManager',
  /** dsh-mcp-manager's status event: `(name, status)` after every published change. */
  event: 'mcp-manager/status',
  /** The dsh-mcp-client status in which an attempt (and its initial tool listing) is in flight. */
  connecting: 'connecting',
})

/**
 * Whether a server of DSH's MCP manager is connecting now (`list()` reads an unmounted enabled entry so too). A
 * manager that cannot answer reads as none connecting: the gate only keeps the prompt cache, so it must never be
 * the reason the manager cannot start.
 */
function connecting(ctx) {
  try {
    return ctx.get(MCP_READY.service)?.list().some(({ status }) => status?.state === MCP_READY.connecting) === true
  } catch {
    return false
  }
}

/**
 * Resolves once no MCP server is connecting, or once `signal` aborts (the agent's creation was cancelled, or
 * the manager session closed), so a gate never outlives its agent. Never rejects.
 * @param {object} ctx a Cordis context (`get`, `on`)
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
export function mcpSettled(ctx, signal) {
  if (signal.aborted || !connecting(ctx)) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      off()
      signal.removeEventListener('abort', done)
      resolve()
    }
    const off = ctx.on(MCP_READY.event, () => { if (!connecting(ctx)) done() })
    signal.addEventListener('abort', done, { once: true })
  })
}
