/**
 * The pure modules under test (amenities/taskboard/src), imported bound to the current DSH by their
 * absolute paths inside this package (their API is the lead's, quoted in constants.mjs). Only these
 * exports are used; no file is read.
 */
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (file) => importBound(path.join(SRC, file))

export const rules = await load('rules.js')
export const routine = await load('routine.js')
export const wake = await load('wake.js')
export const constants = await load('constants.js')
