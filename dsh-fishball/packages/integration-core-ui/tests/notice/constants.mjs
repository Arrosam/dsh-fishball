/**
 * Values of DSH's Preview Notice rows (E-FIX-3 B7: the notice only in a hosted child; R-FIX-FUI F2: the row
 * lives in core's patch). Copied from the old test/v3/fishball-ui/package constants (no implementation read).
 */
import path from 'node:path'
import { NAMES } from '../support/names.mjs'

export const NOTICE = Object.freeze({
  row: 'ui-settings-general', field: 'welcomeNoticeVersion', version: '2026-09-28.1', ownerValue: 'fbtest-owner-ack',
  /** DSH's own copy version (dsh-client-ui-settings-models WELCOME_NOTICE_VERSION), read again as a drift check. */
  source: Object.freeze({ pkg: 'dsh-client-ui-settings-models', file: path.join('lib', 'client.js'), pattern: /WELCOME_NOTICE_VERSION\s*=\s*["'`]([^"'`]+)["'`]/ }),
})
export const CORE_STARTED = Object.freeze([NAMES.core])
