/**
 * Values of DSH's Preview Notice rows (E-FIX-3 B7: the notice only in a hosted child; R-FIX-FUI F2: the row
 * lives in core's patch). Copied from the old test/v3/fishball-ui/package constants (no implementation read).
 */
import path from 'node:path'
import { NAMES } from '../support/names.mjs'

export const NOTICE = Object.freeze({
  row: 'ui-settings-general', field: 'welcomeNoticeVersion', version: '2026-09-28.1', childRow: 'dsh-instance-child', ownerValue: 'fbtest-owner-ack',
  /** DSH's own copy version (dsh-client-ui-settings-models WELCOME_NOTICE_VERSION), read again as a drift check. */
  source: Object.freeze({ pkg: 'dsh-client-ui-settings-models', file: path.join('lib', 'client.js'), pattern: /WELCOME_NOTICE_VERSION\s*=\s*["'`]([^"'`]+)["'`]/ }),
})
const childInsert = Object.freeze({ insert: Object.freeze([Object.freeze({ id: NOTICE.childRow, name: 'fbtest-child-row', config: Object.freeze({ targetUrl: '' }) })]) })
const insertOf = (id, name = id) => Object.freeze({ insert: Object.freeze([Object.freeze({ id, name })]) })
const CORE_STARTED = Object.freeze([NAMES.core])
/** `startedBundles` of an input with no profileContext at all. */
export const NO_PROFILE_CONTEXT = null

/**
 * EP over profileContext.overlays plus the DT and BVA inputs, one row each:
 * [label with the requirement rows it stands for, startedBundles, overlays, the hosted child row is inserted].
 */
export const NOTICE_INPUTS = Object.freeze([
  ['EP-01 / DT-01 rule 2 / NOCORE-NOTICE standalone: no overlay (BVA: empty list)', CORE_STARTED, Object.freeze([]), false],
  ['EP-01 / DT-01 rule 1 / NOCORE-NOTICE hosted: one overlay inserting dsh-instance-child', CORE_STARTED, Object.freeze([childInsert]), true],
  ['EP-01: the child row inserted after other patches, beside another inserted row', CORE_STARTED, Object.freeze([
    Object.freeze({ id: 'hmr', disabled: true }),
    Object.freeze({ insert: Object.freeze([...insertOf('fbtest-lifecycle').insert, ...childInsert.insert]) }),
  ]), true],
  ['EP-01: an overlay inserting other rows only', CORE_STARTED, Object.freeze([insertOf('fbtest-other-row')]), false],
  ['EP-01: an overlay inserting a near id (dsh-instance-child-x)', CORE_STARTED, Object.freeze([insertOf(NOTICE.childRow + '-x', 'fbtest-x')]), false],
  ['EP-01: an overlay that patches (does not insert) a row with that id', CORE_STARTED, Object.freeze([Object.freeze({ id: NOTICE.childRow, disabled: false })]), false],
  ['EP-02: an empty startedBundles list (BVA) with the child row', Object.freeze([]), Object.freeze([childInsert]), true],
  ['DT-01 rule 3: no profileContext at all', NO_PROFILE_CONTEXT, Object.freeze([]), false],
])
