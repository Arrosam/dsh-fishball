/**
 * The pure modules under test (amenities/taskboard/src), imported bound to the current DSH by their absolute paths
 * inside this package. Only these exports are used; no file is read.
 */
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (file) => importBound(path.join(SRC, file))

export const rules = await load('rules.js')
export const wake = await load('wake.js')
/** X1: the review question provider through registerPanels, and the board document it reads. */
export const panels = await load('panels.js')
export const store = await load('store.js')
export const reviews = await load('reviews.js')
