/**
 * Worker for the static checks: the names and string values one JS file holds.
 *
 * Runs with `--expose-internals` (WORKER.execArgv) for Node's built-in acorn (acorn.mjs).
 * Input (workerData): { files: string[] (absolute) }.
 * Output (one message): { results: { [file]: { error?: string, names: string[], strings: string[] } } }
 * where `names` are identifiers and `strings` are string literals and template parts.
 */
import { tokens } from './acorn.mjs'
import { analyzeFiles } from './worker.mjs'

const LABEL = Object.freeze({ name: 'name', string: 'string', template: 'template', privateId: 'privateId' })

analyzeFiles((source) => {
  const names = new Set()
  const strings = new Set()
  for (const token of tokens(source)) {
    const label = token.type.label
    if (label === LABEL.name || label === LABEL.privateId) names.add(token.value)
    else if ((label === LABEL.string || label === LABEL.template) && typeof token.value === 'string') strings.add(token.value)
  }
  return { names: [...names], strings: [...strings] }
}, () => ({ names: [], strings: [] }))