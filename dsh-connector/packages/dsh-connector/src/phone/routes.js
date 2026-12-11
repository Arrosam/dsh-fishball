/**
 * The tunnel door's route map (docs/design/zero-config-pairing/ARCH.md §3.3, §5): exactly the three
 * POST paths the installed Fishball app calls, each the connector's own handler, so budgets, failure
 * limits, revocation and audit are shared with DSH's listener ("one budget per token whichever door
 * it uses"). The door (a later step) serves this map and nothing else.
 *
 * PATHS.ticket is in this map only, never on DSH's listener: no client reaches DSH's listener with a
 * QR, so it is one surface fewer there.
 */
import { GRANT, PATHS } from '../../mcp-schema/index.js'

/**
 * @param deps.mcpHandler - the MCP endpoint's handler (src/mcp/http `createMcpEndpoint(...).handler`)
 * @param deps.tokenEndpoint - src/mcp/oauth `createTokenEndpoint(...)` (`formRoute`, `grantRoute`)
 * @param deps.redemption - ./redeem.js `createPhoneRedemption(...)`
 * @returns a Map: path → `(req, res) => Promise<void>`
 */
export function doorRoutes({ mcpHandler, tokenEndpoint, redemption }) {
  return new Map([
    [PATHS.ticket, tokenEndpoint.formRoute(PATHS.ticket, redemption).handler],
    // Renewal only: no authorization-code or refresh grant through the tunnel.
    [PATHS.token, tokenEndpoint.grantRoute(PATHS.token, [GRANT.clientCredentials]).handler],
    [PATHS.mcp, mcpHandler],
  ])
}
