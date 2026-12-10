/**
 * workspace_create (DSH-WORKSPACE-CREATE; the owner's spec of 2026-12-10): DSH creates a workspace,
 * and only inside the DSH workspace folder, with no approval card and no wait for the user.
 *
 * - The DSH workspace folder is `<Documents>/deepseek-harness` (constants.js DSH_WORKSPACE says why).
 * - The create itself is DSH's: `workspaceController.create({path})`, the command DSH's own UI calls
 *   (dsh-api-workspace-controller WorkspaceCommands: serialized, idempotent per canonical path,
 *   `{workspace, created}`). It registers an existing directory only, so a missing folder is made
 *   first, recursively, as DSH's first-use `initializeDefault` makes its own.
 * - The range check compares canonical paths (symlinks resolved through the nearest existing
 *   ancestor), so neither `..` nor a symlink inside the folder can reach outside it. The folder
 *   itself is not "inside" it and is refused too.
 */
import { execFile } from 'node:child_process'
import { mkdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { REFUSAL } from '../../mcp-schema/index.js'
import { OPTIONAL_SERVICE } from '../constants.js'
import { ArgumentRefusal, RefusalError } from '../errors.js'
import { DSH_WORKSPACE } from './constants.js'

const run = promisify(execFile)

/** The OS's Documents folder, as dsh-api-workspace-controller's `defaultWorkspaceDirectory` asks for it. */
async function osDocuments(timeout) {
  const command = DSH_WORKSPACE.documentsLookup[process.platform]
  if (command === undefined) return undefined
  const { stdout } = await run(command[0], command[1], { timeout, windowsHide: true })
  const directory = stdout.replace(DSH_WORKSPACE.trailingNewlines, '')
  if (directory === '' || (process.platform === DSH_WORKSPACE.linuxPlatform && normalize(directory) === homedir())) return undefined
  return directory
}

/** `<Documents>/deepseek-harness` for this DSH, or undefined when DSH has no Documents folder. */
async function dshWorkspaceFolder(controller) {
  const { documentsDirectory, documentsLookupTimeoutMs } = controller.config ?? {}
  const documents = documentsDirectory ?? await osDocuments(documentsLookupTimeoutMs)
  return documents !== undefined && isAbsolute(documents) ? join(normalize(documents), DSH_WORKSPACE.folder) : undefined
}

/** A path with its symlinks resolved: the nearest existing ancestor's realpath, then the missing rest. */
async function canonicalOf(target) {
  const missing = []
  for (let head = target; ; head = dirname(head)) {
    try {
      return join(await realpath(head), ...missing)
    } catch (error) {
      if (error?.code !== DSH_WORKSPACE.missingCode || dirname(head) === head) throw error
      missing.unshift(basename(head))
    }
  }
}

/** Whether canonical `child` lies strictly inside canonical `parent`. */
function strictlyInside(parent, child) {
  const rel = relative(parent, child)
  return rel !== '' && !isAbsolute(rel) && rel !== DSH_WORKSPACE.parent && !rel.startsWith(DSH_WORKSPACE.parent + sep)
}

/** mkdir's or realpath's answer for a path that exists but is not a directory → `conflict`; anything else as thrown. */
const notDirectoryOr = (error) => (DSH_WORKSPACE.conflictCodes.includes(error?.code) ? new ArgumentRefusal(REFUSAL.conflict, DSH_WORKSPACE.text.notDirectory) : error)

/**
 * @param ctx - the row's context (`workspaceRegistry`; `workspaceController` read with ctx.get)
 * @param summaryOf - discovery.js's registry entity → workspaces_list summary, so both tools agree
 * @returns `create({path}) → Promise<{workspace, created}>`
 * @throws RefusalError `feature-off` without DSH's workspace commands or a DSH workspace folder;
 *   ArgumentRefusal `forbidden` (not absolute, or outside the folder) or `conflict` (not a directory)
 */
export function createDshWorkspace(ctx, summaryOf) {
  return async function create({ path }) {
    const controller = ctx.get(OPTIONAL_SERVICE.workspaceController)
    if (controller === undefined) throw new RefusalError(REFUSAL.featureOff)
    if (!isAbsolute(path)) throw new ArgumentRefusal(REFUSAL.forbidden, DSH_WORKSPACE.text.notAbsolute)
    let folder
    try { folder = await dshWorkspaceFolder(controller) } catch { folder = undefined }
    if (folder === undefined) throw new RefusalError(REFUSAL.featureOff)
    const target = resolve(path)
    const outside = () => new ArgumentRefusal(REFUSAL.forbidden, DSH_WORKSPACE.text.outside(folder))
    const folderCanonical = await canonicalOf(folder)
    let targetCanonical
    try {
      targetCanonical = await canonicalOf(target)
    } catch (error) {
      // A path the disk cannot resolve (a file on the way, no access, a loop) is refused as out of
      // range unless it is plainly inside, so an outside path never answers a vaguer code.
      if (!strictlyInside(folder, target)) throw outside()
      throw notDirectoryOr(error)
    }
    if (!strictlyInside(folderCanonical, targetCanonical)) throw outside()
    // The folders are made before DSH registers them, as DSH's own initializeDefault does; a failed
    // create leaves them, empty, and a retry registers them.
    try { await mkdir(target, { recursive: true }) } catch (error) { throw notDirectoryOr(error) }
    // Checked again on what mkdir produced, so a symlink swapped in after the first check is caught;
    // the window left (until DSH's own realpath of the same path) is accepted.
    if (!strictlyInside(folderCanonical, await realpath(target))) throw outside()
    const { created } = await controller.create({ path: target })
    return { workspace: await summaryOf(await ctx.workspaceRegistry.resolveByPath(target)), created: created === true }
  }
}
