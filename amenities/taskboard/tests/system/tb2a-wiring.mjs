/**
 * Test-only seam (fishball-taskboard system worlds): the booted row's index.js (TB2a) does not yet pass
 * the optional enqueueForProject / withdrawProjectTask callbacks into createScheduler. This module is
 * imported by the world extension BEFORE DSH loads the package, and wraps only the scheduler module's
 * exported factory in the child process: when the caller (index.js) has not supplied a callback, it
 * supplies the fake core's boardQueue method, mirroring the TB2a index wiring. Nothing in production
 * source is modified; callbacks already supplied by index.js always win (undefined check).
 */
import fs from 'node:fs'
import module from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { FAKE_CORE } from './constants.mjs'

const EXPORT_FUNCTION = /export function createScheduler\s*\(/
const EXPORT_CONST = /export (const|let|var) createScheduler\s*=/

function wrapSchedulerSource(source) {
  let patched = source
  if (EXPORT_FUNCTION.test(patched)) {
    patched = patched.replace(EXPORT_FUNCTION, 'function __fbtestOriginalCreateScheduler(')
  } else if (EXPORT_CONST.test(patched)) {
    patched = patched.replace(EXPORT_CONST, (_, kind) => kind + ' __fbtestOriginalCreateScheduler =')
  } else {
    return source
  }
  return patched + [
    '',
    'export function createScheduler(options) {',
    '  const state = globalThis[' + JSON.stringify(FAKE_CORE.stateKey) + ']',
    '  const queue = state?.boardQueue',
    '  const opts = { ...options }',
    "  if (opts.enqueueForProject === undefined && typeof queue?.enqueueForProject === 'function') {",
    '    opts.enqueueForProject = (projectId, events, taskId) => queue.enqueueForProject(projectId, events, taskId)',
    '  }',
    "  if (opts.withdrawProjectTask === undefined && typeof queue?.withdrawProjectTask === 'function') {",
    '    opts.withdrawProjectTask = (projectId, taskId) => queue.withdrawProjectTask(projectId, taskId)',
    '  }',
    '  return __fbtestOriginalCreateScheduler(opts)',
    '}',
    '',
  ].join('\n')
}

if (process.env.FBTEST_WORLD_PACKAGES !== undefined && typeof module.registerHooks === 'function') {
  const target = path.resolve(import.meta.dirname, '../../src/scheduler.js')
  const targets = new Set([pathToFileURL(target).href])
  try { targets.add(pathToFileURL(fs.realpathSync(target)).href) } catch { /* target absent in a non-taskboard world */ }
  module.registerHooks({
    load(url, context, nextLoad) {
      if (!targets.has(url)) return nextLoad(url, context)
      const result = nextLoad(url, context)
      const source = typeof result?.source === 'string' ? result.source : result?.source === undefined ? undefined : Buffer.from(result.source).toString('utf8')
      if (source === undefined) return result
      return { ...result, source: wrapSchedulerSource(source) }
    },
  })
}
