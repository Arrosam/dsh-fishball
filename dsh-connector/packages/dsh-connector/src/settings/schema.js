/**
 * The V3 fields of the connector row's Config (task C-WIRE; design §5.1, §5.9; R-CON-10, R-TOK-08,
 * R-OA-20 Q-OA-7 A; C-WIRE-2): the token list, the approval page and phone pairing (no managed request settings
 * since 2026-11-30: settings/constants.js).
 * Every field is `.volatile()`, so a save in DSH's settings service never remounts the row (spike S21).
 * The connector's limits stay src/config.js's. A module of its own, with no import beyond the
 * schema library and constants, because src/config.js (the row's schema) loads it at import time.
 */
import Schema from '@deepseek-ai/schemastery'
import { APPROVAL_LISTENER } from '../../mcp-schema/constants.js'
// The approval listener's own port bounds: the setting accepts exactly what it can bind.
import { PORT_RANGE } from '../mcp/oauth-web/constants.js'
import { CONNECTION_MODE } from '../phone/constants.js'
import { SETTING, SETTING_TEXT } from './constants.js'

/**
 * One `{label, enabled, key, sidebar?, displayName?}` item (K1d TokenSettingsItem). `sidebar` and
 * `displayName` have no default: absent means shown under the agent's own name, and a default would
 * rewrite every saved list.
 */
const tokenItem = Schema.object({
  label: Schema.string().required().description(SETTING_TEXT.tokenLabel),
  enabled: Schema.boolean().required().description(SETTING_TEXT.tokenEnabled),
  key: Schema.string().required().description(SETTING_TEXT.tokenKey),
  sidebar: Schema.boolean().description(SETTING_TEXT.tokenSidebar),
  displayName: Schema.string().description(SETTING_TEXT.tokenDisplayName),
})

/** The V3 fields of the row's Config (see the module comment). */
export const SETTINGS_SCHEMA = Object.freeze({
  [SETTING.tokens[0]]: Schema.array(tokenItem).default([]).description(SETTING_TEXT.tokens).volatile(),
  // `approval.port` and `approval.dshName` share one object, so both paths name one section.
  [SETTING.approvalPort[0]]: Schema.object({
    [SETTING.approvalPort[1]]: Schema.natural().min(PORT_RANGE.min).max(PORT_RANGE.max).default(APPROVAL_LISTENER.defaultPort)
      .description(SETTING_TEXT.approvalPort).volatile(),
    // Optional, with no default: unset or whitespace-only uses the OS hostname.
    [SETTING.dshName[1]]: Schema.string().description(SETTING_TEXT.dshName).volatile(),
  }),
  // Phone pairing (docs/design/connector-mcp-qr §3.3): the tunnel fields are optional, no defaults,
  // empty means unset; `connection` defaults to automatic (zero-config-pairing.md §6.3).
  [SETTING.publicMcpUrl[0]]: Schema.object({
    [SETTING.publicMcpUrl[1]]: Schema.string().description(SETTING_TEXT.publicMcpUrl).volatile(),
    [SETTING.tunnelCredentialsFile[1]]: Schema.string().description(SETTING_TEXT.tunnelCredentialsFile).volatile(),
    [SETTING.cloudflared[1]]: Schema.string().description(SETTING_TEXT.cloudflared).volatile(),
    [SETTING.connection[1]]: Schema.union(Object.values(CONNECTION_MODE)).default(CONNECTION_MODE.auto).description(SETTING_TEXT.connection).volatile(),
    [SETTING.tunnelHostname[1]]: Schema.string().description(SETTING_TEXT.tunnelHostname).volatile(),
  }),
})
