/**
 * Versioned board records (tasks, library procedures): the caller's `expectedVersion` check and the
 * revised copy that raises the version. Shared by every writer so a version means one thing.
 */
import { CODE } from './constants/transitions.js'
import { refusal } from './input.js'

/** A stale `expected` (when given) refuses at `expectedVersion`. */
export const checkVersion = (record, expected) => {
  if (expected !== undefined && expected !== record.version) throw refusal(CODE.stale, 'expectedVersion')
}

/** The record with `changes` applied, its version raised; the same record when nothing differs. */
export function revisedTask(record, changes, at) {
  if (Object.entries(changes).every(([name, value]) => record[name] === value)) return record
  return { ...record, ...changes, version: record.version + 1, updatedAt: at }
}
