/**
 * DSH-WORKSPACE-CREATE rows (workspace-create-cases.mjs): fixture data only. Product words (tool
 * names, refusal codes) are K1's; DSH's words are its service names and the folder name the
 * requirement fixes (K1 amendment DSH-WORKSPACE-CREATE, owner spec 2026-12-10).
 */
export const WORKSPACE_CREATE = Object.freeze({
  /** DSH's own services the tool reads (the requirement). */
  dsh: Object.freeze({ controller: 'workspaceController', registry: 'workspaceRegistry' }),
  /** "DSH workspace folder" = join(<Documents>, this). */
  folderName: 'deepseek-harness',
  /** Throwaway layout under the canonical temp dir: <root>/<documents>, <root>/<outside>. */
  tempPrefix: 'fbtest-wscreate-',
  documents: 'Documents',
  outside: 'outside',
  /** A text a failing workspaceController.create throws; it must never reach the caller. */
  secret: 'fbtest-wscreate-secret-diagnostic',
  /** A fixture file's contents (row 5: a file where the directory would go). */
  fileText: 'fbtest file, not a directory',
  /** Fixture ids the fake DSH registry hands out. */
  idPrefix: 'fbtest-ws-',
})
