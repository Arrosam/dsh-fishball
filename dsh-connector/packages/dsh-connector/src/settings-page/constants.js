/**
 * The connector's own settings page, host half (task C-TOKENS-REVEAL; design §5.9; R-ARCH-03,
 * R-TOK-11). The HTTP words (statuses, methods, the buffered body, the JSON headers with
 * `cache-control: no-store`, `bad-body`) are the connector's (../constants.js) and are imported.
 */

/**
 * The page's owner-only Fetch routes. DSH's `connection.fetch` registry is exact-path and
 * owner-only, and applies DSH's Host/Origin fence before a handler runs, so a handler checks only
 * its body (as dsh-connector-ui's host routes do). The browser half (client.js) calls them
 * page-relative, so it keeps the same paths without the leading `/`.
 * - `create`: POST `{label}` → `{ok: true, entryKey, label, value}`, the one response that ever
 *   carries a token value (R-TOK-04, R-TOK-11);
 * - `notice`: GET → `{ok: true, notice: {code, labels} | null}`, the duplicate notice (R3, R5).
 */
export const SETTINGS_PAGE = Object.freeze({
  route: Object.freeze({
    create: '/api/dsh-connector/tokens/create',
    notice: '/api/dsh-connector/tokens/notice',
    /**
     * GET → `{ok: true, entries, approval}`: the page's read-only rows (C-WIRE; R-ID-12,
     * AUTH-UC-09): per entry its pair state, id, name, `lastSeenAt` and connection, in settings
     * order; the approval listener's status and port (R-OA-20). Each entry includes `hosted`,
     * `sidebar` `{show, url, source, name}` (source override, agent, local or none; name the sidebar
     * button's name, quick-access.js `sidebar`) and the entry's
     * offered `agentUrl` (src/ui/quick-access.js `sidebar`), and,
     * from the same rule, the saved quickAccessOverride, quickAccessPublishedUrl (the offered URL,
     * even when overridden), effective quickAccessUrl and quickAccessSource (connector-override or
     * fishball-published). Absent values are null.
     * `overrides`: the plugins' shadows of built-in tools (src/overrides `list`;
     * docs/design/override-name-shadowing ARCH §2.7): one `{tool, rows}` per shadowed built-in
     * name, in K1 tools/list order; `rows` newest registration first, each `{plugin, version,
     * state}`, then `{builtIn: true, state}`; `state` is `active` (exactly one per group, the
     * exposed tool), `shadowed` or `quarantined`.
     */
    state: '/api/dsh-connector/settings/state',
    quickAccess: '/api/dsh-connector/settings/quick-access',
    /**
     * POST exactly `{entryKey, value}` (docs/design/zero-config-pairing/ARCH.md §7.2): the reveal
     * panel's "隧道". Exposes the entry the owner was just shown and answers
     * `{ok: true, ready: true, svg, mcpUrl, hostname, dshName}` once the tunnel is ready, else
     * `{ok: true, ready: false, tunnel: {state, reason}}`; 400 `bad-body`, 409 `not-exposable`,
     * 500 `operation-failed` (no `qrcode`, or the registry write failed: nothing recorded).
     */
    phoneQr: '/api/dsh-connector/phone/qr',
  }),
  /** The phone/qr body's keys, exactly these two. */
  phoneQrFields: Object.freeze(['entryKey', 'value']),
  /**
   * The largest create body read (design §5.9 "JSON body bound"; the value is this route's own
   * choice, not the token endpoint's form bound, which bounds another body): a label is short and
   * nothing else is read, so 4 KiB leaves room for any label without reading large bodies.
   */
  maxBodyBytes: 4096,
  /** The row effect's label, followed by the route path. */
  effectLabel: 'dsh-connector settings page: ',
})

/** Log lines: the label and codes only, never a value (design §5.9 step 4). */
export const LOG = Object.freeze({
  created: 'token entry "%s" created',
  /** The phone/qr outcome (ready, waiting, or a refusal code): never the value, the hostname or the label. */
  phoneQr: 'phone QR requested: %s',
  routeUnavailable: 'settings page route %s not registered (%s)',
})
