/**
 * The booted DSH of these rows (fishball-test-helpers/dsh-world): fishball-shared as a library and
 * fishball-core as the one bundle (its patch inserts fishball-ui's rows; fishball-ui is core's ./ui/
 * component, so DSH loads it from core's folder), each found BY NAME; plus a test's own stand-ins.
 */
import path from 'node:path'
import { NAMES } from './names.mjs'
import { dirOf } from './packages.mjs'

export const EXTENSION = path.join(import.meta.dirname, 'world-ext.mjs')
export const SHARED_PACKAGE = Object.freeze({ dir: dirOf(NAMES.shared), name: NAMES.shared, selected: false })
export const CORE_PACKAGE = Object.freeze({ dir: dirOf(NAMES.core), name: NAMES.core })
// Fresh copies: a boot may annotate the package entries it is given.
export const corePackages = (more = []) => [{ ...SHARED_PACKAGE }, ...more, { ...CORE_PACKAGE }]
