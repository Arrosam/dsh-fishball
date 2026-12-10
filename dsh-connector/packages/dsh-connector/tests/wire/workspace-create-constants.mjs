/**
 * DSH-WORKSPACE-CREATE system rows (workspace-create-cases.mjs): fixture data only. Product words
 * (tool names, refusal codes) are K1's; DSH's words are its service name and the folder name the
 * requirement fixes (owner spec 2026-12-10).
 */
import path from 'node:path'

export const WSCREATE = Object.freeze({
  id: 'WSCREATE-SYS',
  scenario: 'workspace-create',
  extension: path.join(import.meta.dirname, 'workspace-create-extension.mjs'),
  /** DSH's own workspace service, whose config.documentsDirectory names <Documents>. */
  controller: 'workspaceController',
  /** "DSH workspace folder" = join(<Documents>, this). */
  folderName: 'deepseek-harness',
  /** Each row's own <Documents>, under the throwaway DSH home (never a real Documents folder). */
  documentsDir: 'fbtest-documents',
  outsideDir: 'fbtest-outside',
  fileText: 'fbtest file, not a directory',
  listLimit: 100,
})
